// The Dark: Brightline's diggings in the bay under the sunward north-west wall (content/zones/tycho.ts
// TYCHO_THE_DARK), set down from the company's works (build/settlement/digs.ts, works.ts) in Brightline's dress.
//
// The brief. The wall's shadow never leaves the bay's floor, so everything here is found by its lamps. The road from
// the camp comes through the gate's two ridges and up onto the lower bench, where the ore was loaded: a belt up to a
// bin, the last sacks on their pallets, the spoil in heaps along the bench's back, a flood mast on the upper bench
// over all of it. The company's lamp posts follow the road in from the shadow's edge, cross the bench and go down its
// west side onto the dig path, which runs along the talus foot into the bay's west arm. The first five are dead: the
// borers cut their line. Past them the lamps are on the rigs' own circuit and still burn. There the company was
// after ice. The old claim line runs down the arm, a wire on steel posts, most of their plates gone, and the core
// rigs stand stopped on both sides of it, each with its cores racked beside it and a beacon on its crown. A second,
// smaller face lies in the bay's east arm under the wall. In play it reads from the gate as a dark floor with a lit
// bench at the back, and from the bench as a line of lamps leading off left to a field of small amber lights.
import type { AssetDocument } from "../core/mesh";
import { withManifoldScope } from "../core/manifold";
import type { AssetId, Vec3 } from "../core/types";
import { buggy } from "../settlement/buggy";
import { claimPost, conveyor, coreRig, frost, spoilHeap } from "../settlement/digs";
import { crate, drums, mast } from "../settlement/kit";
import { cableDrum, junction, spans } from "../settlement/line";
import { lampPost, sackPallet, workLamp } from "../settlement/works";
import { BRIGHTLINE, Yard } from "../settlement/yard";
import type { Terrain } from "../../src/shared/terrain";

type Spot = readonly [x: number, z: number];
/** A piece's turn that points its +x from `at` toward `to`. */
const toward = ([x, z]: Spot, [tx, tz]: Spot) => Math.atan2(z - tz, tx - x);

/**
 * The company's lamp posts, each turned to where a captain walks by it. The first five, in from the shadow's edge
 * and down onto the dig path, are dead (content's TYCHO_DARK_LAMP_1 … 5 are worked on them, in this order); the rest
 * burn on the rigs' circuit.
 */
export const DARK_LAMPS: readonly { at: Spot; faces: Spot; lit: boolean; root: string }[] = [
  { at: [-682.3, -622.2], faces: [-680, -625.5], lit: false, root: "dark-road-lamps" },
  { at: [-713.2, -643.2], faces: [-711, -646.5], lit: false, root: "dark-road-lamps" },
  { at: [-760, -655], faces: [-755, -656], lit: false, root: "dark-digs" },
  { at: [-803, -646], faces: [-799, -642], lit: false, root: "dark-path-lamps" },
  { at: [-813, -598], faces: [-809, -598], lit: false, root: "dark-path-lamps" },
  { at: [-811, -562], faces: [-807, -562], lit: true, root: "dark-path-lamps" },
  { at: [-810, -528], faces: [-806, -528], lit: true, root: "dark-claim-lamps" },
  { at: [-811, -494], faces: [-807, -494], lit: true, root: "dark-claim-lamps" },
  { at: [-810, -460], faces: [-806, -460], lit: true, root: "dark-claim-lamps" },
  { at: [-802, -427], faces: [-798, -428], lit: true, root: "dark-claim-lamps" },
  { at: [-642, -722], faces: [-640, -718], lit: true, root: "dark-east-face" },
  { at: [-566, -731], faces: [-565, -727], lit: true, root: "dark-east-face" },
];
/**
 * The core rigs down the west arm, each with the turn of its hole: content's TYCHO_ICE_CORES stands a core case on
 * each one's deck (build/settlement/digs.ts CORE_RIG `case`). They stand between the dig path at the talus foot and
 * the claim line, all of them in the wall's shadow: in play it ends some 85 m out from the wall's foot.
 */
export const DARK_RIGS: readonly { at: Spot; yaw: number }[] = [
  { at: [-797, -562], yaw: 0.4 }, { at: [-780, -538], yaw: 2.6 }, { at: [-798, -512], yaw: -0.5 }, { at: [-780, -487], yaw: 3.4 },
  { at: [-797, -462], yaw: 0.9 }, { at: [-781, -437], yaw: 2.2 }, { at: [-797, -412], yaw: -0.2 }, { at: [-780, -388], yaw: 3.0 },
];
/** The old claim line, run along the edge of the shadow the ice lies in: its posts north to south down the arm, and which still carry their plates. */
const CLAIM = { from: [-766, -532] as Spot, to: [-771, -380] as Spot, posts: 9, plated: [0, 3, 6, 8], cut: 4 };

