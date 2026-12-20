// The one person model's colours: fourteen slots, each a free RGB colour (a player's
// chosen at creation, an NPC's or crew member's authored in content). Every paint channel of the suit takes its slot's
// colour or a shade derived from it, so a few slots dress the whole suit coherently. Armour never changes them.

/** The slots in the creation list's order. */
export const SUIT_SLOTS = [
  "helmet", "helmetAccent", "crest", "visor", "body", "bodyAccent", "pack", "shoulders", "legs", "legsAccent", "knees", "gloves",
  "boots", "lights",
] as const;
export type SuitSlot = (typeof SUIT_SLOTS)[number];
/** A colour as `#RRGGBB`, upper case. */
export type Rgb = string;
/** A person's suit colours: one per slot. */
export type SuitColours = { readonly [S in SuitSlot]: Rgb };

/** How a channel's colour comes from its slot's. */
export type SuitShade = "liner" | "pouch" | "toe" | "sole" | "metal" | "webbing";
/**
 * Each paint channel of the suit (build/person/suit): the slot it follows and the shade it takes of it, if any. Liners
 * (the collar, pad backings, the pack's saddle and skid, the helmet's jaw liner) are the body darkened; straps are an
 * accent as webbing and fittings an accent as metal.
 */
export const SUIT_CHANNELS = {
  helmet: { slot: "helmet" }, helmet_metal: { slot: "helmetAccent", shade: "metal" }, crest: { slot: "crest" }, visor: { slot: "visor" },
  body: { slot: "body" }, body_liner: { slot: "body", shade: "liner" },
  body_accent: { slot: "bodyAccent" }, body_strap: { slot: "bodyAccent", shade: "webbing" }, body_metal: { slot: "bodyAccent", shade: "metal" },
  pack: { slot: "pack" }, shoulders: { slot: "shoulders" },
  legs: { slot: "legs" }, legs_pouch: { slot: "legs", shade: "pouch" },
  legs_accent: { slot: "legsAccent" }, legs_strap: { slot: "legsAccent", shade: "webbing" }, legs_metal: { slot: "legsAccent", shade: "metal" },
  knees: { slot: "knees" }, gloves: { slot: "gloves" },
  boots: { slot: "boots" }, boots_toe: { slot: "boots", shade: "toe" }, boots_sole: { slot: "boots", shade: "sole" },
  lights: { slot: "lights" },
} as const satisfies Readonly<Record<string, { slot: SuitSlot; shade?: SuitShade }>>;
export type SuitChannel = keyof typeof SUIT_CHANNELS;
export const isSuitChannel = (name: string): name is SuitChannel => Object.hasOwn(SUIT_CHANNELS, name);
/** The slot `channel` follows. */
export const channelSlot = (channel: SuitChannel): SuitSlot => SUIT_CHANNELS[channel].slot;

// ---- colour arithmetic --------------------------------------------------------------------------------------------

