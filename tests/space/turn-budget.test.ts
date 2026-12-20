// The shard takes a pilot's reported flight as flown, within what the hull's speed and turn rates allow.
import { describe, expect, test } from "bun:test";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import {
  add, axisAngle, cloneState, EMPTY_WORLD, flightStats, forwardOf, IDLE_INPUT, multiply, restingState, scale, speedOf, stepFlight,
  type Collider, type FlightInput, type FlightState, type FlightWorld, type Quat, type Vec3,
} from "../../src/shared/flight";
import { cleanFlightUpdate } from "../../src/shared/pilot";
import { FlightGuard, TRAVEL_LIMIT, TURN_LIMIT, TurnBudget, turnBetween } from "../../src/server/system/flight-guard";

const STATS = flightStats(CONTENT.ships[STARTER_HULL]!, []);
const start = (): FlightState => ({ ...restingState([0, 20_000_000, 0], [0, 0, 0, 1]) });

/** The pilot's own flight at 60 Hz under `input`, reporting its attitude every `every` ms; each report is made to a budget at the shard's clock. */
function report(input: FlightInput, seconds: number, budget: TurnBudget, rates = STATS, every = 50, jitter = (_: number) => 0) {
  let state = start(), accepted: Quat = [...state.orientation], refused = 0, last = 0;
  for (let ms = 0; ms < seconds * 1000; ms += 1000 / 60) {
    state = stepFlight(state, input, STATS, 1 / 60, EMPTY_WORLD).state;
    if (ms - last < every) continue;
    last = ms;
    if (budget.spend(accepted, state.orientation, rates, ms + jitter(ms))) accepted = [...state.orientation];
    else refused++;
  }
  return refused;
}

describe("the body turn between two attitudes", () => {
  test("matches the turn the solver applied, on each axis and together", () => {
    for (const input of [{ pitch: 1 }, { yaw: 1 }, { roll: 1 }, { pitch: -1, yaw: 1, roll: 0.5 }]) {
      const from: Quat = multiply(axisAngle([0, 1, 0], 0.7), axisAngle([1, 0, 0], -0.4));
      const state = { ...start(), orientation: from };
      const after = stepFlight(state, { ...IDLE_INPUT, ...input }, STATS, 0.25, EMPTY_WORLD).state;
      const turn = turnBetween(from, after.orientation);
      // The solver builds the turn at the same integration, so spin integrates to it over its own history.
      for (const [axis, rate] of [[0, STATS.pitchRate], [1, STATS.yawRate], [2, STATS.rollRate]] as const) {
        const asked = (axis === 0 ? input.pitch : axis === 1 ? input.yaw : input.roll) ?? 0;
        if (asked === 0) expect(Math.abs(turn[axis])).toBeLessThan(1e-9);
        else expect(Math.sign(turn[axis])).toBe(Math.sign(asked));
        expect(Math.abs(turn[axis])).toBeLessThan(rate * 0.25 + 1e-9);
      }
    }
  });

  test("is the short way round and zero for the same attitude (q and −q)", () => {
    const q = axisAngle([0, 1, 0], 0.4), negated = q.map(v => -v) as Quat;
    expect(turnBetween(q, negated).every(v => Math.abs(v) < 1e-12)).toBe(true);
    expect(turnBetween(q, q).every(v => v === 0)).toBe(true);
  });
});

