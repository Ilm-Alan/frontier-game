// The look as a property of place (engine/light-field.ts). The station: each room lit under its own look (look.ts
// `ROOM_LOOKS`), eased into the next across a doorway (BLEND metres either side of a door between two rooms) or along
// a link (from one end's room to the other's), so no surface's light and no frame's bloom ever steps as the
// player or the camera moves. The game's view and the shot pages' rooms read the same field. Past the rooms (their
// floors, walls, decks and roofs) the field's outside is open space at the place's exposure (`spaceAt`). Live cabin
// windows instead receive the actual system exterior frame; this field belongs only to cabin surfaces and their bake.
import type { Look } from "../../engine/lighting";
import { lightingOf } from "../../engine/look";
import { LIGHT_FIELD_FLOATS, packSurfaceLook, packVolume, type AirBox, type LightField } from "../../engine/light-field";
import { CONTENT, type CabinLayout } from "../../shared/content";
import { CABIN_LOOK, linearColor, lookOf, ROOM_AIR, SPACE_LOOK, STATION_EXPOSURE } from "../../shared/look";
import { STATION_KIT } from "../../shared/standards";
import { ALL_LAYOUTS, WORLD_ID, ZONE_LAYOUTS, WALL_THICKNESS, type RoomId, type RoomLayout, type Side } from "../../shared/world";

/** Metres either side of a door between two rooms over which one room's look eases into the other's. */
const BLEND = 2;
/** Metres past a door's jamb over which its easing fades out along the wall. */
const FEATHER = 1;
/** The field's cells (m a side), and how far it reaches past the station's floors. */
const CELL = 0.25, MARGIN = 2;

const LOOKS: Readonly<Record<RoomId, Look>> = Object.fromEntries(
  ALL_LAYOUTS.filter(layout => layout.kind === "room").map(({ id }) => [id, lightingOf(lookOf(id))]),
) as Record<RoomId, Look>;
/** Each hazy room's air (look.ts ROOM_AIR): its scattering albedo, linear, and its density a metre; clear rooms have none. */
const AIRS = new Map(Object.entries(ROOM_AIR).map(([id, air]) => [id, { albedo: linearColor(air!.albedo), density: air!.density }]));

/** Where a wall's opening meets the floor's edge, the way into the room through it, and the way along the wall. */
function doorway(layout: RoomLayout, side: Side, along: number): { at: [number, number]; inward: [number, number] } {
  const { floor } = layout;
  if (side === "north") return { at: [along, floor.minZ], inward: [0, 1] };
  if (side === "south") return { at: [along, floor.maxZ], inward: [0, -1] };
  if (side === "west") return { at: [floor.minX, along], inward: [1, 0] };
  return { at: [floor.maxX, along], inward: [-1, 0] };
}

/** Metres from (x, z) to a layout's floor (0 inside). */
const outside = (layout: RoomLayout, x: number, z: number) =>
  Math.hypot(Math.max(layout.floor.minX - x, x - layout.floor.maxX, 0), Math.max(layout.floor.minZ - z, z - layout.floor.maxZ, 0));

interface BlendDoor<Id extends string> { to: Id; width: number; at: readonly [number, number]; inward: readonly [number, number] }

/** The canonical blend: 2 m into a room and 1 m past a jamb, measured from its doorway. */
function doorShare(x: number, z: number, door: Pick<BlendDoor<string>, "width" | "at" | "inward">): number {
  const s = Math.max(0, (x - door.at[0]) * door.inward[0] + (z - door.at[1]) * door.inward[1]);
  const l = Math.abs((x - door.at[0]) * door.inward[1] - (z - door.at[1]) * door.inward[0]) - door.width / 2;
  return s >= BLEND || l >= FEATHER ? 0 : 0.5 * (1 - s / BLEND) * Math.min(1, 1 - Math.max(0, l) / FEATHER);
}

/** Each room's share of the look at (x, z) on the floor plane; the shares sum to 1. */
function lookShares(x: number, z: number, layouts: readonly RoomLayout[]): Map<RoomId, number> {
  let layout = layouts[0]!, nearest = Infinity;
  for (const candidate of layouts) {
    const d = outside(candidate, x, z);
    // A point on a shared edge belongs to a room before a link.
    if (d < nearest || (d === nearest && candidate.kind === "room" && layout.kind !== "room")) { layout = candidate; nearest = d; }
  }
  const shares = new Map<RoomId, number>();
  const doors = (Object.keys(layout.walls) as Side[]).flatMap(side => layout.walls[side].openings
    .filter(opening => opening.to !== "SPACE")
    .map(opening => ({ to: layouts.find(l => l.id === opening.to)!, width: opening.width, ...doorway(layout, side, opening.along) })));
  if (layout.kind === "link") {
    // Along a link, from the room at one end to the room at the other (a dead end: its one room's).
    const ends = doors.filter(door => door.to.kind === "room");
    if (ends.length < 2) {
      shares.set(ends[0]!.to.id as RoomId, 1);
      return shares;
    }
    const [a, b] = ends as [(typeof ends)[number], (typeof ends)[number]];
    const dx = b.at[0] - a.at[0], dz = b.at[1] - a.at[1];
    const u = Math.min(1, Math.max(0, ((x - a.at[0]) * dx + (z - a.at[1]) * dz) / (dx * dx + dz * dz)));
    shares.set(a.to.id as RoomId, 1 - u);
    shares.set(b.to.id as RoomId, (shares.get(b.to.id as RoomId) ?? 0) + u);
    return shares;
  }
  const room = layout.id as RoomId;
  let own = 1;
  for (const door of doors) {
    if (door.to.kind !== "room") continue;
    const share = doorShare(x, z, door);
    if (share === 0) continue;
    shares.set(door.to.id as RoomId, (shares.get(door.to.id as RoomId) ?? 0) + share);
    own -= share;
  }
  shares.set(room, (shares.get(room) ?? 0) + own);
  return shares;
}

