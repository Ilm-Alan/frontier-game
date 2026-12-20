// The walked grids, each zone's `terrain-<kebab id>.bin` (src/shared/terrain.ts `writeTerrain`): the server and the
// client read the same bytes. Cached in .generated/assets by its generator's code and the measured files it reads.
// Beside each, the walks over it (`terrain-<kebab id>-walks.bin`, walks.ts), cached by the code that finds them and the grid.
import { join } from "node:path";
import { writeTerrain } from "../../src/shared/terrain";
import { cached, writeWhole } from "../core/cache";
import { generatorKey } from "../core/pack-key";
import type { AssetId } from "../core/types";
import { bakeWalks } from "./walks";
import { terrainGenerator, TERRAINS, type TerrainSource } from "./zones";

/** Zone `source`'s grid file, the bytes the build ships: from the cache, or made and stored there. */
export async function terrainBytes(source: TerrainSource): Promise<Uint8Array<ArrayBuffer>> {
  const key = await generatorKey({ id: source.id, entry: source.entry, extra: source.extra, reads: () => ({}) });
  // writeTerrain makes its bytes in a fresh ArrayBuffer.
  return cached(source.id, key, async () => writeTerrain(await (await terrainGenerator(source)).buildTerrain()) as Uint8Array<ArrayBuffer>, undefined, "bin");
}

/** Zone `source`'s ground's walks file, the bytes the build ships: from the cache, or found and stored there. */
export async function walksBytes(source: TerrainSource): Promise<Uint8Array<ArrayBuffer>> {
  const id = `${source.id}-walks` as AssetId, terrain = await terrainBytes(source);
  const code = await generatorKey({ id, entry: "build/terrain/walks.ts", extra: [], reads: () => ({}) });
  return cached(id, new Bun.CryptoHasher("sha256").update(code).update(terrain).digest("hex"), async () => bakeWalks(terrain), undefined, "bin");
}

/** Writes every zone's grid and its walks into `outDir`; the files written. */
export async function writeTerrains(outDir: string): Promise<readonly { name: string; bytes: number }[]> {
  const written = await Promise.all(TERRAINS.map(async source => {
    const files = [[`${source.id}.bin`, await terrainBytes(source)], [`${source.id}-walks.bin`, await walksBytes(source)]] as const;
    return Promise.all(files.map(async ([name, bytes]) => {
      await writeWhole(join(outDir, name), bytes);
      return { name, bytes: bytes.byteLength };
    }));
  }));
  return written.flat();
}

// `bun build/terrain/files.ts <outDir>`: the grids, written as the build writes them (through the cache).
if (import.meta.main) {
  const out = process.argv[2];
  if (!out) throw new Error("Usage: bun build/terrain/files.ts <outDir>");
  for (const { name, bytes } of await writeTerrains(out)) console.log(`${name}: ${bytes} B`);
}
