// The lighting pass: the G-buffer lit by the sun through its maps, the probes and the local lights (a lacquered
// surface's clear coat over its paint: coat.ts), then the room's air; what a pass the
// preset skipped would have given is left out (wgsl.ts `PASS_BITS`).
import { BAKE_KEY_SCALE } from "./bake-format";
import { BAKED_LIT, BAKED_LIVE, BAKED_NONE, bakedLightingModule } from "./baked";
import { coatModule } from "./coat";
import { figureShadowModule } from "./figure-shadows";
import { giSampleModule, giSamplePaintedModule } from "./gi";
import { gbufferModule } from "./gbuffer";
import { AIR_BOXES, AIR_BOX_FLOATS } from "./light-field";
import { roomMapModule } from "./room-map";
import { localLightingModule } from "./lights";
import { PET_FUR } from "./material";
import { TONE_GAIN } from "./present";
import { wgsl } from "./shader";
import { SUN_CASCADES } from "./shadows";
import type { LitMass } from "./sky-exposure";
import type { SkyView } from "./space";
import { HDR_FORMAT } from "./targets";
import { colorModule, lightModule, noiseModule, PASS_BITS, sceneModule, viewModule } from "./wgsl";
import type { Vec3 } from "./math";
import { entry } from "./view";
import { WATER, WATER_SUN_RANGE } from "./water";
import { spaceLightModule, spaceOcclusionModule } from "./space-light";
import { standingBakeModule } from "./standing-bake-gpu";
import { linearColor, SUN_COLOR } from "../shared/look";
import { FIGURE_LIGHT, figureIrradiance } from "../shared/figure-light";

const vec3 = (v: readonly number[]) => `vec3(${v.join(", ")})`;

/** `up` defaults to +y; a ship's camera rolls with it. */
export interface Camera {
  eye: Vec3; target: Vec3; up?: Vec3; fovY: number; near: number;
  /** Inspection cameras only: vertical span in metres and finite far plane, both reversed-Z. */
  orthographic?: { height: number; far: number };
}

/** The light a frame is drawn under: the view's look (look.ts `RoomLook`, `lightingOf`) and where the moving shadows fall. */
export interface Lighting {
  sunDirection: Vec3;
  sunColor: Vec3;
  /** How much of the sky's light (Earthshine, the sun's halo) fills the shade of surfaces outside the probes. */
  skyFill: number;
  /**
   * Open ground's own light: what its sunlit floor throws back up onto whatever stands on it, the fill on a face
   * turned from the sky (linear, the sun's units; a wall takes half of it, an underside all). Absent off open ground.
   */
  groundBounce?: Vec3;
  /**
 * A view lit by its own lamps (the creation menu's portrait): every lamp is taken, none culled to the few in view (the
 * GL renderer's open-space lamps); absent at the helm.
 */
  everyLamp?: true;
  /** The bodies' sun per the surfaces': exposure-referenced by lightingOf, independent of a room's surface key. */
  bodyLight?: number;
  /** The look's exposure: fixed per place, the frame shows at it (no metering). */
  exposure: number;
  accent: Vec3;
  /** Spatial focus for moving-caster shadows; their detail is the player's, their coverage fixed (shadows.ts SUN_COVERAGE). */
  shadowCenter: Vec3;
  /** Open space's focus ship's bounding radius (m): its scene's geometry, which sizes the shadow cascades. Absent on the ground. */
  shadowRadius?: number;
  /**
 * Open space's standing caster union and moving receiver neighborhood; null with no relevant casters,
 * absent off open space (the static map then covers every static caster).
 */
  standing?: StandingShadow | null;
  /** Whether a figure's shadow also dims the lamps' and the bounce's light along its whole length (figure-key.ts: rooms and cabins; not open space or the helm). */
  figureDimming?: boolean;
  /** Whether the figures take their staging lights (shared/figure-light.ts: rooms and cabins; not open space, the helm or the creation portrait). */
  figureLight?: boolean;
  /** The sun, the stars and the bodies as seen from the eye (space.ts `skyFrom`). */
  sky: SkyView;
  /**
   * Open space's view adaptation (sky-exposure.ts): present only where the eye adapts to what its view holds, with the
   * lit structures' bounds about the origin. Absent on the ground, where the sky shows at a fixed light.
   */
  adaptation?: { masses: readonly LitMass[] };
  /** Authoritative server milliseconds for Earth rotation and weather; fixture pages fall back to their frame clock. */
  skyTime?: number;
  /** The share of the bloom chain mixed over the exposed frame (look.ts `RoomLook.bloom`). */
  bloom: number;
  /**
   * The look's grade over the tone-mapped frame (look.ts `Grade`; present.ts `graded`): its contrast and saturation,
   * and what its shadows and highlights are multiplied by (linear, each of luminance 1). Absent: none.
   */
  grade?: { contrast: number; saturation: number; shadows: Vec3; highlights: Vec3 };
}

/**
 * Standing caster bounds and receiver bounds about the floating origin (metres). The receiver footprint fixes XY
 * resolution; the caster union extends only sunward depth. Version changes when geometry or the origin changes.
 */
export interface StandingShadow { min: Vec3; max: Vec3; receiverMin: Vec3; receiverMax: Vec3; version: number }

/** The part of the lighting a look sets: everything but where the sun stands, where the shadows fall and what the sky holds. */
export type Look = Omit<Lighting, "sunDirection" | "shadowCenter" | "shadowRadius" | "standing" | "sky" | "skyTime">;

/**
 * The light uniform (wgsl.ts `Light`): five vectors, the two sun matrices, the passes that ran, the
 * light field, its air, the static map's strength, open space's wider sun cascades and the air's boxes.
 */
export const LIGHT_FLOATS = 104 + AIR_BOXES * AIR_BOX_FLOATS;

/** A sun map's fit (shadows.ts): its matrix, its texel and its depth range in metres. */
interface MapFit { matrix: Float32Array; texel: number; depthRange: number }

/**
 * Packs the light uniform into `data` (LIGHT_FLOATS floats). `ran`: the passes that run this frame (wgsl.ts `PASS_BITS`);
 * `spaceLight`: the space-light prototype's switches (space-light.ts `spaceLightBits`); `staticStrength`: binary
 * availability of the static map (shadows.ts `SunShadows.strength`); `cascadeFits`: open space's wider cascades
 * (shadows.ts SUN_CASCADES) when they were drawn, else null.
 */
export function packLight(data: Float32Array, lighting: Lighting, frame: {
  toSun: Vec3; sunTan: number; seconds: number; debugView: number; staticFit: MapFit; movingFit: MapFit;
  cascadeFits: readonly MapFit[] | null; staticStrength: number;
  ran: Readonly<Record<keyof typeof PASS_BITS, boolean>>; pcss: boolean; temporal: boolean; field: readonly [number, number, number, number]; spaceLight: number;
  /** The light field's air (light-field.ts `LightFieldMap.air`). */
  air: { readonly count: number; readonly boxes: Float32Array };
}, words: Uint32Array): void {
  const d = data;
  d[0] = frame.toSun[0]; d[1] = frame.toSun[1]; d[2] = frame.toSun[2]; d[3] = frame.sunTan;
  d[4] = lighting.sunColor[0]; d[5] = lighting.sunColor[1]; d[6] = lighting.sunColor[2]; d[7] = lighting.bodyLight ?? 1;
  d[8] = lighting.exposure; d[9] = frame.seconds; d[10] = frame.debugView; d[11] = lighting.figureLight ? 1 : 0;
  d[12] = lighting.accent[0]; d[13] = lighting.accent[1]; d[14] = lighting.accent[2]; d[15] = lighting.skyFill;
  d[16] = frame.staticFit.texel; d[17] = frame.movingFit.texel; d[18] = frame.staticFit.depthRange; d[19] = frame.movingFit.depthRange;
  d.set(frame.staticFit.matrix, 20);
  d.set(frame.movingFit.matrix, 36);
  let bits = 0;
  for (const pass in PASS_BITS) {
    const name = pass as keyof typeof PASS_BITS;
    if (frame.ran[name]) bits |= PASS_BITS[name];
  }
  words[52] = bits; words[53] = frame.pcss ? 1 : 0; words[54] = frame.spaceLight; words[55] = frame.temporal ? 1 : 0;
  d.set(frame.field, 56);
  const bounce = lighting.groundBounce;
  d[60] = frame.air.count; d[61] = bounce?.[0] ?? 0; d[62] = bounce?.[1] ?? 0; d[63] = bounce?.[2] ?? 0;
  d[64] = frame.staticStrength; d[65] = 0; d[66] = 0; d[67] = 0;
  d.set(frame.air.boxes, 104);
  const cascades = frame.cascadeFits;
  d[68] = cascades ? 1 : 0; d[69] = cascades?.[0]?.texel ?? 1; d[70] = cascades?.[1]?.texel ?? 1; d[71] = 0;
  if (cascades) for (let layer = 0; layer < cascades.length; layer++) d.set(cascades[layer]!.matrix, 72 + 16 * layer);
}

