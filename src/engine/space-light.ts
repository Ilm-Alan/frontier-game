import { BAKED_NONE } from "./baked";
import { wgsl } from "./shader";
import { skyOctModule } from "./sky-map";
import { SPACE_LOOK } from "../shared/look";
import { EARTHSHINE, EARTHSHINE_TINT } from "../shared/space-sky";

/** Diagnostic switches (dev: `frontierEngine.spaceLight`); players use every ingredient. */
export interface SpaceLightSwitches { bounce: boolean; occlusion: boolean; painted: boolean; scale: boolean; station: boolean; probes: boolean }
export const SPACE_LIGHT_ON: Readonly<SpaceLightSwitches> = { bounce: true, occlusion: true, painted: true, scale: true, station: true, probes: true };

/** The shading ingredients carried in `Light.passes.z`. */
export const SPACE_LIGHT_BITS = { bounce: 1, occlusion: 2, painted: 4, scale: 8 } as const;

/** `Light.passes.z` for `switches`. */
export function spaceLightBits(switches: Readonly<SpaceLightSwitches>): number {
  return (switches.bounce ? SPACE_LIGHT_BITS.bounce : 0) | (switches.occlusion ? SPACE_LIGHT_BITS.occlusion : 0)
    | (switches.painted ? SPACE_LIGHT_BITS.painted : 0) | (switches.scale ? SPACE_LIGHT_BITS.scale : 0);
}

/**
 * Space's light. `bounce`: the sky's light in the shade as a share of what it physically gives (1: the bodies', the
 * Milky Way's and the field's radiance as drawn, about the bent normal; above it, painted light, so the shade carries
 * the sky's colour as the references' hulls do), standing in for the look's `skyFill`: Earthshine and the field are
 * the shade's fill, over the look's trace of flat fill (look.ts SPACE_LOOK). `selfBounce`: the gain on the light a
 * crevice takes from its own sunlit paint (`painted`). `scale`: how much farther the painted lines reach outside
 * than in a room: a ship seen from its chase camera at 34 m, the station at hundreds.
 * `occlusionFloor`: the lowest visibility the broad baked ship term contributes; the minimum with GTAO still keeps
 * narrow contact shadows dark. It never lifts the station's shade or changes the stored bake's geometric directions.
 * `haze`: open space's depth, an art choice rather than air: at most `most` of a far
 * surface's light gives way to the sky behind it, `reach` metres the scale it closes over, that sky blurred to about
 * `blur` degrees (the sky map's level that wide). The ship and hardware at the
 * helm keep their contrast; a field kilometres off and the far stations recede.
 */
export const SPACE_LIGHT = { bounce: 1.4, selfBounce: 0.2, scale: 8, occlusionFloor: 0.6, haze: { most: 0.55, reach: 4000, blur: 11 } } as const;

/**
 * The sky map's level the harmonics are projected from (256² >> 2 = 64², about 3° a texel), and how far from the sun
 * its texels are left out: its disc, half as far again for what stands off it close to, and `degrees` more for its
 * halo from a world (sky-view.ts `sunSeen`) and the texels the mips spread it into.
 */
export const HARMONICS_LEVEL = 2;
const SUN_MASK = { radii: 1.5, degrees: 8 } as const;
/** WGSL `array<vec4f, 9>`: nine harmonics, rgb each. */
export const HARMONICS_BYTES = 9 * 16;
/** The projection's threads (one workgroup): each sums its share of the level's texels, then nine of them the rest. */
const THREADS = 64;

/** The switches' bits in a shading pass (the light uniform's `passes.z`). Needs Light and its light binding. */
export const spaceLightModule = wgsl("space light", /* wgsl */ `
const SPACE_BOUNCE = ${SPACE_LIGHT_BITS.bounce}u;
const SPACE_OCCLUSION = ${SPACE_LIGHT_BITS.occlusion}u;
const SPACE_PAINTED = ${SPACE_LIGHT_BITS.painted}u;
const SPACE_SCALE = ${SPACE_LIGHT_BITS.scale}u;
// Broad ship-scale occlusion keeps connecting paint legible; GTAO still supplies the narrow contact darks.
const SPACE_OCCLUSION_FLOOR = ${SPACE_LIGHT.occlusionFloor};
const SPACE_SELF_BOUNCE = ${SPACE_LIGHT.selfBounce};
const SPACE_REACH = ${SPACE_LIGHT.scale}.0;
/** SPACE_LIGHT.haze: its most, its reach (m) and the sky map's level as wide as its blur (the 256² map's texel is 0.75°). */
const SPACE_HAZE = vec3f(${SPACE_LIGHT.haze.most}, ${SPACE_LIGHT.haze.reach}.0, ${Math.log2(SPACE_LIGHT.haze.blur / 0.75).toFixed(3)});
fn spaceLight(bit: u32) -> bool { return (light.passes.z & bit) != 0u; }
`);

