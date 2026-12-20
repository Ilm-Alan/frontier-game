import {
  add, axisAngle, cloneState, cross, distance, dot, forwardOf, length, lookRotation, normalize, rotate, scale, steerToward, stepFlight, sub, upOf,
  type FlightState, type FlightStats, type FlightWorld, type Quat, type Vec3,
} from "../../shared/flight";
import { CONTENT, SHIP_STOCK, type SpaceEnemy, type SpaceSignature } from "../../shared/content";
import { defenseView, FIGHT, fullDefense, placeTerritories, soak, SOL_SPAWNS, territoryClear, type Defense, type Spawn } from "../../shared/fight";
import { rollLoot, type Drop } from "../../shared/loot";
import { encodeMessage } from "../../shared/protocol/envelope";
import { TICK_MS, type Entity } from "../../shared/protocol/entities";
import { localPoseUp, type StarSystem } from "../../shared/space";
import { blocked, gunsBlock, GUNNERY } from "../../shared/gunnery";
import { SPACE_RESPAWN, spaceRespawnRate } from "../../shared/space-respawn";
import { COMBAT, respawnSeconds, telegraphWaitMs, TELEGRAPH_RHYTHM } from "../../shared/rules";
import type { SpaceAttack } from "../../shared/protocol/space";
import { heldCourse, heldInput, signatureAim, signatureVolumes, spaceAttackContains, volumeSource, type Course } from "../../shared/space-attacks";
import { ENEMY_AGGRO, notice } from "../../shared/enemy-aggro";
import { hullBound } from "../../shared/enemy-hull";
import { PATROL, SPACE_CALL } from "../../shared/patrol";

const SIGNATURE_RELEASE_MS = 350;

/** A ship out in space as the enemies see it this tick: where it was and is, its sphere, its flight, its level, and whether they may hunt it. */
export interface FightShip {
  id: string; from: Vec3; position: Vec3; velocity: Vec3; radius: number;
  /** The flight the shard has taken for it and its hull's: what a special is aimed by (`course`). */
  state: FlightState; stats: FlightStats;

  level: number;
  /** Flown (not cruising): an enemy may engage it. */
  targetable: boolean;
}
/** A bolt an enemy fired this tick at ship `targetId` (everyone near sees it as `space_bolt`). */
interface FiredBolt { id: string; origin: Vec3; velocity: Vec3; at: number; targetId: string }
/** An enemy bolt that hit a ship this tick. */
export interface BoltHit { shipId: string; enemyId: string; damage: number; origin: Vec3; velocity: Vec3 }

/** A patrol territory: its centre (an enemy's home, which it leashes to and returns to) and the point it is flying to now. */
interface Territory { home: Vec3; point: Vec3 }
export interface Enemy {
  id: string; def: SpaceEnemy; entity: Entity;
  disposition: SpaceEnemy["disposition"];
  /** The spawn it belongs to (null: a dev op's, never back once dead) and the territory it patrols, leashes to and returns to. */
  spawn: Spawn | null; territory: Territory; home: Vec3;
  position: Vec3; velocity: Vec3; orientation: Quat;
  defense: Defense; hitAt: number;
  /** Shields a second it climbs back on its way home after giving up a fight, until whole or hit (0: none); it arrives whole either way. */
  mend: number;
  /** The ship it is fighting; flying home after giving the fight up (it engages nothing on the way). */
  target: string | null; returning: boolean;
  /** Every ship in its fight, by when it last stood within its notice or damage passed either way. */
  fight: Map<string, number>;
  /**
   * Its threat on each ship in its fight, as on the ground (server/zone/encounters.ts): the damage a ship deals it, and
   * a share of the Shields a ship restores to anyone it fights. It turns on the most, a rival needing a clear lead.
   */
  threat: Map<string, number>;
  /** A Taunt holding it on ship `by` until server ms `until` (null: none). */
  taunt: { by: string; until: number } | null;
  /** An Ion Snare on it: it flies at `kept` of its speed until server ms `until` (null: none). */
  snared: { kept: number; until: number } | null;
  /** Jammed (an Electronics Jammer) until this server ms: it neither flies, fires nor starts a special. */
  jammedUntil: number;
  /** An EMP keeps it from starting a special before this server ms, whatever its target does. */
  lockedUntil: number;
  /**
 * The tap: the first pilot to hit it (`tapper`), whose party it is for; and every pilot who has hit
 * it in this fight (`attackers`, for kill and quest credit). It lets go when it leashes, or none of the tapper's party is
 * left among the attackers.
 */
  tapper: string | null; attackers: Set<string>;
  /** When the tap was last taken (server ms): a kill's fight time runs from it. */
  tappedAt: number;
  /**
   * Its attack pass on its target: closing (CLOSE), or overshooting (OVERSHOOT) along `ahead`, peeling off toward `away`
   * once past it (since server ms `passed`), since server ms `since`; whether its nose has come onto the target this
   * pass, and how far off the target was when it did (`from`).
   */
  run: { phase: "CLOSE" | "OVERSHOOT"; ahead: Vec3; away: Vec3; since: number; passed: number; lined: boolean; from: number };
  nextShot: number;
  /** When its next special's charge starts (server ms), on the telegraph rhythm of its level: set as it engages and at each cast. */
  nextAttack: number;
  attack: SpaceAttack | null;
  /** The special it is casting, its volumes discharged so far and the ships they have caught; the next in its list to try. */
  casting: SpaceSignature | null; discharged: number; caught: Set<string>; nextSignature: number;
  /** Its target's taken flight and its own position at each of its last ticks (`TRAIL_MS` of them): what `course` reads the target by. */
  trail: { at: number; state: FlightState; enemy: Vec3 }[];
  /** Its defence as last published. */
  shown: string;
}
/** A hit decided at the shot, landing on ship `shipId` at server ms `at` (when its bolt arrives). */
interface PendingHit { enemyId: string; shipId: string; origin: Vec3; velocity: Vec3; at: number; damage: number }

