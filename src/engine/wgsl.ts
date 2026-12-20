// WGSL shared by the passes: the view and scene layouts, cluster fetch, the rasters' indices and the small helpers.
import { PAINT_FAMILIES } from "../shared/look";
import { DETAIL_RANGE } from "./pack-format";
import { AIR_BOXES } from "./light-field";
import { wgsl } from "./shader";
import { SUN_CASCADES } from "./shadows";

/**
 * The visibility buffer's word for a body of the sky (a planet or a moon, sky.ts): it has the body's depth, so what
 * stands behind it is hidden, and the sky pass draws it. Never a cluster's word ((ref << 7) | triangle, refs below 2^19).
 */
export const BODY_PIXEL = 0xffffffff;

/** Depth/G-buffer from another native scene: not a ref in this pass's visibility table (window-view.ts). */
export const COMPOSITED_PIXEL = 0xfffffffe;

export const viewModule = wgsl("view", /* wgsl */ `
struct View {
  viewProj: mat4x4f,              // jittered: what the rasterizer draws with
  invViewProj: mat4x4f,           // of the jittered matrix
  viewProjNoJitter: mat4x4f,
  prevViewProjNoJitter: mat4x4f,
  view: mat4x4f,                  // world → view space
  eye: vec4f,                     // xyz; w = 1 perspective, 0 orthographic
  forward: vec4f,                 // xyz orthographic direction; w orthographic camera's finite far plane
  planes: array<vec4f, 6>,
  size: vec4f,                    // width, height, 1 / width, 1 / height
  jitter: vec4f,                  // xy: this frame's jitter in pixels; zw: the output (display) size
  projection: vec4f,              // x: proj[0][0], y: proj[1][1], z: near, w: frame index
  // prevViewProjNoJitter after the sky's turn since that frame (a menu's sweep, a cabin's ship turning): where the
  // sky's directions and its bodies' points stood then
  prevSkyViewProjNoJitter: mat4x4f,
}
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var shadingMask: texture_2d<u32>;

// A 1×1 all-visible mask outside cabin windows. Window tiles include a guard for screen-space filters.
fn shadingVisible(pixel: vec2u) -> bool {
  if (all(textureDimensions(shadingMask) == vec2u(1u))) { return true; }
  return textureLoad(shadingMask, vec2i(min(pixel / 8u, textureDimensions(shadingMask) - 1u)), 0).r != 0u;
}

/** A camera depth in metres: reversed infinite perspective, or reversed finite orthographic. */
fn linearDepth(depth: f32) -> f32 {
  if (view.eye.w != 0.0) { return view.projection.z / depth; }
  return mix(view.forward.w, view.projection.z, depth);
}

fn halfPixel(texel: vec2u) -> vec2i {
  let turn = (u32(view.projection.w) + (texel.x & 1u) + 2u * (texel.y & 1u)) & 3u;
  return min(vec2i(texel) * 2 + vec2i(i32(turn & 1u), i32(turn >> 1u)), vec2i(view.size.xy) - 1);
}
`);

