// Faraday's flight silhouette and solids, in station-local metres (+y the wheel's axis, −z north, +x east; Sol's one
// sun stands 32° up in the east of it). Sized from what the station holds and does (its scale
// table): a 480 m wheel spun to a gravity at under 2 rpm, a despun hub docking the neighbourhood's ships axially, a
// freight yard and a shipyard cradle on the spine below, solar wings turned to the sun, and the reactor at the spine's
// far end behind its shadow shield, its radiators fanned round it. Interior rooms are independently composed.
import type { ColliderSource, Vec3 } from "./content/types";

export type StationFinish = "hull" | "band" | "structure" | "brass" | "tank" | "solar" | "radiator";
/**
 * A chamfered box: turned `yaw` about +y, then `tilt` about its own +x. Its collider is grown `skin` on every side, so
 * the plating's fittings (hatches, vents, ribs, rails) that stand off it stay inside its flight solid.
 */
export interface StationBox {
  name: string;
  center: Vec3;
  half: Vec3;
  yaw: number;
  tilt: number;
  bevel: number;
  skin: number;
  finish: StationFinish;
}
export interface StationRing {
  name: string;
  center: Vec3;
  radius: number;
  tube: number;
  segments: number;
}
export interface StationEllipsoid {
  name: string;
  center: Vec3;
  half: Vec3;
  yaw: number;
  finish: StationFinish;
}

const DEG = Math.PI / 180;
export const box = (name: string, center: Vec3, half: Vec3, finish: StationFinish, bevel = 0.1, yaw = 0, tilt = 0, skin = 0): StationBox =>
  ({ name, center, half, yaw, tilt, bevel, skin, finish });
/** A point round the axis at `degrees` (0 east, 90 south), `r` out and `y` up. */
export const around = (degrees: number, r: number, y: number): Vec3 => [r * Math.cos(degrees * DEG), y, r * Math.sin(degrees * DEG)];

/** The habitation wheel: its rim's floor 250 m out turns a full gravity at 1.9 rpm; four decks in a 48 m tube. */
const wheel: StationRing = { name: "habitation-wheel", center: [0, 0, 0], radius: 240, tube: 24, segments: 256 };
/** How far the wheel's fittings (window frames, hoops, vents, pipes, the greenhouse's mullions) stand off its tube. */
export const WHEEL_SKIN = 2;
/** The despun hub, where the spokes' lifts meet the docks, the customs halls and the offices. */
const hub: StationEllipsoid = { name: "despun-hub", center: [0, 0, 0], half: [52, 40, 52], yaw: 0, finish: "hull" };
/** Six spokes: the lifts between the wheel and the hub, a car each way. */
const spokes: readonly StationBox[] = [30, 90, 150, 210, 270, 330].map(degrees =>
  box(`spoke-${degrees}`, around(degrees, 133, 0), [87, 6, 6], "hull", 3.5, -degrees * DEG, 0, 0.5));
const upperNeck = box("upper-neck", [0, 50, 0], [20, 14, 20], "band", 8, 0, 0, 0.5);
/** The docking deck: eight axial collars round its rim for ships up to the Pathfinder, nose down onto them. */
const dockDeck = box("docking-deck", [0, 69, 0], [58, 7, 58], "hull", 6, 0, 0, 0.5);
export const DOCK_DECK_TOP = 76;
/** What stands on the deck below the collars' lips (rails, lamp posts, hatches, landing lights): one flight solid. */
const DECK_FITTINGS = 3.2;
const collars: readonly StationRing[] = Array.from({ length: 8 }, (_, k) => ({
  name: `docking-collar-${k}`, center: around(22.5 + 45 * k, 44, DOCK_DECK_TOP + 1.3), radius: 7, tube: 0.9, segments: 24,
}));
/** The dockmaster's cupola beside the mast, looking out over every collar. */
const cupola = box("dock-cupola", [0, 82, -14], [7.4, 6.2, 7.4], "hull", 3);
/** Freight waiting on the deck for the next ship out: pods two high, between the collars' landing lines. */
const deckCargo: readonly StationBox[] = [45, 180, 270].map(degrees =>
  box(`deck-cargo-${degrees}`, around(degrees, 30, DOCK_DECK_TOP + 3.7), [6, 3.7, 4], "structure", 0.1, -(degrees + 90) * DEG));
/** Ships docked nose down on three collars, and two freighters holding in the queue off the north arc for a collar. */
const traffic: readonly StationEllipsoid[] = [
  ...[1, 4, 6].map(k => ({ name: `docked-${k}`, center: [collars[k]!.center[0], DOCK_DECK_TOP + 12.6, collars[k]!.center[2]] as Vec3, half: [6.2, 11, 6.2] as Vec3, yaw: 0, finish: "hull" as const })),
  { name: "queue-freighter-0", center: [10, 118, -150], half: [8, 8, 21], yaw: -0.07, finish: "hull" },
  { name: "queue-freighter-1", center: [-60, 134, -205], half: [8, 8, 21], yaw: 0.28, finish: "hull" },
];
/** The mast's envelope: a triangulated truss with platforms, dishes and antennas inside it. */
const mast = box("communications-mast", [0, 104, 0], [7, 28, 7], "structure", 1);
/** The deck's gantry crane over the freight stack at 180°, a pod on its hook; floodlight masts at the deck's corners. */
const deckGantry = box("deck-gantry", [-30, DOCK_DECK_TOP + 8.5, 0], [5.5, 8.5, 7.5], "structure", 0.5);
const floodlights: readonly StationBox[] = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([sx, sz]) =>
  box(`deck-floodlight-${sx}-${sz}`, [sx! * 49, DOCK_DECK_TOP + 6, sz! * 49], [1.4, 6, 1.4], "structure", 0.3));
