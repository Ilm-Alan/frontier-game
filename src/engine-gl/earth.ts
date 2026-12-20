// The bodies' GLSL: sky-view.ts's skyEarthModule and skyGroundModule as naga translates them (earth.generated.ts,
// tools/paint-glsl), the same maps, paint, relief, craters, clouds and lights as WebGPU's, filled with WebGL2's own
// pieces below and drawn under its own air march. No temporal history here: the air's steps sit at their middles.
import { fetchAsset } from "../engine/assets";
import { decodeBc7 } from "../shared/bc7";
import { readKtx2Array } from "../shared/ktx2";
import { AIRS } from "../engine/sky-atmosphere";
import { BODY_CODE } from "../engine/sky-view";
import { LATTICE_SIZE, latticeBoxes } from "../engine/sky-lattice";
import { earthEdge, earthSampler, earthWraps, EARTH_LEVELS, EARTH_LIGHT, EARTH_MAPS, EARTH_TEXTURES } from "../shared/earth-light";
import { linearColor } from "../shared/look";
import { earthGlsl } from "./earth.generated";
import { createTexture } from "./gl";
import { lowMemoryGraphics } from "../engine/resource-tier";

const f = (n: number) => Number.isInteger(n) ? `${n}.0` : `${n}`;
const rgb = (color: string) => `vec3(${linearColor(color).map(f).join(", ")})`;
const vector = (values: readonly number[]) => `vec3(${values.map(f).join(", ")})`;
/** A value of each atmosphere (AIRS) as a GLSL array, read at the body's air layer. */
const perAir = (value: (air: (typeof AIRS)[number]) => number | readonly number[]) => {
  const values = AIRS.map(value);
  return `${typeof values[0] === "number" ? "float" : "vec3"}[${AIRS.length}](${values.map(v => typeof v === "number" ? f(v) : vector(v)).join(", ")})`;
};

/** The sky program's Earth samplers, in EARTH_MAPS' order: each texture (a level's fields and terrain, or both as the layers of one array), then the night's lights. */
export const EARTH_SAMPLERS = [...EARTH_TEXTURES.map(({ asset }) => `u_${earthSampler(asset)}`), "u_earthNight"];
/** Whether each of EARTH_SAMPLERS is a two-layer array. */
export const EARTH_ARRAYS = [...EARTH_TEXTURES.map(({ layers }) => layers > 1), false];

/** The Mars/Venus/Ceres/Luna array (layers 0/1/2/3), matching sky-assets.ts BODY_MAPS. */
export const BODY_SAMPLERS = ["u_rockSurfaces"] as const;

/**
 * Loads the Mars/Venus/Ceres/Luna maps into BODY_SAMPLERS' unit `first`, sRGB with their mips as WebGPU's
 * (sky-assets.ts): Mars's, Ceres's and Luna's packed normal, terrain tone and height and Venus's cloud and glow fields
 * from their BC7 array, compressed where the device has BPTC, else decoded, coarse on a small device as Earth's. The
 * globe wraps east–west only.
 */
export async function loadBodyMaps(gl: WebGL2RenderingContext, first: number): Promise<void> {
  const bptc = gl.getExtension("EXT_texture_compression_bptc");
  const coarse = lowMemoryGraphics(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, bptc !== null);
  const source = readKtx2Array(await (await fetchAsset(`rock-surfaces${coarse ? "-coarse" : ""}.ktx2`)).arrayBuffer(), "rock-surfaces");
  const target = gl.TEXTURE_2D_ARRAY, layers = source.layers;
  gl.activeTexture(gl.TEXTURE0 + first);
  const old = gl.getParameter(gl.TEXTURE_BINDING_2D_ARRAY) as WebGLTexture | null;
  createTexture(gl, first, target, "mipmap");
  gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const format = bptc ? bptc.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT : gl.SRGB8_ALPHA8;
  gl.texStorage3D(target, source.levels.length, format, source.width, source.height, layers);
  source.levels.forEach((blocks, mip) => {
    const width = Math.max(1, source.width >> mip), height = Math.max(1, source.height >> mip);
    if (bptc) gl.compressedTexSubImage3D(target, mip, 0, 0, 0, width, height, layers, format, blocks);
    else gl.texSubImage3D(target, mip, 0, 0, 0, width, height, layers, gl.RGBA, gl.UNSIGNED_BYTE, decodeBc7(blocks, width, height, layers));
  });
  gl.texParameteri(target, gl.TEXTURE_MAX_LEVEL, source.levels.length - 1);
  gl.deleteTexture(old);
}

