// Every person wears the one suit, painted in their own colours (src/shared/suit.ts); equipment never changes it.
import type { GearStat, Item, ItemStat, ModStat, Rarity, Rating } from "./content/types";
import type { SuitColours } from "./suit";
import { LEVEL_ONE_SHIELDS, powerAt } from "./power";

/** Logical review subject for an NPC loadout; not a composed asset root. */
export const contactRoot = (id: string) => `person:contact:${id}`;
/** Logical review subject for a station crew loadout; not a composed asset root. */
export const crewRoot = (id: string) => `person:crew:${id}`;

/** Unseen part sockets: socket identity never implies a particular secondary or visual region. */
export const PART_SOCKETS = [
  "REACTOR", "MATRIX", "CAPACITOR", "CONDUIT", "PLATING", "DAMPENER",
  "COOLANT", "RELAY", "SERVOS", "OPTICS", "GYRO", "STABILISER",
] as const;
export type PartSocket = (typeof PART_SOCKETS)[number];
/** First authored gear level per socket: a content pacing floor, never a lock on the socket (the item's own level is). */
export const PART_FIRST_LEVEL: Readonly<Record<PartSocket, number>> = {
  REACTOR: 1, PLATING: 1, OPTICS: 3, CAPACITOR: 4, SERVOS: 6, COOLANT: 8,
  CONDUIT: 9, DAMPENER: 11, RELAY: 12, MATRIX: 14, STABILISER: 16, GYRO: 18,
};
/**
 * Designer budgets per budget level, in on-level Common items: rarity adds the levels in `RARITY_LEVELS`. An item's
 * budget is value, not points: `value` × powerAt(budget level) per item, spent across its stats at their exchange rates
 * (`STAT_RATES`), within `spread` of it unless whole points of its stats can't come nearer. A part is one item of gear
 * stats; a weapon is `weapon` items of Power and mod stats, on top of the Power its kit's kill time sets; a mod is `mod`
 * of an item of mod stats. Credits are not budget: sale values and prices follow the income curve (rules.ts `INCOME`).
 * References, not runtime formulas: progression warns when an item strays.
 */
export const GEAR_BUDGET = { value: 3, spread: 0.05, weapon: 2, mod: 0.5 } as const;
/** An on-level Common weapon's Power bonus, on average: each weapon's own is set by its kit's kill time, so it drifts round this. */
export const WEAPON_POWER = 0.5;
/**
 * Parity Shields: an on-level item spent wholly on Shields at the exchange every other gear stat is priced against
 * adds this share of the captain's base Shields, at every level.
 */
const ON_LEVEL_SHIELDS_SHARE = 0.075;
/**
 * Shields buy this much more than parity per point of budget, so they lead every other gear stat. Armour multiplies
 * every restore (Jolts, Siphon) by the effective Shields it adds and Shields do not; the premium pays for that, which
 * the value report's attrition leaves out. Armour still overtakes a deep enough Shields stack, as each Shields point
 * dilutes the others.
 */
export const SHIELDS_PREMIUM = 1.4;
/**
 * Points of every rating and mod stat that one point of budget buys, all alike, so an item's lines read about the same
 * size whatever they carry: a level 1 item reads 1 or 2 a line, and whole points round coarsely until the numbers grow
 * (about a third off at level 1, a few percent by level 20). Shields are counted raw instead (`STAT_RATES.shields`).
 */
export const POINTS_PER_BUDGET = 0.5;
/**
 * The effect one point of budget buys of each rating: the exchange that cuts a player's attrition (on-level Common parts
 * in every open socket) as much as parity Shields at the level cap (the value report fits every price there, Impact at
 * the player's own Critical).
 * Armour's is effective Shields; Critical's is its first point's crit chance.
 */
const BUDGET_EFFECT: Readonly<Record<Rating, number>> = { power: 0.0375, armor: 0.025, haste: 0.02505, crit: 0.0346, impact: 0.1 };
/**
 * What one rating point does, before the per-level divisor (rules.ts `characterStats`): its budget effect over
 * `POINTS_PER_BUDGET`. Power adds to every hit; Armour adds effective Shields (a share of max Shields' worth), its
 * reduction R ÷ (1 + R); Haste speeds every attack; Critical's first point adds crit chance, each removing the same share
 * of the chance left to miss; Impact adds to the crit multiplier.
 */
export const RATING_EFFECT: Readonly<Record<Rating, number>> =
  Object.fromEntries(Object.entries(BUDGET_EFFECT).map(([rating, effect]) => [rating, effect / POINTS_PER_BUDGET])) as Record<Rating, number>;
