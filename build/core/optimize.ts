// A document's parts made as small as their drawing allows, before writePack: merged and creased exactly as writePack
// would (so the normals it writes are the ones simplified against), every vertex it would write twice welded into one,
// the faces another opaque solid of the document buries dropped, and the surfaces simplified only where no surface
// moves more than TOLERANCE and the normals, UVs and detail coordinates stay within NORMAL_TOLERANCE, UV_TOLERANCE and
// DETAIL_TOLERANCE (meshoptimizer's error metric). Surfaces of different paints that meet are simplified together, so
// where they meet stays one edge on both sides (no cracks), and open edges never move. Emissive parts are welded only:
// their lights are fitted to their triangles. Instanced and skinned parts pass through welded.
import { MeshoptSimplifier } from "meshoptimizer";
import { buildBvh } from "../../src/engine/bvh";
import { creaseNormals, isSkinned, merge, type MeshData, type Part } from "./mesh";
import type { Vec3 } from "./types";

await MeshoptSimplifier.ready;

/** How far a simplified surface may stray from the drawn one (metres): a fifth of a pixel at 0.5 m on a 1080p view. */
const TOLERANCE = 1e-4;
/** How far a simplified surface's interpolated normal may turn from the drawn one (radians, about a tenth of a degree). */
const NORMAL_TOLERANCE = 0.002;
/** How far a UV may move (a quarter of a texel on a 1024 sheet). */
const UV_TOLERANCE = 1 / 4096;
/** How far a detail coordinate may move (tiles): a quarter of a texel on a 1024 detail sheet, the pack's own step. */
const DETAIL_TOLERANCE = 1 / 4096;

/** Equal drawing attributes welded bit for bit; `actor` also preserves skin, vertex paint and occlusion. */
export function weld(mesh: MeshData, actor = false): MeshData {
  if (isSkinned(mesh) && !actor) return mesh;
  const count = mesh.positions.length / 3;
  const bits = new Uint32Array(new Float32Array(mesh.positions).buffer), normalBits = new Uint32Array(new Float32Array(mesh.normals).buffer);
  const uvBits = mesh.uvs ? new Uint32Array(new Float32Array(mesh.uvs).buffer) : null;
  const detailBits = mesh.detail ? new Uint32Array(new Float32Array(mesh.detail).buffer) : null;
  const skin = actor && isSkinned(mesh) ? mesh : null;
  const weightBits = skin ? new Uint32Array(skin.weights.buffer, skin.weights.byteOffset, skin.weights.length) : null;
  const ids = new Map<string, number>(), remap = new Int32Array(count).fill(-1), source: number[] = [];
  const used = new Uint8Array(count);
  for (const v of mesh.indices) used[v] = 1;
  for (let v = 0; v < count; v++) {
    if (!used[v]) continue;
    const key = `${bits[v * 3]},${bits[v * 3 + 1]},${bits[v * 3 + 2]},${normalBits[v * 3]},${normalBits[v * 3 + 1]},${normalBits[v * 3 + 2]}`
      + (uvBits ? `,${uvBits[v * 2]},${uvBits[v * 2 + 1]}` : "") + (detailBits ? `,${detailBits[v * 2]},${detailBits[v * 2 + 1]}` : "")
      + (actor && mesh.paints ? `|p${mesh.paints[v]}` : "") + (actor && mesh.occlusion ? `|o${mesh.occlusion[v]}` : "")
      + (skin ? `|j${skin.joints.subarray(v * 4, v * 4 + 4)}|w${weightBits!.subarray(v * 4, v * 4 + 4)}` : "");
    let id = ids.get(key);
    if (id === undefined) { ids.set(key, id = source.length); source.push(v); }
    remap[v] = id;
  }
  return pick(mesh, source, Uint32Array.from(mesh.indices, v => remap[v]!), actor);
}

