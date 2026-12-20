// Symbol centres in the 1000×600 regional overview. Null keeps a symbol at its geographic anchor.
// Displaced symbols retain a permanent leader; pan, zoom and discovery never alter this composition. No symbol covers
// another place's anchor dot at the size a course or quest draws it, no leader runs over such a dot or through another
// place's symbol, and no two leaders cross. Places with a transporter stand as close to their true position as their
// neighbours' dots allow: you fly to them most. An orbital structure's centre is its record's (`chart`, content/systems/sol.ts).
export const CHART_PLACEMENTS: Readonly<Record<string, Readonly<Record<string, readonly [number, number] | null>>>> = {
  EARTH: {
    EARTH: null,
    // The stations hang low over Earth, close over each other: Ellis's, Faraday's and Gantry's places stand a symbol's width
    // off their dots, each cluster fanning clear of its neighbours and of Earth's disc and badge.
    ELLIS_SPLIT_BOOSTER: [440, 160],
    ELLIS_GREENHOUSE: [369, 118],
    // The Loop's symbol stands low on its side, clear of the Silent Telescope's dot above it.
    "race:FARADAY_LOOP": [302, 172],
    // Gantry's places fan round the Works; Kestrel's mounts and hull keep separate outward-facing symbols.
    GANTRY_ROCKS: [383, 333],
    GANTRY_SPOIL_STACKS: [345, 339],
    GANTRY_SPILLED_HOPPER: [333, 372],
    "race:GANTRY_NEEDLE": [366, 386],
    KESTREL_WRECK: [545, 217],
    KESTREL_ENGINE_SOCKETS: [554, 178],
    OUTER_SATELLITE_SNARE: null,
    // The marker's symbol stands north-west of its dot, clear of Faraday's; the telescope's west of its own, clear of the Loop's.
    OUTER_MARKER: [288, 92],
    KESTREL_TELESCOPE: [256, 150],
    // Off its dot to the south-east: where it lies, its symbol would cover the Faraday Loop's dot.
    SLAG_DRIFT: [352, 200],
    HAULERS_SPILL: null,
    THE_SCRAPLINE: null,
    LUNAR_TUG: null,
    SPENT_STAGES: null,
    FROST_VERGE: [401, 53],
  },
  // The Moon's own overview: Highport and its tender hang over Tycho, one symbol's width apart; the rest stand where they lie.
  LUNA: {
    LUNA: null,
    OUTER_GIANTS_BERTH: null,
    TRANSFER_LIFEBOATS: null,
    TRANSFER_WATER_CANISTER: null,
    TRANQUILITY_BEACON: null,
    LAGRANGE_DRIFT: null,
    TYCHO_BELT: null,
    RIM_WRECKAGE: null,
    LUNAR_LIGHTER: null,
    HIGHPORT_TENDER: [363, 146],
    LUNAR_STASH: null,
    BREAKWATER_ICE: null,
    THE_RIME: null,
  },
  // Deimos's places lie close round the Freeport, south-west of Mars's disc: each symbol stands a symbol's width off its
  // dot, fanned outward, the Freeport's own just north of its dot (its record's, content/systems/sol.ts).
  MARS: {
    MARS: null,
    OCHRE_VEIL: [415, 500],
    THE_BREAKERS: [560, 487],
    SCATTERED_FREIGHT: [420, 565],
    THE_SCREE: [455, 390],
    PHOBOS_SHOAL: null,
  },
  VENUS: { VENUS: null },
  // Sundown hangs so low that it and its barge stand at the sun's very edge: each symbol a symbol's width off its dot, fanned clear of the disc.
  SUN: { SUN: null, SUN_DIPPER: [772, 268] },
  CERES: {
    CERES: null,
    CERES_REACH: null,
    // The Slalom's beacon waits at the head of its chain, far out in the Reach: its own symbol where it lies.
    "race:CERES_SLALOM": null,
    HALCYON_WRECK: null,
  },
};
