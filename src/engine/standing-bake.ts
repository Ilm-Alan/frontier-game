// Offline, fixed-sun depth fields for standing space hardware. These never change with the camera or live shadows.
import type { Quat, Vec3 } from "./math";

export interface StandingBakeStructure {
  id: string;
  pack: string;
  roots: string[];
  position: Vec3;
  rotation: Quat;
  scale: number;
  /** Atlas rectangle in texels. */
  rect: [number, number, number, number];
  /** Structure-root-local metres to ordinary sun clip coordinates (xy −1..1, z 0..1). */
  matrix: number[];
  texel: number;
  depthRange: number;
}
export interface StandingBake {
  json: { version: 1; width: number; height: number; structures: StandingBakeStructure[] };
  depth: Uint16Array;
}
const MAGIC = 0x314e5553;

export function readStandingBake(buffer: ArrayBuffer, name: string): StandingBake {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== MAGIC) throw new Error(`${name}: not a standing sun bake`);
  const length = view.getUint32(4, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, length))) as StandingBake["json"];
  if (json.version !== 1) throw new Error(`${name}: standing sun bake version ${json.version}`);
  const offset = Math.ceil((8 + length) / 16) * 16;
  if (buffer.byteLength !== offset + json.width * json.height * 2) throw new Error(`${name}: invalid standing sun depth size`);
  return { json, depth: new Uint16Array(buffer, offset) };
}

export function writeStandingBake(bake: StandingBake): Uint8Array<ArrayBuffer> {
  const json = new TextEncoder().encode(JSON.stringify(bake.json));
  const offset = Math.ceil((8 + json.length) / 16) * 16;
  const bytes = new Uint8Array(offset + bake.depth.byteLength), view = new DataView(bytes.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, json.length, true);
  bytes.set(json, 8);
  bytes.set(new Uint8Array(bake.depth.buffer, bake.depth.byteOffset, bake.depth.byteLength), offset);
  return bytes;
}
