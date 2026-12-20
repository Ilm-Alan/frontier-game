// A jump is no dodge: an enemy chases a jumping captain over the floor under them and its autos reach them in the air,
// on light ground where a jump hangs two seconds; a captain's own range is measured from the floor under their jump.
import { expect, test } from "bun:test";
import { Serial } from "../../src/server/shard/serial";
import { Encounters } from "../../src/server/zone/encounters";
import { worldFor } from "../../src/server/zone/world";
import { CONTENT } from "../../src/shared/content";
import { createWorld, GRAVITY, initialMotion, RUN_SPEED, type Box, type MoveInput } from "../../src/shared/ground";
import type { Entity } from "../../src/shared/protocol/entities";
import type { Vec3 } from "../../src/shared/protocol";
import { inAbilityRange } from "../../src/shared/rules";

const FLOOR: Box = { id: "floor", kind: "FLOOR", center: [0, -0.25, 0], size: [240, 0.5, 240] };
const STEP = 0.05;

/** How many autos one enemy lands in `seconds` on a captain moving by `input` over a floor under Tycho's gravity, the enemy starting in reach behind them. */
function autos(input: MoveInput, seconds: number): number {
  const ground = createWorld([FLOOR], { gravity: GRAVITY * 0.4 });
  const world = worldFor(CONTENT.zones.FARADAY_STATION!, { ground, spaces: [{ floor: { minX: -120, maxX: 120, minZ: -120, maxZ: 120, y: 0 } }] });
  const enemy = CONTENT.enemies.MAINTENANCE_DRONE!;
  const entity = { id: "captain", kind: "PLAYER", name: "captain", motion: initialMotion([0, 0, 0]), asOf: 0 } as Entity;
  const captain = { id: "captain", entity, combat: { defeated: false } };
  let hits = 0;
  const encounters = new Encounters({
    serial: new Serial(),
    combatants: () => [captain], combatant: id => id === captain.id ? captain : undefined, party: id => [id],
    spawn() {}, despawn() {}, publish() {}, broadcast() {}, attack() { hits++; }, random: () => 0.5,
  }, [{ id: "a", enemyId: enemy.id, position: [0, 0, -1.5], yaw: 0, level: enemy.levels[0] }], 0, false, world);
  const bot = [...encounters.bots.values()][0]!;
  encounters.engage(bot, captain.id, 0);
  bot.nextHit = Infinity;
  for (let now = STEP * 1000; now <= seconds * 1000; now += STEP * 1000) {
    entity.motion = ground.stepMovement(entity.motion, input, STEP);
    encounters.tick(now, STEP);
  }
  return hits;
}

test("an enemy hits a captain who runs off jumping as often as one who runs", () => {
  const run: MoveInput = { x: 0, z: RUN_SPEED, jump: false, yaw: 0 };
  const running = autos(run, 8);
  expect(running).toBeGreaterThan(2);
  expect(autos({ ...run, jump: true }, 8)).toBeGreaterThanOrEqual(running - 1);
});

test("an enemy hits a captain jumping on the spot as often as one standing", () => {
  const still: MoveInput = { x: 0, z: 0, jump: false, yaw: 0 };
  const standing = autos(still, 8);
  expect(standing).toBeGreaterThan(2);
  expect(autos({ ...still, jump: true }, 8)).toBe(standing);
});

test("a captain's range is measured from the floor under their jump, and neither a roof nor a fall is nearer the ground for it", () => {
  // Light ground, where a jump rises 4.5 m, and a roof 4 m up.
  const floors = createWorld([FLOOR, { id: "roof", kind: "FLOOR", center: [10, 3.75, 0], size: [4, 0.5, 4] }], { gravity: GRAVITY * 0.4 });
  const range = 2.5, radius = 0.5, at = (x: number, y: number, z: number) => ({ position: [x, y, z] as Vec3 });
  expect(inAbilityRange(at(0, 4, 0), at(0, 0, 2), range, radius, floors)).toBe(true);
  expect(inAbilityRange(at(0, 0, 0), at(0, 4, 2), range, radius, floors)).toBe(true);
  expect(inAbilityRange(at(10, 4, 0), at(10, 0, 2), range, radius, floors)).toBe(false);
  expect(inAbilityRange(at(10, 6, 0), at(10, 0, 2), range, radius, floors)).toBe(false);
  // Falling from 20 m, out of reach either way until within a jump of the ground.
  expect(inAbilityRange(at(0, 20, 0), at(0, 0, 2), range, radius, floors)).toBe(false);
  expect(inAbilityRange(at(0, 0, 0), at(0, 20, 2), range, radius, floors)).toBe(false);
  expect(inAbilityRange(at(0, 0, 0), at(0, 5.5, 2), range, radius, floors)).toBe(true);
});
