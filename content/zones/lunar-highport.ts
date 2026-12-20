import type { Zone } from "../../src/shared/content/types";
import type { RoomLayout } from "../../src/shared/world";
import type { Vec3 } from "../../src/shared/protocol";
import { aim, EAST, NORTH, prop, respawnPad, SOUTH, WEST, wall } from "../../src/shared/layout-kit";

/** Small public docks share a boom-safe office, not a second station-sized town. Contacts face the open central apron. */
const DOCK_PAD: Vec3 = [-4, 0, -3];
const LAYOUT: readonly RoomLayout[] = [{
  id: "HIGHPORT_OFFICE", name: "Harbour Office", place: "the Harbour Office", kind: "room", boxPrefix: "highport-office",
  floor: { minX: -11, maxX: 11, minZ: -10, maxZ: 10, y: 0 }, ceiling: 7,
  walls: {
    // Two bays either side of a middle pier, matching the harbour office's north glazing (build/space/depot-ice.ts).
    north: wall([], [{ from: -6, to: -2.8, sill: 1.2, head: 5.5, mullion: 2.4 }, { from: 2.8, to: 6, sill: 1.2, head: 5.5, mullion: 2.4 }]),
    south: wall(), west: wall(), east: wall(),
  },
  props: [
    respawnPad("highport-office-pad", DOCK_PAD),
    prop("highport-office-desk", "dockDesk", [4.8, 0, 0], [3.8, 1.75, 1.7], WEST),
    prop("highport-office-waiting-bench", "bench", [-5, 0, 9.1], [3, 0.6, 1], NORTH),
    prop("highport-office-receiver-east", "receiverRack", [10.2, 0, 4], [4.8, 3.8, 1.4], WEST),
    prop("highport-office-receiver-south", "receiverRack", [4, 0, 8.8], [4.8, 3.8, 1.4], NORTH),
    prop("highport-office-tuning-console", "tuningConsole", [-10.3, 0, 4.6], [3.4, 1.9, 1.1], EAST),
    prop("highport-office-tape-cabinet", "tapeCabinet", [10.2, 0, -5.4], [3.6, 3.1, 1.3], WEST),
    prop("highport-office-spool-cabinet", "tapeCabinet", [-9, 0, -7], [3.6, 3.1, 1.3]),
    prop("highport-office-feed-bundle", "pipeRun", [8.9, 5.3, 0], [0.8, 0.8, 16]),
  ],
  routes: [[[-4, -3], [-4, 0], [0, 0]], [[-4, 0], [-4, 3], [0, 3]]],
  review: [{ at: DOCK_PAD, yaw: SOUTH }, aim([-4, 0, 0], [2, 0, 0])],
  establishing: { eye: [-9, 4, -7], target: [3, 2, 2] },
}];

export const LUNAR_HIGHPORT: Zone = {
  id: "LUNAR_HIGHPORT", name: "Lunar Highport", levels: [4, 5], peaceful: true,
  areas: [{ id: "HIGHPORT_OFFICE", name: "Harbour Office", anchor: [0, 0, 0], rooms: ["HIGHPORT_OFFICE"] }],
  // A beam down lands facing the radio operator at the desk, across the office.
  pads: [{ id: "HIGHPORT_OFFICE_PAD", name: "Harbour Office", area: "HIGHPORT_OFFICE", position: DOCK_PAD, yaw: 1.107, main: true }],
  npcs: [
    { npc: "HIGHPORT_ARCHIVIST", position: [2, 0, 0], yaw: -Math.PI / 2 },
    // The shipwright tuning the east receiver rack, then along the wall to the tape cabinet and back, near enough to
    // reach each one's dials (anim/person/contacts.ts).
    {
      npc: "HIGHPORT_SHIPWRIGHT", position: [8.95, 0, 4], yaw: Math.PI / 2,
      walk: { pause: 10, stops: [{ position: [8.95, 0, -5.4], yaw: Math.PI / 2, pause: 8 }] },
    },
    // The lamp keeper at the east window bay, looking out at Tycho crater (the station's lean: content/systems/sol.ts).
    { npc: "HIGHPORT_LAMP_KEEPER", position: [4.4, 0, -8.6], yaw: Math.PI },
  ],
  spawns: [], interactables: [], chests: [], containers: [],
  // Osamu's lamp, lit on the east bay's sill for a captain who brought it back (Three Short, One Long): west of Hester,
  // so a captain coming over from the pad sees it beside her rather than behind her.
  worldChanges: [{ id: "HIGHPORT_OSAMU_LAMP", quest: "THREE_SHORT_ONE_LONG", model: "decor:old-brass-lamp", position: [3.4, 1.2, -10.14], yaw: 0 }],
  layout: LAYOUT,
  presentation: {
    rooms: ["HIGHPORT_OFFICE"], bake: "highport-light", music: "HIGHPORT",
    looks: { HIGHPORT_OFFICE: { accent: "#8FA67A" } },
    grade: { contrast: 0.14, saturation: 1.08, shadows: "#D6E4FF", highlights: "#FFF4E6" },
    light: { palette: ["LAYLIGHT", "PICTURE_LIGHT", "HIGH_BAY_SPOT", "WALL_SCONCE", "PILASTER_STRIP", "DOOR_HEAD_AMBER"], bands: ["NORMAL"], band: "NORMAL" },
    acoustics: { HIGHPORT_OFFICE: { seconds: 1.8, sendDb: -16 } },
  },
  windows: { exterior: { model: "ICE", at: [0, -55, 3], yaw: 0 }, berths: [], traffic: null },
};

export default LUNAR_HIGHPORT;
