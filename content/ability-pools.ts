import type { AbilityPool } from "../src/shared/content/types";

/**
 * The abilities each weapon type may carry. A weapon's own ability list stays hand-written; a pool only says what it
 * may draw from. An ability belongs to one weapon type, so it sits in one pool.
 */
export const ABILITY_POOLS: readonly AbilityPool[] = [
  { id: "FISTS", weaponType: "FISTS", abilities: ["PUNCH"] },
  {
    id: "PISTOL_SIGNATURE", weaponType: "PISTOL",
    abilities: ["FIRE", "CHARGED_SHOT", "DISRUPTOR_ROUND", "EXPLOSIVE_SHOT", "INCENDIARY_ROUNDS", "REDLINE", "PATCH_SHOT"],
  },
  {
    id: "SMG_SIGNATURE", weaponType: "SMG",
    abilities: ["PULSE_ROUNDS", "POWER_BURST", "DISCHARGE", "OVERCLOCK", "RAKING_FIRE", "FIREFLY_BURST", "BLINDING_BURST", "MENDING_BURST"],
  },
  {
    id: "LAUNCHER_SIGNATURE", weaponType: "ROCKET_LAUNCHER",
    abilities: ["EXPLOSIVE_ROCKET", "CRYO_ROCKET", "HEAVY_WARHEAD", "CRYO_BURST", "PHASE_SHIFT", "STASIS", "ISOLATION_FIELD", "UPKEEP", "HOT_LAUNCH", "OVERDRIVE"],
  },
  {
    id: "LIGHTNING_SIGNATURE", weaponType: "LIGHTNING_GUN",
    abilities: ["ARC_BOLT", "ARC_RECHARGE", "CHAIN_ARC", "LIVE_WIRE", "THUNDERBOLT", "THUNDERCLAP", "ARC_SIPHON", "LIGHTNING_ROD", "STATIC_BURST",
      "GALVANIZE", "TRICKLE", "ARC_RELAY", "INSULATE", "CELL_DUMP", "GROUND_OUT", "JUMP_START", "POWER_SHARE", "FORTIFY"],
  },
];

export default ABILITY_POOLS;
