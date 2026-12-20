// A space fight flown for real: a space enemy's attack-run controller (server/system/enemies.ts) on the server's tick
// against a captain's ship on the shared flight model (shared/flight.ts), flown by a pilot who keeps their nose on it
// and lets the guns and volley fire under the ships' own rules. The combat and economy reports read it.
import { Enemies } from "../../src/server/system/enemies";
import { CONTENT, MISSILE_VOLLEY, SHIP_STOCK, STARTER_HULL, type ShipUpgrade, type SpaceEnemy } from "../../src/shared/content";
import { hullReach } from "../../src/shared/enemy-hull";
import {
  add, axisAngle, dot, EMPTY_WORLD, flightStats, forwardOf, length, lookRotation, normalize, restingState, rotate, steerToward,
  stepFlight, sub, type FlightState, type Vec3,
} from "../../src/shared/flight";
import { gunsBlock, GUNNERY, volleyBlock } from "../../src/shared/gunnery";
import { TICK_MS } from "../../src/shared/protocol/entities";
import { armoredHit, shipAbility, shipDefense, shipGuns } from "../../src/shared/ship-stats";
import { SOL } from "../../src/shared/space";

/**
 * How the captain flies the fight, never dodging a warning: PURSUE flies at top speed with the nose on the enemy,
 * easing off to TURNING_THROTTLE while it lies well off the nose (to turn tighter) and to hold about PURSUE_GAP metres
 * behind one it is on the tail of (a captain flying sensibly); HOLD stops and turns the nose onto it (a captain who
 * stops to shoot).
 */
export const PILOTS = ["PURSUE", "HOLD"] as const;
export type Pilot = typeof PILOTS[number];
const PURSUE_GAP = 250;
/** The throttle the chaser eases to while the enemy lies more than about 45° off its nose. */
const TURNING_THROTTLE = 0.35;
/** The fight opens with the enemy this far off, at each of these bearings from the captain's nose (deg), coming at it. */
const OPENING_RANGE = 700, OPENINGS = [0, 90, 180, 270] as const;
/** A fight not over by then is reported unfinished. */
const LIMIT_SECONDS = 240;
/** Threats this close together (ms) are one firing window. */
const WINDOW_MS = 1500;
const ORIGIN: Vec3 = [0, 80_000, 0];

export interface SpaceFight {
  /** Seconds to the kill; whether it died before LIMIT_SECONDS. */
  seconds: number; killed: boolean;
  /** Seconds the captain had the enemy in its guns' cone and reach. */
  firingSeconds: number;
  /** Enemy bolts that landed and the Shields they took (through ARMOR); specials that landed and theirs; specials started. */
  bolts: number; boltDamage: number; specials: number; specialDamage: number; casts: number;
  /** Firing windows (bolts, and each special volume's discharge, under WINDOW_MS apart) and the quiet seconds between them, the last window to the kill counted. */
  windows: number; meanQuiet: number; longestQuiet: number;
}

