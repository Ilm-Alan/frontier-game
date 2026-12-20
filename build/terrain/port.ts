// The old port: the shipyard's ghost town on its three graded terraces under the north wall, the zone's third hub
// (content/zones/tycho.ts TYCHO_OLD_PORT), set down from the settlement kit and the works (build/settlement/kit.ts,
// works.ts, line.ts) in the old yard's dress.
//
// The brief. A town nobody has lived in for sixty years, kept as if they might come back: the yard's housekeeping
// machines still sweep its rows and its wardens still stand before the harbour office. It is built as the yard built,
// in grey plate with faded cyan doors, and nothing in it is lit but what the newcomers brought. The terraces are its
// plan. The lowest is the apron: the haul trail ends on its west half at the port's old pad, which works again now
// the mast is fed, and Red Shadow's loading crew has camped round it with what the machines carry in, under their own
// work lamps and pennant. The road from the crossroads comes onto the apron's east half past two cans and a hauler
// that never left. The middle terrace is the old quarters: cans in a row along its front and one down each side, the
// families' lockers still standing by their doors, and a dome with a third of its glass gone where the commons was.
// The top is the harbour office, one long can square to the road's end, its dish turned to an Earth it stopped calling,
// with the port's dead poles leaning along the way up. South of it all, on the knoll by the glass pond where the haul
// trail comes in sight of the pad, the keeper has one can lit and a lamp out by it. In play the port reads from the
// trail as a pale stepped hill of dead cans with two lights before it: the keeper's near at hand, and the pad's cold
// glow under a red pennant on the apron behind.
import type { AssetDocument } from "../core/mesh";
import { withManifoldScope } from "../core/manifold";
import type { AssetId } from "../core/types";
import { bottles, buggy, crate, dish, dome, drums, habitat, pad, pennant, tank, wreck } from "../settlement/kit";
import { linePole } from "../settlement/line";
import { chartTable, sackPallet, workLamp } from "../settlement/works";
import { GHOST_YARD, SHADOW, SHIPYARD, Yard } from "../settlement/yard";
import type { Terrain } from "../../src/shared/terrain";

const NORTH = Math.PI / 2, SOUTH = -Math.PI / 2, WEST = Math.PI;

/** The port's pad on the apron's west half, where the trail ends, and its radius. */
export const PORT_PAD = { at: [-52, -607] as const, radius: 7 };
/** The keeper's camp, on the knoll west of the glass pond south of the apron, in sight of the trail's end: his can's middle. */
export const KEEPER_CAMP = [-16, -547] as const;
/** The harbour office's door, at the road's end on the top terrace. */
export const OFFICE_DOOR = [4.6, -703] as const;

function town(yard: Yard): void {
  // ---- the top terrace: the harbour office, its dish and water, and the dead poles up the road ----
  habitat(yard.piece("port-office", -5, -703), { length: 16, radius: 3.2 }, "port-office");
  const top = (x: number, z: number, yaw = 0) => yard.piece("port-top", x, z, yaw);
  dish(top(-32, -698, 2.5), 3);
  tank(top(-18, -713)); tank(top(-23.5, -713.5), 1.3);
  chartTable(top(8.5, -698.5, -0.5));
  crate(top(11, -706.5, 0.4), 1.1, 1, "shell");
  drums(top(30, -708, 1.2), 3, ["trim", "frame"], "port-top");
  linePole(top(38, -676, 0.9), "dark", 0, "port-pole-1");
  linePole(top(22, -688, 0.6), "fallen", 0, "port-pole-2");

  // ---- the middle terrace: the old quarters, three cans along its front, one down each side, and the commons' dome ----
  for (const [key, x, z, yaw] of [["a", -38, -648, 0], ["b", -11, -648, WEST], ["c", 22, -647, 0], ["d", -72, -680, SOUTH], ["e", 72, -682, SOUTH]] as const)
    habitat(yard.piece(`port-quarters-${key}`, x, z, yaw), { length: 10, radius: 2.5 }, `port-quarters-${key}`);
  dome(yard.piece("port-commons", -66, -658, 0), { radius: 7, trees: 3, ruined: true }, "port-commons");
  const mid = (x: number, z: number, yaw = 0) => yard.piece("port-quarters", x, z, yaw);
  tank(mid(-25, -660, 0), 1.2);
  crate(mid(-25.5, -641.5, 0.3), 0.9, 0.8, "wood"); crate(mid(31, -640, 1), 1.1, 0.9, "shell");
  drums(mid(-50, -670, 0.4), 3, ["frame", "trim"], "port-quarters");
  bottles(mid(8, -655, 0.8));
  linePole(mid(52, -650, 0.9), "snapped", 0.1, "port-pole-3");
  linePole(mid(-52, -641, 0), "dark", 0, "port-pole-4");

  // ---- the apron's east half: two cans by the road, the hauler that never left, the yard's old stock ----
  const apron = (x: number, z: number, yaw = 0) => yard.piece("port-apron", x, z, yaw);
  habitat(yard.piece("port-apron-a", 30, -606, 0), { length: 10, radius: 2.5 }, "port-apron-a");
  habitat(yard.piece("port-apron-b", 98, -628, NORTH), { length: 9, radius: 2.4 }, "port-apron-b");
  wreck(apron(62, -598, 2.6), "port-hauler");
  crate(apron(12, -612, 0.2), 1.1, 1, "shell"); crate(apron(13.6, -613.4, 0.9), 0.8, 0.7, "trim");
  drums(apron(46, -618, 0.7), 4, ["trim", "frame"], "port-apron");
  linePole(apron(84, -598, 0.9), "dark", 0, "port-pole-5");
  linePole(apron(4, -596, 0), "snapped", 0, "port-pole-6");
}

