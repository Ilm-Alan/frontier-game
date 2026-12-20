import type { MeshData, Part } from "../../core/mesh";
import { glow } from "../../core/paint";
import { LANDMARK_MOTION } from "../../../src/shared/station-motion";
import type { LandmarkDefinition } from "./types";
import { barrel, instrument, baffle, wingSize, apertureCover, instrumentCases, wingRotation, coverRotation, cradleBars } from "../../../src/shared/landmarks/dead-telescope";

/** The exposed cradle-lip socket is [0,-25,20]; the six-metre cache stays visible below the dead barrel. */
export const landmark = {
  generate({ M, toMesh, chamferedBox, box, strut, chalk, dark, brass, flat, part, compose, transform }) {
    const parts: Part[] = [];
    // The barrel's outer skins take 64 facets: a facet's shadow under grazing sun is as long as its own slope makes
    // it, so 32 (7 m facets at this scale) stepped every band's shadow along the barrel. The instrument's frustum
    // narrows onto the barrel with the same facets, meeting it in one clean ring rather than a zigzag seam.
    const tube = M.cylinder(barrel.height, barrel.bottom, barrel.top, 64, true).subtract(M.cylinder(70, barrel.bottom - barrel.thickness, barrel.top - barrel.thickness, 32, true));
    const instrumentShell = M.cylinder(instrument.height, instrument.bottom, instrument.top, 64, true).subtract(M.cylinder(15, 10.3, 10.3, 32, true)).translate(...instrument.center);
    parts.push(part("silver-optical-barrel", [toMesh(tube), toMesh(instrumentShell)], flat("chalk", 0.82)));
    const collars: MeshData[] = [], rails: MeshData[] = [], panels: MeshData[] = [];
    for (const z of [-30, -12, 15, 32]) collars.push(toMesh(M.cylinder(1.5, 12.5, 12.5, 64, true).subtract(M.cylinder(3, 11.8, 11.8, 32, true)).translate(0, 0, z)));
    for (const side of [-1, 1]) {
      const wing = (mesh: MeshData) => side === 1
        ? transform(transform(mesh, compose([-23, 0, 8])), compose([23, 0, -8], wingRotation)) : mesh;
      rails.push(strut([side * 12, 0, -25], [side * 23, 0, -8], 0.8));
      panels.push(wing(box([side * 45, 0, -8], wingSize)));
      for (const z of [-25.7, 9.7]) rails.push(wing(strut([side * 23, 0.9, z], [side * 67, 0.9, z], 0.7)));
      for (const x of [23, 34, 45, 56, 67]) rails.push(wing(strut([side * x, 0.9, -25.5], [side * x, 0.9, 9.5], 0.35)));
      rails.push(wing(strut([side * 23, 0.9, -8], [side * 67, 0.9, -8], 0.3)));
    }
    parts.push(part("barrel-bands-and-array-frames", collars.concat(rails), dark), part("cold-solar-wings", panels, { ...flat("slate", 0.22), recipe: "dark-glass" }));
    // The open rear service end and displaced primary expose a dead optical path.
    parts.push(part("deep-optical-baffle", [toMesh(M.cylinder(baffle.height, baffle.bottom, baffle.top, 32, true).subtract(M.cylinder(20, 9.5, 9.5, 32, true)).translate(...baffle.center))], dark));
    // The cover's arm is thinner than the collar it passes through, so their faces never share a plane.
    parts.push(part("open-aperture-cover", [toMesh(M.cylinder(apertureCover.height, apertureCover.radius, apertureCover.radius, 32, true).rotate(coverRotation).translate(...apertureCover.center)), strut([-11, 0, 32], [-18, 0, 32], 0.7)], chalk));
    for (const [index, [x, y, z, r]] of ([[0, 12, -12, 0], [12, 0, -19, -90], [-12, 0, 4, 90]] as const).entries()) {
      const patch = toMesh(chamferedBox([7, 0.7, 11], 0.18).rotate([0, 0, r]).translate(x, y, z));
      parts.push(part(`replacement-panel-${index}`, [patch], index === 1 ? flat("slate", 0.5) : flat("chalk", index === 0 ? 0.49 : 0.92)));
    }
    const cradle: MeshData[] = cradleBars.map(([a, b, radius]) => strut(a, b, radius)), folded: MeshData[] = [];
    for (const side of [-1, 1]) {
      for (const z of [-29, 16]) {
        folded.push(strut([side * 14, -23, z], [side * 20, -17, z + 6], 0.8), strut([side * 20, -17, z + 6], [side * 15, -13, z + 2], 0.7));
      }
    }
    parts.push(part("folded-repair-cradle", cradle, dark), part("folded-repair-arms", folded, { ...flat("slate", 0.6), recipe: "metal" }));
    const rim = M.cylinder(0.9, 3.5, 3.5, 24, true).subtract(M.cylinder(3, 2.6, 2.6, 24, true)).rotate([90, 0, 0])
      .subtract(M.cube([8, 4, 5], true).translate(0, 0, 3)).translate(0, -27, 20);
    parts.push(part("exposed-open-capacitor-horseshoe", [toMesh(rim)], brass),
      part("service-lip-support", [strut([-5, -24, 16], [-3, -27, 20], 0.6), strut([5, -24, 16], [3, -27, 20], 0.6)], dark));
    parts.push(part("one-warm-service-lamp", [box([4.5, -26, 22], [1.5, 0.7, 1.8])], glow("serviceLamp")));
    parts.push(part("rear-instrument-cases", [...instrumentCases.map(({ center, size }) => box(center, size)), strut([0, 12, -35], [0, 22, -42], 0.4)], chalk));
    return parts;
  },
  // The displaced primary floats loose off the open rear end, tumbling slowly (shared/station-motion.ts LANDMARK_MOTION).
  movers({ M, toMesh, flat, part }) {
    const mirror = M.cylinder(0.6, 9.7, 9.7, 32, true).rotate([22, 35, 0]).translate(...LANDMARK_MOTION.telescopeMirror);
    return [{ id: "telescope:primary", parts: [part("dislodged-dark-primary-mirror", [toMesh(mirror)], { ...flat("slate", 0.1), recipe: "polished" })] }];
  },
} satisfies LandmarkDefinition;
