import { afterEach, describe, expect, test } from "bun:test";
import { speedOf } from "../../src/shared/flight";
import { FPS, fly, frameTimes, settle, startFlight, type Flight, type KeyEvent, type Keys, type Mouse, type Settled } from "./rig";

let flight: Flight;
afterEach(() => flight?.h.stop());

const press = (start: number, ...steps: [seconds: number, keys: Partial<Keys>][]): KeyEvent[] => steps.map(([seconds, keys]) => [start + seconds * 1000, keys]);

/** The shard holds exactly what the pilot reported, to the wire's rounding, and never refused a report. */
const SETTLED = { position: 1e-3, velocity: 1e-3, speed: 1e-6, throttle: 1e-5, nose: 1e-5 };

function expectSettled(end: Settled) {
  expect(end.corrections).toBe(0);
  expect(end.position).toBeLessThan(SETTLED.position);
  expect(end.velocity).toBeLessThan(SETTLED.velocity);
  expect(end.speed).toBeLessThan(SETTLED.speed);
  expect(end.throttle).toBeLessThan(SETTLED.throttle);
  expect(end.nose).toBeLessThan(SETTLED.nose);
}

/** The shard at every tick, the client straight after every rebase and at every frame: all at the hull's maximum. */
function expectHeldAtMax(shardSlowest: number, since: number) {
  const { pilot, ship } = flight, max = ship.stats.maxSpeed;
  expect(max - shardSlowest).toBeLessThan(1e-9);
  for (const rebase of pilot.rebases) expect(max - rebase.speed).toBeLessThan(1e-9);
  const frames = pilot.speeds.filter(frame => frame.at > since);
  expect(frames.length).toBeGreaterThan(100);
  for (const frame of frames) expect(max - frame.speed).toBeLessThan(1e-9);
}

describe("flight by keys, client and shard through the real wire", () => {
  for (const fps of FPS) test(`${fps} fps: turns, rolls, pitch, throttle and brake never move the pilot's own flight, and the shard holds what they reported at any latency`, async () => {
    for (const latency of [{ up: 0, down: 40 }, { up: 25, down: 25 }, { up: 100, down: 25 }]) {
      flight = await startFlight({ speed: 90, latency });
      const { pilot, ship } = flight, t0 = flight.h.clock;
      pilot.press(...press(t0,
        [0.3, { throttleUp: true }], [1.2, { yawRight: true }], [2.2, { yawRight: false, rollRight: true }], [3.2, { rollRight: false, pitchUp: true }],
        [4.2, { pitchUp: false, yawLeft: true, pitchDown: true }], [5.2, { yawLeft: false, pitchDown: false }],
        [5.5, { throttleUp: false, throttleDown: true }], [6.3, { throttleDown: false }], [6.6, { throttleUp: true }]));
      fly(flight, frameTimes(fps, 8, fps, t0));
      expect(pilot.rebases.length).toBeGreaterThan(60);
      // The shard's states never move the pilot's own flight, at any uplink.
      for (const rebase of pilot.rebases) {
        expect(rebase.position).toBe(0);
        expect(rebase.velocity).toBe(0);
      }
      // The brake took speed off and the throttle brought it back: the stream really flew.
      expect(speedOf(ship.state)).toBeGreaterThan(90);
      expectSettled(settle(flight, 3));
      await flight.h.stop();
    }
  });

  for (const fps of FPS) test(`${fps} fps: key turns and rolls at full throttle hold the speed at the hull's maximum, predicted and authoritative`, async () => {
    flight = await startFlight({ latency: { up: 25, down: 25 } });
    const { pilot, ship } = flight, t0 = flight.h.clock;
    pilot.press(...press(t0,
      [0.2, { throttleUp: true }], [0.5, { yawRight: true }], [1.4, { yawRight: false, pitchUp: true, rollLeft: true }], [2.4, { pitchUp: false, yawLeft: true }],
      [3.2, { yawLeft: false, rollLeft: false, rollRight: true, pitchDown: true }], [4.2, { rollRight: false, pitchDown: false }]));
    let slowest = Infinity;
    flight.wire.onTick = () => { slowest = Math.min(slowest, speedOf(ship.state)); };
    fly(flight, frameTimes(fps, 6, fps + 1, t0));
    expect(pilot.rebases.length).toBeGreaterThan(50);
    expectHeldAtMax(slowest, t0 + 600);
    expectSettled(settle(flight, 2));
  });
});

describe("mouselook steering, client and shard through the real wire", () => {
  /** A brisk, smooth sweep of the mouse about both axes, with a pause now and then (a hand lifting off). */
  const sweep: Mouse = { hz: 500, rates: t => [0.9 * Math.sin(t * 0.8) * (t % 5 < 4.2 ? 1 : 0), 0.5 * Math.cos(t * 0.55)] };

  for (const fps of FPS) test(`${fps} fps: a mouse sweep at full throttle keeps the speed at the maximum for 20 s, and the settled pose is the shard's`, async () => {
    flight = await startFlight({ latency: { up: 25, down: 25 } });
    const { pilot, ship } = flight, t0 = flight.h.clock, max = ship.stats.maxSpeed;
    pilot.keys = { ...pilot.keys, throttleUp: true };
    pilot.steer(sweep, t0);
    // The roll keys now and then, as the hand on the keyboard does while the mouse steers.
    pilot.press(...press(t0, [3, { rollRight: true }], [4.5, { rollRight: false }], [9, { rollLeft: true }], [10.2, { rollLeft: false }]));
    let slowest = Infinity, spin = 0;
    flight.wire.onTick = () => { slowest = Math.min(slowest, speedOf(ship.state)); };
    for (const at of frameTimes(fps, 20, fps + 2, t0)) {
      pilot.frame(at);
      spin = Math.max(spin, Math.hypot(...pilot.pilot.state.spin));
    }
    // The nose really swung: the hull turns at 80°/s at most, and the sweep asks for most of that.
    expect(spin).toBeGreaterThan(0.5);
    expect(pilot.rebases.length).toBeGreaterThan(150);
    expectHeldAtMax(slowest, t0 + 1000);
    pilot.steer(null, flight.h.clock);
    expectSettled(settle(flight, 2));
    expect(max - speedOf(ship.state)).toBeLessThan(1e-9);
  });
});
