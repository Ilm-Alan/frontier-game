// Faraday's plating on the orbital exterior: each part's UVs in metres for the `station-plate` recipe
// (src/shared/recipes.ts), laid by the form it covers: a box's faces each flat in the box's own axes, a ring's tube
// along and round it, a body of revolution round the station's axis. The recipe is paint-coloured: a palette ramp over
// a narrow range, the plates' tones carrying it.
import type { MeshData, Paint } from "../core/mesh";
import type { Vec3 } from "../core/types";
import type { PaletteClass } from "../../src/shared/look";

/** A vertex's place on the plating, in metres (u, v), from its position and normal in station axes. */
export type PlateMap = (p: Vec3, n: Vec3) => readonly [number, number];
/** Where a map's u (and v) wraps, in metres: a seam a triangle must not straddle. */
export interface PlatePeriods { u?: number; v?: number }

/** The palette tone `cls` at `t` in the station plating: the class ramp over t ± 0.08. */
export function plated(cls: PaletteClass, t: number): Paint {
  return { family: "trim", recipe: "station-plate", ramp: cls, range: [t - 0.08, t + 0.08] };
}

/** Faces of a box turned `yaw` about +y then `tilt` about its own +x, each mapped flat in the box's axes. */
export function boxMap(center: Readonly<Vec3>, yaw = 0, tilt = 0): PlateMap {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), ct = Math.cos(tilt), st = Math.sin(tilt);
  // Station → box axes: undo the yaw about +y, then the tilt about +x.
  const local = (v: Vec3): Vec3 => {
    const x = cy * v[0] - sy * v[2], z = sy * v[0] + cy * v[2];
    return [x, ct * v[1] + st * z, -st * v[1] + ct * z];
  };
  return (p, n) => {
    const q = local([p[0] - center[0], p[1] - center[1], p[2] - center[2]]), m = local(n);
    const ax = Math.abs(m[0]), ay = Math.abs(m[1]), az = Math.abs(m[2]);
    if (ay >= ax && ay >= az) return [q[0], q[2]];
    return ax >= az ? [q[2], q[1]] : [q[0], q[1]];
  };
}

/** A ring's tube round +y: u along the ring at its tube's centre, v round the tube's section. */
export function ringMap(center: Readonly<Vec3>, radius: number, tube: number): PlateMap {
  return p => {
    const x = p[0] - center[0], z = p[2] - center[2], a = Math.atan2(z, x), r = Math.hypot(x, z);
    const phi = Math.atan2(p[1] - center[1], r - radius);
    return [a * radius, phi * tube];
  };
}
export const ringPeriods = (radius: number, tube: number): PlatePeriods => ({ u: 2 * Math.PI * radius, v: 2 * Math.PI * tube });

/** A body of revolution about the vertical through `center`: u round it at `reach` metres out, v up it. */
export function aroundMap(center: Readonly<Vec3>, reach: number): PlateMap {
  return p => [Math.atan2(p[2] - center[2], p[0] - center[0]) * reach, p[1] - center[1]];
}

/**
 * `mesh` with UVs in metres from `map`. A triangle that straddles a periodic seam has the corners on the
 * seam's low side lifted a period, each a vertex of its own, so no plate smears across the wrap.
 */
export function plate(mesh: MeshData, map: PlateMap, periods: PlatePeriods = {}): MeshData {
  const P = mesh.positions, N = mesh.normals, count = P.length / 3;
  const u: number[] = [], v: number[] = [], positions = Array.from(P), normals = Array.from(N);
  for (let k = 0; k < count; k++) {
    const [a, b] = map([P[k * 3]!, P[k * 3 + 1]!, P[k * 3 + 2]!], [N[k * 3]!, N[k * 3 + 1]!, N[k * 3 + 2]!]);
    u.push(a); v.push(b);
  }
  const indices = Array.from(mesh.indices), lifted = new Map<string, number>();
  for (let t = 0; t < indices.length; t += 3) {
    for (const [coords, period, axis] of [[u, periods.u, 0], [v, periods.v, 1]] as const) {
      if (!period) continue;
      const corner = [indices[t]!, indices[t + 1]!, indices[t + 2]!].map(i => coords[i]!);
      if (Math.max(...corner) - Math.min(...corner) < period / 2) continue;
      for (let k = 0; k < 3; k++) {
        const i = indices[t + k]!;
        if (coords[i]! >= Math.max(...corner) - period / 2) continue;
        const key = `${i}:${axis}`;
        let j = lifted.get(key);
        if (j === undefined) {
          j = u.length;
          lifted.set(key, j);
          // A corner may already have been lifted on the other periodic axis; copy that added vertex, not just P/N.
          positions.push(positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!);
          normals.push(normals[i * 3]!, normals[i * 3 + 1]!, normals[i * 3 + 2]!);
          u.push(axis === 0 ? u[i]! + period : u[i]!);
          v.push(axis === 1 ? v[i]! + period : v[i]!);
        }
        indices[t + k] = j;
      }
    }
  }
  const uvs = new Float32Array(u.length * 2);
  for (let k = 0; k < u.length; k++) { uvs[k * 2] = u[k]!; uvs[k * 2 + 1] = v[k]!; }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices), uvs };
}
