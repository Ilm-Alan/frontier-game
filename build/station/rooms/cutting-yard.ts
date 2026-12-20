// The Cutting Yard: south of the Fabrication Court through nearly the court's whole south wall, where the flight computer in the
// fabricator has the cutters build a ship out of the stolen Faraday parts. The landmark is the half-built hull on its jig
// (a prop: build/station/cutting-fittings.ts), broadside to the opening so it reads from the court, under a hoist runway
// carrying a primed hull plate in its slings over it; Adam Sol's bench on the west wall in from the Court, under the
// yard's tool board; a cutting table with sheet and offcuts in the south-east corner, pallets of plate, the
// scrap skips, the stolen freight in the south-west corner, plate and bar stock on the bare wall racks, hatched work bays,
// and the scorch and swarf of the cutting. The Yard Door (drawn here) opens east into the Garden Terrace, and the garden's
// irrigation line, diverted through the wall over it, runs under the roof to the hull's coolant drum.
// Its light: the sun comes in at the south windows, and a row of laylights along them makes
// that the bright side; warm pools fall on the hull from its two spots, a pendant hangs over the bench and the cutting
// table and a picture light on the tools.
import { manifold, toMesh } from "../../core/manifold";
import { concat, type AssetDocument, type Part } from "../../core/mesh";
import type { PropSlot } from "../../../src/shared/world";
import { block } from "../../core/primitives";
import { lamp, meshPart, PAINTS } from "../../core/paint";
import { place } from "../props/kit";
import { limb } from "../props/plants";
import { cableRun, hanger, hazard, pipeLine, Rig, rod, beam } from "../rigging";
import {
  boardLight, boardParts, boardRect, frameRects, hatch, laylights, panelParts, panelRecess, pictureLights, toolBoard, workLamps,
  type FloorRect, type RecessPanel, type ToolBoard,
} from "../industry";
import { scorch, swarf } from "../cutting-wear";
import { stockRack } from "../stock-rack";
import { buildRoom, type RoomContext, type RoomRecipe } from "../room";
import { BEVEL, DIVERTED_LINE, linkRecipe, stationBands } from "./common";
import { COOLANT_DRUM } from "../cutting-fittings";
import { WALL } from "../wall";

const RING_BEAM = 7.2;
/** The hoist's runway over the jig (along x, on the hull's middle line), its I-section, its trolley's place and where the plate hangs. */
const RUNWAY = { x0: -38.4, x1: -19.6, y: 7.15, section: { depth: 0.36, width: 0.22, flange: 0.04, web: 0.03 } } as const;
const PLATE = { size: [2.4, 0.035, 1.3], bottom: 5.3 } as const;
/** Adam Sol's bench. */
const ADAM_BENCH = "cutting-bench";

