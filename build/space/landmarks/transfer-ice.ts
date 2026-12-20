import { TRANSFER_ICE_SLIVERS } from "../../../content/outer-transfer";
import { axisAngle, multiply } from "../../../src/shared/flight";
import type { MeshData } from "../../core/mesh";
import { rng } from "../../core/random";
import type { Vec3 } from "../../core/types";
import type { LandmarkDefinition } from "./types";

/** Opaque fractured ice: snow-white frost over blue exposed faces, never luminous panels or glass fog. */
export const landmark = {
  generate({ M, toMesh, part, compose, transform }) {
    const frost: MeshData[] = [], fractures: MeshData[] = [], blue: MeshData[] = [];
    for (const [i, sliver] of TRANSFER_ICE_SLIVERS.entries()) {
      const random = rng(`transfer-ice:${i}`);
      const [w, h, d] = sliver.size;
      const points: Vec3[] = [];
      // Off-centre, unequal ends and a broken waist make wedges and splinters, not cut blocks or regular crystals.
      for (let ring = 0; ring < 3; ring++) {
        const count = ring === 1 ? 7 : 5, phase = random() * Math.PI;
        const reach = ring === 1 ? 1 : 0.35 + random() * 0.4;
        const cx = (random() - 0.5) * 0.25, cy = (random() - 0.5) * 0.25;
        for (let k = 0; k < count; k++) {
          const angle = phase + k * Math.PI * 2 / count;
          const r = reach * (0.65 + random() * 0.35);
          points.push([
            (cx + Math.cos(angle) * r) * w * 0.5,
            (cy + Math.sin(angle) * r) * h * 0.5,
            (ring - 1 + (random() - 0.5) * 0.28) * d * 0.45,
          ]);
        }
      }
      const mesh = toMesh(M.hull(points), 0);
      const radians = Math.PI / 180;
      const rotation = multiply(axisAngle([0, 0, 1], i % 2 * 17 * radians),
        multiply(axisAngle([0, 1, 0], i * 29 * radians), axisAngle([1, 0, 0], i % 3 * 9 * radians)));
      const placed = transform(mesh, compose(sliver.center, rotation));
      const surfaces = [frost, fractures, blue];
      const positions: number[][] = [[], [], []], normals: number[][] = [[], [], []];
      // Partition the actual outer faces: no floating highlight plates or internal material skins.
      for (let t = 0; t < mesh.indices.length; t += 3) {
        const first = mesh.indices[t]! * 3;
        const surface = mesh.normals[first + 1]! > 0.35 ? 0
          : Math.abs(mesh.normals[first + 2]!) > 0.55 || mesh.normals[first]! < -0.45 ? 1 : 2;
        for (let corner = 0; corner < 3; corner++) {
          const v = mesh.indices[t + corner]! * 3;
          for (let axis = 0; axis < 3; axis++) {
            positions[surface]!.push(placed.positions[v + axis]!);
            normals[surface]!.push(placed.normals[v + axis]!);
          }
        }
      }
      for (let surface = 0; surface < surfaces.length; surface++) {
        if (!positions[surface]!.length) continue;
        const face: MeshData = {
          positions: new Float32Array(positions[surface]!),
          normals: new Float32Array(normals[surface]!),
          indices: Uint32Array.from({ length: positions[surface]!.length / 3 }, (_, v) => v),
        };
        surfaces[surface]!.push(face);
      }
    }
    const enamel = (color: string) => ({ family: "trim" as const, recipe: "enamel" as const, tint: "colour" as const, color });
    return [part("lunar-ice-frost", frost, enamel("#E4F0F4")),
      part("lunar-ice-fractures", fractures, enamel("#C5E8F4")),
      part("lunar-ice-blue-depth", blue, enamel("#79B7D0"))];
  },
} satisfies LandmarkDefinition;
