// The forward pass, drawn over the lit frame before the temporal pass: glass (the camera's glass draw of the culled
// clusters, reflecting the sky and the probes by its Fresnel), sprites (effects, telegraphs, glows: camera- or
// world-oriented quads, textured from the effect flipbooks or drawn as a shape, added or blended) and, last, the GPU
// particles (particles.ts) in the same pass. What gives off its own light here is authored in display terms
// (`unlitModule`).
import { giSampleModule, giSamplePaintedModule } from "./gi";
import type { Vec3 } from "./math";
import { TONE_GAIN } from "./present";
import { compose, shaderModule, wgsl } from "./shader";
import type { Frame } from "./frame";
import { skyLightModule } from "./sky-map";
import { HDR_FORMAT } from "./targets";
import { standingBakeModule } from "./standing-bake-gpu";
import { volumeModule } from "./volume";
import { DRAW, REGION, type View } from "./view";
import { lightModule, rasterModule, surfaceModule, viewModule } from "./wgsl";

const SPRITE_CAPACITY = 16384;
const SPRITE_FLOATS = 24;
/** Corners a frame's draped sprites (Sprite `drape`) may lay together; a sprite past it is not drawn. */
export const DRAPE_CAPACITY = 65536;

export const SPRITE_SHAPES = { texture: 0, disc: 1, ring: 2, sector: 3, rect: 4, flame: 5, streak: 6, chip: 7, screen: 8, volume: 9, drape: 10 } as const;
/**
 * An added ring is drawn as the band between a polygon of this many sides inside its inner edge and one round its rim,
 * not as its whole quad: everywhere else its cover is 0, and a wide ring (a burst across the deck) would shade the
 * whole disc it spans for the band it lights.
 */
const RING_SIDES = 16;

/**
 * One quad: `center`, and `right`/`up` as its half-extents (world vectors: a billboard takes the camera's, a ground
 * decal lies in the floor). `color` is linear RGB × intensity with alpha, unlit light in display terms
 * (`unlitModule`). `shape` "texture" samples `texture` (an effect sheet) over `uv`, "screen" a page of the screens sheet
 * (a painted picture, `Renderer.screens`) the same way; the others are drawn: a disc, a ring
 * whose inner radius is `param` (0–1), a sector of half-angle `param` radians about +up, a rectangle, a flame: full
 * width at its root (−up), narrowing to `param` of that at its tail (+up), fading in over `root` of its length (at
 * least 0.06) and out along the way; or a GPU particle's streak (its hot head at +up) or chip (particleShapeModule).
 * `softness` feathers their edges (0–1); `depthFade` (metres) fades one into the surface behind it (soft particles), so
 * a glow against a wall or a box meets it softly rather than cut along a hard line. A "volume" (volume.ts; blended) is
 * no quad of its own: the sphere round `center`, or the capsule round `center`–`right` (world points), `up` its
 * (radius, fill share, discharge) and `uv` its
 * (radians a pixel, the door's world point), `param` the door's radius (0: none); it draws over whatever of the view
 * it covers, its shell found per pixel against the scene's depth. A "drape" is a "texture" laid on a surface instead
 * of its flat quad: the triangles of `drape` (world corners), each point painted with the quad's texture where it
 * stands over or under the quad (`right` and `up` level and at right angles); nothing shows past the quad's edge. A `lit` sprite
 * (smoke, dust, debris: things with albedo rather than their own light) is lit where it stands by the sun and the
 * probes; `color` is then its albedo.
 */
export interface Sprite {
  center: Vec3;
  right: Vec3;
  up: Vec3;
  color: readonly [number, number, number, number];
  shape: keyof typeof SPRITE_SHAPES;
  blend: "add" | "alpha";
  texture?: string;
  uv?: readonly [number, number, number, number];
  param?: number;
  softness?: number;
  /**
   * Metres it stands nearer the eye than placed (the same on screen) and over which it fades into the scene behind it
   * (soft particles); 0 or none: drawn where placed, cut hard where it meets the scene.
   */
  depthFade?: number;
  /** A flame's fade-in from its root, a share of its length. Uses the UV payload. */
  root?: number;
  lit?: boolean;
  /** A "drape"'s triangles: x, y, z of each of its first `vertices` corners (a multiple of 3). */
  drape?: { readonly positions: Float32Array; readonly vertices: number };
}

/**
 * Added light's shoulder: what an unlit sprite or particle adds over the frame, as
 * the present pass will show it (× TONE_GAIN), eases past `knee` toward `top` with its hue kept. PBR Neutral rolls a
 * channel toward white from 0.76 but keeps the hue to about 1 (under 2 % toward white), so a hot core stays its own
 * colour, bright enough to read over a sunlit deck, and carries no glare into the bloom.
 */
