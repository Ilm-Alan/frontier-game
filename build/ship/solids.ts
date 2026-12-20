// The moving solids' parts: every hull of content/ships.ts and every cargo look
// collides as a few chamfer-free boxes in its own axes, measured from the drawn hull and load (the `ship` and
// `space-cargo` packs) and written to src/shared/hull-solids.json, which src/shared/traffic.ts reads. build/build.ts runs
// it after both packs, so the parts follow any change to a hull's drawing by itself. Each hull's chase scale (how far the
// helm's camera stands off it, src/client/space/ships.ts chaseScale) is measured from the same drawing into
// src/shared/hull-chase.json.
//
// The drawing is filled on a VOXEL grid (every cell a drawn triangle crosses, and every cell no path from outside
// reaches), and boxes are fitted to the filled cells: a cluster's box in the ship's axes or its principal axes,
// whichever is smaller, grown to PART.thinnest; a box whose surface strays more than PART.fit from the filled drawing
// splits across its longest side. `hullAgreement` then checks the parts against the drawing itself and fails the build
// where they disagree: every drawn vertex lies within the parts grown by PART.vertex (nothing visible to fly through),
// every point of a part's surface outside the other parts and the drawing lies within PART.surface of a drawn triangle
// (no invisible walls), and no part is thinner than PART.thinnest.
import { join, resolve } from "node:path";
import { HULL_CHASE_FILE, HULL_SOLIDS_FILE } from "../core/asset-file";
import { cached, writeWhole } from "../core/cache";
import { generatorKey } from "../core/pack-key";
import type { AssetId, Mat4 } from "../core/types";
import { readPack, type Pack } from "../../src/engine/pack";
import { CONTENT, SHIP_MODELS, STARTER_HULL } from "../../src/shared/content";
import { contact, rotate, type Quat, type Vec3 } from "../../src/shared/flight";
import type { HullSolids, HullPart } from "../../src/shared/traffic";
import { CARGO_HANG, CHASE_BOOM, partRoots } from "../../src/client/space/ships";
import { SPACE_MODELS } from "../../src/shared/space";
import { packMeshes, solidsReads } from "../station/solids";

/** The parts' tolerances, metres. */
export const PART = {
  /** Every drawn vertex lies within the parts grown by this. */
  vertex: 0.5,
  /** Every point of a part's outer surface lies within this of a drawn surface. */
  surface: 1.5,
  /** No part is thinner than this. */
  thinnest: 2,
  /** A fitted box's surface keeps within this of the filled drawing, under `surface` by the grid's error. */
  fit: 1.2,
} as const;
/** The fill grid's cell, metres. */
const VOXEL = 0.25;
/** Surface points are tested this far apart. */
const SAMPLE = 0.25;
const ROOT = resolve(import.meta.dir, "../..");

/** A drawing as triangles, 9 floats each, in its own (ship) frame. */
export type Drawing = Float32Array;

/** The filled drawing: a grid of cells and each cell's distance (m) to the nearest filled one. */
interface Fill { origin: Vec3; n: [number, number, number]; solid: Uint8Array; distance: Float32Array }

