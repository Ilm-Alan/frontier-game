// Open ground for tests: each surface zone's height grid from the build's own generator (through its cache), never a
// built dist/. A test that asks such a zone's geometry, or starts its shard, provides the grids first.
import { provideTerrain, readTerrain, terrainOf } from "../../src/shared/terrain";
import { TERRAINS } from "../../build/terrain/zones";
import { terrainBytes } from "../../build/terrain/files";

export async function provideGrounds(): Promise<void> {
  for (const source of TERRAINS) if (!terrainOf(source.zone)) provideTerrain(source.zone, readTerrain(await terrainBytes(source)));
}
