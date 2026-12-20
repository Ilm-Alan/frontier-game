// Brightline's claims camp: the salvage company's hub on its rise before the Dark's bay, the zone's second hub
// (content/zones/tycho.ts TYCHO_CLAIMS_CAMP), set down from the settlement kit and the company's works
// (build/settlement/kit.ts, works.ts) in Brightline's dress.
//
// The brief. A company camp, not a home: everything landed new, in white plate with signal yellow doors and bands
// where the co-op's cans are cream and ochre, laid out square to its road with a flood mast at each corner of its
// yard. The road from the crossroads comes in at the south-east
// and leaves north for the Dark. West of it stand the cans, their doors to the road: the site office, where the
// foreman meets whoever comes up the road, and two bunk cans north of it, with the camp's water in two tanks and its
// dish beside them. East of it is the working side. The transporter pad lies in the middle of the yard. Past it the
// smelter runs south to north along the rise's east edge: the scale where ore is bought and the tagged sacks stacked
// by it, the tipping grate, the belt up to the furnace, the casting bed toward the yard and the radiators toward the
// drop, and its slag tipped over the rise's north-east edge in a black heap. By the foreman at the south-east way in
// lies the evidence Marion sent a captain about: a pallet of the families' ore sacks, each with the smelter's yellow
// tag. In play it reads from the road as a white camp on a hill under four lit masts, the furnace's glow and its
// radiator bank on the skyline, and from the yard as a place where each person stands by their own work.
import type { AssetDocument } from "../core/mesh";
import { withManifoldScope } from "../core/manifold";
import type { AssetId } from "../core/types";
import { box, rod } from "../machines/kit/geometry";
import { bottles, crate, dish, drums, habitat, mast, pad, pennant, pipe, tank } from "../settlement/kit";
import { cableDrum, junction } from "../settlement/line";
import { chartTable, gatePost, lampStore, reactor, sackPallet, scale, shed, smelter } from "../settlement/works";
import { BRIGHTLINE, Yard } from "../settlement/yard";
import { SOLID, type Terrain } from "../../src/shared/terrain";

/** The camp's pad (content/zones/tycho.ts TYCHO_CLAIMS_PAD stands a captain on its middle) and its radius. */
const PAD = { at: [-547, -252] as const, radius: 5 };
const NORTH = Math.PI / 2;

