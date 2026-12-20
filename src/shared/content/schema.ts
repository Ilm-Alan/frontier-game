// A small exact-schema checker for the content data: every field typed and ranged, unknown keys rejected, and every
// problem reported with the file and the path to it.

export interface ContentIssue { file: string; path: string; message: string }

export class Issues {
  readonly list: ContentIssue[] = [];
  constructor(public file = "") {}
  add(path: string, message: string) { this.list.push({ file: this.file, path, message }); }
}

/** Checks `value` at `path`, reporting into `issues`; returns whether it passed (so callers can skip dependent checks). */
export type Check = (value: unknown, path: string, issues: Issues) => boolean;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const str = (options: { min?: number; max?: number; pattern?: RegExp; prose?: boolean } = {}): Check => (value, path, issues) => {
  const { min = 1, max = 2000, pattern, prose = false } = options;
  if (typeof value !== "string") return issues.add(path, "expected a string"), false;
  if (value.length < min || value.length > max) return issues.add(path, `expected ${min}–${max} characters`), false;
  if (pattern && !pattern.test(value)) return issues.add(path, `"${value}" does not match ${pattern}`), false;
  if (prose && /[—;·]/u.test(value)) return issues.add(path, "player-facing text cannot contain em dashes, semicolons or middle dots"), false;
  return true;
};
/** An UPPER_SNAKE id. */
export const ID = /^[A-Z][A-Z0-9_]*$/;
export const id = str({ max: 64, pattern: ID });
/** A lower-case dotted or dashed cue, icon or model id. */
export const cue = str({ max: 64, pattern: /^[a-z0-9][a-z0-9_.:-]*$/i });
/** A text line a player reads. */
export const text = str({ max: 1200, prose: true });
export const colour = str({ min: 7, max: 7, pattern: /^#[0-9A-F]{6}$/ });

export const num = (min: number, max: number, integer = false): Check => (value, path, issues) => {
  if (typeof value !== "number" || !Number.isFinite(value)) return issues.add(path, "expected a finite number"), false;
  if (integer && !Number.isInteger(value)) return issues.add(path, "expected an integer"), false;
  if (value < min || value > max) return issues.add(path, `${value} is outside ${min}–${max}`), false;
  return true;
};
export const int = (min: number, max: number) => num(min, max, true);
/**
 * A number players read (Shields, Power, ratings, fixed damage): authored whole, so the screen shows the authored value
 * itself. A standing owner rule, not a balance band, so it is a hard check.
 */
export const shown = (min: number, max: number): Check => (value, path, issues) => {
  if (typeof value === "number" && Number.isFinite(value) && !Number.isInteger(value))
    return issues.add(path, `${value} is shown to players and must be a whole number`), false;
  return num(min, max)(value, path, issues);
};
/** A fraction players read as a percentage (passive and Tonic effects): a whole percent. */
export const shownPercent = (min: number, max: number): Check => (value, path, issues) => {
  if (typeof value === "number" && Number.isFinite(value) && Math.abs(value * 100 - Math.round(value * 100)) > 1e-9)
    return issues.add(path, `${value} is shown to players as ${value * 100}% and must be a whole percent`), false;
  return num(min, max)(value, path, issues);
};
export const bool: Check = (value, path, issues) =>
  typeof value === "boolean" ? true : (issues.add(path, "expected true or false"), false);
export const oneOf = (...options: readonly (string | number | null)[]): Check => (value, path, issues) =>
  options.includes(value as string) ? true : (issues.add(path, `expected one of ${options.join(", ")}`), false);
export const vec3: Check = (value, path, issues) => tuple(num(-1e6, 1e6), num(-1e6, 1e6), num(-1e6, 1e6))(value, path, issues);

export function arr(of: Check, min = 0, max = Infinity): Check {
  return (value, path, issues) => {
    if (!Array.isArray(value)) return issues.add(path, "expected an array"), false;
    if (value.length < min || value.length > max) return issues.add(path, `expected ${min}–${max} entries`), false;
    let ok = true;
    value.forEach((entry, index) => { ok = of(entry, `${path}[${index}]`, issues) && ok; });
    return ok;
  };
}
export function tuple(...of: readonly Check[]): Check {
  return (value, path, issues) => {
    if (!Array.isArray(value) || value.length !== of.length) return issues.add(path, `expected ${of.length} entries`), false;
    let ok = true;
    of.forEach((check, index) => { ok = check(value[index], `${path}[${index}]`, issues) && ok; });
    return ok;
  };
}
/** Keys that may be absent end in `?`. Any key not listed is an error. */
export function obj(fields: Readonly<Record<string, Check>>): Check {
  const shape = Object.entries(fields).map(([key, check]) =>
    ({ key: key.replace(/\?$/, ""), optional: key.endsWith("?"), check }));
  const known = new Set(shape.map(({ key }) => key));
  return (value, path, issues) => {
    if (!isRecord(value)) return issues.add(path, "expected an object"), false;
    let ok = true;
    for (const key of Object.keys(value)) if (!known.has(key)) { issues.add(join(path, key), "unknown key"); ok = false; }
    for (const { key, optional, check } of shape) {
      if (!(key in value)) {
        if (!optional) { issues.add(join(path, key), "missing"); ok = false; }
        continue;
      }
      ok = check(value[key], join(path, key), issues) && ok;
    }
    return ok;
  };
}
/** A tagged union: `tag` picks the shape. */
export function union(tag: string, shapes: Readonly<Record<string, Check>>): Check {
  return (value, path, issues) => {
    if (!isRecord(value)) return issues.add(path, "expected an object"), false;
    const shape = shapes[value[tag] as string];
    if (!shape) return issues.add(join(path, tag), `expected one of ${Object.keys(shapes).join(", ")}`), false;
    return shape(value, path, issues);
  };
}
/** A record keyed by a closed set of keys, every key optional. */
export function partial(keys: readonly string[], of: Check): Check {
  return obj(Object.fromEntries(keys.map((key) => [`${key}?`, of])));
}
/** Every key of `keys` present. */
export function full(keys: readonly string[], of: Check): Check {
  return obj(Object.fromEntries(keys.map((key) => [key, of])));
}
/** An authored map; most content uses nonempty ID keys, while colour-channel maps choose their key rule. */
export function record(of: Check, options: { key?: Check; min?: number } = {}): Check {
  const checkKey = options.key ?? id, minimum = options.min ?? 1;
  return (value, path, issues) => {
    if (!isRecord(value)) return issues.add(path, "expected an object"), false;
    const entries = Object.entries(value);
    if (entries.length < minimum)
      return issues.add(path, minimum === 1 ? "expected at least one entry" : `expected at least ${minimum} entries`), false;
    let ok = true;
    for (const [key, entry] of entries) {
      const at = join(path, key);
      ok = checkKey(key, at, issues) && ok;
      ok = of(entry, at, issues) && ok;
    }
    return ok;
  };
}

function join(path: string, key: string) {
  return path ? `${path}.${key}` : key;
}
