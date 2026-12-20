import { availableParallelism } from "node:os";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { BODY_RELIEF, LUNA_SEA_TONES, LUNA_TONE_CUTS } from "../../src/shared/look";
import { EARTH_MAPS } from "../../src/shared/earth-light";
import { coarseMap } from "../../src/shared/earth-mips";
import { BC7_FORMAT, readKtx2Array, writeKtx2Array } from "../../src/shared/ktx2";
import { temporaryOf, writeWhole } from "../core/cache";
import { assetFileReads } from "../core/asset-file";
import { generatorKey } from "../core/pack-key";
import { CERES_SOURCES, paintCeres } from "./ceres";
import { LUNA_SOURCES, paintLuna } from "./luna";
import { MARS_SOURCES, paintMars } from "./mars";
import { VENUS_SOURCES, paintVenus } from "./venus";

const ROOT = resolve(import.meta.dir, "../..");
const CACHE = join(ROOT, ".generated/assets/textures");

/**
 * Mars (layer 0), Venus (layer 1), Ceres (layer 2) and Luna (layer 3) as the sky binds them: one sRGB BC7 array, a
 * quarter of their RGBA8 texels on the GPU. Their fields are block-compressed like Earth's measured maps (about 1.5 of
 * 255 RMS on Mars's packed channels, 0.6 on Venus's); every mip is averaged in linear light, as the GPU's own mips of
 * an sRGB map were.
 */
export const ROCK_SURFACES = { name: "rock-surfaces", layers: [() => paintMars(4096, 2048), () => paintVenus(4096, 2048), () => paintCeres(4096, 2048), () => paintLuna(4096, 2048)] } as const;
/** Earth's measured maps are raw BC7 KTX2; no runtime codec assets are shipped. */
export const EARTH_FILES = EARTH_MAPS.map(name => `assets/data/${name}.ktx2`);
/**
 * Writes `rock-surfaces.ktx2` (with its coarse mip suffix) for Mars, Venus, Ceres and Luna from
 * .generated/assets/textures/<id>-<hash>.ktx2; the hash covers this module's code, the measured source grids and the
 * data it reads (build/core/pack-key.ts `generatorKey`), so a content edit does not repaint them. Also publishes
 * Earth's full maps and exact coarse mip suffixes.
 */
export async function writeBodies(outDir: string): Promise<readonly { id: string; bytes: number }[]> {
  const hash = await generatorKey({ id: "bodies", entry: "build/textures/bodies.ts", extra: [...MARS_SOURCES, ...VENUS_SOURCES, ...CERES_SOURCES, ...LUNA_SOURCES],
    reads: () => ({ ...assetFileReads(), BODY_RELIEF, LUNA_TONE_CUTS, LUNA_SEA_TONES }) });
  await mkdir(CACHE, { recursive: true });
  await mkdir(outDir, { recursive: true });
  const existing = await readdir(CACHE);
  const earth = Promise.all(EARTH_FILES.map(async source => {
    const bytes = new Uint8Array(await Bun.file(join(ROOT, source)).arrayBuffer());
    const name = basename(source), coarseName = name.replace(/\.ktx2$/, "-coarse.ktx2");
    const coarse = writeKtx2Array(coarseMap(readKtx2Array(bytes.buffer as ArrayBuffer, name)), "frontier Earth coarse mip suffix");
    await Promise.all([writeWhole(join(outDir, name), bytes), writeWhole(join(outDir, coarseName), coarse)]);
    return [{ id: name, bytes: bytes.byteLength }, { id: coarseName, bytes: coarse.byteLength }];
  }));
  const rocks = (async () => {
    const file = join(CACHE, `${ROCK_SURFACES.name}-${hash}.ktx2`);
    if (!(await Bun.file(file).exists())) {
      await Bun.write(temporaryOf(file), await encodeRockSurfaces());
      await rename(temporaryOf(file), file);
      const stale = new RegExp(`^${ROCK_SURFACES.name}-[0-9a-f]{64}\\.ktx2$`);
      await Promise.all(existing.filter(name => stale.test(name) && join(CACHE, name) !== file).map(name => rm(join(CACHE, name), { force: true })));
    }
    const bytes = new Uint8Array(await Bun.file(file).arrayBuffer()), name = `${ROCK_SURFACES.name}.ktx2`, coarseName = `${ROCK_SURFACES.name}-coarse.ktx2`;
    const coarse = writeKtx2Array(coarseMap(readKtx2Array(bytes.buffer as ArrayBuffer, name)), "frontier rock surfaces coarse mip suffix");
    await Promise.all([writeWhole(join(outDir, name), bytes), writeWhole(join(outDir, coarseName), coarse)]);
    return [{ id: name, bytes: bytes.byteLength }, { id: coarseName, bytes: coarse.byteLength }];
  })();
  return [...(await rocks), ...(await earth).flat()];
}

