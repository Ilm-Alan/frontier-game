// The bake's charts on the CPU (unit.ts): where a texel lies on its chart's triangles, the surface and its normal there
// (a curved chart's bend), its paint, and the passes that fill a grid's empty texels. No rays: the kernels (kernels.ts)
// trace those, from the same points by the same rules (their `onChart`, `surfaceAt` and `axes` are these, in WGSL).
import type { Paint } from "../../src/shared/look";
import { albedo } from "./light";
import { C } from "./shared";

/** Corners further than this (m) off their chart's plane make it bent: well under LIFT, above float error. */
const FLAT = 1e-4;
/** Vertex normals turned further than this (its cosine: half a degree, well past the pack's octahedral rounding) from
 *  their chart's normal make it smooth-shaded: a strip of a curve, even one flat triangle wide. */
const SMOOTH_COS = 0.99996;
/** A curved chart's vertex normals turned further than this (its cosine) from its own normal are not the surface's
 *  (a mirrored or crease vertex): the chart's normal stands in. */
const SHADING_COS = 0.5;
/** `triangleAt`'s barycentric tolerance. */
const ON_TRIANGLE = 1e-4;
/** Metres a texel's point stands off its surface. */
export const LIFT = 2e-3;

/**
 * A bent chart's triangles in its own coordinates: each one's corners (s, t, height off the plane) and their vertex
 * normals, 9 floats each; and a grid over its extent (origin, cell, cells along s and t) listing, in triangle order,
 * the triangles each cell meets.
 */
export interface Bend { corners: Float64Array; normals: Float64Array; s0: number; t0: number; cell: number; cu: number; cv: number; start: Uint32Array; list: Uint32Array }

/**
 * Bends packed into a few flat arrays (a layout's, unit.ts `Layout`): each bend's chart and grid (s0, t0, cell, cu,
 * cv), where its triangles, its cells' starts and its list begin (one past the last at the end), and theirs in turn.
 */
export interface PackedBends {
  charts: Uint32Array; grids: Float64Array; triangles: Uint32Array; cells: Uint32Array; lists: Uint32Array;
  corners: Float64Array; normals: Float64Array; start: Uint32Array; list: Uint32Array;
}

/** `bends` (by chart, in chart order) packed (`PackedBends`). */
export function packBends(bends: ReadonlyMap<number, Bend>): PackedBends {
  const n = bends.size, all = [...bends.values()];
  const charts = Uint32Array.from(bends.keys()), grids = new Float64Array(n * 5);
  const triangles = new Uint32Array(n + 1), cells = new Uint32Array(n + 1), lists = new Uint32Array(n + 1);
  all.forEach((bend, b) => {
    grids.set([bend.s0, bend.t0, bend.cell, bend.cu, bend.cv], b * 5);
    triangles[b + 1] = triangles[b]! + bend.corners.length / 9;
    cells[b + 1] = cells[b]! + bend.start.length;
    lists[b + 1] = lists[b]! + bend.list.length;
  });
  const corners = new Float64Array(triangles[n]! * 9), normals = new Float64Array(triangles[n]! * 9);
  const start = new Uint32Array(cells[n]!), list = new Uint32Array(lists[n]!);
  all.forEach((bend, b) => {
    corners.set(bend.corners, triangles[b]! * 9); normals.set(bend.normals, triangles[b]! * 9);
    start.set(bend.start, cells[b]!); list.set(bend.list, lists[b]!);
  });
  return { charts, grids, triangles, cells, lists, corners, normals, start, list };
}

/** Packed bends (`packBends`) as a map by chart, each bend's arrays views of the packed ones. */
export function unpackBends(packed: PackedBends): Map<number, Bend> {
  const { charts, grids, triangles, cells, lists } = packed, bends = new Map<number, Bend>();
  charts.forEach((c, b) => bends.set(c, {
    corners: packed.corners.subarray(triangles[b]! * 9, triangles[b + 1]! * 9), normals: packed.normals.subarray(triangles[b]! * 9, triangles[b + 1]! * 9),
    s0: grids[b * 5]!, t0: grids[b * 5 + 1]!, cell: grids[b * 5 + 2]!, cu: grids[b * 5 + 3]!, cv: grids[b * 5 + 4]!,
    start: packed.start.subarray(cells[b]!, cells[b + 1]!), list: packed.list.subarray(lists[b]!, lists[b + 1]!),
  }));
  return bends;
}

/** A grid over a chart: texel size along u and v (m), origin (chart coordinates), width, height. */
export interface Area { tu: number; tv: number; ox: number; oy: number; w: number; h: number }
/** A chart's triangles listed under each texel of a grid (`triangleCells`): each texel's range of `list`. */
export interface TriangleCells { start: Uint32Array; list: Uint32Array }

