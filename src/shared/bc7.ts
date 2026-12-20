// BC7 bit layout, partition/fix-up tables and integer interpolation from the Direct3D BC7 format specification:
// https://learn.microsoft.com/en-us/windows/win32/direct3d11/bc7-format
// https://learn.microsoft.com/en-us/windows/win32/direct3d11/bc7-format-mode-reference
// Shared with the offline encoder; decoding preserves the stored (linear or sRGB-encoded) bytes, including alpha.
export const WEIGHTS: Readonly<Record<number, Uint8Array>> = {
  2: Uint8Array.of(0, 21, 43, 64),
  3: Uint8Array.of(0, 9, 18, 27, 37, 46, 55, 64),
  4: Uint8Array.of(0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64),
};
/** Bit i is pixel i's subset in each two-subset partition. */
export const PARTITION2 = Uint16Array.of(
  0xcccc, 0x8888, 0xeeee, 0xecc8, 0xc880, 0xfeec, 0xfec8, 0xec80, 0xc800, 0xffec, 0xfe80, 0xe800, 0xffe8, 0xff00, 0xfff0, 0xf000,
  0xf710, 0x008e, 0x7100, 0x08ce, 0x008c, 0x7310, 0x3100, 0x8cce, 0x088c, 0x3110, 0x6666, 0x366c, 0x17e8, 0x0ff0, 0x718e, 0x399c,
  0xaaaa, 0xf0f0, 0x5a5a, 0x33cc, 0x3c3c, 0x55aa, 0x9696, 0xa55a, 0x73ce, 0x13c8, 0x324c, 0x3bdc, 0x6996, 0xc33c, 0x9966, 0x0660,
  0x0272, 0x04e4, 0x4e40, 0x2720, 0xc936, 0x936c, 0x39c6, 0x639c, 0x9336, 0x9cc6, 0x817e, 0xe718, 0xccf0, 0x0fcc, 0x7744, 0xee22,
);
/** Bits 2i and 2i+1 are pixel i's subset in each three-subset partition. */
export const PARTITION3 = Uint32Array.of(
  0xaa685050, 0x6a5a5040, 0x5a5a4200, 0x5450a0a8, 0xa5a50000, 0xa0a05050, 0x5555a0a0, 0x5a5a5050,
  0xaa550000, 0xaa555500, 0xaaaa5500, 0x90909090, 0x94949494, 0xa4a4a4a4, 0xa9a59450, 0x2a0a4250,
  0xa5945040, 0x0a425054, 0xa5a5a500, 0x55a0a0a0, 0xa8a85454, 0x6a6a4040, 0xa4a45000, 0x1a1a0500,
  0x0050a4a4, 0xaaa59090, 0x14696914, 0x69691400, 0xa08585a0, 0xaa821414, 0x50a4a450, 0x6a5a0200,
  0xa9a58000, 0x5090a0a8, 0xa8a09050, 0x24242424, 0x00aa5500, 0x24924924, 0x24499224, 0x50a50a50,
  0x500aa550, 0xaaaa4444, 0x66660000, 0xa5a0a5a0, 0x50a050a0, 0x69286928, 0x44aaaa44, 0x66666600,
  0xaa444444, 0x54a854a8, 0x95809580, 0x96969600, 0xa85454a8, 0x80959580, 0xaa141414, 0x96960000,
  0xaaaa1414, 0xa05050a0, 0xa0a5a5a0, 0x96000000, 0x40804080, 0xa9a8a9a8, 0xaaaaaa44, 0x2a4a5254,
);
/** The fix-up indices whose most significant index bit is omitted. Subset zero always anchors at pixel zero. */
export const ANCHOR2 = Uint8Array.of(
  15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 2, 8, 2, 2, 8, 8, 15, 2, 8, 2, 2, 8, 8, 2, 2,
  15, 15, 6, 8, 2, 8, 15, 15, 2, 8, 2, 2, 2, 15, 15, 6, 6, 2, 6, 8, 15, 15, 2, 2, 15, 15, 15, 15, 15, 2, 2, 15,
);
export const ANCHOR3A = Uint8Array.of(
  3, 3, 15, 15, 8, 3, 15, 15, 8, 8, 6, 6, 6, 5, 3, 3, 3, 3, 8, 15, 3, 3, 6, 10, 5, 8, 8, 6, 8, 5, 15, 15,
  8, 15, 3, 5, 6, 10, 8, 15, 15, 3, 15, 5, 15, 15, 15, 15, 3, 15, 5, 5, 5, 8, 5, 10, 5, 10, 8, 13, 15, 12, 3, 3,
);
export const ANCHOR3B = Uint8Array.of(
  15, 8, 8, 3, 15, 15, 3, 8, 15, 15, 15, 15, 15, 15, 15, 8, 15, 8, 15, 3, 15, 8, 15, 8, 3, 15, 6, 10, 15, 15, 10, 8,
  15, 3, 15, 10, 10, 8, 9, 10, 6, 15, 8, 15, 3, 6, 6, 8, 15, 3, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 3, 15, 15, 8,
);
const SUBSETS = [3, 2, 3, 2, 1, 1, 1, 2] as const;
const COLOR_BITS = [4, 6, 5, 7, 5, 7, 7, 5] as const;
const ALPHA_BITS = [0, 0, 0, 0, 6, 8, 7, 5] as const;
const INDEX_BITS = [3, 3, 2, 2, 2, 2, 4, 2] as const;

