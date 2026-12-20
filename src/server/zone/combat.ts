// Player combat in a zone: the weapon item in hand's kit from the shared ability library— casts
// and charges, the Cycle, cooldowns, the auto attack, Focus, Energy and Surge as the character's
// resources, statuses, damage over time and crowd control. Enemies' own attacks are encounters.ts's; rewards,
// commands and syncs are the shard's.
import {
  abilityRange, abilityStart, afterChargeSkipped, afterCost, autoBonus, countdownEnd, countdownLeft, damageCoefficient, dotForSurge, effectOf, hasEffect, hastedMs,
  incapacitated, interruptHitCoefficient, kitUses, empowerFor, raises, refreshedDotNextAt, regenRate, resourceAt, resourceDefs, resourceMax, resourceScale, restoreFractionOf,
  runSpeed, spentFor, startValue, statusIdWith, statusRule, statusWith, strikes, toggledStatus, type Kit, type KitAbility, type KitEffect, type KitEffectOf, type KitStatus,
} from "../../shared/abilities";
import { flightMs } from "../../shared/shots";
import { TICK_MS, quatYaw, type Entity } from "../../shared/protocol/entities";
import type { Vec3 } from "../../shared/protocol/envelope";
import { type Cast, type CombatHit, type CombatView, type Meter, type Status, type Telegraph } from "../../shared/protocol/zone";
import { byChance, channelPushbackMs, COMBAT, combatRadius, distance, enemyStats, facingTarget, healAmount, hitDamage, landedHit, lineOfSight, pushbackMs, reachSpan, sightOrigin, targetAnchor, type CharacterStats, type Floors } from "../../shared/rules";
import { actionRefusal, affordRefusal, aimRefusal, castRefusal, friendlyRefusal, judgePress, resists, type Aimed, type PressInput, type Stance } from "../../shared/press";
import type { BoxIndex } from "../../shared/collision";
import type { Bot, Encounters } from "./encounters";
import { pose, type Sample } from "./history";
import { seenAtFor } from "../../shared/rewind";
import { CONTROL_CATEGORIES, type AbilityStatusId, type EnemyAttack, type EnemySupport, type Rating, Resource, ZoneTraining } from "../../shared/content";
import { channelOf, EFFECTS, type EffectRun } from "../../shared/combat/effects";
import { inArea, laidAt, laidFrom } from "../../shared/combat/areas";
import { statusEntry, STATUSES } from "../../shared/combat/statuses";
import { equipCooldowns } from "../../shared/loadout";
import type { BroadcastOptions } from "../shard/base";
import type { Serial } from "../shard/serial";
import type { ActionId } from "../../shared/protocol/ids";
import { ControlReturns, type ControlCategory } from "./control";
import { movingOnFoot, RUN_SPEED } from "../../shared/ground";

/** A player as combat sees them. */
export interface Fighter {
  readonly id: string;
  entity: Entity;
  history: Sample[];
  /** Their own combat clock (what `combat` sends them). */
  combat: CombatView;
  /** Every resource (content/resources.ts) by id: character-scoped ones are kept across swaps, kit-scoped ones start over with each kit. */
  resources: Record<string, Meter>;
  /** The weapon kit, or the built-in fists kit while unarmed. */
  kit: Kit | null;
  stats: CharacterStats;
}
/** A training target as combat sees it: anyone strikes it, nothing harms it. */
export interface Training { readonly entity: Entity; readonly history: Sample[]; readonly training: ZoneTraining }
/** What a player's attack strikes: a living enemy, or a training target. */
type Mark = Bot | Training;
const isTraining = (mark: Mark): mark is Training => "training" in mark;
interface CombatHost {
  readonly encounters: Encounters;
  readonly walls: BoxIndex;
  /** The floors range is measured over: a captain in the air reaches, and is reached, as from the floor under them. */
  readonly floors: Floors;
  fighter(id: string): Fighter | undefined;
  fighters(): Iterable<Fighter>;
  random(): number;
  /** Numbers its actions and events (the shard's count). */
  readonly serial: Serial;
  /** The fighter's state changed: send them their clock and everyone their entity. */
  sync(fighter: Fighter, now: number): void;
  /** To the zone, or only to viewers near one of `near` (BroadcastOptions.near). */
  broadcast(op: "action_start" | "action_end" | "combat_hit" | "combat_heal" | "combat_launch", d: unknown, near?: readonly Vec3[], sync?: BroadcastOptions["sync"]): void;
  /** An enemy fell to this fighter's hit: rewards. */
  defeated(bot: Bot, now: number): void;
  /** The training target with this entity id. */
  training(id: string): Training | undefined;
  /** Every training target in the zone (an area reaches them as it reaches enemies). */
  trainings?(): Iterable<Training>;
  /** This fighter landed a hit on a training target: their own credit. */
  trained(fighter: Fighter, target: Training, now: number): void;
  phaseShift(fighter: Fighter, distance: number, now: number, direction?: Vec3): void;
  stopMovement?(fighter: Fighter, now: number): void;
  /** An enemy's burn ticks on a captain: `coefficient` times what its attacks deal (rules.ts enemyStats), after Armour; never a crit, never a pushback. */
  dotHit?(bot: Bot, fighter: Fighter, verb: string, coefficient: number, at: number): void;
  /** The fighter's party, themselves included (an aura reaches it); absent: just themselves. */
  party?(id: string): readonly string[];
  /** The fighter's stats are read again (a stat buff began or ended). */
  restat?(fighter: Fighter, now: number): void;
  /** A control throws or drags this fighter `distance` metres along `direction` (a sweep that stops at the first obstruction). */
  displace?(fighter: Fighter, distance: number, now: number, direction: Vec3): void;
  /** A fallen captain raised where they lie (Jump-Start), `share` of their Shields back: whether they were (down at their body, connected). */
  raise?(fighter: Fighter, share: number, now: number): boolean;
  /** A long buff on a captain, kept as food is (Fortify). */
  boon?(fighter: Fighter, abilityId: string, effect: KitEffectOf<"BOON">, now: number): void;
}
/** How long an aura's stat buff lingers on a member after the last time it was laid (ms): one who leaves its reach loses it within this. */
const AURA_LINGER_MS = 1500;
/** A body dragged toward its puller stops this clear of the puller's (m). */
const PULL_STOP = 0.3;
/** A damage over time on an enemy, server-side: when it ticks next, how often, for how much, and from which kit. */
interface Dot { status: Status; intervalMs: number; nextAt: number; coefficient: number }
/** Healing over time on a captain, server-side: when it ticks next, how often, and the Shields each tick restores (fixed as it was laid). */
interface Hot { status: Status; intervalMs: number; nextAt: number; points: number }
/** A held beam: the enemy it strikes, when its next tick lands, until when, and each tick's coefficient. */
interface Beam { abilityId: string; actionId: ActionId; targetId: string; nextAt: number; endsAt: number; coefficient: number }
/** How often a held beam strikes (ms): its coefficient is per second. */
const BEAM_TICK_MS = 1000;
/**
 * One firing of an ability: its action (or pulse), when it was fired, the units a whole spend took, whether it is an auto's
 * pulse; `shape` the ground its area locked (the enemies inside are where `seen` shows them, a press's rewind), `again` a
 * later enemy in the same area (the auto starts on the first).
 */
interface Firing { targetId?: string | null; actionId: ActionId; now: number; spent: number; periodic: boolean; direction?: Vec3; shape?: Telegraph; seen?: number; again?: true }
/** Which of an ability's effects run: those on its caster (as a shot leaves), those on its target (as it lands), or all. */
type Phase = "CASTER" | "TARGET" | "ALL";
/** What an ability does to its caster rather than its target: a buff, an area round them, a teleport, a recovery. */
const onCaster = (effect: KitEffect) => (EFFECTS[effect.kind].lands as (effect: KitEffect) => string)(effect) === "CASTER";

export function newCombatView(shields: number, now: number): CombatView {
  return {
    shields: { value: shields, max: shields, regenPerSecond: 0, asOf: now }, meters: {},
    inCombat: false, defeated: false, haste: 0, cycle: { startAt: 0, endsAt: 0 }, cooldowns: {}, cast: null, queued: null,
    auto: null, statuses: [], bar: [],
  };
}
/** A character's resources at `level`, each at its start. */
export function newResources(now: number, level: number): Record<string, Meter> {
  return Object.fromEntries(resourceDefs().map(def => {
    const max = resourceMax(def, level);
    return [def.id, { value: startValue(def, max), max, regenPerSecond: regenRate(def, false, false, level), asOf: now }];
  }));
}

/** Settles a regenerating meter's value at `now`. */
export function settle(meter: Meter, now: number) {
  meter.value = resourceAt(meter, now);
  meter.asOf = Math.max(now, meter.asOf);
}

export class Combat {
  private readonly dots = new Map<string, Dot[]>();
  /** An enemy's burns on captains, by captain: the status each lays on them (`Status.enemy`), when it ticks next, how often, for how much. */
  private readonly captainDots = new Map<string, Dot[]>();
  /** A captain's charge and what pushback has already done to it (`pushback`). */
  private readonly pushed = new WeakMap<Fighter, { actionId: ActionId; hits: number }>();
  private readonly returns = new ControlReturns();
  /** When each fighter's last charge ended (completed, or cancelled): nothing they press starts before it. */
  private readonly ended = new WeakMap<Fighter, number>();
  /** Out of combat, when each fighter's draining pip resources (Surge) next lose a pip, by resource. */
  private readonly drains = new WeakMap<Fighter, Partial<Record<Resource, number>>>();
  private readonly holding = new Map<string, { target: Fighter | Bot; id: AbilityStatusId }>();
  /**
   * A channel that restores a resource (Upkeep): its restore rides the resource's own rate while it runs, so the meter
   * the captain was sent carries it and nothing more is sent while it only accrues.
   */
  private readonly recovering = new WeakMap<Fighter, { resource: Resource; endsAt: number; perSecond: number }>();
  private readonly beams = new WeakMap<Fighter, Beam>();
  /** Healing over time on captains, by captain. */
  private readonly captainHots = new Map<string, Hot[]>();
  /** Shots in the air, by when each lands (ms), soonest first. */
  private readonly flights: { at: number; land: (at: number) => void }[] = [];
  /** The last tick's time (`landShots`): flights land on ticks. */
  private tickedAt: number | null = null;
  constructor(private readonly host: CombatHost) {}

