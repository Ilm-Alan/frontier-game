// The bake's charts (bake-format.ts): each room's lit triangles grouped into planes, each plane given two axes and a
// grid of texels in the light atlas.
import { KIND, type Scene } from "./scene";

/** Neighbouring triangles join a chart when they face within this of its first one and lie this near its plane. */
const JOIN = { cos: Math.cos((8 * Math.PI) / 180), plane: 0.01 } as const;
/** Positions closer than this (m) are the same vertex for finding neighbours. */
const WELD = 1e-3;
/** Texels around every rectangle: bilinear filtering at a chart's edge reads one texel past it. */
export const PAD = 1;

export interface Chart {
  /** The scene triangles it holds. */
  triangles: number[];
  /** Unit normal (the winding's), the in-plane axes, and the plane: P·n = d. */
  n: [number, number, number];
  u: [number, number, number];
  v: [number, number, number];
  d: number;
  /** Its extent along u and v (m). */
  min: [number, number];
  max: [number, number];
  room: number;
  area: number;
}

/**
 * A chart's grid in an atlas: its texel size along each axis (m), where its first texel lies in chart coordinates, its
 * size and its place. An axis the chart spans less than a texel of is one texel across, no padding.
 */
export interface Grid {
  texel: [number, number];
  /** Chart coordinates (m) of the grid's corner (the first padding texel's corner). */
  origin: [number, number];
  width: number;
  height: number;
  /** Where the grid's corner lies in the atlas (texels). */
  x: number;
  y: number;
}

/** Groups each room's lit triangles into charts. Returns the charts and each scene triangle's chart (−1 for none). */
export function buildCharts(scene: Scene): { charts: Chart[]; chartOf: Int32Array } {
  const count = scene.kind.length;
  const chartOf = new Int32Array(count).fill(-1);
  // Each surface corner's welded vertex (corners at the same rounded position share one), then edges keyed by their
  // two vertices: the triangles that share them, in triangle order.
  // Open addressing over the rounded positions: `slots` holds a vertex's id + 1, `at` its rounded position.
  const corner = new Int32Array(count * 3), slots = new Uint32Array(2 ** Math.ceil(Math.log2(Math.max(16, count * 6)))), mask = slots.length - 1;
  const at = new Int32Array(count * 9);
  let V = 0;
  for (let t = 0; t < count; t++) {
    if (scene.kind[t] !== KIND.surface) continue;
    for (let k = 0; k < 3; k++) {
      const c = t * 9 + k * 3;
      const x = Math.round(scene.corners[c]! / WELD), y = Math.round(scene.corners[c + 1]! / WELD), z = Math.round(scene.corners[c + 2]! / WELD);
      let h = (Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca6b) ^ Math.imul(z, 0xc2b2ae35)) >>> 0;
      h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
      let slot = h & mask, id = -1;
      for (; slots[slot]; slot = (slot + 1) & mask) {
        const v = slots[slot]! - 1;
        if (at[v * 3] === x && at[v * 3 + 1] === y && at[v * 3 + 2] === z) { id = v; break; }
      }
      if (id < 0) { id = V++; slots[slot] = id + 1; at[id * 3] = x; at[id * 3 + 1] = y; at[id * 3 + 2] = z; }
      corner[t * 3 + k] = id;
    }
  }
  const keys = [0, 0, 0];
  const edgeKeys = (t: number): number[] => {
    for (let k = 0; k < 3; k++) {
      const a = corner[t * 3 + k]!, b = corner[t * 3 + (k + 1) % 3]!;
      keys[k] = a < b ? a * V + b : b * V + a;
    }
    return keys;
  };
  const edges = new Map<number, number[]>();
  for (let t = 0; t < count; t++) {
    if (scene.kind[t] !== KIND.surface) continue;
    for (const key of edgeKeys(t)) {
      const list = edges.get(key);
      if (list) list.push(t);
      else edges.set(key, [t]);
    }
  }
  const charts: Chart[] = [];
  const N = scene.normals, C = scene.corners;
  for (let seed = 0; seed < count; seed++) {
    if (scene.kind[seed] !== KIND.surface || chartOf[seed]! >= 0) continue;
    const id = charts.length;
    const n: [number, number, number] = [N[seed * 3]!, N[seed * 3 + 1]!, N[seed * 3 + 2]!];
    const d = n[0] * C[seed * 9]! + n[1] * C[seed * 9 + 1]! + n[2] * C[seed * 9 + 2]!;
    const triangles = [seed];
    chartOf[seed] = id;
    for (let i = 0; i < triangles.length; i++) {
      for (const key of edgeKeys(triangles[i]!)) {
        for (const other of edges.get(key)!) {
          if (chartOf[other]! >= 0 || scene.room[other] !== scene.room[seed]) continue;
          if (n[0] * N[other * 3]! + n[1] * N[other * 3 + 1]! + n[2] * N[other * 3 + 2]! < JOIN.cos) continue;
          let flat = true;
          for (let k = 0; k < 3 && flat; k++) {
            const c = other * 9 + k * 3;
            flat = Math.abs(n[0] * C[c]! + n[1] * C[c + 1]! + n[2] * C[c + 2]! - d) < JOIN.plane;
          }
          if (!flat) continue;
          chartOf[other] = id;
          triangles.push(other);
        }
      }
    }
    charts.push(frame(scene, triangles, n));
  }
  return { charts, chartOf };
}

/**
 * A chart's plane and axes: the normal its triangles' areas weigh to, and u along the side of the smallest rectangle
 * that holds its outline (rotating calipers over its convex hull), so a diagonal strip costs no more than a straight one.
 */