/** The hoist: its runway on hangers from the roof, the trolley and chain block on it, the spreader bar over the hull with a plate in slings. */
function hoist(ctx: RoomContext): Part[] {
  const { Manifold } = manifold(), rig = new Rig();
  const jig = ctx.layout.props.find(slot => slot.kind === "jigHull")!, [jx, , jz] = jig.at;
  const { x0, x1, y, section } = RUNWAY, flangeTop = y + section.depth / 2, under = y - section.depth / 2;
  rig.add("iron", beam([x0, y, jz], [x1, y, jz], section));
  for (const x of [x0 + 1.1, jx - 5.2, jx + 5.6, x1 - 0.9]) hanger(rig, [x, flangeTop, jz], ctx.layout.ceiling, { width: section.width, across: [0, 0, 1] }, 0.03);
  for (const x of [x0 + 0.05, x1 - 0.05]) rig.add("rubber", block([x - 0.06, y - 0.14, jz - 0.14], [x + 0.06, y + 0.1, jz + 0.14], 0.02));
  // The trolley straddles the bottom flange on four wheels; the chain block hangs under it.
  for (const s of [-1, 1]) {
    rig.add("plate", block([jx - 0.3, under - 0.32, jz + s * 0.14 - 0.025], [jx + 0.3, under + 0.12, jz + s * 0.14 + 0.025], 0.008));
    for (const dx of [-0.18, 0.18]) rig.add("steel", Manifold.cylinder(0.04, 0.06, 0.06, 16, true).translate([jx + dx, under + 0.07, jz + s * 0.08]));
  }
  hazard(rig, [jx - 0.3, under - 0.32, jz - 0.19], [jx + 0.3, under - 0.05, jz - 0.165], 2, 0.1);
  hazard(rig, [jx - 0.3, under - 0.32, jz + 0.165], [jx + 0.3, under - 0.05, jz + 0.19], 2, 0.1);
  rig.add("shell", Manifold.cylinder(0.56, 0.17, 0.17, 24, true).rotate([0, 90, 0]).translate([jx, under - 0.5, jz]));
  rig.add("graphite", block([jx - 0.12, under - 0.66, jz - 0.2], [jx + 0.12, under - 0.34, jz + 0.2], 0.02));
  rig.add("brass", ...[-0.29, 0.29].map(dx => Manifold.cylinder(0.03, 0.18, 0.18, 24, true).rotate([0, 90, 0]).translate([jx + dx, under - 0.5, jz])));
  // Chain to the spreader bar, the bar hazard-edged, four slings down to the plate's corners.
  const bar = 6.0, chainFrom = under - 0.68;
  for (let k = 0; chainFrom - k * 0.07 > bar + 0.08; k++)
    rig.add("fittings", Manifold.cylinder(0.012, 0.03, 0.03, 8, true).subtract(Manifold.cylinder(0.02, 0.018, 0.018, 8, true)).rotate(k % 2 ? [0, 90, 0] : [90, 0, 0]).translate([jx, chainFrom - k * 0.07, jz]));
  rig.add("ochre", block([jx - 1.15, bar - 0.05, jz - 0.07], [jx + 1.15, bar + 0.05, jz + 0.07], 0.015));
  hazard(rig, [jx - 1.151, bar - 0.049, jz - 0.071], [jx + 1.151, bar + 0.049, jz + 0.071], 2, 0.07);
  const [pw, pt, pd] = PLATE.size, top = PLATE.bottom + pt;
  for (const sx of [-1, 1]) for (const sz of [-1, 1])
    rig.add("fittings", rod([jx + sx * 1.15, bar - 0.04, jz], [jx + sx * (pw / 2 - 0.08), top, jz + sz * (pd / 2 - 0.08)], 0.012, 6));
  const plate = block([jx - pw / 2, PLATE.bottom, jz - pd / 2], [jx + pw / 2, top, jz + pd / 2], 0.012)
    .subtract(Manifold.union([-0.6, 0, 0.6].map(dx => Manifold.cylinder(0.2, 0.11, 0.11, 18).rotate([90, 0, 0]).translate(jx + dx, top + 0.1, jz))));
  // The hoist's festoon: a power lead from the west end of the runway to the trolley.
  rig.addMesh("cable", cableRun([[x0 + 0.4, y - 0.3, jz + 0.12], [(x0 + jx) / 2, y - 0.5, jz + 0.12], [jx - 0.3, under - 0.1, jz + 0.12]], 0.022, 0.25));
  return [...rig.parts("jig-hoist"), meshPart("jig-hoist-plate", toMesh(plate), PAINTS.terracotta)];
}

/**
 * The Garden's diverted irrigation line, on from the wall over the Yard Door: along the wall to the line of the hull's
 * tail, across under the roof on drop rods to over the coolant drum, then down to a rubber hose into the drum's filler.
 */
function feedLine(ctx: RoomContext): Part[] {
  const { Manifold } = manifold();
  const door = ctx.layout.walls.east.openings[0], jig = ctx.layout.props.find(slot => slot.kind === "jigHull");
  if (!door || !jig) throw new Error("Cutting Yard: the diverted line needs the Yard Door and the jig");
  if (jig.yaw !== 0) throw new Error("Cutting Yard: the diverted line reaches the drum on an unturned jig");
  const { y, r, out } = DIVERTED_LINE, { floor, ceiling } = ctx.layout, face = floor.maxX, x = face - out, roof = floor.y + ceiling;
  // The filler on the drum's lid, off its middle cap toward the line's side.
  const fx = jig.at[0] + COOLANT_DRUM.x - 0.14, fz = jig.at[2] + COOLANT_DRUM.z + 0.14, lid = jig.at[1] + COOLANT_DRUM.top, drop = 3.4;
  const rig = pipeLine(new Rig(), "terracotta", [[face + 0.05, y, door.along], [x, y, door.along], [x, y, fz], [fx, y, fz], [fx, drop, fz]], r);
  rig.add("brass", rod([face - 0.04, y, door.along], [face, y, door.along], r + 0.04, 20), rod([fx, drop - 0.08, fz], [fx, drop + 0.04, fz], r + 0.025, 20));
  rig.add("graphite", block([x - r - 0.02, y - r - 0.03, (door.along + fz) / 2 - 0.03], [face, y + r + 0.03, (door.along + fz) / 2 + 0.03], 0.01));
  // Drop rods to the roof, each on a cleat with a clamp band round the pipe.
  for (const hx of [face - 3, (face + fx) / 2, fx + 0.6]) {
    rig.add("rods", rod([hx, y + r, fz], [hx, roof - 0.03, fz], 0.016, 8));
    rig.add("iron", block([hx - 0.08, roof - 0.03, fz - 0.08], [hx + 0.08, roof, fz + 0.08], 0.008));
    rig.add("graphite", rod([hx - 0.03, y, fz], [hx + 0.03, y, fz], r + 0.02, 16));
  }
  // The hose: a loose loop from the coupling down onto the filler's brass boss.
  rig.addMesh("cable", cableRun([[fx, drop - 0.08, fz], [fx + 0.22, 2.6, fz + 0.18], [fx + 0.12, 2.0, fz + 0.1], [fx, lid + 0.06, fz]], 0.05, 0.04));
  rig.add("brass", Manifold.cylinder(0.07, 0.07, 0.07, 16).rotate([-90, 0, 0]).translate(fx, lid - 0.01, fz));
  return rig.parts("diverted-line");
}

