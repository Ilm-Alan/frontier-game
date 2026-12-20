import { copyTable, say, template } from "./copy";
// Where a figure becomes player-facing text: counts, credits, percentages, durations, distances and speeds. Small whole numbers
// that need no rounding (a level, a tier, a slot count, a stack limit) are interpolated directly by the registered template that
// words them (about 40 in the copy tables), not routed through here.
// Each kind has one default rounding. A site whose output differs from the default names its shape, so every divergence
// from the default stays visible here and in grep; the divergences are for the owner to decide, one answer per kind.
// Units follow the figure with no space ("40m", "5.5s", "10%"); only the word units (credits, XP) take one.

// -------------------------------------------------------------------------------------------------- numbers

/** A figure trimmed to at most one decimal: 5, 5.5. */
export const tenths = (n: number) => `${Number(n.toFixed(1))}`;

/** What a count rounds to: to the nearest whole, up (never overstating what is left to spend), or down (what remains). */
export type Rounding = "nearest" | "up" | "down";
const WHOLES = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
/** A whole count with thousands separators: "1,284". */
export function count(n: number, rounding: Rounding = "nearest"): string {
  return WHOLES.format(rounding === "up" ? Math.ceil(n) : rounding === "down" ? Math.floor(n) : n);
}

/** A hit's or bonus's size as the numbers over a target and in tips round it: whole, no separators ("1284"). */
export const hitNumber = (n: number) => String(Math.round(n));

/** An XP float over a target, as the combat text shows it: "+40 XP". The amount is whole already and takes no separators. */
export const xpFloat = (amount: number) => `+${amount} XP`;

const DURATION_TIPS = copyTable("duration tips", "tooltip", { MINUTES: template((n: number) => `${n} min`, [30]) });

/** A food's or drink's lasting time, as its tooltip has always read it: "30 min". Cooldown clocks write minutes as "25m" (`countdown`). */
export const minutes = (n: number) => say(DURATION_TIPS, "MINUTES", n);

/**
 * An item stack as prose: the name alone for one, else the count and the plural name ("4 Fuse Clips"). Names that already
 * end in a plural or a mass noun ("Scrap Ore", "Fibreglass") keep their form.
 */
export function counted(name: string, n: number): string {
  if (n === 1) return name;
  if (/(s|Ore|glass)$/.test(name)) return `${n} ${name}`;
  return `${n} ${/(x|ch|sh)$/.test(name) ? `${name}es` : /[^aeiou]y$/.test(name) ? `${name.slice(0, -1)}ies` : `${name}s`}`;
}

// -------------------------------------------------------------------------------------------------- credits

/** The word for the currency; a plain-prose amount is `amountWords`. */
export const CREDITS_WORD = "credits";
export type AmountUnit = "CREDITS" | "XP";

/** An amount of credits or XP as digits: its magnitude rounded to a whole, with thousands separators, e.g. "1,284". */
export const amountDigits = (amount: number) => count(Math.round(Math.abs(amount)));

const ABBREVIATIONS = [[1e9, "B"], [1e6, "M"], [1e3, "K"]] as const;
/**
 * Shortens the amount to tenths of a thousand, million or billion, truncated so it never overstates: "12.3K", "1.2M",
 * whole from 100 up ("999K" for 999,999). Under 1,000 it is in full. Capitals keep "M" apart from metres.
 */
export function abbreviate(amount: number): string {
  const whole = Math.round(Math.abs(amount));
  for (const [size, suffix] of ABBREVIATIONS) if (whole >= size) {
    const tenthsOfSize = Math.trunc(whole * 10 / size);
    return `${tenthsOfSize >= 1000 ? count(Math.trunc(tenthsOfSize / 10)) : tenthsOfSize / 10}${suffix}`;
  }
  return String(whole);
}

/** An amount in prose and accessible labels: "1,284 credits", "1 credit" or "40 XP". */
export const amountWords = (amount: number, unit: AmountUnit) =>
  unit === "XP" ? `${amountDigits(amount)} XP` : `${amountDigits(amount)} ${Math.round(Math.abs(amount)) === 1 ? "credit" : CREDITS_WORD}`;

// -------------------------------------------------------------------------------------------------- percent

/**
 * How a fraction reads as a percentage:
 * - `trimmed` (default): to two decimals, trailing zeros dropped ("12.5%", "10%");
 * - `tenths`: to one decimal, trailing zero dropped, as ability tooltips read ("5.5%", "10%");
 * - `fixed`: always one decimal, as the character sheet reads ("10.0%");
 * - `up`: whole, rounded up, so any amount left reads at least 1% (bars and frames);
 * - `nearest`: whole, to the nearest (settings).
 */
export type PercentShape = "trimmed" | "tenths" | "fixed" | "up" | "nearest";
export function percent(fraction: number, shape: PercentShape = "trimmed"): string {
  const points = fraction * 100;
  switch (shape) {
    case "trimmed": return `${Number(points.toFixed(2))}%`;
    case "tenths": return `${tenths(points)}%`;
    case "fixed": return `${points.toFixed(1)}%`;
    case "up": return `${Math.ceil(points)}%`;
    case "nearest": return `${Math.round(points)}%`;
  }
}

// -------------------------------------------------------------------------------------------------- durations