/**
 * Loads the shipped native BC7 maps, using hardware compression when available and our RGBA decoder otherwise.
 * Both paths retain all geographic levels and the night map; a level ends at its edges and wraps only where it spans
 * every longitude. A level's fields and terrain are the two layers of one array.
 */
export async function loadEarth(gl: WebGL2RenderingContext, first: number): Promise<void> {
  const bptc = gl.getExtension("EXT_texture_compression_bptc");
  const coarse = lowMemoryGraphics(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, bptc !== null);
  await Promise.all(EARTH_MAPS.map(async (name, i) => {
    const response = await fetchAsset(`${name}${coarse ? "-coarse" : ""}.ktx2`);
    const source = readKtx2Array(await response.arrayBuffer(), name);
    const target = EARTH_ARRAYS[i] ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, layers = EARTH_ARRAYS[i] ? 2 : 1;
    if (source.layers !== layers) throw new Error(`${name}: expected ${layers} Earth layers, found ${source.layers}`);
    createTexture(gl, first + i, target, "mipmap");
    const level = EARTH_LEVELS.find(({ name: owner }) => owner === EARTH_TEXTURES[i]?.level);
    if (!(level ? earthWraps(level) : name === "earth-night")) gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const format = bptc ? bptc.COMPRESSED_RGBA_BPTC_UNORM_EXT : gl.RGBA8;
    if (target === gl.TEXTURE_2D_ARRAY) gl.texStorage3D(target, source.levels.length, format, source.width, source.height, layers);
    source.levels.forEach((blocks, mip) => {
      const width = Math.max(1, source.width >> mip), height = Math.max(1, source.height >> mip);
      if (target === gl.TEXTURE_2D_ARRAY) {
        if (bptc) gl.compressedTexSubImage3D(target, mip, 0, 0, 0, width, height, layers, format, blocks);
        else {
          const each = blocks.byteLength / layers;
          for (let layer = 0; layer < layers; layer++)
            gl.texSubImage3D(target, mip, 0, 0, layer, width, height, 1, gl.RGBA, gl.UNSIGNED_BYTE, decodeBc7(blocks.subarray(layer * each, (layer + 1) * each), width, height));
        }
      } else if (bptc) gl.compressedTexImage2D(target, mip, format, width, height, 0, blocks);
      else gl.texImage2D(target, mip, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, decodeBc7(blocks, width, height));
    });
    gl.texParameteri(target, gl.TEXTURE_MAX_LEVEL, source.levels.length - 1);
  }));
}

/** The sky program's sampler of the baked lattices (engine/sky-lattice.ts) the paint's slow noise reads (sky-view.ts skyLattice). */
export const EARTH_LATTICE = "u_skyLattice";

/**
 * sky-lattice.ts's bake as a pass over each layer of the atlas, a texel to a pixel: its WGSL's `latticeByte`,
 * `latticeIn` and `latticeKey` in GLSL ES 3.00, the same integer arithmetic, each byte written as its value over 255
 * for the r8 target.
 */
export const LATTICE_PROGRAM = {
  label: "sky lattice",
  vertex: /* glsl */ `#version 300 es
void main() {
  gl_Position = vec4(vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0, 0.0, 1.0);
}`,
  fragment: /* glsl */ `#version 300 es
precision highp float;
precision highp int;
uniform int u_layer;
layout(location = 0) out vec4 o_value;

uint skyHash(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}

uint latticeByte(uint key) {
  uint h = skyHash(skyHash(key));
  uint k = uint(h >= 16777216u) + uint(h >= 33554432u) + uint(h >= 67108864u) + uint(h >= 134217728u)
    + uint(h >= 268435456u) + uint(h >= 536870912u) + uint(h >= 1073741824u) + uint(h >= 2147483648u);
  uint a = h >> k;
  uint rest = h & ((1u << k) - 1u);
  uint tie = (1u << k) >> 1u;
  if (k > 0u && (rest > tie || (rest == tie && (a & 1u) == 1u))) a += 1u;
  return (((a * 255u) >> (31u - k)) + 1u) >> 1u;
}

bool latticeIn(ivec3 local, ivec3 extent) { return all(greaterThanEqual(local, ivec3(0))) && all(lessThan(local, extent)); }

uint latticeKey(ivec3 corner, uint seed) {
  uvec3 c = uvec3(corner);
  return ((c.x * 73856093u) ^ (c.y * 19349663u)) ^ ((c.z * 83492791u) ^ seed);
}

void main() {
  ivec3 at = ivec3(ivec2(gl_FragCoord.xy), u_layer);
  uint key = 0u;
  bool found = false;
${latticeBoxes("ivec3")}
  o_value = vec4(found ? float(latticeByte(key)) / 255.0 : 0.0, 0.0, 0.0, 1.0);
}`,
};

