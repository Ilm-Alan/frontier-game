import { afterEach, expect, test } from "bun:test";
import type { EnemyVerb } from "../../src/shared/enemy-verbs";
import { combatRadius } from "../../src/shared/rules";
import type { Vec3 } from "../../src/shared/protocol/envelope";
import { captain, startGame } from "../harness/game";
import type { Harness } from "../harness";
import type { Bot } from "../../src/server/zone/encounters";
import type { ZoneShard } from "../../src/server/zone/shard";
import { landShots, shardOf, standAt } from "../harness/zone";

let h: Harness | undefined, visitors = 100;
afterEach(() => { h?.stop(); h = undefined; });

const PULL_STOP = 0.3;

async function arena(options: { god?: boolean } = {}) {
  h = await startGame();
  const ada = await h.newPlayer(captain("Ada", visitors++)), shard = shardOf(h);
  ada.dev("zone.equip", { itemId: "DEV_CONTROL_PISTOL" });
  if (options.god !== false) ada.dev("zone.god", { on: true });
  standAt(h, ada, [0, 0, 0], 0);
  const player = shard.players.get(ada.id)!;
  const spawn = (enemyId: string, position: Vec3, shields = true) => {
    const { ids: [id] } = ada.dev("zone.spawn", { enemyId, level: 1, position }) as { ids: string[] };
    const bot = shard.encounters.bots.get(id!)!;
    if (shields) bot.entity.shields!.value = bot.entity.shields!.max = 1_000_000;
    return bot;
  };
  const cast = (abilityId: string, targetId: string | null, point?: Vec3) => ada.command("cast", { abilityId, targetId, ...(point ? { point } : {}) });
  return { ada, shard, player, spawn, cast, h: h! };
}
/** The enemy may use only `verb`, and may use it now. */
function only(bot: Bot, verb: EnemyVerb) {
  bot.locked = Object.fromEntries(bot.enemy.attacks.filter(attack => attack.verb !== verb).map(attack => [attack.verb, Infinity]));
  bot.nextHit = 0;
}
const held = (target: { entity: { statuses?: { id: string }[] } } | { combat: { statuses: { id: string }[] } }, id: string) =>
  ("combat" in target ? target.combat.statuses : target.entity.statuses ?? []).some(status => status.id === id);
/** How far a straight walk from `from` along `yaw` goes before the floor stops it (metres, to a tenth). */
function wallAhead(shard: ZoneShard, from: Vec3, yaw: number): number {
  const ground = shard.world.ground, point: Vec3 = [...from];
  for (let travelled = 0; travelled < 40; travelled += 0.1) {
    point[0] = from[0] + Math.sin(yaw) * travelled;
    point[2] = from[2] + Math.cos(yaw) * travelled;
    if (ground.collides(point) || !Number.isFinite(ground.groundHeight(point))) return travelled;
  }
  return Infinity;
}
/** A spot and heading with a wall 9 to 30 metres ahead and clear floor `back` metres behind it. */
function withWall(shard: ZoneShard, from: Vec3, back: number): { stand: Vec3; yaw: number; wall: number } {
  for (let k = 0; k < 16; k++) {
    const yaw = k * Math.PI / 8, wall = wallAhead(shard, from, yaw);
    if (wall < 3 + 6 || wall > 30) continue;
    if (wallAhead(shard, from, yaw + Math.PI) < back) continue;
    return { stand: from, yaw, wall };
  }
  throw new Error("no wall in reach of the arrival pad");
}

test("a captain thrown by an enemy stops at the wall in the way", async () => {
  const { ada, shard, player, spawn, h } = await arena({ god: false });
  const { stand, yaw, wall } = withWall(shard, [0, 0, 0], 4);
  // The thrower stands behind her, so the throw runs on toward the wall that is `wall` metres ahead.
  const dir: Vec3 = [Math.sin(yaw), 0, Math.cos(yaw)];
  const at = (travelled: number): Vec3 => [stand[0] + dir[0] * travelled, 0, stand[2] + dir[2] * travelled];
  standAt(h, ada, at(wall - 3), yaw);
  const bot = spawn("DEV_HOIST_TESTER", at(wall - 5));
  h.advance(300);
  only(bot, "QUAKE");
  for (let i = 0; i < 80 && !held(player, "KNOCKED_BACK"); i++) h.advance(100);
  expect(held(player, "KNOCKED_BACK")).toBe(true);
  const travelled = (player.entity.motion.position[0] - at(wall - 3)[0]) * dir[0] + (player.entity.motion.position[2] - at(wall - 3)[2]) * dir[2];
  expect(travelled).toBeGreaterThan(1);
  expect(travelled).toBeLessThan(3.01);
  expect(wallAhead(shard, player.entity.motion.position, yaw)).toBeLessThan(0.5);
});