/**
 * The painted terminator: where the sun's light meets the shade (a turning form, a shadow's
 * painted step) a painter warms and saturates it. `tint` is the sun's colour at the band's middle as a per-channel
 * gain; the band lies where the lit share (the ramped sun × the eased Lambert) is under `band`, and peaks, `gain` of
 * the way to `tint`, at half of it: a narrow warm line at the edge, never over the whole pool.
 */
const TERMINATOR = { tint: [1.0, 0.62, 0.34], gain: 0.6, band: 0.3 } as const;
/**
 * Earth's light on every surface: the sun's diffuse eased as Earth's day side is
 * (Lambert^`wrap`, sky-view.ts), so a turning form keeps its paint toward the terminator; and the shade deep in its
 * own colour, never grey: the paint under the probes' light at `shadeChroma` of its chroma.
 */
const PAINTED_LIGHT = { wrap: 0.8, shadeChroma: 1.3 } as const;
/**
 * The highlight shoulder: all of a surface's light, the sun (its diffuse and its specular),
 * the bounce and the lamps (the bake's and the clustered lights'), as the present pass will expose them (the look's
 * exposure × TONE_GAIN), eased past `knee` toward `top` with their hue kept. PBR Neutral starts to roll a channel to
 * white at 0.76; under the shoulder a sun pool keeps the deck's colour. The sun's specular is inside it: outside, a
 * deck seen toward the sun (the Garden's windows) washed its pools and the figures in them to white (floor crop: 6.9%
 * of pixels over 0.9 luma → 0.01%). The lamps are too: outside, they lifted what the sun lit past the shoulder where a
 * room is lamp-keyed, so the Heavy Lift Bay's deck and gallery under its sun washed toward white (review views: 2.7%
 * of pixels with a clipped channel → 0.7%, the rest its lamps' own faces).
 */
export const SHOULDER = { knee: 0.55, top: 0.76 } as const;
/**
 * The share of a pixel's light a changing light (lights.ts CHANGING_FRAMES) must give for the pixel to keep no
 * still-view hold (temporal.ts STILL): below it, the light's change is under a code.
 */
const CHANGING_SHARE = 0.01;
/**
 * Earth's coastline on geometry (painted edges): where a form turns, a light line on the
 * crest and a coloured line in the groove. The turn is read from the depth's curvature across `offset` pixels each
 * way in four directions (the change of slope where faces meet: Δ tan of the surface's angle to the view, about 0.5
 * for a 45° bevel seen square on), faded in over `from`–`to`; a neighbour more than `jump` pixel footprints off the
 * surface's plane is another surface (a silhouette) and draws none. It is gated by the stored normals turning as much
 * (1 − N·N' across the pixel over `normalTurn`), so a smooth-shaded curve's facets (the ship's hull, a revolved cove)
 * draw no rings, and a sheet's normal map without a turn in depth draws nothing (the sheets paint their own seams).
 * `light`: the crest's gain on the paint (and `lift`, linear, so dark enamel and metal catch it too), at most `cap` of
 * the way to white. Matte surfaces tint and attenuate the additive lift by MATTE_LIGHT, not the multiplicative gain.
 * `crease`: how far the groove goes to `deep` of the paint's value in its own hue deepened by `chroma` and warmed by
 * `tint`, never black. Past `fade` metres ([start, end]) the lines thin out.
 */
const EDGES = {
  offset: 1, from: 0.06, to: 0.35, jump: 14, normalTurn: [0.01, 0.05], light: 0.6, lift: 0.04, cap: 0.5, crease: 0.75,
  deep: 0.45, chroma: 1.6, tint: [1.08, 0.97, 0.88], fade: [25, 70],
} as const;
/**
 * Uncoated rough dielectrics (rubber, cloth, leather, stone) absorb painted edge lift and grazing light in their own
 * colour. Below `white` linear albedo each channel scales with the paint; above it the existing painted light stays.
 * `roughness` eases the rule in between glossy glass and matte, without adding a material-family G-buffer target.
 * Lacquer and bare metal retain their reflective edge, including dark paint; their finish is not a diffuse tint.
 */
export const MATTE_LIGHT = { white: 0.08, roughness: [0.3, 0.6] } as const;

