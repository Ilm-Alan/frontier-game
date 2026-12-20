// Coplanar overlaps: faces of two distinct bodies lying in one plane (within a tolerance), facing the same way and
// sharing area that can be seen. The depth buffer can't order them, so they shimmer as the camera moves (z-fighting);
// a depth bias only moves the fight. Faces back to back (facing opposite ways) are two solids touching, and a shared
// patch with a closed body just in front of it (two pieces' feet on the deck, two ends buried in a third piece), or
// with space in front that the caller knows no eye reaches (`hidden`: a face turned into a room's wall), is hidden;
// neither counts.
import type { AssetDocument, MeshData } from "./mesh";
import type { Vec3 } from "./types";

/** A named mesh: one piece of an asset; `closed` when it bounds a solid, which hides what lies inside it. */
export interface Body { name: string; mesh: MeshData; closed?: boolean }
/** Two bodies' faces in one plane: their summed shared area (m²), a point in it and the way it faces. */
export interface Overlap { a: string; b: string; area: number; at: Vec3; normal: Vec3 }
/** What `coplanarOverlaps` reads besides the bodies. */
export interface CoplanarOptions {
  /** How far apart two faces may lie and still be one plane, m. */
  tolerance?: number;
  /** The least shared area reported, m². */
  least?: number;
  /**
   * Whether `p`, a hair in front of a shared patch facing `n`, lies where no eye reaches though no body closes round
   * it (inside a wall the caller knows of, under a deck). A patch hidden at its middle and near every corner doesn't count.
   */
  hidden?(p: Vec3, n: Vec3): boolean;
}

type P = [number, number];
/** A triangle in its plane: unit normal, offset, its corners counter-clockwise in the projection dropping `axis`. */
interface Face { body: number; n: Vec3; d: number; axis: 0 | 1 | 2; pts: P[]; lo: P; hi: P }

const cross2 = (o: P, a: P, b: P) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const area2 = (poly: readonly P[]) => poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;

/** The polygon two counter-clockwise convex polygons share (Sutherland–Hodgman). */
function shared(subject: readonly P[], clip: readonly P[]): P[] {
  let out: P[] = [...subject];
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i]!, b = clip[(i + 1) % clip.length]!, input = out;
    out = [];
    for (let k = 0; k < input.length; k++) {
      const p = input[k]!, q = input[(k + 1) % input.length]!, sp = cross2(a, b, p), sq = cross2(a, b, q);
      if (sp >= 0) out.push(p);
      if ((sp >= 0) !== (sq >= 0)) { const t = sp / (sp - sq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    }
  }
  return out;
}

/** A ray direction off every axis and diagonal, so parity rays never graze the kit's edges. */
const RAY: Vec3 = [0.5426, 0.6191, 0.5677];

/** Whether `p` lies inside the closed `mesh` (bounded by `lo`–`hi`): an odd count of its faces along a ray. */
export function inside(mesh: MeshData, lo: Vec3, hi: Vec3, p: Vec3): boolean {
  if (p[0] < lo[0] || p[1] < lo[1] || p[2] < lo[2] || p[0] > hi[0] || p[1] > hi[1] || p[2] > hi[2]) return false;
  const { positions: q, indices } = mesh, [dx, dy, dz] = RAY;
  let hits = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]! * 3, b = indices[t + 1]! * 3, c = indices[t + 2]! * 3;
    const e1x = q[b]! - q[a]!, e1y = q[b + 1]! - q[a + 1]!, e1z = q[b + 2]! - q[a + 2]!;
    const e2x = q[c]! - q[a]!, e2y = q[c + 1]! - q[a + 1]!, e2z = q[c + 2]! - q[a + 2]!;
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) continue;
    const sx = p[0] - q[a]!, sy = p[1] - q[a + 1]!, sz = p[2] - q[a + 2]!, u = (sx * px + sy * py + sz * pz) / det;
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = (dx * qx + dy * qy + dz * qz) / det;
    if (v < 0 || u + v > 1) continue;
    if ((e2x * qx + e2y * qy + e2z * qz) / det > 0) hits++;
  }
  return hits % 2 === 1;
}

