import { afterEach, expect, test } from "bun:test";
import { add, cloneState, distance, IDLE_INPUT, speedOf } from "../../src/shared/flight";
import { encodeMessage } from "../../src/shared/protocol";
import { SOL, stationById } from "../../src/shared/space";
import { fly, frameTimes, settle, startFlight, type Flight } from "./rig";

let flight: Flight;
afterEach(() => flight?.h.stop());

/** Open space above Ellis Yard, which is nearer than Faraday or Gantry Works. */
const BY_ELLIS = add(stationById(SOL, "ELLIS_YARD")!.position, [0, 3000, 0]);
const inSpread = (position: readonly number[], id: string) => {
  const { spread } = stationById(SOL, id)!;
  return distance(position, spread.center) <= spread.radius;
};

const fps = 60;
test(`a pilot flying at speed is destroyed, the dead console refuses throttle, and the owner's tow restores a whole ship at the nearest charted station`, async () => {
  flight = await startFlight({ position: BY_ELLIS, latency: { up: 25, down: 25 } });
  const { client, ship, shard, wire, pilot, h } = flight;
  // Faraday and Gantry Works are charted, nearer Ellis Yard is not: the tow passes it over.
  const found = shard.players.get(client.id)!.character.discoveries;
  found.clear();
  for (const id of ["FARADAY", "GANTRY_WORKS"]) found.add(id);
  let seed = fps;
  const go = (seconds: number) => fly(flight, frameTimes(fps, seconds, seed++, h.clock + 1));
  const t0 = h.clock;
  pilot.press([t0 + 100, { throttleUp: true }], [t0 + 600, { yawRight: true }]);
  go(1.5);
  expect(speedOf(ship.state)).toBeGreaterThan(40);

  wire.direct(() => client.dev("system.defense", { shields: 0 }));
  expect(ship.derelict).not.toBeNull();
  go(0.5);
  // The client has been told, and has the wreck as the shard keeps it: where it died, flown no further.
  expect(pilot.derelict).toBeCloseTo(ship.derelict!.until, 1);
  const frozen = structuredClone(ship.state);
  expect(distance(pilot.pilot.state.position, frozen.position)).toBeLessThan(0.01);
  // Pressing on (throttle, steering) at frame rate changes nothing: the client drops them, and the shard drops what it is sent anyway.
  pilot.press([h.clock + 50, { yawRight: false, throttleUp: false }], [h.clock + 300, { throttleUp: true, yawLeft: true }]);
  wire.direct(() => client.send("flight_update", JSON.parse(encodeMessage({
    seq: ship.seq + 1, context: ship.context, input: { ...IDLE_INPUT, throttleUp: true, yaw: 1 },
    state: { ...cloneState(frozen), position: add(frozen.position, [0, 0, 20]) }, impact: 0,
  }))));
  go(1.5);
  expect(ship.state).toEqual(frozen);
  expect(distance(pilot.pilot.state.position, frozen.position)).toBeLessThan(0.01);
  expect(distance(pilot.pilot.state.velocity, frozen.velocity)).toBeLessThan(0.01);
  expect(wire.direct(() => client.command("warpStart", { anchorId: "MARS" }))).toMatchObject({ status: "REJECTED", reason: "DESTROYED" });

  pilot.press([h.clock + 50, { throttleUp: false, yawLeft: false }]);
  go(0.2);
  expect(wire.direct(() => client.command("space_respawn", {})).status).toBe("APPLIED");
  go(0.5);
  expect(ship.derelict).toBeNull();
  expect(pilot.derelict).toBeNull();
  expect(inSpread(ship.state.position, "FARADAY")).toBe(true);
  expect(ship.defense.shields).toBe(ship.maxDefense.shields);
  expect(speedOf(ship.state)).toBeLessThan(0.01);
  expect(distance(pilot.pilot.state.position, ship.state.position)).toBeLessThan(0.01);
  const at = ship.state.position;
  pilot.press([h.clock + 100, { throttleUp: true }]);
  go(1.5);
  expect(speedOf(ship.state)).toBeGreaterThan(40);
  expect(distance(ship.state.position, at)).toBeGreaterThan(10);
  // Still accelerating, so the two clocks' integration steps differ by a few millimetres.
  const end = settle(flight, 1);
  expect(end.position).toBeLessThan(0.01);
  expect(end.velocity).toBeLessThan(0.02);
});
