import { expect, test } from "bun:test";
import { Enemies } from "../../src/server/system/enemies";
import { CONTENT, type SpaceEnemy } from "../../src/shared/content";
import { ENEMY_AGGRO, notice } from "../../src/shared/enemy-aggro";
import { add, EMPTY_WORLD, type Vec3 } from "../../src/shared/flight";
import { SOL } from "../../src/shared/space";
import { COMBAT } from "../../src/shared/rules";
import { fightShip } from "./fight-ship";

const OPEN: Vec3 = [0, 80000, 0];
const KEEP = ENEMY_AGGRO.space + ENEMY_AGGRO.keep * ENEMY_AGGRO.space;
const DISENGAGE_MS = ENEMY_AGGRO.disengageSeconds * 1000;
const LEASH = ENEMY_AGGRO.space * ENEMY_AGGRO.leashMultiplier;
const HOLD_MS = ENEMY_AGGRO.holdSeconds * 1000;
const DRONE_LEVEL = CONTENT.spaceEnemies.SCOUT_DRONE!.level;

/** A flown ship of the fixture drone's own level unless told otherwise. */
const ship = (id: string, position: Vec3, level = DRONE_LEVEL) => fightShip(id, position, 3, level);

function fixture(original: SpaceEnemy = { ...CONTENT.spaceEnemies.SCOUT_DRONE!, disposition: "HOSTILE" }, home: Vec3 = OPEN) {
  let now = 0;
  // Keep movement and damage out of distance/timing assertions.
  const def = { ...original, guns: { ...original.guns, range: 1 }, signatures: original.signatures.map(s => ({ ...s, range: 1 })) };
  const enemies = new Enemies({ now: () => now, spawn() {}, despawn() {}, publish() {}, party: id => [id] },
    SOL, EMPTY_WORLD, [], () => 0.75);
  const enemy = enemies.add(def, home, [0, 0, 0, 1], null, null);
  const target = ship("ship", add(home, [100, 0, 0]));
  const ships = [target];
  const step = (ms: number, dt = 0) => {
    now += ms;
    return enemies.tick(dt, ships, []);
  };
  return { enemies, enemy, target, ships, step };
}

test("hostile enemies acquire a ship of their level at their notice inclusively, not beyond", () => {
  const f = fixture();
  f.target.position = add(OPEN, [ENEMY_AGGRO.space + 0.01, 0, 0]);
  f.step(0);
  expect(f.enemy.target).toBeNull();
  f.target.position = add(OPEN, [ENEMY_AGGRO.space, 0, 0]);
  f.step(0);
  expect(f.enemy.target).toBe(f.target.id);
});

test("a captain above an enemy's level is noticed nearer and one below farther, a share of the space notice a level", () => {
  for (const gap of [3, -3]) {
    const f = fixture(), at = ENEMY_AGGRO.space - gap * ENEMY_AGGRO.noticePerLevel * ENEMY_AGGRO.space;
    f.target.level = DRONE_LEVEL + gap;
    f.target.position = add(OPEN, [at + 0.01, 0, 0]);
    f.step(0);
    expect(f.enemy.target, `${gap} levels`).toBeNull();
    f.target.position = add(OPEN, [at, 0, 0]);
    f.step(0);
    expect(f.enemy.target, `${gap} levels`).toBe(f.target.id);
  }
  // Far apart in level, the notice stops at its least and most, the same shares of the setting's notice as on foot.
  expect(notice("space", ENEMY_AGGRO.space, 1, 60)).toBe(ENEMY_AGGRO.noticeLeast * ENEMY_AGGRO.space);
  expect(notice("space", ENEMY_AGGRO.space, 60, 1)).toBe(ENEMY_AGGRO.noticeMost * ENEMY_AGGRO.space);
  expect(notice("ground", ENEMY_AGGRO.ground, 5, 8)).toBe(17);
});

