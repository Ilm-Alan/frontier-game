// Space's backdrop, painted from what was measured of the sky (src/shared/sky-data.ts) as Earth is from its surveys:
// the Galaxy's unresolved light, its colour, its dust and its glowing hydrogen from a cube of fields in galactic axes,
// graded as a long exposure grades the Milky Way (look.ts SKY): the painted sky, which never moves in galactic axes
// and so is baked once into a cube the display's resolution (sky-bake.ts; WebGL2 paints it per pixel), under the
// Hipparcos stars where they stand and fainter stars at the density Gaia measures, drawn sharp per pixel at any preset;
// within the environmental field's broad light (look.ts SKY_FIELD: Earth's air and the sun's dust glow, `skyFieldModule`).
import { wgsl } from "./shader";
import { linearColor, SKY, SKY_FIELD } from "../shared/look";
import { GALAXY_CORE, GALAXY_POLE, GALAXY_SIDE } from "../shared/space-sky";
import { FAINT_STARS, SKY_FIELDS, STARS } from "../shared/sky-data";
import { STAR_GRIDS, STARFIELD } from "../shared/sky-stars";

export const rgb = (hex: string) => `vec3f(${linearColor(hex).map(c => c.toFixed(5)).join(", ")})`;
const vec = (v: readonly number[]) => `vec3f(${v.map(c => c.toFixed(5)).join(", ")})`;
const DEG = Math.PI / 180;

/** Hashes and value noise for the sky's paint. */
export const skyNoiseModule = wgsl("sky noise", /* wgsl */ `
fn skyHash(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
fn skyRandom(v: u32) -> f32 { return f32(skyHash(v)) / 4294967295.0; }

fn cellHash(c: vec3i, seed: u32) -> u32 {
  let z = skyHash((bitcast<u32>(c.z) * 83492791u) + seed);
  let y = skyHash((bitcast<u32>(c.y) * 19349663u) ^ z);
  return skyHash((bitcast<u32>(c.x) * 73856093u) ^ y);
}

/**
 * Smooth value noise in 0–1 about p (one hash per lattice corner: x·73856093 ^ y·19349663 ^ z·83492791 ^ seed). Each
 * axis's far corner's product is its near one's plus the factor, and the corners are named rather than looped over an
 * array, which the GPU would keep in memory: the same values for a fraction of the work.
 */
fn valueNoise(p: vec3f, seed: u32) -> f32 {
  let i = bitcast<vec3u>(vec3i(floor(p)));
  let t = fract(p);
  let u = t * t * (3.0 - 2.0 * t);
  let x0 = i.x * 73856093u;
  let x1 = x0 + 73856093u;
  let y0 = i.y * 19349663u;
  let y1 = y0 + 19349663u;
  let z = i.z * 83492791u;
  let z0 = z ^ seed;
  let z1 = (z + 83492791u) ^ seed;
  let a = mix(mix(skyRandom(skyHash(x0 ^ y0 ^ z0)), skyRandom(skyHash(x1 ^ y0 ^ z0)), u.x), mix(skyRandom(skyHash(x0 ^ y1 ^ z0)), skyRandom(skyHash(x1 ^ y1 ^ z0)), u.x), u.y);
  let b = mix(mix(skyRandom(skyHash(x0 ^ y0 ^ z1)), skyRandom(skyHash(x1 ^ y0 ^ z1)), u.x), mix(skyRandom(skyHash(x0 ^ y1 ^ z1)), skyRandom(skyHash(x1 ^ y1 ^ z1)), u.x), u.y);
  return mix(a, b, u.z);
}

/** \`octaves\` of value noise from \`p\`, each twice as fine and half as strong: 0–1. */
fn fractalNoise(p: vec3f, octaves: u32, seed: u32) -> f32 {
  var sum = 0.0;
  var weight = 0.5;
  var total = 0.0;
  var q = p;
  for (var o = 0u; o < octaves; o++) {
    sum += valueNoise(q, seed + o * 1013u) * weight;
    total += weight;
    weight *= 0.5;
    q *= 2.03;
  }
  return sum / total;
}

/** earth.ts \`posterise\`: \`levels\` flat steps with edges \`edge\` wide. */
fn skyPosterise(v: f32, levels: f32, edge: f32) -> f32 {
  let scaled = clamp(v, 0.0, 1.0) * (levels - 1.0);
  let lower = min(floor(scaled), levels - 2.0);
  return (lower + smoothstep(0.5 - edge, 0.5 + edge, scaled - lower)) / (levels - 1.0);
}
`);