interface EnemyHost {
  now(): number;
  /** Puts an enemy's entity into open space; takes it out; its public fields changed. */
  spawn(entity: Entity): void;
  despawn(id: string): void;
  publish(entity: Entity): void;
  /** The character's party, themselves included. */
  party(characterId: string): readonly string[];
}

/** Look-ahead (m) beyond its own radius at which an enemy starts steering off a solid. */
const AVOID = FIGHT.avoid;
/** The flight model's own acceleration and braking, as shares of top speed a second (shared/flight.ts stock ship): an enemy changes speed no faster. */
const ACCEL = SHIP_STOCK.flight.accel / SHIP_STOCK.flight.maxSpeed, BRAKE = SHIP_STOCK.flight.brake / SHIP_STOCK.flight.maxSpeed;
/** Patrolling, it drifts at this share of its top speed. */
const PATROL_PACE = 0.3;
/** Farther than this from its patrol point (m), it flies there at its top speed. */
const CATCH_UP = 120;
/** Its nose is lined up on its target when within this angle (rad) of it. */
const LINED_UP = 0.5;
/** Out of position, closing on a target beyond its guns' reach, it burns at BOOST times its top speed, as a fighter's afterburner does. */
export const BOOST = 1.4;
/** A fresh attack pass begun at server ms `now`: its circling and overshoot clocks run from then, never from 0. */
const newRun = (now: number): Enemy["run"] => ({ phase: "CLOSE", ahead: [0, 0, 1], away: [1, 0, 0], since: now, passed: Infinity, lined: false, from: Infinity });
/**
 * Overshooting, it passes this far beside its target (m at a stock ship's top speed, scaled by its own as `keepAt` is),
 * never through it: a fight's distances follow its speed, so it plays out alike at every level.
 */
const PASS_CLEAR = 150;

export const OVERSHOOT = 1.75;

export const PEEL = 0.25;
/**
 * How far back (ms) an enemy looks to tell whether its target flies on as it is or chases it, as the ground's lead
 * fits its target's last poses (server/zone/history.ts LEAD_WINDOW_MS). Longer than the ground's: a pilot's turn takes
 * longer to tell apart from a chase than a runner's line from a circle.
 */
const TRAIL_MS = 1000;
/** How much nearer (1 − cosine) holding its course must explain a ship's nose than chasing does to be taken over it. */
const CHASE_TIE = 1e-3;

export class Enemies {
  readonly enemies = new Map<string, Enemy>();
  /** Live gameplay dice (spawn positions, patrols, strafing, loot); injectable and replaceable by tests. */
  rng: () => number;
  private readonly pending: PendingHit[] = [];
  /** Each spawn's territories, one a member, in the order its members fill them. */
  readonly territories = new Map<Spawn, Territory[]>();
  /** Each dead spawn member keeps its own authored-time budget, crowd evaluation clock and territory. */
  private readonly returns: { spawn: Spawn; territory: Territory; remainingMs: number; checkedAt: number; rate: number }[] = [];
  private nextId = 1;

  constructor(private readonly host: EnemyHost, private readonly system: StarSystem, private readonly world: FlightWorld,
    spawns: readonly Spawn[] = SOL_SPAWNS, rng: () => number = Math.random) {
    this.rng = rng;
    for (const spawn of spawns) this.populate(spawn);
  }

  enemy(id: string): Enemy | null {
    return this.enemies.get(id) ?? null;
  }

  /** A point within `radius` of `center`, uniformly in the ball. */
  private around(center: Vec3, radius: number): Vec3 {
    const dir = normalize([this.rng() * 2 - 1, this.rng() * 2 - 1, this.rng() * 2 - 1]);
    return add(center, scale(dir, radius * Math.cbrt(this.rng())));
  }
  /** Lays out a spawn's territories and fills them with its members. */
  private populate(spawn: Spawn) {
    const def = CONTENT.spaceEnemies[spawn.enemyId]!;
    const territories = placeTerritories(spawn, this.rng, at => territoryClear(this.system, this.world, at, hullBound(def.hull)))
      .map((home): Territory => ({ home, point: this.around(home, PATROL.wander) }));
    this.territories.set(spawn, territories);
    for (const territory of territories) this.fromSpawn(spawn, territory);
  }
  private fromSpawn(spawn: Spawn, territory: Territory) {
    const position = territory.point;
    this.add(CONTENT.spaceEnemies[spawn.enemyId]!, position, lookRotation(sub(territory.home, position), localPoseUp(this.system, position)), spawn, null, territory);
  }
  /** Puts an enemy of kind `def` at `position`, of `spawn` (null: on its own, home where it starts), fighting `target`. */
  add(def: SpaceEnemy, position: Vec3, orientation: Quat, spawn: Spawn | null, target: string | null, territory?: Territory): Enemy {
    const now = this.host.now(), id = `enemy-${this.nextId++}`, defense = fullDefense(def.defense);
    const home = territory ?? { home: spawn?.position ?? [...position] as Vec3, point: [...position] as Vec3 };
    const enemy: Enemy = {
      id, def, disposition: spawn?.disposition ?? def.disposition, spawn, territory: home, home: home.home,
      position: [...position], velocity: [0, 0, 0], orientation: [...orientation],
      defense, hitAt: -Infinity, mend: 0, target, returning: false, fight: new Map(target === null ? [] : [[target, now]]),
      threat: new Map(target === null ? [] : [[target, 0]]), taunt: null, snared: null, jammedUntil: -Infinity, lockedUntil: -Infinity, run: newRun(now),
      nextShot: now, nextAttack: target === null ? Infinity : now + telegraphWaitMs(def.level, TELEGRAPH_RHYTHM.opener, this.roll()),
      attack: null, casting: null, discharged: 0, caught: new Set(), nextSignature: 0, trail: [], shown: "", tapper: null, attackers: new Set(), tappedAt: now,
      entity: {
        id, kind: "SPACE_ENEMY", name: def.name, level: def.level, asOf: now,
        ...(def.rank !== "NORMAL" ? { rank: def.rank } : {}),
        hostile: (spawn?.disposition ?? def.disposition) === "HOSTILE",
        motion: { position: [...position], velocity: [0, 0, 0], orientation: [...orientation], acceleration: [0, 0, 0], angularVelocity: [0, 0, 0], locomotion: "AIRBORNE" },
        spaceEnemy: { enemyId: def.id, engaged: target },
        defense: defenseView(defense, def.defense),
      },
    };
    enemy.shown = encodeMessage(enemy.entity.defense);
    this.enemies.set(id, enemy);
    this.host.spawn(enemy.entity);
    return enemy;
  }

