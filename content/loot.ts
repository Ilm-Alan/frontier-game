import type { EnemyRank, LootPick, LootRoll, LootTable } from "../src/shared/content/types";
import { RANKS } from "../src/shared/ranks";

// Every kill and chest drops at least one thing. Finds (parts, weapons and mods) and supplies (consumables) come from
// the level pools (src/shared/loot-pools.ts) at the kill's or the chest's level; nothing a shelf sells ever drops but
// consumables. Gear sells for little (it is for wearing), so salvage is the pay: scrap on most kills, a curio the rare
// find worth several. Chests give what is used, kills what pays. A kind's two scraps are priced so its whole kill lands
// on the income curve (`bun run sim economy`, its Ground lines): finds pay more of a kill as levels rise, so the Moon's
// scrap stays at 3 and 4 credits from level 5 to 9.

/** A find from the level pools: a part or weapon twice as often as a mod. */
const FIND: readonly LootPick[] = [{ pool: "GEAR", weight: 2 }, { pool: "MOD", weight: 1 }];
/**
 * An ordinary ground kill's worth: one guaranteed pick, mostly its own scrap and sometimes a find instead, then a chance
 * of a second scrap and a rarer one of a curio.
 */
const ORDINARY = { scrap: 87, gear: 9, mod: 4, second: 20, curio: 2 } as const;
const kill = (scrap: readonly [string, string]): LootRoll[] => [
  { percent: 100, picks: [...scrap.map(item => ({ item, weight: ORDINARY.scrap / 2 })), { pool: "GEAR", weight: ORDINARY.gear }, { pool: "MOD", weight: ORDINARY.mod }] },
  { percent: ORDINARY.second, picks: scrap.map(item => ({ item })) },
  { percent: ORDINARY.curio, picks: [{ table: "CURIOS" }] },
];
/** `rolls` `times` over: a rank's pay in ordinary kills (RANKS `pay`). */
const times = (rolls: readonly LootRoll[], n: number): LootRoll[] => Array.from({ length: n }, () => rolls).flat();
/**
 * The bonus roll a Prime or a boss gives each looter beside its pay (RANKS `bonus`): a sure find at the kill's level. A
 * bonus roll always leads its table, so the economy sim can set it aside from the pay.
 */
const BONUS: LootRoll = { percent: 100, picks: FIND };
/**
 * A ground enemy of `rank`: its bonus roll (a sure `keepsake` where it has one, else a find), its pay in ordinary kills
 * of its own scrap, and a Prime's trophy where it has one.
 */
const ground = (id: string, rank: EnemyRank, scrap: readonly [string, string], trophy?: string, keepsake?: string): LootTable => ({
  id,
  rolls: [
    ...RANKS[rank].bonus ? [keepsake ? { percent: 100, picks: [{ item: keepsake }] } : BONUS] : [],
    ...times(kill(scrap), RANKS[rank].pay), ...trophy ? [{ percent: 100, picks: [{ item: trophy }] }] : [],
  ],
});
/**
 * A space boss: its bonus roll, a sure keepsake no shelf sells or quest gives, then its pay (RANKS.BOSS `pay`) in its
 * kind's ordinary kill `rolls`.
 */
const spaceBoss = (id: string, keepsake: string, rolls: readonly LootRoll[]): LootTable => ({
  id, rolls: [{ percent: 100, picks: [{ item: keepsake }] }, ...times(rolls, RANKS.BOSS.pay)],
});
/** Every treasure chest, at its own level: a find every time and two or three supplies. */
const TREASURE: LootTable = {
  id: "TREASURE",
  rolls: [
    { percent: 100, picks: FIND },
    { percent: 100, picks: [{ pool: "SUPPLY" }] },
    { percent: 100, picks: [{ pool: "SUPPLY" }] },
    { percent: 50, picks: [{ pool: "SUPPLY" }] },
  ],
};

