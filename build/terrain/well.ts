// The east well: a pump on the bench east of the trench that lifts ice melt to the herd's troughs in the lava tube.
// Pim walks out to it every few days to switch the pump over; that is where he was going when the reaper came at him
// on the tube's roof, and where Oda's captain finds him, sitting it out (content/zones/tycho.ts TYCHO_FARMHAND).
//
// The brief. A working stop, not a building: the pump on its skid over the borehole, a header tank on legs, the pipe
// running off west toward the tube, a lamp mast so it can be found after dark, a solar row for the pump, and what a
// farmhand leaves at a place he walks to: crates and drums.
import type { AssetDocument } from "../core/mesh";
import { withManifoldScope } from "../core/manifold";
import type { AssetId } from "../core/types";
import { crate, drums, mast, pipe, pump, solar, tank } from "../settlement/kit";
import { COOP, Yard } from "../settlement/yard";
import type { Terrain } from "../../src/shared/terrain";

/** Where the well stands (x, z): flat bench ground 68 m north-east of where Pim first stood. */
export const EAST_WELL: readonly [number, number] = [550, 160];

function build(yard: Yard): void {
  const [x, z] = EAST_WELL, at = (dx: number, dz: number, yaw = 0) => yard.piece("east-well", x + dx, z + dz, yaw);
  pump(at(0, 0, 0.3));
  tank(at(-5, -3));
  pipe(yard, "east-well", [[x - 1.6, z - 0.5], [x - 5, z - 0.5], [x - 5, z - 1.4]], [1]);
  pipe(yard, "east-well", [[x - 6.6, z - 3], [x - 14, z - 3], [x - 30, z + 4]], [1]);
  mast(at(4, -5, Math.PI * 0.75), 8);
  solar(at(2, 6, 0.1), 2);
  crate(at(-2.5, 3.5, 0.5), 1.1, 1, "wood"); crate(at(-1.4, 4.8, 0.2), 0.9, 0.8, "shell");
  drums(at(3.5, 2.5, 0.8), 3, ["trim", "frame"], "east-well");
}

/** The well's solids (src/shared/terrain.ts `Terrain.solids`, SOLID_NUMBERS each), standing on `terrain`. */
export function wellSolids(terrain: Terrain): number[] {
  const yard = new Yard(terrain, COOP, false);
  build(yard);
  return yard.solids;
}

/** The well's documents in pack `id`. */
export function wellDocuments(id: AssetId, terrain: Terrain): AssetDocument[] {
  return withManifoldScope(() => {
    const yard = new Yard(terrain, COOP, true);
    build(yard);
    return yard.documents(id);
  });
}
