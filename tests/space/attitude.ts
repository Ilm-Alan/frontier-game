// Test measures of a ship's attitude against a reference up (flight itself has none).
import { cross, dot, forwardOf, length, normalize, scale, sub, upOf, type Quat, type Vec3 } from "../../src/shared/flight";

export const WORLD_UP: Vec3 = [0, 1, 0];

/**
 * The bank the ship holds about its nose: 0 level with `up`, positive rolled right; null when the nose points near
 * straight along it (no horizon to level against).
 */
export function bankOf(orientation: Quat, up: readonly number[]): number | null {
  const f = forwardOf(orientation), shipUp = upOf(orientation);
  const level = sub(up, scale(f, dot(f, up)));
  if (length(level) < 0.15) return null;
  const ref = normalize(level), right = cross(f, ref);
  return Math.atan2(dot(shipUp, right), dot(shipUp, ref));
}
