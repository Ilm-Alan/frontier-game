import { random } from "../shared/random";

import type { Bake } from "./bake-format";
import type { Frame } from "./frame";
import { lightFieldModule, type LightFieldMap } from "./light-field";
import type { Vec3 } from "./math";
import { skyLightModule } from "./sky-map";
import { ROOM_PLACE_FLOATS, roomPlaces, roomsNear } from "./room-map";
import { skyHarmonicsModule, spaceLightModule } from "./space-light";
import { lightModule } from "./wgsl";
import { compose, shaderModule, wgsl } from "./shader";
import type { GpuWorld } from "./world";
import { BATCH_STRIDE, DISTANCE, GI_BYTES, IRRADIANCE, RAYS_PER_PROBE, ROOM_MAPS_MOST, ROW, giCommonModule } from "./gi-common";
import { giTraceModule } from "./gi-trace";
import { giUpdateModule } from "./gi-update";
import { spaceBakeModule } from "./space-bake";
import type { Mat4 } from "./math";

const SETTLE = { warm: 4, mean: 40 } as const;
/** A re-settle after the sun turned: one sweep replaces the old light, then a running mean as above. */
const RESETTLE = { warm: 1, mean: 31 } as const;
/**
 * Probe updates a frame: behind the load veil, enough for several sweeps of the station a frame; a re-settle in play
 * (the sun turned), about what a 2 ms frame's share allows.
 */
const LOAD_BUDGET = 65536;
const RESETTLE_BUDGET = 4096;
/** Batches (one trace and one update dispatch each, with their own uniform) a frame at most. */
const MAX_BATCHES = 16;
/**
 * Frames a placed grid waits before it traces: the local lights' world grid and the static sun map follow the new
 * scene on the first frame.
 */
const PLACE_DELAY = 2;
/** How much of a probe's buried score each mean sweep replaces (warm sweeps replace all of it). */
const CLASSIFY_RATE = 0.1;
/** The sun turning this far (degrees) from what the probes settled under re-settles them all. */
const SUN_TURN_DEGREES = 2;

/** A box the probes are laid over: a room or a link. */
export interface ProbeBox { min: [number, number, number]; max: [number, number, number] }

