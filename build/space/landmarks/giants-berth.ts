import type { MeshData, Part } from "../../core/mesh";
import { glow } from "../../core/paint";
import type { LandmarkDefinition } from "./types";
import { saddleShape, padAngles, pad, pedestal, spareSphere, spareCylinder, lampBezels } from "../../../src/shared/landmarks/giants-berth";

// A sphere-sized padded saddle stays conspicuously empty; unplugged hoses hang forward, spare craft wait behind it.
export const landmark = {
  generate({ M, toMesh, chamferedBox, strut, chalk, dark, brass, box, part, shipPart }) {
    const parts: Part[] = [], saddle: MeshData[] = [], pads: MeshData[] = [], pistons: MeshData[] = [], hoses: MeshData[] = [], fittings: MeshData[] = [];
    const openTop = M.cube([90, 60, 50], true).translate(0, 30, 0);
    saddle.push(toMesh(M.cylinder(saddleShape.height, saddleShape.bottom, saddleShape.top, 48, true).subtract(M.cylinder(28, saddleShape.bottom - saddleShape.thickness, saddleShape.top - saddleShape.thickness, 48, true)).subtract(openTop)));
    for (const a of padAngles) {
      pads.push(toMesh(chamferedBox(pad.size, 1.8).translate(0, -pad.radius, 0).rotate([0, 0, a - 270])));
    }
    parts.push(part("rounded-open-pressure-sphere-saddle", saddle, chalk), ...shipPart("thick-rubber-saddle-pads", pads.map(mesh => [mesh, { swatch: "rubber" }] as const)));
    parts.push(part("cradle-stepped-pedestal", pedestal.map(({ center, size }) => box(center, size)), dark));
    for (const side of [-1, 1]) {
      pistons.push(strut([side * 8, -39, 7], [side * 29, -8, 7], 1.7), toMesh(M.cylinder(9, 4, 4, 20, true).rotate([90, 0, 0]).translate(side * 29, -8, 0)));
      fittings.push(toMesh(M.cylinder(2, 33.8, 33.8, 48, true).subtract(M.cylinder(4, 32.2, 32.2, 48, true)).subtract(openTop.translate(0, -0.6, 0)).translate(0, 0, side * 12.5)));
      const points: [number, number, number][] = [[side * 26, -9, 13], [side * 31, -21, 20], [side * 28, -39, 32], [side * 20, -49, 40], [side * 9, -48, 43], [side * 3, -38, 44]];
      for (let i = 1; i < points.length; i++) hoses.push(strut(points[i - 1]!, points[i]!, 1.15));
      fittings.push(toMesh(M.cylinder(5, 2.8, 2.8, 20, true).rotate([70, 0, 0]).translate(side * 3, -37, 44)));
    }
    parts.push(...shipPart("cradle-chrome-rims-and-piston-heads", [...fittings, ...pistons].map(mesh => [mesh, { swatch: "chrome" }] as const), [-50, 10], [-15, 45]), part("loose-disconnected-service-hoses", hoses, dark));
    parts.push(part("rear-spare-satellite-rack", [strut([-72, -43, -64], [68, -43, -64], 2), strut([-52, -43, -64], [-52, -28, -64], 2), strut([48, -43, -70], [48, -28, -70], 2), strut([0, -40, -5], [0, -43, -64], 2.2)], dark));
    parts.push(...shipPart("rear-spare-sphere", [[toMesh(M.sphere(spareSphere.radius, 32).translate(...spareSphere.center)), { swatch: "chrome" }]], [-36, -10], [-80, -45]));
    const antennas: MeshData[] = [];
    for (const x of [-1, 1]) for (const z of [-1, 1]) antennas.push(strut([-52 + x * 8, -17, -63 + z * 8], [-52 + x * 22, 0, -63 + z * 22], 0.45));
    parts.push(part("rear-spare-sphere-aerials", antennas, chalk));
    parts.push(part("rear-spare-cylindrical-satellite", [toMesh(M.cylinder(spareCylinder.height, spareCylinder.bottom, spareCylinder.top, 24, true).rotate(spareCylinder.degrees).translate(...spareCylinder.center))], chalk));
    parts.push(part("rear-folded-solar-paddles", [box([36, -25, -70], [3, 23, 33]), box([60, -25, -70], [3, 23, 33])], dark));
    parts.push(...shipPart("rear-panel-edge-rails", [[box([34, -25, -70], [2, 25, 35]), { swatch: "chrome" }], [box([62, -25, -70], [2, 25, 35]), { swatch: "chrome" }]]));
    parts.push(part("cradle-lamp-bezels", lampBezels.map(({ center, size }) => box(center, size)), dark));
    parts.push(part("warm-running-cradle-lamps", [box([-30, 3, 11], [5, 2, 1]), box([30, 3, 11], [5, 2, 1])], glow("landmarkRunning")));
    return parts;
  },
} satisfies LandmarkDefinition;
