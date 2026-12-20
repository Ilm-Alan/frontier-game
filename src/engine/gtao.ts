// Contact occlusion at half resolution: the figures' and live props' capsules (capsules.ts) darkening the room's light
// under and around them. Full-screen GTAO is off: static occlusion belongs to the bake.
import { CONTACT_CAPSULES, capsuleModule } from "./capsules";
import { gbufferModule } from "./gbuffer";
import { wgsl } from "./shader";
import { viewModule } from "./wgsl";
import { entry } from "./view";

/**
 * Capsules one tile of the pass (16 × 16 pixels) holds: the whole list, so none is dropped by which lane gathered it
 * first (a crowd's pools flickering in and out of a tile). Each is kept in half floats (16 bytes), so the list's size
 * costs the pass little of its occupancy.
 */
const TILE_CAPSULES = CONTACT_CAPSULES;

/** The stored normal's octahedral packing in the occlusion target. */
const octModule = wgsl("ao oct", /* wgsl */ `
fn octEncode(n: vec3f) -> vec2f {
  let p = n.xy / (abs(n.x) + abs(n.y) + abs(n.z));
  return select(p, (1.0 - abs(p.yx)) * select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0)), n.z < 0.0);
}
`);

/**
 * Per half-resolution texel, into the gathered light's occlusion layer: rg the stored normal (world, octahedral), b
 * the capsules' visibility, a the pixel's distance along the view axis (0 for the sky), for the lighting pass's
 * depth-aware upsample. Each 8 × 8 workgroup first gathers the capsules whose reach meets its tile's box in view space,
 * so a pixel reads only those near it; a tile none reaches writes its texels open without looking further.
 */
