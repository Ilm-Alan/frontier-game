import { afterAll, afterEach, expect, test } from "bun:test";
import { Serial } from "../../src/server/shard/serial";
import { Combat } from "../../src/server/zone/combat";
import { resolveKit, runSpeed } from "../../src/shared/abilities";
import { CONTENT, type EnemyAttack } from "../../src/shared/content";
import { BoxIndex } from "../../src/shared/collision";
import type { Status } from "../../src/shared/protocol/zone";
import { RUN_SPEED } from "../../src/shared/ground";
import { captain, startGame } from "../harness/game";
import type { Harness } from "../harness";
import { enemyTarget, shardOf } from "../harness/zone";

let game: Harness | undefined, visitors = 0;
const roster: { close(): void }[] = [];
afterAll(() => game?.stop());
afterEach(() => { for (const client of roster) client.close(); roster.length = 0; game?.advance(100); });

async function arena() {
  game ??= await startGame();
  const a = await game.newPlayer(captain("Ada", visitors)), b = await game.newPlayer(captain("Bo", visitors++)), shard = shardOf(game);
  roster.push(a, b);
  const player = shard.players.get(a.id)!, other = shard.players.get(b.id)!, bot = enemyTarget(a, shard), now = game.now();
  const combat = new Combat({
    serial: new Serial(),
    encounters: shard.encounters, walls: new BoxIndex([]), floors: shard.encounters.world.ground, fighter: id => shard.players.get(id), fighters: () => shard.players.values(),
    random: () => 0.5, sync() {}, training: () => undefined, trained() {}, defeated() {}, broadcast() {},
    phaseShift() {}, stopMovement() {},
  });
  player.entity.motion.position = [0, 0, 0];
  other.entity.motion.position = [0, 0, 8];
  bot.entity.motion.position = [0, 0, 5];
  player.stats = { ...player.stats, mod: { ...player.stats.mod, tenacity: 0 } };
  combat.arm(player, resolveKit("BAYWARD_PULSE_GUN"), now);
  return { player, other, bot, combat, now };
}
const stun = (source: string, now: number, seconds = 4): Status => ({ id: "STUNNED", abilityId: "SLAM", sourceId: source, startAt: now, endsAt: now + seconds * 1000 });
const attack = (effects: EnemyAttack["effects"]): EnemyAttack => ({ ...CONTENT.enemies.HEAVY_LOADER!.attacks[0]!, effects });

test("an enemy's stun on a captain never diminishes; a captain's on a captain does", async () => {
  const { player, other, bot, combat, now } = await arena();
  const lengths = (source: Parameters<Combat["applyControl"]>[0], id: string) => [0, 1, 2, 3].map(i => {
    const at = now + i * 10_000;
    player.combat.statuses = [];
    combat.applyControl(source, player, stun(id, at), at);
    return player.combat.statuses.find(status => status.id === "STUNNED")?.endsAt ?? 0 ? player.combat.statuses[0]!.endsAt - at : 0;
  });
  expect(lengths(bot, bot.entity.id)).toEqual([4000, 4000, 4000, 4000]);
  const first = lengths(other, other.id);
  expect(first).toEqual([4000, 2000, 1000, 0]);
});

test("Tenacity shortens an enemy's control on a captain", async () => {
  const { player, bot, combat, now } = await arena();
  player.stats = { ...player.stats, mod: { ...player.stats.mod, tenacity: 0.25 } };
  combat.applyControl(bot, player, stun(bot.entity.id, now), now);
  expect(player.combat.statuses[0]!.endsAt - now).toBe(3000);
});

test("silence refuses a captain's abilities, not the auto", async () => {
  const { player, bot, combat, now } = await arena();
  const silence: Status = { id: "SILENCED", abilityId: "SLAM", sourceId: bot.entity.id, startAt: now, endsAt: now + 5000 };
  combat.applyControl(bot, player, silence, now);
  expect(() => combat.press(player, "POWER_BURST", bot.entity.id, now + 10, now + 10)).toThrow("SILENCED");
  expect(combat.press(player, "PULSE_ROUNDS", bot.entity.id, now + 10, now + 10).status).toBe("APPLIED");
});

test("an enemy's attack lays its effects on the captain it caught, and a slow's strength rides the status", async () => {
  const { player, bot, combat, now } = await arena();
  combat.enemyEffects(bot, attack([{ kind: "STATUS", status: { id: "SLOWED", seconds: 5, speedReduction: 0.6 } }]), player, now);
  const slowed = player.combat.statuses.find(status => status.id === "SLOWED")!;
  expect(slowed).toMatchObject({ sourceId: bot.entity.id, abilityId: CONTENT.enemies.HEAVY_LOADER!.attacks[0]!.verb, amount: 0.6 });
  expect(runSpeed(player.combat, now + 1)).toBeCloseTo(RUN_SPEED * 0.4);
});
