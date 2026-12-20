import { copyTable } from "./copy";
import type { LevelRange } from "./content/types";
import type { Vec3 } from "./flight";
import type { StarSystem } from "./space";
import { REACH } from "./reach";
import { crossesBoundary, withinBoundary } from "./space-boundary";

export type WaypointActivityKind = "GATHERING" | "COMBAT" | "RACE" | "TRANSPORTER";
export type WaypointActivitySource =
  | { kind: "GATHERING"; fieldId: string }
  | { kind: "GATHERING"; cacheId: string }
  | { kind: "COMBAT"; spawnId: string }
  | { kind: "RACE"; raceId: string }
  | { kind: "TRANSPORTER"; stationId: string };
export interface WaypointSource {
  id: string;
  /** Authored geographic extent; stations derive theirs from the transporter approach. */
  radius?: number;
  activities: readonly WaypointActivitySource[];
}
export type WaypointActivity = WaypointActivitySource & {
  id: string;
  name: string;
  position: Vec3;
  /** Physical field/cache/spawn extent or interaction radius, in metres from position. */
  radius: number;
  markerId: string;
};
export interface Waypoint {
  id: string;
  name: string;
  level: number;
  levels: LevelRange;
  position: Vec3;
  /** Authored geographic extent, covering a site's field, hull and cache. */
  radius: number;
  activities: readonly WaypointActivity[];
}
export type NavigationTarget = { kind: "WAYPOINT"; waypointId: string } | { kind: "BODY"; bodyId: string } | { kind: "RACE"; raceId: string };
/** What a mineable cache and its waypoint activity are called. */
export const SALVAGE_CACHE_NAME = copyTable("salvage cache name", "name", { SALVAGE_CACHE: "Salvage cache" }).SALVAGE_CACHE;
export interface NavigationDestination {
  /** The place whose discovery reveals it: the waypoint itself, or a race's host. Null for a planet or moon, always known. */
  waypointId: string | null;
  markerId: string;
  name: string;
  position: Vec3;
}

/** Resolve a target's exact navigation anchor: an area's own, never one of its activities, a race's start beacon, or a body's centre. */
export function resolveNavigationTarget(system: Pick<StarSystem, "waypoints" | "bodies">, target: NavigationTarget | null): NavigationDestination | null {
  if (!target) return null;
  if (target.kind === "BODY") {
    const body = system.bodies.find(each => each.id === target.bodyId);
    return body ? { waypointId: null, markerId: body.id, name: body.name, position: body.position } : null;
  }
  if (target.kind === "RACE") {
    for (const waypoint of system.waypoints.values()) for (const activity of waypoint.activities)
      if (activity.kind === "RACE" && activity.raceId === target.raceId)
        return { waypointId: waypoint.id, markerId: activity.markerId, name: activity.name, position: activity.position };
    return null;
  }
  const waypoint = system.waypoints.get(target.waypointId);
  if (!waypoint) return null;
  return {
    waypointId: waypoint.id, markerId: waypoint.id, name: waypoint.name, position: waypoint.position,
  };
}

/** Centre distance at ordinary marker entry, without visual retention. */
export const waypointProximityRadius = (waypoint: Waypoint): number => waypoint.radius + REACH.place.metres;

/** Retention extends marker visibility only; discovery always uses the ordinary reach (`crossesWaypointDiscovery`). */
export function withinWaypointProximity(waypoint: Waypoint, point: readonly number[], retention = 0): boolean {
  return withinBoundary(point, waypoint.position, waypoint.radius, REACH.place.metres + retention);
}

/** Inclusive crossing of the place's own proximity sphere, the marker's boundary; activities never extend it. */
export function crossesWaypointDiscovery(waypoint: Waypoint, from: Readonly<Vec3>, to: Readonly<Vec3>): boolean {
  return crossesBoundary(from, to, waypoint.position, waypoint.radius, REACH.place.metres);
}
