// The independent stations' flight silhouettes and solids, each sized from what it holds,
// docks and does, in station-local metres (+y up, −z north, +x east), as Faraday's are (station-shape.ts). The ships run
// 20 m (the Wayfarer) to 36 m (the Pathfinder); the industrial berths take the Pathfinder nose down onto 12 m collars with swing room.
// Gantry Works: the refinery that melts Gantry Rocks' spoil, built as one line along a keel truss, west to east, its
// long south side toward the rocks and Faraday: ore comes in at the pier's three hoppers, climbs the conveyor truss
// into the furnace pair's mouths under the sun furnace's dish, pours from ladles into the casting chain and the
// hall and leaves as ingots racked for Faraday at the east end; slag goes out on the north boom in bales. The shift
// crew lives in the homes hung under the keel and the crew block below it.
// Lunar Highport: the Tycho Ice Company's orbital depot. Eight ice tanks round a spine, the canister racks of the Moon
// Ice salvage below them, the harbourmaster's office on top with four berths on its arms, frost radiators under all.
// Deimos Freeport: a no-questions-asked port and salvage yard. Four old hulls bolted together with habs and cargo
// boxes welded on, a jury pier of four berths off the big hull's nose, and the scrapyard's cage of picked wrecks.
// Ellis Yard: Mara's family shipwrights, built in orbit along one truss keel that is also their slip, every module
// on one line along it. The dry-dock hoop closes its east end, a Wayfarer in work in its clamp arms, the keel threading
// its lower arc; west of it the parts store and the slip, a gantry crane over a half-built hull, run out of the
// Berth's open clamshell; then a ring of tanks round the tunnel to the workshop with its open hangar alongside, the
// strapped tank cluster, the stores module and the family's first, green one, with the radiators and the solar wing
// at the west end. The family's own hab hangs under the keel, its greenhouse dome west.
import type { ColliderSource, Vec3 } from "./content/types";
import { box, grown, type StationBox, type StationEllipsoid, type StationRing } from "./station-shape";
import { BEACON, BERTHS, HIGH_ROOM, LONG_BAR, SUN_CUPOLA, SUN_DECK } from "./sundown";

export type DepotModel = "WORKS" | "ICE" | "FREEPORT" | "YARD" | "BEAM" | "SUNDOWN";
export interface DepotShape {
  /** The bounding radius of every solid. */
  radius: number;
  /** Where a ship holds over its first berth, and its nose: the review's docked view (build/space/shots.ts). */
  berth: { position: Vec3; forward: Vec3 };
  boxes: readonly StationBox[];
  ellipsoids: readonly StationEllipsoid[];
  /** The berths' collars, each a ring round +y a ship comes down onto nose first. */
  collars: readonly StationRing[];
  /** Other rings round +y: Highport's walkways round its tanks. */
  rings: readonly StationRing[];
}
/** How far inside its collider an ellipsoid is drawn, so its patch plates, seams and bands stand proud within it. */
export const ELLIPSOID_SKIN = 0.35;

const DEG = Math.PI / 180;
const ellipsoid = (name: string, center: Vec3, half: Vec3, finish: StationEllipsoid["finish"], yaw = 0): StationEllipsoid => ({ name, center, half, yaw, finish });
const collar = (name: string, center: Vec3, radius = 6.5): StationRing => ({ name, center, radius, tube: 0.8, segments: 24 });

/** Gantry Works' hoppers along the ore pier, each a berth (z). */
export const WORKS_HOPPERS = [-38, 0, 38] as const;
/** The furnace pair either side of the line (z), and the conveyor's rise from the pier to their mouths. */
export const WORKS_FURNACES = [-16, 16] as const;
const CONVEYOR_RISE = Math.atan2(17, 76);
/**
 * The concentrator dish: a paraboloid `radius` round its rim with its focus `focal` out along its axis, the axis a box
 * frame's +y turned `yaw` and tilted `tilt`: straight at the sun from the Works' orbit (shared/sol-frame.ts SOL_SUN),
 * so the sun fills its bowl. It swings on trunnions at `pivot` on its
 * tower's yoke, its vertex `throw` out along the axis; `hub` is the beam house's radius round the axis behind it.
 */
export const WORKS_DISH = { pivot: [30, 72, 0] as Vec3, throw: 7, yaw: -99.15 * DEG, tilt: 62.65 * DEG, radius: 58, focal: 52, hub: 6 } as const;
/** A point in the dish's own axes (its vertex the origin, +y its axis) in the Works' axes. */
export function dishPoint([x, y, z]: Readonly<Vec3>): Vec3 {
  const { pivot, yaw, tilt } = WORKS_DISH, ty = y + WORKS_DISH.throw;
  const y1 = ty * Math.cos(tilt) - z * Math.sin(tilt), z1 = ty * Math.sin(tilt) + z * Math.cos(tilt);
  return [pivot[0] + x * Math.cos(yaw) + z1 * Math.sin(yaw), pivot[1] + y1, pivot[2] - x * Math.sin(yaw) + z1 * Math.cos(yaw)];
}
/** The dish's sag at `r` off its axis, and its back truss's depth behind the facets there. */
export const dishSag = (r: number) => r * r / (4 * WORKS_DISH.focal);
export const dishTruss = (r: number) => 7 - 4.2 * Math.min(1, r / WORKS_DISH.radius);
/** Where the secondary mirror stands on its quadpod out along the axis, short of the focus, throwing the light back to the hub. */
export const DISH_SECONDARY = 41;
/**
 * The dish's solids: its bowl in cells a quarter of its radius across, each a box in the dish's axes from the back
 * truss under the nearest of its rim to the facets over the furthest, cut to the rim (a ship meets the bowl near
 * where it is drawn).
 */
function dishCells(): StationBox[] {
  const { radius: R, yaw, tilt } = WORKS_DISH, out: StationBox[] = [], cell = R / 4;
  for (let i = -4; i < 4; i++) for (let j = -4; j < 4; j++) {
    const [x0, x1, z0, z1] = [i * cell, (i + 1) * cell, j * cell, (j + 1) * cell];
    const nx = x0 <= 0 && x1 >= 0 ? 0 : Math.min(Math.abs(x0), Math.abs(x1)), nz = z0 <= 0 && z1 >= 0 ? 0 : Math.min(Math.abs(z0), Math.abs(z1));
    if (nx * nx + nz * nz >= R * R - 4) continue;
    const wx = Math.sqrt(R * R - nz * nz), wz = Math.sqrt(R * R - nx * nx);
    const [a0, a1, b0, b1] = [Math.max(x0, -wx), Math.min(x1, wx), Math.max(z0, -wz), Math.min(z1, wz)];
    const fx = Math.max(Math.abs(a0), Math.abs(a1)), fz = Math.max(Math.abs(b0), Math.abs(b1));
    const near = Math.hypot(nx, nz), far = Math.min(R, Math.hypot(fx, fz));
    const y0 = dishSag(near) - dishTruss(near) - 0.4, y1 = dishSag(far) + 0.9;
    out.push(box(`dish-${i + 4}-${j + 4}`, dishPoint([(a0 + a1) / 2, (y0 + y1) / 2, (b0 + b1) / 2]), [(a1 - a0) / 2, (y1 - y0) / 2, (b1 - b0) / 2], "structure", 0.2, yaw, tilt, 0.3));
  }
  return out;
}
/** A slim box from `a` to `b`, `r` either side of its line: its +y runs along it. */
function strut(name: string, a: Vec3, b: Vec3, r: number, skin = 0.2): StationBox {
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d);
  return box(name, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], [r, L / 2, r], "structure", 0.1, Math.atan2(d[0], d[2]), Math.acos(d[1] / L), skin);
}
/** The secondary's quadpod legs, each from the bowl at `foot` off the axis (dish axes, round x and z) to the secondary's ring. */
export const QUADPOD = { foot: 40, head: 4 } as const;
/**
 * The pour, on each furnace's outboard side where the way in sees it: tapped south-east (north-east for the north
 * furnace) down a launder into its ladle, `size` times a 5.6 m one, tilted `tilt` on trunnions at (x, y, ±z) in its
 * stand, pouring east from its spout into the moulds of its casting chain, which runs east along ±z from `start`
 * under the pour at `pour` (its first mould `first`) to the turntable at `turn` and in to the casting hall's side
 * door at ±`door`, its moulds `pitch` apart.
 */