/**
 * Mod stats in the order players read them, three groups of four (the character sheet's columns): combat (Siphon,
 * Recharge, Feedback, Erosion), the resources (Composure and Clarity for Focus, Capacity and Current for Energy), and the
 * captain (Tenacity, the consumables' Potency and Persistence, and travel's Momentum).
 */
export const MOD_STATS = ["siphon", "recharge", "feedback", "erosion", "maxFocus", "focusRegen", "maxEnergy", "energyRegen",
  "tenacity", "strength", "endurance", "stride"] as const satisfies readonly ModStat[];
/** Mod stats a weapon never carries: they are about the captain, not the gun. */
export const MOD_ONLY_STATS: Readonly<Partial<Record<ModStat, true>>> = { strength: true, endurance: true, stride: true };
/**
 * The effect one point of budget buys of each mod stat: half an on-level item's worth where the stat applies (the value
 * report's `modStatNeeds`: a long fight against one enemy for sustain and Feedback, ⅓ of the time crowd-controlled
 * for Tenacity, consumables used whenever ready, half of play spent travelling; `--mods` measures Erosion and the
 * resource stats in real combat over a short and a raid-length fight: Focus's at one kill, Energy's at the raid-length fight).
 */
const MOD_BUDGET_EFFECT: Readonly<Record<ModStat, number>> = {
  siphon: 0.0109, recharge: 0.00088, feedback: 0.0814, tenacity: 0.0428, erosion: 0.148, maxFocus: 0.0998, focusRegen: 0.0395,
  maxEnergy: 0.0858, energyRegen: 0.0357, strength: 0.0924, endurance: 0.667, stride: 0.0214,
};
/**
 * What one mod-stat point does, before the per-level divisor, as gear ratings: its budget effect over
 * `POINTS_PER_BUDGET`; linear, and uncapped but for Persistence. Siphon restores that share of damage dealt as Shields;
 * Recharge regenerates that share of max Shields a second in combat; Feedback returns that share of an auto attack's
 * damage taken, after Armour; Tenacity shortens crowd control on the captain; Erosion adds to damage over time; the
 * resource stats add to Focus's and Energy's maximum and regeneration; Potency (`strength`) adds to what Jolts, Tonics
 * and food give; Persistence (`endurance`) lengthens Tonics, at most until every Tonic lasts its cooldown less
 * `TONIC_GAP_SECONDS` (`persistenceCap`); Momentum (`stride`) adds to run speed out of combat.
 */
export const MOD_EFFECT: Readonly<Record<ModStat, number>> =
  Object.fromEntries(Object.entries(MOD_BUDGET_EFFECT).map(([stat, effect]) => [stat, effect / POINTS_PER_BUDGET])) as Record<ModStat, number>;
/**
 * Exchange rates: points of each stat one point of budget buys. Every rating and mod stat buys `POINTS_PER_BUDGET`;
 * Shields are raw, at parity (`ON_LEVEL_SHIELDS_SHARE`) times `SHIELDS_PREMIUM`; like ratings, their share of the
 * captain's base stays constant along the power curve. The value report does not rebudget authored gear when the
 * captain's Shields curve changes.
 */
export const STAT_RATES: Readonly<Record<ItemStat, number>> = {
  shields: LEVEL_ONE_SHIELDS * ON_LEVEL_SHIELDS_SHARE * SHIELDS_PREMIUM / GEAR_BUDGET.value,
  ...Object.fromEntries([...Object.keys(BUDGET_EFFECT), ...Object.keys(MOD_BUDGET_EFFECT)].map(stat => [stat, POINTS_PER_BUDGET])) as Record<Exclude<ItemStat, "shields">, number>,
};
export const GEAR_STATS = ["shields", "power", "armor", "haste", "crit", "impact"] as const satisfies readonly GearStat[];
/** Every stat an item line can hold: gear stats, then mod stats. */
export const ITEM_STATS = [...GEAR_STATS, ...MOD_STATS] as const satisfies readonly ItemStat[];
/**
 * Consumable budgets, in on-level Common items at the consumable's own level: a Shield Jolt restores as much as
 * `jolt` items cut attrition in a long fight, used whenever ready; a Tonic's flat bonus cuts attrition as much as
 * `tonic` items while it runs; food and drink's stats are worth `food` of an item a slot, through the curves like gear.
 * The progression report warns past `spread`.
 */
export const CONSUMABLE_BUDGET = { jolt: 2, tonic: 3, food: 0.5, spread: 0.1 } as const;

