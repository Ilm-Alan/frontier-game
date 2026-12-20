import type { MeshData, Part } from "../../core/mesh";
import type { Vec3 } from "../../core/types";
import { LOADER_PARK } from "../../../src/shared/station-motion";
import type { LandmarkDefinition } from "./types";
import { bankOffset } from "../../../src/shared/landmarks/spoil-stacks";

// Gantry's interrupted spoil banks (Gantry): warm iron in ordered banks, each held down on its
// pallet skids by restraint hoops (arched I-section bands bolted to the skids through gusseted foot plates) with a
// tension strap over the top between each pair, tightened by a turnbuckle; fines collect beneath; the exhausted loader
// parked beyond the last stack.
export const landmark = {
  generate({ M, toMesh, box, strut, flat, chalk, dark, brass, red, part, shipPart, compose, transform }) {
    const parts: Part[] = [], iron: MeshData[] = [], hoops: MeshData[] = [], flanges: MeshData[] = [], rails: MeshData[] = [], plates: MeshData[] = [], bolts: MeshData[] = [], straps: MeshData[] = [], buckles: MeshData[] = [];
    /** A point on a hoop's arch over a bank at `x`, from its west foot (t 0) over the top (0.5) to its east foot (1). */
    const arch = (x: number, z: number, t: number, grow = 0): Vec3 => [x - (20 + grow) * Math.cos(Math.PI * t), -29 + (43 + grow) * Math.sin(Math.PI * t), z];
    // Three ordered banks, with a wide open working mouth facing Works (+z).
    for (const side of [-1, 1]) for (let bay = 0; bay < 3; bay++) {
      const x = side * bankOffset, z = -42 + bay * 42;
      for (let layer = 0; layer < 3; layer++) for (let k = 0; k < 3 - layer; k++) {
        const y = -20 + layer * 14, zz = z + (k - (2 - layer) / 2) * 13;
        iron.push(toMesh(M.sphere(1, 8).scale([17 - layer * 2, 9, 9]).rotate([0, bay * 11 + layer * 9, k * 7]).translate(x, y, zz)));
      }
      for (const zz of [z - 18, z + 18]) {
        // The skid: an I-section of flanges on a web.
        for (const y of [-31.4, -28.6]) rails.push(box([x, y, zz], [46, 0.6, 2.6]));
        rails.push(box([x, -30, zz], [46, 2.4, 0.6]));
        // The hoop: an arched web between two flanges, segment by segment. The flanges lie against the web's sides, not
        // in it: overlapping, a segment's end would lie in one plane with its flange's and z-fight at every joint.
        for (let s = 0; s < 14; s++) {
          const a = arch(x, zz, s / 14), b = arch(x, zz, (s + 1) / 14);
          hoops.push(strut(a, b, 0.75));
          for (const dz of [-1.1, 1.1]) flanges.push(strut([a[0], a[1], zz + dz], [b[0], b[1], zz + dz], 0.35));
        }
        // Foot plates gusseted to the skid, bolted.
        for (const end of [-1, 1]) {
          const fx = x + end * 20;
          plates.push(box([fx, -28.1, zz], [4.4, 0.6, 3.6]));
          for (const dz of [-1.5, 1.5]) plates.push(toMesh(M.hull([[fx, -27.8, zz + dz - 0.15], [fx, -27.8, zz + dz + 0.15], [fx - end * 2.2, -27.8, zz + dz - 0.15], [fx - end * 2.2, -27.8, zz + dz + 0.15], [fx - end * 0.2, -24.5, zz + dz - 0.15], [fx - end * 0.2, -24.5, zz + dz + 0.15]])));
          for (const bx of [-1.6, 1.6]) for (const bz of [-1.3, 1.3]) bolts.push(box([fx + bx, -27.6, zz + bz], [0.5, 0.5, 0.5]));
        }
      }
      // The tension straps over each pair's load, hung from the hoops on drop links, a turnbuckle in each run.
      for (const t of [0.3, 0.5, 0.7]) {
        const a = arch(x, z - 18, t, 4.5), b = arch(x, z + 18, t, 4.5);
        straps.push(strut(arch(x, z - 18, t, 0.9), a, 0.22), strut(arch(x, z + 18, t, 0.9), b, 0.22));
        straps.push(strut(a, [a[0], a[1], z - 3], 0.28), strut([b[0], b[1], z + 3], b, 0.28));
        buckles.push(box([a[0], a[1], z], [1.2, 1.2, 6]), strut([a[0], a[1] + 0.8, z - 2.6], [a[0], a[1] + 0.8, z + 2.6], 0.12), strut([a[0], a[1] - 0.8, z - 2.6], [a[0], a[1] - 0.8, z + 2.6], 0.12));
      }
    }
    for (let k = 0; k < 4; k++) iron.push(toMesh(M.sphere(1, 8).scale([12, 12 + k % 2 * 3, 14]).rotate([15, k * 28, 10]).translate(-27 + k * 18, -12, -55)));
    parts.push(...shipPart("banked-rust-iron-light-tops", iron.map(mesh => [mesh, { swatch: "soil", value: [0.42, 0.86] }] as const), [-31, 20], [-75, 90]),
      part("restraint-hoop-webs", hoops, { ...flat("slate", 0.64), recipe: "metal" }), part("restraint-hoop-flanges", flanges, flat("slate", 0.42)),
      part("stack-pallet-skids", rails, dark), part("gusseted-foot-plates", plates, flat("slate", 0.5)), part("foot-plate-bolts", bolts, { ...flat("slate", 0.75), recipe: "metal" }),
      part("tension-straps", straps, brass), part("strap-turnbuckles", buckles, { ...flat("slate", 0.72), recipe: "metal" }));
    const fines: MeshData[] = [];
    for (let i = 0; i < 72; i++) {
      const bay = i % 6, side = bay < 3 ? -1 : 1, k = Math.floor(i / 6), a = k * 2.399963;
      fines.push(box([side * bankOffset + Math.sin(a) * (5 + k * 0.7), -35 - k % 4 * 1.2, -42 + bay % 3 * 42 + Math.cos(a) * (5 + k * 0.8)], [1.5 + k % 3, 0.8, 2]));
    }
    parts.push(part("iron-fines-below-the-stacks", fines, red));
    // Small articulated industrial loader, parked with its bucket and arm drooping.
    parts.push(part("loader-rounded-cab", [toMesh(M.cylinder(13, 5, 5, 16, true).rotate([0, 90, 0]).translate(14, -24, 37)), box([14, -30, 37], [18, 4, 18])], chalk));
    parts.push(part("loader-dark-empty-cockpit", [toMesh(M.sphere(4, 16).scale([1, 0.7, 0.8]).translate(14, -20, 40))], { ...flat("slate", 0.1), recipe: "dark-glass" }));
    const arms: MeshData[] = [], rams: MeshData[] = [], nozzles: MeshData[] = [];
    for (const side of [-1, 1]) {
      arms.push(strut([14 + side * 7, -27, 40], [14 + side * 11, -23, 51], 1.4), strut([14 + side * 11, -23, 51], [14 + side * 9, -36, 61], 1.1));
      rams.push(strut([14 + side * 7, -29, 43], [14 + side * 10, -25, 54], 0.55));
      for (const z of [31, 43]) nozzles.push(toMesh(M.cylinder(5, 3.2, 2, 12, true).subtract(M.cylinder(7, 2.5, 1.3, 12, true)).rotate([0, 90, 0]).translate(14 + side * 12, -29, z)));
    }
    const bucket = M.cube([21, 10, 10], true).subtract(M.cube([18, 10, 9], true).translate(0, 2, 2)).rotate([23, 0, 0]).translate(14, -38, 63);
    parts.push(part("loader-slumped-lifting-arms", arms, dark), part("loader-hydraulic-rams", rams, { ...flat("slate", 0.68), recipe: "polished" }), part("loader-cold-manoeuvring-bells", nozzles, dark), part("loader-empty-open-bucket", [toMesh(bucket)], brass));
    parts.push(part("loader-cab-ribs-and-antenna", [strut([14, -19, 31], [14, -19, 43], 0.3), strut([11, -20, 34], [11, -12, 31], 0.25)], dark));
    // Park beyond the last stack, with the canopy aimed at the incoming mining approach, not buried behind its bucket.
    for (const piece of parts) if (piece.name.startsWith("loader-"))
      piece.mesh = transform(transform(piece.mesh, compose(LOADER_PARK.from.map(v => -v) as Vec3)), compose(LOADER_PARK.to, LOADER_PARK.turn));
    return parts;
  },
} satisfies LandmarkDefinition;
