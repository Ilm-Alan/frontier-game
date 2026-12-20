import type { MeshData, Part } from "../../core/mesh";
import { glow } from "../../core/paint";
import { LANDMARK_MOTION } from "../../../src/shared/station-motion";
import type { LandmarkDefinition } from "./types";
import { tank, peeledPetals, canisterDropPosition, canisterDropRadius, internalPipe, valveBox, valveWheel, repairCab, repairSkid, repairEngines } from "../../../src/shared/landmarks/water-canister";

// Identity inventory: split insulated water tank, peeled end petals, droplets not rock rubble, one tiny work tug underneath the frozen plume.
export const landmark = {
  generate({ M, toMesh, chamferedBox, flat, strut, chalk, dark, brass, box, part, shipPart }) {
    const parts: Part[] = [], bands: MeshData[] = [], seams: MeshData[] = [], petals: MeshData[] = [];
    const shell = M.cylinder(tank.height, tank.bottom, tank.top, 40, true).subtract(M.cylinder(94, tank.bottom - tank.thickness, tank.top - tank.thickness, 40, true)).translate(...tank.center);
    parts.push(part("hollow-insulated-water-canister", [toMesh(shell), toMesh(M.sphere(30, 32).scale([1, 1, 0.38]).intersect(M.cube([70, 70, 30], true).translate(0, 0, -15)).translate(0, 0, -55))], chalk));
    for (const z of [-45, -14, 18]) bands.push(toMesh(M.cylinder(2.4, 31, 31, 40, true).subtract(M.cylinder(4, 29.5, 29.5, 40, true)).translate(0, 0, z)));
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      seams.push(strut([Math.cos(a) * 30.2, Math.sin(a) * 30.2, -43], [Math.cos(a) * 30.2, Math.sin(a) * 30.2, 18], 0.4));
      const petal = peeledPetals[i]!;
      petals.push(toMesh(chamferedBox(petal.size, 0.7).rotate(petal.degrees).translate(...petal.center)));
    }
    parts.push(...shipPart("chrome-canister-insulation-straps", bands.map(mesh => [mesh, { swatch: "chrome" }] as const), [-35, 35], [-55, 45]), part("quiet-longitudinal-shell-seams", seams, dark), part("pressure-peeled-open-end", petals, chalk));
    parts.push(part("empty-internal-pipe-and-valve", [toMesh(M.cylinder(internalPipe.height, internalPipe.bottom, internalPipe.top, 20, true).subtract(M.cylinder(70, 2.5, 2.5, 20, true)).translate(...internalPipe.center)), box(valveBox.center, valveBox.size), strut(valveBox.center, valveWheel.center, 2), toMesh(M.cylinder(valveWheel.height, valveWheel.bottom, valveWheel.top, 16, true).subtract(M.cylinder(4, 5.2, 5.2, 16, true)).rotate(valveWheel.degrees).translate(...valveWheel.center))], dark));
    const drops: MeshData[] = [], glints: MeshData[] = [];
    for (let i = 0; i < 38; i++) {
      const [x, y, z] = canisterDropPosition(i);
      // The big drops lying clear of their neighbours spin, their glints with them (movers below).
      if (LANDMARK_MOTION.canisterSpinning.includes(i)) continue;
      const r = canisterDropRadius(i);
      drops.push(toMesh(M.sphere(r, 40).scale([1, 0.8, 1.3]).translate(x, y, z), 180));
      if (i % 3 === 0) glints.push(toMesh(M.sphere(r * 0.16, 12).scale([1, 0.08, 0.7]).translate(x - r * 0.25, y + r * 0.77, z + r * 0.2)));
    }
    parts.push(...shipPart("glossy-pale-ice-droplets", drops.map(mesh => [mesh, { swatch: "canopy", value: [0.82, 0.88] }] as const), [-35, 45], [40, 300]), part("tiny-white-ice-glints", glints, glow("iceGlint")));
    // The tug is human-sized against the tanker, sheltered below the first large frozen drops.
    parts.push(part("miniature-repair-tug-cab", [toMesh(M.sphere(repairCab.half[1], 24).scale(repairCab.half.map(v => v / repairCab.half[1]) as [number, number, number]).translate(...repairCab.center)), box(repairSkid.center, repairSkid.size)], brass));
    parts.push(...shipPart("tug-dark-bubble-window", [[toMesh(M.sphere(5, 24).scale([1, 0.7, 0.5]).translate(37, -13, 87)), { swatch: "canopy" }]], [-17, -9], [83, 90]));
    const engines: MeshData[] = [], mounts: MeshData[] = [];
    for (const { side: x, center, height, bottom, top } of repairEngines) {
      mounts.push(strut([37 + x * 5, -19, 75], [37 + x * 10, -18, 74], 0.8));
      engines.push(toMesh(M.cylinder(height, bottom, top, 16, true).subtract(M.cylinder(13, 1.8, 2.5, 16, true)).translate(...center)));
    }
    parts.push(part("mini-tug-outriggers", mounts, chalk), part("cold-repair-tug-thrusters", engines, dark));
    parts.push(part("tiny-articulated-repair-arm", [strut([31, -17, 82], [22, -9, 91], 0.9), strut([22, -9, 91], [18, 0, 80], 0.7), strut([18, 0, 80], [13, 2, 76], 0.5), strut([18, 0, 80], [20, 5, 77], 0.5)], brass));
    parts.push(part("tug-work-lamp-shade", [box([34, -8, 83], [4, 2, 3])], dark));
    parts.push(part("single-modest-work-lamp", [box([34, -7, 83], [2.5, 0.5, 2])], glow("workLamp")));
    return parts;
  },
  // The first big frozen drops clear of their neighbours spin slowly about their long axes, every third with its glint
  // (shared/station-motion.ts LANDMARK_MOTION).
  movers({ M, toMesh, part, shipPart }) {
    return LANDMARK_MOTION.canisterSpinning.map(i => {
      const [x, y, z] = LANDMARK_MOTION.canisterDrops[i]!;
      const r = canisterDropRadius(i), parts = shipPart("glossy-pale-ice-droplet", [[toMesh(M.sphere(r, 40).scale([1, 0.8, 1.3]).translate(x, y, z), 180), { swatch: "canopy", value: [0.82, 0.88] }]], [-35, 45], [40, 300]);
      if (i % 3 === 0) parts.push(part("tiny-white-ice-glint", [toMesh(M.sphere(r * 0.16, 12).scale([1, 0.08, 0.7]).translate(x - r * 0.25, y + r * 0.77, z + r * 0.2))], glow("iceGlint")));
      return { id: `canister:drop-${i}`, parts };
    });
  },
} satisfies LandmarkDefinition;
