// Geometry drawn in code (the crew's props), and the in-memory engine pack that carries it into the world. The engine
// only places pack meshes (GpuWorld.addPack); this builds a pack as build/core/pack.ts writes one: float positions,
// octahedral normals, clusters of at most CLUSTER_MAX_VERTICES / CLUSTER_MAX_TRIANGLES with their bounding spheres, and
// no cone (never cone-culled). Unskinned and ray-free.
import { type Mat4, type Vec3 } from "../../engine/math";
import type { Pack } from "../../engine/pack";
import { CLUSTER_MAX_TRIANGLES, CLUSTER_MAX_VERTICES, DETAIL_RANGE, PACK_VERSION, type PackJson, type PackLight, type PackMesh } from "../../engine/pack-format";
import type { Paint } from "../../shared/look";

/**
 * An indexed triangle list: xyz positions and unit normals per vertex, uv pairs, counter-clockwise front faces, and
 * optionally each vertex's detail coordinates (build/core/types.ts MeshDataBase.detail: tiles, 0 ≤ u, v < DETAIL_RANGE).
 */
export interface CodeGeometry { positions: number[]; normals: number[]; uvs: number[]; indices: number[]; detail?: number[] }

/** A box of `size` centred on `at` ): four vertices per face, normals flat. */
export function boxGeometry(size: Readonly<Vec3>, at: Readonly<Vec3> = [0, 0, 0]): CodeGeometry {
  const g: CodeGeometry = { positions: [], normals: [], uvs: [], indices: [] };
  const [hx, hy, hz] = [size[0] / 2, size[1] / 2, size[2] / 2];
  // Each face: its normal and two in-plane axes with u × v = n, so (−u−v, +u−v, +u+v, −u+v) winds outward.
  const faces: [Vec3, Vec3, Vec3][] = [
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
  ];
  for (const [n, u, v] of faces) {
    const base = g.positions.length / 3;
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      g.positions.push(
        at[0] + (n[0] + su * u[0] + sv * v[0]) * hx, at[1] + (n[1] + su * u[1] + sv * v[1]) * hy, at[2] + (n[2] + su * u[2] + sv * v[2]) * hz);
      g.normals.push(...n);
      g.uvs.push((su + 1) / 2, (1 - sv) / 2);
    }
    g.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return g;
}

/** A capped cylinder about +Y, centred on the origin (one height segment). */
export function cylinderGeometry(radiusTop: number, radiusBottom: number, height: number, segments: number): CodeGeometry {
  const g: CodeGeometry = { positions: [], normals: [], uvs: [], indices: [] };
  const half = height / 2, slope = (radiusBottom - radiusTop) / height;
  for (let row = 0; row <= 1; row++) {
    const radius = row * (radiusBottom - radiusTop) + radiusTop;
    for (let x = 0; x <= segments; x++) {
      const theta = (x / segments) * Math.PI * 2, s = Math.sin(theta), c = Math.cos(theta), l = Math.hypot(s, slope, c);
      g.positions.push(radius * s, -row * height + half, radius * c);
      g.normals.push(s / l, slope / l, c / l);
      g.uvs.push(x / segments, row);
    }
  }
  for (let x = 0; x < segments; x++) {
    const a = x, b = segments + 1 + x, c = segments + 2 + x, d = x + 1;
    g.indices.push(a, b, d, b, c, d);
  }
  for (const top of [true, false]) {
    const sign = top ? 1 : -1, radius = top ? radiusTop : radiusBottom, center = g.positions.length / 3;
    for (let x = 0; x < segments; x++) {
      g.positions.push(0, half * sign, 0);
      g.normals.push(0, sign, 0);
      g.uvs.push(0.5, 0.5);
    }
    const ring = g.positions.length / 3;
    for (let x = 0; x <= segments; x++) {
      const theta = (x / segments) * Math.PI * 2;
      g.positions.push(radius * Math.sin(theta), half * sign, radius * Math.cos(theta));
      g.normals.push(0, sign, 0);
      g.uvs.push(0.5, 0.5);
    }
    for (let x = 0; x < segments; x++) {
      if (top) g.indices.push(ring + x, ring + x + 1, center + x);
      else g.indices.push(ring + x + 1, ring + x, center + x);
    }
  }
  return g;
}

/**
 * A surface of revolution about +Y: `profile` (radius, height) points swept round `segments` sides, each pair of
 * neighbours a band with its own flat normal (a crisp edge between bands, as a turned part's facets). Walk the profile
 * with the outside on its left: out along the top, down the side, back in under it.
 */
