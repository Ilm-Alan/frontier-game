// The painted images placed in the world as image decals (src/engine/pack-format.ts PackDecal, mark `image`): posters,
// signs painted on walls. Each is a PNG in assets/paintings named `artName("decal", id)` at its source size [width, height]
// (build/client/raster.ts ships it smaller), and covers its decal's box.
export const DECAL_PAINTINGS = {
  /** Gantry Works' foundry recruitment poster, on the Gantry dock office's west wall. */
  GANTRY_WORKS_POSTER: [1024, 1536],
} as const satisfies Readonly<Record<string, readonly [number, number]>>;
export type DecalPaintingId = keyof typeof DECAL_PAINTINGS;
