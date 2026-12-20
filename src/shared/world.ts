// Ground-zone geometry: the collision, sight and camera space every zone gets from its layout. The layouts themselves,
// with the positions of NPCs, spawns, respawn points, interactables and arrival pads, are content/zones/*.ts.
import type { CameraBound, CameraSpace } from "./camera";
import type { Vec3 } from "./protocol";
import { STATION_KIT } from "./standards";
import { BoxIndex } from "./collision";
import MEASURED_SOLIDS from "./prop-solids.json";
import { PROP_BOX_KIND, type PropKind } from "./prop-kinds";
import { CONTENT } from "./content";
import { createWorld, GRAVITY, type Box, type BoxKind, type GroundWorld } from "./ground";
import { groundSolids, terrainOf, type Terrain } from "./terrain";

/** The game's hub zone: the ground the client draws before a snapshot names one (content/zones: `hub`). */
export const WORLD_ID: string = Object.values(CONTENT.zones).find(zone => zone.hub)!.id;

/** A room's id: a walked room of a zone (content/zones/*: `layout`, `presentation.rooms`). */
export type RoomId = string;
/** A link's id: a connector or the Court's Shears alcove, a deck and a shell but no room identity. */
export type LinkId = string;
export type DoorId = "BERTH_BAY" | "YARD_BAY";
export type Side = "north" | "south" | "east" | "west"; // north = −z, east = +x

/**
 * A gap in a wall, centred at `along` (x on north/south walls, z on east/west walls), `height` above the floor. One to
 * space may hang a `cupola` out of the wall over it.
 */
export interface Opening { along: number; width: number; height: number; to: RoomId | LinkId | "SPACE"; door?: DoorId; cupola?: Cupola }
/**
 * A glazed bay hung out of a wall over an opening to space, like an orbiting station's cupola: from the opening's
 * outline on the wall's outer face a solid roof runs `out` metres to a front pane, `inset` in from each jamb, standing
 * from `front` to `top` over the floor; side panes close it, and lower panes slope from the front's foot back and down
 * to the wall `drop` under the floor, so whoever stands at its mouth looks down past the deck onto what lies below.
 * Panes part about every `mullion` metres. Nobody walks into it: its mouth is glass to the player and the camera.
 */
export interface Cupola { out: number; inset: number; top: number; front: number; drop: number; mullion: number }
/**
 * A cupola's corners in wall-local metres (u along the wall, v up from the floor, w out from the floor's edge), its
 * mouth on the plane `base` out: mouth then front, each top left, top right, bottom right, bottom left along u.
 */
export function cupolaCorners({ along, width, height }: Opening, cupola: Cupola, base: number): { mouth: Vec3[]; front: Vec3[] } {
  const [a, c] = [along - width / 2, along + width / 2], { out, inset, top, front, drop } = cupola, w = base + out;
  return {
    mouth: [[a, height, base], [c, height, base], [c, -drop, base], [a, -drop, base]],
    front: [[a + inset, top, w], [c - inset, top, w], [c - inset, front, w], [a + inset, front, w]],
  };
}
/**
 * Glazing from `from` to `to` along the wall, between `sill` and `head` above the floor. A window run to the floor
 * (`sill` 0) may `lean`: its panes below `knee` lean out, their foot `out` metres further out on the deck, which runs on
 * under them, so a player standing at it looks down past the deck's edge.
 */
export interface WindowSpan { from: number; to: number; sill: number; head: number; mullion: number; lean?: { knee: number; out: number } }
/**
 * A `solid` wall stands just outside the floor edge; a `shared` wall stands just inside it, on the same line as the
 * neighbour's solid wall (both carry the same doors), so each side draws its own face. An opening as wide as its wall
 * leaves that side open: a link running straight between two rooms' doors.
 */
export interface WallSpec { kind: "solid" | "shared"; openings: Opening[]; windows: WindowSpan[] }
/**
 * `at` is the footprint's base centre; `footprint` is its extent before `yaw` turns it about y. A colliding prop's tops
 * are floors: a player jumps onto them, walks along them and drops off (ground.ts `standable`).
 */
