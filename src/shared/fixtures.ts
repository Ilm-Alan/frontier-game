// The lamp catalogue: every light-casting emitter of a ground zone names one of these kinds, a
// real lamp type with its colour, its beam and its output in lumens. A builder chooses kinds, counts and positions
// (build/core/paint.ts `lamp`); nothing scales a kind's light for one room. A zone's palette (content:
// presentation.light.palette) names the kinds its rooms may use.
// Imported by content validation, so it imports nothing of the content-derived modules (look.ts loads content).

/**
 * The light bands a room or link may be held to (their targets: look.ts LIGHT_BANDS), brightest first. A zone allows
 * some and defaults to one (content: presentation.light); a band other than its default shows its cause in the room.
 */
export const LIGHT_BAND_NAMES = ["NORMAL", "DIM", "DARK"] as const;
export type LightBand = (typeof LIGHT_BAND_NAMES)[number];

/**
 * Scene light (the engine's emitter power, build/core/lights.ts; src/engine/lamp-record.ts) a lumen casts, per unit of
 * its colour: one constant for every kind, so a kind's figure is the only place its brightness lives.
 */
export const LUMEN = 5.4e-4;

/**
 * The lamps' colours (sRGB), each also the colour of the light it casts: bounce compounds it, so a saturated face would
 * turn every pool it lit, and the walls round it, its colour. A glow that lights nothing (a beacon, a strip) takes one
 * of these too.
 */
export const LAMP_COLORS = {
  /** Warm white, about 3500 K: a room's accents (its pools, pendants, picture lights, sconces, troughs, lanterns, door heads), a cabin's. */
  warm: "#FFE2C0",
  /** Cool white, about 6500 K with a hint of teal: work lamps where the focal light is warm. */
  cool: "#D2E6EC",
  /**
   * Sky: a daylight panel's pale blue, the cast of Earthshine. A room's ambient light (its laylights): blue enough that
   * cream walls in it turn a cool grey, so the warm lamps' pools read as warm beside them, and no bluer (a deeper
   * blue reads as night).
   */
  sky: "#D0E0FF",
  /** Amber deco glass, about 2200 K: the strips let into pilasters, sills, rails and machinery. */
  amber: "#C8925A",
  /** An opal diffuser's cream, about 3500 K. */
  opal: "#E4CFAB",
  /** Signal ochre (the ochre ramp's light end): beacons, a weld's hot seam, a reactor core seen through its cage. */
  signal: "#F0C66A",
  // ---- open space / exteriors ----
  /** Halogen warm, about 3000 K: a station's deck and landing lamps. */
  halogen: "#FFC88A",
  /** A welding arc's blue-white. */
  arc: "#D6E6FF",
  /** A grow-lamp bank's lime-white. */
  grow: "#F5FF8F",
  // ---- the creation menu: a white-balanced studio so a picked suit colour shows true ----
  /** Studio white, about 5600 K, nearly neutral: the portrait's key and fill, and the transporter pad's tubes. */
  studio: "#F4FAFF",
  // ---- cabins: the reactor core's plasma, seen through its cage ----
  /** Cyan plasma: a fleet reactor's core. */
  cyan: "#3CDCFF",
  /** Mint plasma: a frontier reactor's core. */
  mint: "#4CFFD8",
} as const;

/**
 * The emission model: a lit face is its colour, a hue, at a display level: the face's radiance
 * as the eye sees it before the tone curve, linear, at any exposure. No venue's exposure scales it, so one paint reads
 * alike at the helm, in a cabin and in a room. A colour never says how bright it is: a glow has its own level
 * (`GLOW_LEVELS`, `LAMP_GLOW_LEVELS`), a lamp's face its kind's own `face`, a suit lamp
 * the wearer's colour at `SUIT_LAMP_LEVEL`. A view's own glow (engine `instance.glow`: a weapon's shimmer, a mined
 * rock's light) is in the same terms, set where the view sets it.
 */

/**
 * The colours of glows that light nothing, each a hue (its brightest channel full) whose brightness is its level in
 * `GLOW_LEVELS`: with LAMP_COLORS, every glow a ground zone's rooms may show.
 */