const num = (n: number) => n.toFixed(6);
/** The deep floor's luminance (linear): the least a pixel of the painted sky holds. */
const DEEP_LUMA = linearColor(SKY.deep).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
const { sun: SUN_FIELD, air: AIR_FIELD } = SKY_FIELD;

/**
 * Space's environmental field (look.ts SKY_FIELD) along a view direction, at display value like the backdrop, linear:
 * plain maths that space-sky.ts mirrors for the CPU's sky light.
 */
export const skyFieldModule = wgsl("sky field", /* wgsl */ `
/** The sun's dust glow about unit \`toSun\` along unit d: its warm disc glow and the zodiacal lens about \`pole\`'s plane. */
fn sunField(d: vec3f, toSun: vec3f, pole: vec3f) -> vec3f {
  let phi = acos(clamp(dot(d, toSun), -1.0, 1.0));
  let lat = asin(clamp(dot(d, pole), -1.0, 1.0)) - asin(clamp(dot(toSun, pole), -1.0, 1.0));
  let width = ${num(SUN_FIELD.band.width * DEG)} + ${num(SUN_FIELD.band.flare * DEG)} * exp(-phi / ${num(SUN_FIELD.band.flareReach * DEG)});
  let band = exp(-phi / ${num(SUN_FIELD.band.reach * DEG)} - lat * lat / (width * width)) * ${num(SUN_FIELD.band.level)};
  return ${rgb(SUN_FIELD.color)} * (exp(-phi / ${num(SUN_FIELD.inner.reach * DEG)}) * ${num(SUN_FIELD.inner.level)} + band);
}

/**
 * Earth's air past its limb along unit d: \`axis\` toward Earth's centre, \`rim\` its apparent radius (radians), \`toSun\`
 * from it toward the sun. Nothing on the disc itself (its own air draws there).
 */
fn airField(d: vec3f, axis: vec3f, rim: f32, toSun: vec3f) -> vec3f {
  let c = clamp(dot(d, axis), -1.0, 1.0);
  let above = acos(c) - rim;
  if (above <= 0.0) { return vec3f(0.0); }
  let glow = exp(-above / (${num(AIR_FIELD.near.reach)} * rim)) * ${num(AIR_FIELD.near.level)}
    + exp(-above / (${num(AIR_FIELD.broad.reach)} * rim)) * ${num(AIR_FIELD.broad.level)};
  // The limb point below d (its normal turned up toward the eye by the limb's angle): its side toward the sun lit sky
  // blue, rose at the terminator, a faint airglow green past it.
  let side = d - axis * c;
  let lit = dot(side / max(length(side), 1e-6) * cos(rim) - axis * sin(rim), toSun);
  let night = ${rgb(AIR_FIELD.night)} * ${num(AIR_FIELD.nightLevel)};
  let tint = mix(mix(night, ${rgb(AIR_FIELD.dusk)}, smoothstep(-0.3, -0.02, lit)), ${rgb(AIR_FIELD.day)}, smoothstep(0.02, 0.45, lit));
  let forward = 1.0 + ${num(AIR_FIELD.forward[0])} * pow(max(dot(d, toSun), 0.0), ${num(AIR_FIELD.forward[1])});
  return tint * glow * forward;
}
`);

/**
 * A ramp of (at, tone) stops as a WGSL function of `at`, flat past either end: a chain of mixes on constants (no array
 * the GPU would keep in memory), its tones linear and, with `unit`, at unit luminance.
 */
function rampFunction(name: string, ramp: readonly (readonly [number, string])[], unit: boolean): string {
  const tones = ramp.map(([, hex]) => {
    const c = linearColor(hex), y = unit ? 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]! : 1;
    return vec(c.map(x => x / y));
  });
  const steps = ramp.slice(1).map(([at], i) =>
    `  c = mix(c, ${tones[i + 1]}, clamp((at - ${num(ramp[i]![0])}) * ${num(1 / (at - ramp[i]![0]))}, 0.0, 1.0));`);
  return `fn ${name}(at: f32) -> vec3f {\n  var c = ${tones[0]};\n${steps.join("\n")}\n  return c;\n}`;
}
const range = (r: readonly [number, number]) => `vec2f(${num(r[0])}, ${num(r[1] - r[0])})`;
const { galaxy: GALAXY, hydrogen: HYDROGEN, cirrus: CIRRUS } = SKY;

