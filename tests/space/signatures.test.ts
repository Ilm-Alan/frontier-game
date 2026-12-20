import { expect, test } from "bun:test";
import { Enemies } from "../../src/server/system/enemies";
import { CONTENT, type SpaceEnemy, type SpaceSignature } from "../../src/shared/content";
import { ENEMY_AGGRO } from "../../src/shared/enemy-aggro";
import {
  add, axisAngle, distance, EMPTY_WORLD, flightStats, lookRotation, normalize, restingState, rotate, scale, steerToward, stepFlight, sub,
  type FlightWorld, type Vec3,
} from "../../src/shared/flight";
import type { SpaceVolume } from "../../src/shared/protocol/space";
import { telegraphWaitMs, TELEGRAPH_RHYTHM } from "../../src/shared/rules";
import { SOL } from "../../src/shared/space";
import { heldCourse, REACTION_SECONDS, signatureAim, signatureVolumes, spaceAttackContains, straightCourse } from "../../src/shared/space-attacks";
import { expectedUpgrades } from "../../content/upgrades";
import { SHIP_MODELS } from "../../content/ships";
import { fightShip } from "./fight-ship";

const ORIGIN: Vec3 = [0, 80000, 0], AHEAD = 200, SHIP_RADIUS = 3;
const ENEMIES = Object.values(CONTENT.spaceEnemies);
/** Every special in the game, with the enemy that casts it. */
const SPECIALS = ENEMIES.flatMap(enemy => enemy.signatures.map(signature => ({ enemy, signature })));
const named = (kind: SpaceSignature["kind"]) => SPECIALS.find(({ signature }) => signature.kind === kind && signature.below === undefined)!;

/** An enemy casting `signature` (and nothing else; its guns held, unless `autos`) at a ship held AHEAD m off its nose; `first` ms on, it casts. */
function fixture(enemy: SpaceEnemy, signature: SpaceSignature, world: FlightWorld = EMPTY_WORLD, autos = false) {
  let now = 1000;
  const def = { ...enemy, signatures: [{ ...signature, below: undefined }], guns: autos ? enemy.guns : { ...enemy.guns, damage: 0, range: 1 } };
  const enemies = new Enemies({ now: () => now, spawn() {}, despawn() {}, publish() {}, party: id => [id] }, SOL, world, [], () => 0.5);
  const body = enemies.add(def, [...ORIGIN], [0, 0, 0, 1], null, "ship");
  const ship = fightShip("ship", add(ORIGIN, [0, 0, AHEAD]), SHIP_RADIUS);
  const step = (ms: number) => {
    now += ms;
    return enemies.tick(0, [ship], []).hits.filter(hit => hit.damage > 0);
  };
  return { enemies, enemy: body, ship, step, now: () => now, first: telegraphWaitMs(enemy.level, TELEGRAPH_RHYTHM.opener) };
}
/** A point inside `volume`: a sphere's centre, a corridor's middle. */
const inside = (volume: SpaceVolume): Vec3 => volume.shape === "SPHERE" ? [...volume.center] : scale(add(volume.from, volume.to), 0.5);