export const UNLIT_SHOULDER = { knee: 0.6, top: 1.0 } as const;
/**
 * Unlit light: what gives off its own light rather than being lit (an effect, a telegraph's paint, a sign, a glow, a
 * plume) is authored in display terms, so it shows as authored whatever the place's exposure (the station's, the
 * cabin's, open space's), and comes into the frame's scene light divided by that exposure, as a material's glow does.
 */
export const unlitModule = wgsl("unlit", /* wgsl */ `
const UNLIT_KNEE = ${UNLIT_SHOULDER.knee};
const UNLIT_TOP = ${UNLIT_SHOULDER.top};
const UNLIT_GAIN = ${TONE_GAIN};

/** UNLIT_SHOULDER: added light \`color\` (display terms), its brightest channel as shown eased past the knee, hue kept. */
fn unlitShoulder(color: vec3f) -> vec3f {
  let peak = max(color.r, max(color.g, color.b)) * UNLIT_GAIN;
  if (peak <= UNLIT_KNEE) { return color; }
  let room = UNLIT_TOP - UNLIT_KNEE;
  return color * ((UNLIT_KNEE + room * (1.0 - exp((UNLIT_KNEE - peak) / room))) / peak);
}
`);

/** The procedural particle shapes' cover (0–1) at `local` (−1 … 1 across the quad, +y up): the GPU particles' and the sprites'. */
export const particleShapeModule = wgsl("particle shapes", /* wgsl */ `
/** Tapered from the head (+y) to a thin tail, brightest just behind the head. */
fn streakCover(local: vec2f) -> f32 {
  let along = local.y * 0.5 + 0.5;
  let width = mix(0.25, 1.0, along);
  return max(1.0 - (local.x * local.x) / (width * width), 0.0) * pow(along, 0.8) * (1.0 - smoothstep(0.82, 1.0, local.y));
}
/** A lopsided diamond with a crisp edge: a scrap of plating or a grain of grit. */
fn chipCover(local: vec2f) -> f32 {
  let d = max(abs(local.x) + abs(local.y) * 0.6, abs(local.y) * 1.15);
  return 1.0 - smoothstep(0.8, 0.95, d);
}
`);

/**
 * What an in-room pane keeps of the room's light face-on (see its shader): `face` of it, `hue` of the room's colour
 * left in it.
 */
const GLASS_ROOM = { face: 0.05, hue: 0.3 } as const;

function glassShader(space: boolean) { return wgsl("glass", /* wgsl */ `
@group(2) @binding(0) var<storage, read> refs: array<vec4u>;
@group(2) @binding(1) var<uniform> light: Light;
@group(2) @binding(2) var standingDepth: texture_2d<u32>;
@group(2) @binding(3) var<storage, read> standingFrames: array<StandingFrame>;
@group(2) @binding(4) var<storage, read> triangleIds: array<u32>;

struct Out {
  @builtin(position) position: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) @interpolate(flat) field: vec2u,
}

@vertex
fn vs(@builtin(vertex_index) index: u32) -> Out {
  let v = rasterVertex(index);
  let instance = instances[v.entry.x];
  let world = instance.world * vec4f(vertexPosition(v.vertex), 1.0);
  var out: Out;
  out.position = view.viewProj * world;
  out.world = world.xyz;
  out.normal = normalize((instance.world * vec4f(octDecode(normals[v.vertex]), 0.0)).xyz);
  out.field = instance.marks.yz;
  return out;
}

/**
 * Clear glass: space reads as space through every window, the pane itself only toward its rim. No tint, and face-on no
 * veil: in a room (inside the probes) the pane reflects the room's light by Schlick's term without its 4% floor,
 * \`ROOM_RIM\` of it; outside them (a canopy, the station's windows from space) it reflects the sky by the whole term,
 * the sun's and Earth's glints. The two meet over the cell past the outermost probes (giSkyShare), never at an edge.
 * A pane reflects the probes' soft room light rather than a sharp image of its sun patches and lamps.
 *
 * In a room the pane also keeps \`ROOM_FACE\` of the room's light face-on: the faint veil that tells a pane from a hole
 * in the wall. It is the room reflected along the pane, so it brightens only where the pane mirrors lit surfaces; no
 * painted glare streaks, which read as decals rather than reflections.
 */
const ROOM_RIM = 0.6;
const ROOM_FACE = ${GLASS_ROOM.face};
const ROOM_SHEEN_HUE = ${GLASS_ROOM.hue};

@fragment
fn fs(in: Out) -> @location(0) vec4f {
  var v = normalize(view.eye.xyz - in.world);
  if (view.eye.w == 0.0) { v = -view.forward.xyz; }
  var n = normalize(in.normal);
  if (dot(n, v) < 0.0) { n = -n; }
  let r = reflect(-v, n);
  let rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 5.0);
  ${space ? "let pair = giIrradiancePair(in.world, r, v, r, r);\n  let share = pair.sky;" : "let share = giSkyShare(giBiased(in.world, n, v));"}
  let reflects = mix(rim * ROOM_RIM, 0.04 + 0.96 * rim, share);
  ${space ? "var seen = mix(pair.normal, skyLight(r, 0.0), share);" : "var seen = mix(giIrradianceAt(in.world, r, v), skyLight(r, 0.0), share);"}
  // A standing pane cannot reflect the sun through opaque hardware that its own field puts between them.
  if (in.field.y != 0u && in.field.x != 0u && dot(r, light.sunDir.xyz) > cos(light.sunDir.w)
    && standingSunVisibility(in.field.x, in.world, n, light.sunDir.xyz) == 0.0) { seen = vec3f(0.0); }
  ${space ? "return vec4f(seen * reflects, reflects);" : `// The sheen is the room's light with its colour mostly taken out: a pane's glint is the light's, not the walls'.
  let sheen = ROOM_FACE * (1.0 - share);
  let pale = mix(vec3f(dot(seen, vec3f(0.2126, 0.7152, 0.0722))), seen, ROOM_SHEEN_HUE);
  return vec4f(seen * reflects + pale * sheen, reflects + sheen);`}
}
`, [viewModule, surfaceModule, lightModule, rasterModule, standingBakeModule, space ? giSamplePaintedModule : giSampleModule, skyLightModule]); }
const glassModule = glassShader(false), glassSpaceModule = glassShader(true);

