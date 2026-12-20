import type { SpaceEnemy, SpaceSignature, UpgradeKind } from "../src/shared/content/types";
import { flightStats } from "../src/shared/flight";
import { ordinaryKillXp, powerAt, ttkTargetSeconds } from "../src/shared/power";
import { RANKS, WEIGHT_SHIELDS } from "../src/shared/ranks";
import type { WeightClass } from "../src/shared/rules";
import { windupFor } from "../src/shared/space-attacks";
import { HELM_ABILITIES, SHIP_MODELS, SHIP_STOCK } from "./ships";
import { expectedUpgrades } from "./upgrades";

export const ENEMY_FLIGHT = { pace: 1, turn: 2 } as const;
/** The gain of `kind` a captain of `level` is expected to have learned (1: none). */
const expectedGain = (kind: UpgradeKind, level: number) =>
  expectedUpgrades(level).reduce((gain, upgrade) => upgrade.kind === kind ? Math.max(gain, upgrade.gain ?? 1) : gain, 1);
const VOLLEY = HELM_ABILITIES.MISSILE_VOLLEY!;
/**
 * The damage a second a captain of `level` is expected to deal firing without pause, as the ground's yardstick captain
 * does (shared/ship-stats.ts reckons each the same way): the guns with that level's DAMAGE and FIRE_RATE tiers, and
 * Missile Volley at its MISSILES tier once its tier 1 is expected, both at the level's power. Every enemy's Shields are
 * budgeted on it.
 */
export const expectedDps = (level: number) => {
  const guns = SHIP_STOCK.guns.damage / SHIP_STOCK.guns.interval * expectedGain("DAMAGE", level) * expectedGain("FIRE_RATE", level);
  const volley = VOLLEY.kind === "VOLLEY" && expectedUpgrades(level).some(upgrade => upgrade.kind === "MISSILES")
    ? VOLLEY.damage * VOLLEY.missiles / VOLLEY.cooldown * expectedGain("MISSILES", level) : 0;
  return (guns + volley) * powerAt(level);
};
/**
 * Each model's hull (shared/enemy-hull.ts): its half extents right, up and along the nose, in metres. Sized against the
 * starter Wayfarer's 20.8 m: drones its length, cutters half again, the marauder twice, the Colossus three times. The
 * model is built to them (build/space/enemies.ts), so its hits, frames and picking are where it is drawn.
 */
