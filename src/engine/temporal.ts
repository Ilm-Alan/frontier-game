// Temporal upscaling from the jittered internal resolution to the display, and the bloom's first level.
import { wgsl } from "./shader";
import { gbufferModule } from "./gbuffer";
import { colorModule, viewModule } from "./wgsl";
import { entry } from "./view";

/**
 * The share of the frame (each side, of its width and of its height) over which the bloom's light falls evenly to
 * nothing at the frame's edge. The bloom sees only the frame: a bright source leaving it took its whole glare with its
 * last pixels, the glare over a third of the frame stepping out in a frame or two as the view turned past a lamp strip
 * (fabrication-assembly>FABRICATION_COURT and TRANSFER_PASSAGE>RECOVERY_DECK, following). Faded, its
 * glare eases out as it nears the edge; a narrower band (0.12, 0.18) or a smoothstep's steeper middle still stepped.
 */
export const BLOOM_EDGE = 0.25;

const STILL = { speed: [0.05, 0.25], own: 0.01, clear: 0.98, relief: 3e-5, repeat: 12, run: 16, cycle: 16, rearm: 8, floor: 1 / 256, depth: 512, match: 6 } as const;

/**
 * The current sample's share where an effect covers the 3 × 3, at full cover (the lit frame's alpha 0; it scales
 * with the cover). Particles, sprites and bolts carry no motion vectors, so their history is reprojected as if they sat
 * on what is behind them, and clipping to a neighbourhood the mote itself spans keeps most of it: at the ordinary
 * 6 % a drifting mote or a flying spark dragged a trail of its last 15 frames and blurred soft in stills. Mostly the
 * frame's own, an effect stays crisp where it is and leaves nothing where it was; it keeps a little jitter averaging
 * on its edges, and thin smoke over an edge (a small cover) barely changes that edge's blend.
 */
const EFFECT_BLEND = 0.65;

const EMITTER = { cycle: 16, near: 1, slip: 0.25 } as const;

