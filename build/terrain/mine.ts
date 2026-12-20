import { withManifoldScope } from "../core/manifold";
import type { AssetDocument } from "../core/mesh";
import type { AssetId, Vec3 } from "../core/types";
import { box, cylinder, rod, sphere } from "../machines/kit/geometry";
import { buggy, crate, drums, hungLamp, pump, tank } from "../settlement/kit";
import { chartTable, workLamp } from "../settlement/works";
import { COOP, SHIPYARD, Yard } from "../settlement/yard";
import { SOLID, type Terrain } from "../../src/shared/terrain";
import type { GroundTone } from "./pack";
import { carve, roofOf, roofParts, roofSolids, type Grid, type Knot, type Roof, type Underground } from "./underground";

/** The adit: the cut from the basin's floor, the portal, and the decline to the gallery. */
const ADIT: readonly Knot[] = [[-126, -706, -8.6, 2.8], [-125, -722, -8.9, 2.8], [-124, -738, -9.2, 2.8], [-123, -756, -9.5, 3]];
/** The haulage level east of the decline's foot, to the hall. */
const EAST: readonly Knot[] = [[-123, -756, -9.5, 3], [-106, -759, -9.6, 2.8], [-88, -757, -9.7, 2.8], [-70, -760, -9.8, 2.8], [-52, -758, -9.9, 2.8], [-34, -760, -10, 2.8], [-18, -761, -10.05, 3]];
/** And west of it, to the pump room. */
const WEST: readonly Knot[] = [[-123, -756, -9.5, 3], [-140, -759, -9.5, 2.7], [-156, -757, -9.5, 2.7]];
/** The hall and the pump room: where, and how wide. */
export const MINE_HALL = [-4, -760] as const;
const HALL: Knot = [MINE_HALL[0], MINE_HALL[1], -10.1, 8], PUMP_ROOM: Knot = [-166, -758, -9.6, 5.5];
/**
 * The stopes: each a drift off the adit or a knot of the gallery, turning twice on its way, and the round room at its
 * end, so nothing in a room sees the gallery down its drift. The north ones stop short of the wall: a room's carved
 * walls are as steep as the cliff, and one dug to the cliff's foot would move the foot (build/terrain/wall.ts
 * `standOn`) and stand the rim's wall in the room.
 */
const STOPES: readonly { drift: readonly Knot[]; room: Knot }[] = [
  { drift: [[-106, -759, -9.6, 2.5], [-112, -765, -9.6, 2.5], [-112, -770, -9.7, 2.5]], room: [-106.5, -774.5, -9.7, 5] },
  { drift: [[-70, -760, -9.8, 2.5], [-76, -766, -9.8, 2.5], [-76, -771, -9.9, 2.5]], room: [-70.5, -775.5, -9.9, 5] },
  { drift: [[-34, -760, -10, 2.5], [-40, -765.5, -10, 2.5], [-40, -770, -10, 2.5]], room: [-34.5, -774.5, -10, 4.5] },
  { drift: [[-140, -759, -9.5, 2.5], [-146, -765, -9.5, 2.5], [-146, -770, -9.6, 2.5]], room: [-140.5, -774.5, -9.6, 4.5] },
  { drift: [[-88, -757, -9.7, 2.5], [-82, -750, -9.7, 2.5], [-82, -743, -9.6, 2.5]], room: [-87.5, -735, -9.6, 4.5] },
  { drift: [[-52, -758, -9.9, 2.5], [-46, -751, -9.9, 2.5], [-46, -744, -9.8, 2.5]], room: [-51.5, -736, -9.8, 4.5] },
  { drift: [[-156, -757, -9.5, 2.5], [-150, -750, -9.5, 2.5], [-150, -743, -9.5, 2.5]], room: [-155.5, -735, -9.5, 4.5] },
  // The old store, east off the decline.
  { drift: [[-124, -744, -9.3, 2.5], [-117, -748, -9.3, 2.5], [-111, -746, -9.3, 2.5]], room: [-105.5, -742, -9.3, 4.5] },
];