/**
 * Earthshine about a direction, from the sky's harmonics (group 3 with the probes and the sky map): the cosine-weighted
 * mean radiance, as \`skyLight\` at GI_SKY_LOD stands for it, without the sun, shaped and cooled as the shade takes it
 * (space-sky.ts EARTHSHINE: its constant band at \`flat\`, the bands that follow Earth's direction at \`lobe\`, its hue
 * \`cool\` of the way to the tint's). Each harmonic holds its basis' constant squared and its band's cosine factor
 * (Ramamoorthi and Hanrahan 2001: 1, 2/3 and 1/4), so here only the polynomials.
 */
export const skyHarmonicsModule = wgsl("sky harmonics", /* wgsl */ `
@group(3) @binding(13) var<uniform> skyHarmonics: array<vec4f, 9>;
const EARTHSHINE_TINT = vec3f(${EARTHSHINE_TINT.join(", ")});
const SPACE_BOUNCE_SHARE = ${SPACE_LIGHT.bounce / SPACE_LOOK.skyFill!};

fn earthshine(n: vec3f) -> vec3f {
  let h = skyHarmonics;
  let toward = h[1].rgb * n.y + h[2].rgb * n.z + h[3].rgb * n.x + h[4].rgb * (n.x * n.y) + h[5].rgb * (n.y * n.z)
    + h[6].rgb * (3.0 * n.z * n.z - 1.0) + h[7].rgb * (n.x * n.z) + h[8].rgb * (n.x * n.x - n.y * n.y);
  let e = h[0].rgb * ${EARTHSHINE.flat} + toward * ${EARTHSHINE.lobe};
  let grey = dot(e, vec3f(0.2126, 0.7152, 0.0722));
  return max(mix(e, grey * EARTHSHINE_TINT, ${EARTHSHINE.cool}), vec3f(0.0));
}
`);

/**
 * A ship's baked occlusion (build/bake/occlusion.ts `occlusionWord`, material.ts `vertexOcclusion`) from the material pass to
 * the lighting pass, in the light target of a surface no bake lights (baked.ts `bakedTexels` gives it BAKED_NONE
 * whole): x stays BAKED_NONE; y the visibility (unorm16); z the bent normal in the world, octahedral, a byte each way;
 * w the lean of the mean open direction (unorm16 of 65534), BAKED_NONE where none is baked.
 */
export const spaceOcclusionModule = wgsl("space occlusion", /* wgsl */ `
const OCCLUSION_NONE = ${BAKED_NONE}u;
struct SpaceOcclusion { found: bool, visibility: f32, bent: vec3f, lean: f32 }

/** The triangle's three words (\`w\`, 0 none) at barycentrics \`b\`, its bent normals turned into the world by \`toWorld\`. */
fn spaceOcclusionTexel(w: vec3u, b: vec3f, toWorld: mat3x3f, N: vec3f) -> vec4u {
  let none = vec4u(OCCLUSION_NONE);
  if (any(w == vec3u(0u))) { return none; }
  var visibility = 0.0;
  var lean = 0.0;
  var bent = vec3f(0.0);
  for (var k = 0; k < 3; k++) {
    let word = unpack4x8unorm(w[k]);
    visibility += word.x * b[k];
    lean += (word.w * 255.0 - 1.0) / 254.0 * b[k];
    bent += skyOctDecode(word.yz * 2.0 - 1.0) * b[k];
  }
  let B = normalize(toWorld * bent);
  // A back face drawn (its normal turned to the eye) has its hemisphere on the other side: none.
  if (dot(B, N) <= 0.0) { return none; }
  let oct = vec2u(round(clamp(skyOctEncode(B) * 0.5 + 0.5, vec2f(0.0), vec2f(1.0)) * 255.0));
  return vec4u(OCCLUSION_NONE, u32(round(clamp(visibility, 0.0, 1.0) * 65535.0)), (oct.x << 8u) | oct.y, u32(round(clamp(lean, 0.0, 1.0) * 65534.0)));
}

fn spaceOcclusionAt(texel: vec4u) -> SpaceOcclusion {
  if (texel.w == OCCLUSION_NONE) { return SpaceOcclusion(false, 1.0, vec3f(0.0, 0.0, 1.0), 0.0); }
  let oct = vec2f(f32(texel.z >> 8u), f32(texel.z & 255u)) / 255.0 * 2.0 - 1.0;
  return SpaceOcclusion(true, f32(texel.y) / 65535.0, skyOctDecode(oct), f32(texel.w) / 65534.0);
}
`, [skyOctModule]);

