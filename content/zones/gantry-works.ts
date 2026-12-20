import type { Zone } from "../../src/shared/content/types";
import type { RoomLayout } from "../../src/shared/world";
import type { Vec3 } from "../../src/shared/protocol";
import { aim, clear, door, EAST, NORTH, onProp, prop, respawnPad, shared, SOUTH, WEST, wall } from "../../src/shared/layout-kit";

/** Small public docks share a boom-safe office, not a second station-sized town. Contacts face the open central apron. */
const DOCK_PAD: Vec3 = [-4, 0, -3];
const LAYOUT: readonly RoomLayout[] = [{
  id: "GANTRY_DOCK", name: "Dock Office", place: "the Dock Office", kind: "room", boxPrefix: "gantry-dock",
  floor: { minX: -11, maxX: 11, minZ: -10, maxZ: 10, y: 0 }, ceiling: 7,
  walls: {
    // The Works' crew block glazes the office's whole north face.
    north: wall([], [{ from: -9, to: 9, sill: 1.2, head: 5.5, mullion: 2.4 }]),
    // Freight comes in from the Receiving Floor through the wide door over the weigh bridge.
    south: wall([door(0, "GANTRY_RECEIVING", 6)]),
    west: wall(), east: wall(),
  },
  props: [
    respawnPad("gantry-dock-pad", DOCK_PAD),
    prop("gantry-dock-desk", "dockDesk", [4.8, 0, 0], [3.8, 1.75, 1.7], WEST),
    prop("gantry-dock-waiting-bench", "bench", [-7, 0, 6.5], [3, 0.6, 1]),
    prop("gantry-dock-parts-cage", "partsCage", [7.4, 0, 6], [4, 3, 3.2], WEST),
    prop("gantry-dock-dispatch-rack", "dispatchRack", [10.5, 0, 4.3], [2.4, 2.3, 0.6], WEST),
    prop("gantry-dock-weigh-bridge", "weighBridge", [0, 0, 7], [4.6, 0.18, 3]),
    prop("gantry-dock-scale-readout", "console", [3.6, 0, 7], [1.2, 1.55, 0.8], WEST),
    prop("gantry-dock-incoming-pallet", "crateStack", [4.7, 0, -6.5], [3, 2.3, 2]),
    prop("gantry-dock-outgoing-pallet", "ingotPallet", [7.8, 0, -5.8], [2.4, 1.3, 2]),
    prop("gantry-dock-waiting-pallet", "ingotPallet", [-4.4, 0, 8.3], [2.2, 1.1, 1.8]),
    prop("gantry-dock-stores", "crateStack", [-8.2, 0, -7], [2.2, 1.8, 1.7]),
    prop("gantry-dock-pipe-run", "pipeRun", [0, 5.9, 5.6], [18, 0.45, 0.45]),
  ],
  routes: [[[-4, -3], [-4, 0], [0, 0]], [[-4, 0], [-4, 3], [0, 3]]],
  review: [{ at: DOCK_PAD, yaw: SOUTH }, aim([-4, 0, 0], [2, 0, 0])],
  establishing: { eye: [-9, 4, -7], target: [3, 2, 2] },
}, {
  // The receiving floor behind the office, 40 m of it. Freight comes off the pier through the shutter in the south wall
  // onto a cart lane that runs the floor's length to the office door, and the floor works in sites either side of it, each
  // a vignette with its own lane to walk: the weigh station by the door (a pallet on the bridge, its readout, a manifest
  // board), the sorting belt down the west wall under the first gantry crane, the parts cage and cable reel on the east,
  // and by the pier shutter, under a second crane, the unsigned order's packing line (a strapping bench, the crates
  // marked with Heavy Lift Bay chevrons in their hatched bays) with the dispatch console in the lit apron beside it.
  id: "GANTRY_RECEIVING", name: "Receiving Floor", place: "the Receiving Floor", kind: "room", boxPrefix: "gantry-receiving",
  floor: { minX: -12, maxX: 12, minZ: 10, maxZ: 50, y: 0 }, ceiling: 14,
  walls: {
    north: shared([door(0, "GANTRY_DOCK", 6)]),
    south: wall(), west: wall(), east: wall(),
  },
  props: [
    // The pier shutter, closed, where freight comes in off the berth.
    prop("gantry-receiving-pier-shutter", "bayShutter", [0, 0, 49.8], [7, 5.5, 0.3]),
    // Two gantry cranes across the floor on runways along the long walls, their rails at the runways' 8.6 m: one over
    // the sorting, one over the packing line.
    clear("gantry-receiving-crane", "crane", [0, 8.6, 27], [23.6, 3.2, 3.2]),
    clear("gantry-receiving-crane-pier", "crane", [0, 8.6, 43], [23.6, 3.2, 3.2]),
    // The weigh station: a pallet on the bridge, its readout, the jack that brought it, the manifest board on the wall.
    prop("gantry-receiving-weigh-bridge", "weighBridge", [7.4, 0, 19.2], [4.6, 0.18, 3]),
    prop("gantry-receiving-weigh-pallet", "ingotPallet", [7.4, 0.18, 19.2], [2.4, 1.3, 2]),
    prop("gantry-receiving-weigh-readout", "console", [10.5, 0, 19.2], [1.2, 1.55, 0.8], WEST),
    prop("gantry-receiving-jack-weigh", "palletJack", [3.5, 0, 19.8], [0.6, 1.15, 1.3], EAST),
    prop("gantry-receiving-manifest-west", "manifestBoard", [-11.6, 0, 18.4], [2.8, 2.4, 0.36], EAST),
    prop("gantry-receiving-dispatch-rack", "dispatchRack", [11.55, 0, 23.2], [2.4, 2.3, 0.6], WEST),
    // Stacks to climb either side in from the office door.
    prop("gantry-receiving-stack-west", "crateStack", [-7, 0, 13.4], [2.6, 2.4, 2.2]),
    prop("gantry-receiving-stack-east", "crateStack", [9.8, 0, 13.2], [2.6, 2.6, 2.2]),
    // The sorting belt down the west wall, crates riding it, totes beside it for what is pulled off and the unsorted
    // freight waiting to go on.
    prop("gantry-receiving-conveyor", "conveyor", [-10.4, 0, 29.5], [1.4, 0.9, 13]),
    prop("gantry-receiving-conveyor-crate", "crate", [-10.4, 0.9, 26], [1.1, 1, 1.1]),
    prop("gantry-receiving-conveyor-crate-south", "crate", [-10.4, 0.9, 33.4], [1.1, 1, 1.1]),
    prop("gantry-receiving-sort-bin-north", "bin", [-8.5, 0, 26.6], [0.9, 0.8, 0.9]),
    prop("gantry-receiving-sort-bin-mid", "bin", [-8.5, 0, 30.2], [0.9, 0.8, 0.9]),
    prop("gantry-receiving-sort-bin-south", "bin", [-8.5, 0, 33.6], [0.9, 0.8, 0.9]),
    prop("gantry-receiving-unsorted", "crateStack", [-5.2, 0, 24.2], [2.2, 1.8, 2]),
    prop("gantry-receiving-sorted", "ingotPallet", [-10, 0, 38.4], [2.4, 1.3, 2]),
    // The parts cage on the east wall, its reel and totes, a jack parked by the lane.
    prop("gantry-receiving-parts-cage", "partsCage", [10, 0, 29], [4, 3, 3.2], WEST),
    prop("gantry-receiving-reel", "reel", [10.6, 0, 34.2], [1.2, 0.9, 1.2]),
    prop("gantry-receiving-bin", "bin", [10.6, 0, 36.6], [0.9, 0.8, 0.9]),
    prop("gantry-receiving-jack-cage", "palletJack", [5.4, 0, 25.6], [0.6, 1.15, 1.3], NORTH),
    // Freight in off the pier, waiting east of the lane.
    prop("gantry-receiving-inbound-ingots", "ingotPallet", [10, 0, 41.2], [2.4, 1.3, 2]),
    prop("gantry-receiving-inbound-stack", "crateStack", [10.2, 0, 45], [2.4, 2, 2.2]),
    prop("gantry-receiving-manifest-east", "manifestBoard", [11.6, 0, 37.8], [2.8, 2.4, 0.36], WEST),
    prop("gantry-receiving-jack-inbound", "palletJack", [5, 0, 39.6], [0.6, 1.15, 1.3], NORTH),
    // The packing line west of the lane: the strapping bench, the order's freight marked for the Heavy Lift Bay and
    // packed and waiting by the shutter.
    prop("gantry-receiving-packing-bench", "packingBench", [-6.8, 0, 41.2], [2.8, 1.35, 1.1]),
    prop("gantry-receiving-jack-packing", "palletJack", [-3.6, 0, 40.2], [0.6, 1.15, 1.3], WEST),
    prop("gantry-receiving-outbound-west", "crateStack", [-9.6, 0, 46.6], [3, 2.4, 2.2]),
    prop("gantry-receiving-outbound-mid", "crateStack", [-6, 0, 47.2], [2.4, 2.2, 2.2]),
    prop("gantry-receiving-outbound-east", "crate", [-3.1, 0, 46.8], [1.6, 1.4, 1.6]),
    prop("gantry-receiving-rack-west", "rack", [-9.6, 0, 49.3], [2.8, 2.2, 0.7], NORTH),
    prop("gantry-receiving-rack-east", "rack", [9.4, 0, 49.3], [2.8, 2.2, 0.7], NORTH),
    // The dispatch console beside the shutter, facing up the floor.
    prop("gantry-receiving-dispatch-console", "console", [7.6, 0, 47.6], [1.6, 1.5, 0.9], NORTH),
  ],
  // In from the office door down the floor to the shutter's apron, with a spur to the dispatch console.
  routes: [["north", [0, 45]], [[0, 45], [7.6, 45]]],
  review: [
    { at: [0, 0, 11.5], yaw: SOUTH },
    // The weigh station and the stacks from the door, then the sorting belt, the parts cage, the packing line and the
    // shutter down the lane.
    aim([-1, 0, 14], [7.4, 0, 21]),
    aim([2, 0, 22], [-8.5, 0, 32]),
    aim([-2, 0, 24], [10, 0, 31]),
    aim([0, 0, 33], [-7, 0, 46]),
    aim([0, 0, 32], [0, 4, 49]),
    // Back to the office door across the floor.
    aim([3, 0, 46], [0, 2, 10]),
    // The dispatch console from the floor where the order is held.
    aim([6.6, 0, 43.5], [7.6, 1.2, 47.6]),
  ],
  establishing: { eye: [0, 4.5, 10.6], target: [0, 4, 44] },
}];