export const skyCubeModule = wgsl("sky cube", /* wgsl */ `
const LOG2_10 = 3.3219281;

/** s's component along \`axis\` and its other two (the face's plane). */
fn faceSplit(s: vec3f, axis: u32) -> vec3f {
  if (axis == 0u) { return s.xyz; }
  if (axis == 1u) { return s.yxz; }
  return s.zxy;
}

fn faceJoin(major: f32, p: vec2f, axis: u32) -> vec3f {
  if (axis == 0u) { return vec3f(major, p.x, p.y); }
  if (axis == 1u) { return vec3f(p.x, major, p.y); }
  return vec3f(p.x, p.y, major);
}

/** The direction of face \`face\`'s plane point \`p\` (u across, v down the texture, −1 to 1): not normalised. */
fn faceDirection(face: u32, p: vec2f) -> vec3f {
  switch (face) {
    case 0u: { return vec3f(1.0, -p.y, -p.x); }
    case 1u: { return vec3f(-1.0, -p.y, p.x); }
    case 2u: { return vec3f(p.x, 1.0, p.y); }
    case 3u: { return vec3f(p.x, -1.0, -p.y); }
    case 4u: { return vec3f(p.x, -p.y, 1.0); }
    default: { return vec3f(-p.x, -p.y, -1.0); }
  }
}

/** The plane point direction g meets on face \`face\` (g on that face's side): \`faceDirection\`'s inverse. */
fn faceUV(face: u32, g: vec3f) -> vec2f {
  switch (face) {
    case 0u: { return vec2f(-g.z, -g.y) / abs(g.x); }
    case 1u: { return vec2f(g.z, -g.y) / abs(g.x); }
    case 2u: { return vec2f(g.x, g.z) / abs(g.y); }
    case 3u: { return vec2f(g.x, -g.z) / abs(g.y); }
    case 4u: { return vec2f(g.x, -g.y) / abs(g.z); }
    default: { return vec2f(-g.x, -g.y) / abs(g.z); }
  }
}
`);

/**
 * The painted sky where a view is finer than its texels (\`finer\`), and the deep floor it is painted over. \`painted\` is
 * the sky's light in rgb and its faint stars' density in a, \`gx\`, \`gy\` the pixel's offsets in radians against
 * texels \`texel\` across: the light the Galaxy gives above the floor is broken by fractal grain finer than the
 * texels', as dust and star clouds are (look.ts SKY.galaxy.lanes.fine), fading out as the pixel grows to the texel:
 * none at the helm's field of view, where a pixel is about a texel.
 */
export const skyDetailModule = wgsl("sky detail", /* wgsl */ `
const SPACE_DEEP = ${rgb(SKY.deep)};

fn finer(painted: vec4f, g: vec3f, gx: vec3f, gy: vec3f, texel: f32) -> vec4f {
  let reach = clamp((texel - 1.5 * max(length(gx), length(gy))) / texel, 0.0, 1.0);
  if (reach <= 0.0) { return painted; }
  let grain = mix(1.0, 0.3 + 1.4 * fractalNoise(g * ${num(GALAXY.lanes.fine.grain)}, 3u, 97u), ${num(GALAXY.lanes.fine.texture)} * reach);
  return vec4f(SPACE_DEEP + max(painted.rgb - SPACE_DEEP, vec3f(0.0)) * grain, painted.a);
}
`, [skyNoiseModule]);

/**
 * The measured sky's light along g (galactic) from its fields (sky-data.ts SKY_FIELDS, filtered over the footprint
 * \`gx\`, \`gy\` of the neighbouring directions' offsets): the Milky Way, hydrogen and cirrus graded as a long exposure
 * grades them (look.ts SKY) over the deep floor, at display value, and how clumped the stars are there
 * (sky-stars.ts STARFIELD.clump). Needs \`skyFields\` and \`skySampler\` bound. The sky never moves in
 * galactic axes, so the WebGPU sky bakes it once (\`skyBakeModule\`) and the pass reads that; WebGL2 paints it per pixel.
 */
