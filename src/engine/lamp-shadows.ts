// Lamp shadows come from static geometry alone: no figure, prop or other mover casts into any lamp's map. Cached centre
// projections and emitter-shaped PCSS approximate area-light penumbrae. A fixed lamp keeps static tiles of the unbaked
// geometry; a baked lamp has none (its static shadows are in the bake), and a moving lamp redraws the static casters in
// live tiles each frame. Receiver-relevant faces retain selected shadow detail. Capacity grows; a device limit is an
// explicit error, never a blur. Draw jobs cull into bounded index regions.
import type { Frame } from "./frame";
import { LOCAL_LIGHT_FLOATS, shadowLight } from "./light-local";
import { mat4, type Mat4, type Vec3 } from "./math";
import type { Quality } from "./quality";
import { compose, shaderModule, wgsl } from "./shader";
import { LAMP_SHADOW, LAMP_BUFFER_BYTES, mortonAxis, SHADOW_LIGHT_BYTES, SHADOW_LIGHTS_AT, SHADOW_MATRICES_AT, shadowDataModule, type ShadowView } from "./shadow-data";
import { entry, TRIANGLE_BYTES } from "./view";
import { isDrawn, REF_DYNAMIC, REF_NO_SHADOW, REF_TRANSPARENT, type GpuWorld } from "./world";
import { rasterModule, rasterWriteModule, sceneModule } from "./wgsl";

/** Shadow jobs a frame (static faces, then live ones). */
const MAX_JOBS = LAMP_SHADOW.staticPerFrame + LAMP_SHADOW.lights * 6;
/** WGSL `ShadowJob`, padded to the dynamic offset alignment. */
const JOB_BYTES = 256;
/** Layers a lamp-shadow map grows by (4 MB each at 1024²): a growth is a whole new map beside the old one for a frame. */
const MAP_GROWTH = 8;
/** Words of a job's args: its draw (vertex count, instance count, first vertex, first instance zero), then the triangles taken in its region. */
const JOB_ARGS = 5;
/** A caster's bounds as `room` counts them: x, y, z, radius and its triangles. */
const CASTER_FLOATS = 5;
/**
 * How far `room` widens a caster's bounding sphere: the cull tests each of its clusters' own spheres, whose centres lie
 * within its bounds and whose radii are about their clusters' extents, so three times its sphere holds them all (a
 * cluster past it would only find its job's region full, and not draw).
 */
const ROOM_WIDEN = 3;
/** Where a map starts in front of its lamp (m). */
const NEAR = 0.05;
/** Texels each cube face reaches past its quarter of the sphere, so the filter's taps at a seam stay on the face. */
const GUARD = 3;
/** A face's texel (m) at half its lamp's reach: what sizes its tile. */
const TEXEL = 0.025;
/** Cube faces: the way each looks, and its up. */
export const FACES: readonly { look: Vec3; up: Vec3 }[] = [
  { look: [1, 0, 0], up: [0, 1, 0] }, { look: [-1, 0, 0], up: [0, 1, 0] },
  { look: [0, 1, 0], up: [0, 0, -1] }, { look: [0, -1, 0], up: [0, 0, 1] },
  { look: [0, 0, 1], up: [0, 1, 0] }, { look: [0, 0, -1], up: [0, 1, 0] },
];
const LIGHT_BYTES = SHADOW_LIGHT_BYTES;
const MATRICES = SHADOW_MATRICES_AT;
const NO_TILE = 0xffffffff;

/**
 * The lighting pass's lamp shadow: \`lampShadow(slot, P, N, jitter)\`, the share of lamp \`slot\`'s light reaching P past
 * what its map holds. Under temporal antialiasing (\`light.passes.w\`), whose history resolves the jitter's turn from
 * frame to frame, it takes half the taps. Reads the consumer's \`light\`, \`lampShadowMaps\`, \`lampShadows\` and
 * \`shadowCompare\` (less-equal).
 */
