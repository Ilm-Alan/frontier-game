import { ZONE_BAKES } from "../../src/shared/look";
import { WORLD_ID } from "../../src/shared/world";
import { BAKE_VERSION, type BakeJson } from "../../src/engine/bake-format";
import { CABIN_LIGHT_VERSION, cabinLayerOffsets } from "../../src/engine/cabin-light-format";
import type { PackReads } from "./pack-key";

export { ZONE_BAKES };
/** What this module reads of the data modules, for the key of any generator that reaches it (build/core/pack-key.ts). */
export const assetFileReads = (): PackReads => ({ ZONE_BAKES, WORLD_ID });
/** Faraday Station's baked light (build/bake/bake.ts) and its orbital hull's: with the other zones' bakes, the assets that are not packs. */
export const BAKE_ASSET = ZONE_BAKES[WORLD_ID]!;
export const EXTERIOR_BAKE_ASSET = "faraday-light";
export const STANDING_SUN_ASSET = "space-sun";
/** Runtime bakes whose metadata must list streamed transport parts; the standing-sun atlas has its own format. */
export const STREAMED_BAKES: readonly string[] = [EXTERIOR_BAKE_ASSET, ...Object.values(ZONE_BAKES)];

/** A room design's baked light (build/bake/cabin.ts; shared/interior.ts `cabinLightId`). */
export const isCabinLight = (id: string): boolean => /^cabin-.+-light$/.test(id);

/** The file an asset is written as: a pack, or a bake. */
export const assetFile = (id: string): string =>
  (id === STANDING_SUN_ASSET || isCabinLight(id) || STREAMED_BAKES.some(bake => id === bake || id.startsWith(`${bake}-`)) ? `${id}.bake` : `${id}.pack`);

/** A transport patch regenerates its owning bake, not a nonexistent pack with the patch's filename. */
export function bakePartOwner(name: string): string | null {
  for (const bake of STREAMED_BAKES)
    if (name.startsWith(`${bake}-`) && /^.+-part-\d+\.bake$/.test(name.slice(bake.length + 1))) return bake;
  return null;
}

/** All named pixel/probe files, or null for obsolete metadata; reads only the header, never the atlas payload. */
export async function bakePartFiles(path: string): Promise<string[] | null> {
  const file = Bun.file(path), header = new DataView(await file.slice(0, 8).arrayBuffer());
  const json = JSON.parse(await file.slice(8, 8 + header.getUint32(4, true)).text()) as BakeJson;
  if (json.version !== BAKE_VERSION || json.parts === undefined || json.probeParts === undefined) return null;
  for (const { pack } of json.rooms ?? [])
    if (!Array.isArray(json.parts[pack]) || !Array.isArray(json.probeParts[pack])) throw new Error(`bake: missing transport group ${pack}`);
  const names: string[] = [];
  for (const table of [json.parts, json.probeParts]) for (const files of Object.values(table)) {
    if (!Array.isArray(files)) throw new Error("bake: invalid transport table");
    for (const name of files) {
      if (typeof name !== "string" || !/^[a-zA-Z0-9_-]+-part-\d+\.bake$/.test(name)) throw new Error("bake: invalid transport filename");
      names.push(name);
    }
  }
  return [...new Set(names)];
}

/** Whether the engine reads the cabin light at `path`: its own version and each layer's bake's; reads only their headers. */
export async function cabinLightCurrent(path: string): Promise<boolean> {
  const file = Bun.file(path);
  const header = async <T>(at: number): Promise<{ length: number; json: T }> => {
    const length = new DataView(await file.slice(at, at + 8).arrayBuffer()).getUint32(4, true);
    return { length, json: JSON.parse(await file.slice(at + 8, at + 8 + length).text()) as T };
  };
  const { length, json } = await header<{ version: number; layers: { bytes: number }[] }>(0);
  if (json.version !== CABIN_LIGHT_VERSION) return false;
  for (const at of cabinLayerOffsets(length, json.layers))
    if ((await header<BakeJson>(at)).json.version !== BAKE_VERSION) return false;
  return true;
}

/**
 * The measured files, repo-relative: the props' solids (build/station/solids.ts), the moving hulls' and loads' solids and
 * the hulls' chase scales (build/ship/solids.ts), generated into the source tree, since world.ts, traffic.ts and the helm
 * read them at import. The build writes them, so they are never among the build's inputs (cache.ts `importGraph`).
 */
export const SOLIDS_FILE = "src/shared/prop-solids.json";
export const HULL_SOLIDS_FILE = "src/shared/hull-solids.json";
export const HULL_CHASE_FILE = "src/shared/hull-chase.json";
export const MEASURED_FILES: readonly string[] = [SOLIDS_FILE, HULL_SOLIDS_FILE, HULL_CHASE_FILE];
