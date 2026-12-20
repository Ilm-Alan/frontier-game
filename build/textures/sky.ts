import { join } from "node:path";
import { coarseMap } from "../../src/shared/earth-mips";
import { readKtx2Array, writeKtx2Array } from "../../src/shared/ktx2";
import { FAINT_STARS, SKY_FIELDS, STARS } from "../../src/shared/sky-data";
import { writeWhole } from "../core/cache";

const DATA = join(import.meta.dir, "../../assets/data");

export async function writeSky(outDir: string): Promise<readonly { id: string; bytes: number }[]> {
  const fields = new Uint8Array(await Bun.file(join(DATA, `${SKY_FIELDS.name}.ktx2`)).arrayBuffer());
  const stars = new Uint8Array(await Bun.file(join(DATA, `${STARS.name}.bin`)).arrayBuffer());
  const faint = new Uint8Array(await Bun.file(join(DATA, `${FAINT_STARS.name}.bin`)).arrayBuffer());
  const coarse = writeKtx2Array(coarseMap(readKtx2Array(fields.buffer as ArrayBuffer, SKY_FIELDS.name), SKY_FIELDS.coarse), "frontier sky coarse mip suffix");
  const files = [[`${SKY_FIELDS.name}.ktx2`, fields], [`${SKY_FIELDS.name}-coarse.ktx2`, coarse], [`${STARS.name}.bin`, stars], [`${FAINT_STARS.name}.bin`, faint]] as const;
  await Promise.all(files.map(([id, bytes]) => writeWhole(join(outDir, id), bytes)));
  return files.map(([id, bytes]) => ({ id, bytes: bytes.byteLength }));
}