function spriteShader(space: boolean) { return wgsl("sprites", /* wgsl */ `
struct Sprite { center: vec4f, right: vec4f, up: vec4f, color: vec4f, uv: vec4f, params: vec4f } // params: layer, shape, param (a drape's first corner), softness; up.w: depth fade
@group(1) @binding(0) var<storage, read> sprites: array<Sprite>;
@group(1) @binding(1) var fxTex: texture_2d_array<f32>;
@group(1) @binding(2) var fxSampler: sampler;
@group(1) @binding(3) var screensTex: texture_2d_array<f32>;
@group(1) @binding(4) var sceneDepth: texture_depth_2d;
@group(1) @binding(5) var<storage, read> drapes: array<f32>;
@group(2) @binding(0) var<uniform> light: Light;
@group(2) @binding(1) var staticShadow: texture_depth_2d;
@group(2) @binding(2) var shadowCompare: sampler_comparison;

struct Out {
  @builtin(position) position: vec4f,
  @location(0) local: vec2f,
  @location(1) @interpolate(flat) sprite: u32,
  @location(2) @interpolate(flat) lighting: vec3f,
  // A volume's point on its quad (homogeneous: the whole view's quad stands at the near plane).
  @location(3) world: vec4f,
}

/** The light on a puff at \`p\`: the sun through the static map at its strength (a puff scatters about half of it), and the probes. */
fn spriteLight(p: vec3f) -> vec3f {
  let clip = light.staticShadow * vec4f(p, 1.0);
  let uv = clip.xy * vec2f(0.5, -0.5) + 0.5;
  var sun = 1.0;
  if (all(uv > vec2f(0.0)) && all(uv < vec2f(1.0)) && clip.z > 0.0 && clip.z < 1.0) {
    sun = mix(1.0, textureSampleCompareLevel(staticShadow, shadowCompare, uv, clip.z), light.staticStrength.x);
  }
  let toEye = normalize(view.eye.xyz - p);
  return surfaceLook(p, vec3f(0.0)).sun * sun * 0.5 + ${space ? "giIrradiancePair(p, toEye, toEye, toEye, toEye).normal" : "giIrradianceAt(p, toEye, toEye)"};
}

@vertex
fn vs(@builtin(vertex_index) vertex: u32, @builtin(instance_index) index: u32) -> Out {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
  let s = sprites[index];
  var k = corners[vertex % 6u];
  // An added ring (RING_SIDES): side \`vertex / 6\` of its band, from inside the radius its cover starts at (its inner
  // radius less half its softness) to outside its rim; the corner's x picks the side's end, its y the band's edge.
  if (u32(s.params.y) == ${SPRITE_SHAPES.ring}u && s.center.w < 0.5) {
    let side = 6.2831853 / ${RING_SIDES}.0;
    let angle = (f32(vertex / 6u) + k.x * 0.5 + 0.5) * side;
    let inner = max(s.params.z - max(s.params.w, 1e-3) * 0.5, 0.0);
    k = vec2f(cos(angle), sin(angle)) * select(1.0 / cos(side * 0.5), inner, k.y < 0.0);
  }
  var out: Out;
  var world = s.center.xyz + s.right.xyz * k.x + s.up.xyz * k.y;
  // A drape (Sprite drape): its triangle's corner, and where that stands on the quad.
  if (u32(s.params.y) == ${SPRITE_SHAPES.drape}u) {
    let at = (u32(s.params.z) + vertex) * 3u;
    world = vec3f(drapes[at], drapes[at + 1u], drapes[at + 2u]);
    let d = world - s.center.xyz;
    k = vec2f(dot(d, s.right.xyz) / dot(s.right.xyz, s.right.xyz), dot(d, s.up.xyz) / dot(s.up.xyz, s.up.xyz));
  }
  // A depth-faded sprite (depthFade) stands that much nearer the eye than placed, the same on screen (scaled about the
  // eye), so a glow centred on a surface keeps its middle whole and fades only where the scene cuts into it.
  if (s.up.w > 0.0) {
    if (view.eye.w != 0.0) {
      let gap = distance(s.center.xyz, view.eye.xyz);
      world = view.eye.xyz + (world - view.eye.xyz) * min(1.0, max(gap - s.up.w, view.projection.z * 2.0) / max(gap, 1e-4));
    } else {
      world -= view.forward.xyz * s.up.w;
    }
  }
  out.position = view.viewProj * vec4f(world, 1.0);
  out.world = vec4f(0.0, 0.0, 0.0, 1.0);
  if (u32(s.params.y) == ${SPRITE_SHAPES.volume}u) {
    // A quad facing the eye in front of the volume's bounding sphere (with room for the line outside its edge),
    // covering it; from within that sphere, the whole view at the near plane.
    let mid = (s.center.xyz + s.right.xyz) * 0.5;
    let toward = mid - view.eye.xyz;
    let gap = length(toward);
    let bound = (length(s.right.xyz - s.center.xyz) * 0.5 + s.up.x) * 1.02 + s.uv.x * gap * 4.0;
    if (gap - bound > 1.0) {
      let f = toward / gap;
      let side = normalize(cross(f, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(f.y) > 0.9)));
      let near = gap - bound;
      let half = near * bound / sqrt(gap * gap - bound * bound) * 1.02;
      out.world = vec4f(view.eye.xyz + f * near + (side * k.x + cross(side, f) * k.y) * half, 1.0);
      out.position = view.viewProj * out.world;
    } else {
      out.position = vec4f(k, 0.9999, 1.0);
      out.world = view.invViewProj * vec4f(k, 0.5, 1.0);
    }
  }
  out.local = k;
  out.sprite = index;
  out.lighting = vec3f(1.0);
  if (s.right.w > 0.5) { out.lighting = spriteLight(s.center.xyz); }
  return out;
}

@fragment
fn fs(in: Out) -> @location(0) vec4f {
  let s = sprites[in.sprite];
  let shape = u32(s.params.y);
  let soft = max(s.params.w, 1e-3);
  let r = length(in.local);
  var coverage = 1.0;
  var color = s.color;
  // Sampled before any branch: implicit derivatives need uniform control flow.
  let uv = mix(s.uv.xy, s.uv.zw, in.local * vec2f(0.5, -0.5) + 0.5);
  let texel = textureSample(fxTex, fxSampler, uv, i32(s.params.x));
  let screenTexel = textureSample(screensTex, fxSampler, uv, i32(s.params.x));
  if (shape == ${SPRITE_SHAPES.volume}u) {
    // The view ray through this pixel, and how far along it the scene stands (the sky: none).
    let p = in.world.xyz / in.world.w;
    let d = normalize(p - view.eye.xyz);
    let depth = textureLoad(sceneDepth, vec2i(in.position.xy), 0);
    var scene = 1e30;
    if (depth > 0.0) {
      let clip = view.viewProj * vec4f(p, 1.0);
      let at = view.invViewProj * vec4f(clip.xy / clip.w, depth, 1.0);
      scene = dot(at.xyz / at.w - view.eye.xyz, d);
    }
    let shaded = volumeShade(view.eye.xyz, d, scene, s.center.xyz, s.right.xyz, s.up.x, s.up.y, s.up.z, s.uv.x, s.color.rgb, s.uv.yzw, s.params.z);
    return vec4f(shaded.rgb * s.color.a / light.params.x, shaded.a * s.color.a);
  }
  if (shape == 0u) {
    color *= texel;
  } else if (shape == ${SPRITE_SHAPES.drape}u) {
    color *= texel;
    coverage = select(0.0, 1.0, max(abs(in.local.x), abs(in.local.y)) <= 1.0);
  } else if (shape == ${SPRITE_SHAPES.screen}u) {
    color *= screenTexel;
  } else if (shape == 1u) {
    coverage = 1.0 - smoothstep(1.0 - soft, 1.0, r);
  } else if (shape == 2u) {
    coverage = (1.0 - smoothstep(1.0 - soft * 0.5, 1.0, r)) * smoothstep(s.params.z - soft * 0.5, s.params.z, r);
  } else if (shape == 3u) {
    let angle = abs(atan2(in.local.x, in.local.y));
    coverage = (1.0 - smoothstep(1.0 - soft, 1.0, r)) * (1.0 - smoothstep(s.params.z - soft * 0.3, s.params.z, angle));
  } else if (shape == 5u) {
    let t = in.local.y * 0.5 + 0.5;
    let across = abs(in.local.x) / mix(1.0, max(s.params.z, 0.01), t);
    coverage = (1.0 - smoothstep(1.0 - soft, 1.0, across)) * (1.0 - t) * (1.0 - t) * smoothstep(0.0, max(s.uv.x, 0.06), t);
  } else if (shape == 6u) {
    coverage = streakCover(in.local);
  } else if (shape == 7u) {
    coverage = chipCover(in.local);
  } else {
    let edge = max(abs(in.local.x), abs(in.local.y));
    coverage = 1.0 - smoothstep(1.0 - soft, 1.0, edge);
  }
  // Soft against the scene behind it (depthFade): its cover fades out as the surface there comes within that many metres.
  if (s.up.w > 0.0) {
    let scene = textureLoad(sceneDepth, vec2i(in.position.xy), 0);
    if (scene > 0.0) { coverage *= clamp((linearDepth(scene) - linearDepth(in.position.z)) / s.up.w, 0.0, 1.0); }
  }
  // Premultiplied for both blends; its alpha is its cover (an added sprite's colour ignores it; the lit frame's alpha
  // loses it). Unlit, its colour is display light, and what it adds eases under the shoulder.
  let cover = color.a * coverage;
  var rgb = color.rgb * in.lighting * cover;
  if (s.right.w < 0.5) { rgb = select(unlitShoulder(rgb), rgb, s.center.w > 0.5) / light.params.x; }
  return vec4f(rgb, cover);
}
`, [viewModule, lightModule, space ? giSamplePaintedModule : giSampleModule, unlitModule, particleShapeModule, volumeModule]); }
const spriteModule = spriteShader(false), spriteSpaceModule = spriteShader(true);

