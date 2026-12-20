// Models expose arbitrary named colour channels; each surface chooses its own material family.
// Every person reuses the same geometry, one tinted skinned mesh per (channel, family), painting its family's finish
// recipe (PERSON_RECIPE) in its worn colour. A vertex's value UVs (build/core/value.ts) run u metres round the figure
// and, across, a value that rises with height over the whole figure and with how far its face turns up (ART "The Earth
// standard": one gradient by height), so the recipe's painted steps wave across each panel. Normals are authored
// per piece (faceted cloth, smooth enamel) and the skin is the top four weights of each vertex, renormalised.
import { creaseNormals, removeZeroAreaFaces, type Paint, type Part } from "../core/mesh";
import type { SkinnedMeshData } from "../core/types";
import type { RecipeRef } from "../../src/shared/recipes";
import { SUIT_LAMP_LEVEL } from "../../src/shared/fixtures";
import type { PersonMaterialFamily } from "../../src/shared/content/types";
import { BONE_INDEX, surface, type Piece, type Surface } from "./kit";

type PaintedFamily = Exclude<PersonMaterialFamily, "glass" | "glow">;
/** Each painted family's finish recipe: metal is polished, the illustrated horizon of chrome and brass; leather matte, rubber rough. */
export const PERSON_RECIPE: Readonly<Record<PaintedFamily, RecipeRef>> = {
  cloth: "cloth", enamel: "enamel", metal: "polished", leather: "matte", rubber: "rough",
};
/** The figure's height span, for the value's rise (boots dark, shoulders and helmet light). */
const SPAN = [0, 1.86] as const;
/**
 * Of a vertex's value, how much comes from its height (the rest from its face turning up), by family: cloth and
 * leather mostly by height, so the figure darkens toward the floor; metals mostly by facing, so the illustrated
 * horizon wraps each rocket and disc.
 */
const HEIGHT_SHARE: Readonly<Record<PaintedFamily, number>> = {
  cloth: 0.55, enamel: 0.45, metal: 0.1, leather: 0.5, rubber: 0.5,
};

/** A vertex's value UV: u = x + z metres, v its value remapped through the surface's `value` range. */
function uvOf(p: readonly number[], n: readonly number[], s: Surface): [number, number] {
  if (s.family === "glass" || s.family === "glow") return [0, 0];
  const [lo, hi] = s.value ?? [0, 1];
  const rise = (p[1]! - SPAN[0]) / (SPAN[1] - SPAN[0]), up = 0.5 + 0.5 * n[1]!, share = HEIGHT_SHARE[s.family];
  return [p[0]! + p[2]!, lo + (hi - lo) * Math.max(0, Math.min(1, share * rise + (1 - share) * up))];
}

/** Facet-directed reflection stops (value ranges) for metal faces turned up, sideways and down. */
const METAL = [[0.56, 1], [0.32, 0.53], [0.04, 0.14]] as const;

/** Paints a piece's metal faces by how they turn: up bright, sideways mid, down dark, so brass reads polished on flat planes. */
export function metalFacets(piece: Piece): void {
  const paints = new Map<string, readonly [Surface, Surface, Surface]>();
  for (let t = 0; t < piece.surfaces.length; t++) {
    const s = piece.surfaces[t]!;
    if (s.family !== "metal") continue;
    let metal = paints.get(s.channel);
    if (!metal) {
      metal = [surface(s.channel, "metal", METAL[0]), surface(s.channel, "metal", METAL[1]), surface(s.channel, "metal", METAL[2])];
      paints.set(s.channel, metal);
    }
    const a = piece.points[piece.triangles[t * 3]!]!, b = piece.points[piece.triangles[t * 3 + 1]!]!,
      c = piece.points[piece.triangles[t * 3 + 2]!]!;
    const x = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    const y = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    const z = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const up = y / Math.hypot(x, y, z);
    piece.surfaces[t] = up > 0.3 ? metal[0] : up > -0.2 ? metal[1] : metal[2];
  }
}