test("a hostile enemy starting a fight calls the idle hostile ones of its faction within the call, who call no further", () => {
  const f = fixture(), call = ENEMY_AGGRO.assist * ENEMY_AGGRO.space;
  const cutter = CONTENT.spaceEnemies.PIRATE_CUTTER!, drone = { ...CONTENT.spaceEnemies.SCOUT_DRONE!, disposition: "HOSTILE" as const };
  const near = f.enemies.add(drone, add(OPEN, [0, call, 0]), [0, 0, 0, 1], null, null);
  // In the near one's call but beyond the first's: called only if a called one called on.
  const chained = f.enemies.add(drone, add(OPEN, [0, call + call * 0.75, 0]), [0, 0, 0, 1], null, null);
  const beyond = f.enemies.add(drone, add(OPEN, [0, -call - 0.01, 0]), [0, 0, 0, 1], null, null);
  const otherSide = f.enemies.add({ ...cutter, guns: { ...cutter.guns, range: 1 } }, add(OPEN, [0, 0, call / 2]), [0, 0, 0, 1], null, null);
  const calm = f.enemies.add({ ...drone, disposition: "NEUTRAL" }, add(OPEN, [call / 2, 0, 0]), [0, 0, 0, 1], null, null);
  f.target.position = add(OPEN, [-100, -2000, 0]);
  f.enemies.damage(f.enemy, 0, f.target.id);
  expect(near.target).toBe(f.target.id);
  for (const idle of [chained, beyond, otherSide, calm]) expect(idle.target).toBeNull();
});

test("a neutral enemy fights alone: attacked, it calls nobody", () => {
  const f = fixture({ ...CONTENT.spaceEnemies.SCOUT_DRONE!, disposition: "NEUTRAL" });
  const near = f.enemies.add({ ...CONTENT.spaceEnemies.SCOUT_DRONE!, disposition: "HOSTILE" }, add(OPEN, [0, 50, 0]), [0, 0, 0, 1], null, null);
  f.target.position = add(OPEN, [0, -2000, 0]);
  f.enemies.damage(f.enemy, 0, f.target.id);
  expect(f.enemy.target).toBe(f.target.id);
  expect(near.target).toBeNull();
});

test("a neutral enemy whose target is forgotten turns on another ship still in its fight", () => {
  const f = fixture({ ...CONTENT.spaceEnemies.SCOUT_DRONE!, disposition: "NEUTRAL" });
  const other = ship("other", add(OPEN, [0, 100, 0]));
  f.ships.push(other);
  f.enemies.damage(f.enemy, 1, f.target.id);
  f.enemies.damage(f.enemy, 1, other.id);
  f.step(0);
  expect(f.enemy.target).toBe(f.target.id);
  f.enemies.forget(f.target.id);
  f.step(0);
  expect(f.enemy.target).toBe(other.id);
});

test("a hostile enemy keeps fighting at the notice-plus-keep edge and lets go 10s after the last damage once outside", () => {
  const f = fixture();
  f.step(0);
  f.target.position = add(OPEN, [KEEP, 0, 0]);
  f.step(30_000);
  expect(f.enemy.target).toBe(f.target.id);
  // A nearby replacement must not be acquired on the give-up tick, even when already at home.
  f.ships.push(ship("bystander", add(OPEN, [100, 0, 0])));
  f.target.position = add(OPEN, [KEEP + 0.01, 0, 0]);
  f.step(0);
  f.step(DISENGAGE_MS - 1);
  expect(f.enemy.target).toBe(f.target.id);
  f.step(1);
  expect(f.enemy.target).toBeNull();
  expect(f.enemy.entity.spaceEnemy!.engaged).toBeNull();
  expect(f.enemy.returning).toBe(true);
  f.step(1);
  expect(f.enemy.returning).toBe(false);
  expect(f.enemy.target).toBe("bystander");
});

