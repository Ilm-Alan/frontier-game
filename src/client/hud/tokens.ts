// The design tokens as code: hud.css's top-level `:root` custom properties, inlined at bundle time by tokens.macro.ts, so
// a canvas, SVG data URL or cursor (which cannot inherit CSS variables, and may draw before the stylesheet applies)
// never copies a hex.
import { hudTokens } from "./tokens.macro" with { type: "macro" };

const TOKENS: Readonly<Record<string, string>> = hudTokens();

/** The value of token `name` (`--mark-gold`), which hud.css defines. */
export function token(name: string): string {
  return TOKENS[name]!;
}
