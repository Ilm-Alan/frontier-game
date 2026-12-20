/** Stable 32-bit FNV-1a over UTF-16 code units, optionally continuing an existing hash. */
export function fnv1a(key: string, basis = 0x811c9dc5): number {
  let hash = basis;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export type Seed = string | number;
export type Random = () => number;

/**
 * mulberry32: replayable uniform draws in [0, 1). Never use this for live gameplay dice.
 *
 * A numeric seed is truncated to its 32-bit integer state, so a fractional seed silently collapses: `random(0.37)`
 * and `random(0.91)` both become state 0 and yield the same stream, and a seed drawn as `Math.random()` gives one
 * constant stream for every draw. Numeric seeds are therefore whole numbers; anything continuous is hashed from its
 * textual form (a float's string keeps its digits), which is the same route string seeds already take.
 */
export function random(seed: Seed): Random {
  let state = typeof seed === "number" ? (Number.isInteger(seed) ? seed : fnv1a(String(seed))) : fnv1a(seed);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
