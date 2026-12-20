// Value UVs: how a finish recipe (src/shared/recipes.ts kind `run`) reads a part. u runs along the part in metres
// (x + z, so it never stands still on a horizontal run), v is the part's form value: 0 its underside … 1 its top, by
// height and by facing.
import type { MeshDataBase } from "./types";

/**
 * Each vertex's (u, v): u = x + z metres; v = range[0] + (range[1] − range[0]) × clamp(heightShare × rise + (1 −
 * heightShare) × (0.5 + 0.5 n.y)), `rise` its height between `span`'s ends (0 at span[0], 1 at span[1]).
 */
export function valueUvs(mesh: MeshDataBase, span: readonly [number, number], heightShare: number, range: readonly [number, number] = [0, 1]): Float32Array<ArrayBuffer> {
  const { positions, normals } = mesh, count = positions.length / 3, uvs = new Float32Array(count * 2);
  const height = span[1] - span[0];
  for (let v = 0; v < count; v++) {
    const y = positions[v * 3 + 1]!;
    const rise = height > 1e-9 ? (y - span[0]) / height : 0.5;
    const value = Math.min(1, Math.max(0, heightShare * rise + (1 - heightShare) * (0.5 + 0.5 * normals[v * 3 + 1]!)));
    uvs[v * 2] = positions[v * 3]! + positions[v * 3 + 2]!;
    uvs[v * 2 + 1] = range[0] + (range[1] - range[0]) * value;
  }
  return uvs;
}
