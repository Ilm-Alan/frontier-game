// Level pools: the gear, mods and consumables a kill or chest of a given level can find, derived from the items
// themselves so a new item drops without a list to keep. Pure over the content it is handed, so validation can ask it
// of unloaded data.
import type { ConsumableEffect, Item, LootPool, LootTable, Quest, Rarity, Vendor } from "./content/types";

/**
 * A pool at level L holds every item of its kinds whose level is L or the few below it (`levels`, L itself counted),
 * never above it: a find is always wearable and a chest's supplies are of its own tier. Where nothing is that near, it
 * holds the nearest level below that has anything, as near as that reaches (the floor), so a level is never empty for
 * want of content of its own. A quest reward, anything on a shelf or anything a loot table names never drops as gear or
 * a mod, so a boss's keepsake comes from the boss alone; supplies are for using, so shelf stock and quest rewards are
 * found too. Rarer items weigh less (`rarity`): a find is mostly Common.
 * A supply is drawn by type first (`supply`, each type's share of the draws among the types the pool holds), then
 * evenly among that type's items, so adding items of a type never makes it commoner.
 */
export const LOOT_POOL = {
  levels: { GEAR: 2, MOD: 2, SUPPLY: 3 } as const satisfies Record<LootPool, number>,
  kinds: { GEAR: ["PART", "WEAPON"], MOD: ["MOD"], SUPPLY: ["CONSUMABLE"] } as const satisfies Record<LootPool, readonly Item["kind"][]>,
  rarity: { COMMON: 1, UNCOMMON: 1 / 2, RARE: 1 / 4, EPIC: 1 / 8, LEGENDARY: 1 / 16 } as const satisfies Record<Rarity, number>,
  supply: { TONIC: 2, JOLT: 1, FOOD: 1 } as const satisfies Record<ConsumableEffect["kind"], number>,
} as const;

export interface PoolContent {
  items: Readonly<Record<string, Item>>;
  questList: readonly Pick<Quest, "rewards">[];
  vendors: Readonly<Record<string, Pick<Vendor, "stock">>>;
  loot: Readonly<Record<string, Pick<LootTable, "rolls">>>;
}
export interface PoolEntry { item: string; weight: number }

/** The items `pool` finds at `level`, each with its draw weight; empty only when it has nothing at or below that level. */
export function lootPool(c: PoolContent, pool: LootPool, level: number): PoolEntry[] {
  const kinds: readonly Item["kind"][] = LOOT_POOL.kinds[pool];
  const kept = pool === "SUPPLY" ? null : new Set([
    ...c.questList.flatMap(({ rewards }) => [...(rewards.items ?? []).map(({ item }) => item), ...(rewards.choice ?? [])]),
    ...Object.values(c.vendors).flatMap(({ stock }) => stock),
    ...Object.values(c.loot).flatMap(({ rolls }) => rolls.flatMap(({ picks }) => picks.flatMap(pick => "item" in pick ? [pick.item] : []))),
  ]);
  const below = Object.values(c.items).flatMap(it => (it.kind === "PART" || it.kind === "WEAPON" || it.kind === "MOD" || it.kind === "CONSUMABLE")
    && kinds.includes(it.kind) && it.level <= level && !kept?.has(it.id) ? [it] : []);
  const near = (top: number) => below.filter(it => it.level <= top && it.level > top - LOOT_POOL.levels[pool]);
  const found = near(level), held = found.length || !below.length ? found : near(Math.max(...below.map(it => it.level)));
  const ofType = { JOLT: 0, TONIC: 0, FOOD: 0 };
  for (const it of held) if (it.kind === "CONSUMABLE") ofType[it.effect.kind]++;
  return held.map(it => ({ item: it.id, weight: it.kind === "CONSUMABLE" ? LOOT_POOL.supply[it.effect.kind] / ofType[it.effect.kind] : LOOT_POOL.rarity[it.rarity] }));
}
