import type { Zone } from "../../src/shared/content/types";
import type { RoomLayout } from "../../src/shared/world";
import type { Vec3 } from "../../src/shared/protocol";
import { aim, door, EAST, NORTH, onProp, prop, respawnPad, shared, struckAs, WEST, wall } from "../../src/shared/layout-kit";
import { STARTER_HULL } from "../ships";
import { leg, STOP } from "../../src/shared/traffic-kit";

/** The yard's transporter pad, beside the open bay door: beam-down arrivals land on it facing the workshop, and it beams up. */
const YARD_PAD: Vec3 = [31.5, 0, -15];
/**
 * Where a brand-new captain first stands, with no transporter: a few metres from Mara, looking at her, so that walking
 * on out through the Berth doorway the bay and the pad are straight ahead.
 */
const YARD_START: Vec3 = [10.6, 0, -15];
const YARD_START_YAW = EAST;
const YARD_BENCH: Vec3 = [15, 0, -19.6];
/** The hull in frame on the Berth's south slip, half built and not yet any captain's ship. */
const YARD_FRAME: Vec3 = [30.5, 0, -8.4];
/**
 * Mara's training bag: on open floor by the north rack, left of the Berth doorway in a new captain's first view, with
 * Mara on its right, so taking Hands On, punching and handing it in never turn the captain away from the way out. It
 * stands in the middle of one 2 m deck plate, clear of the yard drone's walk along the north side.
 */
const YARD_BAG: Vec3 = [20, 0, -20];
/**
 * Two rooms in a line: Mara's Workshop (her bench and the hull registry, where a new captain starts) and the Berth,
 * the arrivals and departures hall: the transporter pad by the open bay door to space, a hull on the slip, the yard's
 * stray robots at their chargers.
 */
const LAYOUT: readonly RoomLayout[] = [
  {
    id: "YARD_WORKSHOP", name: "Mara's Workshop", place: "Mara's Workshop", kind: "room", boxPrefix: "yard-workshop",
    floor: { minX: 8, maxX: 24, minZ: -23, maxZ: -7, y: 0 }, ceiling: 7,
    walls: {
      south: wall(),
      east: wall([door(-15, "YARD_BERTH")]),
      north: wall([], [{ from: 9.5, to: 22.5, sill: 1.2, head: 5, mullion: 1.6 }]),
      west: wall(),
    },
    props: [
      prop("yard-workshop-bench", "fabricatorBench", YARD_BENCH, [4, 1.1, 1.6]),
      prop("yard-workshop-registry", "console", [9.4, 0, -12.6], [1.4, 1.2, 0.8], EAST),
      prop("yard-workshop-welder", "weldingBench", [9.4, 0, -20.5], [2.4, 1, 2.4], EAST),
      prop("yard-workshop-parts-tray", "crate", [12.2, 0, -22.2], [2.4, 0.18, 0.9]),
      ...[-20.5, -10.5].map(z => prop(`yard-workshop-rack-${z}`, "rack", [23.35, 0, z], [3, 2.6, 0.9], WEST)),
      prop("yard-workshop-crates", "crateStack", [21.2, 0, -8.2], [2, 1.9, 2]),
      prop("yard-workshop-tea", "bench", [9.5, 0, -9], [1.5, 0.85, 1.8]),
      prop("yard-workshop-cat-bed", "bench", [13, 0, -7.9], [1.2, 0.18, 0.9]),
      prop("yard-workshop-planter", "planter", [19.8, 0, -22], [2.4, 0.7, 1.1]),
      prop("yard-workshop-bag", "heavyBag", YARD_BAG, [0.8, 1.75, 0.8]),
    ],
    routes: [["east", [12.2, -15]]],
    review: [{ at: YARD_START, yaw: EAST }, aim([21, 0, -15], YARD_BENCH), aim([17, 0, -14], YARD_BAG)],
    establishing: { eye: [22.5, 3.5, -8.5], target: [12, 1.5, -18] },
  },
  {
    id: "YARD_BERTH", name: "The Berth", place: "the Berth", kind: "room", boxPrefix: "yard-berth",
    floor: { minX: 24, maxX: 36, minZ: -25, maxZ: -4, y: 0 }, ceiling: 11,
    walls: {
      west: shared([door(-15, "YARD_WORKSHOP")]),
      north: wall([], [{ from: 25, to: 35, sill: 0.9, head: 8.5, mullion: 2.6 }]),
      // The bay door's solid flanks carry the portal jambs.
      east: wall([{ along: -15, width: 18, height: 9, to: "SPACE", door: "YARD_BAY" }]),
      south: wall(),
    },
    props: [
      respawnPad("yard-berth-pad", YARD_PAD),
      prop("yard-berth-frame", "hullFrame", YARD_FRAME, [9, 3.4, 6.6]),
      ...[-21, -9.5].map(z => prop(`yard-berth-charger-${z}`, "charger", [25, 0, z], [2.2, 3, 0.9], EAST)),
      prop("yard-berth-crates", "crateStack", [25.9, 0, -23.4], [1.6, 1.6, 1.8]),
    ],
    routes: [["west", [30, -15]]],
    review: [{ at: [25.5, 0, -15], yaw: EAST }, aim([33.6, 0, -22], [30.5, 1.5, -8.4]), { at: YARD_PAD, yaw: WEST }],
    establishing: { eye: [26, 6, -23], target: [32, 1.5, -10] },
  },
];

