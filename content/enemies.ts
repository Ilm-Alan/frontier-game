import type { Enemy } from "../src/shared/content/types";
import type { SuitColours } from "../src/shared/suit";

// Red Shadow's suits: oxblood and soot, the muscle's red in the body, the taggers' in the helmet, the fence's trimmed in brass.
const SHADOW = { red: "#7A2222", soot: "#262223", black: "#191718", rust: "#B8412E", brass: "#C08A2E", bone: "#D8CDB8" } as const;
const shadowSuit = (body: string, helmet: string, trim: string, lights: string): SuitColours => ({
  helmet, helmetAccent: trim, crest: trim, visor: "#120A0A", body, bodyAccent: SHADOW.black, pack: SHADOW.soot, shoulders: trim,
  legs: SHADOW.soot, legsAccent: body, knees: trim, gloves: SHADOW.black, boots: SHADOW.black, lights,
});

export const ENEMIES: readonly Enemy[] = [
  {
    id: "MAINTENANCE_DRONE", name: "Maintenance Drone", rig: "CART", faction: "STATION",
    levels: [1, 2], rank: "NORMAL", disposition: "NEUTRAL",
    stats: [
      { level: 1, shields: 48, xp: 56, damage: { attack: 27, auto: 6 } },
      { level: 2, shields: 56, xp: 65, damage: { attack: 30, auto: 6 } },
    ],
    attacks: [
      { verb: "LUNGE", shape: { kind: "LINE", length: 3.2, width: 1.2 }, interruptible: false },
    ],
    auto: { verb: "JAB", kind: "SWIPE" },
    sounds: { idleRate: 1.2 },
    loot: "MAINTENANCE_DRONE",
  },
  {
    id: "MAGPIE", name: "Magpie", rig: "CART", faction: "STATION",
    levels: [2, 2], rank: "PRIME", disposition: "NEUTRAL", family: "MAINTENANCE_DRONE",
    // The first Prime fight stays approachable: twice an ordinary drone's Shields at the ordinary pace of damage, and its
    // larger lunge and point-blank burst alternate, each with a clear tell. The burst can be broken: the first kick a
    // captain with a Disruptor meets.
    stats: [{ level: 2, shields: 112, xp: 130, damage: { attack: 32, auto: 8 } }],
    attacks: [
      { verb: "LUNGE", shape: { kind: "LINE", length: 4, width: 1.4 }, interruptible: false },
      { verb: "BURST", shape: { kind: "CIRCLE", radius: 3 }, interruptible: true },
    ],
    auto: { verb: "JAB", kind: "SWIPE" },
    sounds: { idleRate: 1.2 },
    loot: "MAGPIE",
  },
  {
    id: "IRRIGATION_SPRAYER", name: "Irrigation Sprayer", rig: "HOVER", faction: "STATION",
    levels: [2, 3], rank: "NORMAL", disposition: "NEUTRAL",
    // Light irrigation shells that trade close work for ranged pressure.
    stats: [
      { level: 2, shields: 53, xp: 65, damage: { attack: 30, auto: 5 } },
      { level: 3, shields: 64, xp: 75, damage: { attack: 33, auto: 5 } },
    ],
    attacks: [
      { verb: "FLOOD", shape: { kind: "LINE", length: 12, width: 2.4 }, interruptible: true },
      { verb: "SPRAY", shape: { kind: "LINE", length: 12, width: 1.6 }, interruptible: false },
    ],
    auto: { verb: "SQUIRT", kind: "BOLT", reach: 20 },
    sounds: { idleRate: 0.95 },
    loot: "IRRIGATION_SPRAYER",
  },
  {
    id: "INDUSTRIAL_CUTTER", name: "Industrial Cutter", rig: "HEAVY", faction: "STATION",
    levels: [3, 3], rank: "NORMAL", disposition: "NEUTRAL",
    // Armoured workshop cutters whose blades visibly spool up.
    stats: [
      { level: 3, shields: 67, xp: 75, damage: { attack: 34, auto: 7 } },
    ],
    attacks: [
      { verb: "CUTTER_WHIRL", shape: { kind: "CONE", radius: 4.5, arcDegrees: 120 }, interruptible: true, dash: 3.5 },
      { verb: "SWEEP", shape: { kind: "CONE", radius: 4, arcDegrees: 90 }, interruptible: false, dash: 3.5 },
    ],
    auto: { verb: "SNIP", kind: "SWIPE" },
    sounds: { idleRate: 0.85 },
    loot: "INDUSTRIAL_CUTTER",
  },
  {
    id: "SHEARS", name: "Shears", rig: "HEAVY", faction: "STATION",
    levels: [3, 3], rank: "PRIME", disposition: "NEUTRAL", family: "INDUSTRIAL_CUTTER",
    // A Prime duel around twice an ordinary cutter's Shields and reward.
    stats: [{ level: 3, shields: 134, xp: 150, damage: { attack: 36, auto: 8 } }],
    attacks: [
      { verb: "CUTTER_LUNGE", shape: { kind: "LINE", length: 3.5, width: 1.6 }, interruptible: true, dash: 3.5 },
      { verb: "SWEEP", shape: { kind: "CONE", radius: 5, arcDegrees: 120 }, interruptible: false, dash: 3.5 },
    ],
    auto: { verb: "SNIP", kind: "SWIPE" },
    sounds: { idleRate: 0.85 },
    loot: "SHEARS",
  },
  {
    id: "WELDING_DRONE", name: "Welding Drone", rig: "HOVER", faction: "STATION",
    levels: [3, 4], rank: "NORMAL", disposition: "HOSTILE",
    // One small, fast welding drone: an ordinary fight.
    stats: [
      { level: 3, shields: 64, xp: 75, damage: { attack: 33, auto: 5 } },
      { level: 4, shields: 76, xp: 86, damage: { attack: 38, auto: 6 } },
    ],
    attacks: [
      { verb: "SPARK", shape: { kind: "CIRCLE", radius: 2.2 }, interruptible: false },
    ],
    auto: { verb: "SPATTER", kind: "SPRAY", reach: 5 },
    sounds: { idleRate: 1.35, defeat: "welder_defeat" },
    loot: "WELDING_DRONE",
  },
  {
    id: "DOCK_LOADER", name: "Dock Loader", rig: "WALKER", faction: "STATION",
    levels: [2, 3], rank: "NORMAL", disposition: "NEUTRAL", front: 2.1,
    // Gantry's own freight walker on a sturdy chassis. It shoves and slams like the Heavy Loader but never charges,
    // which the heavy-lift ring's loaders add later.
    stats: [
      { level: 2, shields: 59, xp: 65, damage: { attack: 29, auto: 7 } },
      { level: 3, shields: 70, xp: 75, damage: { attack: 33, auto: 8 } },
    ],
    attacks: [
      { verb: "SLAM", shape: { kind: "CONE", radius: 3.6, arcDegrees: 110 }, interruptible: false },
    ],
    auto: { verb: "SHOVE", kind: "SWIPE" },
    sounds: { idleRate: 0.85, defeat: "loader_defeat" },
    loot: "DOCK_LOADER",
  },
  {
    id: "HEAVY_LOADER", name: "Heavy Loader", rig: "WALKER", faction: "STATION",
    levels: [4, 4], rank: "NORMAL", disposition: "NEUTRAL", front: 2.3,
    // A loaded freight chassis, slow to charge and slow to recover. Its charge can be broken before it runs.
    stats: [{ level: 4, shields: 84, xp: 86, damage: { attack: 37, auto: 8 } }],
    attacks: [
      // It charges 7.7 m and its plate, 2.3 m ahead of it (`front`), reaches the end of the 10 m line.
      { verb: "CHARGE", shape: { kind: "LINE", length: 2.3, width: 2.4 }, interruptible: true, dash: 7.7 },
      { verb: "SLAM", shape: { kind: "CONE", radius: 4.5, arcDegrees: 110 }, interruptible: false },
    ],
    auto: { verb: "SHOVE", kind: "SWIPE" },
    sounds: { idleRate: 0.7, defeat: "loader_defeat" },
    loot: "HEAVY_LOADER",
  },
  {
    id: "OLD_HOIST", name: "Old Hoist", rig: "CRANE", faction: "STATION",
    // The solo finale's boss walks the Heart's ring and attacks on sight.
    // Its own cadence, not reinforcements, carries the Prime's damage budget.
    levels: [4, 4], rank: "PRIME", disposition: "HOSTILE", aggressive: true,
    aggroRange: 10,
    stats: [{ level: 4, shields: 168, xp: 172, damage: { attack: 39, auto: 8 } }],
    attacks: [
      { verb: "MAGNETIC_HOOK", shape: { kind: "LINE", length: 8, width: 2 }, interruptible: true },
      { verb: "HOOK", shape: { kind: "CONE", radius: 6.5, arcDegrees: 150 }, interruptible: false },
      { verb: "QUAKE", shape: { kind: "CIRCLE", radius: 5 }, interruptible: false },
    ],
    auto: { verb: "SWING", kind: "SWIPE" },
    sounds: { idleRate: 0.55, defeat: "hoist_defeat" },
    loot: "OLD_HOIST",
  },
  // Tycho, the Landing (Act 1): the strays of the shelf and the south slopes, levels 5–6. Two kinds of scrapper: the
  // cable drones up on the shelf's trenches, and the scavengers on the floor below, stripping the pump station.
  {
    id: "CABLE_SCRAPPER", name: "Cable Scrapper", rig: "CART", faction: "SCRAPPERS",
    levels: [5, 5], rank: "NORMAL", disposition: "HOSTILE", aggressive: true, family: "MAINTENANCE_DRONE",
    // A cable drone gone feral in the trenches either side of the Landing's shelf, its reel still on its back: it goes
    // for anyone who comes near.
    stats: [{ level: 5, shields: 92, xp: 98, damage: { attack: 41, auto: 7 } }],
    attacks: [
      { verb: "LUNGE", shape: { kind: "LINE", length: 3.4, width: 1.2 }, interruptible: false },
    ],
    auto: { verb: "JAB", kind: "SWIPE" },
    sounds: { idleRate: 1.3 },
    loot: "CABLE_SCRAPPER",
  },
  {
    id: "STRAY_SCRAPPER", name: "Stray Scrapper", rig: "CART", faction: "SCRAPPERS",
    levels: [5, 6], rank: "NORMAL", disposition: "HOSTILE", aggressive: true, family: "MAINTENANCE_DRONE",
    // A scavenger gone feral on the floor: its reel long gone for a sack of what it strips off pipes and wrecks. It
    // goes for anyone who comes near.
    stats: [
      { level: 5, shields: 92, xp: 98, damage: { attack: 41, auto: 7 } },
      { level: 6, shields: 110, xp: 113, damage: { attack: 47, auto: 8 } },
    ],
    attacks: [
      { verb: "LUNGE", shape: { kind: "LINE", length: 3.4, width: 1.2 }, interruptible: false },
    ],
    auto: { verb: "JAB", kind: "SWIPE" },
    sounds: { idleRate: 1.3 },
    loot: "STRAY_SCRAPPER",
  },
  {
    id: "ORE_MULE", name: "Ore Mule", rig: "WALKER", faction: "MULES",
    levels: [5, 6], rank: "NORMAL", disposition: "NEUTRAL", front: 2.2,
    // A freight walker grazing the floor in its herd: it minds its own business until struck. It shoves and slams; it
    // never charges.
    stats: [
      { level: 5, shields: 97, xp: 98, damage: { attack: 41, auto: 9 } },
      { level: 6, shields: 116, xp: 113, damage: { attack: 46, auto: 10 } },
    ],
    attacks: [
      { verb: "SLAM", shape: { kind: "CONE", radius: 4, arcDegrees: 110 }, interruptible: false },
    ],
    auto: { verb: "SHOVE", kind: "SWIPE" },
    sounds: { idleRate: 0.75, defeat: "loader_defeat" },
    loot: "ORE_MULE",
  },
  {
    id: "DUSTBACK", name: "Dustback", rig: "WALKER", model: "ORE_MULE", faction: "MULES",
    levels: [7, 7], rank: "PRIME", disposition: "NEUTRAL", front: 2.2,

    stats: [{ level: 7, shields: 265, xp: 258, damage: { attack: 52, auto: 10 } }],
    attacks: [
      { verb: "SLAM", shape: { kind: "CONE", radius: 4, arcDegrees: 110 }, interruptible: false },
    ],
    auto: { verb: "SHOVE", kind: "SWIPE" },
    sounds: { idleRate: 0.6, defeat: "loader_defeat" },
    loot: "DUSTBACK",
  },
  {
    id: "RATTLECAN", name: "Rattlecan", rig: "CART", faction: "SCRAPPERS",
    levels: [6, 6], rank: "PRIME", disposition: "HOSTILE", aggressive: true, family: "STRAY_SCRAPPER",
    // The strays' ringleader under the Landing's bluff, nesting on the pump station's valves: Magpie's lunge and burst,
    // grown up. The burst can be broken.
    stats: [{ level: 6, shields: 220, xp: 226, damage: { attack: 50, auto: 10 } }],
    attacks: [
      { verb: "LUNGE", shape: { kind: "LINE", length: 4.4, width: 1.5 }, interruptible: false },
      { verb: "BURST", shape: { kind: "CIRCLE", radius: 3.5 }, interruptible: true },
    ],
    auto: { verb: "JAB", kind: "SWIPE" },
    sounds: { idleRate: 1.1 },
    loot: "RATTLECAN",
  },
  // Tycho, the farm (Act 1's east leg): the co-op's harvesters still running the dead rows, levels 6–7.
  {
    id: "FERAL_HARVESTER", name: "Feral Harvester", rig: "HEAVY", faction: "HARVESTERS",
    levels: [6, 7], rank: "NORMAL", disposition: "HOSTILE", aggressive: true, family: "INDUSTRIAL_CUTTER",
    // A workshop cutter made into a reaper: an ordinary fight that hits harder than a scrapper, its blade spooling up
    // before the whirl, which can be broken.
    stats: [
      { level: 6, shields: 110, xp: 113, damage: { attack: 47, auto: 8 } },
      { level: 7, shields: 126, xp: 129, damage: { attack: 52, auto: 9 } },
    ],
    attacks: [
      { verb: "CUTTER_WHIRL", shape: { kind: "CONE", radius: 4.5, arcDegrees: 120 }, interruptible: true, dash: 3.5 },
      { verb: "SWEEP", shape: { kind: "CONE", radius: 4, arcDegrees: 90 }, interruptible: false, dash: 3.5 },
    ],
    auto: { verb: "SNIP", kind: "SWIPE" },
    sounds: { idleRate: 0.8 },
    loot: "FERAL_HARVESTER",
  },
  {
    id: "THRESHING_JACK", name: "Threshing Jack", rig: "HEAVY", faction: "HARVESTERS",
    levels: [7, 7], rank: "PRIME", disposition: "HOSTILE", aggressive: true, family: "INDUSTRIAL_CUTTER",
    // The farm's shearing machine at the lava tube's far end, a saw on each arm: the Shears' lunge and sweep at a
    // harvester's weight and half again its size. The lunge can be broken; the sweep is stepped out of.
    stats: [{ level: 7, shields: 252, xp: 258, damage: { attack: 55, auto: 11 } }],
    attacks: [
      { verb: "CUTTER_LUNGE", shape: { kind: "LINE", length: 4.5, width: 1.8 }, interruptible: true, dash: 3.5 },
      { verb: "SWEEP", shape: { kind: "CONE", radius: 5.5, arcDegrees: 120 }, interruptible: false, dash: 3.5 },
    ],
    auto: { verb: "SNIP", kind: "SWIPE" },
    sounds: { idleRate: 0.7 },
    loot: "THRESHING_JACK",
  },
  // Tycho, the Dark (Act 2's first leg): Brightline's own machines, turned with the rest, levels 6–8.
  {
    id: "ROCK_BORER", name: "Rock Borer", rig: "HEAVY", faction: "BRIGHTLINE",
    levels: [6, 7], rank: "NORMAL", disposition: "HOSTILE", aggressive: true,
    // Brightline's dig machine, still boring at the terraces: it runs its bit up and drives straight in, a line to step
    // off or a wind-up to break.
    stats: [
      { level: 6, shields: 110, xp: 113, damage: { attack: 47, auto: 8 } },
      { level: 7, shields: 126, xp: 129, damage: { attack: 51, auto: 9 } },
    ],
    attacks: [{ verb: "CUTTER_LUNGE", shape: { kind: "LINE", length: 4, width: 1.6 }, interruptible: true, dash: 3.5 }],
    auto: { verb: "SNIP", kind: "SWIPE" },
    sounds: { idleRate: 0.75 },
    loot: "ROCK_BORER",
  },
  {
    id: "CLAIM_GUARD", name: "Claim Guard", rig: "HOVER", faction: "BRIGHTLINE",
    levels: [7, 8], rank: "NORMAL", disposition: "HOSTILE", aggressive: true,
    // Brightline's watch drone on the old claim line, the first thing on Tycho that fights from range: it holds off and
    // throws arcs from its lamp, then lashes a line of current to step off or break.
    stats: [
      { level: 7, shields: 120, xp: 129, damage: { attack: 52, auto: 7 } },
      { level: 8, shields: 143, xp: 147, damage: { attack: 58, auto: 7 } },
    ],
    attacks: [{ verb: "LASH", shape: { kind: "LINE", length: 14, width: 1.6 }, interruptible: true }],
    auto: { verb: "ZAP", kind: "BOLT", reach: 15 },
    sounds: { idleRate: 1.15, defeat: "welder_defeat" },
    loot: "CLAIM_GUARD",
  },
  // Tycho, the haul trail (Act 2's second leg): the company's haulers still walking it, and the old yard's cranes that
  // hunt along it, levels 7–8.
  {
    id: "ORE_HAULER", name: "Ore Hauler", rig: "WALKER", faction: "BRIGHTLINE",
    levels: [7, 8], rank: "NORMAL", disposition: "NEUTRAL", front: 2.5,
    // A company freight walker carrying tagged sacks up the trail and coming back for more. It minds its load until
    // struck, then fights as a loader does: its charge can be broken, its slam is stepped out of.
    stats: [
      { level: 7, shields: 132, xp: 129, damage: { attack: 51, auto: 10 } },
      { level: 8, shields: 159, xp: 147, damage: { attack: 57, auto: 11 } },
    ],
    attacks: [
      { verb: "CHARGE", shape: { kind: "LINE", length: 2.5, width: 2.6 }, interruptible: true, dash: 7.5 },
      { verb: "SLAM", shape: { kind: "CONE", radius: 4.5, arcDegrees: 110 }, interruptible: false },
    ],
    auto: { verb: "SHOVE", kind: "SWIPE" },
    sounds: { idleRate: 0.65, defeat: "loader_defeat" },
    loot: "ORE_HAULER",
  },
  {
    id: "LEADFOOT", name: "Leadfoot", rig: "WALKER", faction: "BRIGHTLINE",
    levels: [8, 8], rank: "PRIME", disposition: "NEUTRAL", front: 3, family: "ORE_HAULER",
    // The hauler at the head of the line, a quarter again a hauler's size, the way bell the others followed on its
    // shoulder: a Prime, two haulers' Shields at a hauler's pace of damage, on longer ground.
    stats: [{ level: 8, shields: 317, xp: 294, damage: { attack: 59, auto: 11 } }],
    attacks: [
      { verb: "CHARGE", shape: { kind: "LINE", length: 3, width: 3 }, interruptible: true, dash: 9 },
      { verb: "SLAM", shape: { kind: "CONE", radius: 5.5, arcDegrees: 120 }, interruptible: false },
    ],
    auto: { verb: "SHOVE", kind: "SWIPE" },
    sounds: { idleRate: 0.55, defeat: "loader_defeat" },
    loot: "LEADFOOT",
  },
  {
    id: "TRAIL_PICKER", name: "Trail Picker", rig: "CRANE", faction: "SHIPYARD",
    levels: [7, 8], rank: "NORMAL", disposition: "HOSTILE", aggressive: true,
    // One of the old yard's cranes, hunting alone beside the trail for a hauler's sack. It throws its hook down a long
    // line, which can be broken, and sweeps it round, which is stepped out of.
    stats: [
      { level: 7, shields: 132, xp: 129, damage: { attack: 51, auto: 10 } },
      { level: 8, shields: 159, xp: 147, damage: { attack: 57, auto: 11 } },
    ],
    attacks: [
      { verb: "MAGNETIC_HOOK", shape: { kind: "LINE", length: 8, width: 2 }, interruptible: true },
      { verb: "HOOK", shape: { kind: "CONE", radius: 5.5, arcDegrees: 130 }, interruptible: false },
    ],
    auto: { verb: "SWING", kind: "SWIPE" },
    sounds: { idleRate: 0.6, defeat: "hoist_defeat" },
    loot: "TRAIL_PICKER",
  },
  // Red Shadow's crew at the fence's yard in the boulder field (Act 2): people, the first a captain fights on the ground.
  // They wear the suit every person wears and fight with a captain's own weapons, lighter on their feet than a machine
  // and with a light body's Shields.
  {
    id: "SHADOW_BRUISER", name: "Shadow Bruiser", rig: "PERSON", faction: "RED_SHADOW",
    person: { loadout: { colours: shadowSuit(SHADOW.red, SHADOW.soot, SHADOW.rust, "#FF5A3C"), held: [] }, weapon: "FISTS", gestures: { RUSH: "PUNCH", BRAWL: "PUNCH" } },
    levels: [6, 8], rank: "NORMAL", disposition: "HOSTILE", aggressive: true,
    // The yard's muscle, bare-handed. It rushes down a short line into a blow, which can be broken or stepped aside from.
    stats: [
      { level: 6, shields: 105, xp: 113, damage: { attack: 47, auto: 6 } },
      { level: 7, shields: 120, xp: 129, damage: { attack: 52, auto: 7 } },
      { level: 8, shields: 143, xp: 147, damage: { attack: 58, auto: 7 } },
    ],
    attacks: [{ verb: "RUSH", shape: { kind: "LINE", length: 3, width: 1.8 }, interruptible: true, dash: 6 }],
    auto: { verb: "BRAWL", kind: "SWIPE" },
    sounds: { defeat: "land_dust", impact: "shield_impact" },
    loot: "SHADOW_BRUISER",
  },
  {
    id: "SHADOW_TAGGER", name: "Shadow Tagger", rig: "PERSON", faction: "RED_SHADOW",
    person: { loadout: { colours: shadowSuit(SHADOW.soot, SHADOW.red, SHADOW.bone, "#FF5A3C"), held: [] }, weapon: "PISTOL", gestures: { AIMED_SHOT: "CHARGED_SHOT", GUNSHOT: "FIRE" } },
    levels: [6, 8], rank: "NORMAL", disposition: "HOSTILE", aggressive: true,
    // The ones who tag the sacks, with a pistol each. A tagger shoots from range and steadies a heavier shot down a long
    // line, which can be broken or stepped out of.
    stats: [
      { level: 6, shields: 105, xp: 113, damage: { attack: 47, auto: 7 } },
      { level: 7, shields: 120, xp: 129, damage: { attack: 52, auto: 7 } },
      { level: 8, shields: 143, xp: 147, damage: { attack: 59, auto: 8 } },
    ],
    attacks: [{ verb: "AIMED_SHOT", shape: { kind: "LINE", length: 18, width: 1.4 }, interruptible: true, castSeconds: 1.5 }],
    auto: { verb: "GUNSHOT", kind: "BOLT", reach: 15 },
    sounds: { defeat: "land_dust", impact: "shield_impact" },
    loot: "SHADOW_TAGGER",
  },
  // The same crew at the old port's pad (Act 3), loading what the machines carry in: levels 8–9.
  {
    id: "SHADOW_LOADER", name: "Shadow Loader", rig: "PERSON", faction: "RED_SHADOW",
    person: { loadout: { colours: shadowSuit(SHADOW.rust, SHADOW.soot, SHADOW.red, "#FF5A3C"), held: [] }, weapon: "FISTS", gestures: { RUSH: "PUNCH", BRAWL: "PUNCH" } },
    levels: [8, 9], rank: "NORMAL", disposition: "HOSTILE", aggressive: true,
    // The hands who shift the sacks onto the pad, bare-handed. A loader rushes down a short line into a blow, which
    // can be broken or stepped aside from.
    stats: [
      { level: 8, shields: 143, xp: 147, damage: { attack: 58, auto: 7 } },
      { level: 9, shields: 171, xp: 168, damage: { attack: 66, auto: 8 } },
    ],
    attacks: [{ verb: "RUSH", shape: { kind: "LINE", length: 3, width: 1.8 }, interruptible: true, dash: 6 }],
    auto: { verb: "BRAWL", kind: "SWIPE" },
    sounds: { defeat: "land_dust", impact: "shield_impact" },
    loot: "SHADOW_LOADER",
  },
  {
    id: "SHADOW_LOOKOUT", name: "Shadow Lookout", rig: "PERSON", faction: "RED_SHADOW",
    person: { loadout: { colours: shadowSuit(SHADOW.black, SHADOW.bone, SHADOW.red, "#FF5A3C"), held: [] }, weapon: "PISTOL", gestures: { AIMED_SHOT: "CHARGED_SHOT", GUNSHOT: "FIRE" } },
    levels: [8, 9], rank: "NORMAL", disposition: "HOSTILE", aggressive: true,
    // The ones who watch the apron while the rest load, with a pistol each. A lookout shoots from range and steadies a
    // heavier shot down a long line, which can be broken or stepped out of.
    stats: [
      { level: 8, shields: 143, xp: 147, damage: { attack: 59, auto: 8 } },
      { level: 9, shields: 171, xp: 168, damage: { attack: 66, auto: 8 } },
    ],
    attacks: [{ verb: "AIMED_SHOT", shape: { kind: "LINE", length: 18, width: 1.4 }, interruptible: true, castSeconds: 1.5 }],
    auto: { verb: "GUNSHOT", kind: "BOLT", reach: 15 },
    sounds: { defeat: "land_dust", impact: "shield_impact" },
    loot: "SHADOW_LOOKOUT",
  },
  // Red Shadow's loading crew at the port's pad answers to its loadmaster: a Prime with a launcher. He lobs a rocket
  // onto a captain's ground, which is stepped out of, and steadies a warhead down a long line, which can be broken.
  {
    id: "LOADMASTER", name: "Kamil Kubrak", rig: "PERSON", faction: "RED_SHADOW",
    person: { loadout: { colours: shadowSuit(SHADOW.rust, SHADOW.black, SHADOW.brass, "#FFB444"), held: [] }, weapon: "ROCKET_LAUNCHER",
      gestures: { ROCKET: "EXPLOSIVE_ROCKET", WARHEAD: "HEAVY_WARHEAD", SHELL: "EXPLOSIVE_ROCKET" } },
    levels: [9, 9], rank: "PRIME", disposition: "HOSTILE", aggressive: true,
    stats: [{ level: 9, shields: 342, xp: 336, damage: { attack: 77, auto: 11 } }],
    attacks: [
      { verb: "ROCKET", shape: { kind: "CIRCLE", radius: 4 }, placed: 22, interruptible: false, castSeconds: 2 },
      { verb: "WARHEAD", shape: { kind: "LINE", length: 20, width: 2.2 }, interruptible: true, castSeconds: 2 },
    ],
    auto: { verb: "SHELL", kind: "BOLT", reach: 20 },
    sounds: { defeat: "land_dust", impact: "shield_impact" },
    loot: "LOADMASTER",
  },
  {
    id: "THE_FENCE", name: "Cavit Yaman", rig: "PERSON", faction: "RED_SHADOW",
    person: { loadout: { colours: shadowSuit(SHADOW.black, SHADOW.red, SHADOW.brass, "#FFB444"), held: [] }, weapon: "SMG",
      gestures: { RAKE: "RAKING_FIRE", POWER_SHOT: "POWER_BURST", PLASMA: "PULSE_ROUNDS" } },
    levels: [8, 8], rank: "PRIME", disposition: "HOSTILE", aggressive: true,
    // The yard's boss, the fence who tags the crater's stolen loads for the smelter: a Prime with a plasma gun. He rakes
    // a cone, which is stepped out of, and charges one heavy shot down a line, which can be broken.
    stats: [{ level: 8, shields: 287, xp: 294, damage: { attack: 66, auto: 10 } }],
    attacks: [
      { verb: "RAKE", shape: { kind: "CONE", radius: 8, arcDegrees: 70 }, interruptible: false },
      { verb: "POWER_SHOT", shape: { kind: "LINE", length: 16, width: 1.6 }, interruptible: true, castSeconds: 1.5 },
    ],
    auto: { verb: "PLASMA", kind: "BOLT", reach: 15 },
    sounds: { defeat: "land_dust", impact: "shield_impact" },
    loot: "THE_FENCE",
  },
  // Millstone, Tycho's world boss: Brightline's one great bulldozer, walking a loop round the mountain across the
  // roads and the haul trail (content/zones/tycho.ts TYCHO_MILLSTONE), as the Devilsaur walks Un'Goro. A Boss: six
  // ordinary kills' Shields at three times an ordinary enemy's damage, so a lone captain keeps off its road and a
  // party fights it by where each stands, with no tank. Every attack is ground to be out of: the blade swung across a
  // wide cone, a charge down a long line, and a turn on its tracks that clears all round it. Below half it charges
  // and turns only.
  {
    id: "MILLSTONE", name: "Millstone", rig: "HEAVY", faction: "BRIGHTLINE",
    levels: [8, 8], rank: "BOSS", disposition: "HOSTILE", aggressive: true, aggroRange: 28,
    stats: [{ level: 8, shields: 906, xp: 882, damage: { attack: 210, auto: 29 } }],
    attacks: [
      { verb: "SLAM", shape: { kind: "CONE", radius: 14, arcDegrees: 120 }, interruptible: false, castSeconds: 2 },
      { verb: "CHARGE", shape: { kind: "LINE", length: 8, width: 8 }, interruptible: false, dash: 14, castSeconds: 2 },
      { verb: "QUAKE", shape: { kind: "CIRCLE", radius: 12 }, interruptible: false, castSeconds: 2.5 },
    ],
    phases: [{
      below: 0.5,
      attacks: [
        { verb: "CHARGE", shape: { kind: "LINE", length: 8, width: 8 }, interruptible: false, dash: 14, castSeconds: 2 },
        { verb: "QUAKE", shape: { kind: "CIRCLE", radius: 12 }, interruptible: false, castSeconds: 2.5 },
      ],
    }],
    auto: { verb: "SHOVE", kind: "SWIPE" },
    sounds: { idleRate: 0.45, defeat: "loader_defeat" },
    loot: "MILLSTONE",
  },
  // Tycho, the old port (Act 3): the shipyard's ghost town, kept by its own machines, levels 7–9.
  {
    id: "PORT_HOUSEKEEPER", name: "Port Housekeeper", rig: "CART", faction: "SHIPYARD",
    levels: [7, 9], rank: "NORMAL", disposition: "HOSTILE", aggressive: true,
    // One of the old yard's housekeeping machines, still sweeping the quarters. It takes a captain for something to
    // clear off the street: a lunge down a short line, which is stepped aside from.
    stats: [
      { level: 7, shields: 126, xp: 129, damage: { attack: 51, auto: 9 } },
      { level: 8, shields: 151, xp: 147, damage: { attack: 58, auto: 9 } },
      { level: 9, shields: 180, xp: 168, damage: { attack: 65, auto: 10 } },
    ],
    attacks: [{ verb: "LUNGE", shape: { kind: "LINE", length: 3.6, width: 1.3 }, interruptible: false }],
    auto: { verb: "JAB", kind: "SWIPE" },
    sounds: { idleRate: 1.1 },
    loot: "PORT_HOUSEKEEPER",
  },
  {
    id: "HARBOUR_WARDEN", name: "Harbour Warden", rig: "WALKER", faction: "SHIPYARD",
    levels: [8, 9], rank: "NORMAL", disposition: "HOSTILE", aggressive: true, front: 2.8,
    // The yard's own heavy walker, set to hold the harbour office and still holding it. It fights as a loader does:
    // its charge can be broken, its slam is stepped out of.
    stats: [
      { level: 8, shields: 159, xp: 147, damage: { attack: 57, auto: 11 } },
      { level: 9, shields: 189, xp: 168, damage: { attack: 65, auto: 12 } },
    ],
    attacks: [
      { verb: "CHARGE", shape: { kind: "LINE", length: 2.8, width: 2.8 }, interruptible: true, dash: 8 },
      { verb: "SLAM", shape: { kind: "CONE", radius: 5, arcDegrees: 110 }, interruptible: false },
    ],
    auto: { verb: "SHOVE", kind: "SWIPE" },
    sounds: { idleRate: 0.55, defeat: "loader_defeat" },
    loot: "HARBOUR_WARDEN",
  },
  // Tycho, the old mine (Act 3): the yard's regolith mine behind the port, still worked, levels 8–9.
  {
    id: "TUB_RUNNER", name: "Tub Runner", rig: "CART", faction: "SHIPYARD",
    levels: [8, 9], rank: "NORMAL", disposition: "HOSTILE", aggressive: true,
    // The mine's own cart drone, still running ore down the gallery. It rams whoever stands on its rails: a lunge down
    // a short line, which is stepped aside from.
    stats: [
      { level: 8, shields: 151, xp: 147, damage: { attack: 58, auto: 9 } },
      { level: 9, shields: 180, xp: 168, damage: { attack: 65, auto: 10 } },
    ],
    attacks: [{ verb: "LUNGE", shape: { kind: "LINE", length: 3.8, width: 1.3 }, interruptible: false }],
    auto: { verb: "JAB", kind: "SWIPE" },
    sounds: { idleRate: 1.2 },
    loot: "TUB_RUNNER",
  },
  {
    id: "TUNNEL_BORER", name: "Tunnel Borer", rig: "HEAVY", faction: "SHIPYARD",
    levels: [8, 9], rank: "NORMAL", disposition: "HOSTILE", aggressive: true,
    // The yard's own borer, a generation older than Brightline's, still cutting in the stopes. It runs its bit up and
    // drives straight in, a line to step off or break.
    stats: [
      { level: 8, shields: 151, xp: 147, damage: { attack: 58, auto: 9 } },
      { level: 9, shields: 180, xp: 168, damage: { attack: 65, auto: 10 } },
    ],
    attacks: [{ verb: "CUTTER_LUNGE", shape: { kind: "LINE", length: 4, width: 1.6 }, interruptible: true, dash: 3.5 }],
    auto: { verb: "SNIP", kind: "SWIPE" },
    sounds: { idleRate: 0.7 },
    loot: "TUNNEL_BORER",
  },
  {
    id: "SHIFT_BOSS", name: "Shift Boss", rig: "HEAVY", faction: "SHIPYARD",
    levels: [9, 9], rank: "PRIME", disposition: "HOSTILE", aggressive: true,
    // The machine that runs the mine, in the hall at its far end: a Prime. It drives its bit down a long line, which
    // can be broken, and turns it all round itself, which is stepped out of.
    stats: [{ level: 9, shields: 360, xp: 336, damage: { attack: 70, auto: 13 } }],
    attacks: [
      { verb: "CUTTER_LUNGE", shape: { kind: "LINE", length: 6, width: 2.2 }, interruptible: true, dash: 4.5 },
      { verb: "CUTTER_WHIRL", shape: { kind: "CIRCLE", radius: 5.5 }, interruptible: false },
    ],
    auto: { verb: "SNIP", kind: "SWIPE" },
    sounds: { idleRate: 0.5 },
    loot: "SHIFT_BOSS",
  },
  // Tycho, the peak (Act 3): the relay mast's own watch drones on every crest and path up to it, levels 8–9.
  {
    id: "MAST_SENTRY", name: "Sentry Drone", rig: "HOVER", faction: "SHIPYARD",
    levels: [8, 9], rank: "NORMAL", disposition: "HOSTILE", aggressive: true,
    // It hangs over a crest and shoots down the line of it: an arc at range, and a lash of current straight down a
    // line, which can be broken or stepped off, where there is ground to step onto.
    stats: [
      { level: 8, shields: 143, xp: 147, damage: { attack: 58, auto: 7 } },
      { level: 9, shields: 171, xp: 168, damage: { attack: 66, auto: 8 } },
    ],
    attacks: [{ verb: "LASH", shape: { kind: "LINE", length: 14, width: 1.6 }, interruptible: true }],
    auto: { verb: "ZAP", kind: "BOLT", reach: 15 },
    sounds: { idleRate: 1.1, defeat: "welder_defeat" },
    loot: "MAST_SENTRY",
  },
  // The surveyor's two bounties (Act 2, optional): named machines that left their work for a place of their own.
  {
    id: "LONGARM", name: "Longarm", rig: "CRANE", faction: "SHIPYARD",
    levels: [7, 7], rank: "PRIME", disposition: "HOSTILE", aggressive: true, family: "TRAIL_PICKER",
    // The picker that hunts the boulder field's south end alone: a Prime, a third again a picker's size, its hook
    // thrown down a longer line and swept wider.
    stats: [{ level: 7, shields: 265, xp: 258, damage: { attack: 52, auto: 10 } }],
    attacks: [
      { verb: "MAGNETIC_HOOK", shape: { kind: "LINE", length: 11, width: 2.4 }, interruptible: true },
      { verb: "HOOK", shape: { kind: "CONE", radius: 7, arcDegrees: 140 }, interruptible: false },
    ],
    auto: { verb: "SWING", kind: "SWIPE" },
    sounds: { idleRate: 0.5, defeat: "hoist_defeat" },
    loot: "LONGARM",
  },
  {
    id: "LANTERN", name: "Lantern", rig: "HOVER", faction: "BRIGHTLINE",
    levels: [8, 8], rank: "PRIME", disposition: "HOSTILE", aggressive: true, family: "CLAIM_GUARD",
    // The guard that left the claim line for the Sentinels' ridge and shoots down at the haul trail: a Prime, a third
    // again a guard's size, that sees and reaches farther.
    stats: [{ level: 8, shields: 287, xp: 294, damage: { attack: 65, auto: 10 } }],
    attacks: [{ verb: "LASH", shape: { kind: "LINE", length: 18, width: 2 }, interruptible: true }],
    auto: { verb: "ZAP", kind: "BOLT", reach: 20 },
    aggroRange: 26,
    sounds: { idleRate: 0.9, defeat: "welder_defeat" },
    loot: "LANTERN",
  },
];

export default ENEMIES;