for (const aggroRange of [400]) {
  const def: SpaceEnemy = { ...CONTENT.spaceEnemies.SCOUT_DRONE!, disposition: "HOSTILE", aggroRange };
  const leash = aggroRange * ENEMY_AGGRO.leashMultiplier;

  test(`${aggroRange}m override acquires at its boundary, not beyond`, () => {
    const f = fixture(def);
    f.target.position = add(OPEN, [aggroRange + 0.01, 0, 0]);
    f.step(0);
    expect(f.enemy.target).toBeNull();
    f.target.position = add(OPEN, [aggroRange, 0, 0]);
    f.step(0);
    expect(f.enemy.target).toBe(f.target.id);
  });

  test(`${aggroRange}m override moves the keep edge with it, and damage restarts the 10s clock outside it`, () => {
    const f = fixture(def);
    f.step(0);
    f.target.position = add(OPEN, [aggroRange + ENEMY_AGGRO.keep * ENEMY_AGGRO.space, 0, 0]);
    f.step(3 * DISENGAGE_MS);
    expect(f.enemy.target).toBe(f.target.id);
    f.target.position = add(OPEN, [aggroRange + ENEMY_AGGRO.keep * ENEMY_AGGRO.space + 0.01, 0, 0]);
    f.step(0);
    f.step(DISENGAGE_MS - 1);
    expect(f.enemy.target).toBe(f.target.id);
    f.enemies.damage(f.enemy, 0, f.target.id);
    f.step(DISENGAGE_MS - 1);
    expect(f.enemy.target).toBe(f.target.id);
    f.step(1);
    expect(f.enemy.target).toBeNull();
    expect(f.enemy.returning).toBe(true);
  });
  test(`${aggroRange}m override scales the inclusive home leash while retaining the hostile hold`, () => {
    const f = fixture(def);
    f.step(0);
    f.enemy.position = add(OPEN, [leash, 0, 0]);
    f.target.position = add(f.enemy.position, [100, 0, 0]);
    f.step(0);
    f.step(HOLD_MS);
    expect(f.enemy.target).toBe(f.target.id);
    f.enemies.damage(f.enemy, 0, f.target.id);
    f.enemy.position = add(OPEN, [leash + 0.01, 0, 0]);
    f.step(0);
    f.step(HOLD_MS - 1);
    expect(f.enemy.target).toBe(f.target.id);
    f.step(1);
    expect(f.enemy.target).toBeNull();
    expect(f.enemy.returning).toBe(true);
  });
}

test("leash uses enemy-to-home distance, retaining exactly five notices and dropping immediately beyond without a hold", () => {
  const f = fixture();
  f.step(0);
  f.enemy.position = add(OPEN, [LEASH, 0, 0]);
  f.target.position = add(f.enemy.position, [100, 0, 0]);
  f.step(10_000);
  expect(f.enemy.target).toBe(f.target.id);
  f.enemy.position = add(OPEN, [LEASH + 0.01, 0, 0]);
  f.step(0);
  expect(f.enemy.target).toBeNull();
  expect(f.enemy.returning).toBe(true);
});

test("leaving notice releases the target exactly disengageSeconds after the last damage, then it heals on the way home and clears every tap", () => {
  const f = fixture();
  f.step(0);
  f.enemies.damage(f.enemy, 1, f.target.id, "ada");
  f.target.position = add(OPEN, [KEEP + 1, 0, 0]);
  f.step(0);
  f.step(DISENGAGE_MS - 1);
  expect(f.enemy.target).toBe(f.target.id);
  expect(f.enemy.defense.shields).toBe(f.enemy.def.defense.shields - 1);
  expect(f.enemies.damage(f.enemy, 0, null, "bo").damage).toBe(0);
  expect(f.enemy.tapper).toBe("ada");
  expect([...f.enemy.attackers]).toEqual(["ada", "bo"]);
  f.step(1);
  expect(f.enemy.target).toBeNull();
  expect(f.enemy.returning).toBe(true);
  // It begins to mend there, not whole at once: the climb is the way home.
  expect(f.enemy.defense.shields).toBe(f.enemy.def.defense.shields - 1);
  expect(f.enemy.mend).toBeGreaterThan(0);
  for (let t = 0; t < 600_000 && f.enemy.mend > 0; t += 100) f.step(100, 0.1);
  expect(f.enemy.defense.shields).toBe(f.enemy.def.defense.shields);
  expect(f.enemy.entity.defense!.shields).toBe(1);
  expect(f.enemy.tapper).toBeNull();
  expect(f.enemy.attackers.size).toBe(0);
});