export const taaModule = wgsl("taa", /* wgsl */ `
enable f16;

@group(2) @binding(0) var current: texture_2d<f32>;
@group(2) @binding(1) var depthTex: texture_depth_2d;
@group(2) @binding(2) var gbuffer: texture_2d_array<u32>;
@group(2) @binding(3) var history: texture_2d<f32>;
@group(2) @binding(4) var linearClamp: sampler;
@group(2) @binding(5) var output: texture_storage_2d<rgba16float, write>;
// x: 1 when history is valid, 0 when not; y: the frame's exposure, as the present pass applies it; z: a still
// pixel's history weight; w: 1 when the camera is as it was last frame (every sample's motion is then its own)
@group(2) @binding(6) var<uniform> taa: vec4f;
@group(2) @binding(7) var bloomOut: texture_storage_2d<rgba16float, write>;
// The emitter memory (EMITTER) the frame before and this frame's: the remembered depth's bits (f32 metres) over 10 low
// bits, the frames since its emitter was in the 3 × 3 plus one (0: none) in bits 0–4, and the frames since it was last
// missed, from 1 on the miss (0: none within a cycle), in bits 5–9.
@group(2) @binding(8) var emittersBefore: texture_2d<u32>;
@group(2) @binding(9) var emittersOut: texture_storage_2d<r32uint, write>;

fn toYCoCg(c: vec3f) -> vec3f {
  return vec3f(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}
fn fromYCoCg(c: vec3f) -> vec3f { return vec3f(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
/** Karis's tonemapped weighting keeps a lone bright sample from ringing through the history. */
fn compress(c: vec3f) -> vec3f { return c / (1.0 + max(c.r, max(c.g, c.b))); }
fn expand(c: vec3f) -> vec3f { return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-4); }
/** A swing's level in the record: 1 a doubling, from 2^(−6) of compressed display luma (level 1) to 1 (7). */
fn swingLevel(e: f32) -> u32 { return u32(clamp(ceil(log2(max(e, 1e-30))) + 7.0, 0.0, 7.0)); }
fn swingOf(level: u32) -> f32 { return select(0.0, exp2(f32(level) - 7.0), level > 0u); }
/** Compressed scene light (\`compress\`) as compressed display light, at the frame's exposure \`e\`. */
fn displayed(x: vec3f, e: f32) -> vec3f { return x * e / (1.0 + max(x.r, max(x.g, x.b)) * (e - 1.0)); }
/** A reversed depth's key in the record (STILL): \`depth\`ths of an octave, wrapped to 13 bits. */
fn depthKey(d: f32) -> u32 { return u32(i32(floor(log2(max(d, 1e-30)) * ${STILL.depth}.0))) & 8191u; }
/** The lit frame's sample at \`p\`; black where a pass left it NaN or infinite (it covers nothing: alpha 1). */
fn litAt(p: vec2i) -> vec4f {
  let lit = textureLoad(current, p, 0);
  return select(lit, vec4f(0.0, 0.0, 0.0, 1.0), any((bitcast<vec4u>(lit) & vec4u(0x7fffffffu)) >= vec4u(0x7f800000u)));
}

/**
 * The samples a workgroup's 8 × 8 display pixels draw on, two past each one's nearest (the 3 × 3, and the 5 × 5 whose
 * depths say relief, STILL): at most 8·s + 5 a side at an internal scale s ≤ 1 (the internal image is never
 * larger than the display), compressed (rgb), with their depths (a), the depth's last bit set where an effect covers
 * the sample (STILL.clear) and the bit before it where the sample moves on its own: at most a 2⁻²² part of the depth,
 * far under any test of it. The outer ring, read for relief alone, is left empty here.
 */
var<workgroup> tile: array<vec4f, 169>;
/** Each of those samples' effect cover (1 − the lit frame's alpha). */
var<workgroup> tileCover: array<f32, 169>;
/** Each of those samples' reversed depth where it emits and stands still in the world (EMITTER), else 0; the 3 × 3's alone. */
var<workgroup> tileEmitter: array<f32, 169>;
/**
 * Every one of those samples' reversed depths, the two marks cleared, on their own for relief: its 25 a pixel read out
 * of \`tile\`'s vectors took a sixth of the pass (M4, 3024 × 1964).
 */
var<workgroup> tileDepth: array<f32, 169>;
/** The workgroup's results, as the history holds them, for the bloom's 4 × 4 cells. */
var<workgroup> resolved: array<vec3<f16>, 64>;

/** A display pixel's centre in the jittered sample grid. */
fn gridAt(pixel: vec2f, outSize: vec2f) -> vec2f { return (pixel + 0.5) / outSize * view.size.xy - 0.5 - view.jitter.xy; }

/** A point still in the world, at internal pixel \`at\` and reversed depth \`depth\`: its clip position now and the frame before. */
struct Carried { now: vec4f, then: vec4f }
fn carried(at: vec2f, depth: f32) -> Carried {
  let ndc = vec2f(at.x * view.size.z * 2.0 - 1.0, 1.0 - at.y * view.size.w * 2.0);
  let h = view.invViewProj * vec4f(ndc, depth, 1.0);
  let spot = vec4f(h.xyz / h.w, 1.0);
  return Carried(view.viewProjNoJitter * spot, view.prevViewProjNoJitter * spot);
}
/** The eye's own move across the screen (uv) at that point. */
fn eyeMotion(at: vec2f, depth: f32) -> vec2f {
  let c = carried(at, depth);
  return (c.now.xy / c.now.w - c.then.xy / c.then.w) * vec2f(0.5, -0.5);
}
/** linearDepth's inverse: the reversed depth \`metres\` from the camera. */
fn reversedDepth(metres: f32) -> f32 {
  if (view.eye.w != 0.0) { return view.projection.z / metres; }
  return (view.forward.w - metres) / (view.forward.w - view.projection.z);
}

fn catmullRom(uv: vec2f, size: vec2f) -> vec3f {
  let position = uv * size;
  let center = floor(position - 0.5) + 0.5;
  let f = position - center;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let tc0 = (center - 1.0) / size;
  let tc3 = (center + 2.0) / size;
  let tc12 = (center + w2 / w12) / size;
  var c = textureSampleLevel(history, linearClamp, vec2f(tc12.x, tc0.y), 0.0).rgb * (w12.x * w0.y);
  c += textureSampleLevel(history, linearClamp, vec2f(tc0.x, tc12.y), 0.0).rgb * (w0.x * w12.y);
  c += textureSampleLevel(history, linearClamp, vec2f(tc12.x, tc12.y), 0.0).rgb * (w12.x * w12.y);
  c += textureSampleLevel(history, linearClamp, vec2f(tc3.x, tc12.y), 0.0).rgb * (w3.x * w12.y);
  c += textureSampleLevel(history, linearClamp, vec2f(tc12.x, tc3.y), 0.0).rgb * (w12.x * w3.y);
  let weight = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return max(c / weight, vec3f(0.0));
}

/**
 * The bloom's first level, from the workgroup's results: each 4 × 4 cell's mean, its 2 × 2 quads weighed by Karis's
 * luminance weight so a lone bright pixel does not bloom, faded to nothing over the frame's edge band (BLOOM_EDGE).
 */
fn seedBloom(group: vec2u, lane: u32) {
  if (lane >= 4u) { return; }
  let cell = vec2u(lane & 1u, lane >> 1u);
  var sum = vec3f(0.0);
  var weights = 0.0;
  for (var q = 0u; q < 4u; q++) {
    let corner = cell * 4u + vec2u(q & 1u, q >> 1u) * 2u;
    let i = corner.x + corner.y * 8u;
    let quad = (vec3f(resolved[i]) + vec3f(resolved[i + 1u]) + vec3f(resolved[i + 8u]) + vec3f(resolved[i + 9u])) * 0.25;
    let w = 1.0 / (1.0 + luminance(quad));
    sum += quad * w;
    weights += w;
  }
  let texel = group * 2u + cell;
  let size = textureDimensions(bloomOut);
  let cellAt = (vec2f(texel) + 0.5) / vec2f(size);
  let edge = clamp(min(cellAt, 1.0 - cellAt) / ${BLOOM_EDGE}, vec2f(0.0), vec2f(1.0));
  if (all(texel < size)) { textureStore(bloomOut, texel, vec4f(sum / weights * edge.x * edge.y, 1.0)); }
}

@compute @workgroup_size(8, 8)
fn plain(
  @builtin(global_invocation_id) id: vec3u, @builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) lane: u32,
) {
  let outSize = view.jitter.zw;
  let maxPixel = vec2i(view.size.xy) - 1;
  // Threads past the display's edge stand in for its last pixel, so the bloom's cells there repeat it.
  let pixel = min(id.xy, vec2u(outSize) - 1u);
  let at = gridAt(vec2f(pixel), outSize);
  let below = floor(at);
  let corner = clamp(vec2i(below), vec2i(0), maxPixel);
  let far = clamp(vec2i(below) + 1, vec2i(0), maxPixel);
  let f = at - below;
  let top = mix(litAt(corner).rgb, litAt(vec2i(far.x, corner.y)).rgb, f.x);
  let bottom = mix(litAt(vec2i(corner.x, far.y)).rgb, litAt(far).rgb, f.x);
  let color = expand(compress(mix(top, bottom, f.y)));
  if (all(id.xy == pixel)) { textureStore(output, vec2i(pixel), vec4f(color, 0.0)); }
  resolved[lane] = vec3<f16>(color);
  workgroupBarrier();
  seedBloom(group.xy, lane);
}

@compute @workgroup_size(8, 8)
fn main(
  @builtin(global_invocation_id) id: vec3u, @builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) lane: u32,
) {
  let outSize = view.jitter.zw;
  let inSize = view.size.xy;
  let maxPixel = vec2i(inSize) - 1;
  let exposure = taa.y;
  let frame = u32(view.projection.w);
  // The neighbourhoods of the workgroup's first to last pixel's nearest samples, the 64 threads taking them in turn
  // along the rows, so none loads more than three at a scale of 1 (a row's index is told by its reciprocal: within 0.05
  // of none of its integers, the floor is exact).
  let origin = vec2i(round(gridAt(vec2f(group.xy * 8u), outSize))) - 2;
  let extent = vec2i(round(gridAt(vec2f(group.xy * 8u + 7u), outSize))) + 3 - origin;
  let across = 1.0 / f32(extent.x);
  for (var i = i32(lane); i < extent.x * extent.y; i += 64) {
    let y = i32((f32(i) + 0.5) * across);
    let x = i - y * extent.x;
    let p = clamp(origin + vec2i(x, y), vec2i(0), maxPixel);
    let depth = textureLoad(depthTex, p, 0);
    tileDepth[i] = bitcast<f32>(bitcast<u32>(depth) & ~3u);
    // The outer ring is only read for its depth (relief).
    if (x == 0 || y == 0 || x == extent.x - 1 || y == extent.y - 1) { continue; }
    let lit = litAt(p);
    let covered = select(0u, 1u, lit.a < ${STILL.clear});
    // With a stationary camera, unchanged geometry has exactly zero motion (material.ts). Even sub-.01px tumbles
    // must restart STILL: held, a rock's changing facets/silhouette left layered afterimages. A moving view's nearest
    // sample is told from the camera's below, with STILL.own allowing reconstruction roundoff.
    var moving = 0u;
    var emitter = 0.0;
    if (depth > 0.0) {
      let emits = gbufferColor(gbuffer, p).a > 0.0;
      if (emits || taa.w > 0.5) {
        let motion = gbufferMotion(gbuffer, p);
        if (taa.w > 0.5) { moving = select(0u, 2u, any(motion != vec2f(0.0))); }
        // Only an emitter still in the world is remembered (EMITTER.slip).
        if (emits && length((motion - eyeMotion(vec2f(p) + 0.5, depth)) * outSize) <= ${EMITTER.slip}) { emitter = depth; }
      }
    }
    tileEmitter[i] = emitter;
    tile[i] = vec4f(compress(lit.rgb), bitcast<f32>((bitcast<u32>(depth) & ~3u) | moving | covered));
    tileCover[i] = clamp(1.0 - lit.a, 0.0, 1.0);
  }
  workgroupBarrier();
  // Threads past the display's edge stand in for its last pixel, so the bloom's cells there repeat it.
  let pixel = min(id.xy, vec2u(outSize) - 1u);
  let uv = (vec2f(pixel) + 0.5) / outSize;
  let at = gridAt(vec2f(pixel), outSize);
  let base = vec2i(round(at));
  // A sample weighs exp(−2.29 d²) by its distance d from this pixel's centre in display pixels: d² is the sum of its
  // axes' squares, so the weight is a column's weight times a row's. Measured in the samples' own spacing, a display
  // drawn at half its pixels a side settled on the scene blurred two display pixels wide however long it was held.
  let upscale = outSize / inSize;
  let columns = (vec3f(clamp(base.x + vec3i(-1, 0, 1), vec3i(0), vec3i(maxPixel.x))) - at.x) * upscale.x;
  let rows = (vec3f(clamp(base.y + vec3i(-1, 0, 1), vec3i(0), vec3i(maxPixel.y))) - at.y) * upscale.y;
  let wx = exp(-2.29 * columns * columns);
  let wy = exp(-2.29 * rows * rows);
  var sum = vec3f(0.0);
  var weightSum = 0.0;
  var m1 = vec3f(0.0);
  var m2 = vec3f(0.0);
  var closest = 0.0;
  var closestPixel = base;
  var covered = 0u;
  var cover = 0.0;
  // The nearest sample of the 3 × 3 moving on its own (0 when none does), and the farthest short of the sky (tested
  // only when one is: \`closest\` > 0).
  var mover = 0.0;
  var farthest = 3.4e38;
  // The nearest emitting sample of the 3 × 3 (0 when none emits: EMITTER).
  var emitter = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let q = base + vec2i(x, y);
      let index = (q.x - origin.x) + (q.y - origin.y) * extent.x;
      let t = tile[index];
      let marks = bitcast<u32>(t.a);
      covered |= marks & 1u;
      cover = max(cover, tileCover[index]);
      mover = max(mover, select(0.0, t.a, (marks & 2u) != 0u));
      emitter = max(emitter, tileEmitter[index]);
      farthest = min(farthest, select(3.4e38, t.a, t.a > 0.0));
      let c = t.rgb;
      let w = wx[x + 1] * wy[y + 1];
      sum += c * w;
      weightSum += w;
      let ycocg = toYCoCg(c);
      m1 += ycocg;
      m2 += ycocg * ycocg;
      if (t.a > closest) { closest = t.a; closestPixel = clamp(q, vec2i(0), maxPixel); }
    }
  }
  let sample = sum / max(weightSum, 1e-4);
  let mean = m1 / 9.0;
  let sigma = sqrt(max(m2 / 9.0 - mean * mean, vec3f(0.0)));
  // Relief (STILL): the 5 × 5's reversed depths, affine across a plane (so the middle one is their mean), off one; or
  // the sky. Written out: as a loop the sum took a quarter millisecond more of a sky's frame.
  let centre = (base.x - origin.x) + (base.y - origin.y) * extent.x;
  let row = extent.x;
  let around = tileDepth[centre - 2 * row - 2] + tileDepth[centre - 2 * row - 1] + tileDepth[centre - 2 * row] + tileDepth[centre - 2 * row + 1] + tileDepth[centre - 2 * row + 2]
    + tileDepth[centre - row - 2] + tileDepth[centre - row - 1] + tileDepth[centre - row] + tileDepth[centre - row + 1] + tileDepth[centre - row + 2]
    + tileDepth[centre - 2] + tileDepth[centre - 1] + tileDepth[centre] + tileDepth[centre + 1] + tileDepth[centre + 2]
    + tileDepth[centre + row - 2] + tileDepth[centre + row - 1] + tileDepth[centre + row] + tileDepth[centre + row + 1] + tileDepth[centre + row + 2]
    + tileDepth[centre + 2 * row - 2] + tileDepth[centre + 2 * row - 1] + tileDepth[centre + 2 * row] + tileDepth[centre + 2 * row + 1] + tileDepth[centre + 2 * row + 2];
  let middle = tileDepth[centre];
  let relief = middle == 0.0 || abs(around - 25.0 * middle) > ${STILL.relief} * middle;
  let motion = gbufferMotion(gbuffer, closestPixel);
  let previousUv = uv - motion;
  var result = sample;
  var record = 0.0;
  var memory = select(0u, (bitcast<u32>(linearDepth(emitter)) & ~1023u) | 1u, emitter > 0.0);
  if (taa.x > 0.0 && all(previousUv > vec2f(0.0)) && all(previousUv < vec2f(1.0))) {
    let previousTexel = clamp(vec2i(previousUv * outSize), vec2i(0), vec2i(outSize) - 1);
    let historyTexel = textureLoad(history, previousTexel, 0);
    let remembered = textureLoad(emittersBefore, previousTexel, 0).x;
    let unseen = remembered & 31u;
    let sinceMiss = (remembered >> 5u) & 31u;
    let watched = emitter == 0.0 && unseen > 0u && unseen < ${EMITTER.cycle}u;
    // The 3 × 3's nearest sample in clip space now and in the frame before, for a moving view or a remembered emitter.
    var now = vec4f(0.0, 0.0, 0.0, 1.0);
    var then = vec4f(0.0, 0.0, 0.0, 1.0);
    if (closest > 0.0 && (taa.w < 0.5 || watched)) {
      let c = carried(vec2f(closestPixel) + 0.5, closest);
      now = c.now;
      then = c.then;
    }
    // An emitter remembered here, missed by every sample this frame and hidden by none (EMITTER): its depth (m) the
    // frame before against the nearest sample's then (the sky hides nothing), carried on by that sample's change; and
    // still where this pixel's history is read from, within \`slip\`.
    let emitterThen = bitcast<f32>(remembered & ~1023u);
    let missed = watched && (closest == 0.0 || then.w >= emitterThen - ${EMITTER.near})
      && length((eyeMotion(vec2f(closestPixel) + 0.5, reversedDepth(emitterThen)) - motion) * outSize) <= ${EMITTER.slip};
    // Seen again within a jitter cycle of a miss, the face is still one the jitter keeps missing.
    let missedLately = emitter > 0.0 && unseen > 0u && unseen <= ${EMITTER.cycle}u && sinceMiss > 0u && sinceMiss < ${EMITTER.cycle}u;
    if (missed) { memory = (bitcast<u32>(emitterThen + now.w - then.w) & ~1023u) | (1u << 5u) | (unseen + 1u); }
    else if (missedLately) { memory |= (sinceMiss + 1u) << 5u; }
    let intermittent = missed || missedLately;
    // Exact rest addresses this output pixel's centre. Keep every represented motion on the filtered path.
    var historyColor = historyTexel.rgb;
    if (any(motion != vec2f(0.0))) { historyColor = catmullRom(previousUv, outSize); }
    let past = compress(historyColor);
    let pastYCoCg = toYCoCg(past);
    let kept = historyTexel.a;
    // On a moving view, the nearest sample's own motion: its motion past the camera's own move at its depth.
    if (taa.w < 0.5 && closest > 0.0
      && length((motion - (now.xy / now.w - then.xy / then.w) * vec2f(0.5, -0.5)) * outSize) > ${STILL.own}) { mover = closest; }
    let speed = length(motion * outSize);
    let still = select(1.0 - smoothstep(${STILL.speed[0]}, ${STILL.speed[1]}, speed), 0.0, mover > 0.0 || covered != 0u);
    // The swing record (STILL), an f16's bits past those f16 keeps for zero, subnormals and infinity (61440 values):
    // ((ticks the swings have kept their way × 17 + its age, the frames held to 16) × 8 + the flags (1: the
    // last swing rose; 2: rises repeat; 4: falls repeat)) × 64 + the rise's level × 8 + the fall's (to 101 × 512). A
    // record own motion reset is 102 × 512, past any run and age, + the key of the depth that moved: its nearest moving
    // sample's reversed depth in \`depth\`ths of an octave, wrapped to 13 bits (depthKey).
    let bits = pack2x16float(vec2f(kept, 0.0)) & 0xffffu;
    let low = bits & 0x7fffu;
    let word = select(0u, (bits >> 15u) * 30720u + low - 0x400u, low >= 0x400u);
    let moved = word >= ${102 * 512}u;
    // What moved has stopped here: the 3 × 3's nearest or farthest sample (what a mover passing in front or behind
    // leaves) is at the depth that moved, within \`match\` steps.
    let near = (depthKey(closest) - (word - ${102 * 512}u)) & 8191u;
    let far = (depthKey(farthest) - (word - ${102 * 512}u)) & 8191u;
    let stopped = moved && closest > 0.0 && (near <= ${STILL.match}u || near >= ${8192 - STILL.match}u || far <= ${STILL.match}u || far >= ${8192 - STILL.match}u);
    let v = select(word, 0u, moved);
    let run = (v >> 9u) / 17u;
    let age = (v >> 9u) % 17u;
    let flags = (v >> 6u) & 7u;
    let riseLevel = (v >> 3u) & 7u;
    let fallLevel = v & 7u;
    let rise = swingOf(riseLevel);
    let fall = swingOf(fallLevel);
    // The swing, in display light: a dark face's flicker counts as a bright one's.
    let apart = toYCoCg(displayed(sample, exposure)).x - toYCoCg(displayed(past, exposure)).x;
    let rose = apart > 0.0;
    let ratio = abs(apart) / max(select(fall, rise, rose), 1e-30);
    // A swing that turns back repeats its way's record if comparable to it over relief; one far past it, or a run of
    // one way past a jitter cycle (a shadow arriving), repeats nothing.
    let comparable = relief && ratio >= ${1 / STILL.repeat} && ratio <= ${STILL.repeat}.0;
    let turned = apart != 0.0 && rose != ((flags & 1u) != 0u);
    let nextRun = select(min(run + select(0u, 1u, (frame & 3u) == 0u), ${STILL.run / 4 + 1}u), 0u, turned);
    let within = nextRun <= ${STILL.run / 4}u;
    var nextUp = (flags & 2u) != 0u && within;
    var nextDown = (flags & 4u) != 0u && within;
    if (rose) { nextUp = select(nextUp && ratio <= ${STILL.repeat}.0, comparable, turned); }
    if (apart < 0.0) { nextDown = select(nextDown && ratio <= ${STILL.repeat}.0, comparable, turned); }
    let fade = select(0u, 1u, (frame & 7u) == 0u);
    let level = swingLevel(abs(apart));
    let nextRise = max(riseLevel - min(riseLevel, fade), select(0u, level, rose));
    let nextFall = max(fallLevel - min(fallLevel, fade), select(0u, level, apart < 0.0));
    let lastRose = select((flags & 1u) != 0u, rose, apart != 0.0);

    let emitterHeld = still >= 1.0 && intermittent;
    let held = emitterHeld || (still >= 1.0 && (nextUp || nextDown || (relief && age < ${STILL.cycle}u)));
    let rearmed = held && !emitterHeld && age >= ${STILL.cycle}u && (flags & 6u) == 0u;
    let since = select(age, ${STILL.rearm}u, rearmed || (held && stopped));
    let nextAge = select(age, min(since + 1u, ${STILL.cycle}u), held);
    let marked = mover > 0.0 && covered == 0u;
    let next = select(((((nextRun * 17u + nextAge) << 3u) | select(0u, 1u, lastRose) | select(0u, 2u, nextUp) | select(0u, 4u, nextDown)) << 6u)
      | (nextRise << 3u) | nextFall, ${102 * 512}u + depthKey(mover), marked);
    let top = select(0u, 1u, next >= 30720u);
    record = select(0.0, unpack2x16float((top << 15u) | (next - top * 30720u + 0x400u)).x, still > 0.0 || marked);
    let offset = pastYCoCg - mean;
    let extent = sigma * 1.25 + 1e-4;
    let reach = max(abs(offset.x) / extent.x, max(abs(offset.y) / extent.y, abs(offset.z) / extent.z));
    // A missed emitter's light (EMITTER) stays; a history darker than the samples is clipped as ever.
    let keep = missed && offset.x > 0.0;
    let clipped = fromYCoCg(select(pastYCoCg, mean + offset / reach, reach > 1.0 && (!held || rearmed || taa.w < 0.5) && !keep));
    // Samples near this pixel's centre count more, so a pixel no sample fell near this frame keeps its history. Unheld,
    // a frame is blended by its samples' weight itself: a display drawn at fewer pixels has fewer samples near each of
    // its pixels a frame, and averages as many of them over more frames (blended at one rate whatever fell near, its
    // edges shimmered at rest). A moving view trusts the history less, but for an emitter the jitter keeps missing
    // (EMITTER), whose phases a jitter cycle averages. Held (a running mean), a frame counts by its weight over what
    // a frame brings on average: the weight's integral over the display's pixels a sample stands for.
    let confidence = weightSum * 2.29 / 3.14159265 * upscale.x * upscale.y;
    // A held pixel's running mean counts its own frames until it is a jitter cycle old, then the view's. Its history
    // counts for a frame within a cycle of the view stopping (a moving view's mean, sound); otherwise not at all after
    // a reset (a mote's cover left it clipped, or the mote's own light in it).
    let frames = select(taa.z, min(f32(since) + select(0.0, 1.0, taa.z < ${2 * STILL.cycle}.0), taa.z), since < ${STILL.cycle}u);
    let alpha = select(min((0.03 + select(speed * 0.0073, 0.0, intermittent)) * weightSum, 0.5),
      max(confidence / (frames + confidence), ${STILL.floor} * min(confidence, 1.0)), held);
    // An effect's own pixels, and those it just left, take mostly this frame (EFFECT_BLEND).
    result = mix(clipped, sample, max(alpha, ${EFFECT_BLEND} * cover));
  }
  let color = expand(result);
  if (all(id.xy == pixel)) {
    textureStore(output, vec2i(pixel), vec4f(color, record));
    textureStore(emittersOut, vec2i(pixel), vec4u(memory, 0u, 0u, 0u));
  }

  // The bloom's first level, from every thread's result.
  resolved[lane] = vec3<f16>(color);
  workgroupBarrier();
  seedBloom(group.xy, lane);
}
`, [viewModule, colorModule, gbufferModule]);

/** The temporal pass's own bindings (group 2). */
export function temporalLayout(device: GPUDevice): GPUBindGroupLayout {
  return device.createBindGroupLayout({
    label: "taa",
    entries: [
      entry.texture(0, "unfilterable-float"), entry.texture(1, "depth"), entry.texture(2, "uint", "2d-array"), entry.texture(3), entry.sampler(4),
      entry.storage(5, "rgba16float"), entry.buffer(6, "uniform"), entry.storage(7, "rgba16float"),
      entry.texture(8, "uint"), entry.storage(9, "r32uint"),
    ],
  });
}