export class Forward {
  private readonly sprites: Float32Array = new Float32Array(SPRITE_CAPACITY * SPRITE_FLOATS);
  private readonly spriteBuffer: GPUBuffer;
  private readonly counts = { alpha: 0, add: 0, rings: 0 };
  private readonly queued: Sprite[] = [];
  /** This frame's drapes' corners (x, y, z each), and each drape's draw: its sprite, first corner, corners and whether it adds. */
  private readonly drapes = new Float32Array(DRAPE_CAPACITY * 3);
  private readonly drapeDraws: number[] = [];
  /** The sprites' bind group for each depth target they are drawn over (a volume reads the scene's depth). */
  private spriteGroups = new WeakMap<GPUTexture, GPUBindGroup>();

  private constructor(
    private readonly device: GPUDevice,
    private readonly pipelines: { glass: GPURenderPipeline; alpha: GPURenderPipeline; add: GPURenderPipeline; spaceGlass: GPURenderPipeline; spaceAlpha: GPURenderPipeline; spaceAdd: GPURenderPipeline },
    private readonly groups: { glass: GPUBindGroup; spriteLight: GPUBindGroup },
    spriteBuffer: GPUBuffer,
    private readonly fxLayer: (name: string) => number,
    private readonly screensLayer: (name: string) => number,
    private readonly glassEntries: GPUBindGroupEntry[],
    private readonly spriteEntries: GPUBindGroupEntry[],
    private readonly drapeBuffer: GPUBuffer,
  ) {
    this.spriteBuffer = spriteBuffer;
  }