export const sceneModule = wgsl("scene", /* wgsl */ `
struct Cluster { sphere: vec4f, cone: u32, vertexStart: u32, triangleStart: u32, counts: u32 }
// params.x: bit 0 skinned, bit 1 lit by the bake (baked.ts); a baked instance's params.y is its placement and params.z
// the share of its light still the live path's as its bake eases in (unorm16, world.ts setBaked). paint: an albedo
// multiply over every paint (rgb); glow: light added over the surface in display terms (rgb; the material pass divides
// it by the look's exposure): the weapon's shimmer, a mined rock's light. paint.w: its cover, the share of the cover
// dither's thresholds it is drawn on (world.ts Instance.cover). marks.x: its mesh's decals' header (decal-table.ts;
// 0xffffffff none); marks.y: one-based resident standing sun field (0 none); marks.z: standing receiver (no live maps:
// a standing structure, or what stands outside a station's windows, world.ts InstanceOptions.outside); marks.w: its
// outline word (outline.ts; 0 none).
struct Instance {
  world: mat4x4f, prevWorld: mat4x4f, tint: vec4f, params: vec4u, tint2: vec4f, tint3: vec4f, paint: vec4f, glow: vec4f, marks: vec4u,
}
@group(1) @binding(0) var<storage, read> positions: array<f32>;
// The world's cluster records, vertex references and triangles share a word buffer. Its first three words locate
// those sections; the fourth locates the packed figure-tile table (two u16 entries per word), without another binding.
@group(1) @binding(1) var<storage, read> geometry: array<u32>;
@group(1) @binding(4) var<storage, read> instances: array<Instance>;

fn vertexPosition(v: u32) -> vec3f { return vec3f(positions[v * 3u], positions[v * 3u + 1u], positions[v * 3u + 2u]); }

fn clusterAt(index: u32) -> Cluster {
  let at = geometry[0] + index * 8u;
  return Cluster(
    bitcast<vec4f>(vec4u(geometry[at], geometry[at + 1u], geometry[at + 2u], geometry[at + 3u])),
    geometry[at + 4u], geometry[at + 5u], geometry[at + 6u], geometry[at + 7u],
  );
}
fn clusterVertex(index: u32) -> u32 { return geometry[geometry[1] + index]; }
fn clusterTriangle(index: u32) -> u32 { return geometry[geometry[2] + index]; }

/** Where an instance reads vertex \`v\`: a skinned instance (params.x bit 0) reads its posed copy, this frame's
 *  (params.y) or last frame's (params.w), at the vertex's place in its mesh (params.z is the mesh's first vertex). */
fn instanceVertex(instance: Instance, v: u32, previous: bool) -> u32 {
  if ((instance.params.x & 1u) == 0u) { return v; }
  return select(instance.params.y, instance.params.w, previous) + (v - instance.params.z);
}

/** An instance's cover (world.ts Instance.cover): the dither thresholds it is drawn on, [0, cover). */
fn coverOf(instance: Instance) -> f32 { return instance.paint.w; }

fn ditherThreshold(pixel: vec2f) -> f32 {
  var bayer = array<f32, 16>(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  let p = vec2u(pixel) & vec2u(3u);
  return (bayer[p.y * 4u + p.x] + 0.5) / 16.0;
}

/** Whether \`cover\` holds every threshold: drawn whole, through rasters with no fragment that discards (cull.ts). */
fn wholeCover(cover: f32) -> bool { return cover >= 1.0; }

/** Whether \`cover\` keeps the fragment at \`pixel\`: always at whole cover. */
fn covered(cover: f32, pixel: vec2f) -> bool {
  return wholeCover(cover) || ditherThreshold(pixel) < cover;
}

/** The three pool vertices of triangle \`tri\` of cluster \`c\`. */
fn triangleVertices(c: Cluster, tri: u32) -> vec3u {
  let packed = clusterTriangle(c.triangleStart + tri);
  return vec3u(
    clusterVertex(c.vertexStart + (packed & 0xffu)),
    clusterVertex(c.vertexStart + ((packed >> 8u) & 0xffu)),
    clusterVertex(c.vertexStart + ((packed >> 16u) & 0xffu)),
  );
}
`);

/**
 * One word per triangle carries its ref (high bits) and triangle (7 bits): the exact visibility ID. Non-indexed
 * draws reconstruct the corner from vertex_index, independent of draw ordering and provoking vertex.
 * Reads the consumer's `refs` and `triangleIds`.
 */
export const rasterModule = wgsl("raster", /* wgsl */ `
struct RasterVertex { refIndex: u32, entry: vec4u, vertex: u32, id: u32 }
fn rasterVertex(index: u32) -> RasterVertex {
  let id = triangleIds[index / 3u];
  let refIndex = id >> 7u;
  let triangle = id & 127u;
  let entry = refs[refIndex];
  let c = clusterAt(entry.y);
  let corners = clusterTriangle(c.triangleStart + triangle);
  let local = (corners >> ((index % 3u) * 8u)) & 0xffu;
  return RasterVertex(refIndex, entry, clusterVertex(c.vertexStart + local), id);
}
`, [sceneModule]);

