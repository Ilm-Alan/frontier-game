// The foliage paint and its painted light, shared by the station props, the decor presets and the ships' decor.
import type { MeshData, Paint } from "../core/mesh";

export const FOLIAGE: Paint = { family: "foliage", recipe: "foliage" };

/**
 * Painted light on foliage, as every surface carries: each vertex's height value (the foliage recipe's v)
 * mixes its height within its mass with how squarely it faces up, so undersides take the dark olive end of the
 * recipe's tones and tops the sage end.
 */
export function paintedFoliage(mesh: MeshData): MeshData {
  if (!mesh.uvs) throw new Error("paintedFoliage: foliage needs leaf-mass UVs");
  const uvs = new Float32Array(mesh.uvs), count = uvs.length / 2;
  for (let v = 0; v < count; v++) {
    const up = 0.5 + 0.5 * mesh.normals[v * 3 + 1]!;
    uvs[v * 2 + 1] = FOLIAGE_ROWS[0] + (FOLIAGE_ROWS[1] - FOLIAGE_ROWS[0]) * Math.min(1, Math.max(0, 0.3 * uvs[v * 2 + 1]! + 0.7 * up * up));
  }
  return { ...mesh, uvs };
}
/** The span of the foliage recipe's height value painted light uses, bottom to top: its palest band reads yellow at gameplay scale. */
const FOLIAGE_ROWS = [0.12, 0.92] as const;
