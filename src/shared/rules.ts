// Shared combat arithmetic and geometry. Rewards, enemy stats and timings are literal content.
import {
  CONTENT, LEVEL_MAX, type Enemy, type EnemyAttack, type EnemyRank, type EnemyStats, type GearStat, type ItemStat, type ModStat, type Objective, type Rating,
  type StatBlock, type TelegraphShape, type Vec3,
} from "./content";
import type { EnemyVerb } from "./enemy-verbs";
import { persistenceCap } from "./consumables";
import { areaReach, inArea, type LaidShape } from "./combat/areas";
import { jumpRise, RADIUS, RUN_SPEED, WALK_SPEED, type Box } from "./ground";
import { GEAR_BUDGET, GEAR_STATS, ITEM_STATS, MOD_EFFECT, MOD_SOCKETS, MOD_STATS, PART_FIRST_LEVEL, PART_SOCKETS, RATING_EFFECT, STAT_RATES, WEAPON_POWER } from "./gear";
import { MACHINE_BODY_RADIUS } from "./machine-dimensions";
import { machineScale } from "./machine-model";
import type { Entity } from "./protocol/entities";
import { killXpRate, LEVEL_ONE_DAMAGE, LEVEL_ONE_SHIELDS, powerAt, ttkTargetSeconds } from "./power";
import { RANKS } from "./ranks";

export const CAMERA = {
  verticalFovDegrees: 43,
  boom: 5, minBoom: 0, maxBoom: 10,
  /** Collision retracts at once; a shortened boom recovers outward at this constant speed, metres/second. */
  recoverySpeed: 5,

  pitchDegrees: -10, minPitchDegrees: -88, maxPitchDegrees: 88,
  elevation: { min: -88, max: 88 },
  pivotHeight: 1.74,
  pivotScreenY: 0.6,
  /**
 * The player's own body (figure, pack and weapon) dithers out as the eye closes on it (shared/camera.ts bodyCover),
 * zoomed in on the face or pulled in under it by the floor: whole at `whole` m, gone at `gone`.
   */
  bodyFade: { gone: 0.4, whole: 1.2 },
  /**
 * Ground and helm follow actual travel above `movingSpeed` m/s, with no movement delay. Releasing camera control
 * grants `graceSeconds` even while stopped. The swing eases in over `rampSeconds`, smoothly limiting angular speed
 * to `maxSpeed` radians/s; near alignment it closes the remaining angle at `rate` per second.
   */
  follow: { graceSeconds: 0.4, movingSpeed: 0.1, rampSeconds: 1.2, rate: 2.3, maxSpeed: Math.PI / 2 },
} as const;
export const QUEST_LOG_LIMIT = 20;
/** Metres for ground kill participation, a fall's loot (shared/remains.ts) and group gear handover. */
export const CREDIT_RADIUS = 80;
/**
 * A dead spawn's timer, when its rank's respawn is sped by a crowd (shared/ranks.ts RANKS `crowd`), runs faster the more
 * captains stand near it: `n` living players near it (on foot within RESPAWN_CROWD_RADIUS of the spawn point; in space
 * shared/space-respawn.ts) give `respawnRate` times its respawn, which stays the solo time. Evaluated continuously, so
 * a crowd arriving speeds a timer already running and leaving slows it back. Capped at 6×: three captains are 2×, six
 * are 3.5×, eleven reach the cap. With a kill, its loot and a rest taking about 25 s, a camp of fifteen or more keeps
 * up with any crowd short of the cap (it does while respawn ≤ 12.5 s × spawns) and a smaller one shared by several
 * captains runs dry between returns; one holding half again its quest's kills never makes a captain alone wait.
 */
export const RESPAWN_RATE_PER_PLAYER = 0.5;
export const RESPAWN_RATE_MAX = 6;
export const RESPAWN_CROWD_RADIUS = 60;
/** An enemy's respawn, seconds, from its rank alone (shared/ranks.ts RANKS); nothing authors its own. */
export const respawnSeconds = (rank: EnemyRank) => RANKS[rank].respawn;
/** The rate a dead spawn of `rank` runs its timer at with `n` captains near it: 1 alone, up to the cap; an elite's or a boss's always 1. */
export const respawnRate = (n: number, rank: EnemyRank) =>
  RANKS[rank].crowd ? Math.min(RESPAWN_RATE_MAX, 1 + RESPAWN_RATE_PER_PLAYER * Math.max(0, n - 1)) : 1;

export const WORK_SECONDS = 3;
export const CHARACTER = {
  critChance: 0.1, critMultiplier: 1.5,
  /** Share of max shields regenerated a second out of combat. */
  regenFraction: 0.1,
  /**
   * Haste's hard cap, at double speed, where it would break. Armour and Critical need none: every point does the same
   * work, Armour adding the same effective Shields and Critical removing the same share of the hits that miss a crit,
   * so each approaches 100% and never reaches it. Power and Impact are linear and uncapped.
   */
  caps: { haste: 1 },
} as const;
/**
 * Level pacing, sized to a captain who does every quest (`bun run sim progression`): each level after the first takes
 * `minutesPerLevel` × its level minutes of ordinary play, and ordinary play (quests, their kills and the travel
 * together) earns `playShare` of the on-level kill XP rate. A captain who skips optional quests makes the difference
 * up fighting. Level 1 is the opening: after Mara's jobs a captain reaches level 2 on the third Strays kill. The cap
 * has no next level.
 */
