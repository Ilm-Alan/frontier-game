// Shadow metadata layouts and power-of-two atlas packing, shared by the sun and local-light policies.
import { MAX_LIGHTS } from "./light-local";
import type { Vec3 } from "./math";
import { wgsl } from "./shader";

export const LAMP_SHADOW = {
  lights: MAX_LIGHTS,
  page: 1024, smallest: 128, largest: 512, cell: 4,
  /** The map's layers before any lamp asks for more: a frame's live tiles; fixed lamps' static pages are added as they take tiles. */
  livePages: 6,
  staticPerFrame: 32, staticTriangles: 1 << 20,
} as const;
/** Tile-plus-one and per-cell counts are u16; zero remains the no-tile sentinel. */
export const FIGURE_SHADOW_DATA = { tiles: 0xffff, header: 20, words: 12, cells: 48 } as const;
export const SHADOW_LIGHT_BYTES = 80;
export const SHADOW_LIGHTS_AT = 16;
export const SHADOW_MATRICES_AT = SHADOW_LIGHTS_AT + LAMP_SHADOW.lights * SHADOW_LIGHT_BYTES;
export const LAMP_BUFFER_BYTES = SHADOW_MATRICES_AT + LAMP_SHADOW.lights * 6 * 64;
export const FIGURE_CELLS_AT = FIGURE_SHADOW_DATA.header + FIGURE_SHADOW_DATA.words * FIGURE_SHADOW_DATA.tiles;
export const FIGURE_LIST_AT = FIGURE_CELLS_AT + FIGURE_SHADOW_DATA.cells ** 2 * 2;
export const FIGURE_BUFFER_WORDS = FIGURE_LIST_AT + FIGURE_SHADOW_DATA.tiles * 16;

export interface ShadowView { eye: Vec3; pixel: number; planes?: Float32Array }

export const shadowDataModule = wgsl("shadow data", /* wgsl */ `
struct LampShadowLight {
  origin: vec4f,
  faces: array<vec4u, 2>,
  texel: vec4f,
  emitter: vec4f,
}
struct ShadowData {
  eye: vec4f,
  lights: array<LampShadowLight, ${LAMP_SHADOW.lights}>,
  faces: array<mat4x4f, ${LAMP_SHADOW.lights * 6}>,
}
`);

/** Compacts one axis of an in-page Morton address for power-of-two atlas packing. */
export function mortonAxis(v: number): number {
  v &= 0x55555555;
  v = (v | (v >> 1)) & 0x33333333;
  v = (v | (v >> 2)) & 0x0f0f0f0f;
  v = (v | (v >> 4)) & 0x00ff00ff;
  return (v | (v >> 8)) & 0x0000ffff;
}