export const gtaoModule = wgsl("gtao", /* wgsl */ `
@group(2) @binding(0) var depthTex: texture_depth_2d;
@group(2) @binding(1) var gbuffer: texture_2d_array<u32>;
@group(2) @binding(2) var aoOut: texture_storage_2d<rgba16float, write>;
@group(2) @binding(3) var<storage, read> capsules: Capsules;

const TILE_CAPSULES = ${TILE_CAPSULES}u;
/** Past any view-space distance a half float holds; a capsule this far darkens nothing seen. */
const HALF_REACH = 60000.0;

var<workgroup> tileNear: atomic<u32>;
var<workgroup> tileFar: atomic<u32>;
var<workgroup> tileCount: atomic<u32>;
/** Each gathered capsule in view space as half floats: a.xy, then a.z and the radius, b.xy, then b.z and the weight. */
var<workgroup> tileCapsules: array<vec4u, TILE_CAPSULES>;

/** The view-space point at a full-resolution pixel: its depth made linear (reversed-Z, infinite: depth = near / distance). */
fn viewPosition(pixel: vec2f) -> vec3f {
  let p = clamp(vec2i(pixel), vec2i(0), vec2i(view.size.xy) - 1);
  let z = linearDepth(max(textureLoad(depthTex, p, 0), 1e-7));
  let ndc = vec2f((f32(p.x) + 0.5) * view.size.z * 2.0 - 1.0, 1.0 - (f32(p.y) + 0.5) * view.size.w * 2.0);
  let lateral = select(1.0, z, view.eye.w != 0.0);
  return vec3f(ndc.x * lateral / view.projection.x, ndc.y * lateral / view.projection.y, -z);
}

/**
 * The plane the depth gives at \`center\` (view space, toward the eye): across and down, the nearer of the two neighbours
 * in depth on each axis, so a pixel at an outline takes its own surface's slope and not the gap to the one behind (at
 * the frame's edge the neighbour off it, clamped onto the pixel itself, gives no slope and loses). A receiver's normal
 * map would mottle a pool; its plane does not. A pixel with no neighbour of its own surface on an axis (the nearer one
 * past a twentieth of its depth, as the lighting pass's upsample tells surfaces apart: what shows through a partial
 * cover's screen door, a speck) has no plane to read and takes \`stored\`, its own normal: read off the cover in front
 * of it, its plane stood edge on to the eye, and the capsules beside it shut out nearly all its light.
 */
fn geometricNormal(center: vec2f, p: vec3f, stored: vec3f) -> vec3f {
  let right = viewPosition(center + vec2f(1.0, 0.0)) - p;
  let left = p - viewPosition(center - vec2f(1.0, 0.0));
  let down = viewPosition(center + vec2f(0.0, 1.0)) - p;
  let up = p - viewPosition(center - vec2f(0.0, 1.0));
  let across = select(left, right, select(abs(right.z), 1e30, all(right == vec3f(0.0))) < abs(left.z) || all(left == vec3f(0.0)));
  let along = select(up, down, select(abs(down.z), 1e30, all(down == vec3f(0.0))) < abs(up.z) || all(up == vec3f(0.0)));
  if (max(abs(across.z), abs(along.z)) > -0.05 * p.z) { return stored; }
  let n = normalize(cross(along, across));
  return select(n, -n, dot(n, p) > 0.0);
}

/**
 * Gathers the capsules whose reach meets the tile's box: the frustum of its 16 × 16 pixels between the nearest and the
 * farthest surface in it that takes their occlusion.
 */
fn gatherCapsules(lane: u32, tile: vec2u) {
  let far = bitcast<f32>(atomicLoad(&tileFar));
  let near = bitcast<f32>(atomicLoad(&tileNear));
  let first = vec2f(tile * 16u);
  let last = first + 16.0;
  let ndcLow = vec2f(first.x * view.size.z * 2.0 - 1.0, 1.0 - last.y * view.size.w * 2.0);
  let ndcHigh = vec2f(last.x * view.size.z * 2.0 - 1.0, 1.0 - first.y * view.size.w * 2.0);
  let lateral = 1.0 / view.projection.xy;
  let lateralNear = select(1.0, near, view.eye.w != 0.0);
  let lateralFar = select(1.0, far, view.eye.w != 0.0);
  let low = vec3f(min(ndcLow * lateralNear, ndcLow * lateralFar) * lateral, -far);
  let high = vec3f(max(ndcHigh * lateralNear, ndcHigh * lateralFar) * lateral, -near);
  // No surface in the tile takes them (tileFar still 0): nothing to gather.
  let count = select(0u, capsules.count, far > 0.0);
  for (var i = lane; i < count; i += 64u) {
    let c = capsules.list[i];
    let a = clamp((view.view * vec4f(c.a.xyz, 1.0)).xyz, vec3f(-HALF_REACH), vec3f(HALF_REACH));
    let b = clamp((view.view * vec4f(c.b.xyz, 1.0)).xyz, vec3f(-HALF_REACH), vec3f(HALF_REACH));
    let middle = (a + b) * 0.5;
    let reach = length(b - a) * 0.5 + capsuleReach(c.a.w);
    let gap = clamp(middle, low, high) - middle;
    if (dot(gap, gap) < reach * reach) {
      let slot = atomicAdd(&tileCount, 1u);
      if (slot < TILE_CAPSULES) {
        tileCapsules[slot] = vec4u(pack2x16float(a.xy), pack2x16float(vec2f(a.z, c.a.w)), pack2x16float(b.xy), pack2x16float(vec2f(b.z, c.b.w)));
      }
    }
  }
}

// One thread per half-resolution texel, at a full-resolution pixel of its 2×2 quad that turns each frame.
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) tile: vec3u) {
  let inside = all(id.xy < textureDimensions(aoOut));
  let pixel = halfPixel(id.xy);
  let stored = gbufferNormal(gbuffer, pixel);
  // The sky and its bodies (no normal) occlude nothing here: the lighting pass shows them as drawn.
  let surface = inside && textureLoad(depthTex, pixel, 0) > 0.0 && any(stored.xyz != vec3f(0.0));
  let center = vec2f(pixel) + 0.5;
  let p = viewPosition(center);
  // The figures take no capsule occlusion: their own capsules lie about their skins (an actor's roughness is negated).
  let receives = surface && stored.w >= 0.0;
  if (lane == 0u) {
    atomicStore(&tileNear, 0x7f7fffffu);
    atomicStore(&tileFar, 0u);
    atomicStore(&tileCount, 0u);
  }
  workgroupBarrier();
  if (receives) {
    atomicMin(&tileNear, bitcast<u32>(-p.z));
    atomicMax(&tileFar, bitcast<u32>(-p.z));
  }
  workgroupBarrier();
  gatherCapsules(lane, tile.xy);
  workgroupBarrier();
  if (!inside) { return; }
  let world = stored.xyz;
  if (!surface) { textureStore(aoOut, id.xy, vec4f(octEncode(world), 1.0, 0.0)); return; }
  var visibility = 1.0;
  let count = min(atomicLoad(&tileCount), TILE_CAPSULES);
  if (receives && count > 0u) {
    let n = geometricNormal(center, p, (view.view * vec4f(world, 0.0)).xyz);
    for (var k = 0u; k < count; k++) {
      let c = tileCapsules[k];
      visibility *= capsuleVisibility(p, n, Capsule(vec4f(unpack2x16float(c.x), unpack2x16float(c.y)), vec4f(unpack2x16float(c.z), unpack2x16float(c.w))));
    }
  }
  textureStore(aoOut, id.xy, vec4f(octEncode(world), visibility, -p.z));
}
`, [viewModule, capsuleModule, octModule, gbufferModule]);

/** The occlusion pass's own bindings (group 2): depth and normals in, the capsules, the half-resolution occlusion out. */
export function gtaoLayout(device: GPUDevice): GPUBindGroupLayout {
  return device.createBindGroupLayout({
    label: "gtao",
    entries: [entry.texture(0, "depth"), entry.texture(1, "uint", "2d-array"), entry.storage(2, "rgba16float"), entry.buffer(3, "read-only-storage")],
  });
}
