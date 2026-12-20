// Space enemies fly like ships and fight in passes: the velocity follows the nose, the nose turns at the kind's rate, an
// engaged enemy closes, fires only as its guns' rule allows, overshoots, comes about and closes again, burning back into
// the fight from beyond its guns' reach, a special's windup never stops it, and against a captain flying at speed it
// keeps coming back to fire.
import { expect, test } from "bun:test";
import { BOOST, Enemies, OVERSHOOT, type Enemy } from "../../src/server/system/enemies";
import { CONTENT, SHIP_STOCK } from "../../src/shared/content";
import { GUNNERY } from "../../src/shared/gunnery";
import { add, axisAngle, cross, distance, dot, EMPTY_WORLD, forwardOf, length, normalize, rotate, scale, sub, type Vec3 } from "../../src/shared/flight";
import { SOL } from "../../src/shared/space";
import { expectedFit } from "../../tools/sim/expected";
import { PILOTS, spaceFight } from "../../tools/sim/space-flight";
import { fightShip } from "./fight-ship";

const ORIGIN: Vec3 = [0, 80000, 0], TICK = 0.1, SHIP_RADIUS = 3;

/** One enemy of `kind` engaging a ship that starts at ORIGIN and flies at `shipVelocity` (or what a test sets it to); `step` runs one 100 ms server tick. */
function fight(kind: string, shipVelocity: Vec3 = [0, 0, 0], count = 1) {
  let now = 1000;
  const enemies = new Enemies({ now: () => now, spawn() {}, despawn() {}, publish() {}, party: id => [id] }, SOL, EMPTY_WORLD, [], () => 0.5);
  const def = CONTENT.spaceEnemies[kind]!;
  const made = Array.from({ length: count }, () => enemies.add(def, add(ORIGIN, [0, 0, 700]), [0, 1, 0, 0], null, "ship"));
  const ship = fightShip("ship", ORIGIN, SHIP_RADIUS, 1, shipVelocity);
  const step = () => {
    now += TICK * 1000;
    ship.from = ship.position;
    ship.position = add(ship.position, scale(ship.velocity, TICK));
    return enemies.tick(TICK, [ship], []);
  };
  return { enemies, made, def, ship, step, now: () => now };
}
const noseOffTarget = (enemy: Enemy, target: Vec3) => Math.acos(Math.min(1, dot(forwardOf(enemy.orientation), normalize(sub(target, enemy.position)))));

for (const kind of ["SCOUT_DRONE", "PIRATE_CUTTER", "COLOSSUS"]) {
  for (const [name, velocity] of [["a ship holding still", [0, 0, 0]], ["a slow ship", [0, 0, 35]]] as const) {
    test(`${kind} flies on its nose at no more than its turn rate against ${name}`, () => {
      const f = fight(kind, [...velocity]), [enemy] = f.made;
      let moving = 0, turning = 0;
      for (let t = 0; t < 40; t += TICK) {
        const before = forwardOf(enemy!.orientation);
        f.step();
        if (length(enemy!.velocity) > 5) {
          moving++;
          // The velocity is along the nose: no sliding or crabbing.
          expect(Math.acos(Math.min(1, dot(normalize(enemy!.velocity), forwardOf(enemy!.orientation))))).toBeLessThan(0.01);
        }
        const turned = Math.acos(Math.min(1, dot(before, forwardOf(enemy!.orientation))));
        turning = Math.max(turning, turned / TICK);
        expect(length(enemy!.velocity)).toBeLessThanOrEqual(f.def.speed * BOOST + 1e-6);
      }
      expect(moving).toBeGreaterThan(350);
      expect(turning).toBeLessThanOrEqual(f.def.turn + 1e-6);
      expect(turning).toBeGreaterThan(f.def.turn * 0.9);
    });
  }
}

