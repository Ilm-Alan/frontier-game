// Reusable solids and tessellated mesh patches; independent of room layouts and wall shells.
import type { Manifold } from "manifold-3d";
import { manifold } from "./manifold";
import { concat, creaseNormals, transform, type MeshData } from "./mesh";
import { chamferedBox } from "./shapes";
import type { Mat4, Quat, Vec2, Vec3 } from "./types";

export const yawQuat = (yaw: number): Quat => [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];

/** A chamfered box between two corners. */
export function block(min: Vec3, max: Vec3, bevel: number): Manifold {
  const size: Vec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const body = chamferedBox(size, bevel);
  try {
    return body.translate((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
  } finally {
    body.delete();
  }
}

/** A flat polygon (outer contour plus holes) in the local z = 0 plane, facing local +z, placed by `m`. */
export function polygon(contours: readonly (readonly Vec2[])[], m: Mat4): MeshData {
  const points = contours.flat();
  const indices: number[] = [];
  // Whatever the contours' winding, every triangle is wound counter-clockwise: its face is +z.
  for (const [a, b, c] of manifold().triangulate(contours.map(contour => contour.map(p => [p[0], p[1]] as Vec2)))) {
    const [pa, pb, pc] = [points[a]!, points[b]!, points[c]!];
    const ccw = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]) > 0;
    indices.push(a, ccw ? b : c, ccw ? c : b);
  }
  const positions = new Float32Array(points.length * 3), normals = new Float32Array(points.length * 3);
  points.forEach(([x, y], i) => { positions.set([x, y, 0], i * 3); normals.set([0, 0, 1], i * 3); });
  return transform({ positions, normals, indices: new Uint32Array(indices) }, m);
}

/** A horizontal rectangle at height y facing up (or down), from (x0, z0) to (x1, z1), on the lattice. */
export function slab(x0: number, z0: number, x1: number, z1: number, y: number, up = true): MeshData {
  return ruled([[x0, y, z0], [x1, y, z0]], [[x0, y, z1], [x1, y, z1]], () => [0, up ? 1 : -1, 0]);
}

// ---- lattice ------------------------------------------------------------------------------------

/**
 * Flat and ruled surfaces are tessellated on a lattice: every straight segment is cut into ceil(length / STEP) equal
 * pieces and rows are STEP apart, staggered, so triangles are near-equilateral and patches that share a segment share
 * its vertices.
 */
export const STEP = 0.433;
type Polyline = readonly Vec3[];

const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const mix3 = (a: Vec3, b: Vec3, f: number): Vec3 => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];

/** Normalised arc-length parameter of every vertex. */
function params(line: Polyline): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) out.push(out[i - 1]! + distance(line[i - 1]!, line[i]!));
  const total = out[out.length - 1]!;
  return out.map(value => (total > 0 ? value / total : 0));
}
function pointAt(line: Polyline, ts: readonly number[], t: number): Vec3 {
  let i = 1;
  while (i < ts.length - 1 && ts[i]! < t) i++;
  const span = ts[i]! - ts[i - 1]!;
  return mix3(line[i - 1]!, line[i]!, span > 0 ? (t - ts[i - 1]!) / span : 0);
}
/** Every vertex, with each segment cut into ceil(length / STEP) equal pieces. */
function sampleSegments(line: Polyline): Vec3[] {
  const out: Vec3[] = [line[0]!];
  for (let i = 1; i < line.length; i++) {
    const pieces = Math.max(1, Math.ceil(distance(line[i - 1]!, line[i]!) / STEP - 1e-9));
    for (let k = 1; k <= pieces; k++) out.push(mix3(line[i - 1]!, line[i]!, k / pieces));
  }
  return out;
}

/**
 * A ruled patch between polylines `a` and `b` (both running the same way), on the lattice: rows interpolate from a
 * to b, the boundary rows keep every vertex of a and b, inner rows are staggered by half a step. Each triangle is
 * wound to face `toward(centroid)`.
 */
