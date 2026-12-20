// The TABLE and SHELF presets' shared craft (tables.ts, shelves.ts): turned profiles, limbs swept along a few points,
// and the paints their metal, lacquer, leather and enamel take. A preset's origin is the surface it stands on, front +z.
import type { Manifold } from "manifold-3d";
import { manifold } from "../core/manifold";
import type { MeshData, Part } from "../core/mesh";
import { meshPart } from "../core/paint";
import type { Vec3 } from "../core/types";
import { painted, shipPaint, type ShipSwatch } from "../ship/parts";
import { lathe, normalize, roundSection, tube, type PathPoint } from "./surface";

/** A ship swatch's part (the metal and the lacquer of the Fleet's pieces, the brass of the Frontier's), valued by height as metalPart is. */
export function swatchPart(name: string, mesh: MeshData, swatch: ShipSwatch, occludes = true): Part {
  return { ...meshPart(name, painted(mesh, { swatch }), shipPaint({ swatch }), occludes), uvs: "value" };
}

/** A part in one palette colour and finish: leather and paper (matte), fruit and glaze (enamel), cloth, leaves. */
export function colourPart(name: string, mesh: MeshData, recipe: "matte" | "enamel" | "cloth" | "leaf" | "polished" | "wood", color: string, occludes = true): Part {
  return meshPart(name, mesh, { family: "trim", recipe, tint: "colour", color }, occludes);
}

/** A ring of tube radius `r` about +y at radius `at`: `sides` round its section, `segments` round the ring. */
export const ring = (at: number, r: number, sides: number, segments: number): Manifold =>
  lathe(Array.from({ length: sides }, (_, k): [number, number] => [at + r * Math.cos((2 * Math.PI * k) / sides), r * Math.sin((2 * Math.PI * k) / sides)]), segments);

/** A path through `points`: each point's tangent from its neighbours, the section's side kept horizontal (or along `ref` when it runs upright). */
export function follow(points: readonly Vec3[], ref: Vec3 = [0, 1, 0]): PathPoint[] {
  return points.map((at, k) => {
    const next = points[Math.min(points.length - 1, k + 1)]!, before = points[Math.max(0, k - 1)]!;
    const tangent = normalize([next[0] - before[0], next[1] - before[1], next[2] - before[2]]);
    let side = normalize([tangent[1] * ref[2] - tangent[2] * ref[1], tangent[2] * ref[0] - tangent[0] * ref[2], tangent[0] * ref[1] - tangent[1] * ref[0]]);
    if (Math.abs(tangent[0] * ref[0] + tangent[1] * ref[1] + tangent[2] * ref[2]) > 0.97) side = normalize([1, 0, 0.001]);
    return { at, tangent, side };
  });
}

/**
 * A round limb through `points`, `r` thick (or `r(t)` along it, t 0 … 1) and `sides` round, its ends tapering shut over
 * `taper` points. Stems, handles, arms and rings of tube.
 */
export function limb(points: readonly Vec3[], r: number | ((t: number) => number), sides = 6, taper = 1, ref: Vec3 = [0, 1, 0]): MeshData {
  const radius = typeof r === "number" ? () => r : r;
  const n = points.length - 1;
  return tube(follow(points, ref), roundSection(1, sides), k => radius(k / n), false, taper);
}

/** `count` points along a curve of t ∈ [0, 1]. */
export const along = (count: number, at: (t: number) => Vec3): Vec3[] => Array.from({ length: count }, (_, k) => at(k / (count - 1)));

/** A smooth curve through `points` (radius, height): Catmull-Rom, `steps` between each pair, radii kept off the axis' far side. */
export function smooth(points: readonly [number, number][], steps = 4): [number, number][] {
  const out: [number, number][] = [];
  const at = (k: number) => points[Math.min(points.length - 1, Math.max(0, k))]!;
  for (let k = 0; k < points.length - 1; k++) {
    const [p0, p1, p2, p3] = [at(k - 1), at(k), at(k + 1), at(k + 2)];
    for (let s = 0; s < steps; s++) {
      const t = s / steps, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([Math.max(0, f(p0[0], p1[0], p2[0], p3[0])), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(points[points.length - 1]!);
  return out;
}

/** `m` (its up +y) turned to face `up`, then placed at `at`. */
export function aim(m: Manifold, up: Vec3, at: Vec3): Manifold {
  const [x, y, z] = normalize(up), deg = 180 / Math.PI;
  return m.rotate([Math.asin(Math.max(-1, Math.min(1, z))) * deg, 0, Math.atan2(-x, y) * deg]).translate(at);
}

/** A cone frustum standing on y = 0 about +y (Manifold's own cylinders run along z): radius `bottom` to `top`, `height` tall. */
export const post = (height: number, bottom: number, top = bottom, segments = 16): Manifold =>
  manifold().Manifold.cylinder(height, bottom, top, segments).rotate([-90, 0, 0]);
