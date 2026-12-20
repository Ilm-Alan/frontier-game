// Mesh data, parts and the mesh operations every generator shares.
import { NEUTRAL_PAINT, type PackDecal } from "../../src/engine/pack-format";
import type { FixtureKind } from "../../src/shared/fixtures";
import { PAINT_FAMILIES, type Paint as SharedPaint, type PaintFamily } from "../../src/shared/look";
import { isFinish, isRecipeRef, isRun, recipeOf, RECIPES, type Recipe, type RecipeRef } from "../../src/shared/recipes";
import type { AnchorExtras, AssetId, Mat4, MeshDataBase, Quat, Skeleton, SkinnedMeshData, Vec3 } from "./types";
import { valueUvs } from "./value";

export { PAINT_FAMILIES, type PaintFamily };
/** One definition in look.ts (the client paints by it); the generator's recipe ids are the registered ones. */
export type Paint = SharedPaint<RecipeRef>;
export type MeshData = MeshDataBase;
export interface Part {
  name: string;                 // stable element id; also the rng key
  mesh: MeshData; paint: Paint;
  occludes: boolean;            // glass and emissive strips: false
  bone?: string;                // actors: rigid binding
  /** `mesh` is written once and placed at each matrix. */
  instances?: readonly Mat4[];
  /** Normals authored smooth (a signed-distance field's gradient): written as they are, never creased. */
  smooth?: boolean;
  /** `value`: its generator wrote value UVs (build/core/value.ts) a finish recipe reads; `merge` writes them for the rest. */
  uvs?: "value";
  /** Written as the part's mesh extras; parts merge only with equal extras. */
  extras?: Readonly<Record<string, unknown>>;
  /**
   * Written as its own mesh under its own name, for the engine view to light, hide or tint it alone (the Freight Ring's
   * lock lamps, the Heart Stripe, a person's looks).
   */
  apart?: true;
  /** Opt in to environmental illumination; omit for visible emissive glow only. */
  light?: LightHint;
}
/** An emissive part's light: the catalogue lamp `kind` it is (src/shared/fixtures.ts), which owns its beam and output. */
export interface LightHint { kind: FixtureKind }
/** `position`/`rotation` are relative to `bone` when set, else to the asset root; `children` are in the anchor's space. */
export interface AnchorSpec { name: string; position: Vec3; rotation?: Quat; extras: AnchorExtras; bone?: string; children?: Part[] }
/**
 * `root` is the pack's root name; it defaults to `rootName(id)`. An asset of several roots (machines, ship parts,
 * armour shells) is a list of documents with one `id` and a `root` each (writePack).
 */
export interface AssetDocument {
  id: AssetId; root?: string; parts: Part[]; anchors: AnchorSpec[]; skeleton?: Skeleton;
  /** Written as the root's extras (a gear root's `covers`). */
  extras?: Readonly<Record<string, unknown>>;
  /**
   * Its emitters cast no light (build/core/lights.ts): the station's shell and the Lantern are seen from outside, where a
   * glowing window stands for the lit room behind it, whose own lamps already light it.
   */
  dark?: true;
  /**
   * Its surfaces stay out of the pack's ray structure (the probes' rays, src/engine/gi.ts): a pack nothing traces (the
   * ship's hull modules, the decor presets, the station's outside) carries no BVH.
   */
  rays?: false;
  /** Marks projected onto its surfaces (src/engine/pack-format.ts PackDecal), in root space: written as its root's decals. */
  decals?: PackDecal[];
}

// ---- matrices (column-major) ----------------------------------------------------------------------

export const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Translation × rotation × scale. */
export function compose(position: Vec3, rotation: Quat = [0, 0, 0, 1], scale: Vec3 = [1, 1, 1]): Mat4 {
  const [x, y, z, w] = rotation;
  const [sx, sy, sz] = scale;
  const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
  return [
    (1 - 2 * (yy + zz)) * sx, 2 * (xy + wz) * sx, 2 * (xz - wy) * sx, 0,
    2 * (xy - wz) * sy, (1 - 2 * (xx + zz)) * sy, 2 * (yz + wx) * sy, 0,
    2 * (xz + wy) * sz, 2 * (yz - wx) * sz, (1 - 2 * (xx + yy)) * sz, 0,
    position[0], position[1], position[2], 1,
  ];
}