/** The culls' side of the triangle IDs: one invocation writes its allocated cluster, without optional GPU features. */
export const rasterWriteModule = wgsl("raster write", /* wgsl */ `
const NO_ROOM = 0xffffffffu;

/** Writes a cluster's triangles at its allocated first triangle (NO_ROOM: none). */
fn writeTriangles(refIndex: u32, cluster: u32, at: u32) {
  if (at == NO_ROOM) { return; }
  let base = refIndex << 7u;
  let c = clusterAt(cluster);
  for (var t = 0u; t < (c.counts >> 8u); t++) {
    indices[at + t] = base | t;
  }
}
`, [sceneModule]);

export const surfaceModule = wgsl("surface", /* wgsl */ `
// params: family, recipe (paint.ts; NO_RECIPE none), tint, light; shade: the paint's range lo and hi, its ramp's class
// (−1 none), 0 (world.ts GpuWorld.material).
struct Material { color: vec4f, params: vec4u, shade: vec4f }
@group(1) @binding(5) var<storage, read> normals: array<u32>;
// Each static vertex's UV (two f32), paint gain (an RGBA8 × 128) and detail coordinates (two unorm16 of DETAIL_RANGE
// tiles): world.ts surfaces.
@group(1) @binding(6) var<storage, read> surfaces: array<vec4u>;
@group(1) @binding(7) var<storage, read> materials: array<Material>;

${PAINT_FAMILIES.map((family, i) => `const FAMILY_${family.toUpperCase()} = ${i}u;`).join("\n")}
const NO_RECIPE = 0xffffffffu;
fn vertexUv(v: u32) -> vec2f { return bitcast<vec2f>(surfaces[v].xy); }
/** The gain the generator painted on the vertex's albedo (build/core/types.ts MeshDataBase.paints; 1 unpainted). */
fn vertexPaint(v: u32) -> vec3f { return unpack4x8unorm(surfaces[v].z).rgb * ${255 / 128}; }
/**
 * The vertex's spare paint byte about its neutral 128: above it a bevel crest's share (build/core/edges.ts, 128 + 127 ×
 * edge) or a rock's dust, below it a figure's hollow (build/bake/hollow.ts, 128 − 127 × hollow), negative.
 */
fn vertexEdge(v: u32) -> f32 { return (unpack4x8unorm(surfaces[v].z).a * 255.0 - 128.0) / 127.0; }
/** The vertex's place in the \`hull\` recipe's plates, in tiles (build/core/types.ts MeshDataBase.detail; 0 without). */
fn vertexDetail(v: u32) -> vec2f { return unpack2x16unorm(surfaces[v].w) * ${DETAIL_RANGE}.0; }

fn octDecode(packed: u32) -> vec3f {
  let e = unpack2x16snorm(packed);
  var n = vec3f(e, 1.0 - abs(e.x) - abs(e.y));
  let t = max(-n.z, 0.0);
  n.x += select(t, -t, n.x >= 0.0);
  n.y += select(t, -t, n.y >= 0.0);
  return normalize(n);
}
`, [sceneModule]);

export const colorModule = wgsl("color", /* wgsl */ `
/** Rec. 709 luminance weights, abstract so f16 code can \`dot(c, LUMINANCE)\` too. */
const LUMINANCE = vec3(0.2126, 0.7152, 0.0722);
fn luminance(c: vec3f) -> f32 { return dot(c, LUMINANCE); }
`);

/**
 * The bits of `Light.passes.x`: the passes whose output other passes read, set when they ran this frame (quality.ts);
 * `indirect` the half-resolution probe gather beside the occlusion (indirect.ts); `history` the temporal pass's image of
 * the frame before, this view's (open water's reflection reads it: lighting.ts `waterReflection`).
 */
export const PASS_BITS = { gtao: 1, localLights: 4, movingShadows: 8, sky: 16, lampShadows: 32, figureShadows: 64, indirect: 128, history: 256 } as const;