/**
 * The projection (sky.ts `prepare`, after the map's mips): every texel of the map's HARMONICS_LEVEL but the sun's, each
 * weighed by its solid angle (its corners' quad on the sphere, the sum scaled to 4π), into nine harmonics.
 */
export const harmonicsProjectModule = wgsl("sky harmonics project", /* wgsl */ `
@group(0) @binding(0) var level: texture_2d<f32>;
// The sky's uniform (sky-view.ts \`Sky\`): its first vector, toward the sun.
@group(0) @binding(1) var<uniform> skySun: vec4f;
@group(0) @binding(2) var<storage, read_write> harmonics: array<vec4f, 9>;

const THREADS = ${THREADS}u;
/**
 * Each harmonic's factor: its basis constant squared (it enters in the projection and again in \`earthshine\`, which
 * reads the bare polynomials) times its band's cosine factor.
 */
const FACTORS = array<f32, 9>(${[
  0.282095 ** 2, (0.488603 ** 2 * 2) / 3, (0.488603 ** 2 * 2) / 3, (0.488603 ** 2 * 2) / 3, 1.092548 ** 2 / 4, 1.092548 ** 2 / 4,
  0.315392 ** 2 / 4, 1.092548 ** 2 / 4, 0.546274 ** 2 / 4,
].join(", ")});
var<workgroup> partial: array<vec4f, ${THREADS * 10}>;

fn corner(t: vec2f, size: vec2f) -> vec3f { return skyOctDecode(clamp(t / size * 2.0 - 1.0, vec2f(-1.0), vec2f(1.0))); }

@compute @workgroup_size(${THREADS})
fn main(@builtin(local_invocation_index) lane: u32) {
  let size = vec2f(textureDimensions(level));
  let sunMask = cos(min(skySun.w * ${SUN_MASK.radii} + ${(SUN_MASK.degrees * Math.PI) / 180}, ${Math.PI}));
  let count = u32(size.x * size.y);
  var sums: array<vec3f, 9>;
  var weight = 0.0;
  for (var i = lane; i < count; i += THREADS) {
    let t = vec2f(f32(i % u32(size.x)), f32(i / u32(size.x)));
    let a = corner(t, size);
    let b = corner(t + vec2f(1.0, 0.0), size);
    let c = corner(t + vec2f(1.0, 1.0), size);
    let e = corner(t + vec2f(0.0, 1.0), size);
    let area = 0.5 * (length(cross(b - a, c - a)) + length(cross(c - a, e - a)));
    weight += area;
    let d = corner(t + 0.5, size);
    if (dot(d, skySun.xyz) > sunMask) { continue; }
    let radiance = textureLoad(level, vec2u(t), 0).rgb * area;
    var basis = array<f32, 9>(1.0, d.y, d.z, d.x, d.x * d.y, d.y * d.z, 3.0 * d.z * d.z - 1.0, d.x * d.z, d.x * d.x - d.y * d.y);
    for (var k = 0u; k < 9u; k++) { sums[k] += radiance * basis[k]; }
  }
  for (var k = 0u; k < 9u; k++) { partial[lane * 10u + k] = vec4f(sums[k], 0.0); }
  partial[lane * 10u + 9u] = vec4f(weight);
  workgroupBarrier();
  if (lane < 9u) {
    var total = vec3f(0.0);
    var area = 0.0;
    for (var j = 0u; j < THREADS; j++) {
      total += partial[j * 10u + lane].rgb;
      area += partial[j * 10u + 9u].x;
    }
    // The quads' sum falls a little short of the sphere: scaled to 4π.
    var factors = FACTORS;
    harmonics[lane] = vec4f(total * (4.0 * 3.14159265 / max(area, 1e-6)) * factors[lane], 0.0);
  }
}
`, [skyOctModule]);