export const ENEMY_HULLS: Readonly<Record<string, readonly [number, number, number]>> = {
  "enemy:SCOUT_DRONE": [8.47, 6.59, 10.4],
  "enemy:SCAVENGER_SKIFF": [9.2, 4.2, 10.4],
  "enemy:BRIGHTLINE_DRONE": [7.08, 5.07, 10.4],
  "enemy:PIRATE_CUTTER": [12.87, 5.7, 15.6],
  "enemy:BRIGHTLINE_CUTTER": [5.97, 5.03, 15.6],
  "enemy:PIRATE_MARAUDER": [15.16, 7.36, 20.8],
  "enemy:COLOSSUS": [29.17, 20.28, 31.2],
};
/** Each model's hull class as a body weight: drones light, cutters medium, heavies heavy. */
export const ENEMY_WEIGHTS: Readonly<Record<string, WeightClass>> = {
  "enemy:SCOUT_DRONE": "LIGHT",
  "enemy:SCAVENGER_SKIFF": "LIGHT",
  "enemy:BRIGHTLINE_DRONE": "LIGHT",
  "enemy:PIRATE_CUTTER": "MEDIUM",
  "enemy:BRIGHTLINE_CUTTER": "MEDIUM",
  "enemy:PIRATE_MARAUDER": "HEAVY",
  "enemy:COLOSSUS": "HEAVY",
};
type EnemyBudget = Omit<SpaceEnemy, "guns" | "defense" | "signatures" | "hull" | "speed" | "turn" | "xp"> & {
  guns: Omit<SpaceEnemy["guns"], "damage"> & { dpsShare: number };
  signatures: (Omit<SpaceSignature, "damage" | "windup"> & { shieldShare: number })[];
};
const ENEMY_BUDGETS: readonly EnemyBudget[] = [
  {
    id: "SCOUT_DRONE",
    name: "Scout Drone",
    level: 2,
    rank: "NORMAL",
    disposition: "NEUTRAL",
    faction: "MACHINES",
    model: "enemy:SCOUT_DRONE",
    guns: { dpsShare: 0.97, interval: 0.5, speed: 700, range: 700 },
    keepAt: 330,
    signatures: [{ kind: "BLAST", name: "Lock Burst", radius: 75, shieldShare: 0.3, range: 900 }],
    loot: "SPACE_DRONE",
    // A small patrol drone is the starter ship fight.
    blueprintChance: 0.00185,
  },
  {
    // The Kestrel wreck's own drones, keeping its radio running: a scout drone's fight a level on, found nowhere else.
    id: "RELAY_DRONE",
    name: "Relay Drone",
    level: 3,
    rank: "NORMAL",
    disposition: "NEUTRAL",
    faction: "MACHINES",
    model: "enemy:SCOUT_DRONE",
    guns: { dpsShare: 1.118, interval: 0.5, speed: 700, range: 700 },
    keepAt: 330,
    signatures: [{ kind: "BLAST", name: "Lock Burst", radius: 75, shieldShare: 0.333, range: 900 }],
    loot: "SPACE_DRONE",
    blueprintChance: 0.00185,
  },
  {
    id: "SCAVENGER_SKIFF",
    name: "Scavenger Skiff",
    level: 2,
    rank: "NORMAL",
    disposition: "NEUTRAL",
    faction: "RED_SHADOW",
    model: "enemy:SCAVENGER_SKIFF",
    guns: { dpsShare: 0.823, interval: 0.4, speed: 800, range: 750 },
    keepAt: 390,
    signatures: [{ kind: "LANCE", name: "Harpoon Shot", radius: 40, shieldShare: 0.3, range: 900 }],
    loot: "SPACE_SCAVENGER",
    // Red Shadow's small boats picking over the road's wrecks: a drone's fight, a pirate's habits.
    blueprintChance: 0.00566,
  },
  {
    id: "COLOSSUS",
    name: "Colossus",
    level: 9,
    rank: "BOSS",
    disposition: "NEUTRAL",
    faction: "MACHINES",
    model: "enemy:COLOSSUS",
    guns: { dpsShare: 1.602, interval: 0.7, speed: 700, range: 600 },
    keepAt: 250,
    // A heavy cannot orbit on its nose: it makes long, wide passes. Its short guns keep its break-off nearer than a cutter's.
    // Its attacks grow as its Shields fall: the Thunderclap round itself, then a line of blasts down the captain's
    // flight, then a sweep of corridors across it. An EMP can break the Hammerfall in its windup.
    signatures: [
      { kind: "PULSE", name: "Thunderclap", radius: 270, shieldShare: 0.362, range: 600 },
      { kind: "BARRAGE", name: "Hammerfall", radius: 90, shieldShare: 0.362, range: 1000, count: 3, stagger: 0.6, below: 0.66, interruptible: true },
      { kind: "SWEEP", name: "Crossfire", radius: 55, shieldShare: 0.362, range: 1100, count: 5, stagger: 0.35, below: 0.33 },
    ],
    loot: "SPACE_COLOSSUS",
    // The berth's armoured guardian, the first boss in space: a party's long engagement.
    blueprintChance: 0.00298,
  },
  {
    id: "PIRATE_CUTTER",
    name: "Pirate Cutter",
    level: 4,
    rank: "NORMAL",
    disposition: "HOSTILE",
    faction: "RED_SHADOW",
    model: "enemy:PIRATE_CUTTER",
    guns: { dpsShare: 1.039, interval: 0.35, speed: 900, range: 900 },
    keepAt: 525,
    signatures: [{ kind: "LANCE", name: "Charged Lance", radius: 55, shieldShare: 0.333, range: 1200 }],
    loot: "SPACE_PIRATE",
    blueprintChance: 0.00287,
  },
  {
    // Red Shadow's cutters holding the lane at Breakwater Ice: a pirate cutter's fight, found nowhere else. They stop
    // cargo ships and leave a passing captain be until fired on.
    id: "BLOCKADE_CUTTER",
    name: "Blockade Cutter",
    level: 4,
    rank: "NORMAL",
    disposition: "NEUTRAL",
    faction: "RED_SHADOW",
    model: "enemy:PIRATE_CUTTER",
    guns: { dpsShare: 1.039, interval: 0.35, speed: 900, range: 900 },
    keepAt: 525,
    signatures: [{ kind: "LANCE", name: "Charged Lance", radius: 55, shieldShare: 0.333, range: 1200 }],
    loot: "SPACE_PIRATE",
    blueprintChance: 0.00287,
  },
  {
    // Red Shadow's cutters guarding their stash past Breakwater Ice: a pirate cutter's fight, found nowhere else. They
    // stand over the crates that hold The Last Pictures' case.
    id: "STASH_CUTTER",
    name: "Stash Cutter",
    level: 5,
    rank: "NORMAL",
    disposition: "HOSTILE",
    faction: "RED_SHADOW",
    model: "enemy:PIRATE_CUTTER",
    guns: { dpsShare: 1.039, interval: 0.35, speed: 900, range: 900 },
    keepAt: 525,
    signatures: [{ kind: "LANCE", name: "Charged Lance", radius: 55, shieldShare: 0.333, range: 1200 }],
    loot: "SPACE_PIRATE",
    blueprintChance: 0.00287,
  },
  // Over Tycho (levels 5–8): old yard drones, Red Shadow claim skiffs, Brightline survey drones over the belt, and
  // Shadow corsairs patrolling the rim toward Giant's Berth.
  {
    id: "YARD_DRONE",
    name: "Yard Survey Drone",
    level: 5,
    rank: "NORMAL",
    disposition: "NEUTRAL",
    faction: "MACHINES",
    model: "enemy:SCOUT_DRONE",
    guns: { dpsShare: 1.017, interval: 0.5, speed: 750, range: 750 },
    keepAt: 330,
    signatures: [{ kind: "BLAST", name: "Survey Ping", radius: 75, shieldShare: 0.333, range: 950 }],
    loot: "SPACE_YARD_DRONE",
    blueprintChance: 0.0021,
  },
  {
    id: "CLAIM_SKIFF",
    name: "Claim Skiff",
    level: 6,
    rank: "NORMAL",
    disposition: "NEUTRAL",
    faction: "RED_SHADOW",
    model: "enemy:SCAVENGER_SKIFF",
    guns: { dpsShare: 1.12, interval: 0.4, speed: 820, range: 800 },
    keepAt: 390,
    signatures: [{ kind: "LANCE", name: "Harpoon Shot", radius: 45, shieldShare: 0.333, range: 1200 }],
    loot: "SPACE_CLAIM_SKIFF",
    blueprintChance: 0.0024,
  },
  {
    id: "BRIGHTLINE_SURVEYOR",
    name: "Brightline Surveyor",
    level: 7,
    rank: "NORMAL",
    disposition: "NEUTRAL",
    faction: "BRIGHTLINE",
    model: "enemy:BRIGHTLINE_DRONE",
    guns: { dpsShare: 1.468, interval: 0.45, speed: 780, range: 700 },
    keepAt: 315,
    signatures: [{ kind: "SWEEP", name: "Cutting Sweep", radius: 45, shieldShare: 0.366, range: 900, count: 3, stagger: 0.4 }],
    loot: "SPACE_TYCHO_BRIGHTLINE",
    blueprintChance: 0.0020,
  },
  {
    id: "SHADOW_CORSAIR",
    name: "Shadow Corsair",
    level: 8,
    rank: "NORMAL",
    disposition: "HOSTILE",
    faction: "RED_SHADOW",
    model: "enemy:PIRATE_CUTTER",
    guns: { dpsShare: 1.302, interval: 0.35, speed: 900, range: 900 },
    keepAt: 525,
    signatures: [{ kind: "LANCE", name: "Charged Lance", radius: 55, shieldShare: 0.366, range: 1200 }],
    loot: "SPACE_LUNAR_CORSAIR",
    blueprintChance: 0.0027,
  },
  {
    id: "BRIGHTLINE_DRONE",
    name: "Brightline Work Drone",
    level: 9,
    rank: "NORMAL",
    disposition: "HOSTILE",
    faction: "BRIGHTLINE",
    model: "enemy:BRIGHTLINE_DRONE",
    // Its cutting arm's bolts: short-reaching and slow, a crew's tool turned on whoever cuts in on a licensed site.
    guns: { dpsShare: 1.638, interval: 0.45, speed: 750, range: 650 },
    keepAt: 300,
    // A work drone sweeps its cutting beam across the captain from the side it flies toward.
    signatures: [{ kind: "SWEEP", name: "Cutting Sweep", radius: 45, shieldShare: 0.366, range: 900, count: 3, stagger: 0.4 }],
    loot: "SPACE_BRIGHTLINE_DRONE",
    blueprintChance: 0.00159,
  },
  {
    id: "BRIGHTLINE_CUTTER",
    name: "Brightline Cutter",
    level: 10,
    rank: "NORMAL",
    disposition: "HOSTILE",
    faction: "BRIGHTLINE",
    model: "enemy:BRIGHTLINE_CUTTER",
    // A working hull, slow and heavily plated, its torch hitting hard and seldom.
    guns: { dpsShare: 1.273, interval: 0.45, speed: 850, range: 800 },
    keepAt: 450,
    signatures: [{ kind: "LANCE", name: "Torch Lance", radius: 70, shieldShare: 0.366, range: 1100 }],
    loot: "SPACE_BRIGHTLINE",
    blueprintChance: 0.00175,
  },
  {
    id: "SHADOW_RAIDER",
    name: "Shadow Raider",
    level: 11,
    rank: "NORMAL",
    disposition: "HOSTILE",
    faction: "RED_SHADOW",
    model: "enemy:PIRATE_CUTTER",
    // Red Shadow working the salvage lanes: quicker than a cutter and reaching further, to run down Brightline crews.
    guns: { dpsShare: 1.526, interval: 0.32, speed: 900, range: 950 },
    keepAt: 495,
    signatures: [{ kind: "BLAST", name: "Snare Charge", radius: 70, shieldShare: 0.366, range: 1200 }],
    loot: "SPACE_SHADOW_PIRATE",
    blueprintChance: 0.0025,
  },
  {
    id: "SHADOW_CUTTER",
    name: "Shadow Cutter",
    level: 12,
    rank: "NORMAL",
    disposition: "HOSTILE",
    faction: "RED_SHADOW",
    model: "enemy:PIRATE_CUTTER",
    guns: { dpsShare: 1.992, interval: 0.35, speed: 900, range: 900 },
    keepAt: 525,
    signatures: [{ kind: "LANCE", name: "Charged Lance", radius: 55, shieldShare: 0.399, range: 1200 }],
    loot: "SPACE_SHADOW_PIRATE",
    // Shadow raiders carry slightly better navigation finds.
    blueprintChance: 0.00301,
  },
  {
    id: "PIRATE_MARAUDER",
    name: "Pirate Marauder",
    level: 13,
    rank: "BOSS",
    disposition: "HOSTILE",
    faction: "RED_SHADOW",
    model: "enemy:PIRATE_MARAUDER",
    guns: { dpsShare: 3.002, interval: 0.4, speed: 950, range: 1000 },
    keepAt: 525,
    // A heavy lays a line of blasts down the captain's flight, one after another, for it to weave out of; an EMP can
    // break it in its windup.
    signatures: [{ kind: "BARRAGE", name: "Siege Barrage", radius: 110, shieldShare: 0.471, range: 1400, count: 4, stagger: 0.5, interruptible: true }],
    loot: "SPACE_MARAUDER",
    // Red Shadow's flagship over the Phobos Shoal: its one of a kind.
    blueprintChance: 0.00342,
  },
];

