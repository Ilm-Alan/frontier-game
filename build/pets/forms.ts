// The soft forms the pets are built from: ellipsoids, hulls of spheres, tubes that bend like
// fur, bodies of revolution, and Marshmallow's poms (a smooth form with its outline scalloped by soft round lobes);
// with the colour sums their coats are painted with (skin.ts `coat`).
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { rng } from "../core/random";
import type { Vec3 } from "../core/types";
import type { Linear } from "./skin";

export const M = () => manifold().Manifold;
/** A sphere `[x, y, z, radius]`. */
export type Sphere = readonly [number, number, number, number];

/** An ellipsoid of radii `r` at `at`. */
export function ellipsoid(at: Vec3, r: Vec3, segments = 24): Manifold {
  const sphere = M().sphere(1, segments);
  try {
    const scaled = sphere.scale(r);
    try {
      return scaled.translate(at);
    } finally {
      scaled.delete();
    }
  } finally {
    sphere.delete();
  }
}
/** The hull of `spheres`: a soft rounded lump. */
export function blob(spheres: readonly Sphere[], segments = 20): Manifold {
  const balls: Manifold[] = [];
  try {
    for (const [x, y, z, r] of spheres) {
      const ball = M().sphere(r, segments);
      try {
        balls.push(ball.translate([x, y, z]));
      } finally {
        ball.delete();
      }
    }
    return M().hull(balls);
  } finally {
    for (const ball of balls) ball.delete();
  }
}
/** Spheres given on the pet's left, mirrored to its right (−x) when `x` is −1. */
export const mirrored = (x: number, spheres: readonly Sphere[]): Sphere[] => spheres.map(([px, y, z, r]) => [x * px, y, z, r]);

/**
 * A soft tube through `stations` (each a few spheres, every station the same count), with a ring of vertices about
 * every `step` m: the hulls of each pair of neighbouring stations, interpolated, united. A plain hull has vertices only
 * at its ends, so it bends at a joint like a stick; this bends like fur.
 */
export function tube(stations: readonly (readonly Sphere[])[], step: number, segments = 18): Manifold {
  const at = (a: readonly Sphere[], b: readonly Sphere[], t: number) =>
    a.map((s, k) => {
      const ball = M().sphere(s[3] + (b[k]![3] - s[3]) * t, segments);
      try {
        return ball.translate([0, 1, 2].map(i => s[i]! + (b[k]![i]! - s[i]!) * t) as Vec3);
      } finally {
        ball.delete();
      }
    });
  const pieces: Manifold[] = [];
  try {
    for (let i = 0; i + 1 < stations.length; i++) {
      const a = stations[i]!, b = stations[i + 1]!, n = Math.max(1, Math.ceil(Math.hypot(b[0]![0] - a[0]![0], b[0]![1] - a[0]![1], b[0]![2] - a[0]![2]) / step));
      for (let k = 0; k < n; k++) {
        const balls = [...at(a, b, k / n), ...at(a, b, (k + 1) / n)];
        try {
          pieces.push(M().hull(balls));
        } finally {
          for (const ball of balls) ball.delete();
        }
      }
    }
    return M().union(pieces);
  } finally {
    for (const piece of pieces) piece.delete();
  }
}

