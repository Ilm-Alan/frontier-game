// Seeded randomness. Nothing under build/ reads Math.random or the clock for content.

/** A seed: a key, or the 32-bit FNV-1a hash a key produced (a fixed seed that outlives a renamed key). */
export type Seed = string | number;

/** 32-bit FNV-1a over the UTF-16 code units of `key`, continuing from `basis` (a fixed seed, or an earlier key's hash). */
export function fnv1a(key: string, basis = 0x811c9dc5): number {
  let hash = basis;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** The seed of `${seed}${suffix}`: the same hash whether `seed` is the key or its hash. */
export const seedWith = (seed: Seed, suffix: string): Seed => (typeof seed === "number" ? fnv1a(suffix, seed) : `${seed}${suffix}`);

/**
 * mulberry32(fnv1a(key)): uniform in [0, 1). Key every choice as `${assetId}:${part.name}`; a number is a fixed seed,
 * used as it is.
 */
export function rng(key: Seed): () => number {
  let state = typeof key === "number" ? key : fnv1a(key);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
