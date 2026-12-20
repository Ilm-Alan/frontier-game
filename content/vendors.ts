import type { Vendor } from "../src/shared/content/types";

export const VENDORS: readonly Vendor[] = [
  {
    id: "QUARTERMASTER",
    name: "Faraday Stores",
    role: "SUPPLIES",
    stock: [
      "SHIELD_JOLT", "FOCUS_JOLT", "ENERGY_JOLT", "QUICKWIRE_TONIC", "LAMPLIGHTER_TONIC", "BULKHEAD_TONIC", "SLEDGE_TONIC",
      "SHIPS_BISCUIT", "FARADAY_BREAKFAST", "GANTRY_PIE", "TYCHO_PLUM", "DOCKSIDE_SMOKE", "BITTER_ORANGE",
      "SURVEY_SATCHEL", "CARGO_DUFFEL",
    ],
  },
  {
    id: "OUTFITTER",
    name: "Calloway Outfitters",
    role: "EQUIPMENT",
    // A short shelf: the rocket launchers (a weapon type no quest gives before the Moon) with their maker's plating to
    // save for, the one capacitor, and a first plating and reactor for new arrivals. The rest a captain wears here is
    // given or found.
    stock: [
      "BAYWARD_ROCKET_LAUNCHER", "BREAKWATER_ROCKET_LAUNCHER",
      "CAISSON_PLATING", "BREAKWATER_REACTOR", "FIELD_CAPACITOR", "ROCKETEER_PLATING",
    ],
  },
  // Ellis sells the small Wayfarers and builds small homes; Gantry stocks working Voyagers and Pioneers; Highport has the Survey Pioneer, the Pathfinders and the larger cabins.
  // Earth's shelves sell the upgrade tiers up to level 4, Highport's those up to level 8; every higher tier is a space find.
  {
    id: "FARADAY_SHIPWRIGHTS",
    name: "Ellis Shipwrights",
    role: "SHIPWRIGHT",
    stock: [
      "HULL_NIGHT_RUNNER_WAYFARER", "HULL_BRASS_TIDE_VOYAGER",
      "DECOR_CAT_BOX",
      "DECOR_MOCHI", "DECOR_MEATLOAF", "DECOR_EARTH_PAINTING", "DECOR_FAIRY_LIGHTS",
      "DECOR_RUNNER", "DECOR_BRASS_LAMP", "DECOR_POSTCARD_BOARD", "DECOR_CURTAINS",
      "BLUEPRINT_CRUISE_ENGINE", "BLUEPRINT_FOCUSED_GUN_COILS", "BLUEPRINT_SHIELD_CAPACITOR", "BLUEPRINT_MISSILE_RACK", "BLUEPRINT_MODULE_BAY",
      "ROOM_BLUEPRINT_LOUNGE", "ROOM_BLUEPRINT_QUARTERS", "ROOM_BLUEPRINT_WORKSHOP",
      "ROOM_BLUEPRINT_BEDROOM", "ROOM_BLUEPRINT_GALLEY", "ROOM_BLUEPRINT_LIVING",
      "BLUEPRINT_CABIN_EXTENSION", "ROOM_BLUEPRINT_COCKPIT", "MOOD_COOL",
    ],
  },
  {
    id: "ELLIS_SHIPWRIGHTS",
    name: "Ellis Shipwrights",
    role: "SHIPWRIGHT",
    // A first-home shelf and the small ships: the Wayfarers and one Voyager savings goal, not the whole fleet catalogue.
    stock: ["HULL_NIGHT_RUNNER_WAYFARER", "HULL_KINGFISHER", "HULL_RUST_BUCKET_WAYFARER", "HULL_BRASS_TIDE_VOYAGER", "DECOR_CAT_BOX", "DECOR_FRUIT_BOWL", "DECOR_WILDFLOWER_JAR",
      "ROOM_BLUEPRINT_LOUNGE", "ROOM_BLUEPRINT_QUARTERS", "ROOM_BLUEPRINT_BEDROOM", "ROOM_BLUEPRINT_LIVING",
      "BLUEPRINT_CABIN_EXTENSION", "ROOM_BLUEPRINT_COCKPIT", "MOOD_COOL"],
  },
  {
    id: "GANTRY_SHIPWRIGHTS",
    name: "Gantry Ship Services",
    role: "SHIPWRIGHT",
    stock: ["HULL_GLACIER_VOYAGER", "HULL_LAMPLIGHTER", "HULL_ORCHARD_PIONEER", "BLUEPRINT_CRUISE_ENGINE", "BLUEPRINT_BOOST_THRUSTERS",
      "BLUEPRINT_BRAKING_JETS", "BLUEPRINT_FOCUSED_GUN_COILS", "BLUEPRINT_QUICK_FEED_BREECH", "BLUEPRINT_SHIELD_CAPACITOR", "BLUEPRINT_PLATED_HULL",
      "BLUEPRINT_MISSILE_RACK", "BLUEPRINT_MODULE_BAY",
      "BLUEPRINT_FOLD_COIL", "BLUEPRINT_CUTTER_LENS", "BLUEPRINT_CARGO_SCOOP_BOOMS", "DECOR_LOGBOOKS", "DECOR_MODEL_RACER", "DECOR_VIEWSCREEN_FLEET", "ROOM_BLUEPRINT_WORKSHOP", "ROOM_BLUEPRINT_GALLEY", "ROOM_BLUEPRINT_ENGINEERING_BAY"],
  },
  {
    id: "HIGHPORT_SHIPWRIGHTS",
    name: "Highport Ship Services",
    role: "SHIPWRIGHT",
    stock: [
      "HULL_SURVEY_PIONEER", "HULL_ADMIRALTY_PATHFINDER", "HULL_BLACK_SWAN", "HULL_AURORA_PATHFINDER",
      "BLUEPRINT_HIGH_OUTPUT_ENGINE", "BLUEPRINT_HIGH_THRUST_JETS", "BLUEPRINT_HEAVY_BRAKING_JETS",
      "BLUEPRINT_OVERCHARGED_GUN_COILS", "BLUEPRINT_RAPID_BREECH", "BLUEPRINT_SHIELD_BANK", "BLUEPRINT_REINFORCED_PLATING",
      "BLUEPRINT_LONG_BARRELS", "BLUEPRINT_CORE_SPLITTER", "BLUEPRINT_SEEKER_HEADS", "BLUEPRINT_MODULE_RACK", "BLUEPRINT_TUNED_MODULE_BAY",
      "DECOR_BISCUIT", "DECOR_WAFFLES", "DECOR_RAG_RUG", "DECOR_KNIT_RUG",
      "DECOR_FERN", "DECOR_POTHOS", "DECOR_SUCCULENTS", "DECOR_PAPER_LANTERN",
      "DECOR_OPAL_TABLE_LAMP", "DECOR_HOLO_GLOBE", "DECOR_TROPHY_CUP", "DECOR_JUKEBOX",
      "DECOR_VIEWSCREEN_FRONTIER_HELM", "DECOR_VIEWSCREEN_FRONTIER_HELM_2",
      "ROOM_BLUEPRINT_CONSERVATORY", "ROOM_BLUEPRINT_MASTER_QUARTERS", "ROOM_BLUEPRINT_DINING", "ROOM_BLUEPRINT_SALOON", "ROOM_BLUEPRINT_GARDEN",
      "BLUEPRINT_CABIN_WING", "ROOM_BLUEPRINT_PANORAMIC_HELM", "ROOM_BLUEPRINT_OBSERVATION_BRIDGE", "ROOM_BLUEPRINT_COMMAND_BRIDGE",
      "ROOM_BLUEPRINT_WARDROOM", "ROOM_BLUEPRINT_CREW_CABIN", "MOOD_VIVID",
    ],
  },
  {
    id: "TYCHO_STORES",
    name: "Landing Stores",
    role: "SUPPLIES",
    // The Landing's one shelf: the jolts and tonics a captain fights on, the co-op's own plums and what the families
    // bake, a bigger bag for the walk across the floor and the pickers' own pack, two slots bigger than Faraday's. The
    // Moon's own Shield and Focus Jolts and Tonics stand in for Faraday's, which they outdo. The jar of plums is Osamu's,
    // sold only to a captain bringing him one.
    stock: [
      "MINT_JOLT", "PYLON_JOLT", "HARDROCK_JOLT", "ENERGY_JOLT", "COLD_START_TONIC", "BASALT_TONIC",
      "TYCHO_PLUM", "DOME_QUINCE", "SHIPS_BISCUIT", "GANTRY_PIE", "LONG_HOUSE_LOAF", "SURVEY_SATCHEL", "HARVEST_PACK", "TYCHO_PLUM_JAR",
    ],
  },
  {
    id: "TYCHO_SMELTER",
    name: "Brightline Smelter",
    role: "EQUIPMENT",
    // The claims camp's shelf is what its smelter casts: three parts for the miners' side of the floor, levels 7 and 8.
    stock: ["PIG_IRON_SERVOS", "SLAGCAST_PLATING", "SLAG_GLASS_OPTICS"],
  },
  {
    id: "TYCHO_PORT_SHELF",
    name: "The Keeper's Shelf",
    role: "SUPPLIES",
    // What the old port's keeper carries up from the Landing for himself and sells on: the jolts and tonics a captain
    // fights on, and something to eat, a long walk from any other shelf.
    stock: ["MINT_JOLT", "PYLON_JOLT", "HARDROCK_JOLT", "ENERGY_JOLT", "COLD_START_TONIC", "BASALT_TONIC", "SHIPS_BISCUIT", "GANTRY_PIE",
      "LONG_HOUSE_LOAF", "DOME_QUINCE"],
  },
  {
    id: "SUNDOWN_BAR",
    name: "The Long Bar",
    role: "SUPPLIES",
    // The house pour, and what comes out in crates to soak it up.
    stock: ["SUNDOWNER", "SHIPS_BISCUIT", "GANTRY_PIE", "BITTER_ORANGE"],
  },
  {
    id: "SUNDOWN_KEEPSAKES",
    name: "Sundown Keepsakes",
    role: "SHIPWRIGHT",
    // Henrietta's desk in the high room: the house's own pieces for a cabin.
    stock: ["DECOR_HALF_SUN_NEON", "DECOR_CARD_TABLE", "DECOR_DECK_LOUNGER"],
  },
];

export default VENDORS;
