// An enemy that has beaten its player goes home untargetable and its Shields climb back: the bar the player watches
// rises steadily and is full exactly as the enemy stands again, never short of full when it does, never jumping to it.
import { afterEach, expect, test } from "bun:test";
import { resourceAt } from "../../src/shared/abilities";
import { CONTENT } from "../../src/shared/content";
import type { ZoneShard } from "../../src/server/zone/shard";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";

let h: Harness | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
});

test("an evading enemy's Shields rise in small steps and are full when it is back on its feet", async () => {
  h = await startGame();
  const enemyId = "MAINTENANCE_DRONE";
  const client = await h.newPlayer("Ada"), zone = h.shard<ZoneShard>({ kind: "ZONE", id: "FARADAY_STATION" });
  const player = zone.players.get(client.id)!;
  const { ids } = client.dev("zone.spawn", { enemyId, level: CONTENT.enemies[enemyId]!.levels[0] }) as { ids: string[] };
  const bot = [...zone.encounters.bots.values()].find(({ entity }) => entity.id === ids[0])!;
  const max = bot.entity.shields!.max;
  bot.entity.shields = { ...bot.entity.shields!, value: max / 2, regenPerSecond: 0, asOf: h.now() };
  zone.encounters.engage(bot, client.id, h.now());
  player.combat.shields = { ...player.combat.shields, value: 1, regenPerSecond: 0, asOf: h.now() };
  const shown = () => {
    const view = client.view.get(bot.entity.id)!;
    return { state: view.state, share: resourceAt(view.shields!, h!.now()) / view.shields!.max };
  };
  let evading = false, previous = 0.5, steps = 0, backOnFeet = false, widest = 0;
  for (let t = 0; t < 20_000 && !backOnFeet; t += 50) {
    h.advance(50);
    const { state, share } = shown();
    if (state === "EVADING") {
      evading = true;
      steps++;
    }
    if (evading) widest = Math.max(widest, share - previous);
    // The enemy is only ever ready again with its Shields full.
    if (evading && state === "IDLE") {
      expect(share).toBeCloseTo(1, 6);
      backOnFeet = true;
    }
    previous = share;
  }
  expect(player.combat.defeated).toBe(true);
  expect(backOnFeet).toBe(true);
  // Half the bar climbs over at least an attack period: no single 50 ms look sees more than a tenth of it move.
  expect(steps).toBeGreaterThan(4);
  expect(widest).toBeLessThan(0.1);
  expect(previous).toBeCloseTo(1, 6);
});