/** What the loading crew set down round the pad, in their own dress: the loot stacked to go up, their lamps and pennant. */
function crew(yard: Yard): void {
  const at = (x: number, z: number, yaw = 0) => yard.piece("port-crew", x, z, yaw);
  const [px, pz] = PORT_PAD.at;
  sackPallet(at(px + 11, pz + 4, 0.2), "port-1"); sackPallet(at(px + 12.5, pz + 1.2, -0.3), "port-2"); sackPallet(at(px - 12, pz - 3, 1.2), "port-3");
  crate(at(px - 10.5, pz + 4.5, 0.4), 1.1, 1, "shell"); crate(at(px - 12.2, pz + 5.6, 1), 0.8, 0.7, "trim"); crate(at(px + 3, pz + 11.5, 0.1), 1.1, 0.9, "wood");
  drums(at(px + 9, pz - 9.5, 0.5), 4, ["trim", "frame"], "port-crew");
  bottles(at(px - 4, pz + 11, 0.5));
  workLamp(at(px + 9.5, pz + 8)); workLamp(at(px - 9.5, pz - 8.5)); workLamp(at(px - 26, pz + 2));
  pennant(at(px + 2, pz - 12, 0.4));
  buggy(at(px - 36, pz - 5, 0.6));
}

/** The pad, the yard's own, working again: its console toward the trail's end. */
function portPad(yard: Yard): void {
  pad(yard.piece("port-pad", PORT_PAD.at[0], PORT_PAD.at[1]), PORT_PAD.radius, [1.8, 8.6]);
}

/** The keeper's camp: one can lit, its door to the trail, his water, his buggy, a lamp out by the door and what he has saved from the town. */
function keeper(yard: Yard): void {
  const [kx, kz] = KEEPER_CAMP;
  habitat(yard.piece("port-keeper-can", kx, kz, WEST), { length: 9, radius: 2.5 }, "port-keeper");
  const at = (x: number, z: number, yaw = 0) => yard.piece("port-keeper", x, z, yaw);
  tank(at(kx + 7, kz - 4.5), 1.2);
  workLamp(at(kx - 8.5, kz + 3.5));
  chartTable(at(kx - 8, kz - 2.5, 0.4));
  crate(at(kx - 10.5, kz + 5.2, 0.3), 1.1, 0.9, "wood"); crate(at(kx - 11.8, kz + 6.4, 0.9), 0.8, 0.7, "trim");
  bottles(at(kx - 6.2, kz + 4.6, 1.1));
  buggy(at(kx + 3, kz + 7.5, 0.3));
}

/** The port's solids (src/shared/terrain.ts `Terrain.solids`, SOLID_NUMBERS each), standing on `terrain`. */
export function portSolids(terrain: Terrain): number[] {
  const ghost = new Yard(terrain, GHOST_YARD, false), yard = new Yard(terrain, SHIPYARD, false), red = new Yard(terrain, SHADOW, false);
  town(ghost); portPad(yard); keeper(yard); crew(red);
  return [...ghost.solids, ...yard.solids, ...red.solids];
}

/** The port's documents in pack `id`: each building a root, whole and coarse. The town's windows are dark; the keeper's are lit. */
export function portDocuments(id: AssetId, terrain: Terrain): AssetDocument[] {
  return withManifoldScope(() => {
    const ghost = new Yard(terrain, GHOST_YARD, true), yard = new Yard(terrain, SHIPYARD, true), red = new Yard(terrain, SHADOW, true);
    town(ghost); portPad(yard); keeper(yard); crew(red);
    return [...ghost.documents(id), ...yard.documents(id), ...red.documents(id)];
  });
}