export const GANTRY_WORKS: Zone = {
  id: "GANTRY_WORKS", name: "Gantry Works", levels: [2, 3], peaceful: true,
  areas: [
    { id: "GANTRY_DOCK", name: "Dock Office", anchor: [0, 0, 0], rooms: ["GANTRY_DOCK"] },
    { id: "GANTRY_RECEIVING", name: "Receiving Floor", anchor: [0, 0, 30], rooms: ["GANTRY_RECEIVING"], levels: [2, 3] },
  ],
  pads: [{ id: "GANTRY_DOCK_PAD", name: "Dock Office", area: "GANTRY_DOCK", position: DOCK_PAD, yaw: 1.107, main: true }],
  npcs: [
    { npc: "GANTRY_CLERK", position: [2, 0, 0], yaw: -Math.PI / 2 },
    { npc: "GANTRY_SHIPWRIGHT", position: [8.8, 0, -3], yaw: -Math.PI / 2 },
  ],
  spawns: [
    // Levels 2–3, deeper in the higher: the Works' own loaders packing the unsigned order, half again the quest's six so
    // a captain never waits on a respawn and a second finds the floor still working. They work in sites, a lane between
    // each (about 8 m): one reading the manifest board at the door, a pair at the weigh station (one of them hauling the
    // lane down to the sorting), a pair at the sorting belt, a pair at the parts cage and the cable reel, and a pair at
    // the packing line by the shutter, one of them crossing between the packing line and the dispatch console.
    {
      id: "DOCK_LOADER",
      enemy: "DOCK_LOADER",
      area: "GANTRY_RECEIVING",
      points: [
        { id: "dock-loader-01", position: [-8.4, 0, 18.4], approach: [-5.4, 0, 18.4], yaw: WEST, level: 2,
          patrol: { pause: 5, stops: [{ position: [-8.4, 0, 21.4], yaw: WEST, pause: 4 }] } },
        { id: "dock-loader-02", position: [6.4, 0, 15.8], approach: [3.6, 0, 15.8], yaw: SOUTH, level: 2,
          patrol: { pause: 5, stops: [{ position: [8.8, 0, 15.8], yaw: SOUTH, pause: 4 }] } },
        { id: "dock-loader-03", position: [-1, 0, 22.8], approach: [-1, 0, 19.8], yaw: SOUTH, level: 2,
          patrol: { pause: 4, stops: [{ position: [-1, 0, 33.2], yaw: SOUTH, pause: 4 }] } },
        { id: "dock-loader-07", position: [-6.4, 0, 29.4], approach: [-3.6, 0, 29.4], yaw: WEST, level: 2,
          patrol: { pause: 5, stops: [{ position: [-6.4, 0, 32], yaw: WEST, pause: 4 }] } },
        { id: "dock-loader-04", position: [-6, 0, 35.6], approach: [-3.2, 0, 35.6], yaw: WEST, level: 3,
          patrol: { pause: 5, stops: [{ position: [-6, 0, 37.4], yaw: WEST, pause: 4 }] } },
        { id: "dock-loader-08", position: [6.4, 0, 28.2], approach: [3.6, 0, 28.2], yaw: EAST, level: 3,
          patrol: { pause: 5, stops: [{ position: [6.4, 0, 31.6], yaw: EAST, pause: 4 }] } },
        { id: "dock-loader-05", position: [8.2, 0, 34.6], approach: [5.4, 0, 34.6], yaw: EAST, level: 3,
          patrol: { pause: 5, stops: [{ position: [8.2, 0, 37.6], yaw: SOUTH, pause: 4 }] } },
        { id: "dock-loader-09", position: [-6.8, 0, 43.4], approach: [-9.6, 0, 43.4], yaw: NORTH, level: 3,
          patrol: { pause: 5, stops: [{ position: [-8.6, 0, 43.4], yaw: NORTH, pause: 4 }] } },
        { id: "dock-loader-06", position: [-3.8, 0, 43.8], approach: [0, 0, 44.3], yaw: SOUTH, level: 3,
          patrol: { pause: 4, stops: [{ position: [3.6, 0, 43.4], yaw: EAST, pause: 4 }] } },
      ],
    },
  ],
  interactables: [
    // The dispatch console beside the pier shutter.
    { id: "GANTRY_DISPATCH_CONSOLE", name: "Dispatch Console", verb: "Cancelling the order", area: "GANTRY_RECEIVING", ...onProp(LAYOUT, "gantry-receiving-dispatch-console", [0, 1.15, 0]) },
  ],
  chests: [], containers: [],
  layout: LAYOUT,
  presentation: {
    rooms: ["GANTRY_DOCK", "GANTRY_RECEIVING"], bake: "gantry-light", music: "GANTRY",
    looks: { GANTRY_DOCK: { accent: "#C0643F" }, GANTRY_RECEIVING: { accent: "#C0643F" } },
    grade: { contrast: 0.12, saturation: 1.1, shadows: "#DDE8FF", highlights: "#FFF0DC" },
    light: { palette: ["LAYLIGHT", "LAYLIGHT_BANK", "BENCH_PENDANT", "PICTURE_LIGHT", "HIGH_BAY_SPOT", "DOWNLIGHT", "WALL_SCONCE", "PILASTER_STRIP", "DOOR_HEAD_AMBER"], bands: ["NORMAL"], band: "NORMAL" },
    acoustics: { GANTRY_DOCK: { seconds: 1.8, sendDb: -16 }, GANTRY_RECEIVING: { seconds: 2.4, sendDb: -14 } },
  },
  windows: { exterior: { model: "WORKS", at: [-4, 30, 1], yaw: 0, movers: "station:GANTRY_WORKS" }, berths: [], traffic: null },
};

export default GANTRY_WORKS;