/** `mesh`'s vertices at `source`, under new `indices`. */
function pick(mesh: MeshData, source: readonly number[], indices: Uint32Array<ArrayBuffer>, actor = false): MeshData {
  const positions = new Float32Array(source.length * 3), normals = new Float32Array(source.length * 3);
  const uvs = mesh.uvs ? new Float32Array(source.length * 2) : undefined;
  const detail = mesh.detail ? new Float32Array(source.length * 2) : undefined;
  const paints = actor && mesh.paints ? new Uint32Array(source.length) : undefined;
  const occlusion = actor && mesh.occlusion ? new Uint32Array(source.length) : undefined;
  const skin = actor && isSkinned(mesh) ? mesh : null;
  const joints = skin ? new Uint16Array(source.length * 4) : undefined, weights = skin ? new Float32Array(source.length * 4) : undefined;
  source.forEach((v, i) => {
    positions.set(mesh.positions.subarray(v * 3, v * 3 + 3), i * 3);
    normals.set(mesh.normals.subarray(v * 3, v * 3 + 3), i * 3);
    uvs?.set(mesh.uvs!.subarray(v * 2, v * 2 + 2), i * 2);
    detail?.set(mesh.detail!.subarray(v * 2, v * 2 + 2), i * 2);
    if (paints) paints[i] = mesh.paints![v]!;
    if (occlusion) occlusion[i] = mesh.occlusion![v]!;
    if (skin) { joints!.set(skin.joints.subarray(v * 4, v * 4 + 4), i * 4); weights!.set(skin.weights.subarray(v * 4, v * 4 + 4), i * 4); }
  });
  return {
    positions, normals, indices, ...(uvs ? { uvs } : {}), ...(detail ? { detail } : {}),
    ...(paints ? { paints } : {}), ...(occlusion ? { occlusion } : {}), ...(joints ? { joints, weights: weights! } : {}),
  };
}

/**
 * Simplifies `meshes` as one surface (where two of them meet at the same points, a seam both sides keep), each
 * triangle kept on its own mesh; open edges are locked.
 */
function simplifyTogether(meshes: readonly MeshData[]): MeshData[] {
  let vertices = 0, indexCount = 0;
  for (const mesh of meshes) { vertices += mesh.positions.length / 3; indexCount += mesh.indices.length; }
  // A normal and a UV a vertex, and its detail coordinates where any mesh has them.
  const stride = meshes.some(mesh => mesh.detail) ? 7 : 5;
  const positions = new Float32Array(vertices * 3), attributes = new Float32Array(vertices * stride), owner = new Uint32Array(vertices);
  const indices = new Uint32Array(indexCount), starts: number[] = [];
  let v0 = 0, i0 = 0;
  meshes.forEach((mesh, m) => {
    const count = mesh.positions.length / 3;
    starts.push(v0);
    positions.set(mesh.positions, v0 * 3);
    // Detail coordinates from the mesh's least: the simplifier's float quadrics lose a linear attribute's exactness far
    // from 0 (at 8 tiles a plated box kept four times the triangles), and only differences within a mesh count.
    let du = Infinity, dv = Infinity;
    if (mesh.detail) for (let v = 0; v < count; v++) { du = Math.min(du, mesh.detail[v * 2]!); dv = Math.min(dv, mesh.detail[v * 2 + 1]!); }
    for (let v = 0; v < count; v++) {
      const o = (v0 + v) * stride;
      attributes.set(mesh.normals.subarray(v * 3, v * 3 + 3), o);
      if (mesh.uvs) attributes.set(mesh.uvs.subarray(v * 2, v * 2 + 2), o + 3);
      if (mesh.detail) { attributes[o + 5] = mesh.detail[v * 2]! - du; attributes[o + 6] = mesh.detail[v * 2 + 1]! - dv; }
      owner[v0 + v] = m;
    }
    for (let k = 0; k < mesh.indices.length; k++) indices[i0 + k] = mesh.indices[k]! + v0;
    v0 += count; i0 += mesh.indices.length;
  });
  const normalWeight = TOLERANCE / NORMAL_TOLERANCE, uvWeight = TOLERANCE / UV_TOLERANCE, detailWeight = TOLERANCE / DETAIL_TOLERANCE;
  const weights = [normalWeight, normalWeight, normalWeight, uvWeight, uvWeight, detailWeight, detailWeight].slice(0, stride);
  const [kept] = MeshoptSimplifier.simplifyWithAttributes(indices, positions, 3, attributes, stride, weights, null, 0, TOLERANCE, ["LockBorder", "ErrorAbsolute"]);
  const lists = meshes.map(() => [] as number[]);
  for (let t = 0; t < kept.length; t += 3) {
    const m = owner[kept[t]!]!;
    if (owner[kept[t + 1]!] !== m || owner[kept[t + 2]!] !== m) throw new Error("optimize: a simplified triangle spans two paints");
    lists[m]!.push(kept[t]! - starts[m]!, kept[t + 1]! - starts[m]!, kept[t + 2]! - starts[m]!);
  }
  return meshes.map((mesh, m) => weld({ ...mesh, indices: new Uint32Array(lists[m]!) }));
}

/** How far in front of a face its covering solid must reach for the face to count as buried (metres). */
const COVER = 2e-4;
/** Spacing of the points tested over a face (metres): an uncovered sliver of it narrower than this could go unseen. */
const COVER_STEP = 1e-3;
/** A ray direction no authored edge or face lies along. */
const RAY: Vec3 = (() => {
  const d = [0.5773, 0.6131, 0.5398], l = Math.hypot(...d);
  return [d[0]! / l, d[1]! / l, d[2]! / l];
})();

