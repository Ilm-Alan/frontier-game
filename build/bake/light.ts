// What the baker lights with besides the lamps (the bake; the lamps' model, light-local.ts's, is the kernels', kernels.ts):
// the light field where a surface stands (the sun's key and the cool fill, light-field.ts `surfaceLook`), the sky's
// Earth for rays that leave through the glazing, and the paint's albedo from its recipe (src/shared/recipes.ts
// `paintCoarse`) or colour.
import { EARTH_PAINT, SUN_COLOR, type Paint } from "../../src/shared/look";
import type { RoomSky } from "./shared";
import { LIGHT_FIELD_FLOATS, type LightField } from "../../src/engine/light-field";
import { linearColor } from "../../src/shared/look";
import { isRecipeRef, paintCoarse } from "../../src/shared/recipes";

// ---- the look where a surface stands (light-field.ts) ---------------------------------------------------------------

/** light-field.ts `surfaceLook`'s reach: a wall reads the room it faces. */
const LOOK_REACH = 0.3;

/**
 * The rooms' look at P facing N, bilinear between the field's cells, into `out` (LIGHT_FIELD_FLOATS: sun rgb, sky fill,
 * fill rgb, accent rgb, the volume in the spares). Every baked surface is a room's own, so the bake never takes the
 * field's outside look (light-field.ts `surfaceLook` past the rooms' volume).
 */
export function lookAt(field: LightField, px: number, pz: number, nx: number, nz: number, out: Float32Array): void {
  const gx = Math.min(Math.max((px + nx * LOOK_REACH - field.origin[0]) / field.cell - 0.5, 0), field.width - 1);
  const gz = Math.min(Math.max((pz + nz * LOOK_REACH - field.origin[1]) / field.cell - 0.5, 0), field.height - 1);
  const i = Math.floor(gx), j = Math.floor(gz), i1 = Math.min(i + 1, field.width - 1), j1 = Math.min(j + 1, field.height - 1);
  const fx = gx - i, fz = gz - j;
  const d = field.data, F = LIGHT_FIELD_FLOATS;
  const a = (j * field.width + i) * F, b = (j * field.width + i1) * F, c = (j1 * field.width + i) * F, e = (j1 * field.width + i1) * F;
  for (let k = 0; k < F; k++) out[k] = (d[a + k]! * (1 - fx) + d[b + k]! * fx) * (1 - fz) + (d[c + k]! * (1 - fx) + d[e + k]! * fx) * fz;
}

/**
 * The light field's cells `lookAt` can read at points over x minX–maxX, z minZ–maxZ (any facing), row after row: what
 * a bake of a scene within those bounds reads of the looks (bake.ts hashes it).
 */
export function lightFieldRegion(field: LightField, minX: number, minZ: number, maxX: number, maxZ: number): Float32Array {
  const cell = (p: number, origin: number, size: number) => Math.min(Math.max(Math.floor((p - origin) / field.cell - 0.5), 0), size - 1);
  const i0 = cell(minX - LOOK_REACH, field.origin[0], field.width), i1 = Math.min(cell(maxX + LOOK_REACH, field.origin[0], field.width) + 1, field.width - 1);
  const j0 = cell(minZ - LOOK_REACH, field.origin[1], field.height), j1 = Math.min(cell(maxZ + LOOK_REACH, field.origin[1], field.height) + 1, field.height - 1);
  const F = LIGHT_FIELD_FLOATS, row = (i1 - i0 + 1) * F, out = new Float32Array((j1 - j0 + 1) * row);
  for (let j = j0; j <= j1; j++) out.set(field.data.subarray((j * field.width + i0) * F, (j * field.width + i1 + 1) * F), (j - j0) * row);
  return out;
}

/** The sun's colour at key 1 (lighting.ts `lightingOf`: linear SUN_COLOR × key × 2.2). */
export const SUN_UNIT = linearColor(SUN_COLOR).map(c => c * 2.2) as [number, number, number];

// ---- the sky through the glazing -----------------------------------------------------------------------------------

/**
 * Earth's day side as a mean albedo: two thirds its painted oceans and lands, a third cloud (the sky's Earth,
 * sky-view.ts, painted from EARTH_PAINT).
 */
const EARTH_ALBEDO = (() => {
  const ocean = linearColor(EARTH_PAINT.deepOcean), land = linearColor(EARTH_PAINT.green), cloud = linearColor(EARTH_PAINT.cloud);
  return [0, 1, 2].map(k => ocean[k]! * 0.45 + land[k]! * 0.2 + cloud[k]! * 0.35) as [number, number, number];
})();
/** The sun on Earth: the sky's bodies are lit at the station's middle key. */
const EARTH_SUN = SUN_UNIT.map(c => c * 1.3);