export const lampShadowModule = wgsl("lamp shadow", /* wgsl */ `
const LAMP_SHADOW_PAGE = ${LAMP_SHADOW.page}.0;
const LAMP_SHADOW_CELL = ${LAMP_SHADOW.cell}.0;

fn lampShadowTap(uv: vec2f, base: vec2f, gradient: vec2f, lo: f32, corner: vec2f, size: f32, page: i32, depth: f32) -> f32 {
  let local = clamp(uv, vec2f(lo), vec2f(1.0 - lo));
  return textureSampleCompareLevel(lampShadowMaps, shadowCompare, (corner + local * size) / LAMP_SHADOW_PAGE, page, depth + dot(gradient, local - base));
}

// Unit directions at i * 0.618033989 * 6.2831853. Rotate the fixed pattern by jitter once per evaluation,
// rather than evaluating the golden-angle trigonometry again for every blocker/filter tap.
const LAMP_EMITTER_DIRECTIONS = array<vec2f, 16>(
  vec2f(1.00000000000, 0.00000000000),
  vec2f(-0.737368880014, -0.675490292148),
  vec2f(0.0874257304266, 0.996171040364),
  vec2f(0.608438854156, -0.793600756523),
  vec2f(-0.984713483319, 0.174181961667),
  vec2f(0.843755302503, 0.536728040536),
  vec2f(-0.259604321507, -0.965715069912),
  vec2f(-0.460907006911, 0.887448438491),
  vec2f(0.939321288460, -0.343038652409),
  vec2f(-0.924345565979, -0.381556384634),
  vec2f(0.423846021004, 0.905734260409),
  vec2f(0.299283834366, -0.954164129742),
  vec2f(-0.865211192510, 0.501407610986),
  vec2f(0.976675781628, 0.214719392655),
  vec2f(-0.575129461961, -0.818062407145),
  vec2f(-0.128510647169, 0.991708129222),
);
fn lampEmitterTap(i: u32, samples: f32, jitter: f32, axis: vec2f, radius: f32, direction: vec2f) -> vec2f {
  let q = (f32(i) + 0.5) / samples;
  return axis * (2.0 * fract(q + jitter * 0.37) - 1.0) + direction * radius * sqrt(q);
}

fn lampShadow(slot: u32, P: vec3f, N: vec3f, jitter: f32) -> f32 {
  let s = shadowData.lights[slot];
  let d = P - s.origin.xyz;
  var face = 0u;
  if (s.origin.w > 0.5) {
    let a = abs(d);
    if (a.x >= a.y && a.x >= a.z) { face = select(1u, 0u, d.x > 0.0); }
    else if (a.y >= a.z) { face = select(3u, 2u, d.y > 0.0); }
    else { face = select(5u, 4u, d.z > 0.0); }
  }
  let tile = s.faces[face / 4u][face % 4u];
  if (tile == ${NO_TILE}u) { return 1.0; }
  let size = LAMP_SHADOW_CELL * f32(1u << (tile >> 24u));
  let toLamp = -d / max(length(d), 1e-4);
  let matrix = shadowData.faces[slot * 6u + face];
  // Physical bias, independent of atlas resolution: reducing detail must not lift a shadow off its caster.
  let biased = P + N * 0.015 + toLamp * 0.005;
  let clip = matrix * vec4f(biased, 1.0);
  if (clip.w <= 0.0) { return 1.0; }
  let ndc = clip.xyz / clip.w;
  if (any(abs(ndc.xy) >= vec2f(1.0))) { return 1.0; }
  let uv = ndc.xy * vec2f(0.5, -0.5) + 0.5;
  let page = i32(tile & 0xffu);
  let corner = vec2f(f32((tile >> 8u) & 0xffu), f32((tile >> 16u) & 0xffu)) * LAMP_SHADOW_CELL;
  let lo = 0.5 / size;
  let projectedAxis = matrix * vec4f(s.emitter.xyz, 0.0);
  let axis = (projectedAxis.xy - ndc.xy * projectedAxis.w) / clip.w * vec2f(0.5, -0.5);
  let radius = s.emitter.w / max(s.texel.x * clip.w, 1e-4);
  // Compare against the receiver plane at each tap, not its centre depth. Otherwise a broad source mistakes
  // the receiver's own sloping depth for a blocker, producing false rings and dark patches.
  let plane = dot(N, biased - s.origin.xyz);
  let divisor = select(-1.0, 1.0, plane >= 0.0) * max(abs(plane), 1e-4);
  let across = vec3f(matrix[0].x, matrix[1].x, matrix[2].x);
  let up = vec3f(matrix[0].y, matrix[1].y, matrix[2].y);
  let gradient = ${NEAR} * 0.5 * s.texel.x * s.texel.x / divisor * vec2f(-dot(N, across), dot(N, up));
  let angle = jitter * 6.2831853;
  let rotation = vec2f(cos(angle), sin(angle));
  let rotate = mat2x2f(rotation, vec2f(-rotation.y, rotation.x));
  var blockers = 0.0;
  var penumbra = 0.0;
  // Half the taps under TAA: the jitter turns every frame and the history averages them.
  let temporal = light.passes.w == 1u;
  let searches = select(8u, 4u, temporal);
  let taps = select(16u, 8u, temporal);
  for (var i = 0u; i < searches; i++) {
    let offset = lampEmitterTap(i, f32(searches), jitter, axis, radius, rotate * LAMP_EMITTER_DIRECTIONS[i]);
    let at = vec2i(corner + clamp(uv + offset, vec2f(lo), vec2f(1.0 - lo)) * size);
    let local = (vec2f(at) - corner + 0.5) / size;
    let expected = ndc.z + dot(gradient, local - uv);
    let found = textureLoad(lampShadowMaps, at, page, 0);
    if (found < expected - 1e-6 && expected < 1.0) {
      let blocker = ${NEAR} / max(1.0 - found, 1e-6);
      let receiver = ${NEAR} / max(1.0 - expected, 1e-6);
      penumbra += clamp((receiver - blocker) / max(blocker, ${NEAR}), 0.0, 8.0);
      blockers += 1.0;
    }
  }
  if (blockers == 0.0) {
    return lampShadowTap(uv, uv, gradient, lo, corner, size, page, ndc.z);
  }
  penumbra /= blockers;
  let contact = 1.5 * distance(P, shadowData.eye.xyz) * shadowData.eye.w / max(s.texel.x * clip.w, 1e-4);
  // The even taps first, spread over the whole kernel: where every one is wholly lit or wholly shadowed (the umbra, or
  // open floor beside a blocker) the odd ones would agree but for a sliver thinner than their spacing, so they are skipped.
  var lit = 0.0;
  for (var i = 0u; i < taps; i += 2u) {
    let direction = rotate * LAMP_EMITTER_DIRECTIONS[i];
    let offset = lampEmitterTap(i, f32(taps), jitter, axis, radius, direction) * penumbra + direction * contact;
    lit += lampShadowTap(uv + offset, uv, gradient, lo, corner, size, page, ndc.z);
  }
  let evens = f32(taps / 2u);
  if (lit == 0.0 || lit == evens) { return lit / evens; }
  for (var i = 1u; i < taps; i += 2u) {
    let direction = rotate * LAMP_EMITTER_DIRECTIONS[i];
    let offset = lampEmitterTap(i, f32(taps), jitter, axis, radius, direction) * penumbra + direction * contact;
    lit += lampShadowTap(uv + offset, uv, gradient, lo, corner, size, page, ndc.z);
  }
  return lit / f32(taps);
}

`, [shadowDataModule]);

const jobModule = wgsl("lamp shadow job", /* wgsl */ `
struct ShadowJob {
  viewProj: mat4x4f,
  planes: array<vec4f, 6>,  // the face's frustum, inside positive (the near plane twice: its far is the lamp's reach)
  sphere: vec4f,            // the lamp's origin and reach
  params: vec4u,            // x: index region start; y: triangles
  pad: array<vec4f, 4>,
}
`);

/**
 * Every job's casters in one dispatch (y: the job): the static ones (never a dynamic instance), within the lamp's reach
 * and the face's frustum, written into the job's region of the indices (wgsl.ts \`rasterModule\`) up from the region's
 * start. Each invocation allocates and writes its cluster using core WebGPU.
 */
