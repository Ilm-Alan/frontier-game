// Stat value: the one yardstick every stat's exchange rate is set against, a player's attrition on the gear players
// wear, and the survival yardstick each enemy is tuned against.
import { CONTENT, LEVEL_MAX, type Enemy, type EnemyStats, type GearStat, type Item, type ModStat, type Rarity, type StatBlock, type WeaponItem } from "../../src/shared/content";
import { CONSUMABLE_BUDGET, GEAR_BUDGET, GEAR_STATS, MOD_EFFECT, MOD_ONLY_STATS, MOD_STATS, PART_FIRST_LEVEL, PART_SOCKETS, RARITY_LEVELS, RATING_EFFECT, SHIELDS_PREMIUM, STAT_RATES, WEAPON_POWER } from "../../src/shared/gear";
import { resourceDef, resourceMax } from "../../src/shared/abilities";
import { CONSUMABLE_COOLDOWN_SECONDS, FOOD_NAMES } from "../../src/shared/consumables";
import { TICK_MS } from "../../src/shared/protocol/entities";
import { RANKS } from "../../src/shared/ranks";
import {
  autoIntervalSeconds, CHARACTER, commonWeaponPower, enemyShieldsBaseline, enemyStats, expectedCrit, nextEnemyAttack, ordinaryShieldsBaseline, ratingEffects, referenceGear, SURVIVAL_TARGETS, telegraphWaitMs, TELEGRAPH_RHYTHM, windupSeconds, withTonics, yardstickDps, type CharacterStats,
} from "../../src/shared/rules";
import { LEVEL_ONE_SHIELDS, powerAt, ttkTargetSeconds } from "../../src/shared/power";
import { combatReport, LONG_FIGHT_SECONDS, RAID_FIGHT_SECONDS, SHORT_FIGHT_SECONDS, type CombatReport } from "./combat";

type Rates = Readonly<Record<GearStat, number>>;
/**
 * The level every price is fitted at: the cap. Drift while levelling only makes the road a little uneven; drift at the
 * cap would last for good. Every formula's drift stops by the time the last part socket opens and fights reach their
 * longest, so fitting at the cap is exact across the whole endgame plateau.
 */
const FIT_LEVEL = LEVEL_MAX;
/** A content exchange rate may stray this far from its fit before the report warns. */
export const RATE_SPREAD = 0.02;

/**
 * Attrition: the share of its max Shields a captain loses per kill, up to factors no gear changes. Damage taken goes
 * with 1 − Armour and the kill time, the kill time with 1 / damage dealt (`offense`), and the share with 1 / max Shields.
 */
function attrition(level: number, gear: Required<StatBlock>): number {
  const effects = ratingEffects(level, gear);
  return (1 - effects.armorReduction) / (offense(effects) * (LEVEL_ONE_SHIELDS * powerAt(level) + gear.shields));
}
/** The share of a player's attrition (`pricingGear`) one more on-level Common item spent wholly on `stat` cuts. */
export function attritionCut(level: number, stat: GearStat, rates: Rates = STAT_RATES): number {
  const gear = pricingGear(level, rates), more = { ...gear, [stat]: gear[stat] + rates[stat] * GEAR_BUDGET.value * powerAt(level) };
  return 1 - attrition(level, more) / attrition(level, gear);
}
/** One on-level item's attrition cut at the fit level. */
const fitCut = (stat: GearStat, rates: Rates) => attritionCut(FIT_LEVEL, stat, rates);
/** `rates` with Shields at parity, without `SHIELDS_PREMIUM`: the exchange every other gear stat is priced against. */
const parity = (rates: Rates): Rates => ({ ...rates, shields: rates.shields / SHIELDS_PREMIUM });
/**
 * Rates that match parity Shields' attrition cut at the fit level, on the rising side of each stat's value curve.
 * If a soft ceiling makes that impossible, return the finite peak instead of chasing an unreachable cut forever.
 * Each stat is valued on the reference gear the others' rates buy (Critical against its Impact, Impact against its
 * Critical), so the fit repeats until no rate moves.
 */