test("an enemy thrown by a captain's knockback stops at the wall in the way", async () => {
  const { ada, shard, spawn, cast, h } = await arena();
  const { stand, yaw, wall } = withWall(shard, [0, 0, 0], 4);
  const dir: Vec3 = [Math.sin(yaw), 0, Math.cos(yaw)];
  const at = (travelled: number): Vec3 => [stand[0] + dir[0] * travelled, 0, stand[2] + dir[2] * travelled];
  standAt(h, ada, at(wall - 7), yaw);
  const drone = spawn("MAINTENANCE_DRONE", at(wall - 3));
  const along = (bot: Bot) => (bot.entity.motion.position[0] - stand[0]) * dir[0] + (bot.entity.motion.position[2] - stand[2]) * dir[2];
  expect(cast("DEV_KNOCKBACK_SHOT", drone.entity.id)).toMatchObject({ status: "APPLIED" });
  landShots(h);
  expect(held(drone, "KNOCKED_BACK")).toBe(true);
  // Six metres were asked for and three lay clear.
  expect(along(drone)).toBeGreaterThan(wall - 3 + 1);
  expect(along(drone)).toBeLessThanOrEqual(wall);
  expect(wallAhead(shard, drone.entity.motion.position, yaw)).toBeLessThan(0.6);
});

test("a pull drags an enemy to exactly the stopping distance from its caster, bodies and all", async () => {
  const { player, spawn, cast, h } = await arena();
  const drone = spawn("MAINTENANCE_DRONE", [0, 0, 10]);
  h.advance(50);
  expect(cast("DEV_PULL_SHOT", drone.entity.id)).toMatchObject({ status: "APPLIED" });
  landShots(h);
  expect(held(drone, "PULLED")).toBe(true);
  const [px, , pz] = player.entity.motion.position, [dx, , dz] = drone.entity.motion.position;
  expect(Math.hypot(dx - px, dz - pz)).toBeCloseTo(combatRadius(player.entity) + combatRadius(drone.entity) + PULL_STOP, 6);
});

test("a rooted enemy holds its place while an unrooted one comes", async () => {
  const { shard, player, spawn, cast, h } = await arena();
  const rooted = spawn("MAINTENANCE_DRONE", [-2, 0, 6]), free = spawn("MAINTENANCE_DRONE", [2, 0, 6]);
  expect(cast("DEV_ROOT_SHOT", rooted.entity.id)).toMatchObject({ status: "APPLIED" });
  landShots(h);
  expect(held(rooted, "ROOTED")).toBe(true);
  const start = [...rooted.entity.motion.position], freeStart = [...free.entity.motion.position];
  shard.encounters.engage(free, player.id, h.now());
  for (let i = 0; i < 30; i++) h.advance(100);
  expect(held(rooted, "ROOTED")).toBe(true);
  expect(rooted.entity.motion.position).toEqual(start as Vec3);
  expect(free.entity.motion.position).not.toEqual(freeStart as Vec3);
});

test("silence ends a charge in progress, and refuses what is pressed after it", async () => {
  const { ada, player, spawn, cast, h } = await arena({ god: false });
  const hoist = spawn("DEV_HOIST_TESTER", [0, 0, 4]);
  h.advance(300);
  only(hoist, "HOOK");
  for (let i = 0; i < 60 && !hoist.windup; i++) h.advance(100);
  expect(hoist.windup?.attack.verb).toBe("HOOK");
  // Its sweep lands inside the charge: the cast starts for the windup's last second.
  while (hoist.windup && hoist.windup.endAt - h.now() > 900) h.advance(50);
  expect(cast("DEV_ARTILLERY", null, [0, 0, 12])).toMatchObject({ status: "APPLIED" });
  expect(player.combat.cast?.abilityId).toBe("DEV_ARTILLERY");
  ada.drain();
  for (let i = 0; i < 60 && !held(player, "SILENCED"); i++) h.advance(50);
  expect(held(player, "SILENCED")).toBe(true);
  expect(player.combat.cast).toBeNull();
  expect(ada.has("action_end", end => end.outcome === "CANCELLED" && end.reason === "SILENCED")).toBe(true);
  expect(cast("DEV_ARTILLERY", null, [0, 0, 12])).toMatchObject({ status: "REJECTED", reason: "SILENCED" });
});

