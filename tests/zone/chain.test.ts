import { afterEach, expect, test } from "bun:test";
import { Serial } from "../../src/server/shard/serial";
import { Combat } from "../../src/server/zone/combat";
import { effectOf, resolveKit, type KitAbility, type KitEffect } from "../../src/shared/abilities";
import { BoxIndex } from "../../src/shared/collision";
import { CONTENT } from "../../src/shared/content";
import type { CombatHit } from "../../src/shared/protocol/zone";
import { hitDamage, landedHit } from "../../src/shared/rules";
import { FLIGHT } from "../../src/shared/shots";
import { startGame } from "../harness/game";
import { shardOf } from "../harness/zone";
import type { Harness } from "../harness";

type Box = ConstructorParameters<typeof BoxIndex>[0][number];

let h: Harness | undefined;
afterEach(() => { h?.stop(); h = undefined; });

// The chain is a mechanic of any ability, so the fixture patches one onto an SMG's filler and burst: the burst runs on
// through a crowd, the stream's pulses each jump once.
const BOLT = { jumps: 4, range: 8, share: 0.8 }, STREAM = { jumps: 1, range: 6, share: 0.5 };
const BURST = CONTENT.abilities.POWER_BURST!, FILLER = CONTENT.abilities.PULSE_ROUNDS!;
const BURST_HIT = effectOf(BURST, "DAMAGE")!.coefficient!, FILLER_HIT = effectOf(FILLER, "DAMAGE")!.coefficient!;
/** `ability` with a chain riding its damage. */
const chained = (ability: KitAbility, chain: { jumps: number; range: number; share: number }, drop: (effect: KitEffect) => boolean = () => false): KitAbility => ({
  ...ability,
  effects: ability.effects.filter(effect => !drop(effect)).flatMap((effect): KitEffect[] => effect.kind === "DAMAGE" ? [effect, { kind: "CHAIN", ...chain }] : [effect]),
});
const kitWith = () => {
  const base = resolveKit("HEAVY_LIFT_SMG");
  // The burst is free and builds no Surge, so it can be pressed over and over.
  const abilities = base.abilities.filter(({ id }) => id === "PULSE_ROUNDS" || id === "POWER_BURST").map(ability => ability.id === "POWER_BURST"
    ? { ...chained(ability, BOLT, effect => effect.kind === "GAIN"), costs: [] } : chained(ability, STREAM));
  return { ...base, abilities, auto: abilities.find(({ id }) => id === "PULSE_ROUNDS")! };
};

/** The captain at the origin facing +z with the chained kit armed (its auto only when asked, else pressed abilities alone), and one immortal enemy at each of `xs` (metres along x) on z = 6. */
async function arena(xs: readonly number[], walls: readonly Box[] = [], zs: readonly number[] = xs.map(() => 6), auto = false) {
  h = await startGame();
  const client = await h.newPlayer("Ada"), shard = shardOf(h), player = shard.players.get(client.id)!;
  const hits: CombatHit[] = [];
  const combat = new Combat({
    serial: new Serial(),
    encounters: shard.encounters,
    walls: new BoxIndex([...walls]),
    floors: shard.encounters.world.ground,
    fighter: id => id === player.id ? player : undefined,
    fighters: () => [player],
    random: () => 0.5,
    sync() {},
    broadcast(op, data) { if (op === "combat_hit") hits.push(data as CombatHit); },
    defeated(bot) { bot.entity.defeated = true; },
    training: () => undefined,
    trained() {},
    phaseShift() { throw new Error("No Phase Shift in the chain fixture"); },
  });
  player.stats = { ...player.stats, haste: 0, critChance: 0 };
  player.combat.haste = 0;
  player.entity.motion.position = [0, 0, 0];
  player.entity.motion.orientation = [0, 0, 0, 1];
  player.entity.motion.velocity = [0, 0, 0];
  const now = h.now();
  const bots = xs.map((x, i) => {
    const bot = shard.encounters.spawnDev(client.id, "INDUSTRIAL_CUTTER", 3, [x, 0, zs[i]!], 0, now);
    bot.entity.shields!.value = bot.entity.shields!.max = 1_000_000;
    return bot;
  });
  const kit = kitWith();
  combat.arm(player, auto ? kit : { ...kit, auto: null }, now);
  // A shot flies; these tests are about where its chain arcs, so every one fired by `at` lands then.
  const landed = (at: number) => combat.landShots(at + FLIGHT.max * 1000);
  const burst = (targetId: string, at = now) => { const result = combat.press(player, "POWER_BURST", targetId, at, at); landed(at); return result; };
  return { combat, player, bots, hits, now, shard, landed, burst };
}

/** What a hit of `coefficient` lands: this test's random is 0.5 for the roll and for the rounding alike. */
const damage = (coefficient: number, player: { stats: Parameters<typeof hitDamage>[1] }) => landedHit(hitDamage(coefficient, player.stats, 0.5, false), 0.5);

