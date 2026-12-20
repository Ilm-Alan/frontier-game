// The one control a committed ride leaves the pilot: roll about the nose. The route never reads it; it is a turn laid on
// the route's attitude (flightPathState's `roll`), carried like any attitude: the pilot flies it and reports it, and the
// shard takes it within the hull's roll rate.
import { conjugate, HANDLING, multiply, restingState, turnShip, type FlightInput, type FlightState, type FlightStats } from "./flight";
import { flightPathState, type FlightPathRide } from "./flight-path";
import { FLIGHT_CONTROL, Pilot } from "./pilot";

/** A ride's roll before the pilot has touched it: no turn from the route's attitude, no rate. */
export function noRideRoll(): FlightState {
  return restingState([0, 0, 0], [0, 0, 0, 1]);
}

/** Advances `roll` (a turn relative to the route's attitude) by `seconds` of held roll input, in handling's own substeps. */
export function stepRideRoll(roll: FlightState, input: Pick<FlightInput, "roll">, stats: Pick<FlightStats, "rollRate">, seconds: number) {
  if (!(seconds > 0)) return;
  const steps = Math.max(1, Math.round(seconds / HANDLING.substep)), h = seconds / steps;
  const turns = { pitchRate: 1, yawRate: 1, rollRate: stats.rollRate };
  for (let i = 0; i < steps; i++) turnShip(roll, { pitch: 0, yaw: 0, roll: input.roll }, turns, h);
}

/** The roll a replicated pose carries over its ride's own attitude at the same instant. */
export function rideRollOf(ride: FlightPathRide, state: Pick<FlightState, "orientation" | "spin">, at: number): FlightState {
  const roll = noRideRoll();
  roll.orientation = multiply(conjugate(flightPathState(ride, at).orientation), state.orientation);
  roll.spin = [0, 0, state.spin[2]];
  return roll;
}

/** A pilot's own ride roll: Pilot's flight and reports, with roll alone to fly. */
export class RollPilot extends Pilot {
  override step(input: FlightInput, seconds: number, at: number): number {
    const dt = Math.max(0, Math.min(FLIGHT_CONTROL.maxSeconds, seconds));
    if (!dt) return 0;
    stepRideRoll(this.state, input, this.stats, dt);
    this.at = at + dt * 1000;
    return 0;
  }
}
