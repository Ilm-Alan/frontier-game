// The probe trace's world grid of local lights (lights.ts): its layout and the lookup of the lights that reach a point.
import { localLightModule } from "./light-local";
import { wgsl } from "./shader";

/** The probe trace's world grid: at most this many cells a side, each listing up to 15 lights after its count. */
export const GRID_DIMS = [64, 16, 64] as const;
const GRID_CELLS = GRID_DIMS[0] * GRID_DIMS[1] * GRID_DIMS[2];
export const GRID_WORDS = 16;
/** The grid buffer, in vec4s: a header (origin xyz and cell size as f32 bits; cells along x, y, z), the cells, then a copy of the light records. */
export const GRID_HEADER = 2;
export const GRID_RECORDS = GRID_HEADER + (GRID_CELLS * GRID_WORDS) / 4;

/**
 * The world grid as the probe trace reads it: the lights that may reach a point, and a copy of every light's record
 * after the cells (one binding: the trace is at the stage's storage buffer limit). Reads the consumer's
 * \`lightGrid: array<vec4u>\`.
 */
export const lightGridModule = wgsl("light grid", /* wgsl */ `
/** P's grid cell: the index of its first vec4 (its count, then up to 15 lights), or 0xffffffff outside the grid. */
fn lightGridCell(P: vec3f) -> u32 {
  let head = lightGrid[0];
  let size = bitcast<f32>(head.w);
  if (size <= 0.0) { return 0xffffffffu; }
  let dims = lightGrid[1].xyz;
  let g = floor((P - bitcast<vec3f>(head.xyz)) / size);
  if (any(g < vec3f(0.0)) || any(g >= vec3f(dims))) { return 0xffffffffu; }
  let c = vec3u(g);
  return ${GRID_HEADER}u + (c.x + dims.x * (c.y + dims.y * c.z)) * ${GRID_WORDS / 4}u;
}

/** Word \`k\` of the cell whose first vec4 is \`cell\`. */
fn lightGridWord(cell: u32, k: u32) -> u32 { return lightGrid[cell + k / 4u][k % 4u]; }

fn lightGridRecord(i: u32) -> LocalLight {
  let at = ${GRID_RECORDS}u + i * 8u;
  return LocalLight(bitcast<vec4f>(lightGrid[at]), bitcast<vec4f>(lightGrid[at + 1u]), bitcast<vec4f>(lightGrid[at + 2u]),
    bitcast<vec4f>(lightGrid[at + 3u]), bitcast<vec4f>(lightGrid[at + 4u]), bitcast<vec4f>(lightGrid[at + 5u]),
    bitcast<vec4f>(lightGrid[at + 6u]), bitcast<vec4f>(lightGrid[at + 7u]));
}

/** Diffuse irradiance from every light that reaches P about N (no shadow). */
fn localIrradiance(P: vec3f, N: vec3f) -> vec3f {
  let cell = lightGridCell(P);
  if (cell == 0xffffffffu) { return vec3f(0.0); }
  var sum = vec3f(0.0);
  let count = lightGridWord(cell, 0u);
  for (var i = 0u; i < count; i++) {
    let index = lightGridWord(cell, 1u + i);
    let at = ${GRID_RECORDS}u + index * 8u;
    let color = bitcast<vec4f>(lightGrid[at + 1u]);
    if (lightMisses(bitcast<vec4f>(lightGrid[at]), bitcast<vec4f>(lightGrid[at + 2u]), color.w, P, N)) { continue; }
    sum += lightDiffuse(lightGridRecord(index), P, N);
  }
  return sum;
}
`, [localLightModule]);
