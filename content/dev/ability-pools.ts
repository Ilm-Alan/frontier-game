import type { AbilityPool } from "../../src/shared/content/types";

/** The dev abilities (abilities.ts) and the weapon type that may carry them. */
export const DEV_ABILITY_POOLS: readonly AbilityPool[] = [
  {
    id: "DEV_KIT", weaponType: "PISTOL",
    abilities: ["DEV_SLOW_SHOT", "DEV_ROOT_SHOT", "DEV_STUN_SHOT", "DEV_SILENCE_SHOT", "DEV_KNOCKBACK_SHOT", "DEV_PULL_SHOT",
      "DEV_NOVA", "DEV_CONE_BLAST", "DEV_BEAM", "DEV_ARTILLERY", "DEV_GROUND_LINE"],
  },
  {
    id: "DEV_SUPPORT_KIT", weaponType: "PISTOL",
    abilities: ["DEV_MEND", "DEV_BARRIER", "DEV_RALLY", "DEV_AEGIS", "DEV_TAUNT", "DEV_HEAVY_SHOT", "DEV_QUIET_SHOT"],
  },
  {
    id: "DEV_CASTING_KIT", weaponType: "PISTOL",
    abilities: ["DEV_INTERRUPT_SHOT", "DEV_CHARGED_SHOT", "DEV_CHANNEL"],
  },
];

export default DEV_ABILITY_POOLS;
