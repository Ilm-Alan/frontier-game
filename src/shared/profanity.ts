import { PROFANITY_HOMOGLYPHS, PROFANITY_WORDS } from "./profanity-data";

const LETTERS: Readonly<Record<string, string>> = {
  a: "[a4@]", b: "[b8]", e: "[e3]", g: "[g69]", i: "[i1!|]", l: "[l1!|]", o: "[o0]", s: "[s5$]", t: "[t7+]", z: "[z2]",
};
const SEPARATOR = "[^a-z0-9]*";
const patterns = [...new Set(PROFANITY_WORDS.map(word => word.replace(/\s/g, "")))].sort((a, b) => b.length - a.length).map(word => {
  const runs = word.match(/(.)\1*/g)!;
  return runs.map(run => {
    const letter = LETTERS[run[0]!] ?? run[0]!;
    return `${letter}(?:${SEPARATOR}${letter}){${run.length - 1},}`;
  }).join(SEPARATOR);
});
const BLOCKED = new RegExp(`(?<![a-z0-9])(?:${patterns.join("|")})(?![a-z0-9])`, "g");

/** Match normalized text while retaining original Unicode boundaries for accurate masking. */
function matches(text: string): { start: number; end: number }[] {
  let normalized = "", offset = 0;
  const starts: number[] = [], ends: number[] = [];
  for (const point of text) {
    let folded = "";
    for (const part of point.normalize("NFKD")) {
      if (/\p{M}/u.test(part)) continue;
      folded += PROFANITY_HOMOGLYPHS[part] ?? PROFANITY_HOMOGLYPHS[part.toLowerCase()] ?? part.toLowerCase();
    }
    for (let index = 0; index < folded.length; index++) {
      starts.push(offset);
      ends.push(offset + point.length);
    }
    normalized += folded;
    offset += point.length;
  }
  BLOCKED.lastIndex = 0;
  const ranges: { start: number; end: number }[] = [];
  for (const match of normalized.matchAll(BLOCKED))
    ranges.push({ start: starts[match.index]!, end: ends[match.index + match[0].length - 1]! });
  return ranges;
}

/** Whole-word boundaries preserve innocent names and ordinary words containing short blocked syllables. */
export function hasProfanity(text: string): boolean {
  return matches(text).length !== 0;
}

/** Mask each matched original character, preserving all surrounding text and Unicode. */
export function maskProfanity(text: string): string {
  const ranges = matches(text);
  if (!ranges.length) return text;
  let masked = "", cursor = 0;
  for (const { start, end } of ranges) {
    if (end <= cursor) continue;
    masked += text.slice(cursor, Math.max(cursor, start)) + "*".repeat([...text.slice(Math.max(cursor, start), end)].length);
    cursor = end;
  }
  return masked + text.slice(cursor);
}