const cullModule = wgsl("lamp shadow cull", /* wgsl */ `
@group(0) @binding(0) var<storage, read> refs: array<vec4u>;
@group(0) @binding(1) var<storage, read> jobs: array<ShadowJob>;
@group(0) @binding(2) var<storage, read_write> indices: array<u32>;
@group(0) @binding(3) var<storage, read_write> args: array<atomic<u32>>;
@group(0) @binding(4) var<uniform> counts: vec4u;

/**
 * Room for \`total\` triangles in job \`j\`'s draw: their first triangle in the indices, or NO_ROOM when its region is
 * full (it holds every triangle its casters could give it: never in play).
 */
fn allocate(j: u32, total: u32) -> u32 {
  let at = j * ${JOB_ARGS}u;
  let size = jobs[j].params.y;
  if (atomicAdd(&args[at + 4u], total) + total > size) { return NO_ROOM; }
  return jobs[j].params.x + atomicAdd(&args[at], 3u * total) / 3u;
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(workgroup_id) group: vec3u) {
  let i = id.x;
  let j = group.y + counts.z;
  let job = jobs[j];
  var drawn = false;
  var cluster = 0u;
  var triangles = 0u;
  if (i < counts.x) {
    let r = refs[i];
    if ((r.w & ${REF_NO_SHADOW | REF_TRANSPARENT | REF_DYNAMIC}u) == 0u) {
      let instance = instances[r.x];
      let c = clusterAt(r.y);
      let center = (instance.world * vec4f(c.sphere.xyz, 1.0)).xyz;
      let scale = max(length(instance.world[0].xyz), max(length(instance.world[1].xyz), length(instance.world[2].xyz)));
      let radius = c.sphere.w * scale;
      let toLamp = center - job.sphere.xyz;
      let reach = job.sphere.w + radius;
      var inside = dot(toLamp, toLamp) <= reach * reach;
      for (var p = 0u; p < 6u && inside; p++) {
        let plane = job.planes[p];
        inside = dot(plane.xyz, center) + plane.w >= -radius;
      }
      if (inside) {
        drawn = true;
        cluster = r.y;
        triangles = c.counts >> 8u;
      }
    }
  }
  if (drawn) { writeTriangles(i, cluster, allocate(j, triangles)); }
}
`, [sceneModule, jobModule, rasterWriteModule]);

/** A job's clusters into its face's tile: depth alone, both sides (a room's shell faces only into it). */
const drawModule = wgsl("lamp shadow draw", /* wgsl */ `
@group(0) @binding(0) var<uniform> job: ShadowJob;
@group(0) @binding(1) var<storage, read> refs: array<vec4u>;
@group(0) @binding(2) var<storage, read> triangleIds: array<u32>;

@vertex
fn vs(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let v = rasterVertex(index);
  let instance = instances[v.entry.x];
  return job.viewProj * (instance.world * vec4f(vertexPosition(instanceVertex(instance, v.vertex, false)), 1.0));
}
`, [sceneModule, jobModule, rasterModule]);

/** A triangle over the tile at the far plane: it clears the tile before its casters draw. */
const fillModule = wgsl("lamp shadow fill", /* wgsl */ `
@vertex
fn fill(@builtin(vertex_index) vertex: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32((vertex << 1u) & 2u), f32(vertex & 2u));
  return vec4f(corner * 2.0 - 1.0, 1.0, 1.0);
}
`);

/** A light the lamps' order offers (lights.ts): its record in this frame's records and what names it frame to frame. */
export interface LampCandidate {
  /** Its place in this frame's records. */
  index: number;
  /** Its instance's cached records, and its place in them: the same lamp while the instance stays placed. */
  key: object;
  light: number;
  moving: boolean;
}

/** A square of the atlas: its page and corner (texels). */
interface Tile { page: number; x: number; y: number; size: number }

/**
 * A lamp's maps: a fixed lamp's static tiles of its faces and what they were drawn for; a moving lamp has none and takes
 * live tiles each frame (`LiveFace`).
 */
interface Slot {
  /** Its place in the lighting pass's `LampShadows`. */
  index: number;
  key: object;
  light: number;
  kind: "fixed" | "moving";
  record: Float32Array;
  faces: LiveFace[];
  cube: boolean;
  origin: Vec3;
  reach: number;
  /** Its tiles' size (texels a side). */
  size: number;
  /** Each face (one for a spot) the lamp can shine through, and its static tile (null for a moving lamp's). */
  lit: boolean[];
  tiles: (Tile | null)[];
  /** The world's static version each face was last drawn at, -1 never; and whether its lamp moved since. */
  drawn: number[];
  stale: boolean[];
  matrices: Mat4[];
  planes: Float32Array[];
  texel: number;
  /** The frame it was last offered: a lamp no longer offered (its instance hidden) gives its tiles back. */
  offered: number;
}
interface LiveFace { slot: Slot; face: number; tile: Tile }
/** A face's tile to draw: cleared, then its static casters; and the room those casters' triangles take in the indices (LampShadows.room). */
interface Job { slot: Slot; face: number; tile: Tile; room: number }

/** The atlas's static pages, handed out as power-of-two squares (a buddy allocator: four free quarters merge back). */
class Atlas {
  private readonly free = new Map<string, Tile>();

  constructor(public pages: number, private readonly page: number, private readonly limit: number) {
    for (let p = 0; p < pages; p++) this.add({ page: p, x: 0, y: 0, size: page });
  }

  /** Reserves the requested detail, adding a page when needed; exhaustion is explicit. */
  take(size: number): Tile {
    let best: Tile | undefined;
    for (const tile of this.free.values()) if (tile.size >= size && (!best || tile.size < best.size)) best = tile;
    if (!best) {
      if (this.pages >= this.limit) throw new Error(`Lamp static shadows exceed ${this.limit} atlas pages at ${size}² detail. Detail was not reduced.`);
      best = { page: this.pages++, x: 0, y: 0, size: this.page };
    }
    this.free.delete(key(best));
    let tile = best;
    while (tile.size > size) {
      const half = tile.size / 2;
      for (const [dx, dy] of [[half, 0], [0, half], [half, half]] as const) this.add({ page: tile.page, x: tile.x + dx, y: tile.y + dy, size: half });
      tile = { page: tile.page, x: tile.x, y: tile.y, size: half };
    }
    return tile;
  }

  /** Gives a square back, merged with its three buddies while they are free too. */
  give(tile: Tile): void {
    let t = tile;
    while (t.size < this.page) {
      const parent = t.size * 2;
      const x = Math.floor(t.x / parent) * parent, y = Math.floor(t.y / parent) * parent;
      const buddies = [[0, 0], [t.size, 0], [0, t.size], [t.size, t.size]]
        .map(([dx, dy]) => ({ page: t.page, x: x + dx!, y: y + dy!, size: t.size }))
        .filter(b => b.x !== t.x || b.y !== t.y);
      if (!buddies.every(b => this.free.has(key(b)))) break;
      for (const b of buddies) this.free.delete(key(b));
      t = { page: t.page, x, y, size: parent };
    }
    this.add(t);
  }

  private add(tile: Tile): void { this.free.set(key(tile), tile); }
}

const key = (t: Tile) => `${t.page}:${t.x}:${t.y}:${t.size}`;

