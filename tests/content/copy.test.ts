// The house copy rules, applied per surface to every registered player-facing line. A line that breaks a rule is either
// fixed or listed in ALLOWED with the reason it stands.
import { describe, expect, test } from "bun:test";
import { Glob } from "bun";
import { abilityTip, itemTip, shipAbilityTip, unlockTip, upgradeLines, type Tip, type TipLine } from "../../src/client/hud/tooltip";
import { CONTENT, HELM_ABILITIES } from "../../src/shared/content";
import { registerCopy, registeredCopy, registeredSources, type CopyLine, type CopySurface } from "../../src/shared/copy";
import { SOL } from "../../src/shared/space";
import { clientHtmlText } from "../harness/html-text";

// Tables register themselves when their module loads. The lint loads every source file that registers one, so a new table is
// linted without this file knowing about it.
const registers = /\b(registerCopy|copyTable|registerWords)\(/;
for (const file of [...new Glob("src/**/*.ts").scanSync(".")].sort()) {
  if (registers.test(await Bun.file(file).text())) await import(`../../${file}`);
}

/** Every tip the game can build from content, at one level and equipment state: the tooltip surface. */
function generatedTips(): string[] {
  const tips: Tip[] = [];
  const wielder = { level: 5, equipment: [] };
  for (const id of Object.keys(CONTENT.abilities)) tips.push(abilityTip(id, null, wielder) ?? { art: null, title: "", tone: "ability", lines: [] });
  for (const item of Object.values(CONTENT.items)) {
    tips.push(itemTip(item.id));
    if (item.kind === "WEAPON") for (const id of item.abilities) tips.push(abilityTip(id, item.id, wielder) ?? { art: null, title: "", tone: "ability", lines: [] });
  }
  for (const id of Object.keys(CONTENT.ships)) tips.push(unlockTip("HULL", id, 5));
  for (const upgrade of Object.values(CONTENT.upgrades)) tips.push(unlockTip("UPGRADE", upgrade.id, 5), { art: null, title: "", tone: "common", lines: upgradeLines(upgrade, "good") });
  for (const id of Object.keys(CONTENT.rooms)) tips.push(unlockTip("ROOM", id));
  const slots = [
    { kind: "GUNS", name: "Guns", range: 800, cooldownMs: 0, damage: 12, interval: 0.16 },
    { kind: "VOLLEY", name: "Volley", range: 1500, cooldownMs: 12500, damage: 40, missiles: 4 },
    { kind: "JAMMER", name: "Electronics Jammer", range: 1000, cooldownMs: 25000, seconds: 4 },
  ] as const;
  for (const slot of slots) tips.push(shipAbilityTip(slot as never));
  const lines = (line: TipLine) => [line.text, line.right ?? ""].filter(Boolean);
  return [...new Set(tips.flatMap(tip => tip.lines.flatMap(lines)))];
}
registerCopy("generated tooltips", "tooltip", generatedTips);
// Static HTML cannot hold a table: every text node and shown label in it is control copy.
registerCopy("static html", "control", () => clientHtmlText().map(({ text }) => text));

// ------------------------------------------------------------------------------------------------ rules

/** Words the game spells with capitals wherever they appear in interface copy, apart from chat (speech uses everyday words). */
const GAME_TERMS = [...Object.values(CONTENT.resources).map(({ name }) => name), "Shields"];
const LOWER_TERMS = new RegExp(`\\b(${GAME_TERMS.map(term => term.toLowerCase()).join("|")})\\b`);

const words = (text: string) => text.split(/\s+/).map(word => word.replace(/^[("“'#]+|[)”'":,.!?]+$/g, "")).filter(Boolean);

/** Small words a Title Case name keeps lowercase between its first and last word. */
const MINOR = new Set(["a", "an", "and", "the", "of", "in", "on", "at", "to", "for", "with", "from", "by", "or", "as", "vs"]);
/** Words that keep their capitals in a sentence-case label: names the content gives, acronyms and single letters. */
const KEPT = new Set<string>(GAME_TERMS.flatMap(words));
const keepNames = (value: unknown): void => {
  if (!value || typeof value !== "object") return;
  if ("name" in value && typeof value.name === "string") for (const word of words(value.name)) KEPT.add(word);
  for (const inner of value instanceof Map ? value.values() : Object.values(value)) keepNames(inner);
};
keepNames(CONTENT);
keepNames(HELM_ABILITIES);
keepNames(SOL);
// The names the game gives its actions and keys keep their capitals inside a sentence ("Reset Move forward to default keys").
for (const line of registeredCopy()) if (line.source === "action labels" || line.source === "key labels" || line.source === "key caps") for (const word of words(line.text)) KEPT.add(word);
/** A name used as a plural or possessive in a label ("Defeat Maintenance Drones", "Ellis Yard's marker rings") keeps its capital. */
const keeps = (word: string) => [/s$/, /es$/, /'s$/].some(end => KEPT.has(word.replace(end, ""))) || KEPT.has(word) || KEPT.has(word.replace(/ies$/, "y"));

const startsLower = (word: string) => /^\p{Ll}/u.test(word);
const startsUpper = (word: string) => /^\p{Lu}/u.test(word);

type Rule = (text: string, line: CopyLine) => string | undefined;
const everywhere: Record<string, Rule> = {
  "no middle dot": text => text.includes("\u00b7") ? "contains U+00B7" : undefined,
  "no em dash": text => text.includes("\u2014") ? "contains U+2014" : undefined,
  "no semicolon": text => text.includes(";") ? "contains a semicolon" : undefined,
  "units without a space": text => /\d\s(?:m|s|ms|km|Mm|min|%)(?![\p{L}\d])/u.test(text) || /\d\s(?:seconds?|secs?|metres?|meters?|percent)\b/i.test(text)
    ? "puts a space between a figure and its unit" : undefined,
  "sentences of at most 35 words": text => {
    const long = text.split(/(?<=[.!?…”"])\s+/).find(sentence => sentence.split(/\s+/).filter(Boolean).length > 35);
    return long ? `has a sentence of ${long.split(/\s+/).filter(Boolean).length} words` : undefined;
  },
  "warp in lowercase": (text, line) => line.surface !== "name" && /(?<!^|[.!?:]\s+|Quick )\bWarp\b/.test(text)
    ? "capitalises warp inside a sentence (only a clause's first word and Quick Warp keep it)" : undefined,
};
const bySurface: Record<CopySurface, Record<string, Rule>> = {
  feedback: {
    "one line": text => text.includes("\n") ? "spans lines" : undefined,
    "no final period": text => text.endsWith(".") ? "ends in a period" : undefined,
    "capitalised game terms": text => LOWER_TERMS.test(text) ? "spells a game term in lowercase" : undefined,
  },
  chat: {
    // A word that takes a hyphen keeps it (STORY): only a dash, or a hyphen standing in for one between spaces, is refused.
    "no dashes in dialogue": (text, line) => line.source !== "npc greetings" && line.source !== "quest dialogue" ? undefined : /[\u2013\u2014]|\s-\s/.test(text) ? "contains a dash" : undefined,
    "full sentence": text => /^[\p{Lu}“"]/u.test(text) && /[.!?”"…]$/.test(text) ? undefined : "is not a capitalised sentence",
  },
  tooltip: {
    "capitalised game terms": text => LOWER_TERMS.test(text) ? "spells a game term in lowercase" : undefined,
  },
  control: {
    "sentence case": text => {
      const [first, ...rest] = words(text);
      if (first && startsLower(first)) return `starts in lowercase (${first})`;
      const stray = rest.find(word => startsUpper(word) && !keeps(word) && !/^\p{Lu}+\d*$/u.test(word) && word.length > 1);
      return stray ? `capitalises ${stray} mid-label` : undefined;
    },
    "capitalised game terms": text => LOWER_TERMS.test(text) ? "spells a game term in lowercase" : undefined,
  },
  name: {
    "title case": text => {
      const all = words(text);
      const stray = all.find((word, index) => startsLower(word) && !(index > 0 && index < all.length - 1 && MINOR.has(word)));
      return stray ? `leaves ${stray} in lowercase` : undefined;
    },
  },
};

function violations(line: CopyLine): string[] {
  const rules = { ...everywhere, ...bySurface[line.surface] };
  return Object.entries(rules).flatMap(([name, rule]) => {
    const problem = rule(line.text, line);
    return problem ? [`${name}: ${problem}`] : [];
  });
}

/** Lines that break a rule and stand, grouped under why. */
interface Allowed { surface: CopySurface; rule: string; texts: readonly string[] }
const ALLOWED: readonly Allowed[] = [
  // Differences from how the rest of the game reads, which the owner has not decided.
  // A salvage cache, the pad and the friends list's "In space" are sentence case where every other name is Title Case.
  { surface: "name", rule: "title case", texts: ["Salvage cache", "Transporter pad", "In space"] },
  // Mod stat descriptions write the resource in lowercase where tips and refusals capitalise Shields, Focus and Energy.
  { surface: "tooltip", rule: "capitalised game terms", texts: ["Restores shields from damage done.", "Amount of shields restored per minute.",
    "Increases maximum focus.", "Increases focus regeneration.", "Increases maximum energy.", "Increases energy regeneration."] },
  // A food's duration reads "30 min"; cooldown clocks write minutes as "25m" and seconds as "5s".
  { surface: "tooltip", rule: "units without a space", texts: ["+1 Haste for 30 min.", "+1 Critical for 30 min.", "+4 Shields for 30 min.",
    "+7 Shields for 30 min.", "+1 Armour for 30 min.", "+1 Impact for 30 min.", "+2 Impact for 30 min.", "30 min"] },
  // The one tip that joins two clauses with a semicolon, where every other line uses a full stop.
  { surface: "tooltip", rule: "no semicolon", texts: ["Silences the target for 5s, ending any cast under way that can be interrupted. Abilities are refused while it lasts; auto attacks carry on."] },
  // The cabin's helm prompt is Title Case where every other prompt is sentence case; the XP bar and tips write "Level 5"
  // where the vendor, quests and the star map write "level" ("Requires level 5", "Earth, level 3").
  { surface: "control", rule: "sentence case", texts: ["Fly Your Ship", "1,200 / 3,000 XP to Level 5"] },
  // The saved notice is the one system line without a final period.
  { surface: "chat", rule: "full sentence", texts: ["Screenshot saved as Frontier-2026.png"] },
  // The report dialog spells out the unit where every other duration reads "30s".
  { surface: "chat", rule: "units without a space", texts: ["Report limit reached. Wait 30 seconds."] },

  // Not mistakes.
  // Tier is a game term, and keys are named: each keeps its capital.
  { surface: "control", rule: "sentence case", texts: ["Hull, Tier 2", "Esc cancels, Backspace clears",
    "Ctrl, Alt and Meta combinations are unavailable: Esc cancels"] },

  { surface: "control", rule: "sentence case", texts: ["Invite to Party", "Add Friend", "Remove Friend", "Promote to Leader", "Remove from Party",
    "Leave Party", "Disband Party", "Party Invite", "Friend Request", "Trade Invite"] },
  // Starts with a figure.
  { surface: "chat", rule: "full sentence", texts: ["280 characters maximum."] },
];

// ------------------------------------------------------------------------------------------------ tests

const lines = registeredCopy();
const key = (surface: CopySurface, text: string, rule: string) => `${surface}|${rule}|${text}`;
const allowed = new Set(ALLOWED.flatMap(({ surface, rule, texts }) => texts.map(text => key(surface, text, rule))));

describe("player-facing copy follows the rules of its surface", () => {
  test("no registered line breaks its surface's rules unless the allow-list says why", () => {
    const found: string[] = [];
    const seen = new Set<string>();
    for (const line of lines) for (const problem of violations(line)) {
      const rule = problem.slice(0, problem.indexOf(":"));
      seen.add(key(line.surface, line.text, rule));
      if (!allowed.has(key(line.surface, line.text, rule))) found.push(`${line.surface} (${line.source}) "${line.text}" ${problem}`);
    }
    expect([...new Set(found)]).toEqual([]);
    // An allow-list entry that no longer matches a line is stale.
    expect([...allowed].filter(entry => !seen.has(entry))).toEqual([]);
  });
  test("no two tables register under the same source name", () => {
    const sources = registeredSources();
    expect(sources.filter((source, i) => sources.indexOf(source) !== i)).toEqual([]);
  });
});
