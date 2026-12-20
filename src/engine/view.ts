// A view the frame draws from (the camera, the sun's three maps): its uniform, its indirect draws and triangle IDs,
// its cull parameters; and the bind group layouts every pass that reads a view and the scene shares.
import { halton, mat4, type Mat4, type Vec3 } from "./math";
import { REF_DOUBLE_SIDED, REF_DYNAMIC, REF_NO_SHADOW, REF_STANDING, REF_TRANSPARENT } from "./world";

const VIEW_FLOATS = 140;
const JITTER_PHASES = 16;

/**
 * A view's draws (cull.ts appends to them; visibility.ts, figure-shadows.ts and forward.ts draw them), one indirect
 * draw each: per opaque region of its triangle IDs what its cover draws whole (no fragment that discards) and what a
 * partial cover draws (the dither's discard), the partial one filling the region down from its end so the two share
 * its room; and the camera's glass.
 */
export const DRAW = { single: 0, double: 1, singlePartial: 2, doublePartial: 3, glass: 4 } as const;
/** The regions of a view's indices, and each opaque one's draws (whole, partial). */
export const REGION = { single: 0, double: 1, glass: 2 } as const;
export const REGION_DRAWS = [[REGION.single, [DRAW.single, DRAW.singlePartial]], [REGION.double, [DRAW.double, DRAW.doublePartial]]] as const;
/**
 * A view's args, in words: the draws (DRAW: vertex count, instance count, first vertex, first instance zero, padding),
 * the early phase's (or the only one's) from 0 and the camera's
 * late phase's from `late`; each region's triangles taken; and the cull's counts (clusters drawn early and late,
 * their triangles, and the clusters in view that occlusion hid).
 */
export const ARGS = { late: 25, taken: 50, counts: 53, words: 58 } as const;
/** Bytes of a triangle's visibility ID; its three corners are reconstructed from vertex_index. */
export const TRIANGLE_BYTES = 4;

/** Bind group layout entries, read by compute unless a stage is given: what each pass's own layout is built from. */
export const entry = {
  buffer: (binding: number, type: GPUBufferBindingType, visibility: number = GPUShaderStage.COMPUTE): GPUBindGroupLayoutEntry =>
    ({ binding, visibility, buffer: { type } }),
  texture: (
    binding: number, sampleType: GPUTextureSampleType = "float", viewDimension: GPUTextureViewDimension = "2d", visibility: number = GPUShaderStage.COMPUTE,
  ): GPUBindGroupLayoutEntry => ({ binding, visibility, texture: { sampleType, viewDimension } }),
  storage: (binding: number, format: GPUTextureFormat, viewDimension: GPUTextureViewDimension = "2d"): GPUBindGroupLayoutEntry =>
    ({ binding, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: "write-only", format, viewDimension } }),
  sampler: (binding: number, type: GPUSamplerBindingType = "filtering", visibility: number = GPUShaderStage.COMPUTE): GPUBindGroupLayoutEntry =>
    ({ binding, visibility, sampler: { type } }),
};

/** A bind group of `resources` in binding order. */
export const bindGroup = (device: GPUDevice, layout: GPUBindGroupLayout, resources: readonly GPUBindingResource[]): GPUBindGroup =>
  device.createBindGroup({ layout, entries: resources.map((resource, binding) => ({ binding, resource })) });

/** The layouts of the view uniform, the scene's geometry (and with it the surfaces' normals, UVs and materials), and the rasters' refs. */
export interface SceneLayouts { view: GPUBindGroupLayout; geometry: GPUBindGroupLayout; surface: GPUBindGroupLayout; raster: GPUBindGroupLayout }

export function sceneLayouts(device: GPUDevice): SceneLayouts {
  const { VERTEX: V, FRAGMENT: F, COMPUTE: C } = GPUShaderStage;
  const layout = (label: string, entries: GPUBindGroupLayoutEntry[]) => device.createBindGroupLayout({ label, entries });
  const scene = (binding: number) => entry.buffer(binding, "read-only-storage", V | F | C);
  const geometry = [0, 1, 4].map(scene);
  return {
    view: layout("view", [entry.buffer(0, "uniform", V | F | C), entry.texture(1, "uint")]),
    geometry: layout("geometry", geometry),
    // Glass vertices read geometry and normals, never UV/paint surfaces or material records.
    surface: layout("surface", [...geometry, scene(5), entry.buffer(6, "read-only-storage", F | C), entry.buffer(7, "read-only-storage", F | C)]),
    // Triangle IDs and refs are per view; the vertex index supplies the triangle's corner.
    raster: layout("raster", [entry.buffer(0, "read-only-storage", V), entry.buffer(1, "read-only-storage", V)]),
  };
}

