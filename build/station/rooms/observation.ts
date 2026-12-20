import { concat, type AnchorSpec, type AssetDocument, type Part } from "../../core/mesh";
import { bayLeaf, bayPortal, chevrons, coverPlate, fuelManifold } from "../berth";
import { boardLight, boardParts, boardRect, hatch, laylights, panelParts, panelRecess, pictureLights, toolBoard, workLamps, type FloorRect, type RecessPanel, type ToolBoard } from "../industry";
import { DECO_LIGHT, meshPart, PAINTS } from "../../core/paint";
import { slab } from "../../core/primitives";
import { toWorld } from "../wall-plan";
import { buildRoom, type RoomContext, type RoomRecipe } from "../room";
import { BEVEL, stationBands } from "./common";
import { WALL } from "../wall";

/** The bay door's leaf rises this far to open (0 → 7 m up in 1.2 s). */
const BAY_OPEN = { rise: 7, seconds: 1.2 } as const;
/** Floor markings: the threshold's depth before the doors, the safety line's gap from the cradle and its width. */
const FLOOR = { threshold: 1.65, line: { gap: 0.3, width: 0.1 }, lift: 0.004, cover: 1 } as const;

const eastPlan = (ctx: RoomContext) => ctx.plans.find(candidate => candidate.frame.side === "east")!;
const bayOf = (ctx: RoomContext) => eastPlan(ctx).doors.find(candidate => candidate.reveal >= ctx.spec.thickness)!;

/**
 * The BERTH_BAY anchor (a `door` anchor): at the middle of the bay door's reveal, turned so its +z faces into the room, with
 * the leaf as its children in its own space (x along the wall, y up).
 */
function bayDoor(ctx: RoomContext): AnchorSpec[] {
  const plan = eastPlan(ctx), door = bayOf(ctx);
  const yaw = -Math.PI / 2; // +z into the room: west, from the east wall.
  return [{
    name: "door-BERTH_BAY",
    position: toWorld(plan.frame, [(door.from + door.to) / 2, 0, ctx.spec.thickness / 2]),
    rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
    extras: { anchor: "door", door: "BERTH_BAY", open: [0, BAY_OPEN.rise, 0], seconds: BAY_OPEN.seconds },
    children: bayLeaf(door.to - door.from, door.height),
  }];
}

/** The cradle's footprint as a floor rect. */
function cradleRect(ctx: RoomContext): FloorRect {
  const cradle = ctx.layout.props.find(slot => slot.kind === "strayedBerthCradle")!;
  const [x, , z] = cradle.at, [w, , d] = cradle.footprint;
  return [x - w / 2, z - d / 2, x + w / 2, z + d / 2];
}

/** Where the fuel lines come down: the south wall's blind bay nearest the bay doors. */
function manifoldBay(ctx: RoomContext) {
  const plan = ctx.plans.find(candidate => candidate.frame.side === "south")!;
  const bay = plan.bays.filter(candidate => !candidate.window).sort((a, b) => b.arch.to - a.arch.to)[0]!;
  return { plan, bay, u: (bay.arch.from + bay.arch.to) / 2 };
}

/**
 * The floor: a hatched threshold before the bay doors and through their reveal, the launch lane's chevrons between
 * the cradle and the threshold, an ochre safety line round the cradle (broken for the fuel trench's cover plate), and
 * brass deco sill lights along the north window behind the rail.
 */