export const PROGRESSION = { levelCap: LEVEL_MAX, openingXp: 430, minutesPerLevel: 5, playShare: 0.375 } as const;
export const COMBAT = {
  castFinishRangeTolerance: 5, playerEye: 1.65, playerAnchor: 1.2,
  machineEye: 1.15, machineAnchor: 1.15,
  enemyRadius: 0.4, enemyHeight: 1.4,
  directedArcDegrees: 180, damageVariance: 0.1,
  /** After an interruption, that enemy skips the interrupted attack for this long. */
  interruptLockoutMs: 8000,
  /**
 * An enemy none of whose walks for `unreachableSeconds` brings it within its widest reach of its target, feet to feet
 * (they stand on something it cannot climb, out of its reach), lets them go at once, acted on or not, and evades home
 * if that leaves nobody in its fight: 2 s, under the leash hold, so standing on a prop is no way to fight it
 * unanswered. A target in the air is walked to on the floor under it, so a jump over open floor never starts the count.
   */
  unreachableSeconds: 2,
  /**
 * An enemy fights the player with the most threat on it (the damage they dealt it), picked as each attack starts; it
 * keeps its target until another's threat passes this × its target's.
   */
  threatSwitch: 1.3,
  /** The threat a hostile act that deals no damage (a damage over time applied, a blind) adds: enough to engage. */
  actThreat: 1,

  healingThreat: 0.5,
  /** A taunt sets its taunter's threat to the top's plus this share of it (at least `actThreat`), so they hold it past the switch rule's margin of the others. */
  tauntMargin: 0.1,
  /** An ability pressed this long or less before it frees up is held and fires the moment it can. */
  inputQueueMs: 300,
} as const;

export const SURVIVAL_TARGETS = { autos: 0.3, telegraphs: 0.3 } as const;

function requireLevel(level: number, cap: number = PROGRESSION.levelCap) {
  if (!Number.isInteger(level) || level < 1 || level > cap) throw new RangeError(`level must be an integer from 1 to ${cap}`);
}

/** XP from `level` to the next: the opening's, then `PROGRESSION`'s pace rounded to tens; null at the cap. */
export function xpToNext(level: number): number | null {
  requireLevel(level);
  if (level === PROGRESSION.levelCap) return null;
  if (level === 1) return PROGRESSION.openingXp;
  const { minutesPerLevel, playShare } = PROGRESSION;
  return Math.round(minutesPerLevel * level * 60 * playShare * killXpRate(level) / 10) * 10;
}
/** Total XP at which `level` is reached. */
export function levelThreshold(level: number): number {
  requireLevel(level);
  let total = 0;
  for (let l = 1; l < level; l++) total += xpToNext(l)!;
  return total;
}
export function levelAt(totalXp: number): number {
  let level = 1;
  while (level < PROGRESSION.levelCap && totalXp >= levelThreshold(level + 1)) level++;
  return level;
}
export function levelProgress(totalXp: number): { level: number; xpWithinLevel: number; xpToNext: number | null } {
  const level = levelAt(totalXp);
  return { level, xpWithinLevel: totalXp - levelThreshold(level), xpToNext: xpToNext(level) };
}

// Gear.
/** Every stat an item line holds, by stat. */
export type ItemStats = Partial<Record<ItemStat, number>>;
/** Fixed authored item stats, linear with no level factor: ratings, flat Shields and mod stats; a weapon adds its kit's Power to its stats. */
export function itemStats(itemId: string): ItemStats {
  const it = CONTENT.items[itemId];
  if (!it || (it.kind !== "WEAPON" && it.kind !== "PART" && it.kind !== "MOD")) return {};
  const stats: ItemStats = { ...it.stats };
  if (it.kind === "WEAPON") stats.power = (stats.power ?? 0) + it.kitPower;
  return stats;
}
/**
 * Ratings at the wielder's level: points per powerAt(level), exactly as gear ratings grow, so an on-level item gives the
 * same share at every level, times what a point does (`RATING_EFFECT`). Power is the bonus over the level's base damage;
 * Haste is linear up to its hard cap; Impact is bonus critical damage over ×1.5. Armour is hyperbolic: every point adds
 * the same effective Shields (max Shields ÷ (1 − Armour)), so the reduction is R ÷ (1 + R). Critical includes its 10%
 * base, and every point removes the same share of the remaining chance to miss a crit, starting at `RATING_EFFECT.crit`
 * a point.
 */
