import type { ShipUpgrade } from "../src/shared/content/types";
import { BLUEPRINTS } from "./items/blueprints";

export const UPGRADES: readonly ShipUpgrade[] = [
  // Damage: gun damage.
  { id: "FOCUSED_GUN_COILS", name: "Focused Gun Coils", kind: "DAMAGE", tier: 1, gain: 1.08 },
  { id: "OVERCHARGED_GUN_COILS", name: "Overcharged Gun Coils", kind: "DAMAGE", tier: 2, gain: 1.16 },
  { id: "GUNNER_RIG", name: "Gunner's Rig", kind: "DAMAGE", tier: 3, gain: 1.25 },
  { id: "SIEGE_COILS", name: "Siege Coils", kind: "DAMAGE", tier: 4, gain: 1.35 },
  // Fire rate: how often the guns fire.
  { id: "QUICK_FEED_BREECH", name: "Quick-Feed Breech", kind: "FIRE_RATE", tier: 1, gain: 1.06 },
  { id: "RAPID_BREECH", name: "Rapid Breech", kind: "FIRE_RATE", tier: 2, gain: 1.12 },
  { id: "CYCLER_BREECH", name: "Cycler Breech", kind: "FIRE_RATE", tier: 3, gain: 1.2 },
  { id: "STORM_BREECH", name: "Storm Breech", kind: "FIRE_RATE", tier: 4, gain: 1.28 },
  // Shields: capacity.
  { id: "SHIELD_CAPACITOR", name: "Shield Capacitor", kind: "SHIELDS", tier: 1, gain: 1.1 },
  { id: "SHIELD_BANK", name: "Shield Bank", kind: "SHIELDS", tier: 2, gain: 1.2 },
  { id: "SHIELD_ARRAY", name: "Shield Array", kind: "SHIELDS", tier: 3, gain: 1.3 },
  { id: "BASTION_ARRAY", name: "Bastion Array", kind: "SHIELDS", tier: 4, gain: 1.4 },
  // Armor: a share of a reference hit taken off every enemy hit.
  { id: "PLATED_HULL", name: "Plated Hull", kind: "ARMOR", tier: 1, armor: 0.10 },
  { id: "REINFORCED_PLATING", name: "Reinforced Plating", kind: "ARMOR", tier: 2, armor: 0.18 },
  { id: "COMPOSITE_ARMOR", name: "Composite Armor", kind: "ARMOR", tier: 3, armor: 0.26 },
  { id: "BULWARK_ARMOR", name: "Bulwark Armor", kind: "ARMOR", tier: 4, armor: 0.35 },
  // Range: metres added to the guns' and every targeted helm ability's reach, the top tier still short of the presence range.
  { id: "LONG_BARRELS", name: "Long Barrels", kind: "RANGE", tier: 1, amount: 100 },
  { id: "RANGING_OPTICS", name: "Ranging Optics", kind: "RANGE", tier: 2, amount: 200 },
  { id: "FIRE_CONTROL_SUITE", name: "Fire Control Suite", kind: "RANGE", tier: 3, amount: 300 },
  // Speed: metres a second added to top speed.
  { id: "CRUISE_ENGINE", name: "Cruise Engine", kind: "SPEED", tier: 1, amount: 10 },
  { id: "HIGH_OUTPUT_ENGINE", name: "High-Output Engine", kind: "SPEED", tier: 2, amount: 20 },
  { id: "PURSUIT_CORE", name: "Pursuit Core", kind: "SPEED", tier: 3, amount: 50 },
  { id: "RACING_CORE", name: "Racing Core", kind: "SPEED", tier: 4, amount: 75 },
  { id: "INTERCEPTOR_CORE", name: "Interceptor Core", kind: "SPEED", tier: 5, amount: 100 },
  { id: "COMET_DRIVE", name: "Comet Drive", kind: "SPEED", tier: 6, amount: 135 },
  // Accel: metres a second squared added to acceleration.
  { id: "BOOST_THRUSTERS", name: "Boost Thrusters", kind: "ACCEL", tier: 1, amount: 5 },
  { id: "HIGH_THRUST_JETS", name: "High-Thrust Jets", kind: "ACCEL", tier: 2, amount: 15 },
  { id: "SURGE_THRUSTERS", name: "Surge Thrusters", kind: "ACCEL", tier: 3, amount: 25 },
  { id: "AFTERBURNER_PACK", name: "Afterburner Pack", kind: "ACCEL", tier: 4, amount: 40 },
  // Brakes: metres a second squared added to braking.
  { id: "BRAKING_JETS", name: "Braking Jets", kind: "BRAKES", tier: 1, amount: 15 },
  { id: "HEAVY_BRAKING_JETS", name: "Heavy Braking Jets", kind: "BRAKES", tier: 2, amount: 40 },
  { id: "RETRO_THRUSTER_RING", name: "Retro Thruster Ring", kind: "BRAKES", tier: 3, amount: 70 },
  { id: "ANCHOR_BRAKES", name: "Anchor Brakes", kind: "BRAKES", tier: 4, amount: 105 },
  // Warp: warp pace.
  { id: "FOLD_COIL", name: "Fold Coil", kind: "WARP", tier: 1, gain: 1.1 },
  { id: "TWIN_FOLD_COILS", name: "Twin Fold Coils", kind: "WARP", tier: 2, gain: 1.2 },
  { id: "FOLD_LATTICE", name: "Fold Lattice", kind: "WARP", tier: 3, gain: 1.35 },
  // Mining: the shots' damage to rocks.
  { id: "CUTTER_LENS", name: "Cutter Lens", kind: "MINING", tier: 1, gain: 1.15 },
  { id: "CORE_SPLITTER", name: "Core Splitter", kind: "MINING", tier: 2, gain: 1.3 },
  { id: "SEAM_BREAKER", name: "Seam Breaker", kind: "MINING", tier: 3, gain: 1.5 },
  // Loot (the SCOOP ladder): metres added to the range loose pieces are picked up from.
  { id: "CARGO_SCOOP_BOOMS", name: "Cargo Net Booms", kind: "SCOOP", tier: 1, amount: 25 },
  { id: "WIDE_SCOOP_ARRAY", name: "Wide Net Array", kind: "SCOOP", tier: 2, amount: 50 },
  // Cabin: the rooms a cabin holds, placed in the Interior editor.
  { id: "CABIN_EXTENSION", name: "Cabin Extension", kind: "CABIN", tier: 1, capacity: 3 },
  { id: "CABIN_WING", name: "Cabin Wing", kind: "CABIN", tier: 2, capacity: 5 },
  { id: "GRAND_CABIN", name: "Grand Cabin", kind: "CABIN", tier: 3, capacity: 7 },
  // Missiles: tier 1 learns Missile Volley; each tier after multiplies each missile's damage.
  { id: "MISSILE_RACK", name: "Missile Rack", kind: "MISSILES", tier: 1, gain: 1 },
  { id: "SEEKER_HEADS", name: "Seeker Heads", kind: "MISSILES", tier: 2, gain: 1.2 },
  { id: "SHAPED_CHARGES", name: "Shaped Charges", kind: "MISSILES", tier: 3, gain: 1.45 },
  { id: "HELLFIRE_CHARGES", name: "Hellfire Charges", kind: "MISSILES", tier: 4, gain: 1.75 },

  { id: "MODULE_BAY", name: "Module Bay", kind: "MODULE_1", tier: 1, gain: 1 },
  { id: "TUNED_MODULE_BAY", name: "Tuned Module Bay", kind: "MODULE_1", tier: 2, gain: 1.2 },
  { id: "BOOSTED_MODULE_BAY", name: "Boosted Module Bay", kind: "MODULE_1", tier: 3, gain: 1.45 },
  { id: "OVERDRIVE_MODULE_BAY", name: "Overdrive Module Bay", kind: "MODULE_1", tier: 4, gain: 1.75 },
  { id: "MODULE_RACK", name: "Module Rack", kind: "MODULE_2", tier: 1, gain: 1 },
  { id: "TUNED_MODULE_RACK", name: "Tuned Module Rack", kind: "MODULE_2", tier: 2, gain: 1.2 },
  { id: "BOOSTED_MODULE_RACK", name: "Boosted Module Rack", kind: "MODULE_2", tier: 3, gain: 1.45 },
  { id: "OVERDRIVE_MODULE_RACK", name: "Overdrive Module Rack", kind: "MODULE_2", tier: 4, gain: 1.75 },
  { id: "MODULE_ARRAY", name: "Module Array", kind: "MODULE_3", tier: 1, gain: 1 },
  { id: "TUNED_MODULE_ARRAY", name: "Tuned Module Array", kind: "MODULE_3", tier: 2, gain: 1.2 },
  { id: "BOOSTED_MODULE_ARRAY", name: "Boosted Module Array", kind: "MODULE_3", tier: 3, gain: 1.45 },
  { id: "OVERDRIVE_MODULE_ARRAY", name: "Overdrive Module Array", kind: "MODULE_3", tier: 4, gain: 1.75 },
];

/** The tiers a captain at `level` is expected to have learned: every tier whose blueprint is priced at or below it, finds included. */
export function expectedUpgrades(level: number): ShipUpgrade[] {
  return UPGRADES.filter(upgrade => (BLUEPRINTS.find(item => item.upgrade === upgrade.id)?.priceLevel ?? Infinity) <= level);
}

export default UPGRADES;
