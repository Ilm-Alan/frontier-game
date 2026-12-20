// A cabin room design's baked light as the build writes it (build/bake/cabin.ts) and the cabin reads it
// (cabin-light.ts): its shell's bake (bake-format.ts) once for each of its fittings' light alone, so the light shown
// takes each fitting's mood (shared/interior.ts `fittingTint`) as its face does. Every layer's charts, atlas layout and
// probe grid are the same; only its light differs.
import { readBake, type Bake } from "./bake-format";
import type { MoodFitting } from "../shared/interior";

const MAGIC = 0x314c4346; // "FCL1"
export const CABIN_LIGHT_VERSION = 1;

/** A layer: the fittings it is the light of (their class, none for the lamps no mood sets, and the colour they are built in). */
export interface CabinLightLayer { fitting: MoodFitting | null; color: string }
/** A design's baked light: each layer's bake. */
export interface DesignLight { layers: readonly (CabinLightLayer & { bake: Bake })[] }

const pad = (n: number) => Math.ceil(n / 16) * 16;
/** Where each layer's bake starts in the file, after a header whose JSON is `length` bytes. */
export function cabinLayerOffsets(length: number, layers: readonly { bytes: number }[]): number[] {
  let at = pad(8 + length);
  return layers.map(({ bytes }) => { const offset = at; at = pad(at + bytes); return offset; });
}

export function writeCabinLight(layers: readonly (CabinLightLayer & { bytes: Uint8Array })[]): Uint8Array<ArrayBuffer> {
  const json = new TextEncoder().encode(JSON.stringify({
    version: CABIN_LIGHT_VERSION, layers: layers.map(({ fitting, color, bytes }) => ({ fitting, color, bytes: bytes.byteLength })),
  }));
  let at = pad(8 + json.length);
  const offsets = layers.map(({ bytes }) => { const offset = at; at = pad(at + bytes.byteLength); return offset; });
  const out = new Uint8Array(at), view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, json.length, true);
  out.set(json, 8);
  layers.forEach(({ bytes }, i) => out.set(bytes, offsets[i]!));
  return out;
}

export function readCabinLight(buffer: ArrayBuffer, url: string): DesignLight {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== MAGIC) throw new Error(`${url}: not a cabin light`);
  const length = view.getUint32(4, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, length))) as { version: number; layers: (CabinLightLayer & { bytes: number })[] };
  if (json.version !== CABIN_LIGHT_VERSION) throw new Error(`${url}: cabin light version ${json.version}, engine reads ${CABIN_LIGHT_VERSION}`);
  const offsets = cabinLayerOffsets(length, json.layers);
  return { layers: json.layers.map(({ fitting, color, bytes }, i) => ({ fitting, color, bake: readBake(buffer.slice(offsets[i]!, offsets[i]! + bytes), `${url} layer ${i}`) })) };
}
