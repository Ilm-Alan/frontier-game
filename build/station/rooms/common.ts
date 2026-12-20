// What every station room shares beyond the kit: the band set, door signs and surrounds, the recipe for a link drawn
// with its room, and the ochre routes painted on a floor from its layout's route points.
import type { MeshData, Part } from "../../core/mesh";
import type { FixtureKind } from "../../../src/shared/fixtures";
import { DECAL_ONTO, type PackDecal } from "../../../src/engine/pack-format";
import type { RecipeRef } from "../../../src/shared/recipes";
import { ALL_LAYOUTS, type LinkId, type RoomLayout, type RoutePoint } from "../../../src/shared/world";
import { manifold, toMesh } from "../../core/manifold";
import { concat, transform } from "../../core/mesh";
import { floorDecal, rounded } from "../decals";
import { downlights, type FloorRect } from "../industry";
import { lamp, meshPart, PAINTS, tone } from "../../core/paint";
import { block } from "../../core/primitives";
import { WALL } from "../wall";
import type { RoomContext, RoomRecipe } from "../room";

/** Graphite kick, chalk wainscot, the room's accent band and a rivet line, then a graphite ring beam from `ringBeam`. */
export function stationBands(ringBeam: number): RoomRecipe["bands"] {
  return [
    { strip: "graphite", from: 0, to: 0.5, proud: 0.05 },
    { strip: "wall.wainscot", from: 0.5, to: 1.5, proud: 0.02 },
    { strip: "wall.accent", from: 1.5, to: 1.75, proud: 0.03 },
    { strip: "wall.rivets", from: 1.75, to: 2, proud: 0.02 },
    { strip: "graphite", from: ringBeam, to: ringBeam + 0.5, proud: 0.03 },
  ];
}

/** Every architecture bevel; a link's open end stops short by exactly this, its room's door chamfer. */
export const BEVEL = 0.2;
/**
 * The irrigation branch the cutters ran from the Garden's line through the wall over the Yard Door: its height on both
 * walls (over the door's surround, under the Yard's ring beam), radius, and how far proud of a wall face it runs.
 */
export const DIVERTED_LINE = { y: 6.85, r: 0.075, out: 0.2 } as const;

/**
 * A connector drawn with its room: the station bands under a ring beam at `ceiling − 0.55`, blind arches springing at
 * `spring`, on the room's wall field and a floor of its own.
 */
export function linkRecipe(layout: LinkId, floor: RecipeRef, arcade: { every: number; spring: number; base: number }, anchors?: RoomRecipe["anchors"]): RoomRecipe {
  const { ceiling } = ALL_LAYOUTS.find(candidate => candidate.id === layout)!;
  return {
    layout, wallField: "wall-field", floor, bands: stationBands(ceiling - 0.55), structureTop: ceiling - 0.55, pilasterEvery: arcade.every,
    arcade: { pier: WALL.pier, spring: arcade.spring, base: arcade.base, recess: WALL.recess, thickness: WALL.thickness, bevel: BEVEL },
    landmark: () => [], dressing: ctx => linkLights(ctx.layout), ...(anchors ? { anchors } : {}),
  };
}

/** A link's own light: downlights down its middle, about LINK_LIGHT_SPACING apart, so it is lit as the rooms it joins are. */
const LINK_LIGHT_SPACING = 4;
function linkLights(layout: RoomLayout): Part[] {
  const { minX, maxX, minZ, maxZ, y } = layout.floor, alongX = maxX - minX >= maxZ - minZ;
  const [from, to] = alongX ? [minX, maxX] : [minZ, maxZ], count = Math.max(1, Math.round((to - from) / LINK_LIGHT_SPACING));
  const at = Array.from({ length: count }, (_, k): [number, number] => {
    const s = from + ((k + 0.5) * (to - from)) / count;
    return alongX ? [s, (minZ + maxZ) / 2] : [(minX + maxX) / 2, s];
  });
  return downlights(`${layout.id}-downlights`, at, y + layout.ceiling);
}

