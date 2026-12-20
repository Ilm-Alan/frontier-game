import type { MeshData, Part } from "../../core/mesh";
import type { LandmarkDefinition } from "./types";
import { crew, stage, nozzle, throat, strake, seats, hatch } from "../../../src/shared/landmarks/split-booster";

export const landmark = {
  generate({ M, toMesh, chamferedBox, flat, strut, chalk, dark, brass, red, box, part }) {
  const booster: Part[] = [];
  // A lower crew shell remains around the empty couches. The severed stage hangs beyond its broken interstage.
  const crewShell = M.cylinder(crew.height, crew.bottom, crew.top, 24, true).subtract(M.cylinder(crew.height + 2, crew.bottom - 1.2, crew.top - 1.2, 24, true))
    .intersect(M.cube([30, 18, 50], true).translate(0, -7, 0)).translate(...crew.center);
  booster.push(part("open-crew-section", [toMesh(crewShell)], chalk));
  const liner = M.cylinder(36, 10.75, 8.75, 24, true).subtract(M.cylinder(38, 10.35, 8.35, 24, true))
    .intersect(M.cube([30, 17, 48], true).translate(0, -7, 0)).translate(0, 0, -30);
  booster.push(part("crew-shell-dark-liner", [toMesh(liner)], dark));
  const stageShell = M.cylinder(stage.height, stage.bottom, stage.top, 24, true).subtract(M.cylinder(stage.height + 2, stage.bottom - 1.4, stage.top - 1.4, 24, true)).rotate(stage.turn).translate(...stage.center);
  booster.push(part("severed-long-stage", [toMesh(stageShell)], chalk));
  const bands: MeshData[] = [], seams: MeshData[] = [], strakes: MeshData[] = [], teeth: MeshData[] = [];
  for (const z of [-18, -14, 14, 18]) {
    const r = 11 + z / 24;
    bands.push(toMesh(M.cylinder(1.4, r + 0.45, r + 0.45, 24, true).subtract(M.cylinder(3, r - 0.2, r - 0.2, 24, true)).translate(0, 0, z).rotate([0, 12, -8]).translate(15, -8, 35)));
  }
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, x = Math.cos(a), y = Math.sin(a);
    seams.push(strut([15 + x * 11, -8 + y * 11, 20], [19 + x * 10, -8 + y * 10, 50], 0.18));
    teeth.push(toMesh(chamferedBox([2, 1.2, 5 + i % 3], 0.2).rotate([0, i * 7, i * 45]).translate(x * 11, y * 11, -9 - i % 3)));
  }
  for (let i = 0; i < 3; i++) strakes.push(toMesh(chamferedBox(strake.size, 0.35).translate(...strake.center).rotate([0, 0, i * 120]).translate(...strake.frame)));
  booster.push(part("interstage-and-dark-bands", bands, dark), part("longitudinal-panel-seams", seams, dark), part("tail-strakes", strakes, red), part("jagged-severed-edges", teeth, chalk));
  const nozzleShell = M.cylinder(nozzle.height, nozzle.bottom, nozzle.top, 20, true).subtract(M.cylinder(nozzle.height + 2, nozzle.bottom - 1.2, nozzle.top - 1.2, 20, true)).translate(...nozzle.center);
  booster.push(part("empty-nozzle-bell", [toMesh(nozzleShell)], dark));
  booster.push(part("engine-throat-collar", [toMesh(M.cylinder(throat.height, throat.bottom, throat.top, 24, true).subtract(M.cylinder(5, 4.7, 4.7, 24, true)).translate(...throat.center))], brass));
  for (const { side, degrees, blocks } of seats) {
    const seat = M.union(blocks.map(({ center, size }, i) => chamferedBox(size, [0.6, 0.5, 0.4][i]!).translate(...center))).rotate(degrees);
    booster.push(part(`intact-empty-seat-${side}`, [toMesh(seat)], red));
    const straps: MeshData[] = [];
    // The straps hang apart at their released ends: meeting, the two seats' would share a plane where they cross.
    for (const s of [-1, 1]) straps.push(strut([side * 5 + s * 2.3, 12, -15], [side * 5 + s * 4, 4, -11], 0.32), strut([side * 5 + s * 4, 4, -11], [side * 5 + s * 4.6, -1, -9], 0.32));
    booster.push(part(`released-harness-${side}`, straps, brass));
    booster.push(part(`seat-mounting-rail-${side}`, [strut([side * 5, -3, -24], [side * 5, -3, -8], 0.7)], dark));
  }
  booster.push(part("blown-open-escape-hatch", [toMesh(chamferedBox(hatch.size, 0.5).rotate(hatch.degrees).translate(...hatch.center)), strut([-12, 0, -24], [-18, 13, -25], 0.4)], chalk));
    return booster;
  },
} satisfies LandmarkDefinition;