/** a × b. */
export function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16) as Mat4;
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      out[c * 4 + r] = a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
  return out;
}

/** Inverse of an affine matrix. */
export function invert(m: Mat4): Mat4 {
  const [a, b, c, , d, e, f, , g, h, i, , tx, ty, tz] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) throw new Error("Singular matrix");
  const k = 1 / det;
  const r: number[] = [
    A * k, (c * h - b * i) * k, (b * f - c * e) * k,
    B * k, (a * i - c * g) * k, (c * d - a * f) * k,
    C * k, (b * g - a * h) * k, (a * e - b * d) * k,
  ];
  return [
    r[0]!, r[1]!, r[2]!, 0,
    r[3]!, r[4]!, r[5]!, 0,
    r[6]!, r[7]!, r[8]!, 0,
    -(r[0]! * tx + r[3]! * ty + r[6]! * tz), -(r[1]! * tx + r[4]! * ty + r[7]! * tz), -(r[2]! * tx + r[5]! * ty + r[8]! * tz), 1,
  ];
}

// ---- mesh operations ------------------------------------------------------------------------------

export function isSkinned(mesh: MeshData): mesh is SkinnedMeshData {
  return "joints" in mesh && "weights" in mesh;
}

/** Stable text key of a paint; equal paints share a material. */
export function paintKey(paint: Paint): string {
  return `${paint.family}:${paint.recipe ?? ""}:${paint.tint ?? ""}:${paint.color ?? ""}:${paint.ramp ?? ""}:${paint.range?.join(",") ?? ""}:${paint.light ?? ""}:${paint.level ?? ""}`;
}

/** The finish tints: a finish recipe's colour from the paint's own colour, its instance's, or its ship scheme's. */
const FINISH_TINTS: Readonly<Record<string, true>> = { colour: true, worn: true, schemePrimary: true, schemeSecondary: true, schemeAccent: true };
/** The families every surface of which paints through a recipe; an actor's too, but for its glass, eyes and fur. */
const RECIPE_FAMILIES: Readonly<Record<string, true>> = { field: true, tile: true, trim: true, foliage: true };
const UNPAINTED_TINTS: Readonly<Record<string, true>> = { visor: true, wornVisor: true, eye: true, fur: true };

/**
 * Throws (naming `where`) when the paint's recipe does not fit its family and colour source (src/shared/recipes.ts), or
 * when it is not emissive-with-a-level or level-free (src/shared/fixtures.ts, the emission model).
 */
