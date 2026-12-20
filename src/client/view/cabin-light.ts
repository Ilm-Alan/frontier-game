// WebGPU lights the placed cabin from its room designs' build-time bakes (engine/cabin-light.ts), its decor live.
// The compatibility renderer lights the same placed lamps live instead.
import { fetchAsset } from "../../engine/assets";
import { readCabinLight, type DesignLight } from "../../engine/cabin-light-format";
import { Renderer } from "../../engine/renderer";
import type { SceneRenderer } from "../../engine/scene";
import { cabinLightId } from "../../shared/interior";

const loaded = new Map<string, Promise<DesignLight>>();

/** A room design's baked light (`/assets/cabin-<design>-light.bake`), loaded once and kept. */
export function loadDesignLight(design: string): Promise<DesignLight> {
  let light = loaded.get(design);
  if (!light) {
    const file = `${cabinLightId(design)}.bake`;
    light = fetchAsset(file).then(async response => readCabinLight(await response.arrayBuffer(), file));
    light.catch(() => loaded.delete(design));
    loaded.set(design, light);
  }
  return light;
}

/** The WebGPU renderer that lights a cabin from its rooms' bakes, or none where the renderer lights it live. */
export function cabinBaker(renderer: SceneRenderer): Renderer | null {
  return renderer instanceof Renderer ? renderer : null;
}
