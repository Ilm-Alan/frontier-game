// Bevel edges: where a chamfered part turns its corner, the strip a painter catches with a light crest. Found on the
// creased mesh (faces split at hard edges): each coplanar facet a narrow strip whose two long sides meet much wider
// facets at a chamfer's angle. Finish recipes paint the crest there (src/engine/paint.ts, the vertex's edge share).
import type { MeshDataBase } from "./types";

/**
 * A chamfer facet is at most `width` m across, at least `long` × as long as wide, and turns between `turn` degrees from
 * each of its two widest neighbours, which are each at least `wider` × its width across.
 */
export const EDGE = { width: 0.06, long: 2, turn: [20, 70], wider: 1.5 } as const;

/** Positions welded at 0.1 mm (a creased mesh splits its vertices at hard edges; the facets still meet there). */
const weldKey = (p: ArrayLike<number>, v: number) => `${Math.round(p[v * 3]! * 1e4)},${Math.round(p[v * 3 + 1]! * 1e4)},${Math.round(p[v * 3 + 2]! * 1e4)}`;

/** Each vertex's edge share: 1 on a chamfer facet (EDGE), 0 elsewhere. The mesh must be creased (not smooth). */
export function bevelEdges(mesh: MeshDataBase): Float32Array {
  const { positions: p, indices } = mesh, triangles = indices.length / 3, vertices = p.length / 3;
  const out = new Float32Array(vertices);
  if (!triangles) return out;
  // Face normals and welded corners.
  const welded = new Map<string, number>(), point = new Int32Array(vertices);
  for (let v = 0; v < vertices; v++) {
    const key = weldKey(p, v);
    let id = welded.get(key);
    if (id === undefined) welded.set(key, id = welded.size);
    point[v] = id;
  }
  const normal = new Float64Array(triangles * 3);
  for (let t = 0; t < triangles; t++) {
    const a = indices[t * 3]! * 3, b = indices[t * 3 + 1]! * 3, c = indices[t * 3 + 2]! * 3;
    const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!;
    const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, length = Math.hypot(nx, ny, nz);
    if (length > 0) normal.set([nx / length, ny / length, nz / length], t * 3);
  }
  const dot = (s: number, t: number) => normal[s * 3]! * normal[t * 3]! + normal[s * 3 + 1]! * normal[t * 3 + 1]! + normal[s * 3 + 2]! * normal[t * 3 + 2]!;
  // Triangles across each welded edge (and its length); coplanar neighbours join one facet.
  const edgeTriangles = new Map<number, number[]>(), edgeLengths = new Map<number, number>();
  const edgeKey = (a: number, b: number) => (a < b ? a * 0x4000000 + b : b * 0x4000000 + a);
  for (let t = 0; t < triangles; t++)
    for (let k = 0; k < 3; k++) {
      const va = indices[t * 3 + k]!, vb = indices[t * 3 + ((k + 1) % 3)]!;
      const key = edgeKey(point[va]!, point[vb]!);
      const list = edgeTriangles.get(key);
      if (list) list.push(t);
      else {
        edgeTriangles.set(key, [t]);
        edgeLengths.set(key, Math.hypot(p[va * 3]! - p[vb * 3]!, p[va * 3 + 1]! - p[vb * 3 + 1]!, p[va * 3 + 2]! - p[vb * 3 + 2]!));
      }
    }
  const parent = Int32Array.from({ length: triangles }, (_, t) => t);
  const find = (t: number): number => { while (parent[t] !== t) t = parent[t] = parent[parent[t]!]!; return t; };
  for (const list of edgeTriangles.values())
    for (let i = 1; i < list.length; i++) if (dot(list[0]!, list[i]!) > 0.9995) parent[find(list[i]!)] = find(list[0]!);
  // Each facet's extent along its major and minor in-plane axes (the principal axes of its corners).
  const members = new Map<number, number[]>();
  for (let t = 0; t < triangles; t++) {
    const f = find(t), list = members.get(f);
    if (list) list.push(t); else members.set(f, [t]);
  }
  const extent = new Map<number, { width: number; length: number }>();
  for (const [f, list] of members) {
    const n = [normal[f * 3]!, normal[f * 3 + 1]!, normal[f * 3 + 2]!];
    const helper = Math.abs(n[0]!) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e1 = normalised(cross(n, helper)), e2 = cross(n, e1);
    // Each welded corner once: a diagonal shared by two triangles would tilt the axes.
    const corners = [...new Map(list.flatMap(t => [0, 1, 2].map(k => [point[indices[t * 3 + k]!]!, indices[t * 3 + k]!] as const))).values()];
    const xy = corners.map(v => [p[v * 3]! * e1[0]! + p[v * 3 + 1]! * e1[1]! + p[v * 3 + 2]! * e1[2]!, p[v * 3]! * e2[0]! + p[v * 3 + 1]! * e2[1]! + p[v * 3 + 2]! * e2[2]!]);
    const mx = xy.reduce((s, q) => s + q[0]!, 0) / xy.length, my = xy.reduce((s, q) => s + q[1]!, 0) / xy.length;
    let sxx = 0, sxy = 0, syy = 0;
    for (const [x, y] of xy) { sxx += (x! - mx) ** 2; sxy += (x! - mx) * (y! - my); syy += (y! - my) ** 2; }
    const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy), major = [Math.cos(angle), Math.sin(angle)], minor = [-major[1]!, major[0]!];
    const span = (axis: number[]) => {
      let lo = Infinity, hi = -Infinity;
      for (const [x, y] of xy) { const s = x! * axis[0]! + y! * axis[1]!; lo = Math.min(lo, s); hi = Math.max(hi, s); }
      return hi - lo;
    };
    extent.set(f, { width: span(minor), length: span(major) });
  }
  // A narrow strip whose two neighbours across the most shared length are wider and turned a chamfer's angle.
  const shared = new Map<number, Map<number, number>>();
  for (const [key, list] of edgeTriangles) {
    if (list.length !== 2) continue;
    const [s, t] = [find(list[0]!), find(list[1]!)];
    if (s === t) continue;
    const length = edgeLengths.get(key)!;
    for (const [from, to] of [[s, t], [t, s]] as const) {
      const neighbours = shared.get(from) ?? new Map<number, number>();
      neighbours.set(to, (neighbours.get(to) ?? 0) + length);
      shared.set(from, neighbours);
    }
  }
  const [low, high] = EDGE.turn.map(degrees => Math.cos((degrees * Math.PI) / 180));
  for (const [f, list] of members) {
    const { width, length } = extent.get(f)!;
    if (!(width <= EDGE.width && length >= EDGE.long * width)) continue;
    const sides = [...(shared.get(f) ?? new Map<number, number>())].sort((x, y) => y[1] - x[1]).slice(0, 2);
    if (sides.length < 2) continue;
    const chamfer = sides.every(([g]) => {
      const c = dot(f, g);
      return c <= low! && c >= high! && extent.get(g)!.width >= EDGE.wider * width;
    });
    if (!chamfer) continue;
    for (const t of list) for (let k = 0; k < 3; k++) out[indices[t * 3 + k]!] = 1;
  }
  return out;
}

function cross(a: readonly number[], b: readonly number[]): number[] {
  return [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
}
function normalised(a: number[]): number[] {
  const length = Math.hypot(a[0]!, a[1]!, a[2]!);
  return a.map(c => c / length);
}
