// How a ground shot shows. The server applies a projectile's hit when it lands (shared/shots.ts): its `combat_launch`
// starts the projectile, flown for the flight it gives, and its `combat_hit` comes as it lands. What a hit shows (the
// impact, the struck shield, the hit's sound, the damage number, the target's Shields and its fall) waits only for the
// blow to be struck (`hitLanding`): a machine's swing reaching its target, a player's first round leaving the muzzle,
// a chain's earlier jumps. The effects (view/effects.ts), the HUD and landings.ts all wait the same.
import { CONTENT } from "../shared/content";
import { strikeAt } from "./beats";
import type { CombatHit, Entity } from "../shared/protocol";

/** Seconds between one jump of a chain and the next: each arc is seen to leap on, not the whole web at once. */
export const CHAIN_BEAT = 0.05;
/** Seconds after the first strike that this hit lands: 0 unless it is a jump of a chain. */
export function chainWait(hit: Pick<CombatHit, "chain">): number {
  return (hit.chain?.link ?? 0) * CHAIN_BEAT;
}

/** A damage-over-time tick, which fires nothing. An auto's pulse is periodic too, but each one is a shot. */
export function isTick(hit: Pick<CombatHit, "periodic" | "abilityId">): boolean {
  return !!hit.periodic && CONTENT.abilities[hit.abilityId]?.kind !== "AUTO";
}
/**
 * A hit its shooter fired, drawn as their shot: an ability's own, never a damage-over-time tick nor a blow a mod deals by
 * itself (Feedback's return), which fires no weapon and has no ability to draw.
 */
export function isFired(hit: Pick<CombatHit, "periodic" | "abilityId">): boolean {
  return CONTENT.abilities[hit.abilityId] !== undefined && !isTick(hit);
}

/** Seconds from a hit's arrival to its showing: its blow struck by `source` (beats.ts `strikeAt`), then the jumps of its chain before it. */
export function hitLanding(hit: Pick<CombatHit, "abilityId" | "chain">, source: Entity | undefined): number {
  return strikeAt(source?.enemyId, hit.abilityId) + chainWait(hit);
}