export function ratingEffects(level: number, ratings: { power: number; armor: number; haste: number; crit: number; impact: number }) {
  const scale = powerAt(level), armour = ratings.armor / scale * RATING_EFFECT.armor, miss = 1 - CHARACTER.critChance;
  return {
    power: ratings.power / scale * RATING_EFFECT.power,
    armorReduction: armour / (1 + armour),
    haste: Math.min(CHARACTER.caps.haste, ratings.haste / scale * RATING_EFFECT.haste),
    critChance: 1 - miss * Math.exp(-ratings.crit / scale * RATING_EFFECT.crit / miss),
    critMultiplier: CHARACTER.critMultiplier + ratings.impact / scale * RATING_EFFECT.impact,
  };
}
/** The rating effects a Tonic changes: what `withTonics` combines. */
type TonicEffects = Pick<CharacterStats, "power" | "armorReduction" | "haste" | "critChance" | "critMultiplier">;
/**
 * Tonics' flat bonuses on top of the rating effects, each `strength` (Potency) stronger: Armour cuts the damage the
 * rating lets through by its share, Critical adds chance up to certainty, Haste stops at its hard cap, Power and Impact add.
 */
export function withTonics<T extends TonicEffects>(effects: T, tonics: readonly { stat: Rating; amount: number }[], strength = 0): T {
  if (!tonics.length) return effects;
  const result = { ...effects };
  for (const tonic of tonics) {
    const amount = tonic.amount * (1 + strength);
    if (tonic.stat === "power") result.power += amount;
    else if (tonic.stat === "haste") result.haste += amount;
    else if (tonic.stat === "crit") result.critChance += amount;
    else if (tonic.stat === "impact") result.critMultiplier += amount;
    else result.armorReduction = 1 - (1 - result.armorReduction) * (1 - amount);
  }
  result.critChance = Math.min(1, result.critChance);
  result.haste = Math.min(CHARACTER.caps.haste, result.haste);
  return result;
}
/**
 * Mod stats at the wielder's level, as ratings are: points per powerAt(level) times what a point does (`MOD_EFFECT`).
 * Linear and uncapped but for Persistence (`endurance`), which stops where every Tonic lasts as long as it may (`persistenceCap`).
 */
export function modEffects(level: number, ratings: Partial<Record<ModStat, number>>): Record<ModStat, number> {
  const scale = powerAt(level);
  const effects = Object.fromEntries(MOD_STATS.map(stat => [stat, (ratings[stat] ?? 0) / scale * MOD_EFFECT[stat]])) as Record<ModStat, number>;
  effects.endurance = Math.min(effects.endurance, persistenceCap());
  return effects;
}
/** Expected damage multiplier from crits. */
export function expectedCrit(critChance: number = CHARACTER.critChance, critMultiplier: number = CHARACTER.critMultiplier) {
  return 1 + critChance * (critMultiplier - 1);
}
/**
 * A captain's damage for a hit of coefficient 1 before Power, from any weapon or Fists: the level 1 base grown by the
 * shared power curve, so a captain who never upgrades keeps pace with enemies but for the Power their gear loses.
 */
export const baseDamage = (level: number) => LEVEL_ONE_DAMAGE * powerAt(level);

// Designer baselines: references for tuning, never runtime scaling of authored content.
/**
 * The captain weapon Power and enemy Shields are tuned against: on-level Common gear in every slot, as an average
 * captain wears it. Parts in every socket open by its first gear level, the four mods (`GEAR_BUDGET.mod` items each) and
 * a weapon's stats (`GEAR_BUDGET.weapon` items); the whole value budget spread evenly over the gear stats at their
 * exchange rates (`rates`, for fitting them). Mod stats are priced to be worth as much where they apply, so the gear
 * stats stand in for them.
 */
export function referenceGear(level: number, rates: Readonly<Record<GearStat, number>> = STAT_RATES): Required<StatBlock> {
  const items = PART_SOCKETS.filter(socket => PART_FIRST_LEVEL[socket] <= level).length + MOD_SOCKETS.length * GEAR_BUDGET.mod + GEAR_BUDGET.weapon;
  const share = items * GEAR_BUDGET.value * powerAt(level) / GEAR_STATS.length;
  return Object.fromEntries(GEAR_STATS.map(stat => [stat, share * rates[stat]])) as Required<StatBlock>;
}
/** An on-level Common weapon's kit Power at its level, in points: `WEAPON_POWER` over the level's base. */
export const commonWeaponPower = (level: number) => WEAPON_POWER / RATING_EFFECT.power * powerAt(level);
/**
 * Fists' kit deals this share of an average weapon kit's, at no Power: what Punch's one-decimal coefficient (1.4)
 * deals, accepted as it is (0.9 asked 1.35).
 */
export const FISTS_KIT = 0.93;
/**
 * Seconds a kit should take to kill the ordinary baseline at `captainLevel` on that level's reference gear: a weapon
 * whose budget level is `budgetLevel`, its kit Power with it (an average weapon's there), or Fists (null), at no
 * Power and `FISTS_KIT`.
 */