function frame(scene: Scene, triangles: number[], seed: [number, number, number]): Chart {
  const C = scene.corners, N = scene.normals;
  let nx = 0, ny = 0, nz = 0, area = 0;
  for (const t of triangles) {
    const c = t * 9;
    const e1x = C[c + 3]! - C[c]!, e1y = C[c + 4]! - C[c + 1]!, e1z = C[c + 5]! - C[c + 2]!;
    const e2x = C[c + 6]! - C[c]!, e2y = C[c + 7]! - C[c + 1]!, e2z = C[c + 8]! - C[c + 2]!;
    const a = Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x) / 2;
    area += a;
    nx += N[t * 3]! * a; ny += N[t * 3 + 1]! * a; nz += N[t * 3 + 2]! * a;
  }
  let l = Math.hypot(nx, ny, nz);
  const n: [number, number, number] = l > 1e-12 ? [nx / l, ny / l, nz / l] : seed;
  // A provisional basis across the normal, the outline's convex hull in it, then the hull edge whose rectangle is least.
  const a: [number, number, number] = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  let ax = a[1] * n[2] - a[2] * n[1], ay = a[2] * n[0] - a[0] * n[2], az = a[0] * n[1] - a[1] * n[0];
  l = Math.hypot(ax, ay, az);
  ax /= l; ay /= l; az /= l;
  const bx = n[1] * az - n[2] * ay, by = n[2] * ax - n[0] * az, bz = n[0] * ay - n[1] * ax;
  const flat: [number, number][] = [];
  let d = 0;
  for (const t of triangles) for (let k = 0; k < 3; k++) {
    const c = t * 9 + k * 3;
    flat.push([C[c]! * ax + C[c + 1]! * ay + C[c + 2]! * az, C[c]! * bx + C[c + 1]! * by + C[c + 2]! * bz]);
    d += C[c]! * n[0] + C[c + 1]! * n[1] + C[c + 2]! * n[2];
  }
  const hull = convexHull(flat);
  let best = Infinity, cos = 1, sin = 0;
  for (let i = 0; i < hull.length; i++) {
    const p = hull[i]!, q = hull[(i + 1) % hull.length]!;
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (length < 1e-9) continue;
    const ec = (q[0] - p[0]) / length, es = (q[1] - p[1]) / length;
    let s0 = Infinity, s1 = -Infinity, r0 = Infinity, r1 = -Infinity;
    for (const [x, y] of hull) {
      const s = x * ec + y * es, r = -x * es + y * ec;
      s0 = Math.min(s0, s); s1 = Math.max(s1, s); r0 = Math.min(r0, r); r1 = Math.max(r1, r);
    }
    const rect = (s1 - s0) * (r1 - r0);
    if (rect < best - 1e-9) { best = rect; cos = ec; sin = es; }
  }
  let u: [number, number, number] = [ax * cos + bx * sin, ay * cos + by * sin, az * cos + bz * sin];
  let v: [number, number, number] = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const extent = (axis: readonly number[]) => {
    let lo = Infinity, hi = -Infinity;
    for (const t of triangles) for (let k = 0; k < 3; k++) {
      const c = t * 9 + k * 3;
      const s = C[c]! * axis[0]! + C[c + 1]! * axis[1]! + C[c + 2]! * axis[2]!;
      lo = Math.min(lo, s); hi = Math.max(hi, s);
    }
    return [lo, hi] as const;
  };
  let [s0, s1] = extent(u), [r0, r1] = extent(v);
  if (r1 - r0 > s1 - s0) {
    // u along the longer side, so a strip lies along the atlas's rows.
    [u, v] = [v, [-u[0], -u[1], -u[2]]];
    [s0, s1, r0, r1] = [r0, r1, -s1, -s0];
  }
  return { triangles, n, u, v, d: d / (triangles.length * 3), min: [s0, r0], max: [s1, r1], room: scene.room[triangles[0]!]!, area };
}

/** Andrew's monotone chain: the convex hull of 2D points, counter-clockwise. */
function convexHull(points: [number, number][]): [number, number][] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length < 3) return sorted;
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [], upper: [number, number][] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/**
 * A grid of texels `texel` metres over the extent min–max, with `pad` texels around it along each axis it spans more
 * than a texel of; along one it spans less, one texel the extent's width.
 */
export function grid(min: readonly [number, number], max: readonly [number, number], texel: number, pad = PAD): Grid {
  const axis = (k: 0 | 1) => {
    const extent = max[k] - min[k];
    if (extent < texel) return { size: 1, texel: Math.max(extent, 1e-4), origin: min[k] };
    const inner = Math.ceil(extent / texel - 1e-6);
    // The extent centred in the grid's inner texels.
    return { size: inner + 2 * pad, texel, origin: (min[k] + max[k]) / 2 - (inner / 2 + pad) * texel };
  };
  const u = axis(0), v = axis(1);
  return { texel: [u.texel, v.texel], origin: [u.origin, v.origin], width: u.size, height: v.size, x: 0, y: 0 };
}

/**
 * Packs the grids into an atlas `width` texels wide, tallest first along shelves; sets each grid's place and returns
 * the atlas's height.
 */
export function pack(grids: readonly Grid[], width: number): number {
  const order = grids.map((_, i) => i).sort((a, b) => grids[b]!.height - grids[a]!.height || grids[b]!.width - grids[a]!.width);
  let x = 0, y = 0, shelf = 0;
  for (const i of order) {
    const g = grids[i]!;
    if (g.width > width) throw new Error(`bake: a chart ${g.width} texels wide overflows the ${width} atlas`);
    if (x + g.width > width) { y += shelf; x = 0; shelf = 0; }
    g.x = x; g.y = y;
    x += g.width;
    shelf = Math.max(shelf, g.height);
  }
  return y + shelf;
}
