// The Freight Lock: the Heavy Lift Bay's freight annex, west through its wide opening. The robots' stolen parts are staged
// here for the ship they are building: a hull module under a monorail hoist with a second module slung over it, ballast
// cell cages along the north wall, plate and cable stock at the welding bench on the south wall, and pallets in hatched
// bays down both sides of a launch lane that runs from the opening to the inner hangar doors on the west wall, closed and
// sealed behind their amber warning lamps until the ship is ready to go.
// Its light: no sun reaches this far in. A line of laylight banks over the launch lane is the
// bright spine from the opening to the hangar doors; the stock down both sides is the quiet, a warm pool on each work
// site. The lock's own air is the Bay's.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../../core/manifold";
import { concat, transform, type AssetDocument, type MeshData, type Part } from "../../core/mesh";
import { frameRects, hatch, laylights, panelParts, panelRecess, wallPipes, workLamps, type FloorRect, type RecessPanel } from "../industry";
import { meshPart, PAINTS, WARM_LIGHT } from "../../core/paint";
import { block, slab } from "../../core/primitives";
import type { Bay, WallPlan } from "../wall-plan";
import { buildRoom, type RoomContext, type RoomRecipe } from "../room";
import { BEVEL, doorSurrounds, stationBands } from "./common";
import { WALL } from "../wall";

/** The ring beam: bands and pilasters stop under it. */
const RING_BEAM = 11.2;
/** The wall pipes' height: under the blind arches' crowns, over the pallets and cages. */
const PIPES_AT = 5.05;
/** The launch lane's edge lines (z), from the opening to the hangar doors, `line` wide. */
const LANE = { z0: -84, z1: -78, line: 0.16 } as const;
/** The hangar doors' warning lamps: `height` metres up, `size` wide, `clear` either side of each leaf's seal. */
const LOCK_LAMPS = { height: 6, size: 0.22, clear: 0.35 } as const;

/** The hangar doors: the west wall's blind arches within 7 m of its middle. */
function lockBays(ctx: RoomContext): { plan: WallPlan; bays: Bay[] } {
  const plan = ctx.plans.find(candidate => candidate.frame.side === "west")!;
  const middle = (plan.frame.from + plan.frame.to) / 2;
  return { plan, bays: plan.bays.filter(bay => !bay.window && Math.abs((bay.arch.from + bay.arch.to) / 2 - middle) < 7) };
}

/**
 * The hangar doors to space: in the west wall's three middle blind arches, a hangar leaf at the recess's back (chalk,
 * ribbed across in graphite, a hatched band at its foot and an amber seal line up its meeting edge, flanked by a warning
 * lamp each side: the lock is sealed, and the client breathes them slowly in the warm-light draw they share).
 */
function hangar(ctx: RoomContext): Part[] {
  const { Manifold, CrossSection } = manifold();
  const { recess } = ctx.spec;
  const { plan, bays } = lockBays(ctx);
  const leaves: MeshData[] = [], ribs: MeshData[] = [], hazard: MeshData[] = [], seals: MeshData[] = [];
  for (const bay of bays) {
    const { from, to, sill, spring } = bay.arch, back = recess;
    const m = plan.frame.matrix;
    leaves.push(transform(toMesh(block([from + 0.05, sill, back - 0.06], [to - 0.05, spring + (to - from) / 2 - 0.05, back], 0.02)), m));
    const bars: Manifold[] = [];
    for (let v = sill + 1.6; v < spring; v += 1.1)
      bars.push(Manifold.cube([to - from - 0.3, 0.16, 0.09]).translate(from + 0.15, v, back - 0.14));
    bars.push(Manifold.cube([0.12, spring - sill - 0.1, 0.11]).translate((from + to) / 2 - 0.06, sill + 0.1, back - 0.16));
    ribs.push(transform(toMesh(Manifold.union(bars)), m));
    const band: [number, number] = [sill + 0.3, sill + 1.2], stripes: Manifold[] = [];
    for (let u = from - 1; u < to + 0.2; u += 0.5) stripes.push(new CrossSection([[[u, band[0]], [u + 0.25, band[0]], [u + 0.25 + (band[1] - band[0]), band[1]], [u + (band[1] - band[0]), band[1]]]]).extrude(0.03).translate(0, 0, back - 0.1));
    hazard.push(transform(toMesh(Manifold.union(stripes).intersect(block([from + 0.2, band[0], back - 0.11], [to - 0.2, band[1], back - 0.06], 0.004))), m));
    seals.push(transform(toMesh(block([(from + to) / 2 - 0.025, sill + 1.4, back - 0.18], [(from + to) / 2 + 0.025, spring - 0.3, back - 0.16], 0.004)), m));
    const { height, size, clear } = LOCK_LAMPS;
    for (const s of [-1, 1]) {
      const u = (from + to) / 2 + s * clear;
      seals.push(transform(toMesh(Manifold.cube([size, size, 0.1]).translate([u - size / 2, height - size / 2, back - 0.26])), m));
    }
  }
  return [
    meshPart("lock-leaves", concat(leaves, "lock leaves"), PAINTS.chalk),
    meshPart("lock-ribs", concat(ribs, "lock ribs"), PAINTS.graphite),
    meshPart("lock-hazard", concat(hazard, "lock hazard"), PAINTS.ochre, false),
    // Apart in the engine pack: the engine view breathes this status glow alone.
    { ...meshPart("lock-lamps", concat(seals, "lock seals and lamps"), WARM_LIGHT, false), apart: true },
  ];
}