/** Inward heading (the sign's facing) of each wall. */
export const INWARD = { north: 0, south: Math.PI, west: Math.PI / 2, east: -Math.PI / 2 } as const;
/**
 * Every ochre route is this wide, so two rooms' lines meet edge to edge through a doorway. Feet step onto, off and turn
 * on a line at its legs' ends (a door, a turn, where it stops), so each leg's paint is worn thin over `worn` metres at
 * either end, never more than a third of the leg; its long edges stay crisp, as feet walk along a line.
 */
const ROUTE = { width: 0.6, radius: 0.02, depth: 0.05, rough: 0.5, worn: 0.8 } as const;
/** A floor rectangle [x0, z0, x1, z1]. */
type RouteRect = FloorRect;

/** Where a route point lies on the floor: the point itself, or its wall's one opening's middle on the floor's edge. */
function routePoint(layout: RoomLayout, point: RoutePoint): readonly [number, number] {
  if (typeof point !== "string") return point;
  const [opening, ...others] = layout.walls[point].openings;
  if (!opening || others.length) throw new Error(`${layout.id}: a route through the ${point} wall needs that wall's one opening`);
  const { floor } = layout;
  const edge = { north: floor.minZ, south: floor.maxZ, west: floor.minX, east: floor.maxX }[point];
  return point === "north" || point === "south" ? [opening.along, edge] : [edge, opening.along];
}

/** The pieces of `a` outside `b`. */
function outside(a: RouteRect, b: RouteRect): RouteRect[] {
  const [ax0, az0, ax1, az1] = a, [bx0, bz0, bx1, bz1] = b;
  if (bx0 >= ax1 || bx1 <= ax0 || bz0 >= az1 || bz1 <= az0) return [a];
  const [x0, x1] = [Math.max(ax0, bx0), Math.min(ax1, bx1)];
  const pieces: RouteRect[] = [];
  if (bx0 > ax0) pieces.push([ax0, az0, bx0, az1]);
  if (bx1 < ax1) pieces.push([bx1, az0, ax1, az1]);
  if (bz0 > az0) pieces.push([x0, az0, x1, bz0]);
  if (bz1 < az1) pieces.push([x0, bz1, x1, az1]);
  return pieces;
}

/**
 * A polyline's legs along x or z (`where` names it in errors), each a band `width` wide on its line, reaching half the
 * width past a turn so the corner is square, and stopping at its ends. Legs overlap at their turns.
 */
export function polylineLegs(points: readonly (readonly [number, number])[], width: number, where: string): RouteRect[] {
  const half = width / 2, legs: RouteRect[] = [];
  for (let i = 1; i < points.length; i++) {
    const [p, q] = [points[i - 1]!, points[i]!];
    const alongX = p[1] === q[1];
    if (!alongX && p[0] !== q[0]) throw new Error(`${where}: legs run along x or z, not (${p}) → (${q})`);
    const reach = (point: readonly [number, number]) => (point === p ? i > 1 : i < points.length - 1) ? half : 0;
    const [low, high] = (alongX ? p[0] < q[0] : p[1] < q[1]) ? [p, q] : [q, p];
    const [a0, a1] = alongX ? [low[0] - reach(low), high[0] + reach(high)] : [low[1] - reach(low), high[1] + reach(high)];
    const across = alongX ? p[1] : p[0];
    legs.push(alongX ? [a0, across - half, a1, across + half] : [across - half, a0, across + half, a1]);
  }
  return legs;
}

/**
 * The layout's route legs (polylineLegs), stopping on a door's point or a free end. A door's point comes from its
 * opening's `along`, so the lines either side of a doorway lie on one line; a route ending on another's line overlaps it.
 */
