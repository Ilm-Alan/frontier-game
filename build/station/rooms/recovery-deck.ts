// The Recovery Deck: the drone repair floor, a working industrial deck. The ochre hoist gantry with a drone
// hanging from it reads from the Transfer door; repair cradles sit in the sun from the east window inside hatched bays,
// charging bays stand either side of the door, cable reels the east. The west floor is the deck gone wrong: a bay of
// cradles and stripped drones along the north wall, a sorting line (racks of spares on the south wall, a belt to the
// bins) and the wall of spare parts between them, each under its own warm lamp. Every other blind arch is panelled
// in graphite ribs, service pipes run round the walls (climbing the pilasters over the parts board), and cable
// trays hang under the ceiling.
// Its light: the east is the bright side, the sun through the skylight and the window and
// laylights carrying their line round the skylight; the west floor is the quiet one, a warm pendant over each of its
// jobs and a picture light on the parts board.
import type { AssetDocument, Part } from "../../core/mesh";
import {
  boardLight, boardParts, boardRect, cableTrays, frameRects, hatch, laylights, panelParts, panelRecess, pictureLights, toolBoard, wallPipes, workLamps,
  type FloorRect, type RecessPanel, type ToolBoard,
} from "../industry";
import { PAINTS } from "../../core/paint";
import type { Vec3 } from "../../core/types";
import { type Bay } from "../wall-plan";
import { buildRoom, type RoomContext, type RoomRecipe } from "../room";
import { soilTrail } from "../soil-trail";
import { BEVEL, stationBands } from "./common";
import { WALL } from "../wall";

/** The ring beam: bands and pilasters stop under it. */
const RING_BEAM = 7.2;
/** Service pipes run round the walls just over the charging bays. */
const PIPES_AT = 3.3;

/** Hatched floor: a band in front of each charging bay, a frame round each repair cradle's bay and each stripped drone's trestle. */
function hazardFloor(ctx: RoomContext): Part[] {
  const rects: FloorRect[] = [];
  for (const slot of ctx.layout.props) {
    const [x, , z] = slot.at, [w, , d] = slot.footprint;
    if (slot.kind === "charger") {
      if (Math.abs(Math.sin(slot.yaw)) > 1e-6) throw new Error(`${slot.id}: charging bays stand on the north and south walls`);
      // In front of the bay: toward the room from its footprint's open (+z local) side.
      const front = z + (Math.cos(slot.yaw) * d) / 2, out = Math.cos(slot.yaw) * 0.6;
      rects.push([x - w / 2, Math.min(front, front + out), x + w / 2, Math.max(front, front + out)]);
    }
    if (slot.kind === "cradle") rects.push(...frameRects([x - w / 2 - 0.45, z - d / 2 - 0.45, x + w / 2 + 0.45, z + d / 2 + 0.45], 0.3));
    if (slot.kind === "droneTrestle") {
      // The footprint turned about y: a quarter turn swaps its width and depth.
      const [across, along] = Math.abs(Math.sin(slot.yaw)) > 0.5 ? [d, w] : [w, d];
      rects.push(...frameRects([x - across / 2 - 0.45, z - along / 2 - 0.45, x + across / 2 + 0.45, z + along / 2 + 0.45], 0.3));
    }
    // The sorting belt runs along x: a hatched apron where the strays' stock goes on at its east end.
    if (slot.kind === "conveyor") rects.push([x + d / 2 + 0.05, z - w / 2, x + d / 2 + 1.05, z + w / 2]);
  }
  return hatch("hazard", rects, ctx.layout.floor.y);
}

/** The arch that hangs the deck's spare parts: the west wall's blind arch nearest the hoist's row, looking down the deck. */
function partsBay(ctx: RoomContext): Bay {
  const hoist = ctx.layout.props.find(slot => slot.kind === "hoist")!;
  const west = ctx.plans.find(plan => plan.frame.side === "west")!;
  const blind = west.bays.filter(bay => !bay.window && west.bays.indexOf(bay) > 0 && west.bays.indexOf(bay) < west.bays.length - 1);
  return blind.reduce((best, bay) => Math.abs((bay.arch.from + bay.arch.to) / 2 - hoist.at[2]) < Math.abs((best.arch.from + best.arch.to) / 2 - hoist.at[2]) ? bay : best);
}