export function latheGeometry(profile: readonly (readonly [radius: number, height: number])[], segments: number): CodeGeometry {
  const g: CodeGeometry = { positions: [], normals: [], uvs: [], indices: [] };
  for (let p = 0; p + 1 < profile.length; p++) {
    const [r0, y0] = profile[p]!, [r1, y1] = profile[p + 1]!;
    const l = Math.hypot(r1 - r0, y1 - y0);
    if (l === 0) continue;
    const nr = -(y1 - y0) / l, ny = (r1 - r0) / l, base = g.positions.length / 3;
    for (const [r, y] of [[r0, y0], [r1, y1]] as const)
      for (let x = 0; x <= segments; x++) {
        const theta = (x / segments) * Math.PI * 2, s = Math.sin(theta), c = Math.cos(theta);
        g.positions.push(r * s, y, r * c);
        g.normals.push(nr * s, ny, nr * c);
        g.uvs.push(x / segments, 0);
      }
    for (let x = 0; x < segments; x++) {
      const a = base + x, b = base + segments + 1 + x, c = b + 1, d = a + 1;
      g.indices.push(a, b, d, b, c, d);
    }
  }
  return g;
}

/** Moves a geometry by `m` (a rigid transform: its normals turn with it), in place. */
export function transformGeometry(g: CodeGeometry, m: Readonly<Mat4>): CodeGeometry {
  for (let i = 0; i < g.positions.length; i += 3) {
    const [x, y, z] = [g.positions[i]!, g.positions[i + 1]!, g.positions[i + 2]!];
    const [nx, ny, nz] = [g.normals[i]!, g.normals[i + 1]!, g.normals[i + 2]!];
    const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!, divide = w !== 1 && w !== 0 ? w : 1;
    g.positions[i] = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / divide;
    g.positions[i + 1] = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / divide;
    g.positions[i + 2] = (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) / divide;
    g.normals[i] = m[0]! * nx + m[4]! * ny + m[8]! * nz;
    g.normals[i + 1] = m[1]! * nx + m[5]! * ny + m[9]! * nz;
    g.normals[i + 2] = m[2]! * nx + m[6]! * ny + m[10]! * nz;
  }
  return g;
}

export function mergeGeometries(list: readonly CodeGeometry[]): CodeGeometry {
  const merged: CodeGeometry = { positions: [], normals: [], uvs: [], indices: [] };
  for (const g of list) {
    const base = merged.positions.length / 3;
    for (const v of g.positions) merged.positions.push(v);
    for (const v of g.normals) merged.normals.push(v);
    for (const v of g.uvs) merged.uvs.push(v);
    for (const index of g.indices) merged.indices.push(index + base);
  }
  return merged;
}

/** Octahedral unit vector → two snorm16 in one u32 (build/core/pack.ts). */
function octahedral(x: number, y: number, z: number): number {
  const l = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let u = x / l, v = y / l;
  if (z < 0) {
    const pu = u, pv = v;
    u = (1 - Math.abs(pv)) * (pu >= 0 ? 1 : -1);
    v = (1 - Math.abs(pu)) * (pv >= 0 ? 1 : -1);
  }
  const su = Math.round(Math.max(-1, Math.min(1, u)) * 32767) & 0xffff;
  const sv = Math.round(Math.max(-1, Math.min(1, v)) * 32767) & 0xffff;
  return (su | (sv << 16)) >>> 0;
}

/**
 * An engine pack of code-drawn roots, each a list of meshes in one paint; add it with `GpuWorld.addPack`. An emissive
 * mesh may carry `lights` (pack-format.ts PackLight, in its own space), and casts no shadow (`occludes: false`).
 */