for (const { enemy, signature } of SPECIALS) {
  test(`${enemy.id}'s ${signature.name} warns fixed volumes, discharging in turn on whoever is in one, once a cast`, () => {
    const f = fixture(enemy, signature);
    f.step(f.first);
    const attack = f.enemy.attack!;
    expect(attack.kind).toBe(signature.kind);
    expect(attack.volumes).toHaveLength(signature.count ?? 1);
    attack.volumes.forEach((volume, k) => expect(volume.resolvesAt - attack.startedAt).toBeCloseTo((signature.windup + k * (signature.stagger ?? 0)) * 1000, 6));
    expect(attack.resolvesAt).toBe(attack.volumes.at(-1)!.resolvesAt);
    // Inside the last volume as it discharges, after sitting out the rest: hit then, and only then.
    const last = attack.volumes.at(-1)!;
    f.ship.position = add(ORIGIN, [0, 5000, 0]);
    expect(f.step(last.resolvesAt - f.now() - 1)).toEqual([]);
    f.ship.position = inside(last);
    const hits = f.step(1);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ shipId: f.ship.id, enemyId: f.enemy.id, damage: signature.damage });
    expect(f.step(attack.endsAt - f.now() + 1)).toEqual([]);
    expect(f.enemy.entity.spaceEnemy!.attack).toBeNull();
  });

  test(`${enemy.id}'s ${signature.name} catches a ship in its first volume once, however many it then flies through`, () => {
    const f = fixture(enemy, signature);
    f.step(f.first);
    const attack = f.enemy.attack!;
    let hits = 0;
    for (const volume of attack.volumes) {
      f.ship.position = inside(volume);
      hits += f.step(volume.resolvesAt - f.now()).length;
    }
    expect(hits).toBe(1);
  });

  test(`${enemy.id}'s ${signature.name} misses a ship outside every volume as each discharges`, () => {
    const f = fixture(enemy, signature);
    f.step(f.first);
    const attack = f.enemy.attack!;
    for (const volume of attack.volumes) {
      const edge = volume.shape === "SPHERE" ? volume.center : volume.from;
      // Just beyond the judged edge, square to the corridor or straight off the sphere's centre.
      const off = volume.shape === "SPHERE" ? [0, 1, 0] : normalize([0, 1, 0]);
      f.ship.position = add(volume.shape === "SPHERE" ? edge : inside(volume), scale(off, volume.radius + SHIP_RADIUS + 0.01));
      if (attack.volumes.some(other => spaceAttackContains(other, f.ship.position, SHIP_RADIUS))) continue;
      expect(f.step(volume.resolvesAt - f.now())).toEqual([]);
    }
  });
}

for (const kind of ["LANCE", "BLAST", "PULSE"] as const) {
  test(`a ${kind} respects cover present at its discharge, not just when the warning starts`, () => {
    let blocked = false;
    const center = kind === "BLAST" ? add(ORIGIN, [15, 0, AHEAD]) : add(ORIGIN, [0, 0, AHEAD / 2]);
    const world: FlightWorld = { colliders(_at, _reach, visit) {
      if (blocked) visit({ kind: "SPHERE", center, radius: kind === "BLAST" ? 5 : 30 });
    }, objects() {} };
    const { enemy, signature } = named(kind);
    const f = fixture(enemy, signature, world);
    f.step(f.first);
    const attack = f.enemy.attack!;
    if (kind === "BLAST") f.ship.position = add(f.ship.position, [30, 0, 0]);
    expect(spaceAttackContains(attack.volumes[0]!, f.ship.position, f.ship.radius)).toBe(true);
    blocked = true;
    expect(f.step(attack.resolvesAt - f.now())).toEqual([]);
  });
}

test("warned volumes include ship radius and all three dimensions, with finite corridor ends", () => {
  const corridor: SpaceVolume = { shape: "CORRIDOR", from: [0, 0, 0], to: [0, 0, 100], radius: 10, resolvesAt: 2000 };
  expect(spaceAttackContains(corridor, [0, 13, 50], 3)).toBe(true);
  expect(spaceAttackContains(corridor, [0, 13.01, 50], 3)).toBe(false);
  expect(spaceAttackContains(corridor, [0, 0, 113], 3)).toBe(true);
  expect(spaceAttackContains(corridor, [0, 0, 113.01], 3)).toBe(false);
  expect(spaceAttackContains(corridor, [0, 0, -13.01], 3)).toBe(false);
  const sphere: SpaceVolume = { shape: "SPHERE", center: [0, 0, 100], radius: 10, resolvesAt: 2000 };
  expect(spaceAttackContains(sphere, [0, 13, 100], 3)).toBe(true);
  expect(spaceAttackContains(sphere, [0, 13.01, 100], 3)).toBe(false);
  expect(spaceAttackContains(sphere, [10, 10, 100], 3)).toBe(false);
});

