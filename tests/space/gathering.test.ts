import { expect, test } from "bun:test";
import { Mining } from "../../src/server/system/mining";
import { Enemies } from "../../src/server/system/enemies";
import { LEVEL_MAX, SHIP_STOCK } from "../../src/shared/content";
import { SOL_SPAWNS } from "../../src/shared/fight";
import { RANKS } from "../../src/shared/ranks";
import { rollLoot } from "../../src/shared/loot";
import { add, distance, EMPTY_WORLD, scale, type Vec3 } from "../../src/shared/flight";
import { MINE, miningGuns, rockHealth, SOL_MINEABLES, type Mineable } from "../../src/shared/mining";
import { discoveriesAt, SOL } from "../../src/shared/space";
import { stackLimit } from "../../src/shared/inventory";
import { MINING_FIELDS, ROCK_SIZES, type RockSize } from "../../content/mining";
import { expectedUpgrades } from "../../content/upgrades";
import { powerAt } from "../../src/shared/power";
import { REACH } from "../../src/shared/reach";
import { fightShip } from "./fight-ship";

function clockHost() {
  let now = 0;
  return { now: () => now, set: (ms: number) => { now = ms; }, spawn() {}, despawn() {}, publish() {},
    party: (id: string) => id === "ada" || id === "bo" ? ["ada", "bo"] : [id],
    pilots: (id: string) => new Set(id === "ada" || id === "bo" ? ["ada", "bo"] : [id]) };
}
const miningShip = (id: string, pilotId: string, at: Vec3) =>
  ({ id, pilotId, from: at, to: at, reach: REACH.scoop.metres, inventory: () => Array<null>(16).fill(null) });

/** A broken authored rock, isolated at the origin so boundary distances have no coordinate rounding. */
function depletedRock() {
  const original = [...SOL_MINEABLES.values()].find(node => node.kind === "ROCK")!;
  const node: Mineable = { ...original, rock: { ...original.rock, position: [0, 0, 0] } };
  const host = clockHost(), mining = new Mining(host, new Map([[node.rock.id, node]]));
  mining.damage(node.rock.id, node.health, "cy");
  return { host, mining, node };
}

test("a rock returns at its authored solo duration with a ship still on the node", () => {
  const { host, mining, node } = depletedRock(), soloMs = node.respawnMs;
  const ships = [miningShip("watcher", "cy", node.rock.position)];
  host.set(soloMs - 1);
  expect(mining.tick(0, ships, [node.rock.position]).restored).toEqual([]);
  host.set(soloMs);
  expect(mining.tick(0, ships, [node.rock.position]).restored).toEqual([node.rock.id]);
  expect(mining.rock(node.rock.id)).toBe(node);
});

test("a rock uses the current crowd for a running timer, speeding up and slowing down without restarting", () => {
  const { host, mining, node } = depletedRock(), soloMs = node.respawnMs;
  const crowd: Vec3[] = [[0, 0, 0], [0, 100, 0], [0, 0, 100]];
  host.set(soloMs / 4);
  expect(mining.tick(0, [], []).restored).toEqual([]);
  host.set(soloMs / 2);
  expect(mining.tick(0, [], crowd).restored).toEqual([]);
  // One quarter at 1x and one quarter at 2x leave one quarter of the solo work.
  host.set(3 * soloMs / 4 - 1);
  expect(mining.tick(0, [], []).restored).toEqual([]);
  host.set(3 * soloMs / 4);
  expect(mining.tick(0, [], []).restored).toEqual([node.rock.id]);
});

