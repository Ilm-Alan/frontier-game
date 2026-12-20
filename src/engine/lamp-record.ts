// A fitted light (build/core/lights.ts) as the engine places it: its strength, reach and record (light-local.ts
// `LocalLight`'s first four vec4). Apart from lights.ts so the baker (build/bake) places the station's lamps exactly
// as the engine would without importing the renderer.
import { STATION_SUN_KEY } from "../shared/look";
import type { PackLight } from "./pack-format";

/** Where a light's reach ends, as a share of the one sun's key (STATION_SUN_KEY): a lamp's light is cut at 3% of the sun, in every venue, so it reaches where it still adds to what the sun would show. */
const CUTOFF = 0.03 * STATION_SUN_KEY;
const MAX_REACH = 16;

/**
 * A fitted light (build/core/lights.ts) placed by `world`, painted `paint` and tinted `tint`, as the first four vec4 of
 * its record (light-local.ts `LocalLight`: position and reach, colour and radius, axis and wrap or focus, normal and
 * cone) written into `out` at `at`; returns its peak (its brightest channel's strength, the order the lights are kept
 * in). The baker (build/bake) places the station's lamps through this too.
 */
export function lampRecord(light: PackLight, w: ArrayLike<number>, paint: readonly number[], tint: ArrayLike<number>, out: Float32Array, at: number): number {
  const scale = Math.max(Math.hypot(w[0]!, w[1]!, w[2]!), Math.hypot(w[4]!, w[5]!, w[6]!), Math.hypot(w[8]!, w[9]!, w[10]!));
  const px = w[0]! * light.position[0]! + w[4]! * light.position[1]! + w[8]! * light.position[2]!;
  const py = w[1]! * light.position[0]! + w[5]! * light.position[1]! + w[9]! * light.position[2]!;
  const pz = w[2]! * light.position[0]! + w[6]! * light.position[1]! + w[10]! * light.position[2]!;
  const ax = w[0]! * light.axis[0]! + w[4]! * light.axis[1]! + w[8]! * light.axis[2]!;
  const ay = w[1]! * light.axis[0]! + w[5]! * light.axis[1]! + w[9]! * light.axis[2]!;
  const az = w[2]! * light.axis[0]! + w[6]! * light.axis[1]! + w[10]! * light.axis[2]!;
  const fx = w[0]! * light.normal[0]! + w[4]! * light.normal[1]! + w[8]! * light.normal[2]!;
  const fy = w[1]! * light.normal[0]! + w[5]! * light.normal[1]! + w[9]! * light.normal[2]!;
  const fz = w[2]! * light.normal[0]! + w[6]! * light.normal[1]! + w[10]! * light.normal[2]!;
  const facingLength = Math.hypot(fx, fy, fz);
  const strength = light.power * scale * scale;
  // Its reach: where its brightest channel's irradiance falls to CUTOFF, at the tint it is at full strength.
  const peak = Math.max(...paint) * Math.max(1, tint[0]!, tint[1]!, tint[2]!) * strength;
  const reach = Math.min(Math.max(Math.sqrt(peak / CUTOFF), 0.5), MAX_REACH);
  // Write straight into the caller's table: cabin rebakes must not create temporary vectors/records per emitter.
  out[at] = px + w[12]!;
  out[at + 1] = py + w[13]!;
  out[at + 2] = pz + w[14]!;
  out[at + 3] = reach;
  out[at + 4] = paint[0]! * tint[0]! * strength;
  out[at + 5] = paint[1]! * tint[1]! * strength;
  out[at + 6] = paint[2]! * tint[2]! * strength;
  out[at + 7] = light.radius * scale;
  out[at + 8] = ax;
  out[at + 9] = ay;
  out[at + 10] = az;
  out[at + 11] = light.cone === undefined ? light.wrap : light.focus ?? 0;
  out[at + 12] = facingLength > 0 ? fx / facingLength : 0;
  out[at + 13] = facingLength > 0 ? fy / facingLength : 0;
  out[at + 14] = facingLength > 0 ? fz / facingLength : 0;
  out[at + 15] = light.cone ?? -2;
  return peak;
}