export function checkPaint(paint: Paint, where: string): void {
  if (paint.family === "emissive" ? !(paint.level! > 0) : paint.level !== undefined)
    throw new Error(`${where}: ${paint.family === "emissive" ? "an emissive paint needs a display level above 0" : `a ${paint.family} paint takes no level`}`);
  if (paint.recipe === undefined) {
    if (RECIPE_FAMILIES[paint.family] || (paint.family === "actor" && !(paint.tint && UNPAINTED_TINTS[paint.tint])))
      throw new Error(`${where}: a ${paint.family} paint${paint.tint ? ` tinted ${paint.tint}` : ""} needs a recipe`);
    return;
  }
  if (!isRecipeRef(paint.recipe)) {
    const recipe: Recipe | undefined = (RECIPES as Readonly<Record<string, Recipe>>)[paint.recipe];
    throw new Error(`${where}: ${recipe?.kind === "strip" && recipe.options ? `${paint.recipe} paints one of its options (${Object.keys(recipe.options).map(option => `${paint.recipe}.${option}`).join(", ")})` : `unknown recipe ${paint.recipe}`}`);
  }
  if (paint.family === "glass" || paint.family === "emissive" || paint.family === "sunlight" || paint.family === "water")
    throw new Error(`${where}: a ${paint.family} paint takes no recipe (${paint.recipe})`);
  if (paint.tint === "visor" || paint.tint === "wornVisor" || paint.tint === "eye" || paint.tint === "fur")
    throw new Error(`${where}: a ${paint.tint} paint takes no recipe (${paint.recipe})`);
  const recipe = recipeOf(paint.recipe);
  // Finish-coloured: a finish, paint-coloured panels or boards (station plating, home walls, floor boards), a lens.
  if (isFinish(recipe)) {
    const tinted = paint.tint !== undefined && FINISH_TINTS[paint.tint] === true;
    if ((paint.ramp !== undefined) === tinted || (paint.tint !== undefined && !tinted))
      throw new Error(`${where}: finish recipe ${paint.recipe} needs exactly one colour source, a ramp or a colour, worn or scheme tint`);
    if (recipe.kind === "lens" && paint.ramp === undefined) throw new Error(`${where}: ${paint.recipe} glows in its paint's ramp; it needs one`);
    return;
  }
  if (paint.ramp !== undefined) throw new Error(`${where}: ${paint.recipe} owns its colour; it takes no ramp`);
  // An accent-coloured strip band (strip-wall.accent) takes the room's accent; every other owned recipe nothing.
  if (paint.tint !== undefined && !(paint.tint === "accent" && recipe.kind === "strip" && recipe.colouring === "accent"))
    throw new Error(`${where}: ${paint.recipe} owns its colour; it takes no ${paint.tint} tint`);
}

/**
 * The part with value UVs (build/core/value.ts) where it paints a run recipe and its generator wrote none: its own
 * height spans its value, 0.6 of it by height.
 */
export function withValueUvs(part: Part): Part {
  const recipe = part.paint.recipe;
  if (part.uvs === "value" || recipe === undefined || !isRun(recipeOf(recipe))) return part;
  const p = part.mesh.positions;
  let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < p.length; i += 3) { lo = Math.min(lo, p[i]!); hi = Math.max(hi, p[i]!); }
  return { ...part, mesh: { ...part.mesh, uvs: valueUvs(part.mesh, [lo, hi], 0.6) }, uvs: "value" };
}

/**
 * Concatenates meshes that carry the same UVs and skinning; a mesh without its own paints is neutral among ones with,
 * one without detail coordinates lies at (0, 0) among ones with (its paint's fixed swatches ignore the detail), and one
 * without baked occlusion has none (0) among ones with.
 */
export function concat(meshes: readonly MeshData[], label: string): MeshData {
  const first = meshes[0];
  if (!first) throw new Error(`${label}: nothing to concatenate`);
  const hasUv = first.uvs !== undefined, hasDetail = meshes.some(mesh => mesh.detail), skinned = isSkinned(first);
  let vertices = 0, indices = 0;
  for (const mesh of meshes) {
    if ((mesh.uvs !== undefined) !== hasUv || isSkinned(mesh) !== skinned)
      throw new Error(`${label}: meshes disagree on UVs or skinning`);
    vertices += mesh.positions.length / 3;
    indices += mesh.indices.length;
  }
  const positions = new Float32Array(vertices * 3), normals = new Float32Array(vertices * 3), out = new Uint32Array(indices);
  const uvs = hasUv ? new Float32Array(vertices * 2) : undefined, detail = hasDetail ? new Float32Array(vertices * 2) : undefined;
  const joints = skinned ? new Uint16Array(vertices * 4) : undefined;
  const weights = skinned ? new Float32Array(vertices * 4) : undefined;
  const paints = meshes.some(mesh => mesh.paints) ? new Uint32Array(vertices).fill(NEUTRAL_PAINT) : undefined;
  const occlusion = meshes.some(mesh => mesh.occlusion) ? new Uint32Array(vertices) : undefined;
  let v = 0, i = 0;
  for (const mesh of meshes) {
    positions.set(mesh.positions, v * 3);
    normals.set(mesh.normals, v * 3);
    if (uvs) uvs.set(mesh.uvs!, v * 2);
    if (detail && mesh.detail) detail.set(mesh.detail, v * 2);
    if (joints && isSkinned(mesh)) { joints.set(mesh.joints, v * 4); weights!.set(mesh.weights, v * 4); }
    if (paints && mesh.paints) paints.set(mesh.paints, v);
    if (occlusion && mesh.occlusion) occlusion.set(mesh.occlusion, v);
    for (let k = 0; k < mesh.indices.length; k++) out[i + k] = mesh.indices[k]! + v;
    v += mesh.positions.length / 3;
    i += mesh.indices.length;
  }
  const merged: MeshData = {
    positions, normals, indices: out, ...(uvs ? { uvs } : {}), ...(detail ? { detail } : {}), ...(paints ? { paints } : {}), ...(occlusion ? { occlusion } : {}),
  };
  if (!joints) return merged;
  const skinnedMesh: SkinnedMeshData = { ...merged, joints, weights: weights! };
  return skinnedMesh;
}