test("a chained burst runs through a line of enemies, each jump taking its share of the one before, and stops at its jump count", async () => {
  const { player, bots, hits, burst } = await arena([0, 4, 8, 12, 16, 20]);
  expect(burst(bots[0]!.entity.id).status).toBe("APPLIED");
  const struck = bots.map(bot => hits.find(hit => hit.targetId === bot.entity.id));
  expect(struck.map(hit => !!hit)).toEqual([true, true, true, true, true, false]);
  expect(hits.map(hit => hit.targetId)).toEqual(bots.slice(0, 5).map(bot => bot.entity.id));
  struck.slice(0, 5).forEach((hit, index) => {
    expect(hit!.amount).toBeCloseTo(damage(BURST_HIT * BOLT.share ** index, player), 6);
    expect(hit!.actionId).toBe(struck[0]!.actionId!);
    expect(hit!.periodic).toBeUndefined();
    expect(hit!.chain).toEqual(index === 0 ? undefined : { from: bots[index - 1]!.entity.id, link: index });
  });
});

test("an arc leaps to the nearest enemy first and never strikes one twice", async () => {
  // From the target at x 0: the enemy at 7 and the nearer one at 3, then back along the line to the first; two jumps, all different.
  const { bots, hits, burst } = await arena([0, 7, 3]);
  burst(bots[0]!.entity.id);
  expect(hits.map(hit => hit.targetId)).toEqual([bots[0]!, bots[2]!, bots[1]!].map(bot => bot.entity.id));
  expect(hits.map(hit => hit.chain?.from)).toEqual([undefined, bots[0]!.entity.id, bots[2]!.entity.id]);
});

test("an arc reaches exactly its range, not past it", async () => {
  const { bots, hits, burst } = await arena([0, BOLT.range, BOLT.range * 2 + 0.01]);
  burst(bots[0]!.entity.id);
  expect(hits.map(hit => hit.targetId)).toEqual([bots[0]!, bots[1]!].map(bot => bot.entity.id));
});

test("cover blocks an arc, and the arc goes round to an enemy it can see instead", async () => {
  const wall: Box = { id: "chain-cover", center: [2, 2, 6], size: [0.5, 4, 3], kind: "WALL" };
  const blocked = await arena([0, 4], [wall]);
  blocked.burst(blocked.bots[0]!.entity.id);
  expect(blocked.hits.map(hit => hit.targetId)).toEqual([blocked.bots[0]!.entity.id]);
  h?.stop();
  // A third enemy behind the first is in sight of it, and sees the second round the wall's end.
  const round = await arena([0, 4, 0], [wall], [6, 6, 10]);
  round.burst(round.bots[0]!.entity.id);
  expect(round.hits.map(hit => hit.targetId)).toEqual([0, 2, 1].map(index => round.bots[index]!.entity.id));
});

test("an arc carries on from an enemy it defeats, and a defeated enemy takes none", async () => {
  const { player, bots, hits, now, shard, burst } = await arena([0, 4, 8]);
  bots[0]!.entity.shields!.value = 1;
  // The enemy at 4 falls to the jump, and the arc still reaches the one beyond it.
  bots[1]!.entity.shields!.value = 1;
  burst(bots[0]!.entity.id);
  expect(hits.map(hit => [hit.targetId, hit.defeated])).toEqual([
    [bots[0]!.entity.id, true], [bots[1]!.entity.id, true], [bots[2]!.entity.id, false],
  ]);
  expect(shard.encounters.living(bots[0]!.entity.id)).toBeUndefined();
  hits.length = 0;
  // The world stands still, so nothing else reaches the captain: only the cooldown and the Cycle are let go.
  delete player.combat.cooldowns.POWER_BURST;
  burst(bots[2]!.entity.id, now + 2000);
  expect(hits.map(hit => hit.targetId)).toEqual([bots[2]!.entity.id]);
});

test("an auto's pulses each jump once, at the stream's share, with the pulse's own action", async () => {
  const { combat, player, bots, hits, now, landed } = await arena([0, 4, 8], [], [6, 6, 6], true);
  const interval = kitWith().auto.intervalMs!;
  combat.startAuto(player, null, bots[0]!.entity.id, now);
  combat.tick(player, now);
  landed(now);
  expect(hits.map(hit => hit.targetId)).toEqual([bots[0]!.entity.id, bots[1]!.entity.id]);
  const [first, jump] = hits;
  expect(first!.amount).toBeCloseTo(damage(FILLER_HIT, player), 6);
  expect(jump!.amount).toBeCloseTo(damage(FILLER_HIT * STREAM.share, player), 6);
  expect(jump).toMatchObject({ actionId: first!.actionId, periodic: true, chain: { from: bots[0]!.entity.id, link: 1 } });
  combat.tick(player, now + interval);
  landed(now + interval);
  expect(hits).toHaveLength(4);
  expect(hits[2]!.actionId).not.toBe(first!.actionId);
});
