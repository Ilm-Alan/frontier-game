import { afterEach, expect, test } from "bun:test";
import { clampToRange, inArea, laidAt, laidFrom } from "../../src/shared/combat/areas";
import { combatRadius } from "../../src/shared/rules";
import type { Vec3 } from "../../src/shared/protocol/envelope";
import { captain, startGame } from "../harness/game";
import type { Harness } from "../harness";
import { shardOf, standAt } from "../harness/zone";

let h: Harness | undefined;
afterEach(() => { h?.stop(); h = undefined; });

const at = (x: number, z: number): Vec3 => [x, 0, z];

test("each shape includes its edge and nothing past it", () => {
  const circle = laidFrom({ kind: "CIRCLE", radius: 5 }, at(0, 0), 0);
  expect([at(5, 0), at(0, -5), at(3.5, 3.5), at(5.01, 0)].map(point => inArea(circle, point))).toEqual([true, true, true, false]);
  const cone = laidFrom({ kind: "CONE", radius: 8, arcDegrees: 90 }, at(0, 0), 0);
  expect([at(0, 8), at(5.65, 5.65), at(5.7, 5.7), at(0, 8.01), at(0, -1), at(8, 0.01), at(8, 0)].map(point => inArea(cone, point))).toEqual([true, true, false, false, false, false, false]);
  const line = laidFrom({ kind: "LINE", length: 14, width: 2.4 }, at(0, 0), 0);
  expect([at(1.2, 5), at(1.21, 5), at(0, 14), at(0, 14.01), at(0, -0.01), at(0, 0)].map(point => inArea(line, point))).toEqual([true, false, true, false, false, true]);
  const turned = laidFrom({ kind: "LINE", length: 14, width: 2.4 }, at(0, 0), Math.PI / 2);
  expect([at(10, 0), at(0, 10)].map(point => inArea(turned, point))).toEqual([true, false]);
});

test("a ground placement is brought within range, centred there, and a line runs on away from the caster", () => {
  expect(clampToRange(at(0, 0), at(30, 0), 21)).toEqual([21, 0, 0]);
  expect(clampToRange(at(0, 0), at(3, 4), 21)).toEqual([3, 0, 4]);
  const circle = laidAt({ kind: "CIRCLE", radius: 4 }, at(0, 0), at(0, 40), 21, 0);
  expect(circle.origin).toEqual([0, 0, 21]);
  expect(inArea(circle, at(0, 24.9))).toBe(true);
  expect(inArea(circle, at(0, 25.1))).toBe(false);
  const line = laidAt({ kind: "LINE", length: 12, width: 2 }, at(0, 0), at(10, 0), 21, 0);
  expect(line.yaw).toBeCloseTo(Math.PI / 2);
  expect(inArea(line, at(22.2, 0))).toBe(false);
  expect(inArea(line, at(20, 0))).toBe(true);
});

async function arena() {
  h = await startGame();
  const ada = await h.newPlayer(captain("Ada", 0)), shard = shardOf(h);
  ada.dev("zone.equip", { itemId: "DEV_CONTROL_PISTOL" });
  ada.dev("zone.god", { on: true });
  standAt(h, ada, at(0, 0), 0);
  h.advance(100);
  const spawn = (positions: Vec3[]) => positions.map(position => {
    const { ids: [id] } = ada.dev("zone.spawn", { enemyId: "MAINTENANCE_DRONE", level: 1, position }) as { ids: string[] };
    const bot = shard.encounters.bots.get(id!)!;
    bot.entity.shields!.value = bot.entity.shields!.max = 1_000_000;
    return bot;
  });
  const struck = (bots: { entity: { shields?: { value: number; max: number } } }[]) => bots.map(bot => bot.entity.shields!.value < bot.entity.shields!.max);
  const cast = (abilityId: string, point?: Vec3) => ada.command("cast", { abilityId, targetId: null, ...(point ? { point } : {}) });
  return { ada, shard, spawn, struck, cast };
}

test("a point-blank circle hits exactly the enemies inside it, through the real shard", async () => {
  const { spawn, struck, cast } = await arena();
  const bots = spawn([at(0, 4.9), at(0, 5.3), at(5.5, 5.5), at(0, 12), at(0, -3), at(-4.9, 0)]);
  expect(cast("DEV_NOVA")).toMatchObject({ status: "APPLIED" });
  h!.advance(400);
  expect(struck(bots)).toEqual([true, false, false, false, true, true]);
});