/**
 * One Part per (paint, smooth, extras, light) key, in first-appearance order. Instanced parts pass through unmerged,
 * after the merged ones. Every part painting a finish recipe gets its value UVs first (`withValueUvs`).
 */
export function merge(parts: readonly Part[]): Part[] {
  const groups = new Map<string, Part[]>();
  const instanced: Part[] = [];
  for (const part of parts.map(withValueUvs)) {
    if (part.instances) { instanced.push(part); continue; }
    const key = `${paintKey(part.paint)}${part.smooth ? "|smooth" : ""}${part.extras ? `|${JSON.stringify(part.extras)}` : ""}${part.light ? `|${JSON.stringify(part.light)}` : ""}`;
    const group = groups.get(key);
    if (group) group.push(part);
    else groups.set(key, [part]);
  }
  const merged: Part[] = [];
  for (const [key, group] of groups) {
    const bones = new Set(group.map(part => part.bone));
    if (bones.size > 1) throw new Error(`merge ${key}: parts on different bones must be skinned first (${[...bones].join(", ")})`);
    const [first] = group;
    merged.push({
      name: group.length === 1 ? first!.name : key,
      mesh: group.length === 1 ? first!.mesh : concat(group.map(part => part.mesh), `merge ${key}`),
      paint: first!.paint,
      occludes: group.some(part => part.occludes),
      ...(first!.bone ? { bone: first!.bone } : {}),
      ...(first!.smooth ? { smooth: true } : {}),
      ...(first!.uvs ? { uvs: first!.uvs } : {}),
      ...(first!.extras ? { extras: first!.extras } : {}),
      ...(first!.light ? { light: first!.light } : {}),
    });
  }
  return [...merged, ...instanced];
}

/**
 * `mesh` moved by `m`; its UVs, detail coordinates and paints stay with their vertices as they are. Its baked occlusion
 * is dropped: its bent normals lie in the space it was baked in (build/bake/occlusion.ts bakes after the last move).
 */
