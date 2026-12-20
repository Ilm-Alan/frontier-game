// The fence's yard: Red Shadow's small place of its own in the boulder field (content/zones/tycho.ts
// TYCHO_BOULDER_FIELD), set down from the settlement kit and the company's works (build/settlement/kit.ts, works.ts) in
// the gang's dress.
//
// The brief. A thieves' yard, made of what it stole and hidden where nobody looks. West of the haul trail one fin of
// rock stands 27 m over the blocks, and the sun, low in the north-west, lays its shadow south-east over a pocket of
// floor walled by the fin, two heaps of stone and a block. The yard is in that shadow: a co-op can with a red door for
// the fence, the company's scale and its tagged sacks stacked by it, his ledger table, crates and drums off both
// sides' loads, a buggy, and three work lamps that are the only light in it. A red pennant stands at the east way in,
// where the fin ends. In play it reads from the trail as a tall fin with lamps lit in the dark at its foot, and from
// inside as a den a captain walks into out of the sun.
import type { AssetDocument } from "../core/mesh";
import { withManifoldScope } from "../core/manifold";
import type { AssetId } from "../core/types";
import { bottles, buggy, crate, drums, habitat, pennant, tank } from "../settlement/kit";
import { chartTable, sackPallet, scale, workLamp } from "../settlement/works";
import { SHADOW, Yard } from "../settlement/yard";
import type { Terrain } from "../../src/shared/terrain";

function build(yard: Yard): void {
  const at = (x: number, z: number, yaw = 0) => yard.piece("fence-yard", x, z, yaw);
  // The fence's can along the fin's foot, its airlock head east to the yard.
  habitat(yard.piece("fence-can", -421.5, 168.2), { length: 8, radius: 2.3 }, "fence-can");
  tank(at(-428.5, 171.8), 1.2);
  // Before its door: his ledger table, and the scale every stolen sack crosses, the tagged ones stacked beside it.
  chartTable(at(-412.5, 167.2, 0.2));
  bottles(at(-413.9, 169.3, 1));
  scale(at(-409, 170.5));
  sackPallet(at(-406.2, 168.2, 0.15), "fence-1");
  sackPallet(at(-406, 170.9, -0.2), "fence-2");
  sackPallet(at(-409.3, 166.7, 0.4), "fence-3");
  // What came off both sides' loads, against the fin and along the yard's south side.
  crate(at(-414.4, 165.9, 0.1), 1.1, 1, "shell");
  crate(at(-415.8, 166.1, 0.7), 0.8, 0.7, "trim");
  crate(at(-420.6, 172.8, 0.3), 1.1, 0.9, "wood");
  crate(at(-421.9, 173.9, 1.1), 0.8, 0.7, "shell");
  drums(at(-417.4, 174.2, 0.5), 4, ["trim", "frame"], "fence-yard");
  buggy(at(-426.5, 177, 2.4));
  // The only light in the fin's shadow: three work lamps, and the gang's pennant at the east way in.
  workLamp(at(-416.3, 170.8));
  workLamp(at(-405, 172.6));
  workLamp(at(-424.4, 175.2));
  pennant(at(-403.4, 166.4, 0.9));
}

/** The yard's solids (src/shared/terrain.ts `Terrain.solids`, SOLID_NUMBERS each), standing on `terrain`. */
export function fenceSolids(terrain: Terrain): number[] {
  const yard = new Yard(terrain, SHADOW, false);
  build(yard);
  return yard.solids;
}

/** The yard's documents in pack `id`: the can and the yard each a root, whole and coarse. */
export function fenceDocuments(id: AssetId, terrain: Terrain): AssetDocument[] {
  return withManifoldScope(() => {
    const yard = new Yard(terrain, SHADOW, true);
    build(yard);
    return yard.documents(id);
  });
}
