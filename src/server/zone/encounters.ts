import { CONTENT, type Enemy, type EnemyAttack, type EnemySummon, type Patrol, type ZoneSpawn } from "../../shared/content";
import type { EnemyVerb } from "../../shared/enemy-verbs";
import { ENEMY_AGGRO, notice } from "../../shared/enemy-aggro";
import { laidAt } from "../../shared/combat/areas";
import type { Vec3 } from "../../shared/protocol/envelope";
import type { Entity, EntityLeaveReason, Motion, ServerEvents } from "../../shared/protocol/entities";
import { motionAt, quatYaw, yawQuat } from "../../shared/protocol/entities";
import type { Stack } from "../../shared/protocol/zone";
import {
  attackGround, attackReach, autoReach, bodyDistance, combatRadius, COMBAT, distance,
  enemyReach, enemyStats, interruptLockedUntil, ENEMY_SPEED, facingTarget, insideTelegraph, lineOfSight, MAX_ADDS,
  nextEnemyAttack, phaseAttacks, phaseFor, telegraphWaitMs, TELEGRAPH_RHYTHM, windupSeconds, autoIntervalSeconds, RESPAWN_CROWD_RADIUS, sightOrigin,
  reachedOver, respawnRate, respawnSeconds, targetAnchor,
} from "../../shared/rules";
import { RANKS } from "../../shared/ranks";
import { jumpRise, RADIUS } from "../../shared/ground";
import { REMAINS } from "../../shared/remains";
import type { BoxIndex } from "../../shared/collision";
import type { ZoneWorld } from "./world";
import { fitLead, positionAtStamp, record, recordChange, samePose, type Sample } from "./history";
import { resourceAt, speedAfter, statusRule, statusWith } from "../../shared/abilities";
import { between, patrolWalk, roundStop, STROLL, strollDraws, strollRange, strollTo, WAKE_CHECK_MS, WAKE_RANGE } from "./patrol";
import type { Serial } from "../shard/serial";
import type { ActionId } from "../../shared/protocol/ids";

/** A spawn's slot, from the zone file or a dev spawn. */
interface SpawnSlot {
  id: string;
  enemyId: string;
  position: Vec3;
  yaw: number;
  level: number;
  patrol?: Patrol;
  /** Without rounds, how far (m) it strolls about its spawn point out of a fight (patrol.ts `strollRange`; unset: it stands). */
  stroll?: number;
}
interface Spawn {
  slot: SpawnSlot;
  lifeId: string;
  /** When this spawn comes back at the rate its crowd gives it now (ms): an estimate, refreshed as the crowd changes. */
  respawnAt: number;
  /** Effective time the spawn has been down, ms: real time weighted by its crowd's rate. */
  respawnProgress: number;
  /** Its respawn in ms (rules.ts `respawnSeconds`, by its kind), what `respawnProgress` must reach. */
  respawnDue: number;
  /** When `respawnProgress` was last advanced, for the coarse evaluation. */
  respawnCheckedAt: number;
  /** Spawned in the sandbox: never respawns. */
  once?: "DEV" | "SUMMON";
  /** A sandbox enemy's spawner: it goes when they clear the sandbox or leave the zone. */
  spawner?: string;
}
export interface Bot {
  entity: Entity;
  enemy: Enemy;
  spawn: Spawn;
  home: Vec3;
  /**
   * Where its fight is leashed to and where an evade takes it back: its spawn point, or for one on its rounds where it
   * stood on them when the fight began. Leashed to its spawn point, a long round stopped dead a hundred metres out.
   */
  post: Vec3;
  /** The player it is fighting (null: nobody), its pick of the most threat; the server's alone. */
  target: string | null;
  /** The players in its fight and each one's threat; written only through Encounters, which counts each player's enemies. */
  threat: Map<string, number>;
  /** When each engaged player last stood within this enemy's notice, or damage or acts last passed between them. */
  engagedAt: Map<string, number>;
  /** When each of its `support` entries is next due (server ms); set as it fights, cleared when it stops. */
  supportAt?: number[];
  /** When anyone last acted on it (damage, a damage over time, a blind): it never leashes within LEASH_HOLD_MS of that. */
  actedAt: number;
  /** The dash ending a landed lunging or charging move, still being carried out along `yaw` at ENEMY_SPEED's dash. */
  dash?: { remaining: number; yaw: number };
  /**
 * The tapper: the first to act on this life. Their party holds the tap (kill XP and a loot roll each)
 * until it evades, or nobody in that party is left in its fight (`threat`), when it is free again.
 */
  owner: string | null;
  /** When the tap was last taken (server ms): a kill's fight time runs from it. */
  tappedAt: number;
  /** When its next telegraph is due: one clock for every move, set at engage and at each cast's start. */
  nextHit: number;
  /** Whether it has telegraphed yet this fight: until it has, nothing holds its target to a coming move. */
  telegraphed: boolean;
  /** A telegraph that has landed and is still being judged for the players near it (`strike`). */
  strike: { shape: NonNullable<Bot["windup"]>["shape"]; verb: string; endAt: number; waiting: string[] } | null;
  /** Its attacks an interrupt broke, by verb: until when each is skipped. */
  locked: Partial<Record<EnemyVerb, number>>;
  /** When its next auto attack is due (it waits on its target in reach, in sight and in front, never in a windup). */
  nextSwing: number;
  /** The attack winding up, and its place in its list. */
  windup?: { actionId: ActionId; endAt: number; attack: EnemyAttack; index: number; shape: NonNullable<NonNullable<Entity["cast"]>["shape"]> };
  /** Where its attack list carries on from: the one after the last it struck. */
  next: number;
  /** Its place in its attack lists: 0 the base list, n the nth phase it has entered (Enemy.phases); reset by an evade. */
  phase: number;
  /** The casts that open the phases it has just entered, in order, each waiting for its turn (each cast once). */
  transitions: EnemyAttack[];
  /** Called by `summoner` (a bot's id): it shares the fight, fades with it, and gives rewards only if summoned to. */
  add?: { summoner: string; expiresAt?: number; rewards: boolean };
  path: Vec3[];
  /** Whether `path` is one straight leg that arrives: a chase re-aims it at its target every tick (`moveBot`). */
  straight: boolean;
  /** Whether it was walking after its target last tick: it keeps after them until it is as near as it means to come. */
  closing?: boolean;
  replanAt: number;
  /** Where it stood, and what it was walking to, when a plan found no walk any nearer: not planned again until one of those changes. */
  rested?: { at: Vec3; to: Vec3; within: number; walls: BoxIndex };
  progressAt: number;
  progressPosition: Vec3;
  /** Since when every walk it planned has ended beyond its widest reach of its target (unset: one reaches, or it strikes). */
  strandedAt?: number;
  /** Since when it has stood in reach of its target, in sight (unset: closing on them, dashing, or stepping round them). */
  settledAt?: number;
  /** The place it steps round its target to, off another enemy's spot (`FAN`). */
  fan?: Vec3;
  /** Its poses, sampled when it changes. */
  history: Sample[];
  /**
 * Players its idle scan found inside its notice but out of its sight, and where it and they stood (and the walls
 * then): no new sight line until one of those changes.
 */
  unseen: Map<string, { from: Vec3; to: Vec3; walls: BoxIndex }>;
  /** A wreck's loot for each captain owed some, by slot (null once taken): their own roll of its kill loot and their quest drops. */
  loot: Map<string, (Stack | null)[]>;
  /** Whoever has its loot window open. */
  viewers: Set<string>;
  xpRecipients: Set<string>;
  /**
   * Its patrol out of a fight: the stop it is bound for (0, its spawn point; then its patrol's stops in order; a walk
   * through stops it rests no time at is bound for the one after them), and until when it rests there once it has
   * arrived (null: still on its way). A stroller rests and walks by the same clock, `look` the way it turns to look
   * about as it rests (unset: it rests as it stands), `legs` the walks left in its run after the one it is on.
   */
  beat: { stop: number; restUntil: number | null; look?: number; legs?: number };
  /** A stroller's draws (patrol.ts `strollDraws`), seeded by its spawn's id. */
  draws?: () => number;
}
/** What encounters need of a player. */
interface Combatant {
  readonly id: string;
  readonly entity: Entity;
  readonly combat: { defeated: boolean };
  /** Its recent accepted poses (`history.ts`); a lead aims from their velocity, never its client's own. */
  readonly history?: readonly Sample[];
}
interface EncounterHost {
  combatants(): Iterable<Combatant>;
  combatant(id: string): Combatant | undefined;
  /** The character's party, themselves included. */
  party(id: string): readonly string[];
  spawn(entity: Entity): void;
  despawn(id: string, reason: EntityLeaveReason): void;
  publish(entity: Entity): void;
  /** To the players in the zone; with `near`, only those within detail range of one of its points. */
  broadcast<K extends keyof ServerEvents>(op: K, d: ServerEvents[K], near?: readonly Vec3[]): void;
  /** An attack lands on a player standing on its ground, or its auto attack (`verb` its auto's) on its target. */
  attack(bot: Bot, targetId: string, now: number, verb: string): void;
  /** One of its `support` entries is due: it helps its allies. */
  support?(bot: Bot, support: NonNullable<Bot["enemy"]["support"]>[number], now: number): void;
  /** A cast that strikes no ground completed on `targetId`: what it does to a captain lands (combat.ts `enemyEffects`). */
  castLanded?(bot: Bot, attack: EnemyAttack, targetId: string, now: number): void;
  /** In [0, 1): the telegraph rhythm's rolls. */
  random(): number;
  /** Numbers its enemies' lives, spawns and casts (the shard's count). */
  readonly serial: Serial;
}

