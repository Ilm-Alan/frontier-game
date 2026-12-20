// The material pass: the visibility buffer resolved into the G-buffer (albedo and emission, normal and roughness,
// the finish (metalness or coat) and cavity, motion, and where a baked surface reads the bake: baked.ts `bakedTexels`).
import { bakedTexelsModule } from "./baked";
import { spaceLightModule, spaceOcclusionModule } from "./space-light";
import { coatModule } from "./coat";
import { lightFieldModule } from "./light-field";
import { decalLoadersWgsl, decalModule } from "./decal";
import { NO_DECALS } from "./decal-table";
import { paintSampleModule, recipeTexelWgsl, tileTexelsWgsl } from "./paint";
import { recipeOf, recipeReads, RECIPE_READS, RECIPE_REFS } from "../shared/recipes";
import { wgsl } from "./shader";
import { OUTLINE_TIERS, OUTLINE_WGSL } from "./outline";
import { waterModule } from "./water";
import { INSTANCE_SEAMLESS, OCCLUSION_ROW, OCCLUSION_RUNS, TINT } from "./world";
import { DECAL_CELL_SLOTS, DECAL_EMPTY } from "../shared/decal-grid";
import { BODY_PIXEL, colorModule, lightModule, noiseModule, surfaceModule, viewModule } from "./wgsl";
import { entry } from "./view";

/**
 * The visor as glass (a goldfish bowl at any light): its tint darkens toward the top as deep glass
 * does (`top`, the share of the tint there), roughness `roughness`; a Fresnel rim (`rim` at the silhouette, falling
 * off as 1 − N·V to `rimPower`) and a painted comic highlight, two curved strokes fixed to the view's upper left, give
 * off light in display terms (divided by the look's exposure), so they read in a bright room and a dark one alike;
 * and `glow`, a share of the glass's own colour given off the same way, keeps the shade from crushing it to black (as
 * scene light it outshone the lit glass at a room's exposure and flattened the visor to one bright disc).
 * Each stroke: radius from the view-space normal's centre, its angles (radians, 0 = right, π/2 = up) and width.
 */
const VISOR = {
  roughness: 0.08, top: 0.15, rim: 0.35, rimPower: 3, highlight: 1.1, glow: 0.12,
  strokes: [{ radius: 0.36, from: 1.95, to: 2.75, width: 0.06 }, { radius: 0.25, from: 2.1, to: 2.5, width: 0.045 }],
} as const;
const visorStrokes = VISOR.strokes.map(s => `visorStroke(polar, ${s.radius}, ${s.from}, ${s.to}, ${s.width})`).join(" + ");
/**
 * A pet's eye (build/pets): glossy and dark, its `color` the iris round a black pupil (`pupil` of the
 * iris's radius), laid out by the eye's UVs (its own disc facing out of the head, the iris's edge at radius 1, so it
 * turns with the head), the iris darker near the pupil (`irisInner`) and toward its top (`irisTop`, the brow's shade),
 * warmer at its lower outer arc (`irisWarm`), ringed darker at its rim (`ring`), the eye beyond it darker still (`outside`);
 * and two round catch-lights fixed to the view, a big disc to the upper left and a small dot to the lower right (each a centre and radius in the
 * view-space normal's xy), given off in display terms as the visor's strokes are.
 */
export const PET_EYE = {
  roughness: 0.06, pupil: 0.62, irisTop: 0.45, ring: 0.55, outside: 0.12, rim: 0.22, rimPower: 3, glow: 0.1, highlight: 1.25,
  irisInner: 0.48, irisWarm: [1.5, 0.94, 0.55],
  disc: { at: [-0.3, 0.33], radius: 0.2 }, dot: { at: [0.26, -0.2], radius: 0.075 },
} as const;
/**
 * A pet's fur (build/pets): soft plush, painted smooth, so no recipe. Its value rises from the dark foot
 * of its form to the light top (its UVs' v, 0 … 1: skin.ts), `value` its gain on the paint's colour at each end (the
 * span of the cloth finish's run the coats were painted to), at `roughness`. The lighting pass lights it as plush
 * scatters light: the sun wraps `wrap` past its terminator (a Lambert of (N·L + wrap) / (1 + wrap)), and the painted
 * terminator (lighting.ts TERMINATOR) takes only `terminator` of its gain there: the wrap spreads that warm band wide
 * over a big soft form, and in full it reads as a peach cast across a white coat. Where the pet stands in the sun (it
 * reaches a point `past` m toward the sun, past the pet's own form, its head included, so the head's shadow on its
 * flank is lit through as well), `through` of it comes on through the pet's own shade, most on the side toward the sun
 * ((1 + N·L) / 2), in `tint`'s warm hue (unit luminance); and its shade takes the light about it at that light's own
 * value but `warmth` of the way to `tint`, `lift` brighter, with `open` of its occlusion lifted. A white or cream coat
 * stays creamy white in the shade, never the room's cool grey nor peach.
 */
export const PET_FUR = {
  value: [0.6, 0.97], roughness: 0.85, wrap: 0.4, terminator: 0.3, through: 0.4, past: 0.6, warmth: 0.8, tint: [1.12, 1.0, 0.84], lift: 1.3, open: 0.6,
} as const;

