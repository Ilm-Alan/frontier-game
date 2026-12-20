import { afterEach, expect, test } from "bun:test";
import { Serial } from "../../src/server/shard/serial";
import { Combat } from "../../src/server/zone/combat";
import { resolveKit } from "../../src/shared/abilities";
import { BoxIndex } from "../../src/shared/collision";
import type { CombatHit } from "../../src/shared/protocol/zone";
import { combatRadius } from "../../src/shared/rules";
import { FLIGHT } from "../../src/shared/shots";
import { RADIUS } from "../../src/shared/ground";
import { startGame } from "../harness/game";
import { enemyTarget, shardOf } from "../harness/zone";
import type { Harness } from "../harness";

let h: Harness | undefined;
afterEach(() => { h?.stop(); h = undefined; });

async function range(cover = false) {
  h = await startGame();
  const client = await h.newPlayer("Ada"), shard = shardOf(h);
  const player = shard.players.get(client.id)!;
  const bot = enemyTarget(client, shard);
  const now = h.now(), hits: CombatHit[] = [];
  // Keep encounters and damage real, but isolate geometry from the authored zone and
  // record hits directly so neither visibility nor network delivery controls assertions.
  const combat = new Combat({
    serial: new Serial(),
    encounters: shard.encounters,
    walls: new BoxIndex(cover ? [{ id: "auto-cover", center: [0, 2, 3], size: [2, 4, 1], kind: "WALL" }] : []),
    floors: shard.encounters.world.ground,
    fighter: id => id === player.id ? player : undefined,
    fighters: () => [player],
    random: () => 0.5,
    sync() {},
    broadcast(op, data) { if (op === "combat_hit") hits.push(data as CombatHit); },
    defeated() {},
    training: () => undefined,
    trained() {},
    phaseShift() { throw new Error("No Phase Shift in the auto-attack fixture"); },
  });
  player.stats = { ...player.stats, haste: 0, critChance: 0 };
  player.combat.haste = 0;
  player.entity.motion.position = [0, 0, 0];
  player.entity.motion.orientation = [0, 0, 0, 1];
  player.entity.motion.velocity = [0, 0, 0];
  bot.entity.motion.position = [0, 0, 6];
  bot.entity.motion.velocity = [0, 0, 0];
  const kit = resolveKit("BAYWARD_PULSE_GUN");
  combat.arm(player, kit, now);
  // Each pulse flies; these tests are about when pulses fire, so every one fired by a step lands with it.
  const landed = (at: number) => combat.landShots(at + FLIGHT.max * 1000);
  const tick = (at: number) => { combat.tick(player, at); landed(at); };
  const start = (id: string, at: number) => { const action = combat.startAuto(player, null, id, at); landed(at); return action; };
  return { combat, player, bot, shard, hits, now, tick, start, interval: kit.auto!.intervalMs!, range: kit.auto!.range ?? kit.range };
}

test("auto attacks wait outside their normal range even when the target is moving", async () => {
  const { player, bot, hits, now, tick, start, interval, range: reach } = await range();
  const boundary = reach + RADIUS + combatRadius(bot.entity);
  bot.entity.motion.position = [0, 0, boundary + 0.001];
  bot.entity.motion.velocity = [0, 0, 7];
  start(bot.entity.id, now);
  tick(now + interval);
  expect(hits).toEqual([]);
  expect(player.combat.auto!.targetId).toBe(bot.entity.id);
  bot.entity.motion.position[2] = boundary;
  tick(now + interval);
  expect(hits.map(hit => hit.targetId)).toEqual([bot.entity.id]);
  bot.entity.motion.position[2] = boundary + 0.001;
  tick(now + interval * 2);
  expect(hits).toHaveLength(1);
});