export function kitTargetSeconds(captainLevel: number, budgetLevel: number | null): number {
  const gear = ratingEffects(captainLevel, referenceGear(captainLevel)).power;
  const kit = budgetLevel === null ? FISTS_KIT * (1 + gear) : 1 + WEAPON_POWER * powerAt(budgetLevel) / powerAt(captainLevel) + gear;
  return ttkTargetSeconds(captainLevel) * (1 + WEAPON_POWER + gear) / kit;
}
/**
 * What an on-level Common weapon kills in the TTK target: the yardstick captain's damage over it, and the Power every
 * weapon is tuned against (a weapon at its budget level). Ordinary enemy Shields are fitted to it.
 */
export function ordinaryShieldsBaseline(level: number): number {
  const gear = ratingEffects(level, referenceGear(level));
  return Math.round(baseDamage(level) * (1 + WEAPON_POWER + gear.power) * (1 + gear.haste) * expectedCrit(gear.critChance, gear.critMultiplier) * ttkTargetSeconds(level));
}
/**
 * Damage a second of the captain every enemy is tuned against, at the enemy's level: on-level gear in every open socket
 * and an on-level Common weapon, with the captain's own level bonus.
 */
export const yardstickDps = (level: number) => ordinaryShieldsBaseline(level) / ttkTargetSeconds(level);
/** An enemy's Shields budget at a spawn level: what the yardstick captain deals over the TTK target, times its rank's `kill`. */
export const enemyShieldsBaseline = (level: number, rank: EnemyRank = "NORMAL") => ordinaryShieldsBaseline(level) * RANKS[rank].kill;
/**
 * The one income curve: credits an hour of ordinary play pays at a captain level, whatever
 * the livelihood, at an ordinary kill pace (`killsPerHour`); each level compounds by `growth`, so level 20
 * pays about 2.5 times level 1. Every credit value and price is authored against it. Gear on a shelf costs
 * `shelfMinutes` of income at its budget level, level 1 included. Every good but salvage sells back for `resale` of its
 * shelf price (shared/vendors.ts sellPrice), gear no shelf sells at that budget price: little, since goods are for
 * using. Salvage is the pay: a ground kill earns mostly through its scrap and the rarer curio, space kills and mining
 * through theirs.
 */
export const INCOME = {
  level1: 600, growth: 0.05, killsPerHour: 120, shelfMinutes: 20, resale: 0.08,
} as const;
/** Credits an hour of ordinary play at `level` pays. */
export const incomePerHour = (level: number) => INCOME.level1 * (1 + INCOME.growth) ** (level - 1);
/** A gear item's reference shelf price at its budget level, sold or not: what its resale is a share of. */
export const gearShelfPrice = (budgetLevel: number) => incomePerHour(budgetLevel) * INCOME.shelfMinutes / 60;
export interface CharacterStats {
  /** The wielder's level, which sets the most Energy held (`resourceMax`). */
  level: number;
  maxShields: number;
  /** The level's damage for a hit of coefficient 1 before Power (`baseDamage`). */
  baseDamage: number;
  powerRating: number; armorRating: number; hasteRating: number; critRating: number; impactRating: number;
  /** Power's bonus over the base: 0.5 deals one and a half times it. */
  power: number;
  armorReduction: number; haste: number; critChance: number; critMultiplier: number;
  /** Mod stats' points, and what they do at the wielder's level (`modEffects`). */
  modRatings: Record<ModStat, number>;
  mod: Record<ModStat, number>;
}
/**
 * Wielder level supplies base Shields, base damage and rating conversion; the weapon, parts and mods supply ratings
 * (Power included), Shields and mod stats, Fists none. Gear always supplies its fixed authored stats, and running food and drink
 * add theirs the same way, through the curves, Potency making them stronger.
 */
export function characterStats(level: number, weapon: { item: string } | null,
  equipmentItemIds: readonly string[], foodItemIds: readonly string[] = [], boonShields: readonly number[] = []): CharacterStats {
  requireLevel(level);
  const total = Object.fromEntries(ITEM_STATS.map(stat => [stat, 0])) as Record<ItemStat, number>;
  const add = (stats: ItemStats, scale = 1) => { for (const [key, value] of Object.entries(stats)) total[key as ItemStat] += value * scale; };
  const weaponDefinition = weapon ? CONTENT.items[weapon.item] : null;
  if (weaponDefinition?.kind === "WEAPON") add(itemStats(weaponDefinition.id));
  for (const id of equipmentItemIds) {
    const item = CONTENT.items[id];
    if (item?.kind === "PART" || item?.kind === "MOD") add(itemStats(id));
  }
  const modRatings = Object.fromEntries(MOD_STATS.map(stat => [stat, total[stat]])) as Record<ModStat, number>;
  const mod = modEffects(level, modRatings);
  for (const id of foodItemIds) {
    const item = CONTENT.items[id];
    if (item?.kind === "CONSUMABLE" && item.effect.kind === "FOOD") add(item.effect.stats, 1 + mod.strength);
  }
  return {
    // An ability's long buff (Fortify) raises the most Shields by its share, so it is worth the same at every level.
    maxShields: (LEVEL_ONE_SHIELDS * powerAt(level) + total.shields) * (1 + boonShields.reduce((sum, share) => sum + share, 0)), baseDamage: baseDamage(level),
    powerRating: total.power, armorRating: total.armor, hasteRating: total.haste, critRating: total.crit, impactRating: total.impact,
    ...ratingEffects(level, total), modRatings, mod, level,
  };
}
/** What a heal or an absorb of `coefficient` comes to for `stats`: a hit of that coefficient's damage with Power, never rolled, never critical. */
export function healAmount(coefficient: number, stats: Pick<CharacterStats, "baseDamage" | "power">): number {
  return coefficient * stats.baseDamage * (1 + stats.power);
}
/**
 * One player hit (server combat resolves every hit through it; the ability tooltip quotes it): `coefficient` × the
 * level's base damage × (1 + Power), spread across ±`COMBAT.damageVariance` by `roll` (0–1), times the crit multiplier on a crit.
 */
