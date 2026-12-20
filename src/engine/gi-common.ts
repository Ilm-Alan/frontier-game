// The GI probes' shared sizes (rays per probe, octahedral map texels, dispatch rows) and the WGSL uniform layouts and
// helpers every GI shader shares.
import { wgsl } from "./shader";

export const RAYS_PER_PROBE = 64;
export const IRRADIANCE = 8;
export const DISTANCE = 12;
/** Dispatch rows: a batch's probes are laid out 256 to a row of workgroups. */
export const ROW = 256;
/** Bytes between two batches' uniforms (the dynamic offset's alignment). */
export const BATCH_STRIDE = 256;
/** The most rooms' maps (room-map.ts) the uniform names. */
export const ROOM_MAPS_MOST = 32;
/** Bytes of the uniform (`Gi`): four vec4, then each room's three. */
export const GI_BYTES = 64 + ROOM_MAPS_MOST * 48;

/**
 * The GI uniforms' layouts and the helpers every GI shader shares. Each shader declares its own `gi` binding; the
 * trace and update also declare `giBatch`.
 */
export const giCommonModule = wgsl("gi common", /* wgsl */ `
/**
 * A room whose map (room-map.ts) the bake holds: the point it was taken at and its box, with the room's turn about the
 * vertical (the cosine in at.w, the sine in lo.w: 1 and 0 where it stands as it was baked).
 */
struct GiRoom {
  at: vec4f,
  lo: vec4f,
  hi: vec4f,
}

struct Gi {
  origin: vec4f,      // xyz: the first probe; w: spacing (m)
  counts: vec4u,      // grid points along x, y, z; probes (active)
  atlas: vec4u,       // probe blocks per atlas row; where the probes' records start in giProbes (after the grid's slots); the rooms with maps; where the grid points' rooms start in giProbes (room-map.ts roomsNear)
  params: vec4f,      // -, max distance (m), surface bias (m), -
  rooms: array<GiRoom, ${ROOM_MAPS_MOST}>,
}

/** One sweep's dispatch over a probe list: which entries, how they blend, and their rays' rotation. */
struct GiBatch {
  rotation: mat4x4f,  // this batch's rotation of the ray directions
  batch: vec4u,       // first list entry, probes, ray instances, 1 to relocate and classify the probes
  params: vec4f,      // hysteresis, the share of a probe's buried score an update replaces, -, -
}

/** No probe at a grid point (its slot). */
const GI_NONE = 0xffffffffu;

fn giOctEncode(n: vec3f) -> vec2f {
  var p = n.xy / (abs(n.x) + abs(n.y) + abs(n.z));
  if (n.z < 0.0) { p = (1.0 - abs(p.yx)) * select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0)); }
  return p;
}

fn giOctDecode(e: vec2f) -> vec3f {
  var n = vec3f(e, 1.0 - abs(e.x) - abs(e.y));
  let t = max(-n.z, 0.0);
  n.x += select(t, -t, n.x >= 0.0);
  n.y += select(t, -t, n.y >= 0.0);
  return normalize(n);
}

fn giCoord(index: u32) -> vec3u {
  return vec3u(index % gi.counts.x, (index / gi.counts.x) % gi.counts.y, index / (gi.counts.x * gi.counts.y));
}
fn giIndex(c: vec3u) -> u32 { return c.x + gi.counts.x * (c.y + gi.counts.y * c.z); }
fn giPosition(c: vec3u) -> vec3f { return gi.origin.xyz + vec3f(c) * gi.origin.w; }

/** The top-left texel of a probe's block (its maps' \`interior\` texels a side plus a one-texel border) in the sparse atlas. */
fn giBlock(slot: u32, interior: u32) -> vec2u { return vec2u(slot % gi.atlas.x, slot / gi.atlas.x) * (interior + 2u); }
`);

/** The batch's ray directions (trace and update; each declares `giBatch`). */
export const giRaysModule = wgsl("gi rays", /* wgsl */ `
/** Ray \`i\` of \`n\` in this batch's rotated spherical Fibonacci set. */
fn giRayDirection(i: u32, n: u32) -> vec3f {
  let phi = 6.2831853 * fract(f32(i) * 0.6180339887);
  let cosTheta = 1.0 - (2.0 * f32(i) + 1.0) / f32(n);
  let sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));
  return normalize((giBatch.rotation * vec4f(cos(phi) * sinTheta, sin(phi) * sinTheta, cosTheta, 0.0)).xyz);
}
`, [giCommonModule]);