/**
 * Room each region of a view's indices needs (REGION): every triangle it could draw, from the refs' triangles by their
 * flags (GpuWorld.refTriangles). The camera draws every ref, glass in its own region; the sun's maps (`subset` 1 the
 * static and standing casters, 2 and 3 the moving ones, 5 standing alone, 6 the moving but standing, cull.ts) draw casters alone, glass that casts with the single-sided.
 */
function fitRegions(subset: number, triangles: Uint32Array, out: Uint32Array): void {
  out.fill(0);
  for (let flags = 0; flags < triangles.length; flags++) {
    let region: number = flags & REF_DOUBLE_SIDED ? REGION.double : REGION.single;
    if (subset === 0) {
      region = flags & REF_TRANSPARENT ? REGION.glass : region;
    } else if (flags & REF_NO_SHADOW) continue;
    else if (subset === 5 ? !(flags & REF_STANDING) : subset === 1 ? flags & REF_DYNAMIC && !(flags & REF_STANDING)
      : !(flags & REF_DYNAMIC) || (subset === 6 && flags & REF_STANDING)) continue;
    out[region] = out[region]! + triangles[flags]!;
  }
}

/** The six frustum planes (xyz normal, w offset; inside is positive) of a WebGPU clip-space matrix. */
function frustumPlanes(m: Mat4, out: Float32Array, offset: number): void {
  for (let plane = 0; plane < 6; plane++) {
    const row = plane < 4 ? plane >> 1 : 2;
    const sign = plane < 4 && !(plane & 1) || plane === 5 ? 1 : -1;
    const x = (plane === 5 ? 0 : m[3]!) + sign * m[row]!;
    const y = (plane === 5 ? 0 : m[7]!) + sign * m[4 + row]!;
    const z = (plane === 5 ? 0 : m[11]!) + sign * m[8 + row]!;
    const w = (plane === 5 ? 0 : m[15]!) + sign * m[12 + row]!;
    const length = Math.sqrt(x * x + y * y + z * z) || 1, at = offset + plane * 4;
    out[at] = x / length; out[at + 1] = y / length; out[at + 2] = z / length; out[at + 3] = w / length;
  }
}

export interface ViewOptions {
  viewProj: Mat4; unjittered: Mat4; view: Mat4; eye: Vec3; perspective: boolean; forward: Vec3;
  size: [number, number]; jitter: [number, number]; output: [number, number]; projection: [number, number, number, number];
  /** Finite far plane for orthographic camera depth reconstruction; zero for sun-only views. */
  far?: number;
  refCount: number; cone: boolean; subset: number; occlusion?: boolean;
  /** The refs' triangles by their flags (GpuWorld.refTriangles): the room its regions take. */
  refTriangles: Uint32Array;
  /** A moving casters' view: the camera's frustum planes and the way shadows fall down to the lowest surface. */
  receivers?: { planes: Float32Array; fall: Vec3; floor: number };
  /** The sky's directions now to where they stood last frame, about the eye; absent while it holds still. */
  skyTurn?: Mat4 | null;
}

export class View {
  readonly uniform: GPUBuffer;
  /** The draws and the cull's counts (ARGS). */
  readonly args: GPUBuffer;
  readonly cullParams: GPUBuffer;
  /**
   * Its triangle IDs: each drawn cluster's triangles in its draw's region (wgsl.ts `rasterModule`), with room for every
   * triangle the view could draw (`fitRegions`), grown as the refs grow.
   */
  indices: GPUBuffer;
  /** Counts the times `indices` was remade: the groups that bind it are remade with it. */
  indicesVersion = 0;
  /** Each region's size and first triangle in `indices` (REGION), as of the last `write`. */
  readonly regions = new Uint32Array(3);
  readonly starts = new Uint32Array(3);
  readonly data = new Float32Array(VIEW_FLOATS);
  /** WGSL `CullParams`: four words, the receivers' six planes and the way shadows fall, the regions' sizes and starts. */
  private readonly cullData = new ArrayBuffer(160);
  private readonly cullWords = new Uint32Array(this.cullData, 0, 4);
  private readonly cullFloats = new Float32Array(this.cullData, 16, 28);
  private readonly cullRegions = new Uint32Array(this.cullData, 128, 8);
  private readonly inverse = this.data.subarray(16, 32);
  private readonly previousSky = this.data.subarray(124, 140);
  private readonly argsData = new Uint32Array(ARGS.words);
  private capacity = 0;
  private readonly unjittered = mat4.create();
  private hasPrevious = false;