export function hitDamage(coefficient: number, stats: Pick<CharacterStats, "baseDamage" | "power" | "critMultiplier">, roll: number,
  crit: boolean): number {
  return coefficient * stats.baseDamage * (1 + stats.power) * (1 - COMBAT.damageVariance + roll * 2 * COMBAT.damageVariance) * (crit ? stats.critMultiplier : 1);
}
/** `amount` as a whole number, up or down by chance in proportion (`roll`, 0–1): its average is `amount` itself, at every size. */
export const byChance = (amount: number, roll: number) => Math.floor(amount + roll);

export const landedHit = (amount: number, roll: number) => amount <= 0 ? 0 : Math.max(1, byChance(amount, roll));

/**
 * The most points of each stat authored items available at this level reach, each stat on its own: not the stats of
 * one mythical all-best kit. Each socket takes its best part for the stat, each stat up to four distinct mods; a
 * weapon's kit Power counts with its stats.
 */
export function bestPointsAtLevel(level: number): Required<StatBlock> {
  requireLevel(level);
  type Scores = Required<StatBlock>;
  const filled = (value: number) => Object.fromEntries(GEAR_STATS.map(stat => [stat, value])) as Scores;
  const items = Object.values(CONTENT.items).filter(item =>
    (item.kind === "PART" || item.kind === "MOD" || item.kind === "WEAPON") && item.level <= level);
  const parts = filled(0);
  for (const socket of PART_SOCKETS) for (const stat of GEAR_STATS)
    parts[stat] += Math.max(0, ...items.map(item => item.kind === "PART" && item.socket === socket ? itemStats(item.id)[stat] ?? 0 : 0));
  const mods = filled(0);
  for (const stat of GEAR_STATS) mods[stat] = items.flatMap(item => item.kind === "MOD" ? [itemStats(item.id)[stat] ?? 0] : [])
    .sort((a, b) => b - a).slice(0, MOD_SOCKETS.length).reduce((sum, value) => sum + value, 0);
  const weapon = filled(0);
  for (const item of items) if (item.kind === "WEAPON") {
    const stats = itemStats(item.id);
    for (const stat of GEAR_STATS) weapon[stat] = Math.max(weapon[stat], stats[stat] ?? 0);
  }
  return Object.fromEntries(GEAR_STATS.map(stat => [stat, parts[stat] + mods[stat] + weapon[stat]])) as Scores;
}

// Enemies.
/** Resolve an exact authored spawn level; never extrapolate an enemy beyond its content. */
export function enemyStats(enemy: Enemy, level: number): EnemyStats {
  const row = enemy.stats[level - enemy.levels[0]];
  if (!row || row.level !== level) throw new RangeError(`${enemy.id}: no authored stats for level ${level}`);
  return row;
}
/** An attack interrupted at `interruptedAt` is locked out from then, never shortening an already longer lock. */
export function interruptLockedUntil(lockedUntil: number | undefined, interruptedAt: number): number {
  return Math.max(lockedUntil ?? 0, interruptedAt + COMBAT.interruptLockoutMs);
}

export const PUSHBACK = { seconds: 0.5, hits: 2, channel: 0.25 } as const;
/** Milliseconds a charge's completion is pushed back by its next hit, after `hits` hits that already pushed it. */
export function pushbackMs(hits: number): number {
  return hits < PUSHBACK.hits ? PUSHBACK.seconds * 1000 : 0;
}
/** Milliseconds a channel with `remainingMs` left loses to a hit. */
export function channelPushbackMs(remainingMs: number): number {
  return Math.max(0, remainingMs) * PUSHBACK.channel;
}
/** Most adds one summoner may have alive at once: a summon over it calls only the room left. */
export const MAX_ADDS = 8;
/** The ground a cast locks: the attack's shape, reaching its dash farther ahead. */
export function attackGround(attack: EnemyAttack): TelegraphShape {
  const dash = attack.dash ?? 0, shape = attack.shape;
  return shape.kind === "LINE" ? { ...shape, length: shape.length + dash } : { ...shape, radius: shape.radius + dash };
}
/**
 * Farthest target centre on the actual locked ground, including a dash's extended telegraph; a lobbed attack's ground lies
 * on the captain, as far out as `placed` from the enemy, so it reaches that much farther.
 */
