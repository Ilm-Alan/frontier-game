import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addItems } from "../../src/server/character/character";
import { countItem } from "../../src/shared/loadout";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";
import { shardOf, standAt } from "../harness/zone";

let h: Harness | undefined;
let dir: string | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

async function diskGame() {
  dir = mkdtempSync(join(tmpdir(), "frontier-defeat-"));
  const database = join(dir, "frontier.db");
  h = await startGame({ database, uptimeMs: 7_200_000, wallTimeMs: 1_800_000_000_000 });
  return database;
}

test("a fallen captain and their body's identity, expiry, salvage and rights survive a restart, recovered only once", async () => {
  const database = await diskGame();
  const ada = await h!.newPlayer("Ada"), bo = await h!.newPlayer("Bo");
  const zone = shardOf(h!), p = zone.players.get(ada.id)!;
  standAt(h!, ada, [-2, 0, -25]);
  standAt(h!, bo, [-2, 0, -25]);
  addItems(p.c, [{ item: "IRON_ORE", quantity: 4 }]);
  ada.dev("zone.defeat");
  const body = [...zone.bodies.values()][0]!;
  const wall = h!.wallNow(), remaining = body.entity.corpseExpiresAt! - h!.now();
  const rights = [...body.shares].sort();
  await h!.stop();
  h = await startGame({ database, uptimeMs: 19, wallTimeMs: wall + 5000 });
  const back = h.connect((await h.login("player_ada")).identity);
  const session = back.take("session_ready"), reloaded = shardOf(h), captain = reloaded.players.get(ada.id)!;
  expect(session.zone!.combat).toMatchObject({ defeated: true, shields: { value: 0 } });
  expect(session.player.motion.position).toEqual(body.entity.motion.position);
  const saved = reloaded.bodies.get(body.entity.id)!;
  expect([...saved.shares].sort()).toEqual(rights);
  expect(saved.entity.corpseExpiresAt! - h.now()).toBe(remaining - 5000);
  expect(countItem(captain.c, "IRON_ORE")).toBe(0);
  expect(saved.items.filter(Boolean)).toHaveLength(1);
  expect(back.command("respawn", {}).status).toBe("APPLIED");
  standAt(h, back, [...saved.entity.motion.position]);
  expect(back.command("loot_take", { sourceId: saved.entity.id }).status).toBe("APPLIED");
  expect(back.command("loot_take", { sourceId: saved.entity.id }).status).toBe("REJECTED");
  expect(countItem(captain.c, "IRON_ORE")).toBe(4);

  const nextWall = h.wallNow();
  await h.stop();
  h = await startGame({ database, uptimeMs: 67, wallTimeMs: nextWall + 1000 });
  const again = h.connect((await h.login("player_ada")).identity);
  again.take("session_ready");
  expect(countItem(shardOf(h).players.get(ada.id)!.c, "IRON_ORE")).toBe(4);
  expect(shardOf(h).bodies.get(body.entity.id)!.items.some(Boolean)).toBe(false);
});

test("Shields persist after the disconnect stay ends and across an independent server restart without offline healing", async () => {
  const database = await diskGame();
  const ada = await h!.newPlayer("Ada"), zone = shardOf(h!), p = zone.players.get(ada.id)!;
  p.combat.shields.value = 7;
  p.combat.shields.regenPerSecond = 0;
  p.combat.shields.asOf = h!.now();
  ada.close();
  h!.advance(10_000);
  expect(zone.players.has(ada.id)).toBe(false);
  const back = h!.connect((await h!.login("player_ada")).identity);
  expect(back.take("session_ready").zone!.combat.shields.value).toBe(7);
  const wall = h!.wallNow();
  await h!.stop();
  h = await startGame({ database, uptimeMs: 100, wallTimeMs: wall + 60_000 });
  const again = h.connect((await h.login("player_ada")).identity);
  expect(again.take("session_ready").zone!.combat.shields.value).toBe(7);
});

test("a disconnected captain can be defeated during the stay and returns still down", async () => {
  h = await startGame();
  const ada = await h.newPlayer("Ada"), zone = shardOf(h), p = zone.players.get(ada.id)!;
  ada.close();
  zone.devDefeat(p);
  h.advance(10_000);
  expect(zone.players.has(ada.id)).toBe(false);
  const back = h.connect((await h.login("player_ada")).identity);
  expect(back.take("session_ready").zone!.combat).toMatchObject({ defeated: true, shields: { value: 0 } });
});
