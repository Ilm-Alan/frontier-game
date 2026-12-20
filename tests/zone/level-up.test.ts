import { afterEach, expect, test } from "bun:test";
import type { ZoneShard } from "../../src/server/zone/shard";
import { regenRate, resourceAt, resourceMax } from "../../src/shared/abilities";
import { CONTENT } from "../../src/shared/content";
import { levelThreshold } from "../../src/shared/rules";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";
import { npcAt, standAt } from "../harness/zone";

let h: Harness;
afterEach(() => h?.stop());

test("a level reached grows the Energy bar, refills Shields, Focus and Energy and shows its light to the players near, not farther", async () => {
  h = await startGame();
  const zone = h.shard<ZoneShard>({ kind: "ZONE", id: "FARADAY_STATION" });
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo"), cy = await h.newPlayer("Cy");
  standAt(h, ada, [-2, 0, -25], Math.PI);
  standAt(h, bo, [1, 0, -22]);
  standAt(h, cy, [0, 0, -92]);
  const player = zone.players.get(ada.id)!, enemy = CONTENT.enemies.MAINTENANCE_DRONE!;
  // One XP short of level 2, Shields and Focus spent: the kill's XP reaches the level.
  player.c.xp = levelThreshold(2) - 1;
  const before = player.combat.shields.max;
  player.combat.shields.value = 1;
  player.resources.FOCUS!.value = player.resources.ENERGY!.value = 0;
  player.resources.FOCUS!.asOf = player.resources.ENERGY!.asOf = player.combat.shields.asOf = h.now();
  const bot = zone.encounters.spawnDev(ada.id, enemy.id, 1, [-2, 0, -27], 0, h.now());
  bot.entity.shields!.value = 1;
  expect(ada.command("cast", { abilityId: "PUNCH", targetId: bot.entity.id }).status).toBe("APPLIED");
  expect(bot.entity.defeated).toBe(true);
  expect(player.c.level).toBe(2);
  const now = h.now(), shields = player.combat.shields;
  expect(shields.max).toBeGreaterThan(before);
  expect(resourceAt(shields, now)).toBe(shields.max);
  expect(resourceAt(player.resources.FOCUS!, now)).toBe(CONTENT.resources.FOCUS!.max);
  expect(player.resources.ENERGY!.max).toBe(resourceMax(CONTENT.resources.ENERGY!, 2));
  expect(player.resources.ENERGY!.max).toBeGreaterThan(CONTENT.resources.ENERGY!.max);
  expect(player.resources.ENERGY!.regenPerSecond).toBeCloseTo(regenRate(CONTENT.resources.ENERGY!, player.combat.inCombat, false, 2) * (1 + (player.stats.mod.energyRegen ?? 0)), 9);
  expect(regenRate(CONTENT.resources.ENERGY!, false, false, 2)).toBeGreaterThan(CONTENT.resources.ENERGY!.regen.outOfCombat);
  expect(resourceAt(player.resources.ENERGY!, now)).toBe(player.resources.ENERGY!.max);
  h.advance(100);
  const ding = { sourceId: ada.id, level: 2 };
  expect(ada.all("level_up")).toEqual([ding]);
  expect(bo.all("level_up")).toEqual([ding]);
  expect(cy.all("level_up")).toEqual([]);
  // The captain's own view carries the refill.
  expect(ada.all("combat").some((combat) => combat.shields?.value === shields.max && combat.shields.max === shields.max)).toBe(true);
});

test("a level reached on a quest turn-in names the new level and refills at it", async () => {
  h = await startGame();
  const zone = h.shard<ZoneShard>({ kind: "ZONE", id: "FARADAY_STATION" });
  const ada = await h.newPlayer("Ada"), player = zone.players.get(ada.id)!;
  const quest = CONTENT.quests.NIGHT_GARDENER!;
  player.c.xp = levelThreshold(2) - quest.rewards.xp;
  player.c.quests.set(quest.id, Object.fromEntries(quest.objectives.map(({ id, count }) => [id, count])));
  const before = player.combat.shields.max;
  standAt(h, ada, npcAt(quest.turnIn));
  expect(ada.command("quest_complete", { questId: quest.id, choice: null }).status).toBe("APPLIED");
  h.advance(100);
  expect(ada.all("level_up")).toEqual([{ sourceId: ada.id, level: 2 }]);
  expect(player.combat.shields.max).toBeGreaterThan(before);
  expect(resourceAt(player.combat.shields, h.now())).toBe(player.combat.shields.max);
});