export function attackReach(attack: EnemyAttack): number {
  return (attack.placed ?? 0) + areaReach(attack.shape) + (attack.dash ?? 0);
}
/**
 * The farthest a standing player inside the ground `shape` must run to be clear of it (metres): the radius of the
 * largest circle it holds. A line is as wide as it is clear sideways, a circle its radius, a cone under a half circle
 * the circle tangent to both edges and its arc.
 */
export function clearDistance(shape: TelegraphShape): number {
  if (shape.kind === "LINE") return Math.min(shape.width, shape.length) / 2;
  if (shape.kind === "CIRCLE") return shape.radius;
  const sine = Math.sin(Math.min(shape.arcDegrees, 180) / 2 * Math.PI / 180);
  return shape.radius * sine / (1 + sine);
}
/** How an enemy's body carries its tempo: the heavier, the slower its autos and the longer its telegraph wind-up. */
export type WeightClass = "LIGHT" | "MEDIUM" | "HEAVY";
const WEIGHTS: readonly WeightClass[] = ["LIGHT", "MEDIUM", "HEAVY"];
/** Each rig's weight class, authored once: its tempo is the same for every enemy on it. A person is light on its feet. */
export const RIG_WEIGHT: Readonly<Record<string, WeightClass>> = { HOVER: "LIGHT", CART: "MEDIUM", HEAVY: "MEDIUM", WALKER: "HEAVY", CRANE: "HEAVY", PERSON: "LIGHT" };
/** Seconds between an enemy's autos, and the base seconds of a telegraph's wind-up, by weight class. */
export const WEIGHT_TEMPO: Readonly<Record<WeightClass, { auto: number; windup: number }>> = {
  LIGHT: { auto: 1.2, windup: 0.9 }, MEDIUM: { auto: 1.6, windup: 1.2 }, HEAVY: { auto: 2.0, windup: 1.2 },
};
/** An enemy's weight: its rig's, and one class heavier when it is a Prime (heavy stays heavy). */
export function enemyWeight(enemy: Pick<Enemy, "rig" | "rank">): WeightClass {
  const rig = RIG_WEIGHT[enemy.rig];
  if (!rig) throw new RangeError(`rig ${enemy.rig} has no weight class`);
  return WEIGHTS[Math.min(WEIGHTS.length - 1, WEIGHTS.indexOf(rig) + (enemy.rank === "PRIME" ? 1 : 0))]!;
}
/** Seconds between an enemy's autos. */
export const autoIntervalSeconds = (enemy: Pick<Enemy, "rig" | "rank">) => WEIGHT_TEMPO[enemyWeight(enemy)].auto;
/** The line a base wind-up covers a sidestep of: its worst standing point runs half its width to clear it. */
export const SIDESTEP_LINE_WIDTH = 2.4;
/**
 * An enemy move's wind-up: its weight class's base, plus the extra time a player needs to run clear of its ground (a
 * dash's included) at run speed from the worst place to stand in it, beyond what a sidestep takes.
 */
export function windupSeconds(enemy: Pick<Enemy, "rig" | "rank">, move: EnemyAttack): number {
  if (move.castSeconds !== undefined) return move.castSeconds;
  const sidestep = SIDESTEP_LINE_WIDTH / 2 / RUN_SPEED;
  return WEIGHT_TEMPO[enemyWeight(enemy)].windup + Math.max(0, clearDistance(attackGround(move)) / RUN_SPEED - sidestep);
}

export const ENEMY_SPEED = { walk: WALK_SPEED, run: 8, dash: 16 } as const;
/** Every attack an enemy ever uses: its base list, each phase's list and each phase's opening cast. */
export function enemyAttacks(enemy: Pick<Enemy, "attacks" | "phases">): readonly EnemyAttack[] {
  return [...enemy.attacks, ...(enemy.phases ?? []).flatMap(phase => [...phase.attacks, ...(phase.transition ? [phase.transition] : [])])];
}
/** The attack a cast's verb names, among the enemy's (any phase's); undefined for an unknown verb. */
export function enemyAttack(enemy: Pick<Enemy, "attacks" | "phases">, verb: string): EnemyAttack | undefined {
  return enemyAttacks(enemy).find(attack => attack.verb === verb);
}
/** The attack list in force in `phase` (0: the base list; n: the nth `phases` entry's). */
export function phaseAttacks(enemy: Pick<Enemy, "attacks" | "phases">, phase: number): readonly EnemyAttack[] {
  return phase ? enemy.phases![phase - 1]!.attacks : enemy.attacks;
}
/** The phase an enemy holding `fraction` of its Shields is in: the deepest threshold it is at or below, never before `current`. */
export function phaseFor(enemy: Pick<Enemy, "phases">, fraction: number, current: number): number {
  let phase = current;
  for (let i = current; i < (enemy.phases?.length ?? 0); i++) if (fraction <= enemy.phases![i]!.below) phase = i + 1;
  return phase;
}
/** Widest telegraphed reach, for notice and unreachable-target handling. */
export function enemyReach(enemy: Pick<Enemy, "attacks" | "phases">): number {
  return Math.max(...enemyAttacks(enemy).map(attackReach));
}
/** Clear space between bodies its auto reaches: a melee swipe one body width past its own body, else as authored. */
export function autoReach(enemy: Enemy): number {
  return enemy.auto.kind === "SWIPE" ? 2 * bodyRadius(enemy) : enemy.auto.reach;
}
/**
 * The attack an enemy telegraphs next, once the telegraph clock is due (`nextTelegraph`): from `next`, its place in its
 * list, round the list, the first whose ground reaches `range` and that no interrupt has locked out at `now`
 * (`lockedUntil`, by verb); null when none does. Its `index` is where the list carries on from once it is struck.
 */
