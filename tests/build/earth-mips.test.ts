import { expect, test } from "bun:test";
import { coarseMap } from "../../src/shared/earth-mips";
import { BC7_FORMAT, readKtx2Array, writeKtx2Array, type Ktx2Array } from "../../src/shared/ktx2";

function fixture(width: number, height: number, layers: number, vkFormat: number): Ktx2Array {
  const levels = Array.from({ length: Math.floor(Math.log2(Math.max(width, height))) + 1 }, (_, mip) => {
    const length = Math.ceil(Math.max(1, width >> mip) / 4) * Math.ceil(Math.max(1, height >> mip) / 4) * 16 * layers;
    return Uint8Array.from({ length }, (_, i) => (i * 17 + mip * 59) & 255);
  });
  return { width, height, size: width, layers, vkFormat, levels };
}

test("coarse KTX2 wrapping preserves BC7 transfer format, every layer and exact block bytes", () => {
  for (const format of [BC7_FORMAT.unorm, BC7_FORMAT.srgb]) {
    const source = fixture(1025, 777, 3, format), coarse = coarseMap(source);
    const bytes = writeKtx2Array(coarse, "coarse fixture");
    const decoded = readKtx2Array(bytes.buffer as ArrayBuffer, "coarse fixture");
    expect([decoded.width, decoded.height, decoded.layers, decoded.vkFormat]).toEqual([512, 388, 3, format]);
    expect(decoded.levels).toEqual(source.levels.slice(1));
    for (const [mip, level] of coarse.levels.entries()) expect(level).toBe(source.levels[mip + 1]!);
  }
});

