import type { AssetDocument, Part } from "../core/mesh";
import { optimize } from "../core/optimize";
import { withOcclusion } from "../bake/occlusion";
import { decorPackId } from "../../src/engine/assets";

/**
 * The same optimized geometry and pack contract for shipped presets, the aggregate preview, and selective art. A shipped
 * preset carries its own baked occlusion (build/bake/occlusion.ts): a cabin lights it live, its crevices darkened by it.
 */
export function decorDocument(root: string, parts: Part[], aggregate = false): AssetDocument {
  const id = aggregate ? "decor" : decorPackId(root), drawn = optimize(parts);
  return { id, root, parts: aggregate ? drawn : withOcclusion(drawn, drawn), anchors: [],
    ...(aggregate ? { rays: false as const } : {}) };
}