test("the leash waits for the refreshed hostile hold, including zero-damage hits, then heals on the way home and clears every tap", () => {
  const f = fixture();
  f.step(0);
  f.enemies.damage(f.enemy, 1, f.target.id, "ada");
  f.enemy.position = add(OPEN, [LEASH + 1, 0, 0]);
  f.target.position = add(f.enemy.position, [100, 0, 0]);
  f.step(0);
  f.step(HOLD_MS - 1);
  expect(f.enemy.target).toBe(f.target.id);
  expect(f.enemy.defense.shields).toBe(f.enemy.def.defense.shields - 1);
  expect(f.enemies.damage(f.enemy, 0, null, "bo").damage).toBe(0);
  f.step(HOLD_MS - 1);
  expect(f.enemy.target).toBe(f.target.id);
  expect(f.enemy.tapper).toBe("ada");
  expect([...f.enemy.attackers]).toEqual(["ada", "bo"]);
  f.step(1);
  expect(f.enemy.target).toBeNull();
  expect(f.enemy.returning).toBe(true);
  expect(f.enemy.defense.shields).toBe(f.enemy.def.defense.shields - 1);
  expect(f.enemy.mend).toBeGreaterThan(0);
  for (let t = 0; t < 600_000 && f.enemy.mend > 0; t += 100) f.step(100, 0.1);
  expect(f.enemy.defense.shields).toBe(f.enemy.def.defense.shields);
  expect(f.enemy.tapper).toBeNull();
  expect(f.enemy.attackers.size).toBe(0);
});

test("standing within notice again restarts the out-of-notice clock", () => {
  const f = fixture();
  f.step(0);
  f.target.position = add(OPEN, [KEEP + 1, 0, 0]);
  f.step(0);
  f.step(DISENGAGE_MS - 1);
  f.target.position = add(OPEN, [KEEP, 0, 0]);
  f.step(1);
  expect(f.enemy.target).toBe(f.target.id);
  f.target.position = add(OPEN, [KEEP + 1, 0, 0]);
  f.step(0);
  f.step(DISENGAGE_MS - 1);
  expect(f.enemy.target).toBe(f.target.id);
  f.step(1);
  expect(f.enemy.target).toBeNull();
});

test("a ship that only shot the enemy joins its fight and is let go on the same clock", () => {
  const f = fixture();
  const other = ship("other", add(OPEN, [KEEP + 1, 0, 0]));
  f.ships.push(other);
  f.step(0);
  f.enemies.damage(f.enemy, 0, other.id);
  expect(f.enemy.target).toBe(f.target.id);
  expect([...f.enemy.fight.keys()].sort()).toEqual(["other", "ship"]);
  f.step(DISENGAGE_MS - 1);
  expect(f.enemy.fight.has(other.id)).toBe(true);
  f.step(1);
  expect(f.enemy.fight.has(other.id)).toBe(false);
  expect(f.enemy.target).toBe(f.target.id);
});

test("the target leaving the fight passes it to the ship fought most recently", () => {
  const f = fixture();
  const other = ship("other", add(OPEN, [KEEP + 1, 0, 0]));
  f.ships.push(other);
  f.step(0);
  f.enemies.damage(f.enemy, 0, other.id);
  f.target.position = add(OPEN, [KEEP + 1, 0, 0]);
  f.step(DISENGAGE_MS - 1);
  f.enemies.damage(f.enemy, 0, other.id);
  f.step(1);
  expect(f.enemy.target).toBe(other.id);
  expect(f.enemy.returning).toBe(false);
});