export const smoothstep = (from: number, to: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
export const unit = (v: Vec3): Vec3 => {
  const length = Math.hypot(...v);
  return [v[0] / length, v[1] / length, v[2] / length];
};

/** An ellipsoid: its centre and radii. */
export interface Lump { at: Vec3; r: Vec3 }
/**
 * The signed distance (m, positive inside) to the ellipsoids `parts` blended into one surface where they meet: a smooth
 * minimum over `blend` m, so a cheek or a muzzle swells out of a skull with no crease (each ellipsoid's distance is
 * Quílez's bound, close to true near its surface).
 */
export function softDistance(parts: readonly Lump[], blend: number): (p: Vec3) => number {
  return p => {
    let d = Infinity;
    for (const { at, r } of parts) {
      const q = [(p[0] - at[0]) / r[0], (p[1] - at[1]) / r[1], (p[2] - at[2]) / r[2]] as const;
      const k0 = Math.hypot(q[0], q[1], q[2]), k1 = Math.hypot(q[0] / r[0], q[1] / r[1], q[2] / r[2]);
      const e = k1 > 0 ? (k0 * (k0 - 1)) / k1 : -Math.min(...r);
      const h = Math.max(blend - Math.abs(d - e), 0) / blend;
      d = d === Infinity ? e : Math.min(d, e) - (h * h * blend) / 4;
    }
    return -d;
  };
}
/** The soft form of `parts` (softDistance), closed and evenly tessellated with edges about `edge` m long. */
export function soft(parts: readonly Lump[], blend: number, edge: number): Manifold {
  const reach = blend + 2 * edge;
  const min = [0, 1, 2].map(k => Math.min(...parts.map(({ at, r }) => at[k]! - r[k]!)) - reach) as Vec3;
  const max = [0, 1, 2].map(k => Math.max(...parts.map(({ at, r }) => at[k]! + r[k]!)) + reach) as Vec3;
  return M().levelSet(softDistance(parts, blend), { min, max }, edge);
}
/** Where the surface `distance` = 0 is crossed going in along −z from `front` at (x, y): a point on a soft form's face. */
export function faceAt(distance: (p: Vec3) => number, x: number, y: number, front: number, back: number): Vec3 {
  let out = front, inn = back;
  for (let i = 0; i < 40; i++) {
    const mid = (out + inn) / 2;
    if (distance([x, y, mid]) > 0) inn = mid; else out = mid;
  }
  return [x, y, (out + inn) / 2];
}

/**
 * A smooth body of revolution about +y: its profile a Catmull-Rom curve through `points` ([radius, height] from the
 * bottom pole to the top pole, each pole at radius 0), with a ring of `segments` vertices about every `step` along it.
 */
export function lathe(points: readonly (readonly [number, number])[], step: number, segments: number): Manifold {
  const curve: [number, number][] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const [p0, p1, p2, p3] = [i - 1, i, i + 1, i + 2].map(k => points[Math.max(0, Math.min(points.length - 1, k))]!);
    for (let s = 0; s < 24; s++) {
      const t = s / 24, t2 = t * t, t3 = t2 * t;
      const [r, h] = [0, 1].map(c => 0.5 * (2 * p1![c]! + (p2![c]! - p0![c]!) * t + (2 * p0![c]! - 5 * p1![c]! + 4 * p2![c]! - p3![c]!) * t2
        + (3 * p1![c]! - p0![c]! - 3 * p2![c]! + p3![c]!) * t3));
      curve.push([Math.max(0, r!), h!]);
    }
  }
  curve.push([0, points.at(-1)![1]]);
  // The curve resampled evenly along its length.
  const along = [0];
  for (let i = 1; i < curve.length; i++) along.push(along[i - 1]! + Math.hypot(curve[i]![0] - curve[i - 1]![0], curve[i]![1] - curve[i - 1]![1]));
  const length = along.at(-1)!, count = Math.max(2, Math.round(length / step)), profile: [number, number][] = [];
  for (let k = 0, i = 0; k <= count; k++) {
    const d = (length * k) / count;
    while (i + 2 < curve.length && along[i + 1]! < d) i++;
    const t = (d - along[i]!) / (along[i + 1]! - along[i]! || 1);
    profile.push([k === 0 || k === count ? 0 : curve[i]![0] + (curve[i + 1]![0] - curve[i]![0]) * t, curve[i]![1] + (curve[i + 1]![1] - curve[i]![1]) * t]);
  }
  // revolve turns the profile about its y and lays that along +z; stand it up along +y.
  const solid = M().revolve([profile], segments);
  try {
    return solid.rotate([-90, 0, 0]);
  } finally {
    solid.delete();
  }
}

/**
 * A lobe's reach (of the lobes' spacing: neighbours overlap) and how softly neighbouring lobes and the hollows between
 * them blend (of a pom's depth); how much of the lobes' own turn its shading takes (the rest the smooth form's), so
 * each lobe shades as a soft lump and no hollow darkens into a crease.
 */
const LOBE = { reach: 0.85, blend: 0.3, shade: 0.3 } as const;
interface PomOptions {
  /** About how far apart its lobes stand, how far out the tallest of them rises (m), and the least rise between them (of `depth`). */
  spacing: number;
  depth: number;
  least: number;
  /**
 * Where, and how far (0 … 1), the lobes settle into an even rise of `level` × depth (at a point of the smooth form,
 * by its normal): a face, the soles.
   */
  calm?: { level: number; at: (n: Vec3) => number };
  /** How much of its lobes' own turn its shading takes, the rest the smooth form's (unset: LOBE.shade): more, and its puffs read as lumps. */
  shade?: number;
  /** A lobe's reach, of the spacing (unset: LOBE.reach): less, and the hollows between lobes cut deeper, so the outline scallops crisply. */
  reach?: number;
}
/**
 * A soft volume: its lumpy coat, the coat's shading normal at each of its vertices (skin.ts), and its smooth form hidden
 * inside it, coarse, which casts the coat's shadows (so its lobes never shadow each other).
 */
export interface Pom { solid: Manifold; normals: (p: Vec3) => Vec3 | undefined; caster: Manifold }

