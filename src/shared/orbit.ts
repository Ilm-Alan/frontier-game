// Where a place stands round a body (Scale and placement): its orbital shell and the nadir-locked
// pose over a ground point. Flight math only, so content/systems lays Sol out with the same geometry its loader reads.
import { add, cross, dot, length, lookRotation, normalize, scale, sub, type Quat, type Vec3 } from "./flight";

/** Near-surface hull keep-out sphere, as a multiple of body radius; contact preserves tangential flight. */
export const ORBITAL_SHELL = 1.02;
const DEGREES = Math.PI / 180;

/** A body's geographic axes (system frame, unit): the north pole and the equator at longitude 0. */
export interface BodyAxes { north: Vec3; prime: Vec3 }
/** A ground point and a compass heading on it, degrees: latitude and longitude on the body's axes (east positive). */
export interface GroundPoint { latitude: number; longitude: number; heading: number }

/** Straight up from the body at the ground point (system frame, unit). */
export function orbitUp(axes: BodyAxes, latitude: number, longitude: number): Vec3 {
  const lat = latitude * DEGREES, lon = longitude * DEGREES;
  const east = normalize(cross(axes.north, axes.prime));
  return normalize(add(scale(axes.north, Math.sin(lat)), scale(add(scale(axes.prime, Math.cos(lon)), scale(east, Math.sin(lon))), Math.cos(lat))));
}

/**
 * A station's anchor from its orbit (content/types.ts StationOrbit): over the ground point, `altitude` above the body's
 * orbital shell, nadir-locked like a real station. Local +y points straight up from the body, so its floors face the
 * body; −z (its rooms' north) points `heading` degrees east of the body's north along the local horizon; +x is east of
 * that.
 */
export function orbitPose(body: BodyAxes & { position: Vec3; orbitalShell: number }, orbit: GroundPoint & { altitude: number }): { position: Vec3; orientation: Quat } {
  const up = orbitUp(body, orbit.latitude, orbit.longitude);
  return { position: add(body.position, scale(up, body.orbitalShell + orbit.altitude)), orientation: lookRotation(scale(headingWay(body, up, orbit.heading), -1), up) };
}

/** The local horizon's north and east at `up` on the body's axes. */
function horizon(axes: BodyAxes, up: Vec3): { north: Vec3; east: Vec3 } {
  const north = normalize(sub(axes.north, scale(up, dot(axes.north, up))));
  return { north, east: cross(north, up) };
}
/** The way `heading` degrees east of the body's north points along the local horizon at `up`. */
function headingWay(axes: BodyAxes, up: Vec3, heading: number): Vec3 {
  const { north, east } = horizon(axes, up), turn = heading * DEGREES;
  return add(scale(north, Math.cos(turn)), scale(east, Math.sin(turn)));
}

/** The ground point on `to`'s axes that names the same spot and heading as `ground` does on `from`'s (a body turned under what hangs over it). */
export function renamedGround(from: BodyAxes, to: BodyAxes, ground: GroundPoint): GroundPoint {
  const up = orbitUp(from, ground.latitude, ground.longitude), way = headingWay(from, up, ground.heading);
  const east = normalize(cross(to.north, to.prime)), local = horizon(to, up);
  return {
    latitude: Math.asin(Math.max(-1, Math.min(1, dot(up, to.north)))) / DEGREES,
    longitude: Math.atan2(dot(up, east), dot(up, to.prime)) / DEGREES,
    heading: Math.atan2(dot(way, local.east), dot(way, local.north)) / DEGREES,
  };
}

/** The orbit (altitude over the shell, ground point) that stands a place at system `position` over the body. */
export function orbitOver(body: BodyAxes & { position: Vec3; orbitalShell: number }, position: Vec3): { altitude: number; latitude: number; longitude: number } {
  const away = sub(position, body.position), up = normalize(away);
  const east = normalize(cross(body.north, body.prime));
  return {
    altitude: length(away) - body.orbitalShell,
    latitude: Math.asin(Math.max(-1, Math.min(1, dot(up, body.north)))) / DEGREES,
    longitude: Math.atan2(dot(up, east), dot(up, body.prime)) / DEGREES,
  };
}
