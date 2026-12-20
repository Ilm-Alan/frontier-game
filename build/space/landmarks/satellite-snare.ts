import type { MeshData, Part } from "../../core/mesh";
import type { Vec3 } from "../../core/types";
import type { LandmarkDefinition } from "./types";
import { wings, sphere as sphereShape, drum, drumCap, wingFrame, peeledCorner } from "../../../src/shared/landmarks/satellite-snare";

// Identity inventory: polished early sphere, four whip aerials, later cell wings, bent hinges, torn retaining cable.
export const landmark = {
  generate({ M, toMesh, chamferedBox, flat, strut, chalk, dark, brass, box, part, shipPart }) {
    const parts: Part[] = [], frame: MeshData[] = [], cells: MeshData[] = [], lines: MeshData[] = [];
    const sphere = sphereShape.center;
    parts.push(...shipPart("polished-first-generation-sphere", [[toMesh(M.sphere(sphereShape.radius, 40).translate(...sphere)), { swatch: "chrome" }]], [8, 42], [-5, 48]));
    parts.push(part("sphere-equator-seam", [toMesh(M.cylinder(0.8, 17.2, 17.2, 40, true).subtract(M.cylinder(2, 16.8, 16.8, 40, true)).rotate([28, -15, 0]).translate(...sphere))], dark));
    const aerials: MeshData[] = [], collars: MeshData[] = [];
    for (const [i, end] of [[0, [-98, 91, 70]], [1, [-88, 45, -48]], [2, [28, 72, 27]], [3, [-2, -49, 50]]] as const) {
      const base: Vec3 = [sphere[0] + (end[0] - sphere[0]) * 0.22, sphere[1] + (end[1] - sphere[1]) * 0.22, sphere[2] + (end[2] - sphere[2]) * 0.22];
      if (i === 1) aerials.push(strut(base, [-67, 19, 3], 0.65), strut([-67, 19, 3], [-54, 53, -28], 0.65), strut([-54, 53, -28], [...end], 0.5));
      else aerials.push(strut(base, [...end], 0.6));
      collars.push(toMesh(M.sphere(2.2, 12).translate(...base)));
      if (i === 3) aerials.push(strut([...end], [29, -58, 55], 0.4));
    }
    parts.push(part("four-long-whip-aerials", aerials, chalk), part("aerial-ceramic-feedthroughs", collars, brass));
    parts.push(part("later-satellite-service-drum", [toMesh(M.cylinder(drum.height, drum.radius, drum.radius, 20, true).rotate([90, 0, 0]).translate(...drum.center))], chalk));
    parts.push(part("drum-thermal-collar", [toMesh(M.cylinder(4, 13.3, 13.3, 20, true).rotate([90, 0, 0]).translate(...drum.center)), box(drumCap.center, drumCap.size)], dark));
    // Unequal canted wings pinch the old sphere at their broken central hinge.
    for (const { center, tilt, fold, side } of wings) {
      const place = (p: Vec3, size: Vec3) => toMesh(chamferedBox(size, Math.min(...size) * 0.12).translate(...p).rotate([tilt, 0, fold]).translate(...center));
      cells.push(place([0, 0, 0], [98, 1.8, 62]));
      for (const side of [-1, 1]) frame.push(place([0, 0, side * (wingFrame.depth - wingFrame.rail) / 2], [wingFrame.width, wingFrame.height, wingFrame.rail]));
      for (const side of [-1, 1]) frame.push(place([side * (wingFrame.width - wingFrame.rail) / 2, 0, 0], [wingFrame.rail, wingFrame.height, 62]));
      for (let x = -40; x <= 40; x += 10) lines.push(place([x, 1.1, 0], [0.65, 0.5, 61]), place([x, -1.1, 0], [0.65, 0.5, 61]));
      for (const z of [-15, 15]) lines.push(place([0, 1.1, z], [98, 0.5, 0.6]), place([0, -1.1, z], [98, 0.5, 0.6]));
      frame.push(strut([6, -7, 0], [side * 35, side * 7, -5], 2.3));
    }
    parts.push(part("later-wide-solar-wings", cells, { ...flat("slate", 0.17), recipe: "dark-glass" }), ...shipPart("polished-bent-wing-frames", frame.map(mesh => [mesh, { swatch: "chrome" }] as const), [-60, 90], [-45, 45]), part("silver-cell-divisions", lines, { ...flat("slate", 0.5), recipe: "metal" }));
    parts.push(part("twisted-hinge-and-retaining-cable", [strut([-31, -10, -20], [-37, 24, 19], 0.8), strut([-37, 24, 19], [-9, 26, 21], 0.8), strut([-9, 26, 21], [21, 11, -11], 0.8), box([-34, -9, -19], [10, 7, 6])], brass));
    parts.push(part("peeled-wing-corner", [toMesh(chamferedBox(peeledCorner.size, 0.3).rotate(peeledCorner.degrees).translate(...peeledCorner.center)), strut([-80, 48, 24], [-105, 72, 40], 0.85)], chalk));
    return parts;
  },
} satisfies LandmarkDefinition;