/** Every blind arch the hangar doors do not fill: a panelled recess, its ribs and an ochre stencil plate. */
function panels(ctx: RoomContext): Part[] {
  const doors = new Set(lockBays(ctx).bays);
  const made: RecessPanel[] = [];
  for (const plan of ctx.plans)
    for (const bay of plan.bays)
      if (!bay.window && !doors.has(bay)) made.push(panelRecess(plan, bay, ctx.spec.recess));
  return panelParts("panels", made);
}

/**
 * The floor's loading markings: a hatched frame round every pallet, stack and cage and round the weld bay under the
 * hoist, the launch lane's two ochre edge lines from the opening to the doors, and a hatched band along the hangar
 * doors' foot.
 */
function markings(ctx: RoomContext): Part[] {
  const { floor } = ctx.layout;
  const rects: FloorRect[] = [];
  for (const slot of ctx.layout.props) {
    if (slot.kind !== "crateStack" && slot.kind !== "ingotPallet" && slot.kind !== "partsCage") continue;
    const [x, , z] = slot.at, [w, , d] = slot.footprint;
    rects.push(...frameRects([x - w / 2 - 0.4, z - d / 2 - 0.4, x + w / 2 + 0.4, z + d / 2 + 0.4], 0.25));
  }
  const module = ctx.layout.props.find(slot => slot.id === "freight-hull-module")!;
  rects.push(...frameRects([module.at[0] - 3.6, module.at[2] - 2.2, module.at[0] + 3.6, module.at[2] + 3.6], 0.25));
  const { bays } = lockBays(ctx), span = bays.flatMap(bay => [bay.arch.from, bay.arch.to]);
  rects.push([floor.minX + 0.3, Math.min(...span), floor.minX + 1.3, Math.max(...span)]);
  const { z0, z1, line } = LANE, edge: MeshData[] = [z0, z1].map(z => slab(floor.minX + 2.6, z - line / 2, floor.maxX - 0.3, z + line / 2, floor.y + 0.004));
  return [...hatch("markings", rects, floor.y), meshPart("lane-edges", concat(edge, "lane edges"), PAINTS.ochre)];
}

/** The lane's laylight banks (x, along its middle), hung 3.5 m under the roof, and the warm spots over the work sites: the module under the hoist, the welding bench, the stock by the opening and the staging by the doors. */
const LANE_BANKS = [-19.5, -28.5, -37.5, -46] as const;
const WORK_SPOTS = [[-29.5, -86.2], [-31.6, -71], [-19.6, -72.2], [-41, -88.4]] as const;

const FREIGHT: RoomRecipe = {
  layout: "FREIGHT_LOCK",
  wallField: "wall-field",
  floor: "floor-deck",
  bands: stationBands(RING_BEAM),
  structureTop: RING_BEAM,
  pilasterEvery: 5.2,
  arcade: { pier: WALL.pier, spring: 7, base: 1.4, recess: WALL.recess, thickness: WALL.thickness, bevel: BEVEL },
  landmark: hangar,
  dressing: ctx => [
    ...markings(ctx), ...panels(ctx), ...doorSurrounds(ctx, "DOOR_HEAD"),
    ...wallPipes({ ...ctx, plans: ctx.plans.filter(plan => plan.frame.side !== "west") }, PIPES_AT),
    ...laylights("laylights", LANE_BANKS.map(x => [x, (LANE.z0 + LANE.z1) / 2] as const), ctx.layout.floor.y + ctx.layout.ceiling, true, 3.5, "LAYLIGHT_BANK"),
    ...workLamps("spots", WORK_SPOTS, ctx.layout.floor.y, ctx.layout.ceiling, ctx.layout.ceiling - 4, "HIGH_BAY_SPOT"),
  ],
};

export function generateFreightLock(): AssetDocument {
  return buildRoom([FREIGHT]);
}