/** How long past a telegraph's landing a hit waits for the sample of its target's pose then (ms), and how far beyond its ground players are held for it (m). */
const STRIKE_GRACE_MS = 150, STRIKE_MARGIN = 6;
const LEASH_HOLD_MS = ENEMY_AGGRO.holdSeconds * 1000;
/** How long after the last damage either way a player beyond an enemy's notice plus keep margin stays in its fight (ms). */
const DISENGAGE_MS = ENEMY_AGGRO.disengageSeconds * 1000;
/** An enemy that makes no headway for this long gives up the chase and evades. */
const STUCK_MS = 5000;
/**
 * On its rounds an enemy turns at PATROL_TURN rad/s (a walker's step round on the spot plays at its authored 0.8), and
 * sets off down a stretch only once it faces within PATROL_SET_OFF rad of it, so it steps round before it walks and
 * never crabs (its gait has no sidestep), still turning the last of it as it goes; a rounded corner bends gently
 * enough to be walked on without stopping.
 */
const PATROL_TURN = 1.4, PATROL_SET_OFF = 0.1;
/**
 * Fighting or going home it turns at most this fast (rad/s, a half turn in a third of a second): quick enough to
 * keep a circling target in its front half, and drawn as a turn rather than a snap from one tick to the next.
 */
const FIGHT_TURN = 3 * Math.PI;
/**
 * Closing on its target it walks this far (m) inside its stopping range, and once it has set off it keeps after them
 * until it is within CLOSED of that: a target edging or walking away is followed at its own pace in one unbroken
 * walk, never a hop every time it leaves range, nor a creep of millimetres along a leg that turns it away from them.
 */
const APPROACH_SLACK = 0.25, CLOSED = 0.05;

const FAN = { settleMs: 500, step: 0.5 } as const;
/** An enemy whose walks end out of its widest reach of its target for this long evades, acted on or not. */
const UNREACHABLE_MS = COMBAT.unreachableSeconds * 1000;
/**
 * The cells its enemies' walks may search between them in one tick (navigation.ts `searched`). Past it only a walk
 * straight to its end is taken and any other waits for the next tick: a pack that turns for home at once, or chases a
 * captain on to a roof, plans a few walks a tick and holds no tick up. One walk's longest search is twice this.
 */
const SEARCH_BUDGET = 8000;
/** A control moves an enemy in steps of this many metres, each checked against its floor (`Encounters.displace`). */
const DISPLACE_STEP = 0.25;

/**
 * The side (m) of the floor cells standing players are bucketed in for the idle notice scan. Queries expand the
 * enemy's aggro radius by both bodies, so actors across further cell boundaries are still considered.
 */
const NOTICE_CELL = ENEMY_AGGRO.ground;
/**
 * How often a dead spawn's crowd is read and its timer advanced, ms: a second, not the 100 ms tick, so a zone's dead
 * spawns cost a handful of distance counts a second rather than ten times that.
 */
const RESPAWN_EVAL_MS = 1000;
/** A floor cell's key in the notice grid (cells within ±32768 of the origin). */
const cellKey = (x: number, z: number) => (x + 32768) * 65536 + (z + 32768);
const samePoint = (a: Vec3, b: Vec3) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
/** A player in the notice grid, with its place in the host's order (ties go to the first, as a plain scan would). */
interface Standing { order: number; player: Combatant }

/** The zone file's spawns as slots, every point one life, each without rounds strolling its kind's range. */
export function zoneSlots(spawns: readonly ZoneSpawn[]): SpawnSlot[] {
  return spawns.flatMap((spawn) => spawn.points.map((point): SpawnSlot => {
    const stroll = strollRange(CONTENT.enemies[spawn.enemy]!, point);
    return {
      id: `${spawn.id}:${point.id}`, enemyId: spawn.enemy, position: [...point.position], yaw: point.yaw, level: point.level,
      ...(point.patrol ? { patrol: point.patrol } : {}),
      ...(stroll > 0 ? { stroll } : {}),
    };
  }));
}

export class Encounters {
  readonly bots = new Map<string, Bot>();
  private readonly spawns: Spawn[] = [];
  /** Per player, how many enemies (not wrecks) are fighting them: `inCombat` without a scan. */
  private readonly foes = new Map<string, number>();
  /** This tick's players by NOTICE_CELL floor cell, built on the tick's first notice check. */
  private crowd: Map<number, Standing[]> | null = null;
  /** When the last tick ran: a pose held since before it is sampled there when it changes. */
  private tickedAt: number;
  /** What the zone's navigation had searched when this tick began (SEARCH_BUDGET). */
  private searchedBefore = 0;

  /**
 * The zone is peaceful (its `peaceful`): see the header. Fixed by the zone; tests switch it off to exercise the
 * notice, which in a peaceful zone only an aggressive boss uses.
 */
  peaceful: boolean;

  constructor(private readonly host: EncounterHost, slots: readonly SpawnSlot[], now: number, peaceful: boolean, readonly world: ZoneWorld,
    private readonly respawns = true) {
    this.peaceful = peaceful;
    this.tickedAt = now;
    for (const slot of slots) {
      const spawn: Spawn = { slot, lifeId: "", respawnAt: 0, respawnProgress: 0, respawnDue: 0, respawnCheckedAt: 0 };
      this.spawns.push(spawn);
      this.spawnLife(spawn, now);
    }
  }

  /** A living enemy (fighting or idle, not evading) by id. */
  living(id: string | undefined | null): Bot | undefined {
    const bot = this.bots.get(id ?? "");
    return bot && bot.entity.kind === "ENEMY" && !bot.entity.defeated && bot.entity.state !== "EVADING" ? bot : undefined;
  }
  /** Combat controls change a published aura and may stop an in-flight movement immediately. */
  controlChanged(b: Bot, now: number) {
    b.entity.asOf = now;
    recordChange(b.history, b.entity.motion, now, this.tickedAt);
    this.host.publish(b.entity);
  }

  /** A viewer's rights on a life: loot and kill XP (the tapper's party), quest credit (anyone in its fight). */
  tag(b: Bot, viewerId: string) {
    if (b.entity.kind === "CORPSE")
      return { loot: (b.loot.get(viewerId) ?? []).some(Boolean), xp: b.xpRecipients.has(viewerId), quest: false };
    const party = !!b.owner && this.host.party(b.owner).includes(viewerId);
    return { loot: party, xp: party, quest: b.threat.has(viewerId) };
  }
  /**
 * Whether a living enemy stands hostile toward a viewer, the one rule its nameplate and target frame read: it would
 * attack them on sight (onSight), or it is fighting them or their party. Otherwise it attacks only if attacked:
 * neutral, as every enemy but an aggressive one in a peaceful zone is until it fights them, and again once it leashes.
 */
  hostile(b: Bot, viewerId: string): boolean {
    if (b.entity.kind !== "ENEMY") return false;
    return this.onSight(b.enemy) || this.host.party(viewerId).some((member) => b.threat.has(member));
  }
  /** Whether this kind attacks on sight here: a HOSTILE kind outside a peaceful zone, or an aggressive one anywhere. */
  private onSight(enemy: Enemy) {
    return enemy.disposition === "HOSTILE" && (!this.peaceful || !!enemy.aggressive);
  }
  /** Whether the zone's peace holds this kind (the header): every kind in a peaceful zone but an aggressive one. */
  private calmed(enemy: Enemy) {
    return this.peaceful && !enemy.aggressive;
  }
  /** A party changed: each tap is read from the tapper's party as it is now (and lets go if none of it is left fighting). */
  partyChanged() {
    for (const b of this.bots.values()) {
      if (b.entity.kind !== "ENEMY" || !b.owner) continue;
      if (!this.host.party(b.owner).some((member) => b.threat.has(member))) {
        b.owner = null;
        b.entity.tapped = false;
      }
      this.host.publish(b.entity);
    }
  }

