import { afterAll, expect, test } from "bun:test";
import { dotForSurge, effectOf, resolveKit } from "../../src/shared/abilities";
import type { Harness } from "../harness";
import { captain, startGame } from "../harness/game";
import { enemyTarget, shardOf } from "../harness/zone";

const burst = resolveKit("THE_FIREFLY").abilities.find(({ id }) => id === "FIREFLY_BURST")!;
let h: Harness | undefined, visitors = 0;
afterAll(() => h?.stop());

/** A Firefly captain whose combat state the test holds (`fighting`), its ticks run by the real shard. */
async function captainWithSurge() {
  h ??= await startGame();
  const client = await h.newPlayer(captain("Ada", visitors++)), shard = shardOf(h), player = shard.players.get(client.id)!;
  const state = { fighting: true };
  const encounters = shard.encounters as unknown as { inCombat(id: string): boolean }, inCombat = encounters.inCombat;
  encounters.inCombat = id => id === player.id ? state.fighting : inCombat.call(shard.encounters, id);
  client.dev("zone.equip", { itemId: "THE_FIREFLY" });
  h.advance(100);
  const surge = player.resources.SURGE!;
  surge.value = 5;
  /** Surge after each of `ms` of 100 ms ticks. */
  const run = (ms: number) => Array.from({ length: ms / 100 }, () => (h!.advance(100), surge.value));
  return { client, shard, player, state, surge, run };
}

test("Surge is whole at every tick: held in combat, then a pip lost every 2 s from when combat ends, as the client is told", async () => {
  const { client, state, run } = await captainWithSurge();
  expect(run(1000).every(value => value === 5)).toBe(true);
  state.fighting = false;
  // The shard sees combat end on the next tick and its first drain check on the one after: a pip goes 2 s after that.
  const expected = Array.from({ length: 110 }, (_, i) => (i + 1) * 100).map(ms => ms < 2200 ? 5 : Math.max(0, 5 - Math.floor((ms - 200) / 2000)));
  expect(run(11_000)).toEqual(expected);
  const told = client.all("combat").flatMap(view => view.meters?.SURGE ? [view.meters.SURGE.value] : []);
  expect(told.every(Number.isInteger)).toBe(true);
  expect(told.slice(-5)).toEqual([4, 3, 2, 1, 0]);
});

test("returning to combat stops the drain, and leaving again waits the full 2 s before the next pip", async () => {
  const { state, run } = await captainWithSurge();
  state.fighting = false;
  expect(run(1500).at(-1)).toBe(5);
  state.fighting = true;
  expect(run(1000).at(-1)).toBe(5);
  state.fighting = false;
  expect(run(2100).at(-1)).toBe(5);
  expect(run(200).at(-1)).toBe(4);
});

test("a finisher after the drain spends the whole pips left", async () => {
  const { client, shard, player, state, surge, run } = await captainWithSurge();
  state.fighting = false;
  expect(run(4200).at(-1)).toBe(3);
  const bot = enemyTarget(client, shard), now = h!.now();
  player.combat.cycle.endsAt = now;
  shard.combat.press(player, "FIREFLY_BURST", bot.entity.id, now, now);
  expect(surge.value).toBe(0);
  run(500); // the burst flies before its burn lands
  expect(bot.entity.statuses!.find(({ id }) => id === "DOT")).toMatchObject({ ticks: dotForSurge(effectOf(burst, "DOT")!, 3).ticks });
});

test("a builder's pips reach the client as it fires, before its shot lands", async () => {
  const { client, shard, player, surge } = await captainWithSurge();
  const builder = resolveKit("THE_FIREFLY").abilities.find(ability => effectOf(ability, "GAIN"))!;
  const bot = enemyTarget(client, shard), now = h!.now();
  surge.value = 0;
  player.combat.cycle.endsAt = now;
  shard.combat.press(player, builder.id, bot.entity.id, now, now);
  expect(surge.value).toBe(effectOf(builder, "GAIN")!.amount);
  expect(client.all("combat").flatMap(view => view.meters?.SURGE ? [view.meters.SURGE.value] : []).at(-1)).toBe(surge.value);
  expect(client.all("combat_hit").some(hit => hit.abilityId === builder.id)).toBe(false);
});