/** What the charts' geometry reads of a scene. */
export interface SurfaceScene { corners: Float32Array; shading: Float32Array; uvs: Float32Array; paint: Uint32Array; paints: readonly Paint[] }

export class Surfaces {
  /** The last `onChart` point and the surface's normal there, and the axes across it (`shadingAxes`). */
  readonly point = new Float64Array(3);
  readonly normal = new Float64Array(3);
  readonly tangent = new Float64Array(3);
  readonly bitangent = new Float64Array(3);
  private readonly bends: Map<number, Bend | null>;
  /** Whether `bends` came whole from a layout (unit.ts `Layout`): a chart it lacks is flat. */
  private readonly laid: boolean;

  constructor(readonly scene: SurfaceScene, readonly charts: Float32Array, readonly chartTriangles: Uint32Array, bends?: Map<number, Bend>) {
    this.bends = bends ?? new Map();
    this.laid = bends !== undefined;
  }

  chart(c: number, k: number): number { return this.charts[c * C.FLOATS + k]!; }

  gridOf(c: number, g: number): Area {
    const o = c * C.FLOATS, ch = this.charts;
    return { tu: ch[o + g]!, tv: ch[o + g + 1]!, ox: ch[o + g + 2]!, oy: ch[o + g + 3]!, w: ch[o + g + 4]!, h: ch[o + g + 5]! };
  }

  /**
   * A point of chart `c` at chart coordinates (s, t), lifted `lift` metres off its surface, into `point`, and the
   * surface's normal there into `normal`. A chart's triangles need only lie within charts.ts JOIN.plane of its plane, so
   * on a curved hull the plane passes under the skin by more than the lift; a point there would be shaded by the hull
   * itself. A curved chart's point (`bendOf`: bent off its plane, or smooth-shaded) stands on the triangle under it
   * instead, and takes that triangle's vertex normals there, so its light turns with the hull as its shading does and
   * not in facets; a flat, flat-shaded chart's normal is its own.
   */
  onChart(c: number, s: number, t: number, lift: number): void {
    const o = c * C.FLOATS, ch = this.charts, bend = this.bendOf(c);
    const d = ch[o + C.D]! + lift + (bend ? this.surfaceAt(bend, ch, o, s, t) : 0);
    for (let k = 0; k < 3; k++) this.point[k] = ch[o + C.U + k]! * s + ch[o + C.V + k]! * t + ch[o + C.N + k]! * d;
    if (!bend) for (let k = 0; k < 3; k++) this.normal[k] = ch[o + C.N + k]!;
  }

  /**
   * Axes across the last `onChart` normal, for a gather about it, into `tangent` and `bitangent`: a flat chart's own u
   * and v; on a curved one u turned square to the normal, and the normal × it (as charts.ts makes v from n and u).
   */
  shadingAxes(c: number): void {
    const o = c * C.FLOATS, ch = this.charts, { normal, tangent, bitangent } = this;
    if (!this.bendOf(c)) {
      for (let k = 0; k < 3; k++) { tangent[k] = ch[o + C.U + k]!; bitangent[k] = ch[o + C.V + k]!; }
      return;
    }
    const along = ch[o + C.U]! * normal[0]! + ch[o + C.U + 1]! * normal[1]! + ch[o + C.U + 2]! * normal[2]!;
    for (let k = 0; k < 3; k++) tangent[k] = ch[o + C.U + k]! - normal[k]! * along;
    const l = Math.hypot(tangent[0]!, tangent[1]!, tangent[2]!);
    for (let k = 0; k < 3; k++) tangent[k] = tangent[k]! / l;
    bitangent[0] = normal[1]! * tangent[2]! - normal[2]! * tangent[1]!;
    bitangent[1] = normal[2]! * tangent[0]! - normal[0]! * tangent[2]!;
    bitangent[2] = normal[0]! * tangent[1]! - normal[1]! * tangent[0]!;
  }

