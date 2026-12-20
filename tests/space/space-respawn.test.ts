import { describe, expect, test } from "bun:test";
import { RANKS } from "../../src/shared/ranks";
import { Enemies } from "../../src/server/system/enemies";
import { CONTENT } from "../../src/shared/content";
import { hullBound } from "../../src/shared/enemy-hull";
import { type Spawn, SOL_SPAWNS, territoryClear } from "../../src/shared/fight";
import { campGap, territorySpacing } from "../../src/shared/patrol";
import { distance, EMPTY_WORLD, type Vec3 } from "../../src/shared/flight";
import { SOL, SOL_WORLD } from "../../src/shared/space";
import { spaceRespawnRate } from "../../src/shared/space-respawn";
import { random } from "../../src/shared/random";

const CENTER: Vec3 = [100, 200, 300];
const crowdOf = (n: number, at: Vec3 = CENTER): Vec3[] => Array.from({ length: n }, () => at);

function fixture(options: Partial<Spawn> = {}) {
  let now = 0;
  const spawn: Spawn = { ...SOL_SPAWNS[0]!, position: CENTER, count: 1, radius: 300, ...options };
  const host = { now: () => now, spawn() {}, despawn() {}, publish() {}, party: (id: string) => [id] };
  const enemies = new Enemies(host, SOL, EMPTY_WORLD, [spawn], () => 0.75);
  const advance = (ms: number, crowd: readonly Vec3[] = []) => {
    now += ms;
    enemies.tick(0, [], crowd);
  };
  return { enemies, advance };
}

function killAll(enemies: Enemies) {
  for (const enemy of enemies.enemies.values()) enemies.kill(enemy);
}

describe("space respawn crowd rate", () => {
  test("zero and one pilot preserve solo time, additional pilots speed up to sixfold", () => {
    for (const [n, rate] of [[0, 1], [1, 1], [2, 1.5], [3, 2], [6, 3.5], [11, 6], [20, 6]]) {
      expect(spaceRespawnRate(CENTER, crowdOf(n!))).toBe(rate!);
    }
  });

  test("counts the inclusive three-dimensional sphere, extended by the spawn radius", () => {
    const atX: Vec3 = [1600, 200, 300], atY: Vec3 = [100, 1700, 300], atZ: Vec3 = [100, 200, 1800];
    expect(spaceRespawnRate(CENTER, [atX, atY, atZ])).toBe(2);
    expect(spaceRespawnRate(CENTER, [CENTER, [100, 1700.01, 300], [1300, 1400, 300]])).toBe(1);
    expect(spaceRespawnRate(CENTER, [CENTER, [1900, 200, 300]], 300)).toBe(1.5);
    expect(spaceRespawnRate(CENTER, [CENTER, [1900.01, 200, 300]], 300)).toBe(1);
  });
});

