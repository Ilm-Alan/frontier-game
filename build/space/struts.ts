// Closed square beams shared by the station vistas, depots, cargo and beacons.
import type { MeshData } from "../core/mesh";
import type { Vec3 } from "../core/types";
import { toMesh } from "../core/manifold";
import { hullOf } from "../ship/parts";

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function normalize(a: Vec3): Vec3 {
  const length = Math.hypot(...a);
  return [a[0] / length, a[1] / length, a[2] / length];
}

/** A square beam between two points, `r` either side of its axis. */
export function strut(a: Vec3, b: Vec3, r: number): MeshData {
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], length = Math.hypot(...d);
  const t: Vec3 = [d[0] / length, d[1] / length, d[2] / length];
  const helper: Vec3 = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = normalize(cross(t, helper)), v = cross(t, u);
  const corners: Vec3[] = [];
  for (const end of [a, b]) for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const)
    corners.push([end[0] + (u[0] * su + v[0] * sv) * r, end[1] + (u[1] * su + v[1] * sv) * r, end[2] + (u[2] * su + v[2] * sv) * r]);
  return toMesh(hullOf(corners));
}