export const GLOW_COLORS = {
  /** Technology glow: cyan screens, gauges and readouts. */
  readout: "#7DF4FF",
  /** The reactor's heat between cooling fins and under the cradle's ring. */
  heat: "#FF996B",
  /** The reactor's heat further out, dimmer. */
  heatDim: "#FF8454",
  /** A lantern's warm glass round its mantle. */
  lanternGlass: "#FFD17D",
  /** A planter ring's faint warm inlay. */
  ringInlay: "#FFD199",
  /** A dock's dim olive dial. */
  dial: "#D6FFAC",
  /** A dock's dim teal screen. */
  screen: "#7FF0FF",
  /** A berth field's deep teal. */
  field: "#5AD8FF",
  // ---- open space / exteriors: what hulls, stations, buoys and landmarks glow at the helm (a venue's glows keep what they showed; levels below) ----
  /** A lit room's window seen from outside, warm. */
  windowWarm: "#FFB570",
  /** A lit room's window, cool white. */
  windowCool: "#D7FAFF",
  /** A dim lit room's window. */
  windowDim: "#FFB880",
  /** A lit room's window seen from a station's own windows, ochre. */
  windowOchre: "#FFCA61",
  /** A bay's lit glazing, cool white: the brightest, then the mid, the sheen and the dimmest bays. */
  bay: "#CCF2FF",
  bayMid: "#C3EDFF",
  baySheen: "#C2ECFF",
  bayDim: "#C9EEFF",
  /** A greenhouse's grow lamps, lime-white. */
  growLamp: "#D9FFA3",
  /** A radiator's heat. */
  radiatorHeat: "#FF8A4C",
  /** A warning beacon's lens on a mast or keel: terracotta-orange. */
  beaconLens: "#FF9C6E",
  /** A station's or hull's warm running lamp. */
  runningWarm: "#FFE4A9",
  /** A lamp's lens seen but not casting: a station's, from inside its own windows. */
  lampLens: "#FFC88A",
  /** A work flood's lens seen but not casting (the housing's face; its bulb is the lamp). */
  workLens: "#FFF1D6",
  /** A ship's engine bell, orange; the heart ships', hotter. */
  exhaust: "#FF962D",
  exhaustHot: "#FFA74D",
  /** A ship's navigation lights, port red and starboard green. */
  navPort: "#FF4031",
  navStarboard: "#3BFF81",
  /** A place beacon's running light and its lamp. */
  beaconRunning: "#FFB059",
  beaconLamp: "#FFC46A",
  /** A cargo can's cyan readout. */
  cargoReadout: "#7EF4FF",
  /** A foundry's molten iron and its glow in the furnace and the pour. */
  molten: "#FF5A0D",
  moltenDim: "#FF5D18",
  furnaceWindow: "#FF7028",
  pour: "#FF760F",
  /** A depot's sun-lamp panel, pale gold. */
  sunPanel: "#FFDE9D",
  /** A depot's red and amber signal lamps. */
  signalRed: "#FF4D33",
  signalAmber: "#FFA43B",
  /** A string light's green bulb. */
  signalGreen: "#8EFF9E",
  /** A hostile machine's eye, visor, engine and torch. */
  enemyEye: "#FF2410",
  enemyVisor: "#FF3A1C",
  enemyEngine: "#FF8A3C",
  enemyTorch: "#FFE2B0",
  /** A landmark's warm running lamps (a drone's eye, a cradle's, an approach lamp). */
  landmarkRunning: "#FFDFA8",
  /** A telescope's one service lamp. */
  serviceLamp: "#FFD48A",
  /** A canister landmark's modest work lamp. */
  workLamp: "#FFE6A7",
  /** A greenhouse tug's window onto its lit greenhouse. */
  tugWindow: "#F5FF8F",
  /** A rangefinder's lens, and a navigation lens of cyan, and ice's glints. */
  rangefinderLens: "#FFECC4",
  navLensCyan: "#A2F7FF",
  iceGlint: "#E7F9FF",
  /** A wreck's amber marker and its running lamps. */
  wreckMarker: "#FFD371",
  wreckLamp: "#FFC07A",
  // ---- open space / motion: the lamps and sprays of a station's moving life, drawn as light points (shared/station-motion.ts) ----
  /** An obstruction lamp's red filament flash, and a spoil stack's red. */
  obstructionRed: "#FF694B",
  spoilRed: "#FF6652",
  /** A boom tip's steady position lamps, red and green. */
  boomRed: "#FF634D",
  boomGreen: "#6BFFA0",
  /** An anti-collision strobe, and a satellite snare's. */
  strobe: "#EBF3FF",
  snareStrobe: "#ECF3FF",
  /** A landing line's amber bollards and clamp lamps, a weld's sparks, a greenhouse's amber flash. */
  collarAmber: "#FFC677",
  /** A freight lift's, a crane's and a trolley's turning amber lamp. */
  freightAmber: "#FFC463",
  /** A molten landing's glow, the poured stream and the heat over hot metal. */
  moltenLanding: "#FFAF5C",
  moltenStream: "#FFBE6E",
  heatHaze: "#FFA757",
  /** A spacewalker's welding arc. */
  weldArc: "#CFE1FF",
  /** A cache socket's beacon: its halo and its core. */
  cacheHalo: "#FFBC66",
  cacheCore: "#FFC977",
  /** The arcade wheel's wedge bands and its rocks' veins, by what a rock holds: credits gold, a keepsake cyan, the Jackpot rose. */
  arcadeCredits: "#FFC452",
  arcadeKeepsake: "#6FE6FF",
  arcadeJackpot: "#FF7AD0",
  // ---- ground: the machines' eyes and cells, and the glow of held weapons; each its hue at the level it showed ----
  /** A machine's eye: neutral amber, and a named one's brighter; hostile terracotta red, and a named one's brighter. */
  machineEye: "#FFA028",
  machineEyeNamed: "#FFAE35",
  hostileEye: "#FF5836",
  hostileEyeNamed: "#FF6443",
  /** A machine's power cell, warm gold. */
  machineCell: "#FFC45E",
  /** A hand cannon's glow, and a plasma weapon's cyan (its sight too). */
  cannonGlow: "#FF8A3D",
  plasma: "#7DF6FF",
  /** A lightning gun's arc, electric blue (Effects' arc family body). */
  arc: "#7C9CFF",
  /** The creation pad's emitter glass, a pale cool cyan. */
  padGlass: "#C4F5FF",
  // ---- cabins: a ship's screens, readouts, guide lights, holograms and shades; each its hue at the level it showed ----
  /** A cabin screen dark: a cool glass that faintly glows (fleet's), and a warm one (frontier's). */
  screenCool: "#60C3FF",
  screenWarm: "#FFEEC7",
  /** The readouts on a screen: amber (fleet's) and teal (frontier's). */
  glyphAmber: "#FFC353",
  glyphTeal: "#60F1FF",
  /** The guide lights let into a deck's aisle, teal and amber. */
  aisleTeal: "#64E4FF",
  aisleAmber: "#FFCA84",
  /** A hologram's light: cyan (fleet's) and mint (frontier's). */
  holoCyan: "#31DAFF",
  holoMint: "#48FFD4",
  /** The guide lights lit by a ship's accent: white, which the accent's own colour takes (src/shared/interior.ts). */
  guideWhite: "#FFFFFF",
  /** A lamp's linen shade where its bulb shows through the hem. */
  linenHem: "#FFCE8F",
  /** A display shelf's lit edge, and a case's backing. */
  displayEdge: "#FFCD84",
  backlit: "#FFCF8D",
  /** A paper lantern's paper and an opal globe's glass, lit from the bulb inside, and a fairy-light string's bulbs. */
  lanternPaper: "#FFAC4B",
  opalGlass: "#FFFAE6",
  fairyBulb: "#FFAA43",
  /** A holo-globe's wire and lens, its core, its band and its beams. */
  holoWire: "#7BF2FD",
  holoCore: "#5AE5FF",
  holoBand: "#49E4FF",
  holoBeams: "#48DDFF",
} as const;

