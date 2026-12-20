import type { Manifold } from "manifold-3d";
import type { MeshData, Part } from "../../core/mesh";
import type { Vec3 } from "../../core/types";
import { LANDMARK_MOTION } from "../../../src/shared/station-motion";
import type { LandmarkDefinition } from "./types";
import { bores, strongback, keelPlates, bulkheadSize, boreRadius, collarRadius } from "../../../src/shared/landmarks/engine-sockets";

// Kestrel's stripped stern (Gantry): a bulkhead whose six engine bores stand genuinely open, each
// still ringed by its bolted mounting collar with the studs that held a nozzle and its released quarter-turn locks;
// stiffener ribs across its back, the strongback gusseted at its corners, the stripped keel running forward.
export const landmark = {
  generate({ M, toMesh, box, strut, chalk, dark, brass, red, flat, part }) {
    const parts: Part[] = [], studs: MeshData[] = [], collars: MeshData[] = [], bolts: MeshData[] = [];
    // A thin stripped stern bulkhead: true open bores, with no fitted nozzles, only their bolted collars.
    const bulkhead = M.cube(bulkheadSize, true);
    let pierced = bulkhead;
    for (const { x, y } of bores) {
      pierced = pierced.subtract(M.cylinder(8, boreRadius, boreRadius, 32, true).translate(x, y, 0));
      collars.push(toMesh(M.cylinder(0.6, collarRadius, collarRadius, 32, true).subtract(M.cylinder(1, 4.3, 4.3, 32, true)).translate(x, y, 1.05)));
      for (let k = 0; k < 12; k++) {
        const a = (k + 0.5) * Math.PI / 6;
        bolts.push(box([x + Math.cos(a) * 5.05, y + Math.sin(a) * 5.05, 1.6], [0.45, 0.45, 0.5]));
      }
      for (let k = 0; k < 4; k++) {
        const a = k * Math.PI / 2;
        studs.push(box([x + Math.cos(a) * 4.6, y + Math.sin(a) * 4.6, 1.8], [0.9, 0.9, 1.0]));
      }
    }
    parts.push(part("stripped-bulkhead-six-open-bores", [toMesh(pierced)], chalk), part("released-quarter-turn-locks", studs, dark),
      part("bolted-mounting-collars", collars, { ...flat("slate", 0.55), recipe: "metal" }), part("collar-studs", bolts, { ...flat("slate", 0.78), recipe: "metal" }));
    // Stiffeners across the bulkhead's back between the bores.
    const stiffeners: MeshData[] = [];
    for (const x of [-16.5, -5.5, 5.5, 16.5]) stiffeners.push(box([x, 0, -1.5], [0.8, 29, 1.4]));
    stiffeners.push(box([0, 0, -1.5], [37, 1.0, 1.4]));
    for (const y of [-14.2, 14.2]) stiffeners.push(box([0, y, -1.5], [37, 0.8, 1.4]));
    parts.push(part("bulkhead-back-stiffeners", stiffeners, flat("slate", 0.4)));
    const frame: MeshData[] = strongback.map(({ from, to, radius }) => strut(from, to, radius)), ribs: MeshData[] = [], gussets: MeshData[] = [];
    for (const side of [-1, 1]) {
      for (let k = 0; k < 4; k++) ribs.push(strut([side * (20 - k * 1.3), -15, -k * 27], [side * (18 - k * 1.3), 15 - k * 1.5, -(k + 1) * 27], 0.65));
      // Corner gussets where the posts meet the rails, in the strongback's plane.
      for (const sy of [-1, 1]) {
        const c: Vec3 = [side * 21, sy * 18, 5], pts: Vec3[] = [];
        for (const dz of [-0.35, 0.35]) pts.push([c[0], c[1], c[2] + dz], [c[0] - side * 5, c[1], c[2] + dz], [c[0], c[1] - sy * 5, c[2] + dz]);
        gussets.push(toMesh(M.hull(pts)));
        gussets.push(box([c[0] - side * 1.6, c[1] - sy * 1.6, 5.5], [0.5, 0.5, 0.5]), box([c[0] - side * 3.0, c[1] - sy * 0.9, 5.5], [0.5, 0.5, 0.5]), box([c[0] - side * 0.9, c[1] - sy * 3.0, 5.5], [0.5, 0.5, 0.5]));
      }
    }
    parts.push(part("absent-hull-engine-strongback", frame, dark), part("exposed-diagonal-keel-ribs", ribs, dark), part("strongback-corner-gussets", gussets, flat("slate", 0.45)));
    parts.push(part("torn-enamel-keel-plates", keelPlates.map(({ center, size }) => box(center, size)), chalk));
    parts.push(part("unplugged-feed-lines", [-1, 1].map(side => strut([side * 16, -12, -24], [side * 11, -23, -13], 0.3)), dark));
    return parts;
  },
  // The remaining fittings stage the Moonward exit (+z): brass rings matching the empty bores, each tumbling loose
  // (shared/station-motion.ts LANDMARK_MOTION).
  movers({ M, toMesh, brass, dark, part }) {
    return LANDMARK_MOTION.sternFittings.map((at, k) => {
      const place = (m: Manifold) => toMesh(m.rotate([k * 9, k * 13, 0]).translate(...at));
      const studs = Array.from({ length: 10 }, (_, b) => place(M.cube([0.35, 0.35, 0.4], true).translate(Math.cos(b * Math.PI / 5) * 3.5, Math.sin(b * Math.PI / 5) * 3.5, -0.7)));
      return { id: `stern:fitting-${k}`, parts: [
        part("matching-fitting-leading-moonward", [place(M.cylinder(2.2, 3.1, 3.1, 32, true).subtract(M.cylinder(4, 2.2, 2.2, 32, true))),
          place(M.cylinder(0.5, 3.9, 3.9, 32, true).subtract(M.cylinder(1, 3.0, 3.0, 32, true)).translate(0, 0, -1.1))], brass),
        part("fitting-studs", studs, dark),
      ] };
    });
  },
} satisfies LandmarkDefinition;