export const WORKS_LADLE = { x: 46, y: -1, z: 28, tilt: 40 * DEG, size: 1.5 } as const;
export const WORKS_CHAIN = { start: 41.7, first: 42.3, turn: 69.5, door: 17, pour: 56.72, pitch: 1.6 } as const;
/** The white-hot stream from the spout of the ladle at `z` (±WORKS_LADLE.z), arcing out and falling into the mould under it. */
export function pourStream(z: number): Vec3[] {
  const { x, y, tilt, size } = WORKS_LADLE, { pour } = WORKS_CHAIN;
  const lip = x + size * (3.3 * Math.cos(tilt) + 2.62 * Math.sin(tilt)), lipY = y + size * (2.62 * Math.cos(tilt) - 3.3 * Math.sin(tilt));
  return [[lip - 0.05, lipY, z], [lip + 0.75, lipY - 1.3, z], [pour - 0.25, -4.6, z], [pour - 0.04, -6.8, z], [pour, -8.5, z]];
}
/**
 * The launder of the furnace at `z`: from its tap hole, where the line to its ladle's mouth leaves the shell, falling a
 * metre to its end over the mouth; `angle` its heading round +y from +x toward +z.
 */
export function launderLine(z: number): { from: Vec3; to: Vec3; angle: number } {
  const to: Vec3 = [WORKS_LADLE.x + 1.6, 6.0, Math.sign(z) * WORKS_LADLE.z], angle = Math.atan2(to[2] - z, to[0] - 30);
  return { from: [30 + 10.4 * Math.cos(angle), 7.0, z + 10.4 * Math.sin(angle)], to, angle };
}
/** The shift homes hung under the keel west of the crew block, each a cabin's middle (x). */
export const SHIFT_HOMES = [-57, -50.2, -43.4, -36.6, -29.8] as const;
const works: DepotShape = {
  radius: 140,
  berth: { position: [-58, 36, 14], forward: [-0.5, -0.55, -0.67] },
  boxes: [
    box("keel", [22, -8, 0], [106, 2.5, 2.5], "structure", 0.5, 0, 0, 0.4),
    box("ore-pier", [-72, 0, 0], [10, 4.5, 58], "hull", 1.5, 0, 0, 0.5),
    ...WORKS_HOPPERS.map(z => box(`hopper-${z}`, [-72, 8.2, z], [8.5, 3.9, 8.5], "band", 1, 0, 0, 0.3)),
    box("conveyor", [-24, 13, 0], [3, 3, 39], "structure", 0.4, 90 * DEG, -CONVEYOR_RISE, 0.4),
    // The conveyor's mid-span trestle down to the keel, its head house over the keel, the two enclosed feeds to the hoods.
    box("conveyor-trestle", [-24, 2.5, 0], [1.4, 8, 3.6], "structure", 0.3, 0, 0, 0.3),
    box("feed-head", [17, 22.5, 0], [4, 4.5, 4.5], "band", 1, 0, 0, 0.4),
    ...WORKS_FURNACES.map(z => box(`feed-chute-${z}`, [23.25, 25, Math.sign(z) * 7.75], [1.4, 1.4, 5.1], "structure", 0.3, Math.sign(z) * Math.atan2(5.5, 8.5), 0, 0.3)),
    ...WORKS_FURNACES.map(z => box(`furnace-${z}`, [30, 0, z], [12, 19, 12], "band", 4.5, 0, 0, 0.4)),
    ...WORKS_FURNACES.map(z => box(`furnace-hood-${z}`, [30, 25, z], [6.5, 6.5, 6.5], "structure", 1.6, 0, 0, 0.3)),
    // The dish's tower standing on the keel between the furnaces, its azimuth turret, the yoke and the beam house; the
    // splitter under the turret and its two light ducts down into the hoods' crowns.
    box("dish-tower", [30, 11, 0], [6.9, 16.3, 2.9], "structure", 0.3, 0, 0, 0.3),
    box("dish-tower-head", [30, 43.4, 0], [5.4, 16.1, 2.9], "structure", 0.3, 0, 0, 0.3),
    box("dish-turret", [30, 62.1, 0], [5.0, 2.7, 5.0], "structure", 0.6, 0, 0, 0.3),
    box("dish-yoke", [30, 69.4, 0], [WORKS_DISH.hub + 2.1, 4.6, 2.6], "structure", 0.4, WORKS_DISH.yaw, 0, 0.3),
    box("dish-hub", dishPoint([0, -2.6, 0]), [WORKS_DISH.hub, 3.4, WORKS_DISH.hub], "structure", 0.6, WORKS_DISH.yaw, WORKS_DISH.tilt, 0.3),
    box("beam-splitter", [30, 37, 0], [5.4, 3.2, 3.8], "structure", 0.6, 0, 0, 0.3),
    ...WORKS_FURNACES.map(z => strut(`light-duct-${z}`, [30, 36.4, Math.sign(z) * 3.6], [30, 32.0, Math.sign(z) * 14.6], 1.1)),
    ...dishCells(),
    ...([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).map(([u, w]) => strut(`dish-leg-${u}-${w}`,
      dishPoint([u * QUADPOD.foot, dishSag(QUADPOD.foot) + 0.4, w * QUADPOD.foot]), dishPoint([u * QUADPOD.head, DISH_SECONDARY - 1.5, w * QUADPOD.head]), 0.6)),
    box("dish-secondary", dishPoint([0, DISH_SECONDARY, 0]), [QUADPOD.head + 1.2, 1.9, QUADPOD.head + 1.2], "structure", 0.4, WORKS_DISH.yaw, WORKS_DISH.tilt, 0.3),
    // The pour: each tap hole's launder, the ladle in its stand over its casting chain.
    ...WORKS_FURNACES.map(z => {
      const { from, to, angle } = launderLine(z), L = Math.hypot(to[0] - from[0], to[2] - from[2]);
      return box(`launder-${z}`, [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2], [L / 2, 1.0, 1.1], "brass", 0.2, -angle, 0, 0.2);
    }),
    ...WORKS_FURNACES.map(z => box(`ladle-${z}`, [WORKS_LADLE.x + 0.6, -2.55, Math.sign(z) * (WORKS_LADLE.z + 0.6)], [5.9, 7.85, 6.4], "band", 0.6, 0, 0, 0.3)),
    // The casting chains: open moulds from under each ladle east along its side to the turntable and in through the
    // hall's side door, carried on outriggers off the keel (stayed to its top) and brackets off the hall; the casts
    // leave the hall's east end for the racks.
    ...WORKS_FURNACES.map(z => box(`chain-run-${z}`, [(WORKS_CHAIN.start + WORKS_CHAIN.turn + 1.6) / 2, -9.2, Math.sign(z) * WORKS_LADLE.z], [(WORKS_CHAIN.turn + 1.6 - WORKS_CHAIN.start) / 2, 1.1, 1.6], "structure", 0.3, 0, 0, 0.3)),
    ...WORKS_FURNACES.map(z => box(`chain-turn-${z}`, [WORKS_CHAIN.turn, -9.2, Math.sign(z) * (WORKS_CHAIN.door + WORKS_LADLE.z - 1.6) / 2], [1.6, 1.1, (WORKS_LADLE.z - 1.6 - WORKS_CHAIN.door) / 2], "structure", 0.3, 0, 0, 0.3)),
    ...WORKS_FURNACES.map(z => box(`ingot-run-${z}`, [98, -8.6, z * 0.7], [2.6, 1.1, 1.6], "structure", 0.3, 0, 0, 0.3)),
    ...[44, 51, 58].map(x => box(`mould-outrigger-${x}`, [x, -10.9, 0], [0.6, 0.6, WORKS_LADLE.z + 6], "structure", 0.15, 0, 0, 0.2)),
    ...[-1, 1].flatMap(s => [WORKS_CHAIN.turn - 1.35, WORKS_CHAIN.turn + 1.35].map(x => box(`mould-bracket-${s}-${x}`, [x, -10.9, s * (WORKS_CHAIN.door + WORKS_LADLE.z + 2) / 2], [0.5, 0.6, (WORKS_LADLE.z + 2 - WORKS_CHAIN.door) / 2], "structure", 0.15, 0, 0, 0.2))),
    box("casting-hall", [80, -3, 0], [16, 10, 17], "band", 2.5, 0, 0, 0.5),
    ...[-1, 1].map(s => box(`ingot-rack-${s}`, [114, -4, s * 11], [14, 7, 7.5], "structure", 0.5, 0, 0, 0.4)),
    // The stacking crane riding rails along the racks' tops.
    box("ingot-crane", [107, 6, 0], [2.2, 3, 19], "structure", 0.3, 0, 0, 0.3),
    box("crew-neck", [4, -14, 0], [2.4, 4.5, 2.4], "structure", 0.4),
    box("crew-block", [4, -25, 0], [22, 7, 11], "hull", 2, 0, 0, 0.5),
    // The shift homes hung in a row from the keel, their catwalk along the south side out onto the crew block's roof.
    box("shift-homes", [(SHIFT_HOMES[0] + SHIFT_HOMES[4]) / 2, -14.6, 0.5], [(SHIFT_HOMES[4] - SHIFT_HOMES[0]) / 2 + 3.3, 4.2, 4.6], "hull", 0.4, 0, 0, 0.3),
    box("shift-catwalk", [-21.05, -17.6, 3.6], [5.55, 0.9, 0.9], "structure", 0.1, 0, 0, 0.2),
    box("slag-boom", [74, -12, -38], [1.8, 1.8, 21], "structure", 0.4),
  ],
  ellipsoids: [
    ellipsoid("slag-bale-0", [74, -12, -66], [9, 7, 8], "structure"),
    ellipsoid("slag-bale-1", [87, -19, -62], [6.5, 5.5, 6], "structure"),
    ellipsoid("slag-bale-2", [62, -20, -63], [5.5, 4.5, 5.5], "structure"),
  ],
  collars: WORKS_HOPPERS.map(z => collar(`hopper-collar-${z}`, [-72, 12.4, z])),
  rings: [],
};

/**
 * Highport's berth arms, each run out from its lock on the harbour office's wall (x, z) `way` degrees east of south
 * (+z). None runs north: the office's north wall is the walked room's window onto the Moon, and an arm there crossed
 * it and locked onto a pier with no door. The fourth berth stands beside the south one instead, the pair splayed.
 */
const ICE_ARMS = [
  { name: "east", lock: [13, 0], way: 90 },
  { name: "west", lock: [-13, 0], way: -90 },
  { name: "south-east", lock: [6.5, 13], way: 30 },
  { name: "south-west", lock: [-6.5, 13], way: -30 },
] as const;
/** Arm half-width; arm end and berth pad centre measured out from the lock. */
const ARM = { half: 3.2, reach: 47.5, pad: 53 } as const;
/** A berth arm's box: square to its wall it stands 0.5 m off it; splayed, it runs in until both corners reach the wall. */
const iceArm = ({ name, lock: [x, z], way }: (typeof ICE_ARMS)[number]) => {
  const d = [Math.sin(way * DEG), Math.cos(way * DEG)] as const, normal = Math.abs(x) > Math.abs(z) ? Math.abs(d[0]) : Math.abs(d[1]);
  const inner = normal > 0.999 ? -0.5 : ARM.half * Math.tan(Math.acos(normal)) + 0.5, middle = (ARM.reach - inner) / 2;
  return box(`arm-${name}`, [x + d[0] * middle, 59, z + d[1] * middle], [ARM.half, 2.4, (ARM.reach + inner) / 2], "hull", 0.8, way * DEG, 0, 0.4);
};
const icePad = ({ lock: [x, z], way }: (typeof ICE_ARMS)[number], y: number): Vec3 => [x + Math.sin(way * DEG) * ARM.pad, y, z + Math.cos(way * DEG) * ARM.pad];
const around = (degrees: number, r: number, y: number): Vec3 => [r * Math.cos(degrees * DEG), y, r * Math.sin(degrees * DEG)];
/** Highport's tank slots (row y, angle round the spine); the one named EMPTY_TANK stands empty in its frame, its tank away. */
export const ICE_TANKS = [24, -6].flatMap(y => [45, 135, 225, 315].map(a => ({ y, a })));
export const EMPTY_TANK = { y: 24, a: 315 } as const;
const TANK = 13;
const ice: DepotShape = {
  radius: 100,
  berth: { position: [80, 86, 14], forward: [-0.45, -0.7, -0.55] },
  boxes: [
    box("spine", [0, 0, 0], [5, 54, 5], "structure", 1, 0, 0, 0.5),
    box("harbour-office", [0, 58.5, 0], [13, 6.3, 13], "hull", 2.5, 0, 0, 0.5),
    ...ICE_ARMS.map(iceArm),
    ...ICE_ARMS.map(arm => box(`berth-pad-${arm.name}`, icePad(arm, 59), [7.5, 2.8, 7.5], "band", 1.2, 0, 0, 0.3)),
    box("mast", [0, 78, 0], [1.6, 14, 1.6], "structure", 0.3, 0, 0, 0.3),
    // The receiving dishes on the office roof, the largest aside to the south-west, the two smaller to the east.
    box("dish-main", [-6.5, 71.5, 6.5], [6.5, 6.8, 6.5], "structure", 0.5, 0, 0, 0.3),
    ...[-1, 1].map(s => box(`dish-east-${s}`, [7.5, 68.3, s * 7.5], [3.4, 3.5, 3.4], "structure", 0.3, 0, 0, 0.3)),
    // The purification skid on the spine under the tanks: filters, the steriliser drum, pumps and the manifold.
    box("purification-skid", [0, -23, 0], [13, 3, 13], "structure", 0.5, 0, 0, 0.4),
    ...ICE_TANKS.map(({ y, a }) => box(`tank-strut-${y}-${a}`, around(a, 7, y), [3, 0.9, 0.9], "structure", 0.2, -a * DEG)),
    ...cage(`empty-tank-frame`, around(EMPTY_TANK.a, 21, EMPTY_TANK.y), [11, 11, 11], 0.7),
    ...[0, 90, 180, 270].map(a => box(`canister-rack-${a}`, around(a, 30, -36), [9, 10, 9], "structure", 0.5, -a * DEG, 0, 0.4)),
    ...[0, 90].map((a, k) => box(`frost-radiator-${a}`, [0, -66.5 + k * 0.3, 0], [26 - k * 2, 13 - k * 0.4, 0.5], "radiator", 0.2, -a * DEG, 0, 0.3)),
  ],
  ellipsoids: ICE_TANKS.filter(t => t.y !== EMPTY_TANK.y || t.a !== EMPTY_TANK.a)
    .map(({ y, a }) => ellipsoid(`ice-tank-${y}-${a}`, around(a, 21, y), [TANK, TANK, TANK], "tank")),
  collars: ICE_ARMS.map(arm => collar(`berth-collar-${arm.name}`, icePad(arm, 62.2), 6)),
  rings: ICE_TANKS.filter(t => t.y !== EMPTY_TANK.y || t.a !== EMPTY_TANK.a)
    .map(({ y, a }) => ({ name: `tank-walk-${y}-${a}`, center: around(a, 21, y), radius: TANK + 0.95, tube: 0.5, segments: 48 })),
};

/** Deimos' pier arms (z, yaw): crooked, each welded on where it would go. */
const PIER_ARMS = [{ z: -92, y: -6, yaw: 3 * DEG }, { z: -110, y: -7, yaw: -4 * DEG }] as const;
/** A point `x` along a pier arm from its middle, `up` above its centreline. */
const onArm = (arm: (typeof PIER_ARMS)[number], x: number, up: number): Vec3 => [x * Math.cos(arm.yaw), arm.y + up, arm.z - x * Math.sin(arm.yaw)];
export const FREEPORT_BERTHS: readonly Vec3[] = PIER_ARMS.flatMap(arm => [-28, 28].map(x => onArm(arm, x, 0)));
/** Gutted hull envelopes and the cut planes in their own axes; the removed side is above `cut`. */
export const FREEPORT_HULKS = [
  { hull: ellipsoid("hulk-0", [64, -8, 74], [8, 6, 20], "hull", -70 * DEG), axis: 0, cut: -0.05 },
  { hull: ellipsoid("hulk-1", [52, -16, 82], [6, 6, 7], "band", 30 * DEG), axis: 1, cut: 1 },
] as const;
/**
 * Three bands of twelve shell panels, in each hull's yaw frame. Their bounds follow both the outer plating and the
 * inner ribs, never the gutted volume or the removed half. The small cells deliberately overlap at their seams.
 */
function hulkPanels({ hull, axis, cut }: (typeof FREEPORT_HULKS)[number]): StationBox[] {
  const outer: Vec3 = [hull.half[0] - ELLIPSOID_SKIN, hull.half[1] - ELLIPSOID_SKIN, hull.half[2] - ELLIPSOID_SKIN];
  const inner: Vec3 = [outer[0] - 1.9, outer[1] - 1.9, outer[2] - 1.9];
  const u = axis === 0 ? 1 : 0, v = 2, panels: StationBox[] = [];
  for (let band = 0; band < 3; band++) for (let sector = 0; sector < 12; sector++) {
    const lo: [number, number, number] = [Infinity, Infinity, Infinity], hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (const radii of [outer, inner]) {
      const end = Math.acos(-cut / radii[axis]);
      for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
        const polar = end * (band + i / 4) / 3, angle = 2 * Math.PI * (sector + j / 4) / 12;
        const p: [number, number, number] = [0, 0, 0];
        p[axis] = Math.min(cut, -radii[axis] * Math.cos(polar));
        p[u] = radii[u] * Math.sin(polar) * Math.cos(angle);
        p[v] = radii[v] * Math.sin(polar) * Math.sin(angle);
        for (const a of [0, 1, 2] as const) { lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]); }
      }
    }
    const middle: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2], local = turned(middle, hull.yaw, 0);
    panels.push(box(`${hull.name}-shell-${band}-${sector}`, [local[0] + hull.center[0], local[1] + hull.center[1], local[2] + hull.center[2]],
      [(hi[0] - lo[0]) / 2, (hi[1] - lo[1]) / 2, (hi[2] - lo[2]) / 2], hull.finish, 0, hull.yaw, 0, 0));
  }
  return panels;
}
const freeport: DepotShape = {
  radius: 140,
  berth: { position: [46, 24, -78], forward: [-0.45, -0.6, -0.66] },
  boxes: [
    box("hull-b", [36, 6, -14], [11, 10, 48], "structure", 4.5, -38 * DEG, 0, 0.4),
    box("weld-b", [17, 4, -6], [8, 5, 5], "structure", 0.8, -38 * DEG, 0, 0.3),
    box("weld-c", [-16, -5, 10], [10, 4.5, 4.5], "structure", 0.8, 52 * DEG, 0, 0.3),
    box("weld-d", [6, -14, 34], [3, 9, 3], "structure", 0.5, 0, 0, 0.3),
    box("hab-0", [0, 14.6, -24], [9, 3, 14], "band", 1, 0, 0, 0.4),
    box("hab-1", [2, 19.4, -22], [7, 2.6, 10], "hull", 0.9, 6 * DEG, 0, 0.4),
    box("hab-2", [-1, 23.6, -25], [5, 2.2, 7], "structure", 0.8, -9 * DEG, 0, 0.4),
    box("hab-south", [-4, 13, 26], [7, 4.5, 9], "hull", 1.2, 0, 0, 0.4),
    box("crane-post", [42, 22, -30], [1.2, 8, 1.2], "structure", 0.3, 0, 0, 0.2),
    box("crane-jib", [36, 30.5, -22], [1, 1, 11], "structure", 0.3, -38 * DEG, 0, 0.2),
    ...cage("scaffold", [-40, -9, 30], [9, 12, 9], 0.6),
    box("mast", [0, 27, 6], [1.4, 14.5, 1.4], "structure", 0.3, 0, 0, 0.3),
    box("sign", [0, 37, 6], [4.6, 4.6, 0.5], "band", 0.3, 0, 0, 0.3),
    box("pier-0", [1, -4.5, -80], [2.6, 2.6, 9], "structure", 0.5, 6 * DEG, 4 * DEG, 0.3),
    box("pier-1", [2, -6, -96], [2.6, 2.6, 9], "structure", 0.5, -5 * DEG, 0, 0.3),
    box("pier-2", [0.5, -7, -111], [2.4, 2.4, 8], "structure", 0.5, 8 * DEG, -3 * DEG, 0.3),
    ...PIER_ARMS.map(arm => box(`pier-arm-${-arm.z}`, [0, arm.y, arm.z], [26, 2, 2], "structure", 0.5, arm.yaw, 0, 0.3)),
    ...PIER_ARMS.flatMap(arm => [-28, 28].map(x => box(`berth-pad-${-arm.z}-${x}`, onArm(arm, x, 0), [7, 2.4, 7], "band", 0.8, arm.yaw, 0, 0.3))),
    box("scrap-tether", [28, -8, 46], [22, 1.5, 1.5], "structure", 0.3, -40 * DEG, 0, 0.2),
    ...cage("scrapyard", [60, -10, 72], [28, 18, 26], 1.2),
    ...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([sx, sz]) => box(`scrapyard-flood-${sx}-${sz}`, [60 + sx! * 22, 5.4, 72 + sz! * 20], [1.6, 0.7, 1.6], "structure", 0.2)),
    box("hulk-box-0", [50, -2, 62], [6, 4, 10], "band", 0.6, 20 * DEG, 0.4),
    box("hulk-box-1", [72, -20, 84], [5, 5, 8], "structure", 0.6, -30 * DEG, -0.3),
    ...FREEPORT_HULKS.flatMap(hulkPanels),
  ],
  ellipsoids: [
    ellipsoid("hull-a", [0, 0, 0], [15, 13, 72], "hull"),
    ellipsoid("hull-c", [-32, -9, 18], [11, 10, 46], "tank", 52 * DEG),
    ellipsoid("hull-d", [10, -26, 40], [7, 6, 22], "band", -12 * DEG),
  ],
  collars: FREEPORT_BERTHS.map(([x, y, z]) => collar(`berth-collar-${Math.round(x)}-${Math.round(-z)}`, [x, y + 2.7, z], 6)),
  rings: [],
};
/**
 * Ellis Yard's dry-dock hoop: a box-section ring round local +x (the line, east), its centreline `radius` out, `depth`
 * deep and `width` wide, at the keel's east end with the keel threading its lower arc. Its four clamp carriages ride
 * the inner track at `clamps` (degrees round from the crown toward +z), the crane trolley at the crown.
 */
