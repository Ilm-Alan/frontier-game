// The Landing: the families' co-op hub on its rise at Tycho's south wall, and its pump station on the floor under the
// bluff, set down from the settlement kit (build/settlement/kit.ts) in the co-op's dress.
//
// The brief. A homesteading co-op landed what it
// could afford and has kept it running since: three habitat cans round a yard, each with its airlock turned to the
// yard; the big greenhouse beside the cook's door, an orchard of the co-op's plums and a kitchen garden under its glass,
// the zone's only green, and a seedling dome behind;
// the transporter pad at the yard's north edge where the rise looks out over the bowl, a light mast either side of it;
// water in two tanks behind the store, piped up the bluff from the pump station and on to the cans; panels on the
// sunward corner; the dish that talks to Highport; and stores where they were last set down, with the buggy that
// fetched them. Everything stands on the rise's level top, its solids measured with it: walls a captain walks round,
// crate tops to jump onto.
import type { AssetDocument } from "../core/mesh";
import { withManifoldScope } from "../core/manifold";
import type { AssetId, Vec2 } from "../core/types";
import { bottles, buggy, crate, dish, dome, drums, greenhouse, habitat, mast, pad, pennant, pipe, pump, solar, tank } from "../settlement/kit";
import { cableDrum, junction, lineNest, linePole, shovel, spans, trench, workSpot, type PoleState } from "../settlement/line";
import { COOP, Yard } from "../settlement/yard";
import type { Terrain } from "../../src/shared/terrain";

/** The pad, the rise's level top holding it (its middle is (0, 717), its top at 20 m): the terrain keeps the rise for it. */
const PAD = { at: [0, 693] as const, radius: 7 };
const NORTH = Math.PI / 2, WEST = Math.PI;

/** Sets the Landing and its pump station down in `yard`. */
function build(yard: Yard): void {
  // The yard's own root: the pad and what stands about it.
  const at = (x: number, z: number, yaw = 0) => yard.piece("landing-yard", x, z, yaw);
  pad(at(PAD.at[0], PAD.at[1]), PAD.radius, [6.6, 6.6]);
  for (const [x, z] of [[-11, 689], [11, 689], [-30, 722], [20, 728]] as const)
    mast(at(x, z, Math.atan2(-(PAD.at[1] - z), PAD.at[0] - x)));
  pennant(at(-9.5, 699.5, 0.6));

  // The cans, each its own root: the long house and the east house south of the yard, their doors to it; the store on
  // the west, its door to the pad.
  habitat(yard.piece("landing-house-long", -26, 738), { length: 16, radius: 3.2 }, "long");
  habitat(yard.piece("landing-house-east", 24, 742, WEST), { length: 14, radius: 3.2 }, "east");
  habitat(yard.piece("landing-store", -42, 712, NORTH), { length: 12, radius: 2.8 }, "store");
  // The greenhouse by the cook, its door to the yard; the seedling dome between the houses, its door to the pad.
  greenhouse(yard.piece("landing-farm", 39, 717, WEST), 13, "farm");
  dome(yard.piece("landing-seedlings", 6, 746, NORTH), { radius: 5, trees: 2 }, "seedlings");

  // Water: two tanks behind the store, their outlets joined and carried to the long house.
  tank(at(-41, 724)); tank(at(-41, 728.6));
  pipe(yard, "landing-yard", [[-38.2, 724], [-36, 724], [-36, 728.6], [-36, 733.4], [-33.2, 733.4]], [1, 3]);
  pipe(yard, "landing-yard", [[-38.2, 728.6], [-36.4, 728.6]]);
  // Power on the sunward corner: two rows of panels turned north-west.
  solar(at(30, 691.5, Math.PI / 4)); solar(at(41, 699, Math.PI / 4));
  dish(at(42, 738, -Math.PI * 0.75));

  // Stores by the pad, and the buggy by the store's door.
  for (const [x, z, yaw, side, tall, finish] of [[12, 704, 0.3, 1.3, 1.3, "shell"], [14.4, 705.2, 0.5, 1.3, 1.1, "trim"], [12.9, 706.4, -0.2, 1.3, 1.3, "wood"], [-14, 702, 0.9, 1.3, 1.1, "trim"]] as const)
    crate(at(x, z, yaw), side, tall, finish);
  drums(at(15.4, 702.6, 0.2), 5, ["trim", "shell", "frame"], "pad");
  bottles(at(-15.6, 704.3, 0.9));
  buggy(yard.piece("landing-buggy", -28, 704.5, 2.7));

  // The pump station on the floor: its can, the pump set at its door, stores, and the main up the rise's flank to the store.
  const station = (x: number, z: number, yaw = 0) => yard.piece("pump-station", x, z, yaw);
  habitat(station(-52, 594), { length: 10, radius: 2.8 }, "pump");
  pump(station(-40.5, 589));
  crate(station(-40, 600, 0.2), 1.3, 1.3, "shell"); crate(station(-37.8, 601, 0.7), 1.3, 1.1, "trim");
  drums(station(-35.6, 598.6, 0.4), 3, ["frame", "trim"], "pump");
  const main: Vec2[] = [[-39.9, 590.7], [-39.9, 593.5], [-42.8, 598], [-42.6, 606], [-43.5, 620], [-50, 650], [-51.5, 676], [-50, 692], [-47.8, 702], [-47.8, 709], [-46.3, 709]];
  pipe(yard, "pump-station", main, [2, 4]);
  for (const line of LINES) teoLine(yard, line);
}

