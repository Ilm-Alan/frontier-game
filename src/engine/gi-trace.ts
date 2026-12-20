import { PAINT_FAMILIES } from "../shared/look";
import { RAYS_PER_PROBE, ROW, giRaysModule } from "./gi-common";
import { paintModule, recipeTexelWgsl } from "./paint";
import { skyLightModule } from "./sky-map";
import { lightGridModule } from "./light-grid";
import { lightModule } from "./wgsl";
import { wgsl } from "./shader";
import { rayModule } from "./world-rays";
import { CAPACITY } from "./world";

export const giTraceModule = wgsl("gi trace", /* wgsl */ `
// world.ts's material table: family, recipe, tint, light; the range and the ramp's class (−1 none).
struct Material { color: vec4f, params: vec4u, shade: vec4f }
@group(0) @binding(0) var<uniform> light: Light;
@group(0) @binding(1) var staticShadow: texture_depth_2d;
@group(0) @binding(2) var shadowCompare: sampler_comparison;
// The local lights (lights.ts): the world grid of them, and their records after it.
@group(0) @binding(3) var<storage, read> lightGrid: array<vec4u>;
// The paint recipes (paint.ts): a recipe's coarse colour at its value.
@group(0) @binding(4) var recipeTex: texture_2d<f32>;
${recipeTexelWgsl("recipeTex")}
@group(1) @binding(0) var<storage, read> positions: array<f32>;
// Each static vertex's UV (two f32), paint gain (RGBA8 × 128) and detail coordinates: world.ts surfaces.
@group(1) @binding(1) var<storage, read> surfaces: array<vec4u>;
@group(1) @binding(2) var<storage, read> materials: array<Material>;
@group(1) @binding(3) var<storage, read> bvhNodes: array<vec4f>;
@group(1) @binding(4) var<storage, read> bvhTriangles: array<vec4u>;
@group(1) @binding(5) var<uniform> rayInstances: array<vec4f, ${CAPACITY.rayInstances * 2}>;
@group(2) @binding(1) var<storage, read_write> rays: array<vec4f>;
@group(2) @binding(2) var<uniform> giBatch: GiBatch;

const NO_RECIPE = 0xffffffffu;
const FAMILY_FOLIAGE = ${PAINT_FAMILIES.indexOf("foliage")}u;
const FAMILY_EMISSIVE = ${PAINT_FAMILIES.indexOf("emissive")}u;
const FAMILY_PLANE = ${Math.max(PAINT_FAMILIES.indexOf("field"), PAINT_FAMILIES.indexOf("tile"))}u;

fn sunAt(position: vec3f, normal: vec3f) -> f32 {
  let texel = light.shadow.x;
  let clip = light.staticShadow * vec4f(position + normal * texel * 2.0 + light.sunDir.xyz * texel, 1.0);
  let uv = clip.xy * vec2f(0.5, -0.5) + 0.5;
  if (any(uv <= vec2f(0.0)) || any(uv >= vec2f(1.0)) || clip.z <= 0.0 || clip.z >= 1.0) { return 1.0; }
  return textureSampleCompareLevel(staticShadow, shadowCompare, uv, clip.z);
}

@compute @workgroup_size(${RAYS_PER_PROBE})
fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) ray: u32) {
  let slot = group.x + group.y * ${ROW}u;
  if (slot >= giBatch.batch.y) { return; }
  let entry = giBatch.batch.x + slot;
  let probe = giProbes[gi.atlas.y + gi.counts.w + (entry >> 2u)][entry & 3u];
  let origin = giPosition(giCoord(probe)) + giRecord(giSlot(probe)).xyz;
  let d = giRayDirection(ray, ${RAYS_PER_PROBE}u);
  let hit = traceRay(origin, d, 1e4, giBatch.batch.z);
  var result: vec4f;
  if (hit.triangle == RAY_NONE) {
    // A miss sees the sky, prefiltered to about the ray's share of the sphere.
    result = vec4f(skyLight(d, 3.0), 1e4);
  } else {
    let tri = bvhTriangles[hit.triangle];
    let p0 = rayVertex(tri.x); let p1 = rayVertex(tri.y); let p2 = rayVertex(tri.z);
    var n = normalize(cross(p1 - p0, p2 - p0));
    let material = materials[tri.w];
    let family = material.params.x;
    if (dot(n, d) > 0.0 && family != FAMILY_FOLIAGE) {
      // A backface: the probe sits inside geometry. Flagged by a negative distance.
      result = vec4f(0.0, 0.0, 0.0, -0.2 * hit.t);
    } else {
      if (dot(n, d) > 0.0) { n = -n; }
      let position = origin + d * hit.t;
      let b = vec3f(1.0 - hit.u - hit.v, hit.u, hit.v);
      var albedo = material.color.rgb;
      let recipe = material.params.y;
      if (recipe != NO_RECIPE) {
        // A recipe's coarse paint (paint.ts coarseOut) at its UVs' value (value UVs' v; 0.5 on a plane).
        let r = loadRecipe(recipe);
        let v = (bitcast<vec2f>(surfaces[tri.x].xy) * b.x + bitcast<vec2f>(surfaces[tri.y].xy) * b.y + bitcast<vec2f>(surfaces[tri.z].xy) * b.z).y;
        var ramp = array<vec3f, 3>(vec3f(0.0), vec3f(0.0), vec3f(0.0));
        if (material.shade.z >= 0.0) { ramp = loadRamp(u32(material.shade.z)); }
        let one = vec3f(1.0);
        albedo = colourOf(r, coarseOut(r, select(v, 0.5, family <= FAMILY_PLANE)),
          ColourIn(material.params.z, albedo, ramp, material.shade.xy, one, one, one, surfaceLook(position, n).accent));
      }
      // The vertex's paint (build/core/types.ts MeshDataBase.paints), as the material pass lays it.
      albedo *= (unpack4x8unorm(surfaces[tri.x].z).rgb * b.x + unpack4x8unorm(surfaces[tri.y].z).rgb * b.y
        + unpack4x8unorm(surfaces[tri.z].z).rgb * b.z) * ${255 / 128};
      var radiance: vec3f;
      if (family == FAMILY_EMISSIVE) {
        // An emitter is dark to the probes: its light reaches the room once, as a local light, directly in the lighting
        // pass and through the surfaces it lights here. Seen here as well, it would count again at the probes' scale.
        radiance = vec3f(0.0);
      } else {
        let look = surfaceLook(position, n);
        let nl = max(dot(n, light.sunDir.xyz), 0.0);
        let direct = look.sun * nl * select(0.0, sunAt(position, n), nl > 0.0) + localIrradiance(position, n);
        radiance = albedo * (direct + giIrradianceUnder(position, n, -d, look));
      }
      result = vec4f(radiance, hit.t);
    }
  }
  rays[slot * ${RAYS_PER_PROBE}u + ray] = result;
}
`, [lightModule, skyLightModule, lightGridModule, rayModule, giRaysModule, paintModule]);
