// Local lights: every emitter the generators place (strips, lamp faces, lenses, screens,
// the Heart) carries lights fitted to it in its pack (build/core/lights.ts). Each is a segment swept by a radius (a
// point when the segment is empty) facing its mounting's open side, optionally inside a cone, and fenced by the room it
// hangs in so no light passes through a wall into the next. Placed instances bring their lights: moved with the
// instance, dimmed with its tint (a lamp's breath), gone when it hides. A light that moves into another room (a door,
// a carried lamp through a doorway) crossfades its fence: the new room's light fades in, then the old room's fades out.
//
// Each frame compute culls the lights to the camera's frustum and bins them into clusters cut along the camera's
// exponential depth slices (32 × 18 tiles, 32 slices). Dense clusters fall back to the complete light table rather
// than dropping contributions. The probe trace reads a world grid of the scene's lights (those of instances that
// never move), so lamps bounce; the lights of what moves (people, weapons, ships) light the frame directly and never
// bounce, so the settled probes hold no light from where one stood when they traced.
//
// Shading: Lambert irradiance from the segment (Karis's tube light) and GGX specular at the representative point
// nearest the reflected ray, normalised for the widened lobe. Every illuminating emitter shares the local shadow policy:
// a map of static geometry, never a figure's shadow. Each pixel
// visits its cluster's lights in list order (`localLighting`), in compute and fragment stages alike.
//
// Emission is not counted twice: the probes' trace sees emissive surfaces dark, never glowing. Each
// emitter's light reaches the room once, directly through here, and bounces through the trace's hit shading.
import { coatModule } from "./coat";
import type { Frame } from "./frame";
import { LampShadows, lampShadowModule, type LampCandidate } from "./lamp-shadows";
import { CLUSTER_WORDS, CLUSTERS, lightClusterModule } from "./light-clusters";
import { cullModule } from "./light-cull";
import { GRID_DIMS, GRID_HEADER, GRID_RECORDS, GRID_WORDS } from "./light-grid";
import { lampRecord } from "./lamp-record";
import { LOCAL_LIGHT_FLOATS, localLightModule, MAX_LIGHTS } from "./light-local";
import type { Vec3 } from "./math";
import type { Quality } from "./quality";
import type { ShadowView } from "./shadow-data";
import { compose, shaderModule, wgsl } from "./shader";
import { viewModule } from "./wgsl";
import { isDrawn, type GpuWorld, type Instance } from "./world";
import { linearColor } from "../shared/look";

const CLUSTER_COUNT = CLUSTERS[0] * CLUSTERS[1] * CLUSTERS[2];
/** How often the order and the grid follow lights that moved; one shown or hidden rebuilds them at once. */
const GRID_REFRESH_MS = 250;

/** A light fades out over this distance (m) past the room it hangs in, whose box it may overhang by ROOM_OVERHANG. */
const ROOM_FADE = 0.6;
const ROOM_OVERHANG = 0.15;
/** How far outside a room's box an emitter may sit (a door's strip on its wall) and still belong to it. */
const ROOM_CATCH = 0.6;
/**
 * How long (s) each half of a moving light's crossing takes: the room it moved into fading in, then the one it left
 * fading out, so its light steps in neither.
 */
const CROSSING_FADE = 0.3;
/** Half the side of the fence of a light in no room (m): a box past anywhere it reaches. */
const OPEN = 1e5;
/**
 * Frames a light counts as changing after its record last changed (it moved, its tint or share changed, or crossed
 * between rooms): the pixels it lights keep no still-view hold, so a held edge never lags a lamp that slides or dims.
 * Its uploaded record says so by a negative boxMax.w.
 */
export const CHANGING_FRAMES = 4;

/** A room or link the lights are fenced by (the probe volume's boxes). */
interface LightRegion { min: readonly [number, number, number]; max: readonly [number, number, number] }

/** What the consumers bind: the light records, the camera's clusters and the world grid. */
interface LightBuffers { lights: GPUBuffer; clusters: GPUBuffer; grid: GPUBuffer }

/**
 * The lighting pass's local light: every light of the pixel's cluster, diffuse and specular, each shadowed lamp
 * (lamp-shadows.ts) through its shadow map of static geometry; nothing else darkens a lamp's light, so no figure or
 * prop shadows it. A lacquered pixel (\`coat\`, coat.ts) takes each light's glint off its coat, over the
 * light that passes it. Reads the consumer's \`localLights\`, \`lightClusters\`, \`lampShadowMaps\`, \`lampShadows\`,
 * \`shadowCompare\` and \`view\`.
 */