test("a special is aimed where its target's course has it as it goes off, flying straight or turning", () => {
  const stats = flightStats(SHIP_MODELS[0]!, []), nose: Vec3 = [1, 0, 0];
  for (const { signature } of SPECIALS.filter(({ signature }) => signature.kind !== "PULSE")) {
    const turning = restingState([0, 0, 600], lookRotation(nose, [0, 1, 0]));
    turning.velocity = scale(nose, stats.maxSpeed);
    turning.throttle = 1;
    turning.spin = [0, stats.yawRate, 0];
    for (const [flight, course] of [["straight", straightCourse([0, 0, 600], scale(nose, stats.maxSpeed))], ["turning", heldCourse(turning, stats, EMPTY_WORLD)]] as const) {
      const volumes = signatureVolumes(signature, [0, 0, 0], [0, 0, 1], course, 0);
      // The volume meant for it (a sweep's middle corridor, else the first) holds it as that volume goes off.
      const meant = volumes[signature.kind === "SWEEP" ? (volumes.length - 1) >> 1 : 0]!;
      expect(spaceAttackContains(meant, course(meant.resolvesAt / 1000), 0), `${signature.name} ${flight}`).toBe(true);
      if (signature.kind !== "SWEEP" && flight === "straight") expect(spaceAttackContains(volumes[0]!, [0, 0, 600], 0), `${signature.name}: where it was`).toBe(false);
      for (let k = 1; k < volumes.length; k++) {
        const [before, after] = [volumes[k - 1]!, volumes[k]!];
        expect(after.resolvesAt).toBeGreaterThan(before.resolvesAt);
        // A barrage's spheres stand apart along the flight, so a pilot can see each.
        if (before.shape === "SPHERE" && after.shape === "SPHERE") expect(distance(after.center, before.center)).toBeGreaterThan(2 * signature.radius);
      }
    }
  }
});

test("a turning ship's course curves with its turn, and a straight one's runs on", () => {
  const stats = flightStats(SHIP_MODELS[0]!, []), state = restingState([0, 0, 0], [0, 0, 0, 1]);
  state.velocity = [0, 0, stats.maxSpeed];
  state.throttle = 1;
  expect(distance(heldCourse(state, stats, EMPTY_WORLD)(2), [0, 0, 2 * stats.maxSpeed])).toBeLessThan(1);
  state.spin = [0, stats.yawRate, 0];
  const turning = heldCourse(state, stats, EMPTY_WORLD), radius = stats.maxSpeed / stats.yawRate;
  // A quarter turn on, it is about a turn's radius off to the side and no further on: well off the straight line.
  const at = turning(Math.PI / 2 / stats.yawRate);
  expect(Math.abs(at[0])).toBeGreaterThan(radius * 0.8);
  expect(at[2]).toBeLessThan(radius * 1.2);
});

test("a captain chasing the caster, keeping it on the nose, is aimed at where the chase takes them as the enemy flies its pass", () => {
  for (const id of ["SCOUT_DRONE", "PIRATE_CUTTER", "BRIGHTLINE_SURVEYOR"]) for (const bearing of [0, 90, 180, 270]) {
    const enemy = CONTENT.spaceEnemies[id]!, stats = flightStats(SHIP_MODELS[0]!, expectedUpgrades(enemy.level));
    let now = 1000;
    const enemies = new Enemies({ now: () => now, spawn() {}, despawn() {}, publish() {}, party: i => [i] }, SOL, EMPTY_WORLD, [], () => 0.5);
    const from = add(ORIGIN, rotate(axisAngle([0, 1, 0], bearing * Math.PI / 180), [0, 0, 700]));
    const body = enemies.add({ ...enemy, guns: { ...enemy.guns, damage: 0 } }, from, lookRotation(sub(ORIGIN, from)), null, "ship");
    body.hitAt = Number.MAX_SAFE_INTEGER;
    let state = restingState(ORIGIN, [0, 0, 0, 1]);
    state.velocity = [0, 0, stats.maxSpeed];
    state.throttle = 1;
    const checked = new Set<number>();
    for (let tick = 0; tick < 600 && checked.size < 2; tick++) {
      state = stepFlight(state, { ...steerToward(state, normalize(sub(body.position, state.position))), roll: 0, throttleUp: false, throttleDown: false }, stats, 0.1).state;
      now += 100;
      enemies.tick(0.1, [{ id: "ship", from: state.position, position: state.position, velocity: state.velocity, radius: SHIP_MODELS[0]!.radius, state, stats, level: enemy.level, targetable: true }], []);
      const attack = body.attack;
      if (!attack || attack.volumes.at(-1)!.resolvesAt > now || checked.has(attack.startedAt)) continue;
      checked.add(attack.startedAt);
      expect(body.caught.has("ship"), `${id} from ${bearing}°: a cast at ${attack.startedAt}`).toBe(true);
    }
    expect(checked.size, `${id} from ${bearing}°`).toBe(2);
  }
});

