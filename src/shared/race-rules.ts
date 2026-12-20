// Race interaction rules shared by navigation and race authority.
import { expectedUpgrades } from "../../content/upgrades";
import { REACH } from "./reach";
import { add, flightStats, normalize, scale, sub, type FlightStats, type Vec3 } from "./flight";

export const RACE = {

  leaveReach: 3000,
  /** An armed race ends unpaid this long (ms) after arming without a finish. */
  timeoutMs: 600_000,
  /** The dev op `system.race` puts the ship this far (m) before a gate. */
  devLead: 150,
} as const;

/**
 * The flight a race of `level` is built for: the stock hull with every upgrade a captain of that level is expected to
 * have learned. Its medals, purse and beacon all assume it.
 */
export const raceFlight = (level: number): FlightStats => flightStats({ radius: 0, keel: 0 }, expectedUpgrades(level));

/**
 * Activation sits behind the timed start on its approach axis. Even the forward edge of interaction reach leaves the
 * race's flight (`raceFlight`) its full standstill acceleration distance plus half a second at racing speed.
 */
export function raceBeaconPosition(start: Vec3, next: Vec3, level: number): Vec3 {
  const { maxSpeed, accel } = raceFlight(level);
  const lead = REACH.race.metres + maxSpeed * maxSpeed / (2 * accel) + maxSpeed * 0.5;
  return add(start, scale(normalize(sub(next, start)), -lead));
}
