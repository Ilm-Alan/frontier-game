// The compatibility renderer's GLSL: one surface program (every pack mesh, opaque and glass),
// the sky behind them, and the sprites over them. Each fragment leaves the program displayed: lit, exposed at the
// look's exposure, tone-mapped (PBR Neutral, as present.ts) and sRGB-encoded, so there is no HDR target (only
// the bloom's small chain is float, built from the light past white each fragment measures in its own colour).
import { CHART_FLOATS, LIGHT_WORDS, SUN_LIT, SUN_SHADE, SUN_SIDE, SUN_TILE, SUN_TILE_BYTES } from "../engine/bake-format";
import { SPRITE_SHAPES, UNLIT_SHOULDER } from "../engine/forward";
import { VOLUME } from "../engine/volume";
import { COAT } from "../engine/coat";
import { PET_EYE, PET_FUR } from "../engine/material";
import { DETAIL_RANGE } from "../engine/pack-format";
import { TONE_GAIN } from "../engine/present";
import { BODY_CODE, MAX_SKY_BODIES, SUN_ADAPTED } from "../engine/sky-view";
import { BLOOM_EDGE } from "../engine/temporal";
import { OUTLINE_GLSL } from "../engine/outline";
import { WATER } from "../engine/water";
import { MATTE_LIGHT, SHOULDER } from "../engine/lighting";
import { AIR_BOXES } from "../engine/light-field";
import { SPACE_LIGHT } from "../engine/space-light";
import { STANDING_LEVEL_REACH, STANDING_LEVEL_TAPS } from "../engine/standing-bake-frame";
import { FAMILY, TINT } from "../engine/world";
import { DECAL_KINDS, DECAL_SLOTS } from "../engine/decal-table";
import { decalLoadersGlsl, recipeTexelGlsl, tileTexelsGlsl } from "./paint";
import { DECAL_CELL_SLOTS, DECAL_EMPTY } from "../shared/decal-grid";
import { linearColor } from "../shared/look";
import { FIGURE_LIGHT, figureIrradiance } from "../shared/figure-light";
import { BODY_SAMPLERS, EARTH_GLSL, EARTH_SAMPLERS } from "./earth";
import { PAINT_GLSL } from "./paint.generated";
import { BACKDROP_GLSL, FIELD_GLSL } from "./backdrop.generated";
import { LAMP_SHADER } from "./lamps";
import { staticSunGlsl } from "./static-sun";
import { CONTACT_GLSL } from "./contact";
import { AMBIENT_GLSL } from "./ambient";

/** Texels a row in the float tables (joints, charts) and the sun's cells. */
export const TABLE_WIDTH = 1024;
export const CELLS_WIDTH = 4096;
/**
 * `u_draw` vec4s: world (4), tints (3), paint + cover start, glow + cover end, colour + family, material (an emissive
 * paint's display level, tint, joints, flags), the ambient light's first six bands (6, ambient.ts; the first's w the sun on it), the paint
 * recipe (src/engine/paint.ts: its row or −1, its ramp's class or −1, its range lo and hi), (decals' header, seed,
 * sun-field index, standing), then the standing field's world-to-sun matrix (4), atlas rectangle, (texel metres, depth
 * metres, enabled, the outline code over 255: outline.ts glOutlineCode) and the ambient light's last three bands (3). They are the std140 Draw block (binding
 * DRAW_BINDING): the renderer writes every draw's into one buffer a frame and binds each draw's range, instead of
 * uploading uniforms per draw.
 */
export const DRAW_VEC4S = 28;
export const DRAW_BINDING = 1;
const DRAW_BLOCK = `layout(std140) uniform Draw { vec4 u_draw[${DRAW_VEC4S}]; };`;
const COVER_DITHER = "const float BAYER[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);";
/** `u_draw[10].w` bits. */
export const DRAW_BAKED = 1;
export const DRAW_GLASS = 2;
/** The sky's body maps' units: Earth's, then the shared Mars/Venus/Ceres/Luna array. */
const SKY_MAPS = EARTH_SAMPLERS.length + BODY_SAMPLERS.length;
/**
 * Texture units, fixed for the renderer's life; Earth's maps take EARTH_SAMPLERS.length units from `earth`, the
 * Mars/Venus/Ceres/Luna array BODY_SAMPLERS.length from `bodies`, the depth the next. `edge` and `depth`: the opaque pass's limb and depth,
 * resolved for the present pass. `standing`: the live standing caster map for moving receivers. `standingBake`: every
 * standing structure's resident self-shadow atlas. `screens`: the painted pictures' pages (the sprites' shape 8).
 */
export const UNIT = {
  standingBake: 0, faint: 4, faintCells: 5,
  joints: 1, charts: 2, baked: 3, environment: 6, sunCells: 7, fx: 8, edge: 9, tileA: 10, tileB: 11, resolved: 12, recipes: 13,
  decals: 14, decalGrid: 15, earth: 16, bodies: 16 + EARTH_SAMPLERS.length, depth: 16 + SKY_MAPS, lattice: 18 + SKY_MAPS,
  backdrop: 19 + SKY_MAPS, standing: 20 + SKY_MAPS, bloom: 21 + SKY_MAPS, screens: 22 + SKY_MAPS,
  lampMaps: 12,
} as const;
/** The Frame uniform block's floats (std140). */
export const FRAME_FLOATS = 112 + AIR_BOXES * 12;

const f = (n: number) => (Number.isInteger(n) ? `${n}.0` : `${n}`);

const HEADER = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
precision highp usampler2D;

layout(std140) uniform Frame {
  mat4 viewProj;
  mat4 invViewProj;
  vec4 eye;        // xyz the eye; w seconds
  vec4 sunDir;     // xyz toward the sun; w its angular radius
  vec4 sunColor;   // rgb the look's key; w the exposure
  vec4 ambient;    // rgb none (what moves takes its draw's ambient light); w the key's share on what moves through the bake
  vec4 air;        // x how many airBoxes hold the station's air (0: clear)
  vec4 accent;     // rgb the look's accent
  vec4 reserved;
  vec4 figureKey;  // xyz toward the figures' key lamp (shared/figure-light.ts); w 1 where figures take their staging lights
  vec4 figureRim;  // xyz toward the figures' rim lamp
  vec4 bakedSun;   // rgb the bake's sun at a key of 1 times its key scale
  vec4 interior;   // rgb the interior's light (display terms); w 1 aboard, −1 in open space, 0 in a baked room
  mat4 standingShadow; // open space's standing structure's sun map: from the world to its clip space (ordinary depth)
  vec4 standing;   // x whether the live standing map is available, y its texel size in metres
  mat4 bakeToLocal; // rebased world positions/directions into the exterior bake's authored frame
  // The rooms that hold air (light-field.ts AirBox), three each: its box's least corner (xyz) and its density a metre,
  // its greatest corner, its scattering albedo (rgb).
  vec4 airBoxes[${AIR_BOXES * 3}];
};
`;

const DISPLAY = /* glsl */ `
const float TONE_GAIN = ${f(TONE_GAIN)};
float luminance(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec3 neutral(vec3 color) {
  float start = 0.76;
  float x = min(color.r, min(color.g, color.b));
  // Keep the dark toe's residual rather than subtracting two almost equal values.
  vec3 c = x < 0.08 ? (color - x) + 6.25 * x * x : color - 0.04;
  float peak = max(c.r, max(c.g, c.b));
  if (peak < start) return c;
  float d = 1.0 - start;
  float newPeak = 1.0 - d * d / (peak + d - start);
  c *= newPeak / peak;
  float g = 1.0 - 1.0 / (0.15 * (peak - newPeak) + 1.0);
  return mix(c, vec3(newPeak), g);
}

/** Scene light as the display shows it. */
vec3 display(vec3 light) {
  vec3 mapped = clamp(neutral(light * sunColor.w * TONE_GAIN), 0.0, 1.0);
  return mix(mapped * 12.92, 1.055 * pow(mapped, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), mapped));
}

/** The display's sRGB encoding undone. */
vec3 decoded(vec3 shown) { return mix(shown / 12.92, pow((shown + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), shown)); }

