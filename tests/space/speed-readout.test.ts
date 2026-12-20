// The helm's speed number comes from the client's predicted ship, taken from each state the shard sends it (a cabin's view, a
// ride, another captain's helm): at a steady throttle it has to read steady however those states reach it.
import { expect, test } from "bun:test";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import { EMPTY_WORLD, flightStats, IDLE_INPUT, restingState, speedOf, stepFlight, type FlightState } from "../../src/shared/flight";
import { Pilot } from "../../src/shared/pilot";
import { encodeMessage } from "../../src/shared/protocol/envelope";
import { SOL } from "../../src/shared/space";
import { shipSpeed } from "../../src/shared/format";

const STATS = flightStats(CONTENT.ships[STARTER_HULL]!, []);
const TICK = 100, FRAME = 1000 / 60;

/** A shard flying at `throttle` of top speed, steady, its states delivered as the wire delivers them and read at frame rate. */
function readouts(throttle: number, latency: number) {
  let server: FlightState = restingState([0, 0, 0], [0, 0, 0, 1]);
  const gather = { ...IDLE_INPUT, throttleUp: true };
  // Throttle rises by accel / (maxSpeed * 120) a substep, so it is reached on a whole number of them.
  server = stepFlight(server, gather, STATS, throttle * STATS.maxSpeed / STATS.accel, EMPTY_WORLD).state;
  const pilot = new Pilot(SOL, STATS, EMPTY_WORLD, server, 1, 0);
  const shown = new Set<string>(), speeds: number[] = [];
  let at = 0;
  for (let tick = 1; tick <= 40; tick++) {
    at = tick * TICK;
    server = stepFlight(server, IDLE_INPUT, STATS, TICK / 1000, EMPTY_WORLD).state;
    const received = JSON.parse(encodeMessage({ state: server, context: 1, ack: 0, input: IDLE_INPUT, at }));
    const arrives = at + latency;
    pilot.predict(IDLE_INPUT, arrives);
    pilot.reconcile(received, arrives, true);
    for (let now = arrives + FRAME; now < arrives + TICK; now += FRAME) {
      pilot.predict(IDLE_INPUT, now);
      const speed = speedOf(pilot.state);
      speeds.push(speed);
      shown.add(shipSpeed(speed).value);
    }
  }
  return { shown: [...shown], speeds, server };
}

test.each([0.633, 0.63, 0.5, 0.25, 0.9])("a steady throttle of %s reads one speed on every frame, whatever the delivery delay", throttle => {
  for (const latency of [0, 17, 45, 120]) {
    const { shown, speeds, server } = readouts(throttle, latency);
    expect(shown).toHaveLength(1);
    // The predicted ship holds the shard's own speed, not a rounded copy's.
    for (const speed of speeds) expect(Math.abs(speed - speedOf(server))).toBeLessThan(1e-4);
  }
});

test("the readout is the nearest whole metre per second, and a speed on a half is the same half however float noise leans", () => {
  expect(shipSpeed(94.5).value).toBe("95");
  for (const noise of [-1e-6, -1e-12, 0, 1e-12, 1e-6]) expect(shipSpeed(94.5 + noise).value).toBe("95");
  expect(shipSpeed(94.4).value).toBe("94");
  expect(shipSpeed(94.6).value).toBe("95");
  expect(shipSpeed(0).value).toBe("0");
});
