import type { MotionBatch } from "./entities";

const HEADER_BYTES = 12;
const MAX_INTEGER = Number.MAX_SAFE_INTEGER;
/** Owned compact bytes; transport may carry them as base64 without re-encoding the integer samples. */
export function encodeMotionWire({ at, m }: MotionBatch): Uint8Array<ArrayBuffer> {
  if (!Number.isFinite(at) || m.length > 0xffff_ffff) throw new Error("Invalid motion header");
  let size = HEADER_BYTES;
  for (const value of m) {
    if (!Number.isSafeInteger(value)) throw new Error("Invalid motion integer");
    const n = Math.abs(value);
    size += n < 64 ? 1 : n < 8192 ? 2 : n < 1_048_576 ? 3 : n < 134_217_728 ? 4 :
      n < 17_179_869_184 ? 5 : n < 2_199_023_255_552 ? 6 : n < 281_474_976_710_656 ? 7 : 8;
  }
  const bytes = new Uint8Array(size), header = new DataView(bytes.buffer);
  header.setFloat64(0, at, true);
  header.setUint32(8, m.length, true);
  let offset = HEADER_BYTES;
  for (let i = 0; i < m.length; i++) {
    const value = m[i]!;
    let magnitude = Math.abs(value);
    // Refs and ordinary deltas fit u32; bit shifts avoid division for the common wire path.
    if (magnitude <= 0xffffffff) {
      const first = ((magnitude & 63) << 1) | (value < 0 ? 1 : 0);
      magnitude >>>= 6;
      bytes[offset++] = first | (magnitude ? 0x80 : 0);
      while (magnitude) {
        const digit = magnitude & 127;
        magnitude >>>= 7;
        bytes[offset++] = digit | (magnitude ? 0x80 : 0);
      }
      continue;
    }
    // Larger safe integers retain arithmetic signed-magnitude encoding without narrowing.
    const first = (magnitude % 64) * 2 + (value < 0 ? 1 : 0);
    magnitude = Math.floor(magnitude / 64);
    bytes[offset++] = first | (magnitude ? 0x80 : 0);
    while (magnitude) {
      const digit = magnitude % 128;
      magnitude = Math.floor(magnitude / 128);
      bytes[offset++] = digit | (magnitude ? 0x80 : 0);
    }
  }
  return bytes;
}

/** Decodes a bounded, canonical signed-magnitude stream without narrowing integers to int32. */
export function decodeMotionWire(bytes: Uint8Array): MotionBatch {
  if (bytes.byteLength < HEADER_BYTES) throw new Error("Truncated motion header");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = view.getFloat64(0, true), count = view.getUint32(8, true);
  if (!Number.isFinite(at) || count > bytes.byteLength - HEADER_BYTES) throw new Error("Invalid motion header");
  const m = new Array<number>(count);
  let offset = HEADER_BYTES;
  for (let i = 0; i < count; i++) {
    if (offset === bytes.byteLength) throw new Error("Truncated motion integer");
    let byte = bytes[offset++]!;
    const negative = (byte & 1) !== 0;
    let magnitude = (byte & 0x7f) >>> 1, factor = 64;
    while (byte & 0x80) {
      if (offset === bytes.byteLength) throw new Error("Truncated motion integer");
      byte = bytes[offset++]!;
      const digit = byte & 0x7f;
      if (digit > Math.floor((MAX_INTEGER - magnitude) / factor)) throw new Error("Overflowing motion integer");
      magnitude += digit * factor;
      if (!(byte & 0x80) && digit === 0) throw new Error("Noncanonical motion integer");
      // Eight bytes already span all safe integer magnitudes; no ninth byte is canonical or safe.
      if ((byte & 0x80) && factor === 2 ** 48) throw new Error("Overflowing motion integer");
      factor *= 128;
    }
    if (negative && magnitude === 0) throw new Error("Noncanonical motion integer");
    m[i] = negative ? -magnitude : magnitude;
  }
  if (offset !== bytes.byteLength) throw new Error("Trailing motion bytes");
  return { at, m };
}