/** All eight BC7 modes to row-major RGBA8, every layer contiguous. Scratch is retained across blocks of the call. */
export function decodeBc7(data: Uint8Array, width: number, height: number, layers = 1): Uint8Array {
  const columns = Math.ceil(width / 4), rows = Math.ceil(height / 4);
  if (data.length !== columns * rows * layers * 16) throw new Error("BC7 level byte length does not match its extent");
  const output = new Uint8Array(width * height * layers * 4), endpoints = new Uint8Array(24);
  const indices = new Uint8Array(16), secondary = new Uint8Array(16), subsets = new Uint8Array(16);
  let position = 0;
  const take = (bits: number): number => {
    const byte = position >>> 3, shift = position & 7;
    const value = ((data[byte]! | (data[byte + 1]! << 8)) >>> shift) & ((1 << bits) - 1);
    position += bits;
    return value;
  };
  for (let layer = 0; layer < layers; layer++) for (let by = 0; by < rows; by++) for (let bx = 0; bx < columns; bx++) {
    const block = ((layer * rows + by) * columns + bx) * 16;
    position = block * 8;
    let mode = 0;
    while (mode < 8 && take(1) === 0) mode++;
    // A reserved all-zero mode decodes to transparent black, as hardware does.
    if (mode === 8) continue;
    const count = SUBSETS[mode]!, colorBits = COLOR_BITS[mode]!, alphaBits = ALPHA_BITS[mode]!;
    const partition = count === 1 ? 0 : take(mode === 0 ? 4 : 6);
    const separate = mode === 4 || mode === 5, rotation = separate ? take(2) : 0;
    const selector = mode === 4 ? take(1) : 0, endpointCount = count * 2;
    for (let channel = 0; channel < 3; channel++) for (let e = 0; e < endpointCount; e++) endpoints[e * 4 + channel] = take(colorBits);
    for (let e = 0; e < endpointCount; e++) endpoints[e * 4 + 3] = alphaBits ? take(alphaBits) : 255;
    const pbits = mode === 0 || mode === 1 || mode === 3 || mode === 6 || mode === 7;
    if (pbits) {
      for (let e = 0; e < endpointCount;) {
        const bit = take(1), shared = mode === 1 ? 2 : 1;
        for (let k = 0; k < shared; k++, e++) for (let channel = 0; channel < (alphaBits ? 4 : 3); channel++) {
          const at = e * 4 + channel;
          endpoints[at] = (endpoints[at]! << 1) | bit;
        }
      }
    }
    for (let e = 0; e < endpointCount; e++) for (let channel = 0; channel < (alphaBits ? 4 : 3); channel++) {
      const bits = (channel === 3 ? alphaBits : colorBits) + Number(pbits), at = e * 4 + channel;
      const shifted = endpoints[at]! << (8 - bits);
      endpoints[at] = shifted | (shifted >>> bits);
    }
    for (let pixel = 0; pixel < 16; pixel++) {
      const subset = count === 1 ? 0 : count === 2 ? (PARTITION2[partition]! >>> pixel) & 1 : (PARTITION3[partition]! >>> (pixel * 2)) & 3;
      subsets[pixel] = subset;
      const anchor = subset === 0 ? 0 : count === 2 ? ANCHOR2[partition]! : subset === 1 ? ANCHOR3A[partition]! : ANCHOR3B[partition]!;
      indices[pixel] = take(INDEX_BITS[mode]! - Number(pixel === anchor));
    }
    if (separate) for (let pixel = 0; pixel < 16; pixel++) secondary[pixel] = take((mode === 4 ? 3 : 2) - Number(pixel === 0));
    const colorWeights = WEIGHTS[separate && selector ? 3 : INDEX_BITS[mode]!]!;
    const alphaWeights = WEIGHTS[separate ? (mode === 4 && !selector ? 3 : 2) : INDEX_BITS[mode]!]!;
    for (let y = 0; y < Math.min(4, height - by * 4); y++) for (let x = 0; x < Math.min(4, width - bx * 4); x++) {
      const pixel = y * 4 + x, e = subsets[pixel]! * 8;
      const to = ((layer * height + by * 4 + y) * width + bx * 4 + x) * 4;
      const colorWeight = colorWeights[separate && selector ? secondary[pixel]! : indices[pixel]!]!;
      const alphaWeight = alphaWeights[separate && !selector ? secondary[pixel]! : indices[pixel]!]!;
      for (let channel = 0; channel < 4; channel++) {
        const weight = channel === 3 ? alphaWeight : colorWeight;
        output[to + channel] = ((64 - weight) * endpoints[e + channel]! + weight * endpoints[e + 4 + channel]! + 32) >>> 6;
      }
      if (rotation) {
        const value = output[to + rotation - 1]!;
        output[to + rotation - 1] = output[to + 3]!;
        output[to + 3] = value;
      }
    }
  }
  return output;
}