  /** Sandbox: an enemy at `position` facing `yaw`, spawned by `spawner`, which never respawns. */
  spawnDev(spawner: string, enemyId: string, level: number, position: Vec3, yaw: number, now: number): Bot {
    if (!CONTENT.enemies[enemyId]) throw new Error(`no enemy ${enemyId}`);
    enemyStats(CONTENT.enemies[enemyId]!, level);
    const spawn: Spawn = {
      slot: { id: `dev-${this.host.serial.next()}`, enemyId, position, yaw, level }, lifeId: "", respawnAt: 0, respawnProgress: 0, respawnDue: 0, respawnCheckedAt: 0, once: "DEV", spawner,
    };
    this.spawns.push(spawn);
    return this.spawnLife(spawn, now);
  }
  /**
 * Sandbox: removes every enemy `spawner` spawned, living or wrecked; on a shared dev server nobody else's sandbox,
 * and no enemy outlives the player who spawned it.
 */
  clearDev(spawner: string) {
    for (const b of this.bots.values()) if (b.spawn.once === "DEV" && b.spawn.spawner === spawner) this.remove(b);
    for (let i = this.spawns.length - 1; i >= 0; i--)
      if (this.spawns[i]!.once === "DEV" && this.spawns[i]!.spawner === spawner) this.spawns.splice(i, 1);
  }
  private remove(b: Bot) {
    this.dismiss(b);
    this.calm(b);
    if (b.spawn.once === "SUMMON" && this.spawns.includes(b.spawn)) this.spawns.splice(this.spawns.indexOf(b.spawn), 1);
    this.bots.delete(b.entity.id);
    this.host.despawn(b.entity.id, "EXPIRED");
  }
  /** Where `b`'s fight is, for its detail broadcasts: itself, and its target. */
  private scene(b: Bot): Vec3[] {
    const target = b.target ? this.host.combatant(b.target) : undefined;
    return target ? [b.entity.motion.position, target.entity.motion.position] : [b.entity.motion.position];
  }
  /**
 * `b` takes a player into its fight with no threat; a new one counts toward their enemies, and it turns hostile to
 * their party. Every `threat` entry is made here.
 */
  private join(b: Bot, id: string) {
    if (b.threat.has(id)) return;
    b.threat.set(id, 0);
    if (b.entity.kind !== "ENEMY") return;
    this.foes.set(id, (this.foes.get(id) ?? 0) + 1);
    this.host.publish(b.entity);
  }
  /** `b` lets go of a player (its stance toward them is read afresh). With nobody of its tapper's party left in its fight, it is untapped. */
  private release(b: Bot, id: string) {
    b.engagedAt.delete(id);
    if (!b.threat.delete(id) || b.entity.kind !== "ENEMY") return;
    const left = this.foes.get(id)! - 1;
    if (left) this.foes.set(id, left);
    else this.foes.delete(id);
    if (b.owner && !this.host.party(b.owner).some((member) => b.threat.has(member))) {
      b.owner = null;
      b.entity.tapped = false;
    }
    this.host.publish(b.entity);
  }
  /** `b` lets go of everyone. */
  private calm(b: Bot) {
    for (const id of b.threat.keys()) this.release(b, id);
  }

  /** A successful interruption cancels an interruptible attack and locks it out (a silence cancels it too, without the lock); defeat/evade can cancel any windup. */
  interrupt(b: Bot, reason: string, now: number) {
    if (!b.windup || ((reason === "DAMAGE" || reason === "SILENCED") && !b.windup.attack.interruptible)) return;
    if (reason === "DAMAGE") b.locked[b.windup.attack.verb] = interruptLockedUntil(b.locked[b.windup.attack.verb], now);
    this.host.broadcast("action_end", { sourceId: b.entity.id, actionId: b.windup.actionId, outcome: "CANCELLED", reason }, this.scene(b));
    b.windup = undefined;
    b.entity.cast = null;
    this.host.publish(b.entity);
  }
  /** A roll through the telegraph rhythm's spread, −1 to 1. */
  private roll(): number {
    return 2 * this.host.random() - 1;
  }
  /** One telegraph gap at the enemy's level, in ms: how long its walk home may go without headway before it gives up and resets. */
  private telegraphPeriodMs(b: Bot): number {
    return telegraphWaitMs(b.spawn.slot.level, TELEGRAPH_RHYTHM.gap);
  }
  /**
 * The enemy falls: a wreck that holds its loot for a while, and its spawn's respawn clock starts. The wreck lies on
 * the floor under it (a body killed mid-step, its height between two floors, comes down onto the one it is over).
 */
  defeat(b: Bot, now: number) {
    this.interrupt(b, "TARGET_LOST", now);
    this.dismiss(b);
    this.calm(b);
    const e = b.entity;
    e.kind = "CORPSE";
    e.defeated = true;
    e.tapped = false;
    e.inCombat = false;
    e.statuses = [];
    const [x, y, z] = e.motion.position, floor = this.world.navigation.floorUnder(e.motion.position);
    e.motion = { ...e.motion, position: [x, Number.isFinite(floor) ? floor : y, z], velocity: [0, 0, 0] };
    e.asOf = now;
    e.corpseExpiresAt = now + REMAINS.ms;
    b.unseen.clear();
    b.dash = undefined;
    e.dash = null;
    b.history.length = 0;
    b.path.length = 0;
    if (!b.spawn.once && this.respawns) {
      b.spawn.respawnDue = respawnSeconds(b.enemy.rank) * 1000;
      b.spawn.respawnProgress = 0;
      b.spawn.respawnCheckedAt = now;
      b.spawn.respawnAt = now + b.spawn.respawnDue;
    } else this.spawns.splice(this.spawns.indexOf(b.spawn), 1);
  }
  /** A wreck nothing more can be taken from clears soon. */
  emptied(b: Bot, now: number) {
    if ([...b.loot.values()].some((items) => items.some(Boolean))) return;
    b.entity.corpseExpiresAt = Math.min(b.entity.corpseExpiresAt ?? Infinity, now + REMAINS.emptiedMs);
    this.host.publish(b.entity);
  }
  /** A player enters this enemy's fight, or keeps it going: the disengage clock restarts. */
  engage(b: Bot, id: string, now: number) {
    this.join(b, id);
    b.engagedAt.set(id, now);
    this.activate(b, id, now);
  }
  /**
 * Its attack landed on a player: they are in its fight. In a peaceful zone only if they are in the party of a player
 * in it; a stranger caught on its ground is not.
 */
  struck(b: Bot, id: string, now: number) {
    if (!this.calmed(b.enemy) || [...b.threat.keys()].some((other) => this.host.party(other).includes(id))) this.engage(b, id, now);
  }
  /**
 * A captain helps one in its fight (a heal, a Barrier): `threat` more for the helper, who joins its fight but does not tap it
 * (a hostile act does: `claim`).
 */
  assist(b: Bot, playerId: string, now: number, threat: number) {
    this.engage(b, playerId, now);
    b.threat.set(playerId, b.threat.get(playerId)! + threat);
    this.host.publish(b.entity);
  }
  /**
 * A hostile act on a life: `threat` more for the actor (the damage it dealt, or COMBAT.actThreat for an act that
 * dealt none). The first taps the life for the actor and their party; everyone who acts joins its fight.
 */
  claim(b: Bot, playerId: string, now: number, threat: number) {
    b.actedAt = now;
    if (!b.owner) {
      b.owner = playerId;
      b.tappedAt = now;
      b.entity.tapped = true;
    }
    this.engage(b, playerId, now);
    b.threat.set(playerId, b.threat.get(playerId)! + threat);
    this.host.publish(b.entity);
  }
  /** A player goes (defeated, recalled, gone): every enemy forgets them. */
  forget(id: string) {
    for (const b of this.bots.values()) {
      this.release(b, id);
      b.unseen.delete(id);
    }
  }
  /** Whether any living enemy is fighting this player. */
  inCombat(id: string): boolean {
    return this.foes.has(id);
  }

  private spawnLife(spawn: Spawn, now: number): Bot {
    const enemy = CONTENT.enemies[spawn.slot.enemyId]!, { level } = spawn.slot;
    const id = `enemy-${this.host.serial.next()}`, home: Vec3 = [...spawn.slot.position];
    const shields = enemyStats(enemy, level).shields;
    const entity: Entity = {
      id, kind: "ENEMY", name: enemy.name, motion: motionAt(home, yawQuat(spawn.slot.yaw)), asOf: now, level,
      enemyId: enemy.id, ...(enemy.rank !== "NORMAL" ? { rank: enemy.rank } : {}),
      shields: { value: shields, max: shields, regenPerSecond: 0, asOf: now }, inCombat: false, defeated: false,
      cast: null, dash: null, statuses: [], state: "IDLE", tapped: false,
    };
    const draws = spawn.slot.stroll ? strollDraws(spawn.slot.id) : undefined;
    const b: Bot = {
      entity, enemy, spawn, home, post: home, target: null, threat: new Map(), engagedAt: new Map(), actedAt: -Infinity, owner: null, tappedAt: now,
      nextHit: 0, telegraphed: false, strike: null, locked: {}, next: 0, phase: 0, transitions: [], nextSwing: 0, path: [], straight: false, replanAt: 0, progressAt: now, progressPosition: home, history: [],
      unseen: new Map(), loot: new Map(), viewers: new Set(), xpRecipients: new Set(),
      // A new life rests at its spawn point before setting out on its rounds or its first stroll.
      beat: { stop: 0, restUntil: now + this.homeRest(spawn.slot, draws) }, ...(draws ? { draws } : {}),
    };
    this.bots.set(id, b);
    spawn.lifeId = id;
    spawn.respawnAt = 0;
    spawn.respawnProgress = 0;
    spawn.respawnDue = 0;
    record(b.history, entity.motion, now);
    this.host.spawn(entity);
    return b;
  }
  private evade(b: Bot, now: number) {
    // An add has no home to go to: it fades with the fight it was called into.
    if (b.add) return this.remove(b);
    this.interrupt(b, "TARGET_LOST", now);
    this.dismiss(b);
    const e = b.entity;
    e.state = "EVADING";
    e.inCombat = false;
    e.tapped = false;
    e.statuses = [];
    // Its shields climb as it walks, full as it reaches its post on a straight walk (and set full there whatever the walk).
    const { value, max } = e.shields!, walk = Math.hypot(e.motion.position[0] - b.post[0], e.motion.position[2] - b.post[2]) / ENEMY_SPEED.run;
    e.shields = { value, max, regenPerSecond: (max - value) / Math.max(walk, autoIntervalSeconds(b.enemy)), asOf: now };
    this.calm(b);
    b.dash = undefined;
    e.dash = null;
    b.target = null;
    b.owner = null;
    b.path.length = 0;
    b.replanAt = now;
    b.progressAt = now;
    b.nextHit = 0;
    this.host.publish(e);
  }
  /** Switches it on against `targetId`; `assisting` when it answers another's call, so it calls nobody itself. */
  private activate(b: Bot, targetId: string, now: number, assisting = false) {
    if (b.entity.state !== "IDLE") return;
    // One on its rounds is leashed to where it stands on them now, and comes back here.
    if (b.spawn.slot.patrol) b.post = [...b.entity.motion.position] as Vec3;
    b.entity.state = "ACTIVE";
    b.entity.inCombat = true;
    this.join(b, targetId);
    b.unseen.clear();
    b.engagedAt.set(targetId, now);
    b.target = targetId;
    b.path.length = 0;
    b.replanAt = 0;
    b.progressAt = now;
    b.strandedAt = undefined;
    // Its first wind-up comes at the rhythm's opener; an interruption's lock has lapsed.
    b.nextHit = now + telegraphWaitMs(b.spawn.slot.level, TELEGRAPH_RHYTHM.opener, this.roll());
    b.locked = {};
    b.next = 0;
    b.phase = 0;
    b.transitions = [];
    b.telegraphed = false;
    // Its first attack is its telegraphed one; a swing comes due as if it had just rested, should that not reach.
    b.nextSwing = now + autoIntervalSeconds(b.enemy) * 500;
    this.host.publish(b.entity);
    if (!assisting) this.callAssistance(b, targetId, now);
  }