export function fitRates(): Record<GearStat, number> {
  const rates: Record<GearStat, number> = { ...STAT_RATES };
  for (let pass = 0; pass < 20; pass++) {
    const before = { ...rates }, target = fitCut("shields", parity(rates));
    for (const stat of ["power", "armor", "haste", "impact", "crit"] as const) {
      const cut = (rate: number) => { rates[stat] = rate; return fitCut(stat, rates); };
      let low = 0, high = rates[stat], previous = 0;
      for (;;) {
        const value = cut(high);
        if (value >= target) break;
        if (value < previous) {
          let left = low / 2, right = high;
          for (let round = 0; round < 80; round++) {
            const a = left + (right - left) / 3, b = right - (right - left) / 3;
            if (cut(a) < cut(b)) left = a;
            else right = b;
          }
          high = (left + right) / 2;
          if (cut(high) < target) break;
          low = 0;
          break;
        }
        if (Math.abs(value - previous) < 1e-12 && previous > 0) break;
        low = high;
        high *= 2;
        previous = value;
      }
      if (cut(high) >= target) {
        for (let round = 0; round < 80; round++) {
          const middle = (low + high) / 2;
          if (cut(middle) < target) low = middle;
          else high = middle;
        }
      }
      rates[stat] = high;
    }
    if (GEAR_STATS.every(stat => Math.abs(rates[stat] / before[stat] - 1) < 1e-6)) break;
  }
  return rates;
}
/** Each authored exchange rate against its fit, plus any value the soft ceilings cannot attain. */
export function rateWarnings(): string[] {
  const fit = fitRates(), target = fitCut("shields", parity(fit));
  return GEAR_STATS.flatMap(stat => {
    const attainable = fitCut(stat, fit), capped = attainable < target * (1 - RATE_SPREAD);
    if (Math.abs(STAT_RATES[stat] / fit[stat] - 1) <= RATE_SPREAD && !capped) return [];
    return [`${stat}: exchange rate ${STAT_RATES[stat]} strays from its fit ${fit[stat].toFixed(3)} ` +
      (capped ? `(soft-ceiling maximum cuts ${(attainable * 100).toFixed(1)}% of attrition, below Shields' ${(target * 100).toFixed(1)}%)` : "(equal attrition per budget)")];
  });
}
/** A min-maxed build may cut attrition this much more than the even spread before the report warns. */
export const BUILD_EDGE_LIMIT = 0.1;
/** Equal steps of a build's budget the best-build search moves between the gear stats. */
const BUILD_STEPS = 24;
/** Every way to split `total` whole steps over `parts` stats. */
function* splits(total: number, parts: number): Generator<number[]> {
  if (parts === 1) { yield [total]; return; }
  for (let first = 0; first <= total; first++) for (const rest of splits(total - first, parts - 1)) yield [first, ...rest];
}
export interface BestBuild { rarity: Rarity; items: number; build: Record<GearStat, number>; edge: number }
/**
 * Every part socket filled at one rarity at the level cap, its whole budget on gear stats (weapon and mod budget carry
 * mod stats and stay out), searched in `BUILD_STEPS` equal steps for the split with the least attrition: `build` in
 * on-level Common items' worth, and `edge` how much less attrition it has than the even spread. A large edge means
 * one stack dominates and the rest of the stats stop mattering.
 */
export function bestBuilds(): BestBuild[] {
  return (Object.keys(RARITY_LEVELS) as Rarity[]).map(rarity => {
    const items = PART_SOCKETS.length * powerAt(LEVEL_MAX + RARITY_LEVELS[rarity]) / powerAt(LEVEL_MAX), step = items / BUILD_STEPS;
    const gear = (split: readonly number[]) => Object.fromEntries(GEAR_STATS.map((stat, index) =>
      [stat, split[index]! * step * STAT_RATES[stat] * GEAR_BUDGET.value * powerAt(LEVEL_MAX)])) as Required<StatBlock>;
    let best = { attrition: Infinity, split: [] as number[] };
    for (const split of splits(BUILD_STEPS, GEAR_STATS.length)) {
      const value = attrition(LEVEL_MAX, gear(split));
      if (value < best.attrition) best = { attrition: value, split };
    }
    const even = attrition(LEVEL_MAX, gear(GEAR_STATS.map(() => BUILD_STEPS / GEAR_STATS.length)));
    return { rarity, items, build: Object.fromEntries(GEAR_STATS.map((stat, index) => [stat, best.split[index]! * step])) as Record<GearStat, number>,
      edge: even / best.attrition - 1 };
  });
}
/** Rarities whose best build beats the even spread past `BUILD_EDGE_LIMIT`. */
export function buildWarnings(builds: readonly BestBuild[] = bestBuilds()): string[] {
  return builds.flatMap(row => row.edge <= BUILD_EDGE_LIMIT ? [] : [`${row.rarity.toLowerCase()} gear: the best build (${
    GEAR_STATS.flatMap(stat => row.build[stat] ? [`${row.build[stat].toFixed(1)} ${stat}`] : []).join(", ")}) beats the even spread by ${(100 * row.edge).toFixed(1)}%`]);
}

/**
 * A rank's targets: the shares of the captain's max Shields its autos take over its kill, and its autos with every
 * telegraph landing too. Each is an ordinary fight's, its rank's `kill` times as long at its `damage` times the damage a
 * second; an elite's or a boss's is a group's fight, which a captain alone does not survive.
 */
export function survivalTarget(rank: Enemy["rank"]): { autos: number; telegraphs: number; allHits: number } {
  const { kill, damage } = RANKS[rank], autos = SURVIVAL_TARGETS.autos * kill * damage, telegraphs = SURVIVAL_TARGETS.telegraphs * kill * damage;
  return { autos, telegraphs, allHits: autos + telegraphs };
}
/** A survival share may stray this far from its target before the report warns, unless no whole step of damage is nearer. */
export const SURVIVAL_SPREAD = 0.1;
/** Pulls: the seconds the captain fires while a pull closes the distance, before any of it attacks. */
export const TRAVEL_SECONDS = 3;

/** Fights a survival share averages over, each with its own rolls of the telegraph rhythm. */
const JITTER_RUNS = 400;
/** A seeded stream of rolls through the telegraph rhythm's spread, −1 to 1. */
function rollsFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = Math.imul(state ^ state >>> 15, state | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return 2 * ((value ^ value >>> 14) >>> 0) / 4294967296 - 1;
  };
}
/** One enemy in a fight: its authored row, and the seconds of the reference captain's sustained fire it takes. */
interface Foe { enemy: Enemy; row: EnemyStats; seconds: number }
/** The reference captain at a level: max Shields and Armour. */
function captain(level: number) {
  const gear = referenceGear(level);
  return { shields: LEVEL_ONE_SHIELDS * powerAt(level) + gear.shields, armour: ratingEffects(level, gear).armorReduction };
}
/**
 * Foes fought one at a time in order, every one attacking from contact, on the telegraph rhythm as encounters.ts runs
 * it (an opener, then each wind-up a gap after the last one's strike, its attacks in their listed order, the captain in
 * reach of every one), autos paused through wind-ups and flowing on after them. The captain fires throughout, `travel`
 * seconds of it before contact, plus `burst` seconds' worth of opening damage at once. Hits count their mean: the
 * enemies' 10% critical chance at ×1.5, less the captain's Armour. Shares of max Shields taken by autos and by
 * telegraphs, and the seconds to the last kill. Movement/lunge downtime is excluded.
 */