function fillDrawing(triangles: Drawing): Fill {
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < triangles.length; i += 3) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k]!, triangles[i + k]!);
    hi[k] = Math.max(hi[k]!, triangles[i + k]!);
  }
  // Room round the drawing for a box grown to the thinnest part, and a ring of outside for the flood.
  const pad = PART.thinnest + PART.surface;
  const origin: Vec3 = [lo[0] - pad, lo[1] - pad, lo[2] - pad];
  const n: [number, number, number] = [0, 1, 2].map(k => Math.ceil((hi[k]! - lo[k]! + 2 * pad) / VOXEL)) as [number, number, number];
  const at = (i: number, j: number, k: number) => (k * n[1] + j) * n[0] + i;
  const solid = new Uint8Array(n[0] * n[1] * n[2]);
  const mark = (x: number, y: number, z: number) => {
    solid[at(Math.floor((x - origin[0]) / VOXEL), Math.floor((y - origin[1]) / VOXEL), Math.floor((z - origin[2]) / VOXEL))] = 1;
  };
  for (let t = 0; t < triangles.length; t += 9) {
    const ax = triangles[t]!, ay = triangles[t + 1]!, az = triangles[t + 2]!;
    const ux = triangles[t + 3]! - ax, uy = triangles[t + 4]! - ay, uz = triangles[t + 5]! - az;
    const vx = triangles[t + 6]! - ax, vy = triangles[t + 7]! - ay, vz = triangles[t + 8]! - az;
    const steps = Math.max(1, Math.ceil(Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz)) / (VOXEL / 2)));
    for (let a = 0; a <= steps; a++) for (let b = 0; a + b <= steps; b++) {
      const s = a / steps, r = b / steps;
      mark(ax + ux * s + vx * r, ay + uy * s + vy * r, az + uz * s + vz * r);
    }
  }
  // Everything the outside cannot reach is inside the drawing.
  const outside = new Uint8Array(solid.length), queue = new Int32Array(solid.length);
  let head = 0, tail = 0;
  outside[0] = 1; queue[tail++] = 0;
  while (head < tail) {
    const c = queue[head++]!, i = c % n[0], j = Math.floor(c / n[0]) % n[1], k = Math.floor(c / (n[0] * n[1]));
    for (const [di, dj, dk] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) {
      const ii = i + di, jj = j + dj, kk = k + dk;
      if (ii < 0 || jj < 0 || kk < 0 || ii >= n[0] || jj >= n[1] || kk >= n[2]) continue;
      const d = at(ii, jj, kk);
      if (outside[d] || solid[d]) continue;
      outside[d] = 1; queue[tail++] = d;
    }
  }
  for (let c = 0; c < solid.length; c++) if (!outside[c]) solid[c] = 1;
  return { origin, n, solid, distance: distanceField(solid, n) };
}

/** Exact Euclidean distance (m) from each cell to the nearest solid one: three 1D squared passes (Felzenszwalb). */
function distanceField(solid: Uint8Array, n: readonly [number, number, number]): Float32Array {
  const big = 1e12, field = new Float64Array(solid.length);
  for (let c = 0; c < solid.length; c++) field[c] = solid[c] ? 0 : big;
  const longest = Math.max(...n), f = new Float64Array(longest), d = new Float64Array(longest);
  const v = new Int32Array(longest), z = new Float64Array(longest + 1);
  const pass = (count: number, index: (s: number) => number) => {
    for (let s = 0; s < count; s++) f[s] = field[index(s)]!;
    let k = 0;
    v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < count; q++) {
      let s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      while (s <= z[k]!) { k--; s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!); }
      k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < count; q++) {
      while (z[k + 1]! < q) k++;
      d[q] = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!;
    }
    for (let s = 0; s < count; s++) field[index(s)] = d[s]!;
  };
  const [nx, ny, nz] = n;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) pass(nx, i => (k * ny + j) * nx + i);
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) pass(ny, j => (k * ny + j) * nx + i);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) pass(nz, k => (k * ny + j) * nx + i);
  const out = new Float32Array(solid.length);
  for (let c = 0; c < solid.length; c++) out[c] = Math.sqrt(field[c]!) * VOXEL;
  return out;
}

/** The fill's distance at a point: Infinity off the grid. */
function fillDistance(fill: Fill, p: readonly number[]): number {
  const i = Math.floor((p[0]! - fill.origin[0]) / VOXEL), j = Math.floor((p[1]! - fill.origin[1]) / VOXEL), k = Math.floor((p[2]! - fill.origin[2]) / VOXEL);
  if (i < 0 || j < 0 || k < 0 || i >= fill.n[0] || j >= fill.n[1] || k >= fill.n[2]) return Infinity;
  return fill.distance[(k * fill.n[1] + j) * fill.n[0] + i]!;
}

/** A box's frame: three orthonormal axes (its local x, y, z in the ship's frame). */
type Axes = [Vec3, Vec3, Vec3];
const SHIP_AXES: Axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

