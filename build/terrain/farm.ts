// The farm: the co-op's out-farm on Tycho's east floor beside the trench, set down from the settlement kit
// (build/settlement/kit.ts) in the co-op's dress.
//
// The brief. The families farmed two ways here: plums under a big dome, and row crops in beds under two long
// glasshouses (build/settlement/glasshouse.ts), reaped by machines and stored in a silo. The livestock lived below, in
// the lava tube whose collapsed roof is the trench; the way down is a skylight through the roof that still stands
// south of the ford (build/terrain/tube.ts). Three months ago the harvesters walked off their work and turned on
// anything standing. The dome was holed and its trees died; the beds were cut to stubble and never sown again, and
// the harvesters still work them under the broken glass. One family still keeps the farmhouse lit. So the farm reads
// from the road as two glass ranges either side, a silo and a broken dome against the sky, and one can with its lamps on.
import type { AssetDocument } from "../core/mesh";
import { withManifoldScope } from "../core/manifold";
import type { AssetId } from "../core/types";
import { glasshouse, Panes, type Glasshouse } from "../settlement/glasshouse";
import { crate, dome, drums, field, habitat, mast, pipe, silo, tank, wreck } from "../settlement/kit";
import { COOP, Yard } from "../settlement/yard";
import type { Terrain } from "../../src/shared/terrain";

/** The fields of beds: from x0 to x1, the first row's z, how many rows and how far apart. */
const FIELDS = {
  south: { x0: 368, x1: 440, z: 262, rows: 6, pitch: 6 },
  west: { x0: 331, x1: 375, z: 170, rows: 5, pitch: 6 },
} as const;

/**
 * The glasshouses over the fields, each six metres clear of its beds all round, or more: walls' lines, doors, the bay
 * a harvester broke out of (open as a door is) and where the plant room stands. The south house's north door faces
 * the farmhouse across the road, its plant room at its east gable by the trench; the west house stands north of the
 * silo, its south door toward the yard and its plant room at its west gable.
 */
export const FARM_GLASSHOUSES = {
  south: {
    x0: 362, x1: 446, z0: 255, z1: 299,
    doors: [{ side: "west", x: 362, z: 277, wide: 5 }, { side: "east", x: 446, z: 277, wide: 5 }, { side: "north", x: 401, z: 255, wide: 5.7 }],
    breach: { side: "south", x: 431, z: 299, wide: 5.7 },
    plant: { side: "east", z: 263.25 }, name: "HOUSE 2",
  },
  west: {
    x0: 326, x1: 380, z0: 164, z1: 200,
    doors: [{ side: "west", x: 326, z: 179, wide: 5 }, { side: "east", x: 380, z: 179, wide: 5 }, { side: "south", x: 365, z: 200, wide: 5.7 }],
    breach: { side: "north", x: 341, z: 164, wide: 5.7 },
    plant: { side: "west", z: 192.3 }, name: "HOUSE 1",
  },
} as const satisfies Record<keyof typeof FIELDS, Glasshouse>;

/** Sets the farm down in `yard`. */
function build(yard: Yard, panes: Panes): void {
  const at = (x: number, z: number, yaw = 0) => yard.piece("farm-yard", x, z, yaw);
  // The farmhouse north of the road, its door east to its yard; its mast, tank and stores; the silo behind it.
  habitat(yard.piece("farm-house", 398, 212), { length: 12, radius: 2.8 }, "farm-house");
  mast(at(411, 221, Math.atan2(-(214 - 221), 406 - 411)), 10);
  tank(at(386.4, 219.5));
  pipe(yard, "farm-yard", [[388.7, 219.5], [390.5, 219.5], [390.5, 216.4], [392.4, 216.4]], [1]);
  silo(at(384, 205));
  crate(at(412, 208, 0.4), 1.3, 1.3, "shell"); crate(at(414.3, 209.3, 0.9), 1.3, 1.1, "wood");
  drums(at(409.5, 205.5, 0.3), 4, ["trim", "frame"], "farm");
  // The plum dome, holed, its door west to the yard.
  dome(yard.piece("farm-dome", 432, 203, Math.PI), { radius: 9, trees: 5, ruined: true }, "farm-ruin");
  // The beds, each field under its glasshouse: the south field below the road and the west field north of the silo.
  for (const name of ["south", "west"] as const) {
    const { x0, x1, z, rows, pitch } = FIELDS[name];
    field(yard, "farm-fields", x0, x1, z, rows, pitch, name);
    glasshouse(yard, panes, `farm-glasshouse-${name}`, FARM_GLASSHOUSES[name], { x0, x1, rows: Array.from({ length: rows }, (_, k) => z + k * pitch) }, name);
  }
  // On the road in from the crossroads, a hauler that never reached the farm, off the road's south side.
  wreck(yard.piece("road-wreck", 288, 312, 0.5), "east-road");
}

/** The farm's solids (src/shared/terrain.ts `Terrain.solids`, SOLID_NUMBERS each), standing on `terrain`. */
export function farmSolids(terrain: Terrain): number[] {
  const yard = new Yard(terrain, COOP, false);
  build(yard, new Panes());
  return yard.solids;
}

/** The farm's documents in pack `id`: each building a root, whole and coarse. */
export function farmDocuments(id: AssetId, terrain: Terrain): AssetDocument[] {
  return withManifoldScope(() => {
    const yard = new Yard(terrain, COOP, true), panes = new Panes();
    build(yard, panes);
    return [...yard.documents(id), ...panes.documents(id)];
  });
}
