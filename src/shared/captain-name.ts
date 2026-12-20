import { unicodeCaseFold } from "./captain-case-fold";
import { hasProfanity } from "./profanity";

/** Display length counts Unicode code points after trimming and NFC normalization. */
export const CAPTAIN_NAME = { min: 2, max: 12 } as const;
const LETTERS = /^(?:\p{L}\p{M}*)+$/u;

/** Why a typed name is refused, in the order a player can fix it: nothing typed, a space inside, any other character
 * that is not a letter, too few or too many letters, or a blocked word. */
export type CaptainNameFault = "EMPTY" | "SPACES" | "CHARACTERS" | "TOO_SHORT" | "TOO_LONG" | "BLOCKED";

export function captainNameFault(value: unknown): CaptainNameFault | null {
  if (typeof value !== "string" || /\p{C}/u.test(value)) return "CHARACTERS";
  const typed = value.trim().normalize("NFC");
  if (typed === "") return "EMPTY";
  if (/\s/u.test(typed)) return "SPACES";
  if (!LETTERS.test(typed)) return "CHARACTERS";
  const name = titled(typed);
  const length = [...name].length;
  if (length < CAPTAIN_NAME.min) return "TOO_SHORT";
  if (length > CAPTAIN_NAME.max) return "TOO_LONG";
  if (!LETTERS.test(name)) return "CHARACTERS";
  return hasProfanity(typed.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")) ? "BLOCKED" : null;
}

/** The canonical captain name, or null when `captainNameFault` refuses it. */
export function captainName(value: unknown): string | null {
  return captainNameFault(value) === null ? titled((value as string).trim().normalize("NFC")) : null;
}

/** The first letter capital and the rest small, in scripts with case; caseless scripts are unchanged. A first letter
 * whose capital is more than one letter (ß) keeps its own form. */
function titled(name: string): string {
  const [first = "", ...rest] = name;
  const upper = first.toUpperCase();
  return (([...upper].length === 1 ? upper : first) + rest.join("").toLowerCase()).normalize("NFC");
}

/** Database uniqueness and all name lookups use the same locale-independent full Unicode fold. */
export function captainNameKey(name: string): string {
  return unicodeCaseFold(name.trim().normalize("NFC")).normalize("NFC");
}

/** A slash command's first word is the captain's name; the caller decides whether the rest is required (/w) or
 * forbidden (/trade). */
export function captainNameArgument(argument: string): { name: string; rest: string } | null {
  const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(argument.trim());
  if (!match) return null;
  const name = captainName(match[1]);
  return name === null ? null : { name, rest: (match[2] ?? "").trim() };
}
