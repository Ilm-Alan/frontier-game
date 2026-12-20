import { CONTENT } from "./content";
import { presentationType } from "./abilities";

/** Seconds any flight takes at the least (point blank still flies) and at the most (across the room). */
export const FLIGHT = { min: 0.06, max: 0.45 } as const;

/** Metres a second `abilityId`'s shot crosses at as its weapon type carries it; 0: none. */
export function shotSpeed(abilityId: string): number {
  return CONTENT.abilities[abilityId]?.shotSpeed ?? CONTENT.weaponTypes[presentationType(abilityId)]?.shotSpeed ?? 0;
}

/** Milliseconds a shot at `speed` takes from `from` to `to` (the shooter's and the target's positions); 0 for none. */
export function flightMs(speed: number, from: readonly number[], to: readonly number[]): number {
  if (!speed) return 0;
  const metres = Math.hypot(to[0]! - from[0]!, to[1]! - from[1]!, to[2]! - from[2]!);
  return 1000 * Math.min(FLIGHT.max, Math.max(FLIGHT.min, metres / speed));
}