/**
 * A pom (seeded by `seed`): `form` (closed and evenly tessellated) with each vertex pushed out along the form's smooth
 * normal by the lobes over it: round domes on centres about `spacing` apart over the form (its vertices in a seeded
 * order, each kept unless a kept one lies nearer), blended softly into each other and into the least rise, so the
 * outline scallops like a cloud's and the hollows between lobes stay shallow and round. It shades mostly as the smooth
 * form (LOBE.shade, or its own `shade`) and casts as `caster` (the same smooth form, coarsely tessellated: its faces lie inside the form, so
 * the coat's least rise hides it).
 */
export function pom(seed: string, form: Manifold, caster: Manifold, { spacing, depth, least, calm, shade = LOBE.shade, reach: share = LOBE.reach }: PomOptions): Pom {
  const { Manifold, Mesh } = manifold();
  // Normals smoothed across every edge (no crease), so each vertex keeps one.
  const smooth = toMesh(form, 180), count = smooth.positions.length / 3, at = smooth.positions;
  // pom owns the fine input form; only its copied JS mesh and the separate caster survive.
  form.delete();
  const order = Array.from({ length: count }, (_, v) => v), random = rng(seed);
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const lobes: number[] = [];
  for (const v of order)
    if (lobes.every(c => Math.hypot(at[c * 3]! - at[v * 3]!, at[c * 3 + 1]! - at[v * 3 + 1]!, at[c * 3 + 2]! - at[v * 3 + 2]!) >= spacing)) lobes.push(v);
  const reach = share * spacing, k = LOBE.blend, vertProperties = new Float32Array(count * 3);
  for (let v = 0; v < count; v++) {
    const p: Vec3 = [at[v * 3]!, at[v * 3 + 1]!, at[v * 3 + 2]!], n: Vec3 = [smooth.normals[v * 3]!, smooth.normals[v * 3 + 1]!, smooth.normals[v * 3 + 2]!];
    // The lobes' smooth maximum (polynomial), over the least rise.
    let lobed = least;
    for (const c of lobes) {
      const t = Math.hypot(at[c * 3]! - p[0], at[c * 3 + 1]! - p[1], at[c * 3 + 2]! - p[2]) / reach;
      if (t >= 1) continue;
      const dome = Math.sqrt(1 - t * t), h = Math.max(k - Math.abs(lobed - dome), 0) / k;
      lobed = Math.max(lobed, dome) + (h * h * k) / 4;
    }
    const rise = depth * (calm ? lobed + (calm.level - lobed) * calm.at(n) : lobed);
    for (let c = 0; c < 3; c++) vertProperties[v * 3 + c] = p[c]! + n[c]! * rise;
  }
  // The lumpy surface's own (area-weighted) normals, a share of them blended into the smooth form's.
  const lumpy = new Float64Array(count * 3), I = smooth.indices, P = vertProperties;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t]! * 3, b = I[t + 1]! * 3, c = I[t + 2]! * 3;
    const e1 = [P[b]! - P[a]!, P[b + 1]! - P[a + 1]!, P[b + 2]! - P[a + 2]!], e2 = [P[c]! - P[a]!, P[c + 1]! - P[a + 1]!, P[c + 2]! - P[a + 2]!];
    const cross = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
    for (const corner of [a, b, c]) for (let j = 0; j < 3; j++) lumpy[corner + j]! += cross[j]!;
  }
  const shading = new Map<string, Vec3>();
  for (let v = 0; v < count; v++) {
    const own = Math.hypot(lumpy[v * 3]!, lumpy[v * 3 + 1]!, lumpy[v * 3 + 2]!) || 1;
    const n = unit([0, 1, 2].map(c => smooth.normals[v * 3 + c]! + shade * (lumpy[v * 3 + c]! / own - smooth.normals[v * 3 + c]!)) as Vec3);
    shading.set(`${P[v * 3]},${P[v * 3 + 1]},${P[v * 3 + 2]}`, n);
  }
  const solid = new Manifold(new Mesh({ numProp: 3, vertProperties, triVerts: I }));
  return { solid, normals: p => shading.get(`${p[0]},${p[1]},${p[2]}`), caster };
}

// ---- coats ----

/** `a` blended toward `b` by `t` (0 … 1), in linear RGB. */
export const blend = (a: Linear, b: Linear, t: number): Linear => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/**
 * How far `p` lies inside an ellipsoid region (centre `at`, radii `r`), softly: 1 well inside, 0 outside, the edge
 * `soft` of the radius wide.
 */
export function inside(p: Vec3, at: Vec3, r: Vec3, soft = 0.25): number {
  const d = Math.hypot((p[0] - at[0]) / r[0], (p[1] - at[1]) / r[1], (p[2] - at[2]) / r[2]);
  return 1 - smoothstep(1 - soft, 1 + soft, d);
}