/** The lattice atlas's 3D texture on `unit`, empty until `bakeLattice` fills it. */
export function createLattice(gl: WebGL2RenderingContext, unit: number): WebGLTexture {
  const texture = createTexture(gl, unit, gl.TEXTURE_3D, "linear");
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
  gl.texStorage3D(gl.TEXTURE_3D, 1, gl.R8, ...LATTICE_SIZE);
  return texture;
}

/** Fills `texture` (`createLattice`) with the lattice atlas: `program`, built from LATTICE_PROGRAM and deleted once it has drawn, to each of its layers. */
export function bakeLattice(gl: WebGL2RenderingContext, program: WebGLProgram, texture: WebGLTexture): void {
  const [width, height, depth] = LATTICE_SIZE;
  const framebuffer = gl.createFramebuffer(), layer = gl.getUniformLocation(program, "u_layer");
  const drawing = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null, using = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
  const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array, dithering = gl.isEnabled(gl.DITHER);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
  gl.viewport(0, 0, width, height);
  gl.disable(gl.DITHER);
  gl.useProgram(program);
  for (let z = 0; z < depth; z++) {
    gl.framebufferTextureLayer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, texture, 0, z);
    gl.uniform1i(layer, z);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  if (dithering) gl.enable(gl.DITHER);
  gl.viewport(viewport[0]!, viewport[1]!, viewport[2]!, viewport[3]!);
  gl.useProgram(using);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, drawing);
  gl.deleteFramebuffer(framebuffer);
  gl.deleteProgram(program);
}

/** The finer geographic level's authored edge blend (sky-view.ts earthWeight). */
function earthWeight(i: number): string {
  const level = EARTH_LEVELS[i]!;
  return `float earthWeight${i}_(vec2 uv) {
  vec2 local = earthLocal${i}_(uv);
  return u_earthDetail * smoothstep(0.0, ${f(level.fade)}, ${earthEdge(level)});
}`;
}

