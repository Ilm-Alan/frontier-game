import { expect, test } from "bun:test";
import { Serial } from "../../src/server/shard/serial";
import { Encounters, zoneSlots } from "../../src/server/zone/encounters";
import { worldFor, type ZoneWorld } from "../../src/server/zone/world";
import { CONTENT } from "../../src/shared/content";
import { ENEMY_AGGRO } from "../../src/shared/enemy-aggro";
import { motionAt, quatYaw, type Entity } from "../../src/shared/protocol/entities";
import type { Vec3 } from "../../src/shared/protocol";
import { bodyRadius, ENEMY_SPEED, lineOfSight, sightOrigin, targetAnchor } from "../../src/shared/rules";
import { flatGeometry } from "../harness/flat-world";
import { provideGrounds } from "../harness/ground";

const flat = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!);
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** Encounters over `world` with players placed by hand, ticked 100 ms at a time. */
function fixture(slots: ConstructorParameters<typeof Encounters>[1], world: ZoneWorld) {
  const players = new Map<string, { id: string; entity: Entity; combat: { defeated: boolean } }>();
  const add = (id: string, at: Vec3) => {
    const player = { id, entity: { id, kind: "PLAYER" as const, name: id, motion: motionAt(at), asOf: 0 }, combat: { defeated: false } };
    players.set(id, player);
    return player;
  };
  const encounters = new Encounters({
    serial: new Serial(),
    combatants: () => players.values(), combatant: id => players.get(id), party: id => [id],
    spawn() {}, despawn() {}, publish() {}, broadcast() {}, attack() {}, random: () => 0.5,
  }, slots, 0, false, world);
  let now = 0;
  const run = (ms: number, each?: () => void) => {
    for (const end = now + ms; now < end;) {
      now += 100;
      encounters.tick(now, 0.1);
      each?.();
    }
  };
  return { encounters, add, run, now: () => now };
}

const FLAT = worldFor(CONTENT.zones.FARADAY_STATION!, flatGeometry());
const HOME: Vec3 = [-60, 0, -60], RANGE = 5;
const stroller = () => {
  const f = fixture([{ id: "test:stroller", enemyId: "STRAY_SCRAPPER", position: HOME, yaw: 0, level: CONTENT.enemies.STRAY_SCRAPPER!.levels[0], stroll: RANGE }], FLAT);
  return { ...f, bot: [...f.encounters.bots.values()][0]! };
};

test("an idle enemy without rounds strolls about its spawn point: walks facing its way, rests, looks about, and keeps within its range", () => {
  const { bot, add, run } = stroller();
  // In sight of it and well outside its notice.
  add("onlooker", [HOME[0], 0, HOME[2] + 100]);
  const rests: Vec3[] = [];
  let moving = 0, looks = 0, farthest = 0, was = quatYaw(bot.entity.motion.orientation), stood = true;
  run(180_000, () => {
    const { position, velocity, orientation } = bot.entity.motion, speed = Math.hypot(velocity[0], velocity[2]), yaw = quatYaw(orientation);
    expect(bot.entity.state).toBe("IDLE");
    expect(speed).toBeLessThanOrEqual(ENEMY_SPEED.walk + 1e-6);
    farthest = Math.max(farthest, flat(position, HOME));
    if (speed > 0.1) {
      moving++;
      expect(Math.abs(wrap(Math.atan2(velocity[0], velocity[2]) - yaw)), `walking sideways at ${position}`).toBeLessThan(0.15);
      stood = false;
    } else {
      if (!stood) rests.push([...position]);
      stood = true;
      // Turning where it stands with no walk ahead of it: looking about.
      if (Math.abs(wrap(yaw - was)) > 1e-6 && !bot.path.length) looks++;
    }
    was = yaw;
  });
  expect(farthest).toBeLessThanOrEqual(RANGE + 1e-6);
  expect(moving).toBeGreaterThan(0);
  expect(looks).toBeGreaterThan(0);
  // Rests about its spawn point, on every side of it: it wanders off and comes back round.
  expect(rests.length).toBeGreaterThanOrEqual(8);
  expect(new Set(rests.map(at => Math.floor((Math.atan2(at[0] - HOME[0], at[2] - HOME[2]) + Math.PI) / (Math.PI / 2)) % 4)).size).toBe(4);
  expect(Math.min(...rests.map(at => flat(at, HOME)))).toBeLessThan(RANGE / 2);
});

test("with nobody near a stroller stands where it rests, and sets off once a captain comes near", () => {
  const { bot, add, run } = stroller();
  run(60_000);
  expect(flat(bot.entity.motion.position, HOME)).toBe(0);
  add("onlooker", [HOME[0], 0, HOME[2] + 100]);
  let moved = 0;
  run(20_000, () => { moved = Math.max(moved, flat(bot.entity.motion.position, HOME)); });
  expect(moved).toBeGreaterThan(1);
});

