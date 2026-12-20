import { afterEach, expect, test } from "bun:test";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import { trafficPose } from "../../src/shared/traffic";
import { clearOfRooms, DRESSING_RANGE, WINDOW_DRESSING } from "../../src/shared/window-dressing";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";

let harness: Harness | undefined;
afterEach(() => harness?.stop());

const reach = (hull: string) => CONTENT.ships[hull]!.radius + CONTENT.ships[hull]!.keel;
/** The biggest hull a captain may wait in: any of them may stand at a berth. */
const BIGGEST = Math.max(...Object.keys(CONTENT.ships).map(reach));

test("berths and passers-by keep every hull clear of the rooms and their plating", () => {
  for (const [zone, { berths, traffic }] of Object.entries(WINDOW_DRESSING)) {
    for (const { at } of berths) expect(clearOfRooms(zone, at, BIGGEST), `${zone} berth at ${at}`).toBe(true);
    if (!traffic) continue;
    for (const vehicle of traffic.vehicles.values()) {
      const lane = traffic.lanes.get(vehicle.lane)!;
      for (let t = 0; t < lane.cycleSeconds; t += 0.25) {
        const { position } = trafficPose(traffic, vehicle, t * 1000);
        expect(clearOfRooms(zone, position, reach(vehicle.hull)), `${vehicle.id} at ${t} s`).toBe(true);
      }
    }
  }
});

test("at most one passer-by is drawn outside any zone at a time", () => {
  for (const [zone, { traffic }] of Object.entries(WINDOW_DRESSING)) {
    if (!traffic) continue;
    const cycle = Math.max(...[...traffic.lanes.values()].map(lane => lane.cycleSeconds));
    for (let t = 0; t < cycle; t += 0.5) {
      const drawn = [...traffic.vehicles.values()].filter(vehicle => Math.hypot(...trafficPose(traffic, vehicle, t * 1000).position) <= DRESSING_RANGE);
      expect(drawn.length, `${zone} at ${t} s`).toBeLessThanOrEqual(1);
    }
  }
});

test("a zone's windows wait your own ship first, then the ships docked at its station, owners aboard", async () => {
  harness = await startGame();
  const ada = await harness.newPlayer("Ada"), bob = await harness.newPlayer("Bob");
  harness.advance(100);
  const adas = ada.dev("zone.ship") as { shipId: string }, own = adas.shipId;
  expect(ada.all("window_ships").at(-1)!.ships).toMatchObject([{ shipId: own, hull: STARTER_HULL }]);
  // Bob beams up to his ship: it waits at Faraday's spread, docked, behind Ada's own.
  const bobs = bob.dev("zone.ship") as { shipId: string };
  bob.dev("dev.goto", { address: { kind: "SYSTEM", id: "SOL", region: "EARTH" }, arrival: { kind: "RECALL", shipId: bobs.shipId, zoneId: "FARADAY_STATION" } });
  harness.advance(1000);
  expect(ada.all("window_ships").at(-1)!.ships.map(ship => ship.shipId)).toEqual([own, bobs.shipId]);
});