/** The principal axes of points (3 floats each): Jacobi on their covariance, right-handed. */
function principalAxes(points: Float64Array): Axes {
  const count = points.length / 3, mean = [0, 0, 0];
  for (let p = 0; p < points.length; p += 3) for (let k = 0; k < 3; k++) mean[k]! += points[p + k]! / count;
  const a = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let p = 0; p < points.length; p += 3) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++)
    a[r]![c]! += (points[p + r]! - mean[r]!) * (points[p + c]! - mean[c]!);
  const e = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 32; sweep++) {
    let off = 0;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) off += a[p]![q]! ** 2;
    if (off < 1e-18) break;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) {
      if (Math.abs(a[p]![q]!) < 1e-30) continue;
      const theta = (a[q]![q]! - a[p]![p]!) / (2 * a[p]![q]!);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = a[k]![p]!, akq = a[k]![q]!;
        a[k]![p] = c * akp - s * akq; a[k]![q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p]![k]!, aqk = a[q]![k]!;
        a[p]![k] = c * apk - s * aqk; a[q]![k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const ekp = e[k]![p]!, ekq = e[k]![q]!;
        e[k]![p] = c * ekp - s * ekq; e[k]![q] = s * ekp + c * ekq;
      }
    }
  }
  const x: Vec3 = [e[0]![0]!, e[1]![0]!, e[2]![0]!], y: Vec3 = [e[0]![1]!, e[1]![1]!, e[2]![1]!];
  const z: Vec3 = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  return [x, y, z];
}

/** The rotation whose columns are `axes`. */
function axesQuat([x, y, z]: Axes): Quat {
  const trace = x[0] + y[1] + z[2];
  let q: Quat;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    q = [(y[2] - z[1]) / s, (z[0] - x[2]) / s, (x[1] - y[0]) / s, s / 4];
  } else if (x[0] > y[1] && x[0] > z[2]) {
    const s = Math.sqrt(1 + x[0] - y[1] - z[2]) * 2;
    q = [s / 4, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s];
  } else if (y[1] > z[2]) {
    const s = Math.sqrt(1 + y[1] - x[0] - z[2]) * 2;
    q = [(y[0] + x[1]) / s, s / 4, (z[1] + y[2]) / s, (z[0] - x[2]) / s];
  } else {
    const s = Math.sqrt(1 + z[2] - x[0] - y[1]) * 2;
    q = [(z[0] + x[2]) / s, (z[1] + y[2]) / s, s / 4, (x[1] - y[0]) / s];
  }
  const l = Math.hypot(...q);
  return q.map(v => v / l) as Quat;
}

/** A box's surface points, every SAMPLE (each face's grid, edges included). */
function surfacePoints(box: { center: Vec3; axes: Axes; half: Vec3 }, visit: (p: Vec3) => void) {
  const { center, axes, half } = box;
  for (let face = 0; face < 3; face++) {
    const u = (face + 1) % 3, w = (face + 2) % 3;
    const nu = Math.max(1, Math.ceil(2 * half[u]! / SAMPLE)), nw = Math.max(1, Math.ceil(2 * half[w]! / SAMPLE));
    for (const side of [-1, 1]) for (let a = 0; a <= nu; a++) for (let b = 0; b <= nw; b++) {
      const local = [0, 0, 0];
      local[face] = side * half[face]!; local[u] = -half[u]! + (2 * half[u]! * a) / nu; local[w] = -half[w]! + (2 * half[w]! * b) / nw;
      visit([0, 1, 2].map(k => center[k]! + axes[0][k]! * local[0]! + axes[1][k]! * local[1]! + axes[2][k]! * local[2]!) as Vec3);
    }
  }
}

interface Box { center: Vec3; axes: Axes; half: Vec3 }

/** The box round `points` in `axes`, each side grown to PART.thinnest about its middle. */
function boxAround(points: Float64Array, axes: Axes): Box {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let p = 0; p < points.length; p += 3) for (let a = 0; a < 3; a++) {
    const t = points[p]! * axes[a]![0] + points[p + 1]! * axes[a]![1] + points[p + 2]! * axes[a]![2];
    lo[a] = Math.min(lo[a]!, t - VOXEL / 2); hi[a] = Math.max(hi[a]!, t + VOXEL / 2);
  }
  const mid = [0, 1, 2].map(a => (lo[a]! + hi[a]!) / 2), half = [0, 1, 2].map(a => Math.max(PART.thinnest / 2, (hi[a]! - lo[a]!) / 2)) as Vec3;
  const center = [0, 1, 2].map(k => axes[0][k]! * mid[0]! + axes[1][k]! * mid[1]! + axes[2][k]! * mid[2]!) as Vec3;
  return { center, axes, half };
}

