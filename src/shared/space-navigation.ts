// Fixed astronomical navigation. Local ship roll, station decks and planetary horizons never redefine these axes.
import { cross, dot, normalize, type Vec3 } from "./flight";
import { ECLIPTIC_POLE, VERNAL_EQUINOX } from "./sol-frame";

/** Compass north is the vernal equinox; up is J2000 ecliptic north. East runs clockwise on a north-up chart. */
export const SPACE_NORTH: Readonly<Vec3> = VERNAL_EQUINOX;
export const SPACE_UP: Readonly<Vec3> = ECLIPTIC_POLE;
export const SPACE_EAST: Readonly<Vec3> = normalize(cross(SPACE_NORTH, SPACE_UP));
export interface SpaceAttitude { heading: number | null; pitch: number }
const DEGREES = 180 / Math.PI;
// Six-decimal ship quaternions can leave a few microradians of false horizontal direction at the pole.
const POLE_TOLERANCE = 1e-5;

/** A direction's absolute bearing and elevation. Vertical (or zero) directions have no horizontal bearing. */
export function spaceAttitude(direction: readonly number[], out: SpaceAttitude = { heading: null, pitch: 0 }): SpaceAttitude {
  const east = dot(direction, SPACE_EAST), north = dot(direction, SPACE_NORTH), up = dot(direction, SPACE_UP);
  const horizontal = Math.hypot(east, north), length = Math.hypot(horizontal, up);
  out.heading = horizontal <= length * POLE_TOLERANCE ? null : (Math.atan2(east, north) * DEGREES + 360) % 360;
  out.pitch = Math.atan2(up, horizontal) * DEGREES;
  return out;
}

/** Signed vertical separation in metres; independent of the chart's pan, zoom and centre. */
export function spaceHeight(position: readonly number[], origin: readonly number[]): number {
  return (position[0]! - origin[0]!) * SPACE_UP[0] + (position[1]! - origin[1]!) * SPACE_UP[1] + (position[2]! - origin[2]!) * SPACE_UP[2];
}

/** Below one metre, don't claim a useful climb/dive direction or flicker between opposite chevrons. */
export function heightDirection(metres: number): -1 | 0 | 1 { return metres >= 1 ? 1 : metres <= -1 ? -1 : 0; }