/**
 * The walls' fit-out: graphite panel ribs in every blind arch, except `parts`, the west bay behind the hoist, which
 * hangs the deck's spare parts (wheels, claws, arm segments, sensor heads) on a pegboard (returned too, for the pipes
 * to climb over).
 */
function walls(ctx: RoomContext, parts: Bay): { parts: Part[]; board: ToolBoard } {
  const random = ctx.rng("walls");
  const panels: RecessPanel[] = [];
  let board: ToolBoard | undefined;
  for (const plan of ctx.plans)
    for (const bay of plan.bays) {
      if (bay.window) continue;
      if (bay === parts) board = toolBoard(plan.frame.matrix, boardRect(bay), ctx.spec.recess, "parts", random);
      else panels.push(panelRecess(plan, bay, ctx.spec.recess));
    }
  return { parts: [...panelParts("panels", panels), ...boardParts("parts", [board!], PAINTS.wood)], board: board! };
}

/**
 * Overhead: cable trays down the deck's length; laylight rafts hung between them, north and west of the skylight and
 * on over the aisles between the west floor's jobs, clear of the hoist; and a warm pendant over the sorting belt, each
 * cradle of the drone bay and the walk between its trestles, a body's height clear of what stands under it.
 */
function overhead(ctx: RoomContext): Part[] {
  const { floor, ceiling } = ctx.layout, y = floor.y + ceiling - 0.95;
  const trays = [-17.6, -12.8, -1.2, 4.2].map(x => ({ from: [x, y, floor.minZ + 0.6] as Vec3, to: [x, y, floor.maxZ - 0.6] as Vec3 }));
  return [
    ...cableTrays("trays", trays, floor.y + ceiling),
    ...laylights("laylights", [[1.5, -32.4], [1.5, -37], [6.6, -32.4], [6.6, -37], [-3.8, -23.8]], floor.y + ceiling, false, 1.8),
    ...laylights("laylights-west", [[-15.2, -28.4], [-9.6, -28.4], [-10.4, -35.2]], floor.y + ceiling, true, 1.8),
    ...workLamps("belt-pendant", [[-15.3, -26]], floor.y, ceiling, 3.4, "BENCH_PENDANT", 0.6),
    ...workLamps("bay-pendants", [[-15.8, -37], [-5, -37], [-17.4, -35.6]], floor.y, ceiling, 4.6, "BENCH_PENDANT", 0.6),
  ];
}

const RECOVERY: RoomRecipe = {
  layout: "RECOVERY_DECK",
  wallField: "wall-field",
  floor: "floor-deck",
  bands: stationBands(RING_BEAM),
  structureTop: RING_BEAM,
  pilasterEvery: 6,
  // The east wall's outside stretch north of Observation is 2.5 m: its piers close up to glaze the north-east bay.
  pilasterEveryOn: { east: 3.6 },
  arcade: { pier: WALL.pier, spring: 4, base: 1.4, recess: WALL.recess, thickness: WALL.thickness, bevel: BEVEL },
  // The soil round Number Nine's crates by the west bay (soil-trail.ts).
  landmark: ctx => {
    ctx.decals.push(...soilTrail(ctx.layout.floor));
    return [];
  },
  dressing: ctx => {
    // The pipes climb over the parts board rather than cross it.
    const parts = partsBay(ctx), fitOut = walls(ctx, parts), west = ctx.plans.find(plan => plan.bays.includes(parts))!;
    return [
      ...hazardFloor(ctx), ...fitOut.parts,
      ...wallPipes(ctx, PIPES_AT, plan => plan.bays.includes(parts) ? [{ bay: parts, top: fitOut.board.top }] : []), ...overhead(ctx),
      // Under the pipes that climb over the board, so neither casts its line down it.
      ...pictureLights("parts-light", [boardLight(west, parts, fitOut.board, ctx.spec.recess, 0.12)]),
    ];
  },
};

export function generateRecoveryDeck(): AssetDocument {
  return buildRoom([RECOVERY]);
}