export function nextEnemyAttack(enemy: Pick<Enemy, "attacks">, range: number, next: number, now: number, nextTelegraph: number,
  lockedUntil: Readonly<Partial<Record<EnemyVerb, number>>>): { attack: EnemyAttack; index: number } | null {
  if (now < nextTelegraph) return null;
  const { attacks } = enemy;
  for (let step = 0; step < attacks.length; step++) {
    const index = (next + step) % attacks.length, attack = attacks[index]!;
    if (now >= (lockedUntil[attack.verb] ?? 0) && range <= attackReach(attack)) return { attack, index };
  }
  return null;
}
/**
 * When an enemy telegraphs, whatever its kind or setting, in shares of its level's ordinary kill time: its first wind-up
 * starts `opener` into the fight, and each later one `gap` after the last one's hit lands (a space special's last
 * blast), so a quiet `gap` comes between however long a wind-up. Each wait is rolled within `spread` of itself either
 * way. Autos carry on between.
 */
export const TELEGRAPH_RHYTHM = { opener: 1 / 2, gap: 1, spread: 1 / 2 } as const;
/** Milliseconds of a wait of `share` of `level`'s ordinary kill time, `roll` (−1 to 1) through its spread. */
export const telegraphWaitMs = (level: number, share: number, roll = 0) =>
  share * (1 + TELEGRAPH_RHYTHM.spread * roll) * ttkTargetSeconds(level) * 1000;
/** Author one enemy's reward from its own on-level kill time, including its rank's Shields budget. */
export const intrinsicKillXp = (level: number, shields: number, referenceDps: number) =>
  Math.round(killXpRate(level) * shields / referenceDps);
/** Kills a quest's objectives need, by enemy; a chance-based quest drop needs its expected kills (count / chance). */
export function questKills(objectives: readonly Objective[]): Record<string, number> {
  const kills: Record<string, number> = {};
  const drops: Record<string, number> = {};
  for (const objective of objectives) {
    if (objective.kind === "DEFEAT") kills[objective.target] = Math.max(kills[objective.target] ?? 0, objective.count);
    if (objective.kind === "GET" && objective.source?.kind === "DROP") {
      const count = objective.count * 100 / (objective.source.percent ?? 100) / objective.source.enemies.length;
      for (const enemyId of objective.source.enemies) drops[enemyId] = (drops[enemyId] ?? 0) + count;
    }
  }
  for (const [enemyId, count] of Object.entries(drops)) kills[enemyId] = Math.max(kills[enemyId] ?? 0, Math.ceil(count));
  return kills;
}

