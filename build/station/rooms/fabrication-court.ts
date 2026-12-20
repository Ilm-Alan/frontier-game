// The Fabrication Court: a workshop round the 4 m fabricator press with its orange hatch and its ram over the platen,
// in the north-west corner, deep in from the Arrivals door. One tool-storage group occupies the north wall's first arch
// east of the press; stock racks loaded with bar and plate fill the other blind arches of the north and west walls under
// cable trays, a quieter service bay behind the press and on the east wall. A cutting table stands in from the Arrivals
// door under its own lamp, a welding bench north of the alcove door in its own hatched bay under its own lamp (the
// welder's rod tin on its hood is a find, and must read from the floor), stock crates on the east wall, the shop's
// desk on the west wall's pier south of the alcove door, and south of
// it the stock lay-down: pallets of plate, the scrap skip, bins and crates, in a hatched bay. The south wall is open onto
// the Cutting Yard (cutting-yard.ts) between a jamb at each corner, the hull on its jig reading through it. The Arrival Court link and the Shears
// alcove are drawn here; the alcove is the named machine's stage: a hatched mouth, a hatched dais under a lamp, scrap
// from its work, panelled arches.
// Its light: no sun reaches it, so laylights over the way in from Arrivals and on south to the
// Yard are its bright spine; the working north wall is the warm side, a pool before the press, a pendant at the
// cutting table, the welding bench and the stock lay-down, and picture lights on the tool storage and on the rack in
// the alley behind the press.
import type { Manifold } from "manifold-3d";
import { scorch, swarf } from "../cutting-wear";
import { manifold, toMesh } from "../../core/manifold";
import type { AssetDocument, Part } from "../../core/mesh";
import {
  boardLight, boardParts, boardRect, cableTrays, frameRects, hatch, laylights, panelParts, panelRecess, pictureLights, toolBoard, workLamps,
  type FloorRect, type RecessPanel, type ToolBoard,
} from "../industry";
import { meshPart, PAINTS } from "../../core/paint";
import { block } from "../../core/primitives";
import { cableRun, Rig } from "../rigging";
import { stockRack } from "../stock-rack";
import { buildRoom, type RoomContext, type RoomRecipe } from "../room";
import { toWorld, type Bay } from "../wall-plan";
import { BEVEL, linkRecipe, stationBands } from "./common";
import { WALL } from "../wall";

const RING_BEAM = 7.2;
/** The wall cable trays hang this far under the ceiling. */
const WALL_TRAYS = 1.9;

/**
 * One tool-storage group beside the press, in the first blind north arch it leaves open; stock racks in the other blind
 * arches of the north and west walls but the one the press hides, quieter ribbed service bays there and on the east wall.
 */
function toolWalls(ctx: RoomContext): Part[] {
  const random = ctx.rng("tool-walls"), boards: ToolBoard[] = [], panels: RecessPanel[] = [], racks = new Rig(), stock = ctx.rng("stock-racks");
  const north = ctx.plans.find(plan => plan.frame.side === "north")!;
  // The press stands against the north wall (its u is x): the arch behind it gets a panel, not a rack nobody sees.
  const press = ctx.layout.props.find(prop => prop.kind === "fabricatorPress")!, pressX = [press.at[0] - press.footprint[0] / 2, press.at[0] + press.footprint[0] / 2];
  const hidden = (side: string, bay: Bay) => side === "north" && bay.arch.from < pressX[1]! && bay.arch.to > pressX[0]!;
  const focal = north.bays.filter(bay => !bay.window && !hidden("north", bay))
    .reduce((a, b) => a.arch.from < b.arch.from ? a : b);
  for (const plan of ctx.plans)
    for (const bay of plan.bays) {
      if (bay.window) continue;
      const side = plan.frame.side;
      if (bay === focal) boards.push(toolBoard(plan.frame.matrix, boardRect(bay), ctx.spec.recess, "tools", random));
      else if ((side === "north" || side === "west") && !hidden(side, bay)) stockRack(plan, bay, ctx.spec.recess, stock, racks);
      else panels.push(panelRecess(plan, bay, ctx.spec.recess));
    }
  // The west wall's north rack stands in the alley behind the press, which the laylights and the press's pool never
  // reach: a picture light over it lights its stock, and so the alley.
  const west = ctx.plans.find(plan => plan.frame.side === "west")!;
  const alley = west.bays.filter(bay => !bay.window).reduce((a, b) => (toWorld(west.frame, [(a.arch.from + a.arch.to) / 2, 0, 0])[2] < toWorld(west.frame, [(b.arch.from + b.arch.to) / 2, 0, 0])[2] ? a : b));
  // Thin tools receive the room's light but cast no soot-sized occlusion onto their backing.
  return [...boardParts("tool-walls", boards, PAINTS.wood).map(part => ({ ...part, occludes: false })),
    // The tools' light hangs a body's height clear of the racks before the board.
    ...pictureLights("tool-light", [boardLight(north, focal, boards[0]!, ctx.spec.recess, 0.8)]),
    ...pictureLights("alley-rack-light", [{ plan: west, from: alley.arch.from + 0.5, to: alley.arch.to - 0.5, v: alley.arch.spring + 0.2, back: ctx.spec.recess }]),
    ...panelParts("service-bays", panels), ...racks.parts("stock-racks")];
}