/** Each roomless zone's look, made once. */
const openLooks = new Map<string, Look>();
/**
 * Open ground's look: its zone's own (content/zones/*: presentation.ground and presentation.grade), under open space's
 * accent and bloom. Every surface there stands outside, under the live sun and the sky, and over a sunlit floor whose
 * light comes back up at it: the ground's `bounce` of the sun's.
 */
function openLook(zoneId: string): Look {
  let open = openLooks.get(zoneId);
  if (!open) {
    const { ground, grade } = CONTENT.zones[zoneId]!.presentation, { bounce, ...light } = ground!;
    const look = lightingOf({ accent: SPACE_LOOK.accent, bloom: SPACE_LOOK.bloom, ...light, ...(grade && { grade }) });
    openLooks.set(zoneId, open = { ...look, groundBounce: [look.sunColor[0] * bounce, look.sunColor[1] * bounce, look.sunColor[2] * bounce] });
  }
  return open;
}
/**
 * The look at (x, z): the rooms' looks by their shares (the exposure is the station's, the same in every room), linearly.
 * Open ground without rooms stands wholly outside: its look is its zone's own.
 */
export function stationLookAt(x: number, z: number, zoneId = WORLD_ID): Look {
  const layouts = ZONE_LAYOUTS[zoneId]!;
  if (!layouts.length) return openLook(zoneId);
  const shares = [...lookShares(x, z, layouts)].map(([id, share]) => ({ look: LOOKS[id]!, share }));
  if (shares.length === 1) return shares[0]!.look;
  const sum = (pick: (look: Look) => number) => shares.reduce((total, { look, share }) => total + pick(look) * share, 0);
  const sum3 = (pick: (look: Look) => readonly number[]) => [0, 1, 2].map(k => sum(look => pick(look)[k]!)) as [number, number, number];
  const first = shares[0]!.look;
  const sunColor = sum3(look => look.sunColor);
  // Blend celestial radiance, not its ratio to the room key: the latter would brighten planets at every doorway.
  const bodyLight = sum(look => look.sunColor[0] * (look.bodyLight ?? 1)) / sunColor[0];
  return {
    sunColor, bodyLight, skyFill: sum(look => look.skyFill),
    exposure: first.exposure, accent: sum3(look => look.accent),
    bloom: sum(look => look.bloom),
    // A zone's rooms share one grade, as they share one exposure.
    ...(first.grade && { grade: first.grade }),
  };
}

/**
 * Open space's look at a place's `exposure`: its sun scaled by the exposures' ratio, so what stands in it
 * shows there as it does from the helm. The sky's own light is the frame's, not scaled here.
 */
function spaceAt(exposure: number): Look {
  const space = lightingOf(SPACE_LOOK), scale = SPACE_LOOK.exposure! / exposure;
  return { ...space, sunColor: space.sunColor.map(c => c * scale) as Look["sunColor"] };
}

/**
 * The hazy rooms' air (engine/light-field.ts `AirBox`): each room's own, even through its volume, the floor's rectangle
 * from a slab under its deck to one over its ceiling. It stops at the room's doorways: a ray's share of it is the
 * length it runs inside the box, which grows from nothing as the eye looks deeper in, so no edge shows.
 */
function airBoxes(layouts: readonly RoomLayout[]): AirBox[] {
  const slab = STATION_KIT.slabThickness;
  return layouts.flatMap(({ id, floor, ceiling }): AirBox[] => {
    const air = AIRS.get(id);
    return air ? [{ min: [floor.minX, floor.y - slab, floor.minZ], max: [floor.maxX, floor.y + ceiling + slab, floor.maxZ], ...air }] : [];
  });
}

const fields = new Map<string, LightField>();

/**
 * The station's light field over its floors, made once: each cell the rooms' look there (past their floors the
 * nearest's, which the bake reads on their walls' outer faces), under the rooms' volume (each floor WALL_THICKNESS past
 * its edges, a slab below its deck and above its ceiling), and open space's look past it at STATION_EXPOSURE. The game,
 * the shot pages and the bake read the same field. Open ground without rooms is one cell with no volume over it: every
 * surface stands outside, under its zone's own look and the live sun.
 */