export class LampShadows {
  /** The static pages, then the live ones. */
  maps: GPUTexture;
  mapsView: GPUTextureView;
  /** Lamp metadata read by the lighting pass. */
  readonly data: GPUBuffer;
  private pageViews: GPUTextureView[];
  private readonly jobs: GPUBuffer;
  /** Every job's casters' triangles, each job's in its region (`room`): grown to the most a frame's jobs need. */
  private indices: GPUBuffer;
  private capacity = 0;
  /** Each job's draws and room taken (JOB_ARGS). */
  private readonly args: GPUBuffer;
  private readonly counts: GPUBuffer;
  private readonly countData = new Uint32Array(MAX_JOBS * (JOB_BYTES / 4));
  private readonly starts = new Uint32Array(MAX_JOBS);
  private readonly batchRanges = new Uint32Array(MAX_JOBS + 1);
  private staticBounds = new Float32Array(0);
  private staticVersion = -1;
  private readonly cullLayout: GPUBindGroupLayout;
  private readonly drawLayout: GPUBindGroupLayout;
  /** The cull's group: remade with `indices`. */
  private cullGroup: GPUBindGroup;
  private drawGroup: GPUBindGroup;
  private boundRefs: GPUBuffer;
  private pipelines: { cull: GPUComputePipeline; still: GPURenderPipeline; blank: GPURenderPipeline } | undefined;
  private readonly slots: Slot[] = [];
  private readonly freeIndices: number[] = Array.from({ length: LAMP_SHADOW.lights }, (_, i) => LAMP_SHADOW.lights - 1 - i);
  private readonly atlas: Atlas;
  private readonly asking: LiveFace[] = [];
  private mappedStaticPages = 0;
  private readonly retired: GPUTexture[] = [];
  private readonly nextJob = new Int32Array(MAX_JOBS);
  private readonly firstJob: Int32Array;
  private readonly lastJob: Int32Array;
  private frame = 0;
  private readonly lampData = new ArrayBuffer(LAMP_BUFFER_BYTES);
  private readonly jobData = new ArrayBuffer(MAX_JOBS * JOB_BYTES);
  private readonly argsData = new Uint32Array(MAX_JOBS * JOB_ARGS);
  /** Lamps shadowed, and faces drawn for static tiles and for moving lamps, last frame (the perf overlay's count). */
  readonly stats = { lamps: 0, staticFaces: 0, movingFaces: 0 };

