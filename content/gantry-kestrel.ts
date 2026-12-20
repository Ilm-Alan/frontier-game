import { add, lookRotation, multiply, sub, type Quat, type Vec3 } from "../src/shared/flight";

const FARADAY_AXES: Quat = [-0.10053306, 0.89814699, -0.2862449, 0.31825924];
/**
 * Gantry Works and its field retain their local bearing (degrees east of Faraday's north), so their approaches keep
 * Sol's morning sun behind. The industrial neighbourhood lies north of Faraday and below it (Faraday's up is +y), over
 * the Arctic.
 */
export const GANTRY_TURN = -41;
/** An offset in Faraday's axes (+y up, −z north, +x east) turned by GANTRY_TURN about its up. */
export function aroundFaraday([x, y, z]: Vec3): Vec3 {
  const a = GANTRY_TURN * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [x * c - z * s, y, x * s + z * c];
}
/** Gantry Works in Faraday's axes: 10.2 km from Faraday, 4.8 km of it down as Earth curves away; 2.5 km up over its own ground point (the station, content/systems/sol.ts). */
export const GANTRY_WORKS_AT: Vec3 = [1301.713, -4844.032, -8923.551];
/** Where the Works stood in the neighbourhood's authored local numbers, which the places below keep. */
const WORKS_LOCAL: Vec3 = [903.91, 300.45, -2310.16];
/** Rigid neighbourhood placements in Faraday's axes, carried with Gantry Works: local rocks, landmarks and race gaps stay together. */
export const placeGantry = (offset: Vec3): Vec3 => add(GANTRY_WORKS_AT, aroundFaraday(sub(offset, WORKS_LOCAL)));
/**
 * The debris neighbourhood's anchor in Faraday's axes: over 49.36° N, 49.09° W (the ground point under the anchor it
 * was laid out on), 3.0 km up. Its places keep their local spacing and depth and are carried with it.
 */
export const KESTREL_AT: Vec3 = [-6857.566, -2846.153, -2910.21];
export const placeKestrel = (offset: Vec3): Vec3 => add(KESTREL_AT, offset);
/**
 * No landmark's axis points at a place or hub, at either end: each is at least 10° off every bearing, the spoil
 * mouth and engine bores 30° or more. The mouth opens across the Works' approach, not at it; the hopper
 * keeps facing the freight bypass.
 */
export const SPOIL_ROTATION = multiply(FARADAY_AXES, lookRotation(aroundFaraday([220, 30, -750])));
export const HOPPER_ROTATION = multiply(FARADAY_AXES, lookRotation(aroundFaraday([-440, 50, 20])));
export const ENGINE_SOCKET_ROTATION = multiply(FARADAY_AXES, lookRotation([700, 400, -200]));
