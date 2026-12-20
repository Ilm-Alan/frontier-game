// Rigid drawing variants only: the authored roots, anchors, collision and fixed-sun geometry stay unchanged.
import { MeshoptSimplifier } from "meshoptimizer";
import { creaseNormals, isSkinned, merge, withValueUvs, type AssetDocument, type MeshData, type Part } from "./mesh";
import { weld } from "./optimize";

await MeshoptSimplifier.ready;

function reduced(part: Part): Part | null {
  if (isSkinned(part.mesh) || part.paint.family === "emissive" || part.mesh.indices.length < 96) return null;
  const mesh = weld(part.smooth ? part.mesh : creaseNormals(part.mesh), true), count = mesh.positions.length / 3;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < count; v++) for (let k = 0; k < 3; k++) {
    min[k] = Math.min(min[k]!, mesh.positions[v * 3 + k]!); max[k] = Math.max(max[k]!, mesh.positions[v * 3 + k]!);
  }
  const error = Math.hypot(max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!) * 0.001;
  if (!error) return null;
  // Normals guide the reduction without pinning unresolved bevels; surviving vertices retain their source normals.
  const weights = [error * 0.25, error * 0.25, error * 0.25];
  if (mesh.uvs) weights.push(error * 4, error * 4);
  if (mesh.detail) weights.push(error * 4, error * 4);
  if (mesh.paints) weights.push(error * 255, error * 255, error * 255, error * 255);
  if (mesh.occlusion) weights.push(error * 32, error * 32, error * 32, error * 32);
  const stride = weights.length, attributes = new Float32Array(count * stride);
  const wordAttributes = [mesh.paints, mesh.occlusion].filter(words => words !== undefined);
  for (let v = 0; v < count; v++) {
    let at = v * stride;
    for (let k = 0; k < 3; k++) attributes[at++] = mesh.normals[v * 3 + k]!;
    if (mesh.uvs) for (let k = 0; k < 2; k++) attributes[at++] = mesh.uvs[v * 2 + k]!;
    if (mesh.detail) for (let k = 0; k < 2; k++) attributes[at++] = mesh.detail[v * 2 + k]!;
    for (const words of wordAttributes)
      for (let k = 0; k < 4; k++) attributes[at++] = ((words[v]! >>> (k * 8)) & 255) / 255;
  }
  const [indices, actualError] = MeshoptSimplifier.simplifyWithAttributes(mesh.indices, mesh.positions, 3, attributes, stride, weights, null,
    12, error, ["ErrorAbsolute", "Permissive", "RegularizeLight"]);
  if (!indices.length || indices.length > mesh.indices.length * 0.75) return null;
  const compact = weld({ ...mesh, indices: indices as MeshData["indices"] }, true);
  return { ...part, mesh: compact, smooth: true, apart: true,
    extras: { ...part.extras, drawingLodError: Math.max(actualError, error) } };
}

/** Extra roots contain only beneficial reductions; unmodified parts, especially light faces, are shared by both views. */
export function drawingLodDocuments(document: AssetDocument): AssetDocument[] {
  if (!document.root || document.skeleton) return [document];
  const parts = [...merge(document.parts.filter(part => !part.apart)), ...document.parts.filter(part => part.apart).map(withValueUvs)];
  const coarse = parts.map(reduced).filter((part): part is Part => part !== null);
  if (!coarse.length) return [document];
  return [document, { ...document, root: `${document.root}:far`, parts: coarse, anchors: [], dark: true, rays: false,
    extras: { ...document.extras, drawingLodOf: document.root } }];
}