export interface PropSlot { id: string; kind: PropKind; at: Vec3; yaw: number; footprint: Vec3; collides: boolean }
/** A player position and heading (forward is `(sin yaw, 0, cos yaw)`); the camera comes from `sweptCamera`. */
export interface ReviewPoint { at: Vec3; yaw: number }
/**
 * A point of an ochre route: a floor point (x, z), or a wall whose one opening the route runs
 * through, meaning that opening's middle on the floor's edge. Through every doorway both sides name the door, so the
 * two rooms' strips meet on the one line the door's `along` fixes.
 */
export type RoutePoint = readonly [x: number, z: number] | Side;
export interface RoomLayout {
  id: RoomId | LinkId; name: string; kind: "room" | "link";
  /** The name as copy says it after a preposition: "in Arrivals", "in the Garden Terrace". */
  place: string;
  /** Every derived box id starts with this (`garden` → `garden-floor`). */
  boxPrefix: string;
  floor: { minX: number; maxX: number; minZ: number; maxZ: number; y: number };
  /** Height of the ceiling above the floor. */
  ceiling: number; walls: Record<Side, WallSpec>;
  skylight?: { minX: number; maxX: number; minZ: number; maxZ: number };
  props: readonly PropSlot[];
  /** A link's room: the room whose asset draws it (build/station/room.ts `buildRoom`), so a room's pack is keyed by its own layouts and its links'. */
  drawnWith?: RoomId;
  /** Ochre routes, each a line of axis-aligned legs through its points; a route may end on another's line. */
  routes?: readonly (readonly RoutePoint[])[];
  /** REVIEW_VIEWS: the entrance looking in, the combat area and the landmark, then the establishing view from the main door. */
  review: readonly ReviewPoint[]; establishing?: { eye: Vec3; target: Vec3 };
}

/** One crate of a stack in the slot's own frame (x across the footprint's width, z along its depth, y up from its base). */
interface StackedCrate { min: Vec3; max: Vec3; tone: 0 | 1 }
/** A crate stack's wood pallet: the whole footprint, this high. */
export const CRATE_PALLET = 0.14;
/** A fraction in [0, 1) fixed by the slot id and `salt`: per-slot variety in the drawing. */
function slotFraction(id: string, salt: number): number {
  let hash = 0x811c9dc5 ^ salt;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193);
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
  return ((hash ^ (hash >>> 12)) >>> 0) / 2 ** 32;
}
/**
 * A crate stack's crates, as build/station draws them and a player stands on them: on the pallet a bottom row that
 * covers it (split in two on a footprint 1.8 m wide or more, the second a little lower) and one crate on top, set
 * off-centre, up to the footprint's height. The row is a ledge to climb from, so the top is two jumps up.
 */
export function crateStackCrates(slot: PropSlot): StackedCrate[] {
  const [w, h, d] = slot.footprint;
  const low = CRATE_PALLET + Math.min(1.1, (h - CRATE_PALLET) * 0.56);
  const crates: StackedCrate[] = [];
  if (w >= 1.8) {
    crates.push({ min: [-w / 2, CRATE_PALLET, -d / 2], max: [-0.02, low, d / 2], tone: 0 });
    const lower = 0.85 + slotFraction(slot.id, 1) * 0.15;
    crates.push({ min: [0.02, CRATE_PALLET, -d / 2], max: [w / 2, CRATE_PALLET + (low - CRATE_PALLET) * lower, d / 2], tone: 1 });
  } else crates.push({ min: [-w / 2, CRATE_PALLET, -d / 2], max: [w / 2, low, d / 2], tone: 0 });
  const top = Math.min(1, w * 0.5), depth = Math.min(d, 1.1);
  const x = (slotFraction(slot.id, 2) - 0.5) * (w - top) * 0.6, z = (slotFraction(slot.id, 3) - 0.5) * (d - depth) * 0.6;
  crates.push({ min: [x - top / 2, low, z - depth / 2], max: [x + top / 2, h, z + depth / 2], tone: 1 });
  return crates;
}
/**
 * A console deck's two tiers in the slot's own frame: an apron over the whole footprint half its height, and the deck
 * up to its full height, set back from the front (+z) and both ends by the apron's tread. Each rise is a step (under
 * STEP_HEIGHT on a deck up to 0.6 m), so a player or a machine walks up it; the console stands at the deck's back (−z).
 */
