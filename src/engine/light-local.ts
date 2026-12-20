// The local light record and its evaluation (lights.ts): segment, reach, cone and room fences, shaded diffuse, specular and in-scattered.
import { BEAM_WGSL, beamPattern } from "./lamp-beam";
import { wgsl } from "./shader";

export const MAX_LIGHTS = 2048;
/** WGSL `LocalLight`: eight vec4. */
export const LOCAL_LIGHT_FLOATS = 32;

/** The largest emitter a lamp has: its radius plus half its length (m). */
const COMPACT = 0.25;
/** The shortest reach of a shadowing lamp (m). */
const LAMP_REACH = 2.5;
/** The reach from which a light of any size is a floodlight, and shadows (m). */
const FLOOD_REACH = 8;

export function shadowLight(records: Float32Array, offset: number): boolean {
  const reach = records[offset + 3]!;
  const size = records[offset + 7]! + Math.hypot(records[offset + 8]!, records[offset + 9]!, records[offset + 10]!);
  return (reach >= FLOOD_REACH || (reach >= LAMP_REACH && size <= COMPACT))
    && (records[offset + 4]! > 0 || records[offset + 5]! > 0 || records[offset + 6]! > 0);
}

/** Unoccluded incident light at a receiver, using the shader's segment, cone and reach model. No receiver normal is assumed. */
export function lightInfluence(records: Float32Array, o: number, x: number, y: number, z: number): number {
  const ax = records[o + 8]!, ay = records[o + 9]!, az = records[o + 10]!;
  const px = records[o]! - x, py = records[o + 1]! - y, pz = records[o + 2]! - z;
  const aa = ax * ax + ay * ay + az * az;
  const t = Math.max(-1, Math.min(1, -(px * ax + py * ay + pz * az) / Math.max(aa, 1e-8)));
  const dx = px + ax * t, dy = py + ay * t, dz = pz + az * t;
  const d = Math.hypot(dx, dy, dz), reach = records[o + 3]!;
  if (d >= reach || reach <= 0) return 0;
  let pattern = 1;
  const nx = records[o + 12]!, ny = records[o + 13]!, nz = records[o + 14]!;
  if (nx * nx + ny * ny + nz * nz >= 0.5 && d > 1e-4) {
    const c = -(nx * dx + ny * dy + nz * dz) / d, wrap = records[o + 11]!, cone = records[o + 15]!;
    pattern = cone > -1.5 ? beamPattern(c, cone, wrap) : Math.max(0, Math.min(1, (c + wrap) / (1 + wrap)));
  }
  if (pattern <= 0) return 0;
  const x0 = px - ax, y0 = py - ay, z0 = pz - az, x1 = px + ax, y1 = py + ay, z1 = pz + az;
  const d0 = Math.max(Math.hypot(x0, y0, z0), 1e-4), d1 = Math.max(Math.hypot(x1, y1, z1), 1e-4);
  const facing = d > 1e-4 ? Math.max(0, ((dx * x0 + dy * y0 + dz * z0) / d0 + (dx * x1 + dy * y1 + dz * z1) / d1) / (2 * d)) : 1;
  const radius = records[o + 7]!, window = 1 - (d / reach) ** 4;
  const irradiance = 2 * facing / Math.max(d0 * d1 + x0 * x1 + y0 * y1 + z0 * z1 + 2 * radius * radius, 1e-8);
  return (records[o + 4]! * 0.2126 + records[o + 5]! * 0.7152 + records[o + 6]! * 0.0722) * irradiance * pattern * window * window;
}

/**
 * The light record and its evaluation, shared by every shader that shades with the lights. Each declares its own
 * `localLights: array<LocalLight>` binding.
 */
