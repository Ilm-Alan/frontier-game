// Regional Warp qualification is shared by the HUD and server-simulated authoritative flight state.
import { regionHolding } from "./deep-space";
import { speedReading } from "./format";
import { distance, dot, forwardOf, length, normalize, speedOf, sub, type FlightState, type FlightStats, type Vec3 } from "./flight";
import type { StarSystem, WarpAnchor } from "./space";

/**
 * `speedFraction`: the share of top speed Warp needs, judged by the helm's speed reading: ready once the readout shows
 * what it shows at that speed, so it never shows the same number at full speed with Warp ready and not.
 * `aimDegrees`: how far off the nose a body may lie and still be Warp's aim; `courseDegrees`: the same for the body of the region the
 * pilot's course lies in, who has already said where they are going. On the helm's view, a fixed 58° tall on every screen
 * (`HELM_FOV_DEGREES`), they are circles about 1/8 and 1/2 of its height across.
 * `quickMinimum`: metres from its arrival's centre inside which Quick Warp is refused. Flying in from there takes well under
 * the shortest Warp out to another region and back (Earth and the Moon), and flying out to it to Quick Warp saves only a few
 * seconds, so neither detour pays; outside it every ride is travel, not a hop.
 */
export const WARP = { speedFraction: 1, aimDegrees: 4, courseDegrees: 16, quickMinimum: 1500 } as const;
const AIM_CONE = Math.cos(WARP.aimDegrees * Math.PI / 180) - 1e-12, COURSE_CONE = Math.cos(WARP.courseDegrees * Math.PI / 180) - 1e-12;

export function warpAtMaxSpeed(state: FlightState, stats: Pick<FlightStats, "maxSpeed">): boolean {
  return speedReading(speedOf(state)) >= speedReading(stats.maxSpeed * WARP.speedFraction);
}

/** How squarely the nose points at `aim` from `state`, 1 dead on. Standing on the aim, every nose is on it. */
function onNose(state: FlightState, aim: Readonly<Vec3>): number {
  const to = sub(aim, state.position);
  return length(to) > 1e-6 ? dot(forwardOf(state.orientation), normalize(to)) : 1;
}

/**
 * The body (every body is a region) nearest the nose within its cone, never the one whose core holds the ship (Quick Warp,
 * `quickWarpHome`, goes there). The cone is the free aim's, widened for the body of `courseRegion`, the region the pilot's course lies in.
 */
export function warpTarget(system: StarSystem, state: FlightState, courseRegion: string | null): WarpAnchor | null {
  let best: WarpAnchor | null = null, bestDot = -Infinity;
  const holding = regionHolding(system, state.position);
  for (const point of system.warpAnchors.values()) {
    if (point.id === holding) continue;
    const bearing = onNose(state, system.bodies.find(body => body.id === point.id)!.position);
    if (bearing < (point.id === courseRegion ? COURSE_CONE : AIM_CONE)) continue;
    if (bearing > bestDot + 1e-12 || Math.abs(bearing - bestDot) <= 1e-12 && (!best || point.id < best.id)) {
      best = point; bestDot = bearing;
    }
  }
  return best;
}

/**
 * Quick Warp's region: the one whose core holds `position`, else `left`, the region the ship was last in, so leaving a
 * region for deep space never shortcuts to another's arrival.
 */
export function quickWarpHome(system: StarSystem, position: Readonly<Vec3>, left: string): string {
  return regionHolding(system, position) ?? left;
}

export type WarpReadiness = "READY" | "WARP_UNAVAILABLE" | "WARP_TOO_SLOW" | "WARP_NOT_ALIGNED";
export function warpReadiness(
  system: StarSystem, state: FlightState, stats: Pick<FlightStats, "maxSpeed">, anchorId: string, courseRegion: string | null,
): WarpReadiness {
  const point = system.warpAnchors.get(anchorId);
  if (!point) return "WARP_UNAVAILABLE";
  if (!warpAtMaxSpeed(state, stats)) return "WARP_TOO_SLOW";
  if (warpTarget(system, state, courseRegion)?.id !== point.id) return "WARP_NOT_ALIGNED";
  return "READY";
}

/** Why Warp cannot start now at `anchorId` (null: no destination lies on the nose): a ride, a fight, then the point, full speed, the alignment. */
export function warpFlightRefusal(
  ship: { flightPath: boolean; inCombat: boolean; system: StarSystem; state: FlightState; stats: Pick<FlightStats, "maxSpeed"> },
  anchorId: string | null, courseRegion: string | null,
): "IN_FLIGHT_PATH" | "IN_COMBAT" | Exclude<WarpReadiness, "READY"> | null {
  if (ship.flightPath) return "IN_FLIGHT_PATH";
  if (ship.inCombat) return "IN_COMBAT";
  const readiness = anchorId === null ? warpAtMaxSpeed(ship.state, ship.stats) ? "WARP_NOT_ALIGNED" : "WARP_TOO_SLOW"
    : warpReadiness(ship.system, ship.state, ship.stats, anchorId, courseRegion);
  return readiness === "READY" ? null : readiness;
}

/** Why Quick Warp cannot start now: a ride, a fight, full speed, or already near its region's arrival. */
export function quickWarpRefusal(
  ship: { flightPath: boolean; inCombat: boolean; system: StarSystem; state: FlightState; stats: Pick<FlightStats, "maxSpeed"> },
): "IN_FLIGHT_PATH" | "IN_COMBAT" | "WARP_TOO_SLOW" | "WARP_NEAR_ARRIVAL" | "WARP_UNAVAILABLE" | null {
  if (ship.flightPath) return "IN_FLIGHT_PATH";
  if (ship.inCombat) return "IN_COMBAT";
  if (!warpAtMaxSpeed(ship.state, ship.stats)) return "WARP_TOO_SLOW";
  // From deep space it rides back to the region left, always further than the minimum from that arrival.
  const region = regionHolding(ship.system, ship.state.position);
  if (region === null) return null;
  const home = ship.system.warpAnchors.get(region);
  if (!home) return "WARP_UNAVAILABLE";
  if (distance(ship.state.position, home.spread.center) <= WARP.quickMinimum) return "WARP_NEAR_ARRIVAL";
  return null;
}
