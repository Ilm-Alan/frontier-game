import { describe, expect, test } from "bun:test";
import { bc7SourceFormat, bc7TextureFormat, writeBc7Texture } from "../../src/engine/bc7";
import { ANCHOR2, ANCHOR3A, ANCHOR3B, decodeBc7, PARTITION2, PARTITION3 } from "../../src/shared/bc7";
import { BC7_FORMAT, readKtx2Array, writeKtx2Array, type Ktx2Array } from "../../src/shared/ktx2";

/** Independent bitstream writer and per-pixel reference arithmetic, including modes the paint encoder never uses. */
function fixture(mode: number, partition: number, rotation = 0, selector = 0): { blocks: Uint8Array; pixels: Uint8Array } {
  const layout = [
    [3, 4, 0, 3], [2, 6, 0, 3], [3, 5, 0, 2], [2, 7, 0, 2],
    [1, 5, 6, 2], [1, 7, 8, 2], [1, 7, 7, 4], [2, 5, 5, 2],
  ] as const;
  const [count, colorBits, alphaBits, indexBits] = layout[mode]!;
  const blocks = new Uint8Array(16), endpoints: number[][] = [], primary: number[] = [], secondary: number[] = [], subsets: number[] = [];
  let position = 0;
  const put = (value: number, count: number): void => {
    for (let bit = 0; bit < count; bit++, position++) blocks[position >>> 3]! |= ((value >>> bit) & 1) << (position & 7);
  };
  put(1 << mode, mode + 1);
  if (count > 1) put(partition, mode === 0 ? 4 : 6);
  if (mode === 4 || mode === 5) put(rotation, 2);
  if (mode === 4) put(selector, 1);
  for (let e = 0; e < count * 2; e++) endpoints.push([0, 0, 0, 255]);
  for (let channel = 0; channel < 3; channel++) for (let e = 0; e < endpoints.length; e++) {
    const code = (7 + e * 13 + channel * 19 + partition) % (1 << colorBits);
    endpoints[e]![channel] = code;
    put(code, colorBits);
  }
  if (alphaBits) for (let e = 0; e < endpoints.length; e++) {
    const code = (5 + e * 29 + partition) % (1 << alphaBits);
    endpoints[e]![3] = code;
    put(code, alphaBits);
  }
  const pbits = mode === 0 || mode === 1 || mode === 3 || mode === 6 || mode === 7;
  if (pbits) for (let e = 0; e < endpoints.length; e += mode === 1 ? 2 : 1) put(((mode === 1 ? e / 2 : e) + partition) % 2, 1);
  for (let e = 0; e < endpoints.length; e++) for (let c = 0; c < (alphaBits ? 4 : 3); c++) {
    const bits = (c === 3 ? alphaBits : colorBits) + Number(pbits);
    const p = ((mode === 1 ? Math.floor(e / 2) : e) + partition) % 2;
    const code = pbits ? endpoints[e]![c]! * 2 + p : endpoints[e]![c]!;
    // Repeating the bit string is independent of the decoder's shift/OR endpoint expansion.
    endpoints[e]![c] = Number.parseInt(code.toString(2).padStart(bits, "0").repeat(2).slice(0, 8), 2);
  }
  for (let pixel = 0; pixel < 16; pixel++) {
    const subset = count === 1 ? 0 : count === 2 ? (PARTITION2[partition]! >>> pixel) & 1 : (PARTITION3[partition]! >>> (2 * pixel)) & 3;
    subsets.push(subset);
    const anchor = subset === 0 ? 0 : count === 2 ? ANCHOR2[partition]! : subset === 1 ? ANCHOR3A[partition]! : ANCHOR3B[partition]!;
    const bits = indexBits - Number(pixel === anchor), index = (pixel * 3 + partition + 1) % (1 << bits);
    primary.push(index);
    put(index, bits);
  }
  if (mode === 4 || mode === 5) for (let pixel = 0; pixel < 16; pixel++) {
    const bits = (mode === 4 ? 3 : 2) - Number(pixel === 0), index = (pixel * 5 + 2) % (1 << bits);
    secondary.push(index);
    put(index, bits);
  }
  expect(position).toBe(128);
  const weights: Record<number, number[]> = {
    2: [0, 21, 43, 64], 3: [0, 9, 18, 27, 37, 46, 55, 64],
    4: [0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64],
  };
  const pixels = new Uint8Array(64);
  for (let pixel = 0; pixel < 16; pixel++) {
    const first = endpoints[subsets[pixel]! * 2]!, last = endpoints[subsets[pixel]! * 2 + 1]!;
    for (let c = 0; c < 4; c++) {
      let bits = indexBits, index = primary[pixel]!;
      if (mode === 4 || mode === 5) {
        const useSecond = c === 3 ? selector === 0 : selector === 1;
        if (useSecond) { bits = mode === 4 ? 3 : 2; index = secondary[pixel]!; }
      }
      const weight = weights[bits]![index]!;
      pixels[pixel * 4 + c] = Math.floor((first[c]! * (64 - weight) + last[c]! * weight + 32) / 64);
    }
    if (rotation) {
      const a = pixel * 4 + 3, channel = pixel * 4 + rotation - 1, saved = pixels[channel]!;
      pixels[channel] = pixels[a]!;
      pixels[a] = saved;
    }
  }
  return { blocks, pixels };
}

