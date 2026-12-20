import type { Item } from "../../src/shared/content/types";

/** The dev weapons: pistols whose bars are the combat vocabulary's examples (abilities.ts). Equipped from the dev combat sandbox. */
export const DEV_ITEMS: readonly Item[] = [
  {
    id: "DEV_CONTROL_PISTOL", name: "Dev Control Pistol", icon: "item.ferrylight-pistol", kind: "WEAPON", type: "PISTOL", level: 1, kitPower: 8, rarity: "COMMON",
    abilities: ["FIRE", "DEV_SLOW_SHOT", "DEV_ROOT_SHOT", "DEV_STUN_SHOT", "DEV_SILENCE_SHOT", "DEV_KNOCKBACK_SHOT", "DEV_PULL_SHOT",
      "DEV_NOVA", "DEV_CONE_BLAST", "DEV_BEAM", "DEV_ARTILLERY", "DEV_GROUND_LINE"],
    stats: {},
  },
  {
    id: "DEV_SUPPORT_PISTOL", name: "Dev Support Pistol", icon: "item.ferrylight-pistol", kind: "WEAPON", type: "PISTOL", level: 1, kitPower: 8, rarity: "COMMON",
    abilities: ["FIRE", "DEV_MEND", "DEV_BARRIER", "DEV_RALLY", "DEV_AEGIS", "DEV_TAUNT", "DEV_HEAVY_SHOT", "DEV_QUIET_SHOT"],
    stats: {},
  },
  {
    id: "DEV_CASTING_PISTOL", name: "Dev Casting Pistol", icon: "item.ferrylight-pistol", kind: "WEAPON", type: "PISTOL", level: 1, kitPower: 8, rarity: "COMMON",
    abilities: ["FIRE", "DEV_INTERRUPT_SHOT", "DEV_CHARGED_SHOT", "DEV_CHANNEL"],
    stats: {},
  },
];

export default DEV_ITEMS;