  /**
 * The kit in hand changed (or first seen): its bar, its auto (ready, stopped), no Surge, and the kit's own statuses
 * gone. Focus and Energy belong to the character and stay.
 */
  arm(f: Fighter, kit: Kit | null, now: number) {
    const c = f.combat;
    this.cancel(f, "ALL", "REPLACED", now);
    this.stopAuto(f, "REPLACED", now);
    f.kit = kit;
    c.bar = kit?.abilities.map(({ id }) => id) ?? [];
    this.startKitResources(f, now);
    c.auto = kit?.auto ? { abilityId: kit.auto.id, targetId: null, remaining: 0, asOf: now } : null;
    c.statuses = c.statuses.filter(({ id }) => statusRule(id)?.side !== "SELF");
    this.regen(f, now);
  }
  /** A player equipped this kit: each of its abilities with a cooldown starts on the full one; the auto is ready. */
  startCooldowns(c: CombatView, kit: Kit | null, now: number) {
    Object.assign(c.cooldowns, equipCooldowns(kit, now));
  }
  /** Kit-scoped resources (Surge) begin again. */
  private startKitResources(f: Fighter, now: number) {
    for (const def of resourceDefs()) if (def.scope === "KIT") {
      const meter = f.resources[def.id]!;
      meter.value = startValue(def);
      meter.asOf = now;
    }
  }
  /**
   * Settles every resource and sets its maximum (its level's, Composure, Capacity) and rate (in combat, out of it, none
   * while defeated; Clarity, Current); the kit's own are the ones shown.
   */
  regen(f: Fighter, now: number) {
    if ((this.recovering.get(f)?.endsAt ?? Infinity) <= now) this.endRecovery(f, now);
    const recovery = this.recovering.get(f);
    for (const def of resourceDefs()) {
      const meter = f.resources[def.id]!, scale = resourceScale(def.id, f.stats.mod);
      settle(meter, now);
      meter.max = resourceMax(def, f.stats.level) * scale.max;
      meter.value = Math.min(meter.value, meter.max);
      meter.regenPerSecond = regenRate(def, f.combat.inCombat, f.combat.defeated, f.stats.level) * scale.regen
        + (recovery?.resource === def.id ? recovery.perSecond : 0);
    }
    f.combat.meters = Object.fromEntries((f.kit?.uses ?? []).map(id => [id, f.resources[id]!]));
  }
  /** Defeat clears kit-scoped resources (Surge) and the fighter's statuses, stops the auto and holds the rest. */
  fall(f: Fighter, now: number) {
    this.cleanup(f, now);
    this.startKitResources(f, now);
    f.combat.statuses = [];
    this.stopAuto(f, "DEFEATED", now);
    this.regen(f, now);
  }
  /** Stops the auto, keeping its countdown. */
  stopAuto(f: Fighter, _reason: string, now: number) {
    const auto = f.combat.auto;
    if (!auto?.targetId) return;
    auto.targetId = null;
    this.host.sync(f, now);
  }
  /** Stops every auto running at `targetId`. */
  private stopTarget(targetId: string, now: number) {
    for (const f of this.host.fighters()) if (f.combat.auto?.targetId === targetId) this.stopAuto(f, "TARGET_LOST", now);
  }
  /** The living enemy or training target with this entity id. */
  private mark(id: string): Mark | undefined {
    return this.host.encounters.living(id) ?? this.host.training(id);
  }

  /** The living enemy or training target with this entity id, or why there is none. */
  private lookup(id: string | null | undefined): Mark | "NO_TARGET" | "INVALID_TARGET" {
    return id ? this.mark(id) ?? "INVALID_TARGET" : "NO_TARGET";
  }
  /**
   * Where `f` and `mark` stand for aiming: the caster where they stood at `at` (the press) and the target where the
   * presser's screen showed it (`seenAtFor`); both as they stand now when no press time is given.
   */
  private stances(f: Fighter, mark: Mark, at?: number, seenAt?: number): { caster: Stance; target: Aimed } {
    const caster = at === undefined ? f.entity.motion : pose(f.history, at, f.entity.motion);
    const body = at === undefined ? mark.entity.motion : pose(mark.history, seenAtFor(at, seenAt), mark.entity.motion);
    return { caster, target: { position: body.position, kind: mark.entity.kind, enemyId: mark.entity.enemyId,
      ...(isTraining(mark) ? { through: mark.training.prop } : { controlImmunities: mark.enemy.controlImmunities }) } };
  }
  /** A living enemy or training target; with a `range`, also within it, in front and in sight, as they stand now. */
  target(f: Fighter, id: string | null | undefined, range: number | null): Mark {
    const mark = this.lookup(id);
    if (typeof mark === "string") throw new Error(mark);
    if (range === null) return mark;
    const { caster, target } = this.stances(f, mark);
    const refusal = aimRefusal(caster, target, range, this.host.walls, this.host.floors);
    if (refusal) throw new Error(refusal);
    return mark;
  }
  /**
   * The captain a friendly ability reaches: the one targeted, else the caster (an enemy, nothing or an unknown id is no friend); a fallen one is no target.
   * A raise (`raising`) reaches only a fallen captain other than the caster.
   */
  private friendOf(f: Fighter, targetId: string | null | undefined, raising = false): Fighter | "INVALID_TARGET" {
    const friend = targetId && targetId !== f.id ? this.host.fighter(targetId) : undefined;
    if (raising) return friend?.combat.defeated ? friend : "INVALID_TARGET";
    if (!friend) return f;
    return friend.combat.defeated ? "INVALID_TARGET" : friend;
  }
  /** Where `f` and the captain `friend` stand for a friendly aim: as `stances` does for an enemy (the caster themselves are reached at once). */
  private friendStances(f: Fighter, friend: Fighter, at?: number, seenAt?: number): { caster: Stance; target: Aimed } {
    const caster = at === undefined ? f.entity.motion : pose(f.history, at, f.entity.motion);
    const body = friend === f ? caster : at === undefined ? friend.entity.motion : pose(friend.history, seenAtFor(at, seenAt), friend.entity.motion);
    return { caster, target: { position: body.position, kind: friend.entity.kind, statuses: friend.combat.statuses,
      ...(friend === f ? { self: true as const } : {}) } };
  }
  /** The kit in hand's ability `abilityId`, or NOT_IN_KIT. */
  ability(f: Fighter, abilityId: string): KitAbility {
    const ability = f.kit?.abilities.find(({ id }) => id === abilityId);
    if (!ability) throw new Error("NOT_IN_KIT");
    return ability;
  }
  /**
   * What the shared press judgement reads of `f` pressing `ability` at `targetId`; `found` takes the mark the aim resolved.
   * The press is judged as of `judgedAt` (when it began); its aim reads the caster at `at` and the target as the presser's
   * screen showed it (`seenAt`) for an instant, and both as they stand for a charge.
   */
  private pressInput(f: Fighter, ability: KitAbility, targetId: string | null, judgedAt: number, at: number, seenAt: number | undefined, found: { mark: Mark | null },
    point?: Vec3): PressInput {
    return {
      ability, kit: f.kit!, combat: f.combat, now: judgedAt, moving: movingOnFoot(f.entity.motion), sight: this.host.walls, floors: this.host.floors, ground: point ?? null,
      held: resource => resourceAt(f.resources[resource]!, judgedAt),
      aim: charged => {
        // An ability for either side reaches the enemy targeted as a directed one does, else a captain as a friendly one does.
        const either = ability.either && targetId ? this.mark(targetId) : undefined;
        if (ability.friendly || (ability.either && !either)) {
          const friend = this.friendOf(f, targetId, raises(ability));
          return typeof friend === "string" ? friend : this.friendStances(f, friend, charged ? undefined : at, seenAt);
        }
        const mark = either ?? this.lookup(targetId);
        if (typeof mark === "string") return mark;
        found.mark = mark;
        return charged ? this.stances(f, mark) : this.stances(f, mark, at, seenAt);
      },
    };
  }
  /** Throws why the fighter cannot pay for `ability` now. */
  private afford(f: Fighter, ability: KitAbility, now: number) {
    const short = affordRefusal(ability, resource => resourceAt(f.resources[resource]!, now), f.combat, now);
    if (short) throw new Error(short);
  }

  /**
 * A press of `abilityId` at `targetId`, pressed at `at`, judged by the shared press rules (shared/press.ts) as of the
 * press: an ability begins when it was pressed, not when the command arrived, so a cast, its Cycle and its cooldown run
 * from the key. The start is never before the fighter's last charge ended or their current Cycle began; if what the press
 * waits for (cooldown, Cycle, a charge under way) frees up within the input window it begins when that frees up, at once
 * when that is already past, else it is held (QUEUED). Its effects (damage, statuses, costs) land as the command is
 * handled. An auto ability's press starts its auto. The target is judged where the presser's screen showed it, `seenAt`
 * (rewind.ts), when the press says.
 */
  press(f: Fighter, abilityId: string, targetId: string | null, now: number, at: number, direction?: Vec3, seenAt?: number, point?: Vec3): { status: "APPLIED" | "QUEUED"; action: Cast } {
    const ability = this.ability(f, abilityId), c = f.combat;
    // A command can arrive after a charge's deadline but before the next combat tick.
    // Settle due actions before a new press can overwrite the cast or bypass its queued successor.
    if ((c.cast && c.cast.endAt <= now) || (c.queued && c.queued.startAt <= now)) this.tick(f, now);
    const toggled = toggledStatus(c, ability, now);
    if (toggled) {
      c.statuses = c.statuses.filter(status => status.id !== toggled);
      this.host.sync(f, now);
      return { status: "APPLIED", action: { actionId: this.host.serial.action(), abilityId, startAt: now, endAt: now, mobile: true } };
    }
    const pressedAt = Math.min(now, Math.max(at, this.ended.get(f) ?? 0, c.cycle.startAt));
    const found = { mark: null as Mark | null };
    const verdict = judgePress(this.pressInput(f, ability, targetId, pressedAt, Math.min(at, now), seenAt, found, point));
    if ("refused" in verdict) throw new Error(verdict.refused);
    if (c.cast?.channel) this.cancel(f, "CAST", "REPLACED", now);
    if (ability.kind === "AUTO") return { status: "APPLIED", action: this.startAuto(f, ability, targetId, now) };
    if ("begins" in verdict) return { status: "APPLIED", action: this.cast(f, ability, targetId, now, Math.min(at, now), undefined, direction, found.mark, pressedAt, seenAt, point) };
    // Freed up already (the press was a moment before, the command arrived after): begins when it freed up.
    if (verdict.queued <= now) return { status: "APPLIED", action: this.cast(f, ability, targetId, now, Math.min(at, now), undefined, direction, undefined, verdict.queued, seenAt, point) };
    if (c.queued) this.host.broadcast("action_end", { sourceId: f.id, actionId: c.queued.actionId, outcome: "CANCELLED", reason: "REPLACED" },
      this.around(f, c.queued.targetId));
    const charge = abilityStart(f.kit!.cycleMs, ability, c, verdict.queued).charge;
    c.queued = { actionId: this.host.serial.action(), abilityId, ...(targetId ? { targetId } : {}), ...(direction ? { direction } : {}), ...(point ? { point } : {}),
      startAt: verdict.queued, endAt: verdict.queued + charge, mobile: !charge };
    this.host.sync(f, now);
    return { status: "QUEUED", action: c.queued };
  }

