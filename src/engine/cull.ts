// Cluster culling: every view's clusters against its frustum and normal cones, the camera's in two phases against
// occlusion, into the view's indirect draws.
import { figureCullModule } from "./figure-shadows";
import { hizReadModule } from "./hiz";
import { wgsl } from "./shader";
import { ARGS, DRAW, entry } from "./view";
import { SKIN_REACH } from "./world";
import { rasterWriteModule, sceneModule, viewModule } from "./wgsl";

/**
 * Cluster culling. `main` culls a view by its frustum and the clusters' normal cones (the sun's maps). The camera culls
 * in two phases against occlusion: `early` draws what passes this frame's frustum and was visible last frame; the
 * depth pyramid of that draw is built (hiz.ts); `late` tests everything in the frustum against it, keeps the answer as
 * next frame's visible set, and draws what is visible and was not drawn early. The pyramid holds only what really
 * drew this frame, so nothing late rejects can be visible: a stale set (a cut, a teleport, refs rebuilt) only moves
 * clusters from the early draw to the late one.
 *
 * A cluster it keeps goes to one of the view's draws (view.ts DRAW): by its sides, and by its instance's cover, whole
 * (drawn with no fragment that discards) or partial (the dither's). Its triangles are written as indices into the
 * draw's region of the view's indices (wgsl.ts `rasterModule`): each invocation allocates and writes its cluster.
 */