/**
 * Teo's line down one flank of the rise (build/settlement/line.ts): its work spot at the shelf's edge, its poles down
 * the slope and along the foot, each as the scrappers have left it, the trench beside them (backfilled near the top,
 * open below, ending where the digging stopped), its cabinets, its drum and the scrappers' nests. Lit where it is
 * whole, dark from the first scrapper down; a span is gone wherever it reaches a stump or a fallen pole's far side.
 * The scrappers it is stripping roam the flanks round it (content/zones/tycho.ts TYCHO_SHELF_SCRAPPERS).
 */
interface Line {
  root: string;
  /** The work spot at the line's head and the way its open end faces. */
  head: readonly [number, number, number];
  poles: readonly (readonly [number, number, PoleState])[];
  /** The trench: its backfilled run from the head, then its open run, sharing their meeting point; shored where it runs loose. */
  filled: readonly Vec2[];
  open: readonly Vec2[];
  shores: readonly number[];
  /** Cabinets: (x, z, yaw, open). */
  cabinets: readonly (readonly [number, number, number, boolean])[];
  drum: readonly [number, number, number];
  nests: readonly (readonly [number, number, number])[];
}
const LINES: readonly Line[] = [
  {
    root: "landing-line-east", head: [49, 739, 0],
    poles: [[56, 737, "lit"], [66, 737, "lit"], [76, 737, "dark"], [86, 736, "fallen"], [96, 734, "dark"], [105, 729, "snapped"], [110, 718, "dark"], [112, 706, "dark"], [112, 694, "dark"]],
    filled: [[54, 740], [67, 740.5]], open: [[67, 740.5], [76, 741], [86, 740], [95, 738], [103, 734], [110, 729], [114, 718], [115, 709]], shores: [11, 27],
    cabinets: [[53, 735, Math.PI / 2, false], [97, 740.5, Math.PI, true], [116.5, 713, Math.PI, true]],
    drum: [73, 745, 0.4], nests: [[88, 752, 1.3], [101, 714, 1.1]],
  },
  {
    root: "landing-line-west", head: [-49, 739, Math.PI],
    poles: [[-56, 737, "lit"], [-66, 738, "lit"], [-76, 738, "dark"], [-86, 737, "dark"], [-96, 735, "snapped"], [-103, 730, "dark"], [-107, 720, "fallen"], [-109, 708, "dark"], [-110, 696, "dark"]],
    filled: [[-54, 734], [-67, 734.5]], open: [[-67, 734.5], [-76, 735], [-86, 734], [-95, 732], [-102, 727], [-106, 718], [-108, 709]], shores: [8, 22],
    cabinets: [[-53, 741, -Math.PI / 2, false], [-92, 729.5, 0, true], [-111.5, 712, 0, true]],
    drum: [-80, 730, 2.6], nests: [[-86, 750, 1.2], [-97, 711, 1.3]],
  },
];

function teoLine(yard: Yard, line: Line): void {
  const { root } = line, ground = (x: number, z: number) => yard.ground(x, z);
  workSpot(yard.piece(root, line.head[0], line.head[1], line.head[2]), true);
  // Each pole turned down the line, toward the next (the last as the one before it).
  const hung = line.poles.map(([x, z, state], i) => {
    const [nx, nz] = line.poles[Math.min(i + 1, line.poles.length - 1)]!, [px, pz] = line.poles[Math.max(i - 1, 0)]!;
    const dx = i + 1 < line.poles.length ? nx - x : x - px, dz = i + 1 < line.poles.length ? nz - z : z - pz, len = Math.hypot(dx, dz);
    const fall = ground(x, z) - ground(x + dx / len, z + dz / len);
    return linePole(yard.piece(root, x, z, Math.atan2(-dz, dx)), state, fall, `${root}:${i}`);
  });
  // The spans: whole between standing poles, cut past a fallen one, and none to a stump.
  for (let i = 0; i + 1 < line.poles.length; i++) spans(yard, root, hung[i]!, hung[i + 1]!, line.poles[i]![2] === "fallen");
  trench(yard, root, line.filled, false, [], `${root}:filled`);
  trench(yard, root, line.open, true, line.shores, `${root}:open`);
  const end = line.open[line.open.length - 1]!, before = line.open[line.open.length - 2]!;
  shovel(yard.piece(root, end[0], end[1], Math.atan2(-(end[1] - before[1]), end[0] - before[0])));
  for (const [x, z, yaw, open] of line.cabinets) junction(yard.piece(root, x, z, yaw), open);
  cableDrum(yard.piece(root, line.drum[0], line.drum[1], line.drum[2]));
  line.nests.forEach(([x, z, size], k) => lineNest(yard.piece(root, x, z), size, `${root}:${k}`));
}

/** The Landing's solids (src/shared/terrain.ts `Terrain.solids`, SOLID_NUMBERS each), standing on `terrain`. */
export function landingSolids(terrain: Terrain): number[] {
  const yard = new Yard(terrain, COOP, false);
  build(yard);
  return yard.solids;
}

/** The Landing's documents in pack `id`: each building a root, whole and coarse. */
export function landingDocuments(id: AssetId, terrain: Terrain): AssetDocument[] {
  return withManifoldScope(() => {
    const yard = new Yard(terrain, COOP, true);
    build(yard);
    return yard.documents(id);
  });
}
