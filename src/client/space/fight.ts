// The helm's side of fighting (Combat, Fight), the pure parts: how long a struck shield answers and how
// its light eases out and the defence gauge's shares.
// space/combat.ts runs it at the helm; fight-fx.ts draws, fight-hud.ts shows.
import type { ShipDefense } from "../../shared/content";
import type { Defense, DefenseView } from "../../shared/fight";

/** A bolt on a shield ripples briefly where it struck (fight-fx.ts). */
export const SHIELD_FX = { struck: 0.3 } as const;
/** How much of a struck shield's light is left (0–1) `age` s into its `life` s: all of it at once, easing out. */
export function shieldFade(age: number, life: number): number {
  if (age < 0 || age >= life) return 0;
  const k = 1 - age / life;
  return k * k;
}

/** The single Shields gauge's share (0–1), with its points when they are known (the own ship's). */
export interface DefenseGauge { share: number; points?: { value: number; max: number } }
const gauge = (value: number, max: number): DefenseGauge => {
  const share = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return { share };
};
/** The own ship's Shields gauge from points against its maximum. */
export function defenseGauge(defense: Defense, max: Pick<ShipDefense, "shields">): DefenseGauge {
  return { ...gauge(defense.shields, max.shields), points: { value: Math.max(0, Math.min(max.shields, defense.shields)), max: max.shields } };
}
/** A ship's or enemy's Shields gauge from its entity's normalized share. */
export function viewGauge(view: DefenseView): DefenseGauge {
  return gauge(view.shields, 1);
}