  /**
   * Begins `ability` at `startAt` (the press, or what it waited for; the time the server handles it, `now`, by default): judged
   * as of then by the shared rules unless the press already was (`mark`: the one it struck). The cast, Cycle, cooldown and
   * channel run from `startAt`; the effects land at `now`.
   */
  private cast(f: Fighter, ability: KitAbility, targetId: string | null, now: number, at: number, action?: Cast, direction?: Vec3, mark?: Mark | null, startAt = now, seenAt?: number,
    point = action?.point): Cast {
    const kit = f.kit;
    if (!kit) throw new Error("NOT_IN_KIT");
    const c = f.combat;
    if (mark === undefined) {
      const found = { mark: null as Mark | null };
      const refusal = castRefusal(this.pressInput(f, ability, targetId, startAt, at, seenAt, found, point));
      if (refusal) throw new Error(refusal);
      mark = found.mark;
    }
    const start = abilityStart(kit.cycleMs, ability, c, startAt), { skipped, charge } = start;
    const channel = channelOf(ability) ?? null;
    // Settle any due pulse before this ability changes the auto's target or haste.
    this.runAuto(f, now);
    const cast: Cast = action ?? { actionId: this.host.serial.action(), abilityId: ability.id, startAt, endAt: startAt, mobile: true };
    const shape = this.groundOf(f, ability, at, point), seen = shape && !charge && !channel ? seenAtFor(at, seenAt) : undefined;
    const friendly = ability.friendly || (ability.either && !mark) ? this.friendOf(f, targetId, raises(ability)) : null, friend = typeof friendly === "string" ? null : friendly;
    Object.assign(cast, { startAt, endAt: start.endAt, mobile: !charge && !channel, ...(shape ? { shape } : {}),
      ...(channel ? { channel: true } : {}), ...(direction ? { direction } : {}), ...(mark ? { targetId: mark.entity.id } : friend && friend !== f ? { targetId: friend.id } : {}) });
    if (skipped) c.statuses = afterChargeSkipped(c.statuses);
    if (start.cycleEndsAt !== null) c.cycle = { startAt, endsAt: start.cycleEndsAt };
    this.host.broadcast("action_start", { sourceId: f.id, action: cast }, this.around(f, cast.targetId));
    if (channel) {
      if (ability.cooldownMs) c.cooldowns[ability.id] = { startAt, endsAt: startAt + ability.cooldownMs };
      if (channel.resource !== undefined) {
        // The channel runs from the press: what it restored before the command arrived is already there.
        const meter = f.resources[channel.resource]!, perSecond = (channel.share ?? 0) * meter.max / (channel.ms / 1000);
        settle(meter, now);
        meter.value = Math.min(meter.max, meter.value + (now - startAt) * perSecond / 1000);
        meter.regenPerSecond += perSecond;
        this.recovering.set(f, { resource: channel.resource, endsAt: cast.endAt, perSecond });
      }
      const beam = effectOf(ability, "BEAM");
      if (beam && mark) this.beams.set(f, { abilityId: ability.id, actionId: cast.actionId, targetId: mark.entity.id, nextAt: startAt + BEAM_TICK_MS, endsAt: cast.endAt, coefficient: beam.coefficient });
      c.cast = cast;
      this.host.stopMovement?.(f, now);
      // The channel's other effects and costs, if it has any, land as it begins.
      if (ability.costs.length || ability.effects.some(({ kind }) => !EFFECTS[kind].channel)) this.resolve(f, ability, mark, cast.actionId, now, cast.direction, startAt, shape, seen, targetId);
    } else if (charge) c.cast = cast;
    else this.resolve(f, ability, mark, cast.actionId, now, cast.direction, startAt, shape, seen, targetId);
    this.host.sync(f, now);
    return cast;
  }

  /**
 * Starts the auto at a living target. Range, facing and cover hold a ready pulse until it can hit;
 * they never disarm it. Repeated starts and target switches preserve the countdown.
 */
  startAuto(f: Fighter, ability: KitAbility | null, targetId: string | null, now: number): Cast {
    const auto = f.combat.auto, kit = f.kit;
    const refusal = actionRefusal(f.combat, now);
    if (refusal) throw new Error(refusal);
    if (!kit || !auto || !(ability ?? kit.auto)) throw new Error("NOT_IN_KIT");
    const mark = this.lookup(targetId);
    if (typeof mark === "string") throw new Error(mark);
    this.aim(f, mark.entity.id, now);
    this.host.sync(f, now);
    return { actionId: this.host.serial.action(), abilityId: auto.abilityId, targetId: mark.entity.id, startAt: now, endAt: now, mobile: true };
  }
  /** Points the auto at `targetId` and fires its ready pulse, if it holds one. Never resets the countdown. */
  private aim(f: Fighter, targetId: string, now: number) {
    const auto = f.combat.auto;
    if (!auto) return;
    this.runAuto(f, now);
    auto.targetId = targetId;
    this.runAuto(f, now);
  }
  /**
 * Advances the auto on its own interval, independent of Cycles and casts. Death or a lost target stops it;
 * temporary range, facing and sight restrictions leave one ready pulse waiting, never a backlog of shots.
 */
  private runAuto(f: Fighter, now: number) {
    const c = f.combat, auto = c.auto, ability = f.kit?.auto;
    if (!auto || !ability || now < auto.asOf) return;
    let mark: Mark | undefined;
    if (auto.targetId) {
      mark = this.mark(auto.targetId);
      if (c.defeated || !mark) {
        this.stopAuto(f, "TARGET_LOST", now);
        mark = undefined;
      }
    }
    const { bonus, until } = autoBonus(c);
    for (;;) {
      const readyAt = countdownEnd(auto.remaining, auto.asOf, c.haste, bonus, until);
      if (readyAt > now) {
        auto.remaining = countdownLeft(auto.remaining, auto.asOf, now, c.haste, bonus, until);
        auto.asOf = now;
        return;
      }
      auto.remaining = 0;
      auto.asOf = readyAt;
      if (!auto.targetId || !mark || !this.pulse(f, mark, ability, readyAt)) {
        auto.asOf = now;
        return;
      }
      auto.remaining = ability.intervalMs!;
    }
  }
  /** A blocked pulse stays ready; clearing the obstruction resumes without banking extra attacks. */
  private pulse(f: Fighter, mark: Mark, ability: KitAbility, at: number): boolean {
    const kit = f.kit;
    if (!kit) return false;
    if (this.incapacitated(f, at)) return false;
    const { caster, target } = this.stances(f, mark);
    if (aimRefusal(caster, target, abilityRange(kit, ability), this.host.walls, this.host.floors)) return false;
    this.apply(f, ability, mark, { actionId: this.host.serial.action(), now: at, spent: 0, periodic: true });
    return true;
  }

  /** Pays for `ability`, then lets its effects take hold: a press, or a charge completing. */
  private resolve(f: Fighter, ability: KitAbility, mark: Mark | null, actionId: ActionId, now: number, direction?: Vec3, startAt = now, shape?: Telegraph, seen?: number,
    targetId?: string | null) {
    const c = f.combat;
    if (ability.cooldownMs) c.cooldowns[ability.id] = { startAt, endsAt: startAt + ability.cooldownMs };
    const spent = this.pay(f, ability, now);
    this.apply(f, ability, mark, { actionId, now, spent, periodic: false, direction, targetId, ...(shape ? { shape } : {}), ...(seen !== undefined ? { seen } : {}) });
  }
  /**
   * The ground an ability with an area lays for a press at `at`: from where the caster stood and faced, or (a ground-targeted
   * one) at the point they chose, brought within the kit's reach. Undefined for an ability with no area.
   */
  private groundOf(f: Fighter, ability: KitAbility, at: number, point?: Vec3): Telegraph | undefined {
    if (!ability.area || !f.kit) return undefined;
    const caster = pose(f.history, at, f.entity.motion), yaw = quatYaw(caster.orientation);
    return (ability.placed && point ? laidAt(ability.area, caster.position, point, abilityRange(f.kit, ability), yaw)
      : laidFrom(ability.area, caster.position, yaw)) as Telegraph;
  }
  /**
   * An ability with an area: what it does to its caster once, then what it does to a target to every living enemy and training
   * target inside its ground that the ground's centre can see, nearest the centre first.
   */
  private reach(f: Fighter, ability: KitAbility, firing: Firing) {
    const shape = firing.shape!, caught: { mark: Mark; span: number }[] = [];
    this.effects(f, ability, null, firing, "CASTER");
    const marks: Mark[] = [...this.host.encounters.bots.values()].filter(bot => this.host.encounters.living(bot.entity.id));
    for (const training of this.host.trainings?.() ?? []) marks.push(training);
    for (const mark of marks) {
      const body = firing.seen === undefined ? mark.entity.motion : pose(mark.history, firing.seen, mark.entity.motion), at = body.position;
      if (inArea(shape, at) && lineOfSight(sightOrigin(shape.origin), targetAnchor(at, true), this.host.walls, isTraining(mark) ? mark.training.prop : undefined))
        caught.push({ mark, span: Math.hypot(at[0] - shape.origin[0], at[2] - shape.origin[2]) });
    }
    caught.sort((a, b) => a.span - b.span).forEach(({ mark }, index) => this.effects(f, ability, mark, index ? { ...firing, again: true } : firing, "TARGET"));
  }
  /** Takes what the ability costs of each resource (a whole spend takes everything held) and returns the units a whole spend took. */
  private pay(f: Fighter, ability: KitAbility, now: number): number {
    const c = f.combat;
    for (const id of f.kit?.uses ?? []) settle(f.resources[id]!, now);
    let spent = 0;
    for (const cost of ability.costs) {
      const meter = f.resources[cost.resource]!;
      settle(meter, now);
      if (cost.amount === undefined) {
        spent = meter.value;
        meter.value = 0;
      } else meter.value = afterCost(ability, cost, meter.value, c, now);
    }
    return spent;
  }
  /** What firing an attack grants: a resource's units, up to its most, while the kit uses it; the shooter hears it at once. */
  private gain(f: Fighter, resource: Resource, amount: number, now: number) {
    if (!f.kit || !kitUses(f.kit, resource)) return;
    const meter = f.resources[resource]!;
    settle(meter, now);
    meter.value = Math.min(meter.max, meter.value + amount);
    this.changed(f, now);
  }

