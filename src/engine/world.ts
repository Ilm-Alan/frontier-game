// Packs take runs from shared GPU pools and give them back on removal.
// Published worlds reserve the build's measured resident set; studio worlds use explicit working limits.
import type { Paint } from "../shared/look";
import { linearColor, PAINT_FAMILIES } from "../shared/look";
import { isRecipeRef, PALETTE_CLASSES, RECIPE_INDEX } from "../shared/recipes";
import type { Figure } from "./capsules";
import type { Mat4, Vec3 } from "./math";
import { mat4 } from "./math";
import type { Pack } from "./pack";
import { DECAL_GRID_ROWS, DECAL_ROWS, DECAL_TABLE_WIDTH, DecalTable, NO_DECALS, type DecalEntry } from "./decal-table";
import { CLUSTER_WORDS, NEUTRAL_PAINT, type PackMesh } from "./pack-format";
import { RangePool, type Range } from "./ranges";
import { loadedGeometryPools, type GeometryPools } from "./assets";
import { DrawingLods, linkDrawingLods, type DrawingLod } from "./drawing-lod";
import type { Camera } from "./lighting";
import { CameraSurfaces } from "./camera-surfaces";
import { drive, driveSliced } from "./slices";
import { DEVICE_BUFFER_FLOOR } from "./gpu";

/** Words of a pack's surface table written, and cluster vertices rebased, between a streamed pack's slices. */
const SURFACE_CHUNK = 1 << 18;
const REBASE_CHUNK = 1 << 18;

/**
 * Studio working limits and the runtime's non-geometry capacities, in elements. A published world sizes its geometry
 * pools from its own packs (assets.ts `loadedGeometryPools`); these hold one pack in the studio, and Tycho's ground is
 * the largest, 6.8 million vertices with its old port and peak.
 */
export const CAPACITY = {
  vertices: 8 << 20,
  clusters: 1 << 18,
  clusterVertices: 9 << 20,
  triangles: 7 << 20,
  instances: 1 << 18,
  materials: 1 << 12,
  refs: 1 << 21,
  bvhNodes: 2 << 20,
  bvhTriangles: 4 << 20,
  rayInstances: 64,

  dynamicVertices: 7 << 21,
  skinVertices: 1 << 20,
  /** Initial joint storage; palettes grow it to the device's storage binding limit as needed. */
  joints: 1 << 13,
  /** Jobs for all legal shown instances: at most instances + dynamicVertices / (2 * SKIN_SPAN), rounded up. */
  skinJobs: 1 << 19,
} as const;

/** Byte sizes of the geometry-sized world buffers; posed vertices keep their full independent reserve. */
export function worldGeometryBytes(pools: GeometryPools) {
  return {
    positions: (pools.vertices + CAPACITY.dynamicVertices) * 12,
    normals: (pools.vertices + CAPACITY.dynamicVertices) * 4,
    surfaces: pools.vertices * 16,
    geometry: (4 + pools.clusters * CLUSTER_WORDS + pools.clusterVertices + pools.triangles) * 4 + CAPACITY.instances * 2,
    skin: pools.skinVertices * 8,
  };
}

/** The pools a pack takes one run of each from (the ray tracing scene's only with `rays`). */
export const PACK_POOLS = ["vertices", "clusters", "clusterVertices", "triangles", "skinVertices", "bvhNodes", "bvhTriangles"] as const;
type PackPool = (typeof PACK_POOLS)[number];

/** A pool's use (`GpuWorld.pools`): elements held, the longest free run, its size. */
export interface PoolUse { used: number; largestFree: number; capacity: number }

/**
 * The occlusion texture's words a row, the runs of static vertices it can hold (`GpuWorld.occlusion`) and its rows at
 * most (WebGPU's guaranteed texture height).
 */
export const OCCLUSION_ROW = 2048;
export const OCCLUSION_RUNS = 1024;
const OCCLUSION_MAX_ROWS = 8192;

/**
 * A pack in the world, as `removePack` gives it back: where its run of each pool starts, its decals' entries in the
 * table, its occlusion (its rows and its run: first vertex, words, first word) and its ray instance (bounds, root).
 */
interface HeldPack {
  readonly runs: Readonly<Record<PackPool, Range>>;
  readonly decals: readonly DecalEntry[];
  readonly occlusion: { row: number; rows: number; run: readonly [number, number, number] } | null;
  readonly ray: Float32Array | null;
}

/**
 * WGSL `Instance`: world, previous world, first tint, params, second and third tints, paint multiply and its cover's
 * end (w), glow and its cover's start (w), marks (decals' header, sun-field index, standing receiver flag, outline).
 */
const INSTANCE_FLOATS = 60;
/** `Instance.params.x` bits (WGSL `INSTANCE_BAKED`, `INSTANCE_SEAMLESS`): posed by the skinning pass; lit by the bake; painted without its own offset. */
const INSTANCE_SKINNED = 1;
const INSTANCE_BAKED = 2;
export const INSTANCE_SEAMLESS = 4;
/**
 * WGSL `Material`: color (vec4f); params (family, the recipe's index or NO_RECIPE, tint, light); shade (the paint's
 * range lo and hi, its ramp's class or −1, 0).
 */
const MATERIAL_WORDS = 12;

export const REF_DOUBLE_SIDED = 1;
export const REF_NO_SHADOW = 2;
/**
 * May move (actors, weapons, props): casts into the sun's moving map, not the static one, and into the lamps' live
 * tiles, not their static ones.
 */
export const REF_DYNAMIC = 4;
/** Posed each frame by the skinning pass: its clusters' bind-pose bounds are widened by SKIN_REACH. */
export const REF_SKINNED = 8;
/** Glass: drawn over the lit frame by the forward pass, not into the visibility buffer. */
export const REF_TRANSPARENT = 16;
/**
 * Placed dynamic but standing still in open space (a station, a depot, a landmark): casts into the live maps for
 * moving subjects; its own surfaces read their resident fixed-sun field rather than those maps.
 */
export const REF_STANDING = 32;
/** Metres a posed vertex may stray from its bind-pose cluster bounds. */
export const SKIN_REACH = 1.2;
/** WGSL `SkinJob`: source vertex, target vertex, count, skin record, first joint, total jobs (first record only), padding. */
const SKIN_JOB_WORDS = 8;
/** Vertices one skinning job poses at most: a mesh is split into jobs this long, so no workgroup row idles long. */
export const SKIN_SPAN = 256;

export const FAMILY = Object.fromEntries(PAINT_FAMILIES.map((family, i) => [family, i])) as Record<Paint["family"], number>;
/** A paint's tint mode (shared/look.ts Paint.tint), as the material pass reads it; `ramp` is a finish recipe coloured by its paint's ramp. */
export const TINT = {
  none: 0, accent: 1, schemePrimary: 2, colour: 3, visor: 4, eye: 5, fur: 6, worn: 7, wornVisor: 8, schemeSecondary: 9, schemeAccent: 10, ramp: 11,
} as const;
export const NO_RECIPE = 0xffffffff;

export interface MeshHandle {
  readonly name: string;
  readonly material: number;
  readonly paint: Paint;
  readonly clusterOffset: number;
  readonly clusterCount: number;
  readonly triangleCount: number;
  readonly boundsMin: readonly [number, number, number];
  readonly boundsMax: readonly [number, number, number];
  readonly source: PackMesh;
  /** First vertex in the pools, and the vertex count. */
  readonly vertexOffset: number;
  readonly vertexCount: number;
  /** Skinned meshes: first record in the skin pool. */
  readonly skinOffset?: number;
  /** Its decals' header in the decal table (decal-table.ts), absent where none mark it. */
  readonly decals?: number;
  /** An error-bounded drawing variant; absent on authored-only meshes and rigged actors. */
  drawingLod?: DrawingLod;
}

export interface PackHandle {
  readonly pack: Pack;
  /** Meshes by root name, in pack order. */
  readonly roots: ReadonlyMap<string, readonly MeshHandle[]>;
  /** Its first triangle in the world's pool: its clusters' `triangleStart` is pack-local plus this. */
  readonly triangleBase: number;
}

