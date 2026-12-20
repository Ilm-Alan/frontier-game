import type { Zone } from "../../src/shared/content/types";
import type { RoomLayout } from "../../src/shared/world";
import type { Vec3 } from "../../src/shared/protocol";
import { aim, door, EAST, NORTH, prop, respawnPad, SOUTH, wall, WEST } from "../../src/shared/layout-kit";
import {
  BACK_BAR, BAR, BOOTHS, CABINET, CARD_CHAIRS, CASHIER_CHAIR, CASHIER_DESK, CASHIER_SAFE, chairAt, DEALER_CHAIR, HIGH_CHAIRS, HIGH_ROOM,
  HIGH_TABLE, IVES_CHAIR, LONG_BAR, LOUNGERS, PAD, PIANO_STOOL, PROMENADE_LINK, SPARE, STAGE, STOOLS, SUN_CUPOLA,
  SUN_DECK, TABLES, TELESCOPE, VIP_LINK,
} from "../../src/shared/sundown";

/**
 * Sundown, the pressurized solar observatory and promenade station orbiting low over Sol.
 * Three baked orbital rooms linked cleanly at floor y = 0:
 * - SUNDOWN_SUN_DECK ("The Deck"): arrival concourse with a protruding glazed Sun Cupola, overhead skylight, Ruth's
 *   equatorial solar refractor telescope, ocean-liner deck loungers, and a north-west cooling manifold alcove.
 * - SUNDOWN_LONG_BAR ("The Long Bar"): thirty-metre glazed Sun Promenade shaded by exterior brise-soleil louvers, with
 *   Odessa's Long Bar counter, Osamu's piano dais, Marisol's card tables and window booths, Pearl's Pay Dirt arcade
 *   alcove, and Tiny Bello standing beside the open arch to the High Room.
 * - SUNDOWN_HIGH_ROOM ("The High Room"): Walter Ives's private card salon and Henrietta Luo's office at her counting
 *   desk, overlooking the glowing orange north heat-rejection radiator sails, reached through that arch.
 */
const facing = (from: readonly [number, number, number], to: readonly [number, number]) => Math.atan2(to[0] - from[0], to[1] - from[2]);

const DECK_PAD: Vec3 = [...PAD];
// Anselme stands behind his welcome podium, facing the pad across it.
const HOST: Vec3 = [12.5, 0, -2.5];
const BARKEEP: Vec3 = [BAR.x, 0, -7.6];
// Tiny keeps to the east side of the arch, clear of the way through it.
const DOORMAN: Vec3 = [VIP_LINK.x1 + 1.4, 0, -9.0];
const RIGGER: Vec3 = [STOOLS.x[0], 0, STOOLS.z];
const PIANIST: Vec3 = [PIANO_STOOL.x, STAGE.top, PIANO_STOOL.z];
const [dx, dz, dealerYaw] = chairAt(TABLES[0]!, CARD_CHAIRS, DEALER_CHAIR);
const [cx, cz, ivesYaw] = chairAt(HIGH_TABLE, HIGH_CHAIRS, IVES_CHAIR);
const DEALER: Vec3 = [dx, 0, dz];
const PEARL: Vec3 = [-21.4, 0, 4.4];
const COMMODORE: Vec3 = [cx, 0, cz];
const CASHIER: Vec3 = [CASHIER_CHAIR[0], 0, CASHIER_CHAIR[1]];

const WATCHER: Vec3 = [TELESCOPE[0], 0, TELESCOPE[1] - 1.75];

