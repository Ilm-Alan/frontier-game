// Room-specific evidence of receiving and archive work; orbital neighbours live in space/dock-neighbours.ts.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import type { Paint, Part } from "../core/mesh";
import { bar } from "../space/faraday-kit";
import { flat, meshPart, PAINTS } from "../core/paint";
import { block } from "../core/primitives";
import { frameRects, hatch, laylights, pictureLights, workLamps, type PictureLight } from "./industry";
import { beam, hanger, hazard, Rig, rod, warningPlate } from "./rigging";
import type { RoomContext } from "./room";
import { alongOf, toWorld } from "./wall-plan";

function painted(name: string, paint: Paint, solids: Manifold[]): Part {
  return meshPart(name, toMesh(manifold().Manifold.union(solids)), paint, paint.family !== "emissive");
}

/**
 * A dock office's lamps (the Dock Office, the Harbour Office): a row of laylights by the north
 * windows is the cool side, one in each ceiling bay named by `row` (its x: a bay a runway or a feed crosses takes
 * none), `inward` more (x, z) carrying it in over the walk from the pad, and the desks and racks to the south the quiet
 * one; a warm spot pools on the desk the contact works at, and at each of `spots`. None is aimed at the pad or at
 * where anyone stands.
 */
const OFFICE_LAMPS = { z: -5.4, spot: 5.4 } as const;
type Spot = readonly [number, number];

export function officeLamps(ctx: RoomContext, row: readonly number[], inward: readonly Spot[], spots: readonly Spot[] = []): Part[] {
  const { props, floor, ceiling } = ctx.layout, { z, spot } = OFFICE_LAMPS;
  const desk = props.find(slot => slot.kind === "dockDesk")!.at;
  return [
    ...laylights("dock-laylights", row.map(x => [x, z] as const), floor.y + ceiling, true),
    ...laylights("dock-laylights-inward", inward, floor.y + ceiling, false),
    ...workLamps("dock-spots", [[desk[0], desk[2]], ...spots], floor.y, ceiling, spot, "HIGH_BAY_SPOT"),
  ];
}

/**
 * A picture light over a board that stands proud of the east wall behind the desk, so the contact there reads against a
 * lit wall: over the board's world z `z0`–`z1`, 0.3 m above its `top`, its hood 0.3 m before its face (world x `face`)
 * on arms from the wall.
 */
function standingBoardLight(ctx: RoomContext, face: number, z0: number, z1: number, top: number): PictureLight {
  const plan = ctx.plans.find(candidate => candidate.frame.side === "east")!, origin = toWorld(plan.frame, [0, 0, 0]), along = alongOf(plan.frame)[2];
  const [from, to] = [(z0 - origin[2]) * along, (z1 - origin[2]) * along].sort((a, b) => a - b) as [number, number];
  return { plan, from, to, v: top + 0.3, out: Math.abs(origin[0] - face) + 0.3 };
}

/** The receiving lane's hoist runway (x 0, along z), its I-section and height under the 7 m roof. */
const RUNWAY = { z0: -5.2, z1: 9.3, y: 6.4, section: { depth: 0.36, width: 0.22, flange: 0.04, web: 0.03 } } as const;
/** Where the hoist's trolley stands: over the weigh bridge. */
const TROLLEY_Z = 7;

/**
 * Gantry: the receiving lane's hoist (a runway hung from the roof over the weigh bridge, its trolley, chain block and
 * hazard-edged hook block), the weigh dial over the scale's readout, the refinery's process board, the manifest board
 * of docket cards behind the desk under its picture light, the pallets' dockets, the lane's hazard edging.
 */
