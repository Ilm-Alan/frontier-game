// A space enemy's hull: the ellipsoid of its model's half extents (`SpaceEnemy.hull`: right, up, nose, in metres) about
// its centre, turned with it. Shots meet it, frames fit it and picking finds it where the model is; the sphere round it
// (`hullBound`) serves only where a generous bound is the point: proximity, steering clear of solids, loot spread.
import { conjugate, rotate, type Quat } from "./flight";

export type Hull = readonly [number, number, number];

/** The sphere round a hull: its longest half extent. */
export const hullBound = (hull: Hull): number => Math.max(hull[0], hull[1], hull[2]);

/** The hull's surface's distance from its centre `position` toward `from`; its longest half extent from the centre itself. */
export function hullReach(hull: Hull, position: readonly number[], orientation: Quat, from: readonly number[]): number {
  const d = rotate(conjugate(orientation), [from[0]! - position[0]!, from[1]! - position[1]!, from[2]! - position[2]!]);
  const scaled = Math.hypot(d[0] / hull[0], d[1] / hull[1], d[2] / hull[2]);
  return scaled > 0 ? Math.hypot(d[0], d[1], d[2]) / scaled : hullBound(hull);
}

/** Half the hull's outline along unit `axis` (system axes), as an orthographic view across it sees it. */
export function hullSupport(hull: Hull, orientation: Quat, axis: readonly number[]): number {
  const a = rotate(conjugate(orientation), axis);
  return Math.hypot(a[0] * hull[0], a[1] * hull[1], a[2] * hull[2]);
}

/**
 * Where the ray from `eye` along unit `direction` first meets the hull, each half extent at least `least` metres (a
 * pointer's tolerance for a small one), metres along the ray; null on a miss. An eye inside it meets it at once.
 */
export function hullRayHit(hull: Hull, position: readonly number[], orientation: Quat, eye: readonly number[],
  direction: readonly number[], least = 0): number | null {
  const toBody = conjugate(orientation), semi = [Math.max(hull[0], least), Math.max(hull[1], least), Math.max(hull[2], least)];
  const o = rotate(toBody, [eye[0]! - position[0]!, eye[1]! - position[1]!, eye[2]! - position[2]!]), d = rotate(toBody, direction);
  for (let k = 0; k < 3; k++) { o[k] = o[k]! / semi[k]!; d[k] = d[k]! / semi[k]!; }
  const a = d[0] * d[0] + d[1] * d[1] + d[2] * d[2], b = o[0] * d[0] + o[1] * d[1] + o[2] * d[2];
  const c = o[0] * o[0] + o[1] * o[1] + o[2] * o[2] - 1;
  if (c <= 0) return 0;
  const discriminant = b * b - a * c;
  if (discriminant < 0) return null;
  const t = (-b - Math.sqrt(discriminant)) / a;
  return t >= 0 ? t : null;
}