/**
 * Racks of plate and bar stock in the yard's blind arches (the same stock racks as the Court's), but for the arch behind
 * Adam's bench, which carries his tools on a board, and one on the east wall, a plain service bay, so the walls do not
 * all read as one.
 */
function stockWalls(ctx: RoomContext): Part[] {
  const racks = new Rig(), panels: RecessPanel[] = [], boards: ToolBoard[] = [], stock = ctx.rng("stock-racks");
  const nearest = (side: "west" | "east", z: number) => {
    const plan = ctx.plans.find(candidate => candidate.frame.side === side)!;
    return plan.bays.filter(bay => !bay.window).reduce((a, b) => Math.abs((a.arch.from + a.arch.to) / 2 - z) < Math.abs((b.arch.from + b.arch.to) / 2 - z) ? a : b);
  };
  const [board, service] = [nearest("west", ctx.layout.props.find(slot => slot.id === ADAM_BENCH)!.at[2]), nearest("east", 29)];
  for (const plan of ctx.plans)
    for (const bay of plan.bays) {
      if (bay.window) continue;
      if (bay === board) boards.push(toolBoard(plan.frame.matrix, boardRect(bay), ctx.spec.recess, "tools", ctx.rng("tools")));
      else if (bay === service) panels.push(panelRecess(plan, bay, ctx.spec.recess));
      else stockRack(plan, bay, ctx.spec.recess, stock, racks);
    }
  const west = ctx.plans.find(plan => plan.frame.side === "west")!;
  return [...boardParts("tool-board", boards, PAINTS.wood).map(part => ({ ...part, occludes: false })), ...pictureLights("tool-light", [boardLight(west, board, boards[0]!, ctx.spec.recess)]),
    ...panelParts("service-bays", panels), ...racks.parts("stock-racks")];
}

/**
 * Adam's worksite, in his bench's own frame (worked from its front, +z): a vise holding a drone's arm under repair, its
 * other segment and a toolbox beside it, a work lamp on an arm. Everything stays inside the bench's footprint.
 */
function adamsBench(ctx: RoomContext): Part[] {
  const slot = ctx.layout.props.find(candidate => candidate.id === ADAM_BENCH)!;
  const [, top, d] = slot.footprint, back = -d / 2 + 0.07;
  const { Manifold } = manifold();
  // The vise, and the lamp's base and shade.
  const graphite = Manifold.union([
    block([-0.95, top, 0.1], [-0.55, top + 0.22, 0.45], 0.03),
    block([0.75, top, back + 0.08], [0.95, top + 0.08, back + 0.28], 0.02),
    Manifold.cylinder(0.2, 0.16, 0.07, 10).rotate(-90, 0, 0).translate(0.55, top + 0.72, 0.05),
  ]);
  // A drone arm in the vise: two ochre segments, one clamped, one lying loose; a terracotta toolbox.
  const arm = [limb([-0.75, top + 0.2, 0.28], [-0.2, top + 0.34, 0.3], 0.07, 0.06, 6), limb([-0.1, top + 0.06, 0.38], [0.35, top + 0.06, 0.2], 0.06, 0.06, 6)];
  const lampArm = [limb([0.85, top + 0.08, back + 0.18], [0.7, top + 0.95, back + 0.3], 0.025, 0.025, 6), limb([0.7, top + 0.95, back + 0.3], [0.55, top + 0.9, 0.05], 0.025, 0.025, 6)];
  const toolbox = Manifold.union([block([0.05, top, -0.2], [0.55, top + 0.18, 0.05], 0.025), block([0.2, top + 0.18, -0.1], [0.4, top + 0.24, -0.05], 0.01)]);
  return [
    meshPart("adam-steel", place(slot, toMesh(graphite)), PAINTS.graphite),
    meshPart("adam-lamp-arm", place(slot, concat(lampArm, "lamp arm")), PAINTS.graphite),
    meshPart("adam-arm", place(slot, concat(arm, "drone arm")), PAINTS.ochre),
    meshPart("adam-toolbox", place(slot, toMesh(toolbox)), PAINTS.terracotta),
    lamp("adam-lamp", place(slot, toMesh(Manifold.cylinder(0.02, 0.15, 0.15, 10).rotate(-90, 0, 0).translate(0.55, top + 0.715, 0.05))), "DESK_LAMP"),
  ];
}