/** The volume as the lighting pass reads it (group 3). */
function giSample(prototype: boolean) { return wgsl("gi sample", /* wgsl */ `
@group(3) @binding(0) var<uniform> gi: Gi;
@group(3) @binding(1) var giMaps: texture_2d_array<f32>;
@group(3) @binding(3) var giSampler: sampler;
// Each grid point's probe (its slot in the atlases, GI_NONE for none), four to a vec4; then each probe's record from
// gi.atlas.y on, its floats' bits: xyz its offset from its grid point (m), w its buried score (1 or more: switched off).
// A traced grid appends its slot-ordered grid-point indices after those records, four to a vec4.
@group(3) @binding(4) var<storage, read> giProbes: array<vec4u>;
// The light field (light-field.ts): what every reader of the probes shades a surface under.
@group(3) @binding(7) var lightField: texture_2d_array<f32>;

fn giSlot(index: u32) -> u32 { return giProbes[index >> 2u][index & 3u]; }
fn giRecord(slot: u32) -> vec4f { return bitcast<vec4f>(giProbes[gi.atlas.y + slot]); }
fn giIsActive(index: u32) -> bool {
  let slot = giSlot(index);
  return slot != GI_NONE && giRecord(slot).w < 1.0;
}

/** Direction \`d\` on a probe's octahedral map, 0–1 across its interior. */
fn giOct(d: vec3f) -> vec2f { return giOctEncode(d) * 0.5 + 0.5; }

/** A probe's texel coordinate (inside its one-texel border) at \`oct\` (giOct), normalised to the atlas. */
fn giUv(slot: u32, oct: vec2f, interior: u32, atlas: vec2f) -> vec2f {
  return (vec2f(giBlock(slot, interior)) + 1.0 + oct * f32(interior)) / atlas;
}

/** Where the probes are read for a surface: off it along its normal and toward the eye, so it does not see itself. */
fn giBiased(P: vec3f, N: vec3f, V: vec3f) -> vec3f { return P + (N * 0.2 + V * 0.8) * gi.params.z; }

/**
 * Corner \`i\` (0–7) of the probe cell about \`biased\` (a surface at P facing N): its probe's slot, and its weight (0 for
 * an inactive probe) by trilinear distance, facing and Chebyshev visibility from its hit-distance moments.
 */
struct GiCorner { slot: u32, weight: f32 }
fn giCorner(i: u32, biased: vec3f, P: vec3f, N: vec3f) -> GiCorner {
  let g = (biased - gi.origin.xyz) / gi.origin.w;
  let offset = vec3i(vec3u(i & 1u, (i >> 1u) & 1u, (i >> 2u) & 1u));
  let c = vec3u(clamp(vec3i(floor(g)) + offset, vec3i(0), vec3i(gi.counts.xyz) - 1));
  let slot = giSlot(giIndex(c));
  if (slot == GI_NONE) { return GiCorner(0u, 0.0); }
  let data = giRecord(slot);
  if (data.w >= 1.0) { return GiCorner(0u, 0.0); }
  let probe = giPosition(c) + data.xyz;
  let trilinear = mix(1.0 - fract(g), fract(g), vec3f(offset));
  // Smooth backface: probes behind the surface count less.
  let facing = (dot(normalize(probe - P), N) + 1.0) * 0.5;
  var w = facing * facing + 0.2;
  // Chebyshev visibility from the probe's hit-distance moments.
  let toPoint = biased - probe;
  let d = max(length(toPoint), 1e-4);
  let distanceAtlas = vec2f(textureDimensions(giMaps));
  let moments = textureSampleLevel(giMaps, giSampler, giUv(slot, giOct(toPoint / d), ${DISTANCE}u, distanceAtlas), 1, 0.0).rg;
  if (d > moments.x) {
    let variance = abs(moments.y - moments.x * moments.x);
    let delta = d - moments.x;
    let chebyshev = variance / (variance + delta * delta);
    w *= max(chebyshev * chebyshev * chebyshev, 0.0);
  }
  w = max(w, 1e-6);
  if (w < 0.2) { w *= w * w / 0.04; }
  return GiCorner(slot, w * trilinear.x * trilinear.y * trilinear.z);
}

/** A probe's irradiance at \`oct\` (giOct of a direction), in the perceptual space the corners blend in. */
fn giProbeLight(slot: u32, oct: vec2f) -> vec3f {
  let irradiance = textureSampleLevel(giMaps, giSampler, giUv(slot, oct, ${IRRADIANCE}u, vec2f(textureDimensions(giMaps))), 0, 0.0).rgb;
  return sqrt(max(irradiance, vec3f(0.0)));
}

/**
 * How far a surface's probe point (giBiased) lies outside the volume, as the share of the sky's light it takes instead:
 * 0 inside, 1 a cell or more beyond the outermost probes. Outside there are no probes (the hull in orbit, the ship,
 * the menu's figure), only the sky and Earth around it.
 */
fn giSkyShare(biased: vec3f) -> f32 {
  let g = (biased - gi.origin.xyz) / gi.origin.w;
  // Under the lowest probes lies only more deck: a floor reads the probes above it, never the sky.
  let beyond = max(max(-g * vec3f(1.0, 0.0, 1.0), g - vec3f(gi.counts.xyz - 1u)), vec3f(0.0));
  return clamp(max(beyond.x, max(beyond.y, beyond.z)), 0.0, 1.0);
}

/** The sky's light about a direction, blurred to about a hemisphere (level 6 of the 256² map is 4 × 4). */
const GI_SKY_LOD = 6.0;

/**
 * The same broad orbital fill at the helm and outside a room's light field, in that frame's light units. On open
 * ground the lit ground's own light joins it (\`light.air.yzw\`, lighting.ts \`groundBounce\`): none on a face turned
 * up, half of it on a wall, all of it on one turned down, as a plain's light reaches each.
 */
fn giSkyIrradiance(N: vec3f, look: SurfaceLook) -> vec3f {
  let bounce = light.air.yzw * (0.5 - 0.5 * N.y);
  ${prototype ? "if (!spaceLight(SPACE_BOUNCE)) { return skyLight(N, GI_SKY_LOD) * look.skyFill + bounce; }" : ""}
  if (light.field.w <= 0.0) { return earthshine(N) * look.skyFill * SPACE_BOUNCE_SHARE + bounce; }
  let sky = skyLight(N, GI_SKY_LOD);
  if (look.outside <= 0.0) { return sky * look.skyFill + bounce; }
  let bodies = dot(light.sunColor.rgb * light.sunColor.w, vec3f(0.2126, 0.7152, 0.0722));
  let away = textureLoad(lightField, vec2i(0, i32(textureDimensions(lightField).y) - 1), 0, 0).w / max(bodies, 1e-4);
  let inside = max(look.skyFill - away * look.outside, 0.0);
  return sky * inside + earthshine(N) * (away * look.outside * SPACE_BOUNCE_SHARE) + bounce;
}

/**
 * Irradiance (as cosine-weighted mean radiance) arriving at P about the normal N, seen from direction V (toward the
 * eye), under a look's sky share.
 */
fn giIrradianceUnder(P: vec3f, N: vec3f, V: vec3f, look: SurfaceLook) -> vec3f {
  let biased = giBiased(P, N, V);
  let octN = giOct(N);
  var sum = vec3f(0.0);
  var weights = 0.0;
  for (var i = 0u; i < 8u; i++) {
    let corner = giCorner(i, biased, P, N);
    if (corner.weight <= 0.0) { continue; }
    sum += giProbeLight(corner.slot, octN) * corner.weight;
    weights += corner.weight;
  }
  let sky = giSkyIrradiance(N, look);
  if (weights <= 0.0) { return sky; }
  let r = sum / weights;
  return mix(r * r, sky, max(giSkyShare(biased), look.outside));
}

/** giIrradianceUnder the surface's look. */
fn giIrradianceAt(P: vec3f, N: vec3f, V: vec3f) -> vec3f {
  let look = surfaceLook(P, N);
  return giIrradianceUnder(P, N, V, look);
}

/**
 * The sky map's light in the units a surface's look lights it in, for the sharp reflections: the map shows the bodies
 * under the frame's sun, so past the rooms (\`outside\`) it is scaled as surfaceLook scales the outside look's sky
 * share, by its bodies' sun over the frame's (what stands outside shows as from the helm); 1 under the frame's own
 * look. The field holds the outside look's sky share per unit of its bodies' sun, and that share alone beside it.
 */
fn giSkyScale(outside: f32) -> f32 {
  if (light.field.w <= 0.0 || outside <= 0.0) { return 1.0; }
  let bodies = dot(light.sunColor.rgb * light.sunColor.w, vec3f(0.2126, 0.7152, 0.0722));
  let row = vec2i(0, i32(textureDimensions(lightField).y) - 1);
  let away = textureLoad(lightField, row, 0, 0).w;
  let fill = textureLoad(lightField, row, 1, 0).x;
  return mix(1.0, away / max(bodies, 1e-4) / max(fill, 1e-4), outside);
}

/**
 * The probes' light at a surface (P, N, seen along V) about B (its bent normal: the mean unoccluded direction, N where
 * nothing hides it) and about a second direction R (its mirror direction): one set of corner weights, the surface's,
 * for both, so the reflection costs one more read a probe. The sky's share of the reflection is left out of it: \`sky\`
 * says how much of the sky about R the reader adds, read at its own roughness and full resolution (\`skyReflection\`),
 * so a polished surface outside the rooms reflects Earth and the sun sharply.
 */
struct GiPair { normal: vec3f, reflected: vec3f, sky: f32 }
fn giIrradiancePair(P: vec3f, N: vec3f, V: vec3f, B: vec3f, R: vec3f) -> GiPair { return giIrradiancePairUnder(P, N, V, B, R, surfaceLook(P, N)); }
/** giIrradiancePair under the surface's look (\`surfaceLook(P, N)\`), for a reader that has it already. */
${prototype ? `
/** Exterior probes use local distance moments and octahedral directions, with a world-space sky fallback. */
fn giSpacePair(P: vec3f, N: vec3f, V: vec3f, B: vec3f, R: vec3f, look: SurfaceLook) -> GiPair {
  let localP = spaceBakePoint(P);
  let localN = spaceBakeDirection(N);
  let biased = giBiased(localP, localN, spaceBakeDirection(V));
  let octN = giOct(spaceBakeDirection(B));
  let octR = giOct(spaceBakeDirection(R));
  var sum = vec3f(0.0);
  var reflected = vec3f(0.0);
  var weights = 0.0;
  var coverage = 0.0;
  let g = (biased - gi.origin.xyz) / gi.origin.w;
  let beyond = max(max(-g, g - vec3f(gi.counts.xyz - 1u)), vec3f(0.0));
  let edge = smoothstep(0.0, 1.0, max(beyond.x, max(beyond.y, beyond.z)));
  if (spaceBake.params.y != 0u && edge < 1.0) {
    for (var i = 0u; i < 8u; i++) {
      let corner = giCorner(i, biased, localP, localN);
      if (corner.weight <= 0.0) { continue; }
      sum += giProbeLight(corner.slot, octN) * corner.weight;
      reflected += giProbeLight(corner.slot, octR) * corner.weight;
      weights += corner.weight;
      let offset = vec3f(f32(i & 1u), f32((i >> 1u) & 1u), f32((i >> 2u) & 1u));
      let trilinear = mix(1.0 - fract(g), fract(g), offset);
      coverage += trilinear.x * trilinear.y * trilinear.z;
    }
  }
  let share = select(1.0, max(edge, 1.0 - smoothstep(0.0, 1.0, coverage)), weights > 0.0);
  let n = sum / max(weights, 1e-8);
  let r = reflected / max(weights, 1e-8);
  if (share <= 0.0) { return GiPair(n * n, r * r, 0.0); }
  let sky = giSkyIrradiance(B, look);
  return GiPair(mix(n * n, sky, share), r * r * (1.0 - share), share);
}
` : ""}
fn giIrradiancePairUnder(P: vec3f, N: vec3f, V: vec3f, B: vec3f, R: vec3f, look: SurfaceLook) -> GiPair {
  ${prototype ? "if (spaceBake.params.x != 0u) { return giSpacePair(P, N, V, B, R, look); }" : ""}
  let biased = giBiased(P, N, V);
  let octN = giOct(B);
  let octR = giOct(R);
  var sum = vec3f(0.0);
  var reflected = vec3f(0.0);
  var weights = 0.0;
  for (var i = 0u; i < 8u; i++) {
    let corner = giCorner(i, biased, P, N);
    if (corner.weight <= 0.0) { continue; }
    sum += giProbeLight(corner.slot, octN) * corner.weight;
    reflected += giProbeLight(corner.slot, octR) * corner.weight;
    weights += corner.weight;
  }
  // Past the light field's rooms (the station's exterior through its windows) no probes are read either: the sky's light,
  // as in orbit.
  let share = select(1.0, max(giSkyShare(biased), look.outside), weights > 0.0);
  let n = sum / max(weights, 1e-8);
  let r = reflected / max(weights, 1e-8);
  // Inside the volume (most surfaces) the sky's light is not read at all.
  if (share <= 0.0) { return GiPair(n * n, r * r, 0.0); }
  let skyN = giSkyIrradiance(B, look);
  return GiPair(mix(n * n, skyN, share), r * r * (1.0 - share), share * giSkyScale(look.outside));
}
`, [giCommonModule, lightModule, skyLightModule, lightFieldModule, skyHarmonicsModule, ...(prototype ? [spaceLightModule, spaceBakeModule] : [])]); }
export const giSampleModule = giSample(false);
export const giSamplePaintedModule = giSample(true);