function fight(level: number, foes: readonly Foe[], travel = 0, burst = 0, roll: () => number = () => 0) {
  const step = TICK_MS / 1000, near = 1e-9, { shields, armour } = captain(level), hit = (base: number) => base * (1 - armour) * expectedCrit() / shields;
  const engage = (foe: Foe, joinAt: number) => ({
    ...foe, left: foe.seconds, joinAt, nextHit: joinAt + telegraphWaitMs(level, TELEGRAPH_RHYTHM.opener, roll()) / 1000, next: 0,
    nextSwing: joinAt + autoIntervalSeconds(foe.enemy) / 2, windup: null as { endAt: number; index: number } | null,
  });
  const order = foes.map(foe => engage(foe, travel));
  order[0]!.left -= burst;
  let t = 0, autos = 0, telegraphs = 0, started = 0;
  while (order.length) {
    for (const foe of [...order]) {
      if (t < foe.joinAt - near) continue;
      const { enemy, row } = foe;
      if (foe.windup && t >= foe.windup.endAt - near) {
        foe.next = (foe.windup.index + 1) % enemy.attacks.length;
        foe.windup = null;
      } else if (!foe.windup) {
        const next = nextEnemyAttack(enemy, 0, foe.next, Math.round(t * 1000), Math.round(foe.nextHit * 1000), {});
        if (next) {

          telegraphs += hit(row.damage.attack);
          started++;
          const endAt = t + windupSeconds(enemy, next.attack);
          foe.nextHit = endAt + telegraphWaitMs(level, TELEGRAPH_RHYTHM.gap, roll()) / 1000;
          foe.windup = { endAt, index: next.index };
        }
      }
      if (!foe.windup && t >= foe.nextSwing - near) {
        autos += hit(row.damage.auto);
        foe.nextSwing = t + autoIntervalSeconds(enemy);
      }
    }
    order[0]!.left -= step;
    if (order[0]!.left <= near) order.shift();
    t += step;
  }
  return { seconds: t, autos, telegraphs, started };
}

export interface Survival {
  enemyId: string; enemy: string; level: number; rank: Enemy["rank"];
  captainShields: number; armour: number; killSeconds: number;
  /** Shares of the captain's max Shields taken over the kill: by autos alone, and with every telegraph it starts landing too. */
  autos: number; allHits: number;
  /** Telegraphs started in the fight, on average. */
  telegraphCount: number;
}
/**
 * One enemy fought alone against the reference captain at its level. `damage` overrides its row's damage; `jittered`
 * false runs the rhythm with no spread, as a test's fixed random does.
 */
export function survival(enemy: Enemy, level: number, damage?: Partial<EnemyStats["damage"]>, jittered = true): Survival {
  const row = enemyStats(enemy, level), { shields, armour } = captain(level);
  const foe = { enemy, row: damage ? { ...row, damage: { ...row.damage, ...damage } } : row, seconds: row.shields / yardstickDps(level) };
  // The rhythm's spread averaged over fixed seeded rolls: the expected telegraphs started in a fight, the same every run.
  const runs = Array.from({ length: jittered ? JITTER_RUNS : 1 }, (_, run) => fight(level, [foe], 0, 0, jittered ? rollsFrom(run + 1) : undefined));
  const mean = (pick: (run: (typeof runs)[number]) => number) => runs.reduce((sum, run) => sum + pick(run), 0) / runs.length;
  return { enemyId: enemy.id, enemy: enemy.name, level, rank: enemy.rank,
    captainShields: shields, armour, killSeconds: runs[0]!.seconds, autos: mean(run => run.autos), allHits: mean(run => run.autos + run.telegraphs), telegraphCount: mean(run => run.started) };
}

export function fitEnemyDamage(enemy: Enemy, level: number): EnemyStats["damage"] {
  const target = survivalTarget(enemy.rank), { shields, armour } = captain(level), { damage } = RANKS[enemy.rank];
  const autoUnit = survival(enemy, level, { auto: 1, attack: 0 }).autos, started = survival(enemy, level).telegraphCount;
  if (autoUnit <= 0) throw new RangeError(`${enemy.id} L${level}: no auto can land within its kill time`);
  if (started <= 0) throw new RangeError(`${enemy.id} L${level}: no telegraph starts within its kill time`);
  const maxAuto = damage > 1 ? Infinity : Math.ceil(1 / autoUnit) - 1;
  if (maxAuto < 1) throw new RangeError(`${enemy.id} L${level}: even minimum whole-hit auto damage is lethal`);
  return {
    auto: Math.min(maxAuto, Math.max(1, Math.round(target.autos / autoUnit))),
    attack: Math.max(1, Math.round(target.telegraphs / started * shields / ((1 - armour) * expectedCrit()))),
  };
}
/** Every enemy at every authored level. */
export function survivalRows(): Survival[] {
  return Object.values(CONTENT.enemies).flatMap(enemy => enemy.stats.map(row => survival(enemy, row.level)));
}
/** Shares past `SURVIVAL_SPREAD` of their targets. */
export function survivalWarnings(rows: readonly Survival[] = survivalRows()): string[] {
  return rows.flatMap(row => {
    const target = survivalTarget(row.rank);
    return (["autos", "allHits"] as const).flatMap(key => Math.abs(row[key] / target[key] - 1) <= SURVIVAL_SPREAD ? [] :
      [`${row.enemyId} L${row.level}: ${key === "autos" ? "its autos take" : "every hit landing takes"} ${(100 * row[key]).toFixed(0)}% of the reference captain's Shields over its kill, not ${(100 * target[key]).toFixed(0)}%`]);
  });
}

