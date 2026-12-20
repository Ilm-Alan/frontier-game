import { describe, expect, test } from "bun:test";
import { startSystem } from "../harness/system";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import {
    add, axisAngle, cloneState, contact, distance, EMPTY_WORLD, flightStats, forwardOf, IDLE_INPUT, keelOffsets, restingState, scale,
    type Collider, type FlightInput, type FlightState, type FlightWorld,
} from "../../src/shared/flight";
import { FLIGHT_CONTROL, FlightSamples, Pilot, SAMPLE_MS, type FlightUpdate } from "../../src/shared/pilot";
import { SOL } from "../../src/shared/space";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip } from "../../src/server/system/ships";
import { Helm } from "../harness/helm";

const STATS = flightStats(CONTENT.ships[STARTER_HULL]!, []);
const START: FlightState = { ...restingState([0, 20_000_000, 0], [0, 0, 0, 1]), throttle: 0.5, velocity: [0, 0, 50] };
const RIGHT: FlightInput = { ...IDLE_INPUT, yaw: 1, throttleUp: true };
const LEFT: FlightInput = { ...IDLE_INPUT, yaw: -1, throttleDown: true };
const PLACED = restingState([3000, 40_000_000, -7000], axisAngle([0, 1, 0], 1.2));

function expectPose(actual: FlightState, expected: FlightState) {
  expect(distance(actual.position, expected.position)).toBeLessThan(1e-6);
  expect(distance(actual.velocity, expected.velocity)).toBeLessThan(1e-6);
  expect(distance(forwardOf(actual.orientation), forwardOf(expected.orientation))).toBeLessThan(1e-6);
  expect(actual.throttle).toBeCloseTo(expected.throttle, 8);
}

function expectReplicatedPose(actual: FlightState, expected: FlightState) {
  expect(distance(actual.position, expected.position)).toBeLessThan(0.01);
  expect(distance(actual.velocity, expected.velocity)).toBeLessThan(0.02);
  // The attitude is the pilot's own and the shard's is what was reported, to the wire's precision.
  expect(distance(forwardOf(actual.orientation), forwardOf(expected.orientation))).toBeLessThan(0.001);
  expect(Math.abs(actual.throttle - expected.throttle)).toBeLessThan(0.01);
}

/** The pilot, flown on in frames of `ms` to `until`, as a render loop does. */
function fly(pilot: Pilot, input: FlightInput, from: number, until: number, ms = 1000 / 60) {
  for (let at = from + ms; at < until + 1e-9; at += ms) pilot.predict(input, at);
}

describe("flight wire sampling", () => {
  for (const fps of [144]) test(`${fps} fps: computed steering stays on the heartbeat; raw actions wake one frame`, () => {
    const samples = new FlightSamples(), sent: number[] = [];
    for (let frame = 0; frame < fps * 10; frame++) {
      const now = frame * 1000 / fps;
      // A drag start/release and a key down/up in each two-second interval, independent of controller axis flips.
      const action = frame % (fps * 2);
      if ([0, 2, fps, fps + 2].includes(action)) samples.changed();
      const due = samples.due(now, frame);
      if (due) sent.push(now);
      if ([0, 2, fps, fps + 2].includes(action)) expect(due).toBe(true);
      // Even another action in the same frame cannot send twice.
      expect(samples.due(now, frame)).toBe(false);
    }
    let peak = 0;
    for (let i = 0; i < sent.length; i++) peak = Math.max(peak, sent.filter(at => at >= sent[i]! && at < sent[i]! + 1000).length);
    expect(peak).toBeLessThanOrEqual(25);
    expect(sent.length).toBeGreaterThan(100);
  });

  test("an action after this frame's sample survives until the next frame", () => {
    const samples = new FlightSamples();
    expect(samples.due(0, 0)).toBe(true);
    samples.changed();
    expect(samples.due(1, 0)).toBe(false);
    expect(samples.due(8, 1)).toBe(true);
    expect(samples.due(16, 2)).toBe(false);
  });
});