/** Shared by the passes that shade: the light uniform (each declares its own `light` binding). The sky is sky.ts's. */
export const lightModule = wgsl("light", /* wgsl */ `
struct Light {
  sunDir: vec4f,       // toward the sun; w = tan of the sun's angular radius
  sunColor: vec4f,     // rgb × intensity; w = the sky's bodies' sun per the surfaces' (look.ts bodyKey / key)
  params: vec4f,       // exposure, time, debug view; w = 1 where figures take their staging lights (shared/figure-light.ts)
  accent: vec4f,       // the room's accent, linear; w = how much of the sky's light fills surfaces outside the probes
  shadow: vec4f,       // static texel (m), dynamic texel (m), static depth range (m), dynamic depth range (m)
  staticShadow: mat4x4f,
  dynamicShadow: mat4x4f,
  // x: the passes this frame ran (PASS_* bits: what reads their output skips it when they did not);
  // y: the moving casters' map filter, 1 contact-hardening (PCSS), 0 a fixed small PCF;
  // z: the orbital shading ingredients (space-light.ts SPACE_LIGHT_BITS); w: 1 under temporal antialiasing
  passes: vec4u,
  field: vec4f,        // the light field (light-field.ts): its origin's x and z, cells a metre, 1 with a field
  air: vec4f,          // x: how many rooms' airBoxes the field holds (0: clear); yzw: open ground's bounce (lighting.ts groundBounce)
  // x: binary static-map availability; yz: compact AO and indirect (reflection follows) array layers; w unused.
  staticStrength: vec4f,
  // The sun's wider cascades (shadows.ts SUN_CASCADES): x 1 when drawn this frame; y, z each layer's texel (m).
  cascade: vec4f,
  cascadeShadow: array<mat4x4f, ${SUN_CASCADES.layers}>,
  // The rooms that hold air (light-field.ts AirBox), three each: its box's least corner (xyz) and its density a metre,
  // its greatest corner, its scattering albedo (rgb).
  airBoxes: array<vec4f, ${AIR_BOXES * 3}>,
}
const PI = 3.14159265;
const PASS_AO = ${PASS_BITS.gtao}u;
const PASS_LAMPS = ${PASS_BITS.localLights}u;
const PASS_MOVING_SHADOWS = ${PASS_BITS.movingShadows}u;
const PASS_SKY = ${PASS_BITS.sky}u;
const PASS_LAMP_SHADOWS = ${PASS_BITS.lampShadows}u;
const PASS_FIGURE_SHADOWS = ${PASS_BITS.figureShadows}u;
const PASS_INDIRECT = ${PASS_BITS.indirect}u;
fn passRan(bit: u32) -> bool { return (light.passes.x & bit) != 0u; }
`);

export const noiseModule = wgsl("noise", /* wgsl */ `
/** Interleaved gradient noise (Jimenez), advanced per frame for the temporal pass to integrate. */
fn noise(pixel: vec2f, frame: f32) -> f32 {
  let p = pixel + 5.588238 * (frame % 64.0);
  return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715))));
}
`);

/**
 * The camera's depth slices, exponential in distance from the eye out to LIGHT_CLUSTER_FAR: the local lights' clusters
 * are cut along them (light-clusters.ts).
 */
const LIGHT_CLUSTER_NEAR = 0.3;
const LIGHT_CLUSTER_FAR = 64;

/** Where a distance from the eye falls in the cluster slices (0–1), and back; shared by the passes that write and read the grid. */
export const lightClusterSliceModule = wgsl("light cluster slices", /* wgsl */ `
const LIGHT_CLUSTER_NEAR = ${LIGHT_CLUSTER_NEAR};
const LIGHT_CLUSTER_FAR = ${LIGHT_CLUSTER_FAR}.0;
fn lightClusterSlice(distance: f32) -> f32 {
  return log(max(distance, LIGHT_CLUSTER_NEAR) / LIGHT_CLUSTER_NEAR) / log(LIGHT_CLUSTER_FAR / LIGHT_CLUSTER_NEAR);
}
fn lightClusterDistance(slice: f32) -> f32 { return LIGHT_CLUSTER_NEAR * pow(LIGHT_CLUSTER_FAR / LIGHT_CLUSTER_NEAR, slice); }
`);

