// What the shard takes of a pilot's report of their own flight (shared/pilot.ts), as movement.ts does a walker's: the
// state stands when the hull could have flown it from the last one taken, at its speed and turn rates and clear of the
// world; the impact it reports is believed up to what that speed could lose. Budgets run on the shard's receipt clock, so
// delivery jitter and a stall's burst pass while a sustained overspeed or overturn does not. A report is taken whole or
// refused, never trimmed: the pilot's flight is never rebased within a context, so a state the shard altered would part
// from the one the pilot flies without either side knowing.
import {
  cloneState, conjugate, distance, hullPathClear, multiply, speedOf,
  type FlightState, type FlightStats, type FlightWorld, type Quat, type Vec3,
} from "../../shared/flight";
import { SAMPLE_MS } from "../../shared/pilot";
import type { CommandMeta } from "../shard/api";
import { newHold, speedLimit, type SpeedHold } from "../shard/movement";

/** Slack on a hull's turn rates for two peers' clocks and frame sizes, and the longest stall of a pilot's reports (s) whose turning still passes whole. */
export const TURN_LIMIT = { tolerance: 1.1, stallSeconds: 0.4 } as const;
/**
 * Slack on a hull's top speed, the longest stall of a pilot's reports (s) whose travel still passes whole, and how far into
 * a solid (a share of the hull's radius) the chord between two reports may cut.
 */
export const TRAVEL_LIMIT = { tolerance: 1.1, stallSeconds: 1, sweep: 0.5 } as const;
type TurnRates = Pick<FlightStats, "pitchRate" | "yawRate" | "rollRate">;
type Limits = TurnRates & Pick<FlightStats, "maxSpeed">;

/**
 * Why a report is refused: past the hull's speed, further than its speed reaches, through a solid, a harder impact than its
 * speed allows, or a turn or spin past its turn rates.
 */
export type FlightRefusal = "TOO_FAST" | "TOO_FAR" | "BLOCKED" | "TOO_HARD" | "TOO_SHARP";

/** The body turn (pitch up, yaw right, roll right wing down; radians) that takes attitude `from` to `to`, as turnShip applies it. */
export function turnBetween(from: Readonly<Quat>, to: Readonly<Quat>, out: Vec3 = [0, 0, 0]): Vec3 {
  const q = multiply(conjugate(from), to), sin = Math.hypot(q[0], q[1], q[2]);
  // The short way round: q and −q are the same attitude.
  const k = (q[3] < 0 ? -1 : 1) * (sin > 1e-12 ? 2 * Math.atan2(sin, Math.abs(q[3])) / sin : 2);
  out[0] = -q[0] * k;
  out[1] = -q[1] * k;
  out[2] = q[2] * k;
  return out;
}

/**
 * What the shard allows a pilot's reported attitude: each axis earns turning time at the hull's rate (a little over,
 * TURN_LIMIT.tolerance) as the shard's own clock runs, up to a stall's worth, and a report spends what its turn takes.
 * Delivery jitter and bursts therefore pass, while a sustained turn faster than the hull's runs out of credit.
 */
export class TurnBudget {
  /** Seconds of full-rate turning earned and unspent, per body axis (pitch, yaw, roll). */
  private readonly credit: Vec3 = [0, 0, 0];
  private readonly turn: Vec3 = [0, 0, 0];
  private at = 0;

  constructor(now: number) {
    this.reset(now);
  }

  /** A placement: the pilot starts with a full stall's worth. */
  reset(now: number) {
    this.credit.fill(TURN_LIMIT.stallSeconds);
    this.at = now;
  }

  /**
   * Whether the hull could have turned from `from` to `to` by `now` (ms), turning at `rates`: when it could, the turn's
   * credit is spent; when not, nothing is.
   */
  spend(from: Readonly<Quat>, to: Readonly<Quat>, rates: TurnRates, now: number): boolean {
    const earned = Math.max(0, now - this.at) / 1000 * TURN_LIMIT.tolerance;
    this.at = Math.max(this.at, now);
    for (let k = 0; k < 3; k++) this.credit[k] = Math.min(TURN_LIMIT.stallSeconds, this.credit[k]! + earned);
    turnBetween(from, to, this.turn);
    const seconds = [this.turn[0]! / rates.pitchRate, this.turn[1]! / rates.yawRate, this.turn[2]! / rates.rollRate].map(Math.abs);
    if (seconds.some((s, k) => s > this.credit[k]!)) return false;
    for (let k = 0; k < 3; k++) this.credit[k] = this.credit[k]! - seconds[k]!;
    return true;
  }
}