for (const replacement of ["same ship", "different ship"] as const) {
  test(`reacquiring ${replacement} starts a fresh out-of-notice clock`, () => {
    const f = fixture();
    f.step(0);
    f.target.position = add(OPEN, [KEEP + 1, 0, 0]);
    f.step(0);
    f.step(DISENGAGE_MS - 1);
    let next = f.target;
    if (replacement === "same ship") f.enemies.forget(f.target.id);
    else {
      f.target.targetable = false;
      next = ship("replacement", OPEN);
      f.ships.push(next);
    }
    next.position = add(OPEN, [100, 0, 0]);
    f.step(1);
    // Losing its target sends it home first; at home it takes the replacement.
    f.step(0);
    expect(f.enemy.target).toBe(next.id);
    next.position = add(OPEN, [KEEP + 1, 0, 0]);
    f.step(0);
    f.step(DISENGAGE_MS - 1);
    expect(f.enemy.target).toBe(next.id);
    f.step(1);
    expect(f.enemy.target).toBeNull();
  });
}

for (const loss of ["ineligible", "missing", "destroyed"] as const) {
  test(`a recent hostile action cannot preserve a ${loss} target`, () => {
    const f = fixture();
    f.enemies.damage(f.enemy, 0, f.target.id);
    f.step(0);
    if (loss === "ineligible") f.target.targetable = false;
    else if (loss === "missing") f.ships.length = 0;
    else {
      f.enemies.forget(f.target.id);
      f.target.targetable = false;
    }
    f.step(1);
    expect(f.enemy.target).toBeNull();
    expect(f.enemy.fight.size).toBe(0);
  });
}

test("giving up a fight flies home, ignoring nearby targets until the existing return completes", () => {
  const f = fixture();
  f.step(0);
  f.enemy.position = add(OPEN, [1000, 0, 0]);
  f.target.position = add(f.enemy.position, [KEEP + 1, 0, 0]);
  const nearby = ship("bystander", add(f.enemy.position, [100, 0, 0]));
  f.ships.push(nearby);
  f.step(DISENGAGE_MS);
  expect(f.enemy.returning).toBe(true);
  f.step(500, 0.5);
  expect(f.enemy.position[0]).toBeLessThan(1000);
  expect(f.enemy.target).toBeNull();
  expect(f.enemy.returning).toBe(true);
  f.enemy.position = add(OPEN, [50, 0, 0]);
  nearby.position = add(OPEN, [100, 0, 0]);
  f.step(1);
  expect(f.enemy.returning).toBe(false);
  expect(f.enemy.target).toBe(nearby.id);
});

test("neutral enemies outside Earth retaliate, let go on the disengage clock and do not proactively reacquire after giving up", () => {
  const home = OPEN;
  const f = fixture(CONTENT.spaceEnemies.SCOUT_DRONE!, home);
  f.step(0);
  expect(f.enemy.target).toBeNull();
  f.enemies.damage(f.enemy, 0, f.target.id, "ada");
  expect(f.enemy.target).toBe(f.target.id);
  f.target.position = add(home, [KEEP + 1, 0, 0]);
  f.step(0);
  f.step(DISENGAGE_MS - 1);
  expect(f.enemy.target).toBe(f.target.id);
  f.step(1);
  expect(f.enemy.target).toBeNull();
  expect(f.enemy.returning).toBe(true);
  f.target.position = add(home, [100, 0, 0]);
  f.step(1);
  expect(f.enemy.returning).toBe(false);
  expect(f.enemy.target).toBeNull();
  f.enemies.damage(f.enemy, 0, f.target.id);
  expect(f.enemy.target).toBe(f.target.id);
});