  /** Turns it on `target` (null: off); one starting a fight calls its faction, unless it is `assisting` another's call. */
  private engage(enemy: Enemy, target: string | null, assisting = false) {
    if (enemy.target === target) return;
    const starting = enemy.target === null && target !== null && !enemy.returning;
    enemy.target = target;
    if (target !== null && !enemy.threat.has(target)) enemy.threat.set(target, 0);
    if (target !== null && !enemy.fight.has(target)) enemy.fight.set(target, this.host.now());
    enemy.attack = null;
    enemy.casting = null;
    enemy.discharged = 0;
    enemy.caught.clear();
    enemy.nextSignature = 0;
    enemy.trail = [];
    enemy.nextAttack = target === null ? Infinity : this.host.now() + telegraphWaitMs(enemy.def.level, TELEGRAPH_RHYTHM.opener, this.roll());
    enemy.run = newRun(this.host.now());
    enemy.entity.spaceEnemy = { enemyId: enemy.def.id, engaged: target, attack: null };
    this.host.publish(enemy.entity);
    if (starting && !assisting) this.callAssistance(enemy, target!);
  }

  private callAssistance(enemy: Enemy, target: string) {
    if (enemy.disposition !== "HOSTILE") return;
    for (const other of this.enemies.values()) {
      if (other === enemy || other.target !== null || other.returning || other.disposition !== "HOSTILE" || other.def.faction !== enemy.def.faction) continue;
      if (distance(enemy.position, other.position) <= SPACE_CALL && !blocked(enemy.position, other.position, hullBound(other.def.hull), this.world, () => false))
        this.engage(other, target, true);
    }
  }
  /** Its defence changed: published when its view (to 1/100) did. */
  private defenseChanged(enemy: Enemy) {
    const view = defenseView(enemy.defense, enemy.def.defense), shown = encodeMessage(view);
    if (shown === enemy.shown) return;
    enemy.shown = shown;
    enemy.entity.defense = view;
    this.host.publish(enemy.entity);
  }
  /** The kinds of enemy fighting ship `shipId`. */
  fighting(shipId: string): string[] {
    return [...this.enemies.values()].filter(enemy => enemy.fight.has(shipId)).map(enemy => enemy.def.id);
  }
  /** Ships the enemies must let go of (destroyed, gone): nobody fights them any more. */
  forget(shipId: string) {
    for (const enemy of this.enemies.values()) {
      enemy.fight.delete(shipId);
      enemy.threat.delete(shipId);
      if (enemy.taunt?.by === shipId) enemy.taunt = null;
      if (enemy.target === shipId) {
        this.engage(enemy, null);
        this.untap(enemy);
      }
    }
  }
  /** Pilot `characterId` leaves every fight (their ship destroyed, they left): each tap of their party may let go. */
  release(characterId: string) {
    for (const enemy of this.enemies.values()) if (enemy.attackers.delete(characterId)) this.retap(enemy);
  }
  /** A party changed: each tap is its tapper's party as it is now, and lets go if none of it is left fighting. */
  partyChanged() {
    for (const enemy of this.enemies.values()) if (enemy.attackers.size || enemy.target !== null) this.retap(enemy);
  }
  /** A target ship changed pilots: invalidate its enemies' per-viewer hostility. */
  pilotChanged(shipId: string) {
    for (const enemy of this.enemies.values()) if (enemy.target === shipId) this.host.publish(enemy.entity);
  }
  /** The tap holds while one of the tapper's party is among the attackers; republished either way (per-viewer `tapped`). */
  private retap(enemy: Enemy) {
    if (enemy.tapper !== null && !this.host.party(enemy.tapper).some(id => enemy.attackers.has(id))) enemy.tapper = null;
    this.host.publish(enemy.entity);
  }
  private untap(enemy: Enemy) {
    enemy.tapper = null;
    enemy.attackers.clear();
    this.host.publish(enemy.entity);
  }