/** Mara Ellis's repair yard in Earth orbit, a short flight from Faraday: where a new pilot gets their first ship. */
export const ELLIS_YARD: Zone = {
  id: "ELLIS_YARD", name: "Ellis Yard", levels: [1, 1], peaceful: true,
  areas: [
    { id: "YARD_WORKSHOP", name: "Mara's Workshop", anchor: [16, 0, -15], rooms: ["YARD_WORKSHOP"] },
    { id: "YARD_BERTH", name: "The Berth", anchor: [30, 0, -15], rooms: ["YARD_BERTH"] },
  ],
  // The pad stands by the open bay door, on the line out from the workshop doorway: coming down from orbit, a captain
  // lands facing the workshop and Mara.
  pads: [
    { id: "YARD_BERTH_PAD", name: "The Berth", area: "YARD_BERTH", position: YARD_PAD, yaw: -1.571, main: true },
  ],
  // A new captain stands a few metres from Mara, looking at her, with the doorway to the Berth and the bay beyond.
  start: { position: YARD_START, yaw: YARD_START_YAW },
  npcs: [
    // South of the walkway from the start to the Berth doorway, facing across it to her bench: a new captain's first
    // view and every captain coming back in from the Berth meet her three-quarters on, she shows through the doorway
    // from the pad, and she never blocks the way out.
    { npc: "MARA_ELLIS", position: [16.2, 0, -12.4], yaw: NORTH },
    // On the Berth's north side past the charger, turned to the pad: on an arriving captain's right, and behind the
    // doorway's north jamb from the workshop, out of a new captain's first view.
    { npc: "ELLIS_YARD_SHIPWRIGHT", position: [27.3, 0, -20], yaw: 0.7 },
  ],
  spawns: [],
  interactables: [
    // Worked at the captain's own row on the registry screen, the ledger's foot row right of middle, where the signature writes itself.
    { id: "HULL_REGISTRY", name: "Ship Registry", verb: "Signing", area: "YARD_WORKSHOP", ...onProp(LAYOUT, "yard-workshop-bench", [1.22, 1.69, -0.45]) },
  ],
  chests: [], containers: [],
  // Mara's heavy bag, by the north rack left of the Berth doorway.
  training: [
    { id: "YARD_TRAINING_BAG", name: "Training Bag", area: "YARD_WORKSHOP", ...struckAs(LAYOUT, "yard-workshop-bag") },
  ],
  layout: LAYOUT,
  presentation: {
    rooms: ["YARD_WORKSHOP", "YARD_BERTH"], bake: "yard-light", music: "ELLIS",
    // The yard's close wall sun pools need 5 mm visibility texels; every other zone keeps its authored 2 cm tiles.
    sunTexel: 0.005,
    // A small private yard: cool daylight panels by its windows, warm lamps where the work is, Earth through its bay.
    looks: { YARD_WORKSHOP: { accent: "#C0643F" }, YARD_BERTH: { accent: "#D9A441" } },
    grade: { contrast: 0.12, saturation: 1.1, shadows: "#DDE8FF", highlights: "#FFF0DC" },
    light: { palette: ["LAYLIGHT", "BENCH_PENDANT", "PICTURE_LIGHT", "HIGH_BAY_SPOT", "READING_LAMP", "WALL_SCONCE", "PILASTER_STRIP", "DOOR_HEAD_AMBER"], bands: ["NORMAL"], band: "NORMAL" },
    acoustics: { YARD_WORKSHOP: { seconds: 1.8, sendDb: -16 }, YARD_BERTH: { seconds: 2.8, sendDb: -14 } },
  },
  windows: {
    // The rooms stand in their own modules (build/space/depot-yard.ts yardRoomModules), south of the yard's family hab, a
    // little over its level, under the keel (the exterior is placed for flight, shared/depot-shape.ts): the Workshop's
    // north window looks across at the greenhouse dome, the Berth's along the hab's warm ports and string lights, the
    // keel and the line over them, rimmed by the morning sun low in the east-north-east; the Berth's open bay looks east
    // past its own module to Earth and the waiting ships. Placed 18 m west of where cd7a6dff's line shift left it, so the
    // Workshop's window sees the dome and the lit hab rather than the stair and truss, and the Berth's still sees the hab.
    exterior: { model: "YARD", at: [39, 29, -66], yaw: 0, movers: "station:ELLIS_YARD" },
    // Off the open bay, level with its pad: your ship waits ahead of whoever stands on it, the others further out.
    berths: [
      { at: [84, 3, -33], yaw: 55 },
      { at: [118, 10, -8], yaw: 70 },
      { at: [104, -4, 22], yaw: 40 },
    ],
    // Faraday's runabout comes in from the north-east and stands off the bay a little under its eye line, about 110 m
    // out, then leaves the way it came: about every 156 s.
    traffic: {
      lanes: [{
        id: "YARD_EAST",
        dwellSeconds: 20,
        segments: [
          leg(40, [300, 60, -1250], [170, 6, -260], STOP, [-5, -1.5, 30]),
          leg(18, [170, 6, -260], [112, -7, 14], [-5, -1.5, 30], STOP),
        ],
      }],
      vehicles: [{ id: "dressing:yard-runabout", lane: "YARD_EAST", hull: STARTER_HULL, cargo: null, phaseSeconds: 0 }],
    },
  },
  /** The yard's stray drone on its round through the Workshop and the Berth (view/yard-life.ts): scenery, no entity or fight. */
  roamer: "MAINTENANCE_DRONE",
};

export default ELLIS_YARD;