export function codePack(id: string, roots: readonly { name: string; meshes: readonly { name: string; paint: Paint; geometry: CodeGeometry; lights?: PackLight[] }[] }[]): Pack {
  const materials: Paint[] = [], materialAt = new Map<string, number>();
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], details: number[] = [];
  const clusterWords: number[] = [], clusterVertices: number[] = [], clusterTriangles: number[] = [];
  const clusterFloats = new Float32Array(1), clusterBits = new Uint32Array(clusterFloats.buffer);
  const bits = (value: number) => { clusterFloats[0] = value; return clusterBits[0]!; };
  let clusterCount = 0;
  const json: PackJson["roots"] = roots.map(root => ({
    name: root.name, anchors: [],
    meshes: root.meshes.map(({ name, paint, geometry, lights }): PackMesh => {
      const key = JSON.stringify(paint);
      let material = materialAt.get(key);
      if (material === undefined) { material = materials.length; materials.push(paint); materialAt.set(key, material); }
      const vertexOffset = positions.length / 3, vertexCount = geometry.positions.length / 3;
      // Every code mesh carries its UVs; detail coordinates only where it has them (build/core/pack.ts); paints none.
      const detailOffset = geometry.detail ? details.length : undefined;
      for (const v of geometry.positions) positions.push(v);
      for (const v of geometry.uvs) uvs.push(v);
      if (geometry.detail)
        for (let v = 0; v < vertexCount; v++) {
          const u = geometry.detail[v * 2]!, w = geometry.detail[v * 2 + 1]!;
          if (!(u >= 0 && u < DETAIL_RANGE && w >= 0 && w < DETAIL_RANGE)) throw new Error(`${id}/${name}: detail coordinates (${u}, ${w}) outside [0, ${DETAIL_RANGE})`);
          // Two unorm16 of DETAIL_RANGE in one word, as WGSL's pack2x16unorm lays them (build/core/pack.ts detailWord).
          details.push((Math.round((u / DETAIL_RANGE) * 65535) | (Math.round((w / DETAIL_RANGE) * 65535) << 16)) >>> 0);
        }
      for (let v = 0; v < vertexCount; v++) normals.push(octahedral(geometry.normals[v * 3]!, geometry.normals[v * 3 + 1]!, geometry.normals[v * 3 + 2]!));
      const clusterOffset = clusterCount;
      // Greedy clusters in triangle order: a new one whenever the next triangle would overflow the current.
      let local = new Map<number, number>(), triangles: number[] = [];
      const flush = () => {
        if (!triangles.length) return;
        const members = [...local.keys()];
        const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        for (const v of members) for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k]!, geometry.positions[v * 3 + k]!);
          max[k] = Math.max(max[k]!, geometry.positions[v * 3 + k]!);
        }
        const center = [0, 1, 2].map(k => (min[k]! + max[k]!) / 2);
        let radius = 0;
        for (const v of members)
          radius = Math.max(radius, Math.hypot(...[0, 1, 2].map(k => geometry.positions[v * 3 + k]! - center[k]!)));
        // No cone: a cutoff of 127 (1.0) is never culled.
        clusterWords.push(bits(center[0]!), bits(center[1]!), bits(center[2]!), bits(radius), (127 << 24) >>> 0,
          clusterVertices.length, clusterTriangles.length, (members.length | ((triangles.length / 3) << 8)) >>> 0);
        clusterVertices.push(...members.map(v => vertexOffset + v));
        for (let t = 0; t < triangles.length; t += 3)
          clusterTriangles.push((triangles[t]! | (triangles[t + 1]! << 8) | (triangles[t + 2]! << 16)) >>> 0);
        clusterCount++;
        local = new Map();
        triangles = [];
      };
      for (let t = 0; t < geometry.indices.length; t += 3) {
        const corners = [geometry.indices[t]!, geometry.indices[t + 1]!, geometry.indices[t + 2]!];
        let fresh = 0;
        for (const v of corners) if (!local.has(v)) fresh++;
        if (local.size + fresh > CLUSTER_MAX_VERTICES || triangles.length / 3 >= CLUSTER_MAX_TRIANGLES) flush();
        for (const v of corners) {
          if (!local.has(v)) local.set(v, local.size);
          triangles.push(local.get(v)!);
        }
      }
      flush();
      const boundsMin: Vec3 = [Infinity, Infinity, Infinity], boundsMax: Vec3 = [-Infinity, -Infinity, -Infinity];
      for (let v = 0; v < vertexCount; v++) for (let k = 0; k < 3; k++) {
        boundsMin[k] = Math.min(boundsMin[k]!, geometry.positions[v * 3 + k]!);
        boundsMax[k] = Math.max(boundsMax[k]!, geometry.positions[v * 3 + k]!);
      }
      return {
        name, material, vertexOffset, vertexCount, uvs: vertexOffset, ...(detailOffset !== undefined ? { details: detailOffset } : {}),
        clusterOffset, clusterCount: clusterCount - clusterOffset,
        triangleCount: geometry.indices.length / 3, boundsMin, boundsMax,
        ...(paint.family === "emissive" ? { occludes: false as const } : {}), ...(lights?.length ? { lights } : {}),
      };
    }),
  }));
  const none = { offset: 0, bytes: 0 };
  return {
    json: {
      version: PACK_VERSION, id, materials, roots: json,
      sections: {
        positions: none, normals: none, uvs: none, paints: none, details: none, occlusion: none, skin: none, clusters: none, clusterVertices: none,
        clusterTriangles: none, inverseBinds: none, decalCells: none, bvhNodes: none, bvhTriangles: none,
      },
      counts: {
        vertices: positions.length / 3, clusters: clusterCount, triangles: clusterTriangles.length, clusterVertices: clusterVertices.length,
        skinVertices: 0, bvhNodes: 0, bvhTriangles: 0,
      },
    },
    positions: new Float32Array(positions),
    normals: new Uint32Array(normals),
    uvs: new Float32Array(uvs),
    paints: new Uint32Array(0),
    details: new Uint32Array(details),
    occlusion: new Uint32Array(0),
    skin: new Uint32Array(0),
    clusters: new Uint32Array(clusterWords),
    clusterVertices: new Uint32Array(clusterVertices),
    clusterTriangles: new Uint32Array(clusterTriangles),
    inverseBinds: new Float32Array(0),
    decalCells: new Uint32Array(0),
    bvhNodes: new Float32Array(0),
    bvhTriangles: new Uint32Array(0),
  };
}