/** The largest hull a captain flies: the ship whose sphere a warning's windup must give time to clear. */
const WIDEST = SHIP_MODELS.reduce((widest, model) => model.radius > widest.radius ? model : widest);
export const SPACE_ENEMIES: readonly SpaceEnemy[] = ENEMY_BUDGETS.map(({ guns, signatures, ...enemy }) => {
  const power = powerAt(enemy.level), dps = SHIP_STOCK.guns.damage / SHIP_STOCK.guns.interval * power;
  const flight = flightStats(WIDEST, expectedUpgrades(enemy.level));
  const { dpsShare, ...gunStats } = guns, rank = RANKS[enemy.rank], kill = ttkTargetSeconds(enemy.level);
  const speed = Math.round(flight.maxSpeed * ENEMY_FLIGHT.pace);
  return { ...enemy, hull: ENEMY_HULLS[enemy.model]!, speed, turn: SHIP_STOCK.flight.yawRate * ENEMY_FLIGHT.turn,
    keepAt: Math.round(enemy.keepAt * speed / SHIP_STOCK.flight.maxSpeed),
    guns: { ...gunStats, damage: Math.round(dps * dpsShare * guns.interval * rank.damage) },
    defense: { shields: Math.round(expectedDps(enemy.level) * kill * rank.kill * WEIGHT_SHIELDS[ENEMY_WEIGHTS[enemy.model]!]) },
    xp: ordinaryKillXp(enemy.level) * rank.pay,
    blueprintChance: enemy.blueprintChance * rank.pay,
    // Each windup rounded up to a twentieth of a second, so it never falls short of the rule.
    signatures: signatures.map(({ shieldShare, ...warning }) => ({ ...warning, damage: Math.round(SHIP_STOCK.defense.shields * power * shieldShare * rank.damage),
      windup: Math.ceil(windupFor(warning, flight, WIDEST.radius) * 20) / 20 })),
  };
});

export default SPACE_ENEMIES;