export const localLightingModule = wgsl("local lighting", /* wgsl */ `
/**
 * The light the lights that are changing (CHANGING_FRAMES) gave this pixel in \`localLighting\`, and the room images'
 * while they change (lighting.ts), in luma.
 */
var<private> changingLight: f32;

/** The local lights at P, in this pixel's cluster-list order, without cross-invocation operations. */
fn localLighting(pixel: vec2i, P: vec3f, N: vec3f, V: vec3f, diffuseColor: vec3f, roughness: f32, f0: vec3f, coat: Coat, jitter: f32) -> vec3f {
  let uv = (vec2f(pixel) + 0.5) * view.size.zw;
  var distance = length(P - view.eye.xyz);
  if (view.eye.w == 0.0) { distance = -(view.view * vec4f(P, 1.0)).z; }
  let cluster = lightCluster(uv, distance) * LIGHT_CLUSTER_WORDS;
  let overflow = lightClusters[cluster] == LIGHT_CLUSTER_OVERFLOW;
  let count = select(lightClusters[cluster], lightClusters[LIGHT_CLUSTER_TAIL], overflow);
  var sum = vec3f(0.0);
  for (var taken = 0u; taken < count; taken++) {
    var index = taken;
    if (!overflow) { index = lightClusters[cluster + 1u + taken]; }
    if (lightMisses(localLights[index].position, localLights[index].axis, localLights[index].color.w, P, N)) { continue; }
    let l = localLights[index];
    let nearest = lightNearest(l, P);
    let toPoint = P - nearest;
    let d = length(toPoint);
    let reach = lightReach(l, P, d);
    if (reach <= 0.0) { continue; }
    let diffuse = diffuseColor * (lightPattern(l, toPoint / max(d, 1e-4)) * lightIrradiance(l, P, N));
    var shade = diffuse + lightSpecular(l, P, N, V, roughness, f0);
    if (coat.weight > 0.0) { shade = shade * coat.under + lightSpecular(l, P, N, V, coat.roughness, vec3f(COAT_F0)) * coat.weight; }
    var light = l.color.rgb * reach * shade;
    // boxMax.w: the lamp's shadow slot plus one, 0 without a map; negative while the light is changing.
    let slot = u32(abs(l.boxMax.w));
    if (slot > 0u && any(light > vec3f(1e-4))) { light *= lampShadow(slot - 1u, P, N, jitter); }
    sum += light;
    if (l.boxMax.w < 0.0) { changingLight += dot(light, vec3f(0.2126, 0.7152, 0.0722)); }
  }
  return sum;
}
`, [localLightModule, lightClusterModule, viewModule, lampShadowModule, coatModule]);

interface Cached {
  world: Float32Array;
  tint: Float32Array;
  records: Float32Array;
  /** Each light's untinted brightness, which orders the lights: the brightest are binned first. */
  peaks: Float32Array;
  /** The share of its lights' strength the records hold: 1, or a baked piece's still live as its bake eases in. */
  live: number;
  /** Each light's fences, by its place among the instance's. */
  fences: Fence[];
  /** The instance never moves: its lights are the scene's, in the probes' world grid. */
  scene: boolean;
  /** The frame its records last changed (CHANGING_FRAMES). */
  changed: number;
}

/**
 * The rooms a light is fenced by (indices into the regions, -1 for none): the one it hangs in now (`target`), the one
 * it lights (`room`), the one it lit before it crossed into that (`left`), and the weight each of these two lights by.
 * A light that never crossed lights its room by 1 and the one left by 0. A crossing swaps the two (the new room's
 * weight is 0, or what it kept if the light turns back), raises the room's weight to 1, then lowers the left one's to
 * 0; a light that moves on into a third room meanwhile waits until the left one is out.
 */
interface Fence { target: number; room: number; left: number; roomWeight: number; leftWeight: number }

/**
 * The lights: built with the world (the probe trace binds its buffers before the renderer's layouts exist), compiled
 * once the camera's view layout does.
 */