export function receivingDock(ctx: RoomContext): Part[] {
  const { Manifold } = manifold(), structure: Manifold[] = [], brass: Manifold[] = [], cream: Manifold[] = [], ink: Manifold[] = [];
  const rig = new Rig(), { z0, z1, y, section } = RUNWAY, flangeTop = y + section.depth / 2;
  rig.add("iron", beam([0, y, z0], [0, y, z1], section));
  for (const z of [z0 + 0.6, (z0 + z1) / 2, z1 - 0.6]) hanger(rig, [0, flangeTop, z], ctx.layout.ceiling, { width: section.width, across: [1, 0, 0] }, 0.03);
  for (const z of [z0 + 0.05, z1 - 0.05]) rig.add("rubber", block([-0.14, y - 0.14, z - 0.06], [0.14, y + 0.1, z + 0.06], 0.02));
  warningPlate(rig, [0, y, z1 - 0.12], [0, 0, 1], 0.2);
  // The trolley straddles the bottom flange on four wheels; the chain block hangs under it, the hook block on its chain.
  const under = y - section.depth / 2;
  for (const s of [-1, 1]) {
    rig.add("plate", block([s * 0.14 - 0.025, under - 0.32, TROLLEY_Z - 0.3], [s * 0.14 + 0.025, under + 0.12, TROLLEY_Z + 0.3], 0.008));
    for (const dz of [-0.18, 0.18]) rig.add("steel", Manifold.cylinder(0.04, 0.06, 0.06, 16, true).rotate([0, 90, 0]).translate([s * 0.08, under + 0.07, TROLLEY_Z + dz]));
  }
  hazard(rig, [-0.19, under - 0.32, TROLLEY_Z - 0.3], [-0.165, under - 0.05, TROLLEY_Z + 0.3], 0, 0.1);
  hazard(rig, [0.165, under - 0.32, TROLLEY_Z - 0.3], [0.19, under - 0.05, TROLLEY_Z + 0.3], 0, 0.1);
  rig.add("shell", Manifold.cylinder(0.56, 0.17, 0.17, 24, true).rotate([0, 90, 0]).translate([0, under - 0.5, TROLLEY_Z]));
  rig.add("graphite", block([-0.2, under - 0.66, TROLLEY_Z - 0.12], [0.2, under - 0.34, TROLLEY_Z + 0.12], 0.02));
  rig.add("brass", ...[-0.29, 0.29].map(x => Manifold.cylinder(0.03, 0.18, 0.18, 24, true).rotate([0, 90, 0]).translate([x, under - 0.5, TROLLEY_Z])));
  const hookTop = 3.45;
  for (let k = 0; k * 0.07 < under - 0.66 - hookTop; k++) {
    const cy = under - 0.7 - k * 0.07;
    rig.add("fittings", manifold().Manifold.cylinder(0.012, 0.03, 0.03, 8, true).subtract(manifold().Manifold.cylinder(0.02, 0.018, 0.018, 8, true)).rotate(k % 2 ? [0, 90, 0] : [90, 0, 0]).translate([0, cy, TROLLEY_Z]));
  }
  rig.add("ochre", block([-0.15, hookTop - 0.36, TROLLEY_Z - 0.1], [0.15, hookTop, TROLLEY_Z + 0.1], 0.03));
  hazard(rig, [-0.155, hookTop - 0.35, TROLLEY_Z - 0.105], [0.155, hookTop - 0.12, TROLLEY_Z + 0.105], 1, 0.06);
  rig.add("steel", Manifold.cylinder(0.035, 0.11, 0.11, 16, true).subtract(Manifold.cylinder(0.05, 0.065, 0.065, 16, true)).subtract(block([-0.2, -0.02, -0.2], [0, 0.2, 0.2], 0.01))
    .rotate([0, 90, 0]).translate([0, hookTop - 0.48, TROLLEY_Z]), rod([0, hookTop - 0.36, TROLLEY_Z], [0, hookTop - 0.38, TROLLEY_Z], 0.025));
  // The weigh dial over the readout, on the south wall: brass bezel, cream face, ticks, a needle near its load.
  const dial = [5.2, 3.1] as const, face = 9.64;
  brass.push(Manifold.cylinder(0.12, 0.64, 0.64, 48, true).subtract(Manifold.cylinder(0.2, 0.55, 0.55, 48, true)).translate([dial[0], dial[1], face + 0.06]));
  cream.push(Manifold.cylinder(0.04, 0.56, 0.56, 48, true).translate([dial[0], dial[1], face + 0.08]));
  structure.push(Manifold.cylinder(0.1, 0.66, 0.66, 48, true).translate([dial[0], dial[1], face + 0.14]));
  for (let k = 0; k <= 20; k++) {
    const a = (-135 + k * 13.5) * Math.PI / 180, r0 = k % 5 ? 0.47 : 0.42;
    ink.push(bar([dial[0] + Math.sin(a) * r0, dial[1] + Math.cos(a) * r0, face + 0.055], [dial[0] + Math.sin(a) * 0.52, dial[1] + Math.cos(a) * 0.52, face + 0.055], k % 5 ? 0.012 : 0.02));
  }
  const needle = 62 * Math.PI / 180;
  ctx.anchors.push({
    name: "receiving-weigh-dial", position: [dial[0], dial[1], face + 0.045], extras: { anchor: "weighDial" },
    children: [painted("weigh-dial-needle", flat("slate", 0.3), [
      bar([-Math.sin(needle) * 0.08, -Math.cos(needle) * 0.08, 0], [Math.sin(needle) * 0.46, Math.cos(needle) * 0.46, 0], 0.02),
    ])],
  });
  brass.push(Manifold.cylinder(0.04, 0.05, 0.05, 16, true).translate([dial[0], dial[1], face + 0.02]));
  // The process board on the south wall west of the shutter: the line in brass, hoppers to furnaces to the pour to bars.
  const bx = -7.4, by = 3.2, bz = 9.66;
  structure.push(block([bx - 1.7, by - 0.85, bz - 0.07], [bx + 1.7, by + 0.85, bz + 0.14], 0.05));
  ink.push(block([bx - 1.58, by - 0.73, bz - 0.09], [bx + 1.58, by + 0.73, bz - 0.06], 0.01));
  const line = (a: [number, number], b: [number, number], t = 0.03) => brass.push(bar([bx + a[0], by + a[1], bz - 0.1], [bx + b[0], by + b[1], bz - 0.1], t));
  for (const u of [-1.35, -1.05, -0.75]) { line([u - 0.12, 0.45], [u + 0.12, 0.45]); line([u - 0.12, 0.45], [u, 0.22]); line([u + 0.12, 0.45], [u, 0.22]); line([u, 0.22], [u, 0.05]); }
  line([-1.35, 0.05], [-0.15, 0.05]); line([-0.15, 0.05], [0.05, 0.35]);
  for (const u of [0.25, 0.65]) { line([u - 0.13, 0.5], [u + 0.13, 0.5]); line([u - 0.13, -0.1], [u + 0.13, -0.1]); line([u - 0.13, -0.1], [u - 0.13, 0.5]); line([u + 0.13, -0.1], [u + 0.13, 0.5]); line([u, -0.1], [u + 0.25, -0.3]); }
  line([0.9, -0.3], [1.0, -0.42]);
  for (let k = 0; k < 4; k++) line([1.05 + k * 0.12, -0.52], [1.13 + k * 0.12, -0.52], 0.06);
  line([0.85, -0.6], [1.5, -0.6], 0.02);
  // Slate manifest board and individual cream docket cards on the contact's wall.
  structure.push(block([10.43, 1.95, -3.6], [10.64, 4.35, 1.8], 0.08));
  for (let row = 0; row < 3; row++) for (let col = 0; col < 5; col++) {
    const cy = 2.02 + row * 0.7, z = -3.28 + col * 0.98;
    cream.push(block([10.39, cy, z], [10.425, cy + 0.48, z + 0.7], 0.01));
    for (let l = 0; l < 3; l++) ink.push(block([10.381, cy + 0.1 + l * 0.1, z + 0.1], [10.388, cy + 0.12 + l * 0.1, z + 0.53 - (l % 2) * 0.1], 0.001));
  }
  // Pallet dockets on the stacks waiting to be weighed.
  for (const slot of ctx.layout.props.filter(slot => slot.kind === "crateStack")) {
    cream.push(block([slot.at[0] - 0.35, 0.7, slot.at[2] + slot.footprint[2] / 2 + 0.01],
      [slot.at[0] + 0.35, 1.15, slot.at[2] + slot.footprint[2] / 2 + 0.035], 0.008));
  }
  return [
    ...hatch("weigh-bridge-hazard", frameRects([-2.7, 5.1, 2.7, 8.9], 0.3), 0),
    ...hatch("cargo-threshold", [[-3, 9.15, 3, 9.5]], 0),
    ...rig.parts("receiving-hoist"),
    painted("receiving-structure", PAINTS.graphite, structure), painted("receiving-brass", PAINTS.ochre, brass),
    painted("receiving-manifests", flat("chalk", 0.9), cream), painted("manifest-lines", flat("slate", 0.3), ink),
    ...pictureLights("manifest-light", [standingBoardLight(ctx, 10.381, -3.3, 1.5, 4.35)]),
  ];
}