  private apply(f: Fighter, ability: KitAbility, mark: Mark | null, firing: Firing) {
    if (firing.shape) return this.reach(f, ability, firing);
    const speed = mark && strikes(ability) ? ability.shotSpeed : 0;
    if (!mark || !speed) return this.effects(f, ability, mark, firing, "ALL");
    this.effects(f, ability, mark, firing, "CASTER");
    const from = f.entity.motion.position, to = mark.entity.motion.position, id = mark.entity.id;
    const flight = this.fly(firing.now, firing.now + flightMs(speed, from, to), at => {
      const shooter = this.host.fighter(f.id), target = this.mark(id);
      if (shooter && target) this.effects(shooter, ability, target, firing, "TARGET", at);
    });
    this.host.broadcast("combat_launch", { actionId: firing.actionId, sourceId: f.id, targetId: id, abilityId: ability.id, flightMs: flight }, [from, to]);
  }
  /**
   * A shot in the air from `firedAt`, landing (`land`) on the first tick at or after `landsAt`; returns the milliseconds
   * from now until that tick, which its launch tells the client so its projectile lands with the hit.
   */
  fly(firedAt: number, landsAt: number, land: (at: number) => void): number {
    let i = this.flights.length;
    while (i > 0 && this.flights[i - 1]!.at > landsAt) i--;
    this.flights.splice(i, 0, { at: landsAt, land });
    const ticked = this.tickedAt ?? firedAt, now = Math.max(firedAt, ticked);
    return Math.max(0, ticked + Math.ceil((landsAt - ticked) / TICK_MS) * TICK_MS - now);
  }
  /** The tick: every shot due by `now` lands, soonest first (one landing may launch another, an auto's next pulse). */
  landShots(now: number) {
    this.tickedAt = now;
    while (this.flights.length && this.flights[0]!.at <= now) {
      const { at, land } = this.flights.shift()!;
      land(at);
    }
  }
  /**
   * Runs `ability`'s effects of one `phase` on `mark` at `now` (as it was fired, or as its shot lands), in order. The
   * first effect that strikes (damage, a burn, an interruption) hits the target once with the ability's damage; a splash
   * or chain rides that hit. A struck target starts the kit's auto.
   */
  private effects(f: Fighter, ability: KitAbility, mark: Mark | null, { actionId, now: firedAt, spent, periodic, direction, again, shape, targetId }: Firing,
    phase: Phase, now = firedAt) {
    const bot = mark && !isTraining(mark) ? mark : null;
    const aimedFriend = ability.friendly || (ability.either && !mark) || (ability.target === "SELF" && !ability.area) ? this.friendOf(f, targetId, raises(ability)) : null;
    const friend = typeof aimedFriend === "string" ? null : aimedFriend;
    const c = f.combat, damage = effectOf(ability, "DAMAGE");
    const interrupt = hasEffect(ability, "INTERRUPT") ? damage?.if === "INTERRUPTED" ? "REQUIRE" as const : "TRY" as const : false;
    let struck = false, dealt = 0;
    const strike = () => {
      if (struck || !mark) return;
      let coefficient = 0;
      if (damage) {
        // Rear arcs are the enemy's own: its rear 180° is wherever the caster stands outside its front.
        coefficient = damage.tiers ? damageCoefficient(damage, spent)
          : damage.rear && !facingTarget(mark.entity.motion.position, mark.entity.motion.orientation, f.entity.motion.position)
            ? damage.rear : damage.coefficient ?? 0;
        const overdrive = empowerFor(c, ability.id, firedAt);
        if (overdrive) coefficient *= 1 + overdrive.damageBonus;
      }
      if (!coefficient && !ability.effects.some(({ kind }) => !EFFECTS[kind].deals && EFFECTS[kind].strikes)) return;
      struck = true;
      dealt = coefficient;
      this.hit(f, mark, ability.id, actionId, now, coefficient, periodic, interrupt);
    };
    const run: EffectRun = {
      strike,
      // A captain's interruption rides its strike (`hit`); only an enemy's ends a cast (enemyEffects).
      interrupt: () => {},
      burn: effect => { if (struck && bot && this.host.encounters.living(bot.entity.id)) this.afflict(f, bot, ability, effect, spent, now); },
      splash: effect => { if (bot && dealt) this.burst(f, bot, ability, effect, actionId, now, dealt, periodic); },
      chain: effect => {
        // A friendly ability's chain carries its heal on through the party; any other's, its hit through the enemies.
        if (ability.friendly) { if (friend) this.arcHeal(f, friend, ability, effect, now); }
        else if (bot && dealt) this.arc(f, bot, ability, effect, actionId, now, dealt, periodic);
      },
      gain: effect => this.gain(f, effect.resource, effect.amount, now),
      teleport: effect => {
        for (const status of [...c.statuses]) if (statusRule(status.id)?.control === "ROOT") this.endControl(f, status.id as AbilityStatusId, now);
        this.host.phaseShift(f, effect.distance, now, direction);
      },
      status: effect => this.status(f, ability, effect, bot, spent, now, ability.placed ? shape?.origin : undefined, friend),
      heal: effect => {
        const points = healAmount(effect.coefficient, f.stats);
        if (effect.radius !== undefined) for (const member of this.partyNear(f, f.entity.motion.position, effect.radius)) this.heal(f.id, member, ability.id, points, now);
        else if (friend) this.heal(f.id, friend, ability.id, points, now);
      },
      absorb: effect => { if (friend) this.barrier(f, friend, ability, effect, now); },
      hot: effect => { if (friend) this.mendOverTime(f, friend, ability, effect, now); },
      refill: () => { if (friend) this.heal(f.id, friend, ability.id, Infinity, now); },
      raise: effect => { if (friend && friend !== f && !c.inCombat) this.host.raise?.(friend, effect.share, now); },
      cleanse: () => {
        if (bot) this.purge(bot, now);
        else if (friend) this.cleanse(friend, now);
      },
      boon: effect => { if (friend) this.host.boon?.(friend, ability.id, effect, now); },
    };
    for (const effect of ability.effects) {
      if (phase !== "ALL" && onCaster(effect) !== (phase === "CASTER")) continue;
      (EFFECTS[effect.kind].resolve as (run: EffectRun, effect: KitEffect) => void)(run, effect);
    }
    // A hostile ability starts the kit's auto on its target.
    if (struck && !periodic && !again && c.auto && mark && this.mark(mark.entity.id)) this.aim(f, mark.entity.id, now);
  }
  /** A status effect: a buff on the caster, or a control on the target (or on every enemy within its radius). */
  private status(f: Fighter, ability: KitAbility, { status, radius }: KitEffectOf<"STATUS">, bot: Bot | null, spent: number, now: number, centre?: Vec3, friend?: Fighter | null) {
    const rule = statusRule(status.id)!, c = f.combat, damaging = effectOf(ability, "DAMAGE");
    const duration = "durations" in status ? status.durations[Math.min(spent, status.durations.length) - 1]! : status.duration;
    const amount = (statusEntry(status.id)!.amount as ((def: KitStatus) => number) | undefined)?.(status);
    const fields = (statusEntry(status.id)!.fields as ((def: KitStatus) => object) | undefined)?.(status);
    const applied = { id: status.id, abilityId: ability.id, sourceId: f.id, startAt: now, endsAt: now + duration, ...(amount !== undefined ? { amount } : {}), ...fields };
    if (rule.side === "FRIENDLY") {
      if (friend) this.lay(friend, applied, now);
    } else if (rule.side === "SELF") {
      setStatus(c.statuses, applied);
      if (rule.incapacitates) {
        this.stopAuto(f, "INCAPACITATED", now);
        this.host.stopMovement?.(f, now);
      }
    } else if (radius !== undefined) {
      for (const other of this.host.encounters.bots.values()) {
        if (!this.host.encounters.living(other.entity.id) || reachSpan(this.host.floors, f.entity.motion.position, other.entity.motion.position) > radius ||
          !lineOfSight(sightOrigin(f.entity.motion.position), targetAnchor(other.entity.motion.position, true), this.host.walls)) continue;
        this.applyControl(f, other, applied, now);
      }
    } else if (bot && this.host.encounters.living(bot.entity.id)) {
      this.applyControl(f, bot, applied, now, centre);
      // Damage would break it: a control laid by an ability that deals none halts the caster's auto on its target.
      if (rule.breaksOnDamage && !(damaging && (damaging.coefficient || damaging.tiers)) &&
        f.combat.auto?.targetId === bot.entity.id) this.stopAuto(f, "MANUAL", now);
    }
  }
  /** A splash: every other living enemy within its radius of `bot` takes its share of the hit. */
  private burst(f: Fighter, bot: Bot, ability: KitAbility, { radius, share }: KitEffectOf<"SPLASH">, actionId: ActionId, now: number, coefficient: number, periodic: boolean) {
    const at = bot.entity.motion.position, encounters = this.host.encounters;
    const caught = [...encounters.bots.values()].filter((other) =>
      other !== bot && encounters.living(other.entity.id) && distance(other.entity.motion.position, at) <= radius);
    for (const other of caught) this.hit(f, other, ability.id, actionId, now, coefficient * share, periodic);
  }
  /**
   * A chain: from the enemy just struck, the nearest other living enemy in sight within the arc's range takes the arc's
   * share of the hit before it, then the nearest to that one, never one already struck, for up to its jumps. A training
   * target neither starts nor receives one; each enemy struck claims the fighter's threat like any hit.
   */
  private arc(f: Fighter, bot: Bot, ability: KitAbility, { jumps, range, share }: KitEffectOf<"CHAIN">, actionId: ActionId, now: number, coefficient: number, periodic: boolean) {
    const encounters = this.host.encounters, struck = new Set<Bot>([bot]);
    let from = bot, dealt = coefficient;
    for (let link = 1; link <= jumps; link++) {
      const at = targetAnchor(from.entity.motion.position, true);
      let next: Bot | undefined, nearest = range;
      for (const other of encounters.bots.values()) {
        if (struck.has(other) || !encounters.living(other.entity.id)) continue;
        const away = distance(other.entity.motion.position, from.entity.motion.position);
        if (away > nearest || !lineOfSight(at, targetAnchor(other.entity.motion.position, true), this.host.walls)) continue;
        next = other;
        nearest = away;
      }
      if (!next) return;
      struck.add(next);
      dealt *= share;
      this.hit(f, next, ability.id, actionId, now, dealt, periodic, false, { from: from.entity.id, link });
      from = next;
    }
  }
  /** Replaces this caster's burn in place without postponing its already scheduled tick. */
  private afflict(f: Fighter, bot: Bot, ability: KitAbility, effect: KitEffectOf<"DOT">, spentSurge: number, now: number) {
    const dot = dotForSurge(effect, spentSurge), intervalMs = hastedMs(dot.intervalMs, f.combat.haste);
    const dots = this.dots.get(bot.entity.id) ?? [];
    const existing = dots.find(({ status }) => status.abilityId === ability.id && status.sourceId === f.id);
    // Erosion: the caster's damage over time, made stronger as it is applied.
    const coefficient = dot.coefficient * (1 + f.stats.mod.erosion);
    const nextAt = refreshedDotNextAt(existing?.nextAt, now, intervalMs), endsAt = now + intervalMs * dot.ticks;
    if (existing) {
      existing.coefficient = coefficient;
      existing.intervalMs = intervalMs;
      existing.status.startAt = now;
      existing.status.endsAt = endsAt;
      existing.status.ticks = dot.ticks;
    } else {
      const status: Status = { id: "DOT", abilityId: ability.id, sourceId: f.id, startAt: now, endsAt, ticks: dot.ticks };
      dots.push({ status, intervalMs, nextAt, coefficient });
      this.dots.set(bot.entity.id, dots);
      bot.entity.statuses!.push(status);
    }
    this.host.encounters.claim(bot, f.id, now, COMBAT.actThreat * ability.threat);
  }
  /**
   * One hit of `coefficient` × power, rolled and maybe critting. A training target takes
   * no damage, threat or defeat: the blow is shown and counts for its striker.
   */
  private hit(f: Fighter, mark: Mark, abilityId: string, actionId: ActionId, now: number, coefficient: number, periodic: boolean,
    interrupt: false | "TRY" | "REQUIRE" = false, chain?: CombatHit["chain"]) {
    const interrupted = !!interrupt && !isTraining(mark) && !!mark.windup?.attack.interruptible;
    const stats = f.stats, applied = interruptHitCoefficient(coefficient, interrupt === "REQUIRE", interrupted);
    const crit = applied > 0 && this.host.random() < stats.critChance;
    const amount = applied > 0 ? hitDamage(applied, stats, this.host.random(), crit) : 0;
    this.strike(f, mark, abilityId, actionId, amount, crit, now, { interrupted, periodic, chain });
  }
  /**
   * Feedback: an enemy's auto attack that landed on `f` for `taken` (after Armour) returns `f`'s Feedback share of it to
   * the attacker, a hit of its own that crits never and counts like any other (threat, Siphon, a defeat).
   */
  feedback(f: Fighter, bot: Bot, taken: number, now: number) {
    const amount = taken * f.stats.mod.feedback;
    if (amount <= 0 || f.combat.defeated || bot.entity.defeated) return;
    this.strike(f, bot, "FEEDBACK", this.host.serial.action(), amount, false, now, { interrupted: false, periodic: false });
  }
  /**
   * `amount` lands on `mark` from `f`, whole (rules.ts `landedHit`): its shields, threat and defeat, the event every
   * viewer near sees (it carries what reached the Shields), and `f`'s Siphon. Threat is the hit before it was rounded.
   */
  private strike(f: Fighter, mark: Mark, abilityId: string, actionId: ActionId, amount: number, crit: boolean, now: number,
    { interrupted, periodic, chain }: { interrupted: boolean; periodic: boolean; chain?: CombatHit["chain"] }) {
    const e = mark.entity;
    let remaining = 0, taken = 0, absorbed = 0;
    if (isTraining(mark)) taken = landedHit(amount, this.host.random());
    else {
      this.host.encounters.claim(mark, f.id, now, amount * this.threatOf(f, abilityId));
      // A buffed enemy's Armour cuts what it takes, and a Barrier soaks it before its Shields do.
      const armoured = amount * (1 - Math.min(1, this.enemyRating(mark, "armor", now)));
      const through = this.soak(mark, armoured, now);
      absorbed = armoured - through;
      taken = landedHit(through, this.host.random());
      const shields = e.shields!;
      settle(shields, now);
      const dealt = Math.min(shields.value, taken);
      shields.value = Math.max(0, shields.value - taken);
      shields.asOf = now;
      remaining = shields.value;
      if (taken > 0) this.damaged(mark, now);
      if (interrupted) {
        this.host.encounters.interrupt(mark, "DAMAGE", now);
      }
      // Siphon: a share of what the hit dealt comes back as Shields. The striker's own Lightning Rod on the enemy restores
      // its share to them and their party near; another captain's rod does nothing for this hit.
      this.siphon(f, dealt, now);
      const rod = e.statuses?.find(({ id, endsAt, sourceId }) => endsAt > now && sourceId === f.id && statusRule(id)?.conducts);
      if (rod) this.conduct(f, rod, dealt, now);
    }
    const defeated = !isTraining(mark) && remaining === 0;
    // A hit is detail: it reaches only viewers near the fight; its defeat, everyone.
    const near = defeated ? undefined : [f.entity.motion.position, e.motion.position], shields = { ...e.shields! };
    this.host.broadcast("combat_hit", {
      eventId: this.host.serial.event(), actionId, sourceId: f.id, targetId: e.id, abilityId, amount: taken, crit, ...(absorbed > 0 ? { absorbed } : {}),
      shields, defeated, interrupted, ...(periodic ? { periodic: true } : {}), ...(chain ? { chain } : {}),
    }, near, { id: e.id, fields: { shields } });
    if (isTraining(mark)) this.host.trained(f, mark, now);
    else if (defeated) {
      this.dots.delete(e.id);
      this.damaged(mark, now);
      this.stopTarget(e.id, now);
      this.host.defeated(mark, now);
    }
  }
  /** Siphon: a share of the damage `f` dealt an enemy (overkill aside) comes back as Shields. */
  private siphon(f: Fighter, dealt: number, now: number) {
    const restored = dealt * f.stats.mod.siphon, shields = f.combat.shields;
    if (restored <= 0 || f.combat.defeated) return;
    settle(shields, now);
    if (shields.value >= shields.max) return;
    shields.value = Math.min(shields.max, shields.value + restored);
    this.host.sync(f, now);
  }
  /** A Lightning Rod's share of what its marker dealt the enemy: Shields to them and each living member of their party within its reach of them. */
  private conduct(f: Fighter, rod: Status, dealt: number, now: number) {
    const points = dealt * (rod.amount ?? 0);
    if (points <= 0 || f.combat.defeated || !rod.abilityId) return;
    for (const member of this.partyNear(f, f.entity.motion.position, rod.radius ?? 0)) this.heal(f.id, member, rod.abilityId, points, now);
  }

