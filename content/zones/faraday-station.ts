import type { Zone } from "../../src/shared/content/types";
import type { Cupola, RoomLayout } from "../../src/shared/world";
import type { Vec3 } from "../../src/shared/protocol";
import { aim, catwalk, clear, deckRail, door, EAST, LINK_CEILING, NORTH, onProp, prop, respawnPad, shared, SOUTH, WEST, wall } from "../../src/shared/layout-kit";
import { STARTER_HULL } from "../ships";
import { leg, STOP } from "../../src/shared/traffic-kit";

/** The Arrivals pad: where a new character stands first, a beam down lands, and the station's one transporter pad for beaming up. */
const ARRIVALS_PAD: Vec3 = [-2, 0, -5.5];

/**
 * Earth windows: Earth hangs straight below the decks, so they run to the floor and their lowest panes lean out at the
 * foot (WindowSpan `lean`): to 0.98 m out from the floor's edge, inside Faraday's window dressing's shell
 * (build/space/window-view.ts: 1.1 m).
 */
const EARTH_LEAN = { knee: 1.5, out: 0.4 } as const;
/** Observation's cupola on its north wall: 2.8 m out, its lower panes sloping down to 2.6 m under the deck. */
const OBSERVATION_CUPOLA: Cupola = { out: 2.8, inset: 1.6, top: 5.6, front: 0.6, drop: 2.6, mullion: 2.2 };

/** Arrivals' departures board: its middle at the floor, behind Rosa's post and off the route to the Garden. */
const ARRIVALS_BOARD: Vec3 = [-3.4, 0, 8.85];
const RECOVERY_HOIST: Vec3 = [-5, 0, -30];
// 0.3 m east of the bay doors' middle, so the walk up Observation's west wall keeps ROOM_SIZES' 2.6 m passage.
const BERTH_CRADLE: Vec3 = [18.3, 0, -26];
const FABRICATION_PRESS: Vec3 = [-32.4, 0, -6];
const REACTOR_CRADLE: Vec3 = [0, 0, -108];
/** The Cargo Spine's floor grilles, south to north: one either side of the route at each (z), louvres above. */
const SPINE_VENT_BANKS = [-46, -51, -56, -61] as const;
/**
 * The Yard Door's middle (z) in the Garden's west wall and the Yard's east wall: centred on the Garden's wall, so its
 * blind arches fall the same either side and the cypress beds flank it in front of them.
 */
const YARD_DOOR = 28.7;