/**
 * A run's `batch`-th rotation of the rays (uniform over SO(3)), column-major: a fixed pseudo-random sequence from the
 * run's start, so a settle of the same probes gives the same light every time (a still drawn twice matches).
 */
function batchRotation(batch: number): Float32Array {
  const draw = random((batch * 0x9e3779b9) >>> 0);
  const u1 = draw(), u2 = draw() * 2 * Math.PI, u3 = draw() * 2 * Math.PI;
  const a = Math.sqrt(1 - u1), b = Math.sqrt(u1);
  const [x, y, z, w] = [a * Math.sin(u2), a * Math.cos(u2), b * Math.sin(u3), b * Math.cos(u3)];
  return new Float32Array([
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
    0, 0, 0, 1,
  ]);
}

/** What the trace reads from the renderer: the light, the static sun map, the paint recipes and the
 *  local lights' world grid; and the sky map and the light field, which the sample group carries to every pass that shades or looks out. */
interface ProbeVolumeInputs {
  light: GPUBuffer;
  staticShadow: GPUTexture;
  shadowCompare: GPUSampler;
  /** The paint recipes (src/shared/recipes.ts encodeRecipes). */
  recipes: GPUTextureView;
  lightGrid: GPUBuffer;
  /** The diffuse sky and GGX-prefiltered sky in layers 0 and 1. */
  skyMap: GPUTextureView;
  skySampler: GPUSampler;
  /** The sky's light without the sun as harmonics (sky.ts `harmonics`), which space's shade reads (space-light.ts). */
  skyHarmonics: GPUBuffer;
  /** Read as each grid is placed (the scene sets its field with its boxes). */
  lightField: LightFieldMap;
}

