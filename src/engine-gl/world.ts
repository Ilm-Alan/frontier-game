// The compatibility renderer's world: each pack's clusters decoded at load into one plain vertex buffer (a triangle
// list, three vertices a triangle, so a baked room's triangles can each carry their chart), the instances placed in
// it, and the skinning matrices in a float texture the vertex shader poses from. Drawn by GlRenderer.
import { NO_CHART } from "../engine/bake-format";
import type { Figure } from "../engine/capsules";
import { mat4, type Mat4, type Vec3 } from "../engine/math";
import type { Pack } from "../engine/pack";
import { DECAL_GRID_ROWS, DECAL_ROWS, DECAL_TABLE_WIDTH, DecalTable, type DecalEntry } from "../engine/decal-table";
import { CLUSTER_WORDS, NEUTRAL_PAINT } from "../engine/pack-format";
import type { SceneWorld } from "../engine/scene";
import { CAPACITY, FAMILY, SKIN_REACH, TINT, type Instance, type InstanceOptions, type MeshHandle, type PackHandle } from "../engine/world";
import { linearColor } from "../shared/look";
import { isRecipeRef, PALETTE_CLASSES, RECIPE_INDEX, RECIPE_KINDS, RECIPE_READS, RECIPE_REFS, recipeOf, surfaceReads } from "../shared/recipes";
import { createTexture } from "./gl";
import { GL_INPUTS, TABLE_WIDTH } from "./shaders";
import { DrawingLods, linkDrawingLods } from "../engine/drawing-lod";
import { CameraSurfaces } from "../engine/camera-surfaces";
import { drive, driveSliced } from "../engine/slices";

const FLOAT = 0x1406, BYTE = 0x1400, UNSIGNED_BYTE = 0x1401, UNSIGNED_SHORT = 0x1403;
/**
 * A vertex's attributes, in their order in a layout: position (3 f32), normal (4 snorm8), paint gain (4 unorm8, its alpha
 * a run's bevel crest) and face normal (4 snorm8) always; then, where the layout carries its input (GL_INPUTS), UVs (2 f32),
 * joints (4 u8) and weights (4 unorm8), detail coordinates (2 unorm16 of DETAIL_RANGE tiles) and face tangent (4 snorm8:
 * its triangle's direction of increasing u in the mesh's own space; (1, 0, 0) where its UVs are degenerate).
 */
const ATTRIBUTES = [
  { location: 0, input: 0, size: 3, type: FLOAT, normalized: false, integer: false, bytes: 12 },
  { location: 1, input: 0, size: 4, type: BYTE, normalized: true, integer: false, bytes: 4 },
  { location: 6, input: 0, size: 4, type: UNSIGNED_BYTE, normalized: true, integer: false, bytes: 4 },
  { location: 8, input: 0, size: 4, type: BYTE, normalized: true, integer: false, bytes: 4 },
  { location: 2, input: GL_INPUTS.uv, size: 2, type: FLOAT, normalized: false, integer: false, bytes: 8 },
  { location: 3, input: GL_INPUTS.skin, size: 4, type: UNSIGNED_BYTE, normalized: false, integer: true, bytes: 4 },
  { location: 4, input: GL_INPUTS.skin, size: 4, type: UNSIGNED_BYTE, normalized: true, integer: false, bytes: 4 },
  { location: 7, input: GL_INPUTS.detail, size: 2, type: UNSIGNED_SHORT, normalized: true, integer: false, bytes: 4 },
  { location: 9, input: GL_INPUTS.tangent, size: 4, type: BYTE, normalized: true, integer: false, bytes: 4 },
] as const;
/** A layout's attributes with their byte offsets, and its stride. */
function layoutOf(inputs: number): { stride: number; at: Partial<Record<number, number>> } {
  const at: Partial<Record<number, number>> = {};
  let stride = 0;
  for (const attribute of ATTRIBUTES) {
    if (attribute.input && !(inputs & attribute.input)) continue;
    at[attribute.location] = stride;
    stride += attribute.bytes;
  }
  return { stride, at };
}
/** The inputs a mesh is laid out with (GL_INPUTS): what its surfaces read (src/shared/recipes.ts `surfaceReads`), and its skin. */
export function glInputs(paint: MeshHandle["paint"], skinned: boolean): number {
  const reads = surfaceReads(paint);
  return (reads & RECIPE_READS.uv ? GL_INPUTS.uv : 0) | (reads & RECIPE_READS.detail ? GL_INPUTS.detail : 0)
    | (reads & RECIPE_READS.tangent ? GL_INPUTS.tangent : 0) | (skinned ? GL_INPUTS.skin : 0);
}