export const YARD_HOOP = { center: [68, 0, 0] as Vec3, radius: 23, depth: 4.4, width: 6, clamps: [50, 130, 230, 310] as const };
/** The hull in work in the hoop: a Wayfarer nose east, her origin `at` (build/station/yard-wayfarer.ts builds her), the ring round her forebody. */
export const YARD_HULL: Vec3 = [YARD_HOOP.center[0] - 2, -0.4, 0];
const HOOP_SEGMENTS = 24;
/** A box on the hoop at `degrees` round from its crown toward +z, `r` out from its axis: local +y radial, +z along the ring. */
const onHoop = (name: string, degrees: number, r: number, half: Vec3, finish: StationBox["finish"], skin: number): StationBox => {
  const [cx, cy, cz] = YARD_HOOP.center, t = degrees * DEG;
  return box(name, [cx, cy + r * Math.cos(t), cz + r * Math.sin(t)], half, finish, 0.2, 0, t, skin);
};
const hoopInner = YARD_HOOP.radius - YARD_HOOP.depth / 2, hoopOuter = YARD_HOOP.radius + YARD_HOOP.depth / 2;

/**
 * The keel truss the whole yard rides on, along x from the solar wing's gimbal through the hoop's lower arc: its
 * centreline at (`y`, `z`), `half` its section. The modules' line runs `line` over it (their common axis, y; z 0).
 */
