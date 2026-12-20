import { afterEach, expect, test } from "bun:test";
import { resolveKit } from "../../src/shared/abilities";
import { TICK_MS } from "../../src/shared/protocol/entities";
import { flightMs, shotSpeed } from "../../src/shared/shots";
import { startGame } from "../harness/game";
import { landShots, shardOf, standAt } from "../harness/zone";
import type { Harness } from "../harness";

let h: Harness;
afterEach(() => h?.stop());

/** Ada with a pistol in Arrivals, facing down the hall at a dev-spawned `enemyId` `metres` ahead. */
async function hall(enemyId: string, level: number, metres: number) {
  h = await startGame();
  const client = await h.newPlayer("Ada"), shard = shardOf(h), player = shard.players.get(client.id)!;
  standAt(h, client, [-2, 0, -25], Math.PI);
  shard.combat.arm(player, { ...resolveKit("CIRCUITBREAKER_PISTOL"), auto: null }, h.now());
  const bot = shard.encounters.spawnDev(client.id, enemyId, level, [-2, 0, -25 - metres], 0, h.now());
  bot.entity.shields!.value = bot.entity.shields!.max = 1_000_000;
  client.drain();
  return { client, shard, player, bot };
}

test("a shot's hit lands when its flight is up, and only on a target still there", async () => {
  const { client, shard, player, bot } = await hall("INDUSTRIAL_CUTTER", 3, 10), shields = bot.entity.shields!.value;
  const flight = flightMs(shotSpeed("FIRE"), player.entity.motion.position, bot.entity.motion.position);
  expect(flight).toBeGreaterThan(TICK_MS);
  expect(flight).toBeLessThan(2 * TICK_MS);
  expect(client.command("cast", { abilityId: "FIRE", targetId: bot.entity.id }).status).toBe("APPLIED");
  const launch = client.take("combat_launch", launch => launch.sourceId === player.id);
  expect(launch).toMatchObject({ targetId: bot.entity.id, abilityId: "FIRE" });
  // Its flight reaches the server's first tick at or after the landing.
  expect(launch.flightMs).toBeGreaterThanOrEqual(flight);
  expect(launch.flightMs).toBeLessThanOrEqual(flight + TICK_MS);
  h.advance(TICK_MS);
  expect(bot.entity.shields!.value).toBe(shields);
  expect(client.has("combat_hit", hit => hit.sourceId === player.id)).toBe(false);
  h.advance(TICK_MS);
  const hit = client.take("combat_hit", hit => hit.sourceId === player.id);
  expect(hit).toMatchObject({ actionId: launch.actionId, targetId: bot.entity.id });
  expect(bot.entity.shields!.value).toBeCloseTo(shields - hit.amount, 1);

  // Gone before its next shot lands: the shot strikes nothing.
  player.combat.cycle = { startAt: 0, endsAt: 0 };
  expect(client.command("cast", { abilityId: "FIRE", targetId: bot.entity.id }).status).toBe("APPLIED");
  expect(client.has("combat_launch", launch => launch.sourceId === player.id)).toBe(true);
  shard.encounters.clearDev(client.id);
  landShots(h);
  expect(client.has("combat_hit", hit => hit.sourceId === player.id)).toBe(false);
});

test("Disruptor Round lands as it is fired: no flight", async () => {
  const { client, player, bot } = await hall("INDUSTRIAL_CUTTER", 3, 10);
  expect(client.command("cast", { abilityId: "DISRUPTOR_ROUND", targetId: bot.entity.id }).status).toBe("APPLIED");
  expect(client.take("combat_hit", hit => hit.sourceId === player.id)).toMatchObject({ abilityId: "DISRUPTOR_ROUND", targetId: bot.entity.id });
  expect(client.has("combat_launch", launch => launch.sourceId === player.id)).toBe(false);
});

test("a machine's squirt crosses the room and lands on the captain when it arrives, though the machine fell meanwhile", async () => {
  const { client, shard, player, bot } = await hall("IRRIGATION_SPRAYER", 2, 10);
  shard.encounters.engage(bot, client.id, h.now());
  // Only its auto: no telegraph in the way.
  bot.nextHit = Infinity;
  let launch;
  for (let ticks = 0; ticks < 50 && !launch; ticks++) {
    h.advance(TICK_MS);
    if (client.has("combat_launch", launch => launch.sourceId === bot.entity.id)) launch = client.take("combat_launch", launch => launch.sourceId === bot.entity.id);
  }
  expect(launch).toMatchObject({ abilityId: "SQUIRT", targetId: player.id });
  const shields = player.combat.shields.value;
  expect(client.has("combat_hit", hit => hit.sourceId === bot.entity.id)).toBe(false);
  shard.encounters.defeat(bot, h.now());
  expect(shard.encounters.living(bot.entity.id)).toBeUndefined();
  landShots(h);
  const hit = client.take("combat_hit", hit => hit.sourceId === bot.entity.id);
  expect(hit).toMatchObject({ actionId: launch!.actionId, abilityId: "SQUIRT", targetId: player.id });
  expect(hit.amount).toBeGreaterThan(0);
  expect(player.combat.shields.value).toBeLessThan(shields);
});
