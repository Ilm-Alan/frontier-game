// The Heavy Lift Bay: the heavy-lift ring's hangar, Iko Brandt's floor. Two ochre gantry cranes (stiffened box girders
// on end trucks, heavy.ts `crane`) ride runways along the long walls, their connected hook-and-load silhouettes over a
// hatched landing zone with freight queued in its hatched bay; tall arches glaze the whole sun
// side onto Earth, and a catwalk ring crosses them at 4 m, climbed by crate stacks. The loading lock is a wide opening in
// the west wall onto the Freight Lock, its lane running in from the landing zone; the catwalk is broken over it, since a
// deck across the opening would stop the camera's boom. The crane console stands on its stepped deck under the north
// crane, and the Reactor Heart's warm light shows through the north door.
// Its light: Earth and the sun through the east arches (a brise-soleil shades them above their
// first transom, so the sun lies in one strip along the windows' foot instead of their bars across the whole floor),
// laylight banks between the cranes on that side and down the middle, the west and the lock's mouth the quiet side;
// warm pools on Iko's desk and the crane console, and a picture light on her tools.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../../core/manifold";
import { concat, type AssetDocument, type MeshData, type Part } from "../../core/mesh";
import { boardParts, boardRect, frameRects, hatch, laylights, pictureLights, toolBoard, workLamps, type FloorRect } from "../industry";
import { lamp, meshPart, PAINTS } from "../../core/paint";
import { block, slab } from "../../core/primitives";
import { toWorld } from "../wall-plan";
import { beam } from "../rigging";
import { buildRoom, type RoomContext, type RoomRecipe } from "../room";
import { transomHeights } from "../kit";
import { BEVEL, doorSurrounds, stationBands } from "./common";
import { WALL } from "../wall";
import { WALL_THICKNESS } from "../../../src/shared/world";

/** The ring beam: bands and pilasters stop under it. */
const RING_BEAM = 15.2;
/** The cranes' runways: a graphite I-beam this far off each long wall, its rail's top where the end trucks' wheels run. */
export const RUNWAY = { off: 0.45, width: 0.5, bottom: 7.9, rail: 8.6 } as const;
/** The landing zone under the south crane: an ochre outline this wide with hatched corners, open where the route crosses. */
const LANDING = { x: 6, z0: -85.8, z1: -77.2, line: 0.16, corner: 0.9, route: 0.45 } as const;

/**
 * The runways along the west and east walls, I-beams on brackets at every pier, each carrying its crane rail. They stop
 * a hand short of the end walls' faces (a shared wall's stands inside the floor's edge), a bracket by each end.
 */
export function runways(ctx: RoomContext): Part[] {
  const { Manifold } = manifold();
  const { floor, walls } = ctx.layout;
  const [z0, z1] = [floor.minZ + (walls.north.kind === "shared" ? WALL_THICKNESS : 0) + 0.1, floor.maxZ - (walls.south.kind === "shared" ? WALL_THICKNESS : 0) - 0.1];
  const beams: Manifold[] = [], rails: Manifold[] = [];
  for (const s of [-1, 1]) {
    const face = s < 0 ? floor.minX : floor.maxX, x = face - s * (RUNWAY.off + RUNWAY.width / 2);
    const top = RUNWAY.rail - 0.12;
    beams.push(beam([x, (RUNWAY.bottom + top) / 2, z0], [x, (RUNWAY.bottom + top) / 2, z1], { depth: top - RUNWAY.bottom, width: RUNWAY.width, flange: 0.06, web: 0.05 }));
    rails.push(block([x - 0.08, RUNWAY.rail - 0.14, z0], [x + 0.08, RUNWAY.rail, z1], 0.02));
    const plan = ctx.plans.find(candidate => candidate.frame.side === (s < 0 ? "west" : "east"))!;
    const piers = plan.bays.slice(1).map(bay => bay.arch.from - ctx.spec.pier / 2);
    // Over the loading lock's opening the runway hangs from its header: a bracket on the pier beside its near jamb, and
    // between the jambs every 4 m or so one standing on the header alone, from the opening's head up.
    const mounts = [...piers, z1 - 0.3, z0 + 0.3, ...plan.doors.map(door => door.from - ctx.spec.pier / 2)]
      .map((z): [number, number] => [z, RUNWAY.bottom - 1.2]);
    for (const door of plan.doors) {
      const n = Math.max(1, Math.round((door.to - door.from) / 4));
      for (let k = 1; k < n; k++) mounts.push([door.from + ((door.to - door.from) * k) / n, door.height]);
    }
    for (const [z, low] of mounts)
      beams.push(Manifold.hull([block([face - s * 0.02 - 0.01, low, z - 0.2], [face - s * 0.02 + 0.01, RUNWAY.rail - 0.12, z + 0.2], 0.005),
        block([x - RUNWAY.width / 2, RUNWAY.bottom - 0.05, z - 0.2], [x + RUNWAY.width / 2, RUNWAY.bottom, z + 0.2], 0.01)]));
  }
  return [meshPart("runways", toMesh(Manifold.union(beams)), PAINTS.graphite), meshPart("runway-rails", toMesh(Manifold.union(rails)), PAINTS.ochre, false)];
}

