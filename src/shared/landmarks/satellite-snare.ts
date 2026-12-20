import type { Vec3 } from "../flight";
import { modelRotation } from "../collision-shapes";
import type { LandmarkCollider } from "./types";

export const sphere = { center: [-39, 25, 30] as Vec3, radius: 17 };
export const drum = { center: [6, -7, 0] as Vec3, radius: 13, height: 23 };
export const drumCap = { center: [6, 6, 0] as Vec3, size: [15, 3, 13] as Vec3 };
export const wingFrame = { width: 103, height: 3.5, depth: 67, rail: 3 };
export const peeledCorner = { center: [-94, 56, 30] as Vec3, size: [26, 1.4, 23] as Vec3, degrees: [-34, 12, 60] as Vec3 };
export const wings = [
  { center: [-62, 14, -5] as Vec3, tilt: 10, fold: 65, side: -1 },
  { center: [64, 10, -5] as Vec3, tilt: 15, fold: 8, side: 1 },
];

export const colliders: LandmarkCollider[] = [
  { kind: "ELLIPSOID", center: sphere.center, half: [sphere.radius, sphere.radius, sphere.radius] },
  ...wings.map(({ center, tilt, fold }) => ({ kind: "BOX" as const, center, half: [wingFrame.width / 2, wingFrame.height / 2, wingFrame.depth / 2] as Vec3, orientation: modelRotation([tilt, 0, fold]) })),
  { kind: "ELLIPSOID", center: drum.center, half: [drum.radius, drum.height / 2, drum.radius] },
  { kind: "BOX", center: drumCap.center, half: drumCap.size.map(v => v / 2) as Vec3 },
  { kind: "BOX", center: peeledCorner.center, half: peeledCorner.size.map(v => v / 2) as Vec3, orientation: modelRotation(peeledCorner.degrees) },
];