/**
 * Every pair of distinct bodies with same-facing faces within `tolerance` m of one plane (normals within about half a
 * degree) sharing more than `least` m² of area open in front, each pair and plane once. The tolerance is the plane's
 * own noise, not the depth buffer's reach: the view's reversed-Z float depth (src/engine/math.ts) tells apart faces
 * a hundredth of a millimetre apart at ten metres, so what fights is one plane drawn twice.
 */
export function coplanarOverlaps(bodies: readonly Body[], { tolerance = 1e-4, least = 1e-6, hidden }: CoplanarOptions = {}): Overlap[] {
  const buckets = new Map<string, Face[]>();
  const bounds = bodies.map(({ mesh: { positions: p } }) => {
    const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < p.length; v += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, p[v + k]!); hi[k] = Math.max(hi[k]!, p[v + k]!); }
    return [lo, hi] as const;
  });
  bodies.forEach(({ mesh: { positions: p, indices } }, body) => {
    const at = (v: number): Vec3 => [p[v * 3]!, p[v * 3 + 1]!, p[v * 3 + 2]!];
    for (let t = 0; t < indices.length; t += 3) {
      const a = at(indices[t]!), b = at(indices[t + 1]!), c = at(indices[t + 2]!);
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const x = u[1]! * v[2]! - u[2]! * v[1]!, y = u[2]! * v[0]! - u[0]! * v[2]!, z = u[0]! * v[1]! - u[1]! * v[0]!, len = Math.hypot(x, y, z);
      if (len < 2e-8) continue;
      const n: Vec3 = [x / len, y / len, z / len], d = n[0] * a[0] + n[1] * a[1] + n[2] * a[2];
      const axis = Math.abs(n[0]) > Math.abs(n[1]) ? (Math.abs(n[0]) > Math.abs(n[2]) ? 0 : 2) : Math.abs(n[1]) > Math.abs(n[2]) ? 1 : 2;
      const flat = ([px, py, pz]: Vec3): P => axis === 0 ? [py, pz] : axis === 1 ? [pz, px] : [px, py];
      const pts = [flat(a), flat(b), flat(c)];
      if (area2(pts) < 0) pts.reverse();
      const lo: P = [Math.min(...pts.map(q => q[0])), Math.min(...pts.map(q => q[1]))], hi: P = [Math.max(...pts.map(q => q[0])), Math.max(...pts.map(q => q[1]))];
      const key = `${Math.round(n[0] * 100)},${Math.round(n[1] * 100)},${Math.round(n[2] * 100)}|${Math.floor(d / tolerance)}`;
      const list = buckets.get(key), face: Face = { body, n, d, axis, pts, lo, hi };
      if (list) list.push(face); else buckets.set(key, [face]);
    }
  });
  /** The point of the projection `q` on the plane `n`·p = `d`. */
  const lift = ([s, t]: P, axis: 0 | 1 | 2, n: Vec3, d: number): Vec3 =>
    axis === 0 ? [(d - n[1] * s - n[2] * t) / n[0], s, t] : axis === 1 ? [t, (d - n[2] * s - n[0] * t) / n[1], s] : [s, t, (d - n[0] * s - n[1] * t) / n[2]];
  // The closed bodies by the 1 m cells their bounds touch, for the test of what lies in front of a shared patch.
  const cells = new Map<string, number[]>();
  bodies.forEach(({ closed }, k) => {
    if (!closed) return;
    const [lo, hi] = bounds[k]!;
    for (let x = Math.floor(lo[0]); x <= Math.floor(hi[0]); x++)
      for (let y = Math.floor(lo[1]); y <= Math.floor(hi[1]); y++)
        for (let z = Math.floor(lo[2]); z <= Math.floor(hi[2]); z++) {
          const key = `${x},${y},${z}`, list = cells.get(key);
          if (list) list.push(k); else cells.set(key, [k]);
        }
  });
  // Small bodies first: a patch is usually hidden by a small piece pressed on it, and a big shell costs the most to test.
  for (const list of cells.values()) list.sort((a, b) => bodies[a]!.mesh.indices.length - bodies[b]!.mesh.indices.length);
  /** Whether the space a hair in front of `p` (along `n`) is open: not hidden, and inside no closed body. */
  const open = (p: Vec3, n: Vec3) => {
    const q: Vec3 = [p[0] + n[0] * 5e-4, p[1] + n[1] * 5e-4, p[2] + n[2] * 5e-4];
    if (hidden?.(q, n)) return false;
    const near = cells.get(`${Math.floor(q[0])},${Math.floor(q[1])},${Math.floor(q[2])}`) ?? [];
    return !near.some(k => inside(bodies[k]!.mesh, bounds[k]![0], bounds[k]![1], q));
  };
  const found = new Map<string, Overlap>();
  const compare = (f: Face, g: Face) => {
    if (f.body === g.body || f.axis !== g.axis || Math.abs(f.d - g.d) > tolerance) return;
    if (f.n[0] * g.n[0] + f.n[1] * g.n[1] + f.n[2] * g.n[2] < 0.99996) return;
    if (f.hi[0] <= g.lo[0] || g.hi[0] <= f.lo[0] || f.hi[1] <= g.lo[1] || g.hi[1] <= f.lo[1]) return;
    const poly = shared(f.pts, g.pts), area = poly.length < 3 ? 0 : Math.abs(area2(poly));
    if (area <= 1e-9) return;
    // Seen if open in front at its middle or near any corner.
    const mid: P = [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];
    const front = Math.max(f.d, g.d), samples = [mid, ...poly.map(([s, t]): P => [mid[0] + 0.8 * (s - mid[0]), mid[1] + 0.8 * (t - mid[1])])];
    const seen = samples.map(s => lift(s, f.axis, f.n, front)).find(p => open(p, f.n));
    if (!seen) return;
    const [i, j] = f.body < g.body ? [f.body, g.body] : [g.body, f.body];
    const key = `${i}|${j}|${f.n.map(c => Math.round(c * 100)).join(",")}|${Math.round(f.d / tolerance)}`;
    const overlap = found.get(key);
    if (overlap) overlap.area += area;
    else found.set(key, { a: bodies[i]!.name, b: bodies[j]!.name, area, at: seen, normal: f.n });
  };
  for (const [key, faces] of buckets) {
    const [n, k] = key.split("|") as [string, string];
    const next = buckets.get(`${n}|${Number(k) + 1}`) ?? [];
    // Swept along the projection's first axis: only faces whose spans meet are compared.
    const all = [...faces.map(f => [f, false] as const), ...next.map(f => [f, true] as const)].sort((p, q) => p[0].lo[0] - q[0].lo[0]);
    for (let s = 0; s < all.length; s++) {
      const [f, fromNext] = all[s]!;
      for (let t = s + 1; t < all.length && all[t]![0].lo[0] < f.hi[0]; t++) if (!(fromNext && all[t]![1])) compare(f, all[t]![0]);
    }
  }
  return [...found.values()].filter(o => o.area > least);
}