// The bloom's measure (o_edge.rgb): how far scene light's brightest channel, exposed as the tone curve takes it, passes
// the display's white (e), kept in the edge target's 8-bit channels as e / (e + BLOOM_KNEE) in the light's own hue (its
// brightest channel the measure): a glint just past white keeps its steps, the sun's disc (e in the hundreds) still
// reads apart from a lamp's face. The hue is the scene light's, before the tone curve bleaches the sun's disc and its
// glints white, so the bloom spreads their colour as WebGPU's does from its linear frame (sky-sun). Premultiplied by the
// measure, it blends and resolves as the colour does.
const float BLOOM_KNEE = 4.0;
vec3 bloomOf(vec3 light) {
  float peak = max(light.r, max(light.g, light.b));
  float e = max(peak * sunColor.w * TONE_GAIN - 1.0, 0.0);
  return max(light, vec3(0.0)) * (e / ((e + BLOOM_KNEE) * max(peak, 1e-6)));
}
/** The bloom's measure undone: the excess over the display's white, in the light's hue. */
vec3 unbloomed(vec3 measure) {
  return measure * (BLOOM_KNEE / max(1.0 - max(measure.r, max(measure.g, measure.b)), 0.5 / 255.0));
}
`;

/**
 * The open-space environment's octahedral layout (renderer.ts drawEnvironment): a world direction's texel coordinate
 * (−1 to 1, +y at the middle) and back.
 */
const OCTAHEDRAL = /* glsl */ `
vec2 octUv(vec3 n) {
  vec2 p = n.xz / (abs(n.x) + abs(n.y) + abs(n.z));
  return n.y >= 0.0 ? p : (1.0 - abs(p.yx)) * vec2(p.x >= 0.0 ? 1.0 : -1.0, p.y >= 0.0 ? 1.0 : -1.0);
}
vec3 octDirection(vec2 p) {
  vec3 n = vec3(p.x, 1.0 - abs(p.x) - abs(p.y), p.y);
  if (n.y < 0.0) n.xz = (1.0 - abs(n.zx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.z >= 0.0 ? 1.0 : -1.0);
  return normalize(n);
}
`;
/** The open-space environment's octahedral map, texels a side (renderer.ts drawEnvironment): about 1.4° a texel. */
export const ENV_SIZE = 128;

/**
 * A surface vertex's inputs beyond its position, normal, paint and face normal: UVs, skinning, detail coordinates and its
 * face's u direction. A mesh is laid out with those its surfaces read (src/engine-gl/world.ts `glInputs`), and each
 * program, built for one layout, holds only those attributes and varyings (its defines).
 */
export const GL_INPUTS = { uv: 1, skin: 2, detail: 4, tangent: 8 } as const;
const inputDefines = (inputs: number): string => Object.entries(GL_INPUTS).filter(([, bit]) => inputs & bit).map(([name]) => `#define HAS_${name.toUpperCase()}\n`).join("");
/** The surface vertex shader for meshes laid out with `inputs` (GL_INPUTS bits). */
export const surfaceVertex = (inputs: number): string => HEADER + inputDefines(inputs) + SURFACE_VERTEX;
const SURFACE_VERTEX = /* glsl */ `
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_normal;
layout(location = 5) in float a_chart;
layout(location = 6) in vec4 a_paint; // the vertex's paint (build/core/types.ts MeshDataBase.paints): a gain × 128 / 255; a its bevel crest, 128 + 127 × edge
layout(location = 8) in vec3 a_faceNormal;
#ifdef HAS_UV
layout(location = 2) in vec2 a_uv;
#endif
#ifdef HAS_SKIN
layout(location = 3) in uvec4 a_joints;
layout(location = 4) in vec4 a_weights;
#endif
#ifdef HAS_DETAIL
layout(location = 7) in vec2 a_detail; // its detail coordinates (MeshDataBase.detail) over DETAIL_RANGE
#endif
#ifdef HAS_TANGENT
layout(location = 9) in vec3 a_faceTangent; // its triangle's direction of increasing u, in the mesh's own space
#endif

${DRAW_BLOCK}
uniform sampler2D u_joints;
uniform sampler2D u_charts;
uniform vec2 u_lightSize;

// The point from the eye. Interpolated whole world positions lose their last bits far from the origin (the creation
// scene stands a kilometre out), and their changes across a pixel, which give the face's normal, with them.
out vec3 v_fromEye;
out vec3 v_normal;
flat out vec3 v_faceNormal;
// The paint's rest space (the bind pose; src/engine/paint.ts PaintIn): the point, and its triangle's normal and u direction.
out vec3 v_rest;
flat out vec3 v_restNormal;
out vec3 v_paint;
out float v_edge;
#ifdef HAS_TANGENT
flat out vec3 v_restTangent;
#endif
#ifdef HAS_UV
out vec2 v_uv;
#endif
#ifdef HAS_DETAIL
out vec2 v_detail;
#endif
out vec2 v_light;
out vec2 v_cell;
flat out vec4 v_chart; // x the chart (−1: none); yzw its first sun cell, cells along u and v

vec4 table(sampler2D t, int i) { return texelFetch(t, ivec2(i % ${TABLE_WIDTH}, i / ${TABLE_WIDTH}), 0); }
mat4 joint(int j) { return mat4(table(u_joints, j * 4), table(u_joints, j * 4 + 1), table(u_joints, j * 4 + 2), table(u_joints, j * 4 + 3)); }

// The depth pass (renderer.ts render) draws with this same shader, and the colour pass after it must meet its depth
// exactly (GEQUAL), so the position is invariant across the two programs.
invariant gl_Position;
void main() {
  mat4 world = mat4(u_draw[0], u_draw[1], u_draw[2], u_draw[3]);
  vec4 p = vec4(a_position, 1.0);
  vec3 n = a_normal.xyz;
#ifdef HAS_SKIN
  int first = int(u_draw[10].z);
  if (first >= 0) {
    ivec4 j = ivec4(a_joints) + first;
    mat4 m = joint(j.x) * a_weights.x + joint(j.y) * a_weights.y + joint(j.z) * a_weights.z + joint(j.w) * a_weights.w;
    // The posed point as the WebGPU skinning pass writes it, its w one: m's w is the weights' sum, a hair off one,
    // and through the world transform it would scale the instance's whole offset (metres a kilometre out).
    p = vec4((m * p).xyz, 1.0);
    n = (m * vec4(n, 0.0)).xyz;
  }
#endif
  vec4 w = world * p;
  v_fromEye = w.xyz - eye.xyz;
  v_normal = mat3(world) * n;
  // Flat interpolation keeps dominant-plane ties identical over the entire face, including 45° chamfers.
  // Cofactors also preserve the face direction under non-uniform instance scaling.
  v_faceNormal = mat3(cross(world[1].xyz, world[2].xyz), cross(world[2].xyz, world[0].xyz), cross(world[0].xyz, world[1].xyz)) * a_faceNormal;
  v_rest = a_position;
  v_restNormal = a_faceNormal;
  v_paint = a_paint.rgb * ${255 / 128};
  v_edge = (a_paint.a * 255.0 - 128.0) / 127.0;
#ifdef HAS_TANGENT
  v_restTangent = a_faceTangent;
#endif
#ifdef HAS_UV
  v_uv = a_uv;
#endif
#ifdef HAS_DETAIL
  v_detail = a_detail * ${DETAIL_RANGE}.0;
#endif
  v_chart = vec4(-1.0);
  int chart = int(a_chart);
  if (chart >= 0 && (int(u_draw[10].w) & ${DRAW_BAKED}) != 0) {
    // bake-format.ts: û, v̂, su, ou, sv, ov, firstCell, cellsU, cellsV, cell, s0, t0. Light texel and sun cell are
    // affine in the position, so they interpolate exactly.
    vec4 c0 = table(u_charts, chart * ${CHART_FLOATS / 4}), c1 = table(u_charts, chart * ${CHART_FLOATS / 4} + 1);
    vec4 c2 = table(u_charts, chart * ${CHART_FLOATS / 4} + 2), c3 = table(u_charts, chart * ${CHART_FLOATS / 4} + 3);
    vec3 local = (bakeToLocal * w).xyz;
    vec2 st = vec2(dot(local, c0.xyz), dot(local, vec3(c0.w, c1.xy)));
    v_light = (st * vec2(c1.z, c2.x) + vec2(c1.w, c2.y)) / u_lightSize;
    v_cell = (st - c3.zw) / max(c3.y, 1e-6);
    v_chart = vec4(float(chart), c2.zw, c3.x);
  }
  gl_Position = viewProj * w;
  // The shared matrix is reversed-Z [0, 1]; GL clip depth is [-1, 1].
  gl_Position.z = 2.0 * gl_Position.z - gl_Position.w;
}
`;

/** The depth prepass keeps the same per-instance coverage stipple as the colour and shadow passes. */
export const DEPTH_FRAGMENT = HEADER + /* glsl */ `
${DRAW_BLOCK}
${COVER_DITHER}
void main() {
  float threshold = (BAYER[(int(gl_FragCoord.y) & 3) * 4 + (int(gl_FragCoord.x) & 3)] + 0.5) / 16.0;
  if (threshold >= u_draw[8].w) discard;
}
`;

/**
 * The surface program's fragment shader for recipes of kind \`kind\` (RECIPE_KINDS' index; −1 for meshes without one)
 * on meshes laid out with \`inputs\` (GL_INPUTS bits): the kind a compile constant, so each program holds its kind's
 * paint alone (one program holding every kind's ran several times slower), and an input a layout leaves out reads 0.
 * `fades`: for instances part-covered (fading in or out), whose stipple discards; those are left out of the depth pass
 * (renderer.ts render) and depth-tested as they draw, the others' program has no discard.
 */
export const surfaceFragment = (kind: number, inputs: number, fades: boolean): string =>
  HEADER + `#define PAINT_KIND ${kind}\n` + (fades ? "#define FADES\n" : "") + inputDefines(inputs) + SURFACE_FRAGMENT;
const SURFACE_FRAGMENT = DISPLAY + /* glsl */ `
${DRAW_BLOCK}
uniform highp usampler2DArray u_baked;
uniform sampler2D u_environment;
uniform usampler2D u_sunCells;
// The paint recipes (src/shared/recipes.ts encodeRecipes), RGBA32F.
uniform highp sampler2D u_recipes;
// The air along the ray from \`start\` to \`end\` (light-field.ts \`airBetween\`): each room's own air over the length of
// the ray inside its box; its albedo weighted by density (rgb) and its optical depth (w).
vec4 airBetween(vec3 start, vec3 end) {
  vec3 ray = end - start;
  vec3 slope = mix(ray, vec3(1e-6), lessThan(abs(ray), vec3(1e-6)));
  float reach = length(ray), depth = 0.0;
  vec3 albedo = vec3(0.0);
  for (int b = 0; b < ${AIR_BOXES}; b++) {
    if (b >= int(air.x)) break;
    vec4 least = airBoxes[3 * b];
    vec3 lo = (least.xyz - start) / slope, hi = (airBoxes[3 * b + 1].xyz - start) / slope;
    float enter = max(max(max(min(lo.x, hi.x), min(lo.y, hi.y)), min(lo.z, hi.z)), 0.0);
    float leave = min(min(min(max(lo.x, hi.x), max(lo.y, hi.y)), max(lo.z, hi.z)), 1.0);
    float through = max(leave - enter, 0.0) * reach * least.w;
    albedo += airBoxes[3 * b + 2].rgb * through;
    depth += through;
  }
  return vec4(albedo / max(depth, 1e-9), depth);
}
// The paint's tiles (tiles.ts): colour and cavity; bend, roughness and metalness.
uniform highp sampler2DArray u_tileA;
uniform highp sampler2DArray u_tileB;
// The decals (src/engine/decal-table.ts): RGBA32F texels and headers, RGBA32UI grid cells; image decals' pictures in
// the effect array.
uniform highp sampler2D u_decals;
uniform highp usampler2D u_decalGrid;
uniform highp sampler2DArray u_fx;
// Open space's standing structure's sun map (renderer.ts drawStanding): depth compared, less-equal.
uniform highp sampler2DShadow u_standing;
uniform highp usampler2D u_standingBake;
// One lossless word stream: pages are physical only; charts keep their authored atlas coordinates.
uint bakedWord(uint at) {
  ivec3 size = textureSize(u_baked, 0);
  uint page = uint(size.x * size.y), inside = at % page;
  return texelFetch(u_baked, ivec3(int(inside % uint(size.x)), int(inside / uint(size.x)), int(at / page)), 0).r;
}
vec3 bakedRgb9e5(uint word) {
  return vec3(float(word & 511u), float((word >> 9u) & 511u), float((word >> 18u) & 511u)) * exp2(float(word >> 27u) - 24.0);
}
struct BakedSample { vec3 lamps; vec3 indirect; vec4 direction; float key; };
BakedSample bakedTexel(ivec2 p) {
  uvec2 size = uvec2(bakedWord(0u), bakedWord(1u));
  uvec2 pixel = uvec2(clamp(p, ivec2(0), ivec2(size) - 1));
  uint at = 8u + (pixel.y * size.x + pixel.x) * ${LIGHT_WORDS}u, direction = bakedWord(at + 2u);
  vec4 d = vec4((uvec4(direction) >> uvec4(0u, 8u, 16u, 24u)) & uvec4(255u)) / 255.0;
  return BakedSample(bakedRgb9e5(bakedWord(at)), bakedRgb9e5(bakedWord(at + 1u)), d, float(bakedWord(at + 3u)) / 255.0);
}
BakedSample bakedMix(BakedSample a, BakedSample b, float t) {
  return BakedSample(mix(a.lamps, b.lamps, t), mix(a.indirect, b.indirect, t), mix(a.direction, b.direction, t), mix(a.key, b.key, t));
}
BakedSample sampleBaked(vec2 uv) {
  vec2 p = uv * vec2(bakedWord(0u), bakedWord(1u)) - 0.5, f = fract(p);
  ivec2 lo = ivec2(floor(p));
  return bakedMix(bakedMix(bakedTexel(lo), bakedTexel(lo + ivec2(1, 0)), f.x),
    bakedMix(bakedTexel(lo + ivec2(0, 1)), bakedTexel(lo + ivec2(1)), f.x), f.y);
}
// A sun tile's texels (bake-format.ts: SUN_SIDE a side, one after another from the stream's sun offset).
float bakedSunTexel(uint tile, ivec2 p) {
  uint byte = tile * ${SUN_TILE_BYTES}u + uint(p.y) * ${SUN_SIDE}u + uint(p.x);
  return float((bakedWord(bakedWord(6u) + byte / 4u) >> ((byte % 4u) * 8u)) & 255u) / 255.0;
}
// Bilinear at p texels from the padded tile's corner, always a texel in from every edge.
float sampleBakedSun(uint tile, vec2 p) {
  p -= 0.5;
  ivec2 lo = ivec2(floor(p));
  vec2 f = fract(p);
  return mix(mix(bakedSunTexel(tile, lo), bakedSunTexel(tile, lo + ivec2(1, 0)), f.x),
    mix(bakedSunTexel(tile, lo + ivec2(0, 1)), bakedSunTexel(tile, lo + ivec2(1)), f.x), f.y);
}

${LAMP_SHADER}

in vec3 v_fromEye;
in vec3 v_normal;
flat in vec3 v_faceNormal;
in vec3 v_rest;
flat in vec3 v_restNormal;
in vec3 v_paint;
in float v_edge;
// An input the mesh's layout leaves out (its recipe never reads it) reads 0: a degenerate tangent takes the fallback frame.
#ifdef HAS_TANGENT
flat in vec3 v_restTangent;
#else
#define v_restTangent vec3(0.0)
#endif
#ifdef HAS_UV
in vec2 v_uv;
#else
#define v_uv vec2(0.0)
#endif
#ifdef HAS_DETAIL
in vec2 v_detail;
#else
#define v_detail vec2(0.0)
#endif
in vec2 v_light;
in vec2 v_cell;
flat in vec4 v_chart;
layout(location = 0) out vec4 o_color;
// Bloom's measure of the light past white; glass and sprites cover it with their colour's alpha.
layout(location = 1) out vec4 o_edge;

const int ${(["field", "tile", "emissive", "water", "actor", "foliage"] as const).map(family => `${family.toUpperCase()} = ${FAMILY[family]}`).join(", ")};
// The figures' staging lights (shared/figure-light.ts), as lighting.ts figureLight takes them.
const vec3 FIGURE_KEY = vec3(${figureIrradiance("key").map(f).join(", ")});
const vec3 FIGURE_RIM = vec3(${figureIrradiance("rim").map(f).join(", ")});
const float MATTE_WHITE = ${f(MATTE_LIGHT.white)};

// The paint (src/engine/paint.ts, translated by naga: tools/paint-glsl/main.ts), after the table and tile reads it calls.
${recipeTexelGlsl("u_recipes")}
${tileTexelsGlsl("u_tileA", "u_tileB")}
${decalLoadersGlsl("u_decals", "u_decalGrid")}
${PAINT_GLSL}
// Open water (src/engine/water.ts), plainly: the bed's paint dimmed by the water over it, the sun on it gathered by
// the two longest ripple trains' lens, and over it, by their Fresnel, the light about the room as its walls give it
// back (WATER_SHEEN of the bake's lamps and bounce there). No pool is drawn under it and nothing is reflected.
// The bed's paint dimmed by the water over it, and over it the slate-teal its body scatters back (water.ts
// WATER.body), each for the way through at a typical view.
const vec3 WATER_THROUGH = vec3(${WATER.absorb.map(a => f(Math.exp(-a * WATER.depth * 1.5) * Math.exp(-WATER.scatter * WATER.depth * 1.5))).join(", ")});
const vec3 WATER_BODY = vec3(${linearColor(WATER.body).map(c => f(c * (1 - Math.exp(-WATER.scatter * WATER.depth * 1.5)))).join(", ")});
const float WATER_SHEEN = 0.6;
// The ripples' lens on the sun over the bed (water.ts WATER.caustic): its gain over the physical (1 − 1/ior) times
// the way down; where it passes its focus, a thin line (WATER_CAUSTIC: its width in the lens, its brightness).
const float WATER_LENS = ${f(WATER.caustic.gain * (1 - 1 / WATER.ior) * WATER.depth * 1.5)};
const vec2 WATER_CAUSTIC = vec2(${f(WATER.caustic.width)}, ${f(WATER.caustic.bright)});
const vec4 WATER_WAVES[2] = vec4[2](${WATER.waves.slice(0, 2).map(w => {
  const k = (2 * Math.PI) / w.length, a = (w.heading * Math.PI) / 180;
  return `vec4(${[k * Math.sin(a), (k * Math.cos(a)) / WATER.stretch, w.height * k, k * w.speed].map(f).join(", ")})`;
}).join(", ")});
// The bake's light is raised by what this renderer leaves out (reflections, bloom), tuned by eye to the WebGPU look's
// exposure.
const float BAKED_GAIN = 1.4;
// A metal's reflection of the sun: a lobe of cos^n about its reflection, n this (as broad as the recipes' 0.45 metal).
const float METAL_LOBE = 8.0;
// The enamel's clear coat (coat.ts COAT): its roughness, reflectance, fade edge-on and most added variance.
const float COAT_ROUGHNESS = ${f(COAT.roughness)};
const float COAT_F0 = ${f(COAT.f0)};
const float COAT_EDGE = ${f(COAT.edge)};
const float COAT_AA = ${f(COAT.aa)};
// \`color\`'s brightest channel as the present pass will expose it, eased past \`knee\` toward \`top\` with its hue kept.
vec3 eased(vec3 color, float knee, float top) {
  float peak = max(color.r, max(color.g, color.b)) * sunColor.w * ${f(TONE_GAIN)};
  if (peak <= knee) return color;
  return color * ((knee + (top - knee) * (1.0 - exp((knee - peak) / (top - knee)))) / peak);
}
// lighting.ts SHOULDER: a surface's light (its sun, bounce and lamps on its paint), so a sun pool keeps the deck's
// colour instead of clipping white.
vec3 shoulder(vec3 color) { return eased(color, ${f(SHOULDER.knee)}, ${f(SHOULDER.top)}); }
// lighting.ts ggx: a light's GGX highlight from l, at the paint's roughness and reflectance f0.
vec3 ggx(vec3 n, vec3 v, vec3 l, float roughness, vec3 f0) {
  vec3 h = normalize(v + l);
  float nh = max(dot(n, h), 0.0), nv = max(dot(n, v), 1e-4), nl = max(dot(n, l), 0.0);
  float a = roughness * roughness, a2 = a * a, dd = nh * nh * (a2 - 1.0) + 1.0, k = a * 0.5;
  float g = (nv / (nv * (1.0 - k) + k)) * (nl / (nl * (1.0 - k) + k));
  vec3 fresnel = f0 + (1.0 - f0) * pow(1.0 - clamp(dot(v, h), 0.0, 1.0), 5.0);
  return a2 / (3.14159265 * dd * dd) * g * fresnel / max(4.0 * nv * nl, 1e-4);
}
// Visor paint (material.ts VISOR), GL-local so the official renderer remains untouched.
const float VISOR_TOP = 0.15;
const float VISOR_RIM = 0.35;
const float VISOR_RIM_POWER = 3.0;
const float VISOR_HIGHLIGHT = 1.1;
const float VISOR_GLOW = 0.12;
float visorStroke(vec2 polar, float radius, float start, float end, float width) {
  float edge = 1.0 - smoothstep(width * 0.35, width * 0.5, abs(polar.x - radius));
  float ends = smoothstep(start, start + 0.12, polar.y) * (1.0 - smoothstep(end - 0.12, end, polar.y));
  return edge * ends;
}
// A pet's eye (material.ts PET_EYE). The renderer has no specular, so the eye's gloss is its rim and catch-lights.
const float PET_EYE_PUPIL = ${f(PET_EYE.pupil)};
const float PET_EYE_IRIS_TOP = ${f(PET_EYE.irisTop)};
const float PET_EYE_IRIS_INNER = ${f(PET_EYE.irisInner)};
const vec3 PET_EYE_IRIS_WARM = vec3(${PET_EYE.irisWarm.map(f).join(", ")});
const float PET_EYE_RING = ${f(PET_EYE.ring)};
const float PET_EYE_OUTSIDE = ${f(PET_EYE.outside)};
const float PET_EYE_RIM = ${f(PET_EYE.rim)};
const float PET_EYE_RIM_POWER = ${f(PET_EYE.rimPower)};
const float PET_EYE_GLOW = ${f(PET_EYE.glow)};
const float PET_EYE_HIGHLIGHT = ${f(PET_EYE.highlight)};
const vec3 PET_EYE_DISC = vec3(${[...PET_EYE.disc.at, PET_EYE.disc.radius].map(f).join(", ")});
const vec3 PET_EYE_DOT = vec3(${[...PET_EYE.dot.at, PET_EYE.dot.radius].map(f).join(", ")});
// A pet's fur (material.ts PET_FUR): its value from its UVs' v, the sun wrapped round it and on through its shade, the
// light about it warmed.
const vec2 PET_FUR_VALUE = vec2(${PET_FUR.value.map(f).join(", ")});
const float PET_FUR_WRAP = ${f(PET_FUR.wrap)};
const float PET_FUR_THROUGH = ${f(PET_FUR.through)};
const vec3 PET_FUR_TINT = vec3(${PET_FUR.tint.map(f).join(", ")});
const float PET_FUR_WARMTH = ${f(PET_FUR.warmth)};
const float PET_FUR_LIFT = ${f(PET_FUR.lift)};

${COVER_DITHER}

/** The bake's raw sun visibility at this fragment (bake-format.ts: the chart's cells, their tiles). */
float sunVisibility() {
  vec3 cells = v_chart.yzw;
  if (cells.x < 0.0 || any(lessThan(v_cell, vec2(0.0))) || v_cell.x >= cells.y || v_cell.y >= cells.z) return 0.0;
  ivec2 cell = ivec2(v_cell);
  int index = int(cells.x) + cell.y * int(cells.y) + cell.x;
  index += 1; // The shared integer atlas's header (bake.ts).
  uint kind = texelFetch(u_sunCells, ivec2(index % ${CELLS_WIDTH}, index / ${CELLS_WIDTH}), 0).r;
  if (kind == ${SUN_SHADE}u) return 0.0;
  if (kind == ${SUN_LIT}u) return 1.0;
  return sampleBakedSun(kind, 1.0 + fract(v_cell) * ${f(SUN_TILE)});
}

/**
 * A structure's resident field uses the CPU baker's mathematical XY row order, identical on both renderers. The 3×3
 * texels round the point are each compared at their own centre on the receiver plane and weighed by a tent (two
 * bilinear taps half a texel either side, averaged), so a close-up edge is soft rather than stepped by the field's
 * texels (an integer atlas has no hardware filtering); at helm distances the penumbra stays under a pixel. A grazing
 * receiver repeats the tent at whole-texel steps along its level line (standing-bake-gpu.ts standingBakeModule), so
 * an edge's texel steps, drawn 1/|N·L| longer there, do not print as teeth.
 */
float standingTent(vec2 q, vec2 p, float z, vec2 slope) {
  vec2 size = u_draw[23].zw, at = q - 1.0, base = floor(at), f = fract(at);
  vec3 wx = vec3(1.0 - f.x, 1.0, f.x) * 0.5, wy = vec3(1.0 - f.y, 1.0, f.y) * 0.5;
  float seen = 0.0;
  for (int j = 0; j < 3; j++) for (int i = 0; i < 3; i++) {
    ivec2 cell = clamp(ivec2(base) + ivec2(i, j), ivec2(0), ivec2(size) - 1);
    float corrected = z + dot(slope, vec2(cell) + 0.5 - p);
    float nearest = float(texelFetch(u_standingBake, ivec2(u_draw[23].xy) + cell, 0).r) / 65535.0;
    if (corrected - 2.0 / 65535.0 <= nearest) seen += wx[i] * wy[j];
  }
  return seen;
}
float standingBakedSun(vec3 p, vec3 n) {
  if (u_draw[24].z == 0.0) return 1.0;
  mat4 matrix = mat4(u_draw[19], u_draw[20], u_draw[21], u_draw[22]);
  vec4 clip = matrix * vec4(p + n * u_draw[24].x * 0.5 + sunDir.xyz * u_draw[24].x * 0.25, 1.0);
  vec2 uv = clip.xy * 0.5 + 0.5;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0))) || clip.z < 0.0 || clip.z > 1.0) return 1.0;
  vec2 size = u_draw[23].zw;
  // Match the baker's texel centre on the receiver plane; a grazing skin must not compare two different points.
  vec3 rowX = vec3(matrix[0].x, matrix[1].x, matrix[2].x);
  vec3 rowY = vec3(matrix[0].y, matrix[1].y, matrix[2].y);
  vec3 rowZ = vec3(matrix[0].z, matrix[1].z, matrix[2].z);
  vec3 plane = vec3(dot(n, rowX) * size.x * u_draw[24].x * 0.5, dot(n, rowY) * size.y * u_draw[24].x * 0.5, -dot(n, rowZ) * u_draw[24].y);
  float denominator = (plane.z < 0.0 ? -1.0 : 1.0) * max(abs(plane.z), 0.02) * u_draw[24].y;
  vec2 slope = plane.xy * u_draw[24].x / denominator, at = uv * size;
  float gradient = length(plane.xy);
  vec2 level = gradient > 1e-6 ? vec2(-plane.y, plane.x) / gradient : vec2(1.0, 0.0);
  float reach = clamp(2.0 / max(abs(plane.z), 1e-3) - 2.0, 0.0, ${STANDING_LEVEL_REACH.toFixed(1)});
  float seen = 0.0, total = 0.0;
  for (int k = -${STANDING_LEVEL_TAPS}; k <= ${STANDING_LEVEL_TAPS}; k++) {
    float weight = clamp(reach * 0.5 + 0.5 - abs(float(k)), 0.0, 1.0);
    if (weight > 0.0) {
      seen += weight * standingTent(at + level * float(k), at, clip.z, slope);
      total += weight;
    }
  }
  return seen / total;
}
${staticSunGlsl}
${CONTACT_GLSL}

/** The live caster map lights moving receivers only, never the structures casting it. */
float standingSun(vec3 p, vec3 n) {
  if (u_draw[18].w != 0.0) return u_draw[18].z > 0.0 ? standingBakedSun(p, n) : 1.0;
  if (standing.x <= 0.0) return 1.0;
  vec4 clip = standingShadow * vec4(p + n * standing.y * 1.5 + sunDir.xyz * standing.y, 1.0);
  vec2 uv = clip.xy * 0.5 + 0.5;
  if (any(lessThanEqual(uv, vec2(0.0))) || any(greaterThanEqual(uv, vec2(1.0))) || clip.z <= 0.0 || clip.z >= 1.0) return 1.0;
  float texel = 1.0 / float(textureSize(u_standing, 0).x);
  float seen = texture(u_standing, vec3(uv + vec2(-0.5, -0.5) * texel, clip.z)) + texture(u_standing, vec3(uv + vec2(0.5, -0.5) * texel, clip.z))
    + texture(u_standing, vec3(uv + vec2(-0.5, 0.5) * texel, clip.z)) + texture(u_standing, vec3(uv + vec2(0.5, 0.5) * texel, clip.z));
  return seen * 0.25;
}

${AMBIENT_GLSL}

${OCTAHEDRAL}
/**
 * Open space's environment (renderer.ts drawEnvironment: the sky, Earth and the field without the sun's disc) about
 * unit R, blurred toward \`roughness\` by its mips. Its texels hold e = c / (1 + c).
 */
vec3 envAt(vec3 R, float roughness) {
  vec3 e = textureLod(u_environment, octUv(R) * 0.5 + 0.5, roughness * ${f(Math.log2(ENV_SIZE))}).rgb;
  return e / max(1.0 - e, vec3(1.0 / 255.0));
}

void main() {
  int flags = int(u_draw[10].w);
#ifdef FADES
  ivec2 pixel = ivec2(gl_FragCoord.xy) & 3;
  float threshold = (BAYER[pixel.y * 4 + pixel.x] + 0.5) / 16.0;
  if (threshold >= u_draw[8].w) discard;
#endif

  vec3 V = normalize(-v_fromEye);
  vec3 geometric = normalize(cross(dFdx(v_fromEye), dFdy(v_fromEye)));
  if (dot(geometric, V) < 0.0) geometric = -geometric;
  vec3 N = normalize(v_normal);
  if (dot(N, geometric) < 0.0) N = -N;
  // The paint's rest space into the world, and which side of its triangle faces the eye (its rest normal turned
  // toward it). A skinned triangle's turn from its bind pose to this frame's, as the WebGPU material pass takes it from
  // its corners: here from the screen derivatives of its rest and posed points, which the triangle's own map carries
  // one onto the other. Others the instance's.
  vec3 px = dFdx(v_rest), py = dFdy(v_rest);
  mat3 restToWorld = mat3(u_draw[0].xyz, u_draw[1].xyz, u_draw[2].xyz);
  float side = dot(v_faceNormal, geometric);
  if (int(u_draw[10].z) >= 0) {
    vec3 wx = dFdx(v_fromEye), restAcross = cross(px, py), posedAcross = cross(wx, dFdy(v_fromEye));
    if (dot(restAcross, restAcross) > 1e-30 && dot(posedAcross, posedAcross) > 1e-30) {
      side = dot(restAcross, v_restNormal) * dot(posedAcross, geometric);
      vec3 rn = normalize(restAcross), rt = normalize(px), pn = normalize(posedAcross), pt = normalize(wx);
      restToWorld = mat3(pt, cross(pn, pt), pn) * transpose(mat3(rt, cross(rn, rt), rn));
    }
  }
#ifdef FADES
  // A fading opaque surface keeps back-face culling; foliage and glass draw both sides.
  if (side < 0.0 && int(u_draw[9].w) != FOLIAGE && (flags & ${DRAW_GLASS}) == 0) discard;
#endif
  float exposure = sunColor.w;

  if ((flags & ${DRAW_GLASS}) != 0) {
    // Clear glass reflects the room's probe light at its rim, or the sky at dielectric Fresnel outside.
    vec3 R = reflect(-V, N);
    float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);
    float reflects = interior.w < 0.0 ? 0.04 + 0.96 * rim : 0.6 * rim;
    vec3 seen = interior.w < 0.0 ? envAt(R, 0.0) : ambientLight(R);
    if (dot(R, sunDir.xyz) > cos(sunDir.w) && standingSun(eye.xyz + v_fromEye, N) == 0.0) seen = vec3(0.0);
    o_color = vec4(display(seen), reflects);
    o_edge = vec4(bloomOf(seen), reflects);
    return;
  }

  int family = int(u_draw[9].w), tint = int(u_draw[10].y);
  vec3 albedo = tint == ${TINT.worn} ? u_draw[4].rgb : u_draw[9].rgb;
  float metalness = 0.0, roughness = 0.5, coat = 0.0, cavity = 1.0;
  int recipe = int(u_draw[17].x);
#if PAINT_KIND >= 0
  if (recipe >= 0) {
    // The recipe (src/engine/paint.ts) in the mesh's rest space, its frame as the WebGPU material pass builds it, read
    // from its tile at its coordinates' change across the pixel; its few lines of shader math measure their features
    // against the rest metres a pixel spans.
    vec3 nr = normalize(v_restNormal) * (side < 0.0 ? -1.0 : 1.0);
    vec3 t = vec3(1.0, 0.0, 0.0), b = vec3(0.0, 0.0, 1.0);
    vec2 uv = v_rest.xz;
    if (family == FIELD && abs(nr.y) < 0.7) {
      t = normalize(cross(vec3(0.0, 1.0, 0.0), nr));
      b = vec3(0.0, 1.0, 0.0);
      uv = vec2(dot(v_rest, t), v_rest.y);
    } else if (family != FIELD && family != TILE) {
      t = v_restTangent - nr * dot(nr, v_restTangent);
      t = dot(t, t) > 1e-12 ? normalize(t) : normalize(abs(nr.x) > 0.9 ? vec3(0.0, 1.0, 0.0) - nr * nr.y : vec3(1.0, 0.0, 0.0) - nr * nr.x);
      uv = v_uv;
    }
    // The rest-space gradients of the UVs' u and v and of the detail coordinates', from the screen derivatives (each
    // constant across a triangle, as the WebGPU pass solves them from its corners): the bitangent turned toward
    // increasing v, the metres a unit of u and v spans, and the detail coordinates' frame.
    vec2 ux = dFdx(v_uv), uy = dFdy(v_uv), sx = dFdx(v_detail), sy = dFdy(v_detail);
    float uvDet = ux.x * uy.y - uy.x * ux.y, detailDet = sx.x * sy.y - sy.x * sx.y;
    vec3 du = abs(uvDet) > 1e-20 ? (px * uy.y - py * ux.y) / uvDet : vec3(0.0);
    vec3 dv = abs(uvDet) > 1e-20 ? (py * ux.x - px * uy.x) / uvDet : vec3(0.0);
    vec2 span = vec2(1.0);
    if (family != FIELD && family != TILE) {
      b = cross(nr, t) * (dot(cross(nr, t), dv) < 0.0 ? -1.0 : 1.0);
      if (abs(uvDet) > 1e-20) span = vec2(length(du), length(dv));
    }
    vec3 ds = abs(detailDet) > 1e-20 ? (px * sy.y - py * sx.y) / detailDet : t;
    vec3 dt = abs(detailDet) > 1e-20 ? (py * sx.x - px * sy.x) / detailDet : b;
    vec3 detailT = ds - nr * dot(nr, ds);
    detailT = dot(detailT, detailT) > 1e-12 ? normalize(detailT) : t;
    vec3 detailB = cross(nr, detailT) * (dot(cross(nr, detailT), dt) < 0.0 ? -1.0 : 1.0);
    float footprint = max(length(px), length(py));
    if (!(footprint < 1e4)) footprint = 1e4;
    int id = int(u_draw[18].y);
    vec3 seed = vec3(paintHash(ivec3(id, 1, 0)), paintHash(ivec3(id, 2, 0)), paintHash(ivec3(id, 3, 0))) * 64.0;
    Recipe r = loadRecipe(uint(recipe));
    int rampClass = int(u_draw[17].y);
    vec3 ramp[3] = vec3[3](vec3(0.0), vec3(0.0), vec3(0.0));
    if (rampClass >= 0) ramp = loadRamp(uint(rampClass));
    // A posed figure's actor paint wears as a figure (paint.ts PAINT_FAMILY_FIGURE).
    uint paintFamily = family == ACTOR && int(u_draw[10].z) >= 0 ? PAINT_FAMILY_FIGURE : uint(family);
    PaintOut painted = paintSampledAs(uint(PAINT_KIND), r, PaintIn(uv, v_rest, nr, t, b, footprint, seed, v_detail, paintFamily, v_edge, detailT, detailB, span,
      vec2(0.0)), PaintDelta(dFdx(uv), dFdy(uv), sx, sy), ramp);
    albedo = colourOf(r, painted, ColourIn(uint(tint), albedo, ramp, u_draw[17].zw, u_draw[4].rgb, u_draw[5].rgb, u_draw[6].rgb, accent.rgb));
    metalness = painted.metalness;
    roughness = painted.roughness;
    coat = painted.coat;
    cavity = painted.cavity;
    // The bend taken off the interpolated shading normal, so it runs on unbroken across a curved part's triangles.
    vec3 bend = restToWorld * painted.bend;
    N = normalize(N + bend - N * dot(bend, N));
  }
#endif
  vec3 authoredGlow = vec3(0.0);
  if (tint == ${TINT.visor} || tint == ${TINT.wornVisor}) {
    // The view axes are the normalized first two viewProj rows (a symmetric perspective scales each axis).
    vec2 facing = vec2(dot(N, normalize(vec3(viewProj[0][0], viewProj[1][0], viewProj[2][0]))),
      dot(N, normalize(vec3(viewProj[0][1], viewProj[1][1], viewProj[2][1]))));
    vec3 glass = tint == ${TINT.wornVisor} ? u_draw[4].rgb : u_draw[9].rgb;
    albedo = glass * mix(1.0, VISOR_TOP, smoothstep(-0.25, 0.2, facing.y));
    vec2 polar = vec2(length(facing), atan(facing.y, facing.x));
    float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), VISOR_RIM_POWER) * VISOR_RIM;
    float highlight = min(visorStroke(polar, 0.36, 1.95, 2.75, 0.06)
      + visorStroke(polar, 0.25, 2.1, 2.5, 0.045), 1.0) * VISOR_HIGHLIGHT;
    authoredGlow = albedo * VISOR_GLOW + mix(glass, vec3(1.0), 0.5) * rim + vec3(highlight);
  }
  if (tint == ${TINT.eye}) {
    // A pet's eye has no recipe: the iris and pupil from its UVs, two round catch-lights fixed to the view. The
    // view-space normal's xy against the camera's right and up, viewProj's first two rows (a symmetric perspective's
    // axes, scaled). GLSL leaves a reversed smoothstep undefined, so the iris's top shade counts down from 1.
    vec2 facing = vec2(dot(N, normalize(vec3(viewProj[0][0], viewProj[1][0], viewProj[2][0]))),
      dot(N, normalize(vec3(viewProj[0][1], viewProj[1][1], viewProj[2][1]))));
    float r = length(v_uv);
    float radial = smoothstep(PET_EYE_PUPIL, 0.9, r);
    float lower = 1.0 - smoothstep(-0.6, 0.35, v_uv.y);
    vec3 colour = u_draw[9].rgb * mix(vec3(1.0), PET_EYE_IRIS_WARM, radial * lower)
      * mix(PET_EYE_IRIS_INNER, 1.0, radial) * mix(PET_EYE_IRIS_TOP, 1.0, 1.0 - smoothstep(-0.8, 0.7, v_uv.y))
      * (1.0 - PET_EYE_RING * smoothstep(0.75, 1.0, r));
    colour = mix(colour, u_draw[9].rgb * PET_EYE_OUTSIDE, smoothstep(0.97, 1.05, r));
    albedo = mix(colour, vec3(0.004), 1.0 - smoothstep(PET_EYE_PUPIL - 0.035, PET_EYE_PUPIL + 0.035, r));
    float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), PET_EYE_RIM_POWER) * PET_EYE_RIM;
    float disc = 1.0 - smoothstep(PET_EYE_DISC.z * 0.75, PET_EYE_DISC.z, distance(facing, PET_EYE_DISC.xy));
    float spot = 1.0 - smoothstep(PET_EYE_DOT.z * 0.6, PET_EYE_DOT.z, distance(facing, PET_EYE_DOT.xy));
    authoredGlow = albedo * PET_EYE_GLOW + vec3(rim + max(disc, 0.85 * spot) * PET_EYE_HIGHLIGHT);
  }
  bool fur = tint == ${TINT.fur};
  if (fur) albedo = u_draw[9].rgb * mix(PET_FUR_VALUE.x, PET_FUR_VALUE.y, clamp(v_uv.y, 0.0, 1.0));
  // The root's decals (src/engine/decal.ts) over the paint, as the WebGPU material pass lays them: the few its grid
  // lists at the point, in the root's rest space; an image's picture from the effect array at the rest point's own
  // gradients, taken before the loop's branches part the pixels.
  int decals = int(u_draw[18].x);
  uint receiver = decalReceiver(uint(family));
  if (decals >= 0 && receiver != 0u && tint != ${TINT.visor} && tint != ${TINT.wornVisor} && tint != ${TINT.eye} && !fur) {
    DecalHeader header = loadDecalHeader(uint(decals));
    vec3 at = decalRoot(header, v_rest);
    vec3 atX = decalRoot(header, v_rest + dFdx(v_rest)), atY = decalRoot(header, v_rest + dFdy(v_rest));
    float footprint = max(distance(atX, at), distance(atY, at));
    if (!(footprint < 1e4)) footprint = 1e4;
    int cell = decalCell(header, at);
    if (cell >= 0) {
      DecalSurface marked = DecalSurface(albedo, roughness, metalness, coat, vec3(0.0));
      uvec4 slots = loadDecalCell(cell);
      for (uint k = 0u; k < ${DECAL_CELL_SLOTS}u; k++) {
        uint slot = decalSlot(slots, k);
        if (slot == ${DECAL_EMPTY}u) break;
        Decal d = loadDecal(uint(header.block.y) + slot);
        vec4 mark = decalField(d, ${DECAL_SLOTS.mark}u);
        if ((uint(mark.y) & receiver) == 0u) continue;
        DecalHit hit = decalHit(d, at, footprint);
        if (hit.coverage <= 0.0) continue;
        vec4 picture = vec4(0.0);
        if (int(mark.x) == ${DECAL_KINDS.indexOf("image")}) {
          vec2 st = decalImageUv(d, at);
          picture = textureGrad(u_fx, vec3(st, decalField(d, ${DECAL_SLOTS.finish}u).z), decalImageUv(d, atX) - st, decalImageUv(d, atY) - st);
        }
        marked = applyMark(d, hit, marked, receiver, at, footprint, picture);
      }
      albedo = marked.albedo;
      metalness = marked.metalness;
      roughness = marked.roughness;
      coat = marked.coat;
      // The bend along the shading normal's own plane (a curved part's, not its flat face's).
      vec3 bend = restToWorld * decalToMesh(header, marked.bend);
      N = normalize(N + bend - N * dot(bend, N));
    }
  }
  // The finish as WebGPU's material target holds it (coat.ts finishWord): where both are painted (a filtered texel
  // between chrome and enamel) they meet at none, so no surface is both lacquered and bare metal.
  float finish = metalness - coat;
  metalness = max(finish, 0.0);
  coat = max(-finish, 0.0);
  if (tint == ${TINT.none} || tint == ${TINT.ramp}) albedo *= u_draw[4].rgb;
  float paintLimit = max(max(albedo.r, max(albedo.g, albedo.b)), 1.0);
  albedo *= v_paint;
  albedo *= min(1.0, paintLimit / max(max(albedo.r, max(albedo.g, albedo.b)), 1e-6));
  albedo *= u_draw[7].rgb;
  if (family == WATER) albedo = albedo * WATER_THROUGH + WATER_BODY;
  // The view's glow and the visor/eye's authored light, in display terms (divided by the exposure).
  vec3 glow = (u_draw[8].rgb + authoredGlow) / max(exposure, 1e-4);

  vec3 color, lamp = vec3(0.0);
  // The light present at the surface for its air to scatter: the bake's lamps and bounce, or the ambient's.
  vec3 airLight = vec3(0.0);
  // A lit face emits its paint's display level over the exposure (u_draw[10].x, fixtures.ts: the emission model), as
  // material.ts does, so it shows alike at the helm, in a cabin and in a room. The station's exposure takes a lamp's face
  // far past white on both renderers; WebGPU's bloom lays its colour round it (the Heart's cradle ring orange, the
  // cooling slots red). Here the face keeps the colour itself, eased past a shown 1 toward a shown 2, and the bloom
  // (o_edge.rgb) spreads the light it had before the easing (lamp), in its colour.
  vec3 face = albedo * u_draw[10].x / max(exposure, 1e-4);
  if (family == EMISSIVE) lamp = face + glow;
  if (family == EMISSIVE) color = (tint == ${TINT.worn} ? face : eased(face, 1.0, 2.0)) + glow;
  else {
    // The sun eased as Earth's, or wrapped round a pet's fur.
    float facing = dot(N, sunDir.xyz);
    float wrapped = fur ? max(facing + PET_FUR_WRAP, 0.0) / (1.0 + PET_FUR_WRAP) : pow(max(facing, 0.0), 0.8);
    // The enamel's clear coat (coat.ts), as lighting.ts lays it: its weight, faded out edge-on (COAT_EDGE); its lobe
    // widened by the normal's turn across the pixel (lighting.ts reflectionVariance, here from its screen derivatives)
    // so a glint on a tight curve covers its pixel rather than sparkling; its Fresnel toward the eye, and the share of
    // the light it passes to the paint under it.
    float nv = clamp(dot(N, V), 0.0, 1.0);
    vec3 nx = dFdx(N), ny = dFdy(N);
    float coatWeight = coat * smoothstep(0.0, COAT_EDGE, nv);
    float coatFresnel = COAT_F0 + (1.0 - COAT_F0) * pow(1.0 - nv, 5.0);
    float coatRough = sqrt(sqrt(pow(COAT_ROUGHNESS, 4.0) + min(0.5 * (dot(nx, nx) + dot(ny, ny)), COAT_AA)));
    float under = 1.0 - coatWeight * coatFresnel;
    // Match WebGPU's capsule-only path in baked rooms: live subjects occlude bounce/reflection, not the bake's
    // direct lamps or sun. Skinned receivers skip their own capsules; static scene AO is never searched again.
    if (interior.w >= 0.0 && int(u_draw[10].z) < 0) cavity *= contactVisibility(eye.xyz + v_fromEye, geometric);
    // The light on a diffuse surface, and on what the bake doesn't cover the sun's before the surface turns it.
    vec3 light, sunlight = vec3(0.0), about = vec3(0.0), highlight = vec3(0.0);
    vec4 direction = vec4(0.0);
    // A figure's one shadow on this tier (contact.ts figureContact): its contact patch round its feet, over the sun's,
    // the lamps' and the bounce's light alike. A figure's own skin never takes it.
    float grounded = interior.w >= 0.0 && int(u_draw[10].z) < 0 ? figureContact(eye.xyz + v_fromEye, geometric) : 1.0;
    if (v_chart.x >= 0.0) {
      float sun = smoothstep(0.35, 0.65, sunVisibility());
      // Cavity occludes bounce, never direct lamps, sun or emission.
      BakedSample baked = sampleBaked(v_light);
      about = baked.indirect;
      sunlight = bakedSun.rgb * baked.key * sun;
      vec3 lamps = baked.lamps;
      light = (lamps + about * cavity + sunlight * wrapped) * BAKED_GAIN;
      airLight = (lamps + about) * BAKED_GAIN;
      // The highlights, as lighting.ts gives them: a metal's (on its share of the paint; no dielectric highlight here),
      // the sun's and the bake's lamps' from their mean direction, and the coat's glint of those lamps (bakedLight: the
      // texel's light by the normal's half-Lambert against it, over the chart's own facing so a grazing texel's never
      // blows up; the coat's lobe widened as the lamps' directions spread, the direction's length short of one).
      direction = baked.direction;
      vec3 d = transpose(mat3(bakeToLocal)) * (direction.xyz * 2.0 - 1.0);
      float reach = length(d), chart = max(1.5 * direction.w, 1e-3);
      vec3 L = d / max(reach, 1e-3), lampLight = lamps * (max(dot(N, d) + 0.5, 0.0) / chart);
      float lampFacing = reach > 1e-3 ? max(dot(N, L), 0.0) / max((chart - 0.5) / reach, 0.25) : 0.0;
      if (metalness > 0.0) {
        vec3 f0 = albedo * metalness;
        float rough = max(roughness, 0.04);
        highlight = sunlight * ggx(N, V, sunDir.xyz, rough, f0) * max(facing, 0.0) + lampLight * ggx(N, V, L, rough, f0) * lampFacing;
      }
      if (coatWeight > 0.0 && reach > 1e-3) {
        float r = min(reach, 0.999);
        float a2 = pow(coatRough, 4.0) + 2.0 * (1.0 - r * r) / (3.0 * r - r * r * r);
        highlight += lampLight * ggx(N, V, L, sqrt(sqrt(a2)), vec3(COAT_F0)) * lampFacing * coatWeight;
      }
      highlight *= BAKED_GAIN;
    } else {
      // The cabin retains a low warm ambient approximation; its direct light comes from actual placed lamps. What moves
      // through a baked room takes its static shadows where it stands (staticSun), as WebGPU's static map gives them.
      about = interior.w > 0.0 ? interior.rgb * 0.18 / exposure : ambientLight(N);
      sunlight = (interior.w > 0.0 ? sunColor.rgb : sunColor.rgb * ambient.w * u_draw[11].w * standingSun(eye.xyz + v_fromEye, N))
        * staticSun(eye.xyz + v_fromEye, N);
      vec3 lit = vec3(wrapped);
      if (fur) {
        about = mix(about, vec3(luminance(about)) * PET_FUR_TINT, PET_FUR_WARMTH) * PET_FUR_LIFT;
        lit += PET_FUR_THROUGH * (0.75 + 0.25 * facing) * (1.0 - wrapped) * PET_FUR_TINT;
      }
      light = about * cavity + sunlight * lit;
      airLight = about;
      // The material's authored roughness controls the dielectric sun highlight.
      if (interior.w < 0.0) highlight = sunlight * ggx(N, V, sunDir.xyz, max(roughness, 0.04), vec3(0.04 * (1.0 - metalness))) * max(facing, 0.0);
    }
    vec3 lampSpecular;
    light += localLamps(eye.xyz + v_fromEye, N, V, roughness, mix(vec3(0.04), albedo, metalness), v_chart.x >= 0.0, lampSpecular);
    light *= grounded;
    highlight = (highlight + lampSpecular) * grounded;
    // A figure's staging lights, undimmed by any contact patch: the key from the camera's side (diffuse wrapped past its
    // terminator, a broad highlight on the paint and the lacquer), the rim from behind where the figure turns from the
    // eye; a body giving way to the eye keeps its cover's square of them (u_draw[8].w).
    if (family == ACTOR && figureKey.w > 0.5) {
      float staged = u_draw[8].w * u_draw[8].w;
      vec3 key = FIGURE_KEY * staged, rimLight = FIGURE_RIM * staged;
      float keyFacing = dot(N, figureKey.xyz), keyLit = max(keyFacing, 0.0);
      light += key * max((keyFacing + ${f(FIGURE_LIGHT.key.wrap)}) / ${f(1 + FIGURE_LIGHT.key.wrap)}, 0.0);
      highlight += key * (ggx(N, V, figureKey.xyz, max(roughness, ${f(FIGURE_LIGHT.key.gloss)}), mix(vec3(0.04), albedo, metalness)) * under
        + ggx(N, V, figureKey.xyz, max(coatRough, ${f(FIGURE_LIGHT.key.gloss)}), vec3(COAT_F0)) * coatWeight) * keyLit;
      float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), ${f(FIGURE_LIGHT.rim.edge)})
        * clamp((dot(N, figureRim.xyz) + ${f(FIGURE_LIGHT.rim.wrap)}) / ${f(1 + FIGURE_LIGHT.rim.wrap)}, 0.0, 1.0);
      light += rimLight * rim;
      highlight += rimLight * (${f(FIGURE_LIGHT.rim.sheen)} * rim);
    }
    // A metal has no diffuse: it shows what lies along its reflection (no reflections here). On the bake, its bounce
    // turned toward the mirror direction by the light's mean direction there, as lighting.ts bakedLight reflects it
    // (WebGPU's room images, on polished metal only, have no stand-in here); aboard the even light; elsewhere the ambient
    // light seen along it, as WebGPU's probes reflect it (gi.ts giIrradiancePairUnder). Each
    // darkened in its cavities; in open space, where nothing else lights it, the sun in a broad lobe, METAL_LOBE.
    vec3 R = reflect(-V, N), reflected;
    if (v_chart.x >= 0.0) reflected = about * (max(dot(R, transpose(mat3(bakeToLocal)) * (direction.xyz * 2.0 - 1.0)) + 0.5, 0.0) / max(1.5 * direction.w, 1e-3)) * BAKED_GAIN;
    else reflected = interior.w > 0.0 ? interior.rgb * 0.18 / exposure : interior.w < 0.0 ? envAt(R, roughness) : ambientLight(R);
    reflected *= cavity;
    // The coat's own light, outside the shoulder as WebGPU's: the sun's glint (a lacquer's crisp point, its lobe widened
    // only by the sun's disc) and the light about the mirror direction at its Fresnel (without open space's sun lobe:
    // the glint is the sun).
    vec3 coatLight = vec3(0.0);
    if (coatWeight > 0.0) {
      coatLight = (sunlight * (v_chart.x >= 0.0 ? BAKED_GAIN : 1.0) * max(facing, 0.0)
        * ggx(N, V, sunDir.xyz, sqrt(coatRough * coatRough + 0.5 * sunDir.w), vec3(COAT_F0))
        + (interior.w < 0.0 ? envAt(R, coatRough) * cavity : reflected) * coatFresnel) * coatWeight;
    }
    if (interior.w < 0.0) reflected += sunlight * pow(max(dot(R, sunDir.xyz), 0.0), METAL_LOBE);
    // Open water: the two trains' slope (the normal) and curvature (the lens that gathers the sun on the bed), the
    // lens's caustic in the bed's sun under the shoulder with the rest of its light.
    vec3 ripple = vec3(0.0);
    if (family == WATER) {
      for (int i = 0; i < 2; i++) {
        float phase = dot(WATER_WAVES[i].xy, v_fromEye.xz + eye.xz) - mod(WATER_WAVES[i].w * eye.w, 6.2831853);
        float k = length(WATER_WAVES[i].xy);
        ripple += WATER_WAVES[i].z * vec3(WATER_WAVES[i].xy / k * cos(phase), -k * sin(phase));
      }
      if (v_chart.x >= 0.0) {
        float lens = 1.0 + WATER_LENS * ripple.z;
        float ridge = 1.0 - smoothstep(0.0, WATER_CAUSTIC.x, abs(lens));
        light += sunlight * wrapped * BAKED_GAIN * (${f(WATER.caustic.floor - 1)} + WATER_CAUSTIC.y * ridge * ridge * ridge);
      }
    }
    // The shoulder over the paint's light (what the coat passes of it) and the highlights; a metal's reflection and the
    // coat's light stay outside it, as WebGPU's do; the figures' contact patch darkens them all.
    color = shoulder(albedo * light * (1.0 - metalness) * under + highlight) + (albedo * reflected * metalness + coatLight) * grounded + glow;
    // Open space's sky on the paint as WebGPU reflects it: the environment about the mirror direction at a
    // dielectric's rough Fresnel (Lazarov's fit), so Earth and the field show across a hull toward its edges.
    if (interior.w < 0.0) {
      float fresnel = 0.04 + (max(1.0 - roughness, 0.04) - 0.04) * pow(1.0 - nv, 5.0);
      color += envAt(R, roughness) * (fresnel * cavity * under * (1.0 - metalness));
    }
    if (family == WATER) {
      vec3 n = normalize(vec3(-ripple.x, 1.0, -ripple.y));
      float fresnel = 0.02 + 0.98 * pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 5.0);
      vec3 about = light;
      if (v_chart.x >= 0.0) {
        BakedSample baked = sampleBaked(v_light);
        about = (baked.lamps + baked.indirect * cavity) * BAKED_GAIN;
      }
      color = mix(color, about * WATER_SHEEN, fresnel);
    }
  }
  float clear = 1.0;
  if (air.x > 0.5) {
    // The air the ray passes through, per position: its albedo times the light present at the surface (scene units, exposed
    // with everything else), as WebGPU's throughAir.
    vec4 through = airBetween(eye.xyz, eye.xyz + v_fromEye);
    clear = exp(-through.w);
    color = mix(color, through.rgb * airLight, 1.0 - clear);
  }
  // Open space's depth as WebGPU's (space-light.ts SPACE_LIGHT.haze): far hardware gives up some of its contrast to
  // the environment behind it, blurred as wide (the 128² map's texel is 1.5°).
  if (interior.w < 0.0) {
    float haze = ${f(SPACE_LIGHT.haze.most)} * (1.0 - exp(-length(v_fromEye) / ${f(SPACE_LIGHT.haze.reach)}));
    color = mix(color, envAt(-V, ${f(Math.log2(SPACE_LIGHT.haze.blur / 1.5) / Math.log2(ENV_SIZE))}), haze);
    clear *= 1.0 - haze;
  }
  o_color = vec4(display(color), 1.0);
  // A lamp's bloom measure takes its light before the shoulder, through the same air; the limb's alpha carries the
  // piece's outline code (outline.ts glOutlineCode), for the present pass's rims.
  o_edge = vec4(bloomOf(max(color, lamp * clear)), u_draw[24].w);
}
`;

/**
 * A full-screen triangle: the sky where nothing is drawn (the shared starfield, the sun's disc, and the bodies as lit
 * spheres) and the present pass. `u_skyDepth`: its clip depth above the far plane (0, the default: on it), twice its
 * reversed depth; added to −1 so that a depth near the far plane keeps its bits.
 */
export const SKY_VERTEX = HEADER + /* glsl */ `
uniform float u_skyDepth;
out vec2 v_ndc;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  v_ndc = p;
  gl_Position = vec4(p, u_skyDepth - 1.0, 1.0);
}
`;

/**
 * How far from the sun (radians) the sky draws it: from a world its disc and halo, past which the halo's widest lobe
 * is under 1e-5 of the disc's; close to, `SUN_REACH_RADII` of its own radii, past which what stands off its limb is.
 */
const SUN_REACH = (16 * Math.PI) / 180;
const SUN_REACH_RADII = 6;
/** Final display-size pass: bloom at the authored share, scaling and static triangular dither after blending. */
export const PRESENT_FRAGMENT = HEADER + DISPLAY + /* glsl */ `
uniform sampler2D u_resolved;
uniform sampler2D u_bloom;
uniform vec2 u_displaySize;
// The look's bloom share; 0 draws none.
uniform float u_bloomShare;
// 1 dithers unless FXAA follows (it dithers last instead).
uniform float u_dither;
// The look's grade (present.ts PresentParams): x its contrast, y its saturation, z 1 where the look grades; and what
// it multiplies the frame's shadows and highlights by.
uniform vec3 u_grade;
uniform vec3 u_gradeShadows;
uniform vec3 u_gradeHighlights;
in vec2 v_ndc;
out vec4 o_color;
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
/** present.ts \`graded\`: the look's grade over the tone-mapped frame (display-linear). */
vec3 graded(vec3 c) {
  float luma = luminance(c);
  if (luma <= 1e-5) return c;
  float v = pow(min(luma, 1.0), 1.0 / 2.2);
  float s = v + u_grade.x * 16.0 * (v - 0.5) * v * v * (1.0 - v) * (1.0 - v);
  float value = pow(s, 2.2);
  vec3 toned = mix(vec3(value), c * (value / luma), u_grade.y);
  return clamp(toned * mix(u_gradeShadows, u_gradeHighlights, smoothstep(0.0, 1.0, s)), 0.0, 1.0);
}
/**
 * PBR Neutral undone, roughly (not its desaturation): the light \`shown\` (display-linear) took, as the curve's input.
 * Where the display clipped it the shoulder's slope is all but flat, so how far past white it was matters no more
 * (and an edge pixel's measure, its neighbour's lamp averaged in, would only misplace it there).
 */
vec3 untoned(vec3 shown) {
  float start = 0.76, d = 1.0 - start;
  float top = max(shown.r, max(shown.g, shown.b));
  float peak = top < start ? top : d * d / max(1.0 - top, 1e-3) + start - d;
  vec3 c = shown * (peak / max(top, 1e-6));
  // The offset under it: 0.04, or in the toe (its darkest channel under 6.25 × 0.08²) that channel's x − 6.25x².
  float least = min(c.r, min(c.g, c.b));
  return c + (least < 0.04 ? 0.4 * sqrt(least) - least : 0.04);
}
// Build mode's rims (outline.ts) from the outline codes the opaque surfaces left in the limb target's alpha.
uniform sampler2D u_edge;
int outlineCode(ivec2 q) {
  ivec2 size = textureSize(u_edge, 0);
  return any(lessThan(q, ivec2(0))) || any(greaterThanEqual(q, size)) ? 0 : int(texelFetch(u_edge, q, 0).a * 255.0 + 0.5);
}
int outlineGroup(ivec2 q) { return outlineCode(q) & 63; }
${OUTLINE_GLSL}
void main() {
  vec2 uv = v_ndc * 0.5 + 0.5;
  vec3 color = texture(u_resolved, uv).rgb;
  // The bright-source bloom over the displayed surface light, undoing the tone curve once.
  vec3 glow = u_bloomShare > 0.0 ? texture(u_bloom, uv).rgb * (2.0 * u_bloomShare) : vec3(0.0);
  if (max(glow.r, max(glow.g, glow.b)) > 1e-5) {
    vec3 light = untoned(decoded(color)) / (TONE_GAIN * sunColor.w);
    color += display(light + glow / (TONE_GAIN * sunColor.w)) - display(light);
  }
  // A rim's light is a glow's: display terms, over the exposure.
  ivec2 at = ivec2(uv * vec2(textureSize(u_edge, 0)));
  vec3 rim = outlineRim(at, outlineCode(at));
  if (max(rim.r, max(rim.g, rim.b)) > 0.0) {
    vec3 light = untoned(decoded(color)) / (TONE_GAIN * sunColor.w);
    color += display(light + rim / sunColor.w) - display(light);
  }
  if (u_grade.z > 0.5) {
    vec3 toned = graded(decoded(clamp(color, 0.0, 1.0)));
    color = mix(toned * 12.92, 1.055 * pow(toned, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), toned));
  }
  // WebGPU's fragment origin is top-left; GL's texture and raster origins are bottom-left.
  vec2 p = vec2(gl_FragCoord.x, u_displaySize.y - gl_FragCoord.y);
  float dither = (ign(p) + ign(p + vec2(47.0, 17.0)) - 1.0) / 255.0;
  o_color = vec4(color + dither * u_dither, 1.0);
}
`;

/**
 * The look lab's FXAA (finish.ts aa "fxaa"): Lottes's FXAA 3.11, PC quality preset 12 (edge threshold 0.166, its minimum
 * 0.0833, subpixel 0.75, search steps 1, 1.5, 2, 4, 12), over the presented frame (PRESENT_FRAGMENT drawn undithered
 * into a display-size texture at u_frame), its luma from the displayed colour; then present's triangular dither when
 * `u_dither`.
 */
export const FXAA_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_frame;
uniform vec2 u_displaySize;
uniform float u_dither;
out vec4 o_color;
const float EDGE_THRESHOLD = 0.166, EDGE_THRESHOLD_MIN = 0.0833, SUBPIX = 0.75;
const int STEPS = 5;
const float STEP[5] = float[5](1.0, 1.5, 2.0, 4.0, 12.0);
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float lumaOf(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float lumaAt(vec2 uv) { return lumaOf(textureLod(u_frame, uv, 0.0).rgb); }
float lumaOff(vec2 uv, vec2 rcp, float x, float y) { return lumaAt(uv + vec2(x, y) * rcp); }
vec3 fxaa(vec2 posM, vec2 rcp) {
  vec3 rgbM = textureLod(u_frame, posM, 0.0).rgb;
  float lumaM = lumaOf(rgbM);
  float lumaS = lumaOff(posM, rcp, 0.0, 1.0), lumaE = lumaOff(posM, rcp, 1.0, 0.0);
  float lumaN = lumaOff(posM, rcp, 0.0, -1.0), lumaW = lumaOff(posM, rcp, -1.0, 0.0);
  float rangeMax = max(max(lumaN, lumaW), max(lumaE, max(lumaS, lumaM)));
  float rangeMin = min(min(lumaN, lumaW), min(lumaE, min(lumaS, lumaM)));
  float range = rangeMax - rangeMin;
  if (range < max(EDGE_THRESHOLD_MIN, rangeMax * EDGE_THRESHOLD)) return rgbM;
  float lumaNW = lumaOff(posM, rcp, -1.0, -1.0), lumaSE = lumaOff(posM, rcp, 1.0, 1.0);
  float lumaNE = lumaOff(posM, rcp, 1.0, -1.0), lumaSW = lumaOff(posM, rcp, -1.0, 1.0);
  float lumaNS = lumaN + lumaS, lumaWE = lumaW + lumaE;
  float subpixRcpRange = 1.0 / range;
  float subpixNSWE = lumaNS + lumaWE;
  float edgeHorz1 = -2.0 * lumaM + lumaNS, edgeVert1 = -2.0 * lumaM + lumaWE;
  float lumaNESE = lumaNE + lumaSE, lumaNWNE = lumaNW + lumaNE;
  float edgeHorz2 = -2.0 * lumaE + lumaNESE, edgeVert2 = -2.0 * lumaN + lumaNWNE;
  float lumaNWSW = lumaNW + lumaSW, lumaSWSE = lumaSW + lumaSE;
  float edgeHorz4 = abs(edgeHorz1) * 2.0 + abs(edgeHorz2), edgeVert4 = abs(edgeVert1) * 2.0 + abs(edgeVert2);
  float edgeHorz3 = -2.0 * lumaW + lumaNWSW, edgeVert3 = -2.0 * lumaS + lumaSWSE;
  float edgeHorz = abs(edgeHorz3) + edgeHorz4, edgeVert = abs(edgeVert3) + edgeVert4;
  float subpixNWSWNESE = lumaNWSW + lumaNESE;
  float lengthSign = rcp.x;
  bool horzSpan = edgeHorz >= edgeVert;
  float subpixA = subpixNSWE * 2.0 + subpixNWSWNESE;
  if (!horzSpan) { lumaN = lumaW; lumaS = lumaE; }
  else lengthSign = rcp.y;
  float subpixB = subpixA * (1.0 / 12.0) - lumaM;
  float gradientN = lumaN - lumaM, gradientS = lumaS - lumaM;
  float lumaNN = lumaN + lumaM, lumaSS = lumaS + lumaM;
  bool pairN = abs(gradientN) >= abs(gradientS);
  float gradient = max(abs(gradientN), abs(gradientS));
  if (pairN) lengthSign = -lengthSign;
  float subpixC = clamp(abs(subpixB) * subpixRcpRange, 0.0, 1.0);
  vec2 posB = posM;
  vec2 offNP = horzSpan ? vec2(rcp.x, 0.0) : vec2(0.0, rcp.y);
  if (!horzSpan) posB.x += lengthSign * 0.5;
  else posB.y += lengthSign * 0.5;
  vec2 posN = posB - offNP * STEP[0], posP = posB + offNP * STEP[0];
  float subpixD = -2.0 * subpixC + 3.0;
  float lumaEndN = lumaAt(posN), lumaEndP = lumaAt(posP);
  float subpixE = subpixC * subpixC;
  if (!pairN) lumaNN = lumaSS;
  float gradientScaled = gradient * 0.25;
  float lumaMM = lumaM - lumaNN * 0.5;
  float subpixF = subpixD * subpixE;
  bool lumaMLTZero = lumaMM < 0.0;
  lumaEndN -= lumaNN * 0.5;
  lumaEndP -= lumaNN * 0.5;
  bool doneN = abs(lumaEndN) >= gradientScaled, doneP = abs(lumaEndP) >= gradientScaled;
  if (!doneN) posN -= offNP * STEP[1];
  if (!doneP) posP += offNP * STEP[1];
  for (int i = 2; i < STEPS; i++) {
    if (doneN && doneP) break;
    if (!doneN) lumaEndN = lumaAt(posN) - lumaNN * 0.5;
    if (!doneP) lumaEndP = lumaAt(posP) - lumaNN * 0.5;
    doneN = abs(lumaEndN) >= gradientScaled;
    doneP = abs(lumaEndP) >= gradientScaled;
    if (!doneN) posN -= offNP * STEP[i];
    if (!doneP) posP += offNP * STEP[i];
  }
  float dstN = horzSpan ? posM.x - posN.x : posM.y - posN.y;
  float dstP = horzSpan ? posP.x - posM.x : posP.y - posM.y;
  bool goodSpanN = (lumaEndN < 0.0) != lumaMLTZero, goodSpanP = (lumaEndP < 0.0) != lumaMLTZero;
  float spanLengthRcp = 1.0 / (dstP + dstN);
  bool directionN = dstN < dstP;
  float dst = min(dstN, dstP);
  bool goodSpan = directionN ? goodSpanN : goodSpanP;
  float subpixG = subpixF * subpixF;
  float pixelOffset = dst * -spanLengthRcp + 0.5;
  float subpixH = subpixG * SUBPIX;
  float pixelOffsetSubpix = max(goodSpan ? pixelOffset : 0.0, subpixH);
  if (!horzSpan) posM.x += pixelOffsetSubpix * lengthSign;
  else posM.y += pixelOffsetSubpix * lengthSign;
  return textureLod(u_frame, posM, 0.0).rgb;
}
void main() {
  vec2 rcp = 1.0 / u_displaySize;
  vec3 color = fxaa(gl_FragCoord.xy * rcp, rcp);
  // As PRESENT_FRAGMENT's: WebGPU's fragment origin is top-left; GL's texture and raster origins are bottom-left.
  vec2 p = vec2(gl_FragCoord.x, u_displaySize.y - gl_FragCoord.y);
  float dither = (ign(p) + ign(p + vec2(47.0, 17.0)) - 1.0) / 255.0;
  o_color = vec4(color + dither * u_dither, 1.0);
}
`;

/**
 * The bloom's first level, a quarter of the target a side (WebGPU's: temporal.ts), from the resolved frame: each 4 × 4
 * cell's light past the display's white (o_edge.rgb, in the scene light's own hue) as the tone curve takes it (TONE_GAIN
 * times exposed light), its 2 × 2 quads weighed by Karis's luminance weight so a lone bright pixel does not bloom,
 * faded to nothing over the frame's edge band (BLOOM_EDGE). BLOOM_DOWN_FRAGMENT and BLOOM_UP_FRAGMENT build the rest
 * of the chain as post.ts does.
 */
export const BLOOM_EXTRACT_FRAGMENT = HEADER + DISPLAY + /* glsl */ `
uniform sampler2D u_resolved;
uniform sampler2D u_edge;
out vec4 o_color;
void main() {
  ivec2 last = textureSize(u_resolved, 0) - 1;
  ivec2 cell = ivec2(gl_FragCoord.xy) * 4;
  vec3 sum = vec3(0.0);
  float weights = 0.0;
  for (int q = 0; q < 4; q++) {
    vec3 past = vec3(0.0), lit = vec3(0.0);
    for (int k = 0; k < 4; k++) {
      ivec2 p = min(cell + ivec2(q & 1, q >> 1) * 2 + ivec2(k & 1, k >> 1), last);
      vec3 excess = unbloomed(texelFetch(u_edge, p, 0).rgb);
      past += excess;
      lit += decoded(texelFetch(u_resolved, p, 0).rgb) + excess;
    }
    // Karis's weight, of the quad's light unexposed as WebGPU's chain holds it.
    float w = 1.0 / (1.0 + luminance(lit) * 0.25 / (TONE_GAIN * max(sunColor.w, 1e-4)));
    sum += past * (0.25 * w);
    weights += w;
  }
  vec2 at = gl_FragCoord.xy / vec2((last + 4) / 4);
  vec2 edge = clamp(min(at, 1.0 - at) / ${f(BLOOM_EDGE)}, 0.0, 1.0);
  o_color = vec4(sum / weights * edge.x * edge.y, 1.0);
}
`;

const BLOOM_TAP = /* glsl */ `
uniform sampler2D u_bloom;
in vec2 v_ndc;
out vec4 o_color;
vec3 tap(vec2 uv) { return textureLod(u_bloom, uv, 0.0).rgb; }
`;
/** The bloom chain's next level down (post.ts \`down\`): Jimenez's 13-tap downsample of the level above. */
export const BLOOM_DOWN_FRAGMENT = HEADER + BLOOM_TAP + /* glsl */ `
void main() {
  vec2 uv = v_ndc * 0.5 + 0.5, t = 1.0 / vec2(textureSize(u_bloom, 0));
  vec3 sum = tap(uv) * 0.125
    + (tap(uv + t * vec2(-2.0, -2.0)) + tap(uv + t * vec2(2.0, -2.0)) + tap(uv + t * vec2(-2.0, 2.0)) + tap(uv + t * vec2(2.0, 2.0))) * 0.03125
    + (tap(uv + t * vec2(0.0, -2.0)) + tap(uv + t * vec2(-2.0, 0.0)) + tap(uv + t * vec2(2.0, 0.0)) + tap(uv + t * vec2(0.0, 2.0))) * 0.0625
    + (tap(uv + t * vec2(-1.0, -1.0)) + tap(uv + t * vec2(1.0, -1.0)) + tap(uv + t * vec2(-1.0, 1.0)) + tap(uv + t * vec2(1.0, 1.0))) * 0.125;
  o_color = vec4(sum, 1.0);
}
`;
/**
 * The bloom chain's way back up (post.ts \`up\`): a 3 × 3 tent of the level below, added (blended) to this level's own
 * downsample, times \`u_gain\`. The first level's own light counts twice in WebGPU's chain: it takes half the tent, and
 * the present pass reads it twice over.
 */
export const BLOOM_UP_FRAGMENT = HEADER + BLOOM_TAP + /* glsl */ `
uniform float u_gain;
void main() {
  vec2 uv = v_ndc * 0.5 + 0.5, t = 1.0 / vec2(textureSize(u_bloom, 0));
  vec3 sum = tap(uv) * 0.25
    + (tap(uv + vec2(-t.x, 0.0)) + tap(uv + vec2(t.x, 0.0)) + tap(uv + vec2(0.0, -t.y)) + tap(uv + vec2(0.0, t.y))) * 0.125
    + (tap(uv - t) + tap(uv + t) + tap(uv + vec2(t.x, -t.y)) + tap(uv + vec2(-t.x, t.y))) * 0.0625;
  o_color = vec4(sum * u_gain, 1.0);
}
`;

/**
 * The sky, one full-screen draw after the opaque surfaces: the stars, the sun, and the bodies as apparent spheres over
 * them, wherever nothing is drawn nearer than the farthest any body reaches (`u_skyDepth`; the far plane without one).
 * Early-tested: what stands before the sky never runs its shading. Nothing drawn lies behind a body's disc (a station
 * orbits above its body), so no disc writes its own depth.
 */
export const SKY_FRAGMENT = HEADER + DISPLAY + /* glsl */ `
uniform vec4 u_bodies[${MAX_SKY_BODIES * 4}]; // centre, radius; north, kind; prime, the clouds' drift east; toward the sun, its air's layer or -1
uniform int u_bodyCount;
uniform int u_beyondSun; // how many of the bodies, farthest first, stand beyond the sun
uniform vec4 u_axes[2];
uniform float u_bodyLight;
uniform vec2 u_displayScale; // internal target / display size: stars keep their display-pixel footprint
uniform float u_stars; // the stars' light (sky-exposure.ts)
uniform float u_gain; // the backdrop's gain: the eye's adaptation to its view (sky-exposure.ts); 1 in the environment
uniform int u_env; // 1 drawing the open-space environment's octahedral map (renderer.ts drawEnvironment), else 0
in vec2 v_ndc;
layout(location = 0) out vec4 o_color;
// No limb where the sky shows (the renderer's second target, shaders.ts o_edge); the bloom's measure of its light.
layout(location = 1) out vec4 o_edge;

// Current measured fields and catalogue (sky-backdrop.ts backdropModule), alongside the bodies and broad field.
${EARTH_GLSL}
${FIELD_GLSL}
${BACKDROP_GLSL}
${OCTAHEDRAL}

// A body's silhouette (main): the pixels inside its edge it filters, and the rays across each.
const float LIMB_BAND = 4.0;
const int LIMB_VIEWS = 4;
// Body i (u_bodies) seen along d over what lies behind it; dx, dy the neighbouring pixels' rays.
vec3 bodyView(int i, vec3 d, vec3 dx, vec3 dy, vec3 background) {
  SkyBody b = SkyBody(u_bodies[i * 4], u_bodies[i * 4 + 1], u_bodies[i * 4 + 2], u_bodies[i * 4 + 3]);
  return bodySeen(b, -b.center.xyz / b.center.w, d, dx, dy, background);
}

void main() {
  // The sky along the pixel's ray; for the open-space environment (renderer.ts drawEnvironment), the direction its
  // octahedral texel stands for.
  vec3 d;
  if (u_env != 0) d = octDirection(v_ndc);
  else {
    vec4 near = invViewProj * vec4(v_ndc, 1.0, 1.0);
    d = normalize(near.xyz / near.w - eye.xyz);
  }
  vec3 dx = normalize(d + dFdx(d)), dy = normalize(d + dFdy(d));
  // Stars hold still in the system's axes.
  vec3 s = vec3(dot(d, u_axes[0].xyz), dot(d, u_axes[1].xyz), dot(d, cross(u_axes[0].xyz, u_axes[1].xyz)));
  vec3 sx = dFdx(s), sy = dFdy(s);
  float pixel = max(length(sx), length(sy));
  float displayPixel = max(length(sx) * u_displayScale.x, length(sy) * u_displayScale.y);
  // As sky-view.ts skyView: behind a body's ground the backdrop never shows, so its stars are skipped where every ray
  // the pixel's limb filter casts (within LIMB_VIEWS' 3/8 pixel of d) hits a disc; and the sun where that disc is
  // nearer than it.
  bool covered = false, sunCovered = false;
  for (int i = 0; i < ${MAX_SKY_BODIES}; i++) {
    if (i >= u_bodyCount) break;
    vec4 c = u_bodies[i * 4];
    float rim = asin(min(c.w / length(c.xyz), 1.0)), theta = atan(length(cross(d, c.xyz)), dot(d, c.xyz));
    bool over = rim - theta > 0.5 * pixel;
    covered = covered || over;
    sunCovered = sunCovered || (over && i >= u_beyondSun);
  }
  vec3 color = vec3(0.0);
  if (!covered) {
    // The environmental field the backdrop's masses sit in (sky-backdrop.ts skyFieldModule): the sun's dust glow, gone
    // to an eye adapted to the sun's own face, and Earth's air, at display value like the backdrop.
    vec3 field = sunField(d, sunDir.xyz, u_axes[1].xyz) * (1.0 - sunAdapted(max(sunDir.w, 1e-5)));
    for (int i = 0; i < ${MAX_SKY_BODIES}; i++) {
      if (i >= u_bodyCount) break;
      vec4 c = u_bodies[i * 4];
      if (int(u_bodies[i * 4 + 1].w) == ${BODY_CODE.EARTH}) field += airField(d, c.xyz / length(c.xyz), asin(min(c.w / length(c.xyz), 1.0)), u_bodies[i * 4 + 3].xyz);
    }
    // The actual measured fields over the pixel's footprint, catalogue and Gaia-density faint stars; no stars in
    // the reflection environment, where their display-sized kernels have no meaning.
    color = (backdropAt(s, sx, sy, u_env == 0 ? u_stars : 0.0, displayPixel) * u_gain + field)
      / (${f(TONE_GAIN)} * max(sunColor.w, 1e-3));
  }
  for (int i = 0; i <= ${MAX_SKY_BODIES}; i++) {
    // The sun as sky-view.ts draws it (sunSeen), in the bodies' sun, in its place among the bodies: over those beyond
    // it, behind the nearer; only within its reach. Never in the environment: polished metal takes the sun as its own
    // lobe, shadowed where the sky is not.
    if (i == u_beyondSun && u_env == 0 && !sunCovered && dot(d, sunDir.xyz) > cos(min(max(${f(SUN_REACH)}, sunDir.w * ${f(SUN_REACH_RADII)}), PI))) {
      float radius = max(sunDir.w, 1e-5);
      vec4 seen = sunSeen(d, sunDir.xyz, radius, pixel, u_axes[0].xyz, u_axes[1].xyz, eye.w);
      color = color * (1.0 - seen.a) + seen.rgb * mix(luminance(sunColor.rgb * u_bodyLight), ${f(SUN_ADAPTED)} / max(sunColor.w, 1e-3), sunAdapted(radius));
    }
    if (i >= u_bodyCount) break;
    // The disc's silhouette, box-filtered over the pixel as WebGPU's temporal antialiasing resolves it: from a pixel
    // outside the edge to LIMB_BAND inside, where the ray may miss and the ground's light falls steeply into the long
    // grazing air in lines a pixel thin, the pixel's footprint is seen at LIMB_VIEWS points across the edge (radially)
    // and averaged. One call site: inlined twice the Earth's shading would hold twice the registers on every pixel.
    vec4 c = u_bodies[i * 4];
    vec3 axis = c.xyz / length(c.xyz);
    float rim = asin(min(c.w / length(c.xyz), 1.0)), theta = atan(length(cross(d, axis)), dot(d, axis));
    float inside = (rim - theta) / max(pixel, 1e-9);
    int views = inside > -1.0 && inside < LIMB_BAND ? LIMB_VIEWS : 1;
    vec3 across = views > 1 ? normalize(d - axis * dot(d, axis)) : vec3(0.0), seen = vec3(0.0);
    for (int k = 0; k < views; k++) {
      vec3 ray = d;
      if (views > 1) {
        float angle = theta + ((float(k) + 0.5) / float(LIMB_VIEWS) - 0.5) * pixel;
        ray = axis * cos(angle) + across * sin(angle);
      }
      vec3 shift = ray - d;
      seen += bodyView(i, ray, normalize(dx + shift), normalize(dy + shift), color);
    }
    color = seen / float(views);
  }
  // The environment holds scene light, compressed into its 8-bit texels (shaders.ts envAt undoes it).
  if (u_env != 0) {
    o_color = vec4(color / (1.0 + color), 1.0);
    return;
  }
  o_color = vec4(display(color), 1.0);
  o_edge = vec4(bloomOf(color), 0.0);
}
`;

/** Sprites: camera- or world-oriented quads, one instance each (forward.ts `Sprite`). */
export const SPRITE_VERTEX = HEADER + /* glsl */ `
layout(location = 0) in vec4 a_center; // w: 1 blended
layout(location = 1) in vec4 a_right;  // w: 1 lit
layout(location = 2) in vec4 a_up;     // w: the depth fade (metres; renderer.ts writeSprites stood it nearer the eye)
layout(location = 3) in vec4 a_color;
layout(location = 4) in vec4 a_uv;
layout(location = 5) in vec4 a_params; // layer, shape, param, softness
// A drape's corner (forward.ts Sprite drape), one a vertex from its own buffer (renderer.ts drawSprites).
layout(location = 6) in vec3 a_drape;
uniform vec3 u_spriteLight;
out vec2 v_local;
flat out vec4 v_color;
flat out vec4 v_uv;
flat out vec4 v_params;
flat out float v_blended;
flat out float v_lit;
// A volume's segment ends and (radius, fill, discharge), and its point on its quad (homogeneous: forward.ts).
flat out vec3 v_from;
flat out vec3 v_to;
flat out vec3 v_shape;
out vec4 v_world;
flat out float v_fade;
// The view's forward (world), for a depth-faded sprite's distances.
flat out vec3 v_forward;

void main() {
  vec2 corners[6] = vec2[6](vec2(-1.0, -1.0), vec2(1.0, -1.0), vec2(1.0, 1.0), vec2(-1.0, -1.0), vec2(1.0, 1.0), vec2(-1.0, 1.0));
  vec2 k = corners[gl_VertexID % 6];
  v_local = k;
  v_color = vec4(a_color.rgb * (a_right.w > 0.5 ? u_spriteLight : vec3(1.0)), a_color.a);
  v_uv = a_uv;
  v_params = a_params;
  v_blended = a_center.w;
  v_lit = a_right.w;
  v_from = a_center.xyz;
  v_to = a_right.xyz;
  v_shape = a_up.xyz;
  v_world = vec4(a_center.xyz + a_right.xyz * k.x + a_up.xyz * k.y, 1.0);
  v_fade = a_up.w;
  if (int(a_params.y) == ${SPRITE_SHAPES.drape}) {
    // forward.ts: the drape's own corner, and where that stands on the quad.
    vec3 d = a_drape - a_center.xyz;
    v_local = vec2(dot(d, a_right.xyz) / dot(a_right.xyz, a_right.xyz), dot(d, a_up.xyz) / dot(a_up.xyz, a_up.xyz));
    v_world = vec4(a_drape, 1.0);
  }
  vec4 nearest = invViewProj * vec4(0.0, 0.0, 1.0, 1.0), farther = invViewProj * vec4(0.0, 0.0, 0.5, 1.0);
  v_forward = normalize(farther.xyz / farther.w - nearest.xyz / nearest.w);
  gl_Position = viewProj * v_world;
  if (int(a_params.y) == ${SPRITE_SHAPES.volume}) {
    // forward.ts: a quad facing the eye in front of the volume's bounding sphere, or the whole view from within it.
    vec3 mid = (a_center.xyz + a_right.xyz) * 0.5;
    vec3 toward = mid - eye.xyz;
    float gap = length(toward);
    float bound = (length(a_right.xyz - a_center.xyz) * 0.5 + a_up.x) * 1.02 + a_uv.x * gap * 4.0;
    if (gap - bound > 1.0) {
      vec3 f = toward / gap;
      vec3 side = normalize(cross(f, abs(f.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0)));
      float near = gap - bound;
      float extent = near * bound / sqrt(gap * gap - bound * bound) * 1.02;
      v_world = vec4(eye.xyz + f * near + (side * k.x + cross(side, f) * k.y) * extent, 1.0);
      gl_Position = viewProj * v_world;
    } else {
      gl_Position = vec4(k, 0.9999, 1.0);
      v_world = invViewProj * vec4(k, 0.5, 1.0);
    }
  }
  gl_Position.z = 2.0 * gl_Position.z - gl_Position.w;
}
`;

const v3 = (c: readonly number[]) => `vec3(${c.map(f).join(", ")})`;
/** volume.ts volumeModule, line for line: a warned volume's premultiplied colour and cover along a view ray. */
const VOLUME_GLSL = /* glsl */ `
const vec2 VOLUME_MISS = vec2(1e30, -1e30);
const vec3 VOLUME_CHALK = ${v3(VOLUME.chalk)};
const float VOLUME_PI = 3.14159265;

vec2 volumeSphereSpan(vec3 o, vec3 d, vec3 c, float r) {
  vec3 oc = o - c;
  float b = dot(oc, d);
  float h = b * b - dot(oc, oc) + r * r;
  if (h < 0.0) return VOLUME_MISS;
  float s = sqrt(h);
  return vec2(-b - s, -b + s);
}
vec2 volumeUnion(vec2 p, vec2 q) {
  if (q.x > q.y) return p;
  return vec2(min(p.x, q.x), max(p.y, q.y));
}
vec2 volumeSpan(vec3 o, vec3 d, vec3 a, vec3 w, float len, float r) {
  vec2 span = volumeUnion(volumeSphereSpan(o, d, a, r), volumeSphereSpan(o, d, a + w * len, r));
  if (len > 0.0) {
    vec3 oc = o - a;
    float dw = dot(d, w);
    float ow = dot(oc, w);
    vec3 dp = d - w * dw;
    vec3 op = oc - w * ow;
    float qa = dot(dp, dp);
    float qb = dot(op, dp);
    float h = qb * qb - qa * (dot(op, op) - r * r);
    if (qa > 1e-8 && h > 0.0) {
      float s = sqrt(h);
      vec2 tube = vec2(-qb - s, -qb + s) / qa;
      if (abs(dw) > 1e-8) {
        float t0 = -ow / dw;
        float t1 = (len - ow) / dw;
        tube = vec2(max(tube.x, min(t0, t1)), min(tube.y, max(t0, t1)));
      } else if (ow < 0.0 || ow > len) {
        tube = VOLUME_MISS;
      }
      span = volumeUnion(span, tube);
    }
  }
  return span;
}
void volumeLay(inout vec4 acc, vec3 color, float alpha) {
  float a = clamp(alpha, 0.0, 1.0);
  acc = vec4(acc.rgb + color * a * acc.a, acc.a * (1.0 - a));
}
float volumeLine(float e, float half_, float soft) {
  return 1.0 - smoothstep(half_, half_ + soft, abs(e));
}

vec4 volumeShade(vec3 o, vec3 d, float scene, vec3 a, vec3 b, float r, float fill, float flash, float k,
    vec3 paint, vec3 exit, float door) {
  vec3 ab = b - a;
  float len = length(ab);
  bool tube = len > 1e-3;
  vec3 w = tube ? ab / len : vec3(0.0, 1.0, 0.0);
  float L = tube ? len : 0.0;
  vec3 line = mix(paint, VOLUME_CHALK, ${f(VOLUME.lineChalk)}) * ${f(VOLUME.lineGain)};
  vec3 hot = mix(paint, VOLUME_CHALK, ${f(VOLUME.flash.chalk)}) * ${f(VOLUME.flash.gain)};
  vec3 ref1 = normalize(cross(w, abs(w.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0)));
  vec3 ref2 = cross(w, ref1);
  float p = clamp(fill, 0.0, 1.0);
  float reach = -r + p * (L + 2.0 * r);
  vec4 ink = vec4(0.0, 0.0, 0.0, 1.0);
  vec4 wash = vec4(0.0, 0.0, 0.0, 1.0);
  vec3 r0 = o - a;
  float bw = dot(d, w);
  float cw = dot(d, r0);
  float fw = dot(w, r0);

  float denom = 1.0 - bw * bw;
  float tc = denom > 1e-6 ? max((bw * fw - cw) / denom, 0.0) : 0.0;
  float y = clamp(bw * tc + fw, 0.0, L);
  tc = max(y * bw - cw, 0.0);
  y = clamp(bw * tc + fw, 0.0, L);
  float edge = (length(r0 + d * tc - w * y) - r) / (k * max(tc, 1e-3));
  if (tc < scene) {
    volumeLay(ink, line, clamp(edge + ${f(VOLUME.edge.inner)} + 0.5, 0.0, 1.0) * clamp(0.5 - edge, 0.0, 1.0) * ${f(VOLUME.edge.bright)} * (1.0 + flash));
    volumeLay(ink, vec3(0.0), clamp(edge + 0.5, 0.0, 1.0) * clamp(${f(VOLUME.edge.outer)} + 0.5 - edge, 0.0, 1.0) * ${f(VOLUME.edge.dark)});
  }

  vec2 span = volumeSpan(o, d, a, w, L, r);
  bool hit = span.x <= span.y;
  bool inside = span.x < 0.0 && span.y > 0.0;
  vec2 filled = VOLUME_MISS;
  if (tube) {
    if (abs(bw) > 1e-6) {
      float plane = (reach - fw) / bw;
      filled = bw > 0.0 ? vec2(span.x, min(span.y, plane)) : vec2(max(span.x, plane), span.y);
    } else if (fw <= reach) {
      filled = span;
    }
  } else {
    filled = volumeSphereSpan(o, d, a, r * p);
  }
  if (hit && filled.x <= filled.y) {
    float depth = max(min(filled.y, scene) - max(filled.x, 0.0), 0.0);
    volumeLay(wash, paint, (inside ? ${f(VOLUME.within)} : 1.0) * ${f(VOLUME.fill.alpha)} * (1.0 - exp(-depth / (${f(VOLUME.fill.depth)} * r))));
  }
  if (flash > 0.0 && hit) {
    float depth = max(min(span.y, scene) - max(span.x, 0.0), 0.0);
    volumeLay(wash, hot, flash * (${f(VOLUME.flash.base)} + ${f(VOLUME.flash.fog)} * (1.0 - exp(-depth / (${f(VOLUME.flash.depth)} * r)))));
  }

  if (flash <= 0.0 && p > 0.0) {
    if (tube) {
      if (abs(bw) > 1e-6) {
        float t = (reach - fw) / bw;
        if (t > 0.0 && t < scene) {
          float across = length(r0 + d * t - w * reach);
          float over = reach - clamp(reach, 0.0, L);
          float disc = sqrt(max(r * r - over * over, 0.0));
          float px = k * t;
          volumeLay(wash, paint, ${f(VOLUME.front.face)} * 3.0 * step(across, disc));
          volumeLay(ink, line, volumeLine(across - disc + px, px * ${f(VOLUME.front.width)} * 0.5, px) * ${f(VOLUME.front.line)});
        }
      }
    } else {
      float ti = max(-cw, 0.0);
      if (ti < scene) {
        float inner = (length(r0 + d * ti) - r * p) / (k * max(ti, 1e-3));
        volumeLay(ink, line, clamp(inner + ${f(VOLUME.front.width)} + 0.5, 0.0, 1.0) * clamp(0.5 - inner, 0.0, 1.0) * ${f(VOLUME.front.line)});
      }
      vec2 front = volumeSphereSpan(o, d, a, r * p);
      for (int i = 0; i < 2; i++) {
        float t = i == 0 ? front.x : front.y;
        if (front.x <= front.y && t > 0.0 && t < scene) {
          float facing = abs(dot((r0 + d * t) / max(r * p, 1e-3), d));
          volumeLay(wash, paint, ${f(VOLUME.front.face)} + ${f(VOLUME.front.rim)} * pow(1.0 - facing, 3.0));
        }
      }
    }
  }

  if (hit) {
    for (int i = 0; i < 2; i++) {
      float t = i == 0 ? span.x : span.y;
      if (t <= 0.0 || t >= scene) continue;
      vec3 at = r0 + d * t;
      float along = dot(at, w);
      vec3 q = at - w * clamp(along, 0.0, L);
      vec3 n = q / r;
      float facing = abs(dot(n, d));
      float far = (i == 1 && !inside) ? ${f(VOLUME.shell.far)} : 1.0;
      float px = k * t;
      float soft = px / max(facing, 0.2);
      float painted = tube && along <= reach ? ${f(VOLUME.cut.filled)} : 0.0;
      volumeLay(wash, paint, (inside ? ${f(VOLUME.within)} : 1.0) * (${f(VOLUME.shell.face)} + ${f(VOLUME.shell.rim)} * pow(1.0 - facing, 3.0) + painted) * far);
      float ring = r * VOLUME_PI * ${f(VOLUME.lattice.ring)};
      float s = r * (VOLUME_PI * 0.5 + asin(clamp(dot(n, w), -1.0, 1.0))) + clamp(along, 0.0, L);
      float rho = length(q - w * dot(q, w));
      float turn = VOLUME_PI * ${f(VOLUME.lattice.ring)};
      float phi = atan(dot(q, ref2), dot(q, ref1));
      float rings = volumeLine((fract(s / ring + 0.5) - 0.5) * ring, px * ${f(VOLUME.lattice.width)}, soft);
      float lines = volumeLine((fract(phi / turn + 0.5) - 0.5) * turn * rho, px * ${f(VOLUME.lattice.width)}, soft) * smoothstep(0.2 * r, 0.45 * r, rho);
      float shown = smoothstep(${f(VOLUME.lattice.fadePixels[0])}, ${f(VOLUME.lattice.fadePixels[1])}, ring / px) * smoothstep(0.08, 0.3, facing);
      volumeLay(ink, line, max(rings, lines) * shown * ${f(VOLUME.lattice.alpha)} * far * (1.0 + flash));
      if (door > 0.0) {
        volumeLay(ink, VOLUME_CHALK, volumeLine(length(o + d * t - exit) - door, px * ${f(VOLUME.door.width)} * 0.5, px) * ${f(VOLUME.door.ring)});
      }
    }
  }

  if (scene < 1e29) {
    vec3 at = r0 + d * scene;
    float along = dot(at, w);
    float cut = length(at - w * clamp(along, 0.0, L)) - r;
    float px = k * scene;
    volumeLay(ink, line, volumeLine(cut, px * ${f(VOLUME.cut.width)} * 0.5, px) * ${f(VOLUME.cut.alpha)} * (1.0 + flash));
    if (cut < 0.0) {
      bool within = tube ? along <= reach : length(at) <= r * p;
      volumeLay(wash, flash > 0.0 ? hot : paint, (inside ? ${f(VOLUME.within)} : 1.0) * (${f(VOLUME.cut.inside)} + (within ? ${f(VOLUME.cut.filled)} : 0.0)) + flash * 0.5);
    }
  }
  return vec4(ink.rgb + ink.a * wash.rgb, 1.0 - ink.a * wash.a);
}
`;

export const SPRITE_FRAGMENT = HEADER + DISPLAY + /* glsl */ `
uniform sampler2DArray u_fx;
uniform sampler2DArray u_screens;
in vec2 v_local;
flat in vec4 v_color;
flat in vec4 v_uv;
flat in vec4 v_params;
flat in float v_blended;
flat in float v_lit;
flat in vec3 v_from;
flat in vec3 v_to;
flat in vec3 v_shape;
in vec4 v_world;
flat in float v_fade;
flat in vec3 v_forward;
// The scene's depth under a volume or a depth-faded sprite (renderer.ts drawSprites resolves it first).
uniform highp sampler2D u_depth;
layout(location = 0) out vec4 o_color;
// No limb of its own; a blended sprite covers the surface's by its alpha (shaders.ts o_edge). Its bloom's measure,
// premultiplied as its colour; an unlit added one's light stays under the display's white (its shoulder), so it
// carries none, as WebGPU's added light carries no glare into its bloom (forward.ts UNLIT_SHOULDER).
layout(location = 1) out vec4 o_edge;

const float UNLIT_KNEE = ${f(UNLIT_SHOULDER.knee)};
const float UNLIT_TOP = ${f(UNLIT_SHOULDER.top)};
/** forward.ts unlitShoulder: added light (display terms), its brightest channel as shown eased past the knee, hue kept. */
vec3 unlitShoulder(vec3 color) {
  float peak = max(color.r, max(color.g, color.b)) * TONE_GAIN;
  if (peak <= UNLIT_KNEE) return color;
  float room = UNLIT_TOP - UNLIT_KNEE;
  return color * ((UNLIT_KNEE + room * (1.0 - exp((UNLIT_KNEE - peak) / room))) / peak);
}

/** forward.ts particleShapeModule: a streak tapered from its head (+y), and a chip, a lopsided crisp diamond. */
float streakCover(vec2 local) {
  float along = local.y * 0.5 + 0.5;
  float width = mix(0.25, 1.0, along);
  return max(1.0 - (local.x * local.x) / (width * width), 0.0) * pow(along, 0.8) * (1.0 - smoothstep(0.82, 1.0, local.y));
}
float chipCover(vec2 local) {
  float d = max(abs(local.x) + abs(local.y) * 0.6, abs(local.y) * 1.15);
  return 1.0 - smoothstep(0.8, 0.95, d);
}
${VOLUME_GLSL}
void main() {
  int shape = int(v_params.y);
  float soft = max(v_params.w, 1e-3);
  float r = length(v_local);
  float coverage = 1.0;
  vec4 color = v_color;
  vec2 uv = mix(v_uv.xy, v_uv.zw, v_local * vec2(0.5, -0.5) + 0.5);
  vec4 texel = texture(u_fx, vec3(uv, v_params.x));
  vec4 screenTexel = texture(u_screens, vec3(uv, v_params.x));
  if (shape == ${SPRITE_SHAPES.volume}) {
    // forward.ts: the view ray through this pixel, and how far along it the scene stands (the sky: none).
    vec3 p = v_world.xyz / v_world.w;
    vec3 d = normalize(p - eye.xyz);
    float depth = texelFetch(u_depth, ivec2(gl_FragCoord.xy), 0).r;
    float scene = 1e30;
    if (depth > 0.0) {
      vec4 clip = viewProj * vec4(p, 1.0);
      vec4 at = invViewProj * vec4(clip.xy / clip.w, depth, 1.0);
      scene = dot(at.xyz / at.w - eye.xyz, d);
    }
    vec4 shaded = volumeShade(eye.xyz, d, scene, v_from, v_to, v_shape.x, v_shape.y, v_shape.z, v_uv.x, v_color.rgb, v_uv.yzw, v_params.z);
    float cover = clamp(shaded.a * v_color.a, 0.0, 1.0);
    if (cover <= 0.0) discard;
    vec3 shown = shaded.rgb / max(shaded.a, 1e-4) / max(sunColor.w, 1e-4);
    o_color = vec4(display(shown) * cover, cover);
    o_edge = vec4(bloomOf(shown) * cover, cover);
    return;
  }
  if (shape == 0) color *= texel;
  else if (shape == 8) color *= screenTexel;
  else if (shape == 1) coverage = 1.0 - smoothstep(1.0 - soft, 1.0, r);
  else if (shape == 2) coverage = (1.0 - smoothstep(1.0 - soft * 0.5, 1.0, r)) * smoothstep(v_params.z - soft * 0.5, v_params.z, r);
  else if (shape == ${SPRITE_SHAPES.drape}) {
    color *= texel;
    coverage = max(abs(v_local.x), abs(v_local.y)) <= 1.0 ? 1.0 : 0.0;
  }
  else if (shape == 3) {
    float angle = abs(atan(v_local.x, v_local.y));
    coverage = (1.0 - smoothstep(1.0 - soft, 1.0, r)) * (1.0 - smoothstep(v_params.z - soft * 0.3, v_params.z, angle));
  } else if (shape == 5) {
    float t = v_local.y * 0.5 + 0.5;
    float across = abs(v_local.x) / mix(1.0, max(v_params.z, 0.01), t);
    coverage = (1.0 - smoothstep(1.0 - soft, 1.0, across)) * (1.0 - t) * (1.0 - t) * smoothstep(0.0, max(v_uv.x, 0.06), t);
  } else if (shape == 6) coverage = streakCover(v_local);
  else if (shape == 7) coverage = chipCover(v_local);
  else coverage = 1.0 - smoothstep(1.0 - soft, 1.0, max(abs(v_local.x), abs(v_local.y)));
  // Soft against the scene behind it (forward.ts depthFade): its cover fades out as the surface there comes within
  // that many metres of it, measured along the view.
  if (v_fade > 0.0) {
    float depth = texelFetch(u_depth, ivec2(gl_FragCoord.xy), 0).r;
    if (depth > 0.0) {
      vec3 p = v_world.xyz;
      vec4 clip = viewProj * vec4(p, 1.0);
      vec4 at = invViewProj * vec4(clip.xy / clip.w, depth, 1.0);
      coverage *= clamp(dot(at.xyz / at.w - p, v_forward) / v_fade, 0.0, 1.0);
    }
  }
  float a = clamp(color.a * coverage, 0.0, 1.0);
  if (a <= 0.0) discard;
  // Premultiplied for both blends: an added sprite leaves the alpha alone and screens over the frame (renderer.ts
  // drawSprites). Unlit, its colour is display light (forward.ts unlitModule), and an added one's eases under the shoulder.
  vec3 light = color.rgb;
  if (v_lit < 0.5) light = (v_blended > 0.5 ? light : unlitShoulder(light)) / max(sunColor.w, 1e-4);
  o_color = vec4(display(light) * a, a * v_blended);
  o_edge = vec4(bloomOf(light) * a, o_color.a);
}
`;
