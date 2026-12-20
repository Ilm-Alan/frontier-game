// A pilot flies their own ship, as a walker walks: the client steps the shared flight model at once from the controls and
// reports the state it reached (`flight_update`); the shard checks each report against the hull and the world and takes
// it, or refuses it and starts a new context from its own state (server/system/flight-guard.ts). Within a context the
// pilot's flight is never rebased; only another context, or a ship someone or something else flies, takes the shard's.
import { cloneState, normalizeQuat, type FlightInput, type FlightState, type FlightStats, type FlightWorld, type Quat } from "./flight";
import { stepShip, type StarSystem } from "./space";

/** One report of a pilot's own flight: the controls held and the state flown under them, and the hardest impact since the last. */
export interface FlightUpdate {
  seq: number;
  /** Placements, refusals and committed-travel transitions begin a new context; a report of an old one is dropped. */
  context: number;
  input: FlightInput;
  /** On a committed ride, the roll laid on the route's attitude (shared/ride-roll.ts), not a pose in space. */
  state: FlightState;
  /** m/s of closing speed lost to solids since the previous report (0 when none): what the collision costs the Shields. */
  impact: number;
}

/** Reports heartbeat; real player actions are coalesced into the next frame. */
export const SAMPLE_MS = 50;
/** The longest step one frame flies: a stalled render drops elapsed time beyond it. */
export const FLIGHT_CONTROL = { maxSeconds: 0.25 } as const;
/** How far a taken state is flown on to the present under its controls (a cabin's view, someone else's helm). */
const FOLLOW_SECONDS = 1;

/** Raw actions wake the next frame; a controller changing its output never does. */
export class FlightSamples {
  private at = -Infinity;
  private frame = -1;
  private dirty = true;

  changed() { this.dirty = true; }
  reset() { this.at = -Infinity; this.frame = -1; this.dirty = true; }
  due(now: number, frame: number, heartbeat = true): boolean {
    if (frame === this.frame || !this.dirty && (!heartbeat || now - this.at < SAMPLE_MS)) return false;
    this.at = now;
    this.frame = frame;
    this.dirty = false;
    return true;
  }
}

const counter = (value: unknown, minimum: number): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= minimum;
const axis = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1;
const finite = (value: unknown, limit: number): value is number => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit;
const vector = (value: unknown, limit: number): value is [number, number, number] =>
  Array.isArray(value) && value.length === 3 && value.every(c => finite(c, limit));
const unitQuat = (value: unknown): value is Quat =>
  Array.isArray(value) && value.length === 4 && value.every(c => finite(c, 2)) &&
  Math.abs(Math.hypot(...(value as number[])) - 1) <= 1e-3;
const exactly = (d: object, keys: number) => Object.keys(d).length === keys;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** A flight state as a report may carry it: every field present and finite, the attitude a unit quaternion, the throttle 0–1. */
function cleanState(value: unknown): FlightState | null {
  if (!record(value) || !exactly(value, 7) || !vector(value.position, 1e12) || !vector(value.velocity, 1e6) || !vector(value.drift, 1e6) ||
    !unitQuat(value.orientation) || !vector(value.spin, 100) || !finite(value.throttle, 1) || value.throttle < 0 ||
    !finite(value.stun, 60) || value.stun < 0) return null;
  return {
    position: [...value.position], velocity: [...value.velocity], drift: [...value.drift], orientation: normalizeQuat(value.orientation),
    spin: [...value.spin], throttle: value.throttle, stun: value.stun,
  };
}

/** A report as the wire may carry it; anything else (an elapsed time, a forged shard field) is refused whole. */
export function cleanFlightUpdate(d: Record<string, unknown>): FlightUpdate | null {
  if (!exactly(d, 5) || !counter(d.seq, 1) || !counter(d.context, 0) || !finite(d.impact, 1e6) || d.impact < 0 || !record(d.input)) return null;
  const input = d.input, state = cleanState(d.state);
  if (!state || !exactly(input, 5) || !axis(input.pitch) || !axis(input.yaw) || !axis(input.roll) ||
    typeof input.throttleUp !== "boolean" || typeof input.throttleDown !== "boolean") return null;
  return { seq: d.seq, context: d.context, impact: d.impact, state, input: {
    pitch: input.pitch, yaw: input.yaw, roll: input.roll, throttleUp: input.throttleUp, throttleDown: input.throttleDown,
  } };
}

/** The ship's state and controls as the shard last took them, under its context. */
export interface PilotSnapshot {
  state: FlightState;
  context: number;
  ack: number;
  input: FlightInput;
  at: number;
}

export class Pilot {
  state: FlightState;
  context: number;
  /** Local simulation cursor, ms. */
  at: number;
  private seq = 0;
  private acknowledged = 0;
  private authoritativeAt: number;
  /** The hardest impact flown since the last report. */
  private impact = 0;

  constructor(private readonly system: StarSystem, public stats: FlightStats, public world: FlightWorld,
    state: FlightState, context: number, at = 0) {
    this.state = cloneState(state);
    this.context = context;
    this.authoritativeAt = at;
    this.at = at;
  }

  /** Flies `seconds` (at most one bounded step) under `input` from `at`; returns the step's impact. */
  step(input: FlightInput, seconds: number, at: number): number {
    const dt = Math.max(0, Math.min(FLIGHT_CONTROL.maxSeconds, seconds));
    if (!dt) return 0;
    const step = stepShip(this.system, this.state, input, this.stats, dt, this.world);
    this.state = step.state;
    this.at = at + dt * 1000;
    this.impact = Math.max(this.impact, step.impact);
    return step.impact;
  }

  /** Flies to `now` under `input`; a stalled render still flies only one bounded step. */
  predict(input: FlightInput, now: number): number {
    if (now <= this.at) return 0;
    const from = Math.max(this.at, now - FLIGHT_CONTROL.maxSeconds * 1000);
    return this.step(input, (now - from) / 1000, from);
  }

  /** The report of the flight so far under `input`, the controls held from here. Predict to the present first. */
  report(input: FlightInput): FlightUpdate {
    const update = { seq: ++this.seq, context: this.context, input: { ...input }, state: cloneState(this.state), impact: this.impact };
    this.impact = 0;
    return update;
  }

  /**
   * A shard state: false when it is older than one already taken. A new context takes it, and so does `adopt` (a ship
   * flown by a route, a wreck's rest or another captain); either is flown on to `now` under its controls. Otherwise the
   * pilot's own flight stands: the shard holds what they reported.
   */
  reconcile(event: PilotSnapshot, now: number, adopt = false): boolean {
    if (event.context < this.context || event.context === this.context &&
      (event.at < this.authoritativeAt || event.at === this.authoritativeAt && event.ack < this.acknowledged)) return false;
    const placed = event.context !== this.context;
    this.acknowledged = event.ack;
    this.authoritativeAt = event.at;
    if (placed) {
      this.context = event.context;
      this.seq = event.ack;
      this.impact = 0;
    }
    if (!placed && !adopt) return true;
    this.state = cloneState(event.state);
    this.at = event.at;
    const until = Math.min(now, event.at + FOLLOW_SECONDS * 1000);
    while (this.at < until) this.step(event.input, (until - this.at) / 1000, this.at);
    this.at = Math.max(event.at, now);
    return true;
  }
}