export const YARD_KEEL = { from: -64, to: 75, y: -16.5, z: 0, half: 3, line: 0 };
/**
 * The slip on the keel from the Berth's open door to the parts store: a deck on trestles, its top at `top` (the
 * Berth's bay floor), from `from` to `to`, its edge girders (the crane's rails) at `rails` (z).
 */
export const YARD_SLIP = { from: 22, to: 50, top: -9, rails: [-7.4, 7.4] as const };
/** The gantry crane riding the slip's edge girders on legs at `legs` (x), its girders along the slip `beam` up. */
export const YARD_CRANE = { legs: [24, 46] as const, beam: 16 };
/**
 * A hull frame in build: along x from `from` to `to`, its nose at `to` (`nose` 1) or `from` (−1), round its axis
 * through `center` (y, z), `radius` at its widest; its stern `plated` of its length in plate, the rest bare ribs.
 */
export interface YardFrame { from: number; to: number; center: Vec3; radius: number; plated: number; nose: 1 | -1 }
/** A hull frame's radius `s` of the way from stern to nose: full a third of the way, tapering to a tight nose. */
export const frameRadius = (f: YardFrame, s: number) => f.radius * Math.max(0.12, Math.sin(Math.PI * (0.2 + 0.8 * s)) ** 0.5);
/** How far from stern to nose `x` stands along a hull frame, 0–1. */
export const frameShare = (f: YardFrame, x: number) => (f.nose > 0 ? x - f.from : f.to - x) / (f.to - f.from);
/** The hull half built on the slip under the crane, nose to the hoop, on its trolley. */
export const YARD_RUNABOUT: YardFrame = { from: 26, to: 43, center: [0, -4.1, 0], radius: 3.6, plated: 0.4, nose: 1 };
/** The open hangar alongside the workshop (north): a framed bay from `min` to `max`, open north and east to the way in. */
export const YARD_HANGAR = { min: [-40, -10, -34] as Vec3, max: [-18, 8, -15] as Vec3 };
/** The hull frame in the open hangar, a smaller boat bare to her ribs. */
export const YARD_HANGAR_HULL: YardFrame = { from: -37, to: -21, center: [0, -4.6, -24.5], radius: 3.2, plated: 0.2, nose: -1 };
/** Roof hoist geometry shared by its drawing, moving hook and flight obstruction. */
export const YARD_HANGAR_HOIST = (() => {
  const h = YARD_HANGAR_HULL, hook = h.center[1] + h.radius + 1.6;
  return { x: (h.from + h.to) / 2 + 2, z: (YARD_HANGAR.min[2] + YARD_HANGAR.max[2]) / 2, top: YARD_HANGAR.max[1] - 0.3, hook, falls: hook + 1.05 * 0.9 };
})();
/** The envelope is metadata, not a filled bay: four clad faces, its open-side posts, boat and hoist. */
function hangarSolids(): StationBox[] {
  const { min, max } = YARD_HANGAR, mx = (min[0] + max[0]) / 2, mz = (min[2] + max[2]) / 2;
  const halfX = (max[0] - min[0]) / 2, halfY = (max[1] - min[1]) / 2, halfZ = (max[2] - min[2]) / 2;
  const h = YARD_HANGAR_HULL, hoist = YARD_HANGAR_HOIST;
  return [
    box("hangar-roof", [mx, max[1], mz], [halfX + 0.6, 0.6, halfZ + 0.6], "structure"),
    box("hangar-floor", [mx, min[1], mz], [halfX + 0.6, 0.6, halfZ + 0.6], "structure"),
    box("hangar-west", [min[0], (min[1] + max[1]) / 2, mz], [0.6, halfY, halfZ], "structure"),
    box("hangar-south", [mx, (min[1] + max[1]) / 2, max[2]], [halfX, halfY, 0.6], "structure"),
    ...([[max[0], min[2]], [mx, min[2]], [max[0], mz]] as const).map(([x, z], k) =>
      box(`hangar-post-${k}`, [x, (min[1] + max[1]) / 2, z], [0.6, halfY, 0.6], "structure")),
    ...Array.from({ length: 4 }, (_, k) => {
      const x = h.from + (k + 0.5) * (h.to - h.from) / 4, r = frameRadius(h, frameShare(h, x));
      return box(`hangar-boat-${k}`, [x, h.center[1], h.center[2]], [(h.to - h.from) / 8, r, r], "structure");
    }),
    ...[0.24, 0.68].map((s, k) => {
      const x = h.to - s * (h.to - h.from), r = frameRadius(h, s), top = h.center[1] - 0.35 * r;
      return box(`hangar-saddle-${k}`, [x, (min[1] + top) / 2, h.center[2]], [0.45, (top - min[1]) / 2, 0.85 * r], "structure");
    }),
    box("hangar-hoist", [hoist.x, hoist.top - 0.7, hoist.z], [1.02, 0.55, 1.2], "structure"),
    // The narrow hook and falls' swept run, not the empty space under the whole roof.
    box("hangar-hook", [hoist.x, (hoist.hook + hoist.top) / 2, hoist.z],
      [0.65, (hoist.top - hoist.hook) / 2 + 0.8, 0.65], "structure"),
  ];
}
/**
 * The strapped tank cluster round the tunnel between the stores module and the workshop: tanks along x centred at
 * `x`, `length` between their domes, on a square grid `pitch` apart round the line (the middle the tunnel's).
 */