/**
 * The same apparent sky as the zone's windows, integrated with mean surface albedos for diffuse bounce: each body's
 * sphere and the colour its lit side sends at full day (the kernels' `sky` reads them; kernels.ts).
 */
export function roomBodies(view: RoomSky): { center: number[]; radius: number; toSun: number[]; color: number[] }[] {
  return view.bodies.map(body => ({
    center: [...body.center], radius: body.radius, toSun: [...body.toSun],
    color: [0, 1, 2].map(k => (body.kind === "EARTH" ? EARTH_ALBEDO[k]! : 0.25) * EARTH_SUN[k]!),
  }));
}

// ---- the paint -----------------------------------------------------------------------------------------------------

/** Whether a paint's albedo reads its value from the surface's UVs' v: a trim, actor or foliage recipe (else 0.5). */
const valued = (paint: Paint): boolean => !!paint.recipe && (paint.family === "trim" || paint.family === "actor" || paint.family === "foliage");

/**
 * The albedo of a paint at a point: a recipe's coarse colour (src/shared/recipes.ts `paintCoarse`) at value `t` (a
 * trim, actor or foliage surface's UVs' v; 0.5 on a plane), the accent trims in the look's accent; else its colour.
 * `accent` is the light field's at the point. Written into `out`.
 */
export function albedo(paint: Paint, t: number, accent: ArrayLike<number>, out: Float64Array): void {
  if (paint.recipe) {
    const table = coarseTable(paint);
    const value = valued(paint) ? Math.min(1, Math.max(0, t)) : 0.5;
    const o = Math.round(value * COARSE_STEPS) * 3, tinted = paint.tint === "accent";
    for (let c = 0; c < 3; c++) out[c] = table[o + c]! * (tinted ? accent[c]! : 1);
    return;
  }
  const color = paint.color ? linearColor(paint.color) : [1, 1, 1];
  out[0] = color[0]!; out[1] = color[1]!; out[2] = color[2]!;
}

/**
 * What the baker reads of a scene's UVs, for a bake's key: each triangle's corners' v where its paint's albedo takes its
 * value from them (`valued`), else 0. A plane's UVs (which a recipe's scale lays out) key nothing.
 */
export function uvReads(paints: readonly Paint[], paint: Uint32Array, uvs: Float32Array): Float32Array {
  const out = new Float32Array(paint.length * 3);
  for (let t = 0; t < paint.length; t++) if (valued(paints[paint[t]!]!)) for (let k = 0; k < 3; k++) out[t * 3 + k] = uvs[t * 6 + k * 2 + 1]!;
  return out;
}

/** Values a recipe paint's coarse colour is tabled at, over 0 … 1. */
const COARSE_STEPS = 64;
const coarseTables = new WeakMap<Paint, Float32Array>();
/** A recipe paint's coarse colour at COARSE_STEPS + 1 values, under a white accent (the accent multiplies it after). */
function coarseTable(paint: Paint): Float32Array {
  let table = coarseTables.get(paint);
  if (!table) {
    table = new Float32Array((COARSE_STEPS + 1) * 3);
    for (let k = 0; k <= COARSE_STEPS; k++) table.set(paintCoarse(paint, k / COARSE_STEPS, [1, 1, 1]), k * 3);
    coarseTables.set(paint, table);
  }
  return table;
}

/**
 * What the baker reads of each paint, for a bake's key: its family, tint and colour, and a recipe's coarse colour at
 * every value `albedo` takes (its table), never the recipe itself. So a recipe's brush, grain, wash or finish, which no
 * coarse colour shows, keys nothing; its tones, grooves and lips do. In `paints` order (the scene's `paint` indexes it).
 */
export function paintReads(paints: readonly Paint[]): Uint8Array[] {
  return paints.flatMap(paint => {
    // A recipe (or option) that names none fails `albedo` wherever the bake reads it; its name keys that failure.
    const table = paint.recipe && isRecipeRef(paint.recipe) ? coarseTable(paint) : null;
    const head = new TextEncoder().encode(JSON.stringify([paint.family, paint.tint ?? null, paint.color ?? null, table ? true : paint.recipe ?? null]));
    return table ? [head, new Uint8Array(table.buffer, table.byteOffset, table.byteLength)] : [head];
  });
}
