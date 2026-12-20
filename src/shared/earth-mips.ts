import type { Ktx2Array } from "./ktx2";

export const EARTH_COARSE_MAX = 512;

/** Select an exact native-BC7 mip suffix near `max`, preferring a finer block-aligned base without resampling. */
export function coarseMap(source: Ktx2Array, max: number = EARTH_COARSE_MAX): Ktx2Array {
  let first = 0;
  while (first < source.levels.length - 1 && Math.max(Math.max(1, source.width >> first), Math.max(1, source.height >> first)) > max) first++;
  while (first > 0 && (Math.max(1, source.width >> first) % 4 || Math.max(1, source.height >> first) % 4)) first--;
  if (Math.max(1, source.width >> first) % 4 || Math.max(1, source.height >> first) % 4)
    throw new Error(`No block-aligned coarse BC7 base in ${source.width}x${source.height}`);
  if (first === 0) return source;
  const width = Math.max(1, source.width >> first), height = Math.max(1, source.height >> first);
  return { ...source, width, height, size: width, levels: source.levels.slice(first) };
}