/** Whether every surface point of a box (or sphere) keeps within PART.fit of the filled drawing. */
function fits(fill: Fill, part: Fitted): boolean {
  let ok = true;
  const visit = (p: Vec3) => { if (ok && fillDistance(fill, p) > PART.fit) ok = false; };
  if (part.kind === "BOX") surfacePoints(part, visit);
  else spherePoints(part.center, part.radius, visit);
  return ok;
}
/** A sphere's surface points, about SAMPLE apart (a Fibonacci lattice). */
function spherePoints(center: Vec3, radius: number, visit: (p: Vec3) => void) {
  const count = Math.max(16, Math.ceil((4 * Math.PI * radius * radius) / (SAMPLE * SAMPLE)));
  for (let i = 0; i < count; i++) {
    const y = 1 - (2 * (i + 0.5)) / count, ring = Math.sqrt(1 - y * y), turn = i * Math.PI * (3 - Math.sqrt(5));
    visit([center[0] + radius * ring * Math.cos(turn), center[1] + radius * y, center[2] + radius * ring * Math.sin(turn)]);
  }
}

/** A fitted part with the filled cells it covers. */
type Fitted = ({ kind: "BOX" } & Box | { kind: "SPHERE"; center: Vec3; radius: number }) & { points: Float64Array; volume: number };

/** The smallest part round `points` that keeps to the drawing (a box in the ship's or principal axes, or a ball), or null. */
function partAround(fill: Fill, points: Float64Array): Fitted | null {
  const candidates: Fitted[] = [SHIP_AXES, principalAxes(points)].map(axes => {
    const box = boxAround(points, axes);
    return { kind: "BOX" as const, ...box, points, volume: 8 * box.half[0] * box.half[1] * box.half[2] };
  });
  const count = points.length / 3, center: Vec3 = [0, 0, 0];
  for (let p = 0; p < points.length; p += 3) for (let k = 0; k < 3; k++) center[k]! += points[p + k]! / count;
  let reach = 0;
  for (let p = 0; p < points.length; p += 3)
    reach = Math.max(reach, Math.hypot(points[p]! - center[0], points[p + 1]! - center[1], points[p + 2]! - center[2]) + VOXEL);
  const radius = Math.max(PART.thinnest / 2, reach);
  candidates.push({ kind: "SPHERE", center, radius, points, volume: (4 / 3) * Math.PI * radius ** 3 });
  return candidates.sort((a, b) => a.volume - b.volume).find(c => fits(fill, c)) ?? null;
}

/** The points of `points` either side of `middle` along `axis`. */
function divide(points: Float64Array, axis: Vec3, middle: number): [Float64Array, Float64Array] {
  const sides: number[][] = [[], []];
  for (let p = 0; p < points.length; p += 3) {
    const t = points[p]! * axis[0] + points[p + 1]! * axis[1] + points[p + 2]! * axis[2];
    sides[t < middle ? 0 : 1]!.push(points[p]!, points[p + 1]!, points[p + 2]!);
  }
  return [new Float64Array(sides[0]!), new Float64Array(sides[1]!)];
}

/**
 * Parts over a drawing's filled cells (see the header): each cluster takes the smallest part that keeps to the
 * drawing, else splits in two across the cut (either frame's axes, at the middle) that leaves the smallest boxes; then
 * neighbouring parts merge wherever one part round both still keeps to it, the smallest growth first.
 */