/** Where the portal stands: the roof's south edge over the adit, a grid line. Everywhere else the roof lies unbroken. */
const PORTAL = { x: -124.3, z: -732.5, reach: 12 } as const;

/** A bore run on to its room's middle at its own width: one that stopped at its last knot left a sill of wall across the room's door. */
const into = (bore: readonly Knot[], room: Knot): Knot[] => [...bore, [room[0], room[1], room[2], bore[bore.length - 1]![3]]];

/** The mine as ground with a roof over it: under the shelf's level floor and on under the wall's foot, where the rock over it is as thick as the slope is high. */
const MINE: Underground = {
  key: "mine", pits: [], ceiling: 5, walls: true,
  bores: [ADIT, into(EAST, HALL), into(WEST, PUMP_ROOM), [HALL], [PUMP_ROOM], ...STOPES.flatMap(({ drift, room }) => [into(drift, room), [room]])],
  window: { x: [-192.5, 20], z: [-797.5, -695] },
  roofed: (x, z) => z < PORTAL.z || Math.abs(x - PORTAL.x) > PORTAL.reach,
};

/** Carves the mine into the height grid `heights` (before it is rounded to the grid's unit). */
export function carveMine(heights: Float32Array, grid: Grid): void {
  carve(MINE, heights, grid);
}

/** The survey hand's camp on the basin's floor west of the cut's foot, out from under the apron's edge: her lamp's place. */
export const MINE_CAMP = [-138, -708] as const;

/** Points `step` apart along a line of knots, each with the way the line runs there and its bed's half width. */
function along(knots: readonly Knot[], step: number): { at: readonly [number, number]; dir: readonly [number, number]; half: number }[] {
  const out: { at: readonly [number, number]; dir: readonly [number, number]; half: number }[] = [];
  let carry = 0;
  for (let i = 0; i + 1 < knots.length; i++) {
    const a = knots[i]!, b = knots[i + 1]!, length = Math.hypot(b[0] - a[0], b[1] - a[1]), dir = [(b[0] - a[0]) / length, (b[1] - a[1]) / length] as const;
    for (let s = carry; s < length; s += step) out.push({ at: [a[0] + dir[0] * s, a[1] + dir[1] * s], dir, half: a[3] + (b[3] - a[3]) * s / length });
    carry = (carry - length) % step;
    if (carry < 0) carry += step;
  }
  return out;
}

/**
 * A set across a bed at `at`, square to `dir`: a leg at each wall and a cap under the back, squared timber, or `heavy`
 * the portal's steel. Returns the cap's middle.
 */
function timberSet(yard: Yard, roof: Roof, root: string, at: readonly [number, number], dir: readonly [number, number], half: number, heavy = false): Vec3 {
  const p = yard.across(root), [x, z] = at, reach = half - 0.35, girth = heavy ? 0.16 : 0.12;
  const left: [number, number] = [x - dir[1] * reach, z + dir[0] * reach], right: [number, number] = [x + dir[1] * reach, z - dir[0] * reach];
  const cap = Math.min(roof.underAt(...left), roof.underAt(...right), roof.underAt(x, z)) - 0.06;
  p.add(heavy ? "trim" : "wood", () => [
    rod([left[0], yard.ground(...left) - 0.1, left[1]], [left[0], cap, left[1]], girth, 4),
    rod([right[0], yard.ground(...right) - 0.1, right[1]], [right[0], cap, right[1]], girth, 4),
    rod([left[0], cap, left[1]], [right[0], cap, right[1]], girth * 1.15, 4),
  ]);
  return [x, cap - girth, z];
}