/**
 * Highport: a star plot behind the listening desk under its picture light, the bearing board over the tuning console
 * (the lunar limb with the dishes' bearings ruled to it), the coax bundle overhead to its brass patch panel through
 * ceramic feed-throughs, and its drop down the west wall into the console, the aisle kept empty below.
 */
export function signalArchive(ctx: RoomContext): Part[] {
  const { Manifold } = manifold(), structure: Manifold[] = [], plates: Manifold[] = [], chart: Manifold[] = [], marks: Manifold[] = [], feeds: Manifold[] = [], brass: Manifold[] = [];
  // The star plot between the tape cabinet and the east receivers. Stars and route lines are precision geometry, not words.
  const z = -1.5;
  structure.push(block([10.43, 2.05, z - 2.1], [10.66, 4.9, z + 2.1], 0.08));
  chart.push(block([10.39, 2.21, z - 1.94], [10.425, 4.74, z + 1.94], 0.01));
  const stars = [[-1.5, 2.7], [-0.8, 3.5], [-0.1, 3.15], [0.6, 4.3], [1.45, 3.75], [1.1, 2.7]] as const;
  for (let k = 0; k < stars.length; k++) {
    const [s, y] = stars[k]!;
    marks.push(Manifold.sphere(k % 2 ? 0.045 : 0.065, 12).translate(10.36, y, z + s));
    if (k) {
      const [previous, py] = stars[k - 1]!;
      marks.push(bar([10.365, py, z + previous], [10.365, y, z + s], 0.017));
    }
  }
  for (let row = 0; row < 4; row++) for (let col = 0; col < 7; col++) marks.push(Manifold.sphere(0.018, 8).translate(10.36, 2.4 + row * 0.55, z - 1.7 + col * 0.52));
  // The bearing board over the tuning console: the limb's arc, five bearings ruled out to it, a dish mark on each.
  const bz = 4.1, by = 2.55;
  structure.push(block([-10.66, 2.25, bz - 1.85], [-10.43, 3.95, bz + 1.85], 0.08));
  chart.push(block([-10.425, 2.38, bz - 1.72], [-10.39, 3.82, bz + 1.72], 0.01));
  const limb = Array.from({ length: 13 }, (_, k): [number, number] => [Math.sin((-90 + k * 15) * Math.PI / 180) * 1.5, Math.cos((-90 + k * 15) * Math.PI / 180) * 1.05]);
  for (let k = 0; k + 1 < limb.length; k++) marks.push(bar([-10.37, by + limb[k]![1], bz + limb[k]![0]], [-10.37, by + limb[k + 1]![1], bz + limb[k + 1]![0]], 0.025));
  for (const a of [-50, -25, 0, 25, 50]) {
    const r = a ? 1.08 : 1.18, end: [number, number] = [Math.sin(a * Math.PI / 180) * r * 1.4, Math.cos(a * Math.PI / 180) * r];
    brass.push(bar([-10.37, by + 0.02, bz], [-10.37, by + end[1], bz + end[0]], 0.012));
    brass.push(Manifold.sphere(a ? 0.04 : 0.065, 12).translate(-10.36, by + end[1], bz + end[0]));
  }
  // Thick bundled coax cables meet a brass patch panel via cream ceramic insulators.
  for (let k = 0; k < 6; k++) {
    const y = 5.45 + (k % 2) * 0.18, cz = -7.8 + Math.floor(k / 2) * 0.32;
    feeds.push(bar([-8, y, cz], [8.2, y, cz], 0.07));
    feeds.push(bar([8.2, y, cz], [9.6, 4.6, -7.6 + k * 0.27], 0.07));
    plates.push(Manifold.cylinder(0.3, 0.16, 0.16, 20, true).rotate(0, 90, 0).translate(9.55, 4.6, -7.6 + k * 0.27));
  }
  structure.push(block([9.7, 4.2, -8.2], [10.35, 5.15, -5.5], 0.08));
  // Two of them carry on west and down the wall beside the board into the console's hood through their own feed-throughs.
  for (const [k, x] of [[0, -10.2], [1, -10.32]] as const) {
    const y = 5.45 + k * 0.18, cz = -7.8 + k * 0.32, drop = 6.1 + k * 0.13;
    feeds.push(bar([-8, y, cz], [x, y, cz], 0.07), bar([x, y, cz], [x, y, drop], 0.07), bar([x, y, drop], [x, 2.05, drop], 0.07));
    for (let d = 0; d < 3; d++) plates.push(Manifold.cylinder(0.05, 0.12 - d * 0.02, 0.12 - d * 0.02, 16, true).rotate(90, 0, 0).translate(x, 1.98 + d * 0.06, drop));
    for (const cz2 of [-3, 0, 3]) structure.push(block([-10.66, y - 0.06, cz2 - 0.05], [x - 0.04, y + 0.06, cz2 + 0.05], 0.01));
  }
  return [painted("archive-chart-frames", PAINTS.graphite, structure), painted("archive-charts", flat("slate", 0.28), chart),
    painted("archive-star-plots", flat("chalk", 0.83), marks), painted("archive-bearings", PAINTS.ochre, brass), painted("antenna-feed", PAINTS.graphite, feeds),
    painted("ceramic-feed-throughs", PAINTS.chalk, plates),
    ...pictureLights("archive-light", [standingBoardLight(ctx, 10.39, z - 1.8, z + 1.8, 4.9)])];
}