/**
 * Each triangle's piece of `mesh`, numbered from 0, and each vertex's welded point: triangles meeting at a corner
 * (welded by position, however the faces were split for their normals) are one piece, so a drawn block, a crate or a
 * housing is one.
 */
export function meshPieces(mesh: MeshData): { of: Int32Array; count: number; weld: Int32Array } {
  const P = mesh.positions, I = mesh.indices, ids = new Map<string, number>(), weld = new Int32Array(P.length / 3);
  for (let v = 0; v < weld.length; v++) {
    const key = `${P[v * 3]},${P[v * 3 + 1]},${P[v * 3 + 2]}`;
    let id = ids.get(key);
    if (id === undefined) ids.set(key, id = ids.size);
    weld[v] = id;
  }
  const parent = Int32Array.from({ length: ids.size }, (_, i) => i);
  const root = (a: number): number => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]!]!;
    return a;
  };
  for (let t = 0; t < I.length; t += 3) {
    const c = root(weld[I[t + 2]!]!);
    parent[root(weld[I[t]!]!)] = c;
    parent[root(weld[I[t + 1]!]!)] = c;
  }
  const numbers = new Map<number, number>(), of = new Int32Array(I.length / 3);
  for (let t = 0; t < of.length; t++) {
    const r = root(weld[I[t * 3]!]!);
    let n = numbers.get(r);
    if (n === undefined) numbers.set(r, n = numbers.size);
    of[t] = n;
  }
  return { of, count: numbers.size, weld };
}

