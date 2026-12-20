// Gantry Works, one line along its keel truss from the ore
// pier in the west to the ingot racks in the east under the sun furnace's dish, every stage a working machine you can
// read. Ships come nose down onto the sealed hoppers' collars; the ore drops through their slide gates into the pier,
// climbs the enclosed conveyor gallery (carried on a trestle off the keel) to the head house, and runs down two
// enclosed chutes into the furnace pair's hoods. The dish over them (works-dish.ts) gathers the sun and sends it down
// its tower's light pipe into the hoods. The furnaces are copper vessels hung on lugs from girders under the keel,
// ringed by hoops, ribs and a hot-blast bustle, each with a railed walkway, ladders and a tap hole. The focal light is
// the pour: iron runs from each tap hole down a brass launder into a ladle tilted in its stand, which pours a
// white-hot stream into open moulds on a casting chain that carries the casts, glowing then cooling, through the
// casting hall to the ingot racks, where an ochre stacking crane works the bays. The terracotta crew block under the
// keel holds the dock office (its north window is the walked room's) and the bunkhouse, all real glazing; the shift
// homes hang in a row from the keel west of it. Slag leaves separately: strapped bales slung from their own boom. The
// dish, the ladles and their streams, the chains' moulds and the crane's trolley work on the server clock, so they are
// the motion pack's (worksMovers, shared/station-motion.ts), not this root's.
import type { Manifold } from "manifold-3d";
import type { Part } from "../core/mesh";
import { manifold } from "../core/manifold";
import type { Vec3 } from "../core/types";
import { DEPOT_SHAPES, type DepotShape, launderLine, pourStream, SHIFT_HOMES, WORKS_CHAIN, WORKS_FURNACES, WORKS_LADLE } from "../../src/shared/depot-shape";
import type { StationBox } from "../../src/shared/station-shape";
import { Assembly, authoredBox, bar, block, drum, torus } from "./faraday-kit";
import { roundedRect } from "../core/shapes";
import { boxMap } from "./plating";
import { beam, gusset, handrail, hazard, ladder, Rig, rod, warningPlate } from "../station/rigging";
import {
  boxBand, boxTruss, collarLip, DEG, DEPOT_PAINT, type DepotFinish, ellipsoidBand, ellipsoidFrame, ellipsoidLocal, glazedWindow, type Glazing, hoop, inFrame,
  Kit, lampAt, lathed, rigInto, serviceHatch,
} from "./depot-kit";
import { buildDish, buildDishBowl } from "./works-dish";

/** The furnaces' girders and their I-section, hung under the keel either side of the vessels. */
const FURNACE_GIRDERS = [18.5, 41.5] as const;
const GIRDER = { depth: 1.6, width: 1, flange: 0.2, web: 0.16 } as const;
/** The casting chain's moulds from its first (`first`): the one under the pour, and the one stepping onto the turntable next. */
const POUR_MOULD = Math.round((WORKS_CHAIN.pour - WORKS_CHAIN.first) / WORKS_CHAIN.pitch);
const LAST_MOULD = Math.round((WORKS_CHAIN.turn - WORKS_CHAIN.first) / WORKS_CHAIN.pitch) - 1;
/** A solid built pointing out along +x from the axis, turned to `angle` (radians, from +x toward +z) about the vertical through (x, z). */
function radial(m: Manifold, angle: number, x: number, z: number): Manifold {
  return m.rotate([0, -angle / DEG, 0]).translate([x, 0, z]);
}
/** A closed loop of points round a vertical axis at height `y`. */
function loop(x: number, z: number, r: number, y: number, count: number, turn = 0): Vec3[] {
  return Array.from({ length: count + 1 }, (_, k): Vec3 => [x + r * Math.cos(turn + k * 2 * Math.PI / count), y, z + r * Math.sin(turn + k * 2 * Math.PI / count)]);
}
/** A solid built upright about the ladle's trunnions (+y its axis), sized and tilted to its pour, the ladle at `z`. */
function lean(m: Manifold, z: number): Manifold {
  const { x, y, tilt, size } = WORKS_LADLE;
  return m.scale(size).rotate([0, 0, -tilt / DEG]).translate([x, y, z]);
}
/** The ladle at `z`: refractory-lined steel banded in copper, soot round its rim, a spout notched through its lip, the iron in it standing level. */
function ladle(kit: Kit, z: number): void {
  const { Manifold } = manifold(), { x: lx, y: ly } = WORKS_LADLE;
  const notch = block([2.0, 2.55, -0.45], [3.6, 3.2, 0.45], 0);
  kit.put("scorchedLight", lean(lathed([[0, -2.8], [2.1, -2.8], [2.45, -2.45], [2.6, 2.2], [2.8, 2.35], [2.8, 2.8], [2.3, 2.8], [2.3, -2.2], [0, -2.2]], 32).subtract(notch), z));
  for (const y of [-1.6, 0.4]) kit.put("copperDark", lean(hoop(2.42, 2.78, y - 0.35, y + 0.35, 32), z));
  kit.put("scorched", lean(hoop(2.25, 2.95, 2.62, 2.9, 32).subtract(block([2.0, 2.5, -0.5], [3.6, 3.2, 0.5], 0)), z));
  kit.put("iron", lean(block([2.2, 2.25, -0.75], [3.3, 2.85, 0.75], 0.05).subtract(block([2.0, 2.57, -0.42], [3.6, 3.2, 0.42], 0)), z));
  const pool = lean(Manifold.cylinder(5.0, 2.29, 2.29, 32).rotate([-90, 0, 0]).translate([0, -2.19, 0]), z);
  kit.put("molten", pool.intersect(block([lx - 7, ly - 9, z - 5], [lx + 7, -0.27, z + 5], 0)));
  kit.put("pour", lean(block([2.1, 2.59, -0.41], [3.3, 2.7, 0.41], 0), z));
}
/** The white-hot stream from the spout of the ladle at `z`, arcing out and falling into the mould under it. */
function pourInto(kit: Kit, z: number): void {
  const { Manifold } = manifold(), stream = pourStream(z).map((p): Vec3 => [...p]);
  for (let k = 0; k + 1 < stream.length; k++) kit.put("pour", rod(stream[k]!, stream[k + 1]!, 0.6 - 0.05 * k, 12), Manifold.sphere(0.6 - 0.05 * k, 12).translate(stream[k + 1]!));
}
/** A casting in the mould at (x, z) (`alongX`: the chain runs along x there), in `finish`. */
function casting(kit: Kit, x: number, z: number, alongX: boolean, finish: DepotFinish): void {
  const [ix, iz] = alongX ? [0.525, 0.95] : [0.95, 0.525];
  kit.put(finish, block([x - ix + 0.02, -9.18, z - iz + 0.02], [x + ix - 0.02, -8.55, z + iz - 0.02], 0));
}
/** An open iron mould riding a casting chain at (x, z), its casting in `finish` (null: empty). */
function mould(kit: Kit, x: number, z: number, alongX: boolean, finish: DepotFinish | null): void {
  const [hx, hz] = alongX ? [0.725, 1.2] : [1.2, 0.725], [ix, iz] = alongX ? [0.525, 0.95] : [0.95, 0.525];
  kit.put("iron", block([x - hx, -9.5, z - hz], [x + hx, -8.3, z + hz], 0.08).subtract(block([x - ix, -9.2, z - iz], [x + ix, -8, z + iz], 0)));
  if (finish) casting(kit, x, z, alongX, finish);
}
/** The stacking crane's trolley at rest over the aisle on its bridge at `kx`: its frame, the hoist's ropes, the hook block and hook, its lamp's housing. */
function craneTrolley(kit: Kit, rig: Rig, kx: number): void {
  kit.put("scorched", block([kx - 1.4, 8.68, -2.2], [kx + 1.4, 9.2, 2.2], 0.08));
  kit.put("iron", block([kx - 0.22, 9.15, -0.22], [kx + 0.22, 9.4, 0.22], 0.03));
  for (const z of [-0.5, 0.5]) kit.put("steel", bar([kx - 0.3, 7.4, z], [kx - 0.3, 5.7, z], 0.06), bar([kx + 0.3, 7.4, z], [kx + 0.3, 5.7, z], 0.06));
  kit.put("podOchre", block([kx - 0.55, 4.9, -0.55], [kx + 0.55, 5.75, 0.55], 0.06));
  kit.put("steel", bar([kx, 4.9, 0], [kx, 4.4, 0.25], 0.14));
  hazard(rig, [kx - 0.6, 4.95, -0.6], [kx + 0.6, 5.7, 0.6], 1, 0.2);
}

