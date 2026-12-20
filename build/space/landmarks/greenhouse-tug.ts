import type { MeshData, Part } from "../../core/mesh";
import { glow, lampOf } from "../../core/paint";
import type { Vec3 } from "../../core/types";
import { LANDMARK_MOTION } from "../../../src/shared/station-motion";
import type { LandmarkDefinition } from "./types";
import { capsule, keel, tugCab, tugPlate, tugCockpit, tugBell } from "../../../src/shared/landmarks/greenhouse-tug";

/** A (radius, along) profile wound counter-clockwise, as revolve needs. */
function ccw(profile: [number, number][]): [number, number][] {
  let area = 0;
  for (let k = 0; k < profile.length; k++) {
    const [x0, y0] = profile[k]!, [x1, y1] = profile[(k + 1) % profile.length]!;
    area += x0 * y1 - x1 * y0;
  }
  return area < 0 ? [...profile].reverse() : profile;
}

// The ribbed greenhouse (Ellis): a drum held by proud rib hoops and stringers, a glazed band of
// dark panes round its middle in their frames, framed end caps with a docking hatch aft, and one modest warm window
// with its plants forward. Beside it the cold tug: a banded cab with a framed bubble cockpit, four bell nozzles on
// gusseted outriggers, and the arm-held tether.
export const landmark = {
  generate({ M, toMesh, chamferedBox, flat, strut, chalk, dark, brass, box, part }) {
  const greenhouse: Part[] = [];
  const pod = M.union([M.cylinder(capsule.height, capsule.radius, capsule.radius, 48, true), ...[-1, 1].map(side => M.sphere(capsule.radius, 48).scale([1, 1, capsule.domeDepth / capsule.radius]).translate(0, 0, side * capsule.height / 2))]);
  const windowBore = M.cylinder(16, 7, 7, 32, true).translate(0, 3, 24);
  // The glazed band: twelve panes round the drum between its middle hoops, each recessed into the shell.
  const PANES = 12;
  const recesses = M.union(Array.from({ length: PANES }, (_, k) => chamferedBox([6.2, 2.2, 8.6], 0.1).translate(0, 15.9, 0).rotate([0, 0, k * 360 / PANES + 15])));
  greenhouse.push(part("capsule-habitat-shell", [toMesh(pod.subtract(windowBore).subtract(recesses))], chalk));
  const glazing: MeshData[] = [], paneFrames: MeshData[] = [];
  for (let k = 0; k < PANES; k++) {
    const turn = k * 360 / PANES + 15;
    glazing.push(toMesh(chamferedBox([6.0, 0.2, 8.4], 0.05).translate(0, 15.2, 0).rotate([0, 0, turn])));
    paneFrames.push(toMesh(chamferedBox([6.8, 0.5, 9.2], 0.1).subtract(chamferedBox([6.0, 2, 8.4], 0.05)).translate(0, 16.05, 0).rotate([0, 0, turn])));
    paneFrames.push(toMesh(chamferedBox([0.25, 0.4, 8.4], 0.08).translate(0, 15.6, 0).rotate([0, 0, turn])));
  }
  greenhouse.push(part("dark-glazed-band", glazing, { ...flat("slate", 0.16), recipe: "dark-glass" }), part("glazed-band-frames", paneFrames, flat("slate", 0.5)));
  // Rib hoops proud of the shell, flanged, stringers between them, framed seams where the caps meet the drum.
  const ribs: MeshData[] = [];
  for (const z of [-14.6, -7, 7, 14.6]) ribs.push(toMesh(M.cylinder(1.1, 16.9, 16.9, 48, true).subtract(M.cylinder(2, 15.8, 15.8, 48, true)).translate(0, 0, z)));
  for (const z of [-5.2, 5.2]) ribs.push(toMesh(M.cylinder(0.6, 16.6, 16.6, 48, true).subtract(M.cylinder(2, 15.8, 15.8, 48, true)).translate(0, 0, z)));
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    for (const [z0, z1] of [[-14, -7.5], [7.5, 14]] as const) ribs.push(strut([Math.cos(a) * 16.1, Math.sin(a) * 16.1, z0], [Math.cos(a) * 16.1, Math.sin(a) * 16.1, z1], 0.25));
  }
  greenhouse.push(part("capsule-rib-hoops-and-stringers", ribs, dark));
  const bolts: MeshData[] = [];
  for (const z of [-14.6, 14.6]) for (let i = 0; i < 36; i++) {
    const a = i * Math.PI / 18;
    bolts.push(box([Math.cos(a) * 17.0, Math.sin(a) * 17.0, z], [0.35, 0.35, 0.6]));
  }
  greenhouse.push(part("hoop-flange-bolts", bolts, flat("slate", 0.65)));
  // The aft docking hatch: a framed ring and its door on the rear cap.
  greenhouse.push(part("aft-docking-collar", [toMesh(M.cylinder(1.6, 4.6, 4.6, 32, true).subtract(M.cylinder(3, 3.4, 3.4, 32, true)).translate(0, 0, -25.6))], brass),
    part("aft-hatch-door", [toMesh(M.cylinder(0.5, 3.45, 3.45, 32, true).translate(0, 0, -25.4)), box([2.2, 0, -25.9], [1.2, 0.8, 0.5])], flat("slate", 0.4)));
  greenhouse.push(part("window-chrome-surround", [toMesh(M.cylinder(1.4, 7.7, 7.7, 32, true).subtract(M.cylinder(3, 6.8, 6.8, 32, true)).translate(0, 3, 23.3))], brass));
  greenhouse.push(part("deep-window-reveal", [toMesh(M.cylinder(6, 6.9, 6.9, 32, true).subtract(M.cylinder(8, 6.3, 6.3, 32, true)).translate(0, 3, 20))], dark));
  // The window shows the lit greenhouse behind it; the bank of grow lamps over the plants is what lights the tug's reveal and hoop.
  greenhouse.push(part("one-tended-window", [toMesh(M.cylinder(0.5, 6.4, 6.4, 32, true).translate(0, 3, 17))], glow("tugWindow")));
  greenhouse.push(lampOf(part("grow-lamp-bank", [box([0, 8, 17.6], [8, 0.3, 0.3])], glow("tugWindow")), "GROW_BANK"));
  const mullions: MeshData[] = [strut([-6.4, 3, 18.6], [6.4, 3, 18.6], 0.12), strut([0, -3.4, 18.6], [0, 9.4, 18.6], 0.12)];
  greenhouse.push(part("window-cross-mullions", mullions, brass));
  const plants: MeshData[] = [];
  for (let i = 0; i < 5; i++) plants.push(toMesh(M.sphere(1, 8).scale([0.8, 2.7 + i % 2, 0.5]).translate(-4 + i * 2, 1 + i % 2, 18)));
  greenhouse.push(part("plants-in-the-single-window", plants, dark), part("window-planter", [box([0, -1, 18.05], [10, 1.5, 1.9])], brass));
  greenhouse.push(part("habitat-service-keel", keel.map(({ center, size }) => box(center, size)), dark));
  // The cold tug: a banded cab with a framed bubble cockpit, four bell nozzles on gusseted outriggers.
  const cab = M.union([M.cylinder(tugCab.height, tugCab.radius, tugCab.radius, 32, true).rotate([0, 90, 0]), M.sphere(tugCab.radius, 32).scale([tugCab.domeScale, 1, 1]).translate(-tugCab.height / 2, 0, 0)]).translate(...tugCab.center);
  greenhouse.push(part("dead-tug-rounded-cab", [toMesh(cab)], dark));
  const bands: MeshData[] = [];
  for (const x of [60, 66, 71.5]) bands.push(toMesh(M.cylinder(0.9, 7.45, 7.45, 32, true).subtract(M.cylinder(2, 6.9, 6.9, 32, true)).rotate([0, 90, 0]).translate(x, -18, 0)));
  bands.push(toMesh(M.cylinder(tugPlate.height, tugPlate.radius, tugPlate.radius, 32, true).rotate([0, 90, 0]).translate(...tugPlate.center)));
  greenhouse.push(part("tug-cab-bands-and-thrust-plate", bands, flat("slate", 0.55)));
  greenhouse.push(part("dead-tug-bubble-cockpit", [toMesh(M.sphere(tugCockpit.radius, 24).scale(tugCockpit.scale).translate(...tugCockpit.center))], { ...flat("slate", 0.12), recipe: "dark-glass" }));
  greenhouse.push(part("cockpit-frame", [toMesh(M.sphere(5.3, 24).scale(tugCockpit.scale).subtract(M.sphere(5.05, 24).scale(tugCockpit.scale)).intersect(M.cube([20, 0.6, 20], true)).translate(...tugCockpit.center)),
    toMesh(M.sphere(5.3, 24).scale(tugCockpit.scale).subtract(M.sphere(5.05, 24).scale(tugCockpit.scale)).intersect(M.cube([20, 20, 0.6], true)).translate(...tugCockpit.center))], brass));
  const tugFrame: MeshData[] = [], gussets: MeshData[] = [], bells: MeshData[] = [], throats: MeshData[] = [];
  const bell = M.revolve([ccw([[1.4, 0], [tugBell.bottom, 0], [3.4, 4.6], [tugBell.top, tugBell.height], [3.9, tugBell.height], [3.1, 4.8], [1.4, 0.6]])], 32).rotate([0, 90, 0]);
  for (const y of [-6, 6]) for (const z of [-9, 9]) {
    const at: Vec3 = [tugBell.startX, -18 + y, z];
    tugFrame.push(strut([71, -18 + Math.sign(y) * 3, Math.sign(z) * 3], at, 0.65), strut([71, -18, 0], at, 0.45));
    gussets.push(toMesh(M.hull([[71, -18 + Math.sign(y) * 3, Math.sign(z) * 3], [71.2, -18 + Math.sign(y) * 5.2, Math.sign(z) * 3], [73.2, -18 + Math.sign(y) * 3.8, Math.sign(z) * 4.5],
      [71, -18 + Math.sign(y) * 3, Math.sign(z) * 3 + 0.3], [71.2, -18 + Math.sign(y) * 5.2, Math.sign(z) * 3 + 0.3], [73.2, -18 + Math.sign(y) * 3.8, Math.sign(z) * 4.5 + 0.3]].map(p => p as Vec3))));
    bells.push(toMesh(bell.translate(at)));
    throats.push(toMesh(M.cylinder(1.6, 2.1, 2.1, 24, true).rotate([0, 90, 0]).translate(at)), toMesh(M.cylinder(0.5, 2.5, 2.5, 24, true).subtract(M.cylinder(1, 1.9, 1.9, 24, true)).rotate([0, 90, 0]).translate(at[0] + 0.9, at[1], at[2])));
  }
  greenhouse.push(part("tug-thruster-outriggers", tugFrame, dark), part("outrigger-gussets", gussets, flat("slate", 0.45)),
    part("cold-quad-thruster-bells", bells, flat("slate", 0.3)), part("thruster-throats-and-gimbal-rings", throats, flat("slate", 0.62)));
  greenhouse.push(part("docking-arm-and-gripper", [strut([58, -18, 0], [45, -26, 0], 0.8), strut([45, -26, 0], [39, -19, 0], 0.65), box([38, -18, 0], [3, 4, 4])], brass));
    return greenhouse;
  },
  // The slack tether between the greenhouse and the tug's gripper swings through its sag (shared/station-motion.ts LANDMARK_MOTION).
  movers({ strut, brass, part }) {
    const { from, to } = LANDMARK_MOTION.tether;
    return [{ id: "greenhouse:tether", parts: [part("slack-tether", [strut(from, [27, -25, 2], 0.25), strut([27, -25, 2], to, 0.25)], brass)] }];
  },
} satisfies LandmarkDefinition;
