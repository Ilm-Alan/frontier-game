import { afterEach, expect, test } from "bun:test";
import { EARTH, startSystem } from "../harness/system";
import { fightShip } from "../harness/combat";
import { type Harness } from "../harness";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip, harbourState } from "../../src/server/system/ships";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import { add, clearFlightOverlap, contact, distance, flightStats, forwardOf, IDLE_INPUT, keelOffsets, restingState, stepFlight, type FlightState, type FlightStats, type FlightWorld, type Vec3 } from "../../src/shared/flight";
import { SOL_MINEABLES } from "../../src/shared/mining";
import { SOL, stationById, systemWorld } from "../../src/shared/space";

let h: Harness;
afterEach(() => h?.stop());

async function flying(name: string, position?: Vec3) {
  const client = await h.newPlayer(name), shipId = grantShip(h.db, client.id);
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  client.dev("system.helm");
  if (position) client.dev("system.teleport", { position });
  return { client, ship: h.shard<SystemShard>(EARTH).ships.get(shipId)! };
}

function expectClear(state: FlightState, stats: FlightStats, world: FlightWorld) {
  const forward = forwardOf(state.orientation);
  world.colliders(state.position, stats.radius + stats.keel, solid => {
    for (const offset of keelOffsets(stats)) {
      const center: Vec3 = [state.position[0] + forward[0] * offset, state.position[1] + forward[1] * offset, state.position[2] + forward[2] * offset];
      expect(contact(center, stats.radius, solid)?.depth ?? 0).toBeLessThanOrEqual(0.001);
    }
  });
}

for (const kind of ["ROCK", "SALVAGE", "CACHE"] as const) {
  test(`${kind} restores around an overlapping ship without damage or trapping its hull`, async () => {
    h = await startSystem();
    const node = [...SOL_MINEABLES.values()].find(m => m.kind === kind)!;
    const { client, ship } = await flying("Ada", add(node.rock.position, [0, 100, 0]));
    const shard = h.shard<SystemShard>(EARTH);
    client.dev("system.break", { rockId: node.rock.id });
    client.dev("system.teleport", { position: node.rock.position });
    // Idle cabins skip ordinary flight collision work: restoration must separate them too.
    expect(client.command("helm_leave", {}).status).toBe("APPLIED");
    const shields = ship.defense.shields;
    client.drain();
    h.jump(node.respawnMs - 100);
    expect(shard.mining.broken.has(node.rock.id)).toBe(true);
    h.advance(100);
    expect(client.all("rocks_restored").flatMap(e => e.ids)).toContain(node.rock.id);
    expect(shard.mining.broken.has(node.rock.id)).toBe(false);
    expectClear(ship.state, ship.stats, systemWorld(SOL, shard.mining.broken));
    expect(ship.defense.shields).toBe(shields);
    client.dev("system.helm");
    // A first discovery may raise capacity; hold recovery off to expose any collision damage.
    fightShip(shard, ship);
    h.advance(1000);
    expectClear(ship.state, ship.stats, systemWorld(SOL, shard.mining.broken));
    expect(ship.defense.shields).toBe(shields);
  });
}

test("docked pilots and idle cabins do not accelerate a nearby mining node", async () => {
  h = await startSystem();
  const station = stationById(SOL, "GANTRY_WORKS")!;
  const node = [...SOL_MINEABLES.values()].find(m => m.kind === "ROCK" && distance(m.rock.position, station.position) < 1000)!;
  const at = add(node.rock.position, [0, 100, 0]);
  const ada = await flying("Ada", at);
  await flying("Bo", at);
  const cy = await flying("Cy", at);
  expect(cy.client.command("helm_leave", {}).status).toBe("APPLIED");
  const dee = await flying("Dee", harbourState(station, () => 0.5).position);
  expect(distance(dee.ship.state.position, node.rock.position)).toBeLessThan(1500);
  ada.client.dev("system.break", { rockId: node.rock.id });
  const shard = h.shard<SystemShard>(EARTH);
  h.jump(90_000); // Three pilots would already have restored it at 2x.
  expect(shard.mining.broken.has(node.rock.id)).toBe(true);
  h.jump(29_900);
  expect(shard.mining.broken.has(node.rock.id)).toBe(true);
  h.advance(100); // Two eligible ships: 1.5x, hence a 120-second return.
  expect(shard.mining.broken.has(node.rock.id)).toBe(false);
});

test("restoration escape clears the full keel and adjacent solids beyond the ordinary contact search", () => {
  const stats = flightStats(CONTENT.ships[STARTER_HULL]!, []), state = restingState([0, 0, 0], [0, 0, 0, 1]);
  state.velocity = [0, 0, 100];
  const world: FlightWorld = { colliders(_at, _reach, visit) {
    visit({ kind: "SPHERE", center: [0, 0, 0], radius: 50 });
    visit({ kind: "BOX", center: [-60, 0, 0], half: [10, 100, 100], orientation: [0, 0, 0, 1] });
  } };
  expect(clearFlightOverlap(state, stats, world)).toBe(true);
  expectClear(state, stats, world);
  const step = stepFlight(state, IDLE_INPUT, stats, 0.1, world);
  expect(step.impact).toBe(0);
  expect(step.state.stun).toBe(0);
  expectClear(step.state, stats, world);
});