  private callAssistance(b: Bot, targetId: string, now: number) {
    if (!this.onSight(b.enemy)) return;
    const at = b.entity.motion.position, eye = sightOrigin(at, true), radius = combatRadius(b.entity);
    for (const other of this.bots.values()) {
      if (other === b || other.entity.kind !== "ENEMY" || other.entity.state !== "IDLE" || other.enemy.faction !== b.enemy.faction || !this.onSight(other.enemy)) continue;
      const there = other.entity.motion.position;
      if (bodyDistance(at, there, radius, combatRadius(other.entity)) <= ENEMY_AGGRO.assist * ENEMY_AGGRO.ground + 1e-6 && lineOfSight(eye, targetAnchor(there, true), this.world.ground.index))
        this.activate(other, targetId, now, true);
    }
  }
  /** This tick's living player positions, built on the first respawn question and dropped at the tick's end. */
  private livingPositions: Vec3[] | null = null;
  /** Living players within `RESPAWN_CROWD_RADIUS` of `at`: the crowd that speeds a dead spawn's timer. */
  private crowdAt(at: Vec3): number {
    if (!this.livingPositions) {
      this.livingPositions = [];
      for (const { entity, combat } of this.host.combatants()) if (!combat.defeated) this.livingPositions.push(entity.motion.position);
    }
    let n = 0;
    for (const position of this.livingPositions) if (distance(at, position) <= RESPAWN_CROWD_RADIUS) n++;
    return n;
  }
  /**
 * Advances every dead spawn's timer by the time since its last check, weighted by the crowd standing at its spawn
 * point now (an elite's or a boss's never is): a crowd arriving mid-timer speeds it up, one leaving slows it back. No rule holds a
 * spawn back for the players standing on it. Returns the spawns whose time is done, to be brought back.
 */
  private dueRespawns(now: number): Spawn[] {
    const due: Spawn[] = [];
    for (const spawn of this.spawns) {
      if (!spawn.respawnAt) continue;
      const elapsed = now - spawn.respawnCheckedAt;
      if (elapsed < RESPAWN_EVAL_MS) continue;
      spawn.respawnCheckedAt = now;
      const rank = CONTENT.enemies[spawn.slot.enemyId]!.rank, rate = respawnRate(RANKS[rank].crowd ? this.crowdAt(spawn.slot.position) : 0, rank);
      spawn.respawnProgress += elapsed * rate;
      if (spawn.respawnProgress >= spawn.respawnDue) due.push(spawn);
      else spawn.respawnAt = now + (spawn.respawnDue - spawn.respawnProgress) / rate;
    }
    return due;
  }
  /** This tick's grid candidates within the enemy's clear-space notice, including both bodies on the floor plane. */
  private *standingNear(at: Vec3, radius: number, aggroRange: number): Generator<Standing> {
    if (!this.crowd) {
      this.crowd = new Map();
      let order = 0;
      for (const player of this.host.combatants()) {
        const [x, , z] = player.entity.motion.position, key = cellKey(Math.floor(x / NOTICE_CELL), Math.floor(z / NOTICE_CELL));
        const cell = this.crowd.get(key);
        if (cell) cell.push({ order: order++, player });
        else this.crowd.set(key, [{ order: order++, player }]);
      }
    }
    const reach = aggroRange + radius + RADIUS + 1e-6;
    const minX = Math.floor((at[0] - reach) / NOTICE_CELL), maxX = Math.floor((at[0] + reach) / NOTICE_CELL);
    const minZ = Math.floor((at[2] - reach) / NOTICE_CELL), maxZ = Math.floor((at[2] + reach) / NOTICE_CELL);
    for (let x = minX; x <= maxX; x++)
      for (let z = minZ; z <= maxZ; z++) {
        const cell = this.crowd.get(cellKey(x, z));
        if (cell) yield* cell;
      }
  }
  /**
   * A telegraph lands at `endAt`, judged for each player near it on their own timeline: where their latest samples show
   * they stood at that moment (a dodge made on screen counts), waiting up to `STRIKE_GRACE_MS` for the sample that
   * covers it, and judged on the latest pose if none comes. A player with no pose history is judged where they stand.
   */
  private strike(b: Bot, shape: NonNullable<Bot["windup"]>["shape"], verb: string, endAt: number, now: number) {
    const reach = (shape.kind === "LINE" ? shape.length : shape.radius) + STRIKE_MARGIN, waiting: string[] = [];
    for (const { id, entity, combat } of this.host.combatants())
      if (!combat.defeated && distance(entity.motion.position, shape.origin) <= reach) waiting.push(id);
    b.strike = { shape, verb, endAt, waiting };
    this.resolveStrike(b, now);
  }
  private resolveStrike(b: Bot, now: number) {
    const strike = b.strike!;
    for (let i = strike.waiting.length - 1; i >= 0; i--) {
      const player = this.host.combatant(strike.waiting[i]!);
      if (!player || player.combat.defeated) { strike.waiting.splice(i, 1); continue; }
      const history = player.history, last = history?.at(-1);
      let position: Vec3 | null = player.entity.motion.position;
      if (last) {
        position = positionAtStamp(history!, strike.endAt);
        if (!position && now < strike.endAt + STRIKE_GRACE_MS) continue;
        position ??= last.motion.position;
      }
      strike.waiting.splice(i, 1);
      if (insideTelegraph(strike.shape, position) && lineOfSight(sightOrigin(strike.shape.origin, true), targetAnchor(position), this.world.ground.index))
        this.host.attack(b, player.id, now, strike.verb);
    }
    if (!strike.waiting.length) b.strike = null;
  }
  /**
 * Whom `b` attacks next: the player in its fight with the most threat, though `current` holds until another's passes
 * COMBAT.threatSwitch × its own (the first to join wins a tie). A hostile enemy first takes the players in its notice
 * and its sight into its fight, with no threat; in a peaceful zone only those in the party of a player in its fight.
 */
  private pick(b: Bot, current: string | null, now: number): string | null {
    if (b.enemy.disposition === "HOSTILE" && b.entity.state === "ACTIVE") {
      const at = b.entity.motion.position, eye = sightOrigin(at, true), radius = combatRadius(b.entity);
      const base = b.enemy.aggroRange ?? ENEMY_AGGRO.ground, level = b.spawn.slot.level;
      let parties: Set<string> | null = null;
      for (const { player } of this.standingNear(at, radius, notice("ground", base, level, 1))) {
        const to = player.entity.motion.position;
        if (!player.combat.defeated && !b.threat.has(player.id) &&
          bodyDistance(at, to, radius, combatRadius(player.entity)) <= notice("ground", base, level, player.entity.level ?? 1) + 1e-6 &&
          (!this.calmed(b.enemy) || (parties ??= new Set([...b.threat.keys()].flatMap((id) => this.host.party(id)))).has(player.id)) &&
          lineOfSight(eye, targetAnchor(to), this.world.ground.index)) {
          this.join(b, player.id);
          b.engagedAt.set(player.id, now);
        }
      }
    }
    // A taunt holds it on the taunter while it lasts, whatever the threat.
    const taunt = b.entity.statuses?.find(status => status.endsAt > now && statusRule(status.id)?.taunts && b.threat.has(status.sourceId));
    if (taunt) return taunt.sourceId;
    let top = current, most = current ? COMBAT.threatSwitch * b.threat.get(current)! : -1;
    for (const [id, threat] of b.threat)
      if (threat > most) {
        top = id;
        most = threat;
      }
    return top;
  }