export function routeLegs(layout: RoomLayout, width: number = ROUTE.width): RouteRect[] {
  return (layout.routes ?? []).flatMap(route => polylineLegs(route.map(point => routePoint(layout, point)), width, `${layout.id} route`));
}

/**
 * The layout's ochre routes as non-overlapping floor rectangles: its legs, each
 * stopping at the edge of a band drawn before it.
 */
export function routeRects(layout: RoomLayout): RouteRect[] {
  const rects: RouteRect[] = [];
  for (const leg of routeLegs(layout)) {
    let pieces: RouteRect[] = [leg];
    for (const drawn of rects) pieces = pieces.flatMap(piece => outside(piece, drawn));
    rects.push(...pieces);
  }
  return rects;
}

/**
 * The layout's ochre routes painted on its floor: a paint decal a leg, worn at its ends (ROUTE). Decals never fight,
 * so the legs overlap at their turns rather than butting as routeRects' pieces do, which would print a seam and the
 * corners' notches across a line; at a turn both legs' worn ends lie over the corner, as feet wear it from both ways.
 */
export function routeDecals(layout: RoomLayout): PackDecal[] {
  const color = tone("ochre", 0.62);
  return routeLegs(layout).map(([x0, z0, x1, z1]) => {
    const [along, across] = [Math.max(x1 - x0, z1 - z0), Math.min(x1 - x0, z1 - z0)];
    return floorDecal([x0, z0, x1, z1], layout.floor.y, ROUTE.depth, DECAL_ONTO.floor, 0, {
      kind: "paint", shape: rounded(along, across, ROUTE.radius), color, opacity: 1, rough: ROUTE.rough, relief: 0,
      worn: Math.min(ROUTE.worn, along / 3),
    });
  });
}

/**
 * The door surround: jambs and head this wide, standing this far proud of the face (inside the pilasters' 0.12), and
 * lapping `lap` over the door's chamfered mouth, so the bands that stop at the mouth's edge end inside the jambs.
 */
export const SURROUND = { width: 0.35, proud: 0.1, lap: 0.01 } as const;
/** A lit door's strip: along the head's face over the opening, this tall, standing this far proud of the surround. */
const DOOR_LIGHT = { height: 0.12, proud: 0.03 } as const;

/**
 * A graphite surround framing each door on the room face, so a tall blank wall round a door reads as engineered
 * structure, like the graphite frames on the glazed arches. It never occludes (a lip would print a sawtooth on the
 * shell, as the pilasters would). With `light`, a strip of it runs along the head's face over the opening, so the
 * door reads as a way on from across the room.
 */
export function doorSurrounds(ctx: RoomContext, light?: FixtureKind): Part[] {
  const { Manifold } = manifold();
  const pieces: MeshData[] = [], strips: MeshData[] = [];
  const { width, proud, lap } = SURROUND, b = ctx.spec.bevel;
  for (const plan of ctx.plans)
    for (const door of plan.doors) {
      const [a, c, top] = [door.from - b, door.to + b, door.height + b];
      pieces.push(transform(toMesh(Manifold.union([
        block([a - width, 0, -proud], [a + lap, top + width, 0.02], 0.04),
        block([c - lap, 0, -proud], [c + width, top + width, 0.02], 0.04),
        block([a - width, top - lap, -proud], [c + width, top + width, 0.02], 0.04),
      ])), plan.frame.matrix));
      const mid = top + width / 2;
      if (light) strips.push(transform(toMesh(block([a, mid - DOOR_LIGHT.height / 2, -proud - DOOR_LIGHT.proud],
        [c, mid + DOOR_LIGHT.height / 2, -proud + 0.01], 0.01)), plan.frame.matrix));
    }
  if (!pieces.length) return [];
  return [
    meshPart("door-surrounds", concat(pieces, "door surrounds"), PAINTS.graphite, false),
    ...(light && strips.length ? [lamp("door-lights", concat(strips, "door lights"), light)] : []),
  ];
}