export const cullModule = wgsl("cull", /* wgsl */ `
// subset: 0 all, 1 the static map's casters (what never moves, and what stands still in open space: REF_STANDING),
// 2 the moving casters but the figures' tiles', 3 the
// figures' tiles' (figure-shadows.ts), 5 standing hardware
// alone (open space's static map), 6 subset 2 but standing hardware (open space's wider cascades, shadows.ts);
// occlusion: 1 when the camera culls in two phases. The moving casters' views also take the camera's frustum planes
// (receivers) and the way shadows fall (fall.xyz, away from the sun) down to the lowest surface they can land on
// (fall.w, a height); other views leave fall zero. regions, starts: each region's size and first triangle in the
// view's indices (view.ts REGION: single-sided, double-sided, glass).
struct CullParams {
  count: u32, cone: u32, subset: u32, occlusion: u32, receivers: array<vec4f, 6>, fall: vec4f, regions: vec4u, starts: vec4u,
}
@group(2) @binding(0) var<storage, read> refs: array<vec4u>;
@group(2) @binding(1) var<storage, read_write> indices: array<u32>;
// The view's draws and counts (view.ts ARGS).
@group(2) @binding(2) var<storage, read_write> args: array<atomic<u32>>;
@group(2) @binding(3) var<uniform> cull: CullParams;
// The camera's occlusion state: each ref's visibility last frame, and the depth pyramid.
@group(3) @binding(0) var<storage, read_write> seen: array<u32>;
@group(3) @binding(1) var hiz: texture_2d<f32>;
@group(3) @binding(2) var hizDepth: texture_depth_2d;

const REF_DOUBLE_SIDED = 1u;
const REF_NO_SHADOW = 2u;
const REF_DYNAMIC = 4u;
const REF_SKINNED = 8u;
const REF_TRANSPARENT = 16u;
const REF_STANDING = 32u;
const SKIN_REACH = ${SKIN_REACH};
const NO_DRAW = 0xffffffffu;
const DRAW_SINGLE_PARTIAL = ${DRAW.singlePartial}u;
const DRAW_DOUBLE_PARTIAL = ${DRAW.doublePartial}u;
const DRAW_GLASS = ${DRAW.glass}u;
const LATE = ${ARGS.late}u;
const TAKEN = ${ARGS.taken}u;
const COUNTS = ${ARGS.counts}u;

fn unpackCone(packed: u32) -> vec4f {
  let b = vec4i(i32(packed << 24u), i32(packed << 16u), i32(packed << 8u), i32(packed)) >> vec4u(24u);
  return vec4f(b) / 127.0;
}

/**
 * Whether a caster's shadow can land where the camera looks: its sphere swept away from the sun down to the lowest
 * surface is not wholly behind any of the camera's planes. Always true for a view without receivers.
 */
fn shadowSeen(center: vec3f, radius: f32) -> bool {
  let fall = cull.fall;
  if (fall.y >= 0.0) { return true; }
  let tip = center + fall.xyz * (max(center.y + radius - fall.w, 0.0) / -fall.y);
  for (var p = 0u; p < 6u; p++) {
    let plane = cull.receivers[p];
    if (max(dot(plane.xyz, center), dot(plane.xyz, tip)) + plane.w < -radius) { return false; }
  }
  return true;
}

/**
 * A ref's world bounding sphere (xyz centre, w radius), or radius -1 when the frustum, its shadow's reach or the normal
 * cone rejects it; and whether it draws partial: its instance's cover short of whole, so it draws through the
 * discarding fragment (visibility.ts \`fsCover\`).
 */
struct InView { sphere: vec4f, partial: bool }
fn inView(r: vec4u) -> InView {
  let none = InView(vec4f(-1.0), false);
  if (cull.subset != 0u) {
    if ((r.w & REF_NO_SHADOW) != 0u) { return none; }
    let moving = (r.w & REF_DYNAMIC) != 0u;
    // Subset 5 is open space's standing-only live map. Rooms retain the ordinary static subset.
    if (cull.subset == 5u) {
      if ((r.w & REF_STANDING) == 0u) { return none; }
    } else {
      if (!select(moving, !moving || (r.w & REF_STANDING) != 0u, cull.subset == 1u)) { return none; }
      if (cull.subset == 6u && (r.w & REF_STANDING) != 0u) { return none; }
      if (moving && (figureTileOf(r.x) != FIGURE_NO_TILE) != (cull.subset == 3u)) { return none; }
    }
  }
  let instance = instances[r.x];
  let c = clusterAt(r.y);
  let center = (instance.world * vec4f(c.sphere.xyz, 1.0)).xyz;
  let scale = max(length(instance.world[0].xyz), max(length(instance.world[1].xyz), length(instance.world[2].xyz)));
  let skinned = (r.w & REF_SKINNED) != 0u;
  // A posed cluster may have moved off its bind-pose bounds: widened, and never rejected by its cone.
  let radius = c.sphere.w * scale + select(0.0, SKIN_REACH, skinned);
  for (var p = 0u; p < 6u; p++) {
    let plane = view.planes[p];
    if (dot(plane.xyz, center) + plane.w < -radius) { return none; }
  }
  if (!shadowSeen(center, radius)) { return none; }
  let doubleSided = (r.w & REF_DOUBLE_SIDED) != 0u;
  if (cull.cone != 0u && !doubleSided && !skinned) {
    let cone = unpackCone(c.cone);
    if (cone.w < 1.0) {
      let axis = normalize((instance.world * vec4f(cone.xyz, 0.0)).xyz);
      if (view.eye.w != 0.0) {
        let d = center - view.eye.xyz;
        if (dot(d, axis) >= cone.w * length(d) + radius) { return none; }
      } else if (dot(view.forward.xyz, axis) >= cone.w) { return none; }
    }
  }
  return InView(vec4f(center, radius), !wholeCover(coverOf(instance)));
}

/** The draw a kept ref goes to (view.ts DRAW): glass, or by its sides and whether it draws partial (\`InView\`). */
fn drawOf(r: vec4u, partialView: bool) -> u32 {
  // The sun's maps draw glass that casts (its ref keeps REF_NO_SHADOW clear) with the opaque.
  if ((r.w & REF_TRANSPARENT) != 0u && cull.subset == 0u) { return DRAW_GLASS; }
  // The static map has no fragment stage: it takes its casters whole.
  let partial = cull.subset != 1u && partialView;
  return select(0u, 1u, (r.w & REF_DOUBLE_SIDED) != 0u) + select(0u, DRAW_SINGLE_PARTIAL, partial);
}

/** A draw's region of the view's indices (view.ts REGION). */
fn regionOf(d: u32) -> u32 { return select(d & 1u, 2u, d == DRAW_GLASS); }

/**
 * Room for \`total\` triangles in draw \`d\` of the phase: their first triangle in the draw's region, or NO_ROOM when
 * the region is full (it holds every triangle the view could draw, view.ts, so never in play). Whole cover fills a
 * region up from its start and partial cover down from its end, so a partial draw's first vertex moves down with each
 * room taken. With occlusion the late phase takes room after the early one's, from the early draw's count, and its
 * draws begin where the early ones end. Every draw keeps firstInstance zero.
 */
fn allocate(d: u32, total: u32, late: bool) -> u32 {
  let size = cull.regions[regionOf(d)];
  if (atomicAdd(&args[TAKEN + regionOf(d)], total) + total > size) { return NO_ROOM; }
  let early = d * 5u;
  // Glass draws in one phase (the late one, with occlusion), from the early draw: the forward pass's.
  let phased = cull.occlusion != 0u && d != DRAW_GLASS;
  let draw = select(early, LATE + early, late && phased);
  let taken = atomicAdd(&args[early], 3u * total) / 3u;
  if (draw != early) { atomicAdd(&args[draw], 3u * total); }
  if (d == DRAW_SINGLE_PARTIAL || d == DRAW_DOUBLE_PARTIAL) {
    atomicSub(&args[draw + 2u], 3u * total);
    if (phased && !late) {
      atomicSub(&args[LATE + early + 2u], 3u * total);
    }
    return size - taken - total;
  }
  if (phased && !late) {
    atomicAdd(&args[LATE + early + 2u], 3u * total);
  }
  return taken;
}

/** Draws ref \`refIndex\` in draw \`d\` of the phase (NO_DRAW: not at all), and counts its cluster and triangles. */
fn emit(refIndex: u32, d: u32, late: bool) {
  if (d == NO_DRAW) { return; }
  let cluster = refs[refIndex].y;
  let triangles = clusterAt(cluster).counts >> 8u;
  let at = allocate(d, triangles, late);
  if (at == NO_ROOM) { return; }
  atomicAdd(&args[COUNTS + select(0u, 1u, late)], 1u);
  atomicAdd(&args[COUNTS + select(2u, 3u, late)], triangles);
  writeTriangles(refIndex, cluster, at + cull.starts[regionOf(d)]);
}

/**
 * Whether the pyramid hides a sphere: its screen bounds (Mara and McGuire 2013, the tight rectangle of a perspective
 * sphere), padded a pixel for the jitter, read at the level where they span two or three cells; hidden when its
 * nearest point lies behind the farthest depth there. A sphere reaching the near plane is never hidden.
 */
fn hidden(sphere: vec4f) -> bool {
  let v = (view.view * vec4f(sphere.xyz, 1.0)).xyz;
  let c = vec3f(v.xy, -v.z);
  let r = sphere.w;
  let near = view.projection.z;
  if (c.z - r < near) { return false; }
  let cr = c * r;
  let czr2 = c.z * c.z - r * r;
  let vx = sqrt(c.x * c.x + czr2);
  let minX = (vx * c.x - cr.z) / (vx * c.z + cr.x);
  let maxX = (vx * c.x + cr.z) / (vx * c.z - cr.x);
  let vy = sqrt(c.y * c.y + czr2);
  let minY = (vy * c.y - cr.z) / (vy * c.z + cr.y);
  let maxY = (vy * c.y + cr.z) / (vy * c.z - cr.y);
  // Clip to pixels: x right, y down.
  let size = view.size.xy;
  let lo = clamp((vec2f(minX * view.projection.x, -maxY * view.projection.y) * 0.5 + 0.5) * size - 1.0, vec2f(0.0), size - 1.0);
  let hi = clamp((vec2f(maxX * view.projection.x, -minY * view.projection.y) * 0.5 + 0.5) * size + 1.0, vec2f(0.0), size - 1.0);
  let extent = max(hi.x - lo.x, hi.y - lo.y);
  let level = clamp(i32(ceil(log2(max(extent, 1.0)))) - 1, 0, hizLevels() - 1);
  let a = vec2i(lo);
  let b = vec2i(hi);
  let step = 1 << u32(level);
  var farthest = 1.0;
  // Cells of \`level\` from a's to b's: at most three a side by the level's choice (four guards the rounding).
  for (var y = 0; y < 4; y++) {
    let py = min(((a.y >> u32(level)) + y) << u32(level), b.y);
    for (var x = 0; x < 4; x++) {
      let px = min(((a.x >> u32(level)) + x) << u32(level), b.x);
      farthest = min(farthest, hizCell(vec2i(px, py), level));
      if (px == b.x) { break; }
    }
    if (py == b.y) { break; }
  }
  return near / (c.z - r) < farthest;
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  var d = NO_DRAW;
  if (id.x < cull.count) {
    let r = refs[id.x];
    let found = inView(r);
    if (found.sphere.w >= 0.0) { d = drawOf(r, found.partial); }
  }
  emit(id.x, d, false);
}

@compute @workgroup_size(64)
fn early(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  var d = NO_DRAW;
  if (i < cull.count) {
    let r = refs[i];
    let found = inView(r);
    // Without occlusion this is the only phase. Glass waits for the late phase: it writes no depth, so it only ever
    // needs testing, and the forward pass draws it from the whole list.
    if (found.sphere.w >= 0.0 && (cull.occlusion == 0u || (seen[i] != 0u && (r.w & REF_TRANSPARENT) == 0u))) {
      d = drawOf(r, found.partial);
    }
  }
  emit(i, d, false);
}

@compute @workgroup_size(64)
fn late(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  var d = NO_DRAW;
  var occluded = false;
  if (i < cull.count) {
    let r = refs[i];
    let found = inView(r);
    let drawn = found.sphere.w >= 0.0 && seen[i] != 0u && (r.w & REF_TRANSPARENT) == 0u;
    let visibleNow = found.sphere.w >= 0.0 && !hidden(found.sphere);
    seen[i] = select(0u, 1u, visibleNow);
    if (visibleNow && !drawn) { d = drawOf(r, found.partial); }
    occluded = found.sphere.w >= 0.0 && !visibleNow;
  }
  emit(i, d, true);
  if (occluded) { atomicAdd(&args[COUNTS + 4u], 1u); }
}
`, [viewModule, sceneModule, hizReadModule, figureCullModule, rasterWriteModule]);

/** The cull's own bindings (group 2) and the camera's occlusion state (group 3). */
export function cullLayouts(device: GPUDevice): { cull: GPUBindGroupLayout; occlusion: GPUBindGroupLayout } {
  return {
    cull: device.createBindGroupLayout({
      label: "cull",
      entries: [
        entry.buffer(0, "read-only-storage"), entry.buffer(1, "storage"), entry.buffer(2, "storage"), entry.buffer(3, "uniform"),
      ],
    }),
    occlusion: device.createBindGroupLayout({
      label: "occlusion",
      entries: [entry.buffer(0, "storage"), entry.texture(1, "unfilterable-float"), entry.texture(2, "depth")],
    }),
  };
}