  /** Chart `c`'s bend: null when it is flat and flat-shaded (its texels on its plane, lit about its normal), made on first use. */
  bendOf(c: number): Bend | null {
    let bend = this.bends.get(c);
    if (bend !== undefined) return bend;
    if (this.laid) return null;
    const o = c * C.FLOATS, ch = this.charts, P = this.scene.corners;
    const first = ch[o + C.TRIANGLES]!, count = ch[o + C.TRIANGLES + 1]!;
    const corners = new Float64Array(count * 9), normals = new Float64Array(count * 9);
    let s0 = Infinity, t0 = Infinity, s1 = -Infinity, t1 = -Infinity, off = 0, turn = 1;
    for (let k = 0; k < count; k++) for (let i = 0; i < 3; i++) {
      const p = this.chartTriangles[first + k]! * 9 + i * 3, at = k * 9 + i * 3;
      const s = P[p]! * ch[o + C.U]! + P[p + 1]! * ch[o + C.U + 1]! + P[p + 2]! * ch[o + C.U + 2]!;
      const t = P[p]! * ch[o + C.V]! + P[p + 1]! * ch[o + C.V + 1]! + P[p + 2]! * ch[o + C.V + 2]!;
      const h = P[p]! * ch[o + C.N]! + P[p + 1]! * ch[o + C.N + 1]! + P[p + 2]! * ch[o + C.N + 2]! - ch[o + C.D]!;
      corners[at] = s; corners[at + 1] = t; corners[at + 2] = h;
      for (let a = 0; a < 3; a++) normals[at + a] = this.scene.shading[p + a]!;
      turn = Math.min(turn, normals[at]! * ch[o + C.N]! + normals[at + 1]! * ch[o + C.N + 1]! + normals[at + 2]! * ch[o + C.N + 2]!);
      s0 = Math.min(s0, s); t0 = Math.min(t0, t); s1 = Math.max(s1, s); t1 = Math.max(t1, t);
      off = Math.max(off, Math.abs(h));
    }
    if (off <= FLAT && turn >= SMOOTH_COS) {
      this.bends.set(c, null);
      return null;
    }
    // About one triangle a cell.
    const cell = Math.max(Math.sqrt(((s1 - s0) * (t1 - t0)) / count), (Math.max(s1 - s0, t1 - t0) + 1e-6) / 64, 1e-4);
    const cu = Math.max(1, Math.ceil((s1 - s0) / cell)), cv = Math.max(1, Math.ceil((t1 - t0) / cell));
    const cells: number[][] = Array.from({ length: cu * cv }, () => []);
    for (let k = 0; k < count; k++) {
      const q = k * 9, s = [corners[q]!, corners[q + 3]!, corners[q + 6]!], t = [corners[q + 1]!, corners[q + 4]!, corners[q + 7]!];
      const i0 = Math.min(cu - 1, Math.floor((Math.min(...s) - s0) / cell)), i1 = Math.min(cu - 1, Math.floor((Math.max(...s) - s0) / cell));
      const j0 = Math.min(cv - 1, Math.floor((Math.min(...t) - t0) / cell)), j1 = Math.min(cv - 1, Math.floor((Math.max(...t) - t0) / cell));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) cells[j * cu + i]!.push(k);
    }
    const start = new Uint32Array(cu * cv + 1);
    cells.forEach((list, i) => { start[i + 1] = start[i]! + list.length; });
    bend = { corners, normals, s0, t0, cell, cu, cv, start, list: new Uint32Array(cells.flat()) };
    this.bends.set(c, bend);
    return bend;
  }

  /**
   * A bent chart's surface over (s, t), on the first triangle in its grid cell that holds the point, else on the plane
   * of the one it lies least outside (the cell's, or the chart's if the cell has none): its height off the chart's plane,
   * returned, and its vertex normals there (at the point clamped into the triangle) into `normal`.
   */
  private surfaceAt(bend: Bend, ch: Float32Array, o: number, s: number, t: number): number {
    const i = Math.min(bend.cu - 1, Math.max(0, Math.floor((s - bend.s0) / bend.cell)));
    const j = Math.min(bend.cv - 1, Math.max(0, Math.floor((t - bend.t0) / bend.cell)));
    const from = bend.start[j * bend.cu + i]!, to = bend.start[j * bend.cu + i + 1]!;
    const all = from === to, end = all ? bend.corners.length / 9 : to;
    let best = -Infinity, height = 0, at = 0, w0 = 1, w1 = 0, w2 = 0;
    for (let n = all ? 0 : from; n < end; n++) {
      const a = (all ? n : bend.list[n]!) * 9, q = bend.corners;
      const sa = q[a]!, ta = q[a + 1]!, sb = q[a + 3]!, tb = q[a + 4]!, sc = q[a + 6]!, tc = q[a + 7]!;
      const area = (sb - sa) * (tc - ta) - (sc - sa) * (tb - ta);
      if (Math.abs(area) < 1e-14) continue;
      const b1 = ((s - sa) * (tc - ta) - (sc - sa) * (t - ta)) / area, b2 = ((sb - sa) * (t - ta) - (s - sa) * (tb - ta)) / area;
      const b0 = 1 - b1 - b2, inside = Math.min(b0, b1, b2);
      if (inside <= best) continue;
      best = inside;
      height = b0 * q[a + 2]! + b1 * q[a + 5]! + b2 * q[a + 8]!;
      at = a; w0 = b0; w1 = b1; w2 = b2;
      if (inside >= -1e-6) break;
    }
    // The normals at the point clamped into the triangle: past its edge they would only extrapolate.
    w0 = Math.max(w0, 0); w1 = Math.max(w1, 0); w2 = Math.max(w2, 0);
    const N = bend.normals;
    let nx = w0 * N[at]! + w1 * N[at + 3]! + w2 * N[at + 6]!;
    let ny = w0 * N[at + 1]! + w1 * N[at + 4]! + w2 * N[at + 7]!;
    let nz = w0 * N[at + 2]! + w1 * N[at + 5]! + w2 * N[at + 8]!;
    const l = Math.hypot(nx, ny, nz);
    nx /= l; ny /= l; nz /= l;
    if (!(nx * ch[o + C.N]! + ny * ch[o + C.N + 1]! + nz * ch[o + C.N + 2]! >= SHADING_COS)) { nx = ch[o + C.N]!; ny = ch[o + C.N + 1]!; nz = ch[o + C.N + 2]!; }
    this.normal[0] = nx; this.normal[1] = ny; this.normal[2] = nz;
    return height;
  }

  /**
   * Where each texel of `area` lies on chart `c`'s triangles: the mean of its sub-samples that fall on one, in chart
   * coordinates (NaN for a texel none falls on, which is filled from its neighbours after). Returns how many are covered.
   */
  samples(c: number, area: Area, out: Float32Array): number {
    const o = c * C.FLOATS, ch = this.charts;
    const { tu, tv, ox, oy, w, h } = area;
    const n = w * h;
    const sums = new Float64Array(n * 3);
    const SUB = 4;
    const T = this.projected(c);
    const right = ox + w * tu, top = oy + h * tv;
    const over = this.trianglesOver(c, T, ox, right, oy, top);
    for (let j = 0; j < over.length; j++) {
      const q = over[j]! * 10;
      // Wholly outside the area: no sub-sample of it falls on the triangle.
      if (T[q + 7]! < ox || T[q + 6]! > right || T[q + 9]! < oy || T[q + 8]! > top) continue;
      const sa = T[q]!, sb = T[q + 1]!, sc = T[q + 2]!, ra = T[q + 3]!, rb = T[q + 4]!, rc = T[q + 5]!;
      const area = (sb - sa) * (rc - ra) - (sc - sa) * (rb - ra);
      if (Math.abs(area) < 1e-14) continue;
      const inv = 1 / area;
      const x0 = Math.max(0, Math.floor((T[q + 6]! - ox) / tu * SUB)), x1 = Math.min(w * SUB - 1, Math.floor((T[q + 7]! - ox) / tu * SUB));
      const y0 = Math.max(0, Math.floor((T[q + 8]! - oy) / tv * SUB)), y1 = Math.min(h * SUB - 1, Math.floor((T[q + 9]! - oy) / tv * SUB));
      for (let y = y0; y <= y1; y++) {
        const pr = oy + (y + 0.5) / SUB * tv;
        for (let x = x0; x <= x1; x++) {
          const ps = ox + (x + 0.5) / SUB * tu;
          const b1 = ((ps - sa) * (rc - ra) - (sc - sa) * (pr - ra)) * inv;
          const b2 = ((sb - sa) * (pr - ra) - (ps - sa) * (rb - ra)) * inv;
          if (b1 < -1e-6 || b2 < -1e-6 || b1 + b2 > 1 + 1e-6) continue;
          const i = Math.floor(y / SUB) * w + Math.floor(x / SUB);
          sums[i * 3] = sums[i * 3]! + ps; sums[i * 3 + 1] = sums[i * 3 + 1]! + pr; sums[i * 3 + 2] = sums[i * 3 + 2]! + 1;
        }
      }
    }
    let covered = 0;
    for (let i = 0; i < n; i++) {
      const m = sums[i * 3 + 2]!;
      out[i * 2] = m > 0 ? sums[i * 3]! / m : NaN;
      out[i * 2 + 1] = m > 0 ? sums[i * 3 + 1]! / m : NaN;
      if (m > 0) covered++;
    }
    if (covered === 0) {
      // Smaller than a sub-sample: its first triangle's middle, in the texel it falls in (if it falls in the grid).
      const p = this.chartTriangles[ch[o + C.TRIANGLES]!]! * 9, P = this.scene.corners;
      const u0 = ch[o + C.U]!, u1 = ch[o + C.U + 1]!, u2 = ch[o + C.U + 2]!, v0 = ch[o + C.V]!, v1 = ch[o + C.V + 1]!, v2 = ch[o + C.V + 2]!;
      let s = 0, r = 0;
      for (let i = 0; i < 3; i++) {
        s += (P[p + i * 3]! * u0 + P[p + i * 3 + 1]! * u1 + P[p + i * 3 + 2]! * u2) / 3;
        r += (P[p + i * 3]! * v0 + P[p + i * 3 + 1]! * v1 + P[p + i * 3 + 2]! * v2) / 3;
      }
      const x = Math.floor((s - ox) / tu), y = Math.floor((r - oy) / tv);
      if (x < 0 || y < 0 || x >= w || y >= h) return 0;
      out[(y * w + x) * 2] = s; out[(y * w + x) * 2 + 1] = r;
      covered = 1;
    }
    return covered;
  }

  private readonly bins = new Map<number, { s0: number; t0: number; ds: number; dt: number; side: number; start: Uint32Array; list: Uint32Array; all: Uint32Array }>();
  private seen = new Uint32Array(0);
  private stamp = 0;
  private found = new Uint32Array(0);
  /**
   * Chart `c`'s triangles (indices into `projected`'s T) whose bounds may meet s0–s1 × t0–t1, ascending: those listed
   * under the cells of a grid over the chart that the rectangle meets (a sun tile reads a few of a large floor's).
   */
  private trianglesOver(c: number, T: Float64Array, s0: number, s1: number, t0: number, t1: number): Uint32Array {
    let bins = this.bins.get(c);
    if (!bins) {
      const count = T.length / 10, all = new Uint32Array(count);
      let lo = Infinity, hi = -Infinity, bottom = Infinity, top = -Infinity;
      for (let k = 0; k < count; k++) {
        all[k] = k;
        lo = Math.min(lo, T[k * 10 + 6]!); hi = Math.max(hi, T[k * 10 + 7]!); bottom = Math.min(bottom, T[k * 10 + 8]!); top = Math.max(top, T[k * 10 + 9]!);
      }
      const side = count < 64 ? 1 : Math.min(128, Math.ceil(Math.sqrt(count)));
      const ds = (hi - lo) / side || 1, dt = (top - bottom) / side || 1;
      const cellOf = (v: number, from: number, d: number) => Math.min(side - 1, Math.max(0, Math.floor((v - from) / d)));
      const start = new Uint32Array(side * side + 1);
      const each = (k: number, visit: (cell: number) => void) => {
        const x0 = cellOf(T[k * 10 + 6]!, lo, ds), x1 = cellOf(T[k * 10 + 7]!, lo, ds), y0 = cellOf(T[k * 10 + 8]!, bottom, dt), y1 = cellOf(T[k * 10 + 9]!, bottom, dt);
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) visit(y * side + x);
      };
      if (side > 1) for (let k = 0; k < count; k++) each(k, cell => { start[cell + 1]!++; });
      for (let i = 0; i < side * side; i++) start[i + 1]! += start[i]!;
      const list = new Uint32Array(side > 1 ? start[side * side]! : 0), next = start.slice(0, side * side);
      if (side > 1) for (let k = 0; k < count; k++) each(k, cell => { list[next[cell]!++] = k; });
      bins = { s0: lo, t0: bottom, ds, dt, side, start, list, all };
      this.bins.set(c, bins);
    }
    const { side } = bins;
    if (side === 1) return bins.all;
    const x0 = Math.max(0, Math.floor((s0 - bins.s0) / bins.ds)), x1 = Math.min(side - 1, Math.floor((s1 - bins.s0) / bins.ds));
    const y0 = Math.max(0, Math.floor((t0 - bins.t0) / bins.dt)), y1 = Math.min(side - 1, Math.floor((t1 - bins.t0) / bins.dt));
    if (x0 > x1 || y0 > y1) return bins.all.subarray(0, 0);
    if (x0 === 0 && y0 === 0 && x1 === side - 1 && y1 === side - 1) return bins.all;
    if (this.seen.length < bins.all.length) { this.seen = new Uint32Array(bins.all.length); this.found = new Uint32Array(bins.all.length); this.stamp = 0; }
    // A fresh stamp a query: a triangle under several cells is found once.
    if (++this.stamp === 0xffffffff) { this.seen.fill(0); this.stamp = 1; }
    const { start, list } = bins;
    let n = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const cell = y * side + x;
      for (let i = start[cell]!; i < start[cell + 1]!; i++) {
        const k = list[i]!;
        if (this.seen[k] === this.stamp) continue;
        this.seen[k] = this.stamp;
        this.found[n++] = k;
      }
    }
    // In chart order, as the sums over them are taken.
    return this.found.subarray(0, n).sort();
  }

  private readonly projections = new Map<number, Float64Array>();
  /** Chart `c`'s triangles in its coordinates, 10 a triangle: s and t of each corner, then their bounds (min s, max s, min t, max t). */
  private projected(c: number): Float64Array {
    let T = this.projections.get(c);
    if (T) return T;
    const o = c * C.FLOATS, ch = this.charts, P = this.scene.corners;
    const u0 = ch[o + C.U]!, u1 = ch[o + C.U + 1]!, u2 = ch[o + C.U + 2]!, v0 = ch[o + C.V]!, v1 = ch[o + C.V + 1]!, v2 = ch[o + C.V + 2]!;
    const first = ch[o + C.TRIANGLES]!, count = ch[o + C.TRIANGLES + 1]!;
    T = new Float64Array(count * 10);
    for (let k = 0; k < count; k++) {
      const p = this.chartTriangles[first + k]! * 9, q = k * 10;
      const sa = P[p]! * u0 + P[p + 1]! * u1 + P[p + 2]! * u2, sb = P[p + 3]! * u0 + P[p + 4]! * u1 + P[p + 5]! * u2, sc = P[p + 6]! * u0 + P[p + 7]! * u1 + P[p + 8]! * u2;
      const ra = P[p]! * v0 + P[p + 1]! * v1 + P[p + 2]! * v2, rb = P[p + 3]! * v0 + P[p + 4]! * v1 + P[p + 5]! * v2, rc = P[p + 6]! * v0 + P[p + 7]! * v1 + P[p + 8]! * v2;
      T[q] = sa; T[q + 1] = sb; T[q + 2] = sc; T[q + 3] = ra; T[q + 4] = rb; T[q + 5] = rc;
      T[q + 6] = Math.min(sa, sb, sc); T[q + 7] = Math.max(sa, sb, sc); T[q + 8] = Math.min(ra, rb, rc); T[q + 9] = Math.max(ra, rb, rc);
    }
    this.projections.set(c, T);
    return T;
  }

  /**
   * Chart `c`'s triangles under each texel of `area`, in chart order: each listed under every texel its (s, t) bounds
   * reach, widened past what `ON_TRIANGLE` accepts outside a triangle (at most 3 × ON_TRIANGLE of its longest edge), so
   * `triangleAt` tests a texel's few triangles, not the whole chart, and answers as testing them all would.
   */
  triangleCells(c: number, area: Area): TriangleCells {
    const o = c * C.FLOATS, ch = this.charts, first = ch[o + C.TRIANGLES]!, count = ch[o + C.TRIANGLES + 1]!, P = this.scene.corners;
    const u0 = ch[o + C.U]!, u1 = ch[o + C.U + 1]!, u2 = ch[o + C.U + 2]!, v0 = ch[o + C.V]!, v1 = ch[o + C.V + 1]!, v2 = ch[o + C.V + 2]!;
    const { tu, tv, ox, oy, w, h } = area;
    const bounds = new Int32Array(count * 4);
    for (let k = 0; k < count; k++) {
      const p = this.chartTriangles[first + k]! * 9;
      let s0 = Infinity, s1 = -Infinity, r0 = Infinity, r1 = -Infinity;
      for (let i = 0; i < 3; i++) {
        const s = P[p + i * 3]! * u0 + P[p + i * 3 + 1]! * u1 + P[p + i * 3 + 2]! * u2;
        const r = P[p + i * 3]! * v0 + P[p + i * 3 + 1]! * v1 + P[p + i * 3 + 2]! * v2;
        s0 = Math.min(s0, s); s1 = Math.max(s1, s); r0 = Math.min(r0, r); r1 = Math.max(r1, r);
      }
      const margin = 10 * ON_TRIANGLE * (s1 - s0 + r1 - r0) + 1e-9;
      bounds[k * 4] = Math.max(0, Math.floor((s0 - margin - ox) / tu)); bounds[k * 4 + 1] = Math.min(w - 1, Math.floor((s1 + margin - ox) / tu));
      bounds[k * 4 + 2] = Math.max(0, Math.floor((r0 - margin - oy) / tv)); bounds[k * 4 + 3] = Math.min(h - 1, Math.floor((r1 + margin - oy) / tv));
    }
    const start = new Uint32Array(w * h + 1);
    for (let k = 0; k < count; k++)
      for (let y = bounds[k * 4 + 2]!; y <= bounds[k * 4 + 3]!; y++) for (let x = bounds[k * 4]!; x <= bounds[k * 4 + 1]!; x++) start[y * w + x + 1]!++;
    for (let i = 0; i < w * h; i++) start[i + 1] = start[i + 1]! + start[i]!;
    const list = new Uint32Array(start[w * h]!), next = start.slice(0, w * h);
    for (let k = 0; k < count; k++)
      for (let y = bounds[k * 4 + 2]!; y <= bounds[k * 4 + 3]!; y++) for (let x = bounds[k * 4]!; x <= bounds[k * 4 + 1]!; x++) list[next[y * w + x]!++] = first + k;
    return { start, list };
  }

  /**
   * The triangle of chart `c` under chart coordinates (s, t), the first in chart order (the chart's first if none: its
   * plane is the same), from the candidates `triangleCells` lists under the texel of `area` it falls in.
   */
  triangleAt(c: number, s: number, r: number, area: Area, cells: TriangleCells): number {
    const o = c * C.FLOATS, ch = this.charts, P = this.scene.corners;
    const u0 = ch[o + C.U]!, u1 = ch[o + C.U + 1]!, u2 = ch[o + C.U + 2]!, v0 = ch[o + C.V]!, v1 = ch[o + C.V + 1]!, v2 = ch[o + C.V + 2]!;
    const x = Math.min(area.w - 1, Math.max(0, Math.floor((s - area.ox) / area.tu))), y = Math.min(area.h - 1, Math.max(0, Math.floor((r - area.oy) / area.tv)));
    const cell = y * area.w + x;
    for (let n = cells.start[cell]!; n < cells.start[cell + 1]!; n++) {
      const t = this.chartTriangles[cells.list[n]!]!, p = t * 9;
      const sa = P[p]! * u0 + P[p + 1]! * u1 + P[p + 2]! * u2, sb = P[p + 3]! * u0 + P[p + 4]! * u1 + P[p + 5]! * u2, sc = P[p + 6]! * u0 + P[p + 7]! * u1 + P[p + 8]! * u2;
      const ra = P[p]! * v0 + P[p + 1]! * v1 + P[p + 2]! * v2, rb = P[p + 3]! * v0 + P[p + 4]! * v1 + P[p + 5]! * v2, rc = P[p + 6]! * v0 + P[p + 7]! * v1 + P[p + 8]! * v2;
      const extent = (sb - sa) * (rc - ra) - (sc - sa) * (rb - ra);
      if (Math.abs(extent) < 1e-14) continue;
      const b1 = ((s - sa) * (rc - ra) - (sc - sa) * (r - ra)) / extent;
      const b2 = ((sb - sa) * (r - ra) - (s - sa) * (rb - ra)) / extent;
      if (b1 >= -ON_TRIANGLE && b2 >= -ON_TRIANGLE && b1 + b2 <= 1 + ON_TRIANGLE) return t;
    }
    return this.chartTriangles[ch[o + C.TRIANGLES]!]!;
  }

  /** The albedo of triangle `t`'s paint at the last `onChart` point, into `out`; `accent` the look's accent there. */
  surfaceAlbedo(t: number, accent: ArrayLike<number>, out: Float64Array): void {
    const p = this.scene.paints[this.scene.paint[t]!]!;
    // A planar family's recipe reads its middle value; the rest read the triangle's uvs' v at the point's barycentrics.
    let r = 0.5;
    if (p.family !== "field" && p.family !== "tile") {
      const P = this.scene.corners, o = t * 9, point = this.point;
      const e1 = [P[o + 3]! - P[o]!, P[o + 4]! - P[o + 1]!, P[o + 5]! - P[o + 2]!], e2 = [P[o + 6]! - P[o]!, P[o + 7]! - P[o + 1]!, P[o + 8]! - P[o + 2]!];
      const q = [point[0]! - P[o]!, point[1]! - P[o + 1]!, point[2]! - P[o + 2]!];
      const d00 = e1[0]! * e1[0]! + e1[1]! * e1[1]! + e1[2]! * e1[2]!, d01 = e1[0]! * e2[0]! + e1[1]! * e2[1]! + e1[2]! * e2[2]!;
      const d11 = e2[0]! * e2[0]! + e2[1]! * e2[1]! + e2[2]! * e2[2]!;
      const d20 = q[0]! * e1[0]! + q[1]! * e1[1]! + q[2]! * e1[2]!, d21 = q[0]! * e2[0]! + q[1]! * e2[1]! + q[2]! * e2[2]!;
      const det = d00 * d11 - d01 * d01 || 1;
      const b1 = (d11 * d20 - d01 * d21) / det, b2 = (d00 * d21 - d01 * d20) / det, b0 = 1 - b1 - b2;
      const U = this.scene.uvs, w = t * 6;
      r = U[w + 1]! * b0 + U[w + 3]! * b1 + U[w + 5]! * b2;
    }
    albedo(p, r, accent, out);
  }
}