export interface Instance {
  readonly index: number;
  /** The current drawing mesh; detail changes preserve the instance and all of its state. */
  mesh: MeshHandle;
  world: Mat4;
  /** Three linear RGBA colours (12 floats) its material's tint mode reads: a person's suit colours (suit, tone or glass), a ship scheme's three. */
  tint: Float32Array;
  /**
 * The view's colour override, over whatever the paint and tints give (`touch` after changing either): `paint` (linear
 * RGB, white by default) multiplies the albedo; `glow` (linear RGB, black by default) is added as light the surface
 * gives off, in display terms: divided by the look's exposure, so it reads alike in a bright room and a dark one. A
 * weapon materialising, an ore fragment and a mined rock are lit with them.
   */
  paint: Float32Array;
  glow: Float32Array;
  visible: boolean;
  /**
   * Build mode's rim round a piece (`touch` after changing it): its group (≥ 1: what it is told apart from, every mesh of
   * one piece alike) × 4 + its tier (outline.ts OUTLINE_TIERS); 0 or absent, none.
   */
  outline?: number;
  /**
 * How much of it is drawn, 0–1 (1 by default; `GpuWorld.setCover`). Every pass that rasterizes it (the camera's, the
 * sun's moving map and figure tiles) keeps the fragments where a 4×4 ordered dither's threshold falls under it, the
 * pattern held still from frame to frame (wgsl.ts `ditherThreshold`); the temporal pass resolves the camera's screen
 * door over the jitter's phases. At 0 it is not drawn at all, as if hidden. The sun's static map holds only static
 * casters, drawn whole; the lamps' maps take no mover.
   */
  cover: number;
  /** Casts into the sun's shadow map. */
  readonly castsShadow: boolean;
  /** May move after placement: its shadows follow it (the moving map, the lamps' live tiles). Set once by `GpuWorld.setDynamic`. */
  dynamic: boolean;
  /** Explicit actor/model ownership, independent of skinning and preserved across detail changes. */
  readonly shadowOwner?: object;
  /** Dynamic but standing still in open space (REF_STANDING): set once at placement (`InstanceOptions.standing`). */
  readonly standing: boolean;
  /** One-based resident standing sun-field index; absent for subjects without a fixed-sun field. */
  readonly sunBake?: number;
  /** Lit by a bake (baked.ts: the station's, or the cabin's): its surfaces read the lightmap, its lights are in it. `GpuWorld.setBaked`. */
  baked: boolean;
  /** One piece of a larger surface: its paint is laid without the offset every other instance has of its own (`InstanceOptions.seamless`). */
  readonly seamless?: boolean;
  /** A renderer's current native-coordinate layer, independent of gameplay visibility. */
  renderable?: boolean;
  /**
 * Skinned: where its joints start, and while it is shown its two posed copies in the dynamic pool from `posed` (this
 * frame's is copy `current`); null while hidden. `lastRevision` is the palette revision last posed into that copy.
   */
  readonly skin?: { joints: number; posed: number | null; current: number; lastRevision: number };
  /** Left out of a crowd past the posed vertex reserve, its farthest figures first (`GpuWorld.flush`); drawn as hidden. */
  crowded?: boolean;
}

/** Whether an instance is drawn: shown, with some cover, and not left out of a crowd. */
export const isDrawn = (instance: Instance): boolean => instance.visible && instance.renderable !== false && instance.cover > 0 && instance.crowded !== true;

/** A bounding sphere: x, y, z, radius. */
export type Sphere = [number, number, number, number];

export interface InstanceOptions {
  /** Physical scenery participates in the on-foot camera's exact rendered-surface queries. Actors/effects do not. */
  cameraCollision?: boolean;
  castsShadow?: boolean;
  dynamic?: boolean;
  shadowOwner?: object;
  /** A dynamic instance in open space that never moves (REF_STANDING); its self shadows are offline. */
  standing?: boolean;
  /**
   * Stands outside a station's windows (its exterior, the ships moored and passing there): takes the sun with no live
   * shadow, as a standing receiver without a field of its own does (marks.z). The static map stops a metre past the
   * rooms and nothing in the live maps or the figures' tiles stands for the walls between, so a figure in the rooms
   * would shadow the hull 15 m outside through solid wall.
   */
  outside?: boolean;
  /** One-based index in `SceneRenderer.placeStandingBaked` metadata, shared by every part of one structure. */
  sunBake?: number;
  /** One piece of a larger surface (open ground's chunks): its paint takes no offset of its own, so it runs on unbroken across the pieces. */
  seamless?: boolean;
  /** Up to three linear RGBA colours, 4 floats each (a ship scheme's primary, secondary and accent, a person's suit colours, a lamp's gain). */
  tint?: readonly number[];
  /** A skinned mesh's first joint (allocateJoints): its skinning matrices live there. */
  joints?: number;
}

/** What the world puts in front of a frame, for the bench and the perf overlay. */
interface WorldStats {
  /** Cluster references the culling pass walks (every visible instance's clusters), as of the last flush. */
  refs: number;
  /** Visible instances. */
  instances: number;
  /**
 * Triangles submitted before culling over the views drawn every frame: the camera's (every visible instance) and the
 * sun's moving map (the dynamic casters). The static map is drawn only when the static world changes.
   */
  triangles: number;
  /** Dynamic-pool vertices held by shown skinned instances (two posed copies each), as of the last flush. */
  posedVertices: number;
}

interface ReferenceTable {
  readonly buffer: GPUBuffer;
  readonly triangles: Uint32Array<ArrayBuffer>;
  data: Uint32Array;
  count: number;
  hasWater: boolean;
  dirty: boolean;
}

/** A typed array twice as long, holding `array`'s values. */
function grow<T extends Float32Array | Uint32Array>(array: T): T {
  const grown = new (array.constructor as new (length: number) => T)(array.length * 2);
  grown.set(array);
  return grown;
}

export class GpuWorld {
  readonly positions: GPUBuffer;
  readonly normals: GPUBuffer;
  /**
 * Each static vertex's surface, four words (wgsl.ts `vertexUv`, `vertexPaint`, `vertexDetail`): its UV (two f32 as
 * bits), its paint (pack.ts `paints`, one RGBA8 gain × 128) and its detail coordinates (pack.ts `details`, two unorm16
 * of DETAIL_RANGE tiles; 0 without). One buffer, so the material pass reads them all through one binding.
   */
  readonly surfaces: GPUBuffer;
  /** Packed cluster records, vertex references, triangles and figure tiles; the first four words locate each section. */
  readonly geometry: GPUBuffer;
  /** Byte offset of the packed u16 instance-to-figure-tile table in geometry (zero means no tile). */
  readonly figureTableOffset: number;
  readonly geometryPools: GeometryPools;
  private readonly geometryOffsets: readonly [number, number, number];
  readonly instances: GPUBuffer;
  readonly materials: GPUBuffer;
  /** The selected layer's stable cluster-reference buffer; encoded work must retain its own binding. */
  get refs(): GPUBuffer { return this.referenceTables[this.referenceLayer].buffer; }
  /**
 * The baked occlusion of the packs that carry it (pack.ts `occlusion`, the ships' modules; space-light.ts), sized to
 * them and nothing for a world without any: their words, OCCLUSION_ROW a row of an r32uint texture, each pack's from a
 * row of its own on (remade taller as a pack needs rows past its end, `occlusionVersion` moving with it; rows a pack
 * gave back are taken again first); and the runs of static vertices they belong to, OCCLUSION_RUNS at most (WGSL
 * `OcclusionRuns`: the count, then first vertex, count and first word each), which the material pass looks a vertex
 * up in (material.ts `vertexOcclusion`).
   */
  readonly occlusionRuns: GPUBuffer;
  occlusionVersion = 0;
  private occlusionWords: GPUTexture | null = null;
  private readonly occlusionRunData = new Uint32Array(4 + OCCLUSION_RUNS * 4);
  private readonly occlusionRowPool = new RangePool(OCCLUSION_MAX_ROWS);
  private occlusionRows = 0;
  /**
 * The ray tracing scene, held only by a world made with `rays` (the shot and art pages' studio GI; the game traces
 * none, so its pools are empty and its buffers a placeholder each): every pack added with `rays`, one BVH each;
 * `rayInstances` lists them (bounds, root), `rayInstanceCount` of them.
   */
  readonly bvhNodes: GPUBuffer;
  readonly bvhTriangles: GPUBuffer;
  readonly rayInstances: GPUBuffer;
  /** Skinning: every skinned pack's joints and weights, the skinning matrices, and this frame's jobs. */
  readonly skin: GPUBuffer;
  /** Replaced on palette growth; consumers must rebind when `jointsRevision` changes. */
  joints: GPUBuffer;
  jointsRevision = 0;
  readonly skinJobs: GPUBuffer;
  /** This frame's skinning jobs, each at most SKIN_SPAN vertices: the dispatch's rows. */
  skinJobCount = 0;
  rayInstanceCount = 0;
  get refCount(): number { return this.referenceTables[this.referenceLayer].count; }
  /** Drawn water requires the preceding resolved frame even when temporal antialiasing is disabled. */
  get hasWater(): boolean { return this.referenceTables[this.referenceLayer].hasWater; }
  /** The refs' triangles by their flags (REF_*), as of this layer's last flush (view.ts). */
  get refTriangles(): Uint32Array<ArrayBuffer> { return this.referenceTables[this.referenceLayer].triangles; }
  /**
 * A counter that moves whenever the static casters drawn change: one joins, shows, hides or goes. The sun's static map
 * and the lamps' static tiles draw only what is visible, so a map drawn while the cabin was hidden (under a
 * transition's cover) would otherwise let the sun through its walls.
   */
  staticVersion = 0;
  private readonly boundsMin: [number, number, number] = [Infinity, Infinity, Infinity];
  private readonly boundsMax: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  private boundsVersion = -1;
  /**
 * World bounds of the static shadow casters shown now, refitted when `staticVersion` moves: the sun's static map spans
 * them, so a station left behind never stretches the cabin's map coarse.
   */
  get staticMin(): Vec3 { this.fitStatic(); return this.boundsMin; }
  get staticMax(): Vec3 { this.fitStatic(); return this.boundsMax; }
  private fitStatic(): void {
    if (this.boundsVersion === this.staticVersion) return;
    this.boundsVersion = this.staticVersion;
    const lo = this.boundsMin, hi = this.boundsMax, p: Vec3 = [0, 0, 0];
    lo.fill(Infinity); hi.fill(-Infinity);
    for (const instance of this.instanceList) {
      // The room layer's casters (renderLayer): the exterior beyond a cabin's windows is never the static map's.
      if (!instance || !instance.visible || this.instanceLayers[instance.index] !== 0 || !instance.castsShadow || instance.dynamic) continue;
      const { boundsMin: a, boundsMax: b } = instance.mesh, w = instance.world;
      for (let corner = 0; corner < 8; corner++) {
        const x = corner & 1 ? b[0] : a[0], y = corner & 2 ? b[1] : a[1], z = corner & 4 ? b[2] : a[2];
        for (let k = 0; k < 3; k++) {
          p[k] = w[k]! * x + w[4 + k]! * y + w[8 + k]! * z + w[12 + k]!;
          if (p[k]! < lo[k]!) lo[k] = p[k]!;
          if (p[k]! > hi[k]!) hi[k] = p[k]!;
        }
      }
    }
  }
  /** The posed models whose rigs carry capsules: the figures the occlusion pass darkens the room about (capsules.ts). */
  readonly occluders = new Set<Figure>();
  readonly cameraObstruction = new CameraSurfaces();
  private readonly meshPacks = new WeakMap<MeshHandle, Pack>();
  /** Every drawn dynamic caster's bounding sphere as of the last flush: what the lamps' live tiles draw (lamp-shadows.ts). */
  readonly movers = new Map<Instance, Sphere>();