/**
 * Each glow's display level (see above), a white face lit to 1 the unit. A ground zone's glows stand a little past white
 * (about 2 to 9), where the tone curve still shows their hue: a cyan board reads cyan, an amber strip amber, a hostile
 * eye red, each with a hot core, never a white bar.
 */
export const GLOW_LEVELS: Readonly<Record<keyof typeof GLOW_COLORS, number>> = {
  readout: 2.4, heat: 3, heatDim: 1.7, lanternGlass: 1.8, ringInlay: 1.8, dial: 2.6, screen: 2.8, field: 3.4,
  // open space / exteriors
  windowWarm: 0.8, windowCool: 0.57, windowDim: 0.25, windowOchre: 4, bay: 0.76, bayMid: 0.37, baySheen: 0.65, bayDim: 0.17, growLamp: 3.54,
  radiatorHeat: 5.1, beaconLens: 3.73, runningWarm: 4.53, lampLens: 5.1, workLens: 5.1, exhaust: 2.21, exhaustHot: 2.95, navPort: 4.12, navStarboard: 3.36,
  beaconRunning: 4.12, beaconLamp: 5.1, cargoReadout: 4.36, molten: 3.22, moltenDim: 0.99, furnaceWindow: 0.74, pour: 3.29, sunPanel: 2.44,
  signalRed: 2.95, signalAmber: 3.5, signalGreen: 3.8, enemyEye: 5.1, enemyVisor: 5.1, enemyEngine: 5.1, enemyTorch: 5.1, landmarkRunning: 4.7, serviceLamp: 5.1, workLamp: 4.57,
  rangefinderLens: 4.12, navLensCyan: 1.62, iceGlint: 4.61, wreckMarker: 4.44, wreckLamp: 5.1, tugWindow: 1.38,
  // open space / motion
  obstructionRed: 5, spoilRed: 3, boomRed: 4, boomGreen: 3.4, strobe: 6, snareStrobe: 3.8, collarAmber: 6, freightAmber: 4, moltenLanding: 4.2,
  moltenStream: 7, heatHaze: 0.26, weldArc: 8, cacheHalo: 3, cacheCore: 6, arcadeCredits: 1.5, arcadeKeepsake: 1.7, arcadeJackpot: 2.4,
  // ground: machines and held weapons
  machineEye: 6.2, machineEyeNamed: 8.6, hostileEye: 6, hostileEyeNamed: 8.4, machineCell: 5.2, cannonGlow: 8, plasma: 7.4, arc: 7.4, padGlass: 3.08,
  // cabins
  screenCool: 0.205, screenWarm: 0.042, glyphAmber: 0.838, glyphTeal: 1.015, aisleTeal: 0.333, aisleAmber: 0.286, holoCyan: 1.93, holoMint: 1.36,
  guideWhite: 1, linenHem: 0.541, displayEdge: 11.4, backlit: 1.015, lanternPaper: 1.47, opalGlass: 2.12, fairyBulb: 5.03,
  holoWire: 16.3, holoCore: 0.585, holoBand: 1.08, holoBeams: 1.015,
};