export const YARD_TANKS = { x: -42.75, length: 5.4, dome: 1.2, radius: 2.4, pitch: 5.6 };
/** The ring of tanks round the tunnel from the workshop to the Berth: `count` of them `ring` out, turned off the keel below. */
export const YARD_TANK_RING = { x: -15.5, length: 5, dome: 1, radius: 2.2, ring: 6.2, count: 6, first: 30 };

/**
 * A pressure can: round local `axis` (0 x, 1 y, 2 z) through `center` (its own coordinate on that axis 0), `radius` out,
 * from `from` to `to` along the axis, with domed ends `domes` deep, or a cone to a throat `cones` (build/space/
 * pressure-module.ts). The walked rooms stand apart from them, dressed outside their windows (shared/window-dressing.ts).
 */
export interface YardCan { readonly axis: 0 | 1 | 2; readonly center: Vec3; readonly radius: number; readonly from: number; readonly to: number; readonly domes: readonly [number, number]; readonly cones?: readonly [number | null, number | null] }
export const YARD_CANS: Readonly<Record<"berth" | "tunnelA" | "workshop" | "tunnelB" | "stores" | "tunnelC" | "croft" | "family" | "stair", YardCan>> = {
  // The line, east to west on one axis: the Berth's hangar, the biggest, its east end the open clamshell onto the
  // slip, domed west to the tunnel through the tank ring; Mara's workshop, coned both ends; the tunnel through the
  // strapped tank cluster; the stores module at the keel's west end.
  berth: { axis: 0, center: [0, 0, 0], radius: 12.5, from: -6, to: 20, domes: [4, 0] },
  tunnelA: { axis: 0, center: [0, 0, 0], radius: 2.8, from: -20.8, to: -9.6, domes: [0, 0] },
  workshop: { axis: 0, center: [0, 0, 0], radius: 9.5, from: -35, to: -24, domes: [3.5, 3.5], cones: [2.8, 3.0] },
  tunnelB: { axis: 0, center: [0, 0, 0], radius: 2.6, from: -47, to: -38.5, domes: [0, 0] },
  stores: { axis: 0, center: [0, 0, 0], radius: 7.5, from: -60, to: -50, domes: [2.5, 3], cones: [2.6, 2.8] },
  // The family's first module, the green croft, hung under the keel below the Berth's door, its tunnel climbing past
  // the keel into the Berth's belly; the family's own hab under the workshop, its greenhouse on its west end and its
  // stair climbing past the keel into the workshop's belly.
  tunnelC: { axis: 1, center: [9, 0, 0], radius: 2.4, from: -24, to: -11, domes: [0, 0] },
  croft: { axis: 0, center: [0, -29, 0], radius: 6, from: 5, to: 13, domes: [3, 2], cones: [null, 2.6] },
  family: { axis: 0, center: [0, -31, 0], radius: 7.5, from: -34, to: -12, domes: [0, 3.5], cones: [null, 2.4] },
  stair: { axis: 1, center: [-29, 0, 0], radius: 1.5, from: -24, to: -8, domes: [0, 0] },
};
/** The family hab's greenhouse: a glazed geodesic dome `radius` round on its west end, bulging west from `center`. */
export const YARD_GREENHOUSE = { center: [-34, -31, 0] as Vec3, radius: 7.5 };
/**
 * A can's flight solids: four boxes along its axis whose union is the octagon round its section (two square crosses a
 * quarter turn apart, each arm `tan 22.5°` of the radius wide) and an ellipsoid over each dome.
 */