/** A hatched bay round a standing prop's footprint, `margin` clear of it. */
function ring(slot: PropSlot, margin: number, width: number): FloorRect[] {
  const [x, , z] = slot.at, quarter = Math.abs(Math.sin(slot.yaw)) > 0.5;
  const [w, d] = quarter ? [slot.footprint[2], slot.footprint[0]] : [slot.footprint[0], slot.footprint[2]];
  return frameRects([x - w / 2 - margin, z - d / 2 - margin, x + w / 2 + margin, z + d / 2 + margin], width);
}

/**
 * The floor's work: hatched bays, the lamps (laylight banks along the windows behind the hull and rafts over the
 * cutters' lane before it, warm spots down its north flank clear of the runway and the slung plate, a pendant a body's
 * height over Adam's bench and the cutting table), the scorch and the swarf.
 */
function yardFloor(ctx: RoomContext): Part[] {
  const { layout } = ctx, { floor, ceiling } = layout, random = ctx.rng("swarf");
  const slot = (id: string) => layout.props.find(candidate => candidate.id === id)!;
  const jig = slot("cutting-jig");
  const bays: FloorRect[] = [
    // The jig's bay: the plinth and the lane the cutters stand in along its north flank.
    ...frameRects([jig.at[0] - 4.5 - 0.6, jig.at[2] - 3.3 - 0.6, jig.at[0] + 4.5 + 0.6, jig.at[2] + 3.3 + 0.6], 0.25),
    // Adam's bay, as wide as the cutting table's that takes the cutter's stand with it.
    ...frameRects([-39.95, 21.3, -34.2, 25.4], 0.22), ...frameRects([-23.8, 35.4, -18.2, 39.8], 0.22),
    ...ring(slot("cutting-plates-west"), 0.3, 0.18), ...ring(slot("cutting-plates-east"), 0.3, 0.18), ...ring(slot("cutting-plates-jig"), 0.3, 0.18),
  ];
  ctx.decals.push(...scorch([[-38, 21.6, -34.4, 25], [-23.4, 35.6, -19.9, 39.4], [-29.5, 23.6, -24.5, 26.2]], floor.y, 0.6));
  // The opening's lintel beam, on this side of its wall (the Court draws its own side).
  const mouth = layout.walls.north.openings[0]!, lintel = block([mouth.along - mouth.width / 2 + 0.3, mouth.height - 0.3, floor.minZ + 0.5], [mouth.along + mouth.width / 2 - 0.3, mouth.height - 0.01, floor.minZ + 0.62], 0.03);
  return [
    meshPart("lintel", toMesh(lintel), PAINTS.graphite, false),
    ...hatch("yard-bays", bays, floor.y),
    ...laylights("laylights", [[jig.at[0] - 5.6, 37.4], [jig.at[0] + 5.6, 37.4]], floor.y + ceiling, true, 1.8, "LAYLIGHT_BANK"),
    ...laylights("laylights-lane", [-6, 0, 6].map(dx => [jig.at[0] + dx, 23.6] as const), floor.y + ceiling, true, 1.8),
    ...workLamps("table-pendants", [[slot(ADAM_BENCH).at[0] + 0.8, slot(ADAM_BENCH).at[2]], [slot("cutting-table-east").at[0] - 0.5, slot("cutting-table-east").at[2]]], floor.y, ceiling, 3.8, "BENCH_PENDANT", 0.6),
    ...workLamps("jig-spots", [-3, 0, 3].map(dx => [jig.at[0] + dx, jig.at[2] - 1.6] as const), floor.y, ceiling, 6.1, "HIGH_BAY_SPOT"),
    ...swarf("swarf", [{ at: [-36.3, 23.2], radius: 1.8, count: 36 }, { at: [-21.5, 37.6], radius: 2, count: 40 }, { at: [-27.5, 25.4], radius: 2.2, count: 26 }], random, floor.y),
  ];
}

const YARD: RoomRecipe = {
  layout: "CUTTING_YARD",
  wallField: "wall-field",
  floor: "floor-deck",
  bands: stationBands(RING_BEAM),
  structureTop: RING_BEAM,
  pilasterEvery: 6,
  arcade: { pier: WALL.pier, spring: 4.2, base: 1.6, recess: WALL.recess, thickness: WALL.thickness, bevel: BEVEL },
  landmark: ctx => [...hoist(ctx), ...feedLine(ctx)],
  dressing: ctx => [...stockWalls(ctx), ...adamsBench(ctx), ...yardFloor(ctx)],
};

export function generateCuttingYard(): AssetDocument {
  return buildRoom([YARD, linkRecipe("yard-door", "floor-deck", { every: 4, spring: 3.2, base: 1 })]);
}