export function buildWorks(assembly: Assembly, shape: DepotShape): void {
  const { Manifold } = manifold(), kit = new Kit(), rig = new Rig();
  const named = (prefix: string) => shape.boxes.filter(b => b.name.startsWith(prefix));
  const one = (name: string) => shape.boxes.find(b => b.name === name)!;
  const add = (b: StationBox, solid: Manifold, finish: keyof typeof DEPOT_PAINT) => assembly.add(b.name, solid, DEPOT_PAINT[finish], boxMap(b.center, b.yaw, b.tilt));

  // The keel: an open lattice truss, splice collars every fourth bay.
  boxTruss(kit, one("keel"), "scorched", "iron", 1.1, 6);

  // The ore pier: its deck railed down both edges and lit between the hoppers, the pier office's windows on its east face.
  const pier = one("ore-pier"), [, py] = pier.half, pierCuts: Manifold[] = [];
  for (const [i, z] of [-52, -46, -27, -21, 21, 27, 46, 52].entries())
    pierCuts.push(glazedWindow(kit, pier, { face: "x+", u: [z - 0.9, z + 0.9], y: [-0.4, 1.2], step: 1.8 }, i % 3 === 1 ? "window" : "windowCool"));
  add(pier, authoredBox(pier).subtract(inFrame(pier, Manifold.union(pierCuts))), "scorchedLight");
  kit.put("copperDark", boxBand(pier, 1, -py + 1.4, 0.7, 0.3));
  for (let z = -54; z <= 54; z += 7.25) {
    if (shape.collars.some(c => Math.abs(c.center[2] - z) < 9.6)) continue;
    for (const x of [-7.8, 7.8]) kit.put("light", lampAt(pier, [x, py + 0.12, z], [0.5, 0.24, 0.5]));
  }
  for (const x of [-81.4, -62.6]) handrail(rig, [[x, 4.5, -57], [x, 4.5, 57]], 1.1, 1.8);

  // The sealed hoppers: octagonal copper funnels on flanged necks into the pier, iron ribs up their corners, a hoop at
  // their waist; a closed iris lid inside a rubber seal under each berth's collar, landing lamps, a railed lip, a
  // ladder, and a slide gate (hazard-edged, its ram beside it) where the ore drops into the pier.
  for (const hopper of named("hopper-")) {
    const [cx, , cz] = hopper.center, low = 5.7, high = 11.2, rAt = (y: number) => 4.6 + 3.5 * (y - low) / (high - low);
    add(hopper, lathed([[0, low], [4.6, low], [8.1, high], [8.2, 11.6], [0, 11.6]], 8, 22.5).translate([cx, 0, cz]), "copper");
    kit.put("scorched", lathed([[0, 11.5], [8.0, 11.5], [8.0, 11.9], [0, 11.9]], 8, 22.5).translate([cx, 0, cz]));
    kit.put("rubber", hoop(5.15, 5.6, 11.85, 12.05, 32).translate([cx, 0, cz]));
    kit.put("iron", hoop(0, 5.2, 11.85, 11.98, 32).translate([cx, 0, cz]));
    for (let k = 0; k < 6; k++) {
      const a = k * 60 * DEG;
      kit.put("rubber", bar([cx, 12.0, cz], [cx + 5.1 * Math.cos(a), 12.0, cz + 5.1 * Math.sin(a)], 0.1));
    }
    for (let k = 0; k < 8; k++) {
      const a = (22.5 + k * 45) * DEG, c = Math.cos(a), s = Math.sin(a);
      kit.put("iron", bar([cx + 4.75 * c, low + 0.1, cz + 4.75 * s], [cx + 8.3 * c, high + 0.3, cz + 8.3 * s], 0.45));
    }
    const waist = (low + high) / 2, rw = rAt(waist);
    kit.put("copperDark", lathed([[rw - 0.35, waist - 0.4], [rw + 0.3, waist - 0.4], [rw + 0.3, waist + 0.4], [rw - 0.35, waist + 0.4]], 8, 22.5).translate([cx, 0, cz]));
    kit.put("scorched", drum(cx, cz, 2.8, 4.0, low + 0.3, 24));
    kit.put("brass", hoop(2.8, 3.4, 4.6, 4.95, 24).translate([cx, 0, cz]), hoop(2.8, 3.3, low - 0.35, low - 0.05, 24).translate([cx, 0, cz]));
    kit.put("scorched", block([cx - 3.6, 5.0, cz - 1.0], [cx + 3.2, 5.5, cz + 1.0], 0.08));
    kit.put("steel", Manifold.cylinder(2.6, 0.24, 0.24, 12).rotate([0, 90, 0]).translate([cx + 3.2, 5.25, cz]));
    kit.put("scorched", block([cx + 5.8, 4.95, cz - 0.45], [cx + 6.4, 5.6, cz + 0.45], 0.06));
    hazard(rig, [cx - 4.0, 5.0, cz - 1.0], [cx - 3.55, 5.5, cz + 1.0], 0, 0.25);
    warningPlate(rig, [cx, 5.25, cz + 0.99], [0, 0, 1], 0.4);
    for (const a of [45, 135, 225, 315]) kit.put("green", lampAt({ center: [cx, 0, cz], yaw: 0, tilt: 0 }, [7.2 * Math.cos(a * DEG), 12.0, 7.2 * Math.sin(a * DEG)], [0.6, 0.24, 0.6]));
    handrail(rig, loop(cx, cz, 8.15, 11.9, 8, 22.5 * DEG), 1.0, 1.6);
    ladder(rig, [cx, 4.5, cz + 8.35], [cx, 12.9, cz + 8.35], [1, 0, 0], 0.5);
    for (const y of [8, 11]) kit.put("iron", bar([cx - 0.3, y, cz + 8.35], [cx - 0.3, y, cz + rAt(y) * Math.cos(22.5 * DEG) - 0.1], 0.12), bar([cx + 0.3, y, cz + 8.35], [cx + 0.3, y, cz + rAt(y) * Math.cos(22.5 * DEG) - 0.1], 0.12));
  }
  for (const ring of shape.collars) collarLip(assembly, ring);

  // The conveyor: an enclosed gallery, hooped every 3 m and lit through its side ports, on a Warren truss.
  const conveyor = one("conveyor"), [, , cl] = conveyor.half;
  // The gallery's rounded section (5.0 × 3.4 for its hoops, their inside 4.5 × 2.9 lapping it), its middle 1.2 m up.
  const ports: Manifold[] = [];
  for (let z = -cl + 3; z < cl - 1; z += 3) for (const s of [-1, 1]) {
    ports.push(block([s * 2.3 - 0.6, 1.1, z - 0.55], [s * 2.3 + 0.6, 2.0, z + 0.55], 0));
    kit.put((Math.round(z) + s) % 7 === 0 ? "windowDim" : "light", inFrame(conveyor, block([s * 1.72 - 0.05, 1.12, z - 0.52], [s * 1.72 + 0.05, 1.98, z + 0.52], 0)));
    kit.put("pane", inFrame(conveyor, block([s * 2.08 - 0.03, 1.12, z - 0.52], [s * 2.08 + 0.03, 1.98, z + 0.52], 0)));
  }
  add(conveyor, inFrame(conveyor, roundedRect(4.6, 3.0, 0.9, 4).extrude(2 * cl).translate([0, 1.2, -cl]).subtract(Manifold.union(ports))), "scorched");
  for (let z = -cl + 1.5; z < cl; z += 3)
    kit.put("iron", inFrame(conveyor, roundedRect(5.0, 3.4, 1.1, 4).subtract(roundedRect(4.5, 2.9, 0.85, 4)).extrude(0.3).translate([0, 1.2, z - 0.15])));
  for (const s of [-1, 1]) {
    for (const y of [-2.5, -0.6]) kit.put("scorched", inFrame(conveyor, bar([s * 2.3, y, -cl], [s * 2.3, y, cl], 0.42)));
    for (let z = -cl, k = 0; z < cl - 0.1; z += 3, k++) {
      kit.put("iron", inFrame(conveyor, bar([s * 2.3, -2.5, z], [s * 2.3, -0.6, z], 0.26)), inFrame(conveyor, bar([s * 2.3, k % 2 ? -2.5 : -0.6, z], [s * 2.3, k % 2 ? -0.6 : -2.5, z + 3], 0.24)));
      if (s > 0) kit.put("iron", inFrame(conveyor, bar([-2.3, -2.5, z], [2.3, -2.5, z], 0.22)));
    }
  }
  kit.put("rubber", inFrame(conveyor, bar([2.42, 2.35, -cl], [2.42, 2.35, cl], 0.22)));
  // Its trestle: two A-frames off the keel's top chords, cross-braced, a cap beam under the gallery.
  const trestle = one("conveyor-trestle"), [tx, , tz] = trestle.center, foot = -5.5, cap = 10.1;
  for (const x of [tx - 1.0, tx + 1.0]) {
    for (const s of [-1, 1]) kit.put("scorched", bar([x, foot, tz + s * 3.2], [x, cap, tz + s * 2.4], 0.5));
    kit.put("iron", bar([x, foot + 1, tz - 3.1], [x, cap - 1.5, tz + 2.5], 0.26), bar([x, foot + 1, tz + 3.1], [x, cap - 1.5, tz - 2.5], 0.26));
    kit.put("iron", block([x - 0.6, foot - 0.05, tz - 3.6], [x + 0.6, foot + 0.3, tz + 3.6], 0.06));
  }
  kit.put("scorched", block([tx - 1.35, cap - 0.4, tz - 3.0], [tx + 1.35, cap + 0.25, tz + 3.0], 0.1));
  for (const y of [-1, 5]) kit.put("iron", bar([tx - 1.0, y, tz], [tx + 1.0, y, tz], 0.24));

  // The head house: where the gallery tips into the two chutes, its control window lit, a ladder down its south face.
  const head = one("feed-head"), [hx, hy, hz] = head.half;
  const headCut = glazedWindow(kit, head, { face: "z+", u: [-2.6, 2.6], y: [0.8, 2.5], step: 1.3 }, "window", "scorched");
  add(head, block([-hx, -hy, -hz], [hx, hy, hz], 0.8).subtract(headCut).translate(head.center), "copperDark");
  kit.put("scorched", boxBand(head, 1, -hy + 0.9, 0.6, 0.25), boxBand(head, 1, hy - 0.6, 0.5, 0.25));
  kit.put("iron", drum(head.center[0] + 1.5, head.center[2], 0.7, head.center[1] + hy - 0.1, head.center[1] + hy + 0.3, 16));
  ladder(rig, [head.center[0] - 2.6, head.center[1] - hy, head.center[2] + hz + 0.25], [head.center[0] - 2.6, head.center[1] + hy, head.center[2] + hz + 0.25], [1, 0, 0], 0.5);
  // The chutes: enclosed round ducts, flanged and bolted every 2.5 m, an inspection hatch on top.
  for (const chute of named("feed-chute-")) {
    const L = chute.half[2];
    add(chute, inFrame(chute, Manifold.cylinder(2 * L, 1.15, 1.15, 24, true)), "scorched");
    for (let z = -L + 1; z < L; z += 2.5) kit.put("iron", inFrame(chute, Manifold.cylinder(0.26, 1.42, 1.42, 24, true).translate([0, 0, z])));
    kit.put("copperDark", inFrame(chute, block([-0.55, 0.9, -0.8], [0.55, 1.3, 0.8], 0.06)));
  }

  // The furnaces: copper vessels darkened by their own heat, each tapped east over its waist walkway into its launder,
  // sight ports glowing on the outboard face, hoops with iron ribs between them and a hot-blast bustle round the bosh.
  // Soot only round the tap hole.
  for (const furnace of named("furnace-").filter(b => !b.name.startsWith("furnace-hood"))) {
    const [cx, , cz] = furnace.center, out = Math.sign(cz), tap = launderLine(cz).angle;
    const tapCut = radial(block([9.6, 6.15, -0.95], [12, 7.95, 0.95], 0), tap, cx, cz);
    const sight = [65, 80, 100, 115].map(d => d * out * DEG);
    const portCuts = sight.map(a => radial(Manifold.cylinder(1.6, 0.55, 0.55, 16).rotate([0, 90, 0]).translate([10.1, 1.5, 0]), a, cx, cz));
    add(furnace, lathed([[0, -18.6], [5.4, -18.6], [6.2, -17.8], [10.1, -14.6], [10.8, -13.6], [10.8, 14], [9.8, 16.2], [6.6, 18.3], [0, 18.3]], 32)
      .translate([cx, 0, cz]).subtract(Manifold.union([tapCut, ...portCuts])), "copper");
    // The tap hole: the iron behind it, its iron frame on a soot-black breast plate, a warning plate beside it.
    kit.put("molten", radial(block([9.65, 6.25, -0.85], [9.8, 7.85, 0.85], 0), tap, cx, cz));
    kit.put("iron", radial(block([10.4, 5.55, -1.5], [11.3, 8.55, 1.5], 0.08).subtract(block([10, 6.1, -1.0], [12, 8.0, 1.0], 0)), tap, cx, cz));
    kit.put("scorched", radial(block([10.3, 4.9, -2.5], [10.95, 8.7, 2.5], 0.1).subtract(block([10, 6.0, -1.1], [12, 8.1, 1.1], 0)), tap, cx, cz));
    warningPlate(rig, [cx + 10.95 * Math.cos(tap - out * 0.36), 6.5, cz + 10.95 * Math.sin(tap - out * 0.36)], [Math.cos(tap - out * 0.36), 0, Math.sin(tap - out * 0.36)], 0.9);
    // Sight ports on the outboard face, brass bezels round the glow.
    for (const a of sight) {
      kit.put("molten", radial(Manifold.cylinder(0.12, 0.54, 0.54, 16).rotate([0, 90, 0]).translate([10.2, 1.5, 0]), a, cx, cz));
      kit.put("brass", radial(Manifold.cylinder(0.25, 0.85, 0.85, 16).subtract(Manifold.cylinder(1, 0.48, 0.48, 16).translate([0, 0, -0.3])).rotate([0, 90, 0]).translate([10.72, 1.5, 0]), a, cx, cz));
    }
    // Hoops, ribs between them (clear of the tap hole and the ports), the hot-blast bustle and its downcomers.
    const hoops = [-12.6, -5.5, 9.4, 12.8];
    for (const y of hoops) kit.put("copperDark", hoop(10.75, 11.35, y - 0.55, y + 0.55, 32).translate([cx, 0, cz]));
    for (let k = 0; k < 16; k++) {
      const a = (k * 22.5 + 11.25) * DEG;
      for (let h = 0; h + 1 < hoops.length; h++) {
        const y0 = hoops[h]! + 0.55, y1 = hoops[h + 1]! - 0.55;
        const nearTap = Math.abs(Math.atan2(Math.sin(a - tap), Math.cos(a - tap))) < 16 * DEG, nearPort = sight.some(s => Math.abs(Math.atan2(Math.sin(a - s), Math.cos(a - s))) < 7 * DEG);
        if (h === 1 && (nearTap || nearPort)) continue;
        kit.put("iron", radial(block([10.7, y0, -0.2], [11.15, y1, 0.2], 0), a, cx, cz));
      }
    }
    kit.put("scorched", torus({ center: [cx, -9.2, cz], radius: 11.6, tube: 0.45, segments: 48 }, 12));
    for (let k = 0; k < 12; k++) kit.put("brass", radial(bar([11.6, -9.6, 0], [10.7, -10.7, 0], 0.3), (k * 30 + 15) * DEG, cx, cz));
    // The walkway at the waist: grating, an ochre toe edge, gussets under it, a handrail round it, ladders to it.
    kit.put("steel", hoop(10.85, 12.15, 2.7, 2.95, 48).translate([cx, 0, cz]));
    kit.put("stripe", hoop(12.0, 12.2, 2.88, 3.1, 48).translate([cx, 0, cz]));
    for (let k = 0; k < 12; k++) {
      const a = (k * 30 + 15) * DEG, d: Vec3 = [Math.cos(a), 0, Math.sin(a)];
      kit.put("iron", gusset([cx + 10.8 * d[0], 2.7, cz + 10.8 * d[2]], d, [0, -1, 0], 1.3, 1.4, 0.14));
    }
    handrail(rig, loop(cx, cz, 12.05, 2.95, 24), 1.1, 1.6);
    ladder(rig, [cx - 12.3, -12.0, cz], [cx - 12.3, 2.95, cz], [0, 0, 1], 0.5);
    ladder(rig, [cx - 12.3, 2.95, cz + out * 1.2], [cx - 12.3, 14.2, cz + out * 1.2], [0, 0, 1], 0.5);
    for (const y of [-8, 0, 8, 12]) kit.put("iron", bar([cx - 12.3, y, cz + (y > 3 ? out * 1.2 : 0)], [cx - 10.6, y, cz + (y > 3 ? out * 1.2 : 0)], 0.14));
    // It hangs on lugs from the girders under the keel.
    for (const gx of FURNACE_GIRDERS) {
      const inward = gx < cx ? 1 : -1;
      kit.put("iron", block([gx - 0.6 + Math.min(0, inward) * 0.6, -11.95, cz - 2.5], [gx + 0.6 + Math.max(0, inward) * 1.1, -10.3, cz + 2.5], 0.1));
      for (const s of [-1, 1]) kit.put("iron", gusset([gx + inward * 0.6, -10.3, cz + s * 2.5], [inward, 0, 0], [0, 1, 0], 1.2, 1.6, 0.16));
    }
  }
  for (const gx of FURNACE_GIRDERS) kit.put("scorched", beam([gx, -11.2, -26.5], [gx, -11.2, 26.5], GIRDER));

  // The hoods: enclosed feed cones on the furnace crowns, flanged at their feet, a hot slot where the charge goes in,
  // sooted round it; the light duct's flanged port on each crown.
  for (const hood of named("furnace-hood")) {
    const [cx, , cz] = hood.center, out = Math.sign(cz);
    const slot = radial(block([4.6, 22.6, -0.9], [6.2, 24.0, 0.9], 0), out * 90 * DEG, cx, cz);
    add(hood, lathed([[0, 18.0], [6.3, 18.0], [6.3, 19.4], [5.6, 20.2], [4.2, 29.4], [4.4, 29.6], [4.4, 31.2], [0, 31.2]], 32).translate([cx, 0, cz]).subtract(slot), "copperDark");
    kit.put("moltenDim", radial(block([4.75, 22.7, -0.8], [4.9, 23.9, 0.8], 0), out * 90 * DEG, cx, cz));
    kit.put("scorched", radial(block([4.9, 21.8, -1.8], [5.7, 24.9, 1.8], 0.1).subtract(block([4.6, 22.5, -1.0], [6.2, 24.1, 1.0], 0)), out * 90 * DEG, cx, cz));
    kit.put("iron", hoop(6.3, 6.85, 18.6, 19.1, 32).translate([cx, 0, cz]), hoop(4.4, 4.85, 29.7, 30.15, 32).translate([cx, 0, cz]));
    kit.put("iron", drum(cx, cz - out * 1.4, 1.55, 31.1, 31.8, 20));
  }

  // The pour, the brightest light on the Works, on each furnace's outboard side: its tap hole runs down a brass
  // launder lined with the iron, which falls into its ladle; the ladle, tilted on its trunnions in a stand over its
  // casting chain, pours from its spout in a white-hot stream into the moulds riding under it. A geared drive tips it;
  // a portal carries the launder's end. The ladle and its stream move (worksMovers).
  const { x: lx, y: ly } = WORKS_LADLE;
  for (const cz of WORKS_FURNACES) {
    const { from, to, angle } = launderLine(cz), z = to[2], run = Math.hypot(to[0] - from[0], to[2] - from[2]);
    const fall = Math.atan2(from[1] - to[1], run) / DEG, launder = (m: Manifold) => radial(m.rotate([0, 0, -fall]).translate([0, from[1], 0]), angle, from[0], from[2]);
    kit.put("brass", launder(block([-0.6, -0.75, -0.75], [run + 0.25, 0.25, 0.75], 0.1).subtract(block([-1, -0.35, -0.45], [run + 1, 0.6, 0.45], 0))));
    kit.put("molten", launder(block([-0.6, -0.36, -0.44], [run + 0.15, -0.12, 0.44], 0)));
    for (const t of [0.35, 0.75]) kit.put("iron", launder(block([run * t - 0.2, -0.95, -0.95], [run * t + 0.2, 0.35, 0.95], 0.05).subtract(block([run * t - 1, -0.76, -0.76], [run * t + 1, 1, 0.76], 0))));
    kit.put("pour", rod([to[0] + 0.2, to[1] - 0.45, z], [to[0] + 0.15, -0.3, z], 0.3, 10));
    // The stand: an A-frame pedestal either side on a sill over the outriggers, brass trunnion bearings, the pins.
    for (const s of [-1, 1]) {
      const zp = z + s * 5.0;
      kit.put("scorched", block([43.4, -10.28, zp - 0.6], [58.6, -9.9, zp + 0.6], 0.05));
      kit.put("scorched", bar([lx - 3.0, -9.9, zp], [lx - 0.2, ly - 0.9, zp], 0.7), bar([lx + 3.0, -9.9, zp], [lx + 0.2, ly - 0.9, zp], 0.7));
      kit.put("iron", bar([lx - 2.2, -7.0, zp], [lx + 2.2, -7.0, zp], 0.36));
      kit.put("brass", block([lx - 1.0, ly - 1.1, zp - 0.5], [lx + 1.0, ly + 1.0, zp + 0.5], 0.14));
      kit.put("steel", rod([lx, ly, z + s * 3.6], [lx, ly, zp + s * 0.9], 0.6, 16));
      // The portal's post up from the sill beside the spout to the launder's cross beam.
      kit.put("scorched", block([to[0] - 0.22, -9.9, zp - 0.22], [to[0] + 0.22, 4.6, zp + 0.22], 0.04));
    }
    kit.put("scorched", block([to[0] - 0.3, 4.5, z - 5.4], [to[0] + 0.3, 5.15, z + 5.4], 0.05));
    // The drive on the outboard pedestal: a brass gear on the pin, its motor and gearbox on a bracket.
    const out = Math.sign(cz), zo = z + out * 5.0;
    kit.put("brass", rod([lx, ly, zo + out * 0.5], [lx, ly, zo + out * 0.85], 1.6, 24));
    kit.put("hullLight", rod([lx + 1.3, ly - 2.8, zo + out * 0.7], [lx + 1.3, ly - 2.8, zo + out * 1.4], 0.6, 16));
    kit.put("iron", block([lx - 0.2, ly - 3.6, zo + out * 0.5 - 0.3], [lx + 2.0, ly - 1.9, zo + out * 0.5 + 0.3], 0.06));
  }
  // The casting chains: open iron moulds riding rails, empty up to the pour, full and glowing after it, east along the
  // furnace's side to a turntable and in through the hall's side door; the end guards hazard-edged. The rails ride on
  // outriggers under the keel, stayed to its top chords, and on brackets off the hall's wall. The moulds step on a
  // mould at a time (worksMovers).
  const { first, turn, door } = WORKS_CHAIN;
  for (const s of [-1, 1]) {
    const z = s * WORKS_LADLE.z;
    for (const r of [-1, 1]) {
      kit.put("scorched", block([WORKS_CHAIN.start, -10.35, z + r * 1.35 - 0.2], [turn + 1.55, -9.45, z + r * 1.35 + 0.2], 0.05));
      const [z0, z1] = [s * (door - 0.1), z - s * 1.55].sort((a, b) => a - b);
      kit.put("scorched", block([turn + r * 1.35 - 0.2, -10.35, z0!], [turn + r * 1.35 + 0.2, -9.45, z1!], 0.05));
    }
    // The turntable at the corner.
    kit.put("iron", drum(turn, z, 1.9, -9.9, -9.5, 24));
    kit.put("steel", hoop(1.9, 2.05, -9.88, -9.6, 24).translate([turn, 0, z]));
    hazard(rig, [first - 1.2, -10.35, z - 1.6], [first - 0.8, -9.3, z + 1.6], 0, 0.3);
  }
  for (const run of named("ingot-run-")) {
    const [x, , z] = run.center, [l] = run.half;
    for (const r of [-1, 1]) kit.put("scorched", block([x - l, -10.35, z + r * 1.35 - 0.2], [x + l, -9.45, z + r * 1.35 + 0.2], 0.05));
    for (let m = x - l + 0.825; m + 0.725 <= x + l; m += WORKS_CHAIN.pitch) mould(kit, m, z, true, m < x - 1 ? "moltenDim" : "iron");
  }
  for (const outrigger of named("mould-outrigger-")) {
    const [x, y] = outrigger.center, L = outrigger.half[2];
    kit.put("scorched", beam([x, y, -L], [x, y, L], { depth: 1.2, width: 1, flange: 0.18, web: 0.16 }));
    for (const s of [-1, 1]) kit.put("iron", bar([x, -5.8, s * 1.9], [x, y + 0.4, s * (L - 0.6)], 0.24), block([x - 0.3, y + 0.55, s * (L - 1.1) - 0.3], [x + 0.3, y + 0.75, s * (L - 1.1) + 0.3], 0.03));
  }
  for (const bracket of named("mould-bracket-")) {
    const [x, y, z] = bracket.center, L = bracket.half[2], s = Math.sign(z);
    kit.put("scorched", beam([x, y, z - L], [x, y, z + L], { depth: 1.2, width: 1, flange: 0.18, web: 0.16 }));
    kit.put("iron", gusset([x, y - 0.6, s * (door + 0.05)], [0, 0, s], [0, -1, 0], 3.5, 2.2, 0.16));
  }

  // The casting hall: copper-dark walls between pilasters, tall glazed windows hot with the casting floor, the control
  // room's above, a glazed monitor roof with cowls, and the casting chains entering and leaving through shuttered doors.
  const hall = one("casting-hall"), [hc] = hall.center, walls = { center: [hc, -4.2, 0] as Vec3, half: [16, 8.8, 17] as Vec3, yaw: 0, tilt: 0 };
  const hot: Glazing[] = [-3.5, 3.5, 10.5].flatMap(u => (["z+", "z-"] as const).map(face => ({ face, u: [u - 2.3, u + 2.3] as const, y: [-4.8, 3.2] as const, step: 1.15 })));
  const hallCuts = [
    ...hot.map(g => glazedWindow(kit, walls, g, "furnaceWindow", "scorched")),
    glazedWindow(kit, walls, { face: "z+", u: [-13, -5], y: [5.3, 6.8], step: 1.6 }, "light", "scorched"),
    glazedWindow(kit, walls, { face: "x-", u: [-4, 4], y: [5.3, 6.8], step: 2 }, "windowCool", "scorched"),
  ].map(c => c.translate(walls.center));
  // The ingot runs leave by the east end's doors; the chains come in by the side doors.
  for (const z of [-11.2, 11.2]) {
    const x = hc + 16;
    hallCuts.push(block([x - 2, -10.6, z - 2], [x + 2, -7, z + 2], 0));
    kit.put("furnaceWindow", block([x - 1.9 - 0.05, -10.55, z - 1.95], [x - 1.9 + 0.05, -7.05, z + 1.95], 0));
    kit.put("iron", block([x - 0.3, -10.8, z - 2.3], [x + 0.3, -6.7, z + 2.3], 0.06).subtract(block([x - 1, -10.5, z - 1.9], [x + 1, -7.1, z + 1.9], 0)));
    kit.put("scorched", block([x + 0.3 - 0.15, -7.65, z - 1.95], [x + 0.3 + 0.15, -7.05, z + 1.95], 0.03));
    hazard(rig, [x + 0.47 - 0.03, -7.65, z - 1.95], [x + 0.47 + 0.03, -7.05, z + 1.95], 0, 0.3);
  }
  for (const s of [-1, 1]) {
    const z = s * door;
    hallCuts.push(block([turn - 2, -10.6, z - 2], [turn + 2, -7, z + 2], 0));
    kit.put("furnaceWindow", block([turn - 1.95, -10.55, z - s * 1.9 - 0.05], [turn + 1.95, -7.05, z - s * 1.9 + 0.05], 0));
    kit.put("iron", block([turn - 2.3, -10.8, z - 0.3], [turn + 2.3, -6.7, z + 0.3], 0.06).subtract(block([turn - 1.9, -10.5, z - 1], [turn + 1.9, -7.1, z + 1], 0)));
    kit.put("scorched", block([turn - 1.95, -7.65, z + s * 0.3 - 0.15], [turn + 1.95, -7.05, z + s * 0.3 + 0.15], 0.03));
    hazard(rig, [turn - 1.95, -7.65, z + s * 0.47 - 0.03], [turn + 1.95, -7.05, z + s * 0.47 + 0.03], 2, 0.3);
  }
  add(hall, block([hc - 16, -13, -17], [hc + 16, 4.6, 17], 1.2).subtract(Manifold.union(hallCuts)), "copperDark");
  const monitor = { center: [hc, 5.65, 0] as Vec3, half: [13, 1.25, 6] as Vec3, yaw: 0, tilt: 0 };
  const monitorCuts = (["z+", "z-"] as const).map(face => glazedWindow(kit, monitor, { face, u: [-11, 11], y: [-0.55, 0.55], step: 2.2 }, "furnaceWindow", "scorched").translate(monitor.center));
  kit.put("scorched", block([hc - 13, 4.4, -6], [hc + 13, 6.9, 6], 0.4).subtract(Manifold.union(monitorCuts)));
  for (const x of [hc - 8, hc, hc + 8]) kit.put("iron", drum(x, 0, 0.85, 6.8, 7.35, 16), drum(x, 0, 1.05, 7.3, 7.45, 16));
  for (const u of [-14, -7, 0, 7, 14]) for (const s of [-1, 1]) kit.put("scorched", block([hc + u - 0.4, -12.6, s * 16.85 - 0.3], [hc + u + 0.4, 4.3, s * 16.85 + 0.3], 0.12));
  kit.put("iron", block([hc - 15.6, -13.15, -16.6], [hc + 15.6, -12.4, 16.6], 0.1).subtract(block([hc - 17, -14, -13.3], [hc + 17, -12, -9.1], 0)).subtract(block([hc - 17, -14, 9.1], [hc + 17, -12, 13.3], 0)));

  // The ingot racks: open bays of pig iron stacked crosswise in layers to each bay's own count, an ochre stacking crane
  // on rails along their tops with its trolley and hook block over the aisle.
  for (const [r, rack] of named("ingot-rack-").entries()) {
    const [hx] = rack.half, bays: Manifold[] = [];
    for (let k = 0; k < 4; k++) for (const [t, [y0, y1]] of ([[-5.6, -0.6], [0.6, 5.6]] as const).entries()) {
      const x0 = -hx + 1.2 + k * 6.6, x1 = x0 + 5.4, mid = (x0 + x1) / 2;
      bays.push(block([x0, y0, -9], [x1, y1, 9], 0));
      const layers = [4, 3, 2, 4, 1, 3, 4, 2][(k * 2 + t + r * 3) % 8]!;
      for (let l = 0; l < layers; l++) {
        const y = y0 + 0.02 + l * 1.05;
        for (let c = -1; c <= 1; c++) kit.put("iron", inFrame(rack, l % 2
          ? block([mid - 2.5, y, c * 2.3 - 0.7], [mid + 2.5, y + 1.0, c * 2.3 + 0.7], 0.16)
          : block([mid + c * 1.75 - 0.7, y, -5.6], [mid + c * 1.75 + 0.7, y + 1.0, 5.6], 0.16)));
      }
      if (layers > 1) for (const z of [-3.6, 3.6]) kit.put("steel", inFrame(rack, block([mid - 2.62, y0 + 0.01, z - 0.1], [mid + 2.62, y0 + layers * 1.05 + 0.08, z + 0.1], 0).subtract(block([mid - 2.52, y0 - 1, z - 1], [mid + 2.52, y0 + layers * 1.05 - 0.02, z + 1], 0))));
    }
    add(rack, authoredBox(rack).subtract(inFrame(rack, Manifold.union(bays))), "scorched");
    const zr = rack.center[2] + Math.sign(rack.center[2]) * 6.5, [rx0, rx1] = [rack.center[0] - 13.5, rack.center[0] + 13.5];
    kit.put("scorched", block([rx0, 2.95, zr - 0.5], [rx1, 3.3, zr + 0.5], 0.05));
    kit.put("steel", block([rx0, 3.28, zr - 0.18], [rx1, 3.55, zr + 0.18], 0.03));
  }
  const crane = one("ingot-crane"), [kx] = crane.center;
  for (const s of [-1, 1]) {
    const z = s * 17.5;
    kit.put("podOchre", block([kx - 2.0, 3.6, z - 0.7], [kx + 2.0, 4.5, z + 0.7], 0.1));
    for (const x of [kx - 1.3, kx + 1.3]) kit.put("steel", Manifold.cylinder(0.3, 0.42, 0.42, 16, true).translate([x, 3.9, z]));
    for (const x of [kx - 1.4, kx + 1.4]) kit.put("podOchre", bar([x, 4.4, z], [x, 7.5, z * 0.98], 0.45));
    kit.put("iron", gusset([kx - 1.4, 7.4, z], [0, 0, -s], [0, -1, 0], 1.0, 1.0, 0.12), gusset([kx + 1.4, 7.4, z], [0, 0, -s], [0, -1, 0], 1.0, 1.0, 0.12));
    const [e0, e1] = [z + s * 0.68, z + s * 0.74].sort((a, b) => a - b);
    hazard(rig, [kx - 2.05, 3.6, e0!], [kx + 2.05, 4.5, e1!], 2, 0.25);
    warningPlate(rig, [kx + 1.99, 4.05, z], [1, 0, 0], 0.5);
  }
  kit.put("podOchre", block([kx - 1.6, 7.4, -18.4], [kx + 1.6, 8.7, 18.4], 0.15));
  // Its trolley works along the bridge (craneTrolley, worksMovers).

  // The crew block: terracotta enamel over a graphite plinth under a cream cornice. Its north face is the dock
  // office's window (the walked room's own) beside the mess; its south face is the shift cabins in pairs, a few dark;
  // a railed roof, the service hatch, the pressurised neck up to the keel with its ladder.
  const crew = one("crew-block"), cabins = [2.6, 4.8, 9.6, 11.8, 16.4, 18.6];
  const crewCuts = [
    glazedWindow(kit, crew, { face: "z-", u: [-9, 9], y: [-3.8, 0.5], step: 2.25 }, "window"),
    ...[-1, 1].map(s => glazedWindow(kit, crew, { face: "z-", u: s < 0 ? [-19.5, -12.5] : [12.5, 19.5], y: [-2.6, 0.4], step: 1.75 }, "windowCool")),
    ...[-1, 1].flatMap(s => cabins.flatMap((u, i) => [[1.4, 2.9], [-2.2, -0.7]].map(([y0, y1], row) => glazedWindow(kit, crew,
      { face: "z+", u: [s * u - 0.8, s * u + 0.8], y: [y0!, y1!], step: 1.6 }, (i * 5 + row * 3 + (s + 1)) % 7 === 2 ? null : (i + row + s) % 5 === 0 ? "windowDim" : "window")))),
    ...(["x+", "x-"] as const).flatMap(face => [-6, 0, 6].map(u => glazedWindow(kit, crew, { face, u: [u - 1, u + 1], y: [-1, 0.6], step: 2 }, face === "x+" ? "window" : "windowDim"))),
  ];
  add(crew, authoredBox(crew).subtract(inFrame(crew, Manifold.union(crewCuts))), "office");
  const hatchClearance = inFrame(crew, block([-0.95, -4.95, crew.half[2] - 0.1], [0.95, -2.4, crew.half[2] + 0.6], 0));
  kit.put("hullLight", boxBand(crew, 1, 4.3, 0.6, 0.3));
  kit.put("scorched", boxBand(crew, 1, -5.9, 0.8, 0.3).subtract(hatchClearance));
  serviceHatch(kit, crew, "copperDark");
  const roof = crew.center[1] + crew.half[1], [ccx, , ccz] = crew.center, [chx, , chz] = crew.half, west = ccx - chx + 1.2, east = ccx + chx - 1.2;
  // Railed round but for the gap where the shift homes' catwalk comes onto it from the west.
  handrail(rig, [[west, roof, 3.0], [west, roof, ccz - chz + 1.2], [east, roof, ccz - chz + 1.2], [east, roof, ccz + chz - 1.2], [west, roof, ccz + chz - 1.2], [west, roof, 4.7]], 1.1, 2);
  const neck = one("crew-neck"), [nx, , nz] = neck.center;
  add(neck, lathed([[0, -18.3], [2.1, -18.3], [2.1, -17.6], [1.7, -17.2], [1.7, -11.1], [2.1, -10.7], [2.1, -10.2], [0, -10.2]], 24).translate([nx, 0, nz]), "scorched");
  for (const y of [-15.5, -13]) kit.put("copperDark", hoop(1.7, 1.95, y - 0.2, y + 0.2, 24).translate([nx, 0, nz]));
  ladder(rig, [nx + 2.2, roof, nz], [nx + 2.2, -10.5, nz], [0, 0, 1], 0.5);

  // The sun furnace's tower and the light's way down into the hoods; the dish itself moves (works-dish.ts, worksMovers).
  buildDish(kit, rig, one);

  // The shift homes: a row of cabins hung on drop rods from cross beams bolted under the keel, terracotta with cream
  // end caps and roof bands (one cream with terracotta), warm windows (a few dim, one dark), a pressure door onto the
  // railed catwalk along their south side, which runs east onto the crew block's roof; a terracotta main along under
  // the beams, window boxes on two.
  const deckTop = -17.4, south = 3.05, keelUnder = -10.5, beamY = -11.0, catwalk = one("shift-catwalk");
  const catwalkEnd = catwalk.center[0] + catwalk.half[0], catwalkStart = SHIFT_HOMES[0] - 3.2;
  const lights: readonly (DepotFinish | null)[][] = [
    ["window", "window", "windowDim", "window"], ["window", null, "window", "window"], ["windowDim", "window", "window", "windowDim"],
    ["window", "window", null, null], ["window", "windowDim", "window", "window"],
  ];
  /** A cross beam under the keel at `x` from z0 to z1, cleated to the keel's bottom chords, drop rods at `rods` (z, foot). */
  const drop = (x: number, z0: number, z1: number, rods: readonly (readonly [number, number])[]) => {
    kit.put("scorched", beam([x, beamY, z0], [x, beamY, z1], { depth: 0.8, width: 0.5, flange: 0.1, web: 0.08 }));
    for (const s of [-1, 1]) kit.put("iron", block([x - 0.3, beamY + 0.38, s * 1.95 - 0.4], [x + 0.3, keelUnder + 0.12, s * 1.95 + 0.4], 0.03));
    for (const [z, y] of rods) kit.put("iron", bar([x, beamY - 0.4, z], [x, y, z], 0.14));
  };
  for (const [i, x] of SHIFT_HOMES.entries()) {
    const h = [4.9, 5.2, 4.7, 5.1, 4.8][i]!, cream = i === 2;
    const cabin: StationBox = { name: `shift-home-${i}`, center: [x, deckTop + 0.1 + h / 2, south - 2.9], half: [3.0, h / 2, 2.9], yaw: 0, tilt: 0, bevel: 0.45, skin: 0, finish: "hull" };
    const [, hy] = cabin.half, light = lights[i]!, sill = -hy + 1.45;
    const cuts = [
      glazedWindow(kit, cabin, { face: "z+", u: [-2.25, -1.15], y: [sill, sill + 1.2], step: 1.1 }, light[0] ?? null),
      glazedWindow(kit, cabin, { face: "z+", u: [1.15, 2.25], y: [sill, sill + 1.2], step: 1.1 }, light[1] ?? null),
      glazedWindow(kit, cabin, { face: "z-", u: [-2.1, -0.5], y: [sill, sill + 1.2], step: 0.8 }, light[2] ?? null),
      glazedWindow(kit, cabin, { face: "z-", u: [0.5, 2.1], y: [sill, sill + 1.2], step: 0.8 }, light[3] ?? null),
    ];
    add(cabin, authoredBox(cabin).subtract(inFrame(cabin, Manifold.union(cuts))), cream ? "hullLight" : "office");
    const doorway = inFrame(cabin, block([-0.95, -hy - 0.1, cabin.half[2] - 0.1], [0.95, -hy + 2.6, cabin.half[2] + 0.6], 0));
    kit.put(cream ? "office" : "hullLight", boxBand(cabin, 1, hy - 0.32, 0.45, 0.1), ...[-1, 1].map(s => boxBand(cabin, 0, s * 2.62, 0.4, 0.08).subtract(doorway)));
    kit.put("scorched", boxBand(cabin, 1, -hy + 0.32, 0.4, 0.1).subtract(doorway));
    serviceHatch(kit, cabin, "copperDark");
    const top = cabin.center[1] + hy;
    for (const dx of [-1.9, 1.9]) {
      drop(x + dx, -3.0, 3.2, [[-2.7, top + 0.15], [2.9, top + 0.15]]);
      for (const z of [-2.7, 2.9]) kit.put("iron", block([x + dx - 0.2, top - 0.05, z - 0.2], [x + dx + 0.2, top + 0.2, z + 0.2], 0.03));
    }
    if (i % 2 === 0) kit.put("scorched", drum(x + 1.1, cabin.center[2] - 1.2, 0.3, top - 0.1, top + 0.5, 12), drum(x + 1.1, cabin.center[2] - 1.2, 0.42, top + 0.5, top + 0.65, 12));
    if (i === 1 || i === 3) for (const u of [-1.7, 1.7]) {
      kit.put("brass", block([x + u - 0.6, cabin.center[1] + sill - 0.35, south], [x + u + 0.6, cabin.center[1] + sill - 0.05, south + 0.32], 0.03));
      kit.put(u < 0 ? "leaf" : "leafDark", Manifold.sphere(1, 10).scale([0.55, 0.3, 0.2]).translate([x + u, cabin.center[1] + sill - 0.02, south + 0.17]));
    }
    for (const dx of [-2.2, 0.0, 2.2]) kit.put("iron", gusset([x + dx, deckTop - 0.15, south], [0, 0, 1], [0, -1, 0], 1.3, 1.0, 0.12));
  }
  // The catwalk: grating with an ochre toe edge, a handrail along its open side, hung at its middle off the keel and
  // standing on the crew block's roof at its end.
  kit.put("steel", block([catwalkStart, deckTop - 0.15, south + 0.1], [catwalkEnd, deckTop, south + 1.4], 0.03));
  kit.put("stripe", block([catwalkStart, deckTop - 0.15, south + 1.4], [catwalkEnd, deckTop + 0.1, south + 1.5], 0.02));
  handrail(rig, [[catwalkStart + 0.2, deckTop, south + 1.35], [catwalkEnd - 0.2, deckTop, south + 1.35]], 1.1, 1.7);
  drop(-21.4, -2.4, south + 1.6, [[south + 0.3, deckTop - 0.1], [south + 1.25, deckTop - 0.1]]);
  for (const z of [south + 0.3, south + 1.2]) kit.put("iron", block([catwalkEnd - 0.7, -18.05, z - 0.12], [catwalkEnd - 0.46, deckTop - 0.08, z + 0.12], 0.02));
  // The utility main under the beams, down to the crew block's roof.
  kit.put("band", rod([catwalkStart + 0.4, beamY - 0.62, -2.0], [catwalkEnd - 0.6, beamY - 0.62, -2.0], 0.2, 12), rod([catwalkEnd - 0.6, beamY - 0.62, -2.0], [catwalkEnd - 0.6, -18.05, -2.0], 0.2, 12));
  for (const x of SHIFT_HOMES) kit.put("brass", rod([x, beamY - 0.62, -2.28], [x, beamY - 0.62, -1.72], 0.27, 12));

  // Slag on its own: the boom a lattice, the bales strapped both ways and slung from its end.
  const boom = one("slag-boom");
  boxTruss(kit, boom, "scorched", "iron", 0.7, 4.2);
  const boomEnd: Vec3 = [boom.center[0], boom.center[1] - boom.half[1] + 0.3, boom.center[2] + Math.sign(boom.center[2]) * (boom.half[2] - 0.4)];
  for (const bale of shape.ellipsoids) {
    assembly.add(bale.name, inFrame(ellipsoidFrame(bale), ellipsoidLocal(bale, 0, 32)), DEPOT_PAINT.slag, boxMap(bale.center, bale.yaw));
    kit.put("weld", ellipsoidBand(bale, 0, 0, 0.6, 0.2, 32), ellipsoidBand(bale, 2, 0, 0.6, 0.22, 32), ellipsoidBand(bale, 1, bale.half[1] * 0.35, 0.5, 0.24, 32));
    kit.put("steel", bar(boomEnd, [bale.center[0], bale.center[1] + bale.half[1] - 0.6, bale.center[2]], 0.3));
  }
  rigInto(kit, rig);
  kit.flush(assembly, "works");
}

