// Ground residency follows conservative portal sightlines, including the next room's visible set before exposure.
import { CONTENT } from "./content";
import { ZONE_ROOMS } from "./look";
import type { Vec3 } from "./protocol";
import { ZONE_LAYOUTS, type RoomId, type RoomLayout } from "./world";

type LayoutId = RoomLayout["id"];
interface ZoneResidency {
  layouts: readonly RoomLayout[];
  rooms: readonly RoomId[];
  roomLayouts: readonly RoomLayout[];
  arrivals: ReadonlyMap<LayoutId, readonly RoomId[]>;
}
const cache = new Map<string, ZoneResidency>();

type AngleRange = readonly [number, number];
interface Portal { to: LayoutId; a: readonly [number, number]; b: readonly [number, number] }

/** Directions from any point of the observer floor through an aperture: a conservative convex angular cone. */
function portalAngles(floor: RoomLayout["floor"], portal: Portal): AngleRange[] {
  const angles: number[] = [];
  for (const x of [floor.minX, floor.maxX]) for (const z of [floor.minZ, floor.maxZ]) for (const p of [portal.a, portal.b]) {
    const dx = p[0] - x, dz = p[1] - z;
    if (dx * dx + dz * dz > 1e-12) angles.push(Math.atan2(dz, dx));
  }
  if (!angles.length) return [[-Math.PI, Math.PI]];
  angles.sort((a, b) => a - b);
  let gap = -1, after = 0;
  for (let i = 0; i < angles.length; i++) {
    const next = angles[(i + 1) % angles.length]! + (i + 1 === angles.length ? 2 * Math.PI : 0);
    if (next - angles[i]! > gap) { gap = next - angles[i]!; after = i; }
  }
  // An aperture inside the observer region can be seen in every direction.
  if (2 * Math.PI - gap > Math.PI + 1e-9) return [[-Math.PI, Math.PI]];
  const from = angles[(after + 1) % angles.length]!, to = angles[after]!;
  return from <= to ? [[from, to]] : [[from, Math.PI], [-Math.PI, to]];
}

/** Keep an angular beam through successive apertures; opaque turns stop streaming dependencies. */
function portalRooms(source: RoomLayout, portals: ReadonlyMap<LayoutId, readonly Portal[]>): Set<LayoutId> {
  const visible = new Set<LayoutId>(), covered = new Map<LayoutId, AngleRange[]>();
  const views = new Map<Portal, AngleRange[]>();
  const pending: { id: LayoutId; range: AngleRange }[] = [{ id: source.id, range: [-Math.PI, Math.PI] }];
  while (pending.length) {
    const { id, range } = pending.pop()!;
    const previous = covered.get(id) ?? [];
    if (previous.some(old => old[0] <= range[0] + 1e-9 && old[1] >= range[1] - 1e-9)) continue;
    previous.push(range); covered.set(id, previous); visible.add(id);
    for (const portal of portals.get(id)!) {
      let aperture = views.get(portal);
      if (!aperture) { aperture = portalAngles(source.floor, portal); views.set(portal, aperture); }
      for (const view of aperture) {
        const from = Math.max(range[0], view[0]), to = Math.min(range[1], view[1]);
        if (from <= to) pending.push({ id: portal.to, range: [from, to] });
      }
    }
  }
  return visible;
}