/** One piece's channel/material triangles, retaining its own creases, normals and skin weights. */
function channelMesh(piece: Piece, channel: string, family: PersonMaterialFamily): SkinnedMeshData | null {
  const vertexOf = new Map<string, number>();
  const positions: number[] = [], weights: number[] = [], joints: number[] = [], surfaces: Surface[] = [], indices: number[] = [];
  let authored: Map<number, readonly [number, number, number]> | undefined;
  for (let t = 0; t < piece.triangles.length / 3; t++) {
    const s = piece.surfaces[t]!;
    if (s.channel !== channel || s.family !== family) continue;
    for (let k = 0; k < 3; k++) {
      const v = piece.triangles[t * 3 + k]!, id = `${v}|${s.value?.join(",") ?? ""}`;
      let index = vertexOf.get(id);
      if (index === undefined) {
        index = surfaces.length;
        vertexOf.set(id, index);
        positions.push(...piece.points[v]!);
        const normal = piece.normals?.get(v);
        if (normal) (authored ??= new Map()).set(index, normal);
        surfaces.push(s);
        const top = [...piece.weights[v]!].filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]).slice(0, 4);
        const total = top.reduce((sum, [, w]) => sum + w, 0);
        if (!(total > 0)) throw new Error(`${piece.name}: vertex ${v} has no weight`);
        for (let j = 0; j < 4; j++) {
          const entry = top[j];
          const bone = entry ? BONE_INDEX.get(entry[0]) : 0;
          if (bone === undefined) throw new Error(`${piece.name}: no bone ${entry![0]}`);
          joints.push(bone);
          weights.push(entry ? entry[1] / total : 0);
        }
      }
      indices.push(index);
    }
  }
  if (!indices.length) return null;
  // Normals first (the value reads how a face turns up), with a provisional UV that carries each vertex's surface. Each
  // vertex's panel (Piece.panels) rides in the input normal creaseNormals groups by, so panels never share a normal.
  const ids = new Float32Array(surfaces.length * 2), seams = new Float32Array(positions.length);
  surfaces.forEach((_, i) => { ids[i * 2] = i; });
  for (const [id, index] of vertexOf) {
    const panel = piece.panels?.get(Number(id.slice(0, id.indexOf("|"))));
    if (panel !== undefined) seams[index * 3 + 2] = (panel + 1) * 1e-3;
  }
  const creased = creaseNormals({
    positions: new Float32Array(positions), normals: seams, indices: new Uint32Array(indices), uvs: ids,
  }, piece.creases[channel] ?? piece.crease);
  const count = creased.positions.length / 3, uvs = new Float32Array(count * 2);
  for (let v = 0; v < count; v++) {
    const s = surfaces[creased.uvs![v * 2]!]!;
    const normal = authored?.get(creased.uvs![v * 2]!);
    if (normal) creased.normals.set(normal, v * 3);
    const p: [number, number, number] = [creased.positions[v * 3]!, creased.positions[v * 3 + 1]!, creased.positions[v * 3 + 2]!];
    const n: [number, number, number] = [creased.normals[v * 3]!, creased.normals[v * 3 + 1]!, creased.normals[v * 3 + 2]!];
    const [u, w] = uvOf(p, n, s);
    uvs[v * 2] = u; uvs[v * 2 + 1] = w;
  }
  const source = new Uint16Array(joints), weight = new Float32Array(weights);
  // creaseNormals kept the vertex order of first use; map back each new vertex to its source by its provisional id.
  const outJoints = new Uint16Array(count * 4), outWeights = new Float32Array(count * 4);
  for (let v = 0; v < count; v++) {
    const from = creased.uvs![v * 2]!;
    outJoints.set(source.subarray(from * 4, from * 4 + 4), v * 4);
    outWeights.set(weight.subarray(from * 4, from * 4 + 4), v * 4);
  }
  return { positions: creased.positions, normals: creased.normals, indices: creased.indices, uvs, joints: outJoints, weights: outWeights };
}

/**
 * A colour may drive several material families. Separate their meshes for shading, not their colour identity.
 * Defaults (`channels`: each channel's `#RRGGBB`) live in the paint for raw model/tool views; each wearer's suit
 * colours supply runtime overrides.
 */
export function personParts(pieces: readonly Piece[], channels: Readonly<Record<string, string>>): Part[] {
  const groups = new Map<string, { channel: string; family: PersonMaterialFamily; meshes: SkinnedMeshData[] }>();
  for (const piece of pieces) {
    const used = new Map<string, Set<PersonMaterialFamily>>();
    for (const { channel, family } of piece.surfaces) {
      if (!Object.hasOwn(channels, channel)) throw new Error(`${piece.name}: undeclared paint channel ${channel}`);
      const families = used.get(channel);
      if (families) families.add(family);
      else used.set(channel, new Set([family]));
    }
    for (const [channel, families] of used) for (const family of families) {
      const mesh = channelMesh(piece, channel, family);
      if (!mesh) continue;
      const key = `${channel}:${family}`, group = groups.get(key);
      if (group) group.meshes.push(mesh);
      else groups.set(key, { channel, family, meshes: [mesh] });
    }
  }
  return [...groups].map(([name, { channel, family, meshes }]): Part => {
    const color = channels[channel]!;
    const paint: Paint = family === "glass" ? { family: "actor", tint: "wornVisor", color }
      : family === "glow" ? { family: "emissive", tint: "worn", color, level: SUIT_LAMP_LEVEL }
      : { family: "actor", recipe: PERSON_RECIPE[family], tint: "worn", color };
    return {
      name, mesh: removeZeroAreaFaces(joined(meshes)), paint, occludes: family !== "glow", smooth: true, apart: true,
      ...(paint.recipe ? { uvs: "value" as const } : {}),
    };
  }).filter(part => part.mesh.indices.length);
}

/** Skinned meshes as one, their indices moved past the vertices before them. */
function joined(meshes: readonly SkinnedMeshData[]): SkinnedMeshData {
  if (meshes.length === 1) return meshes[0]!;
  const count = (key: "positions" | "uvs" | "joints" | "weights" | "indices") => meshes.reduce((sum, mesh) => sum + mesh[key]!.length, 0);
  const out = {
    positions: new Float32Array(count("positions")), normals: new Float32Array(count("positions")), uvs: new Float32Array(count("uvs")),
    joints: new Uint16Array(count("joints")), weights: new Float32Array(count("weights")), indices: new Uint32Array(count("indices")),
  };
  let vertices = 0, indices = 0;
  for (const mesh of meshes) {
    out.positions.set(mesh.positions, vertices * 3);
    out.normals.set(mesh.normals, vertices * 3);
    out.uvs.set(mesh.uvs!, vertices * 2);
    out.joints.set(mesh.joints, vertices * 4);
    out.weights.set(mesh.weights, vertices * 4);
    for (let i = 0; i < mesh.indices.length; i++) out.indices[indices + i] = mesh.indices[i]! + vertices;
    vertices += mesh.positions.length / 3;
    indices += mesh.indices.length;
  }
  return out;
}