export const localLightModule = wgsl("local light", /* wgsl */ `
struct LocalLight {
  position: vec4f,  // the segment's middle; w: reach (m)
  color: vec4f,     // rgb: irradiance at 1 m straight out of its face; w: radius (m)
  axis: vec4f,      // half the segment; w: wrap (how far its light reaches past the hemisphere it faces), or a beam's focus
  normal: vec4f,    // the way it faces, zero for every way; w: cos of its beam's outer half-angle, -2 without one
  boxMin: vec4f,    // the room it lights; w: the fade past it (m), negative for a light that moves
  boxMax: vec4f,    // w: its lamp shadow's slot plus one, 0 without
  leftMin: vec4f,   // the room a moving light lit before it crossed into this one, fading out; w: that room's weight
  leftMax: vec4f,   // w: its own room's weight, fading in after a crossing (1 for a light that never crossed)
}

/** The point on light \`l\`'s segment nearest P. */
fn lightNearest(l: LocalLight, P: vec3f) -> vec3f {
  let a = l.position.xyz - l.axis.xyz;
  let ab = 2.0 * l.axis.xyz;
  let t = clamp(dot(P - a, ab) / max(dot(ab, ab), 1e-8), 0.0, 1.0);
  return a + ab * t;
}

/**
 * Whether a light with this \`position\` (w: reach) and \`axis\` cannot reach P: read before the rest of its record, so
 * the many lights of a cluster that fall short cost two loads. \`N\` (zero for none) also drops a light wholly behind
 * the surface's plane.
 */
fn lightMisses(position: vec4f, axis: vec4f, radius: f32, P: vec3f, N: vec3f) -> bool {
  let a = position.xyz - axis.xyz;
  let ab = 2.0 * axis.xyz;
  let t = clamp(dot(P - a, ab) / max(dot(ab, ab), 1e-8), 0.0, 1.0);
  let toPoint = P - (a + ab * t);
  if (dot(toPoint, toPoint) >= position.w * position.w) { return true; }
  return dot(N, position.xyz - P) < -(length(axis.xyz) + radius);
}

/** How much of a light fenced by the box \`lo\`–\`hi\` reaches P: whole inside it, fading out over \`fade\` past it. */
fn lightFence(lo: vec3f, hi: vec3f, fade: f32, P: vec3f) -> f32 {
  let outside = length(max(max(lo - P, P - hi), vec3f(0.0)));
  return clamp(1.0 - outside / fade, 0.0, 1.0);
}

/**
 * How much of the light reaches P, \`d\` from its segment: inside its reach and its rooms, all fading out. A light that
 * crossed into another room lights each of the two by that room's weight.
 */
fn lightReach(l: LocalLight, P: vec3f, d: f32) -> f32 {
  let x = d / l.position.w;
  let window = clamp(1.0 - x * x * x * x, 0.0, 1.0);
  let fade = abs(l.boxMin.w);
  var fence = l.leftMax.w * lightFence(l.boxMin.xyz, l.boxMax.xyz, fade, P);
  if (l.leftMin.w > 0.0) { fence = max(fence, l.leftMin.w * lightFence(l.leftMin.xyz, l.leftMax.xyz, fade, P)); }
  return window * window * fence;
}

${BEAM_WGSL}
/** The emitter's light leaving along unit \`out\`: its face's cosine widened by its wrap, or its beam's (lamp-beam.ts). */
fn lightPattern(l: LocalLight, out: vec3f) -> f32 {
  let n = l.normal.xyz;
  if (dot(n, n) < 0.5) { return 1.0; }
  let c = dot(n, out);
  if (l.normal.w > -1.5) { return beamPattern(c, l.normal.w, l.axis.w); }
  let wrap = l.axis.w;
  return clamp((c + wrap) / (1.0 + wrap), 0.0, 1.0);
}

/** Irradiance at P about N from the whole segment (Karis's tube light, softened by the radius), per unit of colour. */
fn lightIrradiance(l: LocalLight, P: vec3f, N: vec3f) -> f32 {
  let L0 = l.position.xyz - l.axis.xyz - P;
  let L1 = l.position.xyz + l.axis.xyz - P;
  let d0 = max(length(L0), 1e-4);
  let d1 = max(length(L1), 1e-4);
  let nl = clamp((dot(N, L0) / d0 + dot(N, L1) / d1) * 0.5, 0.0, 1.0);
  let r = l.color.w;
  return 2.0 * nl / (d0 * d1 + dot(L0, L1) + 2.0 * r * r);
}

/** Diffuse light from \`l\` at P about N (no shadow): what the probes' trace and the glass take. */
fn lightDiffuse(l: LocalLight, P: vec3f, N: vec3f) -> vec3f {
  let nearest = lightNearest(l, P);
  let toPoint = P - nearest;
  let d = length(toPoint);
  if (d >= l.position.w) { return vec3f(0.0); }
  let reach = lightReach(l, P, d);
  if (reach <= 0.0) { return vec3f(0.0); }
  return l.color.rgb * (reach * lightPattern(l, toPoint / max(d, 1e-4)) * lightIrradiance(l, P, N));
}

/**
 * Specular from \`l\` at P (GGX at the representative point: the spot on the segment, then on its sphere, nearest the
 * reflected ray), with the lobe's widening normalised out so a big soft light does not gain energy. Returns the
 * shading and the direction toward that point.
 */
fn lightSpecular(l: LocalLight, P: vec3f, N: vec3f, V: vec3f, roughness: f32, f0: vec3f) -> vec3f {
  let R = reflect(-V, N);
  let L0 = l.position.xyz - l.axis.xyz - P;
  let ab = 2.0 * l.axis.xyz;
  let rl = dot(R, ab);
  let t = clamp((dot(R, L0) * rl - dot(L0, ab)) / max(dot(ab, ab) - rl * rl, 1e-6), 0.0, 1.0);
  var L = L0 + ab * t;
  let r = l.color.w;
  let toRay = dot(L, R) * R - L;
  L += toRay * clamp(r / max(length(toRay), 1e-4), 0.0, 1.0);
  let dist = max(length(L), 1e-4);
  let ld = L / dist;
  let nl = max(dot(N, ld), 0.0);
  if (nl <= 0.0) { return vec3f(0.0); }
  let a = max(roughness * roughness, 0.002);
  let aSphere = min(a + r / (2.0 * dist), 1.0);
  let aLine = min(a + length(l.axis.xyz) / (2.0 * dist), 1.0);
  let energy = (a / aSphere) * (a / aSphere) * (a / aLine);
  let h = normalize(V + ld);
  let nh = max(dot(N, h), 0.0);
  let nv = max(dot(N, V), 1e-4);
  let a2 = a * a;
  let dd = nh * nh * (a2 - 1.0) + 1.0;
  let D = a2 / (3.14159265 * dd * dd);
  let k = a * 0.5;
  let G = (nv / (nv * (1.0 - k) + k)) * (nl / (nl * (1.0 - k) + k));
  let F = f0 + (1.0 - f0) * pow(1.0 - clamp(dot(V, h), 0.0, 1.0), 5.0);
  return D * G * F / max(4.0 * nv * nl, 1e-4) * nl * energy * lightPattern(l, -ld) / (dist * dist + r * r);
}
`);