function build(yard: Yard): void {
  // The yard's own root: the pad, the masts and what is set down about them.
  const at = (x: number, z: number, yaw = 0) => yard.piece("claims-camp", x, z, yaw);
  pad(at(PAD.at[0], PAD.at[1]), PAD.radius, [1.6, 6.4]);
  // A flood mast at each corner of the yard, its lamps turned in on the pad.
  for (const [x, z] of [[-532, -229], [-588, -232], [-584, -276.5], [-545, -281]] as const)
    mast(at(x, z, Math.atan2(-(PAD.at[1] - z), PAD.at[0] - x)));
  pennant(at(-546, -229, 0.6));
  // Gate posts either side of the road where it comes onto the rise and where it leaves for the Dark.
  for (const [x, z] of [[-546.3, -218.05], [-552.9, -215.95], [-563.1, -284.7], [-569.9, -283.3]] as const) gatePost(at(x, z));

  // The cans west of the road (build/terrain/tycho.ts FLAGGED), each its own root, their airlock heads turned east to
  // it: the site office across from the foreman, and the two bunk cans north of it.
  habitat(yard.piece("claims-office", -575, -246), { length: 12, radius: 2.8 }, "claims-office");
  habitat(yard.piece("claims-bunk-south", -577, -259.5), { length: 11, radius: 2.6 }, "claims-bunk-south");
  habitat(yard.piece("claims-bunk-north", -577, -270.5), { length: 11, radius: 2.6 }, "claims-bunk-north");
  // Water south of the office: two tanks, their outlets joined and carried round to the office and on to the bunks.
  tank(at(-572, -234.5)); tank(at(-572, -230));
  pipe(yard, "claims-camp", [[-569.2, -234.5], [-567, -234.5], [-567, -239.5], [-567.6, -240.8]], [1]);
  pipe(yard, "claims-camp", [[-569.2, -230], [-567, -230], [-567, -234.1]]);
  // The dish south of the office, turned north to Earth over the wall.
  dish(at(-580, -236, Math.PI * 0.92), 2.6);
  // The reactor at the camp's west end behind its berm, its switchgear on the camp's side and its bus up the alley
  // between the office and the bunks.
  reactor(yard.piece("claims-reactor", -594, -254.5), "claims");

  // By the foreman at the way in: the pallet of tagged sacks, and the camp's stores as they came off the last hauler.
  sackPallet(at(-542, -239, 0.5), "evidence");
  crate(at(-540.5, -241.5, 0.2), 1.1, 1, "shell");
  crate(at(-539.5, -240, 0.9), 0.8, 0.7, "trim");
  drums(at(-544.5, -242, 0.8), 3, ["trim", "frame"], "claims-camp");
  bottles(at(-551.5, -236.5, 1.2));

  // The surveyor's corner on the south-east edge, looking out over the floor he is charting: his chart table and
  // markers, and his tripod over its claim peg, its instrument a yellow box on the head.
  chartTable(at(-534, -243, 0.3));
  const tripod = at(-531, -239.5, 0.4);
  tripod.add("steel", () => [0, 1, 2].map(k => { const a = k * Math.PI * 2 / 3; return rod([Math.cos(a) * 0.55, 0, Math.sin(a) * 0.55], [0, 1.4, 0], 0.02, 5); }));
  tripod.add("trim", () => box([0.22, 0.18, 0.16], 0.02, [0, 1.52, 0]));
  tripod.add("frame", () => [rod([0, 1.52, -0.09], [0, 1.52, -0.18], 0.04, 8), rod([0, 0, 0], [0, 0.35, 0], 0.025, 4)]);
  tripod.solid([-0.6, -1, -0.6], [0.6, 1.6, 0.6], SOLID.top);

  // The smelter along the east edge, its line south to north and its casting bed toward the yard; the scale before
  // its tipping grate, its ramp toward the pad, and the bought sacks stacked beside it.
  smelter(yard.piece("claims-smelter", -533, -266, NORTH), "claims");
  const works = (x: number, z: number, yaw = 0) => yard.piece("claims-smelter", x, z, yaw);
  scale(works(-538.5, -257.5));
  sackPallet(works(-538.4, -254.2, 0.1), "bought-1");
  sackPallet(works(-536.6, -254.4, -0.2), "bought-2");
  drums(works(-541.5, -262.5, 0.3), 4, ["frame", "trim"], "smelter");

  // The machine shed at the north end, open to the yard, the dig boss's roster board at its corner; and across the
  // road by the way out to the Dark, the electrician's stores for the lamp line.
  shed(yard.piece("claims-shed", -553, -279, Math.PI));
  const stores = (x: number, z: number, yaw = 0) => yard.piece("claims-stores", x, z, yaw);
  lampStore(stores(-572, -280));
  cableDrum(stores(-568.4, -282, 0.5));
  junction(stores(-569.2, -277.6, 0.2), false);
}

/** The camp's solids (src/shared/terrain.ts `Terrain.solids`, SOLID_NUMBERS each), standing on `terrain`. */
export function claimsSolids(terrain: Terrain): number[] {
  const yard = new Yard(terrain, BRIGHTLINE, false);
  build(yard);
  return yard.solids;
}

/** The camp's documents in pack `id`: each building a root, whole and coarse. */
export function claimsDocuments(id: AssetId, terrain: Terrain): AssetDocument[] {
  return withManifoldScope(() => {
    const yard = new Yard(terrain, BRIGHTLINE, true);
    build(yard);
    return yard.documents(id);
  });
}