  tick(now: number, dt: number) {
    this.crowd = null;
    this.searchedBefore = this.world.navigation.searched;
    for (const b of [...this.bots.values()]) {
      if (!this.bots.has(b.entity.id)) continue;
      const e = b.entity;
      // An add fades when its lifetime is up.
      if (b.add?.expiresAt !== undefined && now >= b.add.expiresAt && e.kind === "ENEMY") {
        this.remove(b);
        continue;
      }
      if (e.kind === "CORPSE") {
        if (now >= e.corpseExpiresAt!) this.remove(b);
        continue;
      }
      if (b.strike) this.resolveStrike(b, now);
      // Periodic damage owns its final tick; all other auras expire on their exact deadlines.
      if (e.statuses!.some(status => status.endsAt <= now && status.id !== "DOT")) {
        e.statuses = e.statuses!.filter(status => status.id === "DOT" || status.endsAt > now);
        this.host.publish(e);
      }
      const incapacitated = !!statusWith(e, "incapacitates", now);
      this.supportAllies(b, incapacitated, now);
      const before = e.motion;
      if (e.state === "EVADING") this.walkHome(b, now, dt);
      else this.fight(b, now, dt, incapacitated);
      if (!this.bots.has(e.id)) continue;
      // Only a changed pose is news: a still enemy keeps its motion, its asOf and its history as they were.
      if (samePose(before, e.motion)) e.motion = before;
      else {
        e.asOf = now;
        recordChange(b.history, e.motion, now, this.tickedAt);
      }
    }
    for (const spawn of this.dueRespawns(now)) this.spawnLife(spawn, now);
    this.crowd = null;
    this.livingPositions = null;
    this.tickedAt = now;
  }
  /** An enemy fighting (and not held) does what its `support` says for its allies, each entry when its clock comes round. */
  private supportAllies(b: Bot, held: boolean, now: number) {
    const support = b.enemy.support;
    if (!support) return;
    if (b.entity.state !== "ACTIVE" || held || statusWith(b.entity, "silences", now)) {
      b.supportAt = undefined;
      return;
    }
    const due = b.supportAt ??= support.map(() => now);
    for (const [index, entry] of support.entries()) if (now >= due[index]!) {
      due[index] = now + entry.every * 1000;
      this.host.support?.(b, entry, now);
    }
  }
  /**
 * Back to its post at the return speed; one that makes no headway for an attack period is set down there at once. There,
 * it holds untargetable until its shields have climbed back to full (evade times that climb), so the bar never jumps to full.
 */
  private walkHome(b: Bot, now: number, dt: number) {
    const e = b.entity, rounds = b.spawn.slot.patrol;
    if (distance(e.motion.position, b.post) >= 0.1 && now - b.progressAt < this.telegraphPeriodMs(b)) {
      this.moveBot(b, b.post, ENEMY_SPEED.run, now, dt);
      return;
    }
    // Back on its rounds it faces as it came; at its spawn point, as it was set down.
    e.motion = motionAt(b.post, rounds ? e.motion.orientation : yawQuat(b.spawn.slot.yaw));
    if (resourceAt(e.shields!, now) < e.shields!.max) return;
    e.state = "IDLE";
    e.shields = { ...e.shields!, value: e.shields!.max, regenPerSecond: 0, asOf: now };
    b.progressPosition = [...b.post];
    // Its rounds carry on from where the fight took it off them: the rest it was taking, taken again, or the walk on
    // to the stop it was bound for, planned afresh. A stroller's start again from its spawn point, after the rest there.
    if (!rounds) b.beat = { stop: 0, restUntil: now + this.homeRest(b.spawn.slot, b.draws) };
    else if (b.beat.restUntil !== null) b.beat.restUntil = now + roundStop(rounds, b.home, b.spawn.slot.yaw, b.beat.stop).rest * 1000;
    b.path.length = 0;
    b.replanAt = 0;
    this.host.publish(e);
  }
  /** The rest (ms) a life takes at its spawn point before it sets out: its patrol's pause, or a stroller's drawn rest. */
  private homeRest(slot: SpawnSlot, draws: (() => number) | undefined): number {
    return slot.patrol ? slot.patrol.pause * 1000 : draws ? between(STROLL.rest, draws) * 1000 : 0;
  }
  /**
 * Out of a fight, on its rounds (SpawnPoint `patrol`): it rests at the stop it reached, turned to that stop's yaw,
 * then plans the walk on once (replanAt Infinity marks it planned): through every stop it rests no time at, round
 * their corners, to the next it rests at (patrol.ts `patrolWalk`). It walks it as `tread` says. Without a patrol it
 * strolls (`stroll`).
 */
  private patrol(b: Bot, now: number, dt: number) {
    const e = b.entity, patrol = b.spawn.slot.patrol, beat = b.beat;
    e.motion = { ...e.motion, velocity: [0, 0, 0] };
    if (!patrol) return this.stroll(b, now, dt);
    if (beat.restUntil !== null) {
      const { yaw } = roundStop(patrol, b.home, b.spawn.slot.yaw, beat.stop);
      if ((yaw !== undefined && !this.turnToward(b, yaw, dt, 0, PATROL_TURN)) || now < beat.restUntil) return;
      // With nobody near it sleeps where it rests, its rounds held: no walk is planned or trodden for nobody to see.
      if (!this.anyoneWithin(e.motion.position, WAKE_RANGE)) {
        beat.restUntil = now + WAKE_CHECK_MS;
        return;
      }
      beat.stop = (beat.stop + 1) % (patrol.stops.length + 1);
      beat.restUntil = null;
      b.replanAt = 0;
      return;
    }
    if (b.replanAt !== Infinity) {
      const walk = patrolWalk(this.world.navigation, e.motion.position, patrol, b.home, b.spawn.slot.yaw, beat.stop);
      b.path = walk.path;
      beat.stop = walk.bound;
      b.replanAt = Infinity;
    }
    this.tread(b, now, dt);
    if (!b.path.length) beat.restUntil = now + roundStop(patrol, b.home, b.spawn.slot.yaw, beat.stop).rest * 1000;
  }
  /**
   * Out of a fight without rounds (SpawnSlot `stroll`): it rests where it stands. A rest now and then ends in a turn on
   * the spot to look about and a further rest (STROLL `lookShare`), else in a run of walks (STROLL `legs`), each straight
   * to a point within its range of its spawn point (patrol.ts `strollTo`), trodden as on its rounds, then a rest. A rest
   * with nobody near holds as a patrol's does. Without a range it stands.
   */
  private stroll(b: Bot, now: number, dt: number) {
    const e = b.entity, beat = b.beat, draws = b.draws, range = b.spawn.slot.stroll;
    if (!draws || !range) return;
    if (beat.restUntil !== null) {
      if ((beat.look !== undefined && !this.turnToward(b, beat.look, dt, 0, PATROL_TURN)) || now < beat.restUntil) return;
      if (!this.anyoneWithin(e.motion.position, WAKE_RANGE)) {
        beat.restUntil = now + WAKE_CHECK_MS;
        return;
      }
      // Never two looks running: a look's rest ends in a run.
      if (beat.look === undefined && draws() < STROLL.lookShare) {
        beat.look = quatYaw(e.motion.orientation) + (draws() < 0.5 ? -1 : 1) * between(STROLL.look, draws);
        beat.restUntil = now + between(STROLL.lookRest, draws) * 1000;
        return;
      }
      beat.look = undefined;
      beat.legs = Math.floor(between([STROLL.legs[0], STROLL.legs[1] + 1], draws));
    } else {
      this.tread(b, now, dt);
      if (b.path.length) return;
    }
    // On to the run's next walk, or a rest once the run is done or no walk is found.
    const to = beat.legs ? strollTo(this.world.navigation, e.motion.position, b.home, range, draws) : null;
    if (!to) {
      beat.legs = undefined;
      beat.restUntil = now + between(STROLL.rest, draws) * 1000;
      return;
    }
    beat.legs! -= 1;
    beat.restUntil = null;
    // Planned here: a straight walk that arrives, never replanned (replanAt Infinity).
    b.path = [to];
    b.replanAt = Infinity;
  }
  /**
 * Walks a planned walk out of a fight at the enemy walk, turning onto each stretch at PATROL_TURN and walking only
 * while it faces within PATROL_SET_OFF of it. A walk cut short (a stretch it cannot tread) ends where it stands.
 */
  private tread(b: Bot, now: number, dt: number) {
    const next = b.path[0], at = b.entity.motion.position;
    if (!next) return;
    const facing = Math.hypot(next[0] - at[0], next[2] - at[2]) < 1e-6 ||
      this.turnToward(b, Math.atan2(next[0] - at[0], next[2] - at[2]), dt, PATROL_SET_OFF, PATROL_TURN);
    // Planned already (replanAt Infinity), the walk's end only names where it is bound.
    this.moveBot(b, b.path.at(-1)!, facing ? ENEMY_SPEED.walk : 0, now, dt, 0, false);
  }
  /** Whether any player stands within `range` metres of `at` on the floor plane. */
  private anyoneWithin(at: Vec3, range: number): boolean {
    for (const player of this.host.combatants()) {
      const [x, , z] = player.entity.motion.position;
      if ((x - at[0]) ** 2 + (z - at[2]) ** 2 <= range * range) return true;
    }
    return false;
  }
  /** Turns `b` toward `yaw` by at most `rate` × `dt`; whether it then faces within `within` rad of it. */
  private turnToward(b: Bot, yaw: number, dt: number, within: number, rate: number) {
    const e = b.entity, from = quatYaw(e.motion.orientation), off = Math.atan2(Math.sin(yaw - from), Math.cos(yaw - from));
    const step = Math.min(Math.abs(off), rate * dt);
    if (step > 0) e.motion = { ...e.motion, orientation: yawQuat(from + Math.sign(off) * step) };
    return Math.abs(off) - step <= within + 1e-9;
  }
  private fight(b: Bot, now: number, dt: number, incapacitated: boolean) {
    const e = b.entity, radius = combatRadius(e), aggroRange = b.enemy.aggroRange ?? ENEMY_AGGRO.ground;
    // Acted on lately, it does not leash.
    const held = now - b.actedAt < LEASH_HOLD_MS;
    // A player within its notice plus the keep margin stays in the fight; one beyond it is let go once disengageSeconds have passed since
    // damage either way (or since they joined).
    for (const id of b.threat.keys()) {
      const player = this.host.combatant(id);
      if (!player || player.combat.defeated) {
        this.release(b, id);
        continue;
      }
      const kept = bodyDistance(e.motion.position, player.entity.motion.position, radius, combatRadius(player.entity)) <= aggroRange + ENEMY_AGGRO.keep * ENEMY_AGGRO.ground + 1e-6;
      if (kept) b.engagedAt.set(id, now);
      else if (now - (b.engagedAt.get(id) ?? now) >= DISENGAGE_MS) this.release(b, id);
    }
    if (e.state === "IDLE" && !b.threat.size && this.onSight(b.enemy)) {
      // The nearest player in its notice (by their level against its own) and its sight; a sight line already found
      // blocked is not cast again until it, they or the walls move.
      const at = e.motion.position, level = b.spawn.slot.level;
      let nearest: Standing | null = null, nearestDistance = Infinity;
      for (const standing of this.standingNear(at, radius, notice("ground", aggroRange, level, 1))) {
        const { id, entity, combat } = standing.player;
        if (combat.defeated) continue;
        const to = entity.motion.position, span = bodyDistance(at, to, radius, combatRadius(entity));
        if (span > notice("ground", aggroRange, level, entity.level ?? 1) + 1e-6 || span > nearestDistance ||
          (span === nearestDistance && standing.order > nearest!.order)) continue;
        const unseen = b.unseen.get(id);
        if (unseen && unseen.walls === this.world.ground.index && samePoint(unseen.from, at) && samePoint(unseen.to, to)) continue;
        if (lineOfSight(sightOrigin(at, true), targetAnchor(to), this.world.ground.index)) {
          nearest = standing;
          nearestDistance = span;
        } else b.unseen.set(id, { from: [...at], to: [...to], walls: this.world.ground.index });
      }
      if (nearest) this.activate(b, nearest.player.id, now);
    }
    // Its health decides its phase, once and for good until it evades: a new list, and perhaps a cast to open it.
    if (e.state === "ACTIVE" && b.enemy.phases) {
      const phase = phaseFor(b.enemy, resourceAt(e.shields!, now) / e.shields!.max, b.phase);
      if (phase !== b.phase) this.enterPhase(b, phase);
    }
    // A new target only as a telegraph can start (any time before its first), or when its target has left its fight; never mid-windup or mid-dash.
    const current = b.target && b.threat.has(b.target) ? b.target : null;
    const ready = !b.windup && !b.dash && !incapacitated && (now >= b.nextHit || !b.telegraphed);
    const target = ready || !current ? this.pick(b, current, now) : current;
    if (!target) {
      if (e.state === "ACTIVE") this.evade(b, now);
      else this.patrol(b, now, dt);
      return;
    }
    const immobilized = !!statusWith(e, "immobilizes", now), silenced = !!statusWith(e, "silences", now);
    if (immobilized && b.dash) this.halt(b);
    if (b.dash) {
      b.settledAt = undefined;
      return this.carryDash(b, now, dt);
    }
    if (b.target !== target) {
      b.target = target;
      b.path.length = 0;
      b.replanAt = 0;
      b.progressAt = now;
      b.strandedAt = undefined;
      b.settledAt = undefined;
    }
    const p = this.host.combatant(target)!, at = p.entity.motion.position;
    // In the air its target is chased over the floor under them, and reached anywhere from their feet down to it.
    const under = this.world.ground.groundHeight(at), ground: Vec3 = under > -Infinity && under < at[1] ? [at[0], under, at[2]] : at;
    const rise = jumpRise(this.world.ground.gravity), feet = reachedOver(at, under, rise, e.motion.position[1]);
    const targetRadius = combatRadius(p.entity), reach = distance(e.motion.position, feet), bodies = radius + targetRadius;
    const sight = this.clearShots(e.motion.position, at);
    if (!held && Math.hypot(e.motion.position[0] - b.post[0], e.motion.position[2] - b.post[2]) >= aggroRange * ENEMY_AGGRO.leashMultiplier - 1e-6)
      return this.evade(b, now);
    const speed = speedAfter(ENEMY_SPEED.run, e, now);
    // A due attack's ground is the approach goal even when autos or another attack already reach. Between telegraphs it
    // need only close to its auto's clear-space reach. Clearance never determines cast eligibility.
    const attacks = { attacks: phaseAttacks(b.enemy, b.phase) };
    const due = nextEnemyAttack(attacks, 0, b.next, now, b.nextHit, b.locked)?.attack, autoClear = autoReach(b.enemy);
    const autoReachCentre = autoClear + bodies;
    const stoppingRange = due ? Math.max(0, Math.min(attackReach(due) - RADIUS, autoReachCentre)) : autoReachCentre;
    const approach = Math.max(0, stoppingRange - APPROACH_SLACK);
    const stopped = reach <= (b.closing ? approach + CLOSED : stoppingRange) + 1e-6;
    const widest = enemyReach(b.enemy);
    if (sight && (bodyDistance(e.motion.position, feet, radius, targetRadius) <= autoClear + 1e-6 ||
      Math.hypot(e.motion.position[0] - at[0], e.motion.position[2] - at[2]) <= widest)) b.strandedAt = undefined;
    if (!b.windup && !immobilized && (!stopped || !sight)) {
      this.endFan(b);
      b.settledAt = undefined;
      const end = this.moveBot(b, ground, sight ? Math.min(speed, Math.max(0, reach - approach) / dt) : speed, now, dt, sight ? approach : 0, true, true);
      // Only a walk that carried it on is kept up: held where the floors end, it stands and fights from its range.
      b.closing = !!(e.motion.velocity[0] || e.motion.velocity[2]);
      // Every walk it has planned for UNREACHABLE_MS ends out of its widest reach (its target stands on something it
      // cannot climb, beyond it): it lets them go, held or not, and evades if that leaves nobody in its fight.
      if (end && (bodyDistance(end, reachedOver(at, under, rise, end[1]), radius, targetRadius) <= autoClear + 1e-6 ||
        Math.hypot(end[0] - at[0], end[2] - at[2]) <= widest)) b.strandedAt = undefined;
      else if (end && now - (b.strandedAt ??= now) >= UNREACHABLE_MS) {
        b.strandedAt = undefined;
        this.release(b, target);
        if (!b.threat.size) this.evade(b, now);
        return;
      }
    } else if (b.fan && b.path.length && !b.windup && !immobilized && !incapacitated) {
      // Stepping round its target, at the walk; anything that clears its walk (a control, a new target) or holds it ends it.
      b.closing = false;
      this.moveBot(b, b.fan, speedAfter(ENEMY_SPEED.walk, e, now), now, dt);
      b.progressAt = now;
      if (!b.path.length) {
        this.endFan(b);
        b.settledAt = now;
      }
    } else {
      b.closing = false;
      e.motion = { ...e.motion, velocity: [0, 0, 0] };
      b.progressAt = now;
      this.endFan(b);
      b.settledAt ??= now;
      if (!b.windup && !incapacitated && !immobilized && now - b.settledAt >= FAN.settleMs) this.fanOut(b, at, radius, now);
    }
    // Every attack's ground locks at cast start; until then, standing, it turns to its target (moving, its walk turns
    // it to where it goes).
    if (!b.windup && !incapacitated && !e.motion.velocity[0] && !e.motion.velocity[2])
      this.turnToward(b, Math.atan2(at[0] - e.motion.position[0], at[2] - e.motion.position[2]), dt, 0, FIGHT_TURN);
    if (b.windup && !incapacitated && now >= b.windup.endAt) {
      const action = b.windup, { attack } = action;
      b.windup = undefined;
      e.cast = null;
      if (!attack.groundless) this.strike(b, action.shape, attack.verb, action.endAt, now);
      this.host.broadcast("action_end", { sourceId: e.id, actionId: action.actionId, outcome: "COMPLETE" }, this.scene(b));
      // An opening cast belongs to no list (its index is -1): the list carries on from where it was.
      if (action.index >= 0) b.next = (action.index + 1) % phaseAttacks(b.enemy, b.phase).length;
      if (attack.summon) this.summon(b, attack.summon, target, now);
      if (attack.self || attack.groundless) this.host.castLanded?.(b, attack, target, now);
      // The attack's last phase, its dash along its ground, goes out with the end of its windup.
      const dash = attack.dash;
      if (dash && !immobilized) {
        b.dash = { remaining: dash, yaw: action.shape.yaw };
        e.dash = { abilityId: attack.verb, startAt: now, endAt: now + dash / ENEMY_SPEED.dash * 1000 };
        // A walk planned from where it stood does not hold from where the dash leaves it.
        b.path.length = 0;
        b.replanAt = 0;
      }
      this.host.publish(e);
    } else if (!b.windup && !incapacitated && !silenced && sight) {
      const opening = b.transitions[0];
      if (now >= b.nextHit || opening) {
        // One clock gates every telegraph: the next attack in its list that reaches and is not locked out. A phase's opening cast goes first, at once.
        const next = opening ? { attack: opening, index: -1 } : nextEnemyAttack(attacks, Math.hypot(e.motion.position[0] - at[0], e.motion.position[2] - at[2]),
          b.next, now, b.nextHit, b.locked), move = next?.attack;
        // The ground locks at wind-up start, aimed where the target will be at impact if it carries on; it never moves.
        const seconds = move ? windupSeconds(b.enemy, move) : 0;
        const lead = fitLead(p.history ?? [], e.motion.position, now, now + seconds * 1000)
          ?? { yaw: Math.atan2(at[0] - e.motion.position[0], at[2] - e.motion.position[2]), point: at };
        // A lobbed attack's ground lies on the captain, brought within its reach of the enemy; any other on the enemy itself.
        const shape = move && (move.placed !== undefined ? laidAt(attackGround(move), e.motion.position, lead.point, move.placed, lead.yaw)
          : { ...attackGround(move), origin: [...e.motion.position] as Vec3, yaw: lead.yaw });
        if (next && shape && (opening || insideTelegraph(shape, lead.point))) {
          if (opening) b.transitions.shift();
          e.motion = { ...e.motion, orientation: yawQuat(lead.yaw) };
          this.cast(b, { actionId: this.host.serial.action(), abilityId: next.attack.verb, targetId: target, startAt: now, endAt: now + seconds * 1000, mobile: false, shape }, next);
        }
      }
    }
    // Its auto, due: on its target within its reach (from where it stands now), in its sight and its front half.
    const { auto } = b.enemy;
    if (now >= b.nextSwing && !b.windup && !incapacitated &&
      bodyDistance(e.motion.position, reachedOver(at, under, rise, e.motion.position[1]), radius, targetRadius) <= autoClear + 1e-6 &&
      facingTarget(e.motion.position, e.motion.orientation, at) &&
      lineOfSight(sightOrigin(e.motion.position, true), targetAnchor(at), this.world.ground.index)) {
      b.nextSwing = now + autoIntervalSeconds(b.enemy) * 1000;
      this.host.attack(b, target, now, auto.verb);
    }
    if (!held && now - b.progressAt >= STUCK_MS) this.evade(b, now);
  }
  /** Whether both shots between an enemy at `from` and its target at `at` are clear: it can hit them, and they can fight back. */
  private clearShots(from: Vec3, at: Vec3): boolean {
    const walls = this.world.ground.index;
    return lineOfSight(sightOrigin(at), targetAnchor(from, true), walls) && lineOfSight(sightOrigin(from, true), targetAnchor(at), walls);
  }
  /**
   * `b`, settled in reach of its target at `at` on a spot a Boss or an enemy no later than it holds, fighting them, steps
   * round them (`FAN`): along the ring at its own distance, to the nearest place clear of the others' bodies that it
   * can walk to with both shots clear, the way drawn first when both ways are as near. With no such place it stays.
   */
  private fanOut(b: Bot, at: Vec3, radius: number, now: number) {
    if (b.enemy.rank === "BOSS") return;
    const position = b.entity.motion.position;
    // Where each other enemy fighting this target stands, or is stepping to.
    const taken: { at: Vec3; radius: number }[] = [];
    let crowded = false;
    for (const other of this.bots.values()) {
      const o = other.entity;
      if (other === b || o.kind !== "ENEMY" || o.state !== "ACTIVE" || other.target !== b.target) continue;
      const r = combatRadius(o);
      if (other.fan) taken.push({ at: other.fan, radius: r });
      else if (other.settledAt !== undefined) {
        taken.push({ at: o.motion.position, radius: r });
        crowded ||= (other.enemy.rank === "BOSS" || other.settledAt <= b.settledAt!) && distance(o.motion.position, position) < Math.max(radius, r);
      }
    }
    if (!crowded) return;
    // Whatever comes of it, it settles afresh: a ring with no place left is not searched again every tick.
    b.settledAt = now;
    const nav = this.world.navigation, span = Math.hypot(position[0] - at[0], position[2] - at[2]);
    if (span < 1e-6) return;
    const bearing = Math.atan2(position[0] - at[0], position[2] - at[2]);
    const step = 2 * Math.asin(Math.min(1, FAN.step * radius / (2 * span))), first = this.host.random() < 0.5 ? -1 : 1;
    // The walks either way round, grown a step at a time; each ends for good where the floor or a wall stops it.
    const walks = [first, -first].map(way => ({ way, path: [] as Vec3[], open: true }));
    for (let k = 1; k * step <= Math.PI && walks.some(walk => walk.open); k++) for (const walk of walks) {
      if (!walk.open) continue;
      const yaw = bearing + walk.way * k * step, from = walk.path.at(-1) ?? position;
      const spot: Vec3 = [at[0] + Math.sin(yaw) * span, from[1], at[2] + Math.cos(yaw) * span];
      spot[1] = nav.floorUnder(spot);
      if (!Number.isFinite(spot[1]) || !nav.walkSegment(from, spot)) {
        walk.open = false;
        continue;
      }
      walk.path.push(spot);
      if (taken.some(other => Math.hypot(spot[0] - other.at[0], spot[2] - other.at[2]) < radius + other.radius) || !this.clearShots(spot, at)) continue;
      b.fan = spot;
      b.path = walk.path;
      b.straight = false;
      // Planned here: one walk round the ring, never replanned until it ends (`endFan`).
      b.replanAt = Infinity;
      b.settledAt = undefined;
      return;
    }
  }
  /** Ends `b`'s walk round its target, leaving its next walk to be planned afresh. */
  private endFan(b: Bot) {
    if (!b.fan) return;
    b.fan = undefined;
    b.path.length = 0;
    b.replanAt = 0;
  }
  /**
   * Clamp each actual path leg, not the chord across a tick's corners, so a leash stop cannot cut into geometry. Only a
   * fight is leashed: its rounds are as long as they were laid out.
   */
  private limitLeash(b: Bot, from: Vec3, to: Vec3, now: number): boolean {
    const home = b.post, leash = (b.enemy.aggroRange ?? ENEMY_AGGRO.ground) * ENEMY_AGGRO.leashMultiplier;
    if (b.entity.state !== "ACTIVE" || now - b.actedAt < LEASH_HOLD_MS ||
      Math.hypot(to[0] - home[0], to[2] - home[2]) <= leash) return false;
    const fx = from[0] - home[0], fz = from[2] - home[2], dx = to[0] - from[0], dz = to[2] - from[2];
    const a = dx * dx + dz * dz, half = fx * dx + fz * dz, c = fx * fx + fz * fz - leash * leash;
    const t = a > 0 ? Math.max(0, Math.min(1, (-half + Math.sqrt(Math.max(0, half * half - a * c))) / a)) : 0;
    for (let i = 0; i < 3; i++) to[i] = from[i]! + (to[i]! - from[i]!) * t;
    return true;
  }
  private cast(b: Bot, action: NonNullable<Entity["cast"]> & { shape: NonNullable<NonNullable<Entity["cast"]>["shape"]> },
    { attack, index }: { attack: EnemyAttack; index: number }) {
    b.telegraphed = true;
    // The next wind-up starts a quiet gap after this one's hit lands.
    b.nextHit = action.endAt + telegraphWaitMs(b.spawn.slot.level, TELEGRAPH_RHYTHM.gap, this.roll());
    b.windup = { actionId: action.actionId, endAt: action.endAt, attack, index, shape: action.shape };
    // A cast that lays no ground goes out without one: the client draws nothing and the cast bar alone shows it.
    const { shape: ground, ...bare } = action;
    b.entity.cast = attack.groundless ? bare : action;
    void ground;
    this.host.broadcast("action_start", { sourceId: b.entity.id, action: b.entity.cast }, this.scene(b));
    this.host.publish(b.entity);
  }
  /** `b` enters `phase`: its attack list swaps, its lockouts clear and the opening cast of each phase it crossed, if it has one, waits for its turn, in order. */
  private enterPhase(b: Bot, phase: number) {
    for (let crossed = b.phase + 1; crossed <= phase; crossed++) {
      const opening = b.enemy.phases![crossed - 1]!.transition;
      if (opening) b.transitions.push(opening);
    }
    b.phase = phase;
    b.next = 0;
    b.locked = {};
  }
  /** Every add `b` called leaves with it: when it falls, evades, or is removed; but a fallen add that gives rewards keeps its wreck, for its loot. */
  private dismiss(b: Bot) {
    for (const add of [...this.bots.values()]) if (add.add?.summoner === b.entity.id && !(add.add.rewards && add.entity.kind !== "ENEMY")) this.remove(add);
  }
  /**
   * `b` calls the adds of `spec` as its cast completes, as many as the room under MAX_ADDS leaves, in a ring round itself or
   * its target (each on floor it can walk to from the ring's centre, else on the centre). They join every fight `b` is in, with
   * no threat, at the summoner's level held to their own range.
   */
  private summon(b: Bot, spec: EnemySummon, targetId: string, now: number) {
    const kind = CONTENT.enemies[spec.enemy];
    if (!kind) return;
    const alive = [...this.bots.values()].filter(other => other.add?.summoner === b.entity.id && other.entity.kind === "ENEMY").length;
    const count = Math.min(spec.count, MAX_ADDS - alive);
    const target = this.host.combatant(targetId), nav = this.world.navigation;
    const centre = spec.placement === "AROUND_TARGET" && target ? target.entity.motion.position : b.entity.motion.position;
    const level = Math.min(kind.levels[1], Math.max(kind.levels[0], b.spawn.slot.level));
    for (let i = 0; i < count; i++) {
      const angle = quatYaw(b.entity.motion.orientation) + (i + 0.5) * 2 * Math.PI / count;
      let position: Vec3 = [...centre];
      const spot: Vec3 = [centre[0] + Math.sin(angle) * spec.radius, centre[1], centre[2] + Math.cos(angle) * spec.radius];
      spot[1] = nav.floorUnder(spot);
      if (Number.isFinite(spot[1]) && nav.walkSegment(centre, spot)) position = spot;
      const faces = target ? target.entity.motion.position : b.entity.motion.position;
      const spawn: Spawn = { slot: { id: `add-${this.host.serial.next()}`, enemyId: spec.enemy, position, yaw: Math.atan2(faces[0] - position[0], faces[2] - position[2]), level },
        lifeId: "", respawnAt: 0, respawnProgress: 0, respawnDue: 0, respawnCheckedAt: 0, once: "SUMMON" };
      this.spawns.push(spawn);
      const add = this.spawnLife(spawn, now);
      add.add = { summoner: b.entity.id, rewards: !!spec.rewards, ...(spec.lifetime !== undefined ? { expiresAt: now + spec.lifetime * 1000 } : {}) };
      add.actedAt = now;
      for (const id of b.threat.keys()) this.engage(add, id, now);
    }
  }
  /**
   * Ends a dash where the body stands, stopped (a wall, the leash, its end, or a control on it). Public for the
   * controls (combat.ts).
   */
  halt(b: Bot) {
    b.dash = undefined;
    b.entity.dash = null;
    b.entity.motion = { ...b.entity.motion, velocity: [0, 0, 0] };
    this.host.publish(b.entity);
  }
  /**
   * A control (a knockback, a pull) throws or drags this enemy `distance` metres along `direction`, as far as its floor
   * carries it, in short steps that stop at the first wall or edge; any dash it was making ends. Public for the controls.
   */
  displace(b: Bot, direction: Vec3, distance: number, now: number) {
    const nav = this.world.navigation;
    let position = b.entity.motion.position;
    for (let travelled = 0; travelled < distance - 1e-9;) {
      const step = Math.min(DISPLACE_STEP, distance - travelled);
      const next: Vec3 = [position[0] + direction[0] * step, position[1], position[2] + direction[2] * step];
      next[1] = nav.floorUnder(next);
      if (!Number.isFinite(next[1]) || !nav.walkSegment(position, next)) break;
      position = next;
      travelled += step;
    }
    b.dash = undefined;
    b.entity.dash = null;
    b.entity.motion = { ...b.entity.motion, position, velocity: [0, 0, 0] };
    b.path.length = 0;
    b.replanAt = 0;
    b.progressAt = now;
    b.progressPosition = [...position];
  }
  /**
   * A landed move's dash: straight on along its ground at ENEMY_SPEED's dash, until its reach, a wall, the leash or
   * its target's body. Carried on through its target, a machine ended its lunge standing on the captain it struck.
   */
  private carryDash(b: Bot, now: number, dt: number) {
    const dash = b.dash!, position = b.entity.motion.position;
    const heading: Vec3 = [Math.sin(dash.yaw), 0, Math.cos(dash.yaw)];
    const speed = speedAfter(ENEMY_SPEED.dash, b.entity, now);
    const struck = b.target ? this.host.combatant(b.target) : undefined;
    const gap = struck ? Math.max(0, bodyDistance(position, struck.entity.motion.position, combatRadius(b.entity), combatRadius(struck.entity))) : Infinity;
    const step = Math.min(dash.remaining, speed * dt, gap);
    const next: Vec3 = [position[0] + heading[0] * step, position[1], position[2] + heading[2] * step];
    const leashed = this.limitLeash(b, position, next, now);
    next[1] = this.world.navigation.floorUnder(next);
    if (step <= 1e-6 || !Number.isFinite(next[1]) || !this.world.navigation.walkSegment(position, next)) return this.halt(b);
    b.entity.motion = { ...b.entity.motion, position: next, velocity: next.map((v, i) => (v - position[i]!) / dt) as Vec3 };
    dash.remaining -= step;
    b.progressAt = now;
    b.progressPosition = [...next];
    // Its last step keeps its velocity for this tick's motion; the next tick finds it stopped.
    if (leashed || dash.remaining <= 1e-6) {
      b.dash = undefined;
      b.entity.dash = null;
      this.host.publish(b.entity);
    }
  }
  /**
 * Moves `b` along its path toward `target` (to within `within` of it, feet to feet), through every body on the way
 * (bodies do not collide), turned to where it goes unless `face` is off (its rounds turn it themselves). Returns where
 * a walk planned this tick ends, else null. A walk that cannot arrive is planned again each second, not each quarter,
 * and standing where such a walk ended it is not searched for again until it, its target or the walls move. Past the
 * tick's SEARCH_BUDGET a walk that is not one straight leg waits for the next tick. Following a moving target
 * (`follow`), a straight walk is aimed
 * again every tick, so it never runs on to where its target stood a quarter second ago and turns as it replans.
 */
  private moveBot(b: Bot, target: Vec3, speed: number, now: number, dt: number, within = 0, face = true, follow = false): Vec3 | null {
    const before = [...b.entity.motion.position] as Vec3;
    let end: Vec3 | null = null;
    if (now >= b.replanAt || (follow && b.straight)) {
      const walls = this.world.ground.index, rested = b.rested, { navigation } = this.world;
      if (rested && rested.walls === walls && rested.within === within && samePoint(rested.at, before) && samePoint(rested.to, target)) {
        b.replanAt = now + 1000;
        end = before;
      } else {
        let plan: { path: Vec3[]; arrives: boolean } | null;
        if (navigation.searched - this.searchedBefore < SEARCH_BUDGET) plan = navigation.findPath(before, target, within);
        else {
          const direct = navigation.straightPath(before, target, within);
          plan = direct && { path: direct, arrives: true };
        }
        if (plan) {
          b.path = plan.path;
          b.straight = plan.arrives && plan.path.length <= 1;
          b.replanAt = now + (plan.arrives ? 250 : 1000);
          end = plan.path.at(-1) ?? before;
          b.rested = plan.arrives || plan.path.length ? undefined : { at: before, to: [...target], within, walls };
        }
      }
    }
    let position = before, remaining = speed * dt, held = false;
    while (b.path.length && remaining > 0 && !held) {
      const goal = b.path[0]!, span = distance(position, goal), move = Math.min(span, remaining);
      if (span < 1e-6) {
        b.path.shift();
        continue;
      }
      if (move <= 1e-6) break;
      const next = position.map((v, i) => v + ((goal[i]! - v) * move) / span) as Vec3;
      held = this.limitLeash(b, position, next, now);
      // Feet follow the actual tread, not the sloping chord between path nodes through a step's solid riser. The leg
      // was checked whole when it was planned: checking each tick's piece again samples it at other points, and a
      // piece that missed would strand the body on a walk every plan finds clear.
      next[1] = this.world.navigation.floorUnder(next);
      if (!Number.isFinite(next[1])) {
        b.path = [];
        break;
      }
      position = next;
      remaining -= move;
      if (move === span) b.path.shift();
    }
    const dx = position[0] - before[0], dz = position[2] - before[2];
    b.entity.motion = {
      ...b.entity.motion, position, velocity: before.map((v, i) => (position[i]! - v) / dt) as Vec3,
    } as Motion;
    if (face && (dx || dz)) this.turnToward(b, Math.atan2(dx, dz), dt, 0, FIGHT_TURN);
    // Held at its leash is not being stuck.
    if (held || distance(b.progressPosition, position) > 0.1) {
      b.progressAt = now;
      b.progressPosition = [...position];
    }
    return end;
  }
}