/**
 * Hatching round the press's three open sides, clear of its footprint, the welding bench's work bay and the stock
 * lay-down's; the lamps (laylight rafts over the ways through and the stock in the corner by the door; a warm pool
 * before the press; pendants over the cutting table, before the welding bench and by the stock lay-down, each a body's
 * height clear of what is under it) and a tray overhead; the swarf and scorch the cutters' work leaves.
 */
function shopFloor(ctx: RoomContext): Part[] {
  const press = ctx.layout.props.find(slot => slot.kind === "fabricatorPress")!;
  const [px, , pz] = press.at, [pw, , pd] = press.footprint, gap = 0.12, band = 0.3;
  const [x0, z0, x1, z1] = [px - pw / 2 - gap - band, pz - pd / 2, px + pw / 2 + gap + band, pz + pd / 2 + gap + band];
  const bays: FloorRect[] = [
    [x0, z1 - band, x1, z1], [x0, z0, x0 + band, z1 - band], [x1 - band, z0, x1, z1 - band],
    ...frameRects([-34.75, -3.9, -32, -1.4], 0.22), ...frameRects([-34.15, 8.4, -30.2, 15.4], 0.22),
  ];
  const { floor, ceiling } = ctx.layout;
  const table = ctx.layout.props.find(slot => slot.id === "fabrication-cutting-table")!;
  const welding = ctx.layout.props.find(slot => slot.id === "fabrication-welding")!;
  const random = ctx.rng("swarf");
  ctx.decals.push(...scorch([[-34.6, -3.8, -32.2, -1.6]], floor.y, 0.55));
  // The south opening's lintel from this side: a beam under its soffit.
  const mouth = ctx.layout.walls.south.openings[0]!, [from, to] = [mouth.along - mouth.width / 2 + 0.3, mouth.along + mouth.width / 2 - 0.3];
  const lintel = block([from, mouth.height - 0.3, floor.maxZ - 0.12], [to, mouth.height - 0.01, floor.maxZ - 0.001], 0.03);
  return [
    meshPart("lintel", toMesh(lintel), PAINTS.graphite, false),
    ...hatch("press-hatch", bays, floor.y),
    // Laylight rafts over the ways through, under the ceiling's beams and the tray.
    ...laylights("laylights", [[-21, 0.6], [-25.6, 0.6], [-30.2, 0.6], [-20.4, -6.4]], floor.y + ceiling, true, 1.8),
    ...laylights("laylights-south", [[-27, 5], [-27, 10.6], [-27, 16.2]], floor.y + ceiling, false, 1.8),
    ...workLamps("press-spot", [[px, pz + pd / 2 + 1.2]], floor.y, ceiling, 6.2, "HIGH_BAY_SPOT"),
    ...workLamps("pendants", [[table.at[0], table.at[2] + 0.4], [welding.at[0] + 1.1, welding.at[2] + 1.6], [-33.4, 12]], floor.y, ceiling, 4.6, "BENCH_PENDANT", 0.6),
    ...cableTrays("trays", [{ from: [floor.minX + 0.6, floor.y + ceiling - 0.95, -1.2], to: [floor.maxX - 0.6, floor.y + ceiling - 0.95, -1.2] }], floor.y + ceiling),
    // Trays along the north and west walls over the stock racks, and the press motor's feed dropped from the north one.
    ...cableTrays("wall-trays", [
      { from: [floor.minX + 0.6, floor.y + ceiling - WALL_TRAYS, floor.minZ + 0.6], to: [floor.maxX - 0.6, floor.y + ceiling - WALL_TRAYS, floor.minZ + 0.6] },
      { from: [floor.minX + 0.6, floor.y + ceiling - WALL_TRAYS, floor.minZ + 1.2], to: [floor.minX + 0.6, floor.y + ceiling - WALL_TRAYS, floor.maxZ - 0.6] },
    ], floor.y + ceiling),
    meshPart("press-feed", cableRun([[px - 1.05, floor.y + ceiling - WALL_TRAYS + 0.06, floor.minZ + 0.6], [px - 1.05, 5.2, pz - 1.5], [px - 1.05, press.at[1] + press.footprint[1] + 0.42, pz - 0.95]], 0.03, 0.08), PAINTS.rubber, false),
    ...swarf("swarf", [{ at: [-33.6, -2.8], radius: 1, count: 30 }, { at: [-28.6, -5.2], radius: 1.1, count: 22 }, { at: [-32.6, 11.8], radius: 1.7, count: 26 }], random, floor.y),
  ];
}