/** The share of attrition `items` on-level Common items cut at `level`, each the gear stats' mean cut at parity, compounded. */
export function itemsCut(level: number, items: number): number {
  const rates = parity(STAT_RATES), one = GEAR_STATS.reduce((sum, stat) => sum + attritionCut(level, stat, rates), 0) / GEAR_STATS.length;
  return 1 - (1 - one) ** items;
}
/** A Tonic's share of the time: its seconds out of its cooldown group's. */
const tonicUptime = () => {
  const tonic = Object.values(CONTENT.items).find(it => it.kind === "CONSUMABLE" && it.effect.kind === "TONIC");
  return tonic?.kind === "CONSUMABLE" && tonic.effect.kind === "TONIC" ? tonic.effect.seconds / CONSUMABLE_COOLDOWN_SECONDS.TONIC : 0;
};
/**
 * The captain every price is fitted on: what a player wears, on-level Common parts in every open socket, their value
 * spread evenly over the gear stats. A weapon carries its kit Power and mod stats and a mod carries only mod stats, so
 * neither adds gear stats here; the enemy yardstick (`referenceGear`) counts them as gear stats so that filled mod
 * slots never make fights easier than designed, and that is no reason to price stats on gear nobody wears.
 */
export function pricingGear(level: number, rates: Rates = STAT_RATES): Required<StatBlock> {
  const share = PART_SOCKETS.filter(socket => PART_FIRST_LEVEL[socket] <= level).length * GEAR_BUDGET.value * powerAt(level) / GEAR_STATS.length;
  return Object.fromEntries(GEAR_STATS.map(stat => [stat, share * rates[stat]])) as Required<StatBlock>;
}
/** A rating set's damage multiplier over the level's base: Power over the weapon's own, Haste and expected crits. */
function offense(e: Pick<CharacterStats, "power" | "haste" | "critChance" | "critMultiplier">): number {
  return (1 + WEAPON_POWER + e.power) * (1 + e.haste) * expectedCrit(e.critChance, e.critMultiplier);
}
/**
 * A player on `pricingGear` in the fights enemies are tuned for, a second at a time: max Shields; Shields lost to every
 * hit and to autos alone (the survival targets' damage, landing through the player's own Armour); damage dealt (the
 * yardstick's, scaled by the player's own offence).
 */
function playerFight(level: number) {
  const yardstick = captain(level), gear = pricingGear(level), effects = ratingEffects(level, gear), seconds = ttkTargetSeconds(level);
  const taken = yardstick.shields / seconds * (1 - effects.armorReduction) / (1 - yardstick.armour);
  return {
    shields: LEVEL_ONE_SHIELDS * powerAt(level) + gear.shields,
    lost: (SURVIVAL_TARGETS.autos + SURVIVAL_TARGETS.telegraphs) * taken, autos: SURVIVAL_TARGETS.autos * taken,
    dealt: yardstickDps(level) * offense(effects) / offense(ratingEffects(level, referenceGear(level))),
  };
}

export interface ConsumableValue { itemId: string; kind: "TONIC" | "JOLT"; effect: string; worth: number; target: number }
/**
 * Tonics and Jolts against their budgets (`CONSUMABLE_BUDGET`) on a player's gear (`pricingGear`) at each one's level: a Tonic's
 * flat bonus, as the share of attrition it cuts while it runs, against `tonic` on-level items'; a Shield Jolt's restore,
 * used whenever ready in a long fight, against the Shields that cut attrition as much as `jolt` items. An Energy Jolt
 * restores the same share of its level's bar. Focus Jolts follow their own ladder (`FOCUS_JOLTS`).
 */
export function consumableValues(): ConsumableValue[] {
  const out: ConsumableValue[] = [];
  for (const it of Object.values(CONTENT.items)) {
    if (it.kind !== "CONSUMABLE") continue;
    const effect = it.effect, level = it.level, effects = ratingEffects(level, pricingGear(level));
    if (effect.kind === "TONIC") {
      const factor = (amount: number) => {
        const e = withTonics(effects, [{ stat: effect.stat, amount }]);
        return (1 - e.armorReduction) / offense(e);
      };
      out.push({ itemId: it.id, kind: "TONIC", effect: `+${Math.round(effect.amount * 100)}% ${effect.stat}`, worth: 1 - factor(effect.amount) / factor(0),
        target: itemsCut(level, CONSUMABLE_BUDGET.tonic) });
    } else if (effect.kind === "JOLT" && effect.restores !== "FOCUS") {
      const fight = playerFight(level), shields = itemsCut(level, CONSUMABLE_BUDGET.jolt) * fight.lost * CONSUMABLE_COOLDOWN_SECONDS.JOLT;
      out.push({ itemId: it.id, kind: "JOLT", effect: `${effect.amount} ${effect.restores}`, worth: effect.amount,
        target: effect.restores === "SHIELDS" ? shields : shields / fight.shields * resourceMax(resourceDef(effect.restores), level) });
    }
  }
  return out;
}