/** A neutral drone too tough to kill here, fought by `ships` beside the fixture's own. */
function threatFixture() {
  const drone = CONTENT.spaceEnemies.SCOUT_DRONE!;
  const f = fixture({ ...drone, disposition: "NEUTRAL", defense: { shields: 1e6 } });
  const other = ship("other", add(OPEN, [0, 100, 0]));
  f.ships.push(other);
  return { ...f, other };
}

test("a space enemy turns on the most threat as on the ground, a rival needing more than the switch margin over its target", () => {
  const f = threatFixture();
  f.enemies.damage(f.enemy, 100, f.target.id);
  f.step(0);
  expect(f.enemy.target).toBe(f.target.id);
  f.enemies.damage(f.enemy, 100 * COMBAT.threatSwitch, f.other.id);
  f.step(0);
  expect(f.enemy.target).toBe(f.target.id);
  f.enemies.damage(f.enemy, 1, f.other.id);
  f.step(0);
  expect(f.enemy.target).toBe(f.other.id);
});

test("restoring the Shields of a ship it fights draws healing threat on the healer, split among the enemies fighting it", () => {
  const f = threatFixture();
  const second = f.enemies.add({ ...CONTENT.spaceEnemies.SCOUT_DRONE!, disposition: "NEUTRAL", defense: { shields: 1e6 } }, OPEN, [0, 0, 0, 1], null, null);
  f.enemies.damage(f.enemy, 100, f.target.id);
  f.enemies.damage(second, 100, f.target.id);
  // Each of the two takes half the healing threat: just the target's threat times the switch margin, not more.
  const points = 2 * 100 * COMBAT.threatSwitch / COMBAT.healingThreat;
  f.enemies.helped(f.other.id, f.target.id, points);
  f.step(0);
  expect([f.enemy.target, second.target]).toEqual([f.target.id, f.target.id]);
  f.enemies.helped(f.other.id, f.target.id, 4);
  f.step(0);
  expect([f.enemy.target, second.target]).toEqual([f.other.id, f.other.id]);
  expect(f.enemy.tapper).toBe(null);
});

test("a Taunt pins the enemy on the taunter, its threat raised above everyone's, until the taunt runs out", () => {
  const f = threatFixture();
  f.enemies.damage(f.enemy, 1000, f.target.id);
  f.step(0);
  f.enemies.taunt(f.enemy, f.other.id, 6, COMBAT.tauntMargin);
  f.step(0);
  expect(f.enemy.target).toBe(f.other.id);
  expect(f.enemy.threat.get(f.other.id)!).toBeGreaterThan(f.enemy.threat.get(f.target.id)!);
  f.enemies.damage(f.enemy, 100_000, f.target.id);
  f.step(5999);
  expect(f.enemy.target).toBe(f.other.id);
  f.step(1);
  expect(f.enemy.target).toBe(f.target.id);
});

test("a Flare cuts the flarer's threat on every enemy fighting it, and the enemy turns back to its rival", () => {
  const f = threatFixture();
  f.enemies.damage(f.enemy, 100, f.target.id);
  f.enemies.damage(f.enemy, 140, f.other.id);
  f.step(0);
  expect(f.enemy.target).toBe(f.other.id);
  f.enemies.flare(f.other.id, 0.5);
  f.step(0);
  expect(f.enemy.threat.get(f.other.id)).toBe(70);
  expect(f.enemy.target).toBe(f.target.id);
});

