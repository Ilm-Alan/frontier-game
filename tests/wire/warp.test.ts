import { afterEach, describe, expect, test } from "bun:test";
import { fightShip } from "../harness/combat";
import { speedOf } from "../../src/shared/flight";
import { fly, frameTimes, startFlight, type Flight, type Keys } from "./rig";

let flight: Flight;
afterEach(() => flight?.h.stop());

/** A started helm at full speed toward Mars, and a way to fly on for `seconds` at `fps`. */
async function cruising(fps: number) {
  flight = await startFlight({ latency: { up: 25, down: 25 } });
  flight.pilot.keys = { ...flight.pilot.keys, throttleUp: true };
  let seed = fps;
  return (seconds: number) => fly(flight, frameTimes(fps, seconds, seed++, flight.h.clock + 1));
}
const keyPulse = (start: number, ...steps: [seconds: number, keys: Partial<Keys>][]) => steps.map(([seconds, keys]): [number, Partial<Keys>] => [start + seconds * 1000, keys]);

describe("Warp readiness on the wire", () => {
  test("a real slowdown is not full speed on the shard or in the client, and reacceleration is ready at once", async () => {
    const go = await cruising(60);
    const { client, ship, pilot, wire } = flight;
    go(1);
    expect(pilot.fast()).toBe(true);
    const braked = flight.h.clock;
    pilot.press(...keyPulse(braked, [0.1, { throttleUp: false, throttleDown: true }], [0.5, { throttleDown: false, throttleUp: true }]));
    go(0.3);
    expect(pilot.fast()).toBe(false);
    expect(wire.direct(() => client.command("warpStart", { anchorId: "MARS" }))).toMatchObject({ status: "REJECTED", reason: "WARP_TOO_SLOW" });
    go(2.5);
    expect(speedOf(ship.state)).toBeGreaterThanOrEqual(ship.stats.maxSpeed - 1e-9);
    expect(pilot.fast()).toBe(true);
    expect(wire.direct(() => client.command("warpStart", { anchorId: "MARS" })).status).toBe("APPLIED");
    expect(ship.flightPath?.kind).toBe("WARP");
  });

  test("combat refuses Warp on the shard and the client sees the fight", async () => {
    const go = await cruising(60);
    const { client, ship, shard, pilot, wire } = flight;
    go(1);
    fightShip(shard, ship);
    go(0.5);
    expect(pilot.inCombat).toBe(true);
    expect(wire.direct(() => client.command("warpStart", { anchorId: "MARS" }))).toMatchObject({ status: "REJECTED", reason: "IN_COMBAT" });
  });
});
