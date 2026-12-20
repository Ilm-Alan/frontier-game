// The person seen from afar: the suit's meshes simplified, each on its own skin and paints, as one root a figure draws
// in place of the suit past a few dozen metres (src/client/view/actors.ts `PERSON_LOD`). Most of a crowd stands that
// far off, so this is what lets several hundred figures show, and it keeps the near suit's detail free to grow.
import { MeshoptSimplifier } from "meshoptimizer";
import { isSkinned, type AssetDocument, type MeshData, type Part } from "../core/mesh";
import { weld } from "../core/optimize";

await MeshoptSimplifier.ready;

/**
 * How far a simplified surface may stray from the suit's (metres, about a pixel at 24 m on a 1080p view), and the share
 * of its triangles it aims to keep. It may collapse across a facet's hard edge (meshoptimizer's Permissive): kept
 * apart, the faceted suit's split normals held it at 11 k vertices, half the near suit's.
 */
const FAR = { error: 0.02, keep: 0.1 } as const;

function reduced(part: Part): Part {
  if (!isSkinned(part.mesh)) throw new Error(`person far: ${part.name} is not skinned`);
  const mesh = weld(part.mesh, true), count = mesh.positions.length / 3;
  // Normals guide the reduction lightly; its value and occlusion words strongly, so a band of colour keeps its edge.
  const weights = [0.5, 0.5, 0.5];
  if (mesh.uvs) weights.push(4, 4);
  if (mesh.occlusion) weights.push(2, 2, 2, 2);
  const stride = weights.length, attributes = new Float32Array(count * stride);
  for (let v = 0; v < count; v++) {
    let at = v * stride;
    for (let k = 0; k < 3; k++) attributes[at++] = mesh.normals[v * 3 + k]!;
    if (mesh.uvs) for (let k = 0; k < 2; k++) attributes[at++] = mesh.uvs[v * 2 + k]!;
    if (mesh.occlusion) for (let k = 0; k < 4; k++) attributes[at++] = ((mesh.occlusion[v]! >>> (k * 8)) & 255) / 255;
  }
  const target = Math.max(3, Math.floor(mesh.indices.length * FAR.keep / 3) * 3);
  const [indices] = MeshoptSimplifier.simplifyWithAttributes(mesh.indices, mesh.positions, 3, attributes, stride, weights, null,
    target, FAR.error, ["ErrorAbsolute", "Permissive"]);
  if (!indices.length) return { ...part, mesh };
  return { ...part, mesh: weld({ ...mesh, indices: indices as MeshData["indices"] }, true) };
}

/** `document` (the suit) as its far root `root`: the same skeleton and paints, each part simplified. */
export function farDocument(document: AssetDocument, root: string): AssetDocument {
  return { ...document, root, parts: document.parts.map(reduced), anchors: [] };
}
