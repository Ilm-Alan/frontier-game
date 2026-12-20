// The engine pack's JSON header, shared by build/core/pack.ts (writer) and src/engine/pack.ts (reader).

import type { Paint } from "../shared/look";
import type { Shape2D } from "../shared/shapes";

export const PACK_MAGIC = 0x314b5046; // "FPK1"
export const PACK_VERSION = 9;
export const CLUSTER_MAX_VERTICES = 64;
export const CLUSTER_MAX_TRIANGLES = 124;
/** u32 words per cluster: center.xyz, radius, cone (snorm8 axis.xyz, cutoff), vertex start, triangle start, counts. */
export const CLUSTER_WORDS = 8;
/** A vertex's paint (build/core/types.ts MeshDataBase.paints) that leaves its albedo as it is: a gain of 1 (× 128) a channel. */
export const NEUTRAL_PAINT = 0x80808080;
/**
 * The detail coordinates' range (build/core/types.ts MeshDataBase.detail): 0 ≤ u, v < this many tiles of the sheet, kept
 * in the `details` section as two unorm16 of it a vertex (pack2x16unorm(detail / DETAIL_RANGE)), steps of 1/4096 tile.
 */
export const DETAIL_RANGE = 16;

type V3 = [number, number, number];

export interface PackSection { offset: number; bytes: number }

/**
 * A local light fitted to one emitter of an emissive mesh (build/core/lights.ts), in the mesh's own space: a segment
 * (`axis` is half of it, zero for a point) swept by `radius`, facing `normal` (zero: every way) with `wrap` of its light
 * reaching past the hemisphere, or inside a cone when `cone` (cos of its outer half-angle) is set, gathered toward its
 * axis by `focus` (lamp-beam.ts BEAM). `power` is the emitter's emitting area over 2π times any gain its part asks
 * for; the engine multiplies in the paint's colour and its own light scale (lamp-record.ts), never the face's display
 * level.
 */
export interface PackLight {
  position: V3;
  axis: V3;
  radius: number;
  normal: V3;
  wrap: number;
  cone?: number;
  focus?: number;
  power: number;
}

export interface PackMesh {
  name: string;
  material: number;
  extras?: Record<string, unknown>;
  vertexOffset: number;
  vertexCount: number;
  /** Skinned meshes: first vertex in the `skin` section (u8 joints ×4, unorm8 weights ×4). */
  skinOffset?: number;
  /**
   * Its vertices' first record in the `uvs`, `paints` and `details` sections, where it carries them (build/core/pack.ts):
   * UVs where its surfaces read them, paint gains where any is not NEUTRAL_PAINT or carries a bevel crest, detail
   * coordinates where its recipe reads them. Without, its UVs are 0, its paint neutral, its detail coordinates 0.
   */
  uvs?: number;
  paints?: number;
  details?: number;
  clusterOffset: number;
  clusterCount: number;
  triangleCount: number;
  boundsMin: V3;
  boundsMax: V3;
  /** Glass and emissive strips cast no shadow and block no light. */
  occludes?: false;
  /** Placed once per matrix (column-major, root space). */
  instances?: number[][];
  /** Geometry in its anchor's space; it moves with the anchor. */
  anchor?: string;
  /** Emissive meshes: the lights their emitters cast (static and anchored meshes; skinned ones carry none). */
  lights?: PackLight[];
}

export interface PackAnchor {
  name: string;
  extras: Record<string, unknown> & { anchor: string };
  /** Root-space matrix in the bind pose. */
  matrix: number[];
  bone?: string;
  /** Relative to `bone`. */
  local?: number[];
}

interface PackBone { name: string; parent: string | null; position: V3; rotation: [number, number, number, number] }

/** What wears a surface where a wear decal lies: the cause decides the mark (src/engine/decal.ts `applyMark`). */
export const WEAR_CAUSES = ["feet", "carts", "hands", "heat", "water", "soil"] as const;
export type WearCause = (typeof WEAR_CAUSES)[number];
/** PackDecal.onto bits: the surfaces a decal marks, by their paint's family. */
export const DECAL_ONTO = { floor: 1, wall: 2, object: 4 } as const;

/**
 * A mark projected onto whatever surfaces of its root lie in its box: `center`, unit `u` and `v` (its normal n = u ×
 * v) and the box's half extents along u, v and n (rest space, metres). `onto` (DECAL_ONTO bits) names the surfaces it
 * marks: 1 floors (tile), 2 walls (field), 4 objects (trim, actor, foliage). Its shape (src/shared/shapes.ts, metres
 * across u and v about the centre) fades in over `feather` metres inside its edge. A `paint` mark lays its colour at
 * `opacity`, `rough` its roughness, standing `relief` metres proud at its edge, thinned by traffic over its `worn`
 * metres at either end along u (none without); an `image` (an effect array layer named `artName("decal", id)`) covers
 * the box; a `wear` mark is its cause's wear at `amount` (0 … 1).
 */
export interface PackDecal {
  center: V3;
  u: V3;
  v: V3;
  half: V3;
  onto: number;
  feather: number;
  mark:
    | { kind: "paint"; shape: Shape2D; color: string; opacity: number; rough: number; relief: number; worn?: number }
    | { kind: "image"; image: string; opacity: number; rough: number }
    | { kind: "wear"; cause: WearCause; shape: Shape2D; amount: number };
}

export interface PackRoot {
  name: string;
  extras?: Record<string, unknown>;
  skeleton?: { bones: PackBone[]; inverseBindOffset: number };
  meshes: PackMesh[];
  anchors: PackAnchor[];
  /**
   * Marks projected onto its surfaces in the material pass (src/engine/decal.ts), in root space; they reach its meshes
   * and its anchors' (by the anchor's rest matrix), not an instanced mesh, whose copies share one mesh space.
   */
  decals?: PackDecal[];
  /**
   * The grid the decals are found by (src/shared/decal-grid.ts DecalGrid), built by the pack writer: its origin and
   * size, and its first cell in the `decalCells` section. Present exactly when `decals` is.
   */
  decalGrid?: { origin: [number, number]; size: [number, number]; cell: number };
}

/**
 * `bvhNodes`: 8 words per node (min.xyz, left child or first triangle as u32 bits, max.xyz, triangle count as u32 bits,
 * 0 for an interior node whose children are adjacent). `bvhTriangles`: v0, v1, v2 (pack-global vertices) and the pack
 * material, in leaf order. Only static, opaque, unskinned meshes are in it: the surfaces rays meet. `uvs` (two f32),
 * `paints` (RGBA8) and `details` (DETAIL_RANGE's two unorm16): a record a vertex of each mesh that carries them
 * (PackMesh `uvs`, `paints`, `details`). `occlusion`: each vertex's baked occlusion (build/core/occlusion.ts
 * `OCCLUSION_WORD`), one word a vertex where any mesh of the pack has it (0, none, on the meshes without), else empty.
 * `decalCells`: every root's decal grid cells (PackRoot `decalGrid`), DECAL_CELL_SLOTS u16 slots (four words) a cell.
 */
export interface PackJson {
  version: number;
  id: string;
  materials: Paint[];
  roots: PackRoot[];
  sections: Record<
    | "positions" | "normals" | "uvs" | "paints" | "details" | "occlusion" | "skin" | "clusters" | "clusterVertices" | "clusterTriangles"
    | "inverseBinds" | "decalCells" | "bvhNodes" | "bvhTriangles",
    PackSection
  >;
  counts: {
    vertices: number; clusters: number; triangles: number; clusterVertices: number; skinVertices: number; bvhNodes: number; bvhTriangles: number;
  };
}
