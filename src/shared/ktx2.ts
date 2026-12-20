// Direct BC7 KTX2 maps and arrays: full mip chains, each level's layers contiguous, no file supercompression.
// HTTP supplies wire compression. Devices without BC decode the same block bytes to RGBA8.

const IDENTIFIER = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
/** KTX2's Vulkan format numbers. */
export const BC7_FORMAT = { unorm: 145, srgb: 146 } as const;

/** `size` is the width used by the square paint-array consumer; map consumers use explicit width and height. */
export interface Ktx2Array { vkFormat: number; width: number; height: number; size: number; layers: number; levels: Uint8Array[] }

/** The file. Its data format descriptor is the basic one for BC7 (one 128-bit sample). */
export function writeKtx2Array({ vkFormat, width, height, layers, levels }: Omit<Ktx2Array, "size">, writer: string): Uint8Array {
  const dfdLength = 4 + 24 + 16;
  const kv = new TextEncoder().encode(`KTXwriter\0${writer}\0`), kvdLength = 4 + kv.length + ((4 - (kv.length % 4)) % 4);
  const dfdOffset = 80 + 24 * levels.length, kvdOffset = dfdOffset + dfdLength;
  // Level data, aligned to 16 bytes (a block), smallest level first.
  let offset = Math.ceil((kvdOffset + kvdLength) / 16) * 16;
  const offsets: number[] = new Array(levels.length);
  for (let level = levels.length - 1; level >= 0; level--) { offsets[level] = offset; offset += levels[level]!.length; }
  const bytes = new Uint8Array(offset), view = new DataView(bytes.buffer);
  bytes.set(IDENTIFIER);
  // vkFormat, typeSize, width, height, depth, layerCount, faceCount, levelCount, supercompression.
  [vkFormat, 1, width, height, 0, layers === 1 ? 0 : layers, 1, levels.length, 0].forEach((value, i) => view.setUint32(12 + 4 * i, value, true));
  view.setUint32(48, dfdOffset, true);
  view.setUint32(52, dfdLength, true);
  view.setUint32(56, kvdOffset, true);
  view.setUint32(60, kvdLength, true);
  levels.forEach((data, level) => {
    view.setBigUint64(80 + 24 * level, BigInt(offsets[level]!), true);
    view.setBigUint64(88 + 24 * level, BigInt(data.length), true);
    view.setBigUint64(96 + 24 * level, BigInt(data.length), true);
    bytes.set(data, offsets[level]!);
  });
  // Data format descriptor: total size, then the basic block (vendor 0, type 0, version 2): BC7's model, its primaries,
  // its transfer (sRGB 2, linear 1), its 4 × 4 block of 16 bytes and one sample covering all 128 bits.
  view.setUint32(dfdOffset, dfdLength, true);
  view.setUint16(dfdOffset + 8, 2, true);
  view.setUint16(dfdOffset + 10, 24 + 16, true);
  bytes.set([134, 1, vkFormat === BC7_FORMAT.srgb ? 2 : 1, 0, 3, 3, 0, 0, 16], dfdOffset + 12);
  bytes[dfdOffset + 28 + 2] = 127;
  view.setUint32(dfdOffset + 28 + 12, 0xffffffff, true);
  view.setUint32(kvdOffset, kv.length, true);
  bytes.set(kv, kvdOffset + 4);
  return bytes;
}

/** A directly stored BC7 map or array, with zero KTX2 layerCount normalized to one 2D layer. */
export function readKtx2Array(buffer: ArrayBuffer, name: string): Ktx2Array {
  const view = new DataView(buffer), field = (i: number) => view.getUint32(12 + 4 * i, true);
  if (buffer.byteLength < 80 || IDENTIFIER.some((byte, i) => view.getUint8(i) !== byte)) throw new Error(`${name}: not a KTX2 file`);
  const [vkFormat, width, height, depth, faces, levelCount, scheme] = [field(0), field(2), field(3), field(4), field(6), field(7), field(8)];
  const layers = Math.max(1, field(5));
  if ((vkFormat !== BC7_FORMAT.unorm && vkFormat !== BC7_FORMAT.srgb) || width < 1 || height < 1 || depth !== 0 || faces !== 1 || scheme !== 0
    || levelCount < 1 || levelCount > Math.floor(Math.log2(Math.max(width, height))) + 1 || 80 + levelCount * 24 > buffer.byteLength)
    throw new Error(`${name}: expected a directly stored 2D BC7 KTX2 map or array`);
  const levels = Array.from({ length: levelCount }, (_, level) => {
    const offset = Number(view.getBigUint64(80 + 24 * level, true)), length = Number(view.getBigUint64(88 + 24 * level, true));
    const expected = Math.ceil(Math.max(1, width >> level) / 4) * Math.ceil(Math.max(1, height >> level) / 4) * 16 * layers;
    if (offset % 16 !== 0 || length !== expected || offset + length > buffer.byteLength)
      throw new Error(`${name}: invalid BC7 mip ${level} byte range`);
    return new Uint8Array(buffer, offset, length);
  });
  return { vkFormat, width, height, size: width, layers, levels };
}