describe("the turn budget", () => {
  test("a pilot turning at the hull's full rate on every axis is never refused, however the reports are timed", () => {
    for (const input of [{ ...IDLE_INPUT, yaw: 1 }, { ...IDLE_INPUT, pitch: 1 }, { ...IDLE_INPUT, roll: -1 }, { ...IDLE_INPUT, pitch: 1, yaw: -1, roll: 1 }]) {
      expect(report(input, 6, new TurnBudget(0))).toBe(0);
      // Receipt times scattered over up to 80 ms (in order, as a socket keeps them, so late ones arrive bunched), and a 20 Hz heartbeat or a 5 Hz one.
      let prev = 0;
      const jittered = (ms: number) => { const arrival = Math.max(prev, ms + 40 * (1 + Math.sin(ms * 0.37))); prev = arrival; return arrival - ms; };
      expect(report(input, 6, new TurnBudget(0), STATS, 50, jittered)).toBe(0);
      expect(report(input, 6, new TurnBudget(0), STATS, 200)).toBe(0);
    }
  });

  test("a turn faster than the hull's is refused and spends nothing, at once when it is large and within a second when it is a little over", () => {
    const budget = new TurnBudget(0), from: Quat = [0, 0, 0, 1], big = axisAngle([0, 1, 0], Math.PI / 2);
    expect(budget.spend(from, big, STATS, 50)).toBe(false);
    // Nothing was spent: a stall's worth still passes whole, and leaves only what the next moment earns.
    const whole = axisAngle([0, 1, 0], STATS.yawRate * TURN_LIMIT.stallSeconds * 0.999);
    expect(budget.spend(from, whole, STATS, 50)).toBe(true);
    expect(budget.spend(whole, multiply(whole, axisAngle([0, 1, 0], STATS.yawRate * 0.05 * TURN_LIMIT.tolerance * 1.01)), STATS, 100)).toBe(false);
    expect(budget.spend(whole, multiply(whole, axisAngle([0, 1, 0], STATS.yawRate * 0.05 * TURN_LIMIT.tolerance * 0.99)), STATS, 100)).toBe(true);
    // A pilot whose own ship turns half as fast again as the hull can.
    const fast = { ...STATS, yawRate: STATS.yawRate / 1.5 };
    expect(report({ ...IDLE_INPUT, yaw: 1 }, 1.5, new TurnBudget(0), fast)).toBeGreaterThan(0);
    expect(report({ ...IDLE_INPUT, yaw: 1 }, 0.2, new TurnBudget(0), fast)).toBe(0);
  });

  test("a stall's worth of turning arrives whole after the stall, and no more is banked", () => {
    const from: Quat = [0, 0, 0, 1], quick = new TurnBudget(0), a = axisAngle([0, 1, 0], 0.01);
    // A pilot who reported once and then went silent for a stall, turning the whole time.
    expect(quick.spend(from, a, STATS, 0)).toBe(true);
    const turned = STATS.yawRate * TURN_LIMIT.stallSeconds * 0.95, b = axisAngle([0, 1, 0], 0.01 + turned);
    expect(quick.spend(a, b, STATS, TURN_LIMIT.stallSeconds * 1000)).toBe(true);
    // A minute of silence banks no more than a stall's worth.
    expect(new TurnBudget(0).spend(from, axisAngle([0, 1, 0], STATS.yawRate * 2), STATS, 60_000)).toBe(false);
    expect(new TurnBudget(0).spend(from, axisAngle([0, 1, 0], STATS.yawRate * TURN_LIMIT.stallSeconds * 0.95), STATS, 60_000)).toBe(true);
  });

  test("a placement starts the pilot with a full stall's worth again", () => {
    const budget = new TurnBudget(0), from: Quat = [0, 0, 0, 1], big = axisAngle([0, 1, 0], STATS.yawRate * TURN_LIMIT.stallSeconds * 0.95);
    expect(budget.spend(from, big, STATS, 0)).toBe(true);
    expect(budget.spend(big, from, STATS, 1)).toBe(false);
    budget.reset(2);
    expect(budget.spend(big, from, STATS, 2)).toBe(true);
  });
});

describe("what the shard takes of a pilot's report on the wire", () => {
  const update = { seq: 1, context: 0, input: IDLE_INPUT, state: restingState([1, 2, 3], [0, 0, 0, 1]), impact: 0 };
  test("is a unit-quaternion state beside the controls and nothing more", () => {
    expect(cleanFlightUpdate(update)).toEqual(update);
    // Rounded at the wire's precision the attitude is still taken, and normalized.
    const rounded = cleanFlightUpdate({ ...update, state: { ...update.state, orientation: [0, 0.7071068, 0, 0.7071068] } })!;
    expect(rounded.state.orientation[1]).toBeCloseTo(Math.SQRT1_2, 6);
    expect(Math.hypot(...rounded.state.orientation)).toBeCloseTo(1, 12);
    for (const orientation of [undefined, [0, 0, 0], [0, 0, 0, 2], [0, 0, 0, NaN], [0, 0, 0, "1"], "id"])
      expect(cleanFlightUpdate({ ...update, state: { ...update.state, orientation } })).toBeNull();
  });

  test("carries exactly the report's five fields, and a state of exactly its seven", () => {
    expect(cleanFlightUpdate({ ...update, extra: 1 })).toBeNull();
    expect(cleanFlightUpdate({ ...update, orientation: [0, 0, 0, 1] })).toBeNull();
    expect(cleanFlightUpdate({ ...update, seconds: 100 })).toBeNull();
    const { state: _state, ...withoutState } = update;
    expect(cleanFlightUpdate(withoutState)).toBeNull();
    expect(cleanFlightUpdate({ ...update, state: { ...update.state, extra: 1 } })).toBeNull();
    const { stun: _stun, ...lacking } = update.state;
    expect(cleanFlightUpdate({ ...update, state: lacking })).toBeNull();
    expect(cleanFlightUpdate({ ...update, input: { ...IDLE_INPUT, throttle: 1 } })).toBeNull();
  });

  test("refuses malformed or out-of-range fields", () => {
    const state = (patch: object) => ({ ...update, state: { ...update.state, ...patch } });
    for (const bad of [
      state({ position: [1, 2] }), state({ position: [1, 2, NaN] }), state({ velocity: [Infinity, 0, 0] }), state({ spin: "0" }),
      state({ throttle: 1.5 }), state({ throttle: -0.1 }), state({ stun: -1 }),
      { ...update, impact: -1 }, { ...update, impact: NaN }, { ...update, seq: 0 }, { ...update, seq: 1.5 }, { ...update, context: -1 },
      { ...update, input: { ...IDLE_INPUT, yaw: 1.001 } }, { ...update, input: { ...IDLE_INPUT, roll: "1" } }, { ...update, input: { ...IDLE_INPUT, throttleUp: 1 } },
    ]) expect(cleanFlightUpdate(bad)).toBeNull();
  });
});