/** The volume's bind group layouts; `sample` is what every pass that reads the probes binds. */
export interface ProbeLayouts { sample: GPUBindGroupLayout; trace: GPUBindGroupLayout[]; update: GPUBindGroupLayout }

/** The probes a sweep traces: every probe, in slot order. */
interface ProbeList { trace: GPUBindGroup; update: GPUBindGroup }

/** The grid's GPU resources: rebuilt whenever it is placed or loaded; a loaded grid never traces (`trace` null). */
interface Grid {
  active: number;
  resources: GPUBuffer[];
  textures: GPUTexture[];
  trace: { groups: GPUBindGroup[]; all: ProbeList } | null;
  sample: GPUBindGroup;
}

/** Sweeps over every probe in progress. */
interface Run {
  /** "load": the settle when the grid is placed (behind the veil); "sun": a re-settle after the sun turned. */
  kind: "load" | "sun";
  count: number;
  warm: number;
  sweeps: number;
  /** The sweep in progress, and its next list entry. */
  sweep: number;
  cursor: number;
  /** Frames to wait before the first sweep. */
  delay: number;
  /** Batches dispatched so far: which rotation the next takes (`batchRotation`). */
  batch: number;
}

const NONE = 0xffffffff;

/**
 * The grid over `boxes` at `spacing` metres: probes at every grid point inside a box or within half a cell of one,
 * each grid point's slot (NONE for none), each slot's grid point, and which grid points lie inside a box (a bit each).
 * No boxes (open space): one grid point and no probe.
 */
export function gridOver(boxes: readonly ProbeBox[], spacing: number): {
  origin: [number, number, number]; spacing: number; counts: [number, number, number]; slots: Uint32Array; entries: number[]; inside: Uint32Array;
} {
  if (boxes.length === 0) spacing = 1;
  const lo: [number, number, number] = [Infinity, Infinity, Infinity], hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const box of boxes) for (const k of [0, 1, 2] as const) { lo[k] = Math.min(lo[k], box.min[k]); hi[k] = Math.max(hi[k], box.max[k]); }
  if (boxes.length === 0) { lo.fill(0); hi.fill(0); }
  const origin: [number, number, number] = [lo[0] + spacing / 2, lo[1] + spacing / 2, lo[2] + spacing / 2];
  const counts = ([0, 1, 2] as const).map(k => Math.max(1, Math.floor((hi[k] - origin[k]) / spacing) + 1)) as [number, number, number];
  const [nx, ny, nz] = counts;
  const points = nx * ny * nz;
  const inside = new Uint32Array(Math.ceil(points / 32));
  const slots = new Uint32Array(points).fill(NONE);
  const entries: number[] = [];
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const p = [origin[0] + x * spacing, origin[1] + y * spacing, origin[2] + z * spacing];
    const within = (margin: number) =>
      boxes.some(box => ([0, 1, 2] as const).every(k => p[k]! >= box.min[k] - margin && p[k]! <= box.max[k] + margin));
    if (!within(spacing / 2)) continue;
    const index = x + nx * (y + ny * z);
    if (within(0)) inside[index >> 5] = inside[index >> 5]! | (1 << (index & 31));
    slots[index] = entries.length;
    entries.push(index);
  }
  return { origin, spacing, counts, slots, entries, inside };
}

export class ProbeVolume {
  private readonly uniform: GPUBuffer;
  private readonly spaceUniform: GPUBuffer;
  private readonly spaceData = new Float32Array(20);
  private readonly batches: GPUBuffer;
  private readonly batchData = new ArrayBuffer(MAX_BATCHES * BATCH_STRIDE);
  private readonly linear: GPUSampler;
  private grid: Grid | undefined;
  private loadedBake: Bake["json"] | null = null;
  private loadedProbeRevision = -1;
  private run: Run | null = null;
  /** The sun turned since the probes last settled: a re-settle waits. */
  private pendingAll = false;
  /** The sun the probes last settled under (toward it). */
  private settledSun: Vec3 | null = null;
  private sun: Vec3 = [0, 1, 0];
  /** Frames on which the probes traced since the grid was placed, and their trace dispatches (the check that play holds). */
  traces = 0;
  dispatches = 0;
  /** Whether this frame traced. */
  traced = false;