  /**
 * Deals `amount` to `enemy` from ship `by`, flown by `pilot` (the first pilot taps it; each joins its
 * attackers): `by` gains the damage dealt as threat, times `threatShare` (an ability's own). Not yet fighting, it turns
 * on `by`. At Shields 0 it dies (`killed`).
 */
  damage(enemy: Enemy, amount: number, by: string | null, pilot: string | null = null, threatShare = 1): { damage: number; killed: boolean } {
    const damage = soak(enemy.defense, amount);
    enemy.hitAt = this.host.now();
    enemy.mend = 0;
    if (pilot !== null && !enemy.returning && (!enemy.attackers.has(pilot) || enemy.tapper === null)) {
      enemy.attackers.add(pilot);
      if (enemy.tapper === null) {
        enemy.tapper = pilot;
        enemy.tappedAt = enemy.hitAt;
      }
      this.host.publish(enemy.entity);
    }
    if (by !== null && !enemy.returning) {
      enemy.fight.set(by, this.host.now());
      enemy.threat.set(by, (enemy.threat.get(by) ?? 0) + damage * threatShare);
    }
    if (by !== null && enemy.target === null && !enemy.returning) this.engage(enemy, by);
    this.defenseChanged(enemy);
    const killed = enemy.defense.shields <= 0;
    if (killed) this.kill(enemy);
    return { damage, killed };
  }
  /**
   * Ship `healer` restored `points` of ship `healed`'s Shields: as on the ground, each enemy fighting `healed` takes an
   * even share of COMBAT.healingThreat of them as threat on `healer`, who joins its fight (never its tap).
   */
  helped(healer: string, healed: string, points: number) {
    if (points <= 0) return;
    const engaged = [...this.enemies.values()].filter(enemy => !enemy.returning && enemy.fight.has(healed)), now = this.host.now();
    for (const enemy of engaged) {
      enemy.fight.set(healer, now);
      enemy.threat.set(healer, (enemy.threat.get(healer) ?? 0) + points * COMBAT.healingThreat / engaged.length);
    }
  }
  /**
   * Ship `by` taunts `enemy` (a helm Taunt): as on the ground, its threat rises to the top plus `lead` of it (at least
   * COMBAT.actThreat more), and it attacks `by` for `seconds` whatever else happens, once any special it is casting ends.
   * False, changing nothing, on an enemy flying home.
   */
  taunt(enemy: Enemy, by: string, seconds: number, lead: number): boolean {
    if (enemy.returning) return false;
    let top = 0;
    for (const [id, threat] of enemy.threat) if (id !== by) top = Math.max(top, threat);
    const now = this.host.now();
    enemy.fight.set(by, now);
    enemy.threat.set(by, Math.max(enemy.threat.get(by) ?? 0, top + Math.max(COMBAT.actThreat, top * lead)));
    enemy.taunt = { by, until: now + seconds * 1000 };
    if (enemy.target === null) this.engage(enemy, by);
    return true;
  }
  /** Ship `by` fires a Flare: its threat on every enemy fighting it is multiplied by `kept`. */
  flare(by: string, kept: number) {
    for (const enemy of this.enemies.values()) {
      const threat = enemy.threat.get(by);
      if (threat !== undefined) enemy.threat.set(by, threat * kept);
    }
  }
  /**
   * An EMP on `enemy`: a special in its windup is cancelled where it is interruptible (every special but a boss's
   * unmarked one), and then, or whenever it hits an enemy that is no boss, no special starts for `lockout` seconds.
   */
  interrupt(enemy: Enemy, lockout: number) {
    const now = this.host.now(), boss = enemy.def.rank === "BOSS";
    const winding = enemy.attack !== null && enemy.casting !== null && enemy.discharged === 0;
    const cancels = winding && (enemy.casting!.interruptible ?? !boss);
    if (cancels) this.setAttack(enemy, null);
    if (cancels || !boss) enemy.lockedUntil = Math.max(enemy.lockedUntil, now + lockout * 1000);
  }
  /**
   * An Ion Snare on `enemy` (never a boss, helm-press.ts bossImmune): it flies at `kept` of its speed for `seconds`. A
   * shorter snare never cuts a longer one short.
   */
  snare(enemy: Enemy, kept: number, seconds: number) {
    const until = this.host.now() + seconds * 1000;
    if (!enemy.snared || enemy.snared.until < until) enemy.snared = { kept, until };
  }
  /**
   * An Electronics Jammer on `enemy` (never a boss): it holds still and neither fires nor starts a special for
   * `seconds`, whatever hits it; a special already warned still goes off. A shorter jam never cuts a longer one short.
   */
  jam(enemy: Enemy, seconds: number) {
    const now = this.host.now();
    enemy.jammedUntil = Math.max(enemy.jammedUntil, now + seconds * 1000);
    enemy.velocity = [0, 0, 0];
    enemy.entity.motion = { ...enemy.entity.motion!, velocity: [0, 0, 0] };
    enemy.entity.asOf = now;
    this.host.publish(enemy.entity);
  }
  /**
   * `enemy` dies where it is: out of the fight (its spawn's member back after its kind's respawn), its entity left to the
   * shard to roll its loot (`loot`) and leave as a derelict.
   */
  kill(enemy: Enemy) {
    const now = this.host.now();
    if (enemy.attack) this.setAttack(enemy, null);
    this.enemies.delete(enemy.id);
    if (enemy.spawn) this.returns.push({ spawn: enemy.spawn, territory: enemy.territory, remainingMs: respawnSeconds(enemy.def.rank) * 1000, checkedAt: now, rate: 1 });
  }
  /** One roll of `enemy`'s loot table (`loaded`: a dev kill hitting every roll and each first pick). */
  loot(enemy: Enemy, loaded = false): Drop[] {
    return rollLoot(enemy.def.loot, enemy.def.level, loaded ? () => 0 : this.rng);
  }
  /** A dev op's enemy (no spawn) gone without a death: no loot, no wreck, never back. */
  remove(enemy: Enemy) {
    if (enemy.spawn) throw new Error(`${enemy.id} belongs to spawn ${enemy.spawn.id}`);
    if (enemy.attack) this.setAttack(enemy, null);
    this.enemies.delete(enemy.id);
    this.host.despawn(enemy.id);
  }

