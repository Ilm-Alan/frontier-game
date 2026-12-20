// What a captain has charted: each place (an area, with the rooms and links it holds) is found by walking into any of
// them (a new captain's home rooms are known).
// The zone shard saves its scoped DISCOVERY flag and the zone map draws the same authoritative knowledge.
import { CONTENT } from "./content";
import { ZONE_LAYOUTS, type LinkId, type RoomId, type Side } from "./world";

/** A doorway out of a place: the place it opens onto, its middle (halfway through the wall, the one point the map marks it at), and the way in. */
export interface MapDoor { to: RoomId | LinkId; at: readonly [number, number]; inward: readonly [number, number] }
/**
 * One room or link of a ground zone: its discovery `key` is the zone area that holds it (what Progress counts as a
 * place, what a GO objective names and what the map names it under the pointer).
 */
export interface MapPlace {
  id: RoomId | LinkId; name: string; kind: "room" | "link"; key: string;
  floor: { minX: number; maxX: number; minZ: number; maxZ: number; y: number };
  doors: readonly MapDoor[];
}

type Floor = MapPlace["floor"];
/** A doorway through `side` of `floor` at `along`: halfway across the wall to `beyond`'s floor, and the way in. */
const EDGE: Record<Side, (floor: Floor, beyond: Floor, along: number) => Pick<MapDoor, "at" | "inward">> = {
  north: (floor, beyond, along) => ({ at: [along, (floor.minZ + beyond.maxZ) / 2], inward: [0, 1] }),
  south: (floor, beyond, along) => ({ at: [along, (floor.maxZ + beyond.minZ) / 2], inward: [0, -1] }),
  west: (floor, beyond, along) => ({ at: [(floor.minX + beyond.maxX) / 2, along], inward: [1, 0] }),
  east: (floor, beyond, along) => ({ at: [(floor.maxX + beyond.minX) / 2, along], inward: [-1, 0] }),
};

const cache = new Map<string, readonly MapPlace[]>();
/** A set of places by id, kept with the set: the map's lookups ask it for every door of every place. */
const BY_ID = new WeakMap<readonly MapPlace[], ReadonlyMap<string, MapPlace>>();
function byId(places: readonly MapPlace[]): ReadonlyMap<string, MapPlace> {
  let known = BY_ID.get(places);
  if (!known) BY_ID.set(places, known = new Map(places.map(place => [place.id, place])));
  return known;
}
/**
 * A ground zone's places in its layouts' order (the zone shard's sight spaces), each door listed from both sides: a
 * doorway one side names is the other's too, just across the wall.
 */
export function zonePlaces(zoneId: string): readonly MapPlace[] {
  let places = cache.get(zoneId);
  if (places) return places;
  // Its rooms and links alone: open ground (no rooms) has no places yet, and needs no grid for that.
  const layouts = ZONE_LAYOUTS[zoneId] ?? [], areas = CONTENT.zones[zoneId]?.areas ?? [];
  const floors = new Map(layouts.map(layout => [layout.id as string, layout.floor]));
  const doors = new Map<string, MapDoor[]>(layouts.map(layout => [layout.id, []]));
  const add = (from: string, door: MapDoor) => {
    const list = doors.get(from)!;
    // The other side already named this doorway (within a doorway's width: two doorways to one place never are).
    if (!list.some(known => known.to === door.to && Math.hypot(known.at[0] - door.at[0], known.at[1] - door.at[1]) < 1.5)) list.push(door);
  };
  for (const layout of layouts) for (const side of Object.keys(EDGE) as Side[]) for (const opening of layout.walls[side].openings) {
    if (opening.to === "SPACE" || !doors.has(opening.to)) continue;
    const edge = EDGE[side](layout.floor, floors.get(opening.to)!, opening.along);
    add(layout.id, { to: opening.to, ...edge });
    add(opening.to, { to: layout.id, at: edge.at, inward: [-edge.inward[0], -edge.inward[1]] });
  }
  places = layouts.map(layout => {
    const area = areas.find(({ rooms }) => rooms?.includes(layout.id))!;
    return { id: layout.id, name: layout.name, kind: layout.kind, key: area.id, floor: layout.floor, doors: doors.get(layout.id)! };
  });
  byId(places);
  cache.set(zoneId, places);
  return places;
}
// Every zone's places are made at load, so the map's first press and the server's first discovery both find them made.
for (const zoneId of Object.keys(CONTENT.zones)) zonePlaces(zoneId);

/**
 * Where the map shows a marker standing in a place not yet drawn: on the nearest drawn doorway that leads towards it
 * (where that doorway's arrow out stands), fewest unfound places first, then the closest to the marker; null when no
 * drawn place leads there.
 */
export function doorTowards(places: readonly MapPlace[], shown: (place: MapPlace) => boolean, target: MapPlace,
  at: readonly [number, number]): [number, number] | null {
  const known = byId(places);
  let frontier = [target];
  const seen = new Set([target.id]);
  while (frontier.length) {
    let best: { point: [number, number]; distance: number } | null = null;
    const next: MapPlace[] = [];
    for (const place of frontier) for (const door of place.doors) {
      const other = known.get(door.to)!;
      if (shown(other)) {
        const distance = Math.hypot(door.at[0] - at[0], door.at[1] - at[1]);
        if (!best || distance < best.distance) best = { point: [door.at[0], door.at[1]], distance };
      } else if (!seen.has(other.id)) {
        seen.add(other.id);
        next.push(other);
      }
    }
    if (best) return best.point;
    frontier = next;
  }
  return null;
}

/** The place of `places` holding a point: the highest floor at or under it, else null (outside every floor). */
export function placeAt(places: readonly MapPlace[], position: readonly number[]): MapPlace | null {
  let found: MapPlace | null = null;
  for (const place of places) {
    const f = place.floor;
    if (f.y > position[1]! + 0.5 || position[0]! < f.minX || position[0]! > f.maxX || position[2]! < f.minZ || position[2]! > f.maxZ) continue;
    if (!found || f.y > found.floor.y) found = place;
  }
  return found;
}
