// One encoder for every shipped raster: sharp 0.35.4 (libvips 8.18.6, libwebp 1.6.0), pinned exactly.
// Its output is byte-stable across processes, parallelism and CPU architecture (P5 §4).
// It reads no content, so the painters that encode through it (the effect flipbooks, the bodies' maps) are cached
// by their own sources; the painted UI art, which content names, is build/client/raster.ts.
import sharp, { type WebpOptions } from "sharp";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";

sharp.cache(false);

export type WebpEncoding = { kind: "lossy"; quality: number } | { kind: "lossless"; quality?: number; exact?: boolean };
export interface Pixels { data: Uint8Array; width: number; height: number; channels: 1 | 3 | 4 }
export interface RasterResult { bytes: number; sha256: string; width: number; height: number }

export function webpOptions(encoding: WebpEncoding): WebpOptions {
  return encoding.kind === "lossy"
    ? { quality: encoding.quality, effort: 6 }
    : { lossless: true, quality: encoding.quality ?? 80, effort: 6, exact: encoding.exact ?? true };
}

/** Writes `encoded` (an image `width` × `height`) to `target`, making its directory. */
export async function writeEncoded(target: string, encoded: Buffer, width: number, height: number): Promise<RasterResult> {
  await mkdir(dirname(target), { recursive: true });
  await Bun.write(target, encoded);
  return { bytes: encoded.byteLength, sha256: new Bun.CryptoHasher("sha256").update(encoded).digest("hex"), width, height };
}

export async function encodePixels(pixels: Pixels, target: string, encoding: WebpEncoding): Promise<RasterResult> {
  const { data, width, height, channels } = pixels;
  const encoded = await sharp(data, { raw: { width, height, channels } }).webp(webpOptions(encoding)).toBuffer();
  return writeEncoded(target, encoded, width, height);
}
