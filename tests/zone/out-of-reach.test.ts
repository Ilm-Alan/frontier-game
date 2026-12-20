// A target no walk reaches: the walk goes as near as the floors allow, and an enemy none of whose attacks reaches from
// there lets them go after COMBAT.unreachableSeconds, standing where it is all the while.
import { expect, test } from "bun:test";
import { Serial } from "../../src/server/shard/serial";
import { Encounters } from "../../src/server/zone/encounters";
import { worldFor } from "../../src/server/zone/world";
import { CONTENT } from "../../src/shared/content";
import { createWorld, type Box } from "../../src/shared/ground";
import { motionAt, type Entity } from "../../src/shared/protocol/entities";
import { COMBAT, enemyReach } from "../../src/shared/rules";

// A 240 m floor with a block 12 m square and 4 m high no machine climbs, and a crate whose top is a floor of its own.
const BOXES: Box[] = [
  { id: "floor", kind: "FLOOR", center: [0, -0.25, 0], size: [240, 0.5, 240] },
  { id: "block", kind: "WALL", center: [0, 2, 20], size: [12, 4, 12] },
  { id: "crate", kind: "FIXTURE", center: [40, 0.5, 0], size: [2, 1, 2] },
];
const world = () => worldFor(CONTENT.zones.FARADAY_STATION!, { ground: createWorld(BOXES), spaces: [{ floor: { minX: -120, maxX: 120, minZ: -120, maxZ: 120, y: 0 } }] });

test("a walk to a spot no floor reaches ends at the nearest floor beside it", () => {
  const { navigation } = world();
  // On the block's middle: the nearest floor is at its near face.
  const block = navigation.findPath([0, 0, 0], [0, 4, 20]), beside = block.path.at(-1)!;
  expect(block.arrives).toBe(false);
  expect(Math.abs(beside[0])).toBeLessThanOrEqual(0.5);
  expect(beside[1]).toBe(0);
  expect(beside[2]).toBeGreaterThan(13);
  expect(beside[2]).toBeLessThan(14);
  // On the crate's top, an island: the nearest floor is at the crate's foot, on the side walked up from.
  const crate = navigation.findPath([20, 0, 0], [40, 1, 0]), foot = crate.path.at(-1)!;
  expect(crate.arrives).toBe(false);
  expect(foot[1]).toBe(0);
  expect(foot[0]).toBeGreaterThan(38);
  expect(foot[0]).toBeLessThan(39);
  expect(Math.abs(foot[2])).toBeLessThanOrEqual(0.5);
  // Within its reach of the crate's top, the walk arrives at its foot.
  expect(navigation.findPath([20, 0, 0], [40, 1, 0], 2).arrives).toBe(true);
});

test("an enemy lets go of a captain standing where none of its walks or attacks reaches, after the unreachable wait and not before", () => {
  const enemy = CONTENT.enemies.MAINTENANCE_DRONE!;
  // The block's middle is farther from every floor than its widest attack.
  expect(enemyReach(enemy)).toBeLessThan(6);
  const captain = { id: "captain", entity: { id: "captain", kind: "PLAYER", name: "captain", motion: motionAt([0, 4, 20]), asOf: 0 } as Entity, combat: { defeated: false } };
  const encounters = new Encounters({
    serial: new Serial(),
    combatants: () => [captain], combatant: id => id === captain.id ? captain : undefined, party: id => [id],
    spawn() {}, despawn() {}, publish() {}, broadcast() {}, attack() {}, random: () => 0.5,
  }, [{ id: "a", enemyId: enemy.id, position: [0, 0, 10], yaw: 0, level: enemy.levels[0] }], 0, false, world());
  const bot = [...encounters.bots.values()][0]!;
  encounters.engage(bot, captain.id, 0);
  bot.nextHit = Infinity;
  let now = 0;
  const run = (until: number) => { while (now < until) encounters.tick(now += 100, 0.1); };
  run(COMBAT.unreachableSeconds * 1000);
  expect(bot.entity.state).toBe("ACTIVE");
  expect(bot.threat.has(captain.id)).toBe(true);
  // It stands at the block's face while it waits.
  expect(bot.entity.motion.position[2]).toBeGreaterThan(13);
  run(COMBAT.unreachableSeconds * 1000 + 1500);
  expect(bot.threat.size).toBe(0);
  expect(bot.entity.state).not.toBe("ACTIVE");
});

test("a pack whose walks each search the floor all round plans one of them a tick, and each in its turn", () => {
  // A deck 12 m square and 4 m up is a floor of its own that no walk reaches, too wide to be known for an island: a walk
  // toward a captain on it searches the floor about it as far as a search goes.
  const ground = createWorld([BOXES[0]!, { id: "deck", kind: "FLOOR", center: [0, 3.75, 20], size: [12, 0.5, 12] }]);
  const { navigation, ...rest } = worldFor(CONTENT.zones.FARADAY_STATION!, { ground, spaces: [{ floor: { minX: -120, maxX: 120, minZ: -120, maxZ: 120, y: 0 } }] });
  const enemy = CONTENT.enemies.MAINTENANCE_DRONE!, homes = [-5, -3, -1, 1, 3, 5];
  const captain = { id: "captain", entity: { id: "captain", kind: "PLAYER", name: "captain", motion: motionAt([0, 4, 20]), asOf: 0 } as Entity, combat: { defeated: false } };
  const encounters = new Encounters({
    serial: new Serial(),
    combatants: () => [captain], combatant: id => id === captain.id ? captain : undefined, party: id => [id],
    spawn() {}, despawn() {}, publish() {}, broadcast() {}, attack() {}, random: () => 0.5,
  }, homes.map(x => ({ id: `drone${x}`, enemyId: enemy.id, position: [x, 0, 8] as [number, number, number], yaw: 0, level: enemy.levels[0] })), 0, false, { navigation, ...rest });
  const bots = [...encounters.bots.values()];
  for (const bot of bots) {
    encounters.engage(bot, captain.id, 0);
    bot.nextHit = Infinity;
  }
  // One such search alone, to hold a tick's searching against.
  const alone = navigation.searched;
  navigation.findPath([0, 0, 8], [0, 4, 20]);
  const whole = navigation.searched - alone;
  expect(whole).toBeGreaterThan(10_000);
  let busiest = 0;
  for (let now = 100; now <= 800; now += 100) {
    const before = navigation.searched;
    encounters.tick(now, 0.1);
    busiest = Math.max(busiest, navigation.searched - before);
  }
  expect(busiest).toBeLessThan(whole * 2);
  // Each has had its walk by now and set off along it from its post.
  for (const bot of bots) expect(bot.entity.motion.position[2], bot.entity.id).toBeGreaterThan(9);
});