test("an EMP cancels a special in its windup and locks specials out; a boss's only where it is marked interruptible", () => {
  const winding = (f: ReturnType<typeof fixture>, index: number) => {
    const signature = f.enemy.def.signatures[index]!;
    f.enemy.attack = { kind: signature.kind, targetId: f.target.id, volumes: [{ shape: "SPHERE", center: [0, 0, 0], radius: 1, resolvesAt: 2000 }], startedAt: 0, resolvesAt: 2000, endsAt: 2500 };
    f.enemy.casting = signature;
    f.enemy.discharged = 0;
  };
  const drone = fixture();
  winding(drone, 0);
  drone.enemies.interrupt(drone.enemy, 6);
  expect(drone.enemy.attack).toBeNull();
  expect(drone.enemy.lockedUntil).toBe(6000);
  // A new target restarts its first special's clock, never the lockout.
  drone.enemies.forget(drone.target.id);
  drone.enemies.taunt(drone.enemy, "other", 6, COMBAT.tauntMargin);
  expect(drone.enemy.lockedUntil).toBe(6000);

  const colossus = CONTENT.spaceEnemies.COLOSSUS!, marked = colossus.signatures.findIndex(s => s.interruptible);
  const unmarked = colossus.signatures.findIndex(s => !s.interruptible);
  const boss = fixture({ ...colossus, disposition: "HOSTILE" });
  winding(boss, unmarked);
  boss.enemies.interrupt(boss.enemy, 6);
  expect(boss.enemy.attack).not.toBeNull();
  expect(boss.enemy.lockedUntil).toBe(-Infinity);
  winding(boss, marked);
  boss.enemies.interrupt(boss.enemy, 6);
  expect(boss.enemy.attack).toBeNull();
});

test("a Taunt waits out the special the enemy is casting, then pins it on the taunter", () => {
  const f = threatFixture();
  f.enemies.damage(f.enemy, 1000, f.target.id);
  f.step(0);
  const signature = f.enemy.def.signatures[0]!;
  f.enemy.attack = { kind: signature.kind, targetId: f.target.id, volumes: [{ shape: "SPHERE", center: [0, 0, 0], radius: 1, resolvesAt: 60_000 }], startedAt: 0, resolvesAt: 60_000, endsAt: 60_500 };
  f.enemy.casting = signature;
  f.enemies.taunt(f.enemy, f.other.id, 6, COMBAT.tauntMargin);
  f.step(0);
  expect(f.enemy.target).toBe(f.target.id);
  expect(f.enemy.casting).toBe(signature);
  f.enemy.attack = null;
  f.enemy.casting = null;
  f.step(0);
  expect(f.enemy.target).toBe(f.other.id);
});

test("an Ion Snare slows an enemy to its kept share of its speed; an Electronics Jammer holds it still whatever hits it", () => {
  const f = fixture();
  for (let i = 0; i < 30; i++) f.step(100, 0.1);
  f.enemies.snare(f.enemy, 0.5, 6);
  for (let i = 0; i < 40; i++) f.step(100, 0.1);
  expect(Math.hypot(...f.enemy.velocity)).toBeLessThanOrEqual(f.enemy.def.speed * 0.5 + 1e-6);
  f.enemy.defense.shields = 1e6;
  f.enemies.jam(f.enemy, 4);
  const held: Vec3 = [...f.enemy.position];
  for (let i = 0; i < 39; i++) {
    f.enemies.damage(f.enemy, 1, f.target.id);
    f.step(100, 0.1);
  }
  expect(f.enemy.position).toEqual(held);
  expect(Math.hypot(...f.enemy.velocity)).toBe(0);
  for (let i = 0; i < 3; i++) f.step(100, 0.1);
  expect(f.enemy.position).not.toEqual(held);
  // Casters' Module tiers differ, so a shorter jam or snare never cuts a longer one short.
  f.enemies.jam(f.enemy, 7);
  const jammed = f.enemy.jammedUntil;
  f.enemies.jam(f.enemy, 4);
  expect(f.enemy.jammedUntil).toBe(jammed);
  f.enemies.snare(f.enemy, 0.5, 10);
  const snared = f.enemy.snared!.until;
  f.enemies.snare(f.enemy, 0.5, 6);
  expect(f.enemy.snared!.until).toBe(snared);
});