export function fitParts(drawing: Drawing): HullPart[] {
  const fill = fillDrawing(drawing);
  const cells: number[] = [];
  for (let k = 0; k < fill.n[2]; k++) for (let j = 0; j < fill.n[1]; j++) for (let i = 0; i < fill.n[0]; i++) {
    if (!fill.solid[(k * fill.n[1] + j) * fill.n[0] + i]) continue;
    cells.push(fill.origin[0] + (i + 0.5) * VOXEL, fill.origin[1] + (j + 0.5) * VOXEL, fill.origin[2] + (k + 0.5) * VOXEL);
  }
  const parts: Fitted[] = [], volume = (box: Box) => box.half[0] * box.half[1] * box.half[2];
  const fit = (points: Float64Array, depth: number) => {
    const part = partAround(fill, points);
    if (part) { parts.push(part); return; }
    let cut: [Float64Array, Float64Array] | null = null, least = Infinity;
    for (const axes of [SHIP_AXES, principalAxes(points)]) {
      const box = boxAround(points, axes);
      for (let a = 0; a < 3; a++) {
        if (box.half[a]! <= VOXEL) continue;
        const axis = axes[a]!, sides = divide(points, axis, axis[0] * box.center[0] + axis[1] * box.center[1] + axis[2] * box.center[2]);
        if (!sides[0].length || !sides[1].length) continue;
        const size = sides.reduce((sum, side) => sum + Math.min(volume(boxAround(side, SHIP_AXES)), volume(boxAround(side, principalAxes(side)))), 0);
        if (size < least) { least = size; cut = sides; }
      }
    }
    if (!cut || depth > 32) throw new Error(`${HULL_SOLIDS_FILE}: no part keeps to the drawing round ${points.length / 3} cells`);
    for (const side of cut) fit(side, depth + 1);
  };
  fit(new Float64Array(cells), 0);
  // Merging: each pair's merged part, kept until either side merges again.
  const near = (a: Fitted, b: Fitted) => {
    const reach = (p: Fitted) => (p.kind === "SPHERE" ? p.radius : Math.hypot(...p.half));
    return Math.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1], a.center[2] - b.center[2]) <= reach(a) + reach(b) + 1;
  };
  const merged = new Map<Fitted, Map<Fitted, Fitted | null>>();
  const mergeOf = (a: Fitted, b: Fitted): Fitted | null => {
    let row = merged.get(a);
    if (!row) merged.set(a, row = new Map());
    if (!row.has(b)) {
      const points = new Float64Array(a.points.length + b.points.length);
      points.set(a.points); points.set(b.points, a.points.length);
      row.set(b, near(a, b) ? partAround(fill, points) : null);
    }
    return row.get(b)!;
  };
  for (;;) {
    let best: { a: number; b: number; part: Fitted; growth: number } | null = null;
    for (let a = 0; a < parts.length; a++) for (let b = a + 1; b < parts.length; b++) {
      const part = mergeOf(parts[a]!, parts[b]!);
      const growth = part ? part.volume - parts[a]!.volume - parts[b]!.volume : Infinity;
      if (part && (!best || growth < best.growth)) best = { a, b, part, growth };
    }
    if (!best) break;
    parts.splice(best.b, 1);
    parts.splice(best.a, 1, best.part);
  }
  return parts.map((part): HullPart => part.kind === "SPHERE"
    ? { kind: "SPHERE", center: part.center.map(round) as Vec3, radius: round(part.radius) }
    : { kind: "BOX", center: part.center.map(round) as Vec3, orientation: axesQuat(part.axes).map(v => Math.round(v * 1e6) / 1e6) as Quat, half: part.half.map(round) as Vec3 });
}
const round = (v: number) => Math.round(v * 1000) / 1000;

