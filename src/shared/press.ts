// The judgement of an ability press, asked by the shard that decides it and by the client that answers the key at once,
// so the two refuse the same press for the same reason, in the same order. The client passes what it replicates and
// predicts (its own ground world for sight, its predicted pose); the shard passes the poses it rewinds to the press.
import { abilityRange, abilityStart, effectsOf, incapacitated, lacking, pressReady, raises, spentFor, statusRule, statusWith, type Kit, type KitAbility, type PressClock } from "./abilities";
import { CONTENT, type Resource, type Vec3 } from "./content";
import type { Quat } from "./protocol/envelope";
import { notEnough } from "./protocol/zone";
import { COMBAT, combatRadius, facingTarget, inAbilityRange, lineOfSight, sightOrigin, targetAnchor, type Floors, type Sight } from "./rules";

/** What forgives float dust in a press's resource check. */
export const AFFORD_EPSILON = 1e-9;

/** The caster as aiming reads them: where they stand and which way they face. */
export interface Stance { position: Vec3; orientation: Quat }
/**
 * The body aimed at: where it stands, what it is (its radius follows), the hard-control categories it resists, for a
 * training target its prop's slot id (its own body never hides it), and for a captain the statuses they carry (a Barrier
 * they can't take again yet).
 */
export interface Aimed {
  position: Vec3; kind: string; enemyId?: string; controlImmunities?: readonly string[]; through?: string; self?: true;
  statuses?: readonly { id: string; abilityId?: string; endsAt: number }[];
}

/** Why a combatant may not act now: `DEFEATED` or held, blinded or isolated (`INCAPACITATED`), or null. */
export function actionRefusal(combat: Pick<PressClock, "statuses"> & { defeated: boolean }, now: number): "DEFEATED" | "INCAPACITATED" | null {
  return combat.defeated ? "DEFEATED" : incapacitated(combat, now) ? "INCAPACITATED" : null;
}

/** Why a shot from `caster` cannot reach `target`: out of `range` (null: not asked), not in the caster's front arc, or covered. */
export function aimRefusal(caster: Stance, target: Aimed, range: number | null, sight: Sight, floors: Floors | null): "OUT_OF_RANGE" | "NOT_FACING" | "NO_LINE_OF_SIGHT" | null {
  if (range !== null && !inAbilityRange(caster, target, range, combatRadius(target), floors)) return "OUT_OF_RANGE";
  if (!facingTarget(caster.position, caster.orientation, target.position)) return "NOT_FACING";
  if (!lineOfSight(sightOrigin(caster.position), targetAnchor(target.position, true), sight, target.through)) return "NO_LINE_OF_SIGHT";
  return null;
}

/**
 * Why a friendly ability from `caster` cannot reach the captain `target`: out of `range` or covered. Facing is not asked of a
 * friend: a heal reaches whoever is in range and sight, in front or behind. The caster themselves are always reached.
 */
export function friendlyRefusal(caster: Stance, target: Aimed, range: number | null, sight: Sight, floors: Floors | null): "OUT_OF_RANGE" | "NO_LINE_OF_SIGHT" | null {
  if (target.self) return null;
  if (range !== null && !inAbilityRange(caster, target, range, combatRadius(target), floors)) return "OUT_OF_RANGE";
  if (!lineOfSight(sightOrigin(caster.position), targetAnchor(target.position, true), sight, target.through)) return "NO_LINE_OF_SIGHT";
  return null;
}

/** The prop slot id of the training target `trainingId` in zone `zoneId`, whose own body never hides it; none for any other entity. */
export function trainingProp(zoneId: string, trainingId: string | undefined): string | undefined {
  return trainingId ? CONTENT.zones[zoneId]?.training?.find(({ id }) => id === trainingId)?.prop : undefined;
}

/** `NOT_ENOUGH_<resource>` for the first resource the holder cannot pay `ability`'s cost of at `now`, or null. */
export function affordRefusal(ability: Pick<KitAbility, "id" | "costs">, held: PressInput["held"], combat: Pick<PressClock, "statuses" | "level">, now: number): string | null {
  const short = lacking(ability, held, combat, now, AFFORD_EPSILON);
  return short ? notEnough(short) : null;
}

/** Whether a target resisting `immunities` shrugs off a hard control `ability` lays on one target. */
export function resists(ability: Pick<KitAbility, "effects">, immunities: readonly string[] | undefined): boolean {
  if (!immunities) return false;
  return effectsOf(ability, "STATUS").some(({ status, radius }) => {
    const control = statusRule(status.id)?.control;
    return !!control && radius === undefined && immunities.includes(control);
  });
}

