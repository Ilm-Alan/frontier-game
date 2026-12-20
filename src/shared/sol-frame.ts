// Sol's fixed frame, which the system (content/systems/sol.ts) and the measured sky (space-sky.ts) share: Earth's axes
// and two dials for the sun. The sun stands over Earth at `SOL_SEASON`'s declination (the June solstice, so the stars,
// the Milky Way and the ecliptic stand where they truly do then, the Galaxy's core opposite the sun) above
// `SOL_SUN_LONGITUDE`, the longitude it is overhead at. Turning that longitude turns the hour everywhere at once:
// Faraday's local time, the Moon's phase from it and every hub's sun move together. The sun's place and every world's
// follow from that bearing (sol.ts), and navigation and the measured sky use the same fixed celestial axes.
import type { BodyAxes } from "./orbit";

const DEG = Math.PI / 180;
const unit = (v: readonly number[]): [number, number, number] => {
  const l = Math.hypot(v[0]!, v[1]!, v[2]!);
  return [v[0]! / l, v[1]! / l, v[2]! / l];
};
const cross = (a: readonly number[], b: readonly number[]) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];

/** Earth's north and prime meridian: Faraday's launch view looks south from Europe across the Alps and Mediterranean. */
export const EARTH_AXES: BodyAxes = { north: [-0.41984575, 0.90757734, -0.00573731], prime: [0.53465152, 0.24221202, -0.80961786] };
/** The sun's declination (degrees): the June solstice's. */
export const SOL_SEASON = 23.44;
/**
 * The longitude (degrees east) the sun stands overhead at: 72.5° E, so under Faraday (5° E) it is half past seven in
 * the morning: the sun about 30° up in the east from Faraday, Ellis Yard's 17°, the Moon gibbous from Faraday with its
 * terminator by the Sea of Tranquility, and Highport's sun near 55°. Mars and Ceres are laid out from the sun, so
 * Deimos's morning follows it (sol.ts).
 */
export const SOL_SUN_LONGITUDE = 72.5;
/** Toward the sun from Earth: the bearing Sol is laid out from. Elsewhere the sun is seen from where it stands (space.ts `toSun`). */
export const SOL_SUN = (() => {
  const north = unit(EARTH_AXES.north), prime = unit(EARTH_AXES.prime), east = cross(north, prime);
  const lat = SOL_SEASON * DEG, lon = SOL_SUN_LONGITUDE * DEG;
  return unit([0, 1, 2].map(k => Math.cos(lat) * (Math.cos(lon) * prime[k]! + Math.sin(lon) * east[k]!) + Math.sin(lat) * north[k]!));
})();

/** J2000 equatorial axes expressed in the authored world's coordinates. */
const celestialNorth = unit(EARTH_AXES.north);
const sunNorth = SOL_SUN[0] * celestialNorth[0] + SOL_SUN[1] * celestialNorth[1] + SOL_SUN[2] * celestialNorth[2];
const solstice = unit(SOL_SUN.map((c, k) => c - celestialNorth[k]! * sunNorth));
/** The vernal equinox: the fixed zero of ecliptic longitude, not the current direction to Earth or the sun. */
export const VERNAL_EQUINOX = unit(cross(solstice, celestialNorth));
/** An ICRS catalogue direction carried into the world's axes, without changing the astronomical frame. */
export function equatorial(v: readonly number[]): [number, number, number] {
  return [0, 1, 2].map(k => v[0]! * VERNAL_EQUINOX[k]! + v[1]! * solstice[k]! + v[2]! * celestialNorth[k]!) as [number, number, number];
}
/** Ecliptic north at J2000, shared by navigation and the sky's zodiacal light. */
export const ECLIPTIC_POLE = unit(equatorial([0, -Math.sin(23.4393 * DEG), Math.cos(23.4393 * DEG)]));
