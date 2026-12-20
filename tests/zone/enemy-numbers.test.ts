import { afterEach, expect, test } from "bun:test";
import type { ZoneShard } from "../../src/server/zone/shard";
import { CONTENT, type Item } from "../../src/shared/content";
import { enemyStats, expectedCrit, referenceGear, respawnSeconds, telegraphWaitMs, TELEGRAPH_RHYTHM, windupSeconds, yardstickDps } from "../../src/shared/rules";
import { TICK_MS } from "../../src/shared/protocol/entities";
import { survival } from "../../tools/sim/value";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";
import { standAt } from "../harness/zone";

let h: Harness;
afterEach(() => h?.stop());

test("the server telegraphs on the shared rhythm, its first attack first, with its authored damage, windup and recovery", async () => {
  h = await startGame();
  const client = await h.newPlayer("Ada"), zone = h.shard<ZoneShard>({ kind: "ZONE", id: "FARADAY_STATION" });
  client.dev("zone.level", { level: 3 });
  standAt(h, client, [-2, 0, -25], Math.PI);
  const bot = zone.encounters.spawnDev(client.id, "INDUSTRIAL_CUTTER", 3, [-2, 0, -27], 0, h.now());
  expect(client.command("cast", { abilityId: "PUNCH", targetId: bot.entity.id }).status).toBe("APPLIED");
  const began = h.now();
  while (!bot.entity.cast && h.now() < began + 10_000) h.advance(100);
  const cast = bot.entity.cast!;
  // Its first wind-up starts within the opener's spread; the next a gap within its spread after this one strikes.
  expect(cast.startAt - began).toBeGreaterThanOrEqual(telegraphWaitMs(3, TELEGRAPH_RHYTHM.opener, -1) - 100);
  expect(cast.startAt - began).toBeLessThanOrEqual(telegraphWaitMs(3, TELEGRAPH_RHYTHM.opener, 1) + 200);
  const move = bot.enemy.attacks[0]!, enemy = bot.enemy;
  expect(cast.abilityId).toBe(move.verb);
  const wait = bot.nextHit - cast.endAt;
  expect(cast.endAt - cast.startAt).toBeCloseTo(windupSeconds(enemy, move) * 1000, 6);
  expect(wait).toBeGreaterThanOrEqual(telegraphWaitMs(3, TELEGRAPH_RHYTHM.gap, -1) - 1);
  expect(wait).toBeLessThanOrEqual(telegraphWaitMs(3, TELEGRAPH_RHYTHM.gap, 1) + 1);
  h.advance(cast.endAt - h.now() + 250);
  const hit = client.all("combat_hit").find(hit => hit.sourceId === bot.entity.id && hit.abilityId === cast.abilityId)!;
  expect(hit).toBeDefined();
  const base = enemyStats(bot.enemy, 3).damage.attack;
  // It lands whole: its lowest roll rounded down to its highest crit rounded up.
  expect(hit.amount).toBeGreaterThanOrEqual(Math.floor(base * 0.9));
  expect(hit.amount).toBeLessThanOrEqual(Math.ceil(base * 1.1 * 1.5));
});

test("kills pay intrinsic authored XP even six or more levels below, with the one respawn", async () => {
  h = await startGame();
  const client = await h.newPlayer("Ada"), zone = h.shard<ZoneShard>({ kind: "ZONE", id: "FARADAY_STATION" });
  const player = zone.players.get(client.id)!, enemy = CONTENT.enemies.MAINTENANCE_DRONE!;
  for (const level of [1, 6, 7, 18]) {
    client.dev("zone.level", { level });
    client.dev("zone.reset", {});
    standAt(h, client, [-2, 0, -25], Math.PI);
    const bot = zone.encounters.spawnDev(client.id, enemy.id, 1, [-2, 0, -27], 0, h.now());
    // A lethal hit isolates rewards from the captain's ordinary DPS.
    bot.entity.shields!.value = 1;
    const before = player.c.xp, at = h.now();
    expect(client.command("cast", { abilityId: "PUNCH", targetId: bot.entity.id }).status).toBe("APPLIED");
    expect(bot.entity.defeated).toBe(true);
    expect(player.c.xp - before).toBe(enemyStats(enemy, 1).xp);
    // Sandbox spawns deliberately never respawn; an ordinary spawn waits the one respawn.
    const ordinary = [...zone.encounters.bots.values()].find(other => other.enemy.id === enemy.id && !other.spawn.once)!;
    zone.encounters.defeat(ordinary, at);
    expect(ordinary.spawn.respawnAt).toBe(at + respawnSeconds(enemy.rank) * 1000);
  }
});

test.each(["INDUSTRIAL_CUTTER", "OLD_HOIST"])("%s exposure model agrees with authoritative tick-rounded combat", async (enemyId) => {
  h = await startGame();
  const client = await h.newPlayer("Cadence"), zone = h.shard<ZoneShard>({ kind: "ZONE", id: "FARADAY_STATION" });
  const enemy = CONTENT.enemies[enemyId]!, level = enemy.levels[0], items = CONTENT.items as Record<string, Item>;
  const id = "ENEMY_CADENCE_REFERENCE";
  items[id] = { id, name: "Reference", icon: "item.bulwark-reactor", flavor: "", kind: "PART",
    socket: "REACTOR", level, rarity: "COMMON", stats: referenceGear(level) };
  try {
    client.dev("zone.level", { level });
    client.dev("zone.equip", { itemId: id });
    standAt(h, client, [-2, 0, -25], Math.PI);
    const player = zone.players.get(client.id)!;
    // Mean variance, no random crits: compare expected crit damage after collecting actual attacks.
    zone.random = () => 0.5;
    const bot = zone.encounters.spawnDev(client.id, enemy.id, level, [-2, 0, -27], 0, h.now());
    zone.encounters.engage(bot, client.id, h.now());
    const dps = yardstickDps(level);
    while (bot.entity.shields!.value > 0) {
      h.clock += TICK_MS;
      player.combat.shields.value = player.combat.shields.max;
      zone.encounters.tick(h.now(), TICK_MS / 1000);
      bot.entity.shields!.value -= dps * TICK_MS / 1000;
    }
    const hits = client.all("combat_hit").filter(hit => hit.sourceId === bot.entity.id), autoHits = hits.filter(hit => hit.abilityId === enemy.auto.verb);
    const factor = expectedCrit() / player.stats.maxShields, predicted = survival(enemy, level, undefined, false);
    const total = (landed: typeof hits) => landed.reduce((sum, hit) => sum + hit.amount, 0) * factor;
    // Each hit lands whole, to nearest at this random: within half a point a hit of what the model deals.
    expect(Math.abs(total(autoHits) - predicted.autos)).toBeLessThanOrEqual(0.5 * autoHits.length * factor + 0.005);
    expect(Math.abs(total(hits) - predicted.allHits)).toBeLessThanOrEqual(0.5 * hits.length * factor + 0.005);
  } finally { delete items[id]; }
});
