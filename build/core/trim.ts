// Trim-strip UV mapping. A band paints a strip recipe's band (src/shared/recipes.ts, `strip-<id>` or its option
// `strip-<id>.<option>`): u is metres along the band, v runs down it, 0 at its top … 1 at its bottom.
import type { MeshData } from "./mesh";
import type { Vec3 } from "./types";
import { recipeOf, type RecipeRef } from "../../src/shared/recipes";

/** A band a strip paints: the ref of its `strip-…` recipe (or option) without the prefix. */
export type StripId = RecipeRef extends infer Ref ? (Ref extends `strip-${infer Strip}` ? Strip : never) : never;

/** A band may differ from its strip's height by this fraction before its profile visibly stretches. */
const MAX_STRETCH = 0.05;

/** Band UVs: u = metres along the band, v = 0 at its top … 1 at its bottom; no stretch beyond ±5 % of the strip's height. */
export function mapBand(mesh: MeshData, strip: StripId, along: Vec3, up: Vec3): MeshData {
  const recipe = recipeOf(`strip-${strip}`);
  if (recipe.kind !== "strip") throw new Error(`strip-${strip} is no strip`);
  const a = Math.hypot(...along), u = Math.hypot(...up);
  const P = mesh.positions, count = P.length / 3;
  let low = Infinity, high = -Infinity;
  for (let v = 0; v < count; v++) {
    const h = (P[v * 3]! * up[0] + P[v * 3 + 1]! * up[1] + P[v * 3 + 2]! * up[2]) / u;
    low = Math.min(low, h);
    high = Math.max(high, h);
  }
  const height = high - low;
  if (Math.abs(height / recipe.height - 1) > MAX_STRETCH)
    throw new Error(`strip-${strip}: a ${height.toFixed(3)} m band would stretch the ${recipe.height} m strip by more than ${MAX_STRETCH * 100} %`);
  const uvs = new Float32Array(count * 2);
  for (let v = 0; v < count; v++) {
    const x = P[v * 3]!, y = P[v * 3 + 1]!, z = P[v * 3 + 2]!;
    uvs[v * 2] = (x * along[0] + y * along[1] + z * along[2]) / a;
    uvs[v * 2 + 1] = (high - (x * up[0] + y * up[1] + z * up[2]) / u) / height;
  }
  return { ...mesh, uvs };
}