for (const kind of ["SCOUT_DRONE", "PIRATE_CUTTER", "PIRATE_MARAUDER"]) {
  test(`${kind} attacks in passes: it closes to about its keep-away distance, overshoots, comes about and closes again`, () => {
    const f = fight(kind), [enemy] = f.made, { keepAt, speed } = f.def, beyond = speed * OVERSHOOT;
    const ranges: number[] = [];
    for (let t = 0; t < 60; t += TICK) {
      f.step();
      ranges.push(distance(enemy!.position, f.ship.position));
    }
    // The distance turns round from closing to opening at the nearest, and back at the farthest, again and again.
    const turns: { at: number; kind: "NEAR" | "FAR" }[] = [];
    for (let i = 5; i < ranges.length - 5; i++) {
      const before = ranges[i - 5]!, here = ranges[i]!, after = ranges[i + 5]!;
      const last = turns.at(-1);
      if (here < before && here <= after && (!last || last.kind === "FAR")) turns.push({ at: i, kind: "NEAR" });
      else if (here > before && here >= after && (!last || last.kind === "NEAR")) turns.push({ at: i, kind: "FAR" });
    }
    const nears = turns.filter(turn => turn.kind === "NEAR"), fars = turns.filter(turn => turn.kind === "FAR");
    expect(nears.length).toBeGreaterThanOrEqual(3);
    expect(fars.length).toBeGreaterThanOrEqual(2);
    for (const near of nears) expect(ranges[near.at]!).toBeLessThan(keepAt * 1.25);
    // It flies on past for OVERSHOOT seconds before it comes about.
    for (const far of fars) expect(ranges[far.at]!).toBeGreaterThan(beyond * 0.75);
    // It never settles into a band: every pass swings through most of the way between the two.
    for (const near of nears) expect(ranges[near.at]!).toBeLessThan(Math.max(keepAt, beyond) * 0.75);
  });

  test(`${kind} fires only with its target in its nose cone and in range, and does fire on its runs`, () => {
    for (const velocity of [[0, 0, 0], [0, 0, 35]] as const) {
      const f = fight(kind, [...velocity]), [enemy] = f.made;
      let shots = 0;
      for (let t = 0; t < 60; t += TICK) {
        const fired = f.step().fired.length;
        if (!fired) continue;
        shots += fired;
        expect(noseOffTarget(enemy!, f.ship.position)).toBeLessThanOrEqual(GUNNERY.cone + 0.02);
        expect(distance(enemy!.position, f.ship.position)).toBeLessThanOrEqual(f.def.guns.range + SHIP_RADIUS);
      }
      expect(shots).toBeGreaterThan(10);
    }
  });
}

test("chased on its tail, an enemy comes about once its overshoot runs out and fires on its chaser, rather than flying away", () => {
  const { maxSpeed, yawRate } = SHIP_STOCK.flight;
  for (const kind of ["PIRATE_CUTTER", "SHADOW_RAIDER", "PIRATE_MARAUDER"]) {
    const f = fight(kind, [0, 0, maxSpeed]), [enemy] = f.made;
    let nose: Vec3 = [0, 0, 1], behind = 0, longest = 0, attacks = 0, cast = enemy!.attack;
    for (let t = 0; t < 90; t += TICK) {
      // Its chaser shoots it all the while, so it never gives up for home.
      enemy!.hitAt = Number.MAX_SAFE_INTEGER;
      // A stock ship that turns its nose onto the enemy as fast as it can and holds about 200 m on its tail.
      const want = normalize(sub(enemy!.position, f.ship.position)), axis = cross(nose, want);
      if (length(axis) > 1e-6) nose = rotate(axisAngle(normalize(axis), Math.min(Math.acos(Math.min(1, dot(nose, want))), yawRate * TICK)), nose);
      const gap = distance(enemy!.position, f.ship.position), along = dot(enemy!.velocity, want);
      f.ship.velocity = scale(nose, Math.max(0.2 * maxSpeed, Math.min(maxSpeed, along + (gap - 200) * 0.8)));
      attacks += f.step().fired.length;
      // A special cast at it is fire too.
      if (enemy!.attack && enemy!.attack !== cast) attacks++;
      cast = enemy!.attack;
      behind = noseOffTarget(enemy!, f.ship.position) > Math.PI / 2 ? behind + TICK : 0;
      longest = Math.max(longest, behind);
    }
    expect(longest, `${kind}: longest with its chaser behind it (s)`).toBeLessThan(10);
    expect(attacks, `${kind}: bolts and specials at its chaser`).toBeGreaterThan(10);
  }
});