/** Each recipe row's kind (RECIPE_KINDS' index): the surface program a mesh painting it draws with. */
const RECIPE_KIND = RECIPE_REFS.map(ref => RECIPE_KINDS.indexOf(recipeOf(ref).kind));
/** A surface program's recipe kind (−1 none) and layout (GL_INPUTS bits, under 16) as one number: what a program is built for, fading or not. */
export const surfaceBase = (kind: number, inputs: number) => (kind + 1) * 16 + inputs;
/**
 * A surface program's key: its recipe kind, its meshes' layout and whether its instances fade (shaders.ts
 * surfaceFragment `fades`). Under SURFACE_KEYS.
 */
export const surfaceKey = (kind: number, inputs: number, fades: boolean) => surfaceBase(kind, inputs) * 2 + (fades ? 1 : 0);
export const SURFACE_KEYS = surfaceBase(RECIPE_KINDS.length - 1, 15) * 2 + 2;

/**
 * One layout's meshes of a pack: their vertex buffer and vertex array, and each triangle's index in the pack (the bake's
 * charts are by it).
 */
interface GlRun {
  readonly vao: WebGLVertexArrayObject;
  readonly buffer: WebGLBuffer;
  readonly triangles: Uint32Array;
  /** The bake's chart a vertex (−1 none), once the station's bake is placed over this pack. */
  charts: WebGLBuffer | null;
}

/**
 * A pack's runs, one a layout its meshes take, its place in the order packs came (the draws are sorted by it), its
 * decals' entries in the table and its vertex buffers' bytes.
 */
interface GlPack {
  readonly order: number;
  readonly runs: readonly GlRun[];
  readonly decals: DecalEntry[];
  readonly bytes: number;
}

/** Where a mesh lies in its layout's run of its pack, what paints it, and its bounding sphere in its own space. */
export interface GlMesh {
  readonly pack: GlPack;
  readonly run: GlRun;
  /** Its layout (GL_INPUTS bits) and its paint's recipe kind (−1 none; glass: none): the surface program drawing it is built for them. */
  readonly inputs: number;
  readonly kind: number;
  readonly first: number;
  readonly count: number;
  readonly color: readonly [number, number, number];
  readonly family: number;
  readonly tint: number;
  /** An emissive paint's display level (src/shared/fixtures.ts, the emission model); 0 on any other. */
  readonly level: number;
  /** Its paint recipe's row (src/shared/recipes.ts RECIPE_INDEX), or −1; its ramp's class (PALETTE_CLASSES), or −1; its range. */
  readonly recipe: number;
  readonly ramp: number;
  readonly range: readonly [number, number];
  readonly sphere: readonly [number, number, number, number];
  /** Its decals' header in the decal table (src/engine/decal-table.ts), or −1. */
  readonly decals: number;
}
export class GlWorld implements SceneWorld {
  readonly occluders = new Set<Figure>();
  readonly cameraObstruction = new CameraSurfaces();
  private readonly meshPacks = new WeakMap<MeshHandle, Pack>();
  /** Every placed instance, by slot; a removed one's slot is undefined until taken again. */
  readonly instances: (Instance | undefined)[] = [];
  /** Each slot's instance's mesh as drawn here (the frame's walk over every instance reads it without a map lookup). */
  readonly instanceMeshes: GlMesh[] = [];
  /** Bumped whenever an instance is placed or removed, shown or hidden, or covered or uncovered (whether it is drawn). */
  layout = 0;
  /** Bumped whenever what never moves and casts changes: the live sun's static layer and the lamps' static faces draw again. */
  staticVersion = 0;
  private readonly meshes = new WeakMap<MeshHandle, GlMesh>();
  private readonly packs = new WeakMap<Pack, GlPack>();
  private packCount = 0;
  /** The packs in the world, and their vertex buffers' bytes. */
  readonly held = { packs: 0, bytes: 0 };
  private readonly freeSlots: number[] = [];
  private jointTop = 0;
  private readonly freeJoints = new Map<number, number[]>();
  /** The joint table's matrices: CAPACITY.joints to begin with, doubled as a crowd needs more (growJoints). */
  private jointCapacity = CAPACITY.joints;
  private jointData = new Float32Array(CAPACITY.joints * 16);
  private jointsDirty = { from: Infinity, to: 0 };
  private jointTexture: WebGLTexture;
  readonly details = new DrawingLods((instance, mesh) => {
    instance.mesh = mesh;
    this.instanceMeshes[instance.index] = this.meshOf(mesh);
    if (instance.visible && instance.cover > 0 && instance.castsShadow && (!instance.dynamic || instance.standing)) this.staticVersion++;
  });

