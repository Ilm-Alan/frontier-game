// Loot: authored percentages and equal choices (weights where a roll mixes kinds), with finds drawn from level pools.
import { CONTENT, type LootPick, type LootPool, type LootRoll } from "./content";
import { RARITY_LEVELS } from "./gear";
import { lootPool, type PoolEntry } from "./loot-pools";

export interface Drop { item: string; quantity: number }
/** A die: uniform in [0, 1). */
type Rng = () => number;

/**
 * Which rows of a loot window a take of row `index` (every held row when none) takes: that row if it holds something,
 * else nothing. The shard hands them over and the window shows them gone.
 */
export function lootPicks(rows: readonly unknown[], index: number | null | undefined): number[] {
  if (index === null || index === undefined) return rows.flatMap((row, at) => row ? [at] : []);
  return rows[index] ? [index] : [];
}
/** Whether a captain's party is told what they looted (`party_loot`): a Rare or better find. */
export function toldToParty(itemId: string): boolean {
  const item = CONTENT.items[itemId];
  return !!item && "rarity" in item && RARITY_LEVELS[item.rarity] >= RARITY_LEVELS.RARE;
}

const pools = new Map<string, PoolEntry[]>();
/** `pool` at `level` in the loaded content, built once. */
function poolAt(pool: LootPool, level: number): PoolEntry[] {
  const key = `${pool}:${level}`;
  let entries = pools.get(key);
  if (!entries) pools.set(key, entries = lootPool(CONTENT, pool, level));
  return entries;
}
function draw<T extends { weight?: number }>(picks: readonly T[], rng: Rng): T | undefined {
  const total = picks.reduce((sum, pick) => sum + (pick.weight ?? 1), 0);
  let roll = rng() * total;
  for (const pick of picks) if ((roll -= pick.weight ?? 1) < 0) return pick;
  return picks.at(-1);
}
const count = (pick: { min?: number; max?: number }) => [pick.min ?? 1, pick.max ?? pick.min ?? 1] as const;
const known = (tableId: string) => {
  if (!CONTENT.loot[tableId]) throw new RangeError(`unknown loot table ${tableId}`);
};

/**
 * What table `tableId` drops on one roll of its dice at `level` (the kill's or the chest's), stacked by item.
 */
export function rollLoot(tableId: string, level: number, rng: Rng): Drop[] {
  known(tableId);
  const drops: Record<string, number> = {};
  const roll = (rolls: readonly LootRoll[]) => {
    for (const { percent, picks } of rolls) {
      if (rng() * 100 >= percent) continue;
      const pick: LootPick = draw(picks, rng)!;
      if ("table" in pick) roll(CONTENT.loot[pick.table]!.rolls);
      else if ("pool" in pick) {
        const found = draw(poolAt(pick.pool, level), rng);
        if (found) drops[found.item] = (drops[found.item] ?? 0) + 1;
      } else {
        const [min, max] = count(pick);
        drops[pick.item] = (drops[pick.item] ?? 0) + min + Math.floor(rng() * (max - min + 1));
      }
    }
  };
  roll(CONTENT.loot[tableId]!.rolls);
  return Object.entries(drops).map(([item, quantity]) => ({ item, quantity }));
}
/** Expected count of each item one roll of table `tableId` at `level` drops. */
export function expectedLoot(tableId: string, level: number): Record<string, number> {
  known(tableId);
  return expectedRolls(CONTENT.loot[tableId]!.rolls, level);
}
/** Expected count of each item `rolls` at `level` drop: a part of a table, such as its bonus roll alone. */
export function expectedRolls(rolls: readonly LootRoll[], level: number): Record<string, number> {
  const expected: Record<string, number> = {};
  const add = (item: string, n: number) => { expected[item] = (expected[item] ?? 0) + n; };
  const walk = (rolls: readonly LootRoll[], scale: number) => {
    for (const { percent, picks } of rolls) {
      const total = picks.reduce((sum, pick) => sum + (pick.weight ?? 1), 0);
      for (const pick of picks) {
        const share = scale * percent / 100 * (pick.weight ?? 1) / total;
        if ("table" in pick) walk(CONTENT.loot[pick.table]!.rolls, share);
        else if ("pool" in pick) {
          const entries = poolAt(pick.pool, level), weight = entries.reduce((sum, entry) => sum + entry.weight, 0);
          for (const entry of entries) add(entry.item, share * entry.weight / weight);
        } else {
          const [min, max] = count(pick);
          add(pick.item, share * (min + max) / 2);
        }
      }
    }
  };
  walk(rolls, 1);
  return expected;
}
