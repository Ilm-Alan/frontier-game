import { expect, test } from "bun:test";
import { Glob } from "bun";
import { token } from "../../src/client/hud/tokens";
import { cursorSvg, GAME_CURSORS, type GameCursor } from "../../src/client/ui/cursors";

test("a token reads its hud.css value", () => {
  expect(token("--mark-gold")).toBe("#e2a43a");
});

test("every token the game reads is one hud.css defines", async () => {
  const missing: string[] = [];
  for (const file of new Glob("src/**/*.ts").scanSync("."))
    for (const [, name] of (await Bun.file(file).text()).matchAll(/\btoken\("(--[\w-]+)"\)/g))
      if (token(name!) === undefined) missing.push(`${file}: ${name}`);
  expect(missing).toEqual([]);
  // The cursors build some names from parts; every drawn cursor carries only real values.
  for (const kind of Object.keys(GAME_CURSORS) as GameCursor[]) expect(cursorSvg(kind), kind).not.toContain("undefined");
});

test("a bundle that loads hud.css as a stylesheet still carries the token values", async () => {
  // A text import of hud.css collapses into the stylesheet's empty stub in a bundle, so the tokens are inlined by a macro.
  const built = await Bun.build({ entrypoints: ["src/client/boot.ts"], target: "browser", throw: false, write: false } as never);
  expect(built.success, built.logs.join("\n")).toBe(true);
  const js = await built.outputs.find(o => o.path.endsWith(".js"))!.text();
  expect(js).toContain('"--mark-gold": "#e2a43a"');
  expect(js).not.toMatch(/var hud_default = \{\};/);
});
