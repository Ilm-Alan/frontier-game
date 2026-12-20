// Every zone of open ground (src/shared/world.ts `openGround`) and its terrain's generator, build/terrain/<kebab id>.ts:
// for the asset registry, which builds its drawn ground as pack `terrain-<kebab id>`, and for the terrain file writer,
// which writes its walked grid as `terrain-<kebab id>.bin`. Neither loads a generator to list them.
import { join, resolve } from "node:path";
import { CONTENT } from "../../src/shared/content";
import type { Terrain } from "../../src/shared/terrain";
import { openGround, terrainPackId } from "../../src/shared/world";
import type { AssetDocument } from "../core/mesh";
import type { AssetId } from "../core/types";
import { TERRAIN_SOURCES } from "./reads";

const ROOT = resolve(import.meta.dir, "../..");

/**
 * A zone's terrain: its asset id (the pack's, and with `.bin` the grid file's), its generator (repo-relative), which
 * exports `buildTerrain` (the grid) and `generateTerrain` (the pack's documents), and the measured files it reads.
 */
export interface TerrainSource { zone: string; id: AssetId; entry: string; extra: readonly string[] }

export const TERRAINS: readonly TerrainSource[] = Object.values(CONTENT.zones).flatMap(zone => {
  if (!openGround(zone)) return [];
  const file = zone.id.toLowerCase().replaceAll("_", "-");
  return [{ zone: zone.id, id: terrainPackId(zone.id) as AssetId, entry: `build/terrain/${file}.ts`, extra: TERRAIN_SOURCES[file] ?? [] }];
});

/** What a terrain's generator exports: its walked grid, and its drawn ground as pack `id`'s documents. */
export interface TerrainGenerator { buildTerrain(): Promise<Terrain>; generateTerrain(id: AssetId): Promise<AssetDocument[]> }
/** A terrain's generator, loaded. */
export const terrainGenerator = (source: TerrainSource) => import(join(ROOT, source.entry)) as Promise<TerrainGenerator>;
