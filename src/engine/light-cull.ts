// Conservative light-cluster membership. Ordinary clusters store their complete list; overflow falls back
// to exact per-receiver evaluation of the whole light table, never a brightness-dependent membership cut.
import { CLUSTER_WORDS, CLUSTERS } from "./light-clusters";
import { localLightModule, MAX_LIGHTS } from "./light-local";
import { scanModule } from "./scan";
import { wgsl } from "./shader";
import { lightClusterSliceModule, viewModule } from "./wgsl";

/**
 * Culls lights to the frustum in stable order, then bins them into camera clusters.
 * Sparse clusters keep every intersecting light; saturated clusters mark an exact shader fallback.
 */
export const cullModule = wgsl("light cull", /* wgsl */ `
@group(1) @binding(0) var<storage, read> localLights: array<LocalLight>;
@group(1) @binding(1) var<storage, read_write> visible: array<u32>;
@group(1) @binding(2) var<storage, read_write> visibleCount: array<atomic<u32>>;
@group(1) @binding(3) var<storage, read_write> lightClusters: array<u32>;
@group(1) @binding(4) var<uniform> lightCount: vec4u;

/** The light's bounding sphere: the segment's middle, and its reach plus half its length. */
fn bound(l: LocalLight) -> vec4f { return vec4f(l.position.xyz, l.position.w + length(l.axis.xyz)); }

fn inFrustum(l: LocalLight) -> bool {
  if (all(l.color.rgb <= vec3f(0.0))) { return false; }
  let s = bound(l);
  for (var p = 0u; p < 6u; p++) {
    let plane = view.planes[p];
    if (dot(plane.xyz, s.xyz) + plane.w < -s.w) { return false; }
  }
  return true;
}

@compute @workgroup_size(256)
fn visibleLights(@builtin(local_invocation_index) lane: u32) {
  let count = lightCount.x;
  var base = 0u;
  for (var first = 0u; first < count; first += 256u) {
    let i = first + lane;
    let keep = select(0u, 1u, i < count && inFrustum(localLights[min(i, count - 1u)]));
    // Each kept light's place among this batch's.
    let sums = scanExclusive(keep, lane, 256u);
    if (keep == 1u) { visible[base + sums.x] = i; }
    base += sums.y;
  }
  if (lane == 0u) { atomicStore(&visibleCount[0], base); }
}

var<workgroup> spheres: array<vec4f, 64>;
// Per light: the box it lights at all (its room's, with the one it left while that fades out), padded by its fade.
var<workgroup> roomsMin: array<vec3f, 64>;
var<workgroup> roomsMax: array<vec3f, 64>;
var<workgroup> indices: array<u32, 64>;
var<workgroup> total: u32;

const CLUSTER_LIGHTS = ${CLUSTER_WORDS - 1}u;

fn cornerRay(ndc: vec2f) -> vec3f {
  let p = view.invViewProj * vec4f(ndc, 1.0, 1.0);
  return normalize(p.xyz / p.w - view.eye.xyz);
}

@compute @workgroup_size(64)
fn bin(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  let c = id.x;
  let dims = vec3u(${CLUSTERS[0]}u, ${CLUSTERS[1]}u, ${CLUSTERS[2]}u);
  if (c == 0u) { lightClusters[${CLUSTERS[0] * CLUSTERS[1] * CLUSTERS[2] * CLUSTER_WORDS}u] = lightCount.x; }
  let cell = vec3u(c % dims.x, (c / dims.x) % dims.y, c / (dims.x * dims.y));
  // The cluster's box: its tile's four corner rays between its slice's two distances, padded for the sphere's bulge.
  let lo = vec2f(cell.xy) / vec2f(dims.xy);
  let hi = vec2f(cell.xy + 1u) / vec2f(dims.xy);
  let near = select(lightClusterDistance(f32(cell.z) / f32(dims.z)), 0.0, cell.z == 0u);
  let far = select(lightClusterDistance(f32(cell.z + 1u) / f32(dims.z)), 1e4, cell.z + 1u == dims.z);
  var boxMin = vec3f(1e30);
  var boxMax = vec3f(-1e30);
  for (var k = 0u; k < 4u; k++) {
    let t = vec2f(select(lo.x, hi.x, (k & 1u) != 0u), select(lo.y, hi.y, (k & 2u) != 0u));
    let ndc = vec2f(t.x * 2.0 - 1.0, 1.0 - t.y * 2.0);
    let ray = cornerRay(ndc);
    var origin = view.eye.xyz;
    var direction = ray;
    if (view.eye.w == 0.0) {
      let p = view.invViewProj * vec4f(ndc, 1.0, 1.0);
      origin = p.xyz / p.w - view.forward.xyz * view.projection.z;
      direction = view.forward.xyz;
    }
    for (var j = 0u; j < 2u; j++) {
      let p = origin + direction * select(near, far, j == 1u);
      boxMin = min(boxMin, p);
      boxMax = max(boxMax, p);
    }
  }
  let pad = far * 0.02;
  boxMin -= vec3f(pad);
  boxMax += vec3f(pad);

  if (lane == 0u) { total = min(atomicLoad(&visibleCount[0]), ${MAX_LIGHTS}u); }
  let count = workgroupUniformLoad(&total);
  var kept: array<u32, CLUSTER_LIGHTS>;
  var found = 0u;
  var overflow = false;
  for (var first = 0u; first < count; first += 64u) {
    if (first + lane < count) {
      let index = visible[first + lane];
      let l = localLights[index];
      let fade = abs(l.boxMin.w);
      let lo = select(l.boxMin.xyz, min(l.boxMin.xyz, l.leftMin.xyz), l.leftMin.w > 0.0);
      let hi = select(l.boxMax.xyz, max(l.boxMax.xyz, l.leftMax.xyz), l.leftMin.w > 0.0);
      spheres[lane] = bound(l);
      roomsMin[lane] = lo - fade;
      roomsMax[lane] = hi + fade;
      indices[lane] = index;
    }
    workgroupBarrier();
    let batch = min(64u, count - first);
    for (var k = 0u; k < batch; k++) {
      let s = spheres[k];
      let gap = max(max(boxMin - s.xyz, s.xyz - boxMax), vec3f(0.0));
      let inRoom = all(roomsMin[k] <= boxMax) && all(roomsMax[k] >= boxMin);
      if (dot(gap, gap) > s.w * s.w || !inRoom) { continue; }
      if (found < CLUSTER_LIGHTS) {
        kept[found] = indices[k];
        found++;
      } else { overflow = true; }
    }
    workgroupBarrier();
  }
  let base = c * ${CLUSTER_WORDS}u;
  for (var j = 0u; j < found; j++) { lightClusters[base + 1u + j] = kept[j]; }
  lightClusters[base] = select(found, 0xffffffffu, overflow);
}
`, [viewModule, lightClusterSliceModule, localLightModule, scanModule]);