export class LocalLights {
  readonly buffers: LightBuffers;
  /** Every illuminating lamp's shadow maps (the lighting pass binds `maps` and `uniform`). */
  readonly shadows: LampShadows;
  private readonly visible: GPUBuffer;
  private readonly visibleCount: GPUBuffer;
  private readonly countUniform: GPUBuffer;
  private readonly layout: GPUBindGroupLayout;
  private readonly group: GPUBindGroup;
  private pipelines: { visible: GPUComputePipeline; bin: GPUComputePipeline } | undefined;
  private readonly data = new Float32Array(MAX_LIGHTS * LOCAL_LIGHT_FLOATS);
  private readonly cache = new Map<Instance, Cached>();
  /** The instances with a light crossing between rooms: their fences step every frame until it is done. */
  private readonly crossing = new Set<Cached>();
  private regions: readonly LightRegion[] = [];
  /**
 * The lights, brightest first (a full grid cell drops the dimmest), as each instance's cached records and
 * the light's place in them. Rebuilt with the grid.
   */
  private order: { cached: Cached; k: number }[] = [];
  /** The order as the lamp shadows choose from it: each light's place and what names it from frame to frame. */
  private lamps: LampCandidate[] = [];
  /** The instances shown last frame, in order. */
  private readonly shown: Instance[] = [];
  /**
 * Whether an instance was shown or hidden (or the regions set) since the order and grid were built, which rebuilds
 * them at once; whether a light moved, which rebuilds them at most every GRID_REFRESH_MS; and when they were built.
   */
  private reshown = true;
  private moved = false;
  private builtAt = -Infinity;
  /** Frames updated, and the frame each cached instance's records last changed (CHANGING_FRAMES). */
  private frames = 0;
  private count = 0;
  private readonly counts = new Uint32Array(4);
  /** The grid's header and cells, rebuilt on the CPU when a light moves into other cells or the order changes. */
  private readonly gridWords = new Uint32Array(GRID_RECORDS * 4);
  /**
 * Each ordered light's cells in the grid as last written (from x, y, z, then to x, y, z), and how many lights: a light
 * that moves inside its cells (a crane's trolley lamp) changes only its record, not the 4 MB of cell lists.
   */
  private readonly spans = new Int32Array(MAX_LIGHTS * 6);
  private spanCount = -1;