export function ruled(a: Polyline, b: Polyline, toward: (centroid: Vec3) => Vec3): MeshData {
  const ta = params(a), tb = params(b);
  const breaks = [...new Set([...ta, ...tb].map(t => Math.round(t * 1e9) / 1e9))].sort((x, y) => x - y);
  const gap = Math.max(...breaks.map(t => distance(pointAt(a, ta, t), pointAt(b, tb, t))));
  const count = Math.max(1, Math.ceil(gap / STEP - 1e-9));
  const rows: Vec3[][] = [];
  for (let k = 0; k <= count; k++) {
    if (k === 0) { rows.push(sampleSegments(a)); continue; }
    if (k === count) { rows.push(sampleSegments(b)); continue; }
    const line = breaks.map(t => mix3(pointAt(a, ta, t), pointAt(b, tb, t), k / count));
    const tl = params(line), length = line.slice(1).reduce((sum, p, i) => sum + distance(line[i]!, p), 0);
    const pieces = Math.max(1, Math.ceil(length / STEP - 1e-9));
    const row: Vec3[] = [line[0]!];
    for (let j = 0; j < pieces; j++) {
      const t = (j + (k % 2 ? 0.5 : 1)) / pieces;
      if (t < 1) row.push(pointAt(line, tl, t));
    }
    row.push(line[line.length - 1]!);
    rows.push(row);
  }
  const positions: number[] = [], indices: number[] = [];
  const offsets = rows.map(row => { const base = positions.length / 3; for (const p of row) positions.push(...p); return base; });
  const triangle = (i: number, j: number, k: number) => {
    const p = (v: number): Vec3 => [positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!];
    const [pa, pb, pc] = [p(i), p(j), p(k)];
    const e1: Vec3 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]], e2: Vec3 = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    const n: Vec3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (Math.hypot(...n) < 1e-9) return;
    const want = toward([(pa[0] + pb[0] + pc[0]) / 3, (pa[1] + pb[1] + pc[1]) / 3, (pa[2] + pb[2] + pc[2]) / 3]);
    if (n[0] * want[0] + n[1] * want[1] + n[2] * want[2] >= 0) indices.push(i, j, k);
    else indices.push(i, k, j);
  };
  for (let k = 0; k < count; k++) {
    const lower = rows[k]!, upper = rows[k + 1]!, tl = params(lower), tu = params(upper);
    let i = 0, j = 0;
    while (i < lower.length - 1 || j < upper.length - 1) {
      const advanceLower = j === upper.length - 1 || (i < lower.length - 1 && tl[i + 1]! <= tu[j + 1]!);
      if (advanceLower) { triangle(offsets[k]! + i, offsets[k + 1]! + j, offsets[k]! + i + 1); i++; }
      else { triangle(offsets[k]! + i, offsets[k + 1]! + j, offsets[k + 1]! + j + 1); j++; }
    }
  }
  const mesh: MeshData = { positions: new Float32Array(positions), normals: new Float32Array(positions.length), indices: new Uint32Array(indices) };
  return creaseNormals(mesh);
}

/** A straight bar from `a` to `b` in the (u, v) plane, `width` across and `depth` along w, centred at w. */
export function bar(a: Vec2, b: Vec2, width: number, depth: number, w: number, bevel: number): Manifold {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const angle = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  const solid = bevel > 0 ? chamferedBox([length, width, depth], bevel) : manifold().Manifold.cube([length, width, depth], true);
  return solid.rotate(0, 0, angle).translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, w);
}

/**
 * A straight run of a (w, v) profile along u from `from` to `to`, in wall-local space, on the lattice. Each profile
 * segment faces to its left (profiles run with the room on their left: up the front, back along the top). `cap`
 * closes either end with its outline.
 */
export function profileRun(profile: readonly Vec2[], from: number, to: number, cap?: { outline: readonly Vec2[]; ends: [boolean, boolean] }): MeshData {
  const patches: MeshData[] = [];
  for (let i = 1; i < profile.length; i++) {
    const [w0, y0] = profile[i - 1]!, [w1, y1] = profile[i]!;
    const normal: Vec3 = [0, w1 - w0, y0 - y1];
    patches.push(ruled([[from, y0, w0], [to, y0, w0]], [[from, y1, w1], [to, y1, w1]], () => normal));
  }
  cap?.ends.forEach((capped, end) => {
    if (!capped) return;
    // The outline in the (w, v) plane at u, facing along −u at the start and +u at the end.
    const m: Mat4 = [0, 0, 1, 0, 0, 1, 0, 0, end ? 1 : -1, 0, 0, 0, end ? to : from, 0, 0, 1];
    patches.push(polygon([cap.outline], m));
  });
  return concat(patches, "profile run");
}

/**
 * A rectangular ring of a (w, v) profile round a w × d footprint centred on the origin (prop space, y up): w runs
 * inward from each outer face, so the profile's first segments are the outside. The x sides run the full width and
 * are capped at the corners; the z sides fit between the caps, so no cap shares a plane with a z side's face
 * (coplanar faces flicker).
 */
export function rectRing(width: number, depth: number, profile: readonly Vec2[], outline: readonly Vec2[]): MeshData {
  const thick = Math.max(...outline.map(([w]) => w));
  const sides: [Mat4, number, number, boolean][] = [
    [[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -depth / 2, 1], -width / 2, width / 2, true],
    [[-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, depth / 2, 1], -width / 2, width / 2, true],
    [[0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, width / 2, 0, 0, 1], -depth / 2 + thick, depth / 2 - thick, false],
    [[0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -width / 2, 0, 0, 1], -depth / 2 + thick, depth / 2 - thick, false],
  ];
  // Each side's local w points inward, so profileRun's outside (−w) faces away from the centre.
  return concat(sides.map(([m, from, to, capped]) =>
    transform(profileRun(profile, from, to, capped ? { outline, ends: [true, true] } : undefined), m)), "ring");
}
