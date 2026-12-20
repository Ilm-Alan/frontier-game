import { afterAll, afterEach, expect, test } from "bun:test";
import { costOf, dotForSurge, effectOf, refreshedDotNextAt, resolveKit } from "../../src/shared/abilities";
import { hitDamage, landedHit } from "../../src/shared/rules";
import { captain, startGame } from "../harness/game";
import type { Harness } from "../harness";
import { enemyTarget, shardOf } from "../harness/zone";

const firefly = resolveKit("THE_FIREFLY").abilities.find(({ id }) => id === "FIREFLY_BURST")!;
const fireflyDot = effectOf(firefly, "DOT")!, fireflyFocus = costOf(firefly, "FOCUS");

test("refresh keeps the scheduled tick even when the new interval changes with haste", () => {
  expect(refreshedDotNextAt(undefined, 500, 3000)).toBe(3500);
  expect(refreshedDotNextAt(3500, 500, 2000)).toBe(3500);
  expect(refreshedDotNextAt(3500, 3499, 6000)).toBe(3500);
});

test("rapid real recasts preserve three-second ticks and replace rather than bank the higher tier's damage", async () => {
  const { client, shard, player, bot } = await range();
  shard.random = () => 0.5;
  player.stats.critChance = 0;
  const lowDamage = landedHit(hitDamage(dotForSurge(fireflyDot, 1).coefficient, player.stats, 0.5, false), 0.5);
  const ticks = () => client.all("combat_hit").filter(hit => hit.abilityId === "FIREFLY_BURST" && hit.periodic);
  player.resources.SURGE!.value = 5;
  shard.combat.press(player, "FIREFLY_BURST", bot.entity.id, h.now(), h.now());
  for (let elapsed = 1000; elapsed <= 6000; elapsed += 1000) {
    h.advance(1000);
    expect(ticks().map(hit => hit.amount)).toEqual(Array(Math.floor(elapsed / 3000)).fill(lowDamage));
    player.resources.SURGE!.value = 1;
    player.combat.cycle.endsAt = h.now();
    shard.combat.press(player, "FIREFLY_BURST", bot.entity.id, h.now(), h.now());
  }
  h.advance(2900);
  expect(ticks()).toHaveLength(2);
  h.advance(100);
  expect(ticks().map(hit => hit.amount)).toEqual([lowDamage, lowDamage, lowDamage]);
  h.advance(3000);
  expect(ticks().map(hit => hit.amount)).toEqual([lowDamage, lowDamage, lowDamage, lowDamage]);
  expect(bot.entity.statuses!.some(({ id }) => id === "DOT")).toBe(false);
  h.advance(6000);
  expect(ticks()).toHaveLength(4);
});

// One booted game serves the file: every test brings its own character and range dummy and disconnects afterwards.
let h: Harness, visitors = 0;
const cleanup: (() => void)[] = [];
afterAll(() => h?.stop());
afterEach(() => {
  for (const undo of cleanup.splice(0)) undo();
  h?.advance(100);
});

async function range() {
  h ??= await startGame();
  const client = await h.newPlayer(captain("Ada", visitors++)), shard = shardOf(h);
  const random = shard.random;
  cleanup.push(() => { client.close(); shard.random = random; });
  const player = shard.players.get(client.id)!;
  const bot = enemyTarget(client, shard);
  // The burn is under test, not the loader's fight: engaged by it, the loader still stands where it spawned.
  const encounters = shard.encounters as unknown as { fight(): void }, fight = encounters.fight;
  encounters.fight = () => {};
  cleanup.push(() => { encounters.fight = fight; });
  // Isolate the burn from Pulse Rounds, whose autonomous damage would also end a blind, and from its flight: its ticks
  // are under test, so it lands as it is fired.
  const kit = resolveKit("THE_FIREFLY");
  shard.combat.arm(player, { ...kit, abilities: kit.abilities.map(ability => ({ ...ability, shotSpeed: 0 })), auto: null }, h.now());
  player.combat.haste = 0;
  return { client, shard, player, bot };
}