/** Static, undirected connectivity; an opening authored on just one side still joins both layouts. */
function zoneResidency(zoneId: string): ZoneResidency {
  const cached = cache.get(zoneId);
  if (cached) return cached;
  const layouts = ZONE_LAYOUTS[zoneId]!, rooms = ZONE_ROOMS[zoneId]!;
  const byId = new Map(layouts.map(layout => [layout.id, layout]));
  const edges = new Map(layouts.map(layout => [layout.id, new Set<LayoutId>()]));
  const portals = new Map<LayoutId, Portal[]>(layouts.map(layout => [layout.id, []]));
  for (const layout of layouts) for (const side of ["north", "south", "east", "west"] as const) for (const opening of layout.walls[side].openings) {
    if (opening.to === "SPACE" || !byId.has(opening.to)) continue;
    edges.get(layout.id)!.add(opening.to);
    edges.get(opening.to)!.add(layout.id);
    const f = layout.floor, from = opening.along - opening.width / 2, to = opening.along + opening.width / 2;
    const horizontal = side === "north" || side === "south";
    const wall = side === "north" ? f.minZ : side === "south" ? f.maxZ : side === "west" ? f.minX : f.maxX;
    const a: readonly [number, number] = horizontal ? [from, wall] : [wall, from];
    const b: readonly [number, number] = horizontal ? [to, wall] : [wall, to];
    portals.get(layout.id)!.push({ to: opening.to, a, b });
    portals.get(opening.to)!.push({ to: layout.id, a, b });
  }
  const roomLayouts = rooms.map(id => byId.get(id)!);

  // Walk any number of links, stopping at the first actual room on each branch.
  const endpoints = new Map<LayoutId, Set<RoomId>>();
  for (const layout of layouts) {
    const found = new Set<RoomId>(), seen = new Set<LayoutId>([layout.id]);
    const pending = [...edges.get(layout.id)!];
    while (pending.length) {
      const id = pending.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      if (byId.get(id)!.kind === "room") found.add(id as RoomId);
      else for (const next of edges.get(id)!) pending.push(next);
    }
    endpoints.set(layout.id, found);
  }
  const sightlines = new Map(roomLayouts.map(layout => [layout.id, portalRooms(layout, portals)]));
  const arrivals = new Map<LayoutId, readonly RoomId[]>();
  for (const layout of layouts) {
    // A whole-floor sightline set remains valid while the player moves within the room.
    // Include the next room's sightlines too, so approaching a portal does not wait behind background streaming.
    const seeds = new Set<RoomId>(endpoints.get(layout.id)!);
    if (layout.kind === "room") seeds.add(layout.id as RoomId);
    const visible = new Set<LayoutId>();
    for (const id of seeds) for (const seen of sightlines.get(id)!) visible.add(seen);
    arrivals.set(layout.id, rooms.filter(id => visible.has(id)));
  }
  const topology = { layouts, rooms, roomLayouts, arrivals };
  cache.set(zoneId, topology);
  return topology;
}

/** Squared distance to the floor's XZ bounding box, matching ground room containment regardless of jumping height. */
function floorDistanceSquared(layout: RoomLayout, position: Readonly<Vec3>): number {
  const f = layout.floor;
  const dx = Math.max(f.minX - position[0], 0, position[0] - f.maxX);
  const dz = Math.max(f.minZ - position[2], 0, position[2] - f.maxZ);
  return dx * dx + dz * dz;
}

/**
 * Rooms required before revealing a ground arrival: conservative portal sightlines from the current room and its
 * direct neighbours. Saved positions seed their own room; boundary positions include both sides, independently of
 * jumping height. Outside the layouts, the nearest room supplies the seed.
 * Results always follow ZONE_ROOMS order, never graph traversal order.
 */
export function arrivalRooms(zoneId: string, position?: Readonly<Vec3>): readonly RoomId[] {
  const topology = zoneResidency(zoneId);
  position ??= CONTENT.zones[zoneId]!.pads.find(pad => pad.main)!.position;
  const visible = new Set<RoomId>();
  for (const layout of topology.layouts) {
    if (floorDistanceSquared(layout, position) !== 0) continue;
    for (const id of topology.arrivals.get(layout.id)!) visible.add(id);
  }
  if (visible.size) return topology.rooms.filter(id => visible.has(id));
  // Open ground without rooms has none to make resident.
  if (!topology.roomLayouts.length) return [];

  let nearest = topology.roomLayouts[0]!, distance = floorDistanceSquared(nearest, position);
  for (let i = 1; i < topology.roomLayouts.length; i++) {
    const layout = topology.roomLayouts[i]!, nextDistance = floorDistanceSquared(layout, position);
    if (nextDistance < distance) { nearest = layout; distance = nextDistance; }
  }
  return topology.arrivals.get(nearest.id)!;
}

/** All zone rooms nearest floor-box first, with ZONE_ROOMS ties; callers skip rooms already resident or requested. */
export function roomLoadOrder(zoneId: string, position: Readonly<Vec3>): RoomId[] {
  return zoneResidency(zoneId).roomLayouts
    .map((layout, order) => ({ id: layout.id as RoomId, order, distance: floorDistanceSquared(layout, position) }))
    .sort((a, b) => a.distance - b.distance || a.order - b.order)
    .map(room => room.id);
}