export const skyPaintModule = wgsl("sky paint", /* wgsl */ `
// Each field's encoding (sky-data.ts SKY_FIELDS.range): its lowest value and span.
const GLOW_RANGE = ${range(SKY_FIELDS.range.glow)};
const COLOUR_RANGE = ${range(SKY_FIELDS.range.colour)};
const DUST_RANGE = ${range(SKY_FIELDS.range.dust)};
const HYDROGEN_RANGE = ${range(SKY_FIELDS.range.hydrogen)};
const HYDROGEN_TONE = ${rgb(HYDROGEN.tone)};
const CIRRUS_TONE = ${rgb(CIRRUS.tone)};

/** The Milky Way's tone by its light's BP−RP (look.ts SKY.galaxy.tones), at unit luminance. */
${rampFunction("galaxyTone", GALAXY.tones, true)}

/** The Galaxy's light relative to its brightest, from the fields' R. */
fn glowOf(encoded: f32) -> f32 { return exp2((GLOW_RANGE.x + encoded * GLOW_RANGE.y) * LOG2_10); }

/**
 * The Milky Way along g (galactic) from its fields (sky-data.ts SKY_FIELDS, filtered over the pixel): its light lifted
 * by the stretch in the tone of its colour, which the dust's reddening carries into amber and umber lanes, the lanes'
 * own light broken below the survey's 0.1° by fractal grain as the dust's filaments are; ionised hydrogen's glow in
 * dusky rose, its 6′ survey broken below that by fractal grain as Earth's fields are; and the dust's faint cirrus
 * where the Galaxy's own light is weak.
 */
fn milkyWay(fields: vec4f, g: vec3f) -> vec3f {
  let light = max(glowOf(fields.r) - ${num(GALAXY.floor)}, 0.0);
  let value = ${num(GALAXY.level)} * asinh(light * ${num(GALAXY.stretch)}) / ${num(Math.asinh(GALAXY.stretch))};
  let dust = DUST_RANGE.x + fields.b * DUST_RANGE.y;
  let lane = clamp((dust - ${num(GALAXY.lanes.from)}) / ${num(GALAXY.lanes.to - GALAXY.lanes.from)}, 0.0, 1.0);
  let filaments = mix(1.0, 0.3 + 1.4 * fractalNoise(g * ${num(GALAXY.lanes.grain)}, 3u, 83u), ${num(GALAXY.lanes.texture)} * lane);
  var c = SPACE_DEEP + galaxyTone(COLOUR_RANGE.x + fields.g * COLOUR_RANGE.y) * (value * filaments);
  let hydrogen = clamp((HYDROGEN_RANGE.x + fields.a * HYDROGEN_RANGE.y - ${num(HYDROGEN.from)}) / ${num(HYDROGEN.to - HYDROGEN.from)}, 0.0, 1.0);
  if (hydrogen > 0.0) {
    let grain = mix(1.0, 0.3 + 1.4 * fractalNoise(g * ${num(HYDROGEN.grain)}, 3u, 61u), ${num(HYDROGEN.texture)});
    c += HYDROGEN_TONE * (hydrogen * hydrogen * ${num(HYDROGEN.level)} * grain);
  }
  let cirrus = clamp((dust - ${num(CIRRUS.from)}) / ${num(CIRRUS.reach)}, 0.0, 1.0);
  c += CIRRUS_TONE * (cirrus * clamp(1.0 - value / 0.06, 0.0, 1.0) * ${num(CIRRUS.level)});
  return c;
}

/**
 * Interpolate measured texels in f32, not the normalized texture unit's fixed-point filter. On Metal, a one-code
 * RGBA8 ramp has only 17 filtered values; the nonlinear light/colour grade makes those plateaus visible as bands.
 * Nearest cube taps retain the shipped BC7/RGBA8 measurements without that second quantization. Directions just
 * outside a face naturally select its neighbour, including the cube's seams. skySampler must be nearest in all axes.
 */
fn skyFieldsLevel(g: vec3f, level: f32) -> vec4f {
  let a = abs(g);
  var axis = 2u;
  if (a.x >= a.y && a.x >= a.z) { axis = 0u; }
  else if (a.y >= a.z) { axis = 1u; }
  let split = faceSplit(g, axis);
  let plane = split.yz / abs(split.x);
  let size = f32(textureDimensions(skyFields, i32(level)).x);
  let grid = (plane * 0.5 + 0.5) * size - 0.5;
  let base = floor(grid);
  let weight = fract(grid);
  let lo = (base + 0.5) * (2.0 / size) - 1.0;
  let hi = lo + 2.0 / size;
  let major = sign(split.x);
  let c00 = textureSampleLevel(skyFields, skySampler, faceJoin(major, lo, axis), level);
  let c10 = textureSampleLevel(skyFields, skySampler, faceJoin(major, vec2f(hi.x, lo.y), axis), level);
  let c01 = textureSampleLevel(skyFields, skySampler, faceJoin(major, vec2f(lo.x, hi.y), axis), level);
  let c11 = textureSampleLevel(skyFields, skySampler, faceJoin(major, hi, axis), level);
  return mix(mix(c00, c10, weight.x), mix(c01, c11, weight.x), weight.y);
}

/** The same projected cube footprint as a gradient sample, with its between-mip interpolation also in f32. */
fn skyFieldsAt(g: vec3f, gx: vec3f, gy: vec3f) -> vec4f {
  let a = abs(g);
  var axis = 2u;
  if (a.x >= a.y && a.x >= a.z) { axis = 0u; }
  else if (a.y >= a.z) { axis = 1u; }
  let split = faceSplit(g, axis);
  let dx = faceSplit(gx, axis);
  let dy = faceSplit(gy, axis);
  let plane = split.yz / abs(split.x);
  let px = (dx.yz - plane * (sign(split.x) * dx.x)) / abs(split.x);
  let py = (dy.yz - plane * (sign(split.x) * dy.x)) / abs(split.x);
  let footprint = max(length(px), length(py)) * f32(textureDimensions(skyFields).x) * 0.5;
  let last = f32(textureNumLevels(skyFields) - 1u);
  let lod = clamp(log2(max(footprint, 1.0)), 0.0, last);
  let lower = floor(lod);
  let low = skyFieldsLevel(g, lower);
  if (lod == lower) { return low; }
  return mix(low, skyFieldsLevel(g, min(lower + 1.0, last)), lod - lower);
}

/**
 * The painted sky along g with footprint \`gx\`, \`gy\`: the Milky Way's light in rgb and in a how clumped the stars are
 * there (STARFIELD.clump): the Galaxy's light, which is Gaia's own faint sources', at 64 texels a face over its broad
 * mean at 16, so the sky's real loose groups and emptier patches (not its smooth gradient) show in the stars' scatter.
 */
fn measuredSky(g: vec3f, gx: vec3f, gy: vec3f) -> vec4f {
  let levels = f32(textureNumLevels(skyFields));
  let near = glowOf(skyFieldsLevel(g, max(levels - ${num(STARFIELD.clump.near)}, 0.0)).r);
  let broad = glowOf(skyFieldsLevel(g, max(levels - ${num(STARFIELD.clump.broad)}, 0.0)).r);
  return vec4f(milkyWay(skyFieldsAt(g, gx, gy), g), pow(clamp(near / broad, ${num(STARFIELD.clump.least)}, ${num(STARFIELD.clump.most)}), ${num(STARFIELD.clump.power)}));
}
`, [skyNoiseModule, skyCubeModule, skyDetailModule]);