function canSolids(name: string, c: YardCan, skin: number): { boxes: StationBox[]; ellipsoids: StationEllipsoid[] } {
  const L = (c.to - c.from) / 2, mid = (c.from + c.to) / 2, R = c.radius, w = R * Math.tan(Math.PI / 8);
  const at = (t: number): Vec3 => [c.axis === 0 ? t : c.center[0], c.axis === 1 ? t : c.center[1], c.axis === 2 ? t : c.center[2]];
  const boxes = c.axis === 1
    ? [0, 45].flatMap(turn => ([[R, L, w], [w, L, R]] as const).map((half, k) => box(`${name}-${turn}-${k}`, at(mid), half, "hull", 0.2, turn * DEG, 0, skin)))
    : [0, 45].flatMap(turn => ([[L, R, w], [L, w, R]] as const).map((half, k) => box(`${name}-${turn}-${k}`, at(mid), half, "hull", 0.2, c.axis === 2 ? -90 * DEG : 0, turn * DEG, skin)));
  const grownDome = (d: number): Vec3 => [(c.axis === 0 ? d : R) + skin, (c.axis === 1 ? d : R) + skin, (c.axis === 2 ? d : R) + skin];
  const ellipsoids = ([[c.from, c.domes[0]], [c.to, c.domes[1]]] as const).filter(([, d]) => d > 0)
    .map(([t, d], k) => ellipsoid(`${name}-dome-${k}`, at(t), grownDome(d), "hull"));
  return { boxes, ellipsoids };
}
/**
 * The sun from the Faraday-facing Ellis Yard in its own axes: 17° up, from its orbit's bearing
 * (content/systems/sol.ts, shared/sol-frame.ts SOL_SUN). The wing faces it; the radiators stand edge-on to it.
 */
export const YARD_SUN: Vec3 = [-0.605216, 0.300889, -0.737007];
const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };
/** `v` turned by a box frame's tilt about +x, then its yaw about +y (build/space/depot-kit.ts `inFrame`). */
function turned(v: Vec3, yaw: number, tilt: number): Vec3 {
  const y = v[1] * Math.cos(tilt) - v[2] * Math.sin(tilt), z = v[1] * Math.sin(tilt) + v[2] * Math.cos(tilt);
  return [v[0] * Math.cos(yaw) + z * Math.sin(yaw), y, -v[0] * Math.sin(yaw) + z * Math.cos(yaw)];
}
/**
 * The solar wing on its gimbal at the keel's west tip: two blades `length` long and `width` across, from `root` out
 * either way along their frame's +y, their faces (+z) square to the sun: +x horizontal across it, +y the rest.
 */
export const YARD_WING = (() => {
  const sun = unit(YARD_SUN), across = unit([sun[2], 0, -sun[0]]);
  const up: Vec3 = [sun[1] * across[2] - sun[2] * across[1], sun[2] * across[0] - sun[0] * across[2], sun[0] * across[1] - sun[1] * across[0]];
  return { at: [YARD_KEEL.from - 4, YARD_KEEL.y, YARD_KEEL.z] as Vec3, yaw: Math.atan2(-up[0], -up[2]), tilt: -Math.acos(up[1]), root: 3, length: 34, width: 13 };
})();
/**
 * The radiators on their mast hung under the keel by the stores module, the mast at (`x`, `z`) down to `foot`: a panel
 * `half` (along, up, thick) either side of it along the sun's bearing, so both stand edge-on to it.
 */
export const YARD_RADIATORS = (() => {
  const x = -54, z = 0, half: Vec3 = [8, 6.5, 0.14], sun = unit([YARD_SUN[0], 0, YARD_SUN[2]]), out = half[0] + 0.9;
  return { x, z, foot: -47, half, yaw: Math.atan2(-sun[2], sun[0]), centers: [-1, 1].map(s => [x + s * out * sun[0], -35, z + s * out * sun[2]] as Vec3) };
})();
/**
 * The Berth's east door onto the slip: its end dome (`depth` deep over the hull's `radius`) split down its middle into
 * a north and a south leaf, each hinged at its edge on the bulkhead at `x` and swung `open` out to its side, the lit bay
 * open behind them.
 */
export const YARD_CLAMSHELL = { x: YARD_CANS.berth.to, radius: YARD_CANS.berth.radius, depth: 4.5, open: 112 * DEG };
/** A leaf's turn about +y as it stands open (`side` −1 north, 1 south). */
export const clamshellYaw = (side: -1 | 1) => -side * YARD_CLAMSHELL.open;
/** A point on a clamshell leaf as it closed the bay (`side` −1 north, 1 south), turned open round its hinge. */
export function clamshellPoint(side: -1 | 1, [x, y, z]: Readonly<Vec3>): Vec3 {
  const { x: hx, radius } = YARD_CLAMSHELL, hz = side * radius, a = clamshellYaw(side), dx = x - hx, dz = z - hz;
  return [hx + dx * Math.cos(a) + dz * Math.sin(a), y, hz - dx * Math.sin(a) + dz * Math.cos(a)];
}
/** The spacewalker at work on the hoop's east face, `degrees` round from its crown toward +z. */
export const YARD_WALKER = { degrees: 300, out: 0.5 };