/** Tenacity is priced for a captain crowd-controlled this share of a fight. */
export const TENACITY_CONTROL = 1 / 3;
/** Momentum is priced for play that is this share travel, the rest fighting. */
export const TRAVEL_SHARE = 0.5;
/**
 * Fight lengths, in seconds, the resource stats and Erosion are measured over (`measuredModFits`): a short fight, where
 * a bigger pool spent up front tells, and the raid-length fight, where regeneration does. The Energy bar grows with
 * level, so at the cap most Energy kits outlast a four-minute fight and only the raid length shows what Capacity and
 * Current do.
 */
export const MOD_FIGHT_SECONDS = [SHORT_FIGHT_SECONDS, RAID_FIGHT_SECONDS] as const;
/**
 * What one on-level mod (`GEAR_BUDGET.mod` of an item) of each mod stat priced by formula must do at `level`: cut the
 * player's attrition (`pricingGear`) as much as that share of an item of gear stats does, in a long fight against one
 * enemy as the survival targets have it (Siphon, Recharge, Feedback), crowd-controlled `TENACITY_CONTROL` of the time
 * (Tenacity), with every consumable used whenever ready (Potency on one food or drink of each kind, a Tonic and a Shield
 * Jolt; Persistence on the Tonic), or save as much time with `TRAVEL_SHARE` of play travelling (Momentum). Erosion and the
 * resource stats are measured in real combat instead.
 */
export function modStatNeeds(level: number): Partial<Record<ModStat, number>> {
  const cut = itemsCut(level, GEAR_BUDGET.mod), { shields, lost, autos, dealt } = playerFight(level);
  const tonic = itemsCut(level, CONSUMABLE_BUDGET.tonic * tonicUptime());
  const consumables = itemsCut(level, CONSUMABLE_BUDGET.food * Object.keys(FOOD_NAMES).length + CONSUMABLE_BUDGET.tonic * tonicUptime() + CONSUMABLE_BUDGET.jolt);
  const travel = cut * (1 - TRAVEL_SHARE) / TRAVEL_SHARE;
  return {
    siphon: cut * lost / dealt, recharge: cut * lost / shields, feedback: cut / (1 - cut) * dealt / autos,
    tenacity: cut * (1 - TENACITY_CONTROL) / (TENACITY_CONTROL * (1 - cut)),
    strength: cut / consumables, endurance: cut / tonic, stride: travel / (1 - travel),
  };
}
/** What one point of budget buys of a mod stat as authored: its exchange rate times what a point does. */
export const authoredModEffect = (stat: ModStat) => STAT_RATES[stat] * MOD_EFFECT[stat];
/** The formula-priced mod stats' fitted budget effect: what a point of budget must do at the fit level. */
export function fitModEffects(): Partial<Record<ModStat, number>> {
  const budget = GEAR_BUDGET.mod * GEAR_BUDGET.value, needs = modStatNeeds(FIT_LEVEL);
  return Object.fromEntries(Object.entries(needs).map(([stat, need]) => [stat, need! / budget]));
}
/** Formula-priced mod stats whose authored budget effect strays from its fit. */
export function modRateWarnings(): string[] {
  return Object.entries(fitModEffects()).flatMap(([stat, fit]) => Math.abs(authoredModEffect(stat as ModStat) / fit - 1) <= RATE_SPREAD ? [] :
    [`${stat}: a point of budget does ${authoredModEffect(stat as ModStat).toPrecision(3)}, its fit ${fit.toPrecision(3)}`]);
}
/** The mod stats measured in real combat, and the kits that can use each. */
const MEASURED_MOD_STATS: Partial<Record<ModStat, (weapon: WeaponItem) => boolean>> = {
  erosion: weapon => weapon.abilities.some(id => CONTENT.abilities[id]?.effects.some(effect => effect.kind === "DOT")),
  maxFocus: weapon => uses(weapon, "FOCUS"), focusRegen: weapon => uses(weapon, "FOCUS"),
  maxEnergy: weapon => uses(weapon, "ENERGY"), energyRegen: weapon => uses(weapon, "ENERGY"),
};
const uses = (weapon: WeaponItem, resource: string) => weapon.abilities.some(id => CONTENT.abilities[id]?.costs.some(cost => cost.resource === resource));
/** Mods' worth of a stat each measurement adds, one to a full four: a resource stat pays in whole casts, so one mod's
 * worth can fall either side of a cast; the ladder's least-squares slope averages over those steps. */
export const MOD_PROBES = [1, 2, 3, 4] as const;

const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b), middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