  constructor(private readonly device: GPUDevice, private readonly world: GpuWorld) {
    this.boundRefs = world.refs;
    this.data = device.createBuffer({ label: "lamp shadow metadata", size: LAMP_BUFFER_BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const { page, livePages } = LAMP_SHADOW;
    // No static page until a fixed lamp takes a tile: a scene of moving lamps (space) holds only live pages.
    this.atlas = new Atlas(0, page, device.limits.maxTextureArrayLayers);
    this.firstJob = new Int32Array(device.limits.maxTextureArrayLayers);
    this.lastJob = new Int32Array(device.limits.maxTextureArrayLayers);
    this.maps = this.createMaps(livePages);
    this.mapsView = this.maps.createView({ dimension: "2d-array" });
    this.pageViews = Array.from({ length: livePages }, (_, layer) =>
      this.maps.createView({ dimension: "2d", baseArrayLayer: layer, arrayLayerCount: 1 }));
    this.jobs = device.createBuffer({ label: "lamp shadow jobs", size: MAX_JOBS * JOB_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.indices = this.createIndices(1 << 16);
    this.args = device.createBuffer({
      label: "lamp shadow args", size: MAX_JOBS * JOB_ARGS * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST,
    });
    this.counts = device.createBuffer({ label: "lamp shadow counts", size: MAX_JOBS * JOB_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const V = GPUShaderStage.VERTEX, F = GPUShaderStage.FRAGMENT;
    this.cullLayout = device.createBindGroupLayout({
      label: "lamp shadow cull",
      entries: [
        entry.buffer(0, "read-only-storage"), entry.buffer(1, "read-only-storage"), entry.buffer(2, "storage"), entry.buffer(3, "storage"),
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: 16 } },
      ],
    });
    this.drawLayout = device.createBindGroupLayout({
      label: "lamp shadow draw",
      entries: [
        { binding: 0, visibility: V | F, buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: JOB_BYTES } },
        entry.buffer(1, "read-only-storage", V), entry.buffer(2, "read-only-storage", V),
      ],
    });
    this.cullGroup = this.bindCull();
    this.drawGroup = this.bindDraw();
  }

  private createIndices(triangles: number): GPUBuffer {
    this.capacity = triangles;
    return this.device.createBuffer({ label: "lamp shadow indices", size: triangles * TRIANGLE_BYTES, usage: GPUBufferUsage.STORAGE });
  }

  private createMaps(pages: number): GPUTexture {
    return this.device.createTexture({
      label: "lamp shadows", size: [LAMP_SHADOW.page, LAMP_SHADOW.page, pages], format: "depth32float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
    });
  }

  /**
   * Growing copies the cached pages into a whole new map beside the old, so a map grows a chunk of layers at a time:
   * live demand drifting by a page never allocates and copies the map again.
   */
  private ensureMaps(frame: Frame, pages: number): void {
    const limit = this.device.limits.maxTextureArrayLayers;
    if (pages > limit) throw new Error(`Lamp shadows need ${pages} atlas pages at selected detail; device limit ${limit}. Detail was not reduced.`);
    if (pages > this.maps.depthOrArrayLayers) {
      const before = this.maps, layers = Math.min(limit, Math.ceil(pages / MAP_GROWTH) * MAP_GROWTH);
      this.maps = this.createMaps(layers);
      if (this.mappedStaticPages) frame.encoder.copyTextureToTexture({ texture: before }, { texture: this.maps }, [LAMP_SHADOW.page, LAMP_SHADOW.page, this.mappedStaticPages]);
      this.retired.push(before);
      this.mapsView = this.maps.createView({ dimension: "2d-array" });
      this.pageViews = Array.from({ length: layers }, (_, layer) =>
        this.maps.createView({ dimension: "2d", baseArrayLayer: layer, arrayLayerCount: 1 }));
    }
    this.mappedStaticPages = this.atlas.pages;
  }

  /** Called after the encoder that copied the cached static pages has been submitted. */
  retire(): void {
    for (const texture of this.retired) texture.destroy();
    this.retired.length = 0;
  }

  private bindCull(): GPUBindGroup {
    return this.device.createBindGroup({
      layout: this.cullLayout,
      entries: [this.world.refs, this.jobs, this.indices, this.args, this.counts].map((buffer, binding) => ({
        binding, resource: binding === 4 ? { buffer, size: 16 } : { buffer },
      })),
    });
  }

  private bindDraw(): GPUBindGroup {
    return this.device.createBindGroup({
      layout: this.drawLayout,
      entries: [
        { binding: 0, resource: { buffer: this.jobs, size: JOB_BYTES } }, { binding: 1, resource: { buffer: this.world.refs } },
        { binding: 2, resource: { buffer: this.indices } },
      ],
    });
  }

  async compile(geometryLayout: GPUBindGroupLayout): Promise<void> {
    const device = this.device;
    const [cull, draw, fill] = await Promise.all(
      [cullModule, drawModule, fillModule].map(module => shaderModule(device, module.name, compose("", [module]))),
    );
    const drawLayout = device.createPipelineLayout({ bindGroupLayouts: [this.drawLayout, geometryLayout] });
    const depthStencil: GPUDepthStencilState = { format: "depth32float", depthWriteEnabled: true, depthCompare: "less", depthBias: 2, depthBiasSlopeScale: 2 };
    const over: GPUDepthStencilState = { format: "depth32float", depthWriteEnabled: true, depthCompare: "always" };
    const primitive: GPUPrimitiveState = { topology: "triangle-list", cullMode: "none" };
    const [cullPipeline, still, blank] = await Promise.all([
      device.createComputePipelineAsync({
        label: "lamp shadow cull", layout: device.createPipelineLayout({ bindGroupLayouts: [this.cullLayout, geometryLayout] }),
        compute: { module: cull!, entryPoint: "main" },
      }),
      device.createRenderPipelineAsync({
        label: "lamp shadow draw", layout: drawLayout, vertex: { module: draw!, entryPoint: "vs" }, primitive, depthStencil,
      }),
      device.createRenderPipelineAsync({
        label: "lamp shadow blank", layout: device.createPipelineLayout({ bindGroupLayouts: [this.drawLayout] }),
        vertex: { module: fill!, entryPoint: "fill" }, primitive, depthStencil: over,
      }),
    ]);
    this.pipelines = { cull: cullPipeline, still, blank };
  }

  /** A lamp's tiles are still to draw (the load veil waits for them). */
  get pending(): boolean { return this.slots.some(slot => !this.ready(slot)); }

  /**
 * Fixed lamps take static tiles of what stands still; a moving lamp's tiles are drawn afresh each frame from the same
 * static casters. No figure, prop or other mover casts into any lamp's map.
   */
  update(
    frame: Frame, geometry: GPUBindGroup, records: Float32Array, candidates: readonly LampCandidate[], view: ShadowView,
    settings: Quality["lampShadows"],
  ): Map<number, number> {
    if (this.boundRefs !== this.world.refs) {
      this.boundRefs = this.world.refs;
      this.cullGroup = this.bindCull();
      this.drawGroup = this.bindDraw();
    }
    this.frame++;
    const shadowed = new Map<number, number>();
    const pipelines = this.pipelines;
    if (!pipelines) return shadowed;
    const offered = this.offer(records, candidates);
    // Static faces still to draw: a new lamp's first, then those whose static casters changed or whose lamp moved; as
    // many as LAMP_SHADOW allows a frame, at least one.
    const version = this.world.staticVersion;
    const jobs: Job[] = [];
    const due = [...offered.values()].sort((a, b) => Number(this.ready(a)) - Number(this.ready(b)) || a.index - b.index);
    let casters: Float32Array | undefined;
    let staticRoom = 0;
    schedule: for (const slot of due) for (let face = 0; face < slot.tiles.length && jobs.length < LAMP_SHADOW.staticPerFrame; face++) {
      const tile = slot.tiles[face];
      if (!tile || (slot.drawn[face] === version && !slot.stale[face])) continue;
      const room = this.room(slot, face, casters ??= this.staticCasters());
      if (jobs.length && staticRoom + room > LAMP_SHADOW.staticTriangles) break schedule;
      staticRoom += room;
      jobs.push({ slot, face, tile, room });
      slot.drawn[face] = version;
      slot.stale[face] = false;
    }
    const staticFaces = jobs.length;
    const moving = this.movingTiles(view, settings, jobs);
    this.ensureMaps(frame, this.atlas.pages + Math.ceil((jobs.length - staticFaces) * settings.size ** 2 / LAMP_SHADOW.page ** 2));

    const shown: Slot[] = [];
    for (const [index, slot] of offered) {
      if (!this.ready(slot)) continue;
      shown.push(slot);
      shadowed.set(index, slot.index);
    }
    const f32 = new Float32Array(this.lampData), u32 = new Uint32Array(this.lampData);
    let top = 0;
    for (const slot of shown) {
      top = Math.max(top, slot.index + 1);
      // Each face's tile as the lighting pass reads it: page | x / CELL << 8 | y / CELL << 16.
      const faces = slot.lit.map((lit, face) => {
        const tile = lit ? moving.get(slot)?.[face] ?? slot.tiles[face] : null;
        return tile ? tile.page | ((tile.x / LAMP_SHADOW.cell) << 8) | ((tile.y / LAMP_SHADOW.cell) << 16)
          | (Math.log2(tile.size / LAMP_SHADOW.cell) << 24) : NO_TILE;
      });
      while (faces.length < 6) faces.push(NO_TILE);
      const o = (SHADOW_LIGHTS_AT + slot.index * LIGHT_BYTES) / 4;
      f32.set([...slot.origin, slot.cube ? 1 : 0], o);
      u32.set([...faces, 0, 0], o + 4);
      f32.set([slot.texel, 0, 0, 0], o + 12);
      f32.set([slot.record[8]!, slot.record[9]!, slot.record[10]!, slot.record[7]!], o + 16);
    }
    this.stats.lamps = shown.length;
    this.stats.staticFaces = staticFaces;
    this.stats.movingFaces = jobs.length - staticFaces;
    const queue = this.device.queue;
    if (top) queue.writeBuffer(this.data, SHADOW_LIGHTS_AT, this.lampData, SHADOW_LIGHTS_AT, top * LIGHT_BYTES);
    const refCount = this.world.refCount;
    if (!jobs.length || !refCount) return shadowed;

    // Reuse bounded scratch storage across complete draw batches, never truncate geometry to fit a binding.
    const limit = Math.floor(Math.min(this.device.limits.maxStorageBufferBindingSize, this.device.limits.maxBufferSize) / TRIANGLE_BYTES);
    const starts = this.starts, ranges = this.batchRanges, counts = this.countData;
    let room = 0, peak = 0, batches = 0;
    ranges[0] = 0;
    for (let j = 0; j < jobs.length; j++) {
      const required = jobs[j]!.room;
      if (required > limit) throw new Error(`One lamp-shadow face needs ${required * TRIANGLE_BYTES} scratch bytes; device limit ${limit * TRIANGLE_BYTES}. Detail was not reduced.`);
      if (room + required > limit) {
        counts.set([refCount, j - ranges[batches]!, ranges[batches]!, 0], batches * (JOB_BYTES / 4));
        ranges[++batches] = j;
        peak = Math.max(peak, room); room = 0;
      }
      starts[j] = room; room += required;
    }
    counts.set([refCount, jobs.length - ranges[batches]!, ranges[batches]!, 0], batches * (JOB_BYTES / 4));
    ranges[++batches] = jobs.length;
    peak = Math.max(peak, room);
    if (peak > this.capacity) {
      this.indices.destroy();
      this.indices = this.createIndices(Math.min(limit, Math.ceil(Math.max(peak, this.capacity * 1.5) / 4096) * 4096));
      this.cullGroup = this.bindCull();
      this.drawGroup = this.bindDraw();
    }
    const jobFloats = new Float32Array(this.jobData), jobWords = new Uint32Array(this.jobData);
    jobs.forEach((job, j) => {
      const o = (j * JOB_BYTES) / 4;
      const start = starts[j]!;
      jobFloats.set(job.slot.matrices[job.face]!, o);
      jobFloats.set(job.slot.planes[job.face]!, o + 16);
      jobFloats.set([...job.slot.origin, job.slot.reach], o + 40);
      jobWords.set([start, job.room, 0, 0], o + 44);
      this.argsData.set([0, 1, 3 * start, 0, 0], j * JOB_ARGS);
    });
    queue.writeBuffer(this.jobs, 0, this.jobData, 0, jobs.length * JOB_BYTES);
    queue.writeBuffer(this.args, 0, this.argsData, 0, jobs.length * JOB_ARGS);
    queue.writeBuffer(this.counts, 0, counts, 0, batches * (JOB_BYTES / 4));
    const first = this.firstJob, last = this.lastJob, next = this.nextJob;
    for (let batch = 0; batch < batches; batch++) {
      const from = ranges[batch]!, until = ranges[batch + 1]!;
      frame.compute("lamp shadow cull", pass => {
        pass.setPipeline(pipelines.cull);
        pass.setBindGroup(0, this.cullGroup, [batch * JOB_BYTES]);
        pass.setBindGroup(1, geometry);
        pass.dispatchWorkgroups(Math.ceil(refCount / 64), until - from);
      });
      first.fill(-1);
      for (let j = from; j < until; j++) {
        const page = jobs[j]!.tile.page;
        if (first[page] === -1) first[page] = j;
        else next[last[page]!] = j;
        last[page] = j; next[j] = -1;
      }
      // One render pass per page, not per face: retain detail without repeated attachment transitions.
      for (let page = 0; page < this.pageViews.length; page++) {
        if (first[page] === -1) continue;
        frame.render("lamp shadows", {
          colorAttachments: [],
          depthStencilAttachment: { view: this.pageViews[page]!, depthLoadOp: "load", depthStoreOp: "store" },
        }, pass => {
          for (let j = first[page]!; j >= 0; j = next[j]!) {
            const job = jobs[j]!, { tile } = job, size = tile.size;
            pass.setViewport(tile.x, tile.y, size, size, 0, 1);
            pass.setScissorRect(tile.x, tile.y, size, size);
            pass.setBindGroup(0, this.drawGroup, [j * JOB_BYTES]);
            pass.setPipeline(pipelines.blank);
            pass.draw(3);
            if (!job.room) continue;
            pass.setBindGroup(1, geometry);
            pass.setPipeline(pipelines.still);
            pass.drawIndirect(this.args, j * JOB_ARGS * 4);
          }
        });
      }
    }
    return shadowed;
  }

  /** Whether every face of a lamp has been drawn: until then it casts no shadow. */
  private ready(slot: Slot): boolean {
    return slot.tiles.every((tile, face) => !tile || slot.drawn[face]! >= 0);
  }

  /**
 * The slots of this frame's illuminating lamps by their index in the records: a lamp offered for the first time takes a
 * slot and its tiles, one that moved is fitted where it is now (its faces drawn again), and one no longer offered
 * gives them back.
   */
  private offer(records: Float32Array, candidates: readonly LampCandidate[]): Map<number, Slot> {
    // Cache residency follows stable source identity, never the camera's nearest-light ordering.
    for (const candidate of candidates) {
      if (!shadowLight(records, candidate.index * LOCAL_LIGHT_FLOATS)) continue;
      const slot = this.slots.find(s => s.key === candidate.key && s.light === candidate.light);
      if (slot) slot.offered = this.frame;
    }
    for (let i = this.slots.length - 1; i >= 0; i--) {
      const slot = this.slots[i]!;
      if (slot.offered === this.frame) continue;
      this.slots.splice(i, 1);
      for (const tile of slot.tiles) if (tile) this.atlas.give(tile);
      this.freeIndices.push(slot.index);
    }
    const offered = new Map<number, Slot>();
    for (const candidate of candidates) {
      const o = candidate.index * LOCAL_LIGHT_FLOATS;
      if (!shadowLight(records, o)) continue;
      let slot = this.slots.find(s => s.key === candidate.key && s.light === candidate.light);
      if (slot && (candidate.moving !== (slot.kind === "moving") || (originMoved(slot, records, o) && this.litFaces(records, o).length !== slot.lit.length))) {
        this.slots.splice(this.slots.indexOf(slot), 1);
        for (const tile of slot.tiles) if (tile) this.atlas.give(tile);
        this.freeIndices.push(slot.index);
        slot = undefined;
      }
      if (slot && originMoved(slot, records, o)) this.place(slot, records, o);
      slot ??= this.allocate(records, o, candidate);
      if (!slot) continue;
      for (let k = 0; k < 16; k++) slot.record[k] = records[o + k]!;
      slot.offered = this.frame;
      offered.set(candidate.index, slot);
    }
    return offered;
  }

  /**
   * A moving lamp's faces in view take tiles of the live pages, drawn afresh each frame with the static casters. A face
   * no static caster reaches takes none: its light falls unshadowed, as its blank tile would leave it (space, where
   * everything placed is dynamic, draws no lamp shadow at all).
   */
  private movingTiles(view: ShadowView, settings: Quality["lampShadows"], jobs: Job[]): Map<Slot, (Tile | undefined)[]> {
    const asking = this.asking;
    asking.length = 0;
    const size = settings.size;
    for (const slot of this.slots) {
      if (slot.kind !== "moving" || !sphereSeen(slot.origin, slot.reach, view.planes)) continue;
      for (const face of slot.faces) {
        face.tile.size = size;
        asking.push(face);
      }
    }
    const tiles = new Map<Slot, (Tile | undefined)[]>(), casters = this.staticCasters();
    const pageCells = (LAMP_SHADOW.page / LAMP_SHADOW.cell) ** 2;
    let cursor = 0;
    for (const face of asking) {
      const { slot, tile } = face, room = this.room(slot, face.face, casters);
      if (!room) continue;
      const cells = (tile.size / LAMP_SHADOW.cell) ** 2;
      const page = Math.floor(cursor / pageCells), address = (cursor % pageCells) / cells;
      tile.page = this.atlas.pages + page;
      tile.x = mortonAxis(address) * tile.size; tile.y = mortonAxis(address >> 1) * tile.size;
      cursor += cells;
      let faces = tiles.get(slot);
      if (!faces) tiles.set(slot, faces = []);
      faces[face.face] = tile;
      jobs.push({ slot, face: face.face, tile, room });
    }
    return tiles;
  }

  /**
 * Every drawn static caster's bounds (CASTER_FLOATS each): what a lamp's tile holds. Its bounding sphere is its
 * mesh's bounds'.
   */
  private staticCasters(): Float32Array {
    if (this.staticVersion === this.world.staticVersion) return this.staticBounds;
    this.staticVersion = this.world.staticVersion;
    const casters: number[] = [];
    for (const instance of this.world.placed) {
      if (!instance || !isDrawn(instance) || instance.dynamic || !instance.castsShadow) continue;
      const { mesh, world: m } = instance;
      if (mesh.source.occludes === false || mesh.paint.family === "glass") continue;
      const { boundsMin: lo, boundsMax: hi } = mesh;
      const center = mat4.transformPoint(m, [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2]);
      const scale = Math.max(Math.hypot(m[0]!, m[1]!, m[2]!), Math.hypot(m[4]!, m[5]!, m[6]!), Math.hypot(m[8]!, m[9]!, m[10]!));
      casters.push(center[0], center[1], center[2], (Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2) * scale, mesh.triangleCount);
    }
    return this.staticBounds = new Float32Array(casters);
  }

  /**
 * The room a face's job takes in the indices: the triangles of those of `casters` (CASTER_FLOATS each) whose
 * bounding sphere, widened by ROOM_WIDEN to hold each of their clusters' (which the cull tests), can reach it.
   */
  private room(slot: Slot, face: number, casters: Float32Array): number {
    let triangles = 0;
    for (let i = 0; i < casters.length; i += CASTER_FLOATS) if (this.reaches(slot, face, casters, i, ROOM_WIDEN)) triangles += casters[i + 4]!;
    return triangles;
  }

  /** Whether the caster at `at` in `casters` (x, y, z, radius, its radius times `widen`) lies within the lamp's reach and its face's frustum. */
  private reaches(slot: Slot, face: number, casters: Float32Array, at: number, widen = 1): boolean {
    const x = casters[at]!, y = casters[at + 1]!, z = casters[at + 2]!, r = casters[at + 3]! * widen;
    const dx = x - slot.origin[0], dy = y - slot.origin[1], dz = z - slot.origin[2];
    if (dx * dx + dy * dy + dz * dz > (slot.reach + r) ** 2) return false;
    const planes = slot.planes[face]!;
    for (let p = 0; p < 6; p++) if (planes[p * 4]! * x + planes[p * 4 + 1]! * y + planes[p * 4 + 2]! * z + planes[p * 4 + 3]! < -r) return false;
    return true;
  }

  /** Stable projection topology as a lamp turns: a narrow cone or a full cube; influence rejects unlit caster faces. */
  private litFaces(records: Float32Array, o: number): boolean[] {
    const nx = records[o + 12]!, ny = records[o + 13]!, nz = records[o + 14]!, cone = records[o + 15]!;
    const half = cone > -1.5 ? Math.acos(Math.min(1, cone)) + (6 * Math.PI) / 180 : Math.PI;
    const segment = records[o + 8]! !== 0 || records[o + 9]! !== 0 || records[o + 10]! !== 0;
    return !segment && nx * nx + ny * ny + nz * nz > 0.5 && half <= 70 * Math.PI / 180 ? [true] : FACES.map(() => true);
  }

  /** A fixed lamp reserves its authored detail; moving emitters need only live tiles. */
  private allocate(records: Float32Array, o: number, candidate: LampCandidate): Slot {
    const index = this.freeIndices.pop();
    if (index === undefined) throw new Error(`Lamp shadows exceed ${LAMP_SHADOW.lights} metadata slots. Coverage was not removed.`);
    const lit = this.litFaces(records, o), { tan } = this.views(records, o, LAMP_SHADOW.largest);
    const size = tileSize(tan, records[o + 3]!), tiles: (Tile | null)[] = [];
    try {
      for (const lights of lit) tiles.push(lights && !candidate.moving ? this.atlas.take(size) : null);
    } catch (error) {
      for (const tile of tiles) if (tile) this.atlas.give(tile);
      this.freeIndices.push(index);
      throw error;
    }
    const slot: Slot = {
      index, key: candidate.key, light: candidate.light, kind: candidate.moving ? "moving" : "fixed", record: new Float32Array(16), faces: [],
      cube: false, origin: [0, 0, 0], reach: 0, size, lit, tiles,
      drawn: [], stale: [], matrices: [], planes: [], texel: 0, offered: this.frame,
    };
    this.place(slot, records, o);
    this.slots.push(slot);
    return slot;
  }

  /**
 * Fits a slot's faces to its lamp where it is now (uploading the matrices the lighting pass reads): its faces to draw
 * again.
   */
  private place(slot: Slot, records: Float32Array, o: number): void {
    const views = this.views(records, o, slot.size), faces = views.faces.length;
    for (let k = 0; k < 16; k++) slot.record[k] = records[o + k]!;
    slot.cube = views.cube;
    for (let k = 0; k < 3; k++) slot.origin[k] = records[o + k]! + records[o + 12 + k]! * 0.02;
    slot.reach = records[o + 3]! + Math.hypot(records[o + 8]!, records[o + 9]!, records[o + 10]!);
    if (slot.matrices.length !== faces) {
      slot.matrices = Array.from({ length: faces }, () => mat4.create());
      slot.planes = Array.from({ length: faces }, () => new Float32Array(24));
      slot.drawn = Array.from({ length: faces }, (_, face) => slot.drawn[face] ?? -1);
      slot.stale = Array.from({ length: faces }, () => true);
    }
    slot.faces.length = faces;
    for (let face = 0; face < faces; face++) {
      const { look, up } = views.faces[face]!;
      faceMatrix(slot.origin, look, up, views.tan, slot.matrices[face]!);
      facePlanes(slot.origin, look, up, views.tan, slot.planes[face]!);
      slot.stale[face] = true;
      if (!slot.faces[face]) slot.faces[face] = { slot, face, tile: { page: 0, x: 0, y: 0, size: LAMP_SHADOW.cell } };
    }
    slot.texel = 2 * views.tan;
    this.writeMatrices(slot);
  }

  /** Uploads a slot's face matrices to its place in the lighting pass's `LampShadows`. */
  private writeMatrices(slot: Slot): void {
    const at = MATRICES + slot.index * 6 * 64;
    const matrices = new Float32Array(this.lampData, at, slot.matrices.length * 16);
    slot.matrices.forEach((matrix, face) => matrices.set(matrix, face * 16));
    this.device.queue.writeBuffer(this.data, at, matrices);
  }

  /** A lamp's faces at tiles `size` a side: a spot along its normal over its cone, or a cube; and their half-width's tangent. */
  private views(records: Float32Array, o: number, size: number): { cube: boolean; faces: readonly { look: Vec3; up: Vec3 }[]; tan: number } {
    const nx = records[o + 12]!, ny = records[o + 13]!, nz = records[o + 14]!, cone = records[o + 15]!;
    const facing = Math.hypot(nx, ny, nz) > 0.5;
    const half = facing && cone > -1.5 ? Math.acos(Math.min(1, cone)) + (6 * Math.PI) / 180 : Math.PI;
    const segment = records[o + 8]! !== 0 || records[o + 9]! !== 0 || records[o + 10]! !== 0;
    if (!segment && half <= (70 * Math.PI) / 180) return { cube: false, faces: [{ look: [nx, ny, nz], up: Math.abs(ny) > 0.9 ? [0, 0, 1] : [0, 1, 0] }], tan: Math.tan(half) };
    return { cube: true, faces: FACES, tan: 1 + (2 * GUARD) / size };
  }
}

/** A lamp's tiles' size (texels a side) for its faces' half-width tangent `tan` and its `reach`: TEXEL at half its reach. */
function tileSize(tan: number, reach: number): number {
  const wanted = (2 * tan * reach) / 2 / TEXEL;
  return Math.min(LAMP_SHADOW.largest, Math.max(LAMP_SHADOW.smallest, 2 ** Math.round(Math.log2(wanted))));
}

/**
 * A face's view and projection: from `origin` along `look`, a square frustum `tan` wide each way; ordinary depth,
 * 1 − NEAR / distance (reversed infinite perspective flipped, as the sun's maps flip theirs), so the comparison
 * sampler the sun's maps use reads it too.
 */
const FLIP = (() => { const m = mat4.create(); m[10] = -1; m[14] = 1; return m; })();
const scratchView = mat4.create(), scratchProjection = mat4.create(), scratchTarget: Vec3 = [0, 0, 0];
function faceMatrix(origin: Vec3, look: Vec3, up: Vec3, tan: number, out: Mat4): Mat4 {
  for (let k = 0; k < 3; k++) scratchTarget[k] = origin[k]! + look[k]!;
  mat4.lookAt(scratchView, origin, scratchTarget, up);
  mat4.perspective(scratchProjection, 2 * Math.atan(tan), 1, NEAR);
  return mat4.multiply(out, FLIP, mat4.multiply(scratchProjection, scratchProjection, scratchView));
}

/** A face's frustum planes (inside positive): its four sides and its near plane (twice: the lamp's reach bounds it), into `out`. */
function facePlanes(origin: Vec3, look: Vec3, up: Vec3, tan: number, out: Float32Array): Float32Array {
  const fl = Math.hypot(look[0], look[1], look[2]), fx = look[0] / fl, fy = look[1] / fl, fz = look[2] / fl;
  let rx = fy * up[2] - fz * up[1], ry = fz * up[0] - fx * up[2], rz = fx * up[1] - fy * up[0];
  const rl = Math.hypot(rx, ry, rz);
  rx /= rl; ry /= rl; rz /= rl;
  const tx = ry * fz - rz * fy, ty = rz * fx - rx * fz, tz = rx * fy - ry * fx;
  for (let p = 0; p < 6; p++) {
    const sx = p === 0 ? -rx : p === 1 ? rx : p === 2 ? -tx : p === 3 ? tx : 0;
    const sy = p === 0 ? -ry : p === 1 ? ry : p === 2 ? -ty : p === 3 ? ty : 0;
    const sz = p === 0 ? -rz : p === 1 ? rz : p === 2 ? -tz : p === 3 ? tz : 0;
    const along = p < 4 ? tan : 1;
    let x = fx * along + sx, y = fy * along + sy, z = fz * along + sz;
    const l = Math.hypot(x, y, z);
    x /= l; y /= l; z /= l;
    out[p * 4] = x; out[p * 4 + 1] = y; out[p * 4 + 2] = z;
    out[p * 4 + 3] = -(x * origin[0] + y * origin[1] + z * origin[2]) - (p >= 4 ? NEAR : 0);
  }
  return out;
}

/** Moving or turning a lamp invalidates its cached projection; colour alone does not. */
function originMoved(slot: Slot, records: Float32Array, o: number): boolean {
  for (let k = 0; k < 16; k++) {
    if (k >= 4 && k <= 6) continue;
    if (slot.record[k] !== records[o + k]) return true;
  }
  return false;
}

function sphereSeen(center: Vec3, radius: number, planes?: Float32Array): boolean {
  if (!planes) return true;
  for (let p = 0; p < 6; p++) if (planes[p * 4]! * center[0] + planes[p * 4 + 1]! * center[1] + planes[p * 4 + 2]! * center[2] + planes[p * 4 + 3]! < -radius) return false;
  return true;
}
