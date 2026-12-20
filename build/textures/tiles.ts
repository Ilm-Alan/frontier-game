import { join } from "node:path";
import { PAINT_TILE } from "../../src/shared/recipes";
import { coarseMap } from "../../src/shared/earth-mips";
import { readKtx2Array, writeKtx2Array } from "../../src/shared/ktx2";
import { writeWhole } from "../core/cache";

const DATA = join(import.meta.dir, "../../assets/data");

export async function writeTiles(outDir: string): Promise<readonly { id: string; bytes: number }[]> {
  const names = Object.values(PAINT_TILE.assets);
  const files = await Promise.all(names.map(async name => {
    const bytes = new Uint8Array(await Bun.file(join(DATA, `${name}.ktx2`)).arrayBuffer());
    const coarse = writeKtx2Array(coarseMap(readKtx2Array(bytes.buffer as ArrayBuffer, name), PAINT_TILE.coarseSize), "frontier paint coarse mip suffix");
    const fullId = `${name}.ktx2`, coarseId = `${name}-coarse.ktx2`;
    await Promise.all([writeWhole(join(outDir, fullId), bytes), writeWhole(join(outDir, coarseId), coarse)]);
    return [{ id: fullId, bytes: bytes.byteLength }, { id: coarseId, bytes: coarse.byteLength }];
  }));
  return files.flat();
}