/** The measured sky read straight from its fields at every pixel, finer than their texels: WebGL2's (the WebGPU sky reads its bake). */
export const measuredSkyModule = wgsl("sky measured", /* wgsl */ `
fn paintedSky(g: vec3f, gx: vec3f, gy: vec3f) -> vec4f {
  return finer(measuredSky(g, gx, gy), g, gx, gy, 2.0 / f32(textureDimensions(skyFields).x));
}
`, [skyPaintModule]);

/**
 * The sky's static light baked once into a cube (rgba16float, galactic axes, WebGPU's face order): every texel the
 * measured sky along its direction (`measuredSky`), its footprint the next texel's. Needs the bake's cube and the fields
 * bound as written; dispatched over each face at the cube's size.
 */
export const skyBakeModule = wgsl("sky bake", /* wgsl */ `
@group(0) @binding(0) var bake: texture_storage_2d_array<rgba16float, write>;
@group(1) @binding(0) var skyFields: texture_cube<f32>;
@group(1) @binding(1) var skySampler: sampler;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(bake).x;
  if (id.x >= size || id.y >= size) { return; }
  let step = 2.0 / f32(size);
  let p = (vec2f(id.xy) + 0.5) * step - 1.0;
  let g = normalize(faceDirection(id.z, p));
  let gx = normalize(faceDirection(id.z, p + vec2f(step, 0.0))) - g;
  let gy = normalize(faceDirection(id.z, p + vec2f(0.0, step))) - g;
  textureStore(bake, id.xy, id.z, measuredSky(g, gx, gy));
}
`, [skyPaintModule]);

/**
 * The backdrop as the sky reads it, in the system's axes: the painted sky (\`paintedSky\`: its light and the faint stars'
 * density, over the pixel's footprint) and (the drawn sky only) the stars, display-sized, at display value before the
 * backdrop's gain. Needs \`paintedSky\`, \`skyStars\`, \`skyCells\`, \`skyFaint\` and \`skyFaintCells\` (sky-view.ts).
 */