  /** Each pool's runs (ranges.ts): a pack takes one of each, given back when it goes (`removePack`). */
  private readonly packPools: Readonly<Record<PackPool, RangePool>>;
  /** Every pack in the world, by its handle. */
  private readonly held = new Map<PackHandle, HeldPack>();
  private readonly materialIndex = new Map<string, number>();
  private readonly materialData = new Uint32Array(CAPACITY.materials * MATERIAL_WORDS);
  private materialCount = 0;
  private readonly instanceData = new Float32Array(CAPACITY.instances * INSTANCE_FLOATS);
  private readonly instanceWords = new Uint32Array(this.instanceData.buffer);
  private readonly instanceList: Instance[] = [];
  /** Instance slots given back by removed instances, for the next to take. */
  private readonly freeSlots: number[] = [];
  /**
 * The dynamic pool (pool-relative runs; ranges.ts). A skinned instance takes one run of twice its vertices when first
 * drawn after being shown and gives it back when hidden or removed.
   */
  private readonly posed = new RangePool(CAPACITY.dynamicVertices);
  /** Every skinned instance, for seating a crowd within the posed reserve (`seatCrowd`). */
  private readonly skinned = new Set<Instance>();
  /** Where a crowd is ranked from, nearest first: the camera's eye, set by the renderer before `flush`. */
  readonly focus: Vec3 = [0, 0, 0];
  private readonly jobs = new Uint32Array(CAPACITY.skinJobs * SKIN_JOB_WORDS);
  private jointTop = 0;
  private readonly freeJoints = new Map<number, number[]>();
  private jointData = new Float32Array(CAPACITY.joints * 16);
  private readonly jointRevisions = new Map<number, number>();
  private readonly jointsDirty = { from: Infinity, to: 0 };
  private readonly dirtyInstances = new Set<number>();
  /** Scratch marks for uploading adjacent dirty slots together, without including a hidden layer's pending slots. */
  private readonly instanceUploads = new Uint8Array(CAPACITY.instances);
  /** Root transforms moved last frame: uploaded once more so their previous transform catches up. */
  private readonly settling = new Set<number>();
  private readonly referenceTables: readonly [ReferenceTable, ReferenceTable];
  private readonly instanceLayers = new Uint8Array(CAPACITY.instances);
  private referenceLayer: 0 | 1 = 0;
  private artOpaque = false;
  readonly details = new DrawingLods((instance, mesh) => {
    instance.mesh = mesh;
    this.instanceWords[instance.index * INSTANCE_FLOATS + 56] = mesh.decals ?? NO_DECALS;
    this.invalidateRefs(instance);
    this.touch(instance);
    if (instance.visible && instance.cover > 0) this.staticChanged(instance);
  });

  /** Inspection only: glass becomes a two-sided opaque receiver for albedo/light/AO diagnostics. */
  setArtOpaque(enabled: boolean): void {
    if (enabled === this.artOpaque) return;
    this.artOpaque = enabled;
    for (const table of this.referenceTables) table.dirty = true;
  }
  /** Placed instances whose mesh carries lights (lights.ts), shown or not; posed (skinned) meshes carry none. */
  readonly lit = new Set<Instance>();

  figures = new Float32Array(4 * 64);
  figureCount = 0;
  /** Each of those figures' instances as of the last flush: its index and its figure's, a pair each, `memberCount` pairs. */
  members = new Uint32Array(2 * 256);
  memberCount = 0;
  /** Owner references outlive hidden frames and are released with their last placed instance. */
  private readonly figureOwners = new Map<object, { frame: number; index: number; refs: number }>();
  private figureFrame = 0;

  /** Every pack's decals (decal-table.ts), uploaded into `decals` and `decalGrid` as packs bring them. */
  private readonly decalTable = new DecalTable();
  private decalTexture: GPUTexture | null = null;
  private decalGridTexture: GPUTexture | null = null;