const lowerNeck = box("lower-neck", [0, -52, 0], [18, 14, 18], "band", 7, 0, 0, 0.5);
/** The spine: a 18 m truss from the hub to the reactor, carrying the freight yard, the shipyard and the power. */
const spine = box("spine", [0, -165, 0], [9, 101, 9], "structure", 2, 0, 0, 0.5);
/** The freight yard's racks round the spine's head, a day's pods for the town and the trade waiting in them. */
const racks: readonly StationBox[] = [
  box("freight-rack-east", [21.25, -110, 0], [11.75, 34, 12], "structure", 1, 0, 0, 0.5),
  box("freight-rack-west", [-21.25, -110, 0], [11.75, 34, 12], "structure", 1, 0, 0, 0.5),
  box("freight-rack-south", [0, -110, 21.25], [12, 34, 11.75], "structure", 1, 0, 0, 0.5),
];
/** The shipyard cradle on the north side of the spine: an open frame round a Pioneer-sized hull being plated. */
const CRADLE = { center: [0, -112, -66] as Vec3, half: [16, 15, 30] as Vec3, beam: 1.4 };
const cradle: readonly StationBox[] = (() => {
  const [cx, cy, cz] = CRADLE.center, [hx, hy, hz] = CRADLE.half, b = CRADLE.beam;
  const beams: StationBox[] = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) beams.push(box(`cradle-rail-${sx}-${sy}`, [cx + sx * (hx - b), cy + sy * (hy - b), cz], [b, b, hz], "structure", 0.3, 0, 0, 0.3));
  for (const sz of [-1, 0, 1]) for (const sx of [-1, 1]) beams.push(box(`cradle-post-${sz}-${sx}`, [cx + sx * (hx - b), cy, cz + sz * (hz - b)], [b * 0.9, hy - 2 * b, b * 0.9], "structure", 0.25));
  for (const sz of [-1, 0, 1]) for (const sy of [-1, 1]) beams.push(box(`cradle-beam-${sz}-${sy}`, [cx, cy + sy * (hy - b), cz + sz * (hz - b)], [hx - 2 * b, b * 0.9, b * 0.9], "structure", 0.25));
  beams.push(box("cradle-boom", [0, cy, (cz + hz - 9) / 2], [3, 3, (-(cz + hz) - 9) / 2 + 0.5], "structure", 0.8));
  return beams;
})();
const cradleHull: StationEllipsoid = { name: "cradle-hull", center: [CRADLE.center[0], CRADLE.center[1], CRADLE.center[2]], half: [6.5, 6, 17], yaw: 0, finish: "hull" };
/**
 * Solar wings: a backup quarter of the town's power, each turned about the boom to face the sun: the sun in the
 * station's axes (shared/sol-frame.ts SOL_SUN) is about (0.848, 0.531, −0.005), so the wings stand level across it.
 */
const SUN_TILT = Math.atan2(-0.0053, 0.5305);
const solarBoom = box("solar-boom", [0, -182, 0], [312, 2.5, 2.5], "structure", 0.6);
const solarWings: readonly StationBox[] = [-1, 1].flatMap(side => [110, 245].map(out =>
  box(`solar-wing-${side < 0 ? "west" : "east"}-${out}`, [side * out, -182, 0], [62, 0.45, 18], "solar", 0.15, 0, SUN_TILT)));
/** The reactor's radiators: eight fins fanned round the spine above the shadow shield. */
const radiators: readonly StationBox[] = Array.from({ length: 8 }, (_, k) =>
  box(`radiator-${k}`, around(45 * k + 22.5, 40, -224), [30, 24, 0.6], "radiator", 0.25, -(45 * k + 22.5) * DEG, 0, 0.3));
const shield = box("shadow-shield", [0, -256, 0], [34, 3.5, 34], "band", 3, 0, 0, 0.5);
const reactor: StationEllipsoid = { name: "reactor-heart", center: [0, -290, 0], half: [21, 30, 21], yaw: 0, finish: "tank" };
/** Coolant and propellant tanks slung between the racks and the solar boom. */
const tanks: readonly StationEllipsoid[] = [45, 135, 225, 315].map(degrees =>
  ({ name: `tank-${degrees}`, center: around(degrees, 27, -160), half: [8, 12, 8], yaw: 0, finish: "tank" }));