const LAYOUT: readonly RoomLayout[] = [
  {
    id: "SUNDOWN_SUN_DECK", name: "The Deck", place: "the Sun Deck", kind: "room", boxPrefix: "sundown-sun-deck",
    floor: { minX: SUN_DECK.x0, maxX: SUN_DECK.x1, minZ: SUN_DECK.z0, maxZ: SUN_DECK.z1, y: 0 },
    ceiling: SUN_DECK.ceiling,
    skylight: { minX: 9, maxX: 23, minZ: -1, maxZ: 6 },
    walls: {
      south: wall([{ along: SUN_CUPOLA.along, width: SUN_CUPOLA.width, height: SUN_CUPOLA.height, to: "SPACE", cupola: SUN_CUPOLA.cupola }]),
      east: wall([], [{ from: -12, to: 4, sill: 0.9, head: 7.8, mullion: 2.0 }]),
      north: wall([], [{ from: 13, to: 23, sill: 1.2, head: 6.8, mullion: 2.0 }]),
      west: wall([door(PROMENADE_LINK.along, "SUNDOWN_PROMENADE_LINK", PROMENADE_LINK.width, PROMENADE_LINK.height)]),
    },
    props: [
      respawnPad("sundown-sun-deck-pad", DECK_PAD),
      // Anselme's welcome podium, its screen toward him and its back to the pad.
      prop("sundown-welcome-console", "console", [HOST[0] + 0.9, 0, HOST[2]], [1.4, 1.35, 0.85], WEST),
      // Ruth Calloway's equatorial solar refractor telescope aimed south through the Sun Cupola.
      prop("sundown-telescope", "solarTelescope", [TELESCOPE[0], 0, TELESCOPE[1]], [2.6, 2.5, 2.6], SOUTH),
      // Ocean-liner sun loungers facing the blazing 54° Sun.
      ...LOUNGERS.map(([x, z], k) => prop(`sundown-lounger-${k}`, "deckLounger", [x, 0, z], [0.8, 0.95, 1.8], SOUTH)),
      // Golden-age lounge planters & sculpted palms flanking the promenade portal and arrival apron.
      prop("sundown-deck-planter-sw", "planter", [7.6, 0, 5.4], [2.2, 0.75, 1.2], NORTH),
      // Each tree in a square tree pit; the tree's footprint is its trunk.
      prop("sundown-deck-bed-se", "bed", [24.2, 0, 6.0], [2.4, 0.45, 2.4]),
      prop("sundown-deck-tree-se", "tree", [24.2, 0, 6.0], [0.5, 3.6, 0.5]),
      prop("sundown-deck-bed-ne", "bed", [24.2, 0, -14.8], [2.4, 0.45, 2.4]),
      prop("sundown-deck-tree-ne", "tree", [24.2, 0, -14.8], [0.5, 3.6, 0.5]),
      prop("sundown-deck-bench-n", "bench", [18.0, 0, -16.8], [3.0, 0.6, 1.0], SOUTH),
      // North-west thermal cooling manifold and service racks.
      prop("sundown-cooling-rack", "rack", [8.4, 0, -11.4], [2.8, 2.6, 0.8], SOUTH),
      prop("sundown-cooling-crates", "crateStack", [11.6, 0, -11.6], [2.4, 2.3, 2.0]),
      prop("sundown-cooling-pump", "receiverRack", [9.2, 0, -17.3], [3.4, 3.2, 1.1], SOUTH),
    ],
    routes: [
      [[PAD[0], PAD[2]], [14.5, -2], [14.5, 0], [SUN_DECK.x0, 0]],
      [[14.5, 0], [14.5, 2.2], [16.0, 2.2]],
    ],
    review: [
      { at: DECK_PAD, yaw: WEST },
      aim([15, 0, -4], [TELESCOPE[0], 1.8, TELESCOPE[1] + 4]),
    ],
    establishing: { eye: [23.5, 4.2, -5.5], target: [11, 2.2, 3.5] },
  },
  {
    id: "SUNDOWN_PROMENADE_LINK", name: "Promenade Arch", place: "the Promenade Arch", kind: "link", boxPrefix: "sundown-promenade-link",
    drawnWith: "SUNDOWN_LONG_BAR",
    floor: { minX: PROMENADE_LINK.x0, maxX: PROMENADE_LINK.x1, minZ: PROMENADE_LINK.z0, maxZ: PROMENADE_LINK.z1, y: 0 },
    ceiling: PROMENADE_LINK.ceiling,
    walls: {
      west: wall([door(PROMENADE_LINK.along, "SUNDOWN_LONG_BAR", PROMENADE_LINK.width, PROMENADE_LINK.height)]),
      east: wall([door(PROMENADE_LINK.along, "SUNDOWN_SUN_DECK", PROMENADE_LINK.width, PROMENADE_LINK.height)]),
      north: wall(),
      south: wall(),
    },
    props: [],
    routes: [[[PROMENADE_LINK.x0, 0], [PROMENADE_LINK.x1, 0]]],
    review: [{ at: [5, 0, 0], yaw: WEST }],
  },
  {
    id: "SUNDOWN_LONG_BAR", name: "The Long Bar", place: "The Long Bar", kind: "room", boxPrefix: "sundown-long-bar",
    floor: { minX: LONG_BAR.x0, maxX: LONG_BAR.x1, minZ: LONG_BAR.z0, maxZ: LONG_BAR.z1, y: 0 },
    ceiling: LONG_BAR.ceiling,
    walls: {
      east: wall([door(PROMENADE_LINK.along, "SUNDOWN_PROMENADE_LINK", PROMENADE_LINK.width, PROMENADE_LINK.height)]),
      north: wall([door(VIP_LINK.along, "SUNDOWN_VIP_LINK", VIP_LINK.width, VIP_LINK.height)]),
      south: wall([], [{ from: -24, to: 2, sill: 0.8, head: 8.2, mullion: 2.0 }]),
      west: wall(),
    },
    props: [
      // The Long Bar counter, mirrored back bar with Half-Sun emblem, and six brass bar stools.
      prop("sundown-bar-counter", "longBarCounter", [BAR.x, 0, BAR.z], [BAR.width, BAR.height, BAR.depth], SOUTH),
      prop("sundown-back-bar", "backBar", [BACK_BAR.x, 0, BACK_BAR.z], [BACK_BAR.width, BACK_BAR.height, BACK_BAR.depth], SOUTH),
      ...STOOLS.x.map((x, k) => prop(`sundown-stool-${k}`, "barStool", [x, 0, STOOLS.z], [0.5, 0.8, 0.5], NORTH)),
      // Osamu's performance dais and upright piano in the north-east corner.
      prop("sundown-piano-stage", "pianoStage", [STAGE.x, 0, STAGE.z], [STAGE.width, 1.85, STAGE.depth], SOUTH),
      // Card tables & cardinal club chairs on the promenade floor.
      ...TABLES.flatMap(([tx, tz], t) => [
        prop(`sundown-table-${t}`, "cardTable", [tx, 0, tz], [1.4, 0.78, 1.4]),
        ...Array.from({ length: CARD_CHAIRS.count }, (_, k) => {
          const [cx0, cz0, cyaw] = chairAt([tx, tz], CARD_CHAIRS, k);
          return prop(`sundown-chair-${t}-${k}`, "clubChair", [cx0, 0, cz0], [0.55, 0.98, 0.55], cyaw);
        }),
      ]),
      // Ocean-liner window lounge booths along the towering south sun windows.
      ...BOOTHS.map((bx, k) => prop(`sundown-booth-${k}`, "loungeBooth", [bx, 0, 6.4], [2.8, 1.32, 2.2], NORTH)),
      // Pearl Broussard's arcade alcove: working Pay Dirt cabinet, dead spare (lit for a captain who mended it, a world change), and diagnostic crate.
      prop("sundown-pay-dirt", "payDirtMachine", [CABINET[0], 0, CABINET[1]], [1.0, 1.95, 1.0], EAST),
      prop("sundown-pay-dirt-spare", "payDirtSpare", [SPARE[0], 0, SPARE[1]], [1.0, 1.95, 1.0], EAST),
      prop("sundown-pearl-crate", "crate", [-24.4, 0, -3.5], [0.95, 0.65, 0.95]),
      // Lounge foliage framing the arcade & entrance corners.
      prop("sundown-bar-bed-sw", "bed", [-24.2, 0, 6.2], [2.4, 0.45, 2.4]),
      prop("sundown-bar-tree-sw", "tree", [-24.2, 0, 6.2], [0.5, 3.6, 0.5]),
      prop("sundown-bar-planter-se", "planter", [2.2, 0, 6.8], [2.0, 0.75, 1.1], NORTH),
    ],
    routes: [
      [[LONG_BAR.x1, 0], [-19.0, 0], [-19.0, -7.2]],
      [[-7.5, 0], [-7.5, -3.6]],
    ],
    review: [
      { at: [2.5, 0, 0], yaw: WEST },
      aim([-2, 0, -2], [BAR.x, 1.6, BAR.z - 2]),
      aim([-14, 0, -2], [-25, 1.4, 0]),
    ],
    establishing: { eye: [2.5, 3.8, 4.2], target: [-11, 2.0, -6.5] },
  },
  {
    id: "SUNDOWN_VIP_LINK", name: "High Room Arch", place: "the High Room Arch", kind: "link", boxPrefix: "sundown-vip-link",
    drawnWith: "SUNDOWN_HIGH_ROOM",
    floor: { minX: VIP_LINK.x0, maxX: VIP_LINK.x1, minZ: VIP_LINK.z0, maxZ: VIP_LINK.z1, y: 0 },
    ceiling: VIP_LINK.ceiling,
    walls: {
      south: wall([door(VIP_LINK.along, "SUNDOWN_LONG_BAR", VIP_LINK.width, VIP_LINK.height)]),
      north: wall([door(VIP_LINK.along, "SUNDOWN_HIGH_ROOM", VIP_LINK.width, VIP_LINK.height)]),
      west: wall(),
      east: wall(),
    },
    props: [],
    review: [{ at: [VIP_LINK.along, 0, -10.3], yaw: NORTH }],
  },
  {
    id: "SUNDOWN_HIGH_ROOM", name: "The High Room", place: "The High Room", kind: "room", boxPrefix: "sundown-high-room",
    floor: { minX: HIGH_ROOM.x0, maxX: HIGH_ROOM.x1, minZ: HIGH_ROOM.z0, maxZ: HIGH_ROOM.z1, y: 0 },
    ceiling: HIGH_ROOM.ceiling,
    walls: {
      south: wall([door(VIP_LINK.along, "SUNDOWN_VIP_LINK", VIP_LINK.width, VIP_LINK.height)]),
      east: wall(),
      north: wall([], [{ from: -21, to: -7, sill: 1.0, head: 6.2, mullion: 2.0 }]),
      west: wall(),
    },
    props: [
      // Walter Ives's high-stakes card table & cardinal club chairs.
      prop("sundown-high-table", "cardTable", [HIGH_TABLE[0], 0, HIGH_TABLE[1]], [1.8, 0.78, 1.8]),
      ...Array.from({ length: HIGH_CHAIRS.count }, (_, k) => {
        const [hx0, hz0, hyaw] = chairAt(HIGH_TABLE, HIGH_CHAIRS, k);
        return prop(`sundown-high-chair-${k}`, "clubChair", [hx0, 0, hz0], [0.55, 0.98, 0.55], hyaw);
      }),
      // Henrietta Luo's office in the north-west corner: her counting desk, her chair behind it and the house safe.
      prop("sundown-cashier-desk", "cashierDesk", [CASHIER_DESK.x, 0, CASHIER_DESK.z], [CASHIER_DESK.width, CASHIER_DESK.height, CASHIER_DESK.depth], SOUTH),
      prop("sundown-cashier-chair", "clubChair", [CASHIER[0], 0, CASHIER[2]], [0.55, 0.98, 0.55], SOUTH),
      prop("sundown-house-safe", "houseSafe", [CASHIER_SAFE.x, 0, CASHIER_SAFE.z], [CASHIER_SAFE.width, CASHIER_SAFE.height, CASHIER_SAFE.depth], SOUTH),
      prop("sundown-high-planter", "planter", [-6.2, 0, -20.8], [2.2, 0.75, 1.1], SOUTH),
      prop("sundown-high-bench", "bench", [-7.5, 0, -13.0], [2.8, 0.6, 1.0], NORTH),
    ],
    review: [
      { at: [-6.0, 0, -15.0], yaw: WEST },
      aim([-8.0, 0, -14.5], [HIGH_TABLE[0], 1.2, HIGH_TABLE[1]]),
    ],
    establishing: { eye: [-6.0, 3.6, -13.5], target: [-18.5, 1.6, -18.5] },
  },
];