  /** Whether a tick has anything to do: enemies to move, hits to land or respawns to time. */
  get active(): boolean { return this.enemies.size > 0 || this.pending.length > 0 || this.returns.length > 0; }
  private targetable(byId: ReadonlyMap<string, FightShip>, id: string): FightShip | null {
    const ship = byId.get(id);
    return ship?.targetable ? ship : null;
  }
  /**
 * One tick: dead spawn members come back, each enemy picks its target, flies, fires and (flying home) mends, and the
 * hits due land. Returns the bolts fired and the hits on ships.
 */
  tick(dt: number, ships: readonly FightShip[], crowd: readonly Vec3[]): { fired: FiredBolt[]; hits: BoltHit[] } {
    const now = this.host.now(), fired: FiredBolt[] = [];
    for (let i = this.returns.length - 1; i >= 0; i--) {
      const due = this.returns[i]!, elapsed = now - due.checkedAt;
      // Check sooner for a timer's final fraction of a second: the cadence must not round solo durations up.
      if (elapsed < Math.min(SPACE_RESPAWN.evalMs, due.remainingMs / due.rate)) continue;
      due.checkedAt = now;
      due.rate = spaceRespawnRate(due.spawn.position, crowd, due.spawn.radius, CONTENT.spaceEnemies[due.spawn.enemyId]!.rank);
      // As on the ground, the current crowd weights the elapsed interval, including arrivals and departures.
      due.remainingMs -= elapsed * due.rate;
      if (due.remainingMs > 0) continue;
      this.returns.splice(i, 1);
      this.fromSpawn(due.spawn, due.territory);
    }
    const byId = new Map<string, FightShip>();
    for (const ship of ships) if (!byId.has(ship.id)) byId.set(ship.id, ship);
    for (const enemy of this.enemies.values()) {
      const target = this.think(enemy, ships, byId), held = now < enemy.jammedUntil;
      if (target) {
        enemy.trail.push({ at: now, state: cloneState(target.state), enemy: [...enemy.position] });
        while (now - enemy.trail[0]!.at > TRAIL_MS) enemy.trail.shift();
      } else enemy.trail.length = 0;
      const channeling = this.signature(enemy, held ? null : target, ships, now);
      if (!held) this.fly(enemy, target, dt, now);
      if (target && !channeling && !held) {
        const bolt = this.fire(enemy, target, now);
        if (bolt) fired.push(bolt);
      }
      if (enemy.mend > 0) {
        enemy.defense.shields = Math.min(enemy.def.defense.shields, enemy.defense.shields + enemy.mend * dt);
        if (enemy.defense.shields >= enemy.def.defense.shields) enemy.mend = 0;
        this.defenseChanged(enemy);
      }
    }
    const hits = this.land(now, byId);
    return { fired, hits };
  }

  /**
   * Keeps every ship in its fight while it stands within notice plus the keep margin (inclusive) or until disengageSeconds after the last
   * damage either way; the target is the ship in its fight with the most threat (`pick`). With its fight empty, or
   * beyond the home leash after the hostile-action hold, it gives up and flies home. Neutral enemies only retaliate.
   */
  private think(enemy: Enemy, ships: readonly FightShip[], byId: ReadonlyMap<string, FightShip>): FightShip | null {
    const now = this.host.now(), fromHome = distance(enemy.position, enemy.home), aggroRange = enemy.def.aggroRange ?? ENEMY_AGGRO.space;
    // Complete only a return already in progress, never a new give-up at (or close to) home this tick. It arrives whole,
    // even if a hit on the way stopped its mend: nothing restores Shields in a fight.
    if (enemy.returning && fromHome <= PATROL.wander + CATCH_UP) {
      enemy.returning = false;
      enemy.mend = 0;
      enemy.defense.shields = enemy.def.defense.shields;
      this.defenseChanged(enemy);
    }
    for (const [id, at] of enemy.fight) {
      const ship = byId.get(id);
      if (!ship || !ship.targetable) enemy.fight.delete(id);
      else if (distance(enemy.position, ship.position) <= aggroRange + ENEMY_AGGRO.keep * ENEMY_AGGRO.space) enemy.fight.set(id, now);
      else if (now - at >= ENEMY_AGGRO.disengageSeconds * 1000) enemy.fight.delete(id);
    }
    for (const id of enemy.threat.keys()) if (!enemy.fight.has(id)) enemy.threat.delete(id);
    let target = enemy.target === null ? null : this.targetable(byId, enemy.target);
    if (!target && enemy.target !== null) this.untap(enemy);
    if (target && !enemy.fight.has(target.id)) target = null;
    const picked = this.pick(enemy, target?.id ?? null, now);
    if (picked !== (target?.id ?? null)) target = picked === null ? null : byId.get(picked) ?? null;
    const leashed = now - enemy.hitAt >= ENEMY_AGGRO.holdSeconds * 1000 && fromHome > aggroRange * ENEMY_AGGRO.leashMultiplier;
    if (leashed || (target === null && enemy.target !== null)) {
      enemy.fight.clear();
      enemy.threat.clear();
      enemy.taunt = null;
      this.engage(enemy, null);
      enemy.returning = true;
      // Its Shields climb as it flies home, whole as it arrives (or after a gun interval, if home is nearer than that).
      const max = enemy.def.defense.shields, flight = distance(enemy.position, enemy.home) / enemy.def.speed;
      enemy.mend = (max - enemy.defense.shields) / Math.max(flight, enemy.def.guns.interval);
      if (enemy.tapper !== null || enemy.attackers.size) this.untap(enemy);
      return null;
    }
    if (!target && !enemy.returning && enemy.disposition === "HOSTILE") {
      // The nearest flown ship within its notice of that ship's level.
      let gap = Infinity;
      for (const ship of ships) {
        const d = distance(ship.position, enemy.position);
        if (ship.targetable && d < gap && d <= notice("space", aggroRange, enemy.def.level, ship.level)) { target = ship; gap = d; }
      }
    }
    this.engage(enemy, target?.id ?? null);
    return target;
  }
  /**
   * Which ship in its fight it turns on, as on the ground: the current target `current` through a special's cast (so a
   * Taunt never breaks one); a taunter while the taunt holds; else the most threat, a rival needing more than
   * COMBAT.threatSwitch times the current target's (the first to join wins a tie).
   */
  private pick(enemy: Enemy, current: string | null, now: number): string | null {
    if (enemy.taunt && (enemy.taunt.until <= now || !enemy.fight.has(enemy.taunt.by))) enemy.taunt = null;
    if (current !== null && enemy.attack) return current;
    if (enemy.taunt) return enemy.taunt.by;
    let best = current, most = current === null ? -1 : COMBAT.threatSwitch * (enemy.threat.get(current) ?? 0);
    for (const id of enemy.fight.keys()) {
      const threat = enemy.threat.get(id) ?? 0;
      if (threat > most) { best = id; most = threat; }
    }
    return best;
  }