const COURT: RoomRecipe = {
  layout: "FABRICATION_COURT",
  wallField: "wall-field",
  floor: "floor-deck",
  bands: stationBands(RING_BEAM),
  structureTop: RING_BEAM,
  pilasterEvery: 6,
  arcade: { pier: WALL.pier, spring: 4.2, base: 1.6, recess: WALL.recess, thickness: WALL.thickness, bevel: BEVEL },
  landmark: () => [],
  dressing: ctx => [...toolWalls(ctx), ...shopFloor(ctx)],
};

/**
 * The Shears alcove: hatching across its mouth and round the dais, a lamp over the dais, scrap from the Shears' work
 * heaped at the dais's back edge, and panelled arches.
 */
function alcove(ctx: RoomContext): Part[] {
  const { floor, ceiling } = ctx.layout;
  const dais = ctx.layout.props.find(slot => slot.kind === "dais")!;
  const [dx, dy, dz] = dais.at, [dw, dh, dd] = dais.footprint;
  const { Manifold } = manifold();
  const random = ctx.rng("scrap");
  // Sheared plates heaped along the dais's back (west) edge, where the Shears never stands.
  const chalk: Manifold[] = [], graphite: Manifold[] = [];
  for (let k = 0; k < 5; k++) {
    const z = dz - dd / 2 + 0.5 + (k * (dd - 1)) / 4, x = dx - dw / 2 + 0.4 + random() * 0.15, s = 0.2 + random() * 0.1;
    (k % 2 ? graphite : chalk).push(block([-s, 0, -s * 1.4], [s, s * 0.7, s * 1.4], 0.03).rotate(0, random() * 50 - 25, 0).translate(x, dy + dh, z));
  }
  return [
    ...hatch("mouth-hatch", [[floor.maxX - 0.9, 0.2, floor.maxX - 0.3, 5.8], ...frameRects([floor.minX, dz - dd / 2 - 0.9, dx + dw / 2 + 0.9, dz + dd / 2 + 0.9], 0.3)], floor.y),
    ...workLamps("alcove-lamp", [[dx + 1.4, dz]], floor.y, ceiling, 4.9, "HIGH_BAY_SPOT"),
    meshPart("scrap-chalk", toMesh(Manifold.union(chalk)), PAINTS.chalk),
    meshPart("scrap-graphite", toMesh(Manifold.union(graphite)), PAINTS.graphite),
    ...panelParts("alcove-panels", ctx.plans.flatMap(plan => plan.bays.filter(bay => !bay.window).map(bay => panelRecess(plan, bay, ctx.spec.recess)))),
  ];
}

export function generateFabricationCourt(): AssetDocument {
  const alcoveRecipe = linkRecipe("fabrication-assembly", "floor-deck", { every: 4.5, spring: 3.5, base: 1.2 });
  return buildRoom([
    COURT,
    linkRecipe("arrival-court", "floor-terrace", { every: 4, spring: 3.2, base: 1 }),
    { ...alcoveRecipe, dressing: ctx => [...alcoveRecipe.dressing(ctx), ...alcove(ctx)] },
  ]);
}