export const SUNDOWN: Zone = {
  id: "SUNDOWN", name: "Sundown", levels: [5, 5], peaceful: true,
  areas: [
    { id: "SUNDOWN_DECK", name: "The Deck", anchor: DECK_PAD, levels: [5, 5], rooms: ["SUNDOWN_SUN_DECK"] },
    { id: "SUNDOWN_BAR", name: "The Long Bar", anchor: [-8, 0, -2], levels: [5, 5], rooms: ["SUNDOWN_LONG_BAR", "SUNDOWN_PROMENADE_LINK", "SUNDOWN_HIGH_ROOM", "SUNDOWN_VIP_LINK"] },
  ],
  // A beam down lands on the Sun Deck facing west down the grand archway to The Long Bar, with the 54° Sun Cupola on the left.
  pads: [{ id: "SUNDOWN_DECK_PAD", name: "The Deck", area: "SUNDOWN_DECK", position: DECK_PAD, yaw: WEST, main: true }],
  npcs: [
    { npc: "SUNDOWN_HOST", position: HOST, yaw: EAST },
    { npc: "SUNDOWN_BARKEEP", position: BARKEEP, yaw: SOUTH },
    { npc: "SUNDOWN_DOORMAN", position: DOORMAN, yaw: SOUTH },
    { npc: "SUNDOWN_RIGGER", position: RIGGER, yaw: NORTH, seat: "STOOL" },
    { npc: "SUNDOWN_DEALER", position: DEALER, yaw: dealerYaw, seat: "CHAIR" },
    { npc: "SUNDOWN_PIANIST", position: PIANIST, yaw: NORTH, seat: "CHAIR" },
    { npc: "SUNDOWN_ARCADE_KEEPER", position: PEARL, yaw: facing(PEARL, CABINET) },
    { npc: "SUNDOWN_COMMODORE", position: COMMODORE, yaw: ivesYaw, seat: "CHAIR" },
    { npc: "SUNDOWN_CASHIER", position: CASHIER, yaw: SOUTH, seat: "CHAIR" },
    { npc: "SUNDOWN_WATCHER", position: WATCHER, yaw: facing(WATCHER, [TELESCOPE[0], TELESCOPE[1] + 2]) },
  ],
  spawns: [], interactables: [],
  // The house's strongbox, on Odessa's side of the Long Bar counter: by the brass register at the east end, or between
  // the taps and the register where she stands.
  chests: [{
    id: "SUNDOWN_STRONGBOX", name: "Old Cash Box", model: "seizure-case", level: 5, loot: "TREASURE", respawn: 900,
    spots: [
      { area: "SUNDOWN_BAR", position: [-3.1, BAR.height, -6.6], yaw: -0.25 },
      { area: "SUNDOWN_BAR", position: [-6.1, BAR.height, -6.6], yaw: 0.15 },
    ],
  }],
  // A coat left beside a deck chair on the Sun Deck, with Marisol's missing aces in its pocket.
  containers: [{
    id: "SUNDOWN_LOST_COAT", name: "Long Coat", area: "SUNDOWN_DECK", position: [9.0, 0, 5.2], yaw: 0.4, model: "satchel",
    items: [{ item: "PRICKED_ACES", quantity: 1 }],
  }],
  // Pearl's working Pay Dirt cabinet in the west arcade alcove of The Long Bar.
  cabinets: [{ id: "SUNDOWN_PAY_DIRT", game: "PAY_DIRT", area: "SUNDOWN_BAR", position: [CABINET[0], 0, CABINET[1]], yaw: EAST }],
  // The spare's screen lit for a captain who brought Pearl the capacitors that mended it; and the jar of plums a captain
  // brought Osamu, opened on his piano's crown (build/station/sundown-fittings.ts pianoStage: the crown stands 1.36 m
  // over the dais, its middle 0.72 m in from the dais's back), beside the lamp.
  worldChanges: [
    { id: "SUNDOWN_PAY_DIRT_SPARE_LIT", quest: "DEAD_BOARD", model: "decor:pay-dirt-glass", position: [SPARE[0], 0, SPARE[1]], yaw: EAST },
    { id: "SUNDOWN_OSAMU_PLUMS", quest: "A_TASTE_OF_HOME", model: "decor:open-plum-jar", position: [STAGE.x + 0.55, STAGE.top + 1.36, STAGE.z - STAGE.depth / 2 + 0.62], yaw: 0 },
  ],
  layout: LAYOUT,
  presentation: {
    rooms: ["SUNDOWN_SUN_DECK", "SUNDOWN_LONG_BAR", "SUNDOWN_HIGH_ROOM"],
    bake: "sundown-light",
    music: "SUNDOWN",
    looks: {
      SUNDOWN_SUN_DECK: { accent: "#C0643F" },
      SUNDOWN_LONG_BAR: { accent: "#C0643F" },
      SUNDOWN_HIGH_ROOM: { accent: "#D9A441" },
    },
    grade: { contrast: 0.14, saturation: 1.06, shadows: "#D4E0FA", highlights: "#FFF0DC" },
    light: {
      palette: ["LAYLIGHT_BANK", "LAYLIGHT", "HIGH_BAY_SPOT", "BENCH_PENDANT", "DOWNLIGHT", "PICTURE_LIGHT", "WALL_SCONCE", "PILASTER_STRIP", "DOOR_HEAD_AMBER"],
      bands: ["NORMAL"],
      band: "NORMAL",
    },
    acoustics: {
      SUNDOWN_SUN_DECK: { seconds: 2.6, sendDb: -15 },
      SUNDOWN_LONG_BAR: { seconds: 2.2, sendDb: -15 },
      SUNDOWN_HIGH_ROOM: { seconds: 1.6, sendDb: -17 },
    },
  },
  windows: {
    // The rooms sit directly inside Sundown's orbital hull (build/space/depot-sundown.ts); cutDepot carves them out
    // so the south windows frame the blazing 54° sun & baffle struts, the east windows frame the docking berths and
    // moored ships, and the north windows look out over the glowing orange heat-rejection radiator sails.
    exterior: { model: "SUNDOWN", at: [0, 0, 0], yaw: 0 },
    berths: [
      { at: [45, 8, -10], yaw: 245 },
      { at: [45, 8, 4], yaw: 260 },
    ],
    traffic: null,
  },
};

export default SUNDOWN;