  /** Every pack's decals (src/engine/decal-table.ts), uploaded into their two textures as packs bring them. */
  private readonly decalTable = new DecalTable();
  private readonly decalTexture: WebGLTexture;
  private readonly decalGridTexture: WebGLTexture;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    /** Its textures' units: the skinning matrices, the decals and their grids. */
    private readonly units: { joints: number; decals: number; decalGrid: number },
    /** An image decal's picture's layer in the effect layers, its load started on first request. */
    private readonly imageLayer: (name: string) => number,
    /** Told of each pack's surface programs (`surfaceBase`) as it comes, so the renderer builds them before a mesh in view needs one. */
    private readonly surfacesWanted: (bases: readonly number[]) => void,
  ) {
    this.jointTexture = createTexture(gl, units.joints, gl.TEXTURE_2D, "nearest");
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, TABLE_WIDTH, (CAPACITY.joints * 4) / TABLE_WIDTH);
    const table = (unit: number, format: GLenum, rows: number) => {
      const texture = createTexture(gl, unit, gl.TEXTURE_2D, "nearest");
      gl.texStorage2D(gl.TEXTURE_2D, 1, format, DECAL_TABLE_WIDTH, rows);
      return texture;
    };
    this.decalTexture = table(units.decals, gl.RGBA32F, DECAL_ROWS);
    this.decalGridTexture = table(units.decalGrid, gl.RGBA32UI, DECAL_GRID_ROWS);
  }

  /** The table's rows a pack's decals changed into the two textures. */
  private uploadDecals([from, to]: readonly [number, number], [gridFrom, gridTo]: readonly [number, number]): void {
    const gl = this.gl, row = DECAL_TABLE_WIDTH * 4;
    gl.activeTexture(gl.TEXTURE0 + this.units.decals);
    gl.bindTexture(gl.TEXTURE_2D, this.decalTexture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, from, DECAL_TABLE_WIDTH, to - from, gl.RGBA, gl.FLOAT, this.decalTable.decals, from * row);
    if (gridTo <= gridFrom) return;
    gl.activeTexture(gl.TEXTURE0 + this.units.decalGrid);
    gl.bindTexture(gl.TEXTURE_2D, this.decalGridTexture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, gridFrom, DECAL_TABLE_WIDTH, gridTo - gridFrom, gl.RGBA_INTEGER, gl.UNSIGNED_INT, this.decalTable.cells, gridFrom * row);
  }

  /** Decodes a pack's clusters into a triangle list a layout (each mesh's inputs: `glInputs`) and uploads them, all at once. */
  addPack(pack: Pack): PackHandle {
    return drive(this.decodePack(pack, () => false, false));
  }

  /**
   * `addPack` in slices of `budgetMs()` (slices.ts), one a frame: for a pack streamed while the game plays, so no
   * frame pays for more than its slice. Nothing of it can be placed until this resolves, so it never draws part-made.
   */
  addPackSliced(pack: Pack, budgetMs: () => number, report?: (ms: number) => void): Promise<PackHandle> {
    return driveSliced(more => this.decodePack(pack, more, true), budgetMs, report);
  }

  /** `addPack`'s work, yielding where `more()` says the slice is spent; `chunked`: the vertex buffers upload in UPLOAD_CHUNK pieces between yields. */
  private *decodePack(pack: Pack, more: () => boolean, chunked: boolean): Generator<void, PackHandle> {
    const { json, clusters, clusterVertices, clusterTriangles, positions, normals, uvs, paints, details, skin } = pack;
    const gl = this.gl;
    // Each layout's run: its triangles counted first, then its buffer filled mesh by mesh.
    const meshInputs = json.roots.map(root => root.meshes.map(mesh => glInputs(json.materials[mesh.material]!, mesh.skinOffset !== undefined)));
    const counted = new Map<number, number>();
    json.roots.forEach((root, r) => root.meshes.forEach((mesh, m) => counted.set(meshInputs[r]![m]!, (counted.get(meshInputs[r]![m]!) ?? 0) + mesh.triangleCount)));
    const filling = new Map([...counted].map(([inputs, triangles]) => {
      const { stride, at } = layoutOf(inputs), data = new ArrayBuffer(triangles * 3 * stride);
      const run: GlRun = { vao: gl.createVertexArray(), buffer: gl.createBuffer(), triangles: new Uint32Array(triangles), charts: null };
      return [inputs, { run, stride, at, data, floats: new Float32Array(data), words: new Uint32Array(data), v: 0, t: 0 }];
    }));
    const size = [...filling.values()].reduce((sum, { data }) => sum + data.byteLength, 0);
    const glPack: GlPack = { order: this.packCount++, runs: [...filling.values()].map(fill => fill.run), decals: [], bytes: size };
    this.packs.set(pack, glPack);
    const roots = new Map<string, MeshHandle[]>();
    // Each vertex's normal as the three snorm8 of a word, decoded the first time a triangle names it (a vertex serves several).
    const octants = new Uint32Array(normals.length).fill(NO_NORMAL);
    const wanted = new Set<number>();
    for (let r = 0; r < json.roots.length; r++) {
      const root = json.roots[r]!;
      const decals = this.decalTable.add(root, pack.decalCells, this.imageLayer);
      if (decals.entry) {
        glPack.decals.push(decals.entry);
        this.uploadDecals(decals.decalRows, decals.gridRows);
      }
      const handles: MeshHandle[] = [];
      for (let m = 0; m < root.meshes.length; m++) {
        const mesh = root.meshes[m]!;
        const inputs = meshInputs[r]![m]!, fill = filling.get(inputs)!, { floats, words, at } = fill;
        const uvAt = at[2], skinAt = at[3], detailAt = at[7], tangentAt = at[9];
        const strideWords = fill.stride / 4, uvWord = uvAt === undefined ? 0 : uvAt / 4, skinWord = skinAt === undefined ? 0 : skinAt / 4;
        const detailWord = detailAt === undefined ? 0 : detailAt / 4, tangentWord = tangentAt === undefined ? 0 : tangentAt / 4;
        // A record of the meshes that carry them (pack-format.ts PackMesh): its UVs, paint and detail word, from the pack-global vertex.
        const hasUvs = mesh.uvs !== undefined, uvBase = hasUvs ? mesh.uvs! - mesh.vertexOffset : 0;
        const hasPaints = mesh.paints !== undefined, paintBase = hasPaints ? mesh.paints! - mesh.vertexOffset : 0;
        const hasDetails = mesh.details !== undefined, detailBase = hasDetails ? mesh.details! - mesh.vertexOffset : 0;
        const first = fill.v;
        for (let c = mesh.clusterOffset; c < mesh.clusterOffset + mesh.clusterCount; c++) {
          const vertexStart = clusters[c * CLUSTER_WORDS + 5]!, triangleStart = clusters[c * CLUSTER_WORDS + 6]!;
          const count = (clusters[c * CLUSTER_WORDS + 7]! >>> 8) & 0xff;
          for (let k = 0; k < count; k++) {
            const packed = clusterTriangles[triangleStart + k]!;
            fill.run.triangles[fill.t++] = triangleStart + k;
            const ia = clusterVertices[vertexStart + (packed & 0xff)]!, ib = clusterVertices[vertexStart + ((packed >>> 8) & 0xff)]!;
            const id = clusterVertices[vertexStart + ((packed >>> 16) & 0xff)]!;
            const a = ia * 3, b = ib * 3, d = id * 3;
            const ux = positions[b]! - positions[a]!, uy = positions[b + 1]! - positions[a + 1]!, uz = positions[b + 2]! - positions[a + 2]!;
            const vx = positions[d]! - positions[a]!, vy = positions[d + 1]! - positions[a + 1]!, vz = positions[d + 2]! - positions[a + 2]!;
            // The existing triangle list already has private corners: no shared mesh-format change or extra duplication.
            const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
            const face = packedDirection(nx, ny, nz);
            // The direction of increasing u (the paint's frame, src/engine/paint.ts), from the corners' UVs.
            let tangent = 0;
            if (tangentAt !== undefined) {
              let tx = 1, ty = 0, tz = 0;
              if (hasUvs) {
                const ua = (uvBase + ia) * 2, ub = (uvBase + ib) * 2, ud = (uvBase + id) * 2;
                const du1 = uvs[ub]! - uvs[ua]!, dv1 = uvs[ub + 1]! - uvs[ua + 1]!;
                const du2 = uvs[ud]! - uvs[ua]!, dv2 = uvs[ud + 1]! - uvs[ua + 1]!;
                const det = du1 * dv2 - du2 * dv1;
                if (Math.abs(det) > 1e-12) {
                  tx = (ux * dv2 - vx * dv1) / det; ty = (uy * dv2 - vy * dv1) / det; tz = (uz * dv2 - vz * dv1) / det;
                  const length = Math.sqrt(tx * tx + ty * ty + tz * tz);
                  if (!(length > 1e-12 && Number.isFinite(length))) { tx = 1; ty = 0; tz = 0; }
                }
              }
              tangent = packedDirection(tx, ty, tz);
            }
            for (let corner = 0; corner < 3; corner++, fill.v++) {
              const vertex = corner === 0 ? ia : corner === 1 ? ib : id, local = vertex - mesh.vertexOffset;
              const o = fill.v * strideWords, p = vertex * 3;
              floats[o] = positions[p]!; floats[o + 1] = positions[p + 1]!; floats[o + 2] = positions[p + 2]!;
              let normal = octants[vertex]!;
              if (normal === NO_NORMAL) octants[vertex] = normal = octahedral(normals[vertex]!);
              words[o + 3] = normal;
              words[o + 4] = hasPaints ? paints[paintBase + vertex]! : NEUTRAL_PAINT;
              words[o + 5] = face;
              if (uvAt !== undefined && hasUvs) { floats[o + uvWord] = uvs[(uvBase + vertex) * 2]!; floats[o + uvWord + 1] = uvs[(uvBase + vertex) * 2 + 1]!; }
              if (skinAt !== undefined) {
                const record = (mesh.skinOffset! + local) * 2;
                words[o + skinWord] = skin[record]!;
                words[o + skinWord + 1] = skin[record + 1]!;
              }
              if (detailAt !== undefined && hasDetails) words[o + detailWord] = details[detailBase + vertex]!;
              if (tangentAt !== undefined) words[o + tangentWord] = tangent;
            }
          }
          if (more()) yield;
        }
        const paint = json.materials[mesh.material]!, header = decals.header(mesh);
        const { boundsMin: lo, boundsMax: hi } = mesh;
        const handle: MeshHandle = {
          name: mesh.name, material: mesh.material, paint, clusterOffset: mesh.clusterOffset, clusterCount: mesh.clusterCount,
          triangleCount: mesh.triangleCount, boundsMin: lo, boundsMax: hi, source: mesh, vertexOffset: mesh.vertexOffset,
          vertexCount: mesh.vertexCount, ...(mesh.skinOffset !== undefined ? { skinOffset: mesh.skinOffset } : {}),
        };
        if (paint.recipe !== undefined && !isRecipeRef(paint.recipe)) throw new Error(`${json.id}/${mesh.name}: unknown recipe ${paint.recipe}`);
        if (paint.family === "emissive" && !(paint.level! > 0)) throw new Error(`${json.id}/${mesh.name}: an emissive paint has no display level`);
        const recipe = paint.recipe ? RECIPE_INDEX[paint.recipe] : -1, kind = paint.family !== "glass" && recipe >= 0 ? RECIPE_KIND[recipe]! : -1;
        wanted.add(surfaceBase(kind, inputs));
        this.meshes.set(handle, {
          pack: glPack, run: fill.run, inputs, kind, first, count: fill.v - first, color: paint.color ? linearColor(paint.color) : [1, 1, 1], family: FAMILY[paint.family],
          level: paint.level ?? 0,
          tint: paint.tint ? TINT[paint.tint] : paint.ramp ? TINT.ramp : TINT.none,
          recipe, ramp: paint.ramp ? PALETTE_CLASSES.indexOf(paint.ramp) : -1,
          range: paint.range ? [paint.range[0], paint.range[1]] : [0, 1], decals: header ?? -1,
          sphere: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2],
        });
        handles.push(handle);
      }
      roots.set(root.name, handles);
    }
    for (const [inputs, { run, stride, data }] of filling) {
      if (chunked && data.byteLength > UPLOAD_CHUNK) {
        gl.bindBuffer(gl.ARRAY_BUFFER, run.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.STATIC_DRAW);
        for (let at = 0; at < data.byteLength; at += UPLOAD_CHUNK) {
          gl.bindBuffer(gl.ARRAY_BUFFER, run.buffer);
          gl.bufferSubData(gl.ARRAY_BUFFER, at, new Uint8Array(data, at, Math.min(UPLOAD_CHUNK, data.byteLength - at)));
          if (more()) yield;
        }
        gl.bindVertexArray(run.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, run.buffer);
      } else {
        gl.bindVertexArray(run.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, run.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      }
      const { at } = layoutOf(inputs);
      for (const attribute of ATTRIBUTES) {
        const offset = at[attribute.location];
        if (offset === undefined) continue;
        gl.enableVertexAttribArray(attribute.location);
        if (attribute.integer) gl.vertexAttribIPointer(attribute.location, attribute.size, attribute.type, stride, offset);
        else gl.vertexAttribPointer(attribute.location, attribute.size, attribute.type, attribute.normalized, stride, offset);
      }
    }
    gl.bindVertexArray(null);
    linkDrawingLods(pack, roots);
    for (const meshes of roots.values()) for (const mesh of meshes) this.meshPacks.set(mesh, pack);
    this.surfacesWanted([...wanted]);
    this.held.packs++;
    this.held.bytes += size;
    return { pack, roots, triangleBase: 0 };
  }

  /** Takes a pack out (world.ts GpuWorld `removePack`): its buffers go and its decals' entries are taken again. */
  removePack(handle: PackHandle): void {
    const glPack = this.packs.get(handle.pack);
    if (!glPack) throw new Error(`${handle.pack.json.id}: not a pack of this world`);
    this.instances.forEach((instance, index) => {
      if (instance && this.instanceMeshes[index]!.pack === glPack) throw new Error(`${handle.pack.json.id}: ${instance.mesh.name} is still placed`);
    });
    const gl = this.gl;
    for (const run of glPack.runs) {
      gl.deleteVertexArray(run.vao);
      gl.deleteBuffer(run.buffer);
      gl.deleteBuffer(run.charts);
    }
    for (const entry of glPack.decals) this.decalTable.remove(entry);
    this.packs.delete(handle.pack);
    this.held.packs--;
    this.held.bytes -= glPack.bytes;
  }

  /** Gives each vertex of `handle`'s pack its triangle's chart (`charts`: the bake's, by the pack's own triangle). */
  setCharts(handle: PackHandle, charts: Uint32Array): void {
    const glPack = this.packs.get(handle.pack);
    if (!glPack) throw new Error(`${handle.pack.json.id}: not a pack of this world`);
    const gl = this.gl;
    for (const run of glPack.runs) {
      const perVertex = new Float32Array(run.triangles.length * 3);
      run.triangles.forEach((triangle, i) => perVertex.fill(charts[triangle] === NO_CHART ? -1 : charts[triangle]!, i * 3, i * 3 + 3));
      run.charts ??= gl.createBuffer();
      gl.bindVertexArray(run.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, run.charts);
      gl.bufferData(gl.ARRAY_BUFFER, perVertex, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(5);
      gl.vertexAttribPointer(5, 1, gl.FLOAT, false, 4, 0);
    }
    gl.bindVertexArray(null);
  }

  meshOf(mesh: MeshHandle): GlMesh {
    const found = this.meshes.get(mesh);
    if (!found) throw new Error(`${mesh.name}: not a mesh of this world`);
    return found;
  }

  /** Its bounding sphere in the world now: x, y, z, radius. */
  sphereOf(instance: Instance, out: Float32Array): Float32Array {
    const s = this.instanceMeshes[instance.index]!.sphere, w = instance.world, x = s[0], y = s[1], z = s[2];
    out[0] = w[0]! * x + w[4]! * y + w[8]! * z + w[12]!;
    out[1] = w[1]! * x + w[5]! * y + w[9]! * z + w[13]!;
    out[2] = w[2]! * x + w[6]! * y + w[10]! * z + w[14]!;
    const scale = Math.sqrt(Math.max(w[0]! * w[0]! + w[1]! * w[1]! + w[2]! * w[2]!, w[4]! * w[4]! + w[5]! * w[5]! + w[6]! * w[6]!,
      w[8]! * w[8]! + w[9]! * w[9]! + w[10]! * w[10]!));
    out[3] = s[3] * scale + (instance.skin ? SKIN_REACH : 0);
    return out;
  }

  /**
   * The world bounds of the static shadow casters shown now into `low` and `high` (each one's bounding sphere's box),
   * fitted again when `staticVersion` moves; false when there is none. Open ground's sun map spans them all, as
   * WebGPU's static map does.
   */
  staticBounds(low: Vec3, high: Vec3): boolean {
    const fitted = this.fittedBounds;
    if (this.boundsVersion !== this.staticVersion) {
      this.boundsVersion = this.staticVersion;
      const sphere = this.boundsSphere;
      fitted.fill(Infinity, 0, 3); fitted.fill(-Infinity, 3, 6);
      for (const instance of this.instances) {
        if (!instance || !instance.visible || !instance.castsShadow || instance.dynamic) continue;
        this.sphereOf(instance, sphere);
        for (let k = 0; k < 3; k++) {
          fitted[k] = Math.min(fitted[k]!, sphere[k]! - sphere[3]!);
          fitted[3 + k] = Math.max(fitted[3 + k]!, sphere[k]! + sphere[3]!);
        }
      }
    }
    for (let k = 0; k < 3; k++) { low[k] = fitted[k]!; high[k] = fitted[3 + k]!; }
    return fitted[0]! < Infinity;
  }
  private readonly boundsSphere = new Float32Array(4);
  private readonly fittedBounds = new Float64Array(6);
  private boundsVersion = -1;

  addInstance(mesh: MeshHandle, world: Mat4 = mat4.create(), options: InstanceOptions = {}): Instance {
    const drawn = this.meshOf(mesh);
    const index = this.freeSlots.pop() ?? this.instances.length;
    if (index >= CAPACITY.instances) throw new Error("instance capacity exceeded");
    const tint = new Float32Array(12).fill(1);
    if (options.tint) tint.set(options.tint);
    else if ((mesh.paint.tint === "worn" || mesh.paint.tint === "wornVisor") && mesh.paint.color)
      tint.set(linearColor(mesh.paint.color));
    let skin: Instance["skin"];
    if (mesh.skinOffset !== undefined) {
      if (options.joints === undefined) throw new Error(`${mesh.name}: a skinned mesh needs its joints`);
      skin = { joints: options.joints, posed: null, current: 0, lastRevision: -1 };
    }
    const instance: Instance = {
      index, mesh, world: new Float32Array(world), tint, paint: new Float32Array([1, 1, 1]), glow: new Float32Array(3),
      visible: true, cover: 1, castsShadow: options.castsShadow ?? true, dynamic: options.dynamic === true || skin !== undefined,
      standing: options.dynamic === true && skin === undefined && options.standing === true, shadowOwner: options.shadowOwner, sunBake: options.sunBake, baked: false,
      ...(options.seamless && { seamless: true }), ...(skin ? { skin } : {}),
    };
    this.instances[index] = instance;
    this.layout++;
    if (options.cameraCollision) {
      const pack = this.meshPacks.get(mesh);
      if (!pack) throw new Error(`${mesh.name}: camera scenery has no source pack`);
      this.cameraObstruction.add(pack, instance);
    }
    if (!instance.dynamic && instance.castsShadow) this.staticVersion++;
    this.instanceMeshes[index] = drawn;
    this.details.add(instance);
    return instance;
  }

  removeInstance(instance: Instance): void {
    if (this.instances[instance.index] !== instance) return;
    this.cameraObstruction.remove(instance);
    if (!instance.dynamic && instance.castsShadow) this.staticVersion++;
    instance.visible = false;
    this.details.remove(instance);
    this.instances[instance.index] = undefined;
    this.layout++;
    this.freeSlots.push(instance.index);
  }

  setVisible(instance: Instance, visible: boolean): void {
    if (instance.visible !== visible && !instance.dynamic && instance.castsShadow) this.staticVersion++;
    if (instance.visible !== visible) this.layout++;
    instance.visible = visible;
  }

  setCover(instance: Instance, cover: number): void {
    if ((instance.cover > 0) !== (cover > 0)) this.layout++;
    instance.cover = cover;
  }

  setBaked(instance: Instance, baked: boolean): void {
    if (instance.skin) {
      if (baked) throw new Error(`${instance.mesh.name}: a skinned instance is never baked`);
      return;
    }
    instance.baked = baked;
  }

  setDynamic(instance: Instance): void {
    if (!instance.dynamic && instance.castsShadow) this.staticVersion++;
    instance.dynamic = true;
    instance.baked = false;
  }

  /** Drawing reads state directly; the camera's CPU placement cache follows the same transform. */
  touch(instance: Instance): void { this.cameraObstruction.touch(instance); }

  /** No temporal history: nothing to shift. */
  shiftPrevious(_instance: Instance, _delta: Readonly<Vec3>): void {}

  allocateJoints(count: number): number {
    const reused = this.freeJoints.get(count)?.pop();
    if (reused !== undefined) return reused;
    if (this.jointTop + count > this.jointCapacity) this.growJoints(this.jointTop + count);
    const first = this.jointTop;
    this.jointTop += count;
    return first;
  }

  /** Doubles the joint table until `needed` matrices fit, keeping every one; past the device's tallest texture it throws. */
  private growJoints(needed: number): void {
    let capacity = this.jointCapacity;
    while (capacity < needed) capacity *= 2;
    const gl = this.gl, rows = (capacity * 4) / TABLE_WIDTH;
    if (rows > gl.getParameter(gl.MAX_TEXTURE_SIZE)) throw new Error("joint capacity exceeded");
    const data = new Float32Array(capacity * 16);
    data.set(this.jointData);
    this.jointData = data;
    this.jointCapacity = capacity;
    gl.deleteTexture(this.jointTexture);
    this.jointTexture = createTexture(gl, this.units.joints, gl.TEXTURE_2D, "nearest");
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, TABLE_WIDTH, rows);
    this.jointsDirty = { from: 0, to: this.jointTop };
  }

  releaseJoints(first: number, count: number): void {
    const free = this.freeJoints.get(count) ?? [];
    free.push(first);
    this.freeJoints.set(count, free);
  }

  setJoints(first: number, matrices: Float32Array): void {
    const data = this.jointData, at = first * 16;
    let same = true;
    for (let k = 0; same && k < matrices.length; k++) same = data[at + k] === matrices[k];
    if (same) return;
    data.set(matrices, at);
    this.jointsDirty.from = Math.min(this.jointsDirty.from, first);
    this.jointsDirty.to = Math.max(this.jointsDirty.to, first + matrices.length / 16);
  }

  /** Uploads the rows of the joint texture whose matrices changed since the last frame. */
  flushJoints(): void {
    const { from, to } = this.jointsDirty;
    if (to <= from) return;
    const perRow = TABLE_WIDTH / 4, gl = this.gl;
    const firstRow = Math.floor(from / perRow), rows = Math.ceil(to / perRow) - firstRow;
    gl.activeTexture(gl.TEXTURE0 + this.units.joints);
    gl.bindTexture(gl.TEXTURE_2D, this.jointTexture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, firstRow, TABLE_WIDTH, rows, gl.RGBA, gl.FLOAT, this.jointData, firstRow * TABLE_WIDTH * 4);
    this.jointsDirty = { from: Infinity, to: 0 };
  }
}

