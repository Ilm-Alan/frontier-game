import type { MeshData, Part } from "../../core/mesh";
import { glow } from "../../core/paint";
import { LANDMARK_MOTION } from "../../../src/shared/station-motion";
import type { LandmarkDefinition } from "./types";
import type { Manifold } from "manifold-3d";
import { ringShape, ringInterior, ribAngles, rib, slips, launch, saddleSize, cacheLip, cacheRim } from "../../../src/shared/landmarks/lifeboat-ring";
export const landmark = {
  generate({ M, toMesh, chamferedBox, chalk, dark, brass, red, box, part, strut, shipPart }) {
    const parts: Part[] = [], ribs: MeshData[] = [], windows: MeshData[] = [], bezels: MeshData[] = [], trim: MeshData[] = [];
    const bite: Manifold[] = [M.cube([260, 260, 50], true).translate(130, -130, 0)];
    // Unequal bites across both broken walls replace the clean quadrant cut with a pressure fracture.
    for (let i = 0; i < 5; i++) {
      bite.push(M.cube([7, 8 + i % 3 * 5, 40], true).rotate([0, 0, i % 2 ? 17 : -23]).translate(92 + i * 5.4, 1, 0));
      bite.push(M.cube([9 + i % 3 * 4, 7, 40], true).rotate([0, 0, i % 2 ? -14 : 22]).translate(-1, -92 - i * 5.4, 0));
    }
    const fractureCut = M.union(bite);
    const outer = M.cylinder(ringShape.height, ringShape.bottom, ringShape.top, 96, true).subtract(M.cylinder(30, ringShape.bottom - ringShape.thickness, ringShape.top - ringShape.thickness, 96, true));
    const inner = M.cylinder(ringInterior.height, ringInterior.outer, ringInterior.outer, 96, true).subtract(M.cylinder(30, ringInterior.inner, ringInterior.inner, 96, true));
    parts.push(part("jagged-shattered-habitat-pressure-shell", [toMesh(outer.subtract(inner).subtract(fractureCut))], chalk));
    for (const a of ribAngles) {
      ribs.push(toMesh(M.cylinder(rib.height, rib.outer, rib.outer, 96, true).subtract(M.cylinder(31, rib.inner, rib.inner, 96, true)).intersect(M.cube([150, rib.width, 40], true).translate(105, 0, 0)).rotate([0, 0, a])));
      for (const d of [-7, 7]) {
        windows.push(toMesh(M.cylinder(0.8, 3.6, 3.6, 24, true).translate(104, d, 13.7).rotate([0, 0, a])));
        bezels.push(toMesh(M.cylinder(1.2, 4.4, 4.4, 24, true).subtract(M.cylinder(3, 3.6, 3.6, 24, true)).translate(104, d, 13.7).rotate([0, 0, a])));
      }
      trim.push(toMesh(chamferedBox([5, 20, 1], 0.3).translate(117, 0, 10).rotate([0, 0, a])));
    }
    parts.push(part("exposed-hab-floor-ribs", ribs, dark), ...shipPart("abandoned-hab-porthole-glazing", windows.map(mesh => [mesh, { swatch: "canopy" }] as const), [-120, 120], [-15, 15]), ...shipPart("hab-porthole-chrome-bezels", bezels.map(mesh => [mesh, { swatch: "chrome" }] as const), [-120, 120], [-15, 15]), part("hab-exterior-enamel-bands", trim, red));
    const boats: MeshData[] = [], fins: MeshData[] = [], canopies: MeshData[] = [], boatTrim: MeshData[] = [], rails: MeshData[] = [], saddles: MeshData[] = [];
    // Occupied and empty slips use exactly the same rails. The open pair are adjacent to the launches, not hidden inside the ring.
    for (const { i, x, y } of slips) {
      for (const side of [-1, 1]) {
        rails.push(strut([x + side * 12, y - 11, -8], [x + side * 12, y - 11, 45], 1.5));
        saddles.push(box([x + side * 12, y - 8, 8], saddleSize), box([x + side * 12, y - 8, 31], saddleSize));
      }
      rails.push(strut([x - 12, y - 11, -8], [x + 12, y - 11, -8], 1.5));
      if (Math.abs(i) === 2) continue;
      boats.push(toMesh(M.sphere(1, 40).scale(launch.hull).translate(x, y, 22), 180));
      canopies.push(toMesh(M.sphere(1, 32).scale(launch.canopy).translate(x, y + 6, 29), 180));
      fins.push(toMesh(chamferedBox(launch.fin, 0.7).rotate([0, -18, 0]).translate(x - 12, y - 1, 10)), toMesh(chamferedBox(launch.fin, 0.7).rotate([0, 18, 0]).translate(x + 12, y - 1, 10)), box([x, y - 7, 23], launch.keel));
      boatTrim.push(toMesh(M.cylinder(1, 3.7, 3.7, 24, true).subtract(M.cylinder(3, 2.8, 2.8, 24, true)).translate(x, y + 1, 46)), strut([x - 8, y + 6, 19], [x + 8, y + 6, 19], 0.6));
    }
    parts.push(part("terracotta-streamlined-rescue-launches", boats, red), part("rescue-launch-cream-fins-and-keels", fins, chalk), ...shipPart("wide-rescue-launch-bubble-cockpits", canopies.map(mesh => [mesh, { swatch: "canopy" }] as const), [-63, -43], [8, 45]), ...shipPart("rescue-launch-chrome-hatches", boatTrim.map(mesh => [mesh, { swatch: "chrome" }] as const)), part("five-identical-open-slip-rails", rails, dark), part("cream-launch-saddle-pads", saddles, chalk));
    // The cache stands on a shallow exposed lip in front of the launches, never down a dark box.
    parts.push(part("exposed-capacitor-cache-lip", [box(cacheLip.center, cacheLip.size), strut([-8, -90, 31], [-8, -77, 13], 1.5), strut([8, -90, 31], [8, -77, 13], 1.5)], dark));
    parts.push(part("ochre-cache-lip-rim", cacheRim.map(({ center, size }) => box(center, size)), brass));
    parts.push(part("cache-lip-warm-approach-lamp", [box([0, -87, 52.2], [7, 1.5, 1])], glow("landmarkRunning")));
    const peeled: MeshData[] = [];
    for (let i = 0; i < 6; i++) peeled.push(toMesh(chamferedBox([4 + i % 2, 12 + i % 3 * 4, 1.5], 0.4).rotate([20 + i * 5, -i * 9, 15 - i * 7]).translate(94 + i * 4, -4 - i % 3 * 3, 13 + i % 2 * 4)));
    parts.push(part("peeled-pressure-wall-at-fracture", peeled, chalk));
    return parts;
  },
  // The pressure shell's fragments drifted off the fracture, each tumbling (shared/station-motion.ts LANDMARK_MOTION).
  movers({ toMesh, chamferedBox, chalk, part }) {
    return LANDMARK_MOTION.ringFragments.map((at, i) => ({ id: `ring:fragment-${i}`,
      parts: [part("drifting-chalk-pressure-shell-fragment", [toMesh(chamferedBox([5 + i % 3 * 2, 1.8, 4 + i % 2 * 3], 0.4).rotate([i * 19, i * 31, i * 43]).translate(...at))], chalk)] }));
  },
} satisfies LandmarkDefinition;