export const LOOT_TABLES: readonly LootTable[] = [
  ground("MAINTENANCE_DRONE", "NORMAL", ["FUSE_CLIP", "BRAKE_SHOE"]),
  ground("IRRIGATION_SPRAYER", "NORMAL", ["SPRAY_NOZZLE", "PUMP_WINDING"]),
  ground("INDUSTRIAL_CUTTER", "NORMAL", ["CUTTER_CONTACTS", "BLADE_SEGMENT"]),
  ground("WELDING_DRONE", "NORMAL", ["WELD_TIP", "ARC_CELL"]),
  ground("DOCK_LOADER", "NORMAL", ["CARGO_SEAL", "FORK_BUSHING"]),
  ground("HEAVY_LOADER", "NORMAL", ["HYDRAULIC_RAM", "LOAD_CLAMP"]),
  ground("MAGPIE", "PRIME", ["FUSE_CLIP", "BRAKE_SHOE"]),
  ground("SHEARS", "PRIME", ["SHEAR_DRIVE", "TEMPERED_JAW"], "SHEARS_CAB_PLATE"),
  ground("OLD_HOIST", "PRIME", ["HOIST_HOOK", "WINCH_MOTOR"], "OLD_HOIST_NAMEPLATE"),
  ground("CABLE_SCRAPPER", "NORMAL", ["CHEWED_CABLE", "SCRAPPER_CELL"]),
  ground("STRAY_SCRAPPER", "NORMAL", ["SCRAPPER_CELL", "FUSE_CLIP"]),
  ground("ORE_MULE", "NORMAL", ["MULE_BUSHING", "DUST_FILTER"]),
  ground("RATTLECAN", "PRIME", ["CHEWED_CABLE", "SCRAPPER_CELL"], "RATTLECAN_HOARD"),
  ground("FERAL_HARVESTER", "NORMAL", ["REAPER_TOOTH", "CHAFF_SCREEN"]),
  ground("THRESHING_JACK", "PRIME", ["REAPER_TOOTH", "CHAFF_SCREEN"], "JACKS_SHEAR"),
  ground("DUSTBACK", "PRIME", ["MULE_BUSHING", "DUST_FILTER"], undefined, "DUSTBACK_CAPACITOR"),
  ground("ROCK_BORER", "NORMAL", ["CARBIDE_BUTTON", "FEED_SCREW"]),
  ground("CLAIM_GUARD", "NORMAL", ["LAMP_REFLECTOR", "PROD_TIP"]),
  ground("ORE_HAULER", "NORMAL", ["LOAD_STRAP", "DUST_FILTER"]),
  ground("LEADFOOT", "PRIME", ["LOAD_STRAP", "DUST_FILTER"], "LEADFOOTS_BELL"),
  ground("TRAIL_PICKER", "NORMAL", ["PICKER_HOOK", "CABLE_SHEAVE"]),
  ground("SHADOW_BRUISER", "NORMAL", ["YARD_CHIT", "TAG_WIRE"]),
  ground("SHADOW_TAGGER", "NORMAL", ["TAG_WIRE", "YARD_CHIT"]),
  ground("THE_FENCE", "PRIME", ["YARD_CHIT", "TAG_WIRE"], "CAVITS_SEAL"),
  ground("MILLSTONE", "BOSS", ["CARBIDE_BUTTON", "FEED_SCREW"], "MILLSTONE_TOOTH"),
  ground("LONGARM", "PRIME", ["PICKER_HOOK", "CABLE_SHEAVE"]),
  ground("LANTERN", "PRIME", ["LAMP_REFLECTOR", "PROD_TIP"]),
  ground("PORT_HOUSEKEEPER", "NORMAL", ["BROOM_BLOCK", "BERTH_TAG"]),
  ground("HARBOUR_WARDEN", "NORMAL", ["WARDEN_PLATE", "BERTH_TAG"]),
  ground("SHADOW_LOADER", "NORMAL", ["YARD_CHIT", "TAG_WIRE"]),
  ground("SHADOW_LOOKOUT", "NORMAL", ["TAG_WIRE", "YARD_CHIT"]),
  ground("LOADMASTER", "PRIME", ["YARD_CHIT", "TAG_WIRE"], "LOADMASTERS_MANIFEST"),
  ground("TUB_RUNNER", "NORMAL", ["TUB_WHEEL", "RAIL_SPIKE"]),
  ground("TUNNEL_BORER", "NORMAL", ["WORN_FLUTE", "CARBIDE_BUTTON"]),
  ground("SHIFT_BOSS", "PRIME", ["WORN_FLUTE", "CARBIDE_BUTTON"], "SHIFT_WHISTLE"),
  ground("MAST_SENTRY", "NORMAL", ["LAMP_REFLECTOR", "PROD_TIP"]),
  {
    id: "CURIOS",
    rolls: [{ percent: 100, picks: [{ item: "CLOCKWORK_MUSIC_BOX" }, { item: "HAND_INKED_STAR_CHART" }, { item: "GOLDEN_PHONOGRAPH_DISC" }] }],
  },
  TREASURE,
  // Ordinary space kills are paid as ground kills are: a kill's sale-value haul + independent blueprint EV is
  // incomePerHour(level) / INCOME.killsPerHour (`bun run sim economy`, ±25%). Every kill drops its kind's own cheap piece
  // (about half the haul); one multiplier scales the rest of a shared table's rolls, and its enemies' blueprintChance
  // with it. A boss's table is its sure keepsake (its bonus roll) and its ordinary kill's rolls to its pay.
  {
    id: "SPACE_DRONE",
    // Rolls ×0.221.
    rolls: [
      { percent: 100, picks: [{ item: "DRONE_ANTENNA", min: 1, max: 2 }] },
      { percent: 10.51, picks: [
        { item: "SCRAP_PLATE", min: 1, max: 2 },
        { item: "BURNT_CAPACITOR", min: 1, max: 2 },
      ] },
      { percent: 3.68, picks: [{ item: "DRONE_CORE" }] },
      { percent: 0.52, picks: [{ item: "DECOR_HERB_BOX" }] },
    ],
  },
  // Its keepsake, the bonus roll, is the Dim lighting scheme, found nowhere else.
  spaceBoss("SPACE_COLOSSUS", "MOOD_DIM", [
    // A drone's rolls ×0.356 at the Colossus's level.
    { percent: 100, picks: [{ item: "DRONE_ANTENNA", min: 1, max: 2 }] },
    { percent: 16.95, picks: [{ item: "SCRAP_PLATE", min: 1, max: 2 }, { item: "BURNT_CAPACITOR", min: 1, max: 2 }] },
    { percent: 5.93, picks: [{ item: "DRONE_CORE" }] },
    { percent: 0.84, picks: [{ item: "DECOR_HERB_BOX" }] },
  ]),
  {
    id: "SPACE_PIRATE",
    // Cutter rolls ×0.275.
    rolls: [
      { percent: 100, picks: [{ item: "SPENT_BOLT_CELL" }] },
      { percent: 10.62, picks: [{ item: "SCRAP_PLATE", min: 2, max: 3 }, { item: "GUN_COIL", min: 1, max: 2 }] },
      { percent: 5.3, picks: [{ item: "BURNT_CAPACITOR", min: 1, max: 2 }] },
      { percent: 0.64, picks: [{ item: "SMUGGLERS_CHARTS" }] },
      { percent: 0.86, picks: [{ item: "DECOR_HERB_BOX" }] },
    ],
  },
  {
    id: "SPACE_SCAVENGER",
    // A pirate's salvage at a scout's level: its bolt cell is most of the haul, so the rest rolls ×0.338.
    rolls: [
      { percent: 100, picks: [{ item: "SPENT_BOLT_CELL" }] },
      { percent: 13.09, picks: [{ item: "SCRAP_PLATE", min: 1, max: 2 }, { item: "GUN_COIL", min: 1, max: 1 }] },
      { percent: 6.54, picks: [{ item: "BURNT_CAPACITOR", min: 1, max: 2 }] },
      { percent: 0.81, picks: [{ item: "DECOR_HERB_BOX" }] },
    ],
  },
  {
    // Both Shadow hulls share rolls ×0.207.
    id: "SPACE_SHADOW_PIRATE",
    rolls: [
      { percent: 100, picks: [{ item: "SPENT_BOLT_CELL", min: 1, max: 2 }] },
      { percent: 5.81, picks: [{ item: "SCRAP_PLATE", min: 4, max: 6 }, { item: "GUN_COIL", min: 3, max: 4 }] },
      { percent: 2.91, picks: [{ item: "BURNT_CAPACITOR", min: 3, max: 3 }] },
      { percent: 0.36, picks: [{ item: "SMUGGLERS_CHARTS", min: 2, max: 3 }] },
      { percent: 0.58, picks: [{ item: "DECOR_HERB_BOX" }] },
    ],
  },
  // Its keepsake, the bonus roll, is a star chart.
  spaceBoss("SPACE_MARAUDER", "DECOR_STAR_CHART", [
    // The Shadow hulls' rolls ×0.235 at the Marauder's level.
    { percent: 100, picks: [{ item: "SPENT_BOLT_CELL", min: 1, max: 2 }] },
    { percent: 6.6, picks: [{ item: "SCRAP_PLATE", min: 4, max: 6 }, { item: "GUN_COIL", min: 3, max: 4 }] },
    { percent: 3.3, picks: [{ item: "BURNT_CAPACITOR", min: 3, max: 3 }] },
    { percent: 0.41, picks: [{ item: "SMUGGLERS_CHARTS", min: 2, max: 3 }] },
    { percent: 0.66, picks: [{ item: "DECOR_HERB_BOX" }] },
  ]),
  {
    // Brightline work-drone rolls ×0.167.
    id: "SPACE_BRIGHTLINE_DRONE",
    rolls: [
      { percent: 100, picks: [{ item: "CLAIM_TAG", min: 2, max: 2 }] },
      { percent: 8.4, picks: [{ item: "SCRAP_PLATE", min: 2, max: 3 }, { item: "BURNT_CAPACITOR", min: 2, max: 3 }] },
      { percent: 5.07, picks: [{ item: "DRONE_CORE" }] },
    ],
  },
  {
    // Brightline cutter rolls ×0.168.
    id: "SPACE_BRIGHTLINE",
    rolls: [
      { percent: 100, picks: [{ item: "CLAIM_TAG", min: 2, max: 2 }] },
      { percent: 8.56, picks: [{ item: "SCRAP_PLATE", min: 3, max: 5 }] },
      { percent: 4.28, picks: [{ item: "BURNT_CAPACITOR", min: 2, max: 3 }] },
      { percent: 0.85, picks: [{ item: "DRONE_CORE" }] },
    ],
  },
  {
    // Level-5 yard survey drones over Tycho.
    id: "SPACE_YARD_DRONE",
    rolls: [
      { percent: 100, picks: [{ item: "DRONE_ANTENNA", min: 1, max: 2 }] },
      { percent: 14.85, picks: [{ item: "SCRAP_PLATE", min: 1, max: 2 }, { item: "BURNT_CAPACITOR", min: 1, max: 2 }] },
      { percent: 4.4, picks: [{ item: "DRONE_CORE" }] },
      { percent: 0.59, picks: [{ item: "DECOR_HERB_BOX" }] },
    ],
  },
  {
    // Level-6 Red Shadow claim skiffs over Tycho.
    id: "SPACE_CLAIM_SKIFF",
    rolls: [
      { percent: 100, picks: [{ item: "SPENT_BOLT_CELL" }] },
      { percent: 14.54, picks: [{ item: "SCRAP_PLATE", min: 2, max: 3 }, { item: "GUN_COIL", min: 1, max: 2 }] },
      { percent: 7.22, picks: [{ item: "BURNT_CAPACITOR", min: 1, max: 2 }] },
      { percent: 0.8, picks: [{ item: "DECOR_HERB_BOX" }] },
    ],
  },
  {
    // Level-7 Brightline survey drones working Tycho Belt.
    id: "SPACE_TYCHO_BRIGHTLINE",
    rolls: [
      { percent: 100, picks: [{ item: "CLAIM_TAG", min: 1, max: 2 }] },
      { percent: 13.93, picks: [{ item: "SCRAP_PLATE", min: 2, max: 3 }, { item: "BURNT_CAPACITOR", min: 1, max: 2 }] },
      { percent: 5.47, picks: [{ item: "DRONE_CORE" }] },
    ],
  },
  {
    // Level-8 Shadow corsairs along the outer lunar rim.
    id: "SPACE_LUNAR_CORSAIR",
    rolls: [
      { percent: 100, picks: [{ item: "SPENT_BOLT_CELL", min: 1, max: 2 }] },
      { percent: 9.49, picks: [{ item: "SCRAP_PLATE", min: 2, max: 3 }, { item: "GUN_COIL", min: 1, max: 2 }] },
      { percent: 4.75, picks: [{ item: "BURNT_CAPACITOR", min: 1, max: 2 }] },
      { percent: 0.74, picks: [{ item: "SMUGGLERS_CHARTS" }] },
      { percent: 0.63, picks: [{ item: "DECOR_HERB_BOX" }] },
    ],
  },
];

export default LOOT_TABLES;