/** A grid's values in a larger array (`dilate`): `channels` a texel, texel (x, y) at base + y·row + x; `round` for bytes. */
export interface DilateLayer { data: Float32Array | Float64Array | Uint8Array; channels: number; round?: boolean }

/**
 * Fills the texels of a w × h grid no triangle covers from their covered neighbours (`valid` 1 where covered), each
 * pass taking the mean of the filled ones around it, so bilinear reads at a chart's edge never meet an empty texel.
 * The grid's texel (x, y) is texel base + y·row + x of each of `layers`, filled alike (the passes are the coverage's).
 */
export function dilate(w: number, h: number, valid: Uint8Array, base: number, row: number, layers: readonly DilateLayer[]): void {
  const near = new Int32Array(8);
  let front = fillFront(w, h, valid);
  while (front.length) {
    // A pass reads only texels covered or filled before it and writes only empty ones, so its order is free.
    const filled: number[] = [];
    for (let f = 0; f < front.length; f++) {
      const i = front[f]!, x = i % w, y = (i - x) / w;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy;
        if (X < 0 || Y < 0 || X >= w || Y >= h || !valid[Y * w + X]) continue;
        near[n++] = base + Y * row + X;
      }
      if (!n) continue;
      const at = base + y * row + x;
      for (let l = 0; l < layers.length; l++) {
        const { data, channels, round } = layers[l]!;
        for (let k = 0; k < channels; k++) {
          let sum = 0;
          for (let m = 0; m < n; m++) sum += data[near[m]! * channels + k]!;
          data[at * channels + k] = round ? Math.round(sum / n) : sum / n;
        }
      }
      filled.push(i);
    }
    front = nextFront(w, h, valid, filled);
  }
}