const CONSOLE_DECK_TREAD = 0.8;
export function consoleDeckTiers(slot: PropSlot): StackedCrate[] {
  const [w, h, d] = slot.footprint, t = CONSOLE_DECK_TREAD;
  return [
    { min: [-w / 2, 0, -d / 2], max: [w / 2, h / 2, d / 2], tone: 0 },
    { min: [-w / 2 + t, 0, -d / 2], max: [w / 2 - t, h, d / 2 - t], tone: 1 },
  ];
}
/**
 * A prop's solid in its own frame (x across its width, z along its depth, centred on its base): `[x0, z0, x1, z1, top]`,
 * solid from the base up to `top`; with a sixth `bottom`, solid only from that height up (a hung prop's keel or
 * nearby hardware over open air). Every measured surface remains standable at its drawn height.
 */
export type SolidBox = readonly [x0: number, z0: number, x1: number, z1: number, top: number, bottom?: number];
/** Whether a prop's collision is measured from its drawing (build/station/solids.ts): every colliding prop but a wall's. */
export const propSolid = (slot: PropSlot): boolean => slot.collides && PROP_BOX_KIND[slot.kind] !== "WALL";
/**
 * Every measured prop's solids by slot id: src/shared/prop-solids.json, which `bun build/build.ts` writes from the rooms
 * it draws (build/station/solids.ts), or a fresh measure handed to `useSolids`.
 */
let solids: Readonly<Record<string, readonly SolidBox[]>> = MEASURED_SOLIDS as unknown as Record<string, readonly SolidBox[]>;
/**
 * The boxes a colliding prop blocks with: its measured solids (the drawing's tops: a desk's surface and what stands on
 * it, a crate stack's tiers, a planter's rim), a wall's footprint, or a prop not yet measured's footprint.
 */
function propBoxes(slot: PropSlot): Box[] {
  const kind = PROP_BOX_KIND[slot.kind], measured = propSolid(slot) ? solids[slot.id] : undefined;
  if (!measured) return [propBox(slot, kind)];
  return measured.map(([x0, z0, x1, z1, top, bottom = 0], i) => localBox(slot, `${slot.id}-${i}`, [x0, bottom, z0], [x1, top, z1], kind));
}

const slab = STATION_KIT.slabThickness;
export const WALL_THICKNESS = 0.5;
function box(id: string, x: number, y: number, z: number, w: number, h: number, d: number, kind: BoxKind): Box {
  return { id, center: [x, y, z], size: [w, h, d], kind };
}

/**
 * How far over an object's surface a mark or a work beam stands, metres: clear of the face it is drawn on, so a mote,
 * a gem or a beam end never sits buried in the model.
 */
const SURFACE_CLEAR = 0.06;
/** The most a surface point may be pushed off its authored focus, metres: a mark always stays on its object. */
const MAX_PUSH = 0.6;
/** A point on a solid's surface, the solid it belongs to, and the face it stands off (a unit axis pointing out). */
export interface SurfacePoint { point: Vec3; box: Box; normal: Vec3 }
/**
 * Where a thing should be marked or aimed at, given the authored `focus` where its working surface is. An authored
 * focus generally lies a centimetre or two inside the measured solid of the prop it belongs to, so a mark or a beam
 * drawn at it sinks into the model. The answer is the focus walked out along one axis, through every solid in its way
 * (a measured prop is many overlapping parts), to `SURFACE_CLEAR` past the last; the other two coordinates stay where
 * the focus put them. Of the six ways out, the shortest whole walk wins, so a thin screen gives its front, a low crate
 * its lid and a handwheel lying flat its hub's top, never a point beside its rim.
 *
 * Null when the focus is already clear of every solid (it is a surface point of its own), or when every way out
 * would carry the mark further than `MAX_PUSH` from where the content put it.
 */