  static async create(device: GPUDevice, inputs: {
    viewLayout: GPUBindGroupLayout; surfaceLayout: GPUBindGroupLayout; giLayout: GPUBindGroupLayout;
    refs: GPUBuffer; triangles: GPUBuffer; light: GPUBuffer; fx: GPUTextureView; fxLayer: (name: string) => number;
    screens: GPUTextureView; screensLayer: (name: string) => number;
    staticShadow: GPUTexture; shadowCompare: GPUSampler;
    standingDepth: GPUTexture; standingFrames: GPUBuffer;
  }): Promise<Forward> {
    const { VERTEX: V, FRAGMENT: F } = GPUShaderStage;
    const glassLayout = device.createBindGroupLayout({
      label: "glass",
      entries: [
        { binding: 0, visibility: V, buffer: { type: "read-only-storage" } }, { binding: 1, visibility: V | F, buffer: { type: "uniform" } },
        { binding: 2, visibility: F, texture: { sampleType: "uint" } }, { binding: 3, visibility: F, buffer: { type: "read-only-storage" } },
        { binding: 4, visibility: V, buffer: { type: "read-only-storage" } },
      ],
    });
    const spriteLayout = device.createBindGroupLayout({
      label: "sprites",
      entries: [
        { binding: 0, visibility: V | F, buffer: { type: "read-only-storage" } },
        { binding: 1, visibility: F, texture: { viewDimension: "2d-array" } },
        { binding: 2, visibility: F, sampler: { type: "filtering" } },
        { binding: 3, visibility: F, texture: { viewDimension: "2d-array" } },
        { binding: 4, visibility: F, texture: { sampleType: "depth" } },
        { binding: 5, visibility: V, buffer: { type: "read-only-storage" } },
      ],
    });
    const spriteLightLayout = device.createBindGroupLayout({
      label: "sprite light",
      entries: [
        { binding: 0, visibility: V | F, buffer: { type: "uniform" } },
        { binding: 1, visibility: V, texture: { sampleType: "depth" } },
        { binding: 2, visibility: V, sampler: { type: "comparison" } },
      ],
    });
    const [glass, sprite, glassSpace, spriteSpace] = await Promise.all([
      shaderModule(device, "glass", compose("", [glassModule])),
      shaderModule(device, "sprites", compose("", [spriteModule])),
      shaderModule(device, "space glass", compose("", [glassSpaceModule])),
      shaderModule(device, "space sprites", compose("", [spriteSpaceModule])),
    ]);
    // The lit frame's alpha is the share of each pixel no effect covers (the temporal pass's test for what moves of its
    // own): the lighting pass writes 1, each sprite takes its cover off it, glass leaves it.
    const premultiplied: GPUBlendState = { color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }, alpha: { srcFactor: "zero", dstFactor: "one-minus-src-alpha" } };
    const additive: GPUBlendState = { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "zero", dstFactor: "one-minus-src-alpha" } };
    const depth: GPUDepthStencilState = { format: "depth32float", depthWriteEnabled: false, depthCompare: "greater" };
    const spritePipeline = (blend: GPUBlendState, module = sprite) => device.createRenderPipelineAsync({
      label: "sprites", layout: device.createPipelineLayout({ bindGroupLayouts: [inputs.viewLayout, spriteLayout, spriteLightLayout, inputs.giLayout] }),
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format: HDR_FORMAT, blend }] },
      primitive: { topology: "triangle-list" }, depthStencil: depth,
    });
    const glassPipeline = (module: GPUShaderModule) => device.createRenderPipelineAsync({
      label: "glass", layout: device.createPipelineLayout({ bindGroupLayouts: [inputs.viewLayout, inputs.surfaceLayout, glassLayout, inputs.giLayout] }),
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format: HDR_FORMAT, blend: { color: premultiplied.color, alpha: { srcFactor: "zero", dstFactor: "one" } } }] },
      primitive: { topology: "triangle-list", cullMode: "none" }, depthStencil: depth,
    });
    const [glassDefault, alpha, add, spaceGlass, spaceAlpha, spaceAdd] = await Promise.all([
      glassPipeline(glass), spritePipeline(premultiplied), spritePipeline(additive),
      glassPipeline(glassSpace), spritePipeline(premultiplied, spriteSpace), spritePipeline(additive, spriteSpace),
    ]);
    const spriteBuffer = device.createBuffer({ label: "sprites", size: SPRITE_CAPACITY * SPRITE_FLOATS * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const glassEntries: GPUBindGroupEntry[] = [
      { binding: 0, resource: { buffer: inputs.refs } }, { binding: 1, resource: { buffer: inputs.light } },
      { binding: 2, resource: inputs.standingDepth.createView() }, { binding: 3, resource: { buffer: inputs.standingFrames } },
      { binding: 4, resource: { buffer: inputs.triangles } },
    ];
    const drapeBuffer = device.createBuffer({ label: "sprite drapes", size: DRAPE_CAPACITY * 3 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const spriteEntries: GPUBindGroupEntry[] = [
      { binding: 0, resource: { buffer: spriteBuffer } }, { binding: 1, resource: inputs.fx },
      { binding: 2, resource: device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" }) },
      { binding: 3, resource: inputs.screens }, { binding: 5, resource: { buffer: drapeBuffer } },
    ];
    return new Forward(device, { glass: glassDefault, alpha, add, spaceGlass, spaceAlpha, spaceAdd }, {
      glass: device.createBindGroup({
        layout: glassLayout,
        entries: glassEntries,
      }),
      spriteLight: device.createBindGroup({
        layout: spriteLightLayout,
        entries: [
          { binding: 0, resource: { buffer: inputs.light } }, { binding: 1, resource: inputs.staticShadow.createView() },
          { binding: 2, resource: inputs.shadowCompare },
        ],
      }),
    }, spriteBuffer, inputs.fxLayer, inputs.screensLayer, glassEntries, spriteEntries, drapeBuffer);
  }

  /** The effects or screens array was remade larger (textures.ts TextureArray): the sprites read the new one. */
  bindFx(fx: GPUTextureView, screens: GPUTextureView): void {
    this.spriteEntries[1] = { binding: 1, resource: fx };
    this.spriteEntries[3] = { binding: 3, resource: screens };
    this.spriteGroups = new WeakMap();
  }

  /** The sprites' bind group over the depth target `depth` (the pass's own, read only), made once for each. */
  private spriteGroup(depth: GPUTexture): GPUBindGroup {
    let group = this.spriteGroups.get(depth);
    if (!group) {
      group = this.device.createBindGroup({ layout: this.pipelines.alpha.getBindGroupLayout(1), entries: [...this.spriteEntries, { binding: 4, resource: depth.createView() }] });
      this.spriteGroups.set(depth, group);
    }
    return group;
  }

  /** Rebind only on atlas replacement, not each frame. */
  placeStandingBaked(atlas: GPUTexture, table: GPUBuffer): void {
    this.glassEntries[2] = { binding: 2, resource: atlas.createView() };
    this.glassEntries[3] = { binding: 3, resource: { buffer: table } };
    this.groups.glass = this.device.createBindGroup({ layout: this.pipelines.glass.getBindGroupLayout(2), entries: this.glassEntries });
  }

  /** A renderer retains its layer's references even while another renderer selects the shared world's other layer. */
  bindRefs(refs: GPUBuffer, triangles: GPUBuffer): void {
    this.glassEntries[0] = { binding: 0, resource: { buffer: refs } };
    this.glassEntries[4] = { binding: 4, resource: { buffer: triangles } };
    this.groups.glass = this.device.createBindGroup({ layout: this.pipelines.glass.getBindGroupLayout(2), entries: this.glassEntries });
  }

  /** Queues a sprite for this frame. */
  add(sprite: Sprite): void {
    if (this.queued.length < SPRITE_CAPACITY) this.queued.push(sprite);
  }
  /** Forgets this frame's queued sprites (a frame the renderer skipped). */
  clear(): void {
    this.queued.length = 0;
  }

  /**
   * Uploads this frame's sprites (blended first, then added, added rings, and the drapes last, each drawn on its own)
   * and forgets them for the next frame.
   */
  private upload(): void {
    let alpha = 0, rings = 0, drapes = 0;
    for (const sprite of this.queued) {
      if (sprite.shape === "drape") drapes++;
      else if (sprite.blend === "alpha") alpha++;
      else if (sprite.shape === "ring") rings++;
    }
    const add = this.queued.length - alpha - rings - drapes;
    this.counts.alpha = alpha; this.counts.add = add; this.counts.rings = rings;
    let alphaAt = 0, addAt = alpha, ringAt = alpha + add, drapeAt = alpha + add + rings, corners = 0;
    const data = this.sprites, draws = this.drapeDraws;
    draws.length = 0;
    for (const s of this.queued) {
      let first = 0;
      if (s.shape === "drape") {
        const vertices = s.drape?.vertices ?? 0;
        if (corners + vertices > DRAPE_CAPACITY) continue;
        const from = s.drape!.positions, at = corners * 3;
        for (let k = 0; k < vertices * 3; k++) this.drapes[at + k] = from[k]!;
        first = corners;
        corners += vertices;
        draws.push(drapeAt, first, vertices, s.blend === "add" ? 1 : 0);
      }
      const o = (s.shape === "drape" ? drapeAt++ : s.blend === "alpha" ? alphaAt++ : s.shape === "ring" ? ringAt++ : addAt++) * SPRITE_FLOATS;
      data[o] = s.center[0]; data[o + 1] = s.center[1]; data[o + 2] = s.center[2]; data[o + 3] = s.blend === "alpha" ? 1 : 0;
      data[o + 4] = s.right[0]; data[o + 5] = s.right[1]; data[o + 6] = s.right[2]; data[o + 7] = s.lit ? 1 : 0;
      data[o + 8] = s.up[0]; data[o + 9] = s.up[1]; data[o + 10] = s.up[2]; data[o + 11] = s.shape === "drape" ? 0 : s.depthFade ?? 0;
      data.set(s.color, o + 12);
      data[o + 16] = s.shape === "flame" ? s.root ?? 0 : s.uv?.[0] ?? 0; data[o + 17] = s.uv?.[1] ?? 0; data[o + 18] = s.uv?.[2] ?? 1; data[o + 19] = s.uv?.[3] ?? 1;
      data[o + 20] = s.texture ? s.shape === "screen" ? this.screensLayer(s.texture) : this.fxLayer(s.texture) : 0; data[o + 21] = SPRITE_SHAPES[s.shape];
      data[o + 22] = s.shape === "drape" ? first : s.param ?? 0; data[o + 23] = s.softness ?? 0.1;
    }
    if (drapeAt) this.device.queue.writeBuffer(this.spriteBuffer, 0, data, 0, drapeAt * SPRITE_FLOATS);
    if (corners) this.device.queue.writeBuffer(this.drapeBuffer, 0, this.drapes, 0, corners * 3);
    this.queued.length = 0;
  }

  /**
 * Draws the glass (the camera's `view`'s glass draw), the sprites and then `particles` (drawn into the same pass,
 * sharing its view and probes) into `hdr`, depth-tested against the scene, over the frame's `size` (its active rect).
   */
  draw(
    frame: Frame, groups: { view: GPUBindGroup; surface: GPUBindGroup; gi: GPUBindGroup }, hdr: GPUTexture, depth: GPUTexture, view: View,
    size: readonly [number, number], particles: (pass: GPURenderPassEncoder) => void, space = false,
  ): void {
    this.upload();
    const { alpha, add, rings } = this.counts;
    frame.render("forward", {
      colorAttachments: [{ view: hdr.createView(), loadOp: "load", storeOp: "store" }],
      depthStencilAttachment: { view: depth.createView(), depthReadOnly: true },
    }, pass => {
      pass.setViewport(0, 0, size[0], size[1], 0, 1);
      pass.setScissorRect(0, 0, size[0], size[1]);
      pass.setBindGroup(0, groups.view);
      pass.setBindGroup(3, groups.gi);
      const glass = view.regions[REGION.glass]!;
      if (glass) {
        pass.setPipeline(space ? this.pipelines.spaceGlass : this.pipelines.glass);
        pass.setBindGroup(1, groups.surface);
        pass.setBindGroup(2, this.groups.glass);
        pass.drawIndirect(view.args, DRAW.glass * 5 * 4);
      }
      const draws = this.drapeDraws;
      if (alpha || add || rings || draws.length) {
        pass.setBindGroup(1, this.spriteGroup(depth));
        pass.setBindGroup(2, this.groups.spriteLight);
      }
      // The drapes first: they lie on the ground, under whatever else plays there.
      for (let i = 0; i < draws.length; i += 4) {
        pass.setPipeline(draws[i + 3] ? space ? this.pipelines.spaceAdd : this.pipelines.add : space ? this.pipelines.spaceAlpha : this.pipelines.alpha);
        pass.draw(draws[i + 2]!, 1, 0, draws[i]!);
      }
      if (alpha) {
        pass.setPipeline(space ? this.pipelines.spaceAlpha : this.pipelines.alpha);
        pass.draw(6, alpha, 0, 0);
      }
      // Added light sums in any order: the rings, drawn as their bands (RING_SIDES), go last in a draw of their own.
      if (add || rings) pass.setPipeline(space ? this.pipelines.spaceAdd : this.pipelines.add);
      if (add) pass.draw(6, add, 0, alpha);
      if (rings) pass.draw(RING_SIDES * 6, rings, 0, alpha + add);
      particles(pass);
    });
  }
}