describe("combat replenishment", () => {
  const COMMON = RANKS.NORMAL.respawn * 1000;
  for (const n of [0, 1]) {
    test(`a member keeps the common respawn exactly with ${n} nearby pilot`, () => {
      const { enemies, advance } = fixture();
      killAll(enemies);
      const crowd = crowdOf(n);
      advance(COMMON - 1000, crowd);
      expect(enemies.enemies.size).toBe(0);
      advance(999, crowd);
      expect(enemies.enemies.size).toBe(0);
      advance(1, crowd);
      expect(enemies.enemies.size).toBe(1);
    });
  }

  test("a member returns at sixfold speed with pilots on its spawn", () => {
    const { enemies, advance } = fixture();
    killAll(enemies);
    const crowd = crowdOf(20);
    advance(1000, crowd);
    advance(1000, crowd);
    expect(enemies.enemies.size).toBe(0);
    advance(COMMON / 6 - 2001, crowd);
    expect(enemies.enemies.size).toBe(0);
    advance(1, crowd);
    expect(enemies.enemies.size).toBe(1);
  });

  test("a boss patrol's five minutes run the same however many pilots wait on it", () => {
    const { enemies, advance } = fixture({ enemyId: "COLOSSUS" });
    killAll(enemies);
    const crowd = crowdOf(20);
    for (let at = 0; at < RANKS.BOSS.respawn - 1; at++) advance(1000, crowd);
    advance(999, crowd);
    expect(enemies.enemies.size).toBe(0);
    advance(1, crowd);
    expect(enemies.enemies.size).toBe(1);
  });

  test("uses the whole spawn area plus 1500m, not just the spawn centre", () => {
    const { enemies, advance } = fixture({ radius: 1000 });
    killAll(enemies);
    const crowd = crowdOf(11, [100, 2700, 300]);
    advance(COMMON / 6 - 1, crowd);
    expect(enemies.enemies.size).toBe(0);
    advance(1, crowd);
    expect(enemies.enemies.size).toBe(1);
  });

  test("current arrivals and departures change an already-running timer", () => {
    const { enemies, advance } = fixture();
    killAll(enemies);
    advance(4000);
    advance(1000, crowdOf(3)); // Current crowd accounts for two seconds of the respawn.
    advance(1000); // Departures restore the solo rate: seven seconds of the respawn are done.
    advance(2000, crowdOf(11));
    expect(enemies.enemies.size).toBe(0);
    advance(Math.floor((COMMON - 19_000) / 6), crowdOf(11));
    expect(enemies.enemies.size).toBe(0);
    advance(1, crowdOf(11));
    expect(enemies.enemies.size).toBe(1);
  });

  test("each pack member has its own death time and does not wait for loot or derelict removal", () => {
    const { enemies, advance } = fixture({ count: 2 });
    const [first, second] = [...enemies.enemies.values()];
    enemies.kill(first!);
    advance(2000);
    enemies.kill(second!);
    advance(COMMON - 2000);
    expect(enemies.enemies.size).toBe(1);
    advance(1999);
    expect(enemies.enemies.size).toBe(1);
    advance(1);
    expect(enemies.enemies.size).toBe(2);
  });

  test("dev-spawned enemies never replenish", () => {
    const { enemies, advance } = fixture({ count: 0 });
    const enemy = enemies.add(CONTENT.spaceEnemies.SCOUT_DRONE!, CENTER, [0, 0, 0, 1], null, null);
    enemies.kill(enemy);
    advance(1_000_000, crowdOf(20));
    expect(enemies.enemies.size).toBe(0);
  });
});

describe("authored patrol supply", () => {
  test("every camp lays its territories about its gap apart, never inside their spacing, clear of solids and lane tubes, whatever the dice", () => {
    const host = { now: () => 0, spawn() {}, despawn() {}, publish() {}, party: (id: string) => [id] };
    for (const spawn of SOL_SPAWNS) {
      const spacing = territorySpacing(spawn), hull = hullBound(CONTENT.spaceEnemies[spawn.enemyId]!.hull), nearest: number[] = [];
      for (let seed = 1; seed <= 12; seed++) {
        const territories = new Enemies(host, SOL, SOL_WORLD, [spawn], random(`${spawn.id}:${seed}`)).territories.get(spawn)!;
        expect(territories, spawn.id).toHaveLength(spawn.count);
        for (const [i, a] of territories.entries()) {
          // A lone member sits on its authored anchor, which may hug its landmark by design; its steering keeps it off the hull.
          if (spawn.count > 1) expect(territoryClear(SOL, SOL_WORLD, a.home, hull), `${spawn.id} ${seed} territory ${i}`).toBe(true);
          for (const b of territories.slice(i + 1)) expect(distance(a.home, b.home), `${spawn.id} ${seed}`).toBeGreaterThanOrEqual(spacing);
          if (territories.length > 1) nearest.push(Math.min(...territories.filter(b => b !== a).map(b => distance(a.home, b.home))));
        }
      }
      if (!nearest.length) continue;
      // A camp reads the same wherever it is: its members' typical gap to the nearest is the camp's own, give or take a tenth.
      const median = nearest.sort((x, y) => x - y)[Math.floor(nearest.length / 2)]!;
      expect(Math.abs(median - campGap(spawn)) / campGap(spawn), spawn.id).toBeLessThanOrEqual(0.1);
    }
  });
});