  /**
   * Out of combat a pip resource with `drainSeconds` (Surge) loses one whole pip each `drainSeconds`, the first that long
   * after combat ended or it was last empty: whole steps, never a regenerated fraction, so every reader sees whole pips.
   * Combat, defeat or an empty meter stops the clock; whether anything changed.
   */
  private drain(f: Fighter, now: number): boolean {
    let due = this.drains.get(f), changed = false;
    for (const def of resourceDefs()) {
      const meter = f.resources[def.id];
      if (!def.drainSeconds || !meter) continue;
      if (f.combat.inCombat || f.combat.defeated || meter.value <= 0) { if (due) delete due[def.id]; continue; }
      if (!due) this.drains.set(f, due = {});
      const stepMs = def.drainSeconds * 1000;
      let at = due[def.id] ??= now + stepMs;
      for (; at <= now && meter.value > 0; at += stepMs) { meter.value -= 1; meter.asOf = Math.max(now, meter.asOf); changed = true; }
      if (meter.value > 0) due[def.id] = at;
      else delete due[def.id];
    }
    return changed;
  }

  /** A fighter's clock: the charge completing, the queued press firing, the auto, statuses expiring. */
  tick(f: Fighter, now: number) {
    const c = f.combat;
    if (this.drain(f, now)) this.host.sync(f, now);
    if (this.incapacitated(f, now)) this.cancel(f, "ALL", "INCAPACITATED", now);
    if (c.cast) {
      const cast = c.cast;
      if (cast.channel) {
        this.beamTicks(f, now);
        if (c.cast && now >= cast.endAt) {
          c.cast = null;
          this.endRecovery(f, now);
          this.beams.delete(f);
          this.host.broadcast("action_end", { sourceId: f.id, actionId: cast.actionId, outcome: "COMPLETE" }, this.around(f, cast.targetId));
          this.host.sync(f, now);
        }
      } else {
        try {
          if (!f.kit) throw new Error("NOT_IN_KIT");
          const ability = this.ability(f, cast.abilityId);

          const finishing = now >= cast.endAt, range = abilityRange(f.kit, ability) + COMBAT.castFinishRangeTolerance;
          const bot = ability.hostile ? this.target(f, cast.targetId, finishing ? range : null) : null;
          if (ability.friendly || (ability.either && !bot)) {
            const friend = this.friendOf(f, cast.targetId, raises(ability));
            if (typeof friend === "string") throw new Error(friend);
            if (finishing) {
              const stances = this.friendStances(f, friend), refusal = friendlyRefusal(stances.caster, stances.target, range, this.host.walls, this.host.floors);
              if (refusal) throw new Error(refusal);
            }
            if (c.inCombat && raises(ability)) throw new Error("IN_COMBAT");
          }
          if (now >= cast.endAt) {
            if (bot && !isTraining(bot) && resists(ability, bot.enemy.controlImmunities)) throw new Error("IMMUNE");
            this.afford(f, ability, now);
            c.cast = null;
            this.ended.set(f, cast.endAt);
            this.resolve(f, ability, bot, cast.actionId, now, undefined, now, cast.shape, undefined, cast.targetId);
            this.host.broadcast("action_end", { sourceId: f.id, actionId: cast.actionId, outcome: "COMPLETE" }, this.around(f, cast.targetId));
            this.host.sync(f, now);
          }
        } catch (error) {
          this.cancel(f, "CAST", error instanceof Error ? error.message : "INVALID", now);
        }
      }
    }
    if (c.queued && !c.cast && now >= c.queued.startAt &&
      (now >= c.cycle.endsAt || !this.ability(f, c.queued.abilityId).onCycle)) {
      const action = c.queued, executeAt = action.startAt;
      c.queued = null;
      try {
        this.cast(f, this.ability(f, action.abilityId), action.targetId ?? null, executeAt, executeAt, action);
      } catch (error) {
        this.host.broadcast("action_end", { sourceId: f.id, actionId: action.actionId, outcome: "CANCELLED",
          reason: error instanceof Error ? error.message : "INVALID" }, this.around(f, action.targetId));
        this.host.sync(f, now);
      }
    }
    // The auto runs before statuses expire, so an Overclock ending mid-step still hastes the part before its end.
    this.runAuto(f, now);
    if (c.statuses.some(({ endsAt }) => endsAt <= now)) {
      const ending = c.statuses.filter(({ endsAt }) => endsAt <= now);
      c.statuses = c.statuses.filter(({ endsAt }) => endsAt > now);
      if (ending.some(({ id }) => statusRule(id)?.rated)) this.host.restat?.(f, now);
      this.host.sync(f, now);
    }
  }
  /** A held beam's ticks due by `now`: each strikes its enemy for the beam's share, while the enemy stays in reach, in front and in sight. */
  private beamTicks(f: Fighter, now: number) {
    const beam = this.beams.get(f), kit = f.kit;
    if (!beam || !kit) return;
    const ability = kit.abilities.find(({ id }) => id === beam.abilityId);
    while (beam.nextAt <= Math.min(now, beam.endsAt)) {
      const at = beam.nextAt, mark = this.mark(beam.targetId);
      beam.nextAt += BEAM_TICK_MS;
      const aimed = mark && this.stances(f, mark);
      const refusal = !mark || !ability || !aimed ? "TARGET_LOST"
        : aimRefusal(aimed.caster, aimed.target, abilityRange(kit, ability) + COMBAT.castFinishRangeTolerance, this.host.walls, this.host.floors);
      if (refusal) {
        this.cancel(f, "CAST", refusal, now);
        return;
      }
      this.hit(f, mark!, beam.abilityId, beam.actionId, at, beam.coefficient, true);
    }
  }
  /**
   * Ends the fighter's own ability buff `id` early (right-clicked off); the auto settles first, as at its natural end.
   * One already gone is no matter: what the captain asked for holds.
   */
  endBuff(f: Fighter, id: AbilityStatusId, now: number) {
    const c = f.combat;
    if (!c.statuses.some(status => status.id === id && status.endsAt > now)) return;
    this.runAuto(f, now);
    c.statuses = c.statuses.filter(status => status.id !== id);
    this.host.sync(f, now);
  }
  /** Ends the fighter's charge and/or queued press (`scope` CAST, QUEUE, or both). */
  cancel(f: Fighter, scope: "CAST" | "QUEUE" | "ALL", reason: string, now: number): boolean {
    const c = f.combat;
    let ended = false;
    if (scope !== "QUEUE" && c.cast) {
      const channel = c.cast.channel;
      if (c.cast.channel) {
        this.endRecovery(f, now);
        this.beams.delete(f);
      }
      this.host.broadcast("action_end", { sourceId: f.id, actionId: c.cast.actionId, outcome: "CANCELLED", reason }, this.around(f, c.cast.targetId));
      c.cast = null;
      if (!channel) {
        c.cycle = { startAt: c.cycle.startAt, endsAt: Math.min(c.cycle.endsAt, now) };
        this.ended.set(f, now);
      }
      ended = true;
    }
    if (scope !== "CAST" && c.queued) {
      this.host.broadcast("action_end", { sourceId: f.id, actionId: c.queued.actionId, outcome: "CANCELLED", reason }, this.around(f, c.queued.targetId));
      c.queued = null;
      ended = true;
    }
    if (ended) this.host.sync(f, now);
    return ended;
  }
  /**
 * Where a fighter's cast is seen: about them and its target (alive or a wreck), so its start and its end reach the same
 * nearby viewers; nobody farther off sees it.
 */
  private around(f: Fighter, targetId: string | undefined): Vec3[] {
    const target = targetId && (this.host.encounters.bots.get(targetId) ?? this.host.training(targetId) ?? this.host.fighter(targetId))?.entity.motion.position;
    return target ? [f.entity.motion.position, target] : [f.entity.motion.position];
  }
  /** Damage over time ticks on every afflicted enemy. */
  tickDots(now: number) {
    this.expireControls(now);
    for (const [botId, dots] of [...this.dots]) {
      const bot = this.host.encounters.living(botId);
      if (!bot) {
        this.dots.delete(botId);
        continue;
      }
      for (const dot of [...dots]) {
        const source = this.host.fighter(dot.status.sourceId);
        while (dot.status.ticks! > 0 && dot.nextAt <= now && this.host.encounters.living(botId)) {
          const at = dot.nextAt;
          dot.status.ticks!--;
          dot.nextAt += dot.intervalMs;
          if (source) this.hit(source, bot, dot.status.abilityId!, this.host.serial.action(), at, dot.coefficient, true);
        }
      }
      if (!this.dots.has(botId)) continue;
      const left = dots.filter(({ status }) => status.ticks! > 0 || status.endsAt > now);
      if (left.length !== dots.length) {
        bot.entity.statuses = bot.entity.statuses!.filter((s) => s.id !== "DOT" || left.some(({ status }) => status === s));
        this.dots.set(botId, left);
      }
    }
    for (const [id, dots] of [...this.captainDots]) {
      const f = this.host.fighter(id);
      if (!f || f.combat.defeated) {
        this.captainDots.delete(id);
        continue;
      }
      for (const dot of [...dots]) {
        const bot = this.host.encounters.bots.get(dot.status.sourceId);
        if (!bot) {
          dots.splice(dots.indexOf(dot), 1);
          f.combat.statuses = f.combat.statuses.filter(status => status !== dot.status);
          continue;
        }
        while (dot.status.ticks! > 0 && dot.nextAt <= now && !f.combat.defeated) {
          const at = dot.nextAt;
          dot.status.ticks!--;
          dot.nextAt += dot.intervalMs;
          this.host.dotHit?.(bot, f, dot.status.abilityId!, dot.coefficient, at);
        }
      }
      const left = dots.filter(({ status }) => status.ticks! > 0);
      if (left.length !== dots.length || !left.length) {
        f.combat.statuses = f.combat.statuses.filter(status => status.id !== "DOT" || !status.enemy || left.some(dot => dot.status === status));
        if (left.length) this.captainDots.set(id, left);
        else this.captainDots.delete(id);
        this.host.sync(f, now);
      }
    }
    for (const [id, hots] of [...this.captainHots]) {
      const f = this.host.fighter(id);
      if (!f || f.combat.defeated) {
        this.captainHots.delete(id);
        continue;
      }
      for (const hot of hots) while (hot.status.ticks! > 0 && hot.nextAt <= now) {
        hot.status.ticks!--;
        hot.nextAt += hot.intervalMs;
        this.heal(hot.status.sourceId, f, hot.status.abilityId!, hot.points, now);
      }
      const left = hots.filter(({ status }) => status.ticks! > 0);
      if (left.length === hots.length) continue;
      f.combat.statuses = f.combat.statuses.filter(status => status.id !== "HOT" || left.some(hot => hot.status === status));
      if (left.length) this.captainHots.set(id, left);
      else this.captainHots.delete(id);
      this.host.sync(f, now);
    }
  }
  /** Sandbox: every cooldown, the Cycle and any charge cleared, the character's resources back at their start. */
  reset(f: Fighter, now: number) {
    this.cancel(f, "ALL", "MANUAL", now);
    f.combat.cooldowns = {};
    f.combat.cycle = { startAt: 0, endsAt: 0 };
    for (const def of resourceDefs()) if (def.scope === "CHARACTER") {
      const meter = f.resources[def.id]!;
      meter.value = startValue(def, meter.max);
      meter.asOf = now;
    }
  }
  /** Metres a second the fighter may run: Redline raises it. */
  speedBonus(f: Fighter, now: number): number {
    return runSpeed(f.combat, now) / RUN_SPEED;
  }