// Combat geometry.
export function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
/** An enemy's working-body radius in world metres: its rig's, at its model's scale; a person's is a captain's. */
export function bodyRadius(enemy: Pick<Enemy, "id" | "model" | "rig">): number {
  return enemy.rig === "PERSON" ? RADIUS : MACHINE_BODY_RADIUS[enemy.rig]! * machineScale(enemy);
}
/** Stable world-space body envelope, shared by player range checks, enemy AI and traffic avoidance. */
export function combatRadius(entity: Pick<Entity, "kind" | "enemyId">): number {
  const enemy = entity.enemyId ? CONTENT.enemies[entity.enemyId] : undefined;
  if (enemy) return bodyRadius(enemy);
  return entity.kind === "ENEMY" || entity.kind === "CORPSE" || entity.kind === "TRAINING" ? COMBAT.enemyRadius : RADIUS;
}
/** Clear space between two bodies where they are, in three dimensions: what notices and calls, and one enemy's from another. */
export function bodyDistance(a: Vec3, b: Vec3, aRadius: number, bRadius: number): number {
  return Math.max(0, distance(a, b) - aRadius - bRadius);
}
export function targetAnchor(position: Vec3, machine = false): Vec3 {
  return [position[0], position[1] + (machine ? COMBAT.machineAnchor : COMBAT.playerAnchor), position[2]];
}
export function sightOrigin(position: Vec3, machine = false): Vec3 {
  return [position[0], position[1] + (machine ? COMBAT.machineEye : COMBAT.playerEye), position[2]];
}
/** A cast's locked ground: its shape at `origin`, facing `yaw`. */
type CastGround = LaidShape;
/** Whether a point stands on a cast's locked ground (combat/areas.ts: each shape's own test). */
export function insideTelegraph(shape: CastGround, point: Vec3): boolean {
  return inArea(shape, point);
}
/** The most a telegraph leads its target round the enemy: a quarter turn (`server/zone/history.ts` `fitLead`). */
export const LEAD_CAP = Math.PI / 2;
/** The floors bodies stand on (a GroundWorld): the highest under a point, at or below it, and their gravity (m/s²). */
export interface Floors { groundHeight(position: Vec3): number; readonly gravity: number }
/** `reachedAt` for a body whose floor's height and whose ground's jump (`rise`, m) are known. */
export function reachedOver(position: Vec3, floor: number, rise: number, y: number): Vec3 {
  const height = Math.max(y, floor, position[1] - rise);
  return height < position[1] ? [position[0], height, position[2]] : position;
}
/**
 * Where a body at `position` is reached from by one at height `y`: where it is, or, in the air with that height under
 * its feet, the point under them nearest that height, no lower than the floor nor than a jump's rise below them. At
 * the top of a jump that is the height it left, so a jump never lifts a body out of reach; a fall is reached from below
 * only through its last such height, and one on a roof is no nearer the ground for hopping there. `floors` null: no
 * ground is known, and it is where it is.
 */
export function reachedAt(floors: Floors | null, position: Vec3, y: number): Vec3 {
  return floors && y < position[1] ? reachedOver(position, floors.groundHeight(position), jumpRise(floors.gravity), y) : position;
}
/** How far apart reach finds two bodies, centre to centre: each met where the other reaches it (`reachedAt`). */
export function reachSpan(floors: Floors | null, a: Vec3, b: Vec3): number {
  const to = reachedAt(floors, b, a[1]);
  return distance(reachedAt(floors, a, to[1]), to);
}
/** A player's authored weapon/ability range measures clear space between both bodies. */
export function inAbilityRange(caster: { position: Vec3 }, target: { position: Vec3 }, range: number, targetRadius: number, floors: Floors | null): boolean {
  return abilityGap(caster, target, targetRadius, floors) <= range + 1e-6;
}
/** The clear space between the caster's body and the target's as reach finds them (`reachSpan`): what an ability's range is measured against. */
export function abilityGap(caster: { position: Vec3 }, target: { position: Vec3 }, targetRadius: number, floors: Floors | null): number {
  return Math.max(0, reachSpan(floors, caster.position, target.position) - RADIUS - targetRadius);
}
/** What sight is tested against (lineOfSight): the boxes along a segment (a BoxIndex). */
export interface Sight {
  along(from: [number, number, number], to: [number, number, number]): readonly Box[];
}
/**
 * Slab ray test against the collision proxies in `index` (railings never block sight). `through`: the prop slot id of
 * the target's own body (a training target's), whose boxes never hide it.
 */
export function lineOfSight(from: Vec3, to: Vec3, index: Sight, through?: string): boolean {
  for (const box of index.along([from[0], from[1], from[2]], [to[0], to[1], to[2]])) {
    if (box.kind === "RAILING" || (through && (box.id === through || box.id.startsWith(`${through}-`)))) continue;
    let enter = 0, leave = 1;
    for (let axis = 0; axis < 3; axis++) {
      const low = box.center[axis]! - box.size[axis]! / 2, high = low + box.size[axis]!;
      const delta = to[axis]! - from[axis]!;
      if (Math.abs(delta) < 1e-9) {
        if (from[axis]! <= low || from[axis]! >= high) { enter = 2; break; }
      } else {
        const a = (low - from[axis]!) / delta, b = (high - from[axis]!) / delta;
        enter = Math.max(enter, Math.min(a, b));
        leave = Math.min(leave, Math.max(a, b));
      }
    }
    if (enter <= leave && enter < 1 - 1e-5 && leave > 1e-5) return false;
  }
  return true;
}
const DIRECTED_ARC_COSINE = COMBAT.directedArcDegrees / 2 === 90 ? 0 : Math.cos(COMBAT.directedArcDegrees * Math.PI / 360);
/** Whether `target` stands in the frontal arc of someone at `position` turned by the quaternion `orientation`. */
export function facingTarget(position: Vec3, orientation: readonly [number, number, number, number], target: Vec3): boolean {
  const yaw = 2 * Math.atan2(orientation[1], orientation[3]);
  const dx = target[0] - position[0], dz = target[2] - position[2];
  const threshold = DIRECTED_ARC_COSINE === 0 ? 0 : Math.hypot(dx, dz) * DIRECTED_ARC_COSINE;
  return Math.sin(yaw) * dx + Math.cos(yaw) * dz >= threshold - 1e-6;
}
