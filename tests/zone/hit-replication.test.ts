import { afterEach, expect, test } from "bun:test";
import { DETAIL_RANGE } from "../../src/server/shard/base";
import { startGame } from "../harness/game";
import { shardOf, standAt } from "../harness/zone";
import type { Harness, ScriptedClient } from "../harness";

let h: Harness;
afterEach(() => h?.stop());

async function fight() {
  h = await startGame();
  const near = await h.newPlayer("Ada"), far = await h.newPlayer("Bo"), zone = shardOf(h);
  // Isolate delivery distance from the authored room visibility and far viewer's floor.
  const frame = zone.frames.get(zone.zone.id)!;
  frame.sight = undefined;
  frame.collision = null;
  standAt(h, near, [-2, 0, -25], Math.PI);
  standAt(h, far, [-2 + DETAIL_RANGE + 10, 0, -25]);
  const bot = zone.encounters.spawnDev(near.id, "INDUSTRIAL_CUTTER", 3, [-2, 0, -27], 0, h.now());
  zone.random = () => 0.5;
  h.advance(100);
  expect(near.view.has(bot.entity.id)).toBe(true);
  expect(far.view.has(bot.entity.id)).toBe(true);
  near.drain(); far.drain();
  return { near, far, zone, bot };
}

function shieldUpdate(client: ScriptedClient, id: string) {
  return client.has("entity_update", update => update.id === id && update.shields !== undefined);
}

function nextEnemyHit(client: ScriptedClient, sourceId: string) {
  for (let ticks = 0; ticks < 100; ticks++) {
    client.drain();
    h.advance(100);
    if (client.has("combat_hit", hit => hit.sourceId === sourceId))
      return client.take("combat_hit", hit => hit.sourceId === sourceId);
  }
  throw new Error("Enemy did not land a hit");
}

test("near hit recipients get shields once, distant viewers get state, and later meters and defeat still arrive", async () => {
  const { near, far, zone, bot } = await fight(), id = bot.entity.id;
  expect(near.command("cast", { abilityId: "PUNCH", targetId: id }).status).toBe("APPLIED");
  const hit = near.take("combat_hit", hit => hit.targetId === id);
  expect(hit.shields).toEqual(bot.entity.shields!);
  expect(hit.shields.value).toBeLessThan(hit.shields.max);
  expect(shieldUpdate(near, id)).toBe(false);
  expect(far.has("combat_hit", hit => hit.targetId === id)).toBe(false);
  expect(far.take("entity_update", update => update.id === id && !!update.shields).shields).toEqual(hit.shields);
  for (const client of [near, far]) expect(client.view.get(id)!.shields).toEqual(hit.shields);
  expect(near.view.get(id)!.tag!.xp).toBe(true);
  expect(far.view.get(id)!.tag!.xp).toBe(false);
  expect(far.view.get(id)!.tapped).toBe(true);

  // The acknowledged hit is only a baseline, not a shield-field suppression flag.
  for (const fields of [{ max: hit.shields.max + 10 }, { regenPerSecond: 5 }, { value: hit.shields.value + 1, asOf: h.now() + 1 }]) {
    near.drain(); far.drain();
    Object.assign(bot.entity.shields!, fields);
    zone.touch(bot.entity);
    h.advance(100);
    for (const client of [near, far])
      expect(client.take("entity_update", update => update.id === id && !!update.shields).shields).toEqual(bot.entity.shields!);
  }

  h.advance(1600);
  const [x, y, z] = bot.entity.motion.position;
  standAt(h, near, [x, y, z + 2], Math.PI);
  bot.entity.shields!.value = 1;
  bot.entity.shields!.regenPerSecond = 0;
  near.drain(); far.drain();
  expect(near.command("cast", { abilityId: "PUNCH", targetId: id })).toMatchObject({ status: "APPLIED" });
  for (const client of [near, far]) {
    expect(client.take("combat_hit", hit => hit.targetId === id)).toMatchObject({ defeated: true, shields: { value: 0, regenPerSecond: 0 } });
    expect(shieldUpdate(client, id)).toBe(false);
    expect(client.view.get(id)).toMatchObject({ kind: "CORPSE", defeated: true, shields: { value: 0 } });
  }
});

test("enemy hits preserve player shield regeneration, lethal hits and respawn", async () => {
  const { near, far, zone, bot } = await fight(), player = zone.players.get(near.id)!;
  zone.encounters.engage(bot, near.id, h.now());
  const hit = nextEnemyHit(near, bot.entity.id);
  expect(hit.shields).toEqual(player.entity.shields!);
  expect(hit.shields.regenPerSecond).toBe(0);
  expect(shieldUpdate(near, near.id)).toBe(false);
  expect(far.has("combat_hit", hit => hit.targetId === near.id)).toBe(false);
  expect(far.view.get(near.id)!.shields).toEqual(hit.shields);

  zone.encounters.clearDev(near.id);
  near.drain(); far.drain();
  h.advance(100);
  expect(player.entity.shields!.regenPerSecond).toBeGreaterThan(0);
  for (const client of [near, far])
    expect(client.take("entity_update", update => update.id === near.id && !!update.shields).shields).toEqual(player.entity.shields!);

  const next = zone.encounters.spawnDev(near.id, "INDUSTRIAL_CUTTER", 3, [-2, 0, -27], 0, h.now());
  zone.encounters.engage(next, near.id, h.now());
  h.advance(100);
  player.combat.shields.value = 1;
  const lethal = nextEnemyHit(near, next.entity.id);
  expect(lethal).toMatchObject({ defeated: true, shields: { value: 0, regenPerSecond: 0 } });
  expect(far.take("combat_hit", hit => hit.targetId === near.id && hit.defeated).shields).toEqual(lethal.shields);
  expect(near.self).toMatchObject({ defeated: true, shields: lethal.shields });
  expect(far.view.get(near.id)).toMatchObject({ defeated: true, shields: lethal.shields });
  expect(near.command("respawn", {}).status).toBe("APPLIED");
  expect(near.self).toMatchObject({ defeated: false, shields: { value: player.combat.shields.max } });
  expect(player.combat.shields.regenPerSecond).toBeGreaterThan(0);
});