/** Everything a press is judged by. */
export interface PressInput {
  ability: KitAbility;
  kit: Pick<Kit, "range" | "cycleMs">;
  combat: Pick<PressClock, "statuses" | "haste" | "level" | "cycle" | "cooldowns" | "cast"> & { defeated: boolean; inCombat?: boolean };
  /** When the press began: the key, not the arrival of its command. Cooldown, Cycle, statuses, Hot Launch and the cost are judged as of it. */
  now: number;
  /** Whether the caster is translating or airborne now (shared/ground.ts movingOnFoot). */
  moving: boolean;
  /** What the caster holds of a resource at `now`; undefined: they hold none, so it is not checked. */
  held(resource: Resource): number | undefined;
  /** What blocks sight. */
  sight: Sight;
  /** The floors range is measured over (shared/rules.ts `reachedAt`); null where no ground is known. */
  floors: Floors | null;
  /**
   * Where the caster and the target named stand, or why there is none (`NO_TARGET`: none named; `INVALID_TARGET`: the one
   * named is not a living mark). An instant is judged where both stood at the press and a charge from where they stand
   * now (`charged`); asked only of an ability that is aimed.
   */
  aim(charged: boolean): { caster: Stance; target: Aimed } | "NO_TARGET" | "INVALID_TARGET";
  /** The ground point the press chose, for a ground-targeted ability (its reach is the server's to clamp): none is `NO_GROUND`. */
  ground?: Vec3 | null;
}

/**
 * Why `ability` cannot begin now, in the order the shard checks: the caster's state, a charge while moving, a ground-targeted
 * ability's missing point, the aim (target, reach, facing, sight), a resisted control, a Barrier the friend can't take yet or a
 * resource their weapon doesn't use,
 * a raise in combat, the cooldown and the cost. An ability for either side is judged as a friendly one on a captain and as a
 * directed one on anything else.
 */
export function castRefusal(input: PressInput): string | null {
  const { ability, kit, combat, now } = input;
  const stopped = actionRefusal(combat, now);
  if (stopped) return stopped;
  if (statusWith(combat, "silences", now)) return "SILENCED";
  const charged = abilityStart(kit.cycleMs, ability, combat, now).charge > 0;
  if (charged && input.moving) return "MOVING";
  if (ability.placed && !input.ground) return "NO_GROUND";
  if (ability.hostile || ability.friendly || ability.either) {
    const aimed = input.aim(charged);
    if (typeof aimed === "string") return aimed;
    const friendly = ability.friendly || (ability.either && (!!aimed.target.self || aimed.target.kind === "PLAYER"));
    const blocked = friendly ? friendlyRefusal(aimed.caster, aimed.target, abilityRange(kit, ability), input.sight, input.floors)
      : aimRefusal(aimed.caster, aimed.target, abilityRange(kit, ability), input.sight, input.floors);
    if (blocked) return blocked;
    if (!friendly && resists(ability, aimed.target.controlImmunities)) return "IMMUNE";
    if (friendly && spentFor(ability, aimed.target.statuses, now)) return "SPENT";
  }
  if (combat.inCombat && raises(ability)) return "IN_COMBAT";
  if ((combat.cooldowns[ability.id]?.endsAt ?? 0) > now) return "ON_COOLDOWN";
  return affordRefusal(ability, input.held, combat, now);
}

/** What a press comes to: refused, held until `queued` (a press a moment before it frees up), or beginning at once. */
export type PressVerdict = { refused: string } | { queued: number } | { begins: true };

/**
 * Judges a press of `input.ability`: the caster's state; an auto starts at a target; otherwise the press is held when its
 * cooldown or Cycle frees up within `COMBAT.inputQueueMs`, refused beyond that, and judged as a cast when it is free.
 * A held press is judged again when it begins.
 */
export function judgePress(input: PressInput): PressVerdict {
  const { ability, combat, now } = input;
  const stopped = actionRefusal(combat, now);
  if (stopped) return { refused: stopped };
  if (ability.kind === "AUTO") {
    const aimed = input.aim(false);
    return typeof aimed === "string" ? { refused: aimed } : { begins: true };
  }
  if (statusWith(combat, "silences", now)) return { refused: "SILENCED" };
  const { cooldownEnds, cycleEnds, ready } = pressReady(combat, ability);
  if (ready > now) {
    return ready - now > COMBAT.inputQueueMs ? { refused: cooldownEnds >= cycleEnds ? "ON_COOLDOWN" : "ON_CYCLE" } : { queued: ready };
  }
  const refusal = castRefusal(input);
  return refusal ? { refused: refusal } : { begins: true };
}
