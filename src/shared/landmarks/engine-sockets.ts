import type { Vec3 } from "../flight";
import { modelRotation, shellPanels } from "../collision-shapes";
import type { LandmarkCollider } from "./types";

export const bores = [-11, 0, 11].flatMap(x => [-7, 7].map(y => ({ x, y })));
export const bulkheadSize: Vec3 = [38, 30, 1.6];
export const boreRadius = 4.2, collarRadius = 5.7;
export const strongback: { from: Vec3; to: Vec3; radius: number }[] = [];
for (const side of [-1, 1]) {
  strongback.push({ from: [side * 21, -18, 5], to: [side * 21, 18, 5], radius: 1.4 },
    { from: [side * 21, -18, 5], to: [side * 14, -15, -110], radius: 1.4 });
  for (const y of [-15, 15]) strongback.push({ from: [side * 21, y, 0], to: [side * 14, y * 0.7, -110], radius: 1 });
}
for (const y of [-18, 18]) strongback.push({ from: [-21, y, 5], to: [21, y, 5], radius: 1.4 });
export const keelPlates = [
  { center: [-18, -12, -51] as Vec3, size: [3, 7, 29] as Vec3 },
  { center: [17, 4, -72] as Vec3, size: [3, 18, 23] as Vec3 },
  { center: [0, -16, -83] as Vec3, size: [23, 2, 25] as Vec3 },
];

export const colliders: LandmarkCollider[] = [
  ...bores.flatMap(({ x, y }) => shellPanels({ center: [x, y, 0.25], height: 2.2, bottom: collarRadius, top: collarRadius, thickness: collarRadius - boreRadius, sides: 8 })),
  { kind: "BOX", center: [0, 0, 0], half: [bulkheadSize[0] / 2, 2.8, bulkheadSize[2] / 2] },
  ...[-13.1, 13.1].map(y => ({ kind: "BOX" as const, center: [0, y, 0] as Vec3, half: [bulkheadSize[0] / 2, 1.9, bulkheadSize[2] / 2] as Vec3 })),
  ...[-5.5, 5.5].map(x => ({ kind: "BOX" as const, center: [x, 0, 0] as Vec3, half: [1.3, bulkheadSize[1] / 2, bulkheadSize[2] / 2] as Vec3 })),
  ...[-17.1, 17.1].map(x => ({ kind: "BOX" as const, center: [x, 0, 0] as Vec3, half: [1.9, bulkheadSize[1] / 2, bulkheadSize[2] / 2] as Vec3 })),
  ...strongback.map(({ from, to, radius }) => {
    const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
    return { kind: "BOX" as const, center: from.map((v, i) => (v + to[i]!) / 2) as Vec3, half: [radius, radius, Math.hypot(dx, dy, dz) / 2] as Vec3,
      orientation: modelRotation([-Math.atan2(dy, Math.hypot(dx, dz)) * 180 / Math.PI, Math.atan2(dx, dz) * 180 / Math.PI, 0]) };
  }),
  ...keelPlates.map(({ center, size }) => ({ kind: "BOX" as const, center, half: size.map(v => v / 2) as Vec3 })),
];