test("silence ends a windup that can be interrupted, and spares one that cannot", async () => {
  const { spawn, cast, h } = await arena();
  const windingFor = (verb: EnemyVerb) => {
    h.advance(2100);
    const bot = spawn("DEV_HOIST_TESTER", [0, 0, 5]);
    h.advance(300);
    only(bot, verb);
    for (let i = 0; i < 60 && bot.windup?.attack.verb !== verb; i++) h.advance(100);
    expect(bot.windup?.attack.verb).toBe(verb);
    return bot;
  };
  const interruptible = windingFor("MAGNETIC_HOOK");
  expect(cast("DEV_SILENCE_SHOT", interruptible.entity.id)).toMatchObject({ status: "APPLIED" });
  landShots(h);
  expect(held(interruptible, "SILENCED")).toBe(true);
  expect(interruptible.windup).toBeUndefined();
  const steadfast = windingFor("HOOK");
  const cast2 = cast("DEV_SILENCE_SHOT", steadfast.entity.id);
  expect(cast2).toMatchObject({ status: "APPLIED" });
  for (let i = 0; i < 4 && steadfast.windup && !held(steadfast, "SILENCED"); i++) h.advance(100);
  expect(held(steadfast, "SILENCED")).toBe(true);
  expect(steadfast.windup?.attack.verb ?? "ended").toBe("HOOK");
});

test("Isolation Field turns an enemy's control away", async () => {
  const { player, spawn, h } = await arena({ god: false });
  // No authored weapon carries it (it comes from a pool): lay the status its ability lays.
  const now = h.now();
  player.combat.statuses.push({ id: "ISOLATION_FIELD", abilityId: "ISOLATION_FIELD", sourceId: player.id, startAt: now, endsAt: now + 20_000 });
  const hoist = spawn("DEV_HOIST_TESTER", [0, 0, 3]);
  h.advance(300);
  only(hoist, "QUAKE");
  const at: Vec3 = [...player.entity.motion.position];
  for (let i = 0; i < 50 && hoist.windup?.attack.verb !== "QUAKE"; i++) h.advance(100);
  expect(hoist.windup?.attack.verb).toBe("QUAKE");
  for (let i = 0; i < 20 && hoist.windup; i++) h.advance(100);
  expect(hoist.windup).toBeUndefined();
  expect(held(player, "KNOCKED_BACK")).toBe(false);
  expect(player.entity.motion.position).toEqual(at);
});

test("an enemy that resists silence and displacement refuses them, and still takes damage", async () => {
  const { spawn, cast, h } = await arena();
  const bot = spawn("MAINTENANCE_DRONE", [0, 0, 3]);
  bot.enemy = { ...bot.enemy, controlImmunities: ["SILENCE", "DISPLACE"] };
  expect(cast("DEV_SILENCE_SHOT", bot.entity.id)).toMatchObject({ status: "REJECTED", reason: "IMMUNE" });
  expect(cast("DEV_KNOCKBACK_SHOT", bot.entity.id)).toMatchObject({ status: "REJECTED", reason: "IMMUNE" });
  // An area lays its control on each enemy it reaches without the press check: the enemy still stands where it was.
  const before: Vec3 = [...bot.entity.motion.position], shields = bot.entity.shields!.value;
  expect(cast("DEV_NOVA", null)).toMatchObject({ status: "APPLIED" });
  h.advance(400);
  expect(bot.entity.shields!.value).toBeLessThan(shields);
  expect(held(bot, "KNOCKED_BACK")).toBe(false);
  // Four metres away from her were asked for: it has only walked on at her.
  expect(bot.entity.motion.position[2]).toBeLessThan(before[2] + 1);
  // Another control category is not refused.
  expect(cast("DEV_STUN_SHOT", bot.entity.id)).toMatchObject({ status: "APPLIED" });
  landShots(h);
  expect(held(bot, "STUNNED")).toBe(true);
});
