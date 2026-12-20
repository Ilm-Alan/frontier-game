// The built game assets the authority reads: open ground's height grids and the walks over them. They are the served
// client build's own files (the directory gateway/http.ts serves, its manifest naming each by its logical name), so a
// shard reads the grid's bytes a browser fetches.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { CONTENT } from "../shared/content";
import { parseAssetManifest } from "../engine/assets";
import { provideGroundWalks, readGroundWalks } from "../shared/navigation";
import { provideTerrain, readTerrain, terrainOf } from "../shared/terrain";
import { openGround, terrainPackId } from "../shared/world";

/**
 * The served build's directory: `--static` (src/server/index.ts carries it to the shards' processes) or
 * FRONTIER_STATIC_DIR, else dist/ where the server runs.
 */
export const staticDir = (): string => process.env.FRONTIER_STATIC_DIR ?? "dist";

/** The built file `name` (its logical name under assets/), or null when the served build has none. */
function builtFile(name: string, dir: string): string | null {
  const manifestFile = join(dir, "assets/manifest.json");
  if (!existsSync(manifestFile)) return null;
  const manifest = parseAssetManifest(JSON.parse(readFileSync(manifestFile, "utf8")));
  const url = manifest.identity ? `/assets/${name}` : manifest.files[name]?.url;
  if (!url) return null;
  const file = join(dir, new URL(url, "http://served").pathname);
  return existsSync(file) ? file : null;
}

/** The ground grid's asset of each zone with open ground, and its walks': what the zone shards read as they start. */
export const SHARD_ASSETS: readonly string[] = Object.values(CONTENT.zones).flatMap(zone => openGround(zone)
  ? [`${terrainPackId(zone.id)}.bin`, `${terrainPackId(zone.id)}-walks.bin`] : []);

/** Hands zone `zoneId` its ground grid and the walks over it from the served build, once, before its geometry is first asked for. */
export function provideZoneGround(zoneId: string, dir = staticDir()): void {
  const zone = CONTENT.zones[zoneId];
  if (!zone || !openGround(zone) || terrainOf(zoneId)) return;
  const [grid, walks] = [`${terrainPackId(zoneId)}.bin`, `${terrainPackId(zoneId)}-walks.bin`].map(name => {
    const file = builtFile(name, dir);
    if (!file) throw new Error(`zone ${zoneId}: the served build in ${dir} has no ${name} (build/terrain)`);
    return readFileSync(file);
  });
  provideTerrain(zoneId, readTerrain(grid!));
  provideGroundWalks(zoneId, readGroundWalks(gunzipSync(walks!)));
}