test("the Colossus's specials follow its Shields: the Thunderclap alone while it is whole, then in turn with each one its Shields allow", () => {
  const colossus = CONTENT.spaceEnemies.COLOSSUS!, kinds = colossus.signatures.map(signature => signature.kind);
  expect(kinds.length).toBeGreaterThanOrEqual(3);
  const cast = (share: number, casts: number) => {
    let now = 1000;
    const def = { ...colossus, guns: { ...colossus.guns, damage: 0, range: 1 }, signatures: colossus.signatures.map(s => ({ ...s, range: 5000 })) };
    const enemies = new Enemies({ now: () => now, spawn() {}, despawn() {}, publish() {}, party: id => [id] }, SOL, EMPTY_WORLD, [], () => 0.5);
    const body = enemies.add(def, [...ORIGIN], [0, 0, 0, 1], null, "ship");
    body.defense.shields = def.defense.shields * share;
    const ship = fightShip("ship", add(ORIGIN, [0, 0, AHEAD]), 3);
    const seen: string[] = [];
    for (let t = 0; t < 200_000 && seen.length < casts; t += 100) {
      now += 100;
      enemies.tick(0, [ship], []);
      if (body.attack && body.attack.startedAt === now) seen.push(body.attack.kind);
    }
    return seen;
  };
  expect(cast(1, 3)).toEqual([kinds[0]!, kinds[0]!, kinds[0]!]);
  expect(cast(0.5, 4)).toEqual([kinds[0]!, kinds[1]!, kinds[0]!, kinds[1]!]);
  expect(cast(0.2, 3)).toEqual([kinds[0]!, kinds[1]!, kinds[2]!]);
});

/**
 * The windup rule, flown: a captain of the caster's level in the expected ship, in the place each special is aimed at
 * (held still where it is aimed, or flying on at top speed every way across it), who holds on for REACTION_SECONDS
 * and then flies out the best way at full throttle, is clear of every volume as it discharges. One who holds on is
 * caught wherever the caster would cast an aimed special (its aim within its reach), and held still in a pulse.
 */
test("a captain who reacts clears every special's volumes in time; one who holds on is caught", () => {
  const radius = Math.max(...SHIP_MODELS.map(model => model.radius)), step = 1 / 30;
  const escapes: Vec3[] = [];
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || y || z) escapes.push(normalize([x, y, z]));
  for (const { enemy, signature } of SPECIALS) {
    const stats = flightStats(SHIP_MODELS.reduce((a, b) => a.radius > b.radius ? a : b), expectedUpgrades(enemy.level));
    const caster: Vec3 = [0, 0, 0], at: Vec3 = [0, 0, signature.kind === "PULSE" ? signature.radius * 0.6 : 600];
    for (const heading of [null, [0, 0, -1], [0, 0, 1], [1, 0, 0], [0, 1, 0]] as (Vec3 | null)[]) {
      const velocity: Vec3 = heading ? scale(heading, stats.maxSpeed) : [0, 0, 0];
      const course = straightCourse(at, velocity), volumes = signatureVolumes(signature, caster, [0, 0, 1], course, 0);
      const fly = (escape: Vec3 | null) => {
        const state0 = restingState(at, heading ? lookRotation(heading, Math.abs(heading[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0]) : [0, 0, 0, 1]);
        state0.velocity = [...velocity];
        state0.throttle = heading ? 1 : 0;
        let state = state0;
        let t = 0;
        for (const volume of volumes) {
          for (; t < volume.resolvesAt / 1000; t += step) {
            const out = escape && t >= REACTION_SECONDS ? { ...steerToward(state, escape), roll: 0, throttleUp: true, throttleDown: false }
              : { pitch: 0, yaw: 0, roll: 0, throttleUp: !!heading, throttleDown: false };
            state = stepFlight(state, out, stats, step).state;
          }
          if (spaceAttackContains(volume, state.position, radius)) return false;
        }
        return true;
      };
      expect(escapes.some(escape => fly(escape)), `${enemy.id} ${signature.name}, ${heading ? `flying ${heading}` : "held still"}: no way out`).toBe(true);
      if (signature.kind === "PULSE" ? !heading : distance(caster, signatureAim(signature, course)) <= signature.range)
        expect(fly(null), `${enemy.id} ${signature.name}, ${heading ? `flying ${heading}` : "held still"}: escaped without reacting`).toBe(false);
    }
  }
});