export function transform(mesh: MeshData, m: Mat4): MeshData {
  const count = mesh.positions.length / 3;
  const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3);
  // Normals use the inverse transpose of the upper 3×3.
  const inv = invert(m);
  for (let v = 0; v < count; v++) {
    const x = mesh.positions[v * 3]!, y = mesh.positions[v * 3 + 1]!, z = mesh.positions[v * 3 + 2]!;
    positions[v * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
    positions[v * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    positions[v * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    const nx = mesh.normals[v * 3]!, ny = mesh.normals[v * 3 + 1]!, nz = mesh.normals[v * 3 + 2]!;
    const tx = inv[0] * nx + inv[1] * ny + inv[2] * nz;
    const ty = inv[4] * nx + inv[5] * ny + inv[6] * nz;
    const tz = inv[8] * nx + inv[9] * ny + inv[10] * nz;
    const length = Math.hypot(tx, ty, tz) || 1;
    normals[v * 3] = tx / length; normals[v * 3 + 1] = ty / length; normals[v * 3 + 2] = tz / length;
  }
  const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
  let indices = mesh.indices;
  if (det < 0) {
    // A mirror flips winding; swap two corners so faces keep facing outward.
    indices = new Uint32Array(mesh.indices);
    for (let t = 0; t < indices.length; t += 3) { const b = indices[t + 1]!; indices[t + 1] = indices[t + 2]!; indices[t + 2] = b; }
  }
  const { occlusion: _baked, ...moved } = mesh;
  return { ...moved, positions, normals, indices };
}

/**
 * Area-weighted normals split where adjacent faces differ by more than `degrees`. Faces are adjacent when they
 * share a vertex, or vertices at the same point (0.1 mm) with the same normal (UV seams): meshes already split into
 * facets or by an earlier crease pass keep their hard edges, so the pass is idempotent.
 */
export function creaseNormals(mesh: MeshData, degrees = 30): MeshData {
  const cos = Math.cos((degrees * Math.PI) / 180);
  const P = mesh.positions, I = mesh.indices;
  const tris = I.length / 3, count = P.length / 3;
  const area = new Float64Array(tris * 3), unit = new Float64Array(tris * 3);
  for (let t = 0; t < tris; t++) {
    const a = I[t * 3]! * 3, b = I[t * 3 + 1]! * 3, c = I[t * 3 + 2]! * 3;
    const e1x = P[b]! - P[a]!, e1y = P[b + 1]! - P[a + 1]!, e1z = P[b + 2]! - P[a + 2]!;
    const e2x = P[c]! - P[a]!, e2y = P[c + 1]! - P[a + 1]!, e2z = P[c + 2]! - P[a + 2]!;
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const length = Math.hypot(nx, ny, nz);
    area[t * 3] = nx; area[t * 3 + 1] = ny; area[t * 3 + 2] = nz;
    if (length > 0) { unit[t * 3] = nx / length; unit[t * 3 + 1] = ny / length; unit[t * 3 + 2] = nz / length; }
  }
  // Vertex group (same point, same normal) → incident triangles (CSR).
  const groupIds = new Map<string, number>(), group = new Uint32Array(count);
  for (let v = 0; v < count; v++) {
    const key = [0, 1, 2].map(c => Math.round(P[v * 3 + c]! * 1e4)).join(",") + "|" + [0, 1, 2].map(c => Math.round(mesh.normals[v * 3 + c]! * 1e4)).join(",");
    let id = groupIds.get(key);
    if (id === undefined) groupIds.set(key, id = groupIds.size);
    group[v] = id;
  }
  const groups = groupIds.size;
  const start = new Uint32Array(groups + 1);
  for (let k = 0; k < I.length; k++) start[group[I[k]!]! + 1]!++;
  for (let g = 0; g < groups; g++) start[g + 1]! += start[g]!;
  const fill = start.slice(0, groups), incident = new Uint32Array(I.length);
  for (let k = 0; k < I.length; k++) incident[fill[group[I[k]!]!]!++] = (k / 3) | 0;

  const positions: number[] = [], normals: number[] = [], source: number[] = [], indices = new Uint32Array(I.length);
  const byKey = new Map<string, number>();
  const n = new Float32Array(3);
  for (let t = 0; t < tris; t++) {
    for (let k = 0; k < 3; k++) {
      const v = I[t * 3 + k]!, g = group[v]!;
      let sx = 0, sy = 0, sz = 0;
      for (let j = start[g]!; j < start[g + 1]!; j++) {
        const f = incident[j]!;
        if (f !== t && unit[f * 3]! * unit[t * 3]! + unit[f * 3 + 1]! * unit[t * 3 + 1]! + unit[f * 3 + 2]! * unit[t * 3 + 2]! < cos) continue;
        sx += area[f * 3]!; sy += area[f * 3 + 1]!; sz += area[f * 3 + 2]!;
      }
      const length = Math.hypot(sx, sy, sz);
      if (length > 0) { n[0] = sx / length; n[1] = sy / length; n[2] = sz / length; }
      else { n[0] = mesh.normals[v * 3]!; n[1] = mesh.normals[v * 3 + 1]!; n[2] = mesh.normals[v * 3 + 2]!; }
      const key = `${v}|${n[0]}|${n[1]}|${n[2]}`;
      let index = byKey.get(key);
      if (index === undefined) {
        index = source.length;
        byKey.set(key, index);
        source.push(v);
        positions.push(P[v * 3]!, P[v * 3 + 1]!, P[v * 3 + 2]!);
        normals.push(n[0]!, n[1]!, n[2]!);
      }
      indices[t * 3 + k] = index;
    }
  }
  return { ...gatherAttributes(mesh, source), positions: new Float32Array(positions), normals: new Float32Array(normals), indices };
}

/** UVs, detail coordinates, paints, baked occlusion and skin attributes of `mesh` at the listed source vertices. */
function gatherAttributes(mesh: MeshData, source: readonly number[]): Omit<MeshData, "positions" | "normals" | "indices"> & Partial<Pick<SkinnedMeshData, "joints" | "weights">> {
  const out: Omit<MeshData, "positions" | "normals" | "indices"> & Partial<Pick<SkinnedMeshData, "joints" | "weights">> = {};
  const pick = <T extends Float32Array | Uint16Array>(from: T, size: number, make: (n: number) => T): T => {
    const to = make(source.length * size);
    source.forEach((v, i) => { for (let c = 0; c < size; c++) to[i * size + c] = from[v * size + c]!; });
    return to;
  };
  if (mesh.uvs) out.uvs = pick(mesh.uvs, 2, n => new Float32Array(n));
  if (mesh.detail) out.detail = pick(mesh.detail, 2, n => new Float32Array(n));
  if (mesh.paints) {
    const from = mesh.paints, paints = new Uint32Array(source.length);
    source.forEach((v, i) => { paints[i] = from[v]!; });
    out.paints = paints;
  }
  if (mesh.occlusion) {
    const from = mesh.occlusion, occlusion = new Uint32Array(source.length);
    source.forEach((v, i) => { occlusion[i] = from[v]!; });
    out.occlusion = occlusion;
  }
  if (isSkinned(mesh)) {
    out.joints = pick(mesh.joints, 4, n => new Uint16Array(n));
    out.weights = pick(mesh.weights, 4, n => new Float32Array(n));
  }
  return out;
}

function sameSkin(mesh: SkinnedMeshData, a: number, b: number): boolean {
  for (let k = 0; k < 4; k++) {
    const weight = mesh.weights[a * 4 + k]!;
    if (!Number.isFinite(weight) || weight !== mesh.weights[b * 4 + k]) return false;
    if (weight !== 0 && mesh.joints[a * 4 + k] !== mesh.joints[b * 4 + k]) return false;
  }
  return true;
}

function samePoint(p: Float32Array, a: number, b: number): boolean {
  return p[a * 3] === p[b * 3] && p[a * 3 + 1] === p[b * 3 + 1] && p[a * 3 + 2] === p[b * 3 + 2];
}

function nonRenderingFace(mesh: MeshData, a: number, b: number, c: number): boolean {
  const p = mesh.positions;
  const ux = p[b * 3]! - p[a * 3]!, uy = p[b * 3 + 1]! - p[a * 3 + 1]!, uz = p[b * 3 + 2]! - p[a * 3 + 2]!;
  const vx = p[c * 3]! - p[a * 3]!, vy = p[c * 3 + 1]! - p[a * 3 + 1]!, vz = p[c * 3 + 2]! - p[a * 3 + 2]!;
  if (uy * vz - uz * vy !== 0 || uz * vx - ux * vz !== 0 || ux * vy - uy * vx !== 0) return false;
  if (!isSkinned(mesh)) return true;
  const ab = sameSkin(mesh, a, b), ac = sameSkin(mesh, a, c);
  // One affine skin transform preserves collinearity. A coincident equally-skinned pair stays coincident
  // even when the third vertex has another transform; other collapsed faces may open during animation.
  return ab && ac || ab && samePoint(p, a, b) || ac && samePoint(p, a, c)
    || samePoint(p, b, c) && sameSkin(mesh, b, c);
}

/**
 * After normals are final, discard only exact-zero-area faces that cannot open under skinning.
 * No coordinate rounding, epsilon, welding or normal recomputation. Surviving vertices retain their authored
 * order and every attribute; unused vertices are removed rather than carried into the skinning buffers.
 */
export function removeZeroAreaFaces<T extends MeshData>(mesh: T): T {
  const original = mesh.indices, count = mesh.positions.length / 3;
  // Leave malformed buffers intact for validation rather than repairing or hiding invalid input.
  if (original.length % 3 || mesh.positions.length % 3 || mesh.normals.length !== mesh.positions.length) return mesh;
  let first = 0;
  while (first < original.length && !nonRenderingFace(mesh, original[first]!, original[first + 1]!, original[first + 2]!)) first += 3;
  if (first === original.length) return mesh;
  const kept = Array.from(original.subarray(0, first));
  for (let t = first + 3; t < original.length; t += 3) {
    const a = original[t]!, b = original[t + 1]!, c = original[t + 2]!;
    if (!nonRenderingFace(mesh, a, b, c)) kept.push(a, b, c);
  }
  const remap = new Int32Array(count).fill(-1), source: number[] = [];
  for (const v of kept) {
    if (v >= count) return mesh;
    remap[v] = 0;
  }
  for (let v = 0; v < count; v++) if (remap[v] === 0) { remap[v] = source.length; source.push(v); }
  const indices = new Uint32Array(kept.length);
  for (let i = 0; i < kept.length; i++) indices[i] = remap[kept[i]!]!;
  if (source.length === count) return { ...mesh, indices };
  const positions = new Float32Array(source.length * 3), normals = new Float32Array(source.length * 3);
  for (let i = 0; i < source.length; i++) for (let c = 0; c < 3; c++) {
    positions[i * 3 + c] = mesh.positions[source[i]! * 3 + c]!;
    normals[i * 3 + c] = mesh.normals[source[i]! * 3 + c]!;
  }
  return { ...mesh, positions, normals, indices, ...gatherAttributes(mesh, source) };
}

// ---- closure --------------------------------------------------------------------------------------

/** Positions welded at 0.1 mm: equal keys are the same point. */
class Welder {
  private readonly ids = new Map<string, number>();
  readonly positions: number[] = [];
  id(x: number, y: number, z: number): number {
    const key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    let id = this.ids.get(key);
    if (id === undefined) {
      id = this.positions.length / 3;
      this.ids.set(key, id);
      this.positions.push(x, y, z);
    }
    return id;
  }
}

const EDGE_BASE = 2 ** 26;
const edgeKey = (a: number, b: number) => (a < b ? a * EDGE_BASE + b : b * EDGE_BASE + a);

/** Every edge (positions welded at 0.1 mm) is shared by exactly 2 faces, else throws naming the part. */
export function assertClosed(mesh: MeshData, name: string): void {
  const welder = new Welder();
  const P = mesh.positions, I = mesh.indices;
  const ids = new Uint32Array(P.length / 3);
  for (let v = 0; v < ids.length; v++) ids[v] = welder.id(P[v * 3]!, P[v * 3 + 1]!, P[v * 3 + 2]!);
  const uses = new Map<number, number>();
  for (let t = 0; t < I.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = ids[I[t + e]!]!, b = ids[I[t + ((e + 1) % 3)]!]!;
      if (a === b) continue; // degenerate edge
      const key = edgeKey(a, b);
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  let open = 0, overused = 0;
  for (const count of uses.values()) {
    if (count < 2) open++;
    else if (count > 2) overused++;
  }
  if (open || overused) throw new Error(`${name} is not closed: ${open} open edges, ${overused} edges shared by more than 2 faces`);
}