/**
 * Runway lights (catalogue DOWNLIGHT): a graphite can under each runway's beam over the middle of every other bay of
 * its wall, the last always, washing the wall and the freight at its foot.
 */
export function runwayLights(ctx: RoomContext): Part[] {
  const { Manifold } = manifold();
  const { floor } = ctx.layout;
  const cans: Manifold[] = [], faces: MeshData[] = [];
  for (const s of [-1, 1]) {
    const x = (s < 0 ? floor.minX : floor.maxX) - s * (RUNWAY.off + RUNWAY.width / 2);
    const plan = ctx.plans.find(candidate => candidate.frame.side === (s < 0 ? "west" : "east"))!;
    for (const bay of plan.bays.filter((_, k) => k % 2 === 0 || k === plan.bays.length - 1)) {
      const z = toWorld(plan.frame, [(bay.arch.from + bay.arch.to) / 2, 0, 0])[2];
      // The can's top sinks into the beam's flange; its lamp sits up inside its open foot.
      cans.push(Manifold.cylinder(0.17, 0.13, 0.13, 16).subtract(Manifold.cylinder(0.05, 0.1, 0.1, 16).translate(0, 0, -0.01)).rotate(-90, 0, 0).translate(x, RUNWAY.bottom - 0.16, z));
      faces.push(toMesh(Manifold.cylinder(0.01, 0.095, 0.095, 16).rotate(-90, 0, 0).translate(x, RUNWAY.bottom - 0.135, z)));
    }
  }
  return [meshPart("runway-light-cans", toMesh(Manifold.union(cans)), PAINTS.graphite, false), lamp("runway-lights", concat(faces, "runway lights"), "DOWNLIGHT")];
}

/**
 * Iko's tool board hangs in the south wall's bay behind her desk, beside her supply locker rather than behind it; the
 * other blind bays hold nothing and stay plain wall, leaving the two working cranes and their staged freight as the
 * room's strong silhouettes.
 */
function walls(ctx: RoomContext): Part[] {
  const random = ctx.rng("walls");
  const { recess } = ctx.spec;
  const desk = ctx.layout.props.find(slot => slot.id === "lift-foreman-desk")!;
  const south = ctx.plans.find(plan => plan.frame.side === "south")!;
  const board = south.bays.filter(bay => !bay.window).reduce((a, b) => Math.abs((a.arch.from + a.arch.to) / 2 - desk.at[0]) <= Math.abs((b.arch.from + b.arch.to) / 2 - desk.at[0]) ? a : b);
  // The locker stands in the board's bay: the board takes the bay's side clear of it.
  const locker = ctx.layout.props.find(slot => slot.id === "lift-supply-locker")!;
  const origin = toWorld(south.frame, [0, 0, 0])[0], along = toWorld(south.frame, [1, 0, 0])[0] - origin;
  const [lockerA, lockerB] = [-1, 1].map(s => (locker.at[0] + (s * locker.footprint[0]) / 2 - origin) / along).sort((a, b) => a - b) as [number, number];
  const [u0, v0, u1, v1] = boardRect(board);
  const clear: [number, number] = u1 - lockerB > lockerA - u0 ? [Math.max(u0, lockerB + 0.15), u1] : [u0, Math.min(u1, lockerA - 0.15)];
  const boards = [toolBoard(south.frame.matrix, [clear[0], v0, clear[1], v1], recess, "tools", random)];
  return [...boardParts("tools", boards, PAINTS.wood), ...pictureLights("tools-light", [{ plan: south, from: clear[0] + 0.2, to: clear[1] - 0.2, v: boards[0]!.top + 0.4, back: recess }])];
}