/** A tub: an ore car standing on the rails at `at`, along `dir`, heaped or empty. */
function tub(yard: Yard, root: string, at: readonly [number, number], dir: readonly [number, number], heaped: boolean): void {
  const p = yard.piece(root, at[0], at[1], Math.atan2(-dir[1], dir[0]));
  p.add("shell", () => [box([1.5, 0.62, 0.95], 0.05, [0, 0.72, 0])]);
  p.add("frame", () => [box([1.3, 0.1, 0.6], 0.02, [0, 0.36, 0]), ...[-0.45, 0.45].flatMap(dx => [-0.55, 0.55].map(dz => cylinder(0.17, 0.08, 0.015, [dx, 0.17, dz], "z", 10))),
    ...[-0.8, 0.8].map(dx => box([0.12, 0.1, 0.2], 0.02, [dx, 0.5, 0]))]);
  if (heaped) p.add("dust", () => sphere(1, [0, 0, 0], 10).scale([0.68, 0.3, 0.42]).translate([0, 1.02, 0]));
  p.solid([-0.75, -1, -0.5], [0.75, 1.05, 0.5], SOLID.top);
}

function build(yard: Yard, roof: Roof): void {
  const root = "port-mine", floor = yard.across(root), ground = (x: number, z: number) => yard.ground(x, z);
  // The portal on the roof's edge: a heavy set in the yard's cyan, a lamp under its cap.
  const lit: Vec3[] = [timberSet(yard, roof, root, [PORTAL.x, PORTAL.z - 0.5], [0, -1], 2.8, true)];
  // The sets down the decline and along the gallery, a lamp under every second cap, one cable between them.
  for (const run of [ADIT.slice(2), EAST, WEST]) {
    const caps = along(run, 6).filter(({ at }) => at[1] < PORTAL.z - 4).map(({ at, dir, half }) => timberSet(yard, roof, root, at, dir, half));
    const lamps = caps.filter((_, k) => k % 2 === 1);
    lit.push(...lamps);
    floor.add("rubber", () => caps.slice(1).map((to, i) => rod([caps[i]![0], caps[i]![1] + 0.04, caps[i]![2]], [to[0], to[1] + 0.04, to[2]], 0.018, 4)));
  }
  // A lamp over each room's middle, and two in the hall.
  for (const [x, z] of [...STOPES.map(({ room }) => room), PUMP_ROOM]) lit.push([x, roof.underAt(x, z), z]);
  lit.push([HALL[0] - 4, roof.underAt(HALL[0] - 4, HALL[1] + 1), HALL[1] + 1], [HALL[0] + 3.5, roof.underAt(HALL[0] + 3.5, HALL[1] - 2), HALL[1] - 2]);
  for (const at of lit) hungLamp(yard.pieceAt(root, at), 0.7);

  // The tub rails from the hall's door to the adit's mouth: two rails on sleepers, lying on the bed.
  const line = [...along([...ADIT].reverse(), 1.25).reverse(), ...along(EAST, 1.25)];
  for (const side of [-0.45, 0.45]) {
    const rail = line.map(({ at: [x, z], dir }): Vec3 => [x - dir[1] * side, ground(x - dir[1] * side, z + dir[0] * side) + 0.09, z + dir[0] * side]);
    floor.add("frame", () => rail.slice(1).map((to, i) => rod(rail[i]!, to, 0.035, 4)));
  }
  floor.add("steel", () => line.filter((_, k) => k % 2 === 0).map(({ at: [x, z], dir }) => rod([x - dir[1] * 0.7, ground(x, z) + 0.04, z + dir[0] * 0.7], [x + dir[1] * 0.7, ground(x, z) + 0.04, z - dir[0] * 0.7], 0.05, 4)));
  // Tubs left on the rails: one in the cut, heaped, where the last shift stopped it, and a rake of three at the hall's door.
  tub(yard, root, [-125.6, -712], [0.06, -1], true);
  for (const [k, x] of [-22, -20.2, -18.4].entries()) tub(yard, root, [x, -761 + 0.03 * k], [1, 0], k < 2);

  // The hall: the ore heaped against its east wall, the yard's drums and cases, the count's table.
  floor.add("dust", () => [[4.2, -1.5, 2.6, 1.5], [2.6, 3.8, 2, 1.1], [3.4, -5, 1.8, 1]].map(([dx, dz, wide, tall]) =>
    sphere(1, [0, 0, 0], 12).scale([wide!, tall!, wide! * 0.85]).translate([HALL[0] + dx!, ground(HALL[0] + dx!, HALL[1] + dz!) - 0.1, HALL[1] + dz!])));
  floor.solid([HALL[0] + 2.4, HALL[2] - 1, HALL[1] - 3.4], [HALL[0] + 6, HALL[2] + 1.2, HALL[1] + 0.6], SOLID.top);
  drums(yard.piece(root, HALL[0] - 1.5, HALL[1] + 6.2, 0.5), 4, ["trim", "frame"], "mine-hall");
  crate(yard.piece(root, HALL[0] - 3, HALL[1] - 6, 0.3), 1.1, 1, "shell"); crate(yard.piece(root, HALL[0] - 4.6, HALL[1] - 5.6, 1), 0.8, 0.7, "trim");
  chartTable(yard.piece(root, HALL[0] - 5.2, HALL[1] + 5, 0.8));
  // The pump room: the pump on its skid against the west wall and the tank it filled.
  pump(yard.piece(root, PUMP_ROOM[0] - 2.6, PUMP_ROOM[1] + 0.3, 1.6));
  tank(yard.piece(root, PUMP_ROOM[0] + 0.4, PUMP_ROOM[1] - 3.6, 0), 1.1);
  // What the stopes hold beside their borers: a case or drums against the back wall of each.
  for (const [k, { drift, room }] of STOPES.entries()) {
    const from = drift[drift.length - 1]!, away = Math.atan2(room[1] - from[1], room[0] - from[0]) + (k % 2 ? 0.7 : -0.7), out = room[3] - 1.3;
    const x = room[0] + Math.cos(away) * out, z = room[1] + Math.sin(away) * out;
    if (k % 2) drums(yard.piece(root, x, z, k), 2 + k % 3, ["frame", "trim"], `mine-stope-${k}`);
    else crate(yard.piece(root, x, z, k * 0.7), 1, 0.9, k % 4 ? "shell" : "wood");
  }
}