export const backdropModule = wgsl("sky backdrop", /* wgsl */ `
const GALAXY_CORE = ${vec(GALAXY_CORE)};
const GALAXY_SIDE = ${vec(GALAXY_SIDE)};
const GALAXY_POLE = ${vec(GALAXY_POLE)};
const CELLS = ${STARS.cells}u;
const FAINT_CELLS = ${FAINT_STARS.cells}u;
const REACH = vec2f(${num(STARS.reach.faint)}, ${num(STARS.reach.bright - STARS.reach.faint)});
const QUARTER_PI = ${STARFIELD.quarterPi};

/** A catalogue star (sky-data.ts STARS): its galactic direction and its V and B−V as two f16. */
struct CatalogueStar { at: vec3f, packed: u32 }

/** s (the system's axes) in galactic axes: toward the Galaxy's centre, toward longitude 90°, its north pole. */
fn galactic(s: vec3f) -> vec3f { return vec3f(dot(s, GALAXY_CORE), dot(s, GALAXY_SIDE), dot(s, GALAXY_POLE)); }

/** A star's tone by its B−V (look.ts SKY.stars). */
${rampFunction("starTone", SKY.stars, false)}

/** A catalogue star's peak light from its V and B−V (\`measured\`): its flux's compression (STARFIELD.catalogue), in its tone. */
fn starLight(measured: vec2f) -> vec3f {
  return starTone(measured.y) * (${num(STARFIELD.catalogue.gain)} * exp2(-0.4 * measured.x * ${num(STARFIELD.catalogue.gamma)} * LOG2_10));
}

/** How far from a catalogue star its cells reach (sky-data.ts STARS.reach): the list a pixel reads holds every star within this. */
fn starReach(v: f32) -> f32 {
  return REACH.x + REACH.y * clamp((${num(STARS.reach.from)} - v) / ${num(STARS.reach.span)}, 0.0, 1.0);
}

/** How many widths a catalogue star's core has at its V (STARFIELD.disc): 1 at the faint end, broader the brighter, small and sharp again for the brightest. */
fn starSize(v: f32) -> f32 {
  let full = 1.0 + ${num(STARFIELD.disc.grow)} * clamp((${num(STARFIELD.disc.from)} - v) / ${num(STARFIELD.disc.span)}, 0.0, 1.0);
  return mix(${num(STARFIELD.disc.core.size)}, full, smoothstep(${num(STARFIELD.disc.core.bright)}, ${num(STARFIELD.disc.core.mid)}, v));
}

/** A catalogue star's profile at squared distance \`d2\` for a disc of width \`rho\`: 1 at its centre, past 3·rho nothing. */
fn starDisc(d2: f32, rho: f32) -> f32 {
  let q = d2 / (rho * rho);
  return exp(-0.5 * pow(q, ${num(STARFIELD.disc.power / 2)}));
}

/**
 * The faint star of one grid (\`cells\` a side, \`seed\`) in the cell s falls in, \`u\` its equal-angle coordinates on
 * the face \`face\` (\`major\` and \`axis\` its sign and axis): kept with chance \`keep\`, a Gaussian \`sigma\` wide
 * (radians), nearly always at the edge of seeing. It stands within the cell's middle (STARFIELD.jitter), so its light
 * has faded out before the cell's edge and no neighbour need be read.
 */
fn starOnGrid(s: vec3f, u: vec2f, face: u32, major: f32, axis: u32, cells: f32, seed: u32, keep: f32, sigma: f32) -> vec3f {
  let here = (u * 0.5 + 0.5) * cells;
  let cell = min(floor(here), vec2f(cells - 1.0));
  let h = skyHash(((face * u32(cells) + u32(cell.y)) * u32(cells) + u32(cell.x)) * 7u + seed);
  if (f32(h) / 4294967295.0 >= keep) { return vec3f(0.0); }
  let at = cell + 0.5 + (vec2f(skyRandom(h + 1u), skyRandom(h + 2u)) - 0.5) * ${STARFIELD.jitter};
  // A cell spans 2·QUARTER_PI/cells of angle along each axis, at least 0.7 of it across the sky: past three Gaussians'
  // widths a star gives nothing, and is passed before its direction is found.
  if (any(abs(at - here) > vec2f(3.0 * sigma * cells / (1.4 * QUARTER_PI)))) { return vec3f(0.0); }
  let star = normalize(faceJoin(sign(major), tan((at / cells * 2.0 - 1.0) * QUARTER_PI), axis));
  let offset = s - star;
  let r = skyRandom(h + 3u);
  let tint = skyRandom(h + 4u);
  return starTone(0.35 + 0.95 * tint * tint) * (exp(-0.5 * dot(offset, offset) / (sigma * sigma)) * pow(r, ${STARFIELD.faintPower}.0) * ${STARFIELD.faint});
}

/**
 * The faint stars about s (the system's axes), kept at \`density\`: on s's own face and, near a face's edge, the next
 * face's too, so no star is cut at a seam; each face's equal-angle coordinates found once for every grid.
 */
fn faintStars(s: vec3f, density: f32, sigma: f32) -> vec3f {
  let a = abs(s);
  let most = max(a.x, max(a.y, a.z));
  var sum = vec3f(0.0);
  for (var axis = 0u; axis < 3u; axis++) {
    if (a[axis] < most * ${STARFIELD.seam}) { continue; }
    let split = faceSplit(s, axis);
    let major = split.x;
    let u = atan(split.yz / abs(major)) / QUARTER_PI;
    let face = axis * 2u + select(1u, 0u, major > 0.0);
    sum += ${STAR_GRIDS.map((cells, i) => `starOnGrid(s, u, face, major, axis, ${cells}.0, ${STARFIELD.gridSeeds[i]}u, density, sigma)`).join("\n      + ")};
  }
  return sum;
}

fn catalogueCell(g: vec3f) -> u32 {
  let a = abs(g);
  var face = 0u;
  var uv: vec2f;
  if (a.x >= a.y && a.x >= a.z) { face = select(1u, 0u, g.x > 0.0); uv = select(vec2f(g.z, -g.y), vec2f(-g.z, -g.y), g.x > 0.0) / a.x; }
  else if (a.y >= a.z) { face = select(3u, 2u, g.y > 0.0); uv = select(vec2f(g.x, -g.z), vec2f(g.x, g.z), g.y > 0.0) / a.y; }
  else { face = select(5u, 4u, g.z > 0.0); uv = select(vec2f(-g.x, -g.y), vec2f(g.x, -g.y), g.z > 0.0) / a.z; }
  let cell = min(vec2u((uv * 0.5 + 0.5) * f32(CELLS)), vec2u(CELLS - 1u));
  return (face * CELLS + cell.y) * CELLS + cell.x;
}

/**
 * The catalogue's stars about g (galactic) in its own cell, whose list holds every star within its reach: each a disc
 * (STARFIELD.disc) of \`sigma\` times its size, round as the eye sees a star from space; bloom gives the brightest
 * their glow.
 */
fn catalogueStars(g: vec3f, sigma: f32) -> vec3f {
  var sum = vec3f(0.0);
  let cell = catalogueCell(g);
  let last = min(skyCells[cell + 1u], skyCells[cell] + 64u);
  for (var i = skyCells[cell]; i < last; i++) {
    let star = skyStars[i];
    let offset = g - star.at;
    let d2 = dot(offset, offset);
    let measured = unpack2x16float(star.packed);
    let rho = sigma * starSize(measured.x);
    let glow = 1.0 - smoothstep(${num(STARFIELD.halo.bright)}, ${num(STARFIELD.halo.faint)}, measured.x);
    let reach = starReach(measured.x);
    let cut = min(reach, select(3.0 * rho, 3.0 * ${num(STARFIELD.halo.wide.reach)} * sigma, glow > 0.0));
    if (d2 > cut * cut) { continue; }
    let light = starLight(measured);
    let fade = 1.0 - smoothstep(0.36, 1.0, d2 / (reach * reach));
    let away = sqrt(d2) / sigma;
    let halo = ${num(STARFIELD.halo.level)} * exp(-away / ${num(STARFIELD.halo.reach)}) + ${num(STARFIELD.halo.wide.level)} * exp(-away / ${num(STARFIELD.halo.wide.reach)});
    sum += (light * starDisc(d2, rho) + light * sqrt(starTone(measured.y)) * (glow * halo)) * fade;
  }
  return sum;
}

/**
 * The faint catalogue's stars (sky-data.ts FAINT_STARS) about g (galactic), each Gaussian \`sigma\` wide. A star stands
 * in its own cell alone, so the cells within three widths of g are read: mostly one, on g's own face and, near an
 * edge, the next face's, so no star is cut at a seam.
 */
fn faintCatalogue(g: vec3f, sigma: f32) -> vec3f {
  var sum = vec3f(0.0);
  let a = abs(g);
  let most = max(a.x, max(a.y, a.z));
  let size = f32(FAINT_CELLS);
  for (var axis = 0u; axis < 3u; axis++) {
    if (a[axis] < most * ${STARFIELD.seam}) { continue; }
    let face = axis * 2u + select(1u, 0u, faceSplit(g, axis).x > 0.0);
    let uv = faceUV(face, g);
    let at = (uv * 0.5 + 0.5) * size;
    // Three widths in cells: a cell spans 2 / size of the plane, which covers an angle of at least 1 / (1 + |uv|²) of it.
    let reach = 3.0 * sigma * (1.0 + dot(uv, uv)) * size * 0.5;
    let low = vec2i(max(floor(at - reach), vec2f(0.0)));
    let high = vec2i(min(floor(at + reach), vec2f(size - 1.0)));
    // The plane's metric at g: the squared angle to a point Δ away is (1 + v²)Δu² + (1 + u²)Δv² − 2uvΔuΔv over (1 + |uv|²)².
    let metric = (1.0 + dot(uv, uv)) * (1.0 + dot(uv, uv));
    for (var y = low.y; y <= high.y; y++) {
      for (var x = low.x; x <= high.x; x++) {
        let cell = (face * FAINT_CELLS + u32(y)) * FAINT_CELLS + u32(x);
        let end = skyFaintCells[cell + 1u];
        for (var i = skyFaintCells[cell]; i < end; i++) {
          let star = skyFaint[i];
          let inside = vec2f(vec2u(star.x & 65535u, star.x >> 16u)) / 65536.0;
          let delta = (vec2f(f32(x), f32(y)) + inside) * (2.0 / size) - 1.0 - uv;
          let d2 = ((1.0 + uv.y * uv.y) * delta.x * delta.x + (1.0 + uv.x * uv.x) * delta.y * delta.y - 2.0 * uv.x * uv.y * delta.x * delta.y) / metric;
          if (d2 > 9.0 * sigma * sigma) { continue; }
          sum += starLight(unpack2x16float(star.y)) * max(exp(-0.5 * d2 / (sigma * sigma)) - 0.0111, 0.0);
        }
      }
    }
  }
  return sum;
}

/**
 * The share of the painter's faint stars kept where the Galaxy's light stands \`light\` over the floor
 * (sky-stars.ts STARFIELD.density): the light's grade (\`milkyWay\`) undone to the Galaxy's own, relative to its brightest.
 */
fn starDensity(light: f32) -> f32 {
  let glow = sinh(clamp(light / ${num(GALAXY.level)}, 0.0, 1.0) * ${num(Math.asinh(GALAXY.stretch))}) / ${num(GALAXY.stretch)} + ${num(GALAXY.floor)};
  return clamp(${num(STARFIELD.density.floor)} + ${num(STARFIELD.density.gain)} * pow(glow, ${num(STARFIELD.density.power)}), 0.0, 1.0);
}

/**
 * The backdrop along s with neighbours' offsets \`sx\`, \`sy\` (the system's axes): the painted sky over that footprint
 * and the stars at \`stars\` of their light (none at 0), \`display\` a display pixel (radians). A star is a Gaussian at
 * least a pixel wide, its light held over its area against the display's pixel, so it keeps its brightness at any
 * render scale and the temporal pass holds it still.
 */
fn backdropAt(s: vec3f, sx: vec3f, sy: vec3f, stars: f32, display: f32) -> vec3f {
  let g = galactic(s);
  let gx = galactic(sx);
  let gy = galactic(sy);
  let painted = paintedSky(g, gx, gy);
  var c = painted.rgb;
  if (stars > 0.0) {
    let pixel = max(length(sx), length(sy));
    let sigma = max(pixel * ${STARFIELD.pixelSigma}, display * ${STARFIELD.displaySigma});
    let level = display * ${STARFIELD.displaySigma} / sigma;
    // The Galaxy's light over the floor, and how far the stars' clumps show through it (they fade into the Milky Way's own).
    let light = max(dot(painted.rgb, vec3f(0.2126, 0.7152, 0.0722)) - ${num(DEEP_LUMA)}, 0.0);
    let clump = mix(painted.a, 1.0, smoothstep(${num(STARFIELD.clump.fade[0])}, ${num(STARFIELD.clump.fade[1])}, light));
    c += (faintStars(s, min(starDensity(light) * clump, 1.0), sigma) + faintCatalogue(g, sigma) * clump + catalogueStars(g, sigma)) * (level * level * stars);
  }
  return c;
}
`, [skyNoiseModule, skyCubeModule]);