/** The wheel's 24 modules from east round toward the south (+z), 15° each, by what is inside them. */
export type WheelModule = "HOMES" | "WORKS" | "STORE" | "PROMENADE" | "GREEN" | "SCAFFOLD";
export const WHEEL_MODULES: readonly WheelModule[] = [
  "HOMES", "GREEN", "GREEN", "GREEN", "WORKS", "HOMES", "PROMENADE", "HOMES", "STORE", "HOMES", "WORKS", "HOMES",
  "STORE", "GREEN", "GREEN", "GREEN", "HOMES", "WORKS", "HOMES", "PROMENADE", "SCAFFOLD", "HOMES", "WORKS", "HOMES",
];
const SPAN = 360 / WHEEL_MODULES.length;
const moduleAt = (m: number) => (m + 0.5) * SPAN;
/** Each workshop's blister on its crown: a bay for what is too big for the tube. */
const blisters: readonly StationEllipsoid[] = WHEEL_MODULES.flatMap((kind, m) => kind !== "WORKS" ? [] : [{
  name: `wheel-blister-${m}`, center: around(moduleAt(m), wheel.radius + 4, wheel.tube - 3), half: [8, 8, 22] as Vec3, yaw: -moduleAt(m) * DEG, finish: "hull" as const,
}]);
/** Each store's heat fins on its crown, standing up off the tube. */
const heatFins: readonly StationBox[] = WHEEL_MODULES.flatMap((kind, m) => kind !== "STORE" ? [] : [-1, 1].map(side =>
  box(`wheel-heat-fin-${m}-${side}`, around(moduleAt(m) + side * 3.6, wheel.radius + 3, wheel.tube + 4.5), [0.35, 5.5, 10], "radiator", 0.12, -(moduleAt(m) + side * 3.6) * DEG, 0, 0.3)));
/** The maintenance scaffold wrapped round the scaffold module, its two cranes standing over its crown. */
const scaffold: readonly StationBox[] = WHEEL_MODULES.flatMap((kind, m) => kind !== "SCAFFOLD" ? [] : [
  box(`wheel-scaffold-${m}`, around(moduleAt(m), wheel.radius, 2), [29, 29, 24], "structure", 2, -moduleAt(m) * DEG),
  box(`wheel-scaffold-cranes-${m}`, around(moduleAt(m), wheel.radius, 39), [6, 10, 22], "structure", 1, -moduleAt(m) * DEG),
]);

/** The authored orbital hull: bevels and ellipsoid axes are shared by meshing and flight collision. */
export const FARADAY_SHAPE = {
  /** The bounding radius of every solid: the solar wings' tips. */
  radius: 380,
  /** Where a ship holds over a docking collar, looking across the deck to the mast and the wheel's far arc: the review camera's docked view (build/space/shots.ts). */
  berth: { position: [collars[0]!.center[0] + 4, DOCK_DECK_TOP + 24, collars[0]!.center[2] - 8] as Vec3, forward: [-0.62, -0.4, 0.68] as Vec3 },
  wheel,
  hub,
  spokes,
  upperNeck,
  dockDeck,
  collars,
  cupola,
  deckCargo,
  traffic,
  mast,
  lowerNeck,
  spine,
  racks,
  cradle,
  cradleHull,
  solarBoom,
  solarWings,
  radiators,
  shield,
  reactor,
  tanks,
  boxes: [upperNeck, dockDeck, cupola, ...deckCargo, deckGantry, ...floodlights, mast, lowerNeck, ...spokes, spine, ...racks, ...cradle, solarBoom, ...solarWings, ...radiators, shield, ...heatFins, ...scaffold] as readonly StationBox[],
  ellipsoids: [hub, cradleHull, ...traffic, ...blisters, ...tanks, reactor] as readonly StationEllipsoid[],
  blisters,
  heatFins,
  scaffold,
  deckGantry,
  floodlights,
} as const;

/** A box's collider grown `skin` on every side: its faces out by the skin, its chamfers' planes out by as much. */
export const grown = ({ name, center, half, yaw, tilt, bevel, skin }: StationBox): ColliderSource =>
  ({ kind: "BOX", name, center, half: [half[0] + skin, half[1] + skin, half[2] + skin], yaw, tilt, bevel: bevel + skin * (2 - Math.SQRT2) });
/** Sampled spheres hold the wheel's fittings and its chord scallops; a collar's need only 0.12 m. */
const ringCollider = (ring: StationRing): ColliderSource => ({ kind: "RING", ...ring, tube: ring.tube + (ring === wheel ? WHEEL_SKIN + 0.2 : 0.12) });
export const FARADAY_COLLIDERS: readonly ColliderSource[] = [
  ...FARADAY_SHAPE.boxes.map(grown),
  { kind: "BOX", name: "docking-deck-fittings", center: [0, DOCK_DECK_TOP + DECK_FITTINGS / 2, 0], half: [dockDeck.half[0] - 0.5, DECK_FITTINGS / 2 + 0.2, dockDeck.half[2] - 0.5], bevel: 1 },
  ringCollider(wheel),
  ...collars.map(ringCollider),
  ...FARADAY_SHAPE.ellipsoids.map(({ name, center, half, yaw }): ColliderSource => ({ kind: "ELLIPSOID", name, center, half, yaw })),
];
