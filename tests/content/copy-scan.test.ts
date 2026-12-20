// Player-facing words are written in registered copy tables, where the copy lint applies the house rules. This counts the
// capitalised multi-word literals and templates in the client and shared code that no table holds (DOM text written
// through `h()` and `textContent` included). Each file's count is held at BASELINE and may not rise; a file absent from
// BASELINE allows none. Move a new line of copy into a table instead of raising a number.
import { expect, test } from "bun:test";
import { scanSource, unregisteredCopy } from "../harness/copy-scan";

/** Allowed unregistered literals per file; only ever lowered. */
const BASELINE: Readonly<Record<string, number>> = {
  // Wire validation (`schemaProblem`): thrown as an Error or turned into a boolean, never shown to a player.
  "src/shared/interior.ts": 9,
  // Static HTML cannot hold a copy table; the copy lint applies the rules to every string in it.
  "src/client/index.html": 9,
};

test("the scan finds copy written in code and leaves registered tables and non-copy alone", () => {
  const source = [
    'warn("Out of range now");',
    'const T = copyTable("x", "feedback", { A: "Inside a table" });',
    'const W = registerWords<readonly string[]>("y", "control", ["Inside a typed table"], words => words);',
    'h("div.card", null, `Level ${n} captain`);',
    'throw new Error("Not a player line");',
    'const one = "Single";',
    'const path = "M-3.6-1.8-1.6.2 5 6";',
    '// "In a comment here"',
  ].join("\n");
  expect(scanSource("x.ts", source).map(hit => hit.text)).toEqual(["Out of range now", "Level {} captain"]);
});

test("no file holds more unregistered copy than its baseline", async () => {
  const counts: Record<string, number> = {};
  for (const hit of await unregisteredCopy()) counts[hit.file] = (counts[hit.file] ?? 0) + 1;
  const worse: string[] = [], better: string[] = [];
  for (const file of new Set([...Object.keys(counts), ...Object.keys(BASELINE)])) {
    const now = counts[file] ?? 0, allowed = BASELINE[file] ?? 0;
    if (now > allowed) worse.push(`${file}: ${now} unregistered, baseline ${allowed} (register the new copy in a table)`);
    if (now < allowed) better.push(`${file}: ${now} < baseline ${allowed}`);
  }
  if (better.length) console.warn(`copy scan: baselines can be lowered: ${better.join("; ")}`);
  expect(worse).toEqual([]);
});
