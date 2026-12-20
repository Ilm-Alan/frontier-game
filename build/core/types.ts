// Supporting types for the generator. Vectors and matrices are plain tuples; matrices are column-major.
import type { RigDefinition } from "../../src/shared/rigs";
import type { DoorId } from "../../src/shared/world";
import type { PackStats } from "./pack";

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
export type Mat4 = [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
];

/** Shipped assets, plus `dev-*` fixtures that only `--only` builds and the shipped build never contains. */
export type AssetId =
  | `room-${string}` | `${string}-light` | "machines" | "weapons" | "ship" | "station-exterior" | "space-rocks" | "space-wreck" | "space-beacon" | "person"
  | "pets" | "decor" | `decor-${string}` | `interior-${string}` | "chest" | "space-enemies" | "space-depots" | "space-cargo"
  | "station-windows" | "space-landmarks" | "space-motion" | "space-sun" | `terrain-${string}`
  | `dev-${string}`;

/** Metres, in the plane of the frame; (x, y) is the lower-left corner. */
export interface Rect { x: number; y: number; w: number; h: number }
export interface GeneratedAsset { id: AssetId; file: string; stats: PackStats; fromCache: boolean }
/** Every anchor kind and its extras: the contract the client reads anchors by. */
export type AnchorExtras =
  | { anchor: "screen"; screen: "REGISTRY" | "STATUS" | "TRAFFIC" | "DIRECTORY"; width: number; height: number }
  /**
 * A painted screen: its picture (src/shared/screens.ts SCREEN_PICTURES), or the picture's `panel`th panel, over its
 * glass, width × height m.
   */
  | { anchor: "screen"; picture: string; panel: number; width: number; height: number }
  | { anchor: "door"; door: DoorId; open: Vec3; seconds: number }
  /** The receiving scale's needle, pivoting about the anchor's local z axis. */
  | { anchor: "weighDial" }
  | { anchor: "muzzle" | "grip" | "support" | "head" | "pad" | "cockpit"; index?: number }
  /** A ship's engine bell: its lip's outer radius in metres, which the flame is sized by. */
  | { anchor: "engine"; index?: number; radius: number }
  /** North-wing fixtures a quest drives: a purge vent (its bank as `index`, the grille's centre on the floor), a
 * crane's moving bridge, trolley and load (children), and the Heart's clamps, links and cradle heat (children). */
  | { anchor: "vent" | "crane" | "core"; index?: number }
  /**
 * A chest's moving parts (build/station/chest.ts): its lid on the hinge (an anchor of its own for each leaf of a pair
 * of doors) and its latch on its pivot (children), each turning `swing` radians about the anchor's `axis` (x: a lid's
 * hinge; y: a door's) as it opens.
   */
  | { anchor: "lid" | "latch"; swing: number; axis: "x" | "y" }
  /** A training target's struck part (build/station/training-bag.ts), rocking on its pivot (children). */
  | { anchor: "swing"; index?: number }
  /**
   * A worked prop's moving part (build/station/props/kit.ts `workPart`), in motion while its interactable is worked:
   * out and back, it moves `move` metres and turns `turn` (a rotation vector, radians), and through the whole work it
   * spins `spin` (a rotation vector a multiple of the part's symmetry), all in its own frame about its origin, so it
   * ends where it began (src/client/view/station.ts WorkPart).
   */
  | { anchor: "work"; move?: Vec3; turn?: Vec3; spin?: Vec3 };
/** = RIGS[kind] (rigs.ts). Bone positions and rotations are relative to the parent bone (or the asset root). */
export type Skeleton = RigDefinition;
/** Stored as `MeshData` with 4 joints and 4 weights per vertex; the weights sum to 1. */
export interface SkinnedMeshData extends MeshDataBase { joints: Uint16Array<ArrayBuffer>; weights: Float32Array<ArrayBuffer> }
/** The slots that change the silhouette. */
export type VisibleSlot = "HELMET" | "TORSO" | "LEGS" | "GLOVES" | "BOOTS";

/** mesh.ts re-exports this as `MeshData`; it lives here so `SkinnedMeshData` can extend it without an import cycle. */
export interface MeshDataBase {
  positions: Float32Array<ArrayBuffer>;
  normals: Float32Array<ArrayBuffer>;
  uvs?: Float32Array<ArrayBuffer>;
  /**
 * Its own paint per vertex, drawn by its generator (a pet's coat markings, build/pets): a gain on the paint's colour,
 * RGBA8 at 128 to 1 (src/engine/pack-format.ts NEUTRAL_PAINT, the gain where it is absent).
   */
  paints?: Uint32Array<ArrayBuffer>;
  /**
 * Its place in the `hull` recipe's plates per vertex (src/shared/recipes.ts RECIPES.hull.plates: the hull's plates, seams and
 * rivets over a ship's scheme), two floats a vertex in the plates' tiles (1 = one repeat): the generator lays metres
 * out and divides by the tile size. Unwrapped, so they run on past 1 (the plates repeat), but always 0 ≤ u, v < DETAIL_RANGE (16, pack-format.ts):
 * the pack keeps them as unorm16 of that range, steps of 1/4096 of a tile. Moved, mirrored and merged as the vertex is;
 * concatenated among meshes that have them, a mesh without lies at (0, 0).
   */
  detail?: Float32Array<ArrayBuffer>;
  /**
 * Its occlusion baked against the object it belongs to, one word a vertex (build/bake/occlusion.ts `occlusionWord`; 0
 * none): baked last, as its bent normal lies in the mesh's space. Merged and split as the vertex is; dropped when the
 * mesh is moved (mesh.ts `transform`).
   */
  occlusion?: Uint32Array<ArrayBuffer>;
  indices: Uint32Array<ArrayBuffer>;
}