test("a rock counts only the eligible 1500 m sphere, includes its 3D edge and caps the rate at six", () => {
  const cases: { crowd: Vec3[]; rate: number }[] = [
    { crowd: [], rate: 1 },
    { crowd: [[0, 0, 0]], rate: 1 },
    { crowd: [[0, 0, 0], [900, 1200, 0]], rate: 1.5 },
    { crowd: [[0, 0, 0], [0, 1500, 0], [0, 0, -1500]], rate: 2 },
    { crowd: [[0, 0, 0], [900, 1200, 0.01], [0, 1500.01, 0], [0, 0, -1500.01]], rate: 1 },
    { crowd: Array.from({ length: 6 }, () => [0, 0, 0] as Vec3), rate: 3.5 },
    { crowd: Array.from({ length: 11 }, () => [0, 0, 0] as Vec3), rate: 6 },
    { crowd: Array.from({ length: 30 }, () => [0, 0, 0] as Vec3), rate: 6 },
  ];
  for (const { crowd, rate } of cases) {
    const { host, mining, node } = depletedRock(), due = Math.ceil(node.respawnMs / rate);
    host.set(due - 1);
    expect(mining.tick(0, [], crowd).restored).toEqual([]);
    host.set(due);
    expect(mining.tick(0, [], crowd).restored).toEqual([node.rock.id]);
    if (rate === 6) expect(mining.fragments.size).toBe(node.fragments);
  }
});

test("each rock weighs its own crowd independently, without waiting for its pickups to clear", () => {
  const original = [...SOL_MINEABLES.values()].find(node => node.kind === "ROCK")!;
  const near: Mineable = { ...original, rock: { ...original.rock, id: "near", position: [0, 0, 0] } };
  const far: Mineable = { ...original, rock: { ...original.rock, id: "far", position: [4000, 0, 0] } };
  const host = clockHost(), mining = new Mining(host, new Map([[near.rock.id, near], [far.rock.id, far]]));
  for (const node of [near, far]) mining.damage(node.rock.id, node.health, "cy");
  const crowd: Vec3[] = Array.from({ length: 11 }, () => [0, 0, 0]);
  host.set(near.respawnMs / 6);
  expect(mining.tick(0, [], crowd).restored).toEqual([near.rock.id]);
  expect(mining.fragments.size).toBe(near.fragments + far.fragments);
  expect(mining.rock(far.rock.id)).toBeNull();
  host.set(far.respawnMs - 1);
  expect(mining.tick(0, [], crowd).restored).toEqual([]);
  host.set(far.respawnMs);
  expect(mining.tick(0, [], crowd).restored).toEqual([far.rock.id]);
});

test("collection includes the swept path's scoop-reach boundary, not near misses beyond its sides or ends", () => {
  const at: Vec3 = [4, 5, 6], reach = REACH.scoop.metres;
  const paths: { from: Vec3; to: Vec3; collected: boolean }[] = [
    { from: [-100, reach, 0], to: [100, reach, 0], collected: true },
    { from: [-100, reach + 0.001, 0], to: [100, reach + 0.001, 0], collected: false },
    { from: [reach + 1, 0, 0], to: [100, 0, 0], collected: false },
    { from: [0, 0, reach], to: [0, 0, reach], collected: true },
  ];
  for (const { from, to, collected } of paths) {
    const mining = new Mining(clockHost());
    mining.scatter(at, 0, ["IRON_ORE"], { shares: new Set(["ada"]) });
    const fragmentId = [...mining.fragments.keys()][0]!;
    const ship = { ...miningShip("owner", "ada", add(at, to)), from: add(at, from) };
    const { scoops, full } = mining.tick(0.1, [ship], []);
    expect(scoops).toEqual(collected
      ? [{ shipId: "owner", itemId: "IRON_ORE", fragmentId, position: at, source: null }]
      : []);
    expect(full.size).toBe(0);
    expect(mining.fragments.has(fragmentId)).toBe(!collected);
    if (collected) expect(mining.tick(0, [ship], []).scoops).toEqual([]);
  }
});