describe("a pilot flies their own ship", () => {
  test("within a context a shard state never moves the flight, however late or different", () => {
    const pilot = new Pilot(SOL, STATS, EMPTY_WORLD, START, 1, 0);
    fly(pilot, RIGHT, 0, 500);
    const flown = cloneState(pilot.state), at = pilot.at;
    const elsewhere = { ...restingState([9, 9, 9], [0, 0, 0, 1]), throttle: 1 };
    expect(pilot.reconcile({ state: elsewhere, context: 1, ack: 3, input: LEFT, at: 200 }, 500)).toBe(true);
    expect(pilot.state).toEqual(flown);
    expect(pilot.at).toBe(at);
    expect(pilot.context).toBe(1);
    // The next frame carries on from the pilot's own flight.
    pilot.predict(RIGHT, 520);
    expect(distance(pilot.state.position, flown.position)).toBeGreaterThan(0.1);
    expect(distance(pilot.state.position, elsewhere.position)).toBeGreaterThan(1000);
  });

  test("a new context takes the shard's state whole and flies it on to now under the shard's controls", () => {
    const pilot = new Pilot(SOL, STATS, EMPTY_WORLD, START, 1, 0);
    fly(pilot, RIGHT, 0, 300);
    expect(pilot.reconcile({ state: PLACED, context: 2, ack: 0, input: LEFT, at: 1000 }, 1000)).toBe(true);
    expect(pilot.context).toBe(2);
    expect(pilot.state.orientation).toEqual(PLACED.orientation);
    expectPose(pilot.state, PLACED);
    // Seen 200 ms late, the placement has been flying under its controls meanwhile.
    const late = new Pilot(SOL, STATS, EMPTY_WORLD, START, 1, 0);
    expect(late.reconcile({ state: { ...PLACED, throttle: 0.5, velocity: [0, 0, 50] }, context: 2, ack: 0, input: LEFT, at: 1000 }, 1200)).toBe(true);
    const expected = new Pilot(SOL, STATS, EMPTY_WORLD, { ...PLACED, throttle: 0.5, velocity: [0, 0, 50] }, 2, 1000);
    expected.predict(LEFT, 1200);
    expectPose(late.state, expected.state);
    expect(distance(late.state.position, PLACED.position)).toBeGreaterThan(1);
    expect(late.at).toBe(1200);
  });

  test("a state seen long after its context began is flown on for one second at most", () => {
    const moving = { ...PLACED, throttle: 0.5, velocity: [0, 0, 50] as [number, number, number] };
    const pilot = new Pilot(SOL, STATS, EMPTY_WORLD, START, 1, 0);
    expect(pilot.reconcile({ state: moving, context: 2, ack: 0, input: IDLE_INPUT, at: 1000 }, 61_000)).toBe(true);
    const reference = new Pilot(SOL, STATS, EMPTY_WORLD, moving, 2, 1000);
    for (let at = 1000; at < 2000; at += 250) reference.step(IDLE_INPUT, 0.25, at);
    expectPose(pilot.state, reference.state);
    expect(pilot.at).toBe(61_000);
  });

  test("a ship someone or something else flies is the shard's state, replaced as each arrives", () => {
    const pilot = new Pilot(SOL, STATS, EMPTY_WORLD, START, 1, 0);
    fly(pilot, RIGHT, 0, 300);
    const spinning = { ...PLACED, spin: [0, 0.3, 0] as [number, number, number] };
    expect(pilot.reconcile({ state: spinning, context: 1, ack: 1, input: IDLE_INPUT, at: 400 }, 400, true)).toBe(true);
    expect(pilot.state.orientation).toEqual(spinning.orientation);
    expect(pilot.state.spin).toEqual(spinning.spin);
    const later = restingState([1, 2, 3], [0, 0, 0, 1]);
    expect(pilot.reconcile({ state: later, context: 1, ack: 2, input: IDLE_INPUT, at: 450 }, 450, true)).toBe(true);
    expectPose(pilot.state, later);
  });

  test("an older state is refused: an earlier context, or an earlier moment of this one", () => {
    const pilot = new Pilot(SOL, STATS, EMPTY_WORLD, START, 1, 0);
    expect(pilot.reconcile({ state: PLACED, context: 2, ack: 0, input: IDLE_INPUT, at: 250 }, 500)).toBe(true);
    const placed = cloneState(pilot.state);
    expect(pilot.reconcile({ state: START, context: 1, ack: 99, input: RIGHT, at: 1000 }, 1000)).toBe(false);
    expect(pilot.reconcile({ state: START, context: 2, ack: 0, input: RIGHT, at: 100 }, 1000, true)).toBe(false);
    expect(pilot.context).toBe(2);
    expect(pilot.state).toEqual(placed);
    // Flight resumes under the new context.
    fly(pilot, RIGHT, 500, 600);
    expect(distance(pilot.state.position, placed.position)).toBeGreaterThan(0.01);
  });

  test("a report is the flight so far in its context and the controls held from here, in sequence", () => {
    const pilot = new Pilot(SOL, STATS, EMPTY_WORLD, START, 4, 0);
    fly(pilot, RIGHT, 0, 200);
    const first = pilot.report(LEFT);
    expect(first).toMatchObject({ seq: 1, context: 4, input: LEFT, impact: 0 });
    expect(first.state).toEqual(pilot.state);
    expect(first.state).not.toBe(pilot.state);
    expect(first.input).not.toBe(LEFT);
    fly(pilot, LEFT, 200, 300);
    const second = pilot.report(RIGHT);
    expect(second.seq).toBe(2);
    expect(second.state).toEqual(pilot.state);
    expect(distance(second.state.position, first.state.position)).toBeGreaterThan(1);
  });

  test("a report's sequence restarts from what the shard took when a new context begins", () => {
    const pilot = new Pilot(SOL, STATS, EMPTY_WORLD, START, 1, 0);
    pilot.report(IDLE_INPUT);
    pilot.report(IDLE_INPUT);
    pilot.reconcile({ state: PLACED, context: 2, ack: 0, input: IDLE_INPUT, at: 100 }, 100);
    expect(pilot.report(IDLE_INPUT)).toMatchObject({ seq: 1, context: 2 });
  });

  test("a report carries the hardest impact flown since the last, then none", () => {
    // A wall of rock dead ahead of a ship under way.
    const wall: Collider = { kind: "SPHERE", center: [0, 20_000_000, 400], radius: 300 };
    const world: FlightWorld = { colliders(_center, _reach, visit) { visit(wall); } };
    const pilot = new Pilot(SOL, STATS, world, { ...START, velocity: [0, 0, 80], throttle: 1 }, 1, 0);
    let struck = 0;
    for (let at = 20; at <= 3000 && !struck; at += 20) struck = pilot.predict(IDLE_INPUT, at);
    expect(struck).toBeGreaterThan(0);
    const hit: FlightUpdate = pilot.report(IDLE_INPUT);
    expect(hit.impact).toBeGreaterThanOrEqual(struck);
    expect(pilot.report(IDLE_INPUT).impact).toBe(0);
  });

  test("a placement discards the impact flown before it", () => {
    const wall: Collider = { kind: "SPHERE", center: [0, 20_000_000, 400], radius: 300 };
    const world: FlightWorld = { colliders(_center, _reach, visit) { visit(wall); } };
    const pilot = new Pilot(SOL, STATS, world, { ...START, velocity: [0, 0, 80], throttle: 1 }, 1, 0);
    let struck = 0;
    for (let at = 20; at <= 3000 && !struck; at += 20) struck = pilot.predict(IDLE_INPUT, at);
    expect(struck).toBeGreaterThan(0);
    pilot.reconcile({ state: PLACED, context: 2, ack: 0, input: IDLE_INPUT, at: 4000 }, 4000);
    expect(pilot.report(IDLE_INPUT).impact).toBe(0);
  });

  test("live flight keeps moving and takes a turn at once, with no word from the shard", () => {
    const pilot = new Pilot(SOL, STATS, EMPTY_WORLD, START, 1, 0);
    const expected = new Pilot(SOL, STATS, EMPTY_WORLD, START, 1, 0);
    for (let at = 50; at <= 1000; at += 50) {
      const input = at <= 500 ? RIGHT : LEFT;
      const before = cloneState(pilot.state);
      pilot.predict(input, at);
      expected.step(input, 0.05, at - 50);
      expect(distance(before.position, pilot.state.position)).toBeGreaterThan(0.01);
      expect(pilot.at).toBe(at);
    }
    expectPose(pilot.state, expected.state);
  });

  test("a stalled render flies one bounded step, and the next frame answers the controls", () => {
    const pilot = new Pilot(SOL, STATS, EMPTY_WORLD, START, 1, 0);
    const bounded = new Pilot(SOL, STATS, EMPTY_WORLD, START, 1, 0);
    pilot.predict(RIGHT, 60_000);
    bounded.step(RIGHT, FLIGHT_CONTROL.maxSeconds, 59_750);
    expectPose(pilot.state, bounded.state);
    const before = cloneState(pilot.state);
    pilot.predict(LEFT, 60_000 + SAMPLE_MS);
    expect(distance(forwardOf(before.orientation), forwardOf(pilot.state.orientation))).toBeGreaterThan(0.001);
    expect(pilot.at).toBe(60_000 + SAMPLE_MS);
  });

  test("the shard holds what the pilot reported, with the same near-surface tangential deflection", async () => {
    const h = await startSystem();
    try {
      const client = await h.newPlayer("SkimmingAda"), address = { kind: "SYSTEM", id: "SOL", region: "EARTH" } as const;
      const shipId = grantShip(h.db, client.id);
      client.dev("dev.goto", { address, arrival: { kind: "LOGIN" } });
      client.dev("system.helm");
      const ship = h.shard<SystemShard>(address).ships.get(shipId)!, body = SOL.bodies.find(body => body.id === "EARTH")!;
      const position = add(body.position, [0, 0, -body.orbitalShell - ship.stats.radius - ship.stats.keel - 0.1]);
      client.dev("system.teleport", { position, forward: [1, 0, 1], speed: ship.stats.maxSpeed });
      const context = ship.context;
      const reports = new Map<number, FlightState>(), send = client.send.bind(client);
      client.send = ((op: string, d: unknown) => {
        if (op === "flight_update") reports.set((d as FlightUpdate).seq, structuredClone((d as FlightUpdate).state));
        return send(op as never, d as never);
      }) as typeof client.send;
      const helm = new Helm(client, ms => h.advance(ms), () => h.now());
      const controls = { ...IDLE_INPUT, throttleUp: true };
      helm.fly(controls, 200);
      // Taken whole: no refusal began a new context, and the shard's state is the pilot's report.
      expect(ship.context).toBe(context);
      expect(ship.seq).toBeGreaterThan(0);
      expectReplicatedPose(ship.state, reports.get(ship.seq)!);
      expect(ship.state.position[0] - position[0]).toBeGreaterThan(5);
      expect(ship.state.velocity[0]).toBeGreaterThan(1);
      expect(ship.state.stun).toBe(0);
      expect(ship.state.throttle).toBeGreaterThan(0);
      const solid = { kind: "SPHERE" as const, center: body.position, radius: body.orbitalShell };
      for (const offset of keelOffsets(ship.stats)) {
        const center = add(ship.state.position, scale(forwardOf(ship.state.orientation), offset));
        expect(contact(center, ship.stats.radius, solid)?.depth ?? 0).toBeLessThan(1e-5);
      }
    } finally {
      await h.stop();
    }
  });
});