for (const spent of [5]) {
  test(`Firefly requires Focus and ${spent} Surge, publishes its launch, and ticks only after three seconds`, async () => {
    const { client, shard, player, bot } = await range();
    const now = h.now(), dot = dotForSurge(fireflyDot, spent);
    player.resources.FOCUS!.value = fireflyFocus;
    player.resources.FOCUS!.asOf = now;
    expect(() => shard.combat.press(player, "FIREFLY_BURST", bot.entity.id, now, now)).toThrow("NOT_ENOUGH_SURGE");
    player.resources.SURGE!.value = spent;
    player.resources.FOCUS!.value = fireflyFocus - 1;
    expect(() => shard.combat.press(player, "FIREFLY_BURST", bot.entity.id, now, now)).toThrow("NOT_ENOUGH_FOCUS");
    expect(player.resources.SURGE!.value).toBe(spent);
    player.resources.FOCUS!.value = fireflyFocus;
    bot.entity.statuses!.push({
      id: "DISORIENTED", sourceId: player.id, abilityId: "BLINDING_BURST", startAt: now, endsAt: now + 20_000,
    });
    shard.combat.press(player, "FIREFLY_BURST", bot.entity.id, now, now);
    expect(player.resources.SURGE!.value).toBe(0);
    expect(player.resources.FOCUS!.value).toBe(0);
    expect(bot.entity.statuses!.find(({ id }) => id === "DOT")).toMatchObject({
      ticks: dot.ticks, startAt: now, endsAt: now + dot.ticks * 3000,
    });
    expect(bot.entity.statuses!.some(({ id }) => id === "DISORIENTED")).toBe(true);
    h.advance(100);
    expect(client.all("combat_hit").filter(hit => hit.abilityId === "FIREFLY_BURST")).toEqual([
      expect.objectContaining({ amount: 0, crit: false, interrupted: false }),
    ]);
    expect(client.all("combat_hit").find(hit => hit.abilityId === "FIREFLY_BURST")!.periodic).toBeUndefined();
    h.advance(2800);
    expect(client.all("combat_hit").filter(hit => hit.abilityId === "FIREFLY_BURST")).toHaveLength(1);
    h.advance(100);
    expect(bot.entity.statuses!.some(({ id }) => id === "DISORIENTED")).toBe(false);
    h.advance((dot.ticks - 1) * 3000);
    const ticks = client.all("combat_hit").filter(hit => hit.abilityId === "FIREFLY_BURST" && hit.periodic);
    expect(ticks).toHaveLength(dot.ticks);
    expect(ticks.every(hit => hit.amount > 0)).toBe(true);
    expect(bot.entity.statuses!.filter(({ id }) => id === "DOT")).toEqual([]);
  });
}

test("refresh replaces a five-Surge burn in place with one-Surge ticks and a full fresh duration", async () => {
  const { client, shard, player, bot } = await range();
  const now = h.now();
  shard.random = () => 0.5;
  player.stats.critChance = 0;
  const lowDamage = landedHit(hitDamage(dotForSurge(fireflyDot, 1).coefficient, player.stats, 0.5, false), 0.5);
  player.resources.SURGE!.value = 5;
  shard.combat.press(player, "FIREFLY_BURST", bot.entity.id, now, now);
  const status = bot.entity.statuses!.find(({ id }) => id === "DOT")!;
  h.advance(1000);
  player.resources.SURGE!.value = 1;
  player.combat.cycle.endsAt = h.now();
  shard.combat.press(player, "FIREFLY_BURST", bot.entity.id, h.now(), h.now());
  expect(bot.entity.statuses!.filter(({ id }) => id === "DOT")).toEqual([status]);
  expect(status).toMatchObject({ ticks: 2, startAt: now + 1000, endsAt: now + 7000 });
  h.advance(2000);
  expect(status.ticks).toBe(1);
  h.advance(3000);
  expect(status.ticks).toBe(0);
  expect(bot.entity.statuses).toContain(status);
  h.advance(900);
  expect(bot.entity.statuses).toContain(status);
  h.advance(100);
  expect(bot.entity.statuses).not.toContain(status);
  expect(client.all("combat_hit").filter(hit => hit.abilityId === "FIREFLY_BURST" && hit.periodic)
    .map(hit => hit.amount)).toEqual([lowDamage, lowDamage]);
});