  private constructor(
    private readonly device: GPUDevice,
    private readonly world: GpuWorld,
    private readonly inputs: ProbeVolumeInputs,
    readonly layouts: ProbeLayouts,
    private readonly pipelines: { trace: GPUComputePipeline; update: GPUComputePipeline },
  ) {
    this.uniform = device.createBuffer({ label: "gi", size: GI_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.spaceUniform = device.createBuffer({ label: "space bake frame", size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.batches = device.createBuffer({ label: "gi batches", size: MAX_BATCHES * BATCH_STRIDE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.linear = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  }

  /** The layouts, apart from the volume: the passes that sample the probes compile against `sample` while it builds. */
  static layouts(device: GPUDevice): ProbeLayouts {
    const C = GPUShaderStage.COMPUTE;
    const ALL = C | GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX;
    const buffer = (binding: number, type: GPUBufferBindingType): GPUBindGroupLayoutEntry => ({ binding, visibility: C, buffer: { type } });
    const batch = (binding: number): GPUBindGroupLayoutEntry => ({ binding, visibility: C, buffer: { type: "uniform", hasDynamicOffset: true } });
    return {
      // Compute (lighting, the trace), fragment (the glass) and vertex (lit sprites) all read the volume.
      sample: device.createBindGroupLayout({
        label: "gi sample",
        entries: [
          { binding: 0, visibility: ALL, buffer: { type: "uniform" } },
          { binding: 1, visibility: ALL, texture: { viewDimension: "2d-array" } },
          { binding: 3, visibility: ALL, sampler: { type: "filtering" } },
          { binding: 4, visibility: ALL, buffer: { type: "read-only-storage" } },
          { binding: 5, visibility: ALL, texture: { viewDimension: "2d-array" } },
          { binding: 6, visibility: ALL, sampler: { type: "filtering" } },
          { binding: 7, visibility: ALL, texture: { viewDimension: "2d-array", sampleType: "unfilterable-float" } },
          { binding: 13, visibility: ALL, buffer: { type: "uniform" } },
          { binding: 14, visibility: ALL, buffer: { type: "uniform" } },
        ],
      }),
      trace: [
        device.createBindGroupLayout({
          label: "gi trace inputs",
          entries: [
            buffer(0, "uniform"), { binding: 1, visibility: C, texture: { sampleType: "depth" } },
            { binding: 2, visibility: C, sampler: { type: "comparison" } }, buffer(3, "read-only-storage"),
            { binding: 4, visibility: C, texture: { sampleType: "unfilterable-float" } },
          ],
        }),
        device.createBindGroupLayout({
          label: "gi trace scene", entries: [...[0, 1, 2, 3, 4].map(binding => buffer(binding, "read-only-storage")), buffer(5, "uniform")],
        }),
        device.createBindGroupLayout({ label: "gi trace rays", entries: [buffer(1, "storage"), batch(2)] }),
      ],
      update: device.createBindGroupLayout({
        label: "gi update",
        entries: [
          buffer(0, "uniform"), buffer(2, "read-only-storage"),
          { binding: 3, visibility: C, texture: { sampleType: "unfilterable-float", viewDimension: "2d-array" } },
          buffer(5, "storage"), buffer(6, "read-only-storage"), batch(7),
          { binding: 8, visibility: C, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "2d-array" } },
        ],
      }),
    };
  }

  /** Compiles the trace while `inputs` (the sky's maps among them) are still being made. */
  static async create(device: GPUDevice, world: GpuWorld, layouts: ProbeLayouts, inputs: Promise<ProbeVolumeInputs>): Promise<ProbeVolume> {
    const pipelines = (async () => {
      const [trace, update] = await Promise.all([
        shaderModule(device, "gi trace", compose("", [lightModule, giSampleModule, giTraceModule])),
        shaderModule(device, "gi update", compose("", [giUpdateModule])),
      ]);
      return Promise.all([
        device.createComputePipelineAsync({
          label: "gi trace", layout: device.createPipelineLayout({ bindGroupLayouts: [...layouts.trace, layouts.sample] }),
          compute: { module: trace, entryPoint: "main" },
        }),
        device.createComputePipelineAsync({
          label: "gi update", layout: device.createPipelineLayout({ bindGroupLayouts: [layouts.update] }), compute: { module: update, entryPoint: "main" },
        }),
      ]);
    })();
    const [[trace, update], ready] = await Promise.all([pipelines, inputs]);
    return new ProbeVolume(device, world, ready, layouts, { trace, update });
  }

  /** The lighting pass's group 3, once the grid is placed. */
  get sampleGroup(): GPUBindGroup | undefined { return this.grid?.sample; }

  /** A settle or re-settle is running or waiting to (the load veil and the shot stills wait for it). */
  get settling(): boolean { return this.run !== null || this.pendingAll; }

  /**
   * Lays the grid over `boxes` (the interior's rooms and links) at `spacing` metres; only probes inside one, or within
   * half a cell of one, are traced. Call once the ray tracing scene holds every pack and the light field is set. No
   * boxes (open space): a grid of one grid point and no probe, so every surface takes the sky's light.
   */
  place(boxes: readonly ProbeBox[], spacing: number): void {
    const grid = gridOver(boxes, spacing);
    const { inside, entries } = grid;
    const active = entries.length;
    // Every probe starts where it stands (offset 0, live); each batch copies only the blocks its update writes.
    const laid = this.lay(grid.origin, grid.spacing, grid.counts, grid.slots, new Float32Array(active * 4), GPUTextureUsage.COPY_DST, entries);
    const device = this.device;
    const destinations = laid.textures.map(texture => device.createTexture({
      label: `${texture.label} update`, size: [texture.width, texture.height, 2], format: "rgba16float",
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
    }));
    const storage = (label: string, data: Uint32Array | null, bytes: number) => {
      const buffer = device.createBuffer({ label, size: Math.max(16, bytes), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      if (data) device.queue.writeBuffer(buffer, 0, data);
      return buffer;
    };
    const insideBits = storage("gi inside", inside, inside.byteLength);
    const rays = storage("gi rays", null, active * RAYS_PER_PROBE * 16);
    const group = (layout: GPUBindGroupLayout, resources: GPUBindingResource[]) =>
      device.createBindGroup({ layout, entries: resources.map((resource, binding) => ({ binding, resource })) });
    const w = this.world, inputs = this.inputs, L = this.layouts;
    const batch: GPUBufferBinding = { buffer: this.batches, size: BATCH_STRIDE };
    this.grid = {
      active, sample: laid.sample, textures: [...laid.textures, ...destinations], resources: [laid.probes, insideBits, rays],
      trace: {
        groups: [
          group(L.trace[0]!, [
            { buffer: inputs.light }, inputs.staticShadow.createView(), inputs.shadowCompare,
            { buffer: inputs.lightGrid }, inputs.recipes,
          ]),
          group(L.trace[1]!, [w.positions, w.surfaces, w.materials, w.bvhNodes, w.bvhTriangles, w.rayInstances].map(buffer => ({ buffer }))),
        ],
        all: {
          trace: device.createBindGroup({ layout: L.trace[2]!, entries: [
            { binding: 1, resource: { buffer: rays } }, { binding: 2, resource: batch },
          ] }),
          update: device.createBindGroup({ layout: L.update, entries: [
            { binding: 0, resource: { buffer: this.uniform } },
            { binding: 2, resource: { buffer: rays } }, { binding: 3, resource: laid.textures[0].createView() },
            { binding: 5, resource: { buffer: laid.probes } }, { binding: 6, resource: { buffer: insideBits } },
            { binding: 7, resource: batch }, { binding: 8, resource: destinations[0]!.createView() },
          ] }),
        },
      },
    };
    this.run = active ? { kind: "load", count: active, warm: SETTLE.warm, sweeps: SETTLE.warm + SETTLE.mean, sweep: 0, cursor: 0, delay: PLACE_DELAY, batch: 0 } : null;
    this.settledSun = null;
    this.pendingAll = false;
    this.traces = this.dispatches = 0;
  }

  /**
   * The lighting pass's group 3 over the grid laid last with these maps and probes' buffer (`lay`'s).
   */
  private sampleGroupOver(maps: GPUTexture, probes: GPUBuffer): GPUBindGroup {
    const inputs = this.inputs;
    return this.device.createBindGroup({
      layout: this.layouts.sample,
      entries: [
        { binding: 0, resource: { buffer: this.uniform } }, { binding: 1, resource: maps.createView() },
        { binding: 3, resource: this.linear }, { binding: 4, resource: { buffer: probes } },
        { binding: 5, resource: inputs.skyMap }, { binding: 6, resource: inputs.skySampler },
        { binding: 7, resource: inputs.lightField.view },
        { binding: 13, resource: { buffer: inputs.skyHarmonics } }, { binding: 14, resource: { buffer: this.spaceUniform } },
      ],
    });
  }

  /**
   * Takes the bake's probes (bake-format.ts), already settled: its grid, laid as `place` lays one, and each probe's
   * maps' interiors in their blocks with the one-texel border gi-update.ts writes (`texelDirection`: each border texel
   * repeats the interior texel it mirrors across the octahedron's edge). It never traces. `rooms`: where the rooms whose
   * maps the bake's atlas holds stand (room-map.ts ROOM_PLACE_FLOATS each): the bake's own, as baked, unless given.
   */
  load(bake: Bake, rooms: Float32Array = roomPlaces(bake.roomMapRecords)): void {
    const revision = bake.probeRevision ?? 0;
    if (this.loadedBake === bake.json && this.loadedProbeRevision === revision) return;
    const { origin, spacing, counts, active } = bake.json.probes;
    if (bake.probeSlots.length !== counts[0] * counts[1] * counts[2] || bake.probeRecords.length !== active * 4)
      throw new Error(`gi: the bake's ${active} probes do not fit its ${counts.join(" × ")} grid`);
    if (this.loadedBake === bake.json && this.grid) {
      // New room parts fill the same CPU tables: refresh the existing maps without replacing bind groups.
      const perRow = Math.max(1, Math.ceil(Math.sqrt(active)));
      this.fill(this.grid.textures[0]!, 0, bake.probeIrradiance, IRRADIANCE, 3, perRow, active);
      this.fill(this.grid.textures[0]!, 1, bake.probeDistance, DISTANCE, 2, perRow, active);
      this.loadedProbeRevision = revision;
      return;
    }
    const laid = this.lay(origin, spacing, counts, bake.probeSlots, bake.probeRecords, GPUTextureUsage.COPY_DST, undefined, rooms);
    this.fill(laid.textures[0], 0, bake.probeIrradiance, IRRADIANCE, 3, laid.perRow, active);
    this.fill(laid.textures[0], 1, bake.probeDistance, DISTANCE, 2, laid.perRow, active);
    this.grid = { active, sample: laid.sample, textures: laid.textures, resources: [laid.probes], trace: null };
    this.run = null;
    this.settledSun = null;
    this.pendingAll = false;
    this.traces = this.dispatches = 0;
    this.loadedBake = bake.json;
    this.loadedProbeRevision = revision;
  }

  setSpaceTransform(matrix: Mat4 | null, probes = false): void {
    if (matrix) this.spaceData.set(matrix);
    const flags = new Uint32Array(this.spaceData.buffer);
    flags[16] = matrix ? 1 : 0;
    flags[17] = probes ? 1 : 0;
    this.device.queue.writeBuffer(this.spaceUniform, 0, this.spaceData);
  }

  /**
   * Writes `active` probes' map interiors (`interior`² texels of `channels` float16 each, slot order) into `atlas`
   * (rgba16float, `perRow` blocks a row), each block bordered as gi-update.ts borders it; a row of blocks at a time.
   */
  private fill(atlas: GPUTexture, layer: number, interiors: Uint16Array, interior: number, channels: number, perRow: number, active: number): void {
    const block = interior + 2, texels = interior * interior;
    if (interiors.length !== active * texels * channels) throw new Error(`gi: ${atlas.label}: the bake holds ${interiors.length} values for ${active} probes`);
    // Each block texel's interior texel: gi-update.ts `texelDirection`'s octahedral mirror, from the texel's centre.
    const source = new Int32Array(block * block);
    const toInterior = (o: number) => Math.min(interior - 1, Math.max(0, Math.floor(((o + 1) / 2) * interior)));
    for (let ty = 0; ty < block; ty++) for (let tx = 0; tx < block; tx++) {
      let ox = ((tx - 0.5) / interior) * 2 - 1, oy = ((ty - 0.5) / interior) * 2 - 1;
      if (Math.abs(ox) > 1) [ox, oy] = [Math.sign(ox) * (2 - Math.abs(ox)), -oy];
      if (Math.abs(oy) > 1) [ox, oy] = [-ox, Math.sign(oy) * (2 - Math.abs(oy))];
      source[ty * block + tx] = toInterior(Math.max(-1, Math.min(1, oy))) * interior + toInterior(Math.max(-1, Math.min(1, ox)));
    }
    const ONE = 0x3c00;
    const width = atlas.width;
    const row = new Uint16Array(width * block * 4);
    for (let first = 0; first < active; first += perRow) {
      row.fill(0);
      for (let slot = first; slot < Math.min(first + perRow, active); slot++) {
        const x0 = (slot - first) * block;
        for (let t = 0; t < block * block; t++) {
          const from = (slot * texels + source[t]!) * channels;
          const to = (Math.floor(t / block) * width + x0 + (t % block)) * 4;
          for (let c = 0; c < channels; c++) row[to + c] = interiors[from + c]!;
          if (channels === 3) row[to + 3] = ONE;
        }
      }
      this.device.queue.writeTexture({ texture: atlas, origin: [0, (first / perRow) * block, layer] }, row, { bytesPerRow: width * 8 }, [width, block]);
    }
  }

  /**
   * The grid's sampled side, as `place` lays it and `load` fills it: the atlases (a block per probe, `IRRADIANCE` or
   * `DISTANCE` interior texels a side and a one-texel border, in rows of `perRow` = ⌈√active⌉ blocks, slot order), the
   * probes' buffer (each grid point's slot, four to a vec4, then each probe's record: `records`, 4 floats a probe,
   * then a traced grid's `entries`, four indices to a vec4) and the uniform, with where the rooms whose maps a bake
   * holds stand (`rooms`: room-map.ts ROOM_PLACE_FLOATS each); the last grid's resources are destroyed.
   * `usage`: what the atlases take besides being sampled.
   */
  private lay(
    origin: readonly [number, number, number], spacing: number, counts: readonly [number, number, number], slots: Uint32Array,
    records: Float32Array, usage: number, entries?: readonly number[], rooms: Float32Array = new Float32Array(0),
  ): { probes: GPUBuffer; textures: [GPUTexture]; sample: GPUBindGroup; perRow: number } {
    this.loadedBake = null;
    const active = records.length / 4;
    const perRow = Math.max(1, Math.ceil(Math.sqrt(active)));
    const rows = Math.max(1, Math.ceil(active / perRow));
    const device = this.device;
    const limit = device.limits.maxTextureDimension2D;
    if (Math.max(perRow, rows) * (DISTANCE + 2) > limit) throw new Error(`gi: ${active} probes overflow the ${limit}² atlas`);
    if (this.grid) {
      for (const resource of this.grid.resources) resource.destroy();
      for (const texture of this.grid.textures) texture.destroy();
    }
    const textureUsage = GPUTextureUsage.TEXTURE_BINDING | usage;
    // Core storage formats have four half-float channels. Irradiance and distance share one sampled binding;
    // each layer keeps its own block size within the common distance-atlas extent.
    const maps = device.createTexture({
      label: "gi maps", size: [perRow * (DISTANCE + 2), rows * (DISTANCE + 2), 2], format: "rgba16float", usage: textureUsage,
    });
    const table = Math.ceil(slots.length / 4), listed = Math.ceil((entries?.length ?? 0) / 4);
    // After the probes' records and a traced grid's entries: each grid point's rooms (room-map.ts), a word each.
    const near = roomsNear(origin, spacing, counts, rooms), nearAt = table + active + listed;
    const probeWords = new Uint32Array((nearAt + Math.ceil(near.length / 4)) * 4);
    probeWords.set(slots);
    probeWords.set(new Uint32Array(records.buffer, records.byteOffset, records.length), table * 4);
    if (entries) probeWords.set(entries, (table + active) * 4);
    probeWords.set(near, nearAt * 4);
    const probes = device.createBuffer({
      label: "gi probes", size: probeWords.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    device.queue.writeBuffer(probes, 0, probeWords);
    const sample = this.sampleGroupOver(maps, probes);
    const mapped = rooms.length / ROOM_PLACE_FLOATS;
    if (mapped > ROOM_MAPS_MOST) throw new Error(`gi: ${mapped} rooms' maps past the ${ROOM_MAPS_MOST} the uniform names`);
    const data = new ArrayBuffer(GI_BYTES), f = new Float32Array(data), u = new Uint32Array(data);
    f.set([...origin, spacing], 0);
    u.set([...counts, active], 4);
    u.set([perRow, table, mapped, nearAt], 8);
    f.set([0, spacing * 1.5, spacing * 0.2, 0], 12);
    f.set(rooms, 16);
    device.queue.writeBuffer(this.uniform, 0, data);
    return { probes, textures: [maps], sample, perRow };
  }

  /** What the probes' light depends on, each frame: the direction toward the sun. Its turning queues a re-settle. */
  watch(toSun: Vec3): void {
    this.sun = toSun;
    // Nothing has settled yet (no probes, a new grid, or a loaded one, which never traces).
    const settled = this.settledSun;
    if (!settled) return;
    if (settled[0] * toSun[0] + settled[1] * toSun[1] + settled[2] * toSun[2] < Math.cos(SUN_TURN_DEGREES * Math.PI / 180)) this.pendingAll = true;
  }

  /**
   * Runs this frame's share of the settle or re-settle in progress (starting one if the sun turned): as many sweeps
   * over every probe as the frame's budget allows. A settled volume holds: nothing is dispatched.
   */
  update(frame: Frame): void {
    this.traced = false;
    const grid = this.grid;
    const traced = grid?.trace;
    if (!grid?.active || !traced) return;
    if (!this.run && this.pendingAll) {
      this.pendingAll = false;
      this.run = { kind: "sun", count: grid.active, warm: RESETTLE.warm, sweeps: RESETTLE.warm + RESETTLE.mean, sweep: 0, cursor: 0, delay: 0, batch: 0 };
    }
    const run = this.run;
    if (!run) return;
    if (run.delay > 0) {
      run.delay--;
      return;
    }
    if (run.sweep === 0 && run.cursor === 0) this.settledSun = [...this.sun];
    const relocate = run.kind === "load";
    const f = new Float32Array(this.batchData), u = new Uint32Array(this.batchData);
    const counts: number[] = [];
    let budget = run.kind === "load" ? LOAD_BUDGET : RESETTLE_BUDGET;
    while (budget > 0 && counts.length < MAX_BATCHES && run.sweep < run.sweeps) {
      const count = Math.min(run.count - run.cursor, budget);
      const warm = run.sweep < run.warm, n = run.sweep - run.warm;
      const at = (counts.length * BATCH_STRIDE) / 4;
      f.set(batchRotation(run.batch++), at);
      u.set([run.cursor, count, this.world.rayInstanceCount, relocate ? 1 : 0], at + 16);
      f.set([warm ? 0 : (n + 1) / (n + 2), warm ? 1 : CLASSIFY_RATE, 0, 0], at + 20);
      counts.push(count);
      budget -= count;
      run.cursor += count;
      if (run.cursor === run.count) {
        run.cursor = 0;
        run.sweep++;
      }
    }
    if (run.sweep === run.sweeps) this.run = null;
    this.device.queue.writeBuffer(this.batches, 0, this.batchData, 0, counts.length * BATCH_STRIDE);
    this.traced = true;
    this.traces++;
    this.dispatches += counts.length;
    const list = traced.all;
    // Each update reads the shown maps and writes separate destinations. Copy its blocks before the next trace,
    // preserving the batch-to-batch bounces and hysteresis without copying untouched probes.
    counts.forEach((count, k) => {
      const offset = [k * BATCH_STRIDE];
      const groupsX = Math.min(count, ROW), groupsY = Math.ceil(count / ROW);
      frame.compute("gi", pass => {
        pass.setPipeline(this.pipelines.trace);
        traced.groups.forEach((group, i) => pass.setBindGroup(i, group));
        pass.setBindGroup(2, list.trace, offset);
        pass.setBindGroup(3, grid.sample);
        pass.dispatchWorkgroups(groupsX, groupsY);
        pass.setPipeline(this.pipelines.update);
        pass.setBindGroup(0, list.update, offset);
        pass.dispatchWorkgroups(groupsX, groupsY);
      });
      const first = u[(k * BATCH_STRIDE) / 4 + 16]!;
      for (let map = 0; map < 2; map++) {
        const destination = grid.textures[0]!, source = grid.textures[1]!;
        const block = (map === 0 ? IRRADIANCE : DISTANCE) + 2;
        const perRow = destination.width / (DISTANCE + 2);
        for (let slot = first; slot < first + count; ) {
          const x = slot % perRow, row = Math.floor(slot / perRow);
          const columns = Math.min(first + count - slot, perRow - x);
          const origin = [x * block, row * block, map];
          frame.encoder.copyTextureToTexture({ texture: source, origin }, { texture: destination, origin }, [columns * block, block]);
          slot += columns;
        }
      }
    });
  }
}