/**
 * How a span in seconds reads:
 * - `tenths` (default): to one decimal, trailing zero dropped ("2.5s", "30s");
 * - `hundredths`: to two decimals, trailing zeros dropped ("0.25s");
 * - `fixed`: always two decimals, as a race best reads ("12.30s");
 * - `up`: whole, rounded up (a log-out that has 0.2 s left reads 1s).
 */
export type SecondsShape = "tenths" | "hundredths" | "fixed" | "up";
export function seconds(s: number, shape: SecondsShape = "tenths"): string {
  switch (shape) {
    case "tenths": return `${tenths(s)}s`;
    case "hundredths": return `${Number(s.toFixed(2))}s`;
    case "fixed": return `${s.toFixed(2)}s`;
    case "up": return `${Math.ceil(s)}s`;
  }
}

/**
 * A running cooldown's or timer's words, whole seconds rounded up, tenths in the last three, minutes from sixty seconds.
 * `icon` is the bare count over art ("16", "2.0", "25m"); `tip` carries its unit in a tooltip row ("16s", "2.0s", "25m").
 * The minute is "m", the same letter as metres elsewhere; it is long-standing, and a divergence for the owner to decide.
 */
export function countdown(ms: number, form: "icon" | "tip" = "icon"): string {
  if (ms >= 60_000) return `${Math.ceil(ms / 60_000)}m`;
  const text = ms >= 3_000 ? String(Math.ceil(ms / 1000)) : (Math.ceil(ms / 100) / 10).toFixed(1);
  return form === "tip" ? `${text}s` : text;
}

/** A round-trip or other short span in whole milliseconds: "42ms". */
export const millis = (ms: number) => `${Math.round(ms)}ms`;

/** "0:45.21" (or "1:04.623" with `digits` 3): a race clock in minutes, seconds, hundredths (thousandths). */
export function raceClock(ms: number, digits: 2 | 3 = 2): string {
  const unit = digits === 3 ? 1 : 10;
  const ticks = Math.floor(Math.max(0, ms) / unit);
  const perSecond = 1000 / unit;
  const minutes = Math.floor(ticks / (60 * perSecond)), secs = Math.floor(ticks / perSecond) % 60, part = ticks % perSecond;
  return `${minutes}:${String(secs).padStart(2, "0")}.${String(part).padStart(digits, "0")}`;
}

/** A split in seconds ("−0.42s"), as a finish report reads it against the best. */
export const raceSplitSeconds = (ms: number) => `${raceSplit(ms).text}s`;
export interface RaceSplit { text: string; tone: "AHEAD" | "BEHIND" | "LEVEL" }
/** A split against the best: "−0.42" ahead (green), "+1.07" behind (red), "±0.00" level; hundredths, rounded. */
export function raceSplit(ms: number): RaceSplit {
  const hundredths = Math.sign(ms) * Math.round(Math.abs(ms) / 10);
  if (hundredths === 0) return { text: "±0.00", tone: "LEVEL" };
  const abs = Math.abs(hundredths);
  const text = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
  return hundredths < 0 ? { text: `−${text}`, tone: "AHEAD" } : { text: `+${text}`, tone: "BEHIND" };
}

// -------------------------------------------------------------------------------------------------- distances

/**
 * How a length in metres reads:
 * - `tenths` (default): ability ranges and radii on the ground, to one decimal, trailing zero dropped ("12.5m");
 * - `whole`: a world marker's range, to the nearest metre, never kilometres ("12000m");
 * - `space`: honest authored metres at any scale, only the unit changes: "1,234m", "12.3km", "123,456km", "1.5Mm";
 * - `chart`: the star chart's far places in whole kilometres from a kilometre up ("12,000km"; under it, as `space`).
 */
export type DistanceShape = "tenths" | "whole" | "space" | "chart";
export function distanceText(metres: number, shape: DistanceShape = "tenths"): string {
  switch (shape) {
    case "tenths": return `${tenths(metres)}m`;
    case "whole": return `${Math.round(metres)}m`;
    case "chart": return metres < 1000 ? distanceText(metres, "space") : `${count(metres / 1000)}km`;
    case "space":
      if (Math.round(metres / 1000) >= 10_000) return `${Number((metres / 1_000_000).toFixed(2)).toLocaleString("en-US")}Mm`;
      if (metres < 10000) return `${count(metres)}m`;
      if (metres < 100000) return `${(metres / 1000).toFixed(1)}km`;
      return `${count(metres / 1000)}km`;
  }
}

/**
 * A ship's speed as the helm reads it, whole metres per second, and what docking and Warp judge it by, so the readout
 * never shows a speed they disagree with. Speeds at whole throttle steps fall exactly between two readings (94.5), where
 * float and wire noise a million times smaller than a reading would otherwise tip the number back and forth; the speed is
 * taken to the millimetre first, finer than any real change a pilot could read.
 */
export const speedReading = (metresPerSecond: number) => Math.round(Math.round(metresPerSecond * 1000) / 1000);

/** A ship's speed as text: its reading in m/s, or from 2000 m/s up, km/s to a tenth. */
export function shipSpeed(metresPerSecond: number): { value: string; unit: "m/s" | "km/s" } {
  const reading = speedReading(metresPerSecond);
  return reading >= 2000
    ? { value: (Math.round(metresPerSecond * 1000) / 1000 / 1000).toFixed(1), unit: "km/s" }
    : { value: String(reading), unit: "m/s" };
}