/**
 * A lamp colour's display level where it is a glow that lights nothing (deco glass, a beacon, a strip's face), not a
 * lamp's face: the ground's as GLOW_LEVELS' ground glows, in their hue. None equals a lamp's face of its colour, which
 * tells a lamp's kind where a bake fits its light from its face (build/core/lights.ts `lampKindOf`).
 */
export const LAMP_GLOW_LEVELS: Readonly<Record<keyof typeof LAMP_COLORS, number>> = {
  warm: 5.6, cool: 5.4, sky: 5.2, amber: 2.9, opal: 4.8, signal: 4.2,
  // open space / exteriors
  halogen: 72, arc: 72, grow: 72,
  // the creation menu
  studio: 72,
  // cabins
  cyan: 72, mint: 72,
};

/** A person's suit lamps (build/person/paint.ts), in the colour their wearer chose: a hot core at any exposure. */
export const SUIT_LAMP_LEVEL = 2;

export interface Fixture {
  /** The real lamp it is, for a reviewer: type, colour temperature, optic, output. */
  what: string;
  color: keyof typeof LAMP_COLORS;
  /**
   * Its beam: a reflector's half-angle (degrees) and its `focus`, how far the reflector gathers the light toward the
   * axis (0 an even disc to its rim; 1 a hot centre falling to a twentieth at the rim: an enamelled shade's bulb about
   * a half, an opal diffuser a quarter), which shapes its pool and never changes how much light it gives; or every way
   * through its housing (`omni`), or as its mounting faces it.
   */
  beam: { cone: number; focus: number } | "omni" | "mounted";
  /** Its glowing face's display level (the emission model above): the same wherever the kind hangs. */
  face: number;
  /** Lumens a fixture (each separate glowing piece of its mesh), or a metre for a strip. */
  lumens: number;
  /** A linear lamp: `lumens` a metre, lit as one light however long (`whole`) or one every 3 m (`segments`). */
  strip?: "whole" | "segments";
}