// Compile the shipped expression tree separately: Apple's f16 compiler reassociates even switched-off additions.
function lightingShader(prototype: boolean) { return wgsl("lighting", /* wgsl */ `
enable f16;
/**
 * The paint and its light (vec3p, fp) run in f16, as the G-buffer and the lit frame hold them; what needs range stays
 * f32: positions, depth, the shadows' coordinates and marches, the probes' sampling, and the GGX lobes until the
 * shoulder eases them (a smooth surface's sun peaks past f16's 65504).
 */
alias vec3p = vec3h;
alias fp = f16;
const FIGURE_KEY = ${vec3(figureIrradiance("key"))};
const FIGURE_KEY_TOWARD = ${vec3(FIGURE_LIGHT.key.toward)};
const FIGURE_KEY_WRAP = ${FIGURE_LIGHT.key.wrap};
const FIGURE_KEY_GLOSS = ${FIGURE_LIGHT.key.gloss};
const FIGURE_RIM = ${vec3(figureIrradiance("rim"))};
const FIGURE_RIM_TOWARD = ${vec3(FIGURE_LIGHT.rim.toward)};
const FIGURE_RIM_WRAP = ${FIGURE_LIGHT.rim.wrap};
const FIGURE_RIM_EDGE = ${FIGURE_LIGHT.rim.edge};
const FIGURE_RIM_SHEEN = ${FIGURE_LIGHT.rim.sheen};
const TERMINATOR_TINT = vec3(${TERMINATOR.tint.join(", ")});
const TERMINATOR_GAIN = ${TERMINATOR.gain};
const TERMINATOR_BAND = ${TERMINATOR.band};
const SUN_WRAP = ${PAINTED_LIGHT.wrap};
const FUR_WRAP = ${PET_FUR.wrap};
const FUR_TERMINATOR = ${TERMINATOR.gain * PET_FUR.terminator};
const FUR_THROUGH = ${PET_FUR.through};
const FUR_PAST = ${PET_FUR.past};
const FUR_TINT = ${vec3(PET_FUR.tint)};
const FUR_WARMTH = ${PET_FUR.warmth};
const FUR_LIFT = ${PET_FUR.lift};
const FUR_OPEN = ${PET_FUR.open};
const SHADE_CHROMA = ${PAINTED_LIGHT.shadeChroma};
const SHOULDER_KNEE = ${SHOULDER.knee};
const SHOULDER_TOP = ${SHOULDER.top};
const EXPOSED = ${TONE_GAIN};
/** The least weight of half-resolution texels on a pixel's own surface whose probe light it takes (\`ambientAt\`). */
const GATHER_LEAST = 0.1;
@group(2) @binding(0) var depthTex: texture_depth_2d;
@group(2) @binding(1) var gbuffer: texture_2d_array<u32>;
@group(2) @binding(3) var gatheredTex: texture_2d_array<f32>;
@group(2) @binding(4) var staticShadow: texture_depth_2d;
@group(2) @binding(5) var dynamicShadow: texture_depth_2d;
@group(2) @binding(6) var shadowCompare: sampler_comparison;
@group(2) @binding(7) var pointClamp: sampler;
@group(2) @binding(8) var<uniform> light: Light;
@group(2) @binding(9) var output: texture_storage_2d<${HDR_FORMAT}, write>;
@group(2) @binding(10) var linearClamp: sampler;
// The bake's atlases, read at the packed G-buffer's baked texels.
@group(2) @binding(23) var bakedTex: texture_2d_array<u32>;
// The temporal pass's image of the frame before (scene light, the display's size): what open water reflects.
@group(2) @binding(29) var previousLight: texture_2d<f32>;
@group(2) @binding(30) var visibilityTex: texture_2d<u32>;
@group(2) @binding(31) var<storage, read> refs: array<vec4u>;
@group(2) @binding(32) var standingDepth: texture_2d<u32>;
@group(2) @binding(33) var<storage, read> standingFrames: array<StandingFrame>;
// The sun's wider cascades (shadows.ts SUN_CASCADES), a layer each.
@group(2) @binding(34) var cascadeShadow: texture_depth_2d_array;
/** The sun's colour at a key of 1 (lighting.ts \`lightingOf\`): a baked surface's sun is this times the bake's key. */
const BAKED_SUN = ${vec3(linearColor(SUN_COLOR).map(c => c * 2.2))};
// The local lights (lights.ts) and the camera's clusters of them.
@group(2) @binding(14) var<storage, read> localLights: array<LocalLight>;
@group(2) @binding(15) var<storage, read> lightClusters: array<u32>;
// The figures' tiles (figure-shadows.ts): their atlas and where each lies.
@group(2) @binding(16) var figureAtlas: texture_depth_2d;
@group(2) @binding(20) var<storage, read> figureTiles: array<vec4u>;
// The lamps' shadow maps and which lamp reads which (lamp-shadows.ts), read through \`localLighting\` and \`bakedLight\`.
@group(2) @binding(18) var lampShadowMaps: texture_depth_2d_array;
@group(2) @binding(19) var<storage, read> shadowData: ShadowData;

/** SHOULDER: \`color\`'s brightest channel, as the present pass will expose it, eased past the knee with the hue kept. */
fn shoulder(color: vec3f) -> vec3p {
  let peak = max(color.r, max(color.g, color.b)) * light.params.x * EXPOSED;
  if (peak <= SHOULDER_KNEE) { return vec3p(color); }
  let room = SHOULDER_TOP - SHOULDER_KNEE;
  return vec3p(color * ((SHOULDER_KNEE + room * (1.0 - exp((SHOULDER_KNEE - peak) / room))) / peak));
}

/**
 * The figures' staging lights (shared/figure-light.ts) on an actor's surface: the key, a broad soft light from the
 * camera's side (its diffuse wrapped past the terminator, its highlight on the paint and on the lacquer over it no
 * tighter than its gloss), and the rim from behind the figure, where the surface turns from the eye. Each stands in
 * the camera's axes (the view matrix's rows: right, up, back toward the eye), unshadowed.
 */
fn figureLight(N: vec3f, V: vec3f, diffuse: vec3f, roughness: f32, f0: vec3f, coat: Coat) -> vec3f {
  let right = vec3f(view.view[0].x, view.view[1].x, view.view[2].x);
  let up = vec3f(view.view[0].y, view.view[1].y, view.view[2].y);
  let back = vec3f(view.view[0].z, view.view[1].z, view.view[2].z);
  let toKey = right * FIGURE_KEY_TOWARD.x + up * FIGURE_KEY_TOWARD.y + back * FIGURE_KEY_TOWARD.z;
  let toRim = right * FIGURE_RIM_TOWARD.x + up * FIGURE_RIM_TOWARD.y + back * FIGURE_RIM_TOWARD.z;
  let facing = dot(N, toKey);
  let lit = max(facing, 0.0);
  var key = diffuse * max((facing + FIGURE_KEY_WRAP) / (1.0 + FIGURE_KEY_WRAP), 0.0) + ggx(N, V, toKey, max(roughness, FIGURE_KEY_GLOSS), f0) * lit;
  if (coat.weight > 0.0) { key = key * coat.under + ggx(N, V, toKey, max(coat.roughness, FIGURE_KEY_GLOSS), vec3f(COAT_F0)) * lit * coat.weight; }
  let edge = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), FIGURE_RIM_EDGE);
  let rim = (diffuse + FIGURE_RIM_SHEEN) * (edge * clamp((dot(N, toRim) + FIGURE_RIM_WRAP) / (1.0 + FIGURE_RIM_WRAP), 0.0, 1.0));
  return FIGURE_KEY * key + FIGURE_RIM * rim;
}

/**
 * The air between the eye and a surface (light-field.ts \`airBetween\`), where the light field holds any: the rooms'
 * volumes it passes through, so a hazy room seen through a doorway shows its haze and standing in one does not fog a
 * clear room beyond the door. What it hides of the surface is 1 − e^(−optical depth); what it adds is its scattering
 * albedo times \`scatter\`, the light present at the surface (the bake's lamps and bounce, or the probes'), in scene
 * units, exposed with everything else.
 */
fn throughAir(color: vec3p, eye: vec3f, position: vec3f, scatter: vec3p) -> vec3p {
  if (light.air.x < 0.5) { return color; }
  let air = airBetween(eye, position);
  return mix(color, vec3p(air.rgb) * scatter, fp(1.0 - exp(-air.w)));
}

fn worldPosition(pixel: vec2i, depth: f32) -> vec3f {
  let ndc = vec2f((f32(pixel.x) + 0.5) * view.size.z * 2.0 - 1.0, 1.0 - (f32(pixel.y) + 0.5) * view.size.w * 2.0);
  let p = view.invViewProj * vec4f(ndc, depth, 1.0);
  return p.xyz / p.w;
}

/** A pixel's uv in the half-resolution targets (ambient occlusion, reflections), clamped to the texels the frame drew. */
fn halfUv(pixel: vec2i) -> vec2f {
  let rect = ceil(view.size.xy * 0.5);
  return clamp((vec2f(pixel) + 0.5) * 0.5, vec2f(0.5), rect - 0.5) / vec2f(textureDimensions(gatheredTex));
}

/**
 * The ambient occlusion at a full-resolution pixel from the half-resolution GTAO: its four nearest texels weighed
 * bilinearly and by how near each one's depth lies to the pixel's, so an outline (a boot on the deck) neither takes
 * the occlusion of the floor behind it nor gives its own away. The visibility, and the bent normal (N where the texels
 * disagree with the surface). With them the probes' light the same texels read (indirect.ts), weighed as much and
 * by how near each one's bent normal turns to N: \`gathered\`, the weight of the texels on this pixel's surface, is
 * under GATHER_LEAST where none lies on it (a thin rail before a wall, a crease), and the pixel reads the probes itself.
 * \`sky\`: the share of the sky the reflection left out (gi.ts GiPair), which the pixel reads sharp itself.
 */
struct Ambient { visibility: f32, bent: vec3f, indirect: vec3p, reflected: vec3p, sky: f32, gathered: f32 }
fn ambientAt(pixel: vec2i, depth: f32, N: vec3f) -> Ambient {
  if (!passRan(PASS_AO)) { return Ambient(1.0, N, vec3p(0.0), vec3p(0.0), 0.0, 0.0); }
  // The probes' light the occlusion's texels read (indirect.ts), where that pass ran (not in a baked scene).
  let gather = passRan(PASS_INDIRECT);
  let z = linearDepth(depth);
  let last = vec2i(ceil(view.size.xy * 0.5)) - 1;
  let at = (vec2f(pixel) + 0.5) * 0.5 - 0.5;
  let base = vec2i(floor(at));
  let f = at - floor(at);
  var visibility = 0.0;
  var bent = vec3f(0.0);
  var total = 0.0;
  var indirect = vec3f(0.0);
  var reflected = vec3f(0.0);
  var sky = 0.0;
  var gathered = 0.0;
  var nears: array<f32, 4>;
  var turns: array<vec3f, 4>;
  for (var k = 0; k < 4; k++) {
    let corner = vec2i(k & 1, k >> 1);
    let texel = textureLoad(gatheredTex, clamp(base + corner, vec2i(0), last), i32(light.staticStrength.y), 0);
    let bilinear = mix(1.0 - f, f, vec2f(corner));
    let apart = (texel.a - z) / (0.05 * z);
    let near = bilinear.x * bilinear.y * exp(-apart * apart);
    let w = near + bilinear.x * bilinear.y * 1e-4;
    let turn = giOctDecode(texel.rg);
    visibility += texel.b * w;
    bent += turn * w;
    total += w;
    nears[k] = near;
    turns[k] = turn;
  }
  // A loop of its own under the pass's bit: a small conditional read inside the loop above is if-converted, and every
  // pixel of a baked scene (no indirect pass) would pay for reads it never uses.
  if (gather) {
    for (var k = 0; k < 4; k++) {
      let texelAt = clamp(base + vec2i(k & 1, k >> 1), vec2i(0), last);
      let g = nears[k] * pow(max(dot(turns[k], N), 0.0), 8.0);
      if (g > 0.0) {
        indirect += textureLoad(gatheredTex, texelAt, i32(light.staticStrength.z), 0).rgb * g;
        let mirrored = textureLoad(gatheredTex, texelAt, i32(light.staticStrength.z) + 1, 0);
        reflected += mirrored.rgb * g;
        sky += mirrored.a * g;
        gathered += g;
      }
    }
  }
  let share = 1.0 / max(gathered, 1e-8);
  return Ambient(visibility / total, select(N, normalize(bent), dot(bent, N) > 0.0), vec3p(indirect * share), vec3p(reflected * share), sky * share, gathered);
}

/** The share of cap \`b\` (cosine of its half-angle) that cap \`a\` covers, \`cosD\` apart (Oat and Sander's smooth fit). */
fn capOverlap(cosA: f32, cosB: f32, cosD: f32) -> f32 {
  let a = acos(cosA);
  let b = acos(cosB);
  let d = acos(clamp(cosD, -1.0, 1.0));
  return (1.0 - max(cosA, cosB)) / (1.0 - cosB) * (1.0 - smoothstep(abs(a - b), a + b, d));
}

/**
 * Specular occlusion from the bent normal's cone (Jimenez et al. 2016): the share of the reflection lobe (a cone
 * about R whose tangent is the GGX alpha, as the reflections' cones) inside the cone of open directions about B, whose
 * cosine-weighted solid angle is the visibility; over the same share for an open hemisphere about N, so an unoccluded
 * surface keeps all of its reflection at a grazing view.
 */
fn specularOcclusion(ambient: Ambient, visibility: f32, N: vec3f, R: vec3f, roughness: f32) -> f32 {
  let alpha = roughness * roughness;
  let cosLobe = min(inverseSqrt(1.0 + alpha * alpha), 0.98);
  let cosOpen = sqrt(clamp(1.0 - visibility, 0.0, 1.0));
  return clamp(capOverlap(cosOpen, cosLobe, dot(ambient.bent, R)) / max(capOverlap(0.0, cosLobe, dot(N, R)), 1e-3), 0.0, 1.0);
}

/** The golden angle as a rotation: a Vogel disc's next sample direction is the last one's, turned by it. */
const GOLDEN_TURN = mat2x2f(${Math.cos(2.39996323)}, ${Math.sin(2.39996323)}, ${-Math.sin(2.39996323)}, ${Math.cos(2.39996323)});

/**
 * The sun's visibility from one map, with contact-hardening penumbrae (PCSS): a blocker search sizes the filter from
 * how far the receiver lies behind its occluders, at the sun's angular radius.
 */
fn mapVisibility(map: texture_depth_2d, matrix: mat4x4f, texelMeters: f32, depthRange: f32, position: vec3f, normal: vec3f, rotation: f32) -> f32 {
  let biased = position + normal * texelMeters * 1.5 + light.sunDir.xyz * texelMeters;
  let clip = matrix * vec4f(biased, 1.0);
  let uv = clip.xy * vec2f(0.5, -0.5) + 0.5;
  if (any(uv <= vec2f(0.0)) || any(uv >= vec2f(1.0)) || clip.z <= 0.0 || clip.z >= 1.0) { return 1.0; }
  let size = vec2f(textureDimensions(map));
  let tanSun = light.sunDir.w;
  // Blocker search over the widest penumbra the map is asked for (a blocker 6 m away).
  let searchTexels = clamp(6.0 * tanSun / texelMeters, 2.0, 32.0);
  let first = vec2f(cos(rotation), sin(rotation));
  var turn = first;
  var blockers = 0.0;
  var blockerDepth = 0.0;
  for (var i = 0u; i < 12u; i++) {
    let r = sqrt((f32(i) + 0.5) / 12.0) * searchTexels;
    let depths = textureGather(map, pointClamp, uv + turn * r / size);
    turn = GOLDEN_TURN * turn;
    for (var k = 0u; k < 4u; k++) {
      if (depths[k] < clip.z) { blockers += 1.0; blockerDepth += depths[k]; }
    }
  }
  if (blockers == 0.0) { return 1.0; }
  let penumbraMeters = (clip.z - blockerDepth / blockers) * depthRange * tanSun;
  let filterTexels = clamp(penumbraMeters / texelMeters, 1.0, 32.0);
  var sum = 0.0;
  turn = first;
  for (var i = 0u; i < 16u; i++) {
    let r = sqrt((f32(i) + 0.5) / 16.0) * filterTexels;
    sum += textureSampleCompareLevel(map, shadowCompare, uv + turn * r / size, clip.z);
    turn = GOLDEN_TURN * turn;
  }
  return sum / 16.0;
}

/** A moving map's fixed small filter (Standard's and Low's moving map, the near cascade): a Vogel disc of compare taps a texel and a half across. */
fn mapVisibilityFixed(map: texture_depth_2d, matrix: mat4x4f, texelMeters: f32, position: vec3f, normal: vec3f, rotation: f32) -> f32 {
  let biased = position + normal * texelMeters * 1.5 + light.sunDir.xyz * texelMeters;
  let clip = matrix * vec4f(biased, 1.0);
  let uv = clip.xy * vec2f(0.5, -0.5) + 0.5;
  if (any(uv <= vec2f(0.0)) || any(uv >= vec2f(1.0)) || clip.z <= 0.0 || clip.z >= 1.0) { return 1.0; }
  let size = vec2f(textureDimensions(map));
  var turn = vec2f(cos(rotation), sin(rotation));
  var sum = 0.0;
  for (var i = 0u; i < 6u; i++) {
    let r = sqrt((f32(i) + 0.5) / 6.0) * 1.5;
    sum += textureSampleCompareLevel(map, shadowCompare, uv + turn * r / size, clip.z);
    turn = GOLDEN_TURN * turn;
  }
  return sum / 6.0;
}

/** The cascades' blend (shadows.ts SUN_CASCADES.band) in a map's uv: a share of its half width. */
const CASCADE_BAND = ${SUN_CASCADES.band * 0.5};

/** P's place in a sun map: its uv, its depth, and how far in from the map's nearest edge it stands (uv; 0.5 at the centre). */
fn sunMapAt(matrix: mat4x4f, P: vec3f) -> vec4f {
  let clip = matrix * vec4f(P, 1.0);
  let uv = clip.xy * vec2f(0.5, -0.5) + 0.5;
  return vec4f(uv, clip.z, min(min(uv.x, uv.y), min(1.0 - uv.x, 1.0 - uv.y)));
}

/** One of open space's wider cascades at P: the moving map's fixed filter (\`mapVisibilityFixed\`) at the layer's texel. */
fn cascadeLayer(layer: u32, position: vec3f, normal: vec3f, rotation: f32) -> f32 {
  let texel = select(light.cascade.y, light.cascade.z, layer == 1u);
  let at = sunMapAt(light.cascadeShadow[layer], position + normal * texel * 1.5 + light.sunDir.xyz * texel);
  if (at.w <= 0.0 || at.z <= 0.0 || at.z >= 1.0) { return 1.0; }
  let size = vec2f(textureDimensions(cascadeShadow));
  var turn = vec2f(cos(rotation), sin(rotation));
  var sum = 0.0;
  for (var i = 0u; i < 6u; i++) {
    let r = sqrt((f32(i) + 0.5) / 6.0) * 1.5;
    sum += textureSampleCompareLevel(cascadeShadow, shadowCompare, at.xy + turn * r / size, layer, at.z);
    turn = GOLDEN_TURN * turn;
  }
  return sum / 6.0;
}

/** Open space's wider cascades at P, each blending into the next over its edge band and the last into the unshadowed. */
fn cascadeVisibility(position: vec3f, normal: vec3f, rotation: f32) -> f32 {
  let inner = sunMapAt(light.cascadeShadow[0], position).w;
  var outer = 1.0;
  if (inner < CASCADE_BAND) {
    let edge = sunMapAt(light.cascadeShadow[1], position).w;
    if (edge > 0.0) { outer = mix(1.0, cascadeLayer(1u, position, normal, rotation), saturate(edge / CASCADE_BAND)); }
  }
  if (inner <= 0.0) { return outer; }
  return mix(outer, cascadeLayer(0u, position, normal, rotation), saturate(inner / CASCADE_BAND));
}

/**
 * The sun's visibility through the enabled static map and what moves over it (\`liveSunVisibility\`).
 */
fn sunVisibility(position: vec3f, normal: vec3f, rotation: f32) -> f32 {
  var visibility = 1.0;
  if (light.staticStrength.x > 0.0) { visibility = mapVisibility(staticShadow, light.staticShadow, light.shadow.x, light.shadow.z, position, normal, rotation); }
  if (visibility <= 0.0) { return 0.0; }
  return visibility * liveSunVisibility(position, normal, rotation);
}

/**
 * The sun's visibility past what moves: the moving casters' map and the tiles of the figures over P (each figure's
 * own, at about a pixel a texel, which the moving map leaves out). The moving map blends into its wider cascades
 * (shadows.ts SUN_CASCADES), at full strength wherever one reaches, the last into the unshadowed.
 */
fn liveSunVisibility(position: vec3f, normal: vec3f, rotation: f32) -> f32 {
  var visibility = 1.0;
  if (passRan(PASS_MOVING_SHADOWS)) {
    let edge = sunMapAt(light.dynamicShadow, position).w;
    var moving = 1.0;
    if (edge > 0.0) {
      if (light.passes.y == 0u) { moving = mapVisibilityFixed(dynamicShadow, light.dynamicShadow, light.shadow.y, position, normal, rotation); }
      else { moving = mapVisibility(dynamicShadow, light.dynamicShadow, light.shadow.y, light.shadow.w, position, normal, rotation); }
    }
    if (edge >= CASCADE_BAND) { visibility = moving; }
    else { visibility = mix(cascadeVisibility(position, normal, rotation), moving, saturate(edge / CASCADE_BAND)); }
  }
  if (visibility > 0.0 && passRan(PASS_FIGURE_SHADOWS)) { visibility *= figureVisibility(position, normal, rotation); }
  return visibility;
}

/**
 * The bake's light at a baked surface (normal N, seen along V, mirror direction R) from its light texel (\`texel\`,
 * unorm16 of the atlas): the bounce about N and about R, and the lamps' (diffuse with \`diffuse\`, and their GGX
 * highlight from the light's mean direction). The lamps' light is the bake's alone: no live shadow darkens it. A
 * normal-mapped N takes the texel's light by
 * (N·d + 0.5) / (1.5 w) (bake-format.ts \`direction\`). A lacquered surface (\`coat\`) takes the lamps' glint off its
 * coat from the same direction over what the coat passes, the coat's lobe widened by how far the light spreads about
 * it (the direction's length r as a von Mises-Fisher lobe, κ = (3r − r³) / (1 − r²), adding 2 / κ to α²),
 * so its crisp glint never stands where no lamp is.
 */
struct BakedLight { indirect: vec3f, reflected: vec3f, lamps: vec3f, air: vec3f }
fn bakedLight(texel: vec2u, N: vec3f, V: vec3f, R: vec3f, diffuse: vec3f, roughness: f32, f0: vec3f, coat: Coat) -> BakedLight {
  let uv = vec2f(texel) / 65535.0;
  let sample = sampleBakedLight(uv);
  let direction = sample.direction;
  ${prototype ? `var d = direction.xyz * 2.0 - 1.0;
  if (spaceBake.params.x != 0u) { d = spaceBakeWorldDirection(d); }` : "let d = direction.xyz * 2.0 - 1.0;"}
  let chart = max(1.5 * direction.w, 1e-3);
  let bounce = sample.indirect;
  let lampLight = sample.lamps * max(dot(N, d) + 0.5, 0.0) / chart;
  var lamps = diffuse * lampLight;
  var glint = vec3f(0.0);
  let reach = length(d);
  if (reach > 1e-3) {
    // The highlight from the light's mean direction: its irradiance back to the light along it, over the chart's own
    // facing (N·d = 1.5 w − 0.5), so a grazing texel's highlight does not blow up.
    let L = d / reach;
    let facing = max(dot(N, L), 0.0) / max((1.5 * direction.w - 0.5) / reach, 0.25);
    lamps += lampLight * ggx(N, V, L, roughness, f0) * facing;
    if (coat.weight > 0.0) {
      let r = min(reach, 0.999);
      let a2 = pow(coat.roughness, 4.0) + 2.0 * (1.0 - r * r) / (3.0 * r - r * r * r);
      glint = lampLight * ggx(N, V, L, sqrt(sqrt(a2)), vec3f(COAT_F0)) * facing * coat.weight;
    }
  }
  return BakedLight(bounce * max(dot(N, d) + 0.5, 0.0) / chart, bounce * max(dot(R, d) + 0.5, 0.0) / chart, lamps * coat.under + glint, sample.lamps + bounce);
}

/**
 * The normal's variance across a pixel for geometric specular antialiasing (Tokuyoshi and Kaplanyan 2019).
 * A quarter of the normal's squared change each way is its variance,
 * twice that added to α², at most COAT_AA. Each axis takes its gentler side, so a silhouette never widens the lobe
 * with the sky's normal. The coat and sharp sky reflections both need this footprint; choosing their
 * map level by material roughness alone undersamples reflected lights on distant curved surfaces.
 */
fn reflectionVariance(pixel: vec2i, N: vec3f) -> f32 {
  let last = vec2i(view.size.xy) - 1;
  var change = 0.0;
  for (var axis = 0; axis < 2; axis++) {
    let step = vec2i(1 - axis, axis);
    let a = gbufferNormal(gbuffer, clamp(pixel - step, vec2i(0), last)).xyz - N;
    let b = gbufferNormal(gbuffer, clamp(pixel + step, vec2i(0), last)).xyz - N;
    change += min(dot(a, a), dot(b, b));
  }
  return min(0.5 * change, COAT_AA);
}

${prototype ? `
/**
 * How much farther than in a room the painted lines (EDGES.fade) reach at P: SPACE_REACH outside the rooms, eased
 * in with the light field's outside share; 1 otherwise.
 */
fn paintedReach(P: vec3f, N: vec3f) -> f32 {
  if (!spaceLight(SPACE_SCALE)) { return 1.0; }
  if (light.field.w <= 0.0) { return SPACE_REACH; }
  return mix(1.0, SPACE_REACH, surfaceLook(P, N).outside);
}
` : ""}

/**
 * EDGES: the paint at \`pixel\` (depth \`here\`, reversed: nearer is larger) with its form's turn painted on. The reversed
 * depth is affine across a plane on screen, so its second difference is zero on every flat face and, over the depth
 * and the pixel's footprint, measures the change of slope where faces meet; the stored normals across the pixel say
 * whether the turn is a hard one.
 */
fn paintedEdges(pixel: vec2i, here: f32, albedo: vec3p, edgeLight: vec3p, distance: f32) -> vec3p {
  let near = 1.0 - smoothstep(${EDGES.fade[0]}.0, ${EDGES.fade[1]}.0, distance);
  if (near <= 0.0 || view.eye.w < 0.5) { return albedo; }
  let last = vec2i(view.size.xy) - 1;
  let footprint = 2.0 / (view.projection.y * view.size.y) * ${EDGES.offset}.0;
  var directions = array<vec2i, 4>(vec2i(1, 0), vec2i(0, 1), vec2i(1, 1), vec2i(1, -1));
  var turn = 0.0;
  var silhouettes = 0u;
  for (var k = 0; k < 4; k++) {
    let d = directions[k] * ${EDGES.offset};
    let a = textureLoad(depthTex, clamp(pixel - d, vec2i(0), last), 0) / here - 1.0;
    let b = textureLoad(depthTex, clamp(pixel + d, vec2i(0), last), 0) / here - 1.0;
    let reach = footprint * select(1.0, 1.41421, k >= 2);
    // Another surface (or the sky) beside this one: a silhouette, not a turn.
    if (max(abs(a), abs(b)) > reach * ${EDGES.jump}.0) { silhouettes |= 1u << u32(k); continue; }
    turn -= (a + b) * 0.5 / reach;
  }
  // An edge across the frame's axes meets two of the four directions square on and two at 45°: 1 + 2 / √2.
  turn = turn / 2.414 * near;
  // The normals' gate only lowers the turn: under the lines' start without it, nothing is painted (a flat face).
  if (abs(turn) <= ${EDGES.from}) { return albedo; }
  var bend = 0.0;
  for (var k = 0; k < 4; k++) {
    if ((silhouettes & (1u << u32(k))) != 0u) { continue; }
    let d = directions[k] * ${EDGES.offset};
    bend = max(bend, 1.0 - dot(gbufferNormal(gbuffer, clamp(pixel - d, vec2i(0), last)).xyz, gbufferNormal(gbuffer, clamp(pixel + d, vec2i(0), last)).xyz));
  }
  turn *= smoothstep(${EDGES.normalTurn[0]}, ${EDGES.normalTurn[1]}, bend);
  let crest = fp(smoothstep(${EDGES.from}, ${EDGES.to}, turn));
  let groove = fp(smoothstep(${EDGES.from}, ${EDGES.to}, -turn));
  var paint = mix(albedo, min(albedo * ${1 + EDGES.light} + edgeLight * ${EDGES.lift}, mix(albedo, vec3p(1.0), ${EDGES.cap})), crest);
  let value = max(dot(paint, LUMINANCE), 0.0);
  let hue = pow(max(paint, vec3p(0.0)) / max(value, 1e-4), vec3p(${EDGES.chroma})) * ${vec3(EDGES.tint)};
  return mix(paint, hue / max(dot(hue, LUMINANCE), 1e-4) * value * ${EDGES.deep}, groove * ${EDGES.crease});
}

fn ggx(n: vec3f, v: vec3f, l: vec3f, roughness: f32, f0: vec3f) -> vec3f {
  let h = normalize(v + l);
  let nh = max(dot(n, h), 0.0);
  let nv = max(dot(n, v), 1e-4);
  let nl = max(dot(n, l), 0.0);
  let a = roughness * roughness;
  let a2 = a * a;
  let dd = nh * nh * (a2 - 1.0) + 1.0;
  let D = a2 / (PI * dd * dd);
  let k = a * 0.5;
  let G = (nv / (nv * (1.0 - k) + k)) * (nl / (nl * (1.0 - k) + k));
  let F = f0 + (1.0 - f0) * pow(1.0 - clamp(dot(v, h), 0.0, 1.0), 5.0);
  return D * G * F / max(4.0 * nv * nl, 1e-4);
}

/**
 * Where the clip-space point c falls in the frame: its UV, its distance from the eye (clip w), and the distance of the
 * surface drawn there (the depth is near / distance; 1e9 the sky).
 */
fn waterProbe(c: vec4f) -> vec4f {
  let uv = c.xy / c.w * vec2f(0.5, -0.5) + 0.5;
  let d = textureLoad(depthTex, clamp(vec2i(uv * view.size.xy), vec2i(0), vec2i(view.size.xy) - 1), 0);
  var traced = c.w;
  if (view.eye.w == 0.0) { traced = linearDepth(c.z / c.w); }
  return vec4f(uv, traced, select(1e9, linearDepth(d), d > 0.0));
}

/**
 * Open water's reflection (water.ts WATER.trace): the mirror ray from \`origin\` marched through the frame's depth in
 * steps growing from the first, bisected where it first passes behind a surface; a surface within the thickness there
 * is what the water mirrors, read from the frame before where it stood then (the station holds still, so where it
 * stands now). Its weight fades toward the frame's edges, the trace's reach and the horizon; 0 off the frame, behind
 * the eye, into the sky, behind a surface too thick to be the one met, or with no frame before a cut.
 * The ray is marched in clip space, where it is linear in its length: a step is a multiply-add and one depth read, and
 * holds no matrix, so the trace costs the lighting pass nothing where no water is drawn.
 */
fn waterReflection(origin: vec3f, r: vec3f) -> vec4f {
  if ((light.passes.x & ${PASS_BITS.history}u) == 0u || r.y <= 0.0) { return vec4f(0.0); }
  let c0 = view.viewProj * vec4f(origin, 1.0);
  let cd = view.viewProj * vec4f(r, 0.0);
  var near = 0.0;
  var far = -1.0;
  var t = ${WATER.trace.start};
  for (var i = 0u; i < ${WATER.trace.steps}u; i++) {
    let s = waterProbe(c0 + cd * t);
    if (s.z <= view.projection.z || any(s.xy < vec2f(0.0)) || any(s.xy > vec2f(1.0))) { return vec4f(0.0); }
    if (s.z > s.w) { far = t; break; }
    near = t;
    t *= ${WATER.trace.growth};
  }
  if (far < 0.0) { return vec4f(0.0); }
  for (var i = 0u; i < ${WATER.trace.bisect}u; i++) {
    let middle = 0.5 * (near + far);
    let s = waterProbe(c0 + cd * middle);
    if (s.z > s.w) { far = middle; } else { near = middle; }
  }
  let met = waterProbe(c0 + cd * far);
  // How far behind the surface drawn there the hit lies, past the thickness: fading out over as much again, so the
  // reflection of a thin edge thins rather than steps.
  let thick = max(${WATER.trace.thickness[0]}, ${WATER.trace.thickness[1]} * met.z);
  let behind = met.z - met.w;
  if (behind > 2.0 * thick) { return vec4f(0.0); }
  let before = view.prevViewProjNoJitter * vec4f(origin + r * far, 1.0);
  let uv = before.xy / before.w * vec2f(0.5, -0.5) + 0.5;
  // The edge nearest the hit in this frame or the one before: a ray that leaves this frame meets 0 where the faded
  // hits beside it end, so a pan never shows a seam.
  let margin = min(min(met.xy, 1.0 - met.xy), min(uv, 1.0 - uv));
  let edge = min(margin.x, margin.y);
  if (before.w <= 0.0 || edge <= 0.0) { return vec4f(0.0); }
  let reach = ${WATER.trace.start * WATER.trace.growth ** (WATER.trace.steps - 1)};
  let weight = smoothstep(0.0, ${WATER.trace.edge}, edge) * (1.0 - smoothstep(0.5 * reach, reach, far))
    * (1.0 - smoothstep(thick, 2.0 * thick, behind)) * smoothstep(0.0, ${WATER.trace.horizon}, r.y);
  return vec4f(textureSampleLevel(previousLight, linearClamp, uv, 0.0).rgb, weight);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(view.size.xy))) { return; }
  if (!shadingVisible(id.xy)) { return; }
  let pixel = vec2i(id.xy);
  let surface = gbufferColor(gbuffer, pixel);
  let depth = textureLoad(depthTex, pixel, 0);
  let normalRough = gbufferNormal(gbuffer, pixel);
  // The sky, and its bodies (a depth but no normal): as the sky pass drew them.
  if (depth == 0.0 || all(normalRough.xyz == vec3f(0.0))) {
    let sky = select(vec3f(0.0), surface.rgb, passRan(PASS_SKY));
    // The fog stops at the glazing: space and Earth beyond it stay clear.
    textureStore(output, pixel, vec4f(sky, 1.0));
    return;
  }
  let position = worldPosition(pixel, depth);
  let normal = normalRough.xyz;
  var albedo = vec3p(surface.rgb);
  let emission = fp(surface.a);
  let word = gbufferMaterial(gbuffer, pixel);
  let material = vec4<fp>(word);
  // The material target's R holds the finish: the metalness, or the enamel's clear coat (coat.ts); its top code is open
  // water (water.ts), lit as a dielectric whose B is the sun's share at what reads through it.
  let water = word.r > ${254.5 / 255};
  ${prototype ? `let reach = paintedReach(position, normal);` : ""}
  var finish = finishOf(word.r);
  if (water) { finish = Finish(0.0, 0.0); }
  let metalness = fp(finish.metalness);
  // Use the original paint: the edge lift must not brighten its own grazing-light response.
  let matte = fp((1.0 - max(finish.metalness, finish.coat)) * smoothstep(${MATTE_LIGHT.roughness[0]}, ${MATTE_LIGHT.roughness[1]}, abs(normalRough.w)));
  let edgeLight = mix(vec3p(1.0), min(albedo / ${MATTE_LIGHT.white}, vec3p(1.0)), matte);
  if (emission <= 0.0 && !water) { albedo = paintedEdges(pixel, depth, albedo, edgeLight, length(position - view.eye.xyz)${prototype ? " / reach" : ""}); }
  ${prototype ? `
  // Ambient occlusion comes at half resolution, filtered up, and meets the sheet's own cavity. A ship's baked
  // occlusion (space-light.ts \`occlusion\`, in the light target of a surface no bake lights) meets it: the lower one
  // and its cone.
  var ambient = ambientAt(pixel, depth, normal);
  var occlusion = SpaceOcclusion(false, 1.0, normal, 0.0);
  if (spaceLight(SPACE_OCCLUSION)) {
    let texel = gbufferLightmap(gbuffer, pixel);
    if (texel.x == ${BAKED_NONE}u) { occlusion = spaceOcclusionAt(texel); }
    let visibility = max(occlusion.visibility, SPACE_OCCLUSION_FLOOR);
    if (occlusion.found && visibility < ambient.visibility) {
      ambient.visibility = visibility;
      ambient.bent = occlusion.bent;
    }
  }
  ` : `let ambient = ambientAt(pixel, depth, normal);`}
  let ao = fp(ambient.visibility) * material.g;
  var v = normalize(view.eye.xyz - position);
  if (view.eye.w == 0.0) { v = -view.forward.xyz; }
  let distance = length(position - view.eye.xyz);
  let rotation = noise(vec2f(pixel), view.projection.w) * 2.0 * PI;

  var color: vec3p;
  var visibility = fp(0.0);
  var lamps = vec3p(0.0);
  var indirect = vec3p(0.0);
  var bakedLamps = vec3p(0.0);
  // The light present at the surface for its air to scatter: the bake's lamps and bounce, or the probes'.
  var airLight = vec3p(0.0);
  var diagnosticLight = vec3p(0.0);
  // A baked surface (baked.ts) reads the bake where the material pass found its texels; anything else lights live. The
  // cabin's bake holds no sun (BAKED_LIVE: it turns with the ship): its surfaces take the sun live, as unbaked ones do,
  // and a piece drawn before its bake showed keeps \`live\` of the live path's light as its bake eases in (w, world.ts
  // setBaked): what it was lit by till then, so the bake never steps onto it.
  let lightmap = gbufferLightmap(gbuffer, pixel);
  let baked = lightmap.x != ${BAKED_NONE}u;
  let bakedSunlight = baked && lightmap.z != ${BAKED_LIVE}u;
  let live = select(1.0, select(0.0, f32(lightmap.w) / 65535.0, lightmap.z == ${BAKED_LIVE}u), baked);
  let receiver = instances[refs[textureLoad(visibilityTex, pixel, 0).r >> 7u].x];
  let standingReceiver = receiver.marks.z != 0u;
  // The light field where the surface stands, read once at its first need (the sun, the probes, a room image's share).
  var look = SurfaceLook(vec3f(0.0), 0.0, vec3f(0.0), 0.0);
  var looked = false;
  if (emission > 0.0) {
    color = albedo * emission;
  } else {
    let l = light.sunDir.xyz;
    let facing = dot(normal, l);
    let nl = max(facing, 0.0);
    // A pet's fur stores its roughness as an actor's, less one (material.ts PET_FUR): the sun wraps past its terminator.
    let fur = normalRough.w < -1.0;
    let turned = facing + select(0.0, FUR_WRAP, fur);
    // The bake's sun where it holds it: its raw visibility (the shade, wholly lit, or its cell's tile).
    var bakedSun = 0.0;
    if (bakedSunlight && lightmap.z == ${BAKED_LIT}u) { bakedSun = 1.0; }
    else if (bakedSunlight && lightmap.z != ${BAKED_NONE}u) {
      // A tile and the point in it in quarter texels (baked.ts bakedTexels), a texel in from the tile's padding.
      bakedSun = sampleBakedSun(lightmap.z, 1.0 + (vec2f(vec2u(lightmap.w & 255u, lightmap.w >> 8u)) + 0.5) * 0.25);
    }
    if (turned > 0.0) {
      // Standing hardware reads only its own resident field (Faraday retains full transport); live maps belong to movers.
      var shadow: f32;
      if (standingReceiver) {
        shadow = 1.0;
        if (standingFrames[0].params.z != 0.0) {
          shadow = select(1.0, bakedSun, bakedSunlight);
          if (!bakedSunlight && receiver.marks.y != 0u) { shadow = standingSunVisibility(receiver.marks.y, position, normal, l); }
        }
      } else if (bakedSunlight) {
        shadow = bakedSun;
        if (shadow > 0.0) { shadow *= liveSunVisibility(position, normal, rotation); }
      } else { shadow = sunVisibility(position, normal, rotation); }
      visibility = fp(shadow);
    }
    // A fur carries the sun on into its own shade (PET_FUR): where the pet stands in the sun (it reaches a point FUR_PAST
    // toward it, past the pet's own form), FUR_THROUGH of it comes through, more on the side toward the sun.
    var through = fp(0.0);
    if (fur && visibility < 1.0) { through = FUR_THROUGH * (1.0 - visibility) * fp(0.75 + 0.25 * facing) * fp(sunVisibility(position + l * FUR_PAST, l, rotation)); }
    // The sun at the key of the look where the surface stands (light-field.ts, or the bake's), never the look where the eye is.
    // Where no sun reaches (every use of it is weighed by the visibility or the light through a fur) neither key is
    // read; only the reads are guarded, the colour's arithmetic kept as it is, so the frame stays bit for bit the same.
    let sunReaches = visibility > 0.0 || through > 0.0;
    var sunColor: vec3p;
    if (bakedSunlight) {
      var key = 0.0;
      if (sunReaches) { key = sampleBakedKey(vec2f(lightmap.xy) / 65535.0); }
      sunColor = vec3p(BAKED_SUN * key * ${BAKE_KEY_SCALE}.0);
    } else {
      if (sunReaches) { look = surfaceLook(position, normal); looked = true; }
      sunColor = vec3p(look.sun);
    }
    let sun = sunColor * visibility;
    let mirror = reflect(-v, normal);
    let f0 = mix(vec3p(0.04), albedo, metalness);
    // An actor's roughness is stored negated (material.ts), a pet's fur's less one.
    let actor = normalRough.w < 0.0;
    let roughness = max(select(abs(normalRough.w), -1.0 - normalRough.w, fur), 0.04);
    let diffuse = albedo * (1.0 - metalness);
    let jitter = rotation / (2.0 * PI);
    // N·V can pass 1 by a rounding (a stored normal facing the eye): clamped, so 1 − N·V never takes a negative power.
    let nv = clamp(dot(normal, v), 1e-4, 1.0);
    var normalVariance = 0.0;
    if (finish.coat > 0.0 || roughness < 0.5) { normalVariance = reflectionVariance(pixel, normal); }
    var reflectionWidth = roughness;
    if (roughness < 0.5 && normalVariance > 0.0) {
      let alpha = roughness * roughness;
      reflectionWidth = sqrt(sqrt(alpha * alpha + normalVariance));
    }
    // The enamel's clear coat (coat.ts): its weight here (faded out edge-on, COAT_EDGE), its roughness, its Fresnel
    // toward the eye and the light it passes to the paint under it.
    var coat = Coat(0.0, COAT_ROUGHNESS, 1.0);
    var coatFresnel = 0.0;
    if (finish.coat > 0.0) {
      let weight = finish.coat * smoothstep(0.0, COAT_EDGE, nv);
      coatFresnel = COAT_F0 + (1.0 - COAT_F0) * pow(1.0 - nv, 5.0);
      coat = Coat(weight, sqrt(sqrt(pow(COAT_ROUGHNESS, 4.0) + normalVariance)), 1.0 - weight * coatFresnel);
    }
    // The light about N and about the mirror direction: the bake's, or the probes' as the half-resolution texels on
    // this surface gathered it, or read here where none lies on it; a piece whose bake eases in, the two mixed.
    var reflected = vec3p(0.0);
    var skyShare = 0.0;
    if (baked) {
      let found = bakedLight(lightmap.xy, normal, v, mirror, vec3f(diffuse), roughness, vec3f(f0), coat);
      indirect = vec3p(found.indirect);
      reflected = vec3p(found.reflected);
      bakedLamps = vec3p(found.lamps) * fp(1.0 - live);
      airLight = vec3p(found.air);
    }
    if (live > 0.0) {
      var liveIndirect = ambient.indirect;
      var liveReflected = ambient.reflected;
      var liveSky = ambient.sky;
      // A ship's baked occlusion bends the light it reads (space-light.ts \`occlusion\`): it reads it itself, about its cone.
      if (ambient.gathered < GATHER_LEAST${prototype ? " || occlusion.found" : ""}) {
        if (!looked) { look = surfaceLook(position, normal); looked = true; }
        let probes = giIrradiancePairUnder(position, normal, v, ambient.bent, mirror, look);
        liveIndirect = vec3p(probes.normal);
        liveReflected = vec3p(probes.reflected);
        liveSky = probes.sky;
      }
      indirect = mix(indirect, liveIndirect, fp(live));
      airLight = mix(airLight, liveIndirect, fp(live));
      reflected = mix(reflected, liveReflected, fp(live));
      skyShare = liveSky * live;
    }
    // That light is a blur about the mirror direction, right in strength: the room's own detail (room-map.ts) lays its
    // windows, lamps and lit walls out within it, as sharp as the surface's lobe and as its coat's (one read for both).
    let coatBlur = max(coat.roughness, COAT_SKY);
    let room = roomDetail(position, mirror, reflectionWidth, coatBlur, coat.weight);
    let held = vec3f(reflected);
    reflected = vec3p(held * room.base);
    // Water mirrors the current view where its trace reaches, with the bake's calm reflection behind it.
    if (water && roughness < 0.5) {
      let traced = waterReflection(position, mirror);
      reflected = mix(reflected, vec3p(traced.rgb), fp(traced.a));
    }
    // The sky's share of the reflection (gi.ts GiPair \`sky\`), read about the mirror direction at full resolution and
    // at the level the roughness asks for (sky-map.ts \`skyReflection\`): polished metal outside the rooms carries a
    // sharp Earth and the sun's glint.
    if (skyShare > 0.0) { reflected += vec3p(skyReflection(mirror, reflectionWidth) * skyShare); }
    let spec = ggx(normal, v, l, roughness, vec3f(f0)) * nl;
    // Indirect specular: the light about the mirror direction, a rough stand-in the bent normal's cone occludes; the
    // Fresnel of a rough surface (Lazarov's fit) keeps it honest. Open water's mirror is traced or the bake's, never
    // the cone's: its cavity is the pool's under it, and a grazing mirror ray leaves any cone about the bent normal.
    let fresnel = f0 + (max(vec3p(fp(1.0 - roughness)), f0) - f0) * fp(pow(1.0 - nv, 5.0));
    let reflectionOcclusion = fp(select(specularOcclusion(ambient, f32(ao), normal, mirror, roughness), 1.0, water));
    let reflection = reflected * reflectionOcclusion * fresnel;
    // The coat over what it passes: the sun's glint, white-hot like a reflection but a lacquer's crisp point (the coat's
    // lobe widened only by the sun's disc, whose tangent is light.sunDir.w), and the light about the mirror direction,
    // its sky share no sharper than COAT_SKY and without the sun (COAT_SKY_SUN: the glint is the sun, shadowed where
    // the sky is not). In f32 until it is capped: the glint passes f16's range at a grazing angle.
    var coatLight = vec3f(0.0);
    if (coat.weight > 0.0) {
      var aboutMirror = held * room.coat;
      if (skyShare > 0.0) {
        aboutMirror += skyReflection(mirror, coatBlur) * skyShare * (1.0 - smoothstep(COAT_SKY_SUN.x, COAT_SKY_SUN.y, dot(mirror, l)));
      }
      let glint = ggx(normal, v, l, sqrt(coat.roughness * coat.roughness + 0.5 * light.sunDir.w), vec3f(COAT_F0)) * nl * vec3f(sun);
      let coatOcclusion = specularOcclusion(ambient, f32(ao), normal, mirror, coatBlur);
      coatLight = (glint + aboutMirror * coatOcclusion * coatFresnel) * coat.weight;
    }
    // The sun's light, eased as Earth's (SUN_WRAP) or wrapped round a fur (FUR_WRAP), warmed and saturated in a narrow
    // band where it meets the shade (TERMINATOR). Open water's is its own (water.ts): the sun's share on what reads
    // through it, its cosine there, the walls' shade and the caustics.
    let wrapped = select(fp(select(pow(nl, SUN_WRAP), max(turned, 0.0) / (1.0 + FUR_WRAP), fur)), material.b * material.b * ${WATER_SUN_RANGE}.0, water);
    let band = clamp(visibility * wrapped / TERMINATOR_BAND, 0.0, 1.0);
    let painted = mix(vec3p(1.0), TERMINATOR_TINT, fp(select(TERMINATOR_GAIN, FUR_TERMINATOR, fur)) * 4.0 * band * (1.0 - band) * fp(!water));
    // The shade in the paint's own colour, deepened (SHADE_CHROMA). A fur's light about it is the light it scatters
    // (PET_FUR): warmed, and in its shade lifted and less occluded; the sun through it is warm too.
    let shade = max(mix(vec3p(dot(diffuse, LUMINANCE)), diffuse, SHADE_CHROMA), vec3p(0.0));
    let about = select(indirect, mix(indirect, dot(indirect, LUMINANCE) * FUR_TINT, FUR_WARMTH), fur);
    // A figure's one shadow (figure-shadows.ts) also dims the diffuse light that is not the sun's: the bounce here and
    // the lamps' below. Never emission, sky or reflections: each light is counted once. An
    // actor takes none: a figure's own shadow lies on what it stands on, not on itself, which would only stripe it. Nor
    // does a standing receiver, which takes no live map.
    var keyShade = fp(1.0);
    if (passRan(PASS_FIGURE_SHADOWS) && !actor && !standingReceiver) { keyShade = fp(figureLamps(position, normal, rotation)); }
    let shadeLight = about * select(ao, FUR_LIFT * mix(ao, 1.0, FUR_OPEN), fur) * keyShade;
    ${prototype ? `
    // A crevice's light off the object's own sunlit paint (space-light.ts \`painted\`): from where its occlusion lies
    // (the cosine-weighted hemisphere's mean, 2/3 N, less its open share's), as much as the occluders face the sun, in
    // the paint's own colour, and only as the crevice is open enough to let light in.
    var bounceLight = vec3p(0.0);
    if (occlusion.found && spaceLight(SPACE_PAINTED) && occlusion.visibility < 0.99) {
      if (!looked) { look = surfaceLook(position, normal); looked = true; }
      let occluded = normalize(normal * (2.0 / 3.0) - occlusion.bent * (occlusion.visibility * occlusion.lean));
      let sees = occlusion.visibility;
      bounceLight = vec3p(vec3f(diffuse) * look.sun * (4.0 * sees * (1.0 - sees) * max(dot(-occluded, l), 0.0) * SPACE_SELF_BOUNCE));
    }
    ` : ""}
    // What open water reflects never passes into it.
    let passes = select(fp(1.0), fp(1.0) - dot(fresnel, LUMINANCE), water);
    // The lamps: the bake's, under the contact pools of what is lit live on it (capsules.ts: a cabin's decor, what
    // moves), and the clustered lights' (what moves, and what is not baked).
    lamps = bakedLamps * fp(ambient.visibility);
    if (passRan(PASS_LAMPS)) { lamps += vec3p(localLighting(pixel, position, normal, v, vec3f(diffuse), roughness, vec3f(f0), coat, jitter)); }
    lamps *= keyShade;
    // A figure's staging lights, with the lamps under the shoulder; a body giving way to the eye keeps its cover's square of them.
    if (actor && light.params.w > 0.5) {
      let staged = coverOf(receiver) * coverOf(receiver);
      lamps += vec3p(figureLight(normal, v, vec3f(diffuse), roughness, vec3f(f0), coat) * staged);
    }
    color = shoulder((vec3f((diffuse * (sun * wrapped * painted + sunColor * through * FUR_TINT) + shade * ${prototype ? "(shadeLight + bounceLight)" : "shadeLight"}) * passes) + vec3f(sun) * spec) * coat.under + vec3f(lamps))
      + reflection * fp(coat.under) + vec3p(min(coatLight, vec3f(6e4)));
    if (u32(light.params.z) == 9u) {
      // White diffuse receiver: actual sun, baked bounce/lamps and live lamps, without albedo or specular.
      diagnosticLight = sun * wrapped * painted + indirect * ao * keyShade;
      let whiteCoat = Coat(0.0, COAT_ROUGHNESS, 1.0);
      if (baked) {
        let whiteBake = bakedLight(lightmap.xy, normal, v, mirror, vec3f(1.0), 1.0, vec3f(0.0), whiteCoat);
        diagnosticLight += vec3p(whiteBake.lamps) * fp(1.0 - live) * keyShade;
      }
      if (passRan(PASS_LAMPS)) {
        diagnosticLight += vec3p(localLighting(pixel, position, normal, v, vec3f(1.0), 1.0, vec3f(0.0), whiteCoat, jitter)) * keyShade;
      }
    }
    // The view's glow over a lit surface (a weapon's shimmer, a mined rock's light): its strength in −a, its
    // chromaticity in the material's b and a.
    if (emission < 0.0) { color -= emission * vec3p(material.b, material.a, 1.0 - material.b - material.a); }
  }
  color = throughAir(color, view.eye.xyz, position, airLight);
  ${prototype ? `
  // Open space's depth (space-light.ts SPACE_LIGHT.haze): far hardware gives up some of its contrast to the sky behind
  // it, blurred to that sky's broad light, so a distant field or station recedes into the scene's own colours.
  color = mix(color, vec3p(skyLight(-v, SPACE_HAZE.z)), fp(SPACE_HAZE.x * (1.0 - exp(-distance / SPACE_HAZE.y))));
  ` : ""}
  let debugView = u32(light.params.z);
  if (debugView == 1u) { color = albedo; }
  else if (debugView == 2u) { color = vec3p(normal * 0.5 + 0.5); }
  else if (debugView == 3u) { color = vec3p(visibility); }
  else if (debugView == 4u) { color = vec3p(ao); }
  else if (debugView == 5u) { color = select(vec3p(giIrradianceAt(position, normal, v)), indirect, baked); }
  else if (debugView == 6u) { color = lamps; }
  else if (debugView == 7u) {
    // The figures' shadows alone, dimmed: the sun's share lost in red, the lamps' in green.
    color = vec3p(0.2 * vec3f(1.0 - figureVisibility(position, normal, rotation), 1.0 - figureLamps(position, normal, rotation), 0.0));
  }
  else if (debugView == 8u) {
    // The bake's light alone (its lamps and the bounce); what is not baked dark.
    color = select(vec3p(0.0), bakedLamps + indirect, baked);
  }
  else if (debugView == 9u) { color = diagnosticLight; }
  // The room's map (room-map.ts) as a mirror at the eye would show it along each pixel's ray: a quarter is its mean.
  else if (debugView == 10u) { color = vec3p(0.25 * roomDetail(view.eye.xyz, -v, 0.0, 1.0, 0.0).base); }
  // Its alpha below the temporal pass's STILL.clear where a changing light (lights.ts CHANGING_FRAMES; the room images
  // while they change) gives more than CHANGING_SHARE of its light, and over open water, whose ripples move every
  // frame: as under an effect, no still-view hold lags the light.
  let changing = water || changingLight > ${CHANGING_SHARE} * dot(vec3f(color), vec3f(0.2126, 0.7152, 0.0722));
  textureStore(output, pixel, vec4f(vec3f(color), select(1.0, 0.5, changing)));
}
`, [
  viewModule, lightModule, colorModule, noiseModule, prototype ? giSamplePaintedModule : giSampleModule, localLightingModule, figureShadowModule, coatModule,
  sceneModule, standingBakeModule, gbufferModule, bakedLightingModule, roomMapModule, ...(prototype ? [spaceLightModule, spaceOcclusionModule] : []),
]); }
export const lightingModule = lightingShader(false);
export const lightingPaintedModule = lightingShader(true);

/** The lighting pass's own bindings (group 2). */
export function lightingLayout(device: GPUDevice): GPUBindGroupLayout {
  return device.createBindGroupLayout({
    label: "lighting",
    entries: [
      entry.texture(0, "depth"), entry.texture(1, "uint", "2d-array"), entry.texture(3, "unfilterable-float", "2d-array"),
      entry.texture(4, "depth"), entry.texture(5, "depth"), entry.sampler(6, "comparison"), entry.sampler(7, "non-filtering"),
      entry.buffer(8, "uniform"), entry.storage(9, HDR_FORMAT), entry.sampler(10),
      entry.buffer(14, "read-only-storage"), entry.buffer(15, "read-only-storage"),
      entry.texture(16, "depth"), entry.texture(18, "depth", "2d-array"), entry.buffer(19, "read-only-storage"),
      entry.buffer(20, "read-only-storage"),
      entry.texture(23, "uint", "2d-array"), entry.texture(29),
      entry.texture(30, "uint"), entry.buffer(31, "read-only-storage"), entry.texture(32, "uint"), entry.buffer(33, "read-only-storage"),
      entry.texture(34, "depth", "2d-array"),
    ],
  });
}