/**
 * The floor's loading markings: a hatched frame round every climbing stack's bay and the landing zone's ochre outline
 * under the south crane (hatched at its corners, open where the routes cross it).
 */
function markings(ctx: RoomContext): Part[] {
  const { floor } = ctx.layout;
  const rects: FloorRect[] = [];
  for (const slot of ctx.layout.props) {
    if (slot.kind !== "crateStack") continue;
    const [x, , z] = slot.at, [w, , d] = slot.footprint;
    rects.push(...frameRects([x - w / 2 - 0.4, z - d / 2 - 0.4, x + w / 2 + 0.4, z + d / 2 + 0.4], 0.25));
  }
  const { x, z0, z1, line, corner, route } = LANDING;
  const corners: FloorRect[] = [-1, 1].flatMap(s => [z0, z1].map(z => {
    const [xa, xb] = [s * x, s * (x - corner)], [za, zb] = [z, z === z0 ? z + corner : z - corner];
    return [Math.min(xa, xb), Math.min(za, zb), Math.max(xa, xb), Math.max(za, zb)] as FloorRect;
  }));
  rects.push(...corners);
  const west = ctx.plans.find(plan => plan.frame.side === "west")!, [lock] = west.doors, across = (lock!.from + lock!.to) / 2;
  const outline: MeshData[] = [];
  for (const s of [-1, 1]) {
    // Long sides between the corners (the west one open where the route to the lock crosses it), and the ends from each
    // corner in to the central route's gap.
    const sides: [number, number][] = s < 0 ? [[z0 + corner, across - route], [across + route, z1 - corner]] : [[z0 + corner, z1 - corner]];
    for (const [za, zb] of sides) outline.push(slab(s < 0 ? -x : x - line, za, s < 0 ? -x + line : x, zb, floor.y + 0.004));
    for (const z of [z0, z1]) {
      const [za, zb] = z === z0 ? [z0, z0 + line] : [z1 - line, z1];
      outline.push(slab(s < 0 ? -x + corner : route, za, s < 0 ? -route : x - corner, zb, floor.y + 0.004));
    }
  }
  return [...hatch("markings", rects, floor.y), meshPart("landing-outline", concat(outline, "landing outline"), PAINTS.ochre)];
}

const LIFT: RoomRecipe = {
  layout: "HEAVY_LIFT_BAY",
  wallField: "wall-field",
  floor: "floor-deck",
  bands: stationBands(RING_BEAM),
  structureTop: RING_BEAM,
  pilasterEvery: 7.5,
  arcade: { pier: WALL.pier, spring: 8.4, base: 1.4, recess: WALL.recess, thickness: WALL.thickness, bevel: BEVEL },
  sunshade: (_plan, bay) => transomHeights(bay)[0],
  landmark: runways,
  dressing: ctx => {
    const { floor, ceiling, props } = ctx.layout, desk = props.find(slot => slot.id === "lift-foreman-desk")!.at, console = props.find(slot => slot.id === "lift-console-deck")!.at;
    return [
      ...markings(ctx), ...walls(ctx), ...doorSurrounds(ctx, "DOOR_HEAD"),
      // Laylight banks hung between the cranes' girders, by the windows and down the middle.
      ...laylights("laylights", [...[-71, -76.2, -85.8, -94.2].map(z => [7.5, z] as const), ...[-73.6, -85.8, -94.2].map(z => [-2.5, z] as const)], floor.y + ceiling, true, 5, "LAYLIGHT_BANK"),
      ...workLamps("spots", [[desk[0], desk[2]], [console[0], console[2] + 0.4]], floor.y, ceiling, 6.4, "HIGH_BAY_SPOT"),
    ];
  },
};

export function generateHeavyLiftBay(): AssetDocument {
  return buildRoom([LIFT]);
}