/**
 * Each piece of `mesh` (meshPieces) as a body named `name`: the solids a part was concatenated from. A piece is closed
 * when each of its edges bounds two of its faces.
 */
export function pieceBodies(name: string, mesh: MeshData): Body[] {
  const { of, count, weld } = meshPieces(mesh), P = mesh.positions, I = mesh.indices;
  const edge = (t: number, e: number) => {
    const a = weld[I[t * 3 + e]!]!, b = weld[I[t * 3 + ((e + 1) % 3)]!]!;
    return a === b ? -1 : a < b ? a * 2 ** 26 + b : b * 2 ** 26 + a;
  };
  const uses = new Map<number, number>();
  for (let t = 0; t < of.length; t++) for (let e = 0; e < 3; e++) { const key = edge(t, e); if (key >= 0) uses.set(key, (uses.get(key) ?? 0) + 1); }
  const open = new Uint8Array(count), at = new Int32Array(P.length / 3).fill(-1);
  const positions: number[][] = Array.from({ length: count }, () => []), indices: number[][] = Array.from({ length: count }, () => []);
  for (let t = 0; t < of.length; t++) {
    const k = of[t]!, points = positions[k]!;
    for (let e = 0; e < 3; e++) {
      const key = edge(t, e), v = I[t * 3 + e]!;
      if (key >= 0 && uses.get(key) !== 2) open[k] = 1;
      if (at[v]! < 0) { at[v] = points.length / 3; points.push(P[v * 3]!, P[v * 3 + 1]!, P[v * 3 + 2]!); }
      indices[k]!.push(at[v]!);
    }
  }
  return positions.map((points, k) => ({
    name, mesh: { positions: new Float32Array(points), normals: new Float32Array(points.length), indices: new Uint32Array(indices[k]!) }, closed: !open[k],
  }));
}

/**
 * Throws, listing every one, where solids of two different parts of one of `docs`' roots (pieceBodies of each) draw one
 * plane: the check for a model drawn alone wherever it is placed (a field's piece, a wreck, a landmark), whose parts
 * nothing else hides. Two solids of one part share its paint, so their shared plane shades alike and shows no fight.
 */
export function checkRootPlanes(what: string, docs: readonly AssetDocument[]): void {
  const fights = docs.flatMap(({ root, parts }) => coplanarOverlaps(parts.flatMap(({ name, mesh }) => pieceBodies(name, mesh)))
    .filter(({ a, b }) => a !== b)
    .map(({ a, b, area, at, normal }) => `${root} ${a} | ${b}: ${area.toExponential(2)} at ${at.map(c => c.toFixed(3)).join(", ")} facing ${normal.map(c => c.toFixed(2)).join(", ")}`));
  if (fights.length) throw new Error(`${what}: faces in one plane (z-fighting):\n  ${fights.join("\n  ")}`);
}