test("full and foreign ships leave nearby loot on its natural damped scatter trajectory", () => {
  const mining = new Mining(clockHost()), at: Vec3 = [0, 0, 0];
  mining.scatter(at, 0, ["IRON_ORE"], { shares: new Set(["ada"]) });
  const fragment = [...mining.fragments.values()][0]!;
  const initialVelocity = fragment.velocity;
  const foreign = miningShip("stranger", "cy", [0, 30, 0]);
  const fullOwner = {
    ...miningShip("owner", "ada", [0, 30, 0]),
    inventory: () => Array.from({ length: 16 }, () => ({ itemId: "IRON_ORE", count: stackLimit("IRON_ORE") })),
  };
  const dt = 0.25, { scoops, full } = mining.tick(dt, [foreign, fullOwner], []);
  expect(scoops).toEqual([]);
  expect([...full]).toEqual(["owner"]);
  expect(mining.fragments.has(fragment.entity.id)).toBe(true);
  const expectedVelocity = scale(initialVelocity, Math.exp(-MINE.drag * dt));
  expect(fragment.entity.motion.velocity).toEqual(expectedVelocity);
  expect(fragment.entity.motion.position).toEqual(add(at, scale(expectedVelocity, dt)));
});

test("landmark salvage shares depletion and first-hit party taps; each pilot of the party scoops a full set of their own, once; returns at 180s even nearby", () => {
  const host = clockHost(), mining = new Mining(host);
  const pockets = [...SOL_MINEABLES.values()].filter(m => m.kind === "SALVAGE");
  const node = pockets[0]!, id = node.rock.id;
  mining.damage(id, 1, "ada");
  mining.damage(id, node.health, "cy");
  expect(mining.rock(id)).toBeNull();
  expect(mining.damage(id, node.health, "cy")).toBeNull();
  // Ada tapped it: she and Bo each have a full set, owed to them alone.
  expect(mining.fragments.size).toBe(2 * node.fragments);
  expect([...mining.fragments.values()].filter(f => f.shares?.size === 1 && f.shares.has("bo")).length).toBe(node.fragments);
  const at = [...mining.fragments.values()][0]!.entity.motion.position;
  expect(mining.shows([...mining.fragments.keys()][0]!, "cy")).toBe(false);
  const strangers = mining.tick(0, [miningShip("outsider", "cy", at), miningShip("owner", "ada", add(at, [0, 100, 0]))], []);
  expect(strangers.scoops).toEqual([]);
  const scoop = mining.tick(0, [miningShip("wing", "bo", at), miningShip("owner", "ada", at)], []).scoops;
  expect(scoop.length).toBe(2 * node.fragments);
  expect(scoop.filter(s => s.shipId === "wing").length).toBe(node.fragments);
  expect(scoop.every(s => s.itemId === node.ore && s.source === node)).toBe(true);
  expect(new Set(scoop.map(s => s.fragmentId)).size).toBe(2 * node.fragments);
  expect(mining.tick(0, [miningShip("wing", "bo", at), miningShip("owner", "ada", at)], []).scoops).toEqual([]);
  host.set(MINE.respawnMs - 1);
  expect(mining.tick(0, [], []).restored).toEqual([]);
  host.set(MINE.respawnMs);
  expect(mining.tick(0, [], [add(node.rock.position, [600, 0, 0])]).restored).toEqual([id]);
  expect(mining.rock(id)).toBe(node);
  expect(mining.taps.has(id)).toBe(false);
});

test("both cache sockets break into tapped salvage and share a ten-minute return without hiding their permanent landmarks", () => {
  const host = clockHost(), mining = new Mining(host);
  const caches = [...SOL_MINEABLES.values()].filter(m => m.kind === "CACHE");
  expect(caches.map(m => m.sourceId).sort()).toEqual(SOL.sites.filter(site => site.cache).map(site => site.id).sort());
  for (const cache of caches) {
    mining.damage(cache.rock.id, cache.health, "ada");
    expect(mining.rock(cache.rock.id)).toBeNull();
    expect(SOL.sites.find(p => p.id === cache.sourceId)!.landmark).toBeDefined();
    expect(SOL.waypoints.has(cache.rock.id)).toBe(false);
  }
  // Each of Ada's party (Ada and Bo) has a set of every cache's salvage.
  expect(mining.fragments.size).toBe(2 * caches.reduce((sum, cache) => sum + cache.fragments, 0));
  const items = new Set(caches.map(cache => SOL.sites.find(site => site.id === cache.sourceId)!.cache!.item));
  expect([...mining.fragments.values()].every(f => items.has(f.itemId) && f.shares?.size === 1 && (f.shares.has("ada") || f.shares.has("bo")))).toBe(true);
  host.set(599_999);
  expect(mining.tick(0, [], []).restored).toEqual([]);
  host.set(600_000);
  const watched = caches[0]!;
  expect(mining.tick(0, [miningShip("watcher", "cy", watched.rock.position)], [watched.rock.position]).restored).toEqual(caches.map(cache => cache.rock.id));
});