test("a line hits exactly the enemies in front of the caster within its length and width", async () => {
  const { spawn, struck, cast } = await arena();
  const bots = spawn([at(0, 4.9), at(0, 13.9), at(5.5, 5.5), at(0, 15), at(0, -3), at(1.1, 10), at(1.4, 10)]);
  expect(cast("DEV_BEAM")).toMatchObject({ status: "APPLIED" });
  h!.advance(400);
  expect(struck(bots)).toEqual([true, true, false, false, false, true, false]);
});

test("a cone hits exactly the enemies within its arc and radius", async () => {
  const { spawn, struck, cast } = await arena();
  const bots = spawn([at(0, 7.9), at(0, 8.1), at(5, 5), at(6, 6), at(0, -2), at(7, 0.5)]);
  expect(cast("DEV_CONE_BLAST")).toMatchObject({ status: "APPLIED" });
  h!.advance(400);
  expect(struck(bots)).toEqual([true, false, true, false, false, false]);
});

test("a ground ability pressed without a point is refused", async () => {
  const { cast } = await arena();
  expect(cast("DEV_ARTILLERY")).toMatchObject({ status: "REJECTED", reason: "NO_GROUND" });
});

test("a range-clamped ground circle catches the enemies inside it and none outside, at its edges", async () => {
  const { spawn, struck, cast } = await arena();
  const bots = spawn([at(0, 17.2), at(0, 16.8), at(0, 24.8), at(0, 25.2), at(3.8, 21), at(4.2, 21)]);
  expect(cast("DEV_ARTILLERY", at(0, 90))).toMatchObject({ status: "APPLIED" });
  h!.advance(1800);
  // Range is 21 m (0.7 of the pistol's 30): the circle of 4 m lies at 21 m whatever point was asked.
  expect(struck(bots)).toEqual([true, false, true, false, true, false]);
});

test("a charged ground ability cancelled mid-charge lays nothing, costs no cooldown, and can be cast again", async () => {
  const { ada, shard, spawn, struck, cast } = await arena();
  const bots = spawn([at(0, 12)]), player = shard.players.get(ada.id)!;
  expect(cast("DEV_ARTILLERY", at(0, 12))).toMatchObject({ status: "APPLIED" });
  h!.advance(700);
  expect(player.combat.cast?.abilityId).toBe("DEV_ARTILLERY");
  ada.drain();
  expect(ada.command("cancel", {})).toMatchObject({ status: "APPLIED" });
  expect(ada.has("action_end", end => end.outcome === "CANCELLED")).toBe(true);
  h!.advance(2500);
  expect(player.combat.cast).toBeNull();
  expect(struck(bots)).toEqual([false]);
  expect(player.combat.cooldowns.DEV_ARTILLERY).toBeUndefined();
  expect(cast("DEV_ARTILLERY", at(0, 12))).toMatchObject({ status: "APPLIED" });
  h!.advance(1800);
  expect(struck(bots)).toEqual([true]);
});

test("a ground knockback throws from the area's centre, not the caster", async () => {
  const { spawn, cast } = await arena();
  // The circle is laid at (2, 5): the enemy at (2, 7) is thrown straight on along +z by 5 m; from the caster it would drift out along +x.
  const [bot] = spawn([at(2, 7)]);
  expect(cast("DEV_ARTILLERY", at(2, 5))).toMatchObject({ status: "APPLIED" });
  h!.advance(1800);
  expect(bot!.entity.motion.position[0]).toBeCloseTo(2, 1);
  expect(bot!.entity.motion.position[2]).toBeCloseTo(12, 1);
});

test("a ground pull drags toward the area's centre and stops short of it", async () => {
  const { spawn, cast } = await arena();
  // The line is laid at (0, 4) and runs on to 16: an enemy at 10 is drawn toward 4, though its caster stands at 0.
  const [bot] = spawn([at(0, 10)]);
  expect(cast("DEV_GROUND_LINE", at(0, 4))).toMatchObject({ status: "APPLIED" });
  h!.advance(400);
  expect(bot!.entity.motion.position[2]).toBeCloseTo(4 + combatRadius(bot!.entity) + 0.3, 3);
});