export function surfaceOf(focus: Readonly<Vec3>, boxes: readonly Box[]): SurfacePoint | null {
  const solids = boxes.filter(box => box.kind !== "RAILING" && box.kind !== "FLOOR" && box.kind !== "CEILING");
  const shell = boxes.filter(box => box.kind === "FLOOR" || box.kind === "CEILING");
  const holders = solids.filter(box => clearance(box, focus) <= 0);
  if (!holders.length) return null;
  let best: { point: Vec3; axis: number; sign: 1 | -1; far: number } | null = null;
  for (let axis = 0; axis < 3; axis++) for (const sign of [1, -1] as const) {
    const point: Vec3 = [focus[0], focus[1], focus[2]];
    for (let more = holders; more.length; more = solids.filter(box => clearance(box, point) <= 0)) {
      const out = sign > 0 ? Math.max(...more.map(box => box.center[axis]! + box.size[axis]! / 2)) : Math.min(...more.map(box => box.center[axis]! - box.size[axis]! / 2));
      point[axis] = out + sign * SURFACE_CLEAR;
      if (Math.abs(point[axis]! - focus[axis]!) > MAX_PUSH) break;
    }
    const far = Math.abs(point[axis]! - focus[axis]!);
    // A way out through the deck or the roof leaves the mark where nobody sees it.
    if (far <= MAX_PUSH && (!best || far < best.far) && !shell.some(box => clearance(box, point) <= 0)) best = { point, axis, sign, far };
  }
  if (!best) return null;
  const normal: Vec3 = [0, 0, 0];
  normal[best.axis] = best.sign;
  return { point: best.point, box: holders.reduce((nearest, box) => clearance(box, focus) > clearance(nearest, focus) ? nearest : box), normal };
}
/** How far `point` stands outside `box` (negative: inside it), the deepest axis deciding. */
function clearance(box: Box, point: Readonly<Vec3>): number {
  return Math.max(
    Math.abs(point[0] - box.center[0]) - box.size[0] / 2,
    Math.abs(point[1] - box.center[1]) - box.size[1] / 2,
    Math.abs(point[2] - box.center[2]) - box.size[2] / 2,
  );
}
/**
 * Deck, roof, then each wall cut at every opening and window edge: along each stretch the wall is WALL, except a DOOR
 * box up an opening with a door, GLASS across a cupola's mouth, the gap of any other open opening, and GLASS between a
 * window's sill and head. A window's lean and a cupola stand outside the wall, past its box. A window may
 * run above an opening (a clerestory over bay doors). Then the colliding props.
 */
export function roomBoxes(layout: RoomLayout): Box[] {
  const { boxPrefix: id, floor, ceiling } = layout;
  const x = (floor.minX + floor.maxX) / 2, z = (floor.minZ + floor.maxZ) / 2;
  const w = floor.maxX - floor.minX, d = floor.maxZ - floor.minZ;
  const result = [
    box(`${id}-floor`, x, floor.y - slab / 2, z, w, slab, d, "FLOOR"),
    box(`${id}-roof`, x, floor.y + ceiling + slab / 2, z, w, slab, d, "CEILING"),
  ];
  for (const side of ["west", "east", "north", "south"] as const) {
    const spec = layout.walls[side];
    const alongZ = side === "west" || side === "east";
    const outward = side === "west" || side === "north" ? -1 : 1;
    const edge = (alongZ ? (outward < 0 ? floor.minX : floor.maxX) : (outward < 0 ? floor.minZ : floor.maxZ))
      + outward * (spec.kind === "solid" ? 1 : -1) * WALL_THICKNESS / 2;
    const start = alongZ ? floor.minZ : floor.minX, end = alongZ ? floor.maxZ : floor.maxX;
    const piece = (pieceId: string, from: number, to: number, bottom: number, top: number, kind: BoxKind) => {
      if (top - bottom > .01) result.push(alongZ
        ? box(pieceId, edge, floor.y + (bottom + top) / 2, (from + to) / 2, WALL_THICKNESS, top - bottom, to - from, kind)
        : box(pieceId, (from + to) / 2, floor.y + (bottom + top) / 2, edge, to - from, top - bottom, WALL_THICKNESS, kind));
    };
    const openings = spec.openings.map(opening => ({ ...opening, from: opening.along - opening.width / 2, to: opening.along + opening.width / 2 }));
    const cuts = [...new Set([start, end, ...openings.flatMap(o => [o.from, o.to]), ...spec.windows.flatMap(s => [s.from, s.to])]
      .map(u => Math.min(end, Math.max(start, u))))].sort((a, b) => a - b);
    for (let i = 1; i < cuts.length; i++) {
      const [from, to] = [cuts[i - 1]!, cuts[i]!], mid = (from + to) / 2;
      if (to - from <= .01) continue;
      const opening = openings.find(o => o.from < mid && mid < o.to);
      const window = spec.windows.find(s => s.from < mid && mid < s.to);
      const bottom = opening ? opening.height : 0;
      if (opening?.door) piece(`${id}-${side}-door-${opening.along}`, from, to, 0, opening.height, "DOOR");
      else if (opening?.cupola) piece(`${id}-${side}-cupola-${opening.along}`, from, to, 0, opening.height, "GLASS");
      if (!window) {
        piece(`${id}-${side}-${opening ? "header-" : ""}${from}`, from, to, bottom, ceiling, "WALL");
        continue;
      }
      piece(`${id}-${side}-sill-${from}`, from, to, bottom, window.sill, "WALL");
      piece(`${id}-${side}-window-${from}`, from, to, Math.max(bottom, window.sill), window.head, "GLASS");
      piece(`${id}-${side}-head-${from}`, from, to, window.head, ceiling, "WALL");
    }
  }
  for (const slot of layout.props) if (slot.collides) result.push(...propBoxes(slot));
  return result;
}