export function stationLightField(zoneId = WORLD_ID): LightField {
  const cached = fields.get(zoneId);
  if (cached) return cached;
  const layouts = ZONE_LAYOUTS[zoneId]!;
  if (!layouts.length) {
    const data = new Float32Array(LIGHT_FIELD_FLOATS), outside = openLook(zoneId);
    packSurfaceLook(outside, data, 0);
    packVolume(Infinity, -Infinity, data, 0);
    const field: LightField = { origin: [0, 0], cell: CELL, width: 1, height: 1, data, outside };
    fields.set(zoneId, field);
    return field;
  }
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const { floor } of layouts) {
    minX = Math.min(minX, floor.minX); maxX = Math.max(maxX, floor.maxX);
    minZ = Math.min(minZ, floor.minZ); maxZ = Math.max(maxZ, floor.maxZ);
  }
  const origin: [number, number] = [minX - MARGIN, minZ - MARGIN];
  const width = Math.ceil((maxX - minX + 2 * MARGIN) / CELL), height = Math.ceil((maxZ - minZ + 2 * MARGIN) / CELL);
  const data = new Float32Array(width * height * LIGHT_FIELD_FLOATS);
  const cell = new Float32Array(LIGHT_FIELD_FLOATS);
  const slab = STATION_KIT.slabThickness;
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const o = (j * width + i) * LIGHT_FIELD_FLOATS, x = origin[0] + (i + 0.5) * CELL, z = origin[1] + (j + 0.5) * CELL;
    for (const [id, share] of lookShares(x, z, layouts)) {
      packSurfaceLook(LOOKS[id]!, cell, 0);
      for (let k = 0; k < LIGHT_FIELD_FLOATS; k++) data[o + k] = data[o + k]! + cell[k]! * share;
    }
    let bottom = Infinity, top = -Infinity;
    for (const { floor, ceiling } of layouts) {
      if (x < floor.minX - WALL_THICKNESS || x > floor.maxX + WALL_THICKNESS || z < floor.minZ - WALL_THICKNESS || z > floor.maxZ + WALL_THICKNESS) continue;
      bottom = Math.min(bottom, floor.y - slab);
      top = Math.max(top, floor.y + ceiling + slab);
    }
    packVolume(bottom, top, data, o);
  }
  const air = airBoxes(layouts);
  const field: LightField = { origin, cell: CELL, width, height, data, outside: spaceAt(STATION_EXPOSURE), ...(air.length > 0 && { air: { boxes: air } }) };
  fields.set(zoneId, field);
  return field;
}

/** The cabin field's cells (m a side), and how far its rooms' volume reaches past their boxes (over their walls, deck and roof). */
const CABIN_CELL = 0.5, CABIN_REACH = 0.8;
const cabinFields = new WeakMap<CabinLayout, LightField>();

/**
 * Cabin surfaces and probes under CABIN_LOOK, fenced by their actual room volumes. The outside look serves local
 * bake/preview sampling, not a second environment renderer: live windows use the helm's system-space frame.
 */
export function cabinLightField(cabin: CabinLayout): LightField {
  const known = cabinFields.get(cabin);
  if (known) return known;
  const inside = lightingOf(CABIN_LOOK);
  const reach = CABIN_REACH + 2 * CABIN_CELL;
  const [minX, minZ, maxX, maxZ] = cabin.rooms.reduce(([a, b, c, d], { box }) => [Math.min(a, box[0]), Math.min(b, box[1]), Math.max(c, box[2]), Math.max(d, box[3])], [Infinity, Infinity, -Infinity, -Infinity]);
  const origin: [number, number] = [minX - reach, minZ - reach];
  const width = Math.ceil((maxX - minX + 2 * reach) / CABIN_CELL), height = Math.ceil((maxZ - minZ + 2 * reach) / CABIN_CELL);
  const data = new Float32Array(width * height * LIGHT_FIELD_FLOATS);
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const o = (j * width + i) * LIGHT_FIELD_FLOATS, x = origin[0] + (i + 0.5) * CABIN_CELL, z = origin[1] + (j + 0.5) * CABIN_CELL;
    packSurfaceLook(inside, data, o);
    let bottom = Infinity, top = -Infinity;
    for (const { box: [x0, z0, x1, z1], ceiling } of cabin.rooms) {
      if (x <= x0 - CABIN_REACH || x >= x1 + CABIN_REACH || z <= z0 - CABIN_REACH || z >= z1 + CABIN_REACH) continue;
      bottom = cabin.floor - CABIN_REACH;
      top = Math.max(top, cabin.floor + ceiling + CABIN_REACH);
    }
    packVolume(bottom, top, data, o);
  }
  const field: LightField = { origin, cell: CABIN_CELL, width, height, data, outside: spaceAt(CABIN_LOOK.exposure!) };
  cabinFields.set(cabin, field);
  return field;
}
