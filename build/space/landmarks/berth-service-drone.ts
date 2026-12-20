import type { MeshData } from "../../core/mesh";
import { glow } from "../../core/paint";
import type { LandmarkDefinition } from "./types";

/** Scenery only: the shared rare is a separate combat entity, never one of these quiet caretakers. */
export const landmark = {
  generate({ M, toMesh, strut, chalk, dark, brass, box, part }) {
    const arms: MeshData[] = [];
    for (const side of [-1, 1]) arms.push(strut([side * 2.5, -1, 1], [side * 5, -3, 3], 0.5), strut([side * 5, -3, 3], [side * 4, -3, 6], 0.45), box([side * 4, -3, 6], [1.5, 1, 2]));
    const parts = [
      part("little-enamel-service-drum", [toMesh(M.union([M.cylinder(5, 3.5, 3.5, 20, true), M.sphere(3.5, 20).scale([1, 1, 0.65]).translate(0, 0, 2.5)]))], chalk),
      part("caretaker-mid-band-and-thrusters", [toMesh(M.cylinder(1, 3.7, 3.7, 20, true)), box([-4, 0, -1], [2, 3, 5]), box([4, 0, -1], [2, 3, 5])], dark),
      part("caretaker-tool-claws", arms, brass),
      part("warm-caretaker-running-eye", [toMesh(M.cylinder(0.8, 1.3, 1.3, 20, true).translate(0, 0, 4.5)), box([-4.2, 1.8, 1.5], [1, 1, 1]), box([4.2, 1.8, 1.5], [1, 1, 1])], glow("landmarkRunning")),
    ];
    for (const piece of parts) for (let i = 0; i < piece.mesh.positions.length; i++) piece.mesh.positions[i] = piece.mesh.positions[i]! * 2;
    return parts;
  },
} satisfies LandmarkDefinition;