/** The prop's footprint turned by its yaw, as an axis-aligned box (the zone map draws a prop by it). */
export function propBox(slot: PropSlot, kind: BoxKind): Box {
  const [fx, fy, fz] = slot.footprint;
  const cos = Math.abs(Math.cos(slot.yaw)), sin = Math.abs(Math.sin(slot.yaw));
  return box(slot.id, slot.at[0], slot.at[1] + fy / 2, slot.at[2], cos * fx + sin * fz, fy, sin * fx + cos * fz, kind);
}
/** A box from `min` to `max` in the slot's own frame, turned by its yaw, as an axis-aligned box. */
function localBox(slot: PropSlot, id: string, min: Vec3, max: Vec3, kind: BoxKind): Box {
  const c = Math.cos(slot.yaw), s = Math.sin(slot.yaw);
  const x = (min[0] + max[0]) / 2, z = (min[2] + max[2]) / 2, w = max[0] - min[0], d = max[2] - min[2];
  return box(id, slot.at[0] + c * x + s * z, slot.at[1] + (min[1] + max[1]) / 2, slot.at[2] - s * x + c * z,
    Math.abs(c) * w + Math.abs(s) * d, max[1] - min[1], Math.abs(s) * w + Math.abs(c) * d, kind);
}

/** The room of `layouts` whose floor holds the point (x, z) on the floor plane, or null (a link, a doorway's alcove, outside). */
function roomIn(layouts: readonly RoomLayout[], x: number, z: number): RoomId | null {
  for (const layout of layouts) {
    const { floor } = layout;
    if (layout.kind === "room" && x >= floor.minX && x <= floor.maxX && z >= floor.minZ && z <= floor.maxZ) return layout.id as RoomId;
  }
  return null;
}
/** Walked envelopes and open ground only. Opaque camera obstruction comes from the client's rendered scenery. */
function cameraSpaceOf(layouts: readonly RoomLayout[], ground: Terrain | undefined): CameraSpace {
  return {
    bounds: layouts.map(({ floor, ceiling }): CameraBound => ({ lo: [floor.minX, floor.y, floor.minZ], hi: [floor.maxX, floor.y + ceiling, floor.maxZ], chamfer: 0 })),
    ...(ground ? { ground } : {}),
  };
}
/** Collides with `measured` in place of prop-solids.json: build/station/solids.ts checks a fresh measure before writing it. */
export function useSolids(measured: Readonly<Record<string, readonly SolidBox[]>>): void {
  solids = measured;
  interactableFocuses.clear();
  geometries.clear();
}

/** Every ground zone's rooms and links, by zone id. */
export const ZONE_LAYOUTS: Readonly<Record<string, readonly RoomLayout[]>> =
  Object.fromEntries(Object.values(CONTENT.zones).map(zone => [zone.id, zone.layout]));
