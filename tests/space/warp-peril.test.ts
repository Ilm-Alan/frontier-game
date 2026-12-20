import { afterEach, expect, test } from "bun:test";
import { EARTH, startSystem } from "../harness/system";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip } from "../../src/server/system/ships";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import { SOL_REGION_EDGES } from "../../src/shared/deep-space";
import { add, distance, flightStats, normalize, scale, sub, type Vec3 } from "../../src/shared/flight";
import { flightPathState } from "../../src/shared/flight-path";
import { LINGER_MS, LOGOUT_MS, TICK_MS } from "../../src/shared/protocol/entities";
import { SOL } from "../../src/shared/space";
import { ALL_REGIONS, type Harness } from "../harness";

const STOCK = flightStats(CONTENT.ships[STARTER_HULL]!, []);
const earth = SOL_REGION_EDGES.find(edge => edge.regionId === "EARTH")!, luna = SOL_REGION_EDGES.find(edge => edge.regionId === "LUNA")!;
const outside = add(earth.center, scale(normalize(sub(earth.center, luna.center)), earth.radius + 5000));
let h: Harness;
afterEach(() => h?.stop());

/** A captain committed to a Warp to Mars, `ms` into the ride. */
async function riding(ms: number) {
  h = await startSystem({ shards: ALL_REGIONS });
  const client = await h.newPlayer("Ada"), shipId = grantShip(h.db, client.id);
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  client.dev("system.helm");
  const shard = h.shard<SystemShard>(EARTH), ship = shard.ships.get(shipId)!;
  client.dev("system.teleport", { position: outside, forward: normalize(sub(SOL.warpAnchors.get("MARS")!.spread.center, outside)), speed: STOCK.maxSpeed });
  ship.state.throttle = 1;
  expect(client.command("warpStart", { anchorId: "MARS" }).status).toBe("APPLIED");
  const ride = ship.flightPath!;
  h.advance(ms);
  return { client, shard, ship, ride };
}

test("enemies on a ship's route, or already engaged with it, neither target nor hit it once it is committed to a Warp", async () => {
  const { client, shard, ship, ride } = await riding(2000);
  const shields = ship.defense.shields;
  client.drain();
  // One lies exactly where the ship will be next tick; one is spawned already engaged with it.
  const onRoute = shard.enemies.add(CONTENT.spaceEnemies.PIRATE_MARAUDER!, flightPathState(ride, h.now() + TICK_MS).position, [0, 0, 0, 1], null, null);
  const engaged = shard.enemies.enemy((client.dev("system.spawn", { enemyId: "SCOUT_DRONE", distance: 300 }) as { id: string }).id)!;
  expect(engaged.target).toBe(ship.id);
  h.advance(TICK_MS);
  expect([onRoute.target, engaged.target]).toEqual([null, null]);
  expect(client.all("ship_state").at(-1)).toMatchObject({ inCombat: false });
  h.advance(3000);
  expect(ship.flightPath).not.toBeNull();
  expect([onRoute.target, engaged.target]).toEqual([null, null]);
  expect(ship.defense.shields).toBe(shields);
  expect(client.all("ship_hit")).toEqual([]);
});

test("a ship destroyed in a committed Warp stays a derelict where it died and is towed home, never on to the destination", async () => {
  const { client, shard, ship, ride } = await riding(2000);
  const diedAt: Vec3 = [...ship.state.position];
  expect(client.dev("system.defense", { shields: 0 })).toEqual({ shields: 0 });
  expect(ship.derelict).not.toBeNull();
  expect(ship.flightPath).toBeNull();
  expect(client.all("ship_state").at(-1)).toMatchObject({ flightPath: null });
  expect(client.all("ship_destroyed")).toHaveLength(1);
  h.jump(ride.arrivesAt - h.now() + 3000);
  expect(ship.derelict).not.toBeNull();
  expect(distance(ship.state.position, diedAt)).toBeLessThan(1);
  expect(client.command("space_respawn", {}).status).toBe("APPLIED");
  h.advance(3000);
  // Home is the nearest station the captain has charted: a new captain knows Faraday and Ellis Yard.
  const charted = shard.players.get(client.id)!.character.discoveries;
  const station = SOL.stations.filter(station => charted.has(station.id))
    .reduce((best, station) => distance(diedAt, station.position) < distance(diedAt, best.position) ? station : best);
  expect(ship.derelict).toBeNull();
  expect(ship.flightPath).toBeNull();
  expect(distance(ship.state.position, station.position)).toBeLessThan(station.dock);
  expect(ship.defense.shields).toBe(ship.maxDefense.shields);
  expect(client.session!.shard).toEqual(EARTH);
});

test.each(["logout", "drop"] as const)("a captain who leaves mid-Warp by %s rides it to arrival and goes as it arrives", async how => {
  const { client, ride } = await riding(2000);
  if (how === "logout") {
    expect(client.command("logout_start", {}).status).toBe("APPLIED");
    h.advance(LOGOUT_MS);
    expect(client.all("logout_ready")).toHaveLength(1);
  }
  client.close();
  expect(ride.arrivesAt - h.now()).toBeGreaterThan(LINGER_MS);
  h.advance(ride.arrivesAt - h.now() - TICK_MS);
  // Still in the world on the route, so the ride is not skipped; gone on the arrival tick, with no stay after it.
  expect(ALL_REGIONS.filter(address => h.shard<SystemShard>(address).players.has(client.id))).toHaveLength(1);
  h.advance(TICK_MS);
  expect(ALL_REGIONS.filter(address => h.shard<SystemShard>(address).players.has(client.id))).toHaveLength(0);
});
