import type { MeshData, Part } from "../../core/mesh";
import { glow } from "../../core/paint";
import type { LandmarkDefinition } from "./types";
import { brokenVane, lensCenter, lensSize, machinery, mastSections, ochreBands, supports, vanes } from "../../../src/shared/landmarks/outer-marker";

export const landmark = {
  generate({ toMesh, chamferedBox, box, strut, chalk, dark, brass, flat, part }) {
    const parts: Part[] = [];
    parts.push(part("rangefinder-ivory-instrument-mast", mastSections.map(({ center, size }) => box(center, size)), chalk));
    parts.push(part("rangefinder-machinery-and-lantern-hoods", machinery.map(({ center, size }) => box(center, size)), dark));
    parts.push(part("rangefinder-ochre-identification-bands", ochreBands.map(({ center, size }) => box(center, size)), brass));
    parts.push(part("rangefinder-open-triangulated-mounts", supports.map(([a, b, radius]) => strut(a, b, radius)), { ...flat("slate", 0.44), recipe: "metal" }));

    const backs: MeshData[] = [], reflectors: MeshData[] = [], tips: MeshData[] = [];
    for (const { center, size, degrees } of vanes) {
      // Raised enamel beds sit in real dark frames; both staggered wings retain their open mast-side gaps.
      backs.push(toMesh(chamferedBox([size[0], size[1], 2], 0.25)
        .translate(0, 0, -0.3).rotate(degrees).translate(...center)));
      reflectors.push(toMesh(chamferedBox([size[0] - 2, size[1] - 2, 0.6], 0.15)
        .translate(0, 0, 1).rotate(degrees).translate(...center)));
      tips.push(toMesh(chamferedBox([3, size[1] - 4, 0.15], 0.04)
        .translate(size[0] / 2 - 3.5, 0, 1.35).rotate(degrees).translate(...center)));
    }
    parts.push(part("rangefinder-directional-reflector-frames", backs, dark));
    parts.push(part("rangefinder-broad-enamel-reflectors", reflectors, flat("chalk", 0.83)));
    parts.push(part("rangefinder-outboard-ochre-indexes", tips, brass));

    const brokenFrames: MeshData[] = [], oldEnamel: MeshData[] = [], replacement: MeshData[] = [];
    for (const [index, { center, size }] of brokenVane.entries()) {
      brokenFrames.push(box([center[0], center[1], center[2] - 0.3], [size[0], size[1], size[2] - 0.6]));
      // The jagged end is exposed backing, not black paint pretending to be a hole.
      const face = box([center[0] + 1, center[1], center[2] + 1.2], [size[0] - 3, size[1] - 0.8, 0.6]);
      (index === 1 ? replacement : oldEnamel).push(face);
    }
    parts.push(part("rangefinder-sheared-counter-vane", brokenFrames, dark));
    parts.push(part("rangefinder-surviving-counter-vane-enamel", oldEnamel, flat("chalk", 0.59)));
    parts.push(part("rangefinder-single-renewed-counter-vane-course", replacement, chalk));

    // One large replacement access cover and its latch plate read as maintenance, not surface noise.
    parts.push(part("rangefinder-replaced-access-cover", [box([0, -34, 7.1], [12, 16, 0.6])], flat("chalk", 0.79)));
    parts.push(part("rangefinder-dark-access-latch", [box([0, -31, 7.45], [7, 3, 0.25])], dark));
    parts.push(part("rangefinder-maintained-primary-lens", [box(lensCenter, lensSize)], glow("rangefinderLens")));
    return parts;
  },
} satisfies LandmarkDefinition;
