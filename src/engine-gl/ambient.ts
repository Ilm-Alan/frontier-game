// The light about what moves, as the compatibility renderer carries it in each draw's block (shaders.ts DRAW_VEC4S):
// in a baked room the probes where it stands (bake.ts ambientAt), elsewhere open space's Earthshine or the cabin's even
// light (renderer.ts). The light about a direction is the square of nine harmonics a channel, so a lobe (a lit board
// behind a figure, Earth to one side) stays on the faces turned to it: an ambient cube's six axes spread it over every
// face within 90° of the nearest axis (a figure's brow and visor took the warm board behind it). The square root is
// what blends, as WebGPU's probe corners blend (gi.ts giProbeLight), and squaring keeps the light from going negative.
import { PROBE_DIRECTIONS } from "../engine/probe-read";

/** Harmonics a channel: the constant, the three linear and the five quadratic bands. */
const BANDS = 9;
/** One light's floats: BANDS RGB, band-major. */
export const AMBIENT_FLOATS = BANDS * 3;

/** The directions an ambient light is fitted at: a probe map's interior texels' (probe-read.ts). */
export const AMBIENT_DIRECTIONS = PROBE_DIRECTIONS;

/**
 * The least-squares fit over AMBIENT_DIRECTIONS: each band's weight a direction, (AᵀA)⁻¹Aᵀ, so a light's bands are the
 * sums of its values there by these. The bands about unit (x, y, z) are space-sky.ts `skyIrradiance`'s, its constants in
 * the fitted weights.
 */
const FIT = (() => {
  const rows = AMBIENT_DIRECTIONS.map(([x, y, z]) => [1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y]);
  const n = AMBIENT_DIRECTIONS.length;
  // [AᵀA | I], reduced to [I | (AᵀA)⁻¹].
  const m = Array.from({ length: BANDS }, (_, i) => [
    ...Array.from({ length: BANDS }, (_, j) => rows.reduce((sum, row) => sum + row[i]! * row[j]!, 0)),
    ...Array.from({ length: BANDS }, (_, j) => (i === j ? 1 : 0)),
  ]);
  for (let i = 0; i < BANDS; i++) {
    const pivot = m[i]![i]!;
    for (let j = 0; j < 2 * BANDS; j++) m[i]![j]! /= pivot;
    for (let r = 0; r < BANDS; r++) {
      if (r === i) continue;
      const f = m[r]![i]!;
      for (let j = 0; j < 2 * BANDS; j++) m[r]![j]! -= f * m[i]![j]!;
    }
  }
  const fit = new Float64Array(BANDS * n);
  for (let k = 0; k < BANDS; k++)
    for (let t = 0; t < n; t++) fit[k * n + t] = rows[t]!.reduce((sum, b, j) => sum + m[k]![BANDS + j]! * b, 0);
  return fit;
})();

/**
 * Fits a light into `out` at `at` (AMBIENT_FLOATS) from `roots`, its square root (RGB) about each of
 * AMBIENT_DIRECTIONS in their order.
 */
export function fitAmbient(roots: ArrayLike<number>, out: Float32Array, at: number): void {
  const n = AMBIENT_DIRECTIONS.length;
  out.fill(0, at, at + AMBIENT_FLOATS);
  for (let t = 0; t < n; t++) {
    for (let c = 0; c < 3; c++) {
      const root = roots[t * 3 + c]!;
      if (!root) continue;
      for (let k = 0; k < BANDS; k++) out[at + k * 3 + c]! += FIT[k * n + t]! * root;
    }
  }
}

/** The even light `rgb` (linear) as an ambient light into `out` at `at`. */
export function evenAmbient(rgb: ArrayLike<number>, out: Float32Array, at: number): void {
  out.fill(0, at, at + AMBIENT_FLOATS);
  for (let c = 0; c < 3; c++) out[at + c] = Math.sqrt(Math.max(rgb[c]!, 0));
}

/** Where a draw's block (DRAW_VEC4S, in floats) holds the bands: the first six in vec4s 11–16, the rest in 25–27. */
export function writeAmbient(ambient: ArrayLike<number>, scale: number, block: Float32Array, at: number): void {
  const root = Math.sqrt(scale);
  for (let k = 0; k < BANDS; k++) {
    const o = at + (k < 6 ? 44 + k * 4 : 100 + (k - 6) * 4);
    for (let c = 0; c < 3; c++) block[o + c] = ambient[k * 3 + c]! * root;
  }
}

/** The light about unit n: its bands' sum, squared (writeAmbient's layout). */
export const AMBIENT_GLSL = /* glsl */ `
vec3 ambientLight(vec3 n) {
  if (u_draw[24].w > 0.0) n = mat3(bakeToLocal) * n;
  vec3 root = u_draw[11].rgb + u_draw[12].rgb * n.y + u_draw[13].rgb * n.z + u_draw[14].rgb * n.x
    + u_draw[15].rgb * (n.x * n.y) + u_draw[16].rgb * (n.y * n.z) + u_draw[25].rgb * (3.0 * n.z * n.z - 1.0)
    + u_draw[26].rgb * (n.x * n.z) + u_draw[27].rgb * (n.x * n.x - n.y * n.y);
  root = max(root, vec3(0.0));
  return root * root;
}
`;
