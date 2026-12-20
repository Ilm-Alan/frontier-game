// What the bake's parts share (unit.ts lays a room out, kernels.ts traces it, surface.ts reads its charts): the layout
// of a chart's record, the rays a stage takes and the sky's plain inputs.
import type { SkyLight } from "../../src/shared/space-sky";

/** A chart's record in unit.ts's `charts`: offsets of its fields, and its flags. */
export const C = {
  /** Normal, u axis, v axis (3 each), the plane's distance (P·n). */
  N: 0, U: 3, V: 6, D: 9,
  FLAGS: 10,
  /** The light and coarse grids: texel along u and v (m), origin (2, chart coordinates), width, height, then the
   *  light's place in its atlas (x, y), the coarse one's first texel in the coarse arrays (and a spare). */
  LIGHT: 11, COARSE: 19,
  /** The sun's cells: cell size (m), origin (s0, t0), cells along u and v, the first in `sunCells` (−1 none), spare. */
  SUN: 27,
  /** The first of its triangles in `chartTriangles`, and how many. */
  TRIANGLES: 35,
  /** Where the sun falls on it (chart coordinates: min s, min t, max s, max t), from `classify`. */
  SUN_EXTENT: 37,
  /** Its seed: its room (ZONE_ROOMS index) × SEED_ROOM + its index among that room's charts, the same whatever
   *  scene it is baked in, so a texel draws the same random numbers in every bake. */
  SEED: 41,
  FLOATS: 42,
  /** Flags: it faces no room (its hemisphere is mostly open space); the sun reaches some of it; it is a neighbour's,
   *  in the scene only for the light it passes into the room baked (a few rays only). */
  OUTSIDE: 1, SUNLIT: 2, DIM: 4,
} as const;

/** C.SEED's room stride: more charts than any room has. */
export const SEED_ROOM = 1 << 17;

/** Room seeds occupy stable strides; an exterior's single placement owns the full exact-f32 index range. */
export function chartSeed(room: number, chart: number, exterior = false): number {
  if (!exterior && chart >= SEED_ROOM) throw new Error(`bake: placement ${room} has over ${SEED_ROOM} charts`);
  const seed = exterior ? chart : room * SEED_ROOM + chart;
  if (seed >= 1 << 24) throw new Error("bake: chart seed exceeds exact float32 integers");
  return seed;
}

/**
 * The bounce on curved charts is smoothed across their neighbours (unit.ts `smoothCurved`): over the covered texels
 * of the room's curved charts within this many of a texel's own light texels of it, whose normals stand within
 * CURVED_COS of its own. Each small chart of a hull draws its own gather noise, and a chart's own smoothing stops at
 * its edge, so without it a smooth hull's bounce steps from facet to facet.
 */
export const CURVED_REACH = 2;
export const CURVED_COS = 0.9;

/** The bucket of cell (i, j, k) in a hash of `mask + 1` buckets (unit.ts `smoothCurved`). */
export function curvedBucket(i: number, j: number, k: number, mask: number): number {
  return ((Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(k, 83492791)) >>> 0) & mask;
}

/** How many rays each stage takes (unit.ts `QUALITY`). */
export interface Quality {
  /** The share of a chart's hemisphere that escapes to open space over which it faces no room. */
  outside: number;
  coarseSun: number;
  coarseLamp: number;
  coarseRays: number;
  bounces: number;
  gatherRays: number;
  lampRays: number;
  /** Rays over the sun's disc for a sun tile's texel and for the classification's probes; the penumbra's error is the Vogel spiral's discrepancy, about n^-0.8. */
  sunRays: number;
  probeRays: number;
  backfaceShare: number;
}

/** Station-local exterior light: the sun, the sky's radiance (shared/space-sky.ts) and the exposure its emitters' display levels are read over; rooms omit it and keep their original model. */
export interface ExteriorEnvironment extends SkyLight {
  sun: [number, number, number];
  sunTan: number;
  exposure: number;
}
/** Plain evaluated sky input. The baker must never load world content to construct a view. */
export interface RoomSky {
  sunDirection: [number, number, number];
  sunAngularRadius: number;
  bodies: readonly { kind: string; center: [number, number, number]; radius: number; toSun: [number, number, number] }[];
}