/** The bytes of a vertex buffer one slice uploads (`addPackSliced`). */
const UPLOAD_CHUNK = 1 << 19;

/** A word's value no normal packs to (a packed normal's top byte is 0): a vertex not yet decoded. */
const NO_NORMAL = 0xffffffff;

/** Face directions use the same signed-byte precision as interpolated vertex normals. */
function packedDirection(x: number, y: number, z: number): number {
  const scale = 127 / (Math.sqrt(x * x + y * y + z * z) || 1);
  return (Math.round(x * scale) & 255) | ((Math.round(y * scale) & 255) << 8) | ((Math.round(z * scale) & 255) << 16);
}

/** A packed octahedral normal (two snorm16) as the three snorm8 of a word. */
function octahedral(packed: number): number {
  const ex = Math.max(-1, ((packed << 16) >> 16) / 32767), ey = Math.max(-1, (packed >> 16) / 32767);
  let x = ex, y = ey;
  const z = 1 - Math.abs(ex) - Math.abs(ey), t = Math.max(-z, 0);
  x += x >= 0 ? -t : t;
  y += y >= 0 ? -t : t;
  const length = Math.sqrt(x * x + y * y + z * z) || 1;
  return (Math.round((x / length) * 127) & 255) | ((Math.round((y / length) * 127) & 255) << 8) | ((Math.round((z / length) * 127) & 255) << 16);
}
