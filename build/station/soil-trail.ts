import { DECAL_ONTO, type PackDecal } from "../../src/engine/pack-format";
import type { RoomLayout } from "../../src/shared/world";
import { rounded } from "./decals";

type Point = readonly [x: number, z: number];

/** The crumbs' line from the pit's door side toward the terrace door (world x, z), each leg thinner than the last. */
const TRAIL: readonly Point[] = [[3.7, 25.3], [3.1, 24], [2.5, 22.5]];
/** A leg's band: `width` across, its soft edge, its box's depth; how heavy the soil lies on each leg in turn. */
const BAND = { width: 0.32, feather: 0.12, depth: 0.05, amounts: [0.7, 0.4] } as const;
/** Where soil lies spilled: the pit's edge where Nine climbs out, and before its crates. [x, z, across]. */
const SPILLS: readonly (readonly [x: number, z: number, size: number])[] = [[3.8, 25.15, 0.5], [-9.3, -21.8, 0.8]];

/**
 * A soil mark centred at (x, z) on the floor at `y`, `along` long on the floor direction (dx, dz), `across` wide; its
 * soft edge at most a quarter of its width, or a narrow print would feather away to nothing.
 */
function soil(x: number, z: number, y: number, dx: number, dz: number, along: number, across: number, amount: number): PackDecal {
  const length = Math.hypot(dx, dz), ux = dx / length, uz = dz / length;
  // u along the run, v across it, so u × v is up (as decals.ts floorDecal lays its own).
  return {
    center: [x, y, z], u: [ux, 0, uz], v: [uz, 0, -ux], half: [along / 2, across / 2, BAND.depth], onto: DECAL_ONTO.floor,
    feather: Math.min(BAND.feather, across / 4), mark: { kind: "wear", cause: "soil", shape: rounded(along, across, across / 2), amount },
  };
}

/** The soil on a room's `floor`: each mark centred on it. */
export function soilTrail(floor: RoomLayout["floor"]): PackDecal[] {
  const { minX, maxX, minZ, maxZ, y } = floor;
  const inside = (x: number, z: number) => x >= minX && x <= maxX && z >= minZ && z <= maxZ;
  const legs = TRAIL.slice(1).map((to, i) => {
    const from = TRAIL[i]!, dx = to[0] - from[0], dz = to[1] - from[1];
    return { at: [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2] as Point, mark: soil((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, y, dx, dz, Math.hypot(dx, dz) + BAND.width, BAND.width, BAND.amounts[i]!) };
  });
  const spills = SPILLS.map(([x, z, size]) => ({ at: [x, z] as Point, mark: soil(x, z, y, 1, 0.4, size, size * 0.8, 1) }));
  return [...legs, ...spills].filter(({ at }) => inside(at[0], at[1])).map(({ mark }) => mark);
}