/** The empty texels of a w × h grid beside a covered one: `dilate`'s first pass. */
function fillFront(w: number, h: number, valid: Uint8Array): number[] {
  const front: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (valid[y * w + x]) continue;
    let near = false;
    for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1; dx++) {
      const X = x + dx, Y = y + dy;
      if (X >= 0 && Y >= 0 && X < w && Y < h && valid[Y * w + X]) { near = true; break; }
    }
    if (near) front.push(y * w + x);
  }
  return front;
}

/** Marks a pass's `filled` texels covered and returns the next pass's: the empty texels beside them. */
function nextFront(w: number, h: number, valid: Uint8Array, filled: readonly number[]): number[] {
  for (let f = 0; f < filled.length; f++) valid[filled[f]!] = 1;
  const front: number[] = [];
  for (let f = 0; f < filled.length; f++) {
    const i = filled[f]!, x = i % w, y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const X = x + dx, Y = y + dy, j = Y * w + X;
      // 2: queued for this pass (cleared below), so a texel beside several filled ones is listed once.
      if (X < 0 || Y < 0 || X >= w || Y >= h || valid[j]) continue;
      valid[j] = 2;
      front.push(j);
    }
  }
  for (let f = 0; f < front.length; f++) valid[front[f]!] = 0;
  return front;
}

/**
 * `dilate`'s passes over a w × h grid (`valid` 1 where covered, and set where filled): in each, the texels it fills
 * and the filled ones around each it takes the mean of. They depend on coverage alone, so the coarse bounce's fill
 * runs them on the GPU (kernels.ts `fill`) as `dilate` runs them here.
 */
export function fillPasses(w: number, h: number, valid: Uint8Array): { target: number; sources: number[] }[][] {
  const passes: { target: number; sources: number[] }[][] = [];
  let front = fillFront(w, h, valid);
  while (front.length) {
    const pass: { target: number; sources: number[] }[] = [];
    for (let f = 0; f < front.length; f++) {
      const i = front[f]!, x = i % w, y = (i - x) / w;
      const sources: number[] = [];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy;
        if (X < 0 || Y < 0 || X >= w || Y >= h || !valid[Y * w + X]) continue;
        sources.push(Y * w + X);
      }
      if (sources.length) pass.push({ target: i, sources });
    }
    if (!pass.length) break;
    passes.push(pass);
    // In grid order, as the GPU's fill words have always run.
    front = nextFront(w, h, valid, pass.map(({ target }) => target)).sort((a, b) => a - b);
  }
  return passes;
}
