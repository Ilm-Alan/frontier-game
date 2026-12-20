// Nothing restores an enemy's Shields in a fight. One that gives up a fight and flies home gets them back on the way, as
// the bar shows them: they climb in small steps and are whole as it arrives, never jumping to whole as it turns for home.
import { expect, test } from "bun:test";
import { Enemies } from "../../src/server/system/enemies";
import { CONTENT } from "../../src/shared/content";
import { ENEMY_AGGRO } from "../../src/shared/enemy-aggro";
import { add, EMPTY_WORLD, type Vec3 } from "../../src/shared/flight";
import { SOL } from "../../src/shared/space";
import { fightShip } from "./fight-ship";

const HOME: Vec3 = [0, 80000, 0];
const LEASH = ENEMY_AGGRO.space * ENEMY_AGGRO.leashMultiplier;

for (const original of Object.values(CONTENT.spaceEnemies)) {
  test(`${original.id} climbs back to whole Shields as it flies home from its leash`, () => {
    let now = 0;
    const def = { ...original, disposition: "HOSTILE" as const };
    const enemies = new Enemies({ now: () => now, spawn() {}, despawn() {}, publish() {}, party: id => [id] }, SOL, EMPTY_WORLD, [], () => 0.75);
    const enemy = enemies.add(def, HOME, [0, 0, 0, 1], null, null);
    enemy.defense = { shields: def.defense.shields / 2 };
    enemy.hitAt = -Infinity;
    enemy.position = add(HOME, [LEASH + 1, 0, 0]);
    const shown = () => enemy.entity.defense!.shields;
    const tick = () => { now += 100; enemies.tick(0.1, [], []); };
    tick();
    expect(enemy.returning).toBe(true);
    let last = shown(), widest = 0;
    expect(last).toBeLessThan(0.6);
    for (let t = 0; t < 600_000 && (enemy.returning || enemy.mend > 0); t += 100) {
      tick();
      widest = Math.max(widest, shown() - last);
      last = shown();
    }
    expect(enemy.returning).toBe(false);
    expect(shown()).toBe(1);
    // Half the bar over the whole flight: no look at it sees more than a few percent move.
    expect(widest).toBeLessThanOrEqual(0.05);
  });
}

test("a hit on a returning enemy ends its climb: its Shields hold until it is home, where it is whole", () => {
  let now = 0;
  const def = { ...CONTENT.spaceEnemies.SCOUT_DRONE!, disposition: "HOSTILE" as const };
  const enemies = new Enemies({ now: () => now, spawn() {}, despawn() {}, publish() {}, party: id => [id] }, SOL, EMPTY_WORLD, [], () => 0.75);
  const enemy = enemies.add(def, HOME, [0, 0, 0, 1], null, null);
  enemy.defense = { shields: def.defense.shields / 2 };
  enemy.position = add(HOME, [LEASH + 1, 0, 0]);
  now += 100;
  enemies.tick(0.1, [], []);
  expect(enemy.mend).toBeGreaterThan(0);
  enemies.damage(enemy, 1, null);
  expect(enemy.mend).toBe(0);
  const held = enemy.defense.shields;
  now += 1000;
  enemies.tick(1, [], []);
  expect(enemy.defense.shields).toBe(held);
  for (let t = 0; t < 600_000 && enemy.returning; t += 100) { now += 100; enemies.tick(0.1, [], []); }
  expect(enemy.returning).toBe(false);
  expect(enemy.defense.shields).toBe(def.defense.shields);
});

test("an enemy in a fight never regains Shields, however long it goes unhit", () => {
  let now = 0;
  const def = { ...CONTENT.spaceEnemies.PIRATE_MARAUDER!, disposition: "HOSTILE" as const };
  const enemies = new Enemies({ now: () => now, spawn() {}, despawn() {}, publish() {}, party: id => [id] }, SOL, EMPTY_WORLD, [], () => 0.75);
  const enemy = enemies.add(def, HOME, [0, 0, 0, 1], null, null);
  const ship = fightShip("ship", add(HOME, [300, 0, 0]), 3);
  enemies.damage(enemy, def.defense.shields / 2, ship.id);
  const held = enemy.defense.shields;
  for (let t = 0; t < 60_000; t += 100) { now += 100; enemies.tick(0.1, [ship], []); }
  expect(enemy.target).toBe(ship.id);
  expect(enemy.defense.shields).toBe(held);
});