/** Whether a reported spin (rad/s about each body axis) is within the hull's turn rates and their slack. */
function spinWithin(spin: Readonly<Vec3>, rates: TurnRates): boolean {
  const tolerance = TURN_LIMIT.tolerance;
  return Math.abs(spin[0]) <= rates.pitchRate * tolerance && Math.abs(spin[1]) <= rates.yawRate * tolerance
    && Math.abs(spin[2]) <= rates.rollRate * tolerance;
}

/** A pilot's turning and travel budgets and the hull's top speed and turn rates as last reckoned, reset together at every placement. */
export class FlightGuard {
  private readonly turn: TurnBudget;
  /** Seconds of top-speed travel earned and unspent. */
  private travel = 0;
  private at = 0;
  /** Top speed, then pitch, yaw and roll rates. */
  private holds: SpeedHold[] = [];

  constructor(now: number) {
    this.turn = new TurnBudget(now);
    this.reset(now);
  }

  reset(now: number) {
    this.turn.reset(now);
    this.travel = TRAVEL_LIMIT.stallSeconds;
    this.at = now;
    this.holds = [newHold(now), newHold(now), newHold(now), newHold(now)];
  }

  /**
   * The hull's top speed and turn rates a report sent as `meta` is held to: one that just dropped (a refit, tuning) still
   * bounds a report sent before the pilot could have heard of it (speedLimit).
   */
  private limits(stats: FlightStats, now: number, meta: CommandMeta): Limits {
    const [speed, pitch, yaw, roll] = this.holds as [SpeedHold, SpeedHold, SpeedHold, SpeedHold];
    return {
      maxSpeed: speedLimit(speed, stats.maxSpeed, now, meta, SAMPLE_MS),
      pitchRate: speedLimit(pitch, stats.pitchRate, now, meta, SAMPLE_MS),
      yawRate: speedLimit(yaw, stats.yawRate, now, meta, SAMPLE_MS),
      rollRate: speedLimit(roll, stats.rollRate, now, meta, SAMPLE_MS),
    };
  }

  /**
   * What the shard takes of free flight reported as `report` after `previous`, at `now` (ms): the report whole, or why it
   * is refused. Speed is bounded by the hull's top speed with its slack, or the speed it already had if more. That speed
   * carries no slack: a hull flung past its top speed only slows, and slack on what was taken would let each report raise
   * the next one's bound.
   */
  check(previous: FlightState, report: FlightState, impact: number, stats: FlightStats, world: FlightWorld, now: number,
    meta: CommandMeta): FlightState | FlightRefusal {
    const limits = this.limits(stats, now, meta);
    const top = Math.max(limits.maxSpeed * TRAVEL_LIMIT.tolerance, speedOf(previous));
    if (speedOf(report) > top) return "TOO_FAST";
    if (impact > top) return "TOO_HARD";
    const earned = Math.max(0, now - this.at) / 1000;
    this.at = Math.max(this.at, now);
    this.travel = Math.min(TRAVEL_LIMIT.stallSeconds, this.travel + earned);
    const spent = distance(previous.position, report.position) / top;
    if (spent > this.travel) return "TOO_FAR";
    if (!hullPathClear(previous, report, stats, world, TRAVEL_LIMIT.sweep)) return "BLOCKED";
    if (!spinWithin(report.spin, limits) || !this.turn.spend(previous.orientation, report.orientation, limits, now)) return "TOO_SHARP";
    this.travel -= spent;
    return cloneState(report);
  }

  /** A committed ride's roll as reported after `previous`: about the nose alone, taken whole within the hull's roll rate or refused. */
  roll(previous: FlightState, report: FlightState, stats: FlightStats, now: number, meta: CommandMeta): FlightState | FlightRefusal {
    const [, , z, w] = report.orientation, half = Math.atan2(z, w);
    const rolled: Quat = [0, 0, Math.sin(half), Math.cos(half)], limits = this.limits(stats, now, meta);
    if (Math.abs(report.spin[2]) > limits.rollRate * TURN_LIMIT.tolerance || !this.turn.spend(previous.orientation, rolled, limits, now))
      return "TOO_SHARP";
    const taken = cloneState(previous);
    taken.orientation = rolled;
    taken.spin = [0, 0, report.spin[2]];
    return taken;
  }
}