test("authored mining sizes are independent of decorative radius", () => {
  const original = SOL_MINEABLES.get("GANTRY_ROCKS:3")!;
  const rock = { ...original, rock: { ...original.rock, radius: 1000 } };
  const mining = new Mining(clockHost(), new Map([[rock.rock.id, rock]]));
  expect(mining.damage(rock.rock.id, rock.health - 1, "cy")!.broke).toBe(false);
  expect(mining.damage(rock.rock.id, 1, "cy")!.broke).toBe(true);
  expect(mining.fragments.size).toBe(rock.fragments);
});

test("rocks budget durability against the guns expected at their place's level, with no shooter-dependent health", () => {
  for (const size of Object.keys(ROCK_SIZES) as RockSize[]) for (let level = 1; level <= LEVEL_MAX; level++) {
    const guns = miningGuns(level), dps = guns.damage / guns.interval;
    const health = rockHealth(size, level);
    expect(health / dps).toBeGreaterThanOrEqual(ROCK_SIZES[size].breakSeconds);
    expect(health / dps - ROCK_SIZES[size].breakSeconds).toBeLessThan(1 / dps);
    // The highest DAMAGE, FIRE_RATE and MINING tiers priced at or below the level.
    const top = (kind: string) => Math.max(1, ...expectedUpgrades(level).filter(u => u.kind === kind).map(u => u.gain!));
    expect(guns.damage).toBeCloseTo(SHIP_STOCK.guns.damage * top("DAMAGE") * top("MINING") * powerAt(level));
    expect(guns.interval).toBeCloseTo(SHIP_STOCK.guns.interval / top("FIRE_RATE"));
  }
  for (const node of SOL_MINEABLES.values()) {
    if (node.size === "CACHE") continue;
    const field = MINING_FIELDS[node.sourceId]!;
    expect(node.health).toBe(rockHealth(node.size, node.level));
    expect(node.fragments).toBe(field.fragments?.[node.size] ?? ROCK_SIZES[node.size].fragments);
  }
});

test("the Giant's Berth has one shared boss life and a five-minute solo return even near a ship", () => {
  const host = clockHost(), spawn = SOL_SPAWNS.find(s => s.id === "COLOSSUS")!;
  const berth = SOL.waypoints.get("OUTER_GIANTS_BERTH")!;
  expect(distance(berth.position, spawn.position) + spawn.radius).toBeLessThan(berth.radius);
  const enemies = new Enemies(host, SOL, EMPTY_WORLD, [spawn], () => 0.75);
  const boss = [...enemies.enemies.values()][0]!;
  enemies.damage(boss, 1, "ship", "ada");
  enemies.kill(boss);
  expect(enemies.loot(boss)).toEqual(rollLoot(boss.def.loot, boss.def.level, () => 0.75));
  expect(boss.tapper).toBe("ada");
  expect(enemies.enemies.size).toBe(0);
  expect(discoveriesAt(SOL, berth.position)).toContain(berth);
  expect(berth.activities.some(activity => activity.kind === "COMBAT" && activity.spawnId === spawn.id)).toBe(true);
  host.set(RANKS.BOSS.respawn * 1000 - 1);
  enemies.tick(0, [], []);
  expect(enemies.enemies.size).toBe(0);
  host.set(RANKS.BOSS.respawn * 1000);
  enemies.tick(0, [fightShip("ship", spawn.position, 6)], [spawn.position]);
  expect(enemies.enemies.size).toBe(1);
  expect([...enemies.enemies.values()][0]!.id).not.toBe(boss.id);
});