/** Ellis's family yard: the hoop with its Wayfarer, the slip and crane, the pressure cans on the keel and under it, tanks, radiators and solar wing. */
const yardCans = Object.entries(YARD_CANS).map(([name, can]) => canSolids(`${name}-hull`, can, 0.5));
const yard: DepotShape = (() => {
  const K = YARD_KEEL, S = YARD_SLIP, C = YARD_CRANE, H = YARD_HOOP, F = YARD_RUNABOUT, T = YARD_TANKS, R = YARD_TANK_RING, [hx, hy, hz] = H.center;
  const keelTop = K.y + K.half, keelBottom = K.y - K.half;
  /** A box from its corners. */
  const span = (name: string, min: Vec3, max: Vec3, finish: StationBox["finish"], skin = 0.3) =>
    box(name, [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2], [(max[0] - min[0]) / 2, (max[1] - min[1]) / 2, (max[2] - min[2]) / 2], finish, 0.2, 0, 0, skin);
  const tankReach = T.pitch + T.radius + 0.6, ringReach = R.ring + R.radius + 0.5;
  const boxes: StationBox[] = [
    ...yardCans.flatMap(({ boxes }) => boxes),
    // The keel truss everything rides on, and what it carries.
    span("yard-keel", [K.from, keelBottom, K.z - K.half], [K.to, keelTop, K.z + K.half], "structure"),
    span("wing-boom", [YARD_WING.at[0] - 1, K.y - 1.2, K.z - 1.2], [K.from, K.y + 1.2, K.z + 1.2], "structure"),
    ...[-1, 1].map(s => box(`wing-${s < 0 ? "lower" : "upper"}`,
      ((v: Vec3): Vec3 => [v[0] + YARD_WING.at[0], v[1] + YARD_WING.at[1], v[2] + YARD_WING.at[2]])(turned([0, s * (YARD_WING.root + YARD_WING.length / 2), 0], YARD_WING.yaw, YARD_WING.tilt)),
      [YARD_WING.width / 2, YARD_WING.length / 2 + 0.2, 0.2], "structure", 0.05, YARD_WING.yaw, YARD_WING.tilt, 0.2)),
    span("radiator-mast", [YARD_RADIATORS.x - 0.8, YARD_RADIATORS.foot, YARD_RADIATORS.z - 0.8], [YARD_RADIATORS.x + 0.8, keelBottom, YARD_RADIATORS.z + 0.8], "structure", 0.2),
    ...YARD_RADIATORS.centers.map((at, k) => box(`radiator-${k}`, at, YARD_RADIATORS.half, "radiator", 0.05, YARD_RADIATORS.yaw, 0, 0.3)),
    // Saddles and pylons from the keel up to the line's undersides.
    ...([["berth", [-2, 3, 15]], ["workshop", [-32, -27]], ["stores", [-57, -53]]] as const).flatMap(([name, xs]) =>
      xs.map(x => span(`saddle-${name}-${x}`, [x - 1.6, keelTop, -3.6], [x + 1.6, K.line - YARD_CANS[name].radius + 1, 3.6], "structure", 0.1))),
    // The strapped tank cluster and the tank ring, each on its frames round its tunnel.
    span("tank-cluster", [T.x - T.length / 2 - T.dome - 0.5, K.line - tankReach, -tankReach], [T.x + T.length / 2 + T.dome + 0.5, K.line + tankReach, tankReach], "tank"),
    span("tank-ring", [R.x - R.length / 2 - R.dome - 0.3, K.line - ringReach, -ringReach], [R.x + R.length / 2 + R.dome + 0.3, K.line + ringReach, ringReach], "tank"),
    // The open hangar on its boom off the keel's north side.
    ...hangarSolids(),
    span("hangar-boom", [-32.6, K.y - 1.6, YARD_HANGAR.min[2] + 1], [-29.4, K.y + 1.6, K.z - K.half], "structure", 0.2),
    // The family hab's and the croft's hangers off the keel's underside.
    span("family-hangers", [-32.4, keelBottom - 4.6, -3], [-15.6, keelBottom, 3], "structure", 0.1),
    span("croft-hangers", [4, keelBottom - 4.5, -3], [14, keelBottom, 3], "structure", 0.1),
    // The Berth's clamshell leaves, each a box turned as far round +y as it stands open.
    ...([-1, 1] as const).map(side => box(`clamshell-${side < 0 ? "north" : "south"}`,
      clamshellPoint(side, [YARD_CLAMSHELL.x + YARD_CLAMSHELL.depth * 0.4, K.line, side * YARD_CLAMSHELL.radius * 0.5]),
      [YARD_CLAMSHELL.depth * 0.45 + 0.3, YARD_CLAMSHELL.radius, YARD_CLAMSHELL.radius * 0.5 + 0.2], "hull", 0.1, clamshellYaw(side), 0, 0.3)),
    // The slip on its trestles from the Berth's door to the parts store, the crane over the hull on it.
    span("slip", [S.from, S.top - 1.6, S.rails[0] - 0.9], [S.to, S.top, S.rails[1] + 0.9], "structure"),
    span("slip-trestles", [S.from, keelTop, K.z - K.half], [S.to, S.top - 1.6, K.z + K.half], "structure", 0.1),
    ...C.legs.flatMap(x => S.rails.map(z => span(`crane-leg-${x}-${z}`, [x - 1.1, S.top, z - 1.0], [x + 1.1, C.beam, z + 1.0], "structure", 0.2))),
    ...S.rails.map(z => span(`crane-girder-${z}`, [C.legs[0] - 2.6, C.beam, z - 1.0], [C.legs[1] + 2.6, C.beam + 2.8, z + 1.0], "structure", 0.2)),
    // The crane trolley over its whole run along the girders (shared/station-motion.ts YARD_MOTION.crane).
    span("crane-trolley", [32.4, C.beam - 1.6, S.rails[0] - 1], [43.5, C.beam + 0.2, S.rails[1] + 1], "structure", 0.2),
    span("runabout", [F.from - 0.6, S.top, F.center[2] - F.radius - 0.4], [F.to + 0.4, F.center[1] + F.radius + 2.6, F.center[2] + F.radius + 0.4], "structure"),
    // The parts store between the slip and the hoop, the line down its middle clear for the hulls.
    span("store-plates", [43.5, S.top, -9.8], [50, -3.4, -4.4], "structure"),
    span("store-edge", [43.8, S.top, 4.6], [48.4, -2.8, 9], "structure"),
    span("store-engines", [50.5, S.top, 3.8], [55.4, 1.0, 10.2], "structure"),
    span("store-fins", [50.5, S.top, -10.4], [55.4, 0.4, -4.4], "structure"),
    box("hoop-cab", [59, S.top + 2.4, -7.4], [1.8, 2.4, 2.2], "hull", 0.4, 0, 0, 0.3),
    // The hoop's cradle on the keel, its saddle down to the ring's lower arc and struts out to its flanks.
    span("hoop-cradle", [hx - 3.8, hy - hoopInner + 0.2, hz - 4], [hx + 3.8, keelTop, hz + 4], "structure"),
    ...[-1, 1].map(s => strut(`hoop-strut-${s}`, [hx, keelTop, hz + s * 2.4], [hx, hy - 0.5 * hoopInner, hz + s * 0.86 * hoopInner], 1.0)),
    // The ring in chords, from its hanging floodlights inside to its rims outside.
    ...Array.from({ length: HOOP_SEGMENTS }, (_, k) => {
      const degrees = (k + 0.5) * 360 / HOOP_SEGMENTS, r0 = hoopInner - 1.1, r1 = hoopOuter + 0.3;
      return onHoop(`hoop-${k}`, degrees, (r0 + r1) / 2, [H.width / 2 + 0.3, (r1 - r0) / 2, (r1 + 0.4) * Math.tan(Math.PI / HOOP_SEGMENTS) + 0.1], "hull", 0.2);
    }),
    // The clamp carriages wrapping the ring, their arms reaching in to the hull's padded flanks, and the crane trolley.
    ...H.clamps.map(degrees => onHoop(`hoop-clamp-${degrees}`, degrees, (hoopInner - 1.4 + hoopOuter + 0.95) / 2, [H.width / 2 + 1, (hoopOuter + 0.95 - hoopInner + 1.4) / 2, 1.9], "structure", 0.2)),
    ...H.clamps.map(degrees => onHoop(`hoop-arm-${degrees}`, degrees, (hoopInner - 1.4 + 2.4) / 2, [1.7, (hoopInner - 1.4 - 2.4) / 2, 1.2], "structure", 0.3)),
    // The crown trolley and its hook over their swing either side of the crown (YARD_MOTION.hoop).
    onHoop("hoop-crane", 0, hoopInner - 2.6, [H.width / 2 + 0.6, 2.4, 7], "structure", 0.2),
    box("hoop-hook", [hx, hy + 10, hz], [0.9, 7.5, 3.6], "structure", 0.1, 0, 0, 0.2),
    // The Wayfarer in work (her measured hull: 20.8 m stem to stern, stub wings 15.6 m across her quarters, fin 4.4 m up).
    box("hoop-hull", [hx - 0.6, YARD_HULL[1] + 0.6, hz], [10.5, 2.5, 2.6], "hull", 0.3, 0, 0, 0.2),
    box("hoop-hull-wings", [hx - 8.5, YARD_HULL[1] + 1.25, hz], [3.5, 3.2, 7.9], "hull", 0.3, 0, 0, 0.2),
    // The yard's beacon on the hoop's crown, over the crane trolley.
    box("beacon-mast", [hx, hy + hoopOuter + 1.4, hz], [0.55, 1.6, 0.55], "structure", 0.2, 0, 0, 0.25),
    box("beacon-cap", [hx, hy + hoopOuter + 3.6, hz], [1.2, 0.65, 1.2], "brass", 0.3, 0, 0, 0.25),
  ];
  const ellipsoids: StationEllipsoid[] = [
    ...yardCans.flatMap(({ ellipsoids }) => ellipsoids),
    ellipsoid("greenhouse", YARD_GREENHOUSE.center, [YARD_GREENHOUSE.radius + 0.5, YARD_GREENHOUSE.radius + 0.5, YARD_GREENHOUSE.radius + 0.5], "hull"),
  ];
  return {
    radius: Math.ceil(Math.max(...boxes.map(b => Math.hypot(...b.center) + Math.hypot(...b.half) + b.skin), ...ellipsoids.map(e => Math.hypot(...e.center) + Math.max(...e.half)))),
    // Held off the hoop's open east side, nose out, the hull in the clamps beside it.
    berth: { position: [hx + 40, hy, hz], forward: [1, 0, 0] },
    boxes,
    ellipsoids,
    collars: [],
    rings: [],
  };
})();

/** An open cage: its twelve edges as beams. */
function cage(name: string, center: Vec3, half: Vec3, beam: number): StationBox[] {
  const [cx, cy, cz] = center, [hx, hy, hz] = half, out: StationBox[] = [];
  for (const a of [-1, 1]) for (const b of [-1, 1]) {
    out.push(box(`${name}-x-${a}-${b}`, [cx, cy + a * (hy - beam), cz + b * (hz - beam)], [hx - 2.2 * beam, beam * 0.9, beam * 0.9], "structure", 0.2, 0, 0, 0.15));
    out.push(box(`${name}-y-${a}-${b}`, [cx + a * (hx - beam), cy, cz + b * (hz - beam)], [beam, hy, beam], "structure", 0.25, 0, 0, 0.15));
    out.push(box(`${name}-z-${a}-${b}`, [cx + a * (hx - beam), cy + b * (hy - beam), cz], [beam * 0.95, beam * 0.95, hz - 2.2 * beam], "structure", 0.2, 0, 0, 0.15));
  }
  return out;
}

/**
 * Tycho's beam point: the co-op's transporter relay, small and working. A pressurised drum with its crew's windows,
 * a solar wing either side, a mast with its beacon on top, one berth out on an arm, and under it all, toward the
 * Moon, the spine down to the transporter's emitter.
 */