export const FOCUS_JOLTS: readonly number[] = [20, 40, 60, 80];
/** What a block of stats is worth in budget: each stat's points over its exchange rate. */
export function statValue(stats: Partial<Record<ItemStat, number>>, rates: Readonly<Record<ItemStat, number>> = STAT_RATES): number {
  let value = 0;
  for (const stat of ITEM_STATS) value += (stats[stat] ?? 0) / rates[stat];
  return value;
}
/** Least value a rating may carry against an item's largest one, so no rating is a token beside a dumped one. */
export const RATING_SHARE_MIN = 0.5;
/** The ratings worth less than `RATING_SHARE_MIN` of the item's most valuable rating, at the exchange rates. */
export function unevenRatings(stats: Partial<Record<ItemStat, number>>): ItemStat[] {
  const lines = ITEM_STATS.filter(stat => stats[stat] !== undefined);
  const most = Math.max(...lines.map(stat => stats[stat]! / STAT_RATES[stat]));
  return lines.filter(stat => stats[stat]! / STAT_RATES[stat] < most * RATING_SHARE_MIN - 1e-9);
}
/** An item's value budget: a Common item's at its budget level. */
export const valueBudget = (item: { level: number; rarity: Rarity }) => GEAR_BUDGET.value * powerAt(budgetLevel(item));
export const RARITY_LEVELS: Readonly<Record<Rarity, number>> = { COMMON: 0, UNCOMMON: 2, RARE: 4, EPIC: 6, LEGENDARY: 8 };
export const budgetLevel = (item: { level: number; rarity: Rarity }) => item.level + RARITY_LEVELS[item.rarity];
/**
 * Most stat lines an item may carry, by kind and rarity: a readability ceiling, never a quota, so a rarer item
 * reads as rarer. A part or mod carries at least one; a weapon may carry none, its kit Power being its own stat. A mod
 * stays at two whatever its rarity.
 */
export const STAT_LINES_MAX: Readonly<Record<"WEAPON" | "PART" | "MOD", Readonly<Record<Rarity, number>>>> = {
  WEAPON: { COMMON: 2, UNCOMMON: 2, RARE: 3, EPIC: 3, LEGENDARY: 3 },
  PART: { COMMON: 2, UNCOMMON: 2, RARE: 3, EPIC: 3, LEGENDARY: 3 },
  MOD: { COMMON: 2, UNCOMMON: 2, RARE: 2, EPIC: 2, LEGENDARY: 2 },
};
/**
 * The lowest budget level a mod may carry two stats: below it, two lines of a whole point each would come to more than
 * half again a mod's budget. Under it each mod carries one stat, and no two the same, so twelve at most.
 */
export const MOD_PAIR_LEVEL = 7;
/**
 * The captain level an item needs before it can be worn: its item level, which
 * rarity never raises, for a weapon, part or mod; packs and everything else need none (null).
 */
export function requiredLevel(item: Item): number | null {
  return item.kind === "WEAPON" || item.kind === "PART" || item.kind === "MOD" ? item.level : null;
}
/** Every mod fits every mod socket. */
export const MOD_SOCKETS = ["MOD_1", "MOD_2", "MOD_3", "MOD_4"] as const;
export type ModSocket = (typeof MOD_SOCKETS)[number];
export const EQUIPMENT_SLOTS = [...PART_SOCKETS, ...MOD_SOCKETS] as const;
export type EquipmentSlot = (typeof EQUIPMENT_SLOTS)[number];
export const PART_NAMES: Readonly<Record<PartSocket, string>> = {
  REACTOR: "Reactor", MATRIX: "Matrix", CAPACITOR: "Capacitor", CONDUIT: "Conduit",
  PLATING: "Plating", DAMPENER: "Dampener", COOLANT: "Coolant", RELAY: "Relay",
  SERVOS: "Servos", OPTICS: "Optics", GYRO: "Gyro", STABILISER: "Stabiliser",
};

/** Tools held rigidly in a hand: not armour, and never awarded by an armour item. */
export const HELD = ["WRENCH", "CLIPBOARD", "LANCE", "TORCH", "REMOTE", "FLASK"] as const;
export type Held = (typeof HELD)[number];
/** A held tool is a reusable model root on the same skeleton. */
export const heldRoot = (held: Held) => `person:held:${held}`;
/** Every non-player wears the suit in its own authored colours, plus optional held tools. */
export interface Loadout {
  colours: SuitColours;
  held: readonly Held[];
}
