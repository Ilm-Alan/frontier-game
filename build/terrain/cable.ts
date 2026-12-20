import type { AssetDocument } from "../core/mesh";
import { withManifoldScope } from "../core/manifold";
import type { AssetId } from "../core/types";
import { cableMeter } from "../settlement/line";
import { SHIPYARD, Yard } from "../settlement/yard";
import type { Terrain } from "../../src/shared/terrain";

type Spot = readonly [x: number, z: number];
/** Each meter: where it stands, and the point its dial faces. */
export const CABLE_METERS: readonly { at: Spot; faces: Spot }[] = [
  { at: [-520, -186], faces: [-560, -230] },
  { at: [-410, 6], faces: [-520, -186] },
  { at: [-205, 96], faces: [-410, 6] },
];
/** The turn that points a piece's +x from `at` to `to`. */
const toward = (at: Spot, to: Spot): number => Math.atan2(at[1] - to[1], to[0] - at[0]);

function build(yard: Yard): void {
  for (const meter of CABLE_METERS) cableMeter(yard.piece("cable-meters", meter.at[0], meter.at[1], toward(meter.at, meter.faces)));
}

/** The meters' solids (src/shared/terrain.ts `Terrain.solids`, SOLID_NUMBERS each), standing on `terrain`. */
export function cableSolids(terrain: Terrain): number[] {
  const yard = new Yard(terrain, SHIPYARD, false);
  build(yard);
  return yard.solids;
}

/** The meters' documents in pack `id`: one root, whole and coarse. */
export function cableDocuments(id: AssetId, terrain: Terrain): AssetDocument[] {
  return withManifoldScope(() => {
    const yard = new Yard(terrain, SHIPYARD, true);
    build(yard);
    return yard.documents(id);
  });
}