for (const restriction of ["range", "facing", "line of sight"] as const) {
  test(`auto stays armed through prolonged ${restriction} restrictions and resumes without banked shots`, async () => {
    const { player, bot, hits, now, tick, start, interval, range: reach } = await range(restriction === "line of sight");
    const blocked = () => {
      player.entity.motion.position = [0, 0, 0];
      player.entity.motion.orientation = restriction === "facing" ? [0, 1, 0, 0] : [0, 0, 0, 1];
      bot.entity.motion.position = [0, 0, restriction === "range" ? reach + 100 : 6];
    };
    const clear = () => {
      // Walk around the fixed wall rather than swapping or mutating collision data.
      const x = restriction === "line of sight" ? 10 : 0;
      player.entity.motion.position = [x, 0, 0];
      player.entity.motion.orientation = [0, 0, 0, 1];
      bot.entity.motion.position = [x, 0, 6];
    };
    blocked();
    const shields = bot.entity.shields!.value;
    const action = start(bot.entity.id, now);
    expect(action.targetId).toBe(bot.entity.id);
    expect(player.combat.auto!.targetId).toBe(bot.entity.id);
    expect(hits).toHaveLength(0);
    expect(bot.entity.shields!.value).toBe(shields);

    const resumeAt = now + Math.max(60_000, interval * 20);
    tick(now + interval);
    tick(resumeAt);
    expect(player.combat.auto!.targetId).toBe(bot.entity.id);
    expect(hits).toHaveLength(0);
    expect(bot.entity.shields!.value).toBe(shields);

    clear();
    tick(resumeAt);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.targetId).toBe(bot.entity.id);
    expect(hits[0]!.amount).toBeGreaterThan(0);
    expect(bot.entity.shields!.value).toBe(shields - hits[0]!.amount);
    tick(resumeAt);
    tick(resumeAt + interval - 1);
    expect(hits).toHaveLength(1);
    tick(resumeAt + interval);
    expect(hits).toHaveLength(2);
    expect(bot.entity.shields!.value).toBe(shields - hits[0]!.amount - hits[1]!.amount);

    // Blocking an already firing auto has the same semantics as starting blocked.
    blocked();
    const blockedShields = bot.entity.shields!.value;
    const againAt = resumeAt + Math.max(60_000, interval * 20);
    tick(againAt);
    expect(player.combat.auto!.targetId).toBe(bot.entity.id);
    expect(hits).toHaveLength(2);
    expect(bot.entity.shields!.value).toBe(blockedShields);
    clear();
    tick(againAt);
    expect(hits).toHaveLength(3);
    expect(bot.entity.shields!.value).toBe(blockedShields - hits[2]!.amount);
    tick(againAt + interval - 1);
    expect(hits).toHaveLength(3);
    tick(againAt + interval);
    expect(hits).toHaveLength(4);
  });
}

test("repeated starts and target switches preserve the next shot's deadline", async () => {
  const { player, bot, shard, hits, now, tick, start, interval } = await range();
  const otherClient = await h!.newPlayer("Grace");
  const other = enemyTarget(otherClient, shard);
  other.entity.motion.position = [0, 0, 6];
  other.entity.motion.velocity = [0, 0, 0];
  const firstShields = bot.entity.shields!.value, otherShields = other.entity.shields!.value;

  start(bot.entity.id, now);
  expect(hits).toHaveLength(1);
  start(bot.entity.id, now + interval / 4);
  start(bot.entity.id, now + interval / 2);
  expect(player.combat.auto!.targetId).toBe(bot.entity.id);
  expect(hits).toHaveLength(1);
  start(other.entity.id, now + interval * 3 / 4);
  expect(player.combat.auto!.targetId).toBe(other.entity.id);
  tick(now + interval - 1);
  expect(hits).toHaveLength(1);
  expect(other.entity.shields!.value).toBe(otherShields);
  tick(now + interval);
  expect(hits.map(hit => hit.targetId)).toEqual([bot.entity.id, other.entity.id]);
  expect(bot.entity.shields!.value).toBe(firstShields - hits[0]!.amount);
  expect(other.entity.shields!.value).toBe(otherShields - hits[1]!.amount);

  start(bot.entity.id, now + interval * 1.5);
  tick(now + interval * 2 - 1);
  expect(hits).toHaveLength(2);
  tick(now + interval * 2);
  expect(hits.map(hit => hit.targetId)).toEqual([bot.entity.id, other.entity.id, bot.entity.id]);
  expect(bot.entity.shields!.value).toBe(firstShields - hits[0]!.amount - hits[2]!.amount);
});

for (const loss of ["target removed", "target defeated", "fighter defeated"] as const) {
  test(`${loss} disarms an auto rather than leaving a paused shot`, async () => {
    const { player, bot, shard, hits, now, tick, start, interval } = await range();
    start(bot.entity.id, now);
    expect(hits).toHaveLength(1);
    if (loss === "target removed") shard.encounters.bots.delete(bot.entity.id);
    else if (loss === "target defeated") bot.entity.defeated = true;
    else player.combat.defeated = true;
    const shields = bot.entity.shields!.value;
    tick(now + interval);
    expect(player.combat.auto!.targetId).toBeNull();
    expect(hits).toHaveLength(1);
    expect(bot.entity.shields!.value).toBe(shields);

    // Restoring availability must not silently re-arm after a genuine stop.
    shard.encounters.bots.set(bot.entity.id, bot);
    bot.entity.defeated = false;
    player.combat.defeated = false;
    tick(now + interval * 20);
    expect(player.combat.auto!.targetId).toBeNull();
    expect(hits).toHaveLength(1);
    expect(bot.entity.shields!.value).toBe(shields);
  });
}

test("the fighter defeat boundary stops auto immediately, without another clock tick", async () => {
  const { combat, player, hits, now, tick, start, interval, bot } = await range();
  start(bot.entity.id, now);
  expect(hits).toHaveLength(1);
  player.combat.defeated = true;
  combat.fall(player, now + interval / 2);
  expect(player.combat.auto!.targetId).toBeNull();
  tick(now + interval * 20);
  expect(hits).toHaveLength(1);
});