// D.1. A window span glazes the arcade bays it wholly covers, so each span runs to its outer bays' edges.
const LAYOUT: readonly RoomLayout[] = [
  {
    id: "ARRIVALS", name: "Arrivals", place: "Arrivals", kind: "room", boxPrefix: "arrivals",
    floor: { minX: -12, maxX: 12, minZ: -12, maxZ: 12, y: 0 }, ceiling: 12,
    walls: {
      north: wall([door(0, "TRANSFER_PASSAGE")]),
      south: wall([door(0, "arrivals-terrace", 6, LINK_CEILING)]),
      west: wall([door(0, "arrival-court", 4, LINK_CEILING)]),
      // Four tall arches on the sun side, run to the floor and leaning out at their foot over the drop to Earth below.
      east: wall([], [{ from: -11.5, to: 11.5, sill: 0, head: 9, mullion: 2, lean: EARTH_LEAN }]),
    },
    props: [
      // South, where a captain beamed down looks first: the departures board facing the pad, its lit face behind Rosa
      // the dispatcher before the benches, two benches facing it; the Quartermaster's post beyond the info kiosk by the
      // windows, the kiosk's lit screen on the line from the pad to him.
      prop("arrivals-board", "departureBoard", ARRIVALS_BOARD, [4.6, 6.2, 0.7], NORTH),
      ...[-4.5, -2.3].map(x => prop(`arrivals-waiting-${x}`, "bench", [x, 0, 6.2], [2, 0.5, 0.6])),
      prop("arrivals-kiosk", "kiosk", [4.6, 0, 6.4], [0.9, 2.3, 0.6], NORTH),
      respawnPad("arrivals-respawn-pad", ARRIVALS_PAD),
      // West: the stores (a lane on every side; the wall run beside them and the corner behind them stay clear), a crate
      // on the north wall, crates in the south-west corner with parts bins beside them on the south wall. The run from
      // the pad to the Court door stays open between the stores and the benches, so the door reads from the hub.
      prop("arrivals-stores", "crateStack", [-9, 0, -8], [2.4, 1.9, 2.4]),
      prop("arrivals-crate-north", "crate", [-6.4, 0, -11.1], [1.4, 1.4, 1.4]),
      // The low stack starts the shuttle-cache climb; leave a jump's run to the corner crown, not a body-width gap.
      prop("arrivals-crates-south", "crateStack", [-10.4, 0, 6.5], [2.2, 1.4, 2.2]),
      prop("arrivals-crates-corner", "crateStack", [-10.6, 0, 10.6], [2, 2.4, 2]),
      ...[-9.1, -8].map(x => prop(`arrivals-bin-${x}`, "bin", [x, 0, 11.4], [1, 0.9, 1])),
      // East, at the Earth windows' piers (the arches stay clear to the floor): planters, the outer two holding small
      // trees, so the middle arches stand clear of their canopies (the camera's boom stops short of the leaves) and a
      // player at them sees Earth below; and benches facing the view.
      ...[-6, 0, 6].map(z => prop(`arrivals-planter-${z}`, "planter", [11.25, 0, z], [1.1, 0.8, 1.6])),
      ...[-6, 6].map(z => prop(`arrivals-tree-${z}`, "tree", [11.25, 0, z], [0.6, 4.4, 0.6])),
      ...[-9, 9].map(z => prop(`arrivals-bench-${z}`, "bench", [6, 0, z], [2, 0.5, 0.6], EAST)),
      // North-east: the arrivals desk.
      prop("arrivals-desk", "console", [7, 0, -11.3], [1.4, 1.2, 0.8]),
    ],
    // From the Transfer door round the small pad medallion and past the Quartermaster to the Garden, and a spur from the Court.
    routes: [["north", [0, ARRIVALS_PAD[2] - 4], [1.3, ARRIVALS_PAD[2] - 4], [1.3, 7.5], [0, 7.5], "south"], ["west", [1.3, 0]]],
    review: [
      { at: ARRIVALS_PAD, yaw: SOUTH },
      aim([1.5, 0, -5], [ARRIVALS_BOARD[0], 3, ARRIVALS_BOARD[2]]),
      aim([-7, 0, -3], [-2, 0, 4]),
    ],
    establishing: { eye: [0, 4, -11.3], target: [-2, 2.8, 6] },
  },
  {
    id: "TRANSFER_PASSAGE", name: "Transfer Passage", place: "the Transfer Passage", kind: "room", boxPrefix: "passage",
    floor: { minX: -3, maxX: 3, minZ: -20, maxZ: -12, y: 0 }, ceiling: LINK_CEILING,
    walls: {
      north: shared([door(0, "RECOVERY_DECK")]),
      south: shared([door(0, "ARRIVALS")]),
      west: wall(),
      // 5 m (D.1: 4) onto the berth link, so the link reads as the Passage's window bay behind slim jambs (5G).
      east: wall([door(-16, "transfer-berth", 5)]),
    },
    // The bench between the west wall's planted troughs.
    props: [
      prop("passage-bench", "bench", [-2.2, 0, -16], [2, 0.5, 0.6], EAST),
    ],
    routes: [["south", "north"], ["east", [0, -16]]],
    // No combat: in from Arrivals, the berth link's Earth window through the east opening, back from the Recovery door.
    review: [
      { at: [0, 0, -13], yaw: NORTH },
      { at: [2, 0, -16], yaw: EAST },
      { at: [0, 0, -19], yaw: SOUTH },
    ],
    // Through the east opening, down the berth link to its Earth window.
    establishing: { eye: [-2.5, 3, -14.5], target: [13, 2.2, -16] },
  },
  {
    id: "RECOVERY_DECK", name: "Recovery Deck", place: "the Recovery Deck", kind: "room", boxPrefix: "recovery",
    floor: { minX: -21, maxX: 9, minZ: -40, maxZ: -20, y: 0 }, ceiling: 8,
    walls: {
      // The Cargo Spine's door, between the repair cradles: the way north to the heavy-lift wing.
      north: wall([door(0, "CARGO_SPINE")]),
      south: wall([door(0, "TRANSFER_PASSAGE")]),
      west: wall(),
      // Observation shares this wall from z −36 to −19; the remaining northern bay looks outside.
      east: wall([door(-24, "OBSERVATION")], [{ from: -39.5, to: -37, sill: 0.9, head: 6.7, mullion: 1.7 }]),
    },
    // The deck's key light (D4-P2-ROOM-LIGHT-1): its only sun came through the small north-east bay, so the floor the
    // drones are fought on lay evenly lit. A glazed roof over the south-east corner takes the 35° sun about 11 m north-
    // west, into the middle of the deck by the hoist and the west cradle, with the truss, a cable tray and a work
    // lamp throwing their shadows across the patch the Transfer door looks into.
    skylight: { minX: 0.5, maxX: 8.4, minZ: -29, maxZ: -20.6 },
    props: [
      // The hall: the hoist at the deck's middle, the repair cradles either side of the Cargo Spine's door, the charging
      // bays either side of the Transfer door and the cable reels by the east wall (the first drones are fought here,
      // in sight of the Transfer door).
      prop("recovery-hoist", "hoist", RECOVERY_HOIST, [4, 7, 6]),
      ...[-5, 5].map(x => prop(`recovery-cradle-${x}`, "cradle", [x, 0, -37], [2.6, 1.1, 2.6])),
      ...[-29.2, -31].map(z => prop(`recovery-reel-${z}`, "reel", [7.8, 0, z], [1.2, 1.1, 1.2])),
      // Charging bays in the corners either side of the Transfer door (nearer the door they squeezed the drones' spawn
      // lattice under 3 m apart); the north wall's middle is the Cargo Spine's door.
      ...[-7.2, 7.2].map(x => prop(`recovery-charger-south-${x}`, "charger", [x, 0, -20.45], [2.2, 3, 0.9], NORTH)),
      // Number Nine's garden by the west bay (the NIGHT_GARDENER adventure): Juno's seedlings replanted in old parts
      // crates along the wall, and the garden lantern it dragged down after them to keep them lit. Nine works them from
      // the bay's apron (src/shared/crew-stories.ts `nine`).
      prop("recovery-nine-crate-west", "seedlingCrate", [-10.35, 0, -20.5], [0.9, 0.5, 0.8], NORTH),
      prop("recovery-nine-crate-east", "seedlingCrate", [-9.2, 0, -20.5], [0.9, 0.42, 0.7], NORTH),
      prop("recovery-nine-crate-front", "seedlingCrate", [-10.3, 0, -22.6], [0.8, 0.46, 0.6], NORTH),
      prop("recovery-nine-lantern", "lamp", [-9.5, 0, -22.6], [.5, 2.9, .5]),
      prop("recovery-crate-east", "crateStack", [8.2, 0, -33], [1.4, 1.8, 1.2]),
      // The deck crews' sidearm locker against the north wall by their own cradle, the east one, which no drone works:
      // its carcass, shelves and cases here, its doors the quest container RECOVERY_LOCKER's chest model
      // (content/zones/faraday-station.ts) at this spot and turn.
      prop("recovery-crew-locker", "recoveryLocker", [7.8, 0, -39.7], [0.9, 2, 0.5]),
      // The west work floor, through the hall's wide west side. South, the parts store on the wall (the drone tech's
      // spares on its shelves) and the sorting line's belt in front of it, running west from the store's end with the
      // salvage the strays have pulled out riding it loose, to drop off its head into the bin under it; the last full
      // bin waits beside that one.
      ...[-12.6, -15.8, -19].map((x, i) => prop(`recovery-rack-store-${i + 1}`, "rack", [x, 0, -20.45], [3, 2.6, 0.9], NORTH)),
      prop("recovery-sorting-belt", "conveyor", [-15.4, 0, -26], [1.4, 0.9, 8], EAST),
      prop("recovery-belt-salvage-1", "salvage", [-13.4, 0.9, -26], [1, 0.2, 0.8]),
      prop("recovery-belt-salvage-2", "salvage", [-17.5, 0.9, -26], [0.9, 0.2, 0.8]),
      ...[-26, -24.85].map(z => prop(`recovery-bin-${z}`, "bin", [-19.95, 0, z], [1, 0.6, 1])),
      // The stripped drones' shipping crates stacked by the belt's tail, waiting their turn, and a stack where the hall
      // opens west, which the strays circle: cover and a silhouette to fight round.
      prop("recovery-stack-tail", "crateStack", [-19.8, 0, -23.2], [1.8, 1.8, 1.6]),
      prop("recovery-stack-mouth", "crateStack", [-10.6, 0, -30.2], [2, 2.2, 1.8]),
      // North, the drone bay along the wall: cradles and stripped drones on trestles, a rack of spares at the hall's end,
      // two reels of copper drawn off the drones and the floor before them open for the work.
      prop("recovery-rack-bay", "rack", [-8.5, 0, -39.55], [3, 2.6, 0.9], SOUTH),
      prop("recovery-cradle--15.8", "cradle", [-15.8, 0, -37], [2.6, 1.1, 2.6]),
      prop("recovery-trestle-west", "droneTrestle", [-19.4, 0, -38.7], [2.2, 1, 1.5]),
      prop("recovery-trestle-east", "droneTrestle", [-12.3, 0, -38.7], [2.2, 1, 1.5]),
      prop("recovery-trestle-wall", "droneTrestle", [-19.6, 0, -34.4], [2.2, 1, 1.5], EAST),
      ...[-17.8, -16.2].map(x => prop(`recovery-reel-bay-${x}`, "reel", [x, 0, -30.2], [1.2, 1.1, 1.2])),
    ],
    // From the Transfer door to the Observation door, and north through the deck to the Cargo Spine.
    routes: [["south", [0, -24], "east"], ["north", [0, -24]]],
    review: [
      aim([1.5, 0, -22], [-6, 0, -29]),
      aim([-9.5, 0, -29], [-17, 0, -34.5]),
      aim([-9, 0, -27.5], [-18, 0, -24.5]),
      aim([3, 0, -28], [-3, 0, -38]),
      aim([1, 0, -27], RECOVERY_HOIST),
    ],
    establishing: { eye: [1.5, 4.2, -20.6], target: [-8, 2.4, -30] },
  },
  {
    id: "OBSERVATION", name: "Observation", place: "Observation", kind: "room", boxPrefix: "observation",
    floor: { minX: 9, maxX: 27, minZ: -36, maxZ: -19, y: 0 }, ceiling: 9,
    walls: {
      west: shared([door(-24, "RECOVERY_DECK")]),
      // The berth link's door stands in the corner, between this room's west wall and the link's east wall.
      south: wall([door(11.25, "transfer-berth", 3.5)]),
      // The cupola: Earth below through its lower panes, behind the observation rail.
      north: wall([{ along: 18, width: 12, height: 6.5, to: "SPACE", cupola: OBSERVATION_CUPOLA }]),
      // The bay doors, closed on the station, under a clerestory onto the sun.
      east: wall([{ along: -26, width: 9, height: 6.5, to: "SPACE", door: "BERTH_BAY" }],
        [{ from: -35.5, to: -19.5, sill: 7, head: 8.6, mullion: 1.6 }]),
    },
    props: [
      prop("observation-berth-cradle", "strayedBerthCradle", BERTH_CRADLE, [12, 1.6, 7]),
      prop("observation-console", "console", [15.5, 0, -21.2], [1.4, 1.2, 0.8]),
      prop("observation-rail", "rail", [18, 0, -35.45], [16, 1.1, 0.1]),
      clear("observation-fuel-lines", "pipeRun", [20, 5.2, -19.35], [12, 0.35, 0.3]),
      // Tool crates against the west wall, along the window rail, by the bay door and at the apron's east end.
      prop("observation-tool-crate-west", "crate", [9.98, 0, -27.6], [0.8, 0.55, 0.6], EAST),
      prop("observation-tool-crate-corner", "crate", [10.4, 0, -34.8], [0.8, 0.55, 0.6]),
      prop("observation-tool-crate-rail", "crate", [15.6, 0, -34.8], [0.8, 0.55, 0.6]),
      prop("observation-tool-crate-bay", "crate", [26.35, 0, -33.6], [0.8, 0.55, 0.6], EAST),
      prop("observation-tool-crate-stock", "crate", [25.9, 0, -20.2], [0.8, 0.55, 0.6]),
      // Owen Pike's console against the west wall at the viewing aisle's end, beside his post.
      prop("observation-shipwright-console", "console", [9.6, 0, -33.2], [2, 1.2, 0.9], EAST),
    ],
    // Boarding stays south of the cradle; the west approach also feeds a broad northern viewing aisle.
    routes: [["west", [10.3, -24], [10.3, -20.5], [14.6, -20.5]], ["south", [11.25, -20.5]],
      [[10.5, -24], [10.5, -32.5], [24.5, -32.5]]],
    review: [
      { at: [11.3, 0, -26.5], yaw: NORTH },
      { at: [18, 0, -31.8], yaw: NORTH },
      { at: [10.5, 0, -24], yaw: EAST },
    ],
    establishing: { eye: [11.3, 3.8, -19.4], target: [22, 2, -28] },
  },
  {
    id: "FABRICATION_COURT", name: "Fabrication Court", place: "the Fabrication Court", kind: "room", boxPrefix: "fabrication",
    floor: { minX: -36, maxX: -18, minZ: -9, maxZ: 19, y: 0 }, ceiling: 8,
    walls: {
      north: wall(),
      // The south wall is open onto the Cutting Yard but for a jamb each side: the court's glazing moved to the yard's south wall.
      south: wall([door(-27, "CUTTING_YARD", 17, 6.5)]),
      east: wall([door(0, "arrival-court", 4, LINK_CEILING)]),
      west: wall([door(3, "fabrication-assembly", 6)]),
    },
    props: [
      // The press in the north-west corner, deep in from the Arrivals door, its tool storage and a stock rack east of it.
      prop("fabrication-press", "fabricatorPress", FABRICATION_PRESS, [4, 4, 3]),
      // A cutting table in from the Arrivals door, worked from its west end, clear of the way in.
      prop("fabrication-cutting-table", "cuttingTable", [-23.4, 0, -4.75], [3.4, 0.95, 1.5]),
      ...[-27.5, -22].map(x => prop(`fabrication-rack-${x}`, "rack", [x, 0, -8.35], [3, 2.6, 0.9])),
      prop("fabrication-bin--24.1", "bin", [-24.1, 0, -7.9], [1, 0.9, 1]),
      // The welding bench north of the alcove door, stock crates on the east wall, and the shop's status desk on the
      // west wall's pier south of the alcove door.
      prop("fabrication-welding", "weldingBench", [-35.45, 0, -4.2], [2.4, 1, 1], EAST),
      prop("fabrication-crates-east", "crateStack", [-19, 0, -5.4], [1.6, 1.7, 2.2]),
      prop("fabrication-desk", "console", [-35.35, 0, 6.75], [1.4, 1.2, 0.8], EAST),
      // The fabrication terminal (economy.ts) between the cutting table and the stock crates, worked from the south.
      prop("fabrication-terminal", "fabricationTerminal", [-20.5, 0, -4.35], [1, 1.55, 0.7]),
      // The stock lay-down south of the alcove door, where plate comes in for the press: two pallets of sheet on the west
      // wall, the scrap skip beside them; crates and bins on the east wall's side, the lane between left open.
      prop("fabrication-plates-a", "plateStack", [-35.05, 0, 10.2], [2.6, 0.8, 1.3], EAST),
      prop("fabrication-plates-b", "plateStack", [-35.05, 0, 13.7], [2.6, 0.7, 1.3], EAST),
      prop("fabrication-scrap", "scrapBin", [-35.1, 0, 17.2], [1.4, 1.0, 1.0], EAST),
      prop("fabrication-crates-south", "crateStack", [-18.95, 0, 12], [1.6, 1.7, 2.2]),
      ...[15.4, 16.6].map(z => prop(`fabrication-bin-east-${z}`, "bin", [-18.65, 0, z], [1, 0.9, 1])),
    ],
    // From the Arrivals door across the floor to the press's apron, east of the welding bay.
    routes: [["east", [-31.6, 0], [-31.6, -3.8]]],
    review: [
      { at: [-25, 0, 0], yaw: WEST },
      aim([-27, 0, 3], [-23.4, 0, -4.75]),
      aim([-23, 0, 1.5], FABRICATION_PRESS),
      // South past the alcove door to the stock lay-down and on through the open wall to the hull on its jig, and back
      // from the yard's mouth across the stock to the press and the welding bench.
      aim([-27, 0, 7], [-29, 0, 30]),
      aim([-24, 0, 17.5], [-33, 0, -4]),
    ],
    establishing: { eye: [-18.6, 3.8, 0], target: [-29, 2, -4] },
  },
  {
    // The cutters' yard south of the Court, through nearly the Court's whole south wall: the stolen Faraday parts being built into a
    // ship (the flight computer's order) on a jig under a hoist, Adam's bench, a cutting table with sheet and offcuts, stock on the
    // wall racks, the glazing the Court gave up on the south wall. The Garden Terrace (x -16..16) stands east of it, through
    // the Yard Door, the diverted irrigation line coming through over the door to the jig's coolant drum.
    id: "CUTTING_YARD", name: "Cutting Yard", place: "the Cutting Yard", kind: "room", boxPrefix: "cutting",
    floor: { minX: -40, maxX: -18, minZ: 19, maxZ: 41, y: 0 }, ceiling: 8,
    walls: {
      north: shared([door(-27, "FABRICATION_COURT", 17, 6.5)]),
      south: wall([], [{ from: -39.5, to: -18.5, sill: 0.9, head: 6.5, mullion: 2 }]),
      west: wall(), east: wall([door(YARD_DOOR, "yard-door", 4, LINK_CEILING)]),
    },
    props: [
      // The half-built hull on its jig, broadside to the Court's opening.
      prop("cutting-jig", "jigHull", [-27, 0, 30], [9, 3.4, 6.6]),
      // Adam Sol's bench on the west wall in from the Court, under the tool board; a cutting table in the south-east
      // corner; sheet pallets and scrap skips by both; finished plate waits by the jig's tail.
      prop("cutting-bench", "bench", [-39.1, 0, 23.2], [2.4, 1, 1.2], EAST),
      prop("cutting-table-east", "cuttingTable", [-19, 0, 37.6], [3.4, 0.95, 1.5], EAST),
      prop("cutting-plates-west", "plateStack", [-38.9, 0, 28.2], [2.6, 0.8, 1.3], EAST),
      prop("cutting-plates-east", "plateStack", [-19, 0, 22.5], [2.6, 0.8, 1.3], EAST),
      prop("cutting-plates-jig", "plateStack", [-35.6, 0, 31.6], [2.6, 0.6, 1.3], EAST),
      prop("cutting-scrap-west", "scrapBin", [-36.8, 0, 20.5], [1.4, 1, 1], 0),
      prop("cutting-scrap-east", "scrapBin", [-19, 0, 34.6], [1.4, 1, 1], EAST),
      // The stolen freight waiting in the south-west corner, and the cable reel feeding the jig.
      prop("cutting-freight-a", "crateStack", [-38.6, 0, 38.3], [2.2, 2.2, 2]),
      prop("cutting-freight-b", "crateStack", [-35.7, 0, 39.6], [1.6, 1.4, 1.4]),
      prop("cutting-reel", "reel", [-33.2, 0, 38.6], [1.2, 1.1, 1.2]),
    ],
    routes: [],
    review: [
      aim([-29, 0, 20.5], [-28, 0, 31]),
      aim([-24, 0, 22], [-20, 0, 36]),
      aim([-36, 0, 38.5], [-31, 0, 24]),
      aim([-30, 0, 39.5], [-28, 0, 26]),
      // Past the hull's tail to the Yard Door, the garden's light through it and the diverted line over it.
      aim([-31.5, 0, 35.5], [-16, 3, YARD_DOOR]),
    ],
    establishing: { eye: [-20.5, 3.8, 17.6], target: [-30, 1.8, 30.5] },
  },
  {
    id: "GARDEN_TERRACE", name: "Garden Terrace", place: "the Garden Terrace", kind: "room", boxPrefix: "garden",
    floor: { minX: -16, maxX: 16, minZ: 16, maxZ: 41.4, y: 0 }, ceiling: 14,
    walls: {
      north: wall([door(0, "arrivals-terrace", 6, LINK_CEILING)]),
      // The Yard Door into the Cutting Yard, between the cypress beds, half-way down the west side.
      west: wall([door(YARD_DOOR, "yard-door", 4, LINK_CEILING)]),
      // Glazed arcades: the arches' crowns stop at the head, solid wall above.
      east: wall([], [{ from: 16, to: 40, sill: 0.6, head: 10.5, mullion: 2 }]),
      south: wall([], [{ from: -16, to: 16, sill: 0.6, head: 10.5, mullion: 2 }]),
    },
    // Glazed roof on a graphite truss over the sun side: at 35° the sun through it lands ~20 m north-west, so it
    // lights the terrace in from the door and throws the ribs' shadows across it.
    skylight: { minX: -4, maxX: 15, minZ: 27, maxZ: 39 },
    // One broad tree west of the water, a smaller eastern companion and a distant arcade tree. Juno's eastern
    // worksite stays open from the door; the asymmetric crowns leave the central route and pull lines readable.
    props: [
      prop("garden-tree-west", "tree", [-4.5, 0, 27], [1.05, 8, 1.05]),
      prop("garden-tree-east", "tree", [4.5, 0, 26], [.65, 4.4, .65]),
      prop("garden-tree-south", "tree", [7, 0, 36], [.8, 5.6, .8]),
      prop("garden-bed-tree-west", "bed", [-4.5, 0, 27], [2.8, .45, 2.6]),
      prop("garden-bed-tree-south", "bed", [7, 0, 36], [2.2, .45, 2.2]),
      // Juno's pit, beside her bench: Number Nine digs its seedlings out (build/station/props/bed.ts, `-dug`).
      prop("garden-bed-tree-east-dug", "bed", [4.5, 0, 26], [1.8, .45, 1.8]),
      prop("garden-bed-west-north", "bed", [-15.2, 0, 23.5], [1.6, .45, 3.4]),
      prop("garden-bed-west-south", "bed", [-15.2, 0, 33.9], [1.6, .45, 3.4]),
      ...[-12.8, -6.4, 6.4, 12.8].map(x => prop(`garden-planter-${x}`, "planter", [x, 0, 40.9], [2.4, .8, 1])),
      prop("garden-potting-bench", "bench", [9.3, 0, 21], [2.2, .95, .8], EAST),
      prop("garden-bench-west", "bench", [-15.1, 0, 38.9], [2, .5, .6], EAST),
      prop("garden-crate", "crate", [11.8, 0, 21.5], [1, 1, 1]),
      prop("garden-lamp-juno", "lamp", [9.3, 0, 23.3], [.5, 2.9, .5]),
      // Lanterns along the walks under the skylight, where no pendant hangs.
      ...([[1, 31.5], [10.5, 29], [11, 36.5]] as const).map(([x, z], i) => prop(`garden-lamp-walk-${i + 1}`, "lamp", [x, 0, z], [.5, 2.9, .5])),
      // Edge clusters: planters along the east arcade, benches under the north wall's troughs.
      ...[25, 31].map(z => prop(`garden-planter-east-${z}`, "planter", [15.5, 0, z], [1, .8, 3.6])),
      ...[-8.2, 10].map(x => prop(`garden-bench-north-${x}`, "bench", [x, 0, 16.35], [2, .5, .6])),
      // The door from the terrace: a planted cypress either side.
      ...[-4.1, 4.1].map(x => prop(`garden-planter-door-${x}`, "planter", [x, 0, 16.6], [1.2, .8, 1])),
      // The irrigation line along the west wall, either side of the Yard Door, each run ending in a pier beside it; the
      // branch the cutters tapped off it over the door is the room's drawing (build/station/rooms/garden-terrace.ts).
      ...([[16, 26], [31.4, 41.4]] as const).map(([from, to]) =>
        clear(`garden-irrigation-${from}`, "pipeRun", [-16.25, 3.4, (from + to) / 2], [.2, .2, to - from])),
      // The irrigation's shut-off valves among the sprayers, each worked from its front (+z).
      prop("garden-valve-west", "irrigationValve", [-15.3, 0, 36.5], [.6, 1.2, .7], EAST),
      prop("garden-valve-south", "irrigationValve", [3, 0, 40.6], [.6, 1.2, .7], NORTH),
      prop("garden-valve-east", "irrigationValve", [15.3, 0, 36.2], [.6, 1.2, .7], WEST),
    ],
    // From the door to Juno's apron.
    routes: [["north", [0, 21], [7.5, 21]]],
    review: [
      // Beside the water channel's head, not on it.
      aim([2.2, 0, 22.5], [0, 0, 41.4]),
      { at: [6, 0, 24], yaw: WEST },
      aim([1, 0, 23], [8.1, 0, 21]),
      // Across the west lawn to the Yard Door between the cypress beds, the cutters' branch over it.
      aim([-8.5, 0, 31.5], [-16, 3, YARD_DOOR]),
    ],
    establishing: { eye: [0, 3.5, 16.5], target: [0, 1, 32] },
  },
  // The north wing: the Cargo Spine north from the Recovery Deck, the Heavy Lift Bay, and
  // the Reactor Heart north of the bay, on one axis, so the Heart's warm glow reads through two doors from the Spine.
  {
    id: "CARGO_SPINE", name: "Cargo Spine", place: "the Cargo Spine", kind: "room", boxPrefix: "spine",
    floor: { minX: -6, maxX: 4, minZ: -66, maxZ: -40, y: 0 }, ceiling: 7,
    walls: {
      south: shared([door(0, "RECOVERY_DECK")]),
      north: shared([door(0, "HEAVY_LIFT_BAY")]),
      // The conveyor's wall: its blind arches are the purge louvres.
      west: wall(),
      // Out over the sun side between the crate stacks, through the middle of the run.
      east: wall([], [{ from: -59, to: -47, sill: 1.1, head: 5.2, mullion: 1.6 }]),
    },
    props: [
      // The conveyor down the west wall, a crate riding it at either end: a raised lane to run along.
      prop("spine-conveyor", "conveyor", [-5.05, 0, -53], [1.4, 0.9, 23]),
      prop("spine-conveyor-crate-south", "crate", [-5.05, 0.9, -47.5], [1.1, 1, 1.1]),
      prop("spine-conveyor-crate-north", "crate", [-5.05, 0.9, -58.6], [1, 1, 1.2]),
      // Stacks to climb on the east side, either side of the window and at its middle.
      prop("spine-stack-south", "crateStack", [2.95, 0, -43.6], [2, 2.4, 1.8]),
      prop("spine-crate-east", "crate", [3.25, 0, -53], [1.4, 1.4, 1.4]),
      prop("spine-stack-north", "crateStack", [2.95, 0, -62], [2, 2.6, 2.2]),
      // The window-side freight step keeps the inspection crate reachable; a shipment case sits on top.
      prop("spine-window-step", "crate", [2.5, 0, -49.5], [0.7, 0.6, 0.7], Math.PI / 2),
      // The purge banks: a flush grille either side of the route (`spine-vent-<bank>-<side>`, bank 1 southmost).
      ...SPINE_VENT_BANKS.flatMap((z, i) => (["west", "east"] as const).map(side =>
        clear(`spine-vent-${i + 1}-${side}`, "vent", [side === "west" ? -1.125 : 1.125, 0, z], [1.35, 0.02, 1.2]))),
    ],
    routes: [["south", "north"]],
    review: [
      { at: [0, 0, -42], yaw: NORTH },
      aim([1.4, 0, -48.5], [-2, 0, -60]),
      aim([1.3, 0, -44], [-3, 0.9, -55]),
    ],
    establishing: { eye: [1.2, 3.6, -40.7], target: [-0.5, 1.8, -62] },
  },
  {
    id: "HEAVY_LIFT_BAY", name: "Heavy Lift Bay", place: "the Heavy Lift Bay", kind: "room", boxPrefix: "lift",
    floor: { minX: -14, maxX: 14, minZ: -96, maxZ: -66, y: 0 }, ceiling: 16,
    walls: {
      south: wall([door(0, "CARGO_SPINE")]),
      north: wall([door(0, "REACTOR_HEART", 6, 7)]),
      // The loading lock: a wide opening onto the Freight Lock, 12 m across and 7 m high (the camera's boom clears it).
      west: wall([door(-81, "FREIGHT_LOCK", 12, 7)]),
      // Tall arches the whole length of the sun side, the catwalk crossing them.
      east: wall([], [{ from: -95.5, to: -66.5, sill: 1.2, head: 11.5, mullion: 2.6 }]),
    },
    props: [
      // Two gantry cranes on runways along the long walls; the north one is the console's.
      clear("lift-crane-south", "crane", [0, 8.6, -81.5], [27.6, 3.2, 3.2]),
      clear("lift-crane-north", "crane", [0, 8.6, -90.5], [27.6, 3.2, 3.2]),
      // The catwalk: the long walls' runs (the west one broken over the lock's opening, each piece with a stack to climb and
      // a rail across its end) and a stub along the north wall from each to the Reactor door.
      catwalk("lift-catwalk-west-north", -12.9, -91.8, 8.4, EAST),
      catwalk("lift-catwalk-west-south", -12.9, -70.2, 8.4, EAST),
      catwalk("lift-catwalk-east", 12.9, -81, 30, WEST),
      ...[-1, 1].map(s => catwalk(`lift-catwalk-north-${s < 0 ? "west" : "east"}`, s * 7.9, -94.9, 7.8, SOUTH)),
      // Rails along every inner edge, open only where a climbing stack meets the deck, and across each stub's and piece's end.
      deckRail("lift-rail-west-north-a", -11.85, -93.8, -92.5, true),
      deckRail("lift-rail-west-north-b", -11.85, -89.9, -87.65, true),
      deckRail("lift-rail-west-north-end", -87.6, -13.9, -11.9, false),
      deckRail("lift-rail-west-south-a", -11.85, -74.35, -72.9, true),
      deckRail("lift-rail-west-south-b", -11.85, -70.3, -66, true),
      deckRail("lift-rail-west-south-end", -74.4, -13.9, -11.9, false),
      deckRail("lift-rail-east-north", 11.85, -93.8, -79.3, true),
      deckRail("lift-rail-east-south", 11.85, -76.7, -66, true),
      ...[-1, 1].flatMap(s => {
        const side = s < 0 ? "west" : "east", [inner, outer] = [s * 4.1, s * 11.8];
        return [
          deckRail(`lift-rail-north-${side}`, -93.85, Math.min(inner, outer), Math.max(inner, outer), false),
          deckRail(`lift-rail-north-${side}-end`, s * 4.05, -96, -93.8, true),
        ];
      }),
      prop("lift-stack-west", "crateStack", [-10.5, 0, -71.6], [2.4, 2.7, 2.2]),
      prop("lift-stack-east", "crateStack", [10.5, 0, -78], [2.4, 2.7, 2.2]),
      prop("lift-stack-northwest", "crateStack", [-10.5, 0, -91.2], [2.4, 2.7, 2.2]),
      // Two staging islands: cable work beside its freight, then a sorting bin and module. The central route,
      // climbing stacks, the east wall's loader walk and both contacts' aprons remain open.
      prop("lift-freight-south", "crate", [-4.4, 0, -72.8], [1.7, 1.2, 1.5]),
      prop("lift-cable-south", "reel", [-7, 0, -72], [1.2, .9, 1.2]),
      prop("lift-freight-middle", "crate", [6.7, 0, -80.5], [2, 1.4, 1.8]),
      prop("lift-tools-middle", "bin", [8.5, 0, -81.2], [.9, .8, .9]),
      // Freight queued for the south crane in the east half of its landing zone, in its own hatched bay: clear of the
      // central route and the east welders' approach.
      prop("lift-freight-queue", "crateStack", [3.6, 0, -83.2], [2.4, 1.6, 2]),
      // The crane console on its stepped deck under the north crane, facing north up the bay.
      prop("lift-console-deck", "consoleDeck", [7, 0, -89.5], [6, 0.6, 4.4]),
      prop("lift-crane-console", "craneConsole", [7, 0.6, -91.1], [3, 1.3, 1]),
      // Iko's foreman's desk, in from the Spine door.
      prop("lift-foreman-desk", "console", [7, 0, -70.6], [1.8, 1.2, 0.9]),
      // Iko's supply locker on the south wall east of the Spine door, and his fabrication terminal east of his desk.
      prop("lift-supply-locker", "supplyLocker", [4.4, 0, -66.36], [1.4, 2.1, 0.6], NORTH),
      prop("lift-fabricator", "fabricationTerminal", [9.4, 0, -70.6], [1, 1.55, 0.7]),
      // Hedda Lark's reactor monitor bank on the west wall north of the lock's opening, beside her post.
      prop("lift-reactor-monitor", "console", [-13.4, 0, -88.6], [2, 1.2, 0.9], EAST),
    ],
    // Straight through from the Spine to the Reactor, with spurs to Iko, to the console deck and west to the lock.
    routes: [["south", "north"], [[0, -69.3], [5.6, -69.3]], [[0, -89.5], [3.6, -89.5]], [[0, -81], "west"]],
    review: [
      { at: [0, 0, -68.5], yaw: NORTH },
      aim([3.5, 0, -74], [-8, 0, -86]),
      aim([-1, 0, -80], [7, 1, -90]),
      // Back to the Spine door across the open floor in from it.
      aim([0, 0, -78], [-1.5, 0, -67]),
      // West along the lane into the Freight Lock.
      aim([-4, 0, -80.5], [-26, 2, -83]),
    ],
    establishing: { eye: [0, 4.2, -66.6], target: [1, 7, -86] },
  },
  // The Freight Lock: the bay's annex through its wide west opening, where the stolen parts wait for the ship. A launch lane
  // runs from the opening to the inner hangar doors on the west wall (closed, drawn in its middle bays), with pallets in
  // hatched bays either side; the weld bay under the monorail hoist at the north-west, the ballast cell cages along the north
  // wall, the welding bench and its plate and cable stock on the south wall and the stock yard at the south-east. 936 m²:
  // the hangar doors stand 36 m down the lane from the opening, past the weld bay.
  {
    id: "FREIGHT_LOCK", name: "Freight Lock", place: "the Freight Lock", kind: "room", boxPrefix: "freight",
    floor: { minX: -50, maxX: -14, minZ: -94, maxZ: -68, y: 0 }, ceiling: 12,
    walls: {
      east: shared([door(-81, "HEAVY_LIFT_BAY", 12, 7)]),
      west: wall(), north: wall(), south: wall(),
    },
    props: [
      // The weld bay: the hull module the welders work, a second slung over it from the monorail hoist that runs out toward the doors.
      clear("freight-hoist", "freightHoist", [-29.5, 0, -89.6], [16, 12, 1.2]),
      prop("freight-hull-module", "crate", [-29.5, 0, -89.6], [2.6, 1.5, 1.6]),
      // The ballast cell cages along the north wall, the loaders turning before them.
      prop("freight-cell-cage-west", "partsCage", [-22.2, 0, -91.8], [4, 3, 3.2]),
      prop("freight-cell-cage-east", "partsCage", [-16.8, 0, -91.8], [4, 3, 3.2]),
      // The hangar doors' freight, either side of the lane's end, and the staging bays waiting to go out through them: a
      // stack and a pallet of ingots on the north side, a cage of the next ballast cells and a crate on the south.
      prop("freight-door-stack", "crateStack", [-47, 0, -87], [2.4, 2.2, 2.2]),
      prop("freight-door-pallet", "ingotPallet", [-47, 0, -75.2], [2.4, 1.3, 2]),
      prop("freight-staging-stack", "crateStack", [-42.4, 0, -91.8], [2.4, 2.2, 2.2]),
      prop("freight-staging-pallet", "ingotPallet", [-38.8, 0, -91.9], [2.4, 1.3, 2]),
      prop("freight-staging-cage", "partsCage", [-43, 0, -70.4], [4, 3, 3.2]),
      prop("freight-staging-crate", "crate", [-39.2, 0, -70.3], [1.4, 1.4, 1.4]),
      // The welding bench on the south wall with its cable and plate stock.
      prop("freight-welding-bench", "weldingBench", [-32.2, 0, -68.6], [2.4, 1, 1], NORTH),
      prop("freight-cable-reel", "reel", [-35.8, 0, -70.3], [1.2, .9, 1.2]),
      prop("freight-plate-stock", "plateStack", [-26, 0, -69.8], [2.6, 0.8, 1.3]),
      prop("freight-bench-bin", "bin", [-23.3, 0, -69.2], [.9, .8, .9]),
      // The stock yard at the south-east, a manifest board marking it for the bay.
      prop("freight-stock-stack", "crateStack", [-21, 0, -70.6], [2.2, 1.8, 2]),
      prop("freight-stock-pallet", "ingotPallet", [-16.8, 0, -70.4], [2.4, 1.3, 2]),
      prop("freight-manifest-board", "manifestBoard", [-14.73, 0, -71.4], [2.8, 2.4, 0.36], WEST),
    ],
    // In through the opening along the lane to the weld bay's and the doors' freight.
    routes: [["east", [-31.5, -81]]],
    review: [
      { at: [-15.5, 0, -81], yaw: WEST },
      aim([-25, 0, -80.5], [-30.5, 1.8, -88]),
      aim([-21, 0, -79], [-49, 3.5, -82]),
      aim([-17, 0, -77.5], [-27, 1, -70]),
      aim([-36, 0, -79], [-48, 2, -86]),
    ],
    establishing: { eye: [-15.4, 4.2, -81], target: [-36, 3.2, -84] },
  },
  {
    id: "REACTOR_HEART", name: "Reactor Heart", place: "the Reactor Heart", kind: "room", boxPrefix: "reactor",
    floor: { minX: -12, maxX: 12, minZ: -120, maxZ: -96, y: 0 }, ceiling: 14,
    walls: {
      south: shared([door(0, "HEAVY_LIFT_BAY", 6, 7)]),
      north: wall(), west: wall(),
      // A clerestory on the sun side, over the cooling ribs.
      east: wall([], [{ from: -119.5, to: -96.5, sill: 8.6, head: 12.2, mullion: 1.6 }]),
    },
    // The Heart in its cradle at the middle (lifted out in the finale), coolant pumps in the corners, where the ring's
    // squinches turn the square to an octagon overhead; low stacks either side for cover.
    props: [
      prop("reactor-core-cradle", "coreCradle", REACTOR_CRADLE, [5.2, 2.2, 5.2]),
      ...[-1, 1].flatMap(sx => [-1, 1].map(sz => prop(`reactor-pump-${sz < 0 ? "north" : "south"}-${sx < 0 ? "west" : "east"}`,
        "coolantPump", [sx * 10.3, 0, sz < 0 ? -118.3 : -98.2], [3.2, 4.4, 3.2]))),
      ...[-1, 1].map(s => prop(`reactor-stack-${s < 0 ? "west" : "east"}`, "crateStack", [s * 10.3, 0, -108], [1.8, 1.8, 2.4])),
    ],
    // From the door to the ring walkway's outer edge before the cradle.
    routes: [["south", [0, -101.1]]],
    review: [
      { at: [0, 0, -98.5], yaw: NORTH },
      aim([6, 0, -101], [-3, 0, -116]),
      aim([2.5, 0, -100.5], [0, 2, -108]),
    ],
    establishing: { eye: [0, 4.2, -96.7], target: [0, 2.8, -110] },
  },
  // Links. The three short connectors run straight between their rooms' doors (open ends); the berth link is a small
  // room with the Passage's Earth window at its end (decision 45); the alcove belongs to the Court.
  {
    id: "arrivals-terrace", name: "Arrivals Terrace", place: "the Arrivals Terrace", kind: "link", boxPrefix: "arrivals-terrace", drawnWith: "ARRIVALS",
    floor: { minX: -3, maxX: 3, minZ: 12, maxZ: 16, y: 0 }, ceiling: LINK_CEILING,
    walls: {
      north: wall([door(0, "ARRIVALS", 6, LINK_CEILING)]),
      south: wall([door(0, "GARDEN_TERRACE", 6, LINK_CEILING)]),
      west: wall(), east: wall(),
    },
    props: [], routes: [["north", "south"]], review: [],
  },
  {
    id: "arrival-court", name: "Arrival Court", place: "the Arrival Court", kind: "link", boxPrefix: "arrival-court", drawnWith: "FABRICATION_COURT",
    floor: { minX: -18, maxX: -12, minZ: -2, maxZ: 2, y: 0 }, ceiling: LINK_CEILING,
    walls: {
      west: wall([door(0, "FABRICATION_COURT", 4, LINK_CEILING)]),
      east: wall([door(0, "ARRIVALS", 4, LINK_CEILING)]),
      north: wall(), south: wall(),
    },
    props: [], routes: [["east", "west"]], review: [],
  },
  {
    // Through the two rooms' walls between the Garden and the Yard, on the Yard's deck.
    id: "yard-door", name: "Yard Door", place: "the Yard Door", kind: "link", boxPrefix: "yard-door", drawnWith: "CUTTING_YARD",
    floor: { minX: -18, maxX: -16, minZ: YARD_DOOR - 2, maxZ: YARD_DOOR + 2, y: 0 }, ceiling: LINK_CEILING,
    walls: {
      west: wall([door(YARD_DOOR, "CUTTING_YARD", 4, LINK_CEILING)]),
      east: wall([door(YARD_DOOR, "GARDEN_TERRACE", 4, LINK_CEILING)]),
      north: wall(), south: wall(),
    },
    props: [], review: [],
  },
  {
    id: "transfer-berth", name: "Berth Link", place: "the Berth Link", kind: "link", boxPrefix: "transfer-berth", drawnWith: "TRANSFER_PASSAGE",
    floor: { minX: 3, maxX: 13, minZ: -19, maxZ: -13, y: 0 }, ceiling: LINK_CEILING,
    walls: {
      west: shared([door(-16, "TRANSFER_PASSAGE", 5)]),
      north: shared([door(11.25, "OBSERVATION", 3.5)]),
      east: wall([], [{ from: -18.5, to: -13.5, sill: 1, head: 5.5, mullion: 1.5 }]),
      south: wall(),
    },
    // Planters at the corners it opens from the Passage by; at the Earth window's end a rail across it, and a small tree
    // in the south-east corner framing it with a bench along the south wall hard against its planter, so no dead-end
    // slot opens between them to catch a player walking south from the Observation door toward Arrivals.
    props: [
      ...[-17.95, -13.55].map(z => prop(`transfer-berth-planter-${z}`, "planter", [4, 0, z], [0.9, 0.8, 0.9])),
      prop("transfer-berth-rail", "rail", [12.8, 0, -16.25], [3.9, 1.05, 0.1], EAST),
      prop("transfer-berth-bench", "bench", [10.6, 0, -13.6], [2, 0.5, 0.6], NORTH),
      prop("transfer-berth-planter", "planter", [12.3, 0, -13.65], [1.1, 0.8, 1.1]),
      prop("transfer-berth-tree", "tree", [12.3, 0, -13.65], [0.5, 3.8, 0.5]),
    ],
    routes: [["west", [11.25, -16], "north"]],
    review: [],
  },
  {
    id: "fabrication-assembly", name: "Shears Alcove", place: "the Shears Alcove", kind: "link", boxPrefix: "fabrication-assembly", drawnWith: "FABRICATION_COURT",
    floor: { minX: -45, maxX: -36, minZ: -3, maxZ: 9, y: 0 }, ceiling: 6,
    walls: {
      east: shared([door(3, "FABRICATION_COURT", 6)]),
      west: wall(), north: wall(), south: wall(),
    },
    props: [prop("fabrication-assembly-dais", "dais", [-43.6, 0, 3], [2, 0.5, 4])],
    review: [],
  },
];