describe("direct BC7 runtime", () => {
  for (let mode = 0; mode < 8; mode++) test(`mode ${mode}: every partition, rotation and index selector`, () => {
    const partitions = mode === 0 ? 16 : mode === 1 || mode === 2 || mode === 3 || mode === 7 ? 64 : 1;
    for (let partition = 0; partition < partitions; partition++) for (let rotation = 0; rotation < (mode === 4 || mode === 5 ? 4 : 1); rotation++) {
      for (let selector = 0; selector < (mode === 4 ? 2 : 1); selector++) {
        const { blocks, pixels } = fixture(mode, partition, rotation, selector);
        expect({ mode, partition, rotation, selector, pixels: decodeBc7(blocks, 4, 4) }).toEqual({ mode, partition, rotation, selector, pixels });
      }
    }
  });

  test("fixed mode-six vectors expand the shared endpoint p-bits exactly", () => {
    const white = Uint8Array.of(0xc0, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01, 0, 0, 0, 0, 0, 0, 0);
    expect(decodeBc7(white, 4, 4)).toEqual(new Uint8Array(64).fill(255));
    const black = Uint8Array.of(0x40, 0, 0, 0, 0, 0, 0xfe, 0x7f, 0, 0, 0, 0, 0, 0, 0, 0);
    expect(decodeBc7(black, 1, 1)).toEqual(Uint8Array.of(0, 0, 0, 254));
  });

  test("reserved mode returns transparent black, including cropped mip tails and array layers", () => {
    expect(decodeBc7(new Uint8Array(32), 2, 1, 2)).toEqual(new Uint8Array(16));
    expect(() => decodeBc7(new Uint8Array(15), 4, 4)).toThrow("byte length");
  });

  test("block rows, cropped edge blocks and array layers retain their texel order", () => {
    const one = fixture(6, 0), two = fixture(5, 0, 3), blocks = new Uint8Array(64);
    blocks.set(one.blocks, 0); blocks.set(two.blocks, 16); blocks.set(two.blocks, 32); blocks.set(one.blocks, 48);
    const decoded = decodeBc7(blocks, 5, 3, 2);
    for (let layer = 0; layer < 2; layer++) for (let y = 0; y < 3; y++) for (let x = 0; x < 5; x++) {
      const source = (layer === 0 ? x < 4 : x >= 4) ? one.pixels : two.pixels;
      expect(decoded.subarray(((layer * 3 + y) * 5 + x) * 4, ((layer * 3 + y) * 5 + x + 1) * 4))
        .toEqual(source.subarray((y * 4 + x % 4) * 4, (y * 4 + x % 4 + 1) * 4));
    }
  });

  for (const compressed of [false, true]) test(`${compressed ? "BC" : "core RGBA8"} formats and mip uploads preserve transfer and physical extent`, () => {
    const writes: Parameters<GPUQueue["writeTexture"]>[] = [];
    const device = { features: { has: (feature: GPUFeatureName) => compressed && feature === "texture-compression-bc" },
      queue: { writeTexture(...write: Parameters<GPUQueue["writeTexture"]>) { writes.push(write); } } } as unknown as GPUDevice;
    expect(bc7TextureFormat(device)).toBe(compressed ? "bc7-rgba-unorm" : "rgba8unorm");
    expect(bc7TextureFormat(device, true)).toBe(compressed ? "bc7-rgba-unorm-srgb" : "rgba8unorm-srgb");
    const block = fixture(6, 0).blocks, source: Ktx2Array = {
      vkFormat: BC7_FORMAT.srgb, width: 4, height: 4, size: 4, layers: 2,
      levels: Array.from({ length: 3 }, () => { const bytes = new Uint8Array(32); bytes.set(block); bytes.set(block, 16); return bytes; }),
    };
    expect(bc7SourceFormat(device, source)).toBe(bc7TextureFormat(device, true));
    const texture = { format: bc7SourceFormat(device, source) } as GPUTexture;
    writeBc7Texture(device, texture, source);
    expect(writes).toHaveLength(3);
    for (let level = 0; level < 3; level++) {
      const [destination, data, layout, size] = writes[level]!, width = Math.max(1, 4 >> level), height = Math.max(1, 4 >> level);
      expect(destination).toEqual({ texture, mipLevel: level });
      expect(layout).toEqual(compressed ? { bytesPerRow: 16, rowsPerImage: 1 } : { bytesPerRow: width * 4, rowsPerImage: height });
      expect(size).toEqual(compressed ? [4, 4, 2] : [width, height, 2]);
      if (compressed) expect(data).toBe(source.levels[level]!);
      else expect(data).toEqual(decodeBc7(source.levels[level]!, width, height, 2));
    }
  });

  test("rectangular map KTX2 stores raw blocks and normalizes the non-array layer count", () => {
    const levels = [new Uint8Array(32), new Uint8Array(16), new Uint8Array(16), new Uint8Array(16)];
    const bytes = writeKtx2Array({ vkFormat: BC7_FORMAT.unorm, width: 8, height: 4, layers: 1, levels }, "BC7 test");
    expect(new DataView(bytes.buffer).getUint32(32, true)).toBe(0);
    const file = readKtx2Array(bytes.buffer as ArrayBuffer, "map");
    expect([file.width, file.height, file.layers]).toEqual([8, 4, 1]);
    expect(file.levels).toEqual(levels);
  });
});