test("a special's windup does not stop its caster, which keeps flying on its nose while the warned volume stays put", () => {
  for (const kind of ["SCOUT_DRONE", "PIRATE_CUTTER"]) {
    const f = fight(kind), [enemy] = f.made;
    let cast: NonNullable<Enemy["attack"]> | null = null, castAt: Vec3 = [...enemy!.position];
    for (let t = 0; t < 30 && !cast; t += TICK) {
      castAt = [...enemy!.position];
      f.step();
      cast = enemy!.attack;
    }
    expect(cast).not.toBeNull();
    const volumes = structuredClone(cast!.volumes);
    // Through the windup it is moving at a flier's pace, not held at rest, and flies on from where it cast.
    const speeds: number[] = [];
    while (f.now() < cast!.resolvesAt) {
      f.step();
      speeds.push(length(enemy!.velocity));
    }
    expect(Math.min(...speeds.slice(1))).toBeGreaterThan(f.def.speed * 0.45);
    expect(enemy!.attack).toBe(cast);
    expect(distance(enemy!.position, castAt)).toBeGreaterThan(f.def.speed * (cast!.resolvesAt - cast!.startedAt) / 1000 * 0.4);
    expect(enemy!.attack!.volumes).toEqual(volumes);
  }
});

test("a pulse is cast only when its target is already inside it, from whatever way the caster faces", () => {
  const f = fight("COLOSSUS"), [enemy] = f.made, pulse = f.def.signatures[0]!;
  let cast = false;
  for (let t = 0; t < 60 && !cast; t += TICK) {
    f.step();
    if (enemy!.attack) {
      cast = true;
      expect(distance(enemy!.position, f.ship.position)).toBeLessThanOrEqual(pulse.radius + SHIP_RADIUS);
    }
  }
  expect(cast).toBe(true);
});

test("an enemy flies the same way every time", () => {
  const trace = () => {
    const f = fight("SCOUT_DRONE");
    const out: number[] = [];
    for (let t = 0; t < 40; t += TICK) { f.step(); out.push(distance(f.made[0]!.position, f.ship.position)); }
    return out;
  };
  expect(trace()).toEqual(trace());
});

/**
 * The pass problem: an enemy at the captain's level keeps coming back to fire through the whole fight, against a captain
 * flying at speed with the nose on it as against one who stops to shoot, from any opening: never more than a few
 * seconds without a burst or a special's discharge, and a fresh firing window every few seconds the fight lasts.
 */
for (const enemy of Object.values(CONTENT.spaceEnemies)) {
  test(`${enemy.id} at the captain's level keeps attacking a captain flying past it or holding still, to the kill`, () => {
    for (const pilot of PILOTS) for (const bearing of [0, 90, 180]) {
      const fight = spaceFight(enemy, expectedFit(enemy.level), pilot, bearing);
      const label = `${pilot} from ${bearing}°: ${fight.windows} windows over ${fight.seconds.toFixed(1)} s, longest quiet ${fight.longestQuiet.toFixed(1)} s`;
      expect(fight.killed, label).toBe(true);
      expect(fight.longestQuiet, label).toBeLessThan(12);
      expect(fight.meanQuiet, label).toBeLessThan(12);
      expect(fight.windows, label).toBeGreaterThanOrEqual(Math.floor(fight.seconds / 8));
    }
  });
}
