// Flat shapes in their own plane about their own centre: a decal's mark (src/engine/pack-format.ts PackDecal, in
// metres across its box's u and v) and a painted stamp (in its stamp's units).

/** A polygon's points at most: what a decal record holds (src/engine/decal.ts). */
export const SHAPE_POINTS = 8;

export type Shape2D =
  | { kind: "polygon"; points: readonly (readonly [number, number])[] }
  | { kind: "circle"; radius: number }
  | { kind: "roundRect"; w: number; h: number; r: number };