/** A closed piece of a drawn surface: its triangles' corners (9 floats each), their BVH (src/engine/bvh.ts), its bounds. */
interface Solid { corners: Float32Array; nodes: Float32Array; links: Uint32Array; order: Uint32Array; min: Vec3; max: Vec3 }

/**
 * Each mesh's triangles by connected piece (corners joined where they share a point), and the closed pieces (every
 * edge between two of its faces) of the meshes that `cover` as solids: `piece[m][t]` is triangle t's piece,
 * `solid[piece]` its solid or null.
 */
function solidsOf(meshes: readonly MeshData[], cover: readonly boolean[]): { piece: Int32Array[]; solid: (Solid | null)[] } {
  const solid: (Solid | null)[] = [];
  const piece = meshes.map((mesh, m) => {
    const count = mesh.positions.length / 3, tris = mesh.indices.length / 3;
    const bits = new Uint32Array(new Float32Array(mesh.positions).buffer), ids = new Map<string, number>(), point = new Int32Array(count);
    for (let v = 0; v < count; v++) {
      const key = `${bits[v * 3]},${bits[v * 3 + 1]},${bits[v * 3 + 2]}`;
      let id = ids.get(key);
      if (id === undefined) ids.set(key, id = ids.size);
      point[v] = id;
    }
    const parent = Int32Array.from({ length: ids.size }, (_, k) => k);
    const find = (k: number): number => { while (parent[k] !== k) k = parent[k] = parent[parent[k]!]!; return k; };
    const edges = new Map<number, number>();
    for (let t = 0; t < tris; t++)
      for (let k = 0; k < 3; k++) {
        const a = point[mesh.indices[t * 3 + k]!]!, b = point[mesh.indices[t * 3 + ((k + 1) % 3)]!]!;
        parent[find(a)] = find(b);
        const key = Math.min(a, b) * ids.size + Math.max(a, b);
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    const open = new Set<number>();
    for (const [key, uses] of edges) if (uses !== 2) open.add(find(Math.floor(key / ids.size)));
    const index = new Map<number, number>(), members = new Map<number, number[]>();
    const of = new Int32Array(tris);
    for (let t = 0; t < tris; t++) {
      const root = find(point[mesh.indices[t * 3]!]!);
      let id = index.get(root);
      if (id === undefined) { index.set(root, id = solid.length); solid.push(null); members.set(id, []); }
      of[t] = id;
      members.get(id)!.push(t);
    }
    if (cover[m]) for (const [root, id] of index) if (!open.has(root)) solid[id] = solidOf(mesh, members.get(id)!);
    return of;
  });
  return { piece, solid };
}

function solidOf(mesh: MeshData, tris: readonly number[]): Solid {
  const corners = new Float32Array(tris.length * 9);
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  tris.forEach((t, i) => {
    for (let k = 0; k < 3; k++)
      for (let a = 0; a < 3; a++) {
        const value = mesh.positions[mesh.indices[t * 3 + k]! * 3 + a]!;
        corners[i * 9 + k * 3 + a] = value;
        min[a] = Math.min(min[a]!, value); max[a] = Math.max(max[a]!, value);
      }
  });
  const { nodes, order } = buildBvh(corners);
  return { corners, nodes, links: new Uint32Array(nodes.buffer), order, min, max };
}

/** Whether `p` is inside `solid`: an odd count of its faces along RAY from p. */
function inside(solid: Solid, x: number, y: number, z: number): boolean {
  const { min, max, nodes, links, order, corners } = solid;
  if (x < min[0] || y < min[1] || z < min[2] || x > max[0] || y > max[1] || z > max[2]) return false;
  const [dx, dy, dz] = RAY;
  let crossings = 0;
  const stack = [0];
  while (stack.length) {
    const n = stack.pop()! * 8;
    // Slab test against the node's box.
    let near = 0, far = Infinity;
    for (let a = 0; a < 3; a++) {
      const o = a === 0 ? x : a === 1 ? y : z, d = RAY[a]!;
      const t0 = (nodes[n + a]! - o) / d, t1 = (nodes[n + 4 + a]! - o) / d;
      near = Math.max(near, Math.min(t0, t1)); far = Math.min(far, Math.max(t0, t1));
    }
    if (near > far) continue;
    const link = links[n + 3]!, count = links[n + 7]!;
    if (!count) { stack.push(link, link + 1); continue; }
    for (let i = link; i < link + count; i++) {
      const c = order[i]! * 9;
      const ax = corners[c]!, ay = corners[c + 1]!, az = corners[c + 2]!;
      const e1x = corners[c + 3]! - ax, e1y = corners[c + 4]! - ay, e1z = corners[c + 5]! - az;
      const e2x = corners[c + 6]! - ax, e2y = corners[c + 7]! - ay, e2z = corners[c + 8]! - az;
      const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (det === 0) continue;
      const sx = x - ax, sy = y - ay, sz = z - az;
      const u = (sx * px + sy * py + sz * pz) / det;
      if (u < 0 || u > 1) continue;
      const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
      const v = (dx * qx + dy * qy + dz * qz) / det;
      if (v < 0 || u + v > 1) continue;
      if ((e2x * qx + e2y * qy + e2z * qz) / det > 0) crossings++;
    }
  }
  return (crossings & 1) === 1;
}

/**
 * `meshes` (those `candidate`) without the faces a closed piece of another buries: every point over the face, taken
 * COVER in front of it, inside one and the same solid of a mesh that `cover`s (an opaque one), so nothing can see it
 * from anywhere (wicker rounds sunk into the next, a lantern's hoops into its paper).
 */
function unburied(meshes: readonly MeshData[], candidate: readonly boolean[], cover: readonly boolean[]): MeshData[] {
  const { piece, solid } = solidsOf(meshes, cover);
  const solids = solid.flatMap((s, id) => (s ? [{ s, id }] : []));
  return meshes.map((mesh, m) => {
    if (!candidate[m]) return mesh;
    const P = mesh.positions, I = mesh.indices, kept: number[] = [];
    for (let t = 0; t < I.length / 3; t++) {
      const a = I[t * 3]! * 3, b = I[t * 3 + 1]! * 3, c = I[t * 3 + 2]! * 3;
      const e1 = [P[b]! - P[a]!, P[b + 1]! - P[a + 1]!, P[b + 2]! - P[a + 2]!], e2 = [P[c]! - P[a]!, P[c + 1]! - P[a + 1]!, P[c + 2]! - P[a + 2]!];
      const n = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
      const length = Math.hypot(n[0]!, n[1]!, n[2]!);
      const longest = Math.max(Math.hypot(...e1), Math.hypot(...e2), Math.hypot(P[c]! - P[b]!, P[c + 1]! - P[b + 1]!, P[c + 2]! - P[b + 2]!));
      if (length === 0) { kept.push(I[t * 3]!, I[t * 3 + 1]!, I[t * 3 + 2]!); continue; }
      const lift = COVER / length, steps = Math.max(2, Math.ceil(longest / COVER_STEP));
      // The centroid first: most faces are buried nowhere, and it says so at once.
      const at = (u: number, v: number, axis: number) => P[a + axis]! + e1[axis]! * u + e2[axis]! * v + n[axis]! * lift;
      let holders = solids.filter(({ s, id }) => id !== piece[m]![t] && inside(s, at(1 / 3, 1 / 3, 0), at(1 / 3, 1 / 3, 1), at(1 / 3, 1 / 3, 2)));
      for (let i = 0; i <= steps && holders.length; i++)
        for (let j = 0; j <= steps - i && holders.length; j++) {
          const u = i / steps, v = j / steps;
          holders = holders.filter(({ s }) => inside(s, at(u, v, 0), at(u, v, 1), at(u, v, 2)));
        }
      if (!holders.length) kept.push(I[t * 3]!, I[t * 3 + 1]!, I[t * 3 + 2]!);
    }
    return weld({ ...mesh, indices: new Uint32Array(kept) });
  });
}

/**
 * `parts` as writePack would draw them (merged, creased), welded, without their buried faces and simplified within
 * TOLERANCE; their normals then final.
 */
export function optimize(parts: readonly Part[]): Part[] {
  const drawn = [...merge(parts.filter(part => !part.apart)), ...parts.filter(part => part.apart)]
    .map(part => ({ ...part, mesh: weld(part.smooth ? part.mesh : creaseNormals(part.mesh)), smooth: true as const }))
    .filter(part => part.mesh.indices.length);
  const placed = drawn.filter(part => !part.instances && !isSkinned(part.mesh));
  const shaped = placed.map(part => part.paint.family !== "emissive");
  const opaque = placed.map(part => part.paint.family !== "glass" && part.paint.family !== "sunlight" && part.paint.family !== "foliage");
  const open = unburied(placed.map(part => part.mesh), shaped, opaque);
  const simplified = simplifyTogether(open.filter((_, k) => shaped[k]));
  const out = new Map<Part, MeshData>();
  placed.forEach((part, k) => { if (shaped[k]) out.set(part, simplified.shift()!); });
  return drawn.map(part => ({ ...part, mesh: out.get(part) ?? part.mesh })).filter(part => part.mesh.indices.length);
}
