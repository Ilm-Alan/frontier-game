// Combat presentation shared by the renderer, the audio and the publication gate: each weapon type's default shot (content/
// weapon-types.ts `shot`) under each ability's differences from it (content/abilities.ts `presentation`). A status's look is its
// registry entry's (shared/combat/statuses.ts); a weapon's clips are its model file's (build/weapons/<type>.ts).
import { presentationType, strikes } from "../shared/abilities";
import { showsOf } from "../shared/combat/effects";
import { CONTENT, UNARMED_WEAPON, type AbilityPresentation, type ShotLook } from "../shared/content";

export type { ShotLook };

/** The ability `abilityId`'s presentation as content authors it (none: the defaults). */
export const presentationOf = (abilityId: string): AbilityPresentation | undefined => CONTENT.abilities[abilityId]?.presentation;
/** The shot of `abilityId` as its weapon type carries it; null for an ability that strikes nothing. */
export function shotOf(abilityId: string): ShotLook | null {
  const ability = CONTENT.abilities[abilityId];
  if (!ability || !strikes(ability)) return null;
  const type = presentationType(abilityId);
  const base = type === UNARMED_WEAPON.id ? UNARMED_WEAPON.shot : CONTENT.weaponTypes[type]?.shot;
  return { ...base, ...ability.presentation?.shot } as ShotLook;
}
/** Whether a player's fire clip plays for this ability: a generic recoil for a directed one, none for a self cast; undefined for no ability. */
export function fireSupport(abilityId: string): "generic" | "none" | undefined {
  const ability = CONTENT.abilities[abilityId];
  return ability ? ability.target === "SELF" ? "none" : "generic" : undefined;
}
/** What a teleport shows at each end of the jump, and the cue heard where it lands: the effect kind's look (shared/combat/effects.ts TELEPORT), not an ability's. */
export const TELEPORT_LOOK = { effect: "phaseShift", cue: "phase_shift" } as const;
/** Whether an ability's gesture plays as its cast starts, because nothing it leaves on its caster shows it (a jump, a burst that roots the enemies round it); else the status it leaves tells it (view/actors.ts), or a channel loops it. */
export function gestureAtCast(abilityId: string): boolean {
  const ability = CONTENT.abilities[abilityId];
  return !!ability?.presentation?.gesture && showsOf(ability).includes("CAST");
}
/** Whether a cast of this ability shows something as it takes hold (`on` START) or lets go (`on` END). */
export function showsAt(abilityId: string, on: "START" | "END"): boolean {
  const presentation = presentationOf(abilityId);
  return presentation?.release?.on === on || on === "START" && gestureAtCast(abilityId);
}