export const BEAM_DRUM = { half: [7, 5.5, 7] as Vec3 } as const;
export const BEAM_WING = { x: 26, half: [13, 0.25, 5] as Vec3 } as const;
const beam: DepotShape = {
  radius: 42,
  berth: { position: [16, 24, 40], forward: [-0.4, -0.7, -0.6] },
  boxes: [
    box("spine", [0, -11, 0], [1.4, 6, 1.4], "structure", 0.3, 0, 0, 0.3),
    box("emitter", [0, -18.5, 0], [4.5, 1.5, 4.5], "structure", 0.6, 0, 0, 0.3),
    box("mast", [0, 13, 0], [0.45, 8, 0.45], "structure", 0.1, 0, 0, 0.2),
    ...[-1, 1].map(s => box(`boom-${s}`, [s * 10, 0, 0], [3.2, 0.6, 0.6], "structure", 0.2, 0, 0, 0.2)),
    ...[-1, 1].map(s => box(`wing-${s}`, [s * BEAM_WING.x, 0, 0], BEAM_WING.half, "radiator", 0.1, 0, 0, 0.2)),
    box("berth-arm", [0, -1, 13.5], [1.4, 1.4, 6.5], "hull", 0.4, 0, 0, 0.3),
    box("berth-pad", [0, -1, 24], [5.5, 1.8, 5.5], "band", 0.8, 0, 0, 0.3),
  ],
  ellipsoids: [{ name: "drum", center: [0, 0, 0], half: BEAM_DRUM.half, yaw: 0, finish: "hull" }],
  collars: [collar("berth-collar", [0, 1.8, 24], 5)],
  rings: [],
};

/**
 * Sundown (sundown.ts holds its measures): the old sunward line's solar observatory and promenade station, kept as an
 * orbital lounge low over Sol. A streamlined cream-enamel promenade hull with a protruding glazed sun cupola on the
 * south face, a dorsal observatory dome and half-sun beacon spire, a shaded north salon hull, twin thermal radiator
 * sails sweeping north into its own shadow, reflective sun-baffle wings shielding its deep coolant-tank keel, and two
 * docking berths with skiff cradles off the east end. Its walked rooms are cut from the hull by build/space/depots.ts.
 */
const sundown: DepotShape = (() => {
  const px0 = LONG_BAR.x0 - 1.2, px1 = SUN_DECK.x1 + 1.0;
  const hx = (px0 + px1) / 2, hw = (px1 - px0) / 2;
  return {
    radius: 78,
    berth: { position: [BERTHS.x, 26, BERTHS.z[0]], forward: [-0.35, -0.78, 0.52] },
    boxes: [
      // Main streamlined promenade hull ("hall" keeps build/space/shots.ts sundown-fittings anchored).
      // Hugs the walked room walls tightly (~0.8–1.0 m outer hull skin) so cutDepot strips every flight-only window pane cleanly.
      box("hall", [hx, 5.4, -0.9], [hw, 6.2, 9.9], "hull", 1.8, 0, 0, 0.6),
      // Dorsal mechanical utility spine running above The Long Bar toward the north radiator manifolds.
      box("dorsal-spine", [-10.0, 12.3, -1.5], [15.5, 1.0, 3.0], "structure", 0.4, 0, 0, 0.3),
      // Sun Deck northern wing & protruding glazed Sun Cupola on the south face.
      box("sun-deck-wing", [(SUN_DECK.x0 + SUN_DECK.x1) / 2, 5.4, -14.0], [11.0, 6.1, 5.0], "hull", 1.5, 0, 0, 0.5),
      box("sun-cupola", [SUN_CUPOLA.along, 3.2, SUN_DECK.z1 + 2.1], [SUN_CUPOLA.width / 2 + 0.8, 5.4, 2.1], "structure", 0.5, 0, 0, 0.4),
      // Shaded aft salon hull (The High Room) and its pressurized maintenance conduit.
      box("high-room-hull", [(HIGH_ROOM.x0 + HIGH_ROOM.x1) / 2, 4.2, -17.1], [11.0, 4.8, 5.9], "hull", 1.4, 0, 0, 0.5),
      box("service-conduit", [1.0, 2.2, -15.0], [5.8, 2.4, 2.0], "structure", 0.4, 0, 0, 0.3),
      // Deep keel truss slung with four exposed cryo-coolant spheres and a sleek ventral solar chin baffle below them.
      box("keel", [0, -5.8, -4.5], [28.5, 4.4, 9.8], "structure", 0.3, 0, 0, 0.5),
      box("keel-shield", [0, -10.8, 5.8], [27.5, 2.2, 0.7], "band", 0.2, 0, 0.62, 0.4),
      // West heliophysics telemetry boom & east skiff-cradle flank truss.
      box("west-probe-boom", [-35.5, 5.2, -1.0], [5.5, 1.2, 1.8], "structure", 0.2, 0, 0, 0.3),
      box("baffle-east-strut", [30.2, -1.6, -3.5], [3.2, 2.0, 13.0], "structure", 0.2, 0, 0, 0.3),
      // Twin shaded north heat-rejection radiator booms and glowing ember-orange finned wing banks (away from Sol).
      ...[-15, 14].flatMap((x, k) => [
        box(`rad-boom-${k}`, [x, 2.5, -35.0], [1.8, 1.8, 14.0], "structure", 0.2, 0, 0, 0.3),
        box(`rad-sail-lo-${k}`, [x, -7.2, -37.0], [9.5, 7.6, 0.8], "radiator", 0.1, 0, 0, 0.4),
        box(`rad-sail-hi-${k}`, [x, 12.2, -37.0], [9.5, 7.6, 0.8], "radiator", 0.1, 0, 0, 0.4),
      ]),
      // Crown spire and half-sun orbital beacon over the Sun Deck.
      box("beacon-spire", [BEACON.x, (BEACON.foot + BEACON.top) / 2, BEACON.z], [2.6, (BEACON.top - BEACON.foot) / 2 + 1.2, 2.6], "structure", 0.2, 0, 0, 0.4),
      // East orbital docking arms and berth pads.
      ...BERTHS.z.flatMap((z, k) => [
        box(`berth-arm-${k}`, [(SUN_DECK.x1 + 1.0 + BERTHS.x - BERTHS.radius) / 2, 0.8, z], [(BERTHS.x - BERTHS.radius - SUN_DECK.x1 - 1.0) / 2 + 0.5, 1.25, 2.0], "hull", 0.35, 0, 0, 0.3),
        box(`berth-pad-${k}`, [BERTHS.x, 0.8, z], [BERTHS.radius + 1.2, 1.65, BERTHS.radius + 1.2], "band", 0.6, 0, 0, 0.3),
      ]),
    ],
    ellipsoids: [
      // Sculpted pressure bulkhead dome capping the west end of The Long Bar hull.
      ellipsoid("west-bulkhead", [-27.0, 5.4, -0.9], [5.4, 5.8, 9.2], "hull"),
      // Proud ribbed optical observatory rotunda dome rising above the Sun Deck skylight.
      ellipsoid("observatory-crown", [16, 11.4, 2.0], [8.6, 4.8, 6.4], "hull"),
      // Four ribbed insulated cryo-coolant spheres slung visibly along the keel truss.
      ...[-18, -6, 6, 18].map((x, k) => ellipsoid(`coolant-tank-${k}`, [x, -6.4, -4.8], [4.1, 4.1, 4.1], "tank")),
    ],
    collars: BERTHS.z.map((z, k) => collar(`berth-collar-${k}`, [BERTHS.x, 2.8, z], BERTHS.radius)),
    rings: [],
  };
})();

export const DEPOT_SHAPES: Readonly<Record<DepotModel, DepotShape>> = { WORKS: works, ICE: ice, FREEPORT: freeport, YARD: yard, BEAM: beam, SUNDOWN: sundown };

/** A depot's flight solids: its boxes grown by their skins, its collars' lips and walkways, its ellipsoids. */
export function depotColliders(model: DepotModel): ColliderSource[] {
  const shape = DEPOT_SHAPES[model];
  return [
    ...shape.boxes.map(grown),
    ...[...shape.collars, ...shape.rings].map((ring): ColliderSource => ({ kind: "RING", ...ring, tube: ring.tube + 0.12 })),
    ...shape.ellipsoids.map(({ name, center, half, yaw }): ColliderSource => ({ kind: "ELLIPSOID", name, center, half, yaw })),
  ];
}
