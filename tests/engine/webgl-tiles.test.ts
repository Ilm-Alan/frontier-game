import { expect, spyOn, test } from "bun:test";
import * as assets from "../../src/engine/assets";
import { loadTiles } from "../../src/engine-gl/tiles";
import { coarseMap } from "../../src/shared/earth-mips";
import { readKtx2Array, writeKtx2Array } from "../../src/shared/ktx2";
import { PAINT_TILE, tileLayout } from "../../src/shared/recipes";

async function paintFiles() {
  const files = new Map<string, Uint8Array>();
  for (const name of Object.values(PAINT_TILE.assets)) {
    const bytes = await Bun.file(`assets/data/${name}.ktx2`).arrayBuffer();
    files.set(`${name}.ktx2`, new Uint8Array(bytes));
    files.set(`${name}-coarse.ktx2`, writeKtx2Array(coarseMap(readKtx2Array(bytes, name), PAINT_TILE.coarseSize), "paint fixture"));
  }
  return files;
}

function context(maxTexture: number) {
  const storage: { size: number; levels: number; layers: number }[] = [];
  const gl = {
    TEXTURE0: 100, TEXTURE_2D: 1, TEXTURE_2D_ARRAY: 2, TEXTURE_MIN_FILTER: 3, TEXTURE_MAG_FILTER: 4, TEXTURE_WRAP_S: 5, TEXTURE_WRAP_T: 6,
    REPEAT: 7, LINEAR: 8, LINEAR_MIPMAP_LINEAR: 9, CLAMP_TO_EDGE: 10, RGBA: 11, FLOAT: 12, MAX_TEXTURE_SIZE: 13,
    getParameter: () => maxTexture,
    getExtension: (name: string) => name === "EXT_texture_compression_bptc"
      ? { COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT: 14, COMPRESSED_RGBA_BPTC_UNORM_EXT: 15 } : null,
    createTexture: () => ({}), bindTexture() {}, texParameteri() {}, activeTexture() {}, texSubImage2D() {},
    texStorage3D: (_target: number, levels: number, _format: number, size: number, _height: number, layers: number) => { storage.push({ size, levels, layers }); },
    compressedTexSubImage3D(_target: number, level: number, _x: number, _y: number, _z: number, size: number) {
      expect(size).toBe(storage.at(-1)!.size >> level);
    },
  } as unknown as WebGL2RenderingContext;
  return { gl, storage };
}

for (const [maxTexture, coarse] of [[16384, false], [8192, true]] as const)
  test(`paint tiles use the ${coarse ? "coarse" : "full"} arrays where MAX_TEXTURE_SIZE is ${maxTexture}`, async () => {
    const files = await paintFiles(), requests: string[] = [];
    const fetch = spyOn(assets, "fetchAsset").mockImplementation(async name => {
      requests.push(name);
      return new Response(new Uint8Array(files.get(name)!).buffer);
    });
    try {
      const { gl, storage } = context(maxTexture), size = coarse ? PAINT_TILE.coarseSize : PAINT_TILE.size;
      await loadTiles(gl, { a: 0, b: 1 }, 2);
      expect(requests.sort()).toEqual(Object.values(PAINT_TILE.assets).map(name => `${name}${coarse ? "-coarse" : ""}.ktx2`).sort());
      expect(storage).toEqual([{ size, levels: Math.log2(size) + 1, layers: tileLayout().layers }, { size, levels: Math.log2(size) + 1, layers: tileLayout().layers }]);
    } finally {
      fetch.mockRestore();
    }
  });