export const FARADAY_STATION: Zone = {
  id: "FARADAY_STATION",
  name: "Faraday Station",
  levels: [1, 4],
  peaceful: true,
  hub: true,
  // Each connector belongs to the place of the room that draws it (its `drawnWith`), whose look it shares.
  areas: [
    { id: "ARRIVALS", name: "Arrivals", anchor: [0, 0, 0], rooms: ["ARRIVALS", "arrivals-terrace"] },
    { id: "TRANSFER_PASSAGE", name: "Transfer Passage", anchor: [0, 0, -16], rooms: ["TRANSFER_PASSAGE", "transfer-berth"] },
    { id: "RECOVERY_DECK", name: "Recovery Deck", anchor: [0, 0, -30], rooms: ["RECOVERY_DECK"], levels: [1, 2] },
    { id: "OBSERVATION", name: "Observation", anchor: [18, 0, -27.5], rooms: ["OBSERVATION"] },
    { id: "FABRICATION_COURT", name: "Fabrication Court", anchor: [-27, 0, 4], rooms: ["FABRICATION_COURT", "arrival-court"], levels: [3, 3] },
    { id: "CUTTING_YARD", name: "Cutting Yard", anchor: [-29, 0, 22.5], rooms: ["CUTTING_YARD", "yard-door"], levels: [3, 3] },
    { id: "GARDEN_TERRACE", name: "Garden Terrace", anchor: [0, 0, 28], rooms: ["GARDEN_TERRACE"], levels: [2, 3] },
    { id: "CARGO_SPINE", name: "Cargo Spine", anchor: [0, 0, -53], rooms: ["CARGO_SPINE"], levels: [2, 2] },
    { id: "HEAVY_LIFT_BAY", name: "Heavy Lift Bay", anchor: [0, 0, -81], rooms: ["HEAVY_LIFT_BAY"], levels: [3, 4] },
    { id: "FREIGHT_LOCK", name: "Freight Lock", anchor: [-26, 0, -81], rooms: ["FREIGHT_LOCK"], levels: [4, 4] },
    { id: "REACTOR_HEART", name: "Reactor Heart", anchor: [0, 0, -108], rooms: ["REACTOR_HEART"], levels: [4, 4] },
    { id: "SHEARS_ALCOVE", name: "Shears Alcove", anchor: [-40.5, 0, 3], rooms: ["fabrication-assembly"], levels: [3, 3] },
  ],
  // Arrivals looks between Rosa and the Quartermaster, with the departures board to the right.
  pads: [
    { id: "ARRIVALS_PAD", name: "Arrivals", area: "ARRIVALS", position: ARRIVALS_PAD, yaw: Math.PI / 8, main: true },
  ],
  npcs: [
    // Arrivals: Rosa the dispatcher before the departures board, in front of the waiting benches a little east of their
    // middle, her handset in hand, turned to the hall and the arrivals desk and not to the pad; the Quartermaster by the
    // Earth windows beyond the info kiosk.
    { npc: "ROSA_ELLIS", position: [-3, 0, 4.7], yaw: 2.62 },
    { npc: "QUARTERMASTER", position: [8, 0, 7], yaw: -2.36 },
    // The storekeeper clear of the Court door's jamb beside her crates, turned toward the pad.
    { npc: "FARADAY_STORES_KEEPER", position: [-10.2, 0, 3.8], yaw: 2.2 },
    { npc: "DOT_CALLOWAY", position: [10.2, 0, -3], yaw: -1.571 },
    // By his console at the west end of Observation's viewing aisle, facing across it to whoever comes up from the door.
    { npc: "FARADAY_SHIPWRIGHT", position: [11.6, 0, -34], yaw: 0 },
    { npc: "JUNO_PARK", position: [8.1, 0, 21], yaw: -1.571 },
    // At his bench's vise in the Cutting Yard, turned to the drone arm in it; he turns to whoever comes to talk.
    { npc: "ADAM_SOL", position: [-38.05, 0, 23.95], yaw: -1.571 },
    // The Transfer Passage's west side by the Recovery door, out of the walk line, turned to captains coming up from
    // Arrivals.
    { npc: "DRONE_TECH", position: [-2.2, 0, -18.6], yaw: 0.6 },
    // South of his desk, turned up the bay to the south crane, his eyes on the load under it.
    { npc: "IKO_BRANDT", position: [7, 0, -69.3], yaw: -2.07 },
    // By her monitor bank on the Heavy Lift Bay's west wall, up by the Reactor door and beyond Old Hoist's notice from
    // the Heart, turned to the bay.
    { npc: "HEDDA_LARK", position: [-11.4, 0, -88.2], yaw: 1 },
  ],
  spawns: [
    // The Recovery Deck's own drones loose on their repair floor (Strays; Crossed Wires' chips drop from them), six work
    // sites on about 600 m² with lanes between them: the first fights in sight of the Transfer door, a level 1 working
    // the charging bay and one the cable reels by the east wall, level 2 at the hoist's heavy work; then west through the
    // hall, a level 1 ferrying stock from the parts store to the sorting belt, and deepest in the level 2 pair that strip
    // the drones in the north bay (the crew's own cradles stay theirs). With Magpie's one in the Spine the camp is seven
    // on about 800 m².
    {
      id: "MAINTENANCE_DRONE_RECOVERY",
      enemy: "MAINTENANCE_DRONE",
      area: "RECOVERY_DECK",
      points: [
        { id: "recovery-drone-hoist-1", position: [-1.6, 0, -28.2], approach: [1.6, 0, -27.6], yaw: -1.571, level: 2,
          patrol: { pause: 5, stops: [{ position: [-1.9, 0, -29], yaw: -1.9, pause: 4 }] } },
        { id: "recovery-drone-bay-1", position: [-16.6, 0, -33.2], approach: [-14.8, 0, -30], yaw: 2.9, level: 2,
          patrol: { pause: 5, stops: [{ position: [-17.9, 0, -32.2], yaw: -2.6, pause: 4 }] } },
        { id: "recovery-drone-bay-2", position: [-13.4, 0, -34.2], approach: [-10.2, 0, -34.6], yaw: 2.8, level: 2,
          patrol: { pause: 6, stops: [{ position: [-12, 0, -32.6], yaw: 2, pause: 4 }] } },
        { id: "recovery-drone-ferry", position: [-14.4, 0, -23.2], approach: [-9.8, 0, -23.4], yaw: -1.571, level: 1,
          patrol: { pause: 5, stops: [{ position: [-11.2, 0, -24.4], yaw: 3.142, pause: 4 }, { position: [-17.6, 0, -23.2], yaw: -2.2, pause: 3 }] } },
        { id: "recovery-drone-reel", position: [5.8, 0, -30.2], approach: [3, 0, -29.6], yaw: 1.571, level: 1,
          patrol: { pause: 5, stops: [{ position: [5.8, 0, -30.2], yaw: 1.1, pause: 4 }] } },
        { id: "recovery-drone-charger", position: [6.2, 0, -22.6], approach: [3.6, 0, -24.4], yaw: 0.435, level: 1,
          patrol: { pause: 4, stops: [{ position: [3.4, 0, -24.6], yaw: -2.4, pause: 3 }] } },
      ],
    },
    // Magpie's gang round its nest, clear of the Quartermaster's crates: one turning over its pickings, Magpie pacing
    // between its hoard's ends.
    {
      id: "MAINTENANCE_DRONE_NEST",
      enemy: "MAINTENANCE_DRONE",
      area: "CARGO_SPINE",
      points: [
        { id: "nest-drone-01", position: [1.4, 0, -45.5], approach: [0, 0, -41.5], yaw: 1.571, level: 2,
          patrol: { pause: 5, stops: [{ position: [1.6, 0, -47.4], yaw: 2.4, pause: 4 }] } },
      ],
    },
    {
      id: "MAGPIE",
      enemy: "MAGPIE",
      area: "CARGO_SPINE",
      points: [{ id: "magpie", position: [0.2, 0, -58.5], approach: [1.5, 0, -53.2], yaw: 0, level: 2,
        patrol: { pause: 5, stops: [{ position: [1.4, 0, -61], yaw: -2.6, pause: 4 }, { position: [-1.4, 0, -56.4], yaw: 0.6, pause: 4 }] } }],
    },

    {
      id: "IRRIGATION_SPRAYER",
      enemy: "IRRIGATION_SPRAYER",
      area: "GARDEN_TERRACE",
      points: [
        { id: "irrigation-sprayer-01", position: [-13.2, 0, 19.4], approach: [-10.6, 0, 21.6], yaw: 2.4, level: 2,
          patrol: { pause: 5, stops: [{ position: [-13.2, 0, 19.4], yaw: 1.6, pause: 4 }] } },
        { id: "irrigation-sprayer-02", position: [-13.2, 0, 26.7], approach: [-10.6, 0, 26.2], yaw: -2.58, level: 2,
          patrol: { pause: 4, stops: [{ position: [-13.2, 0, 26.7], yaw: -1.9, pause: 4 }] } },
        { id: "irrigation-sprayer-03", position: [-13.6, 0, 36.6], approach: [-11, 0, 34.8], yaw: -1.571, level: 3,
          patrol: { pause: 5, stops: [{ position: [-13.6, 0, 36.6], yaw: -2.2, pause: 4 }] } },
        { id: "irrigation-sprayer-04", position: [-5.6, 0, 37.6], approach: [-5, 0, 35.2], yaw: 0, level: 3,
          patrol: { pause: 4, stops: [{ position: [-2.6, 0, 37.6], yaw: 0.4, pause: 4 }] } },
        { id: "irrigation-sprayer-05", position: [-6.8, 0, 23.4], approach: [-4.6, 0, 22], yaw: 2.6, level: 2,
          patrol: { pause: 5, stops: [{ position: [-6.8, 0, 23.4], yaw: 3.4, pause: 4 }] } },
        { id: "irrigation-sprayer-06", position: [4.4, 0, 32.8], approach: [2, 0, 30.4], yaw: 3.142, level: 2,
          patrol: { pause: 4, stops: [{ position: [4.4, 0, 30.2], yaw: 2.6, pause: 4 }] } },
        { id: "irrigation-sprayer-07", position: [14.3, 0, 37], approach: [12.4, 0, 34.4], yaw: 1.571, level: 3,
          patrol: { pause: 5, stops: [{ position: [14.3, 0, 37], yaw: 2.2, pause: 4 }] } },
        { id: "irrigation-sprayer-08", position: [13.4, 0, 19.2], approach: [11.6, 0, 16.9], yaw: -2.6, level: 2,
          patrol: { pause: 5, stops: [{ position: [13.4, 0, 19.2], yaw: -1.8, pause: 4 }] } },
      ],
    },
    // Level 3: nine cutters at work sites, at least 100 m² of gross floor to each in both rooms. Five in the Court: one at
    // the welding bench, one between the press and the cutting table, a pair at the stock lay-down, one turning over the
    // crates by the south-east bins. Four in the Yard, clear of Adam's bench: one on the hull's north flank, one turning
    // over the stolen freight in the south-west corner, a pair at the south-east table. One walks the stock lay-down's
    // lane; the rest turn at their jobs. Sites stand 8 m or more apart.
    {
      id: "INDUSTRIAL_CUTTER",
      enemy: "INDUSTRIAL_CUTTER",
      area: "FABRICATION_COURT",
      points: [
        { id: "industrial-cutter-01", position: [-33.6, 0, -3.1], approach: [-31.4, 0, -1.4], yaw: -1.571, level: 3,
          patrol: { pause: 4, stops: [{ position: [-33.6, 0, -3.1], yaw: 3.142, pause: 4 }] } },
        { id: "industrial-cutter-02", position: [-28.6, 0, -6], approach: [-28.4, 0, -2.6], yaw: -1.571, level: 3,
          patrol: { pause: 4, stops: [{ position: [-27, 0, -4.75], yaw: 1.571, pause: 4 }] } },
        { id: "industrial-cutter-03", position: [-32.6, 0, 10.1], approach: [-29.6, 0, 9], yaw: -1.571, level: 3,
          patrol: { pause: 5, stops: [{ position: [-32.6, 0, 10.1], yaw: -2.3, pause: 4 }] } },
        { id: "industrial-cutter-04", position: [-32.6, 0, 13.6], approach: [-29.6, 0, 14.4], yaw: -1.571, level: 3,
          patrol: { pause: 4, stops: [{ position: [-32.6, 0, 16.9], yaw: -2.6, pause: 4 }] } },
        { id: "industrial-cutter-06", position: [-21.4, 0, 13.6], approach: [-24.6, 0, 12.4], yaw: 1.571, level: 3,
          patrol: { pause: 5, stops: [{ position: [-21.4, 0, 15.4], yaw: 1.1, pause: 4 }] } },
      ],
    },
    {
      id: "INDUSTRIAL_CUTTER_YARD",
      enemy: "INDUSTRIAL_CUTTER",
      area: "CUTTING_YARD",
      points: [
        { id: "industrial-cutter-05", position: [-27, 0, 24.5], approach: [-30.4, 0, 23], yaw: 0, level: 3,
          patrol: { pause: 4, stops: [{ position: [-27, 0, 24.5], yaw: 0.6, pause: 4 }] } },
        { id: "industrial-cutter-07", position: [-36.3, 0, 36.6], approach: [-33.4, 0, 34.6], yaw: -0.93, level: 3,
          patrol: { pause: 5, stops: [{ position: [-36.3, 0, 36.6], yaw: 0.2, pause: 4 }] } },
        { id: "industrial-cutter-08", position: [-21.8, 0, 35.9], approach: [-24.8, 0, 34.9], yaw: 1.571, level: 3,
          patrol: { pause: 4, stops: [{ position: [-21.8, 0, 35.9], yaw: 1.1, pause: 4 }] } },
        { id: "industrial-cutter-09", position: [-21.8, 0, 39.2], approach: [-25, 0, 39.2], yaw: 1.571, level: 3,
          patrol: { pause: 4, stops: [{ position: [-21.8, 0, 39.2], yaw: 2, pause: 4 }] } },
      ],
    },
    {
      id: "SHEARS",
      enemy: "SHEARS",
      area: "SHEARS_ALCOVE",
      points: [{ id: "shears", position: [-42, 0, 3], approach: [-38.9, 0, 3], yaw: 1.571, level: 3,
        patrol: { pause: 6, stops: [{ position: [-42, 0, 3], yaw: 1, pause: 4 }, { position: [-42, 0, 3], yaw: 2.1, pause: 4 }] } }],
    },
    // Levels 3–4: the welders at the freight they weld, in pairs. In the bay, the west pair at the cable work by the west
    // stack and the east pair at the east stack and middle freight, off the doors, the route and the loaders; in the Freight
    // Lock, a pair under the monorail hoist at the hull module and a pair at the welding bench, turning along their seams.
    {
      id: "WELDING_DRONE",
      enemy: "WELDING_DRONE",
      area: "HEAVY_LIFT_BAY",
      points: [
        { id: "welding-drone-01", position: [-8.4, 0, -75.2], approach: [-5.4, 0, -76], yaw: -1.571, level: 3,
          patrol: { pause: 4, stops: [{ position: [-8.4, 0, -75.2], yaw: -1.021, pause: 5 }] } },
        { id: "welding-drone-02", position: [-10.6, 0, -77.6], approach: [-7.4, 0, -80], yaw: 0, level: 3,
          patrol: { pause: 5, stops: [{ position: [-10.6, 0, -77.6], yaw: -0.55, pause: 3 }] } },
        { id: "welding-drone-05", position: [10.4, 0, -75.2], approach: [8.6, 0, -73], yaw: 3.142, level: 4,
          patrol: { pause: 4, stops: [{ position: [10.4, 0, -75.2], yaw: -2.591, pause: 5 }] } },
        { id: "welding-drone-06", position: [8.4, 0, -78.8], approach: [5, 0, -78], yaw: 1.571, level: 4,
          patrol: { pause: 3, stops: [{ position: [8.4, 0, -78.8], yaw: 2.121, pause: 4 }] } },
      ],
    },
    {
      id: "WELDING_DRONE_FREIGHT",
      enemy: "WELDING_DRONE",
      area: "FREIGHT_LOCK",
      points: [
        { id: "welding-drone-03", position: [-32, 0, -87.3], approach: [-31.6, 0, -83.2], yaw: 2.84, level: 4,
          patrol: { pause: 5, stops: [{ position: [-32, 0, -87.3], yaw: 3.5, pause: 3 }] } },
        { id: "welding-drone-04", position: [-28.8, 0, -87.3], approach: [-28.4, 0, -83.2], yaw: 3.5, level: 4,
          patrol: { pause: 3, stops: [{ position: [-28.8, 0, -87.3], yaw: 2.9, pause: 4 }] } },
        { id: "welding-drone-07", position: [-33.5, 0, -71.4], approach: [-33, 0, -75.6], yaw: 0.3, level: 4,
          patrol: { pause: 4, stops: [{ position: [-33.5, 0, -71.4], yaw: -0.2, pause: 5 }] } },
        { id: "welding-drone-08", position: [-30.2, 0, -71.5], approach: [-30, 0, -75.8], yaw: -0.3, level: 4,
          patrol: { pause: 4, stops: [{ position: [-30.2, 0, -71.5], yaw: 0.4, pause: 3 }] } },
      ],
    },
    // The loaders at the freight, level 4, none on the console deck (whoever locks the crane has it to themselves): one
    // working the floor under the north crane west of the central route and one walking the east wall behind the deck; a
    // hauler in each room on its own straight run, never the other's (the bay's along the landing zone's west edge, the
    // lock's along the launch lane); in the Freight Lock one turning at each cell cage, one pacing the hangar doors'
    // pallets at the lane's far end and one at the stock yard.
    {
      id: "HEAVY_LOADER",
      enemy: "HEAVY_LOADER",
      area: "HEAVY_LIFT_BAY",
      points: [
        { id: "heavy-loader-08", position: [-4.5, 0, -91], approach: [-1.2, 0, -88.4], yaw: 0, level: 4,
          patrol: { pause: 6, stops: [{ position: [-5.5, 0, -87.6], pause: 5 }] } },
        { id: "heavy-loader-06", position: [11.8, 0, -94.3], approach: [11.8, 0, -91], yaw: 0, level: 4,
          patrol: { pause: 6, stops: [{ position: [11.8, 0, -84.2], pause: 5 }] } },
        // The bay's hauler, out toward the lock's opening and back along the landing zone's west edge, turning short of
        // Hedda's post.
        { id: "heavy-loader-04", position: [-3.5, 0, -83.6], approach: [-0.6, 0, -84.4], yaw: -1.571, level: 4,
          patrol: { pause: 4, stops: [{ position: [-8.6, 0, -83.6], yaw: 1.571 }] } },
      ],
    },
    {
      id: "HEAVY_LOADER_FREIGHT",
      enemy: "HEAVY_LOADER",
      area: "FREIGHT_LOCK",
      points: [
        // The lock's hauler, from the opening along the launch lane toward the hangar doors and back.
        { id: "heavy-loader-07", position: [-17.4, 0, -80.4], approach: [-15.6, 0, -77.8], yaw: -1.571, level: 4,
          patrol: { pause: 4, stops: [{ position: [-26, 0, -80.4], yaw: 1.571 }] } },
        // One at each cell cage, turning at its own freight.
        { id: "heavy-loader-02", position: [-21.6, 0, -88.4], approach: [-21.6, 0, -84.8], yaw: 3.142, level: 4,
          patrol: { pause: 5, stops: [{ position: [-21.6, 0, -88.4], yaw: 2.6, pause: 4 }] } },
        { id: "heavy-loader-03", position: [-16.8, 0, -88.4], approach: [-16.8, 0, -84.8], yaw: 3.142, level: 4,
          patrol: { pause: 5, stops: [{ position: [-16.8, 0, -88.4], yaw: -2.6, pause: 4 }] } },
        { id: "heavy-loader-01", position: [-46.6, 0, -79], approach: [-43.4, 0, -79.4], yaw: -1.571, level: 4,
          patrol: { pause: 6, stops: [{ position: [-46.6, 0, -79], yaw: -1.1, pause: 5 }, { position: [-46.6, 0, -79], yaw: -2 }] } },
        { id: "heavy-loader-05", position: [-19.6, 0, -73.4], approach: [-19.4, 0, -77.4], yaw: 0.4, level: 4,
          patrol: { pause: 6, stops: [{ position: [-19.6, 0, -73.4], yaw: 1.2 }, { position: [-19.6, 0, -73.4], yaw: -0.4, pause: 4 }] } },
      ],
    },
    // Old Hoist walks the ring walkway round the Heart, past the door at its south point, stopping east, north and west
    // to look the cradle over. It rests nowhere else, so it walks through the other stops without stopping, their
    // corners rounded: on a dodecagon whose sides touch the walkway's centre line (6.2 m), the walk is that circle.
    {
      id: "OLD_HOIST",
      enemy: "OLD_HOIST",
      area: "REACTOR_HEART",
      points: [{
        id: "old-hoist", position: [0, 0, -101.581], approach: [0, 0, -98.8], yaw: 1.571, level: 4,
        patrol: { pause: 0, stops: [
          { position: [3.209, 0, -102.441] }, { position: [5.559, 0, -104.791] },
          { position: [6.419, 0, -108], yaw: -1.571, pause: 3 },
          { position: [5.559, 0, -111.209] }, { position: [3.209, 0, -113.559] },
          { position: [0, 0, -114.419], yaw: 0, pause: 3 },
          { position: [-3.209, 0, -113.559] }, { position: [-5.559, 0, -111.209] },
          { position: [-6.419, 0, -108], yaw: 1.571, pause: 3 },
          { position: [-5.559, 0, -104.791] }, { position: [-3.209, 0, -102.441] },
        ] },
      }],
    },
  ],
  // Each worked at a point on its prop, in the prop's frame (`onProp`).
  interactables: [
    // The Recovery Deck's charging bays either side of the Transfer door, each locked out at its power cell's face;
    // the bay stays lit.
    { id: "RECOVERY_CHARGER_WEST", name: "Charging Bay", verb: "Locking out", area: "RECOVERY_DECK", ...onProp(LAYOUT, "recovery-charger-south--7.2", [0, 0.72, 0.32]) },
    { id: "RECOVERY_CHARGER_EAST", name: "Charging Bay", verb: "Locking out", area: "RECOVERY_DECK", ...onProp(LAYOUT, "recovery-charger-south-7.2", [0, 0.72, 0.32]) },
    { id: "FABRICATOR_HOUSING", name: "Fabricator Housing", verb: "Opening", area: "FABRICATION_COURT", ...onProp(LAYOUT, "fabrication-press", [0, 1.75, 1.3]) },
    { id: "LIFT_CRANE_CONSOLE", name: "Crane Console", verb: "Locking the crane", area: "HEAVY_LIFT_BAY", ...onProp(LAYOUT, "lift-crane-console", [0, 0.88, 0.05]) },
    {
      id: "REACTOR_CORE", name: "Rogue Launch Core", verb: "Lifting the launch core", area: "REACTOR_HEART",
      ...onProp(LAYOUT, "reactor-core-cradle", [0, 1.9, 0]), extraReach: 1,
    },
    // Each coolant pump bled at its corner toward the core.
    { id: "REACTOR_PUMP_NORTH_WEST", name: "Coolant Pump", verb: "Bleeding", area: "REACTOR_HEART", ...onProp(LAYOUT, "reactor-pump-north-west", [1.13, 1.55, 1.13]) },
    { id: "REACTOR_PUMP_NORTH_EAST", name: "Coolant Pump", verb: "Bleeding", area: "REACTOR_HEART", ...onProp(LAYOUT, "reactor-pump-north-east", [-1.13, 1.55, 1.13]) },
    { id: "REACTOR_PUMP_SOUTH_WEST", name: "Coolant Pump", verb: "Bleeding", area: "REACTOR_HEART", ...onProp(LAYOUT, "reactor-pump-south-west", [1.13, 1.55, -1.13]) },
    { id: "REACTOR_PUMP_SOUTH_EAST", name: "Coolant Pump", verb: "Bleeding", area: "REACTOR_HEART", ...onProp(LAYOUT, "reactor-pump-south-east", [-1.13, 1.55, -1.13]) },
    // The Garden Terrace's irrigation shut-off valves among the sprayers, each closed at its handwheel's hub.
    { id: "GARDEN_VALVE_WEST", name: "Irrigation Valve", verb: "Closing the valve", area: "GARDEN_TERRACE", ...onProp(LAYOUT, "garden-valve-west", [0, 1.05, 0.05]) },
    { id: "GARDEN_VALVE_SOUTH", name: "Irrigation Valve", verb: "Closing the valve", area: "GARDEN_TERRACE", ...onProp(LAYOUT, "garden-valve-south", [0, 1.05, 0.05]) },
    { id: "GARDEN_VALVE_EAST", name: "Irrigation Valve", verb: "Closing the valve", area: "GARDEN_TERRACE", ...onProp(LAYOUT, "garden-valve-east", [0, 1.05, 0.05]) },
    // The shop's status desk on the Fabrication Court's west wall, by the alcove door.
    { id: "FABRICATION_STATUS_DESK", name: "Status Desk", verb: "Locking the orders", area: "FABRICATION_COURT", ...onProp(LAYOUT, "fabrication-desk", [0, 1.1, 0.1]) },
    // NIGHT_GARDENER's things (content/quests.ts looks): Juno's dug tree bed, at its holes; and Number Nine's seedling
    // crates by the Recovery Deck's west bay, at the east crate's rim.
    { id: "JUNO_BED", name: "Tree Bed", verb: "Looking over the bed", area: "GARDEN_TERRACE", ...onProp(LAYOUT, "garden-bed-tree-east-dug", [-0.2, 0.45, -0.4]) },
    { id: "NINE_CRATES", name: "Seedling Crates", verb: "Looking over the crates", area: "RECOVERY_DECK", ...onProp(LAYOUT, "recovery-nine-crate-east", [0, 0.42, 0.3]) },
  ],
  //treasure chests are shared finds that belong where they stand, each its own model and loot at
  // any of its spots; most behind a climb, the jumps from the deck noted (climbs to every
  // spot). Each respawns about fifteen minutes after it is emptied, at another of its spots.
  chests: [
    // Cargo Spine: a loader's lunch on the north stack, between the battens of the north crate riding the conveyor, or
    // on the shuttle freight unloaded in Arrivals (2 jumps each); customs' forgotten seizure on the south stack, on the
    // south conveyor crate (2 each), or on the inspection crate mid-lane, up from the armoury crate (2).
    {
      id: "SPINE_STACK_CACHE",
      name: "Loader's Lunchbox",
      model: "lunchbox",
      level: 2,
      loot: "TREASURE",
      respawn: 870,
      spots: [
        { area: "CARGO_SPINE", position: [2.8, 2.61, -62.3], yaw: -1.5708 },
        { area: "CARGO_SPINE", position: [-5.05, 1.89, -58.6], yaw: 1.5708 },
        { area: "ARRIVALS", position: [-10.25, 1.41, 6.45], yaw: 1.5708 },
      ],
    },
    {
      id: "SPINE_CUSTOMS_CACHE",
      name: "Customs Seizure Case",
      model: "seizure-case",
      level: 2,
      loot: "TREASURE",
      respawn: 900,
      spots: [
        { area: "CARGO_SPINE", position: [2.6, 2.4, -43.5], yaw: -1.5708 },
        { area: "CARGO_SPINE", position: [-5.05, 1.89, -47.5], yaw: 1.5708 },
        { area: "CARGO_SPINE", position: [3.15, 1.41, -53], yaw: -1.5708 },
      ],
    },
    // Fabrication Court: the fitter's stash on the press's crown, off the welding hood (3 jumps), on the stock atop the
    // east rack, over the cutting table's bridge (3), or in the Cutting Yard on the freight lashed to the hull's jig (2 jumps); the
    // welder's tin on the welding hood (2): at its front edge under the bench's lamp, broadside to the shop floor, before
    // the duct; at the west end of the press's crown, off the hood (3); or on the east crate stack by the terminal (2).
    {
      id: "PRESS_TOP_CACHE",
      name: "Press Fitter's Stash",
      model: "fitter-toolbox",
      level: 3,
      loot: "TREASURE",
      respawn: 960,
      spots: [
        { area: "FABRICATION_COURT", position: [-31, 3.99, -6], yaw: 0 },
        { area: "FABRICATION_COURT", position: [-23.05, 2.34, -8.4], yaw: 0 },
        { area: "CUTTING_YARD", position: [-27.93, 2.68, 27.74], yaw: 3.1416 },
      ],
    },
    {
      id: "WELDING_HOOD_CACHE",
      name: "Welder's Rod Tin",
      model: "rod-tin",
      level: 3,
      loot: "TREASURE",
      respawn: 885,
      spots: [
        { area: "FABRICATION_COURT", position: [-35.15, 2.46, -3.85], yaw: 1.5708 },
        { area: "FABRICATION_COURT", position: [-33.8, 3.99, -6.4], yaw: 1.5708 },
        { area: "FABRICATION_COURT", position: [-18.8, 1.71, -5.4], yaw: -1.5708 },
      ],
    },
    // Heavy Lift Bay, up on the catwalks (3 jumps): a rigger's roll at the south or north end of the east run or the
    // south end of the west run, or on the Freight Lock's hangar door stack (2 jumps); the crane driver's tuck box on the
    // north-west stub by the Reactor door, the north-east stub over the crane console, or the north end of the west run.
    {
      id: "LIFT_CATWALK_CACHE",
      name: "Rigger's Tool Roll",
      model: "tool-roll",
      level: 4,
      loot: "TREASURE",
      respawn: 930,
      spots: [
        { area: "HEAVY_LIFT_BAY", position: [13.3, 4.21, -68], yaw: -1.5708 },
        { area: "HEAVY_LIFT_BAY", position: [13.3, 4.21, -88], yaw: -1.5708 },
        { area: "HEAVY_LIFT_BAY", position: [-13.3, 4.21, -68.5], yaw: 1.5708 },
        { area: "FREIGHT_LOCK", position: [-46.7, 2.21, -87.1], yaw: 0 },
      ],
    },
    {
      id: "LIFT_STUB_CACHE",
      name: "Crane Driver's Tuck Box",
      model: "tuck-box",
      level: 4,
      loot: "TREASURE",
      respawn: 945,
      spots: [
        { area: "HEAVY_LIFT_BAY", position: [-5.2, 4.21, -95.5], yaw: 0 },
        { area: "HEAVY_LIFT_BAY", position: [5.2, 4.21, -95.5], yaw: 0 },
        { area: "HEAVY_LIFT_BAY", position: [-13.3, 4.21, -90], yaw: 1.5708 },
      ],
    },
    // Recovery Deck: a drone tech's spares out of the strays' reach, on the east crate stack by the cable reels (2 jumps)
    // or on the top of the parts store's west rack on the south wall or the bay's rack on the north wall (1 high jump each).
    {
      id: "RECOVERY_CRATES_CACHE",
      name: "Drone Tech's Parts Case",
      model: "parts-case",
      level: 2,
      loot: "TREASURE",
      respawn: 855,
      spots: [
        { area: "RECOVERY_DECK", position: [8.2, 1.8, -33], yaw: -1.5708 },
        { area: "RECOVERY_DECK", position: [-13.35, 1.77, -20.65], yaw: 3.1416 },
        { area: "RECOVERY_DECK", position: [-7.7, 1.77, -39.35], yaw: 0 },
      ],
    },
    // Observation: a ship-spotter's satchel on either crown of the berth cradle, the best seats for traffic (4 jumps).
    {
      id: "BERTH_CRADLE_CACHE",
      name: "Ship-Spotter's Pack",
      model: "sack",
      level: 3,
      loot: "TREASURE",
      respawn: 990,
      spots: [
        { area: "OBSERVATION", position: [22.2, 3.33, -29], yaw: -1.5708 },
        { area: "OBSERVATION", position: [22.2, 3.33, -23.05], yaw: -1.5708 },
      ],
    },

    {
      id: "GARDEN_CRATE_CACHE",
      name: "Gardener's Seed Box",
      model: "seed-box",
      level: 3,
      loot: "TREASURE",
      respawn: 840,
      spots: [
        { area: "GARDEN_TERRACE", position: [11.8, 1.02, 21.5], yaw: -1.07 },
        { area: "GARDEN_TERRACE", position: [-15.1, 0.51, 38.9], yaw: 1.5708 },
      ],
    },
    // Reactor Heart: the shift medic's kit on the west or east stack, for the hard fights round the core (2 jumps).
    {
      id: "REACTOR_STACK_CACHE",
      name: "Shift Medic's Kit",
      model: "medic-kit",
      level: 4,
      loot: "TREASURE",
      respawn: 915,
      spots: [
        { area: "REACTOR_HEART", position: [-10.15, 1.8, -107.65], yaw: 1.5708 },
        { area: "REACTOR_HEART", position: [10.4, 1.8, -108.25], yaw: -1.5708 },
      ],
    },
  ],
  // The deck crews' locker on the Recovery Deck, standing where its carcass (this layout's `recovery-crew-locker`)
  // stands and facing the deck: each captain who needs a pistol case opens it and takes theirs.
  containers: [
    {
      id: "RECOVERY_LOCKER",
      name: "Recovery Locker",
      area: "RECOVERY_DECK",
      position: [7.8, 0, -39.7],
      yaw: 0,
      model: "recovery-locker",
      items: [{ item: "LOCKED_PISTOL_CASE", quantity: 1 }],
    },
  ],
  // The seedlings a captain plants for Juno (Replanting), shown as the planting is done: each in one of the holes Number
  // Nine dug in her tree bed (build/station/props/bed.ts `-dug`, its seedlings 3 to 5), on the soil there and facing
  // out toward the curb.
  worldChanges: [
    { id: "JUNO_BED_SEEDLING_WEST", quest: "REPLANTING", after: "PLANT", model: "decor:replanted-seedling", position: [4.133, 0.39, 25.902], yaw: -1.832 },
    { id: "JUNO_BED_SEEDLING_NORTH", quest: "REPLANTING", after: "PLANT", model: "decor:replanted-seedling", position: [4.415, 0.39, 25.63], yaw: -2.915 },
    { id: "JUNO_BED_SEEDLING_NORTH_EAST", quest: "REPLANTING", after: "PLANT", model: "decor:replanted-seedling", position: [4.692, 0.39, 25.672], yaw: 2.611 },
  ],
  layout: LAYOUT,
  presentation: {
    rooms: ["ARRIVALS", "TRANSFER_PASSAGE", "RECOVERY_DECK", "GARDEN_TERRACE", "FABRICATION_COURT", "CUTTING_YARD", "OBSERVATION", "CARGO_SPINE", "HEAVY_LIFT_BAY", "FREIGHT_LOCK", "REACTOR_HEART"],
    bake: "station-light", music: "FARADAY",
    /**
     * Each room's accent. Its light is the rule's: the station's sun through its glazing, cool
     * laylights to one side and warm lamps from this palette on what matters, and their bounce.
     */
    looks: {
      ARRIVALS: { accent: "#C0643F" }, TRANSFER_PASSAGE: { accent: "#D9A441" }, RECOVERY_DECK: { accent: "#D9A441" },
      GARDEN_TERRACE: { accent: "#8FA67A" }, FABRICATION_COURT: { accent: "#D0704F" }, OBSERVATION: { accent: "#65C3D0" },
      CUTTING_YARD: { accent: "#D0704F" },
      CARGO_SPINE: { accent: "#D9A441" }, HEAVY_LIFT_BAY: { accent: "#D9A441" }, REACTOR_HEART: { accent: "#E0823A" },
      FREIGHT_LOCK: { accent: "#D9A441" },
    },
    grade: { contrast: 0.12, saturation: 1.1, shadows: "#DDE8FF", highlights: "#FFF0DC" },
    light: {
      palette: ["LAYLIGHT", "LAYLIGHT_BANK", "BENCH_PENDANT", "PICTURE_LIGHT", "HIGH_BAY_SPOT", "HIGH_BAY_SPOT_COOL", "DOWNLIGHT", "CRANE_FLOOD", "TROUGH", "LANTERN", "DESK_LAMP", "WALL_SCONCE", "PILASTER_STRIP", "DOOR_HEAD", "CORE_GLOW"],
      bands: ["NORMAL"], band: "NORMAL",
      // The north wing's heavier industry has air you can see over its depth (the only rooms with any): the Lift Bay's a
      // cool grey, the Reactor Heart's grey-teal, each lit by its own lamps.
      air: { HEAVY_LIFT_BAY: { albedo: "#B4C4E6", density: 0.008 }, FREIGHT_LOCK: { albedo: "#B4C4E6", density: 0.008 }, REACTOR_HEART: { albedo: "#86C2C0", density: 0.009 } },
    },
    acoustics: {
      ARRIVALS: { seconds: 2.4, sendDb: -15 }, TRANSFER_PASSAGE: { seconds: 1.4, sendDb: -17 }, OBSERVATION: { seconds: 2, sendDb: -16 },
      GARDEN_TERRACE: { seconds: 1.5, sendDb: -19 }, FABRICATION_COURT: { seconds: 1.8, sendDb: -16 }, RECOVERY_DECK: { seconds: 1.4, sendDb: -18 },
      CUTTING_YARD: { seconds: 2.1, sendDb: -16 },
      CARGO_SPINE: { seconds: 2.2, sendDb: -15 }, HEAVY_LIFT_BAY: { seconds: 3.4, sendDb: -13 }, REACTOR_HEART: { seconds: 2.8, sendDb: -14 },
      FREIGHT_LOCK: { seconds: 2.8, sendDb: -14 },
    },
  },
  windows: {
    // The dressed neighbourhood of modules round the rooms (build/space/window-view.ts), built in the zone's coordinates:
    // its own ring, core and sun-tracking wings, not the flight model. The flight model (station-exterior) stood here
    // at the rooms' old place on its wheel walls the Garden's south windows with a grey hub, cuts across the Garden's
    // east view, reads flat without its orbital bake and would draw 470k more triangles in every room frame.
    exterior: { model: "STATION", at: [0, 0, 0], yaw: 0 },
    // Off Observation's north cupola, about 100 m out a little under its eye line (clear of the glazing's transom)
    // and east of the north wing's modules, turned three-quarters to it: your ship waits there. The rest stand
    // further out beside and behind it.
    berths: [
      { at: [34, -2, -130], yaw: 60 },
      { at: [56, 9, -168], yaw: 50 },
      { at: [6, 20, -190], yaw: 65 },
      { at: [38, -14, -205], yaw: 45 },
    ],
    // A shipyard runabout down the wheel's east side, some 280 m off the east windows (Arrivals, the Garden, the
    // north wing) a little under their eye line: a crossing every 78 s, each way in turn, some 10 s in view.
    traffic: {
      lanes: [{
        id: "FARADAY_EAST",
        dwellSeconds: 8,
        segments: [
          leg(35, [240, 30, -1150], [280, -12, 0], STOP, [2, -1.4, 48]),
          leg(35, [280, -12, 0], [250, -60, 1150], [2, -1.4, 48], STOP),
        ],
      }],
      vehicles: [{ id: "dressing:faraday-runabout", lane: "FARADAY_EAST", hull: STARTER_HULL, cargo: null, phaseSeconds: 0 }],
    },
  },
};

export default FARADAY_STATION;