  immune(f: Fighter, now: number): boolean { return !!statusWith(f.combat, "immunity", now); }
  private incapacitated(f: Fighter, now: number): boolean {
    return incapacitated(f.combat, now);
  }
  canMove(f: Fighter, now: number): boolean {
    return !f.combat.defeated && !statusWith(f.combat, "immobilizes", now);
  }
  /** Ends a channel's restore: its resource settled where the channel ended, and back at its own rate. */
  private endRecovery(f: Fighter, now: number) {
    const recovery = this.recovering.get(f);
    if (!recovery) return;
    const meter = f.resources[recovery.resource]!;
    settle(meter, Math.min(now, recovery.endsAt));
    meter.regenPerSecond -= recovery.perSecond;
    this.recovering.delete(f);
  }
  private statuses(target: Fighter | Bot): Status[] {
    return "combat" in target ? target.combat.statuses : target.entity.statuses!;
  }
  private changed(target: Fighter | Bot, now: number) {
    if ("combat" in target) this.host.sync(target, now);
    else this.host.encounters.controlChanged(target, now);
  }
  /**
   * The caller owns hostility policy. Controls between captains share diminishing returns across every attacker; an
   * enemy's control on a captain never diminishes (Tenacity still shortens it).
   */
  applyControl(source: Fighter | Bot, target: Fighter | Bot, status: Status, now: number, centre?: Vec3): boolean {
    const rule = statusRule(status.id), category: ControlCategory | undefined = rule?.control;
    const captain = "combat" in target, byCaptain = "combat" in source, sourceId = byCaptain ? source.id : source.entity.id;
    if (captain) {
      if (target.combat.defeated || this.immune(target, now)) return false;
    } else if (category && target.enemy.controlImmunities?.includes(category)) return false;
    let duration = status.endsAt - now;
    // Tenacity shortens crowd control on a captain before diminishing returns weigh it.
    if (captain && category) duration *= Math.max(0, 1 - target.stats.mod.tenacity);
    if (captain && byCaptain && category && CONTROL_CATEGORIES[category].diminishes) duration = this.returns.duration(target.entity.id, category, duration, now);
    if (duration <= 0) return false;
    if (category === "INCAPACITATE") {
      const statuses = this.statuses(target);
      for (let i = statuses.length - 1; i >= 0; i--) {
        const previous = statuses[i]!;
        if (statusRule(previous.id)?.control === "INCAPACITATE" && previous.id !== status.id) {
          if (statusRule(previous.id)?.holds) {
            this.holding.delete(previous.sourceId);
            this.restoreWhileHeld(target, false, now, now, previous.id as AbilityStatusId);
          }
          statuses.splice(i, 1);
        }
      }
    }
    if (rule?.holds && byCaptain) {
      const previous = this.holding.get(sourceId);
      if (previous && previous.target !== target) this.endControl(previous.target, previous.id, now);
      const old = this.statuses(target).find(entry => entry.id === status.id);
      if (old) this.holding.delete(old.sourceId);
      this.holding.set(sourceId, { target, id: status.id as AbilityStatusId });
    }
    // Each captain's Lightning Rod is their own: two healers' marks on one enemy both stand.
    setStatus(this.statuses(target), { ...status, sourceId, startAt: now, endsAt: now + duration, ...(byCaptain ? {} : { enemy: true as const }) }, !!rule?.conducts);
    if (rule?.holds) this.restoreWhileHeld(target, true, now, now, status.id as AbilityStatusId);
    if (captain) {
      if (rule?.incapacitates || target.combat.cast?.channel) this.cancel(target, "ALL", "INCAPACITATED", now);
      if (rule?.silences) this.cancel(target, "ALL", "SILENCED", now);
      if (rule?.immobilizes) this.host.stopMovement?.(target, now);
      if (rule?.incapacitates) this.stopAuto(target, "INCAPACITATED", now);
    } else {
      if (byCaptain) this.host.encounters.claim(target, sourceId, now, COMBAT.actThreat * this.threatOf(source, status.abilityId));
      if (rule?.taunts && byCaptain) this.taunt(source, target, now);
      if (rule?.incapacitates) this.host.encounters.interrupt(target, "INCAPACITATED", now);
      if (rule?.silences) this.host.encounters.interrupt(target, "SILENCED", now);
      if (rule?.immobilizes) {
        if (target.dash) this.host.encounters.halt(target);
        else target.entity.motion = { ...target.entity.motion, velocity: [0, 0, 0] };
      }
    }
    if (rule?.holds && byCaptain && source.combat.auto?.targetId === target.entity.id) this.stopAuto(source, "MANUAL", now);
    if (rule?.displaces) this.displace(source, target, rule.displaces, status.amount ?? 0, now, centre);
    this.changed(target, now);
    return true;
  }
  /**
   * Throws `target` `metres` directly away from `source`, or drags it that far toward them (never into their body). A
   * ground-targeted ability's `centre` stands in for the source: it acts from the middle of what it laid.
   */
  private displace(source: Fighter | Bot, target: Fighter | Bot, mode: "AWAY" | "TOWARD", metres: number, now: number, centre?: Vec3) {
    const from = centre ?? source.entity.motion.position, at = target.entity.motion.position;
    let dx = at[0] - from[0], dz = at[2] - from[2];
    const span = Math.hypot(dx, dz);
    if (span > 1e-6) {
      dx /= span;
      dz /= span;
    } else {
      const yaw = quatYaw(source.entity.motion.orientation);
      dx = Math.sin(yaw);
      dz = Math.cos(yaw);
    }
    const bodies = (centre ? 0 : combatRadius(source.entity)) + combatRadius(target.entity);
    const distance = mode === "AWAY" ? metres : Math.min(metres, span - bodies - PULL_STOP);
    if (distance <= 0) return;
    const direction: Vec3 = mode === "AWAY" ? [dx, 0, dz] : [-dx, 0, -dz];
    if ("combat" in target) this.host.displace?.(target, distance, now, direction);
    else this.host.encounters.displace(target, direction, distance, now);
  }
  /**
   * An enemy's attack lays the effects it carries (`attack.effects`) on a captain its ground caught, through the same
   * entries a captain's ability resolves by: a control lands as `applyControl` allows it, never diminished.
   */
  enemyEffects(b: Bot, attack: EnemyAttack, target: Fighter, now: number) {
    const run: EffectRun = {
      strike() {}, splash() {}, chain() {}, gain() {}, teleport() {}, heal() {}, absorb() {}, hot() {}, refill() {}, raise() {}, cleanse() {}, boon() {},
      burn: effect => this.afflictCaptain(b, target, attack.verb, effect, now),
      interrupt: effect => this.interruptCast(target, (effect.lockoutSeconds ?? COMBAT.interruptLockoutMs / 1000) * 1000, now),
      status: ({ status }) => {
        const entry = statusEntry(status.id)!, amount = (entry.amount as ((def: KitStatus) => number) | undefined)?.(status);
        const fields = (entry.fields as ((def: KitStatus) => object) | undefined)?.(status);
        if (!("duration" in status)) return;
        this.applyControl(b, target, { id: status.id, abilityId: attack.verb, sourceId: b.entity.id, startAt: now, endsAt: now + status.duration,
          ...(amount !== undefined ? { amount } : {}), ...fields }, now);
        // A debuff on a stat (Weakened) changes the captain's numbers as a Tonic does: they are read again.
        if (entry.rule.rated) this.host.restat?.(target, now);
      },
    };
    for (const effect of attack.effects ?? []) {
      const kit = EFFECTS[effect.kind].kit(effect as never) as KitEffect;
      (EFFECTS[kit.kind].resolve as (run: EffectRun, effect: KitEffect) => void)(run, kit);
    }
  }
  /** An enemy's burn on a captain: replaces its own earlier one in place and keeps that one's next tick (never diminished). */
  private afflictCaptain(b: Bot, target: Fighter, verb: string, effect: KitEffectOf<"DOT">, now: number) {
    if (target.combat.defeated || this.immune(target, now)) return;
    const sourceId = b.entity.id, dots = this.captainDots.get(target.id) ?? [], existing = dots.find(({ status }) => status.abilityId === verb && status.sourceId === sourceId);
    const nextAt = refreshedDotNextAt(existing?.nextAt, now, effect.intervalMs), endsAt = now + effect.intervalMs * effect.ticks;
    if (existing) {
      Object.assign(existing, { coefficient: effect.coefficient, intervalMs: effect.intervalMs, nextAt });
      Object.assign(existing.status, { startAt: now, endsAt, ticks: effect.ticks });
    } else {
      const status: Status = { id: "DOT", abilityId: verb, sourceId, startAt: now, endsAt, ticks: effect.ticks, enemy: true };
      dots.push({ status, intervalMs: effect.intervalMs, nextAt, coefficient: effect.coefficient });
      this.captainDots.set(target.id, dots);
      target.combat.statuses.push(status);
    }
    this.host.sync(target, now);
  }
  /**
   * An enemy's interruption: a captain's charge or channel ends and its ability is locked for `ms` (a weapon's Cycle with
   * it when the ability rides the Cycle). The lock rides the cooldown the bar already draws, marked `locked`. With nothing
   * under way it does nothing.
   */
  private interruptCast(target: Fighter, ms: number, now: number) {
    const c = target.combat, cast = c.cast;
    if (!cast || c.defeated || this.immune(target, now)) return;
    const abilityId = cast.abilityId, ability = target.kit?.abilities.find(({ id }) => id === abilityId);
    this.cancel(target, "CAST", "INTERRUPTED", now);
    const endsAt = Math.max(c.cooldowns[abilityId]?.endsAt ?? 0, now + ms);
    c.cooldowns[abilityId] = { startAt: now, endsAt, locked: true };
    if (ability?.onCycle) c.cycle = { startAt: now, endsAt: Math.max(c.cycle.endsAt, now + ms) };
    this.host.sync(target, now);
  }
  /**
   * Damage the captain took from an enemy that pushes back (Enemy.pushback, EnemyAttack.pushback) delays a charge under way by
   * `pushbackMs` for each of its first hits (rules.ts PUSHBACK), and cuts a channel's remaining time by a quarter.
   */
  pushback(f: Fighter, now: number) {
    const cast = f.combat.cast;
    if (!cast || cast.endAt <= now) return;
    if (cast.channel) {
      const lost = channelPushbackMs(cast.endAt - now);
      cast.endAt -= lost;
      const recovery = this.recovering.get(f);
      if (recovery) recovery.endsAt = cast.endAt;
      if (lost > 0) this.host.sync(f, now);
      return;
    }
    const record = this.pushed.get(f);
    const pushes = record?.actionId === cast.actionId ? record : { actionId: cast.actionId, hits: 0 };
    const ms = pushbackMs(pushes.hits);
    pushes.hits++;
    this.pushed.set(f, pushes);
    if (ms <= 0) return;
    cast.endAt += ms;
    this.host.sync(f, now);
  }
  private endControl(target: Fighter | Bot, id: Status["id"], now: number) {
    const statuses = this.statuses(target), index = statuses.findIndex(status => status.id === id);
    if (index < 0) return;
    const status = statuses[index]!;
    statuses.splice(index, 1);
    if (statusRule(id)?.holds) {
      this.holding.delete(status.sourceId);
      this.restoreWhileHeld(target, false, now, Math.min(now, status.endsAt), id as AbilityStatusId);
    }
    const category = statusRule(id)?.control;
    if ("combat" in target && category && !status.enemy) this.returns.end(target.id, category, Math.min(now, status.endsAt));
    this.changed(target, now);
  }
  /**
   * A held enemy recovers its hold's share of its Shields each second, as a sheep does, so holding it is removal rather
   * than a free damage window; letting go settles the recovery at the hold's end. Only enemies are held.
   */
  private restoreWhileHeld(target: Fighter | Bot, held: boolean, now: number, until: number, id: AbilityStatusId) {
    if ("combat" in target) return;
    const shields = target.entity.shields!;
    settle(shields, until);
    target.entity.shields = { ...shields, asOf: now,
      regenPerSecond: held ? shields.max * restoreFractionOf(id) : 0 };
  }
  /** A friendly status laid on a captain or an ally enemy: a stat buff or a Barrier, in place of one of its kind; the captain's stats are read again. */
  private lay(target: Fighter | Bot, status: Status, now: number) {
    if ("combat" in target) {
      if (target.combat.defeated) return;
      setStatus(target.combat.statuses, status, true);
      if (statusRule(status.id)?.rated) this.host.restat?.(target, now);
      this.host.sync(target, now);
    } else {
      setStatus(target.entity.statuses!, status, true);
      this.host.encounters.controlChanged(target, now);
    }
  }
  /** `amount` Shields back to a captain or an enemy, never past their most; what it restored. The fallen take none; immunity does not stop it. */
  private mend(target: Fighter | Bot, amount: number, now: number): number {
    if ("combat" in target) {
      if (target.combat.defeated) return 0;
      const shields = target.combat.shields;
      settle(shields, now);
      const restored = Math.max(0, Math.min(shields.max - shields.value, amount));
      shields.value += restored;
      if (restored > 0) this.host.sync(target, now);
      return restored;
    }
    const shields = { ...target.entity.shields! };
    settle(shields, now);
    const restored = Math.max(0, Math.min(shields.max - shields.value, amount));
    if (restored > 0) {
      target.entity.shields = { ...shields, value: shields.value + restored, asOf: now };
      this.host.encounters.controlChanged(target, now);
    }
    return restored;
  }
  /**
   * A heal of `points` Shields to the captain `friend` from `sourceId` (its ability `abilityId`), and the threat of it. The
   * healer may have gone (a heal over time outlasting them): the Shields land, the threat does not. Whole, as a hit is
   * (rules.ts `byChance`), with no least: a share too small to round up restores nothing that time.
   */
  private heal(sourceId: string, friend: Fighter, abilityId: string, points: number, now: number) {
    const restored = this.mend(friend, Number.isFinite(points) ? byChance(points, this.host.random()) : points, now);
    if (restored <= 0) return;
    const source = this.host.fighter(sourceId), shields = { ...friend.entity.shields! };
    this.host.broadcast("combat_heal", { eventId: this.host.serial.event(), sourceId, targetId: friend.id, abilityId, amount: restored, shields },
      [source?.entity.motion.position ?? friend.entity.motion.position, friend.entity.motion.position], { id: friend.id, fields: { shields } });
    if (source) this.helped(source, friend, restored * this.threatOf(source, abilityId), now);
  }
  /**
   * A Barrier from `f` on `friend`: soaks a `coefficient` of a hit in damage for its duration, and counts as healing for threat.
   * With a lockout it leaves its Spent, and is refused on a friend who still carries this ability's.
   */
  private barrier(f: Fighter, friend: Fighter, ability: KitAbility, { coefficient, durationMs, lockoutMs }: KitEffectOf<"ABSORB">, now: number) {
    if (spentFor(ability, friend.combat.statuses, now)) return;
    const points = healAmount(coefficient, f.stats);
    this.lay(friend, { id: statusIdWith("absorbs"), abilityId: ability.id, sourceId: f.id, startAt: now, endsAt: now + durationMs, amount: points }, now);
    if (lockoutMs !== undefined) this.lay(friend, { id: statusIdWith("spent"), abilityId: ability.id, sourceId: f.id, startAt: now, endsAt: now + lockoutMs }, now);
    this.helped(f, friend, points * ability.threat, now);
  }
  /** Healing over time from `f` on `friend`: replaces `f`'s own of this ability in place and keeps its next tick, as a burn does. */
  private mendOverTime(f: Fighter, friend: Fighter, ability: KitAbility, effect: KitEffectOf<"HOT">, now: number) {
    if (friend.combat.defeated) return;
    const intervalMs = hastedMs(effect.intervalMs, f.combat.haste), points = healAmount(effect.coefficient, f.stats);
    const hots = this.captainHots.get(friend.id) ?? [], existing = hots.find(({ status }) => status.abilityId === ability.id && status.sourceId === f.id);
    const nextAt = refreshedDotNextAt(existing?.nextAt, now, intervalMs), endsAt = now + intervalMs * effect.ticks;
    if (existing) {
      Object.assign(existing, { intervalMs, points, nextAt });
      Object.assign(existing.status, { startAt: now, endsAt, ticks: effect.ticks });
    } else {
      const status: Status = { id: "HOT", abilityId: ability.id, sourceId: f.id, startAt: now, endsAt, ticks: effect.ticks };
      hots.push({ status, intervalMs, nextAt, points });
      this.captainHots.set(friend.id, hots);
      friend.combat.statuses.push(status);
    }
    this.host.sync(friend, now);
  }
  /** The living captains of `f`'s party (`f` too) within `radius` of `at`. */
  private partyNear(f: Fighter, at: Vec3, radius: number): Fighter[] {
    return (this.host.party?.(f.id) ?? [f.id]).flatMap(id => {
      const member = this.host.fighter(id);
      return member && !member.combat.defeated && reachSpan(this.host.floors, at, member.entity.motion.position) <= radius ? [member] : [];
    });
  }
  /**
   * A chain heal: from the captain just healed, the nearest other living member of `f`'s party in sight within the chain's
   * range takes its share of the heal before it, then the nearest to that one, never one already healed, for up to its jumps.
   */
  private arcHeal(f: Fighter, first: Fighter, ability: KitAbility, { jumps, range, share }: KitEffectOf<"CHAIN">, now: number) {
    const healed = new Set<Fighter>([first]);
    let from = first, points = healAmount(effectOf(ability, "HEAL_OTHER")?.coefficient ?? 0, f.stats);
    for (let link = 1; link <= jumps; link++) {
      const at = targetAnchor(from.entity.motion.position, true);
      const next = this.partyNear(f, from.entity.motion.position, range).filter(member => !healed.has(member) &&
        lineOfSight(at, targetAnchor(member.entity.motion.position, true), this.host.walls))
        .sort((a, b) => distance(a.entity.motion.position, from.entity.motion.position) - distance(b.entity.motion.position, from.entity.motion.position))[0];
      if (!next) return;
      healed.add(next);
      points *= share;
      this.heal(f.id, next, ability.id, points, now);
      from = next;
    }
  }
  /** Ground Out on a captain: their newest harmful effect ends (a control, a slow, a debuff or an enemy's burn). */
  private cleanse(friend: Fighter, now: number) {
    const statuses = friend.combat.statuses;
    const harm = [...statuses].reverse().find(({ id, enemy, endsAt }) => endsAt > now && (statusRule(id)?.harmful || (id === "DOT" && enemy)));
    if (!harm) return;
    if (harm.id === "DOT") {
      const dots = this.captainDots.get(friend.id)?.filter(({ status }) => status !== harm);
      if (dots?.length) this.captainDots.set(friend.id, dots);
      else this.captainDots.delete(friend.id);
    }
    if (statusRule(harm.id)?.control) return this.endControl(friend, harm.id, now);
    friend.combat.statuses = statuses.filter(status => status !== harm);
    if (statusRule(harm.id)?.rated) this.host.restat?.(friend, now);
    this.host.sync(friend, now);
  }
  /** Ground Out on an enemy: its newest effect that helps it ends (a stat buff, a Barrier or an aura). */
  private purge(bot: Bot, now: number) {
    const statuses = bot.entity.statuses!;
    const help = [...statuses].reverse().find(({ id, endsAt }) => {
      const rule = statusRule(id);
      return endsAt > now && !!rule && !rule.harmful && !!(rule.rated || rule.absorbs || rule.aura);
    });
    if (!help) return;
    statuses.splice(statuses.indexOf(help), 1);
    this.host.encounters.controlChanged(bot, now);
  }