for (const cancel of ["death", "lost eligibility", "forget", "leash"] as const) {
  test(`a warning is canceled by ${cancel} without a posthumous or orphaned hit`, () => {
    const { enemy, signature } = named("LANCE");
    const f = fixture(enemy, signature);
    if (cancel === "leash") f.enemies.damage(f.enemy, 0, f.ship.id);
    // Begin the warning after any incoming hostile-action hold has elapsed.
    f.step(cancel === "leash" ? Math.max(f.first, ENEMY_AGGRO.holdSeconds * 1000) : f.first);
    const attack = f.enemy.attack!;
    if (cancel === "death") f.enemies.kill(f.enemy);
    else if (cancel === "lost eligibility") f.ship.targetable = false;
    else if (cancel === "forget") f.enemies.forget(f.ship.id);
    else f.enemy.position = add(f.enemy.home, [0, 0, ENEMY_AGGRO.space * ENEMY_AGGRO.leashMultiplier + 1]);
    expect(f.step(attack.resolvesAt - f.now())).toEqual([]);
    expect(f.enemy.entity.spaceEnemy!.attack).toBeNull();
  });
}

test("giving up the fight cancels a special warning", () => {
  const { enemy, signature } = named("LANCE");
  const f = fixture(enemy, signature);
  f.step(f.first);
  expect(f.enemy.attack).not.toBeNull();
  f.ship.position = add(f.enemy.position, [0, 0, (f.enemy.def.aggroRange ?? ENEMY_AGGRO.space) + ENEMY_AGGRO.keep * ENEMY_AGGRO.space + 1]);
  f.step(0);
  const hits = f.step(ENEMY_AGGRO.disengageSeconds * 1000);
  expect(f.enemy.target).toBeNull();
  expect(f.enemy.returning).toBe(true);
  expect(f.enemy.entity.spaceEnemy!.attack).toBeNull();
  expect(hits).toEqual([]);
});

test("a special's windup pauses its caster's guns, which fire again from its first discharge without banking a burst", () => {
  const { enemy, signature } = named("BARRAGE");
  let now = 1000;
  const def = { ...enemy, signatures: [signature] };
  const enemies = new Enemies({ now: () => now, spawn() {}, despawn() {}, publish() {}, party: id => [id] }, SOL, EMPTY_WORLD, [], () => 0.5);
  const body = enemies.add(def, [...ORIGIN], [0, 0, 0, 1], null, "ship");
  const ship = fightShip("ship", add(ORIGIN, [0, 0, AHEAD]), 3);
  const step = (ms: number) => { now += ms; return enemies.tick(0, [ship], []).fired; };
  expect(step(0)).toHaveLength(1);
  expect(step(telegraphWaitMs(def.level, TELEGRAPH_RHYTHM.opener))).toEqual([]);
  const attack = body.attack!, first = attack.volumes[0]!.resolvesAt;
  expect(step(first - now - 1)).toEqual([]);
  expect(step(1)).toEqual([]);
  expect(step(def.guns.interval * 1000)).toHaveLength(1);
  expect(step(1)).toEqual([]);
  expect(body.attack).toBe(attack);
});

test("the windup is longer for a bigger volume and shorter for a captain expected to fly a quicker ship", () => {
  const windup = (enemy: SpaceEnemy) => enemy.signatures[0]!.windup;
  const { SCOUT_DRONE: drone, SCAVENGER_SKIFF: skiff, COLOSSUS: colossus } = CONTENT.spaceEnemies;
  expect(windup(colossus!)).toBeGreaterThan(windup(drone!));
  expect(windup(drone!)).toBeGreaterThan(windup(skiff!));
  for (const { signature } of SPECIALS) expect(signature.windup).toBeGreaterThan(REACTION_SECONDS);
});