const PRICED_AT: Partial<Record<ModStat, number>> = { maxFocus: SHORT_FIGHT_SECONDS, focusRegen: SHORT_FIGHT_SECONDS, maxEnergy: RAID_FIGHT_SECONDS, energyRegen: RAID_FIGHT_SECONDS };
export async function measuredModFits() {
  const items = CONTENT.items as Record<string, Item>, level = FIT_LEVEL, gear = "SIM_PRICING_GEAR", id = "SIM_MOD_PROBE";
  const out: { stat: ModStat; fit: number; lengths: { seconds: number; fit: number; weapons: { weapon: string; level: number; cut: number; fit: number }[] }[] }[] = [];
  const weapons = Object.values(items).filter((it): it is WeaponItem => it.kind === "WEAPON");
  const dps = async (weaponId: string, durationSeconds: number, equipment: string[] = []) =>
    (await combatReport({ weaponId, level, equipment: [gear, ...equipment], reference: false, durationSeconds, runs: 1 })).rows[0]!.fightDps;
  items[gear] = { id: gear, name: gear, icon: "item.bulwark-reactor", flavor: "", kind: "PART", socket: "REACTOR", level, rarity: "COMMON",
    stats: pricingGear(level) };
  try {
    for (const [stat, usable] of Object.entries(MEASURED_MOD_STATS) as [ModStat, (weapon: WeaponItem) => boolean][]) {
      const lengths = [];
      for (const seconds of MOD_FIGHT_SECONDS) {
        const rows = [];
        for (const weapon of weapons.filter(usable)) {
          items[weapon.id] = { ...weapon, stats: {} };
          try {
            const base = await dps(weapon.id, seconds);
            let weighted = 0, squares = 0;
            for (const mods of MOD_PROBES) {
              items[id] = { id, name: id, icon: "item.copper-shunt", flavor: "", kind: "MOD", level, rarity: "COMMON",
                stats: { [stat]: STAT_RATES[stat] * mods * GEAR_BUDGET.mod * GEAR_BUDGET.value * powerAt(level) } };
              weighted += mods * (1 - base / await dps(weapon.id, seconds, [id]));
              squares += mods * mods;
            }
            const cut = weighted / squares;
            if (cut > 1e-4) rows.push({ weapon: weapon.name, level, cut, fit: authoredModEffect(stat) * itemsCut(level, GEAR_BUDGET.mod) / cut });
          } finally { delete items[id]; items[weapon.id] = weapon; }
        }
        lengths.push({ seconds, fit: rows.length ? median(rows.map(row => row.fit)) : NaN, weapons: rows });
      }
      const pricedAt = PRICED_AT[stat], priced = lengths.find(length => length.seconds === pricedAt)?.fit;
      out.push({ stat, fit: priced ?? Math.min(...lengths.map(length => length.fit).filter(Number.isFinite)), lengths });
    }
  } finally { delete items[gear]; }
  return out;
}
/** Tonics and Jolts past `CONSUMABLE_BUDGET.spread` of their budgets. */
export function consumableWarnings(): string[] {
  return consumableValues().flatMap(row => {
    const miss = Math.abs(row.worth / row.target - 1);
    if (miss <= CONSUMABLE_BUDGET.spread) return [];
    return [`${row.itemId}: ${row.effect} is worth ${row.kind === "TONIC" ? `${(100 * row.worth).toFixed(1)}% of attrition` : row.effect}, not ${row.kind === "TONIC" ? `${(100 * row.target).toFixed(1)}%` : row.target.toFixed(0)}`];
  });
}

export interface Pull { level: number; pull: string; seconds: number; autos: number; allHits: number }
/**
 * Pulls at a level, from content: one, two and three of an ordinary enemy, a Prime alone and a Prime with one of its
 * ordinaries (the ordinary killed first), each closing the distance for `TRAVEL_SECONDS` under the captain's fire and
 * taking its opening burst (`burstSeconds`: the extra damage of the opening six seconds, in seconds of sustained fire).
 */
export function pulls(burstSeconds: number): Pull[] {
  const out: Pull[] = [];
  for (const named of Object.values(CONTENT.enemies).filter(enemy => enemy.rank === "PRIME")) for (const { level } of named.stats) {
    const ordinary = CONTENT.enemies[named.family ?? ""];
    const foe = (enemy: Enemy) => ({ enemy, row: enemyStats(enemy, level), seconds: enemyStats(enemy, level).shields / yardstickDps(level) });
    const rows: [string, Foe[]][] = [[named.name, [foe(named)]]];
    if (ordinary?.stats.some(row => row.level === level)) rows.unshift(
      [`1 ${ordinary.name}`, [foe(ordinary)]], [`2 ${ordinary.name}`, [foe(ordinary), foe(ordinary)]],
      [`3 ${ordinary.name}`, [foe(ordinary), foe(ordinary), foe(ordinary)]], [`${named.name} + 1 ${ordinary.name}`, [foe(ordinary), foe(named)]]);
    for (const [pull, foes] of rows) {
      const { seconds, autos, telegraphs } = fight(level, foes, TRAVEL_SECONDS, burstSeconds);
      out.push({ level, pull, seconds, autos, allHits: autos + telegraphs });
    }
  }
  return out;
}
/** The opening burst in seconds of long-fight damage: the opening six seconds' damage beyond six seconds' worth, on average. */
export function burstSeconds(combat: CombatReport): number {
  const rows = combat.rows.filter(row => row.weaponId);
  return rows.reduce((sum, row) => sum + row.openingDamage / row.fightDps - 6, 0) / rows.length;
}

/**
 * Real server combat check of the offensive rates: a weapon on the reference gear, then with one on-level Common item
 * of Power, Haste, Critical or Impact added, as the share of attrition each cuts (Impact at the captain's own Critical here).
 */