export const EARTH_GLSL = /* glsl */ `
uniform float u_earthDetail;
const float PI = 3.14159265;
// Each atmosphere's painted rim and its lift against space (sky-atmosphere.ts AIRS, look.ts SKY), at the body's air layer.
const vec3 AIR_RIM[${AIRS.length}] = vec3[${AIRS.length}](${AIRS.map(air => rgb(air.rim)).join(", ")});
const float AIR_LIMB[${AIRS.length}] = ${perAir(air => air.limb)};
// Each atmosphere's coefficients (sky-atmosphere.ts AIRS), at the body's air layer.
const vec3 RAYLEIGH[${AIRS.length}] = ${perAir(air => air.rayleigh)};
const vec3 MIE[${AIRS.length}] = ${perAir(air => air.mie)};
const vec3 MIE_ABSORB[${AIRS.length}] = ${perAir(air => air.mieAbsorb)};
const vec3 OZONE[${AIRS.length}] = ${perAir(air => air.ozone)};
const float RAYLEIGH_HEIGHT[${AIRS.length}] = ${perAir(air => air.rayleighHeight)};
const float MIE_HEIGHT[${AIRS.length}] = ${perAir(air => air.mieHeight)};
const float OZONE_CENTER[${AIRS.length}] = ${perAir(air => air.ozoneCenter)};
const float OZONE_WIDTH[${AIRS.length}] = ${perAir(air => air.ozoneHalfWidth)};
const float AIR_TOP[${AIRS.length}] = ${perAir(air => air.top)};
const float MIE_G[${AIRS.length}] = ${perAir(air => air.mieG)};
vec3 airDensity(int layer, float altitude) {
  float a = max(altitude, 0.0);
  return vec3(exp(-a / RAYLEIGH_HEIGHT[layer]), exp(-a / MIE_HEIGHT[layer]), max(1.0 - abs(a - OZONE_CENTER[layer]) / OZONE_WIDTH[layer], 0.0));
}
vec3 airExtinction(int layer, vec3 k) { return RAYLEIGH[layer] * k.x + (MIE[layer] + MIE_ABSORB[layer]) * k.y + OZONE[layer] * k.z; }

// Approximate curved exponential columns: vertical at high sun, finite at the tangent, and both halves of the
// tangent column for a setting sun. The ground occludes sunlight separately, eased over the real sun's disc.
float airColumn(float r, float mu, float height) {
  float positive = abs(mu);
  float outward = exp(-(r - 1.0) / height) * 2.0 * height
    / (positive + sqrt(positive * positive + 8.0 * height / (PI * r)));
  if (mu >= 0.0) return outward;
  float tangent = max(r * sqrt(max(1.0 - mu * mu, 0.0)), 1.0);
  return max(2.0 * exp(-(tangent - 1.0) / height) * sqrt(PI * tangent * height * 0.5) - outward, 0.0);
}
${earthGlsl({ earthWeight1: earthWeight(1), earthWeight2: earthWeight(2), earthWeight3: earthWeight(3),
  // WebGL2's own: the sunlight through the air from the columns above, where WebGPU reads its compute-built table.
  earthAirSun: `vec3 earthAirSun(int layer, float r, float mu) {
  float horizon = -sqrt(max(1.0 - 1.0 / (r * r), 0.0));
  float visible = smoothstep(horizon - sunDir.w, horizon + sunDir.w, mu);
  float a = max(r - 1.0, 0.0);
  float x = clamp((a - OZONE_CENTER[layer]) / OZONE_WIDTH[layer], -1.0, 1.0);
  float ozoneColumn = OZONE_WIDTH[layer] * (x < 0.0 ? 1.0 - 0.5 * (x + 1.0) * (x + 1.0) : 0.5 * (1.0 - x) * (1.0 - x));
  vec3 tau = RAYLEIGH[layer] * airColumn(r, mu, RAYLEIGH_HEIGHT[layer])
    + (MIE[layer] + MIE_ABSORB[layer]) * airColumn(r, mu, MIE_HEIGHT[layer])
    + OZONE[layer] * ozoneColumn / sqrt(mu * mu + 2.0 * OZONE_WIDTH[layer] / r);
  return exp(-tau) * visible;
}`,
  // The renderer's uniforms: the key's light times the bodies' share of it.
  bodySun: `vec3 bodySun() {
  vec3 sun = sunColor.rgb * u_bodyLight;
  return mix(vec3(luminance(sun)), sun, ${f(EARTH_LIGHT.sunChroma)});
}`,
  // WebGL2's shortcut (sky-view.ts earthCloudDensity): the change across the pixel read at the neighbours moved by this
  // pixel's own fractal shift, not each by its own: the cuts' softness the same to the eye, 0.6 ms less at sol-helm.
  earthCloudDensity: `vec2 earthCloudDensity(SkyBody b, vec3 over, vec3 overX, vec3 overY, vec2 gx, vec2 gy, float footprint) {
  vec2 turn = vec2(cos(b.prime.w), sin(b.prime.w));
  vec3 n = cloudUndrift(b, over, turn), nx = cloudUndrift(b, overX, turn), ny = cloudUndrift(b, overY, turn);
  vec2 uv = bodyUv(b, n, 0.0);
  vec2 flow = earthTerrain(uv, gx, gy).ba * 2.0 - 1.0;
  float angle = 0.5 * atan(flow.y, flow.x);
  vec3 east = earthEast(b, n), north = cross(n, east);
  vec3 along = east * cos(angle) - north * sin(angle);
  float base = max(2.0 * earthTerrainArc(uv), ${f(EARTH_LIGHT.cloudFeature / 6_371_000)});
  vec3 moved = earthFractal(n, base, footprint, along, mix(1.5, 4.0, clamp(length(flow), 0.0, 1.0)), 503u);
  float density = earthTerrain(bodyUv(b, moved, 0.0), gx, gy).g;
  if (density <= 0.2 || density >= 0.97) return vec2(density, 0.0);
  float mapX = earthTerrain(bodyUv(b, normalize(moved + nx - n), 0.0), gx, gy).g;
  float mapY = earthTerrain(bodyUv(b, normalize(moved + ny - n), 0.0), gx, gy).g;
  vec3 cuts = abs(CLOUD_CUTS - density);
  float spread = length(vec2(mapX, mapY) - density);
  return vec2(density, min(cuts.x, min(cuts.y, cuts.z)) >= 3.0 * spread + 0.02 ? 0.0 : spread);
}`,
})}

// Body b's ground at the ray's hit (sky-view.ts skyView), each kind's from its one call site.
vec3 bodyGround(SkyBody b, vec3 o, vec3 d, vec3 dx, vec3 dy, vec3 sunlight) {
  int kind = int(b.north.w);
  if (kind == ${BODY_CODE.EARTH}) return earthGround(b, o, d, dx, dy, sunlight);
  if (kind == ${BODY_CODE.LUNA}) return lunaGround(b, o, d, dx, dy, sunlight);
  if (kind == ${BODY_CODE.CERES}) return ceresGround(b, o, d, dx, dy, sunlight);
  if (kind == ${BODY_CODE.VENUS}) return venusGround(b, o, d, dx, dy, sunlight);
  return marsGround(b, o, d, dx, dy, sunlight);
}

// Body b seen along d from o (its radii, about its centre) over what lies behind it, as sky-view.ts skyView draws it:
// the ground, then its air (b.toSun.w the layer, or -1 for none) over ground and space. WebGL2's own air (sky-view.ts
// airAlong reads compute-built Hillaire tables): single scattering in a short march, the sunlight from earthAirSun's
// columns.
vec3 bodySeen(SkyBody b, vec3 o, vec3 d, vec3 dx, vec3 dy, vec3 background) {
  int layer = int(b.toSun.w);
  vec3 l = b.toSun.xyz;
  float top = layer >= 0 ? 1.0 + AIR_TOP[layer] : 1.0;
  vec2 shell = raySphere(o, d, top);
  if (shell.y <= 0.0) return background;
  vec2 ground = raySphere(o, d, 1.0);
  bool hits = ground.x > 0.0;
  float rise = dot(spherePoint(o, d, 1.0), l);
  vec3 color = hits ? bodyGround(b, o, d, dx, dy, layer >= 0 ? earthAirSun(layer, 1.0, rise) : vec3(1.0)) : background;
  if (layer < 0) return color;
  float start = max(shell.x, 0.0), end = hits ? ground.x : shell.y;
  float closest = clamp(-dot(o, d), start, end);
  float before = closest - start, after = end - closest;
  // sky-view.ts AIR_STEPS: over the disc a share of the steps by the path against a ground-grazing ray's, at least half.
  const int STEPS = 16;
  int steps = hits ? clamp(int(ceil(float(STEPS) * (end - start) / sqrt(top * top - 1.0))), STEPS / 2, STEPS) : STEPS;
  int firstSteps = int(round(float(steps) * before / max(before + after, 1e-6)));
  float mu = dot(d, l), g = MIE_G[layer], g2 = g * g;
  float phaseR = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  float phaseM = 3.0 / (8.0 * PI) * (1.0 - g2) * (1.0 + mu * mu)
    / ((2.0 + g2) * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-4), 1.5));
  vec3 throughput = vec3(1.0), gathered = vec3(0.0);
  for (int i = 0; i < steps; i++) {
    float t, dt;
    if (i < firstSteps) {
      float u = (float(i) + 0.5) / float(firstSteps);
      t = closest - before * (1.0 - u) * (1.0 - u);
      dt = before * 2.0 * (1.0 - u) / float(firstSteps);
    } else {
      float count = float(steps - firstSteps), u = (float(i - firstSteps) + 0.5) / count;
      t = closest + after * u * u;
      dt = after * 2.0 * u / count;
    }
    vec3 p = o + d * t;
    float r = length(p);
    vec3 k = airDensity(layer, r - 1.0), extinction = max(airExtinction(layer, k), vec3(1e-7));
    vec3 source = (RAYLEIGH[layer] * k.x * phaseR + MIE[layer] * k.y * phaseM) * earthAirSun(layer, r, dot(p / r, l));
    vec3 through = exp(-extinction * dt);
    gathered += throughput * source * (1.0 - through) / extinction;
    throughput *= through;
  }
  bool earth = int(b.north.w) == ${BODY_CODE.EARTH};
  if (hits && earth) {
    gathered *= mix(0.12, 1.0, smoothstep(-0.25, 0.05, rise));
    gathered = mix(gathered, vec3(luminance(gathered)), ${f(0.45 * EARTH_LIGHT.grade)});
  }
  if (hits && !earth) gathered *= mix(0.08, 1.0, smoothstep(-0.17, 0.05, rise));
  // Over the disc the air is held under its own level, so the ground keeps its paint; against space it is lifted and
  // eased toward the painted rim (Earth's blue, Mars's muted dust, Venus's butter haze).
  vec3 rim = AIR_RIM[layer];
  vec3 limb = hits ? gathered : mix(gathered, rim * luminance(gathered) / luminance(rim), earth ? 0.4 : 0.6);
  float level = hits ? (earth ? ${f(EARTH_LIGHT.airDisc)} : ${f(0.14 * Math.PI)}) : AIR_LIMB[layer];
  return color * throughput + limb * bodySun() * level;
}
`;
