// Travel regions are their content's own declaration: everything authored hangs from a body through its anchor chain,
// each body is a region whose core encloses what hangs from it, and the cores never overlap.
import { CONTENT, SHIP_STOCK } from "./content";
import { add, distance, scale, sub, type Vec3 } from "./flight";
import { raceGates, SOL_COURSES, SOL_RACES } from "./race";
import { SOL_SPAWNS } from "./fight";
import { SOL, type Body, type StarSystem } from "./space";
import { waypointProximityRadius } from "./waypoint";

export const DEEP_SPACE = {
  /** Normal flight beyond each regional core at the stock baseline (seconds). */
  marginSeconds: 240,
  /** A full Shields pool lasts this long outside, at a constant fraction of its maximum per second. */
  lossSeconds: 60,
  /**
   * A region's arrival stands at least this much stock flight inside its core, whichever way an arrival flies on;
   * a region with little else (Venus: its planet and arrival) would otherwise end just past the arrival.
   */
  arrivalSeconds: 60,
} as const;

export interface RegionEdge { regionId: string; center: Vec3; radius: number; margin: number }
export type Extent = { center: Vec3; radius: number };
/** Content resolved outside the system's own lists (race gates, spawns), with the body its anchor hangs from. */
export type Anchored = Extent & { body: string };
export interface Cores {
  /** Each body's region core, by region id; disjoint. */
  regions: readonly RegionEdge[];
}

/** The smallest sphere grown from the widest pair outward to enclose every extent. */
function enclose(content: readonly Extent[]): Extent {
  let first = content[0]!, last = first, diameter = 0;
  for (let i = 0; i < content.length; i++) for (let j = i; j < content.length; j++) {
    const a = content[i]!, b = content[j]!, span = distance(a.center, b.center) + a.radius + b.radius;
    if (span > diameter) { first = a; last = b; diameter = span; }
  }
  let radius = diameter / 2, center = first.center;
  const span = distance(first.center, last.center);
  if (span > 0) center = add(first.center, scale(sub(last.center, first.center), (radius - first.radius) / span));
  for (const each of content) {
    const d = distance(center, each.center), extent = d + each.radius;
    if (extent <= radius) continue;
    const next = (radius + extent) / 2;
    if (d > 0) center = add(center, scale(sub(each.center, center), (next - radius) / d));
    radius = next;
  }
  return { center, radius };
}

/** Each region's core from what declares itself there; the content check holds them apart (tools/lib/content-integration.ts). */
export function systemCores(system: StarSystem, anchored: readonly Anchored[]): Cores {
  const own = new Map<string, Extent[]>(system.bodies.map(body => [body.id, []]));
  const put = (bodyId: string, center: Vec3, radius: number) => own.get(bodyId)!.push({ center, radius });
  // A place's extent is its discovery reach, which covers its field, hull and cache.
  const reach = (id: string, solid: number) => {
    const waypoint = system.waypoints.get(id);
    return Math.max(solid, waypoint ? waypointProximityRadius(waypoint) : 0);
  };
  for (const body of system.bodies) put(body.id, body.position, body.orbitalShell);
  for (const structure of system.structures) put(structure.body, structure.position, reach(structure.id, structure.radius));
  for (const station of system.stations) put(station.body, station.spread.center, station.spread.radius);
  for (const site of system.sites) put(system.bodyOf.get(site.id)!, site.position, reach(site.id, site.fieldRadius));
  for (const field of system.fields)
    put(system.bodyOf.get(field.siteId ?? field.id)!, field.center, field.bounds + Math.max(0, ...field.layers.map(l => l.maxRadius), ...field.rocks.map(r => r.radius)));
  const hull = Math.max(0, ...Object.values(CONTENT.ships).map(ship => ship.radius + ship.keel));
  const room = SHIP_STOCK.flight.maxSpeed * DEEP_SPACE.arrivalSeconds;
  for (const point of system.warpAnchors.values()) put(point.id, point.spread.center, point.spread.radius + hull + room);
  for (const each of anchored) put(each.body, each.center, each.radius);
  return {
    regions: [...system.bodies].sort((a, b) => a.id.localeCompare(b.id))
      .map(body => ({ regionId: body.id, ...enclose(own.get(body.id)!), margin: SHIP_STOCK.flight.maxSpeed * DEEP_SPACE.marginSeconds })),
  };
}

/** Distance outside the nearest core; no regional content means no exposure. */
export const pastContent = (edges: readonly RegionEdge[], p: Vec3): number => edges.length ? Math.max(0, Math.min(...edges.map(edge => distance(p, edge.center) - edge.radius))) : 0;
export function inDeepSpace(edges: readonly RegionEdge[], p: Vec3): boolean {
  for (const edge of edges) if (distance(p, edge.center) <= edge.radius) return false;
  return edges.length > 0;
}
export const inFatigueSpace = (edges: readonly RegionEdge[], p: Vec3): boolean => edges.length > 0 && edges.every(edge => distance(p, edge.center) - edge.radius > edge.margin);

const SOL_ANCHORED: readonly Anchored[] = [
  ...[...SOL_RACES.values(), ...SOL_COURSES.values()].flatMap(course => raceGates(course).map((gate, i) =>
    ({ center: gate.position, radius: gate.radius, body: SOL.bodyOf.get(course.gates[i]!.at.from)! }))),
  ...SOL_SPAWNS.map(spawn => ({ center: spawn.position, radius: spawn.radius, body: spawn.body })),
];
export const SOL_CORES = systemCores(SOL, SOL_ANCHORED);
export const SOL_REGION_EDGES = SOL_CORES.regions;
const cores = new WeakMap<StarSystem, Cores>();
/** A system's cores; systems other than Sol carry no races or spawns here. */
export function coresOf(system: StarSystem): Cores {
  if (system === SOL) return SOL_CORES;
  let found = cores.get(system);
  if (!found) cores.set(system, found = systemCores(system, []));
  return found;
}
const bodyIds = new WeakMap<StarSystem, ReadonlyMap<string, Body>>();
/** The core whose surface is nearest `p`, the one holding it where one does; null in a system without bodies. */
export function nearestCore(system: StarSystem, p: readonly number[]): RegionEdge | null {
  let nearest: RegionEdge | null = null, best = Infinity;
  for (const edge of coresOf(system).regions) {
    const gap = distance(p, edge.center) - edge.radius;
    if (gap < best) { best = gap; nearest = edge; }
  }
  return nearest;
}
/** The body whose core holds `p`, else the one whose core's surface is nearest. */
export function regionOf(system: StarSystem, p: readonly number[]): Body {
  let byId = bodyIds.get(system);
  if (!byId) bodyIds.set(system, byId = new Map(system.bodies.map(body => [body.id, body])));
  return byId.get(nearestCore(system, p)!.regionId)!;
}
/** The region whose core holds `p`, or null in deep space. */
export function regionHolding(system: StarSystem, p: readonly number[]): string | null {
  for (const edge of coresOf(system).regions) if (distance(p, edge.center) <= edge.radius) return edge.regionId;
  return null;
}

/** Linear Shields loss over a step, independent of tick size or prior exposure. */
export function deepSpaceDamage(maxShields: number, dt: number): number {
  return maxShields * dt / DEEP_SPACE.lossSeconds;
}