function berthFloor(ctx: RoomContext): Part[] {
  const { floor } = ctx.layout, door = bayOf(ctx);
  const [x0, z0, x1, z1] = cradleRect(ctx), { gap, width } = FLOOR.line;
  const threshold: FloorRect[] = [[floor.maxX - FLOOR.threshold, door.from, floor.maxX + ctx.spec.thickness, door.to]];
  const lane = (x1 + floor.maxX - FLOOR.threshold) / 2 + 0.1;
  const { u } = manifoldBay(ctx);
  const cover: FloorRect = [u - 1.7 - FLOOR.cover / 2, z1, u - 1.7 + FLOOR.cover / 2, floor.maxZ];
  const [lx0, lz0, lx1, lz1] = [x0 - gap, z0 - gap, x1 + gap, z1 + gap];
  const line: FloorRect[] = [
    [lx0, lz0, lx1, lz0 + width], [lx0, lz0 + width, lx0 + width, lz1], [lx1 - width, lz0 + width, lx1, lz1],
    [lx0 + width, lz1 - width, cover[0], lz1], [cover[2], lz1 - width, lx1 - width, lz1],
  ];
  const sill = ctx.layout.props.find(slot => slot.kind === "rail")!;
  const lightZ = sill.at[2] - sill.footprint[2] / 2;
  return [
    ...hatch("threshold", threshold, floor.y),
    ...chevrons("lane", [-1, 0, 1].map(k => [lane, (z0 + z1) / 2 + k * 2.4] as const), floor.y, 0.6),
    meshPart("safety-line", concat(line.map(([a, b, c, d]) => slab(a, b, c, d, floor.y + FLOOR.lift - 0.001)), "safety line"), PAINTS.ochre),
    ...coverPlate("fuel-trench", cover, floor.y),
    meshPart("sill-lights", slab(floor.minX + 0.6, floor.minZ + 0.12, floor.maxX - 0.6, lightZ - 0.18, floor.y + 0.006), DECO_LIGHT, false),
  ];
}

/**
 * The walls' fit-out: the bay portal, the fuel manifold in the south bay nearest the doors, a pegboard of flight tools
 * in the next, and graphite panel ribs in every other blind arch.
 */
function berthWalls(ctx: RoomContext): Part[] {
  const random = ctx.rng("walls");
  const fuel = manifoldBay(ctx), pipes = ctx.layout.props.find(slot => slot.kind === "pipeRun")!;
  const boards: ToolBoard[] = [], panels: RecessPanel[] = [];
  const south = ctx.plans.find(plan => plan.frame.side === "south")!;
  const middle = south.bays.filter(bay => !bay.window && bay !== fuel.bay).sort((a, b) => b.arch.to - a.arch.to)[0];
  for (const plan of ctx.plans)
    for (const bay of plan.bays) {
      if (bay.window || bay === fuel.bay) continue;
      if (bay === middle) boards.push(toolBoard(plan.frame.matrix, boardRect(bay), ctx.spec.recess, "tools", random));
      else panels.push(panelRecess(plan, bay, ctx.spec.recess));
    }
  const feedOut = Math.abs(pipes.at[2] - ctx.layout.floor.maxZ);
  return [
    ...bayPortal(eastPlan(ctx), bayOf(ctx)),
    ...fuelManifold(fuel.plan, fuel.u, pipes.at[1] - pipes.footprint[1] / 2, feedOut),
    ...panelParts("panels", panels), ...boardParts("tools", boards, PAINTS.wood),
    ...(middle ? pictureLights("tools-light", [boardLight(south, middle, boards[0]!, ctx.spec.recess)]) : []),
  ];
}

/**
 * Spots hung high over the cradle's four corners, above the chase camera's eye: warm pools (each lamp shadowed, so
 * the blocks and the figures print on the cradle floor); laylight rafts over the walks along the glazing and in from
 * the Recovery door.
 */
function lamps(ctx: RoomContext): Part[] {
  const [x0, z0, x1, z1] = cradleRect(ctx), { floor, ceiling } = ctx.layout;
  const at = [[x0 + 1.5, z0 + 1], [x0 + 1.5, z1 - 1], [x1 - 1.5, z0 + 1], [x1 - 1.5, z1 - 1]] as const;
  return [
    ...workLamps("lamps", at, floor.y, ceiling, 7.1, "HIGH_BAY_SPOT"),
    ...laylights("laylights", [[11.2, -33.2], [15.75, -33.2], [20.25, -33.2], [24.8, -33.2]], floor.y + ceiling, true, 1.5),
    ...laylights("laylights-west", [[10.6, -28.4], [10.6, -23.4]], floor.y + ceiling, false, 1.5),
  ];
}

const OBSERVATION: RoomRecipe = {
  layout: "OBSERVATION",
  wallField: "wall-field",
  floor: "floor-deck",
  bands: stationBands(8.3),
  structureTop: 8.3,
  pilasterEvery: 4.5,
  arcade: { pier: WALL.pier, spring: 5.45, base: 2, recess: WALL.recess, thickness: WALL.thickness, bevel: BEVEL },
  landmark: () => [],
  dressing: ctx => [...berthFloor(ctx), ...berthWalls(ctx), ...lamps(ctx)],
  anchors: bayDoor,
};

export function generateObservation(): AssetDocument {
  return buildRoom([OBSERVATION]);
}