  private helped(f: Fighter, helped: Fighter, points: number, now: number) {
    const encounters = this.host.encounters;
    const engaged = [...encounters.bots.values()].filter(bot => encounters.living(bot.entity.id) && bot.threat.has(helped.id));
    if (!engaged.length || points <= 0) return;
    const share = points * COMBAT.healingThreat / engaged.length;
    for (const bot of engaged) encounters.assist(bot, f.id, now, share);
  }
  /** Damage of `amount` aimed at `target`, less what its Barrier soaks (a spent Barrier ends); what is left reaches its Shields. */
  soak(target: Fighter | Bot, amount: number, now: number): number {
    if (amount <= 0) return amount;
    const statuses = this.statuses(target), barrier = statuses.find(({ id, endsAt }) => endsAt > now && statusRule(id)?.absorbs);
    if (!barrier) return amount;
    const soaked = Math.min(amount, barrier.amount ?? 0);
    barrier.amount = (barrier.amount ?? 0) - soaked;
    if (barrier.amount <= 1e-9) statuses.splice(statuses.indexOf(barrier), 1);
    this.changed(target, now);
    return amount - soaked;
  }
  /** The share of threat `abilityId` adds for `source` (1 for an enemy's, a burn's tick or anything the kit does not carry). */
  private threatOf(source: Fighter | Bot, abilityId: string | undefined): number {
    return "combat" in source ? source.kit?.abilities.find(({ id }) => id === abilityId)?.threat ?? 1 : 1;
  }
  /** What a live stat buff adds to an enemy's `stat`: its Power raises the damage it deals, its Armour cuts what it takes. */
  enemyRating(bot: Bot, stat: Rating, now: number): number {
    let sum = 0;
    for (const status of bot.entity.statuses ?? []) if (status.endsAt > now && status.stat === stat && statusRule(status.id)?.rated) sum += status.amount ?? 0;
    return sum;
  }
  /** A taunt: the taunter's threat on `bot` rises to the top's and a margin over it, so it fights them (and keeps to them while the taunt lasts). */
  private taunt(source: Fighter, bot: Bot, now: number) {
    const mine = bot.threat.get(source.id) ?? 0;
    let top = 0;
    for (const [id, threat] of bot.threat) if (id !== source.id) top = Math.max(top, threat);
    const need = top + Math.max(COMBAT.actThreat, top * COMBAT.tauntMargin) - mine;
    if (need > 0) this.host.encounters.claim(bot, source.id, now, need);
  }
  /**
   * Auras: every ally within an aura bearer's radius carries its stat buff, laid for AURA_LINGER_MS and laid again as it runs
   * low, so an ally that leaves its reach loses it within that. A captain's allies are their party; an enemy's, the living
   * enemies near it.
   */
  tickAuras(now: number) {
    const encounters = this.host.encounters;
    const bearers: { carrier: Fighter | Bot; at: Vec3; id: string; allies: () => (Fighter | Bot)[] }[] = [];
    for (const f of this.host.fighters()) if (!f.combat.defeated) bearers.push({ carrier: f, at: f.entity.motion.position, id: f.id,
      allies: () => (this.host.party?.(f.id) ?? [f.id]).flatMap(id => { const member = this.host.fighter(id); return member && !member.combat.defeated ? [member] : []; }) });
    for (const b of encounters.bots.values()) if (encounters.living(b.entity.id)) bearers.push({ carrier: b, at: b.entity.motion.position, id: b.entity.id,
      allies: () => [...encounters.bots.values()].filter(other => encounters.living(other.entity.id)) });
    for (const { carrier, at, id, allies } of bearers) {
      const aura = this.statuses(carrier).find(({ endsAt, id: statusId }) => endsAt > now && statusRule(statusId)?.aura);
      if (!aura || aura.radius === undefined || aura.stat === undefined) continue;
      for (const ally of allies()) {
        if (reachSpan(this.host.floors, at, ally.entity.motion.position) > aura.radius) continue;
        const buff = statusIdWith("lends"), held = this.statuses(ally).find(status => status.id === buff && status.sourceId === id && status.abilityId === aura.abilityId && status.stat === aura.stat);
        if (held && held.endsAt - now > AURA_LINGER_MS / 2) continue;
        this.lay(ally, { id: buff, abilityId: aura.abilityId, sourceId: id, startAt: now, endsAt: now + AURA_LINGER_MS,
          ...(aura.amount !== undefined ? { amount: aura.amount } : {}), stat: aura.stat }, now);
      }
    }
  }
  /**
   * One entry of an enemy's support, when its clock comes round (Encounters): a heal or an absorb for the ally in range that
   * needs it most (a heal's `coefficient` is a share of the supporter's attack damage), a stat buff for every ally in range and
   * sight, an aura on the supporter itself.
   */
  support(b: Bot, { effect, range, wounded }: EnemySupport, now: number) {
    const encounters = this.host.encounters, eye = sightOrigin(b.entity.motion.position, true), attack = enemyStats(b.enemy, b.entity.level!).damage.attack;
    const allies = [...encounters.bots.values()].filter(other => other !== b && encounters.living(other.entity.id) &&
      distance(b.entity.motion.position, other.entity.motion.position) <= range && lineOfSight(eye, targetAnchor(other.entity.motion.position, true), this.host.walls));
    const share = (bot: Bot) => resourceAt(bot.entity.shields!, now) / bot.entity.shields!.max;
    const neediest = (needsBarrier: boolean) => allies.filter(bot => share(bot) < (wounded ?? 1 + 1e-9) &&
      (!needsBarrier || !this.statuses(bot).some(({ id, endsAt }) => endsAt > now && statusRule(id)?.absorbs))).sort((x, y) => share(x) - share(y))[0];
    const run = {
      heal: ({ coefficient }) => { const ally = neediest(false); if (ally) this.mend(ally, coefficient * attack, now); },
      absorb: ({ coefficient, durationMs }) => {
        const ally = neediest(true);
        if (ally) this.lay(ally, { id: statusIdWith("absorbs"), abilityId: b.enemy.id, sourceId: b.entity.id, startAt: now, endsAt: now + durationMs, amount: coefficient * attack }, now);
      },
      status: ({ status }) => {
        const entry = statusEntry(status.id)!, amount = (entry.amount as ((def: KitStatus) => number) | undefined)?.(status);
        const fields = (entry.fields as ((def: KitStatus) => object) | undefined)?.(status), duration = "duration" in status ? status.duration : 0;
        const laid = { id: status.id, abilityId: b.enemy.id, sourceId: b.entity.id, startAt: now, endsAt: now + duration, ...(amount !== undefined ? { amount } : {}), ...fields };
        if (entry.rule.aura) this.lay(b, laid, now);
        else for (const ally of allies) this.lay(ally, laid, now);
      },
    } satisfies Pick<EffectRun, "heal" | "absorb" | "status">;
    const kit = EFFECTS[effect.kind].kit(effect as never) as KitEffect;
    (EFFECTS[kit.kind].resolve as (run: EffectRun, effect: KitEffect) => void)(run as unknown as EffectRun, kit);
  }
  /**
   * An enemy's cast turns `attack.self` on its own body as it completes, through the entries its support lays for allies: a
   * heal (a share of its attack damage), a Barrier, a stat buff or an aura it carries.
   */
  castSelf(b: Bot, attack: EnemyAttack, now: number) {
    const damage = enemyStats(b.enemy, b.entity.level!).damage.attack;
    const run = {
      heal: ({ coefficient }) => { this.mend(b, coefficient * damage, now); },
      absorb: ({ coefficient, durationMs }) => this.lay(b, { id: statusIdWith("absorbs"), abilityId: attack.verb, sourceId: b.entity.id, startAt: now, endsAt: now + durationMs, amount: coefficient * damage }, now),
      status: ({ status }) => {
        const entry = statusEntry(status.id)!, amount = (entry.amount as ((def: KitStatus) => number) | undefined)?.(status);
        const fields = (entry.fields as ((def: KitStatus) => object) | undefined)?.(status), duration = "duration" in status ? status.duration : 0;
        this.lay(b, { id: status.id, abilityId: attack.verb, sourceId: b.entity.id, startAt: now, endsAt: now + duration, ...(amount !== undefined ? { amount } : {}), ...fields }, now);
      },
    } satisfies Pick<EffectRun, "heal" | "absorb" | "status">;
    for (const effect of attack.self ?? []) {
      const kit = EFFECTS[effect.kind].kit(effect as never) as KitEffect;
      (EFFECTS[kit.kind].resolve as (run: EffectRun, effect: KitEffect) => void)(run as unknown as EffectRun, kit);
    }
  }
  /** Called only for positive damage that actually reached the target's shields. */
  damaged(target: Fighter | Bot, now: number) {
    for (const [id, { rule }] of Object.entries(STATUSES)) if (rule.breaksOnDamage) this.endControl(target, id, now);
  }
  /** Leaving or falling releases both sides of a source-owned Stasis. */
  cleanup(f: Fighter, now: number) {
    this.cancel(f, "ALL", "TARGET_LOST", now);
    const held = this.holding.get(f.id);
    if (held) this.endControl(held.target, held.id, now);
    this.damaged(f, now);
    this.returns.forget(f.id);
    this.captainDots.delete(f.id);
    this.captainHots.delete(f.id);
    this.pushed.delete(f);
  }
  private expireControls(now: number) {
    for (const [sourceId, { target, id }] of this.holding) {
      const status = this.statuses(target).find(entry => entry.id === id && entry.sourceId === sourceId);
      if (!status) this.holding.delete(sourceId);
      else if (status.endsAt <= now || !this.host.fighter(sourceId) ||
        (!("combat" in target) && !this.host.encounters.living(target.entity.id))) this.endControl(target, id, now);
    }
    this.returns.prune(now);
  }
}

/**
 * Puts `status` in place of any of its kind (a recast replaces what remains); `bySource`: only one of its kind from the same
 * source's same ability, so a buff laid for longer by another source or ability stays (a Rally and an aura's buff on the same stat both count).
 */
function setStatus(statuses: Status[], status: Status, bySource = false) {
  const existing = statuses.findIndex(({ id, stat, sourceId, abilityId }) => id === status.id && stat === status.stat &&
    (!bySource || (sourceId === status.sourceId && abilityId === status.abilityId)));
  if (existing !== -1) statuses.splice(existing, 1);
  statuses.push(status);
}