/** The linear value of each stored sRGB code, and the stored code (0 … 255, unrounded) of a linear value. */
const SRGB_LINEAR = Float32Array.from({ length: 256 }, (_, c) => c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
const storedOf = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255;
/** Rows a block-encoding job takes: a level's band, so the pool shares level 0 among its workers. */
const BAND_ROWS = 128;

/**
 * Mars, Venus and Ceres painted, every mip made, each band of each level of each layer encoded on a pool of BC7 workers
 * (tools/tiles/bc-worker.ts, one a core up to 8), and written as one sRGB KTX2 array, each level's layers contiguous.
 */
async function encodeRockSurfaces(): Promise<Uint8Array> {
  const painted = await Promise.all(ROCK_SURFACES.layers.map(paint => paint()));
  const { width, height } = painted[0]!;
  if (painted.some(layer => layer.width !== width || layer.height !== height || layer.channels !== 4))
    throw new Error(`${ROCK_SURFACES.name}: layers must be RGBA of one size`);
  // Each layer's levels as stored codes (floats, quantised once by the block): RGB averaged in linear light, alpha as is.
  const levels = painted.map(({ data }) => {
    const stored: Float32Array[] = [Float32Array.from(data)];
    let linear = Float32Array.from(data, (v, i) => (i & 3) === 3 ? v : SRGB_LINEAR[v]!), w = width, h = height;
    while (w > 1 || h > 1) {
      const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1), next = new Float32Array(nw * nh * 4), out = new Float32Array(nw * nh * 4);
      for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) for (let c = 0; c < 4; c++) {
        const x0 = Math.min(2 * x, w - 1), x1 = Math.min(2 * x + 1, w - 1), y0 = Math.min(2 * y, h - 1), y1 = Math.min(2 * y + 1, h - 1);
        const v = (linear[(y0 * w + x0) * 4 + c]! + linear[(y0 * w + x1) * 4 + c]! + linear[(y1 * w + x0) * 4 + c]! + linear[(y1 * w + x1) * 4 + c]!) / 4;
        next[(y * nw + x) * 4 + c] = v;
        out[(y * nw + x) * 4 + c] = c === 3 ? v : storedOf(v);
      }
      stored.push(out);
      linear = next; w = nw; h = nh;
    }
    return stored;
  });
  const jobs: { level: number; layer: number; data: Float32Array; width: number; height: number }[] = [];
  levels[0]!.forEach((_, level) => {
    const w = Math.max(1, width >> level), h = Math.max(1, height >> level);
    for (let layer = 0; layer < levels.length; layer++)
      for (let y = 0; y < h; y += BAND_ROWS) {
        const rows = Math.min(BAND_ROWS, h - y);
        jobs.push({ level, layer, data: levels[layer]![level]!.subarray(y * w * 4, (y + rows) * w * 4), width: w, height: rows });
      }
  });
  const blocks: Uint8Array[] = new Array(jobs.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(8, availableParallelism()) }, () => new Worker(new URL("../../tools/tiles/bc-worker.ts", import.meta.url).href));
  try {
    await Promise.all(workers.map(worker => {
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      worker.onerror = event => reject(new Error(`${ROCK_SURFACES.name} block encoder: ${event.message}`));
      const post = (): void => {
        if (next >= jobs.length) return resolve();
        const id = next++, { data, width: w, height: h } = jobs[id]!;
        worker.onmessage = ({ data: encoded }: MessageEvent<Uint8Array>) => { blocks[id] = encoded; post(); };
        worker.postMessage({ data: data.slice(), width: w, height: h });
      };
      post();
      return promise;
    }));
  } finally {
    for (const worker of workers) worker.terminate();
  }
  // Jobs run level by level, layer by layer, band by band: concatenated in that order, each level's layers lie contiguous.
  const encoded = levels[0]!.map((_, level) => {
    const parts = jobs.flatMap((job, id) => (job.level === level ? [blocks[id]!] : []));
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of parts) { out.set(part, offset); offset += part.length; }
    return out;
  });
  return writeKtx2Array({ vkFormat: BC7_FORMAT.srgb, width, height, layers: levels.length, levels: encoded }, "frontier build/textures/bodies.ts");
}

if (import.meta.main) {
  const out = process.argv[2];
  if (!out) throw new Error("Usage: bun build/textures/bodies.ts <outDir>");
  for (const { id, bytes } of await writeBodies(out)) console.log(`${id}: ${bytes} B`);
}