  constructor(private readonly device: GPUDevice, private readonly label: string) {
    this.uniform = device.createBuffer({ label: `${label} view`, size: VIEW_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.args = device.createBuffer({
      label: `${label} args`, size: ARGS.words * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    this.cullParams = device.createBuffer({ label: `${label} cull`, size: this.cullData.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.indices = this.createIndices(1 << 12);
  }

  private createIndices(triangles: number): GPUBuffer {
    this.capacity = triangles;
    this.indicesVersion++;
    return this.device.createBuffer({ label: `${this.label} indices`, size: triangles * TRIANGLE_BYTES, usage: GPUBufferUsage.STORAGE });
  }

  /** The camera's frustum planes as last written (the moving casters' receivers). */
  readonly planes = this.data.subarray(88, 112);

  write(queue: GPUQueue, options: ViewOptions): void {
    const d = this.data;
    d.set(options.viewProj, 0);
    mat4.invert(this.inverse, options.viewProj);
    d.set(options.unjittered, 32);
    const previous = this.hasPrevious ? this.unjittered : options.unjittered;
    d.set(previous, 48);
    d.set(options.view, 64);
    d.set(options.eye, 80); d[83] = options.perspective ? 1 : 0;
    d.set(options.forward, 84); d[87] = options.far ?? 0;
    frustumPlanes(options.viewProj, d, 88);
    const width = options.size[0], height = options.size[1];
    d[112] = width; d[113] = height; d[114] = 1 / width; d[115] = 1 / height;
    d.set(options.jitter, 116); d.set(options.output, 118);
    d.set(options.projection, 120);
    if (this.hasPrevious && options.skyTurn) mat4.multiply(this.previousSky, previous, options.skyTurn);
    else d.set(previous, 124);
    this.unjittered.set(options.unjittered);
    this.hasPrevious = true;
    queue.writeBuffer(this.uniform, 0, d);
    fitRegions(options.subset, options.refTriangles, this.regions);
    let total = 0;
    for (let region = 0; region < this.regions.length; region++) {
      this.starts[region] = total;
      total += this.regions[region]!;
    }
    const limit = Math.floor(Math.min(this.device.limits.maxStorageBufferBindingSize, this.device.limits.maxBufferSize) / TRIANGLE_BYTES);
    if (total > limit) throw new Error(`${this.label} needs ${total * TRIANGLE_BYTES} triangle bytes; device limit ${limit * TRIANGLE_BYTES}. Detail was not reduced.`);
    if (total > this.capacity) {
      this.indices.destroy();
      this.indices = this.createIndices(Math.min(limit, Math.ceil(Math.max(total, this.capacity * 1.5) / 4096) * 4096));
    }
    // Whole cover fills a region up from its start, a partial cover down from its end (cull.ts `allocate`).
    const args = this.argsData;
    args.fill(0);
    for (let phase = 0; phase <= ARGS.late; phase += ARGS.late) {
      for (let draw = 0; draw <= DRAW.glass; draw++) {
        args[phase + draw * 5 + 1] = 1;
        const region = draw === DRAW.glass ? REGION.glass : draw & 1;
        args[phase + draw * 5 + 2] = 3 * this.starts[region]!;
      }
      for (let region = 0; region < REGION_DRAWS.length; region++) {
        const partial = REGION_DRAWS[region]![1][1], at = phase + partial * 5 + 2;
        args[at] = 3 * (this.starts[region]! + this.regions[region]!);
      }
    }
    queue.writeBuffer(this.args, 0, args);
    const words = this.cullWords, floats = this.cullFloats, regions = this.cullRegions;
    words[0] = options.refCount; words[1] = options.cone ? 1 : 0; words[2] = options.subset; words[3] = options.occlusion ? 1 : 0;
    floats.fill(0);
    if (options.receivers) {
      floats.set(options.receivers.planes);
      floats.set(options.receivers.fall, 24); floats[27] = options.receivers.floor;
    }
    regions.set(this.regions, 0);
    regions.set(this.starts, 4);
    queue.writeBuffer(this.cullParams, 0, this.cullData);
  }

  reset(): void { this.hasPrevious = false; }

  /** The floating origin moved by `delta` (space.ts): last frame's matrix takes the new coordinates (p + delta was p). */
  shift(delta: Readonly<Vec3>): void {
    const m = this.unjittered;
    for (let row = 0; row < 4; row++) m[12 + row] = m[12 + row]! + m[row]! * delta[0] + m[4 + row]! * delta[1] + m[8 + row]! * delta[2];
  }
}

/** The system's x and y axes in a view's (space.ts `SkyView.axes`): how the sky stands in it. */
export interface SkyAxes { x: Readonly<Vec3>; y: Readonly<Vec3> }

/**
 * The sky's turn between the frame before (`then`) and this one (`now`), about the eye (`View.write` `skyTurn`): it
 * takes a sky direction, or a body's point, where it stands now to where it stood then. Null while the sky holds still,
 * so a still sky's motion stays exactly the camera's.
 */
export function skyTurn(then: SkyAxes, now: SkyAxes, eye: Readonly<Vec3>, m: Mat4 = mat4.create()): Mat4 | null {
  if (then.x[0] === now.x[0] && then.x[1] === now.x[1] && then.x[2] === now.x[2]
    && then.y[0] === now.y[0] && then.y[1] === now.y[1] && then.y[2] === now.y[2]) return null;
  // A view's axes now (columns x, y, z) take it into the system; the axes then take that back into the view as it was.
  const wx = then.x[1] * then.y[2] - then.x[2] * then.y[1], wy = then.x[2] * then.y[0] - then.x[0] * then.y[2], wz = then.x[0] * then.y[1] - then.x[1] * then.y[0];
  const nx = now.x[1] * now.y[2] - now.x[2] * now.y[1], ny = now.x[2] * now.y[0] - now.x[0] * now.y[2], nz = now.x[0] * now.y[1] - now.x[1] * now.y[0];
  mat4.identity(m);
  for (let column = 0; column < 3; column++) {
    const n = column === 0 ? nx : column === 1 ? ny : nz;
    for (let row = 0; row < 3; row++) m[column * 4 + row] = then.x[row]! * now.x[column]! + then.y[row]! * now.y[column]! + (row === 0 ? wx : row === 1 ? wy : wz) * n;
  }
  // About the eye: e − R·e.
  for (let row = 0; row < 3; row++) m[12 + row] = eye[row]! - (m[row]! * eye[0] + m[4 + row]! * eye[1] + m[8 + row]! * eye[2]);
  return m;
}

export class CameraView {
  readonly view = mat4.create();
  readonly viewProj = mat4.create();
  readonly unjittered = mat4.create();
  readonly forward: Vec3 = [0, 0, 0];
  readonly size: [number, number] = [0, 0];
  readonly jitter: [number, number] = [0, 0];
  readonly output: [number, number] = [0, 0];
  readonly projection: [number, number, number, number] = [0, 0, 0, 0];
  eye: Vec3 = [0, 0, 0];
  perspective = true;
  far = 0;
  private readonly projectionMatrix = mat4.create();
  private readonly jittered = mat4.create();

  write(camera: { eye: Vec3; target: Vec3; up?: Vec3; fovY: number; near: number; orthographic?: { height: number; far: number } }, width: number, height: number, rect: readonly [number, number], frame: number, jitters = true): this {
    mat4.lookAt(this.view, camera.eye, camera.target, camera.up);
    const ortho = camera.orthographic, projection = this.projectionMatrix;
    const halfHeight = ortho ? ortho.height / 2 : 0, halfWidth = halfHeight * width / height;
    if (ortho) mat4.orthographic(projection, -halfWidth, halfWidth, -halfHeight, halfHeight, camera.near, ortho.far);
    else mat4.perspective(projection, camera.fovY, width / height, camera.near);
    mat4.multiply(this.unjittered, projection, this.view);
    const phase = (frame % JITTER_PHASES) + 1;
    this.jitter[0] = jitters ? halton(phase, 2) - 0.5 : 0;
    this.jitter[1] = jitters ? halton(phase, 3) - 0.5 : 0;
    this.jittered.set(projection);
    const offset = ortho ? 12 : 8;
    this.jittered[offset] = this.jittered[offset]! + (2 * this.jitter[0]) / rect[0];
    this.jittered[offset + 1] = this.jittered[offset + 1]! - (2 * this.jitter[1]) / rect[1];
    mat4.multiply(this.viewProj, this.jittered, this.view);
    const x = camera.target[0] - camera.eye[0], y = camera.target[1] - camera.eye[1], z = camera.target[2] - camera.eye[2];
    const length = Math.sqrt(x * x + y * y + z * z) || 1;
    this.forward[0] = x / length; this.forward[1] = y / length; this.forward[2] = z / length;
    this.eye = camera.eye; this.perspective = !ortho; this.far = ortho?.far ?? 0;
    this.size[0] = rect[0]; this.size[1] = rect[1]; this.output[0] = width; this.output[1] = height;
    this.projection[0] = projection[0]!; this.projection[1] = projection[5]!; this.projection[2] = camera.near; this.projection[3] = frame;
    return this;
  }
}
