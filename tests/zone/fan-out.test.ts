import { afterAll, beforeAll, expect, test } from "bun:test";
import { Serial } from "../../src/server/shard/serial";
import { Encounters, type Bot } from "../../src/server/zone/encounters";
import { worldFor } from "../../src/server/zone/world";
import { CONTENT, type Enemy } from "../../src/shared/content";
import { motionAt, type Entity } from "../../src/shared/protocol/entities";
import type { Vec3 } from "../../src/shared/protocol";
import { autoReach, combatRadius, distance } from "../../src/shared/rules";
import { RADIUS } from "../../src/shared/ground";
import { flatGeometry } from "../harness/flat-world";

const world = worldFor(CONTENT.zones.FARADAY_STATION!, flatGeometry());

/**
 * A Boss for the rule that one holds its spot. Its rank alone decides that, so a loader carries it here whether or not
 * content has a ground Boss with a swipe.
 */
const BOSS = "FAN_OUT_BOSS", enemies = CONTENT.enemies as Record<string, Enemy>;
beforeAll(() => { enemies[BOSS] = { ...enemies.HEAVY_LOADER!, id: BOSS, model: "HEAVY_LOADER", rank: "BOSS" }; });
afterAll(() => { delete enemies[BOSS]; });

/**
 * One enemy of each of `enemyIds` (kinds that fight only once engaged) on one spot, in the first's reach of a still
 * captain, with no telegraph due; all fighting from the start unless `engaged` says how many. Each one's steps round
 * the captain are counted.
 */
function pile(enemyIds: readonly string[], engaged = enemyIds.length) {
  const enemy = CONTENT.enemies[enemyIds[0]!]!, player: Vec3 = [0, 0, -30];
  const captain = { id: "captain", entity: { id: "captain", kind: "PLAYER", name: "captain", motion: motionAt(player), asOf: 0 } as Entity, combat: { defeated: false } };
  const radius = combatRadius({ kind: "ENEMY", enemyId: enemy.id }), reach = autoReach(enemy) + radius + RADIUS;
  const spot: Vec3 = [0, 0, -30 - 0.8 * reach];
  const steps = new Map<Bot, number>(), stepping = new Set<Bot>();
  let clock = 0;
  const encounters = new Encounters({
    serial: new Serial(),
    combatants: () => [captain], combatant: id => id === captain.id ? captain : undefined, party: id => [id],
    spawn() {}, despawn() {}, publish() {}, broadcast() {}, attack() {}, random: () => 0.5,
  }, enemyIds.map((enemyId, i) => ({ id: `pile-${i}`, enemyId, position: spot, yaw: 0, level: CONTENT.enemies[enemyId]!.levels[0] })), 0, false, world);
  const bots = [...encounters.bots.values()];
  const engage = (bot: Bot) => {
    encounters.engage(bot, captain.id, clock);
    bot.nextHit = Infinity;
  };
  for (const bot of bots) steps.set(bot, 0);
  for (const bot of bots.slice(0, engaged)) engage(bot);
  const run = (until: number) => {
    while (clock < until) {
      encounters.tick(clock += 100, 0.1);
      for (const bot of bots) {
        if (bot.fan && !stepping.has(bot)) steps.set(bot, steps.get(bot)! + 1);
        if (bot.fan) stepping.add(bot);
        else stepping.delete(bot);
      }
    }
  };
  const at = (bot: Bot) => bot.entity.motion.position;
  return { bots, player, run, engage, radius, reach, spot, at, steps: (bot: Bot) => steps.get(bot)! };
}

test("a pile of four in reach of a still captain steps apart at once, each one time to a place of its own, still in reach", () => {
  const f = pile(Array<string>(4).fill("MAINTENANCE_DRONE"));
  f.run(400);
  for (const bot of f.bots) expect(f.at(bot)).toEqual(f.spot);
  f.run(5000);
  for (const [i, bot] of f.bots.entries()) {
    expect(f.steps(bot)).toBeLessThanOrEqual(1);
    expect(distance(f.at(bot), f.player)).toBeLessThanOrEqual(f.reach + 1e-6);
    expect(bot.entity.motion.velocity).toEqual([0, 0, 0]);
    for (const other of f.bots.slice(i + 1)) expect(distance(f.at(bot), f.at(other))).toBeGreaterThanOrEqual(2 * f.radius);
  }
  expect(f.bots.filter(bot => f.steps(bot) === 0)).toHaveLength(1);
});

test("the enemy that came to the spot later is the one that steps off it", () => {
  const f = pile(["MAINTENANCE_DRONE", "MAINTENANCE_DRONE"], 1), [settled, late] = f.bots as [Bot, Bot];
  f.run(2000);
  f.engage(late);
  f.run(5000);
  expect(f.at(settled)).toEqual(f.spot);
  expect(f.steps(settled)).toBe(0);
  expect(distance(f.at(late), f.spot)).toBeGreaterThanOrEqual(2 * f.radius);
});

test("a Boss holds its spot, and an enemy there before it steps off", () => {
  const f = pile(["MAINTENANCE_DRONE", BOSS, BOSS], 1), [drone, boss, other] = f.bots as [Bot, Bot, Bot];
  f.run(2000);
  f.engage(boss);
  f.engage(other);
  f.run(7000);
  for (const bot of [boss, other]) expect(f.at(bot)).toEqual(f.spot);
  expect(distance(f.at(drone), f.spot)).toBeGreaterThanOrEqual(f.radius + combatRadius(boss.entity));
});