test("a stroller notices a captain as before, leashes as before, and goes home to its spawn point before strolling again", () => {
  const { bot, add, run, encounters, now } = stroller();
  const onlooker = add("onlooker", [HOME[0], 0, HOME[2] + 100]);
  run(30_000);
  expect(flat(bot.entity.motion.position, HOME)).toBeGreaterThan(0);
  // In sight within its notice, wherever its stroll has taken it.
  const at = bot.entity.motion.position;
  onlooker.entity.motion = motionAt([at[0] + 10, 0, at[2]]);
  run(100);
  expect(bot.entity.state).toBe("ACTIVE");
  // Drawn to its leash, measured from its spawn point as ever: it evades once nobody has acted on it for the hold.
  const leash = (bot.enemy.aggroRange ?? ENEMY_AGGRO.ground) * ENEMY_AGGRO.leashMultiplier;
  bot.entity.motion = motionAt([HOME[0] + leash, 0, HOME[2]]);
  onlooker.entity.motion = motionAt([HOME[0] + leash + 1, 0, HOME[2]]);
  encounters.claim(bot, onlooker.id, now(), 1);
  run(ENEMY_AGGRO.holdSeconds * 1000 + 100);
  expect(bot.entity.state).toBe("EVADING");
  onlooker.entity.motion = motionAt([HOME[0], 0, HOME[2] + 100]);
  const back: Vec3[] = [];
  run(30_000, () => { if (bot.entity.state === "IDLE" && !back.length) back.push([...bot.entity.motion.position]); });
  expect(flat(back[0]!, HOME)).toBeLessThan(0.05);
  expect(bot.entity.state).toBe("IDLE");
  let left = 0;
  run(20_000, () => { left = Math.max(left, flat(bot.entity.motion.position, HOME)); });
  expect(left).toBeGreaterThan(1);
  expect(left).toBeLessThanOrEqual(RANGE + 1e-6);
});

test("Tycho's enemies without rounds stroll on ground they can walk, within their range", async () => {
  await provideGrounds();
  const zone = CONTENT.zones.TYCHO!, world = worldFor(zone), slots = zoneSlots(zone.spawns);
  const strollers = slots.filter(slot => slot.stroll);
  expect(strollers.length).toBeGreaterThan(0);
  const f = fixture(slots, world);
  // Onlookers wake every stroller, each well outside every enemy's notice.
  const points = zone.spawns.flatMap(spawn => spawn.points.map(point => point.position));
  let onlookers = 0;
  for (const slot of strollers) {
    for (let ring = 40; ring < 200; ring += 10) {
      const spot = Array.from({ length: 16 }, (_, k): Vec3 => [slot.position[0] + Math.sin(k * Math.PI / 8) * ring, 0, slot.position[2] + Math.cos(k * Math.PI / 8) * ring])
        .find(at => points.every(point => flat(point, at) > 35));
      if (spot) {
        f.add(`onlooker-${onlookers++}`, spot);
        break;
      }
    }
  }
  const bots = [...f.encounters.bots.values()].filter(b => b.spawn.slot.stroll);
  const farthest = new Map(bots.map(b => [b, 0]));
  f.run(90_000, () => {
    for (const b of bots) {
      const { position } = b.entity.motion, out = flat(position, b.home);
      expect(b.entity.state, b.spawn.slot.id).toBe("IDLE");
      expect(out, `${b.spawn.slot.id} at ${position}`).toBeLessThanOrEqual(b.spawn.slot.stroll! + 1e-6);
      if (out > 0) expect(world.navigation.walkable(position), `${b.spawn.slot.id} at ${position}`).toBe(true);
      farthest.set(b, Math.max(farthest.get(b)!, out));
    }
  });
  for (const [b, out] of farthest) expect(out, b.spawn.slot.id).toBeGreaterThan(0.5);
});

test("wherever its camp strolls, no enemy's call brings two others", async () => {
  await provideGrounds();
  const call = ENEMY_AGGRO.assist * ENEMY_AGGRO.ground;
  for (const zone of Object.values(CONTENT.zones)) {
    const { ground } = worldFor(zone);
    const callers = zoneSlots(zone.spawns).flatMap(slot => {
      const enemy = CONTENT.enemies[slot.enemyId]!;
      return enemy.disposition === "HOSTILE" && (!zone.peaceful || enemy.aggressive) && !slot.patrol ? [{ slot, enemy, reach: bodyRadius(enemy) + (slot.stroll ?? 0) }] : [];
    });
    for (const a of callers) {
      const called = callers.filter(b => b !== a && b.enemy.faction === a.enemy.faction
        && flat(a.slot.position, b.slot.position) - a.reach - b.reach <= call
        && lineOfSight(sightOrigin(a.slot.position, true), targetAnchor(b.slot.position, true), ground.index));
      expect(called.map(b => b.slot.id).slice(1), `${a.slot.id} calls ${called[0]?.slot.id} and more`).toEqual([]);
    }
  }
});