/** One fight of a ship with `fit`, owned at `ownerLevel`, against `enemy`, opened from `bearing` degrees off its nose. */
export function spaceFight(enemy: SpaceEnemy, fit: readonly ShipUpgrade[], pilot: Pilot, bearing: number, ownerLevel = enemy.level): SpaceFight {
  const hull = CONTENT.ships[STARTER_HULL]!, stats = flightStats(hull, fit);
  // The shared attacks: the guns, and Missile Volley once the fit has a MISSILES tier (hull abilities deal no damage).
  const guns = shipGuns(ownerLevel, fit), defense = shipDefense(ownerLevel, fit);
  const volley = fit.some(upgrade => upgrade.kind === "MISSILES") ? shipAbility(MISSILE_VOLLEY, ownerLevel, fit) : null;
  let now = 1000;
  const enemies = new Enemies({ now: () => now, spawn() {}, despawn() {}, publish() {}, party: id => [id] }, SOL, EMPTY_WORLD, [], () => 0.5);
  const from = add(ORIGIN, rotate(axisAngle([0, 1, 0], bearing * Math.PI / 180), [0, 0, OPENING_RANGE]));
  const body = enemies.add(enemy, from, lookRotation(sub(ORIGIN, from)), null, "ship");
  let state: FlightState = restingState([...ORIGIN], [0, 0, 0, 1]);
  if (pilot === "PURSUE") {
    state.throttle = 1;
    state.velocity = [0, 0, stats.maxSpeed];
  }
  const pending: { at: number; damage: number }[] = [];
  const threats: number[] = [];
  const result: SpaceFight = { seconds: 0, killed: false, firingSeconds: 0, bolts: 0, boltDamage: 0, specials: 0, specialDamage: 0, casts: 0, windows: 0, meanQuiet: 0, longestQuiet: 0 };
  let nextGun = now, nextVolley = now, cast = body.attack;
  const specialDamage = new Set(enemy.signatures.map(signature => signature.damage));
  for (; now < 1000 + LIMIT_SECONDS * 1000 && body.defense.shields > 0;) {
    const to = sub(body.position, state.position), d = length(to), toward = normalize(to);
    let input = { ...steerToward(state, toward), roll: 0, throttleUp: pilot === "PURSUE", throttleDown: pilot === "HOLD" };
    if (pilot === "PURSUE") {
      const gap = PURSUE_GAP * stats.maxSpeed / SHIP_STOCK.flight.maxSpeed;
      const facing = dot(forwardOf(state.orientation), toward), behind = facing > 0.5 && d < 2 * gap;
      state.throttle = behind ? Math.max(0.3, Math.min(1, (dot(body.velocity, toward) + (d - gap) * 0.8) / stats.maxSpeed))
        : facing < 0.7 ? TURNING_THROTTLE : 1;
      input = { ...input, throttleUp: false };
    }
    const before = state.position;
    state = stepFlight(state, input, stats, TICK_MS / 1000).state;
    now += TICK_MS;
    const tick = enemies.tick(TICK_MS / 1000, [{ id: "ship", from: before, position: state.position, velocity: state.velocity, radius: hull.radius,
      state, stats, level: ownerLevel, targetable: true }], []);
    threats.push(...tick.fired.map(() => now));
    if (body.attack && body.attack !== cast) {
      result.casts++;
      for (const volume of body.attack.volumes) threats.push(volume.resolvesAt);
    }
    cast = body.attack;
    for (const hit of tick.hits) {
      const taken = armoredHit(hit.damage, defense);
      if (specialDamage.has(hit.damage)) { result.specials++; result.specialDamage += taken; }
      else { result.bolts++; result.boltDamage += taken; }
    }
    // The captain's guns and volley, under the ships' rules: each hit lands when its bolt or missiles would arrive.
    const nose = forwardOf(state.orientation), radius = hullReach(enemy.hull, body.position, body.orientation, state.position);
    if (!gunsBlock(state.position, nose, body.position, radius, guns.range, GUNNERY.cone, EMPTY_WORLD, () => false)) {
      result.firingSeconds += TICK_MS / 1000;
      for (; nextGun <= now; nextGun += guns.interval * 1000) pending.push({ at: now + d / guns.speed * 1000, damage: guns.damage });
    } else nextGun = Math.max(nextGun, now);
    if (volley?.kind === "VOLLEY" && now >= nextVolley && !volleyBlock(state.position, body.position, radius, volley.range, EMPTY_WORLD, () => false)) {
      for (let missile = 0; missile < volley.missiles; missile++) pending.push({ at: now + d / volley.speed * 1000 + missile * 120, damage: volley.damage });
      nextVolley = now + volley.cooldown * 1000;
    }
    for (let i = pending.length - 1; i >= 0; i--) if (pending[i]!.at <= now) {
      enemies.damage(body, pending[i]!.damage, "ship", "captain");
      pending.splice(i, 1);
    }
  }
  result.seconds = (now - 1000) / 1000;
  result.killed = body.defense.shields <= 0;
  threats.sort((a, b) => a - b);
  const quiet: number[] = [];
  for (let i = 0; i < threats.length; i++) if (i === 0 || threats[i]! - threats[i - 1]! > WINDOW_MS) {
    result.windows++;
    if (i > 0) quiet.push((threats[i]! - threats[i - 1]!) / 1000);
  }
  quiet.push(Math.max(0, now - (threats.at(-1) ?? 1000)) / 1000);
  result.meanQuiet = quiet.reduce((total, gap) => total + gap, 0) / quiet.length;
  result.longestQuiet = Math.max(...quiet);
  return result;
}

const cache = new Map<string, SpaceFight>();
/** `spaceFight` averaged over the openings (each opening's quiet spells pooled by their mean and longest), cached. */
export function spaceFights(enemy: SpaceEnemy, fit: readonly ShipUpgrade[], pilot: Pilot, ownerLevel = enemy.level): SpaceFight {
  const key = `${enemy.id}:${JSON.stringify(enemy)}:${fit.map(upgrade => upgrade.id).join("+")}:${pilot}:${ownerLevel}`, known = cache.get(key);
  if (known) return known;
  const runs = OPENINGS.map(bearing => spaceFight(enemy, fit, pilot, bearing, ownerLevel));
  const mean = (value: (run: SpaceFight) => number) => runs.reduce((total, run) => total + value(run), 0) / runs.length;
  const fight: SpaceFight = {
    seconds: mean(run => run.seconds), killed: runs.every(run => run.killed), firingSeconds: mean(run => run.firingSeconds),
    bolts: mean(run => run.bolts), boltDamage: mean(run => run.boltDamage), specials: mean(run => run.specials),
    specialDamage: mean(run => run.specialDamage), casts: mean(run => run.casts), windows: mean(run => run.windows),
    meanQuiet: mean(run => run.meanQuiet), longestQuiet: Math.max(...runs.map(run => run.longestQuiet)),
  };
  cache.set(key, fight);
  return fight;
}