export const FIXTURES = {
  // A ground zone's lamp faces stand a little past white, where the tone curve keeps their colour: a pendant's is a
  // small hot disc high overhead, a strip let into a pier a warm line, never a white bar brighter than all it lights.
  /** A warm pool on a work place (a desk, a console, a slip, a press), against the cool laylights. */
  HIGH_BAY_SPOT: { what: "high-bay spot, enamelled shade, 3500 K, 44° beam, 8 000 lm", color: "warm", beam: { cone: 22, focus: 0.5 }, face: 13, lumens: 8_000 },
  /** The same spot in cool white, where the focal light is warm already (the Reactor's core). */
  HIGH_BAY_SPOT_COOL: { what: "high-bay spot, enamelled shade, 6500 K, 30° reflector, 12 000 lm", color: "cool", beam: { cone: 30, focus: 0.5 }, face: 13, lumens: 12_000 },
  /**
   * A recessed downlight over a link or a low room, about 4 m apart, or under a catwalk's deck or a crane runway's beam: a warm way between two rooms' cool light, a warm wash down a hall's wall.
   * A wide flood: its focus leaves the floor under it as bright as its face alone would (a hotter centre passes the light rule's SUN_PEAK where one stands in the sun).
   */
  DOWNLIGHT: { what: "recessed downlight, 3500 K, 60° reflector, 3 400 lm", color: "warm", beam: { cone: 60, focus: 0.2 }, face: 9, lumens: 3_400 },
  /** A small floodlight on moving plant (a crane's trolley). */
  CRANE_FLOOD: { what: "crane floodlight, 3500 K, 38° reflector, 7 800 lm", color: "warm", beam: { cone: 38, focus: 0.5 }, face: 10, lumens: 7_800 },
  /** A standard reading lamp: an opal diffuser under its shade. */
  READING_LAMP: { what: "standard reading lamp, opal diffuser under a shade, 3500 K, 65°, 2 200 lm", color: "opal", beam: { cone: 65, focus: 0.25 }, face: 6, lumens: 2_200 },
  /** A linear trough luminaire hung over a route. */
  TROUGH: { what: "linear trough luminaire, 4000 K, 42° louvre, 1 500 lm a metre", color: "warm", beam: { cone: 42, focus: 0.3 }, face: 7, lumens: 1_500, strip: "segments" },
  /** A lantern's mantle, shining every way through its glass: standing on its post, or hung low on a rod. */
  LANTERN: { what: "lantern, 4000 K mantle behind glass, 4 000 lm", color: "warm", beam: "omni", face: 6.5, lumens: 4_000 },
  /** A bench's task lamp. */
  DESK_LAMP: { what: "bench task lamp, 4000 K, 700 lm", color: "warm", beam: "mounted", face: 5.5, lumens: 700 },
  /** A wall sconce on each pier, head-high: its opal glass shines every way, a warm halo on the wall either side of the pier and the floor at its foot, and on a figure's side turned from the lamps overhead. */
  WALL_SCONCE: { what: "wall sconce, opal glass in a graphite plate, 4000 K, every way, 1 000 lm", color: "warm", beam: "omni", face: 4.5, lumens: 1_000 },
  /** A pilaster's amber cove strip, one light a pier: a faint wash that leaves focus to a room's lamps and landmark. */
  PILASTER_STRIP: { what: "amber cove strip, 2200 K, 500 lm a metre", color: "amber", beam: "mounted", face: 2.6, lumens: 500, strip: "whole" },
  /**
   * A laylight: a luminous sky panel about 2.4 × 1.2 m let into a ceiling, or hung as a raft under a high one. A
   * room's ambient layer: large, soft and cool, hung to one side or over the way through so its shade has shape
   * (brightest under the panels, falling away across the room, up the walls, into corners and under things) and the
   * warm fittings at a person's height read as the accents.
   */
  LAYLIGHT: { what: "laylight, sky-blue diffuser panel 2.4 × 1.2 m, 5 000 lm", color: "sky", beam: "mounted", face: 3.4, lumens: 5_000 },
  /** A hall's laylight: a bank of four panels, 4.8 × 2.4 m, hung as a raft where a single panel's light would not reach the deck. */
  LAYLIGHT_BANK: { what: "laylight bank, four sky-blue diffuser panels, 4.8 × 2.4 m, 20 000 lm", color: "sky", beam: "mounted", face: 3.6, lumens: 20_000 },
  /** A bench pendant: a small enamelled shade hung low over a work top, its pool no wider than the bench. */
  BENCH_PENDANT: { what: "bench pendant, small enamelled shade, 3500 K, 40° reflector, 1 400 lm", color: "warm", beam: { cone: 40, focus: 0.5 }, face: 8, lumens: 1_400 },
  /** A picture light: a hooded linear lamp on arms over a tool board, a sign or a featured arch, washing it from above. */
  PICTURE_LIGHT: { what: "picture light, hooded linear lamp on arms, 3500 K, 900 lm a metre", color: "warm", beam: "mounted", face: 5, lumens: 900, strip: "whole" },
  /** A door head's warm strip. */
  DOOR_HEAD: { what: "door-head strip, 4000 K, 600 lm a metre", color: "warm", beam: "mounted", face: 5.8, lumens: 600, strip: "segments" },
  /** A door head's amber strip (deco glass). */
  DOOR_HEAD_AMBER: { what: "door-head strip, amber deco glass, 2200 K, 600 lm a metre", color: "amber", beam: "mounted", face: 3.2, lumens: 600, strip: "segments" },
  /** A reactor core's glow through its cage. */
  CORE_GLOW: { what: "reactor core glow through its cage, 27 000 lm", color: "signal", beam: "omni", face: 16, lumens: 27_000 },
  // ---- the figures' staging lights: two lamps that travel with the camera and light people and machines alone
  // (src/shared/figure-light.ts sets where each stands); neither has a fitting to show ----
  /** The figure key: a broad soft follow light off the camera's left shoulder, 4 m from each figure. */
  FIGURE_KEY: { what: "figure key, a soft follow light off the camera's shoulder, 4000 K, every way, 2 400 lm", color: "warm", beam: "omni", face: 0, lumens: 2_400 },
  /** The figure rim: a cool follow light behind each figure, 3 m off, opposite the key: its outline's edge. */
  FIGURE_RIM: { what: "figure rim, a follow light behind the figure, 6500 K, every way, 2 000 lm", color: "cool", beam: "omni", face: 0, lumens: 2_000 },
  // ---- open space / exteriors: sized to light what they light at the helm's exposure ----
  /** A flat-lens bollard lamp along a docking deck. */
  DOCK_BOLLARD_LAMP: { what: "deck bollard lamp, flat lens, 3000 K halogen, 400 lm", color: "halogen", beam: "mounted", face: 5.1, lumens: 400 },
  /** A docking collar's landing ring: its inner band lit all round. */
  COLLAR_RING_LIGHT: { what: "docking collar landing ring, halogen band, 3000 K, 22 000 lm", color: "halogen", beam: "mounted", face: 4.6, lumens: 22_000 },
  /** A work lamp on a scaffold or a cradle. */
  SCAFFOLD_LAMP: { what: "scaffold work lamp, 4000 K, 60° reflector, 800 lm", color: "warm", beam: { cone: 60, focus: 0.4 }, face: 5.1, lumens: 800 },
  /** A work flood on a mast, a crane or a hoop, over a yard. */
  YARD_FLOOD: { what: "yard floodlight, metal halide, 4000 K, 60° reflector, 20 000 lm", color: "warm", beam: { cone: 60, focus: 0.4 }, face: 5.1, lumens: 20_000 },
  /** A spacewalker's welding arc, lighting the seam round it. */
  WELD_ARC: { what: "welding arc, blue-white, every way, 800 lm", color: "arc", beam: "omni", face: 5.1, lumens: 800 },
  /** A greenhouse's grow-lamp bank behind its window. */
  GROW_BANK: { what: "grow-lamp bank behind a window, 5000 K, every way, 27 000 lm", color: "grow", beam: "omni", face: 5.1, lumens: 27_000 },
  // ---- the creation menu: sized to light the person at about 3 m at the helm's exposure ----
  /** The portrait's key: a softbox high on the viewer's left, side-on, about 3 m from the person. */
  PORTRAIT_KEY: { what: "studio softbox, 5600 K, every way, 12 000 lm", color: "studio", beam: "omni", face: 5.1, lumens: 12_000 },
  /** The portrait's fill: a panel at the camera, a quarter of the key's light on the side the key leaves. */
  PORTRAIT_FILL: { what: "studio fill panel, 5600 K, every way, 3 000 lm", color: "studio", beam: "omni", face: 5.1, lumens: 3_000 },
  /** A tube of the transporter pad's emitter, along a side of its hexagon. */
  PAD_TUBE: { what: "pad emitter tube, 5600 K, up, 40 lm", color: "studio", beam: "mounted", face: 5.1, lumens: 40 },
  // ---- the cabin arcade's stage (src/client/space/arcade-stage.ts), sized to its prize at centre stage about 14 m off ----
  /** The follow spot on a won prize: a warm key off the eye's right shoulder that travels with the prize. */
  ARCADE_PRIZE_SPOT: { what: "stage follow spot, 4000 K, every way, 220 000 lm", color: "warm", beam: "omni", face: 5.1, lumens: 220_000 },
  // ---- cabins: tunable-white fittings (src/shared/interior.ts MOOD_FIXTURES sets their white and their output) and the lamps a cabin furnishes ----
  /** Over a room of about 3.4 m to 4 m: a recessed panel downlight in the ceiling's coffers. */
  PANEL_DOWNLIGHT: { what: "recessed panel downlight, tunable white 2200–6500 K at 4000 K, 70° reflector, 650 lm", color: "warm", beam: { cone: 70, focus: 0.3 }, face: 0.6, lumens: 650 },
  /** Over a helm's high coffer: a wide recessed panel downlight. */
  PANEL_DOWNLIGHT_LARGE: { what: "wide recessed panel downlight, tunable white at 4000 K, 70° reflector, 800 lm", color: "warm", beam: { cone: 70, focus: 0.3 }, face: 0.6, lumens: 800 },
  /** Over a white-panelled room: a slim recessed strip luminaire along its coffers, one light every 3 m of it: a pool under each strip, falling off to the corners. */
  PANEL_STRIP_LIGHT: { what: "slim recessed strip luminaire, tunable white at 4000 K, 70° reflector, 600 lm a metre", color: "warm", beam: { cone: 70, focus: 0.3 }, face: 0.6, lumens: 600, strip: "segments" },
  /** Over a panelled room of about 3.4 m to 4 m: a brass-rimmed recessed downlight. */
  BRASS_DOWNLIGHT: { what: "brass-rimmed recessed downlight, tunable white at 4000 K, 62° reflector, 300 lm", color: "warm", beam: { cone: 62, focus: 0.4 }, face: 19.8, lumens: 300 },
  /** Over a vaulted room of about 5 m. */
  BRASS_DOWNLIGHT_HIGH: { what: "brass-rimmed recessed downlight for a high ceiling, tunable white at 4000 K, 62° reflector, 700 lm", color: "warm", beam: { cone: 62, focus: 0.4 }, face: 19.8, lumens: 700 },
  /** A cornice cove along the head of a panelled room's walls. */
  CORNICE_COVE: { what: "cornice cove strip, tunable white at 4000 K, 12 lm a metre", color: "warm", beam: "mounted", face: 5.2, lumens: 12, strip: "whole" },
  /** A recessed light line: a frosted diffuser down a rib, round a coffer, along a panel's reveal. */
  LIGHT_LINE: { what: "recessed light line, tunable white at 4000 K, 22 lm a metre", color: "warm", beam: "mounted", face: 1, lumens: 22, strip: "whole" },
  /** A tunable-colour strip let into a wall, a deck or a plinth, run in the ship's accent (src/shared/fixtures.ts ACCENT_COLORS); its glass cream until set. */
  ACCENT_STRIP: { what: "tunable-colour accent strip, set to the ship's accent, 32 lm a metre", color: "opal", beam: "mounted", face: 4.3, lumens: 32, strip: "whole" },
  /** A brass wall sconce's frosted tulip, amber. */
  BRASS_SCONCE: { what: "brass wall sconce, frosted amber tulip, 2200 K, 300 lm", color: "amber", beam: "mounted", face: 6, lumens: 300 },
  /** A work or reading light on a bunk, a bay or a bench: warm white. */
  WORK_LAMP: { what: "work lamp, warm white 4000 K, 360 lm", color: "warm", beam: "mounted", face: 19, lumens: 360 },
  /** A table, desk or standing lamp: its bulb behind a linen shade, light out of the shade's open ends. */
  SHADED_LAMP: { what: "table lamp, 2200 K bulb behind a linen shade, 400 lm", color: "amber", beam: "omni", face: 3, lumens: 400 },
  /** A reactor's core seen through its cage: cyan plasma. */
  CORE_CYAN: { what: "reactor core, cyan plasma behind its cage, 190 lm", color: "cyan", beam: "omni", face: 1.9, lumens: 190 },
  /** A reactor's core seen through its cage: mint plasma. */
  CORE_MINT: { what: "reactor core, mint plasma behind its cage, 190 lm", color: "mint", beam: "omni", face: 1.4, lumens: 190 },
  /** A paper lantern hung from a ceiling, lit from its heart. */
  PAPER_LANTERN: { what: "paper lantern, 2200 K bulb, every way, 400 lm", color: "amber", beam: "omni", face: 34, lumens: 400 },
  /** A brass pendant's bulb under its dome. */
  BRASS_PENDANT: { what: "brass pendant, 2200 K bulb under a dome, 220 lm", color: "amber", beam: "mounted", face: 15, lumens: 220 },
  /** A small opal globe table lamp. */
  OPAL_GLOBE_LAMP: { what: "opal globe table lamp, 3500 K, every way, 120 lm", color: "opal", beam: "omni", face: 20, lumens: 120 },
} as const satisfies Record<string, Fixture>;

export type FixtureKind = keyof typeof FIXTURES;
export const FIXTURE_KINDS = Object.keys(FIXTURES) as FixtureKind[];

/**
 * The colours a cabin's tunable fittings (ACCENT_STRIP, the guide lights) may be set to, each a hue (its brightest
 * channel full) the ship's owner picks as its accent (src/shared/interior.ts): the strip's light and its face take
 * the colour together.
 */
export const ACCENT_COLORS = { AMBER: "#FFA942", TEAL: "#4CDDFF", ROSE: "#FF5AB0", VIOLET: "#9364FF", GREEN: "#66FF8B" } as const;
