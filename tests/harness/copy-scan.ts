// The source scan behind the copy ratchet: capitalised multi-word literals and templates in the client and shared code
// that no registered copy table holds. `bun tests/harness/copy-scan.ts [path-substring]` lists them.
import { Glob } from "bun";
import { clientHtmlText } from "./html-text";
import { scanLiterals, type Literal } from "./literals";

export interface Unregistered { file: string; line: number; text: string; template: boolean; call: string }

/** Where the scan looks. */
const SCANNED = ["src/client", "src/shared"] as const;

const NOT_PLAYER_FACING: readonly RegExp[] = [/^src\/client\/dev\//, /^src\/client\/hud\/gallery/, /^src\/client\/hud\/value-sheet\.ts$/, /^src\/shared\/content\//];

/**
 * Calls whose text arguments are not shown to players: errors and logs; validators naming a path in the data they check or
 * reporting to authors (`need`); debug traces, audio cue ids and CSS values.
 */
const NOT_SHOWN = /^console\.|^new \w*(Error|Unavailable|Failed|Restored)$|(^|\.)(Error|assert|expect|trace|cue|play|restore|fail|loadFailed|need|str|num|list|placeAt|spreadOf|setProperty)$/;
/** Where a literal is registered: it is inside one of these calls. */
const REGISTERED = /^(copyTable|registerWords|registerCopy|template)$/;

const LETTERS = /[A-Za-z]{2,}/;
/** Markup, stylesheets and SVG path data are not words. */
const NOT_WORDS = /[<>]|[a-z-]+:\s*[^;\s]+;|^[MmLlHhVvCcSsQqTtAaZz][\s\d.,+\-MmLlHhVvCcSsQqTtAaZz]*$/;
/** A capitalised multi-word literal (or a template that begins with a figure and goes on in words). */
function looksPlayerFacing(literal: Literal): boolean {
  const text = literal.text.trim();
  if (!/\s/.test(text) || NOT_WORDS.test(text)) return false;
  if (/^[A-Z]/.test(text)) return LETTERS.test(text.split(/\s+/)[0]!);
  return literal.template && /^\{\}/.test(text) && /[a-z]{3}/.test(text.replace(/\{\}/g, ""));
}

export function scanSource(file: string, source: string): Unregistered[] {
  return scanLiterals(source).filter(literal =>
    looksPlayerFacing(literal) && !literal.calls.some(call => NOT_SHOWN.test(call) || REGISTERED.test(call)))
    .map(({ line, text, template, calls }) => ({ file, line, text, template, call: calls.at(-1) ?? "" }));
}

/** Every unregistered candidate under `root`. */
export async function unregisteredCopy(root = "."): Promise<Unregistered[]> {
  const found: Unregistered[] = [];
  for (const dir of SCANNED) {
    for (const file of [...new Glob(`${dir}/**/*.ts`).scanSync(root)].sort()) {
      if (NOT_PLAYER_FACING.some(pattern => pattern.test(file))) continue;
      found.push(...scanSource(file, await Bun.file(`${root}/${file}`).text()));
    }
  }
  // Static HTML cannot hold a table: its capitalised multi-word text and labels count here, and the lint reads them all.
  for (const { file, text } of clientHtmlText(root)) {
    if (/\s/.test(text) && /^[A-Z]/.test(text) && LETTERS.test(text.split(/\s+/)[0]!)) found.push({ file, line: 0, text, template: false, call: "html" });
  }
  return found;
}

if (import.meta.main) {
  const filter = process.argv[2] ?? "";
  const found = await unregisteredCopy();
  const per = new Map<string, number>();
  for (const hit of found) per.set(hit.file, (per.get(hit.file) ?? 0) + 1);
  if (filter) {
    for (const hit of found) if (hit.file.includes(filter)) console.log(`${hit.file}:${hit.line}\t${hit.call}\t${JSON.stringify(hit.text)}`);
  } else {
    console.log(`total ${found.length}`);
    for (const [file, n] of [...per].sort((a, b) => b[1] - a[1])) console.log(n, file);
  }
}