describe("the flight guard", () => {
  const from = (): FlightState => restingState([0, 20_000_000, 0], [0, 0, 0, 1]);
  const moved = (state: FlightState, by: Vec3): FlightState => ({ ...cloneState(state), position: add(state.position, by) });
  const check = (guard: FlightGuard, previous: FlightState, next: FlightState, now = 0, impact = 0, world: FlightWorld = EMPTY_WORLD) =>
    guard.check(previous, next, impact, STATS, world, now, { sentAt: now, latency: 0 });

  test("a legal report is taken whole", () => {
    let state = from();
    for (let i = 0; i < 60; i++) state = stepFlight(state, { ...IDLE_INPUT, throttleUp: true }, STATS, 1 / 60, EMPTY_WORLD).state;
    const taken = check(new FlightGuard(0), from(), state);
    expect(taken).toEqual(state);
    expect(taken).not.toBe(state);
  });

  test("a speed past the hull's is refused, and the speed it already had is allowed", () => {
    const fast = { ...from(), velocity: [STATS.maxSpeed * 1.2, 0, 0] as Vec3 };
    expect(check(new FlightGuard(0), from(), fast)).toBe("TOO_FAST");
    expect(typeof check(new FlightGuard(0), from(), { ...from(), velocity: [STATS.maxSpeed, 0, 0] })).toBe("object");
    // A hull flung faster than it can fly (a collision, a tow) may keep that speed.
    const flung = { ...from(), velocity: [STATS.maxSpeed * 2, 0, 0] as Vec3 };
    expect(typeof check(new FlightGuard(0), flung, flung)).toBe("object");
  });

  test("a spin past the hull's turn rates is refused, never trimmed", () => {
    const spun = (k: number, rate: number) => { const s = from(); s.spin[k] = rate * TURN_LIMIT.tolerance * 1.01; return s; };
    expect(check(new FlightGuard(0), from(), spun(0, STATS.pitchRate))).toBe("TOO_SHARP");
    expect(check(new FlightGuard(0), from(), spun(2, STATS.rollRate))).toBe("TOO_SHARP");
    const within = from();
    within.spin[1] = STATS.yawRate;
    expect(check(new FlightGuard(0), from(), within)).toEqual(within);
  });

  test("a turn rate that drops mid-turn keeps the reports sent before the pilot heard", () => {
    const guard = new FlightGuard(0), latency = 80, slower = { ...STATS, yawRate: STATS.yawRate / 2 };
    const yawed = (angle: number): FlightState => ({ ...from(), orientation: axisAngle([0, 1, 0], angle), spin: [0, STATS.yawRate, 0] });
    const report = (previous: FlightState, next: FlightState, now: number, stats = slower) =>
      guard.check(previous, next, 0, stats, EMPTY_WORLD, now, { sentAt: now - latency, latency });
    const a = report(from(), yawed(STATS.yawRate * 0.05), 50, STATS) as FlightState;
    expect(typeof a).toBe("object");
    // Sent at 20 ms, before the refit: turning and spinning at the old rate.
    expect(typeof report(a, yawed(STATS.yawRate * 0.1), 100)).toBe("object");
    // Sent at 320 ms: spinning at the old rate is refused.
    expect(report(a, yawed(STATS.yawRate * 0.1), 400)).toBe("TOO_SHARP");
  });

  test("a pilot cannot raise their own speed bound report by report", () => {
    // Each report a hair inside the slack over the one before: the second is already past the hull's own bound.
    const guard = new FlightGuard(0);
    let previous: FlightState = { ...from(), velocity: [STATS.maxSpeed, 0, 0] }, now = 0, refusal: unknown;
    for (let i = 0; i < 20 && typeof refusal !== "string"; i++) {
      now += 50;
      const v = speedOf(previous) * (TRAVEL_LIMIT.tolerance - 0.001);
      refusal = check(guard, previous, { ...moved(previous, [v * 0.05, 0, 0]), velocity: [v, 0, 0] }, now);
      if (typeof refusal !== "string") previous = refusal as FlightState;
    }
    expect(refusal).toBe("TOO_FAST");
    expect(speedOf(previous)).toBeLessThanOrEqual(STATS.maxSpeed * TRAVEL_LIMIT.tolerance);
  });

  test("a top speed that drops mid-climb keeps the reports sent before the pilot heard, and bounds every one after", () => {
    // A refit halves the hull's top speed at 100 ms while it climbs toward the old one; the pilot is 80 ms away each way.
    const guard = new FlightGuard(0), latency = 80, slower = { ...STATS, maxSpeed: STATS.maxSpeed / 2 };
    const at = (fraction: number, x: number): FlightState => ({ ...moved(from(), [x, 0, 0]), velocity: [STATS.maxSpeed * fraction, 0, 0] });
    const report = (previous: FlightState, next: FlightState, now: number, stats = slower) =>
      guard.check(previous, next, 0, stats, EMPTY_WORLD, now, { sentAt: now - latency, latency });
    const a = report(at(0.85, 0), at(0.9, 4), 50, STATS) as FlightState;
    expect(typeof a).toBe("object");
    // Sent at 20 ms, before the refit: flown at the old top speed.
    const b = report(a, at(0.95, 8), 100) as FlightState;
    expect(typeof b).toBe("object");
    // Sent at 320 ms, long after the pilot heard: still climbing past the new top speed is refused.
    expect(report(b, at(0.97, 12), 400)).toBe("TOO_FAST");
  });

  test("travel is bounded by the speed the clock allows, and a stall's worth arrives whole", () => {
    const guard = new FlightGuard(0), half = [STATS.maxSpeed * 0.5, 0, 0] as Vec3;
    const a = check(guard, from(), moved(from(), half)) as FlightState;
    const b = check(guard, a, moved(a, half)) as FlightState;
    expect(typeof b).toBe("object");
    expect(check(guard, b, moved(b, half))).toBe("TOO_FAR");
    // After a stall of silence the credit is a stall's worth, no more.
    const whole = [STATS.maxSpeed * 0.95 * TRAVEL_LIMIT.stallSeconds, 0, 0] as Vec3;
    expect(typeof check(guard, b, moved(b, whole), TRAVEL_LIMIT.stallSeconds * 1000)).toBe("object");
    expect(check(new FlightGuard(0), from(), moved(from(), [STATS.maxSpeed * 3, 0, 0]), 60_000)).toBe("TOO_FAR");
  });

  test("a path through a solid is refused, the same path in open space is not", () => {
    const reach = STATS.maxSpeed * 0.5;
    const solid: Collider = { kind: "SPHERE", center: add(from().position, [0, 0, reach / 2]), radius: reach / 8 };
    const world: FlightWorld = { colliders: (_center, _reach, visit) => visit(solid), objects() {} };
    const through = moved(from(), [0, 0, reach]);
    expect(check(new FlightGuard(0), from(), through, 0, 0, world)).toBe("BLOCKED");
    expect(typeof check(new FlightGuard(0), from(), through)).toBe("object");
    // Round it, the hull clears.
    expect(typeof check(new FlightGuard(0), from(), moved(from(), [reach, 0, 0]), 0, 0, world)).toBe("object");
  });

  test("an impact no speed of the hull's could lose is refused", () => {
    const state = from();
    expect(typeof check(new FlightGuard(0), state, state, 0, STATS.maxSpeed)).toBe("object");
    expect(check(new FlightGuard(0), state, state, 0, STATS.maxSpeed * 1.2)).toBe("TOO_HARD");
  });

  test("an attitude turned further than the hull can is refused, and the travel and turning it asked for stay unspent", () => {
    const guard = new FlightGuard(0), over = axisAngle([0, 1, 0], Math.PI / 2);
    const previous: FlightState = { ...from(), velocity: scale(forwardOf(from().orientation), STATS.maxSpeed * 0.5), throttle: 0.5 };
    expect(check(guard, previous, { ...previous, orientation: over, velocity: scale(forwardOf(over), STATS.maxSpeed * 0.5) })).toBe("TOO_SHARP");
    const whole = axisAngle([0, 1, 0], STATS.yawRate * TURN_LIMIT.stallSeconds * 0.95);
    const report = { ...moved(previous, [0, 0, STATS.maxSpeed * 0.95]), orientation: whole, velocity: scale(forwardOf(whole), STATS.maxSpeed * 0.5) };
    expect(check(guard, previous, report)).toEqual(report);
  });
});
