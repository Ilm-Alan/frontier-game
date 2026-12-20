// The consumable rules both ends share: each type's cooldown group, which running food or drink a new one
// replaces, and how a consumable reads. Pure.
import { CONTENT, type FoodKind, type ConsumableEffect, type ConsumableItem, type CooldownGroup } from "./content";
import { copyTable, say, template } from "./copy";
import { minutes, percent, seconds } from "./format";

export const CONSUMABLE_TYPE_NAMES: Readonly<Record<CooldownGroup, string>> = { JOLT: "Jolt", TONIC: "Tonic" };
export const FOOD_NAMES: Readonly<Record<FoodKind, string>> = { TEA: "Tea", BAKE: "Bake", PRESERVE: "Preserve" };
/** Seconds each cooldown group locks every item in it after a use. */
export const CONSUMABLE_COOLDOWN_SECONDS: Readonly<Record<CooldownGroup, number>> = { JOLT: 60, TONIC: 120 };
/** Seconds a Tonic always lapses before it is ready again, Persistence or not: a Tonic is drunk, never worn. */
export const TONIC_GAP_SECONDS = 10;

/** What a consumable does, in one sentence. */
const CONSUMABLE_TEXT = copyTable("consumable effects", "tooltip", {
  JOLT: template((amount: number, resource: string) => `Restores ${amount} ${resource}.`, [20, "Shields"], [20, "Focus"], [200, "Energy"]),
  TONIC: template((amount: string, stat: string, time: string) => `+${amount} ${stat} for ${time}.`, ["10%", "Haste", "30s"]),
  FOOD: template((stats: string, time: string) => `${stats} for ${time}.`, ["+5 Haste", "10m"]),
});
const TONIC_NAMES = { haste: "Haste", crit: "Critical", impact: "Impact", armor: "Armour" } as const;
const RATING_NAMES = { shields: "Shields", haste: "Haste", crit: "Critical", impact: "Impact", armor: "Armour" } as const;
/** A consumable's type as players read it: Jolt, Tonic, Tea, Bake, or Preserve. */
export function consumableType(effect: ConsumableEffect): string {
  return effect.kind === "FOOD" ? FOOD_NAMES[effect.food] : CONSUMABLE_TYPE_NAMES[effect.kind];
}
/** What a Jolt restores, as players read it: Shields, or a resource by its own name. */
export const joltMeterName = (restores: string): string => restores === "SHIELDS" ? "Shields" : CONTENT.resources[restores]?.name ?? restores;
/** What it does, in one sentence; changing a number changes its tooltip too. A Jolt names the meter it fills, by that resource's own name. */
export function consumableEffectText(effect: ConsumableEffect): string {
  if (effect.kind === "JOLT") return say(CONSUMABLE_TEXT, "JOLT", effect.amount, joltMeterName(effect.restores));
  if (effect.kind === "TONIC") return say(CONSUMABLE_TEXT, "TONIC", percent(effect.amount), TONIC_NAMES[effect.stat], seconds(effect.seconds));
  const stats = Object.entries(effect.stats).map(([key, value]) => `+${value} ${RATING_NAMES[key as keyof typeof RATING_NAMES]}`).join(", ");
  return say(CONSUMABLE_TEXT, "FOOD", stats, minutes(effect.minutes));
}
/** The consumable an item id names, or undefined. */
export function consumable(itemId: string | undefined): ConsumableItem | undefined {
  const item = itemId ? CONTENT.items[itemId] : undefined;
  return item?.kind === "CONSUMABLE" ? item : undefined;
}
/** The cooldown group a consumable's type shares; food and drink have none. */
export function cooldownGroup(effect: ConsumableEffect): CooldownGroup | null {
  return effect.kind === "FOOD" ? null : effect.kind;
}
/** Seconds a Tonic runs: Persistence (`endurance`) lengthens it, never past `TONIC_GAP_SECONDS` short of its cooldown. */
export function tonicSeconds(seconds: number, endurance: number): number {
  return Math.min(seconds * (1 + endurance), CONSUMABLE_COOLDOWN_SECONDS.TONIC - TONIC_GAP_SECONDS);
}
let persistence: number | undefined;
/** Persistence's hard cap: enough that every Tonic, the shortest included, runs as long as it may; past it points do nothing. */
export function persistenceCap(): number {
  return persistence ??= Math.max(0, ...Object.values(CONTENT.items).flatMap(item => item.kind === "CONSUMABLE" && item.effect.kind === "TONIC"
    ? [(CONSUMABLE_COOLDOWN_SECONDS.TONIC - TONIC_GAP_SECONDS) / item.effect.seconds - 1] : []));
}
/** A running food or drink, by its item and when it ends. */
export interface RunningFood { itemId: string; endsAt: number }
/** The running food or drink that using `itemId` ends: the one of its kind (one Tea, one Bake, one Preserve run at once). */
export function foodReplaced<T extends RunningFood>(running: readonly T[], itemId: string): T | null {
  const effect = consumable(itemId)?.effect;
  if (effect?.kind !== "FOOD") return null;
  return running.find((other) => {
    const its = consumable(other.itemId)?.effect;
    return its?.kind === "FOOD" && its.food === effect.food;
  }) ?? null;
}