export async function measuredCuts(weaponId: string, level: number, options: { durationSeconds?: number; runs?: number } = {}) {
  const items = CONTENT.items as Record<string, Item>, out: { stat: GearStat; dps: number; cut: number }[] = [];
  const run = async (equipment: string[]) => (await combatReport({ weaponId, level, equipment, durationSeconds: LONG_FIGHT_SECONDS, ...options })).rows[0]!.fightDps;
  const base = await run([]);
  for (const stat of ["power", "haste", "crit", "impact"] as const) {
    const id = `SIM_VALUE_${stat.toUpperCase()}`;
    items[id] = { id, name: id, icon: "item.copper-shunt", flavor: "", kind: "PART", socket: "GYRO", level, rarity: "COMMON",
      stats: { [stat]: STAT_RATES[stat] * GEAR_BUDGET.value * powerAt(level) } };
    try { const dps = await run([id]); out.push({ stat, dps, cut: 1 - base / dps }); } finally { delete items[id]; }
  }
  return { base, cuts: out };
}

if (import.meta.main && process.argv.includes("--fit")) {
  console.log(JSON.stringify(Object.values(CONTENT.enemies).map(enemy => ({
    enemy: enemy.id, stats: enemy.stats.map(row => ({ ...row, damage: fitEnemyDamage(enemy, row.level) })),
  })), null, 2));
} else if (import.meta.main) {
  const args = process.argv.slice(2), fit = fitRates(), pct = (n: number, digits = 1) => `${(100 * n).toFixed(digits)}%`;
  console.log(`Exchange rates: points of each stat one budget point buys (budget: 3 × powerAt(budget level)). Fit: equal attrition cut at level ${FIT_LEVEL}, the cap, where attainable, otherwise the most the hard caps allow; parity Shields hold the scale, and Shields themselves buy ×${SHIELDS_PREMIUM} parity. Every stat valued on a player's own gear, on-level Common parts in every open socket (Impact at its Critical, Critical at its Impact). Authored budgets stay fixed.`);
  console.table(GEAR_STATS.map(stat => ({ stat, rate: STAT_RATES[stat], fit: Number(fit[stat].toFixed(3)), "value per point": Number((1 / STAT_RATES[stat]).toFixed(3)),
    "points per on-level item": `${(STAT_RATES[stat] * 3).toFixed(2)} x powerAt(level)` })));
  const effect = (stat: GearStat) => {
    const points = STAT_RATES[stat] * GEAR_BUDGET.value, alone = ratingEffects(1, { power: 0, armor: 0, haste: 0, crit: 0, impact: 0, [stat]: points });
    return stat === "shields" ? `+${points.toFixed(2)} x powerAt(level) Shields` : stat === "power" ? `+${pct(alone.power)} damage over the base`
      : stat === "armor" ? `+${pct(points * RATING_EFFECT.armor)} effective Shields (${pct(alone.armorReduction)} less damage alone)`
      : stat === "haste" ? `+${pct(alone.haste)} speed` : stat === "crit" ? `+${pct(alone.critChance - CHARACTER.critChance)} critical chance over the base`
      : `+${(alone.critMultiplier - CHARACTER.critMultiplier).toFixed(3)} critical multiplier`;
  };
  console.log("One on-level Common item spent wholly on each stat, and the share of a player's attrition (Shields lost per kill, on-level Common parts in every open socket) it cuts; equal across a row is the aim.");
  console.table([1, 2, 3, 4, 5, 8, 10, 12, 15, 18, 20].map(level => ({ level,
    ...Object.fromEntries(GEAR_STATS.map(stat => [stat, pct(attritionCut(level, stat), 2)])) })));
  console.table(GEAR_STATS.map(stat => ({ stat, "per item": effect(stat) })));
  console.log(`Best builds: every part socket at one rarity at level ${LEVEL_MAX}, the whole budget on gear stats in on-level Common items' worth, and how much less attrition it has than the even spread (warns past ${pct(BUILD_EDGE_LIMIT, 0)}).`);
  console.table(bestBuilds().map(row => ({ rarity: row.rarity, items: Number(row.items.toFixed(1)),
    ...Object.fromEntries(GEAR_STATS.map(stat => [stat, Number(row.build[stat].toFixed(1))])), edge: pct(row.edge) })));
  console.log("Enemy yardstick captain (on-level Common parts in every open socket, the weapon's and mods' budgets counted as gear stats, all spread evenly; an average weapon's kit Power): Shields, Power (weapon + gear), Armour, Haste, Critical, Impact, ordinary Shields baseline.");
  console.table([1, 2, 3, 4, 5, 10, 15, 20].map(level => {
    const gear = referenceGear(level), effects = ratingEffects(level, gear);
    return { level, shields: Math.round(LEVEL_ONE_SHIELDS * powerAt(level) + gear.shields), power: pct(1 + WEAPON_POWER + effects.power), armour: pct(effects.armorReduction), haste: pct(effects.haste),
      critical: pct(effects.critChance), impact: `x${effects.critMultiplier.toFixed(2)}`, "gear Shields / base": pct(STAT_RATES.shields * GEAR_BUDGET.value / LEVEL_ONE_SHIELDS), "weapon Power points": Math.round(commonWeaponPower(level)), baseline: ordinaryShieldsBaseline(level), primeBaseline: enemyShieldsBaseline(level, "PRIME") };
  }));
  const ordinary = survivalTarget("NORMAL"), prime = survivalTarget("PRIME");
  console.log(`Survival: share of the reference captain's Shields each enemy takes over its kill, fought alone, by its autos alone and with every telegraph landing too (targets: ordinary ${pct(ordinary.autos, 0)} / ${pct(ordinary.allHits, 0)}, Prime ${pct(prime.autos, 0)} / ${pct(prime.allHits, 0)}; the telegraphs' share split over those expected to land). Wind-ups pause enemy autos, never the captain's fire; movement downtime is excluded.`);
  console.table(survivalRows().map(row => {
    const damage = enemyStats(CONTENT.enemies[row.enemyId]!, row.level).damage;
    return { enemy: row.enemy, level: row.level, rank: row.rank,
      hits: `auto ${damage.auto}; attack ${damage.attack}`,
      shields: Math.round(row.captainShields), armour: pct(row.armour), kill: `${row.killSeconds.toFixed(1)} s`,
      autos: `${pct(row.autos, 0)} / ${pct(survivalTarget(row.rank).autos, 0)}`, allHits: `${pct(row.allHits, 0)} / ${pct(survivalTarget(row.rank).allHits, 0)}`, telegraphs: row.telegraphCount.toFixed(1) };
  }));
  const modFit = fitModEffects();
  console.log(`Mod stats: what one on-level mod (${GEAR_BUDGET.mod} of an item) does, at its exchange rate, and the fit where a formula prices it (long fight against one enemy, Tenacity at ${pct(TENACITY_CONTROL, 0)} of the time controlled, consumables used whenever ready, Momentum at ${pct(TRAVEL_SHARE, 0)} of play travelling); \`--mods\` measures Erosion and the resource stats in real combat over ${MOD_FIGHT_SECONDS.join(" s and ")} s, priced at the stronger.`);
  console.table(MOD_STATS.map(stat => ({ stat, "weapon may carry": !MOD_ONLY_STATS[stat], rate: Number(STAT_RATES[stat].toFixed(2)),
    "per mod": `${(GEAR_BUDGET.mod * GEAR_BUDGET.value * authoredModEffect(stat) * 100).toPrecision(3)}%`,
    "fit per mod": modFit[stat] === undefined ? "measured" : `${(GEAR_BUDGET.mod * GEAR_BUDGET.value * modFit[stat]! * 100).toPrecision(3)}%`,
    ...Object.fromEntries([1, 10, 20].map(level => [`L${level} need`, modStatNeeds(level)[stat] === undefined ? "" : `${(modStatNeeds(level)[stat]! * 100).toPrecision(3)}%`])) })));
  console.log(`Consumables at their own levels: a Tonic's cut of attrition while it runs against ${CONSUMABLE_BUDGET.tonic} on-level items', a Jolt restoring whenever ready in a long fight against the Shields worth ${CONSUMABLE_BUDGET.jolt} items (food and drink: ${CONSUMABLE_BUDGET.food} of an item a slot, in the content warnings).`);
  console.table(consumableValues().map(row => ({ item: row.itemId, effect: row.effect,
    worth: row.kind === "TONIC" ? pct(row.worth) : `${row.worth}`, target: row.kind === "TONIC" ? pct(row.target) : row.target.toFixed(1) })));
  const value = (flag: string) => { const index = args.indexOf(flag); return index < 0 ? undefined : args[index + 1]; };
  const burst = value("--burst") !== undefined ? Number(value("--burst")) : burstSeconds(await combatReport({ runs: 1, durationSeconds: 30 }));
  console.log(`Pulls: ${TRAVEL_SECONDS} s closing under the captain's fire, an opening burst worth ${burst.toFixed(1)} s of sustained fire (the weapons' mean), then killed one at a time with every one attacking.`);
  console.table(pulls(burst).map(row => ({ level: row.level, pull: row.pull, seconds: row.seconds.toFixed(1), autos: pct(row.autos, 0), allHits: pct(row.allHits, 0) })));
  if (args.includes("--measure")) {
    const weapon = (value("--weapon") ?? Object.values(CONTENT.items).find(item => item.kind === "WEAPON")!.id).toUpperCase(), level = Number(value("--level") ?? 1);
    const { base, cuts } = await measuredCuts(weapon, level);
    console.log(`Measured in real server combat: ${weapon} at L${level} on the reference gear, ${base.toFixed(2)} DPS, then one on-level item of each stat added.`);
    console.table(cuts.map(({ stat, dps, cut }) => ({ stat, DPS: dps.toFixed(2), "attrition cut": pct(cut, 2) })));
  }
  if (args.includes("--mods")) for (const { stat, fit, lengths } of await measuredModFits()) {
    console.log(`${stat}: a point of budget does ${authoredModEffect(stat).toPrecision(3)}; measured fit ${fit.toPrecision(3)}, priced at ${PRICED_AT[stat] ? `${PRICED_AT[stat]} s` : "the stronger"} of ${
      lengths.map(length => Number.isFinite(length.fit) ? `${length.fit.toPrecision(3)} over ${length.seconds} s` : `no effect over ${length.seconds} s`).join(" and ")} (the median weapon's of the kits that can use it).`);
    console.table(lengths.flatMap(length => length.weapons.map(row => ({ fight: `${length.seconds} s`, weapon: row.weapon, level: row.level,
      "kill-time cut": pct(row.cut, 2), fit: row.fit.toPrecision(3) }))));
  }
  const noted = [...rateWarnings(), ...buildWarnings(), ...modRateWarnings(), ...survivalWarnings(), ...consumableWarnings()];
  console.log(`\nValue warnings (informational, never failures)${noted.length ? "" : ": none"}`);
  for (const line of noted) console.log(`  ${line}`);
}
