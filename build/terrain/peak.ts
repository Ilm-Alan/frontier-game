// The peak: Brightline's post on the mountain's west shoulder, the old shipyard's relay mast on the crag above it with
// its breaker, and the mast's three repeaters on the ridges (content/zones/tycho.ts TYCHO_PEAK_POST, TYCHO_RELAY_MAST),
// set down from the settlement kit and the relay's own pieces (build/settlement/relay.ts).
//
// The brief. Keith put one person on the mountain to watch the mast when his machines walked off, and gave her a post
// to do it from: one small can on the level top of the west shoulder, its door to the road, a lamp and a table outside
// it and the company's pennant over it, where the road from the south-west spur comes up. It is the only lit door
// above the floor. From it the crest runs level to the saddle, where three ways meet: the cut path down to the north
// spur, the crag's own path winding up round its north side, and the crest back to the post. The mast stands on the
// crag's flat top a hundred and forty metres over the floor, the yard's grey and cyan, its beacon burning, with the
// breaker at its foot facing where the path comes up. Its repeaters stand where the ridges carry a line of sight down
// to the low ground: one at the top of the north spur where the cut path leaves the crest, one on the saddle, and one
// down the road on the south-west spur, each a pole and a dish looking back up at the crag. In play a captain coming
// up either spur passes a small lit pole with a dish before they reach anyone, and from the post sees the mast close
// overhead for the first time.
import type { AssetDocument } from "../core/mesh";
import { withManifoldScope } from "../core/manifold";
import type { AssetId } from "../core/types";
import { bottles, crate, drums, habitat, pennant, tank } from "../settlement/kit";
import { breaker, relayMast, repeater } from "../settlement/relay";
import { chartTable, workLamp } from "../settlement/works";
import { BRIGHTLINE, SHIPYARD, Yard } from "../settlement/yard";
import type { Terrain } from "../../src/shared/terrain";

type Spot = readonly [x: number, z: number];
/** The post's middle on the west shoulder's top, and the mast's on the crag's (build/terrain/tycho.ts MOUNTAIN). */
const POST: Spot = [-45, 25], MAST: Spot = [60, -40];
/** A piece's turn that points its +x from `at` toward `to`. */
const toward = (at: Spot, to: Spot): number => Math.atan2(at[1] - to[1], to[0] - at[0]);

/** The breaker, east of the mast's foot, its lever to where the crag's path comes onto the top. */
export const MAST_BREAKER = { at: [64.2, -38.6] as Spot, faces: [76, -43] as Spot };
/**
 * The repeaters: where each stands beside its crest's path, and the point on the path its switch faces. At the north
 * spur's top where the cut path leaves the crest, on the saddle where the three ways meet, and down the road on the
 * south-west spur.
 */
export const REPEATERS: readonly { at: Spot; faces: Spot }[] = [
  { at: [45.6, -123], faces: [43.2, -122.3] },
  { at: [0.6, -1.2], faces: [1.6, -5.2] },
  { at: [-121.6, 81.6], faces: [-124.6, 77.6] },
];

/** Brightline's post on the west shoulder: the can, what stands outside it, and the pennant. */
function post(yard: Yard): void {
  const [px, pz] = POST;
  // The can along the top's north side, its airlock east toward the crest; the road comes up to its south.
  habitat(yard.piece("peak-post-can", px - 2, pz - 5.5, 0), { length: 8, radius: 2.3 }, "peak-post");
  const at = (dx: number, dz: number, yaw = 0) => yard.piece("peak-post", px + dx, pz + dz, yaw);
  workLamp(at(5.5, -1.5, Math.PI));
  chartTable(at(1.5, 2.6, 0.15));
  tank(at(-8.5, -3, 0), 1.0);
  crate(at(-5.5, 1.2, 0.3), 1, 0.9, "shell"); crate(at(-6.8, 2.2, 1), 0.8, 0.7, "trim");
  drums(at(-7.5, 5.5, 0.6), 2, ["trim", "frame"], "peak-post");
  bottles(at(3.6, 4.4, 0.7));
  pennant(at(8, 3.5, 0.5), 6);
}

/** The yard's own on the peak: the mast and its breaker on the crag, and the three repeaters. */
function relay(yard: Yard): void {
  relayMast(yard.piece("peak-mast", MAST[0], MAST[1], 0));
  breaker(yard.piece("peak-breaker", MAST_BREAKER.at[0], MAST_BREAKER.at[1], toward(MAST_BREAKER.at, MAST_BREAKER.faces)));
  for (const { at, faces } of REPEATERS) {
    const turn = toward(at, faces);
    // The dish looks back up at the crag, whichever way the switch faces.
    repeater(yard.piece("peak-repeaters", at[0], at[1], turn), (Math.atan2(MAST[1] - at[1], MAST[0] - at[0]) + turn) * 180 / Math.PI);
  }
}

/** The peak's solids (src/shared/terrain.ts `Terrain.solids`, SOLID_NUMBERS each), standing on `terrain`. */
export function peakSolids(terrain: Terrain): number[] {
  const company = new Yard(terrain, BRIGHTLINE, false), yard = new Yard(terrain, SHIPYARD, false);
  post(company); relay(yard);
  return [...company.solids, ...yard.solids];
}

/** The peak's documents in pack `id`: the post's can, what stands by it, the mast, its breaker and the repeaters, each a root. */
export function peakDocuments(id: AssetId, terrain: Terrain): AssetDocument[] {
  return withManifoldScope(() => {
    const company = new Yard(terrain, BRIGHTLINE, true), yard = new Yard(terrain, SHIPYARD, true);
    post(company); relay(yard);
    return [...company.documents(id), ...yard.documents(id)];
  });
}