  constructor(
    private readonly device: GPUDevice,
    /** An image decal's picture's layer in the effect array, its load started on first request. */
    private readonly imageLayer: (name: string) => number,
    /** Holds a ray tracing scene (`addPack`'s `rays`). */
    rays = false,
    geometryPools: GeometryPools = loadedGeometryPools() ?? CAPACITY,
  ) {
    this.geometryPools = geometryPools;
    const sizes: Record<PackPool, number> = { ...this.geometryPools, bvhNodes: rays ? CAPACITY.bvhNodes : 0, bvhTriangles: rays ? CAPACITY.bvhTriangles : 0 };
    this.packPools = Object.fromEntries(PACK_POOLS.map(name => [name, new RangePool(sizes[name])])) as Record<PackPool, RangePool>;
    const storage = (label: string, size: number, extra = 0) => {
      if (size > DEVICE_BUFFER_FLOOR) throw new Error(`${label}: ${size} bytes exceeds the ${DEVICE_BUFFER_FLOOR}-byte storage binding every supported GPU offers`);
      return device.createBuffer({ label, size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | extra });
    };
    const bytes = worldGeometryBytes(this.geometryPools);
    // Posed vertices follow the static pool: the static data never moves, the posed regions come and go.
    this.positions = storage("positions", bytes.positions);
    this.normals = storage("normals", bytes.normals);
    this.surfaces = storage("surfaces", bytes.surfaces);
    this.geometryOffsets = [4, 4 + sizes.clusters * CLUSTER_WORDS, 4 + sizes.clusters * CLUSTER_WORDS + sizes.clusterVertices];
    this.figureTableOffset = (this.geometryOffsets[2] + sizes.triangles) * 4;
    this.geometry = storage("cluster geometry", bytes.geometry);
    device.queue.writeBuffer(this.geometry, 0, new Uint32Array([...this.geometryOffsets, this.figureTableOffset / 4]));
    this.instances = storage("instances", CAPACITY.instances * INSTANCE_FLOATS * 4);
    this.materials = storage("materials", CAPACITY.materials * MATERIAL_WORDS * 4);
    const references = (label: string): ReferenceTable => ({
      buffer: storage(label, CAPACITY.refs * 16), triangles: new Uint32Array(64),
      data: new Uint32Array(0), count: 0, hasWater: false, dirty: true,
    });
    this.referenceTables = [references("cluster refs interior"), references("cluster refs exterior")];
    this.bvhNodes = storage("bvh nodes", Math.max(sizes.bvhNodes, 1) * 32);
    this.bvhTriangles = storage("bvh triangles", Math.max(sizes.bvhTriangles, 1) * 16);
    this.rayInstances = storage("ray instances", CAPACITY.rayInstances * 32, GPUBufferUsage.UNIFORM);
    this.skin = storage("skin", bytes.skin);
    this.joints = storage("joints", CAPACITY.joints * 64);
    this.skinJobs = storage("skin jobs", CAPACITY.skinJobs * SKIN_JOB_WORDS * 4);
    this.occlusionRuns = device.createBuffer({ label: "occlusion runs", size: this.occlusionRunData.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  private invalidateRefs(instance: Instance): void {
    this.referenceTables[this.instanceLayers[instance.index] as 0 | 1].dirty = true;
  }

  /** The occlusion texture (a texel alone until a pack brings any, made when first bound). */
  get occlusion(): GPUTexture { return (this.occlusionWords ??= this.occlusionTexture(0)); }

  /** The occlusion texture of `rows` rows; a texel alone for none. */
  private occlusionTexture(rows: number): GPUTexture {
    return this.device.createTexture({
      label: "occlusion", size: rows ? [OCCLUSION_ROW, rows] : [1, 1], format: "r32uint",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
    });
  }

  /** A pack's occlusion words (`words`, one a vertex from static vertex `first`) into rows of the texture, grown to hold them. */
  private addOcclusion(words: Uint32Array, first: number): NonNullable<HeldPack["occlusion"]> {
    const rows = Math.ceil(words.length / OCCLUSION_ROW), row = this.occlusionRowPool.allocate(rows);
    if (row === null) throw new Error(`occlusion rows capacity ${OCCLUSION_MAX_ROWS} exceeded`);
    if (row + rows > this.occlusionRows) {
      const grown = this.occlusionTexture(row + rows);
      if (this.occlusionRows > 0) {
        const encoder = this.device.createCommandEncoder({ label: "occlusion grow" });
        encoder.copyTextureToTexture({ texture: this.occlusion }, { texture: grown }, [OCCLUSION_ROW, this.occlusionRows]);
        this.device.queue.submit([encoder.finish()]);
      }
      this.occlusionWords?.destroy();
      this.occlusionWords = grown;
      this.occlusionRows = row + rows;
      this.occlusionVersion++;
    }
    const padded = new Uint32Array(rows * OCCLUSION_ROW);
    padded.set(words);
    this.device.queue.writeTexture({ texture: this.occlusion, origin: [0, row] }, padded, { bytesPerRow: OCCLUSION_ROW * 4 }, [OCCLUSION_ROW, rows]);
    return { row, rows, run: [first, words.length, row * OCCLUSION_ROW] };
  }

  /** The occlusion runs of every pack held into the material pass's table. */
  private writeOcclusionRuns(): void {
    const runs = this.occlusionRunData;
    runs.fill(0);
    let count = 0;
    // In vertex order: the material pass finds a vertex's run by bisection.
    const held = [...this.held.values()].flatMap(({ occlusion }) => occlusion ? [occlusion.run] : []).sort((a, b) => a[0] - b[0]);
    for (const run of held) runs.set(run, 4 + count++ * 4);
    runs[0] = count;
    this.device.queue.writeBuffer(this.occlusionRuns, 0, runs);
  }

  /** The decals' texture and the grids' (decal-table.ts), made when first bound or first written. */
  get decals(): GPUTexture { return (this.decalTexture ??= this.decalTextureOf("decals", "rgba32float", DECAL_ROWS)); }
  get decalGrid(): GPUTexture { return (this.decalGridTexture ??= this.decalTextureOf("decal grid", "rgba32uint", DECAL_GRID_ROWS)); }

  private decalTextureOf(label: string, format: GPUTextureFormat, rows: number): GPUTexture {
    return this.device.createTexture({ label, size: [DECAL_TABLE_WIDTH, rows], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  }

  /** The table's rows a pack's decals changed into the two textures. */
  private uploadDecals(decalRows: readonly [number, number], gridRows: readonly [number, number]): void {
    const queue = this.device.queue, row = DECAL_TABLE_WIDTH * 4;
    const write = (texture: GPUTexture, data: Float32Array | Uint32Array, [from, to]: readonly [number, number]) =>
      queue.writeTexture({ texture, origin: [0, from] }, data, { offset: from * row * 4, bytesPerRow: row * 4 }, [DECAL_TABLE_WIDTH, to - from]);
    write(this.decals, this.decalTable.decals, decalRows);
    if (gridRows[1] > gridRows[0]) write(this.decalGrid, this.decalTable.cells, gridRows);
  }

  /**
 * Uploads a pack's geometry into a run of each pool, rebasing its indices; with `rays`, its BVH joins the ray tracing
 * scene. `zone`: one of the packs of the zone stood in, which all go together when it is left (`removePack`): its runs
 * come from the pools' high ends (ranges.ts), free in one piece for the next zone's.
   */
  addPack(pack: Pack, options: { rays?: boolean; zone?: boolean } = {}): PackHandle {
    return drive(this.assemblePack(pack, options, () => false, false));
  }

  /** `addPack` a slice of `budgetMs()` a frame (slices.ts): the pack is placeable only once this resolves. */
  addPackSliced(pack: Pack, budgetMs: () => number, report?: (ms: number) => void, options: { rays?: boolean; zone?: boolean } = {}): Promise<PackHandle> {
    return driveSliced(more => this.assemblePack(pack, options, more, true), budgetMs, report);
  }

  private *assemblePack(pack: Pack, options: { rays?: boolean; zone?: boolean }, more: () => boolean, chunked: boolean): Generator<void, PackHandle> {
    const { counts } = pack.json, id = pack.json.id, rays = options.rays === true && counts.bvhNodes > 0;
    if (pack.occlusion.length && this.occlusionRunData[0]! >= OCCLUSION_RUNS) throw new Error(`${id}: occlusion runs capacity ${OCCLUSION_RUNS} exceeded`);
    if (rays && this.rayInstanceCount >= CAPACITY.rayInstances) throw new Error(`${id}: ray instance capacity ${CAPACITY.rayInstances} exceeded`);
    const sizes: Record<PackPool, number> = {
      vertices: counts.vertices, clusters: counts.clusters, clusterVertices: counts.clusterVertices, triangles: counts.triangles,
      skinVertices: counts.skinVertices, bvhNodes: rays ? counts.bvhNodes : 0, bvhTriangles: rays ? counts.bvhTriangles : 0,
    };
    const runs = {} as Record<PackPool, Range>;
    for (const name of PACK_POOLS) {
      const pool = this.packPools[name], start = pool.allocate(sizes[name], options.zone);
      if (start === null) {
        for (const [taken, run] of Object.entries(runs)) this.packPools[taken as PackPool].release(run.start, run.count);
        throw new Error(`${id}: ${name} capacity ${pool.capacity} exceeded (${sizes[name]} wanted, ${pool.used} held, the longest free run ${pool.largestFree})`);
      }
      runs[name] = { start, count: sizes[name] };
    }
    const held: { runs: Record<PackPool, Range>; decals: DecalEntry[]; occlusion: HeldPack["occlusion"]; ray: Float32Array | null } =
      { runs, decals: [], occlusion: null, ray: null };
    const vertexBase = runs.vertices.start, clusterBase = runs.clusters.start, triangleBase = runs.triangles.start;
    const roots = new Map<string, MeshHandle[]>();
    try {
      const queue = this.device.queue;
      queue.writeBuffer(this.positions, vertexBase * 12, pack.positions);
      queue.writeBuffer(this.normals, vertexBase * 4, pack.normals);
      if (more()) yield;
      // Each vertex's UV, paint and detail word, from the meshes that carry them (pack-format.ts PackMesh): 0 UVs, a
      // neutral paint and 0 detail coordinates elsewhere.
      const surfaces = new Uint32Array(counts.vertices * 4), uvBits = new Uint32Array(pack.uvs.buffer, pack.uvs.byteOffset, pack.uvs.length);
      for (let k = 2; k < surfaces.length; k += 4) {
        surfaces[k] = NEUTRAL_PAINT;
        if ((k & REBASE_CHUNK - 1) === 2 && more()) yield;
      }
      for (const root of pack.json.roots) for (const mesh of root.meshes) {
        const { vertexOffset: first, vertexCount: count, uvs, paints, details } = mesh;
        for (let i = 0; i < count; i++) {
          const o = (first + i) * 4;
          if (uvs !== undefined) { surfaces[o] = uvBits[(uvs + i) * 2]!; surfaces[o + 1] = uvBits[(uvs + i) * 2 + 1]!; }
          if (paints !== undefined) surfaces[o + 2] = pack.paints[paints + i]!;
          if (details !== undefined) surfaces[o + 3] = pack.details[details + i]!;
        }
        if (more()) yield;
      }
      // Whole, or a slice's worth at a time.
      for (let at = 0; at < surfaces.length; at += chunked ? SURFACE_CHUNK : surfaces.length) {
        queue.writeBuffer(this.surfaces, vertexBase * 16 + at * 4, surfaces, at, Math.min(chunked ? SURFACE_CHUNK : surfaces.length, surfaces.length - at));
        if (more()) yield;
      }
      if (pack.occlusion.length) held.occlusion = this.addOcclusion(pack.occlusion, vertexBase);
      const vertices = new Uint32Array(pack.clusterVertices.length);
      for (let i = 0; i < vertices.length; i += REBASE_CHUNK) {
        for (let end = Math.min(i + REBASE_CHUNK, vertices.length), k = i; k < end; k++) vertices[k] = pack.clusterVertices[k]! + vertexBase;
        if (more()) yield;
      }
      queue.writeBuffer(this.geometry, (this.geometryOffsets[1] + runs.clusterVertices.start) * 4, vertices);
      queue.writeBuffer(this.geometry, (this.geometryOffsets[2] + triangleBase) * 4, pack.clusterTriangles);
      const clusters = new Uint32Array(pack.clusters);
      for (let c = 0; c < counts.clusters; c++) {
        clusters[c * CLUSTER_WORDS + 5] = clusters[c * CLUSTER_WORDS + 5]! + runs.clusterVertices.start;
        clusters[c * CLUSTER_WORDS + 6] = clusters[c * CLUSTER_WORDS + 6]! + triangleBase;
      }
      queue.writeBuffer(this.geometry, (this.geometryOffsets[0] + clusterBase * CLUSTER_WORDS) * 4, clusters);
      if (counts.skinVertices) queue.writeBuffer(this.skin, runs.skinVertices.start * 8, pack.skin);

      const materials = pack.json.materials.map(paint => this.material(paint));
      if (rays) held.ray = this.addRays(pack, materials, runs);
      for (const root of pack.json.roots) {
        const decals = this.decalTable.add(root, pack.decalCells, this.imageLayer);
        if (decals.entry) {
          held.decals.push(decals.entry);
          this.uploadDecals(decals.decalRows, decals.gridRows);
        }
        roots.set(root.name, root.meshes.map(mesh => {
          const header = decals.header(mesh);
          return {
            name: mesh.name, material: materials[mesh.material]!, paint: pack.json.materials[mesh.material]!,
            clusterOffset: mesh.clusterOffset + clusterBase, clusterCount: mesh.clusterCount, triangleCount: mesh.triangleCount,
            boundsMin: mesh.boundsMin, boundsMax: mesh.boundsMax, source: mesh,
            vertexOffset: mesh.vertexOffset + vertexBase, vertexCount: mesh.vertexCount,
            ...(mesh.skinOffset !== undefined ? { skinOffset: mesh.skinOffset + runs.skinVertices.start } : {}),
            ...(header !== null ? { decals: header } : {}),
          };
        }));
      }
      linkDrawingLods(pack, roots);
      for (const meshes of roots.values()) for (const mesh of meshes) this.meshPacks.set(mesh, pack);
    } catch (error) {
      this.giveBack(held);
      throw error;
    }
    const handle: PackHandle = { pack, roots, triangleBase };
    this.held.set(handle, held);
    if (held.occlusion) this.writeOcclusionRuns();
    if (held.ray) this.writeRayInstances();
    return handle;
  }

  /**
 * Takes a pack out of the world: its runs, decals, occlusion rows and ray instance go back for the next pack to take.
 * Every instance of its meshes must be removed first; its handle and meshes are dead after.
   */
  removePack(handle: PackHandle): void {
    const held = this.held.get(handle);
    if (!held) throw new Error(`${handle.pack.json.id}: not a pack of this world`);
    const meshes = new Set([...handle.roots.values()].flat()), free = new Set(this.freeSlots);
    for (const instance of this.instanceList)
      if (instance && !free.has(instance.index) && meshes.has(instance.mesh)) throw new Error(`${handle.pack.json.id}: ${instance.mesh.name} is still placed`);
    this.held.delete(handle);
    this.giveBack(held);
    if (held.occlusion) this.writeOcclusionRuns();
    if (held.ray) this.writeRayInstances();
  }

  /** A pack's runs, decal entries and occlusion rows back to their pools. */
  private giveBack({ runs, decals, occlusion }: Pick<HeldPack, "runs" | "decals" | "occlusion">): void {
    for (const [name, run] of Object.entries(runs)) this.packPools[name as PackPool].release(run.start, run.count);
    for (const entry of decals) this.decalTable.remove(entry);
    if (occlusion) this.occlusionRowPool.release(occlusion.row, occlusion.rows);
  }

  /** Each pool's use now: the resident packs' runs (and the posed vertices of the skinned instances shown). */
  pools(): Record<PackPool | "dynamicVertices", PoolUse> {
    const use = (pool: RangePool): PoolUse => ({ used: pool.used, largestFree: pool.largestFree, capacity: pool.capacity });
    return { ...Object.fromEntries(PACK_POOLS.map(name => [name, use(this.packPools[name])])), dynamicVertices: use(this.posed) } as Record<PackPool | "dynamicVertices", PoolUse>;
  }

  /** The packs in the world. */
  get packCount(): number { return this.held.size; }

  /** The pack's BVH into its runs (children, triangles, vertices and materials rebased); its ray instance (bounds, root). */
  private addRays(pack: Pack, materials: number[], runs: Readonly<Record<PackPool, Range>>): Float32Array {
    const { counts } = pack.json, nodeBase = runs.bvhNodes.start, rayTriangleBase = runs.bvhTriangles.start;
    const nodes = new Float32Array(pack.bvhNodes);
    const words = new Uint32Array(nodes.buffer);
    for (let n = 0; n < counts.bvhNodes; n++)
      words[n * 8 + 3] = words[n * 8 + 3]! + (words[n * 8 + 7] ? rayTriangleBase : nodeBase);
    const triangles = new Uint32Array(pack.bvhTriangles);
    for (let t = 0; t < counts.bvhTriangles; t++) {
      for (let k = 0; k < 3; k++) triangles[t * 4 + k] = triangles[t * 4 + k]! + runs.vertices.start;
      triangles[t * 4 + 3] = materials[triangles[t * 4 + 3]!]!;
    }
    const queue = this.device.queue;
    queue.writeBuffer(this.bvhNodes, nodeBase * 32, nodes);
    queue.writeBuffer(this.bvhTriangles, rayTriangleBase * 16, triangles);
    // The instance: the root's bounds, and the root node's index in its min.w / max.w slots.
    const entry = new Float32Array([nodes[0]!, nodes[1]!, nodes[2]!, 0, nodes[4]!, nodes[5]!, nodes[6]!, 0]);
    new Uint32Array(entry.buffer)[3] = nodeBase;
    return entry;
  }

  /** The ray instances of every pack held into their list. */
  private writeRayInstances(): void {
    const entries = [...this.held.values()].flatMap(({ ray }) => (ray ? [ray] : []));
    const data = new Float32Array(entries.length * 8);
    entries.forEach((entry, i) => data.set(entry, i * 8));
    if (entries.length) this.device.queue.writeBuffer(this.rayInstances, 0, data);
    this.rayInstanceCount = entries.length;
  }

  /** The material table index for a paint, added on first use. */
  material(paint: Paint): number {
    const key = JSON.stringify([
      paint.family, paint.recipe ?? "", paint.tint ?? "", paint.color ?? "", paint.ramp ?? "", paint.range ?? [], paint.light ?? "", paint.level ?? 0,
    ]);
    const known = this.materialIndex.get(key);
    if (known !== undefined) return known;
    if (this.materialCount >= CAPACITY.materials) throw new Error("material capacity exceeded");
    const index = this.materialCount++;
    const words = this.materialData.subarray(index * MATERIAL_WORDS, (index + 1) * MATERIAL_WORDS);
    const floats = new Float32Array(words.buffer, words.byteOffset, MATERIAL_WORDS);
    const [r, g, b] = paint.color ? linearColor(paint.color) : [1, 1, 1];
    floats.set([r, g, b, 1]);
    if (paint.recipe !== undefined && !isRecipeRef(paint.recipe)) throw new Error(`unknown recipe ${paint.recipe}`);
    words[4] = FAMILY[paint.family];
    words[5] = paint.recipe ? RECIPE_INDEX[paint.recipe] : NO_RECIPE;
    words[6] = paint.tint ? TINT[paint.tint] : paint.ramp ? TINT.ramp : TINT.none;
    words[7] = paint.light === "glow" ? 1 : paint.light === "shaft" ? 2 : 0;
    // An emissive paint's display level (fixtures.ts, the emission model) in the spare w of the shade row.
    if (paint.family === "emissive" && !(paint.level! > 0)) throw new Error(`emissive paint ${paint.color ?? ""} has no display level`);
    floats.set([...(paint.range ?? [0, 1]), paint.ramp ? PALETTE_CLASSES.indexOf(paint.ramp) : -1, paint.level ?? 0], 8);
    this.device.queue.writeBuffer(this.materials, index * MATERIAL_WORDS * 4, words);
    this.materialIndex.set(key, index);
    return index;
  }

  /** Places one mesh; its clusters join the culling list. A skinned mesh needs `joints` and is always dynamic. */
  addInstance(mesh: MeshHandle, world: Mat4 = mat4.create(), options: InstanceOptions = {}): Instance {
    const index = this.freeSlots.pop() ?? this.instanceList.length;
    if (index >= CAPACITY.instances) throw new Error("instance capacity exceeded");
    const { castsShadow = true } = options;
    const tint = new Float32Array(12).fill(1);
    if (options.tint) tint.set(options.tint);
    else if ((mesh.paint.tint === "worn" || mesh.paint.tint === "wornVisor") && mesh.paint.color)
      tint.set(linearColor(mesh.paint.color));
    let skin: Instance["skin"];
    if (mesh.skinOffset !== undefined) {
      if (options.joints === undefined) throw new Error(`${mesh.name}: a skinned mesh needs its joints`);
      skin = { joints: options.joints, posed: null, current: 0, lastRevision: -1 };
    }
    const dynamic = options.dynamic === true || skin !== undefined;
    const shadowOwner = options.shadowOwner ?? (skin ? {} : undefined);
    const instance: Instance = {
      index, mesh, world: new Float32Array(world), tint, paint: new Float32Array([1, 1, 1]), glow: new Float32Array(3),
      visible: true, renderable: this.referenceLayer === 0, cover: 1, castsShadow, dynamic, shadowOwner, standing: dynamic && options.standing === true, sunBake: options.sunBake, baked: false, ...(options.seamless && { seamless: true }), ...(skin ? { skin } : {}),
    };
    this.instanceList[index] = instance;
    if (skin) this.skinned.add(instance);
    this.instanceLayers[index] = 0;
    if (options.cameraCollision) {
      const pack = this.meshPacks.get(mesh);
      if (!pack) throw new Error(`${mesh.name}: camera scenery has no source pack`);
      this.cameraObstruction.add(pack, instance);
    }
    if (shadowOwner) {
      let owner = this.figureOwners.get(shadowOwner);
      if (!owner) this.figureOwners.set(shadowOwner, owner = { frame: -1, index: 0, refs: 0 });
      owner.refs++;
    }
    const base = index * INSTANCE_FLOATS;
    this.instanceData.set(world, base);
    this.instanceData.set(world, base + 16);
    this.instanceWords.set([this.flags(instance), 0, skin ? mesh.vertexOffset : 0, 0], base + 36);
    this.instanceWords.set([mesh.decals ?? NO_DECALS, options.sunBake ?? 0, instance.standing || options.outside ? 1 : 0, 0], base + 56);
    this.touch(instance);
    this.details.add(instance);
    this.invalidateRefs(instance);
    if (mesh.source.lights?.length && !skin) this.lit.add(instance);
    // A static caster joining: the sun's static map is refitted to the shown casters and drawn again.
    if (castsShadow && (!dynamic || instance.standing)) this.staticVersion++;
    return instance;
  }

  /** Takes a placed mesh away; its slot and posed vertices go to the next instance that needs them. */
  removeInstance(instance: Instance): void {
    if (this.instanceList[instance.index] !== instance) return;
    this.cameraObstruction.remove(instance);
    if (instance.shadowOwner) {
      const owner = this.figureOwners.get(instance.shadowOwner)!;
      if (--owner.refs === 0) this.figureOwners.delete(instance.shadowOwner);
    }
    this.releasePosed(instance);
    this.skinned.delete(instance);
    if (instance.visible && instance.cover > 0) this.staticChanged(instance);
    instance.visible = false;
    this.freeSlots.push(instance.index);
    this.dirtyInstances.delete(instance.index);
    this.settling.delete(instance.index);
    this.lit.delete(instance);
    this.details.remove(instance);
    this.invalidateRefs(instance);
  }

  /** A static (or standing) caster shown, hidden or gone: the static shadows are drawn again. */
  private staticChanged(instance: Instance): void {
    if (instance.castsShadow && (!instance.dynamic || instance.standing)) this.staticVersion++;
  }

  /** A skinned instance's posed vertices back to the dynamic pool. */
  private releasePosed(instance: Instance): void {
    const skin = instance.skin;
    if (!skin || skin.posed === null) return;
    this.posed.release(skin.posed - this.geometryPools.vertices, 2 * instance.mesh.vertexCount);
    skin.posed = null;
  }

  /** Room for `count` skinning matrices (one model's); palettes are not limited by a crowd smoke-test count. */
  allocateJoints(count: number): number {
    const reused = this.freeJoints.get(count)?.pop();
    if (reused !== undefined) return reused;
    const first = this.jointTop;
    const required = first + count;
    if (required * 16 > this.jointData.length) this.growJoints(required);
    this.jointTop = required;
    return first;
  }

  /** Grow before rendering; preserve every allocated palette and retire the old binding after its queued work. */
  private growJoints(required: number): void {
    const limit = Math.floor(Math.min(this.device.limits.maxStorageBufferBindingSize, this.device.limits.maxBufferSize) / 64);
    if (required > limit) throw new Error(`joint storage binding capacity ${limit} exceeded`);
    const capacity = Math.min(limit, Math.max(required, this.jointData.length / 8));
    const data = new Float32Array(capacity * 16);
    data.set(this.jointData);
    const buffer = this.device.createBuffer({
      label: "joints", size: capacity * 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    if (this.jointTop) this.device.queue.writeBuffer(buffer, 0, data, 0, this.jointTop * 16);
    const previous = this.joints;
    this.jointData = data;
    this.joints = buffer;
    this.jointsRevision++;
    this.jointsDirty.from = Infinity;
    this.jointsDirty.to = 0;
    void this.device.queue.onSubmittedWorkDone().then(() => previous.destroy(), () => previous.destroy());
  }

  /** Gives a model's joints back for the next model of the same rig. */
  releaseJoints(first: number, count: number): void {
    const free = this.freeJoints.get(count) ?? [];
    free.push(first);
    this.freeJoints.set(count, free);
  }

  /**
 * Updates a palette (model space: bone × inverse bind), 16 floats a joint. Each call advances its revision;
 * callers holding a pose leave it untouched so skinning can reuse its current posed copy.
   */
  setJoints(first: number, matrices: Float32Array): void {
    this.jointData.set(matrices, first * 16);
    this.jointRevisions.set(first, (this.jointRevisions.get(first) ?? 0) + 1);
    this.jointsDirty.from = Math.min(this.jointsDirty.from, first);
    this.jointsDirty.to = Math.max(this.jointsDirty.to, first + matrices.length / 16);
  }

  /** Marks an instance's transform, tint, paint or glow changed; uploaded by `flush`. */
  touch(instance: Instance): void {
    this.cameraObstruction.touch(instance);
    this.dirtyInstances.add(instance.index);
  }

  /**
 * The floating origin moved by `delta` (space.ts): the instance's last-frame transform moves with it, so the
 * temporal passes see only its own motion. Call after setting its new `world`; uploaded by `flush`.
   */
  shiftPrevious(instance: Instance, delta: Readonly<Vec3>): void {
    const base = instance.index * INSTANCE_FLOATS + 16 + 12;
    for (let k = 0; k < 3; k++) this.instanceData[base + k] = this.instanceData[base + k]! - delta[k]!;
    this.touch(instance);
  }

  /** Shows or hides an instance; a hidden skinned one gives its posed vertices back until it is shown again. */
  setVisible(instance: Instance, visible: boolean): void {
    if (instance.visible === visible) return;
    instance.visible = visible;
    if (!visible) this.releasePosed(instance);
    this.invalidateRefs(instance);
    if (instance.cover > 0) this.staticChanged(instance);
  }

  /**
 * How much of an instance is drawn (Instance.cover); uploaded by `flush`. At cover 0 it costs what a hidden one does:
 * no refs, and a skinned one gives its posed vertices back.
   */
  setCover(instance: Instance, cover: number): void {
    if (instance.cover === cover) return;
    const was = instance.cover > 0;
    instance.cover = cover;
    this.touch(instance);
    if (was === cover > 0) return;
    if (was) this.releasePosed(instance);
    this.invalidateRefs(instance);
    if (instance.visible) this.staticChanged(instance);
  }

  /**
 * Its surfaces read the bake and its lights are in it (baked.ts), or not: the live path. `placement`: which of the
 * bake's placements it reads (baked.ts BAKED_PLACEMENT_WORDS: the station's rooms are placement 0, the cabin's home
 * and each decor piece one each), held in its params.y (an unskinned instance has no posed vertices there). `live`:
 * the share of its light still the live path's while its bake eases in, 0–1, held in its params.z as a unorm16: its surfaces read that share of the probes' light where the bake
 * leaves the sun live (lighting.ts), and its lights stay that share clustered (lights.ts).
   */
  setBaked(instance: Instance, baked: boolean, placement = 0, live = 0): void {
    if (instance.skin) {
      if (baked) throw new Error(`${instance.mesh.name}: a skinned instance is never baked`);
      return;
    }
    const at = instance.index * INSTANCE_FLOATS + 36, share = baked ? Math.round(Math.min(Math.max(live, 0), 1) * 65535) : 0;
    if (instance.baked === baked && this.instanceWords[at + 1] === placement && this.instanceWords[at + 2] === share) return;
    instance.baked = baked;
    this.instanceWords[at] = this.flags(instance);
    this.instanceWords[at + 1] = placement;
    this.instanceWords[at + 2] = share;
    this.touch(instance);
  }

  /** The share of a baked instance's light still the live path's (`setBaked`'s `live`); 0 for any other. */
  liveShare(instance: Instance): number {
    return instance.baked ? this.instanceWords[instance.index * INSTANCE_FLOATS + 38]! / 65535 : 0;
  }

  /**
 * A static instance starts to move (an anchor put away from its rest): from now on it casts into the moving map and
 * the lamps' live tiles, lights the frame live and leaves the bake (whose rest shadow of it stays until a rebake).
 * The static map and the lamps' static tiles are drawn again without it.
   */
  setDynamic(instance: Instance): void {
    if (instance.dynamic) return;
    instance.dynamic = true;
    this.setBaked(instance, false);
    this.invalidateRefs(instance);
    this.staticVersion++;
  }

  /** An instance's `Instance.params.x` bits. */
  private flags(instance: Instance): number {
    return (instance.skin ? INSTANCE_SKINNED : 0) | (instance.baked ? INSTANCE_BAKED : 0) | (instance.seamless ? INSTANCE_SEAMLESS : 0);
  }

  /** The instance in slot `index`, as the visibility buffer names it; undefined for a slot never used or given back. */
  instance(index: number): Instance | undefined {
    return this.freeSlots.includes(index) ? undefined : this.instanceList[index];
  }

  /** Every instance slot as last placed: one given back stays hidden until it is taken again (the movers, the figures' table). */
  get placed(): readonly (Instance | undefined)[] { return this.instanceList; }

  /** Selects a native-coordinate render layer without changing visibility, skin allocations or shadow versions. */
  renderLayer(exterior: ReadonlySet<Instance>, space: boolean): void {
    this.referenceLayer = space ? 1 : 0;
    for (const instance of this.instanceList) {
      if (!instance) continue;
      const membership = exterior.has(instance) ? 1 : 0;
      if (this.instanceLayers[instance.index] !== membership) {
        this.invalidateRefs(instance);
        this.instanceLayers[instance.index] = membership;
        this.invalidateRefs(instance);
      }
      instance.renderable = membership === this.referenceLayer;
    }
  }

  /** Sparse flight cannot repay two-phase occlusion. Reuse tracked caster bounds, with a conservative view cone. */
  occlusionUseful(camera: Camera, aspect: number): boolean {
    let fx = camera.target[0] - camera.eye[0], fy = camera.target[1] - camera.eye[1], fz = camera.target[2] - camera.eye[2];
    const length = Math.hypot(fx, fy, fz);
    if (!length) return true;
    fx /= length; fy /= length; fz /= length;
    const tangent = Math.tan(camera.fovY / 2) * Math.hypot(1, aspect), spread = Math.hypot(1, tangent);
    let clusters = 0;
    for (const instance of this.instanceList) {
      if (!instance || !isDrawn(instance) || instance.mesh.source.occludes === false || instance.mesh.paint.family === "glass") continue;
      const sphere = this.movers.get(instance);
      if (!sphere) continue;
      const x = sphere[0] - camera.eye[0], y = sphere[1] - camera.eye[1], z = sphere[2] - camera.eye[2], radius = sphere[3];
      const depth = x * fx + y * fy + z * fz;
      if (depth + radius < camera.near) continue;
      const reach = depth * tangent + radius * spread;
      if (reach < 0 || x * x + y * y + z * z - depth * depth > reach * reach) continue;
      clusters += instance.mesh.clusterCount;
      if (clusters >= 1024) return true;
    }
    return false;
  }

  /** Drawn instances and their submitted triangles now, and the cluster refs of the last flush. */
  stats(): WorldStats {
    let instances = 0, triangles = 0;
    for (const instance of this.instanceList) {
      // A removed instance is hidden until its slot is taken again.
      if (!instance || !isDrawn(instance)) continue;
      const { mesh } = instance;
      const drawn = mesh.triangleCount;
      instances++;
      triangles += drawn;
      if (instance.dynamic && instance.castsShadow && mesh.source.occludes !== false) triangles += drawn;
    }
    return { refs: this.refCount, instances, triangles, posedVertices: this.posed.used };
  }

  /** Follows every drawn dynamic caster (`movers`): its bounding sphere where it is now; one no longer drawn is let go. */
  private track(): void {
    for (const instance of this.movers.keys()) {
      if (!isDrawn(instance) || !instance.dynamic || !instance.castsShadow) this.movers.delete(instance);
    }
    for (const instance of this.instanceList) {
      if (!instance || !isDrawn(instance) || !instance.dynamic || !instance.castsShadow) continue;
      // Transform writes use touch, including a floating-origin rebase. Skin poses keep the conservative reach.
      let sphere = this.movers.get(instance);
      if (sphere && !this.dirtyInstances.has(instance.index)) continue;
      const w = instance.world;
      const { boundsMin: lo, boundsMax: hi } = instance.mesh;
      const cx = (lo[0] + hi[0]) / 2, cy = (lo[1] + hi[1]) / 2, cz = (lo[2] + hi[2]) / 2;
      const x = w[0]! * cx + w[4]! * cy + w[8]! * cz + w[12]!;
      const y = w[1]! * cx + w[5]! * cy + w[9]! * cz + w[13]!;
      const z = w[2]! * cx + w[6]! * cy + w[10]! * cz + w[14]!;
      const divisor = w[3]! * cx + w[7]! * cy + w[11]! * cz + w[15]!;
      const denominator = divisor === 0 ? 1 : divisor;
      const scale = Math.max(
        Math.sqrt(w[0]! * w[0]! + w[1]! * w[1]! + w[2]! * w[2]!),
        Math.sqrt(w[4]! * w[4]! + w[5]! * w[5]! + w[6]! * w[6]!),
        Math.sqrt(w[8]! * w[8]! + w[9]! * w[9]! + w[10]! * w[10]!),
      );
      const dx = hi[0] - lo[0], dy = hi[1] - lo[1], dz = hi[2] - lo[2];
      const radius = (Math.sqrt(dx * dx + dy * dy + dz * dz) / 2) * scale + (instance.skin ? SKIN_REACH : 0);
      if (!sphere) {
        sphere = [0, 0, 0, 0];
        this.movers.set(instance, sphere);
      }
      sphere[0] = x / denominator;
      sphere[1] = y / denominator;
      sphere[2] = z / denominator;
      sphere[3] = radius;
    }
  }

  /**
   * Seats the shown skinned figures within the posed vertex reserve: while they fit, all of them; past it the nearest
   * to `focus` first, every mesh of a figure (one palette) together, and the rest left out (Instance.crowded) until
   * nearer ones go. A crowd thins at its far edge instead of throwing as a figure is shown.
   */
  private seatCrowd(): void {
    const seats = (instance: Instance) => instance.visible && instance.renderable !== false && instance.cover > 0;
    let need = 0, crowded = false;
    for (const instance of this.skinned) {
      if (instance.crowded) crowded = true;
      if (seats(instance)) need += 2 * instance.mesh.vertexCount;
    }
    if (need <= CAPACITY.dynamicVertices && !crowded) return;
    const figures = new Map<number, { members: Instance[]; need: number; distance: number }>();
    for (const instance of this.skinned) {
      if (!seats(instance)) continue;
      const joints = instance.skin!.joints, w = instance.world;
      let figure = figures.get(joints);
      if (!figure) {
        const dx = w[12]! - this.focus[0], dy = w[13]! - this.focus[1], dz = w[14]! - this.focus[2];
        figures.set(joints, figure = { members: [], need: 0, distance: dx * dx + dy * dy + dz * dz });
      }
      figure.members.push(instance);
      figure.need += 2 * instance.mesh.vertexCount;
    }
    const ranked = [...figures.values()].sort((a, b) => a.distance - b.distance);
    let seated = 0, full = false;
    for (const figure of ranked) {
      full ||= seated + figure.need > CAPACITY.dynamicVertices;
      if (!full) seated += figure.need;
      for (const instance of figure.members) this.setCrowded(instance, full);
    }
    // A figure hidden or gone since it was left out is out of the crowd too.
    for (const instance of this.skinned) if (instance.crowded && !figures.has(instance.skin!.joints)) this.setCrowded(instance, false);
  }
  /** Leaves every mesh posed from palette `joints` out of the crowd. */
  private crowd(joints: number): void {
    for (const instance of this.skinned) if (instance.skin!.joints === joints) this.setCrowded(instance, true);
  }
  private setCrowded(instance: Instance, crowded: boolean): void {
    if ((instance.crowded === true) === crowded) return;
    instance.crowded = crowded;
    if (crowded) this.releasePosed(instance);
    this.invalidateRefs(instance);
  }

  /**
 * Once per frame, before skinning and culling: root transforms retain full-rate motion, while a skinned instance
 * poses into its other copy only when its palette changes. Held poses settle both vertex pointers onto the same
 * copy (zero animation velocity). Newly shown instances pose even an unchanged palette and are their own previous.
 * Every drawn dynamic caster is followed (`movers`).
   */
  flush(): void {
    this.seatCrowd();
    this.track();
    const queue = this.device.queue;
    const jobs = this.jobs;
    let jobCount = 0;
    this.figureCount = 0;
    this.memberCount = 0;
    const figureFrame = ++this.figureFrame;
    for (const instance of this.instanceList) {
      if (!instance || !isDrawn(instance) || this.instanceList[instance.index] !== instance) continue;
      if (instance.dynamic && instance.castsShadow && instance.shadowOwner && instance.mesh.source.occludes !== false && instance.mesh.paint.family !== "glass") {
        const figure = this.figureOwners.get(instance.shadowOwner)!;
        const sphere = this.movers.get(instance)!;
        if (figure.frame !== figureFrame) {
          figure.frame = figureFrame;
          figure.index = this.figureCount++;
          const at = 4 * figure.index;
          if (at >= this.figures.length) this.figures = grow(this.figures);
          for (let k = 0; k < 4; k++) this.figures[at + k] = sphere[k]!;
        } else {
          const at = 4 * figure.index, f = this.figures;
          const dx = sphere[0] - f[at]!, dy = sphere[1] - f[at + 1]!, dz = sphere[2] - f[at + 2]!;
          const distance = Math.hypot(dx, dy, dz), radius = f[at + 3]!;
          if (distance + radius <= sphere[3]) {
            for (let k = 0; k < 4; k++) f[at + k] = sphere[k]!;
          } else if (distance + sphere[3] > radius) {
            const next = (radius + distance + sphere[3]) / 2, shift = (next - radius) / distance;
            f[at] = f[at]! + dx * shift; f[at + 1] = f[at + 1]! + dy * shift; f[at + 2] = f[at + 2]! + dz * shift;
            f[at + 3] = next;
          }
        }
        const member = 2 * this.memberCount++;
        if (member >= this.members.length) this.members = grow(this.members);
        this.members[member] = instance.index;
        this.members[member + 1] = figure.index;
      }
      if (!instance.skin) continue;
      const { skin, mesh } = instance;
      const count = mesh.vertexCount;
      const params = instance.index * INSTANCE_FLOATS + 36;
      const revision = this.jointRevisions.get(skin.joints) ?? 0;
      if (skin.posed !== null && skin.lastRevision === revision) {
        const current = skin.posed + skin.current * count;
        if (this.instanceWords[params + 3] !== current) {
          this.instanceWords[params + 3] = current;
          this.dirtyInstances.add(instance.index);
        }
        continue;
      }
      let previous: number;
      if (skin.posed === null) {
        const start = this.posed.allocate(2 * count);
        // The reserve has room in sum but not in one run: this figure waits out of sight for a frame.
        if (start === null) { this.crowd(skin.joints); continue; }
        // In the pools' numbering: the dynamic pool follows the static one.
        skin.posed = this.geometryPools.vertices + start;
        skin.current = 0;
        previous = skin.posed;
      } else {
        previous = skin.posed + skin.current * count;
        skin.current = 1 - skin.current;
      }
      const current = skin.posed + skin.current * count;
      skin.lastRevision = revision;
      this.instanceWords[params] = this.flags(instance);
      this.instanceWords[params + 1] = current;
      this.instanceWords[params + 2] = mesh.vertexOffset;
      this.instanceWords[params + 3] = previous;
      for (let first = 0; first < count; first += SKIN_SPAN) {
        if (jobCount >= CAPACITY.skinJobs) throw new Error("skinning job capacity exceeded");
        const at = jobCount++ * SKIN_JOB_WORDS;
        jobs[at] = mesh.vertexOffset + first;
        jobs[at + 1] = current + first;
        jobs[at + 2] = Math.min(SKIN_SPAN, count - first);
        jobs[at + 3] = mesh.skinOffset! + first;
        jobs[at + 4] = skin.joints;
      }
      this.dirtyInstances.add(instance.index);
    }
    if (jobCount) {
      jobs[5] = jobCount;
      queue.writeBuffer(this.skinJobs, 0, jobs, 0, jobCount * SKIN_JOB_WORDS);
    }
    this.skinJobCount = jobCount;
    if (this.jointsDirty.to > this.jointsDirty.from) {
      const { from, to } = this.jointsDirty;
      queue.writeBuffer(this.joints, from * 64, this.jointData, from * 16, (to - from) * 16);
      this.jointsDirty.from = Infinity;
      this.jointsDirty.to = 0;
    }
    for (const index of this.settling) {
      if (this.instanceList[index]?.renderable === false) continue;
      this.dirtyInstances.add(index);
      this.settling.delete(index);
    }
    let uploadFrom = CAPACITY.instances, uploadTo = 0;
    for (const index of this.dirtyInstances) {
      const instance = this.instanceList[index];
      if (instance?.renderable === false) continue;
      this.dirtyInstances.delete(index);
      if (!instance) continue;
      const base = index * INSTANCE_FLOATS;
      let moved = false;
      for (let k = 0; k < 16; k++) {
        const value = instance.world[k]!;
        if (this.instanceData[base + k] !== value) moved = true;
        this.instanceData[base + k] = value;
      }
      if (moved) this.settling.add(index);
      for (let k = 0; k < 4; k++) this.instanceData[base + 32 + k] = instance.tint[k]!;
      for (let k = 4; k < 12; k++) this.instanceData[base + 36 + k] = instance.tint[k]!;
      this.instanceData.set(instance.paint, base + 48);
      this.instanceData[base + 51] = instance.cover;
      this.instanceData.set(instance.glow, base + 52);
      this.instanceWords[base + 59] = instance.outline ?? 0;
      this.instanceUploads[index] = 1;
      uploadFrom = Math.min(uploadFrom, index);
      uploadTo = Math.max(uploadTo, index + 1);
    }
    for (let index = uploadFrom; index < uploadTo;) {
      if (!this.instanceUploads[index]) { index++; continue; }
      const first = index;
      do { this.instanceUploads[index++] = 0; } while (index < uploadTo && this.instanceUploads[index]);
      queue.writeBuffer(this.instances, first * INSTANCE_FLOATS * 4, this.instanceData,
        first * INSTANCE_FLOATS, (index - first) * INSTANCE_FLOATS);
      // writeBuffer snapshots the current/previous pair before the CPU advances history for the next flush.
      for (let slot = first; slot < index; slot++) {
        const base = slot * INSTANCE_FLOATS;
        this.instanceData.copyWithin(base + 16, base, base + 16);
      }
    }
    const table = this.referenceTables[this.referenceLayer];
    if (!table.dirty) return;
    let count = 0;
    for (const instance of this.instanceList) {
      if (instance && isDrawn(instance) && !this.freeSlots.includes(instance.index)) count += instance.mesh.clusterCount;
    }
    if (count > CAPACITY.refs) throw new Error("cluster reference capacity exceeded");
    if (count * 4 > table.data.length) table.data = new Uint32Array(Math.min(CAPACITY.refs * 4, Math.max(count * 4, table.data.length * 2)));
    const refs = table.data;
    let r = 0;
    table.triangles.fill(0);
    table.hasWater = false;
    for (const instance of this.instanceList) {
      if (!instance || !isDrawn(instance) || this.freeSlots.includes(instance.index)) continue;
      const { mesh } = instance;
      const family = mesh.paint.family;
      if (family === "water") table.hasWater = true;
      const flags = (family === "foliage" || (this.artOpaque && family === "glass") ? REF_DOUBLE_SIDED : 0)
        | (mesh.source.occludes === false || !instance.castsShadow ? REF_NO_SHADOW : 0)
        | (instance.dynamic ? REF_DYNAMIC : 0)
        | (instance.standing ? REF_STANDING : 0)
        | (instance.skin ? REF_SKINNED : 0)
        // Glass casts only where its part says it occludes (the cabin's canopy: it keeps the sun off the aisle).
        | (family === "glass" && !this.artOpaque ? REF_TRANSPARENT : 0);
      table.triangles[flags] = table.triangles[flags]! + mesh.triangleCount;
      for (let c = mesh.clusterOffset; c < mesh.clusterOffset + mesh.clusterCount; c++, r++) {
        refs[r * 4] = instance.index;
        refs[r * 4 + 1] = c;
        refs[r * 4 + 2] = mesh.material;
        refs[r * 4 + 3] = flags;
      }
    }
    count = r;
    if (count) queue.writeBuffer(table.buffer, 0, refs, 0, count * 4);
    table.count = count;
    table.dirty = false;
  }
}
