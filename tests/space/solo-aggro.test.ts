// Hostile members patrol alone, beyond each other's call: starting a fight with one never calls its neighbours.
import { afterEach, describe, expect, test } from "bun:test";
import { startSystem } from "../harness/system";
import { respawnSeconds } from "../../src/shared/rules";
import { Enemies, type Enemy } from "../../src/server/system/enemies";
import { CONTENT } from "../../src/shared/content";
import { type Spawn, SOL_SPAWNS } from "../../src/shared/fight";
import { add, distance, EMPTY_WORLD, normalize, scale, sub, type Vec3 } from "../../src/shared/flight";
import { random } from "../../src/shared/random";
import { fightShip } from "./fight-ship";
import { ALL_REGIONS, type Harness } from "../harness";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip } from "../../src/server/system/ships";
import { SOL } from "../../src/shared/space";

const host = { now: () => 0, spawn() {}, despawn() {}, publish() {}, party: (id: string) => [id] };
const shipAt = (id: string, position: Vec3, level = 1) => fightShip(id, position, 4, level);

/** Closes on `enemy` from the side its nearest fellow lies on to its fighting distance: the worst case for a pull. */
function pullFrom(enemies: Enemies, enemy: Enemy, spawn: Spawn) {
  const def = CONTENT.spaceEnemies[spawn.enemyId]!;
  const others = [...enemies.enemies.values()].filter(other => other !== enemy);
  const nearest = others.reduce((best, other) => distance(other.position, enemy.position) < distance(best.position, enemy.position) ? other : best);
  return add(enemy.position, scale(normalize(sub(nearest.position, enemy.position)), def.keepAt * 1.3));
}

describe("solo spacing", () => {
  test("every hostile camp's members stand beyond each other's call: attacking one brings it alone", () => {
    const hostile = SOL_SPAWNS.filter(spawn => spawn.count > 1 && (spawn.disposition ?? CONTENT.spaceEnemies[spawn.enemyId]!.disposition) === "HOSTILE");
    expect(hostile.length).toBeGreaterThan(0);
    for (const spawn of hostile) for (let seed = 1; seed <= 4; seed++) {
      const enemies = new Enemies(host, SOL, EMPTY_WORLD, [spawn], random(`solo:${spawn.id}:${seed}`));
      // Fired on from far beyond every member's notice, so only the call could bring another.
      const first = [...enemies.enemies.values()][0]!, ship = shipAt("ada", add(first.position, [0, 100_000, 0]), 60);
      enemies.damage(first, 0, ship.id);
      enemies.tick(0.1, [ship], []);
      const engaged = [...enemies.enemies.values()].filter(enemy => enemy.target === ship.id);
      expect(engaged.map(enemy => enemy.id), `${spawn.id} seed ${seed}`).toEqual([first.id]);
    }
  });

  test("respawned members return to their own territory", () => {
    const spawn = SOL_SPAWNS.find(candidate => candidate.id === "FREIGHT_RAIDERS")!;
    let now = 0;
    const clocked = { ...host, now: () => now };
    const enemies = new Enemies(clocked, SOL, EMPTY_WORLD, [spawn], random("return"));
    const territories = new Set(enemies.territories.get(spawn)!);
    expect(territories.size).toBe(spawn.count);
    const fallen = [...enemies.enemies.values()][2]!, home = fallen.territory;
    enemies.kill(fallen);
    now += respawnSeconds(CONTENT.spaceEnemies[spawn.enemyId]!.rank) * 1000;
    enemies.tick(0, [], []);
    const members = [...enemies.enemies.values()];
    expect(members).toHaveLength(spawn.count);
    expect(members.filter(member => member.territory === home)).toHaveLength(1);
    expect(new Set(members.map(member => member.territory))).toEqual(territories);
  });
});

describe("solo hostile raider on a live Mars shard", () => {
  let h: Harness;
  afterEach(() => h?.stop());
  test("a flown ship that closes on one Freight raider is engaged by it and hit", async () => {
    h = await startSystem({ shards: ALL_REGIONS });
    const client = await h.newPlayer("Ada"), shipId = grantShip(h.db, client.id);
    client.dev("dev.goto", { address: { kind: "SYSTEM", id: "SOL", region: "EARTH" }, arrival: { kind: "LOGIN" } });
    client.take("shard_changed");
    client.dev("system.helm");
    client.dev("system.teleport", { position: add(SOL.structures.find(structure => structure.id === "DEIMOS_FREEPORT")!.position, [0, 2000, 0]), forward: [0, 0, 1] });
    h.advance(200);
    const mars = h.shard<SystemShard>({ kind: "SYSTEM", id: "SOL", region: "MARS" });
    const spawn = SOL_SPAWNS.find(candidate => candidate.id === "FREIGHT_RAIDERS")!;
    const raiders = [...mars.enemies.enemies.values()].filter(enemy => enemy.spawn?.id === spawn.id);
    expect(raiders).toHaveLength(spawn.count);
    const first = raiders[0]!, target = pullFrom(mars.enemies, first, spawn);
    client.dev("system.teleport", { position: target, forward: normalize(sub(first.position, target)) });
    client.drain();
    for (let i = 0; i < 60 && !client.has("ship_hit"); i++) h.advance(250);
    expect(client.has("ship_hit")).toBe(true);
    expect(client.take("ship_hit").shipId).toBe(shipId);
    expect(mars.enemies.enemies.get(first.id)?.target).toBe(shipId);
  });
});