/**
 * The Works' moving parts where they rest (shared/station-motion.ts WORKS_MOTION), each its own motion root: the dish
 * (works-dish.ts), each ladle and its stream, the casting chains' moulds in the groups that step together (the run
 * under the pour, the casting under the spout, the mould stepping onto the turntable, and the turntable's and the
 * hall-ward ones), and the stacking crane's trolley.
 */
export function worksMovers(): { id: string; parts: Part[] }[] {
  const movers: { id: string; parts: Part[] }[] = [], { first, pitch, turn, door } = WORKS_CHAIN;
  const build = (id: string, fill: (kit: Kit, rig: Rig) => void) => {
    const kit = new Kit(), rig = new Rig(), assembly = new Assembly();
    fill(kit, rig);
    rigInto(kit, rig);
    kit.flush(assembly, id.replace(":", "-"));
    assembly.check();
    movers.push({ id, parts: assembly.parts });
  };
  build("works:dish", kit => buildDishBowl(kit));
  for (const [side, s] of [["north", -1], ["south", 1]] as const) {
    const z = s * WORKS_LADLE.z;
    build(`works:ladle-${side}`, kit => ladle(kit, z));
    build(`works:stream-${side}`, kit => pourInto(kit, z));
    build(`works:run-${side}`, kit => { for (let k = 0; k < LAST_MOULD; k++) mould(kit, first + k * pitch, z, true, k > POUR_MOULD ? "molten" : null); });
    build(`works:fill-${side}`, kit => casting(kit, first + POUR_MOULD * pitch, z, true, "molten"));
    build(`works:arrive-${side}`, kit => mould(kit, first + LAST_MOULD * pitch, z, true, "molten"));
    build(`works:turn-${side}`, kit => {
      mould(kit, turn, z, false, "molten");
      for (let k = 1; s * (z - s * k * pitch) - 0.725 >= door + 0.3; k++) mould(kit, turn, z - s * k * pitch, false, "molten");
    });
  }
  build("works:crane-trolley", (kit, rig) => craneTrolley(kit, rig, DEPOT_SHAPES.WORKS.boxes.find(b => b.name === "ingot-crane")!.center[0]));
  return movers;
}
