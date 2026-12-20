// The GI update pass's shader: blends each traced probe's rays into its irradiance and distance maps (its block of the
// sparse atlases), and relocates and classifies the probe from them.
import { DISTANCE, IRRADIANCE, RAYS_PER_PROBE, ROW, giCommonModule, giRaysModule } from "./gi-common";
import { wgsl } from "./shader";

/** Relocation (RTXGI): a probe whose rays meet back faces this often is inside geometry. */
const BACKFACE_SHARE = 0.25;
/** A probe outside every room box whose rays miss everything this often is out in the void. */
const VOID_SHARE = 0.35;
/** Metres a probe keeps from the nearest front face, and how far it may move off its grid point (share of spacing). */
const MIN_FRONT_DISTANCE = 0.3;
const MAX_OFFSET = 0.45;

export const giUpdateModule = wgsl("gi update", /* wgsl */ `
@group(0) @binding(0) var<uniform> gi: Gi;
@group(0) @binding(2) var<storage, read> rays: array<vec4f>;
@group(0) @binding(3) var maps: texture_2d_array<f32>;
// The grid's slots, four to a vec4, then each probe's record (gi.ts giSampleModule), its floats' bits.
@group(0) @binding(5) var<storage, read_write> probes: array<vec4u>;
// One bit a grid point: set where it lies inside a room box itself, not only in the margin about one.
@group(0) @binding(6) var<storage, read> inside: array<u32>;
@group(0) @binding(7) var<uniform> giBatch: GiBatch;
@group(0) @binding(8) var mapsOut: texture_storage_2d_array<rgba16float, write>;

const RAYS = ${RAYS_PER_PROBE}u;
const BACKFACE_SHARE = ${BACKFACE_SHARE};
const VOID_SHARE = ${VOID_SHARE};
const MIN_FRONT_DISTANCE = ${MIN_FRONT_DISTANCE};
const MAX_OFFSET = ${MAX_OFFSET};

// The probe's rays and their directions, loaded once for every texel the workgroup blends.
var<workgroup> rayValues: array<vec4f, RAYS>;
var<workgroup> rayDirections: array<vec3f, RAYS>;

/** The direction of texel \`t\` of a probe's map with \`interior\` texels a side and a one-texel border: the border
 *  continues the octahedron across its edges, so it repeats the interior texel it mirrors. */
fn texelDirection(t: vec2u, interior: u32) -> vec3f {
  var oct = (vec2f(t) - 0.5) / f32(interior) * 2.0 - 1.0;
  if (abs(oct.x) > 1.0) { oct = vec2f(sign(oct.x) * (2.0 - abs(oct.x)), -oct.y); }
  if (abs(oct.y) > 1.0) { oct = vec2f(-oct.x, sign(oct.y) * (2.0 - abs(oct.y))); }
  return giOctDecode(clamp(oct, vec2f(-1.0), vec2f(1.0)));
}

/**
 * Moves and classifies probe \`index\` from this frame's rays (after RTXGI's relocation). Inside geometry (many back
 * faces) it steps out through the nearest back face; nearer a front face than MIN_FRONT_DISTANCE it steps straight
 * back from it to that distance; otherwise it drifts halfway back toward its grid point, as far as keeps it that far
 * from every face its rays met (so it settles, where the frames' rays differ a little, instead of hopping). A move
 * that would take it more than MAX_OFFSET of a cell from its grid point is refused. Its buried score (1 or more
 * switches it off) is its share of back faces over BACKFACE_SHARE, and outside the room boxes also its share of misses
 * over VOID_SHARE, eased in at the uniform's rate so a probe near the threshold does not flicker.
 */
fn relocate(index: u32, slot: u32) {
  var backfaces = 0u;
  var misses = 0u;
  var closestBack = 1e30;
  var closestBackRay = 0u;
  var closestFront = 1e30;
  var closestFrontRay = 0u;
  for (var r = 0u; r < RAYS; r++) {
    let t = rayValues[r].w;
    if (t < 0.0) {
      // The trace flags a back face with -0.2 × its distance.
      backfaces++;
      if (-5.0 * t < closestBack) { closestBack = -5.0 * t; closestBackRay = r; }
      continue;
    }
    if (t >= 1e4) { misses++; }
    if (t < closestFront) { closestFront = t; closestFrontRay = r; }
  }
  let record = gi.atlas.y + slot;
  let data = bitcast<vec4f>(probes[record]);
  var offset = data.xyz;
  var moved = offset;
  if (f32(backfaces) > BACKFACE_SHARE * f32(RAYS)) {
    moved = offset + rayDirections[closestBackRay] * (closestBack + MIN_FRONT_DISTANCE);
  } else if (closestFront < MIN_FRONT_DISTANCE) {
    moved = offset - rayDirections[closestFrontRay] * (MIN_FRONT_DISTANCE - closestFront);
  } else if (dot(offset, offset) > 0.0) {
    moved = offset - normalize(offset) * min((closestFront - MIN_FRONT_DISTANCE) * 0.5, length(offset));
  }
  let cell = moved / gi.origin.w;
  if (dot(cell, cell) < MAX_OFFSET * MAX_OFFSET) { offset = moved; }
  var buried = f32(backfaces) / (BACKFACE_SHARE * f32(RAYS));
  if (((inside[index >> 5u] >> (index & 31u)) & 1u) == 0u) { buried = max(buried, f32(misses) / (VOID_SHARE * f32(RAYS))); }
  probes[record] = bitcast<vec4u>(vec4f(offset, mix(data.w, min(buried, 2.0), giBatch.params.y)));
}

@compute @workgroup_size(${DISTANCE + 2}, ${DISTANCE + 2})
fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) local: vec3u, @builtin(local_invocation_index) thread: u32) {
  let slot = group.x + group.y * ${ROW}u;
  if (slot >= giBatch.batch.y) { return; }
  let entry = giBatch.batch.x + slot;
  let index = probes[gi.atlas.y + gi.counts.w + (entry >> 2u)][entry & 3u];
  let probe = probes[index >> 2u][index & 3u];
  if (thread < RAYS) {
    rayValues[thread] = rays[slot * RAYS + thread];
    rayDirections[thread] = giRayDirection(thread, RAYS);
  }
  workgroupBarrier();
  if (thread == 0u && giBatch.batch.w == 1u) { relocate(index, probe); }
  let hysteresis = giBatch.params.x;
  if (all(local.xy < vec2u(${IRRADIANCE + 2}u))) {
    let direction = texelDirection(local.xy, ${IRRADIANCE}u);
    var sum = vec3f(0.0);
    var weights = 0.0;
    for (var r = 0u; r < RAYS; r++) {
      // Back faces carry no light: the probe blends what it sees from the open side (RTXGI).
      let ray = rayValues[r];
      let w = select(max(dot(direction, rayDirections[r]), 0.0), 0.0, ray.w < 0.0);
      sum += ray.rgb * w;
      weights += w;
    }
    let texel = giBlock(probe, ${IRRADIANCE}u) + local.xy;
    let previous = textureLoad(maps, texel, 0, 0).rgb;
    textureStore(mapsOut, texel, 0, vec4f(mix(sum / max(weights, 1e-4), previous, hysteresis), 1.0));
  }
  let direction = texelDirection(local.xy, ${DISTANCE}u);
  var sum = vec2f(0.0);
  var weights = 0.0;
  for (var r = 0u; r < RAYS; r++) {
    let w = pow(max(dot(direction, rayDirections[r]), 0.0), 50.0);
    let distance = min(abs(rayValues[r].w), gi.params.y);
    sum += vec2f(distance, distance * distance) * w;
    weights += w;
  }
  let texel = giBlock(probe, ${DISTANCE}u) + local.xy;
  let previous = textureLoad(maps, texel, 1, 0).rg;
  textureStore(mapsOut, texel, 1, vec4f(mix(sum / max(weights, 1e-4), previous, hysteresis), 0.0, 0.0));
}
`, [giCommonModule, giRaysModule]);