/** Squared distance from p to triangle abc (Ericson, Real-Time Collision Detection 5.1.5). */
function triangleDistance2(p: readonly number[], t: Drawing, o: number): number {
  const a = [t[o]!, t[o + 1]!, t[o + 2]!], b = [t[o + 3]!, t[o + 4]!, t[o + 5]!], c = [t[o + 6]!, t[o + 7]!, t[o + 8]!];
  const sub = (u: number[], v: readonly number[]) => [u[0]! - v[0]!, u[1]! - v[1]!, u[2]! - v[2]!];
  const dot = (u: number[], v: number[]) => u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!;
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p as number[], a);
  const d2 = (q: number[]) => { const d = sub(q, p); return dot(d, d); };
  const at = (u: number, v: number) => [a[0]! + ab[0]! * u + ac[0]! * v, a[1]! + ab[1]! * u + ac[1]! * v, a[2]! + ab[2]! * u + ac[2]! * v];
  const d1 = dot(ab, ap), e1 = dot(ac, ap);
  if (d1 <= 0 && e1 <= 0) return d2(a);
  const bp = sub(p as number[], b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return d2(b);
  const vc = d1 * d4 - d3 * e1;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return d2(at(d1 / (d1 - d3), 0));
  const cp = sub(p as number[], c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return d2(c);
  const vb = d5 * e1 - d1 * d6;
  if (vb <= 0 && e1 >= 0 && d6 <= 0) return d2(at(0, e1 / (e1 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return d2([b[0]! + (c[0]! - b[0]!) * w, b[1]! + (c[1]! - b[1]!) * w, b[2]! + (c[2]! - b[2]!) * w]);
  }
  const denominator = 1 / (va + vb + vc);
  return d2(at(vb * denominator, vc * denominator));
}

/**
 * Where `parts` disagree with `drawing` (see the header), one line each; none when they agree. The surface test skips
 * points inside another part or inside the filled drawing (a seam between parts, or inside the hull, is no wall).
 */
export function hullAgreement(drawing: Drawing, parts: readonly HullPart[]): string[] {
  const out: string[] = [], fill = fillDrawing(drawing);
  parts.forEach((part, i) => {
    const thinnest = part.kind === "SPHERE" ? 2 * part.radius : 2 * Math.min(...part.half);
    if (thinnest < PART.thinnest - 1e-6) out.push(`part ${i} is ${thinnest.toFixed(2)} m thin, under ${PART.thinnest} m`);
  });
  let missed = 0, first = "";
  for (let v = 0; v < drawing.length; v += 3) {
    const p: Vec3 = [drawing[v]!, drawing[v + 1]!, drawing[v + 2]!];
    if (parts.some(c => contact(p, PART.vertex, c))) continue;
    if (!missed++) first = p.map(n => n.toFixed(2)).join(", ");
  }
  if (missed) out.push(`${missed} drawn vertices lie outside the parts grown by ${PART.vertex} m, first at (${first})`);
  // Triangles binned by PART.surface cells: a surface point needs only its own and neighbouring cells.
  const bins = new Map<string, number[]>(), cell = PART.surface, key = (i: number, j: number, k: number) => `${i},${j},${k}`;
  for (let t = 0; t < drawing.length; t += 9) {
    const lo = [0, 1, 2].map(k => Math.floor(Math.min(drawing[t + k]!, drawing[t + 3 + k]!, drawing[t + 6 + k]!) / cell));
    const hi = [0, 1, 2].map(k => Math.floor(Math.max(drawing[t + k]!, drawing[t + 3 + k]!, drawing[t + 6 + k]!) / cell));
    for (let i = lo[0]!; i <= hi[0]!; i++) for (let j = lo[1]!; j <= hi[1]!; j++) for (let k = lo[2]!; k <= hi[2]!; k++) {
      const list = bins.get(key(i, j, k));
      if (list) list.push(t); else bins.set(key(i, j, k), [t]);
    }
  }
  const near = (p: Vec3) => {
    const c = p.map(n => Math.floor(n / cell));
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++)
      for (const t of bins.get(key(c[0]! + i, c[1]! + j, c[2]! + k)) ?? []) if (triangleDistance2(p, drawing, t) <= PART.surface ** 2) return true;
    return false;
  };
  parts.forEach((part, i) => {
    let stray = 0, at = "";
    const visit = (p: Vec3) => {
      // Inside another part (deeper than a seam) or inside the filled drawing, a surface is no wall.
      if (fillDistance(fill, p) === 0 || parts.some((c, j) => j !== i && (contact(p, 1e-9, c)?.depth ?? 0) > 0.01)) return;
      if (near(p)) return;
      if (!stray++) at = p.map(n => n.toFixed(2)).join(", ");
    };
    if (part.kind === "SPHERE") spherePoints(part.center, part.radius, visit);
    else surfacePoints({ center: part.center, axes: [rotate(part.orientation, [1, 0, 0]), rotate(part.orientation, [0, 1, 0]), rotate(part.orientation, [0, 0, 1])], half: part.half }, visit);
    if (stray) out.push(`part ${i}: ${stray} surface points lie over ${PART.surface} m from the drawing, first at (${at})`);
  });
  return out;
}

/** A pack root's drawing as triangles, each instance placed, shifted by `offset`. */
function rootDrawing(pack: Pack, root: string, offset: readonly number[] = [0, 0, 0]): number[] {
  const out: number[] = [];
  const meshes = packMeshes(pack, root);
  if (!meshes.length) throw new Error(`${HULL_SOLIDS_FILE}: no drawn root ${root}`);
  for (const { mesh, instances } of meshes) for (const m of instances ?? [[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as Mat4]) {
    for (let i = 0; i < mesh.indices.length; i++) {
      const v = mesh.indices[i]! * 3, x = mesh.positions[v]!, y = mesh.positions[v + 1]!, z = mesh.positions[v + 2]!;
      out.push(m[0] * x + m[4] * y + m[8] * z + m[12] + offset[0]!, m[1] * x + m[5] * y + m[9] * z + m[13] + offset[1]!, m[2] * x + m[6] * y + m[10] * z + m[14] + offset[2]!);
    }
  }
  return out;
}

/** Every hull's and cargo look's drawing, by HullSolids key: a hull's flying modules; a load hung at the keel. */
export function drawings(ship: Pack, cargo: Pack): Record<string, Drawing> {
  const out: Record<string, Drawing> = {};
  for (const model of SHIP_MODELS) out[model.id] = new Float32Array(partRoots(model).flatMap(root => rootDrawing(ship, root)));
  for (const [look, root] of Object.entries(SPACE_MODELS.cargo.roots)) out[`cargo:${look}`] = new Float32Array(rootDrawing(cargo, root, CARGO_HANG));
  return out;
}

/**
 * Fits every hull's and cargo look's parts from the `ship` and `space-cargo` packs in `dir` (`hashes` their cache keys),
 * checks them against the drawing, and writes HULL_SOLIDS_FILE when it changed; through the.generated/assets cache. Throws
 * where a drawing and its parts disagree. Returns whether the file changed.
 */
export async function writeHullSolids(dir: string, hashes: { ship: string; cargo: string }): Promise<boolean> {
  // The hull parts read the ship models and, through the station's measure they share code with, its reads.
  const hash = await generatorKey({ id: "hull-solids", entry: "build/ship/solids.ts", extra: [],
    reads: () => ({ ...solidsReads(), SHIP_MODELS, "CONTENT.ships": CONTENT.ships, STARTER_HULL, contact: String(contact) }) });
  const key = new Bun.CryptoHasher("sha256").update([hash, hashes.ship, hashes.cargo].join("\n")).digest("hex");
  const bytes = await cached("hull-solids" as AssetId, key, async () => {
    const read = async (id: string) => readPack(await Bun.file(join(dir, `${id}.pack`)).arrayBuffer(), id);
    const drawn = drawings(await read("ship"), await read("space-cargo"));
    const solids: HullSolids = {}, violations: string[] = [];
    for (const [id, drawing] of Object.entries(drawn)) {
      solids[id] = fitParts(drawing);
      violations.push(...hullAgreement(drawing, solids[id]!).map(line => `${id} ${line}`));
    }
    if (violations.length) throw new Error(`A hull's parts disagree with its drawing:\n  ${violations.join("\n  ")}`);
    return new TextEncoder().encode(`{\n${Object.entries(solids).map(([id, parts]) => `  ${JSON.stringify(id)}: ${JSON.stringify(parts)}`).join(",\n")}\n}\n`);
  }, undefined, "json");
  const file = join(ROOT, HULL_SOLIDS_FILE), written = Bun.file(file);
  if (await written.exists() && Buffer.from(bytes).equals(Buffer.from(await written.arrayBuffer()))) return false;
  await writeWhole(file, bytes);
  return true;
}

/** Rows across a hull's outline's longer side when its area is counted. */
const OUTLINE_ROWS = 480;

/**
 * The area, m², `drawing` covers seen along the chase boom: every triangle projected square to the line of sight from the
 * camera to the ship and filled row by row on a grid, overlaps counted once.
 */
function outlineArea(drawing: Drawing): number {
  const angle = Math.atan2(CHASE_BOOM.up, CHASE_BOOM.back), cos = Math.cos(angle), sin = Math.sin(angle);
  const count = drawing.length / 3, across = new Float64Array(count), up = new Float64Array(count);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < count; i++) {
    across[i] = drawing[i * 3]!; up[i] = drawing[i * 3 + 1]! * cos + drawing[i * 3 + 2]! * sin;
    x0 = Math.min(x0, across[i]!); x1 = Math.max(x1, across[i]!); y0 = Math.min(y0, up[i]!); y1 = Math.max(y1, up[i]!);
  }
  const cell = Math.max(x1 - x0, y1 - y0) / OUTLINE_ROWS, columns = Math.ceil((x1 - x0) / cell) + 1, rows = Math.ceil((y1 - y0) / cell) + 1;
  const covered = new Uint8Array(columns * rows);
  for (let t = 0; t < count; t += 3) {
    const top = Math.max(...[t, t + 1, t + 2].map(i => up[i]!)), bottom = Math.min(...[t, t + 1, t + 2].map(i => up[i]!));
    for (let r = Math.max(0, Math.ceil((bottom - y0) / cell - 0.5)); r < rows && y0 + (r + 0.5) * cell <= top; r++) {
      const y = y0 + (r + 0.5) * cell;
      let lo = Infinity, hi = -Infinity;
      for (let e = 0; e < 3; e++) {
        const a = t + e, b = t + (e + 1) % 3;
        if ((up[a]! <= y) === (up[b]! <= y)) continue;
        const x = across[a]! + (y - up[a]!) / (up[b]! - up[a]!) * (across[b]! - across[a]!);
        lo = Math.min(lo, x); hi = Math.max(hi, x);
      }
      for (let c = Math.max(0, Math.ceil((lo - x0) / cell - 0.5)); c < columns && x0 + (c + 0.5) * cell <= hi; c++) covered[r * columns + c] = 1;
    }
  }
  let cells = 0;
  for (const filled of covered) cells += filled;
  return cells * cell * cell;
}

/**
 * Measures every hull model's chase scale from the `ship` pack in `dir` (`hash` its cache key): the square root of its
 * drawing's outline area over the Wayfarer's, so every hull covers as much of the view as she does from a boom of the
 * same angle. Writes HULL_CHASE_FILE when it changed; through the .generated/assets cache. Returns whether it changed.
 */
export async function writeHullChase(dir: string, hash: string): Promise<boolean> {
  // The module's own reads (the hull parts' and the station's measure they share code with), as writeHullSolids declares.
  const generator = await generatorKey({ id: "hull-chase", entry: "build/ship/solids.ts", extra: [],
    reads: () => ({ ...solidsReads(), SHIP_MODELS, "CONTENT.ships": CONTENT.ships, STARTER_HULL, contact: String(contact) }) });
  const key = new Bun.CryptoHasher("sha256").update([generator, hash].join("\n")).digest("hex");
  const bytes = await cached("hull-chase" as AssetId, key, async () => {
    const ship = readPack(await Bun.file(join(dir, "ship.pack")).arrayBuffer(), "ship");
    const areas = Object.fromEntries(SHIP_MODELS.map(model =>
      [model.id, outlineArea(new Float32Array(partRoots(model).flatMap(root => rootDrawing(ship, root))))]));
    const reference = areas[CONTENT.ships[STARTER_HULL]!.model]!;
    return new TextEncoder().encode(`{\n${SHIP_MODELS.map(model => `  ${JSON.stringify(model.id)}: ${Math.sqrt(areas[model.id]! / reference).toFixed(4)}`).join(",\n")}\n}\n`);
  }, undefined, "json");
  const file = join(ROOT, HULL_CHASE_FILE), written = Bun.file(file);
  if (await written.exists() && Buffer.from(bytes).equals(Buffer.from(await written.arrayBuffer()))) return false;
  await writeWhole(file, bytes);
  return true;
}