const RGB = /^#[0-9A-F]{6}$/;
/** Whether `value` is a colour as `#RRGGBB`, upper case. */
export const isRgb = (value: unknown): value is Rgb => typeof value === "string" && RGB.test(value);
/** A colour's channels, 0–255. */
export const rgbOf = (hex: Rgb): [number, number, number] =>
  [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
/** Channels (rounded, clamped to 0–255) as `#RRGGBB`. */
export const hexOf = (rgb: readonly number[]): Rgb =>
  `#${rgb.slice(0, 3).map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
/** Hue (degrees), saturation and lightness (0–1). */
export function hslOf(hex: Rgb): [number, number, number] {
  const [r, g, b] = rgbOf(hex).map(v => v / 255) as [number, number, number];
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
export function hexOfHsl(h: number, s: number, l: number): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return hexOf([r, g, b].map(v => (v + m) * 255));
}
/** Darker by `k`: every channel scaled toward black. */
const darker = (hex: Rgb, k: number): Rgb => hexOf(rgbOf(hex).map(v => v * (1 - k)));
/** Lighter by `k` of HSL lightness, keeping hue and saturation (mixing toward white would grey dark browns). */
function lighter(hex: Rgb, k: number): Rgb {
  const [h, s, l] = hslOf(hex);
  return hexOfHsl(h, s, Math.min(0.95, l + k));
}
/** Gold's hue: warm accents are drawn toward it as metal, where copper, brass and gold all sit. */
const GOLD_HUE = 40;
/**
 * An accent as metal: lighter and a touch less saturated; a warm accent (within 50° of gold) is drawn 85% of the way to
 * gold's hue, so the default vermilion reads brass. Other hues keep theirs (a blue accent gives blued steel).
 */
function metal(hex: Rgb): Rgb {
  let [h, s, l] = hslOf(hex);
  const d = ((GOLD_HUE - h + 540) % 360) - 180;
  if (Math.abs(d) < 50) h = (h + d * 0.85 + 360) % 360;
  return hexOfHsl(h, Math.min(s, 0.7) * 0.95, 0.42 + l * 0.25);
}
/** An accent as strap webbing: much darker and mostly grey, so straps stay a dark under-layer that keeps the hue. */
function webbing(hex: Rgb): Rgb {
  const [h, s, l] = hslOf(hex);
  return hexOfHsl(h, s * 0.35, Math.max(0.12, l * 0.48));
}
/** Each shade from its slot's colour. */
const SHADES: Readonly<Record<SuitShade, (hex: Rgb) => Rgb>> = {
  liner: hex => darker(hex, 0.25), pouch: hex => lighter(hex, 0.08), toe: hex => lighter(hex, 0.15), sole: hex => darker(hex, 0.75),
  metal, webbing,
};
/** The colour `channel` wears in `colours`. */
export function suitColour(channel: SuitChannel, colours: SuitColours): Rgb {
  const paint: { slot: SuitSlot; shade?: SuitShade } = SUIT_CHANNELS[channel];
  const hex = colours[paint.slot];
  return paint.shade ? SHADES[paint.shade](hex) : hex;
}

// ---- sets -----------------------------------------------------------------------------------------------------------

/**
 * Two-tone working colours, the default worker's pattern and the shot tool's quick `--colours P,T` and lineup:
 * `primary` over the cloth, crest and pack, `trim` over the helmet's shell, the pads and the bands; brass fittings, a
 * dark visor, undersuit gloves, leather boots and amber lights. Authored people wear full sets (content/uniforms.ts).
 */
export function twoTone(primary: Rgb, trim: Rgb): SuitColours {
  return {
    helmet: trim, helmetAccent: "#B8412E", crest: primary, visor: "#0C1218", body: primary, bodyAccent: trim, pack: primary,
    shoulders: trim, legs: primary, legsAccent: trim, knees: trim, gloves: "#3A3436", boots: "#2C221A", lights: "#FFB444",
  };
}
/** The default worker: a charcoal suit with vermilion pads and bands under a charcoal helmet with a vermilion crest. */
export const DEFAULT_COLOURS: SuitColours = { ...twoTone("#41464E", "#B8412E"), helmet: "#41464E", crest: "#B8412E" };

/** Whether `value` is a full set of suit colours: every slot, nothing else, each `#RRGGBB`. */
export function isSuitColours(value: unknown): value is SuitColours {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return keys.length === SUIT_SLOTS.length && SUIT_SLOTS.every(slot => Object.hasOwn(value, slot) && isRgb((value as Record<string, unknown>)[slot]));
}

// ---- the picker's swatches and a random scheme ---------------------------------------------------------------------

/** The creation picker's swatches: one tuned colour per colour people ask for, a touch dusty so enamel and cloth both hold it. */
export const SUIT_SWATCHES = [
  ["Red", "#A3352A"], ["Vermilion", "#B8412E"], ["Orange", "#D2742C"], ["Amber", "#E0A63A"], ["Lime", "#9DB84A"], ["Green", "#5F8C4A"],
  ["Forest", "#2A4A2E"], ["Teal", "#2F7A72"], ["Sky", "#6E9FCB"], ["Blue", "#3D6690"], ["Navy", "#1C2D4A"], ["Purple", "#6A4E94"],
  ["Magenta", "#A2407E"], ["Pink", "#D98AA0"], ["Brown", "#6B4E32"], ["Tan", "#B89B6E"], ["Cream", "#E6D8BC"], ["White", "#EEEAE2"],
  ["Silver", "#B9C0C6"], ["Charcoal", "#41464E"], ["Black", "#16181B"],
] as const satisfies readonly (readonly [string, Rgb])[];
const swatch = (name: (typeof SUIT_SWATCHES)[number][0]): Rgb => SUIT_SWATCHES.find(([n]) => n === name)![1];

/** The random scheme's pools: base colours for the cloth, shell colours, bright accents, and the fixed-purpose slots. */
const RANDOM = {
  base: ["Navy", "Forest", "Charcoal", "Brown", "Tan", "Cream", "White", "Silver", "Black", "Blue", "Teal", "Purple", "Red", "Green"],
  accent: ["Red", "Vermilion", "Orange", "Amber", "Lime", "Green", "Teal", "Sky", "Blue", "Purple", "Magenta", "Pink", "White", "Cream"],
  neutral: ["Charcoal", "Black", "Brown", "Tan", "Cream", "White", "Silver", "Navy"],
  gloves: ["#3A3436", "#16181B", "#41464E", "#6B4E32", "#2C221A", "#B89B6E"],
  boots: ["#2C221A", "#16181B", "#41464E", "#6B4E32", "#3A2A1E", "#1C2D4A"],
  /** Visor tints: dark enough to read as glass (lightness at most 0.14). */
  visor: ["#0C1218", "#0E1A2A", "#1E140A", "#0C1A14", "#170F22", "#1A1A1C", "#200C0C"],
  /** Lights: bright enough to read lit (lightness at least 0.6). */
  lights: ["#FFB444", "#5FE0E8", "#7CF08A", "#FFF2D6", "#FF7A4D", "#C69BFF", "#FFE066", "#7FB8FF"],
  /** Helmet fitting sources: warm accents give brass and copper, silver gives chrome, charcoal gunmetal. */
  fittings: ["#B8412E", "#A3352A", "#D2742C", "#E0A63A", "#B9C0C6", "#41464E", "#6B4E32"],
} as const;

/**
 * A pleasing random scheme for all fourteen slots: a base colour for the cloth, a shell colour for the helmet and pads
 * and a bright accent for the crest and bands, laid out by one of a few patterns; sometimes a colour is nudged off its
 * swatch to a free one. The visor stays dark glass and the lights stay bright.
 */
export function randomColours(random: () => number): SuitColours {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length) % list.length]!;
  const named = (list: readonly (typeof SUIT_SWATCHES)[number][0][], not: readonly Rgb[] = []): Rgb => {
    const free = list.map(swatch).filter(hex => !not.includes(hex));
    return pick(free.length ? free : list.map(swatch));
  };
  /** Sometimes a free colour near a swatch: its hue turned up to 14°, its saturation and lightness nudged. */
  const loose = (hex: Rgb): Rgb => {
    if (random() >= 0.3) return hex;
    const [h, s, l] = hslOf(hex);
    const nudge = (span: number) => (random() * 2 - 1) * span;
    return hexOfHsl((h + nudge(14) + 360) % 360, Math.max(0, Math.min(1, s + nudge(0.08))), Math.max(0.06, Math.min(0.92, l + nudge(0.06))));
  };
  const base = loose(named(RANDOM.base));
  const shell = loose(named([...RANDOM.neutral, ...RANDOM.base], [base]));
  const accent = loose(named(RANDOM.accent, [base, shell]));
  const pattern = Math.floor(random() * 4);
  const [helmet, pads, legs, pack, crest, bands] =
    pattern === 0 ? [shell, shell, base, base, accent, accent] // the worker: base cloth, shell helmet and pads
      : pattern === 1 ? [base, accent, base, shell, accent, shell] // pads in the accent, the pack in the shell
        : pattern === 2 ? [shell, shell, shell, base, accent, accent] // legs in the shell colour
          : [accent, shell, base, base, shell, accent]; // a bright helmet over a quiet suit
  return {
    helmet, helmetAccent: pick(RANDOM.fittings), crest, visor: pick(RANDOM.visor), body: base, bodyAccent: bands, pack, shoulders: pads,
    legs, legsAccent: bands, knees: pads, gloves: pick(RANDOM.gloves), boots: pick(RANDOM.boots), lights: pick(RANDOM.lights),
  };
}
