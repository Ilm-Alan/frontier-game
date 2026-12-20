// Which of a skinned model's meshes a ray meets first, on the CPU: each vertex posed by its four joints (as the GPU's
// skinning.ts does) and every cluster triangle tested. No GPU readback.
// The creation screen's click-a-part picks a suit slot with it.
import type { Vec3 } from "../../engine/math";
import type { Pack } from "../../engine/pack";
import { CLUSTER_WORDS } from "../../engine/pack-format";
import type { MeshHandle } from "../../engine/world";

/** Each mesh's triangles as its own vertex indices, worked out once. */
const triangleCache = new WeakMap<MeshHandle, Uint32Array>();
function trianglesOf(pack: Pack, mesh: MeshHandle): Uint32Array {
  let found = triangleCache.get(mesh);
  if (found) return found;
  const { vertexOffset, clusterOffset, clusterCount } = mesh.source, out: number[] = [];
  for (let c = clusterOffset; c < clusterOffset + clusterCount; c++) {
    const vertexStart = pack.clusters[c * CLUSTER_WORDS + 5]!, triangleStart = pack.clusters[c * CLUSTER_WORDS + 6]!;
    for (let t = 0, n = pack.clusters[c * CLUSTER_WORDS + 7]! >>> 8; t < n; t++) {
      const corners = pack.clusterTriangles[triangleStart + t]!;
      for (let k = 0; k < 3; k++) out.push(pack.clusterVertices[vertexStart + ((corners >>> (k * 8)) & 0xff)]! - vertexOffset);
    }
  }
  triangleCache.set(mesh, found = Uint32Array.from(out));
  return found;
}

/**
 * The mesh of `meshes` (all of `pack`, skinned) that the ray from `origin` along `direction` meets first, or null.
 * `joints`: each bone's skinning matrix into the ray's space (model transform × bone pose × inverse bind), by bone index.
 */
export function surfaceHit(pack: Pack, meshes: readonly MeshHandle[], joints: Float32Array, origin: Readonly<Vec3>,
  direction: Readonly<Vec3>): MeshHandle | null {
  const skin = new Uint8Array(pack.skin.buffer, pack.skin.byteOffset, pack.skin.byteLength), positions = pack.positions;
  let best: MeshHandle | null = null, nearest = Infinity;
  const [ox, oy, oz] = origin, [dx, dy, dz] = direction;
  for (const mesh of meshes) {
    const { vertexOffset, vertexCount, skinOffset = 0 } = mesh.source, posed = new Float32Array(vertexCount * 3);
    for (let v = 0; v < vertexCount; v++) {
      const p = (vertexOffset + v) * 3, x = positions[p]!, y = positions[p + 1]!, z = positions[p + 2]!, s = (skinOffset + v) * 8;
      let px = 0, py = 0, pz = 0;
      for (let k = 0; k < 4; k++) {
        const w = skin[s + 4 + k]! / 255;
        if (!w) continue;
        const m = skin[s + k]! * 16, j = joints;
        px += w * (j[m]! * x + j[m + 4]! * y + j[m + 8]! * z + j[m + 12]!);
        py += w * (j[m + 1]! * x + j[m + 5]! * y + j[m + 9]! * z + j[m + 13]!);
        pz += w * (j[m + 2]! * x + j[m + 6]! * y + j[m + 10]! * z + j[m + 14]!);
      }
      posed[v * 3] = px; posed[v * 3 + 1] = py; posed[v * 3 + 2] = pz;
    }
    const triangles = trianglesOf(pack, mesh);
    for (let t = 0; t < triangles.length; t += 3) {
      // Möller–Trumbore, both faces.
      const a = triangles[t]! * 3, b = triangles[t + 1]! * 3, c = triangles[t + 2]! * 3;
      const e1x = posed[b]! - posed[a]!, e1y = posed[b + 1]! - posed[a + 1]!, e1z = posed[b + 2]! - posed[a + 2]!;
      const e2x = posed[c]! - posed[a]!, e2y = posed[c + 1]! - posed[a + 1]!, e2z = posed[c + 2]! - posed[a + 2]!;
      const qx = dy * e2z - dz * e2y, qy = dz * e2x - dx * e2z, qz = dx * e2y - dy * e2x;
      const det = e1x * qx + e1y * qy + e1z * qz;
      if (Math.abs(det) < 1e-12) continue;
      const inv = 1 / det, sx = ox - posed[a]!, sy = oy - posed[a + 1]!, sz = oz - posed[a + 2]!;
      const u = (sx * qx + sy * qy + sz * qz) * inv;
      if (u < 0 || u > 1) continue;
      const rx = sy * e1z - sz * e1y, ry = sz * e1x - sx * e1z, rz = sx * e1y - sy * e1x;
      const w = (dx * rx + dy * ry + dz * rz) * inv;
      if (w < 0 || u + w > 1) continue;
      const distance = (e2x * rx + e2y * ry + e2z * rz) * inv;
      if (distance > 0 && distance < nearest) {
        nearest = distance;
        best = mesh;
      }
    }
  }
  return best;
}