export const materialModule = wgsl("material", /* wgsl */ `
const VISOR_ROUGHNESS = ${VISOR.roughness};
const VISOR_TOP = ${VISOR.top};
const VISOR_RIM = ${VISOR.rim};
const VISOR_RIM_POWER = ${VISOR.rimPower}.0;
const VISOR_HIGHLIGHT = ${VISOR.highlight};
const VISOR_GLOW = ${VISOR.glow};
/** One highlight stroke on the visor: an arc band of the view-space normal's (radius, angle), soft at its ends and edges. */
fn visorStroke(polar: vec2f, radius: f32, start: f32, end: f32, width: f32) -> f32 {
  let edge = 1.0 - smoothstep(width * 0.35, width * 0.5, abs(polar.x - radius));
  let ends = smoothstep(start, start + 0.12, polar.y) * (1.0 - smoothstep(end - 0.12, end, polar.y));
  return edge * ends;
}
const PET_EYE_ROUGHNESS = ${PET_EYE.roughness};
const PET_EYE_PUPIL = ${PET_EYE.pupil};
const PET_EYE_IRIS_TOP = ${PET_EYE.irisTop};
const PET_EYE_IRIS_INNER = ${PET_EYE.irisInner};
const PET_EYE_IRIS_WARM = vec3f(${PET_EYE.irisWarm.join(", ")});
const PET_EYE_RING = ${PET_EYE.ring};
const PET_EYE_OUTSIDE = ${PET_EYE.outside};
const PET_EYE_RIM = ${PET_EYE.rim};
const PET_EYE_RIM_POWER = ${PET_EYE.rimPower}.0;
const PET_EYE_GLOW = ${PET_EYE.glow};
const PET_EYE_HIGHLIGHT = ${PET_EYE.highlight};
const PET_EYE_DISC = vec3f(${PET_EYE.disc.at.join(", ")}, ${PET_EYE.disc.radius});
const PET_EYE_DOT = vec3f(${PET_EYE.dot.at.join(", ")}, ${PET_EYE.dot.radius});
const PET_FUR_VALUE = vec2f(${PET_FUR.value.join(", ")});
const PET_FUR_ROUGHNESS = ${PET_FUR.roughness};

// The cluster refs: a pixel's word is (ref << 7) | triangle (visibility.ts).
@group(2) @binding(0) var<storage, read> refs: array<vec4u>;
@group(2) @binding(1) var visTex: texture_2d<u32>;
@group(2) @binding(2) var depthTex: texture_depth_2d;
@group(2) @binding(3) var aniso: sampler;
@group(2) @binding(4) var<uniform> light: Light;
@group(2) @binding(5) var gbuffer: texture_storage_2d_array<rgba32uint, write>;
@group(2) @binding(9) var lightField: texture_2d_array<f32>;
// The bake's chart table (baked.ts), and the G-buffer's light target: a baked surface's light and sun texels.
@group(2) @binding(10) var<storage, read> bakedTable: array<u32>;
// The packs' baked occlusion (world.ts \`GpuWorld.occlusion\`): its words, and the runs of static vertices they cover.
struct OcclusionRuns { count: vec4u, runs: array<vec4u, ${OCCLUSION_RUNS}> }
@group(2) @binding(12) var occlusionWords: texture_2d<u32>;
@group(2) @binding(13) var<uniform> occlusionRuns: OcclusionRuns;
// The paint recipes (src/shared/recipes.ts encodeRecipes): a row each, the palette's ramps last.
@group(2) @binding(14) var recipeTex: texture_2d<f32>;
${recipeTexelWgsl("recipeTex")}
// The decals (decal-table.ts): their texels and headers, the grids' cells, and the effect array image decals read.
@group(2) @binding(15) var decalTex: texture_2d<f32>;
@group(2) @binding(16) var decalGridTex: texture_2d<u32>;
@group(2) @binding(17) var fxTex: texture_2d_array<f32>;
${decalLoadersWgsl("decalTex", "decalGridTex")}
const NO_DECALS = ${NO_DECALS}u;
/** The outline group of what a pixel shows (outline.ts): its instance's, 0 for the sky, a body of it or a piece with none. */
fn outlineGroup(q: vec2i) -> u32 {
  if (any(q < vec2i(0)) || any(q >= vec2i(view.size.xy)) || textureLoad(depthTex, q, 0) == 0.0) { return 0u; }
  let vis = textureLoad(visTex, q, 0).r;
  if (vis == ${BODY_PIXEL}u) { return 0u; }
  return instances[refs[vis >> 7u].x].marks.w >> 2u;
}
${OUTLINE_WGSL}
// What each recipe row paints from beyond position, normal and paint gain (src/shared/recipes.ts RECIPE_READS): its
// pixels load only those (a field or tile reads no UVs whatever its recipe).
${Object.entries(RECIPE_READS).map(([name, bit]) => `const READS_${name.toUpperCase()} = ${bit}u;`).join("\n")}
var<private> RECIPE_READS_OF: array<u32, ${RECIPE_REFS.length}> = array<u32, ${RECIPE_REFS.length}>(${RECIPE_REFS.map(ref => `${recipeReads(recipeOf(ref))}u`).join(", ")});
// The paint's tiles (paint-tiles.ts): colour and cavity; bend, roughness and metalness.
@group(2) @binding(18) var tileA: texture_2d_array<f32>;
@group(2) @binding(19) var tileB: texture_2d_array<f32>;
${tileTexelsWgsl("tileA", "tileB", "aniso")}

struct PaintBasis { u: vec3f, v: vec3f, det: f32 }
/** Solve the triangle's UV directions once for both its frame and metres-per-UV span. */
fn paintBasis(e1: vec3f, e2: vec3f, t0: vec2f, t1: vec2f, t2: vec2f) -> PaintBasis {
  let d1 = t1 - t0; let d2 = t2 - t0;
  let det = d1.x * d2.y - d2.x * d1.y;
  return PaintBasis((e1 * d2.y - e2 * d1.y) / det, (e2 * d1.x - e1 * d2.x) / det, det);
}

/**
 * The paint's frame at a triangle (paint.ts PaintIn): field faces lie on the wall's plane (u level, v up) or, facing
 * up or down, on the floor's; tiles on the floor; the rest along their UVs' u, the bitangent toward increasing v.
 * Columns: u's direction, v's, the normal. (The detail coordinates' frame is the same, at the detail coordinates.)
 */
fn paintFrame(family: u32, n: vec3f, basis: PaintBasis) -> mat3x3f {
  if (family == FAMILY_TILE || (family == FAMILY_FIELD && abs(n.y) >= 0.7)) { return mat3x3f(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), n); }
  if (family == FAMILY_FIELD) { return mat3x3f(normalize(cross(vec3f(0.0, 1.0, 0.0), n)), vec3f(0.0, 1.0, 0.0), n); }
  let solved = abs(basis.det) > 1e-12;
  var t = select(vec3f(1.0, 0.0, 0.0), basis.u, solved);
  t -= n * dot(n, t);
  if (dot(t, t) < 1e-12) { t = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(n.x) > 0.9); t -= n * dot(n, t); }
  t = normalize(t);
  let b = cross(n, t);
  let handed = select(1.0, -1.0, solved && dot(b, basis.v) < 0.0);
  return mat3x3f(t, b * handed, n);
}
/** The rest metres a unit of the triangle's UVs' u and v spans (1 on a field or tile, whose coordinates are metres). */
fn paintSpan(family: u32, basis: PaintBasis) -> vec2f {
  if (family == FAMILY_FIELD || family == FAMILY_TILE || abs(basis.det) <= 1e-12) { return vec2f(1.0); }
  return vec2f(length(basis.u), length(basis.v));
}
/** Where a field or tile reads its paint at rest-space point \`p\` in \`frame\` (paintFrame). */
fn paintPlane(family: u32, frame: mat3x3f, p: vec3f) -> vec2f {
  if (family == FAMILY_FIELD && frame[1].y == 1.0) { return vec2f(dot(p, frame[0]), p.y); }
  return p.xz;
}

/** The vertex's baked occlusion (build/bake/occlusion.ts occlusionWord), 0 where its pack carries none. */
fn vertexOcclusion(v: u32) -> u32 {
  // The runs lie in vertex order (world.ts writeOcclusionRuns): the last run starting at or before v.
  var lo = 0u;
  var hi = occlusionRuns.count.x;
  while (lo < hi) {
    let mid = (lo + hi) / 2u;
    if (occlusionRuns.runs[mid].x <= v) { lo = mid + 1u; } else { hi = mid; }
  }
  if (lo == 0u) { return 0u; }
  let run = occlusionRuns.runs[lo - 1u];
  if (v - run.x >= run.y) { return 0u; }
  let word = run.z + v - run.x;
  return textureLoad(occlusionWords, vec2u(word % ${OCCLUSION_ROW}u, word / ${OCCLUSION_ROW}u), 0).r;
}

fn pixelRay(pixel: vec2f) -> vec3f {
  if (view.eye.w == 0.0) { return view.forward.xyz; }
  let ndc = vec2f(pixel.x * view.size.z * 2.0 - 1.0, 1.0 - pixel.y * view.size.w * 2.0);
  let p = view.invViewProj * vec4f(ndc, 1.0, 1.0);
  return p.xyz / p.w - view.eye.xyz;
}

fn pixelOrigin(pixel: vec2f) -> vec3f {
  if (view.eye.w != 0.0) { return view.eye.xyz; }
  let ndc = vec2f(pixel.x * view.size.z * 2.0 - 1.0, 1.0 - pixel.y * view.size.w * 2.0);
  let p = view.invViewProj * vec4f(ndc, 1.0, 1.0);
  return p.xyz / p.w;
}

struct Hit { bary: vec3f, position: vec3f }
struct RayTerms { pv: vec3f, inv: f32 }
struct OriginTerms { tv: vec3f, qv: vec3f, depth: f32 }
struct TriangleHits { center: Hit, x: Hit, y: Hit }

fn rayTerms(d: vec3f, e1: vec3f, e2: vec3f) -> RayTerms {
  let pv = cross(d, e2);
  return RayTerms(pv, 1.0 / dot(e1, pv));
}
fn originTerms(o: vec3f, v0: vec3f, e1: vec3f, e2: vec3f) -> OriginTerms {
  let tv = o - v0;
  let qv = cross(tv, e1);
  return OriginTerms(tv, qv, dot(e2, qv));
}
/** The same unclamped ray-plane solve for every ray; only footprints need the reconstructed hit position. */
fn intersect(o: vec3f, d: vec3f, ray: RayTerms, origin: OriginTerms, position: bool) -> Hit {
  let u = dot(origin.tv, ray.pv) * ray.inv;
  let v = dot(d, origin.qv) * ray.inv;
  var p = vec3f(0.0);
  if (position) { let t = origin.depth * ray.inv; p = o + d * t; }
  return Hit(vec3f(1.0 - u - v, u, v), p);
}
/**
 * Finite neighbour rays on this triangle: perspective shares the origin terms, orthographic the ray terms. The
 * neighbours stand a display pixel away, not an internal one: the temporal pass rebuilds the display's pixels from
 * jittered samples, so the paint, the decals and the water are filtered to what it can show. Filtered to the internal
 * pixel, a world drawn at half the display's pixels a side lost every feature under two display pixels across.
 */
fn triangleHits(center: vec2f, eye: vec3f, ray: vec3f, p0: vec3f, e1: vec3f, e2: vec3f, neighbours: bool, positions: bool) -> TriangleHits {
  let rt = rayTerms(ray, e1, e2);
  let ot = originTerms(eye, p0, e1, e2);
  let hit = intersect(eye, ray, rt, ot, positions);
  var hits = TriangleHits(hit, hit, hit);
  if (neighbours) {
    let step = select(vec2f(1.0), view.size.xy / view.jitter.zw, all(view.jitter.zw >= view.size.xy));
    if (view.eye.w != 0.0) {
      let rayX = pixelRay(center + vec2f(step.x, 0.0));
      let rayY = pixelRay(center + vec2f(0.0, step.y));
      hits.x = intersect(eye, rayX, rayTerms(rayX, e1, e2), ot, positions);
      hits.y = intersect(eye, rayY, rayTerms(rayY, e1, e2), ot, positions);
    } else {
      let eyeX = pixelOrigin(center + vec2f(step.x, 0.0));
      let eyeY = pixelOrigin(center + vec2f(0.0, step.y));
      hits.x = intersect(eyeX, ray, rt, originTerms(eyeX, p0, e1, e2), positions);
      hits.y = intersect(eyeY, ray, rt, originTerms(eyeY, p0, e1, e2), positions);
    }
  }
  return hits;
}

fn screenUv(clip: vec4f) -> vec2f { return clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5; }

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(view.size.xy))) { return; }
  if (!shadingVisible(id.xy)) { return; }
  let pixel = vec2i(id.xy);
  let center = vec2f(id.xy) + 0.5;
  let eye = pixelOrigin(center);
  let ray = pixelRay(center);
  if (textureLoad(depthTex, pixel, 0) == 0.0) {
    // The sky: its motion is the camera's turn and the sky's own (view.prevSkyViewProjNoJitter). Its colour is the
    // sky pass's (sky.ts), drawn after this one.
    let d = normalize(ray);
    let motion = screenUv(view.viewProjNoJitter * vec4f(d, 0.0)) - screenUv(view.prevSkyViewProjNoJitter * vec4f(d, 0.0));
    textureStore(gbuffer, pixel, 0, vec4u(0u, 0u, 0u, pack2x16float(vec2f(0.0, 1.0))));
    textureStore(gbuffer, pixel, 1, vec4u(0u, pack2x16float(motion), 0u, 0u));
    return;
  }
  let vis = textureLoad(visTex, pixel, 0).r;
  if (vis == ${BODY_PIXEL}u) {
    // A body of the sky: drawn by the sky pass like the sky, but it stands at its depth, turning with the sky.
    let ndc = vec2f(center.x * view.size.z * 2.0 - 1.0, 1.0 - center.y * view.size.w * 2.0);
    let h = view.invViewProj * vec4f(ndc, textureLoad(depthTex, pixel, 0), 1.0);
    let p = vec4f(h.xyz / h.w, 1.0);
    textureStore(gbuffer, pixel, 0, vec4u(0u, 0u, 0u, pack2x16float(vec2f(0.0, 1.0))));
    let motion = screenUv(view.viewProjNoJitter * p) - screenUv(view.prevSkyViewProjNoJitter * p);
    textureStore(gbuffer, pixel, 1, vec4u(0u, pack2x16float(motion), 0u, 0u));
    return;
  }
  let entry = refs[vis >> 7u];
  let instance = instances[entry.x];
  let c = clusterAt(entry.y);
  let tv = triangleVertices(c, vis & 127u);
  let world = instance.world;
  let tc = vec3u(instanceVertex(instance, tv.x, false), instanceVertex(instance, tv.y, false), instanceVertex(instance, tv.z, false));
  let l0 = vertexPosition(tc.x); let l1 = vertexPosition(tc.y); let l2 = vertexPosition(tc.z);
  let p0 = (world * vec4f(l0, 1.0)).xyz;
  let p1 = (world * vec4f(l1, 1.0)).xyz;
  let p2 = (world * vec4f(l2, 1.0)).xyz;
  let material = materials[entry.z];
  let family = material.params.x;
  let recipe = material.params.y;
  let tintMode = material.params.z;
  let water = family == FAMILY_WATER;
  let receiver = decalReceiver(family);
  let decals = instance.marks.x != NO_DECALS && receiver != 0u && tintMode != ${TINT.visor}u && tintMode != ${TINT.wornVisor}u
    && tintMode != ${TINT.eye}u && tintMode != ${TINT.fur}u;
  let e1 = p1 - p0; let e2 = p2 - p0;
  let hits = triangleHits(center, eye, ray, p0, e1, e2, recipe != NO_RECIPE || water || decals, recipe != NO_RECIPE || water);
  let hit = hits.center; let hitX = hits.x; let hitY = hits.y;

  let edgeOn = any((bitcast<vec3u>(hit.bary) & vec3u(0x7fffffffu)) >= vec3u(0x7f800000u));
  let onTriangle = max(select(hit.bary, vec3f(1.0 / 3.0), edgeOn), vec3f(0.0));
  let b = onTriangle / (onTriangle.x + onTriangle.y + onTriangle.z);
  let position = p0 * b.x + p1 * b.y + p2 * b.z;

  let normalMatrix = mat3x3f(world[0].xyz, world[1].xyz, world[2].xyz);
  var geometric = normalize(cross(e1, e2));
  if (dot(geometric, ray) > 0.0) { geometric = -geometric; }
  var normal = normalize(normalMatrix * (octDecode(normals[tc.x]) * b.x + octDecode(normals[tc.y]) * b.y + octDecode(normals[tc.z]) * b.z));
  if (dot(normal, geometric) < 0.0) { normal = -normal; }

  var albedo = select(material.color.rgb, instance.tint.rgb, tintMode == ${TINT.worn}u);
  var roughness = 0.7;
  var metalness = 0.0;
  var coat = 0.0;
  var cavity = 1.0;
  let planar = family == FAMILY_FIELD || family == FAMILY_TILE;
  // Unposed vertices already are the rest vertices. Recipes and decals share their loads and interpolation.
  var r0 = l0; var r1 = l1; var r2 = l2;
  var rest = vec3f(0.0);
  var restX = vec3f(0.0); var restY = vec3f(0.0);
  if (recipe != NO_RECIPE || decals) {
    if ((instance.params.x & 1u) != 0u) { r0 = vertexPosition(tv.x); r1 = vertexPosition(tv.y); r2 = vertexPosition(tv.z); }
    rest = r0 * b.x + r1 * b.y + r2 * b.z;
  }
  if (recipe != NO_RECIPE) {
    // The recipe (paint.ts) paints in the mesh's rest space (a skinned mesh's bind pose), offset by the instance's seed,
    // from its tile at the change of its coordinates across the pixel (the neighbours' rays); its few lines of shader
    // math measure their features against the rest metres a pixel spans.
    let restE1 = r1 - r0; let restE2 = r2 - r0;
    let posedE1 = l1 - l0; let posedE2 = l2 - l0;
    var posedNormal = normalize(cross(posedE1, posedE2));
    var restNormal = posedNormal;
    if ((instance.params.x & 1u) != 0u) { restNormal = normalize(cross(restE1, restE2)); }
    if (dot(normalMatrix * posedNormal, geometric) < 0.0) { posedNormal = -posedNormal; restNormal = -restNormal; }
    let reads = RECIPE_READS_OF[recipe];
    var t0 = vec2f(0.0); var t1 = vec2f(0.0); var t2 = vec2f(0.0);
    if (!planar) { t0 = vertexUv(tv.x); t1 = vertexUv(tv.y); t2 = vertexUv(tv.z); }
    var basis = PaintBasis(vec3f(0.0), vec3f(0.0), 0.0);
    if (!planar) { basis = paintBasis(restE1, restE2, t0, t1, t2); }
    let frame = paintFrame(family, restNormal, basis);
    var uv = vec2f(0.0); var uvX = vec2f(0.0); var uvY = vec2f(0.0);
    if (planar) {
      uv = paintPlane(family, frame, rest);
      restX = r0 * hitX.bary.x + r1 * hitX.bary.y + r2 * hitX.bary.z;
      restY = r0 * hitY.bary.x + r1 * hitY.bary.y + r2 * hitY.bary.z;
      uvX = paintPlane(family, frame, restX) - uv;
      uvY = paintPlane(family, frame, restY) - uv;
    } else {
      uv = t0 * b.x + t1 * b.y + t2 * b.z;
      uvX = t0 * hitX.bary.x + t1 * hitX.bary.y + t2 * hitX.bary.z - uv;
      uvY = t0 * hitY.bary.x + t1 * hitY.bary.y + t2 * hitY.bary.z - uv;
    }
    var footprint = max(distance(hitX.position, hit.position), distance(hitY.position, hit.position)) / length(world[0].xyz);
    if (!(footprint < 1e4)) { footprint = 1e4; }
    // Each instance's paint is offset by its own seed, so copies of a prop differ; a piece of a larger surface takes
    // none, and its paint runs on across the pieces.
    let id = select(i32(entry.x), 0, (instance.params.x & ${INSTANCE_SEAMLESS}u) != 0u);
    let seed = vec3f(paintHash(vec3i(id, 1, 0)), paintHash(vec3i(id, 2, 0)), paintHash(vec3i(id, 3, 0))) * 64.0;
    // The detail coordinates and their frame: a hull's plating alone reads them.
    var detail = vec2f(0.0);
    var detailFrame = mat3x3f(vec3f(0.0), vec3f(0.0), vec3f(0.0));
    var detailX = vec2f(0.0); var detailY = vec2f(0.0);
    if ((reads & READS_DETAIL) != 0u) {
      let s0 = vertexDetail(tv.x); let s1 = vertexDetail(tv.y); let s2 = vertexDetail(tv.z);
      detail = s0 * b.x + s1 * b.y + s2 * b.z;
      detailFrame = paintFrame(FAMILY_TRIM, restNormal, paintBasis(restE1, restE2, s0, s1, s2));
      detailX = s0 * hitX.bary.x + s1 * hitX.bary.y + s2 * hitX.bary.z - detail;
      detailY = s0 * hitY.bary.x + s1 * hitY.bary.y + s2 * hitY.bary.z - detail;
    }
    // A neighbour's ray can meet the plane edge-on: an infinite (or NaN) change reads the finest level.
    var delta = PaintDelta(uvX, uvY, detailX, detailY);
    if (!(all(abs(uvX) < vec2f(1e4)) && all(abs(uvY) < vec2f(1e4)))) {
      delta = PaintDelta(vec2f(0.0), vec2f(0.0), vec2f(0.0), vec2f(0.0));
    }
    let r = loadRecipe(recipe);
    var edge = 0.0;
    if ((reads & READS_EDGE) != 0u) { edge = vertexEdge(tv.x) * b.x + vertexEdge(tv.y) * b.y + vertexEdge(tv.z) * b.z; }
    var ramp = array<vec3f, 3>(vec3f(0.0), vec3f(0.0), vec3f(0.0));
    if (material.shade.z >= 0.0) { ramp = loadRamp(u32(material.shade.z)); }
    // A posed figure's actor paint wears as a figure (paint.ts PAINT_FAMILY_FIGURE).
    let figure = family == FAMILY_ACTOR && (instance.params.x & 1u) != 0u;
    let painted = paintSampled(r, PaintIn(uv, rest, restNormal, frame[0], frame[1], footprint, seed, detail, select(family, PAINT_FAMILY_FIGURE, figure), edge,
      detailFrame[0], detailFrame[1], paintSpan(family, basis), vec2f(0.0)), delta, ramp);
    albedo = colourOf(r, painted, ColourIn(tintMode, albedo, ramp, material.shade.xy, instance.tint.rgb, instance.tint2.rgb, instance.tint3.rgb,
      surfaceLook(position, geometric).accent));
    roughness = painted.roughness;
    metalness = painted.metalness;
    coat = painted.coat;
    cavity = painted.cavity;
    // The bend from the rest frame into this frame's pose (a skinned triangle's own frame), then into the world, taken
    // off the interpolated shading normal so it runs on unbroken across a curved part's triangles.
    var bend = painted.bend;
    if ((instance.params.x & 1u) != 0u) {
      var restFrame = frame;
      if (planar) { restFrame = paintFrame(FAMILY_TRIM, restNormal, basis); }
      bend = paintFrame(FAMILY_TRIM, posedNormal, paintBasis(posedE1, posedE2, t0, t1, t2)) * (transpose(restFrame) * bend);
    }
    let worldBend = normalMatrix * bend;
    normal = normalize(normal + worldBend - normal * dot(worldBend, normal));
  }
  // Open water (water.ts): the ripples' normal, a near mirror, and what reads through it. Its UVs run 0 → 1 across
  // its pool's rectangle (u along +x, v along +z), so the triangle's UV frame gives the rectangle's size and corner;
  // the bed's paint is the material's colour.
  var waterSun = 0.0;
  if (water) {
    let footprint = max(distance(hitX.position, hit.position), distance(hitY.position, hit.position));
    let t0 = vertexUv(tv.x); let t1 = vertexUv(tv.y); let t2 = vertexUv(tv.z);
    let d1 = t1 - t0; let d2 = t2 - t0;
    let det = d1.x * d2.y - d2.x * d1.y;
    let size = vec2f(e1.x * d2.y - e2.x * d1.y, e2.z * d1.x - e1.z * d2.x) / det;
    let lo = position.xz - (t0 * b.x + t1 * b.y + t2 * b.z) * size;
    let seen = waterSeen(position, -normalize(ray), lo, lo + size, material.color.rgb, light.sunDir.xyz, light.params.y, footprint);
    albedo = seen.albedo;
    normal = seen.normal;
    // A dry wall above the waterline is matt chalk.
    roughness = mix(0.9, WATER_ROUGHNESS, seen.wet);
    cavity = seen.open;
    waterSun = seen.sun;
  }
  var visorGlow = vec3f(0.0);
  if (material.params.z == ${TINT.visor}u || material.params.z == ${TINT.wornVisor}u) {
    // The visor has no recipe: its colour as glass (VISOR), deep toward the top, a rim and a highlight. The colour is the
    // paint's own, or a person's glass from its instance.
    let glass = select(material.color.rgb, instance.tint.rgb, material.params.z == ${TINT.wornVisor}u);
    let facing = (view.view * vec4f(normal, 0.0)).xyz;
    albedo = glass * mix(1.0, VISOR_TOP, smoothstep(-0.25, 0.2, facing.y));
    roughness = VISOR_ROUGHNESS;
    let polar = vec2f(length(facing.xy), atan2(facing.y, facing.x));
    let rim = pow(1.0 - clamp(dot(normal, -normalize(ray)), 0.0, 1.0), VISOR_RIM_POWER) * VISOR_RIM;
    let highlight = min(${visorStrokes}, 1.0) * VISOR_HIGHLIGHT;
    visorGlow = albedo * VISOR_GLOW + mix(glass, vec3f(1.0), 0.5) * rim + vec3f(highlight);
  }
  if (material.params.z == ${TINT.eye}u) {
    // A pet's eye (PET_EYE): the iris and pupil from its UVs, glossy, two round catch-lights fixed to the view.
    let facing = (view.view * vec4f(normal, 0.0)).xyz;
    let iris = vertexUv(tv.x) * b.x + vertexUv(tv.y) * b.y + vertexUv(tv.z) * b.z;
    let r = length(iris);
    let radial = smoothstep(PET_EYE_PUPIL, 0.9, r);
    let lower = 1.0 - smoothstep(-0.6, 0.35, iris.y);
    var colour = material.color.rgb * mix(vec3f(1.0), PET_EYE_IRIS_WARM, radial * lower)
      * mix(PET_EYE_IRIS_INNER, 1.0, radial) * mix(PET_EYE_IRIS_TOP, 1.0, 1.0 - smoothstep(-0.8, 0.7, iris.y))
      * (1.0 - PET_EYE_RING * smoothstep(0.75, 1.0, r));
    colour = mix(colour, material.color.rgb * PET_EYE_OUTSIDE, smoothstep(0.97, 1.05, r));
    albedo = mix(colour, vec3f(0.004), 1.0 - smoothstep(PET_EYE_PUPIL - 0.035, PET_EYE_PUPIL + 0.035, r));
    roughness = PET_EYE_ROUGHNESS;
    let rim = pow(1.0 - clamp(dot(normal, -normalize(ray)), 0.0, 1.0), PET_EYE_RIM_POWER) * PET_EYE_RIM;
    let disc = 1.0 - smoothstep(PET_EYE_DISC.z * 0.75, PET_EYE_DISC.z, distance(facing.xy, PET_EYE_DISC.xy));
    let spot = 1.0 - smoothstep(PET_EYE_DOT.z * 0.6, PET_EYE_DOT.z, distance(facing.xy, PET_EYE_DOT.xy));
    visorGlow = albedo * PET_EYE_GLOW + vec3f(rim + max(disc, 0.85 * spot) * PET_EYE_HIGHLIGHT);
  }
  if (tintMode == ${TINT.fur}u) {
    // A pet's fur (PET_FUR): no recipe; its value from its UVs' v.
    let rise = (vertexUv(tv.x) * b.x + vertexUv(tv.y) * b.y + vertexUv(tv.z) * b.z).y;
    albedo = material.color.rgb * mix(PET_FUR_VALUE.x, PET_FUR_VALUE.y, clamp(rise, 0.0, 1.0));
    roughness = PET_FUR_ROUGHNESS;
  }
  // The root's decals (decal.ts) over the paint, on the surfaces their \`onto\` names: found in the root's rest space
  // (an anchored mesh's own by its header's frame) among the few its grid lists at the point, an image's picture read
  // from the effect array at the footprint the neighbours' rays give it.
  if (decals) {
    let header = loadDecalHeader(instance.marks.x);
    let at = decalRoot(header, rest);
    let cell = decalCell(header, at);
    if (cell >= 0) {
      if (recipe == NO_RECIPE || !planar) {
        restX = r0 * hitX.bary.x + r1 * hitX.bary.y + r2 * hitX.bary.z;
        restY = r0 * hitY.bary.x + r1 * hitY.bary.y + r2 * hitY.bary.z;
      }
      let atX = decalRoot(header, restX);
      let atY = decalRoot(header, restY);
      var footprint = max(distance(atX, at), distance(atY, at));
      if (!(footprint < 1e4)) { footprint = 1e4; }
      var marked = DecalSurface(albedo, roughness, metalness, coat, vec3f(0.0));
      let slots = loadDecalCell(u32(cell));
      for (var k = 0u; k < ${DECAL_CELL_SLOTS}u; k++) {
        let slot = decalSlot(slots, k);
        if (slot == ${DECAL_EMPTY}u) { break; }
        let d = loadDecal(u32(header.block.y) + slot);
        let mark = decalField(d, DS_MARK);
        if ((u32(mark.y) & receiver) == 0u) { continue; }
        let hit = decalHit(d, at, footprint);
        if (hit.coverage <= 0.0) { continue; }
        var image = vec4f(0.0);
        if (u32(mark.x) == DECAL_IMAGE) {
          let st = decalImageUv(d, at);
          let dx = decalImageUv(d, atX) - st;
          let dy = decalImageUv(d, atY) - st;
          image = textureSampleGrad(fxTex, aniso, st, u32(decalField(d, DS_FINISH).z),
            select(vec2f(0.0), dx, all(abs(dx) < vec2f(1e4))), select(vec2f(0.0), dy, all(abs(dy) < vec2f(1e4))));
        }
        marked = applyMark(d, hit, marked, receiver, at, footprint, image);
      }
      albedo = marked.albedo;
      roughness = marked.roughness;
      metalness = marked.metalness;
      coat = marked.coat;
      // The bend from the root's space into the mesh's, into this frame's pose (a skinned triangle's own frame, as
      // the recipe's), then into the world, along the shading normal's own plane (a curved part's, not its flat face's).
      var bend = decalToMesh(header, marked.bend);
      if ((instance.params.x & 1u) != 0u) {
        let posedE1 = l1 - l0; let posedE2 = l2 - l0;
        let restE1 = r1 - r0; let restE2 = r2 - r0;
        var posedNormal = normalize(cross(posedE1, posedE2));
        var restNormal = normalize(cross(restE1, restE2));
        if (dot(normalMatrix * posedNormal, geometric) < 0.0) { posedNormal = -posedNormal; restNormal = -restNormal; }
        let t0 = vertexUv(tv.x); let t1 = vertexUv(tv.y); let t2 = vertexUv(tv.z);
        bend = paintFrame(FAMILY_TRIM, posedNormal, paintBasis(posedE1, posedE2, t0, t1, t2))
          * (transpose(paintFrame(FAMILY_TRIM, restNormal, paintBasis(restE1, restE2, t0, t1, t2))) * bend);
      }
      let worldBend = normalMatrix * bend;
      normal = normalize(normal + worldBend - normal * dot(worldBend, normal));
    }
  }
  // Untinted paint takes the instance's first tint as a multiplier (white by default): a lamp's breath, a core's heat.
  if (tintMode == ${TINT.none}u || tintMode == ${TINT.ramp}u) { albedo *= instance.tint.rgb; }
  // The paint the generator laid on each vertex (build/core/types.ts MeshDataBase.paints: a pet's markings): 1 elsewhere.
  // It never lifts an albedo's brightest channel past 1 (a tint's heat over 1 stays as it was), and scales the whole
  // colour back where it would, so a lit cream keeps its hue rather than greening as its red clips.
  let paintLimit = max(max(albedo.r, max(albedo.g, albedo.b)), 1.0);
  let paintedAlbedo = albedo * (vertexPaint(tv.x) * b.x + vertexPaint(tv.y) * b.y + vertexPaint(tv.z) * b.z);
  albedo = paintedAlbedo * min(1.0, paintLimit / max(max(paintedAlbedo.r, max(paintedAlbedo.g, paintedAlbedo.b)), 1e-6));
  // The view's override (world.ts Instance paint and glow): a multiply over any paint, and light the surface gives off,
  // in display terms as the visor's is (divided by the look's exposure), so a weapon's shimmer reads alike in a bright
  // room and a dark one.
  albedo *= instance.paint.rgb;
  // A lit face emits its paint's display level (fixtures.ts, the emission model) over the frame's exposure, as a view's
  // glow is: it shows alike at the helm, in a cabin and in a room.
  var emissive = select(0.0, material.shade.w / max(light.params.x, 1e-4), family == FAMILY_EMISSIVE);
  var glowChroma = vec2f(0.0);
  // A leaf takes no rim (outline.ts), though it stays of its piece's group.
  let rim = select(outlineRim(pixel, instance.marks.w), vec3f(0.0), family == FAMILY_FOLIAGE);
  let glow = (instance.glow.rgb + visorGlow + rim) / max(light.params.x, 1e-4);
  let glowSum = glow.r + glow.g + glow.b;
  if (glowSum > 0.0) {
    // An emissive surface shows albedo × emissive, so the glow folds into its albedo exactly. A lit one carries the
    // glow's strength as a negative emissive and its chromaticity in the material target's spare channels.
    if (emissive > 0.0) { albedo += glow / emissive; }
    else { glowChroma = glow.rg / glowSum; emissive = -glowSum; }
  }

  // Exact rest is a structural property, not a pixel-speed tolerance: separate interpolation/projection paths can
  // disagree by a few float steps even on unchanged geometry. Preserve STILL's static thin-edge means while allowing
  // it to reject every represented slow tumble. Frozen posed triangles must be treated as still too.
  var previous0 = l0; var previous1 = l1; var previous2 = l2;
  var poseRest = true;
  if ((instance.params.x & 1u) != 0u) {
    previous0 = vertexPosition(instanceVertex(instance, tv.x, true));
    previous1 = vertexPosition(instanceVertex(instance, tv.y, true));
    previous2 = vertexPosition(instanceVertex(instance, tv.z, true));
    poseRest = all(l0 == previous0) && all(l1 == previous1) && all(l2 == previous2);
  }
  let transformRest = all(world[0] == instance.prevWorld[0]) && all(world[1] == instance.prevWorld[1])
    && all(world[2] == instance.prevWorld[2]) && all(world[3] == instance.prevWorld[3]);
  let cameraRest = all(view.viewProjNoJitter[0] == view.prevViewProjNoJitter[0])
    && all(view.viewProjNoJitter[1] == view.prevViewProjNoJitter[1])
    && all(view.viewProjNoJitter[2] == view.prevViewProjNoJitter[2])
    && all(view.viewProjNoJitter[3] == view.prevViewProjNoJitter[3]);
  var motion = vec2f(0.0);
  if (!poseRest || !transformRest || !cameraRest) {
    // Where this point was last frame: last frame's pose (skinned), under last frame's transform.
    let before = previous0 * b.x + previous1 * b.y + previous2 * b.z;
    let previous = (instance.prevWorld * vec4f(before, 1.0)).xyz;
    motion = screenUv(view.viewProjNoJitter * vec4f(position, 1.0)) - screenUv(view.prevViewProjNoJitter * vec4f(previous, 1.0));
  }
  // What is held on the pointer (the held tier, outline.ts) is never at rest, however still it stands between the
  // pointer's moves: at rest the still view held its edges (temporal.ts STILL), and each place it had stood kept them
  // for a second after it moved on, a trail of outlines along the wall behind a picture dragged across it.
  if (all(motion == vec2f(0.0)) && (instance.marks.w & 3u) == ${OUTLINE_TIERS.held}u) { motion = vec2f(1e-5); }
  // An actor's surface (a person, a machine) carries its roughness negated: the lighting pass adds its rim and fill.
  // A pet's fur carries it negated less one (below −1): the lighting pass lights it as fur (PET_FUR).
  let actorRoughness = select(-max(roughness, 0.04), -1.0 - max(roughness, 0.04), tintMode == ${TINT.fur}u);
  let normalRough = vec4f(normal, select(roughness, actorRoughness, family == FAMILY_ACTOR || tintMode == ${TINT.fur}u));
  textureStore(gbuffer, pixel, 0, vec4u(pack2x16float(albedo.rg), pack2x16float(vec2f(albedo.b, emissive)),
    pack2x16float(normalRough.xy), pack2x16float(normalRough.zw)));
  // The light target: a baked surface's texels, or where none lights it the vertices' baked occlusion under the
  // space-light prototype (space-light.ts \`occlusion\`). In a room a piece no bake lights (a cabin's decor) takes its
  // own baked occlusion as cavity: its crevices and undersides darken in the light it takes from the probes.
  var texels = bakedTexels(instance, c.triangleStart + (vis & 127u), position);
  if (texels.x == OCCLUSION_NONE) {
    let words = vec3u(vertexOcclusion(tv.x), vertexOcclusion(tv.y), vertexOcclusion(tv.z));
    if (spaceLight(SPACE_OCCLUSION)) {
      texels = spaceOcclusionTexel(words, b, normalMatrix, normal);
    } else if (all(words != vec3u(0u))) {
      cavity *= dot(vec3f(unpack4x8unorm(words.x).x, unpack4x8unorm(words.y).x, unpack4x8unorm(words.z).x), b);
    }
  }
  // The material target: the finish (coat.ts finishWord), the cavity, and a glow's chromaticity; water's finish is the
  // one code finishWord never writes (255), its B the sun's share at what the eye sees through it (water.ts).
  let materialWord = pack4x8unorm(select(vec4f(finishWord(metalness, coat), cavity, glowChroma), vec4f(1.0, cavity, waterSun, 0.0), water));
  textureStore(gbuffer, pixel, 1, vec4u(materialWord, pack2x16float(motion), texels.x | (texels.y << 16u), texels.z | (texels.w << 16u)));
}
`, [
  viewModule, surfaceModule, colorModule, lightModule, noiseModule, lightFieldModule, bakedTexelsModule, coatModule, waterModule, spaceLightModule,
  spaceOcclusionModule, paintSampleModule, decalModule,
]);

/** The material pass's own bindings (group 2). */
export function materialLayout(device: GPUDevice): GPUBindGroupLayout {
  return device.createBindGroupLayout({
    label: "material",
    entries: [
      entry.buffer(0, "read-only-storage"), entry.texture(1, "uint"), entry.texture(2, "depth"),
      entry.sampler(3), entry.buffer(4, "uniform"), entry.storage(5, "rgba32uint", "2d-array"),
      entry.texture(9, "unfilterable-float", "2d-array"),
      entry.buffer(10, "read-only-storage"), entry.texture(12, "uint"), entry.buffer(13, "uniform"),
      entry.texture(14, "unfilterable-float"), entry.texture(15, "unfilterable-float"), entry.texture(16, "uint"), entry.texture(17, "float", "2d-array"),
      entry.texture(18, "float", "2d-array"), entry.texture(19, "float", "2d-array"),
    ],
  });
}
