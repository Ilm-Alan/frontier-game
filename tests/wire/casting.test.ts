// An enemy's cast, through the real shard to a connected client: what the target cast bar reads (the cast's name and span on the
// target's entity, and the interrupt marker its attack gives it), a cast that lays no ground arriving without one, and a
// captain's lockout arriving on the bar's cooldowns.
import { afterEach, expect, test } from "bun:test";
import { castName } from "../../src/client/hud/units";
import { CONTENT } from "../../src/shared/content";
import { enemyAttack, phaseAttacks } from "../../src/shared/rules";
import type { EnemyVerb } from "../../src/shared/enemy-verbs";
import type { Bot } from "../../src/server/zone/encounters";
import { captain, startGame } from "../harness/game";
import type { Harness, ScriptedClient } from "../harness";
import { shardOf, standAt } from "../harness/zone";

let h: Harness | undefined;
afterEach(() => { h?.stop(); h = undefined; });

async function arena(enemyId: string, verb: EnemyVerb) {
  h = await startGame();
  const ada = await h.newPlayer(captain("Ada", 60)), shard = shardOf(h);
  ada.dev("zone.equip", { itemId: "DEV_CASTING_PISTOL" });
  standAt(h, ada, [0, 0, 0], 0);
  const { ids: [id] } = ada.dev("zone.spawn", { enemyId, level: 1, position: [0, 0, 6] }) as { ids: string[] };
  const bot = shard.encounters.bots.get(id!)!;
  shard.encounters.engage(bot, ada.id, h.now());
  h.advance(200);
  bot.next = phaseAttacks(bot.enemy, bot.phase).findIndex(attack => attack.verb === verb);
  bot.nextHit = 0;
  ada.drain();
  for (let i = 0; i < 40 && !bot.windup; i++) h.advance(100);
  expect(bot.windup?.attack.verb).toBe(verb);
  return { ada, bot, h, shard };
}
/** What the client's target cast bar is given for `bot`: the cast it replicated, its label, and whether its attack can be broken (null: unknown). */
function castBar(ada: ScriptedClient, bot: Bot) {
  const view = ada.view.get(bot.entity.id)!, cast = view.cast!, enemy = CONTENT.enemies[view.enemyId!]!;
  return { cast, label: castName(cast.abilityId), interruptible: enemyAttack(enemy, cast.abilityId)?.interruptible ?? null };
}

test("an enemy's cast reaches the target cast bar with its name, its span and its interrupt marker", async () => {
  const { ada, bot } = await arena("DEV_CASTER_TESTER", "FLOOD");
  const bar = castBar(ada, bot);
  expect(bar.label).toBe("Flood");
  expect(bar.cast.endAt - bar.cast.startAt).toBe(3000);
  expect(bar.interruptible).toBe(true);
  const started = ada.all("action_start").find(event => event.sourceId === bot.entity.id)!;
  expect(started.action).toMatchObject({ abilityId: "FLOOD", actionId: bar.cast.actionId, endAt: bar.cast.endAt });
  expect(started.action.shape).toBeDefined();
});

test("an enemy's cast that cannot be broken reads so on the bar, and a cast that lays no ground carries no ground", async () => {
  const sprayed = await arena("DEV_CASTER_TESTER", "SPRAY");
  expect(castBar(sprayed.ada, sprayed.bot).interruptible).toBe(false);
  h?.stop();
  const { ada, bot } = await arena("DEV_ENRAGER_TESTER", "CUTTER_LUNGE");
  const bar = castBar(ada, bot);
  expect(bar).toMatchObject({ label: "Cutter Lunge", interruptible: true });
  expect(bar.cast.endAt - bar.cast.startAt).toBe(2500);
  expect(bar.cast.shape).toBeUndefined();
  const started = ada.all("action_start").find(event => event.sourceId === bot.entity.id)!;
  expect(started.action.shape).toBeUndefined();
});

test("a captain's lockout from an enemy's interruption reaches their bar as a locked cooldown", async () => {
  const { ada, bot, h: game } = await arena("DEV_INTERRUPTER_TESTER", "BURST");
  game.advance(Math.max(0, bot.windup!.endAt - game.now() - 1200));
  expect(ada.command("cast", { abilityId: "DEV_CHARGED_SHOT", targetId: bot.entity.id })).toMatchObject({ status: "APPLIED" });
  for (let i = 0; i < 40 && bot.windup; i++) game.advance(100);
  game.advance(400);
  const updates = ada.all("combat").filter(update => update.cooldowns?.DEV_CHARGED_SHOT?.locked);
  expect(updates.length).toBeGreaterThan(0);
  const last = updates.at(-1)!, lock = last.cooldowns!.DEV_CHARGED_SHOT!;
  expect(lock.endsAt - lock.startAt).toBeCloseTo(6000, 3);
  expect(last.cast ?? null).toBeNull();
});