  private setAttack(enemy: Enemy, attack: SpaceAttack | null, signature: SpaceSignature | null = null) {
    enemy.attack = attack;
    enemy.casting = signature;
    enemy.discharged = 0;
    enemy.caught.clear();
    enemy.entity.spaceEnemy = { ...enemy.entity.spaceEnemy!, attack };
    this.host.publish(enemy.entity);
  }

  /**
   * Specials warn fixed space, then each volume as it discharges tests the eligible ships in it then, out of cover; a
   * ship any of a cast's volumes catches takes its damage once. Ordinary bolts remain committed at launch.
   */
  private signature(enemy: Enemy, target: FightShip | null, ships: readonly FightShip[], now: number): boolean {
    const attack = enemy.attack;
    if (attack) {
      for (; enemy.discharged < attack.volumes.length && now >= attack.volumes[enemy.discharged]!.resolvesAt; enemy.discharged++) {
        const volume = attack.volumes[enemy.discharged]!, origin = volumeSource(volume);
        for (const ship of ships) {
          if (!ship.targetable || enemy.caught.has(ship.id) || !spaceAttackContains(volume, ship.position, ship.radius) ||
            blocked(origin, ship.position, ship.radius, this.world, () => false)) continue;
          enemy.caught.add(ship.id);
          this.pending.push({ enemyId: enemy.id, shipId: ship.id, origin, velocity: sub(ship.position, origin),
            at: now, damage: enemy.casting!.damage });
        }
      }
      // Only its windup holds its guns: they fire again from its first discharge.
      if (now < attack.endsAt) return now < attack.volumes[0]!.resolvesAt;
      this.setAttack(enemy, null);
    }
    if (!target || now < enemy.nextAttack || now < enemy.lockedUntil) return false;
    // One list used in order: the next special its Shields allow whose reach takes in its target and where it will be.
    const list = enemy.def.signatures, share = enemy.defense.shields / enemy.def.defense.shields, course = this.course(enemy, target, now);
    let signature: SpaceSignature | null = null;
    for (let k = 0; k < list.length && !signature; k++) {
      const index = (enemy.nextSignature + k) % list.length, candidate = list[index]!;
      if ((candidate.below ?? 1) < share || this.signatureBlock(enemy, candidate, target, course)) continue;
      signature = candidate;
      enemy.nextSignature = index + 1;
    }
    if (!signature) return false;
    // The caster flies on through its windup; the warned volumes stay where they were cast.
    const volumes = signatureVolumes(signature, enemy.position, forwardOf(enemy.orientation), course, now);
    const resolvesAt = volumes.at(-1)!.resolvesAt;
    // The next charge starts a quiet gap after this special's last blast.
    enemy.nextAttack = resolvesAt + telegraphWaitMs(enemy.def.level, TELEGRAPH_RHYTHM.gap, this.roll());
    enemy.nextShot = Math.max(enemy.nextShot, volumes[0]!.resolvesAt + enemy.def.guns.interval * 1000);
    this.setAttack(enemy, { kind: signature.kind, targetId: target.id, volumes, startedAt: now, resolvesAt, endsAt: resolvesAt + SIGNATURE_RELEASE_MS }, signature);
    return true;
  }
  /** `state` flown `dt` seconds on by a pilot turning its nose straight onto `at`, the throttle held. */
  private chaseStep(state: FlightState, at: Vec3, stats: FlightStats, dt: number): FlightState {
    return stepFlight(state, { ...steerToward(state, normalize(sub(at, state.position))), roll: 0, throttleUp: false, throttleDown: false },
      stats, dt, this.world).state;
  }
  /**
   * Where `target` will be over the seconds to come, as `enemy` reads it at `now`, like the ground's lead. Its last
   * TRAIL_MS are flown again both ways it might be flying, holding its course (heldCourse) or chasing the enemy (its nose
   * turned onto where the enemy was), and the way that ends nearer where it is runs on. Chasing, it keeps turning after
   * the enemy while the enemy flies its pass, the two flown on together.
   */
  private course(enemy: Enemy, target: FightShip, now: number): Course {
    const { state, stats } = target, held = heldCourse(state, stats, this.world), trail = enemy.trail, start = trail[0];
    if (!start || now - start.at < TRAIL_MS * 0.8) return held;
    // Flown again each way under the throttle the pilot set, so only the steering is judged: the way that ends with the
    // nose nearer where it points now runs on. A ship whose nose both ways explain alike (flying straight at the enemy)
    // is taken to be chasing it.
    const keep = heldInput(start.state, stats);
    let chased = start.state, kept = start.state;
    for (let i = 1; i < trail.length; i++) {
      const dt = (trail[i]!.at - trail[i - 1]!.at) / 1000, throttle = trail[i]!.state.throttle;
      chased = this.chaseStep({ ...chased, throttle }, trail[i]!.enemy, stats, dt);
      kept = stepFlight({ ...kept, throttle }, keep, stats, dt, this.world).state;
    }
    const nose = forwardOf(state.orientation);
    if (dot(forwardOf(chased.orientation), nose) < dot(forwardOf(kept.orientation), nose) - CHASE_TIE) return held;
    const them: Enemy = { ...enemy, position: [...enemy.position], velocity: [...enemy.velocity], orientation: [...enemy.orientation],
      run: { ...enemy.run }, entity: { ...enemy.entity } };
    const step = TICK_MS / 1000;
    let at = state, flown = 0;
    // As the ticks run: the enemy flies on against where the ship is, then the ship turns after where it has got to.
    return seconds => {
      for (; flown < seconds - 1e-9; flown += step) {
        this.fly(them, { ...target, from: at.position, position: at.position, velocity: at.velocity, state: at }, step, now + flown * 1000);
        at = this.chaseStep(at, them.position, stats, step);
      }
      return [...at.position];
    };
  }
  /** A roll through the telegraph rhythm's spread, −1 to 1, as the ground's enemies take it. */
  private roll() {
    return 2 * this.rng() - 1;
  }
  /**
   * Whether `signature` is kept from being cast at `target` when its clock is due. As a ground enemy's telegraph, it
   * goes whatever way the enemy faces, so even a short fight sees its first: one thrown or aimed when the target is in
   * its reach and sight and its reach takes in its aim, where the target's `course` has it; a pulse, a sphere round the
   * caster, when the target is already within it (sight aside), where it will catch whoever stays.
   */
  private signatureBlock(enemy: Enemy, signature: SpaceSignature, target: FightShip, course: Course): boolean {
    const pulse = signature.kind === "PULSE";
    return gunsBlock(enemy.position, forwardOf(enemy.orientation), target.position, target.radius,
      pulse ? signature.radius : signature.range, Math.PI, this.world, () => false) !== null
      || (!pulse && distance(enemy.position, signatureAim(signature, course)) > signature.range);
  }
  /** Where to aim to meet `target` with a bolt from `enemy` (its own velocity rides on the bolt). */
  private lead(enemy: Enemy, target: FightShip): Vec3 {
    const relative = sub(target.velocity, enemy.velocity);
    let aim = target.position;
    for (let i = 0; i < 3; i++) aim = add(target.position, scale(relative, distance(aim, enemy.position) / enemy.def.guns.speed));
    return aim;
  }
  /**
   * Flies like a ship: the nose turns toward where it wants to go at no more than its turn rate and the velocity follows
   * the nose (speed bounded by the flight model's acceleration and braking), never sliding sideways. What it wants is
   * set by its business: an attack run on its target, the way home, or its patrol point.
   */
  private fly(enemy: Enemy, target: FightShip | null, dt: number, now: number) {
    const def = enemy.def, forward = forwardOf(enemy.orientation);
    let aim: Vec3, cruise = def.speed;
    if (target) {
      const run = this.run(enemy, target, forward, now);
      aim = run.aim;
      cruise = def.speed * run.pace;
    } else if (enemy.returning) {
      aim = normalize(sub(enemy.home, enemy.position));
    } else {
      const territory = enemy.territory;
      // A patrol point inside its own turning circle would be circled for ever: it counts as reached at the circle's size.
      const patrol = (gap: number) => Math.min(def.speed * (gap > CATCH_UP ? 1 : PATROL_PACE), gap);
      if (distance(enemy.position, territory.point) < Math.max(25, 1.5 * patrol(distance(enemy.position, territory.point)) / def.turn))
        territory.point = this.around(territory.home, PATROL.wander);
      const goal = territory.point;
      const to = sub(goal, enemy.position);
      aim = normalize(to);
      cruise = patrol(length(to));
    }
    // Rough avoidance: away from every solid near (a box as the sphere round it), harder the nearer, the hull taken as
    // the sphere round it so a long hull's ends never graze.
    const solids: { center: Vec3; radius: number }[] = [], bound = hullBound(def.hull);
    this.world.colliders(enemy.position, bound + AVOID, c => {
      solids.push(c.kind === "SPHERE" ? c : { center: c.center, radius: length(c.half) });
    });
    for (const s of solids) {
      const gap = distance(enemy.position, s.center) - s.radius - bound;
      if (gap >= AVOID) continue;
      aim = normalize(add(aim, scale(normalize(sub(enemy.position, s.center)), 3 * (1 - Math.max(0, gap) / AVOID))));
    }
    // The nose turns toward `aim` at its turn rate. Burning past its top speed, its afterburner pushes twice as hard as its engines.
    const angle = Math.acos(Math.max(-1, Math.min(1, dot(forward, aim))));
    const turned = Math.min(angle, def.turn * dt);
    let nose = forward;
    if (turned > 1e-6) {
      let axis = cross(forward, aim);
      if (length(axis) < 1e-6) axis = upOf(enemy.orientation);
      nose = rotate(axisAngle(normalize(axis), turned), forward);
    }
    // Snared, it flies no faster than its kept share of its top speed, braking down to it at its usual rate.
    if (enemy.snared && enemy.snared.until <= now) enemy.snared = null;
    const want = Math.min(cruise, enemy.snared ? def.speed * enemy.snared.kept : Infinity), speed = length(enemy.velocity);
    const next = want > speed ? Math.min(want, speed + def.speed * ACCEL * (want > def.speed ? 2 : 1) * dt) : Math.max(want, speed - def.speed * BRAKE * dt);
    enemy.velocity = scale(nose, next);
    let position = add(enemy.position, scale(enemy.velocity, dt));
    for (const s of solids) {
      const reach = s.radius + bound, d = distance(position, s.center);
      if (d < reach) position = add(s.center, scale(normalize(sub(position, s.center)), reach));
    }
    enemy.position = position;
    enemy.orientation = lookRotation(nose, localPoseUp(this.system, position));
    enemy.entity.motion = {
      position: [...position], velocity: [...enemy.velocity], orientation: [...enemy.orientation],
      acceleration: [0, 0, 0], angularVelocity: [0, 0, 0], locomotion: "AIRBORNE",
    };
    enemy.entity.asOf = now;
  }
  /**
   * Its attack pass on `target`, and the share of its top speed it flies it at. CLOSE lines up on a lead point and
   * closes, firing, burning in from beyond its guns' reach. At `keepAt`, or once the target is behind a nose that had it,
   * it overshoots: at top speed past the target's side (PASS_CLEAR off it, never through it), then peeling off on an arc
   * away from it at PEEL of its turn rate, for as long as covering `keepAt` and then OVERSHOOT seconds more would take,
   * whatever the target does; then it comes about hard and closes again. Overshooting it shows its tail, and a captain
   * who turns inside it gets shots it cannot answer.
   */
  private run(enemy: Enemy, target: FightShip, forward: Vec3, now: number): { aim: Vec3; pace: number } {
    const def = enemy.def, run = enemy.run, to = sub(target.position, enemy.position), d = length(to);
    const facing = dot(forward, normalize(to)), closing = normalize(sub(this.lead(enemy, target), enemy.position));
    const clear = PASS_CLEAR * def.speed / SHIP_STOCK.flight.maxSpeed;
    if (run.phase === "CLOSE") {
      if (!run.lined && facing > Math.cos(LINED_UP)) { run.lined = true; run.from = d; }
      // It breaks off at keepAt from a run it lined up beyond it; lined up already inside it (a target on its tail come
      // round), it fires on until it is two clearances off or the target is behind it, so it never flies
      // into it. One circling a target it never brings its nose onto breaks off after a full turn's time, so two ships
      // turning alike never circle for ever.
      const circling = !run.lined && now - run.since >= (2 * Math.PI / def.turn + 1) * 1000;
      if ((run.lined && (facing < 0 || d <= (run.from > def.keepAt ? def.keepAt : 2 * clear))) || circling) {
        run.phase = "OVERSHOOT";
        // Still ahead of it, it aims to pass beside the target; already past it, straight on. It peels off away from the
        // target's side of that line.
        run.ahead = facing > 0 ? normalize(sub(add(target.position, scale(normalize(cross(to, upOf(enemy.orientation))), clear)), enemy.position)) : [...forward];
        const across = sub(scale(run.ahead, dot(to, run.ahead)), to);
        run.away = length(across) > 1e-6 ? normalize(across) : normalize(cross(run.ahead, upOf(enemy.orientation)));
        run.since = now;
        run.passed = Infinity;
        return { aim: run.ahead, pace: 1 };
      }
      return { aim: closing, pace: d > def.guns.range ? BOOST : 1 };
    }

    if (now - run.since >= (def.keepAt / def.speed + OVERSHOOT) * 1000) {
      run.phase = "CLOSE";
      run.lined = false;
      run.since = now;
      return { aim: closing, pace: 1 };
    }
    if (facing < 0 && run.passed === Infinity) run.passed = now;
    const peel = Math.min(Math.PI / 2, PEEL * def.turn * Math.max(0, now - run.passed) / 1000);
    return { aim: add(scale(run.ahead, Math.cos(peel)), scale(run.away, Math.sin(peel))), pace: 1 };
  }
  /**
 * A shot at `target` when its guns are ready and the target is within its nose cone, in range and in sight: the
 * hit is decided now and lands when the bolt (aimed ahead of the target) would arrive.
 */
  private fire(enemy: Enemy, target: FightShip, now: number): FiredBolt | null {
    const guns = enemy.def.guns, forward = forwardOf(enemy.orientation);
    if (now < enemy.nextShot) return null;
    if (gunsBlock(enemy.position, forward, target.position, target.radius, guns.range, GUNNERY.cone, this.world, () => false)) return null;
    const aim = this.lead(enemy, target);
    const origin = add(enemy.position, scale(forward, enemy.def.hull[2] + 1));
    const velocity = add(scale(normalize(sub(aim, origin)), guns.speed), enemy.velocity);
    enemy.nextShot = now + guns.interval * 1000;
    const flight = distance(origin, aim) / Math.max(1, length(velocity));
    this.pending.push({ enemyId: enemy.id, shipId: target.id, origin, velocity, at: now + flight * 1000, damage: guns.damage });
    return { id: enemy.id, origin, velocity, at: now, targetId: target.id };
  }
  /** The hits due by `now` land on their ships, if still out in space. */
  private land(now: number, byId: ReadonlyMap<string, FightShip>): BoltHit[] {
    const hits: BoltHit[] = [];
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const hit = this.pending[i]!;
      if (hit.at > now) continue;
      this.pending.splice(i, 1);
      if (!byId.has(hit.shipId)) continue;
      const enemy = this.enemies.get(hit.enemyId);
      if (enemy && !enemy.returning) enemy.fight.set(hit.shipId, now);
      hits.push({ shipId: hit.shipId, enemyId: hit.enemyId, damage: hit.damage, origin: hit.origin, velocity: hit.velocity });
    }
    return hits.reverse();
  }
}