function build(yard: Yard): void {
  // ---- the lower bench: where the ore was stacked and loaded ----
  const digs = (x: number, z: number, yaw = 0) => yard.piece("dark-digs", x, z, yaw);
  // The belt up from the face to the ore stack, and the stacker that tipped the spoil off the bench's back.
  spoilHeap(digs(-744, -670), 5.5, 3.7, "ore", "pig");
  conveyor(digs(-758.5, -679, toward([-758.5, -679], [-744, -670])), 14, 4.6, "ore");
  spoilHeap(digs(-746, -700), 7, 4.5, "back-1");
  conveyor(digs(-738, -685, toward([-738, -685], [-746, -700])), 13, 5.2, "spoil");
  spoilHeap(digs(-722, -698), 5, 3.1, "back-2");
  spoilHeap(digs(-705, -676), 4.5, 2.8, "east");
  // The loading by the road's end: the bin, the last sacks, a buggy nobody drove back.
  crate(digs(-736, -663.5, 0.6), 1.7, 1.2, "frame");
  sackPallet(digs(-731, -660, 0.3), "bench-1");
  sackPallet(digs(-729.4, -662.6, -0.4), "bench-2");
  sackPallet(digs(-733, -657.4, 1.2), "bench-3");
  drums(digs(-726, -655, 0.4), 4, ["trim", "frame"], "bench");
  cableDrum(digs(-733.5, -673, 0.9));
  buggy(digs(-723.5, -667.5, 2.5));
  junction(digs(-757.5, -657.5, toward([-757.5, -657.5], [-754, -658])), true);
  workLamp(digs(-760.5, -675.5, toward([-760.5, -675.5], [-756, -677.5])));
  workLamp(digs(-728.5, -656.5, toward([-728.5, -656.5], [-731.5, -660])));
  // The upper bench: its flood mast turned down on the loading, and what was tipped off its edge.
  mast(yard.piece("dark-upper-bench", -771, -695, toward([-771, -695], [-745, -672])));
  spoilHeap(yard.piece("dark-upper-bench", -781, -684), 4, 2.6, "upper");
  frost(yard.piece("dark-upper-bench", -772, -716), 5, "upper");

  // ---- the lamps ----
  for (const lamp of DARK_LAMPS) lampPost(yard.piece(lamp.root, lamp.at[0], lamp.at[1], toward(lamp.at, lamp.faces)), lamp.lit);

  // ---- the old claim line: posts, the wire between them where it still hangs, and frost along the talus foot ----
  const eyes: Vec3[] = [];
  for (let k = 0; k < CLAIM.posts; k++) {
    const t = k / (CLAIM.posts - 1), x = CLAIM.from[0] + (CLAIM.to[0] - CLAIM.from[0]) * t, z = CLAIM.from[1] + (CLAIM.to[1] - CLAIM.from[1]) * t;
    // Each plate faces west, to the dig path a captain comes down.
    eyes.push(claimPost(yard.piece("dark-claim-line", x, z, -Math.PI / 2 + (k % 2 ? 0.08 : -0.06)), CLAIM.plated.includes(k)));
  }
  for (let k = 0; k + 1 < eyes.length; k++) spans(yard, "dark-claim-line", [eyes[k]!], [eyes[k + 1]!], k === CLAIM.cut);
  for (const [k, [x, z, r]] of ([[-822, -560, 4], [-824, -505, 5], [-823, -448, 4], [-776, -548, 3]] as const).entries()) frost(yard.piece("dark-claim-line", x, z), r, `line-${k}`);

  // ---- the core rigs, each its own root ----
  for (const [k, rig] of DARK_RIGS.entries()) coreRig(yard.piece(`dark-rig-${k + 1}`, rig.at[0], rig.at[1], rig.yaw), `rig-${k + 1}`);

  // ---- the east face: a smaller working under the wall in the bay's other arm ----
  const east = (x: number, z: number, yaw = 0) => yard.piece("dark-east-face", x, z, yaw);
  conveyor(east(-612, -742, toward([-612, -742], [-604, -737])), 8, 2.2, "east");
  crate(east(-603, -736.4, 0.3), 1.5, 1.1, "frame");
  spoilHeap(east(-626, -746), 4.4, 2, "east-1");
  spoilHeap(east(-588, -748), 3.4, 1.5, "east-2");
  sackPallet(east(-600, -731, 0.8), "east");
  coreRig(yard.piece("dark-east-rig", -536, -728, 1.9), "east");
  frost(east(-552, -741), 5, "east-1");
  frost(east(-505, -730), 4, "east-2");
}

/** The Dark's solids (src/shared/terrain.ts `Terrain.solids`, SOLID_NUMBERS each), standing on `terrain`. */
export function darkSolids(terrain: Terrain): number[] {
  const yard = new Yard(terrain, BRIGHTLINE, false);
  build(yard);
  return yard.solids;
}

/** The Dark's documents in pack `id`: each working a root, whole and coarse. */
export function darkDocuments(id: AssetId, terrain: Terrain): AssetDocument[] {
  return withManifoldScope(() => {
    const yard = new Yard(terrain, BRIGHTLINE, true);
    build(yard);
    return yard.documents(id);
  });
}