  constructor(private readonly device: GPUDevice, private readonly world: GpuWorld) {
    const storage = (label: string, size: number, extra = 0) =>
      device.createBuffer({ label, size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | extra });
    this.buffers = {
      lights: storage("local lights", MAX_LIGHTS * LOCAL_LIGHT_FLOATS * 4),
      // Copied out by the dev's readback of the lights each cluster holds.
      clusters: storage("light clusters", (CLUSTER_COUNT * CLUSTER_WORDS + 1) * 4, GPUBufferUsage.COPY_SRC),
      grid: storage("light grid", GRID_RECORDS * 16 + MAX_LIGHTS * LOCAL_LIGHT_FLOATS * 4),
    };
    this.visible = storage("visible lights", MAX_LIGHTS * 4);
    this.visibleCount = storage("visible light count", 16);
    this.countUniform = device.createBuffer({ label: "light count", size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const C = GPUShaderStage.COMPUTE;
    this.layout = device.createBindGroupLayout({
      label: "light cull",
      entries: (["read-only-storage", "storage", "storage", "storage", "uniform"] as const)
        .map((type, binding) => ({ binding, visibility: C, buffer: { type } })),
    });
    this.group = device.createBindGroup({
      layout: this.layout,
      entries: [this.buffers.lights, this.visible, this.visibleCount, this.buffers.clusters, this.countUniform]
        .map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
    this.shadows = new LampShadows(device, world);
  }

  async compile(viewLayout: GPUBindGroupLayout, geometryLayout: GPUBindGroupLayout): Promise<void> {
    const device = this.device;
    const module = await shaderModule(device, "light cull", compose("", [cullModule]));
    const layout = device.createPipelineLayout({ bindGroupLayouts: [viewLayout, this.layout] });
    const [[visible, bin]] = await Promise.all([
      Promise.all(["visibleLights", "bin"].map(entryPoint =>
        device.createComputePipelineAsync({ label: `light ${entryPoint}`, layout, compute: { module, entryPoint } }))),
      this.shadows.compile(geometryLayout),
    ]);
    this.pipelines = { visible: visible!, bin: bin! };
  }

  /** The rooms and links that fence the lights (the probe volume's boxes); a light belongs to the one it hangs in. */
  setRegions(regions: readonly LightRegion[]): void {
    this.regions = regions;
    this.cache.clear();
    this.crossing.clear();
    this.reshown = true;
    this.spanCount = -1;
  }

  /** Lights placed this frame (the bench's and the perf overlay's count). */
  get lightCount(): number { return this.count; }

  /**
 * Gathers the placed instances' lights, steps the fences of those crossing between rooms by `dt` seconds, rebuilds
 * the order and world grid when they changed, shadows illuminating emitters when `lampShadows`, and bins the lights
 * into clusters. Shadow budgets change texel density, not which visible actors cast.
   */
  update(
    frame: Frame, groups: { view: GPUBindGroup; geometry: GPUBindGroup }, view: ShadowView, lampShadows: boolean,
    settings: Quality["lampShadows"], clustered: boolean, dt: number,
  ): void {
    const pipelines = this.pipelines;
    if (!pipelines) return;
    let shown = 0;
    // A baked instance's lights are in the bake (baked.ts): the clustered lights are the rest, what moves, and the share
    // of a piece's lights still live while its bake eases in (world.ts setBaked), so its bake's lamps take over smoothly.
    for (const instance of this.world.lit) {
      const live = instance.baked ? this.world.liveShare(instance) : 1;
      if (!isDrawn(instance) || live === 0) continue;
      this.records(instance, live);
      if (this.shown[shown] !== instance) { this.shown[shown] = instance; this.reshown = true; }
      shown++;
    }
    if (this.shown.length !== shown) { this.shown.length = shown; this.reshown = true; }
    if (this.cache.size > this.world.lit.size) {
      for (const [instance, cached] of this.cache) {
        if (this.world.lit.has(instance)) continue;
        this.cache.delete(instance);
        this.crossing.delete(cached);
      }
    }
    for (const cached of this.crossing) {
      cached.changed = this.frames;
      if (!this.cross(cached, dt / CROSSING_FADE)) this.crossing.delete(cached);
    }
    // A moving lamp (a crane's trolley, a walking machine's) refreshes them a few times a second: the probes that read
    // the grid blend over many frames, and every frame's records carry its true position.
    const now = performance.now();
    const rebuild = this.reshown || (this.moved && now - this.builtAt >= GRID_REFRESH_MS);
    let reordered = false;
    if (rebuild) {
      const order = this.shown.flatMap(instance => {
        const cached = this.cache.get(instance)!;
        return Array.from(cached.peaks, (_, k) => ({ cached, k }));
      }).sort((a, b) => b.cached.peaks[b.k]! - a.cached.peaks[a.k]!).slice(0, MAX_LIGHTS);
      reordered = order.length !== this.order.length || order.some(({ cached, k }, i) => cached !== this.order[i]!.cached || k !== this.order[i]!.k);
      this.order = order;
      // Bake filtering above prevents duplicate lighting; carried and stationary emitters share shadow eligibility.
      this.lamps = order.map(({ cached, k }, index) => ({ index, key: cached, light: k, moving: !cached.scene }));
    }
    const count = this.order.length;
    const data = this.data;
    this.order.forEach(({ cached, k }, i) => {
      for (let f = 0; f < LOCAL_LIGHT_FLOATS; f++) data[i * LOCAL_LIGHT_FLOATS + f] = cached.records[k * LOCAL_LIGHT_FLOATS + f]!;
    });
    this.count = count;
    // Each shadowed lamp's slot rides in its uploaded record (boxMax.w, one more than the slot), never in the cache.
    if (lampShadows) {
      for (const [index, slot] of this.shadows.update(frame, groups.geometry, data, this.lamps, view, settings)) data[index * LOCAL_LIGHT_FLOATS + 23] = slot + 1;
    }
    for (let i = 0; i < count; i++) {
      const at = i * LOCAL_LIGHT_FLOATS + 23;
      if (this.frames - this.order[i]!.cached.changed < CHANGING_FRAMES) data[at] = -(data[at]! + 0.5);
    }
    this.frames++;
    const queue = this.device.queue;
    if (count) {
      queue.writeBuffer(this.buffers.lights, 0, data, 0, count * LOCAL_LIGHT_FLOATS);
      queue.writeBuffer(this.buffers.grid, GRID_RECORDS * 16, data, 0, count * LOCAL_LIGHT_FLOATS);
    }
    if (rebuild) {
      this.reshown = this.moved = false;
      this.builtAt = now;
      this.writeGrid(count, reordered);
    }
    this.counts[0] = count;
    queue.writeBuffer(this.countUniform, 0, this.counts);
    if (clustered) frame.compute("lights", pass => {
      pass.setBindGroup(0, groups.view);
      pass.setBindGroup(1, this.group);
      pass.setPipeline(pipelines.visible);
      pass.dispatchWorkgroups(1);
      pass.setPipeline(pipelines.bin);
      pass.dispatchWorkgroups(CLUSTER_COUNT / 64);
    });
  }

  /**
 * An instance's light records in the world at `live` of their strength, recomputed in place only when it moved, its
 * tint changed or its share moved.
   */
  private records(instance: Instance, live: number): void {
    let cached = this.cache.get(instance);
    const still = cached !== undefined && cached.world.every((v, i) => v === instance.world[i]);
    if (still && cached!.scene === !instance.dynamic && cached!.live === live && cached!.tint.every((v, i) => v === instance.tint[i])) return;
    if (cached) cached.changed = this.frames;
    if (!still) this.moved = true;
    const lights = instance.mesh.source.lights ?? [];
    if (!cached) {
      cached = {
        world: new Float32Array(16), tint: new Float32Array(instance.tint.length), records: new Float32Array(lights.length * LOCAL_LIGHT_FLOATS),
        peaks: new Float32Array(lights.length), live, fences: [], scene: !instance.dynamic, changed: -Infinity,
      };
      this.cache.set(instance, cached);
    }
    if (cached.scene !== !instance.dynamic) this.reshown = true;
    // A static instance that starts to move (`GpuWorld.setDynamic`) moved: its lights are what moves' from now on.
    cached.scene = !instance.dynamic;
    cached.world.set(instance.world);
    cached.tint.set(instance.tint);
    cached.live = live;
    const paint = instance.mesh.paint.color ? linearColor(instance.mesh.paint.color) : [1, 1, 1];
    const { records, peaks, fences } = cached;
    lights.forEach((light, i) => {
      // Its reach stays the full light's, so a share easing out never draws it in.
      peaks[i] = lampRecord(light, instance.world, paint, instance.tint, records, i * LOCAL_LIGHT_FLOATS) * live;
      const o = i * LOCAL_LIGHT_FLOATS;
      for (let k = o + 4; k < o + 7; k++) records[k] = records[k]! * live;
      const target = this.room([records[o]!, records[o + 1]!, records[o + 2]!], [records[o + 12]!, records[o + 13]!, records[o + 14]!]);
      // A light placed for the first time lights its room at once; one that moved into another starts a crossing.
      const fence = fences[i] ??= { target, room: target, left: target, roomWeight: 1, leftWeight: 0 };
      fence.target = target;
      if (target !== fence.room) this.crossing.add(cached);
      this.fence(records, i, fence, !cached.scene);
    });
  }

  /**
 * Steps the crossings of an instance's lights by `step` (a share of CROSSING_FADE): each swaps to the room it now
 * hangs in when it may, raises its room's weight, then lowers the left one's. Returns whether any is still crossing.
   */
  private cross(cached: Cached, step: number): boolean {
    let crossing = false;
    cached.fences.forEach((fence, i) => {
      if (fence.target === fence.room && fence.roomWeight === 1 && fence.leftWeight === 0) return;
      if (fence.target !== fence.room && (fence.target === fence.left || fence.leftWeight === 0)) {
        [fence.room, fence.left, fence.roomWeight, fence.leftWeight] = [fence.target, fence.room, fence.leftWeight, fence.roomWeight];
      }
      if (fence.roomWeight < 1) fence.roomWeight = Math.min(1, fence.roomWeight + step);
      else fence.leftWeight = Math.max(0, fence.leftWeight - step);
      this.fence(cached.records, i, fence, !cached.scene);
      crossing ||= fence.target !== fence.room || fence.roomWeight < 1 || fence.leftWeight > 0;
    });
    return crossing;
  }

  /**
 * Writes light `i`'s fences into its record: its room's box and the one it left, each with its weight; the fade is
 * negative for a light that `moves`, which never drops another from a cluster (light-cull.ts), so where a moving
 * light stands never changes which of the others shade.
   */
  private fence(records: Float32Array, i: number, fence: Fence, moves: boolean): void {
    const o = i * LOCAL_LIGHT_FLOATS + 16;
    const box = (region: number, at: number): void => {
      const room = this.regions[region];
      for (let k = 0; k < 3; k++) {
        records[at + k] = room ? room.min[k]! - ROOM_OVERHANG : -OPEN;
        records[at + 4 + k] = room ? room.max[k]! + ROOM_OVERHANG : OPEN;
      }
    };
    box(fence.room, o);
    records[o + 3] = moves ? -ROOM_FADE : ROOM_FADE;
    records[o + 7] = 0;
    box(fence.left, o + 8);
    records[o + 11] = fence.leftWeight;
    records[o + 15] = fence.roomWeight;
  }

  /**
 * The room or link a light at `position` hangs in (its index in the regions, -1 for none): the box it is in, or
 * beside; the one it faces into on a shared wall.
   */
  private room(position: Vec3, normal: Vec3): number {
    let best = -1, bestScore = -Infinity;
    this.regions.forEach((region, index) => {
      const outside = Math.hypot(...[0, 1, 2].map(k => Math.max(region.min[k]! - position[k]!, position[k]! - region.max[k]!, 0)));
      if (outside > ROOM_CATCH) return;
      const toward = [0, 1, 2].map(k => (region.min[k]! + region.max[k]!) / 2 - position[k]!);
      const score = -outside * 10 + (normal[0] * toward[0]! + normal[1] * toward[1]! + normal[2] * toward[2]!) / (Math.hypot(...toward) || 1);
      if (score > bestScore) { bestScore = score; best = index; }
    });
    return best;
  }

  /** The world grid over the regions: each cell lists the brightest scene lights whose reach and room overlap it. */
  private writeGrid(count: number, reordered: boolean): void {
    const words = this.gridWords;
    const floats = new Float32Array(words.buffer);
    const cells = GRID_HEADER * 4;
    if (!this.regions.length || !count) {
      words.fill(0);
      this.spanCount = -1;
      this.device.queue.writeBuffer(this.buffers.grid, 0, words, 0, cells);
      return;
    }
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const region of this.regions) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, region.min[k]!); hi[k] = Math.max(hi[k]!, region.max[k]!); }
    const size = Math.max(2, ...[0, 1, 2].map(k => (hi[k]! - lo[k]!) / GRID_DIMS[k]!));
    const dims = [0, 1, 2].map(k => Math.min(GRID_DIMS[k]!, Math.ceil((hi[k]! - lo[k]!) / size)));
    const d = this.data, spans = this.spans;
    let changed = reordered || count !== this.spanCount;
    for (let i = 0; i < count; i++) {
      const o = i * LOCAL_LIGHT_FLOATS;
      const reach = d[o + 3]! + Math.hypot(d[o + 8]!, d[o + 9]!, d[o + 10]!);
      // What moves never bounces: its light takes no cells (an empty span).
      const scene = this.order[i]!.cached.scene;
      for (let k = 0; k < 3; k++) {
        const from = scene ? Math.max(0, Math.floor((Math.max(d[o + k]! - reach, d[o + 16 + k]! - d[o + 19]!) - lo[k]!) / size)) : 0;
        const to = scene ? Math.min(dims[k]! - 1, Math.floor((Math.min(d[o + k]! + reach, d[o + 20 + k]! + d[o + 19]!) - lo[k]!) / size)) : -1;
        if (spans[i * 6 + k] !== from || spans[i * 6 + 3 + k] !== to) {
          spans[i * 6 + k] = from;
          spans[i * 6 + 3 + k] = to;
          changed = true;
        }
      }
    }
    this.spanCount = count;
    if (!changed) return;
    words.fill(0);
    floats.set([lo[0]!, lo[1]!, lo[2]!, size]);
    words.set(dims, 4);
    // The records are brightest first, so a full cell drops the dimmest.
    for (let i = 0; i < count; i++) {
      const s = i * 6;
      for (let z = spans[s + 2]!; z <= spans[s + 5]!; z++) for (let y = spans[s + 1]!; y <= spans[s + 4]!; y++) for (let x = spans[s]!; x <= spans[s + 3]!; x++) {
        const cell = cells + (x + dims[0]! * (y + dims[1]! * z)) * GRID_WORDS;
        if (words[cell]! < GRID_WORDS - 1) { words[cell + 1 + words[cell]!] = i; words[cell] = words[cell]! + 1; }
      }
    }
    this.device.queue.writeBuffer(this.buffers.grid, 0, words, 0, cells + dims[0]! * dims[1]! * dims[2]! * GRID_WORDS);
  }
}
