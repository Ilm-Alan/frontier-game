import { afterEach, expect, test } from "bun:test";
import { EARTH, startSystem } from "../harness/system";
import { fightShip } from "../harness/combat";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip } from "../../src/server/system/ships";
import { addItems } from "../../src/server/character/character";
import { distance } from "../../src/shared/flight";
import { LINGER_MS, LOGOUT_MS } from "../../src/shared/protocol/entities";
import { type Harness } from "../harness";

let h: Harness;
let dir: string | undefined;
afterEach(async () => { await h?.stop(); if (dir) rmSync(dir, { recursive: true, force: true }); dir = undefined; });

async function aboard(database = ":memory:") {
  h = await startSystem({ database });
  const ada = await h.newPlayer("Ada"), shipId = grantShip(h.db, ada.id, "ORCHARD_PIONEER");
  ada.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  ada.dev("system.helm");
  const zone = h.shard<SystemShard>(EARTH), ship = zone.ships.get(shipId)!;
  return { ada, zone, ship };
}

test("a helm disconnect leaves its ship live in combat and reconnects to its same captain and ship", async () => {
  const { ada, zone, ship } = await aboard();
  const p = zone.players.get(ada.id)!;
  fightShip(zone, ship);
  expect(ada.command("logout_start", {})).toMatchObject({ status: "REJECTED", reason: "IN_COMBAT" });
  ada.close();
  h.advance(1000);
  expect(zone.ships.get(ship.id)).toBe(ship);
  expect(zone.players.get(ada.id)).toBe(p);
  expect(ship.pilotId).toBe(ada.id);
  const back = h.connect((await h.login("player_ada")).identity);
  expect(back.take("session_ready").space!.state.pilotId).toBe(ada.id);
  expect(zone.ships.get(ship.id)).toBe(ship);
  expect(zone.players.get(ada.id)).toBe(p);
  back.close();
  zone.enemies.forget(ship.id);
  h.advance(100);
  expect(zone.players.has(ada.id)).toBe(false);
  expect(zone.ships.has(ship.id)).toBe(false);
});

test("a disconnected ship in combat leaves at sixty seconds even while combat persists", async () => {
  const { ada, zone, ship } = await aboard();
  const enemy = fightShip(zone, ship);
  ada.close();
  for (let n = 0; n < 59; n++) { enemy.fight.set(ship.id, h.now()); h.jump(1000); }
  enemy.fight.set(ship.id, h.now());
  expect(zone.ships.get(ship.id)).toBe(ship);
  h.advance(1000);
  expect(zone.ships.has(ship.id)).toBe(false);
});

test("a destroyed ship stays defeated in place with its tow choice and salvage across reconnect and restart", async () => {
  dir = mkdtempSync(join(tmpdir(), "frontier-wreck-"));
  const database = join(dir, "frontier.db");
  const { ada, zone, ship } = await aboard(database);
  addItems(zone.players.get(ada.id)!.character, [{ item: "IRON_ORE", quantity: 4 }]);
  ada.dev("system.defense", { shields: 0 });
  const at = [...ship.state.position], remains = ship.derelict!.remains;
  const remaining = ship.derelict!.until - h.now();
  const salvage = zone.mining.salvageOf(remains);
  expect(salvage.items).toHaveLength(4);
  ada.close();
  h.jump(10_000);
  const back = h.connect((await h.login("player_ada")).identity);
  expect(back.take("session_ready").space!.state.derelict).not.toBeNull();
  const live = zone.ships.get(ship.id)!;
  expect(live.state.position).toEqual(at as [number, number, number]);
  expect(live.defense.shields).toBe(0);
  expect(zone.mining.salvageOf(remains).items).toHaveLength(4);
  const wall = h.wallNow();
  await h.stop();
  h = await startSystem({ database, uptimeMs: 5, wallTimeMs: wall + 5000 });
  const again = h.connect((await h.login("player_ada")).identity), session = again.take("session_ready");
  const restored = h.shard<SystemShard>(EARTH), wreck = restored.ships.get(ship.id)!;
  expect(session.space!.state.derelict! - h.now()).toBe(remaining - 15_000);
  expect(wreck.defense.shields).toBe(0);
  expect(wreck.state.position).toEqual(at as [number, number, number]);
  expect(restored.mining.salvageOf(remains)).toEqual(salvage);
  expect(again.command("space_respawn", {}).status).toBe("APPLIED");
  expect(again.command("space_respawn", {}).status).toBe("REJECTED");
  expect(wreck.defense.shields).toBe(wreck.maxDefense.shields);
});

test.each(["logout", "drop"] as const)("a captain who leaves open space by %s comes back to the helm where they left", async how => {
  const { ada, zone, ship } = await aboard();
  const start = [...ship.state.position], position: [number, number, number] = [start[0]! + 4000, start[1]! + 900, start[2]! - 2500];
  ada.dev("system.teleport", { position, speed: 0 });
  h.advance(500);
  const left = [...ship.state.position], shipId = ship.id;
  expect(left).not.toEqual(start);
  if (how === "logout") {
    expect(ada.command("logout_start", {}).status).toBe("APPLIED");
    h.jump(LOGOUT_MS);
    expect(ada.all("logout_ready")).toHaveLength(1);
  }
  ada.close();
  h.jump(LINGER_MS + 1000);
  expect(zone.players.has(ada.id)).toBe(false);
  const back = h.connect((await h.login("player_ada")).identity), session = back.take("session_ready");
  expect(session.space!.state.pilotId).toBe(ada.id);
  expect(zone.ships.get(shipId)!.state.position).toEqual(left as [number, number, number]);
  expect(distance(session.space!.state.state.position, left as [number, number, number])).toBeLessThan(0.01);
});