/** Every zone's layouts together, to find one by id (a room's pack, its look); each zone's coordinates are its own. */
export const ALL_LAYOUTS: readonly RoomLayout[] = Object.values(ZONE_LAYOUTS).flat();
const LAYOUT_ZONES: ReadonlyMap<string, string> = new Map(Object.entries(ZONE_LAYOUTS).flatMap(([zone, layouts]) => layouts.map(layout => [layout.id, zone] as const)));
/** The zone a room or link belongs to (content's ids are one zone's alone). */
export const zoneOfLayout = (id: RoomId | LinkId): string => LAYOUT_ZONES.get(id)!;
/** Shared movement/sight geometry and walked camera envelopes; rendered camera surfaces belong to the client. */
export interface ZoneGeometry {
  id: string;
  layouts: readonly RoomLayout[];
  boxes: readonly Box[];
  /** What hides a nameplate, chat bubble or pointer target from the eye: the room shells and what stands on open ground, never the props inside a room. */
  sightIndex: BoxIndex;
  camera: CameraSpace;
  world: GroundWorld;
  roomAt(x: number, z: number): RoomId | null;
}
/** Each interactable's visual surface point and the face it stands off (null: no face found), cached per zone and object id. */
const interactableFocuses = new Map<string, Map<string, { point: Vec3; normal: Vec3 | null }>>();
function interactableSurface(zoneId: string, object: { id: string; position: readonly number[]; height: number }) {
  let found = interactableFocuses.get(zoneId);
  if (!found) interactableFocuses.set(zoneId, found = new Map());
  let surface = found.get(object.id);
  if (!surface) {
    const focus: Vec3 = [object.position[0]!, object.position[1]! + object.height, object.position[2]!];
    const hit = surfaceOf(focus, zoneGeometry(zoneId).boxes);
    found.set(object.id, surface = hit ? { point: hit.point, normal: hit.normal } : { point: focus, normal: null });
  }
  return surface;
}
/**
 * The visual surface of interactable `object` in zone `zoneId`: its position raised by its marker height, then pushed
 * out through the nearest face of its prop's solids. No approach direction is authored. Markers, picking, the work beam
 * and the stardust share this point; guidance and interaction range use the object's position. Cached: content never moves.
 */
export function interactableFocus(zoneId: string, object: { id: string; position: readonly number[]; height: number }): Vec3 {
  return [...interactableSurface(zoneId, object).point];
}
/** The outward unit normal of the face `interactableFocus` stands off, or null when the focus needed no push. */
export function interactableNormal(zoneId: string, object: { id: string; position: readonly number[]; height: number }): Vec3 | null {
  const { normal } = interactableSurface(zoneId, object);
  return normal && [...normal];
}

const geometries = new Map<string, ZoneGeometry>();
/**
 * Whether a zone is open ground: no rooms, walked on a height grid under the sky. On a world it is that world's surface
 * (`surface`); without one it is a station's own decks, standing where the station flies (station-sun.ts `zonePose`).
 */
export const openGround = (zone: { layout: readonly unknown[] }): boolean => zone.layout.length === 0;

/**
 * A ground zone's geometry, constructed and cached identically for every zone: its rooms' boxes, and for open ground
 * its height grid (provided before this is first asked: terrain.ts `provideTerrain`), the rock standing on it and its
 * gravity. Rock hides what is behind it from the eye as a room's shell does.
 */
export function zoneGeometry(zoneId: string): ZoneGeometry {
  let geometry = geometries.get(zoneId);
  if (geometry) return geometry;
  const zone = CONTENT.zones[zoneId], layouts = ZONE_LAYOUTS[zoneId];
  if (!zone || !layouts) throw new Error(`no geometry for zone ${zoneId}`);
  const terrain = openGround(zone) ? terrainOf(zoneId) : undefined;
  if (openGround(zone) && !terrain) throw new Error(`zone ${zoneId}'s ground (${terrainPackId(zoneId)}.bin) is not provided yet`);
  // Rock hides what is behind it; a sheet of glass underfoot hides nothing.
  const solids = groundSolids(terrain), rock = solids.filter(box => box.kind === "WALL" || !box.id.startsWith("glass-"));
  const boxes = [...layouts.flatMap(roomBoxes), ...solids], shells = [...layouts.flatMap(layout => roomBoxes({ ...layout, props: [] })), ...rock];
  geometry = {
    id: zoneId, layouts, boxes, sightIndex: new BoxIndex(shells), camera: cameraSpaceOf(layouts, terrain),
    world: createWorld(boxes, { terrain, gravity: GRAVITY * (zone.gravity ?? 1) }), roomAt: (x, z) => roomIn(layouts, x, z),
  };
  geometries.set(zoneId, geometry);
  return geometry;
}
/** A zone's open ground as the build makes it: the drawn pack's id, and with `.bin` its height grid's asset (build/terrain). */
export const terrainPackId = (zoneId: string): string => `terrain-${zoneId.toLowerCase().replaceAll("_", "-")}`;