/** The survey hand's camp at the cut's foot, in the co-op's dress: her lamp, her table and cases, the buggy she came on. */
function camp(yard: Yard): void {
  const [x, z] = MINE_CAMP, at = (dx: number, dz: number, yaw = 0) => yard.piece("mine-camp", x + dx, z + dz, yaw);
  workLamp(at(0, 0));
  chartTable(at(-2.6, 1.8, 0.5));
  crate(at(-3.4, -2.2, 0.3), 1.1, 0.9, "wood"); crate(at(-4.9, -1.6, 1), 0.8, 0.7, "trim");
  buggy(at(-7, 4.5, -0.6));
}

/** The mine's solids (src/shared/terrain.ts `Terrain.solids`, SOLID_NUMBERS each): its roof, stood on and walked under, and what stands in it and by its mouth. */
export function mineSolids(terrain: Terrain): number[] {
  const yard = new Yard(terrain, SHIPYARD, false), coop = new Yard(terrain, COOP, false), roof = roofOf(MINE, terrain);
  build(yard, roof); camp(coop);
  return [...roofSolids(MINE, terrain, roof), ...yard.solids, ...coop.solids];
}

/** The mine's documents in pack `id`: its roof, painted as the ground round it (`tone`), what stands in it, and the camp at its mouth. */
export function mineDocuments(id: AssetId, terrain: Terrain, tone: GroundTone): AssetDocument[] {
  return withManifoldScope(() => {
    const yard = new Yard(terrain, SHIPYARD, true), coop = new Yard(terrain, COOP, true), roof = roofOf(MINE, terrain);
    yard.keepWhole("port-mine");
    build(yard, roof); camp(coop);
    // A piece of the ground's one surface, as the tube's roof is (a root named as a chunk is drawn seamless).
    return [...yard.documents(id), ...coop.documents(id), { id, root: "chunk-mine", anchors: [], rays: false, parts: roofParts(MINE, terrain, roof, tone) }];
  });
}
