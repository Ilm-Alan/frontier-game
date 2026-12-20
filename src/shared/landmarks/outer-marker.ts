import { add, length, lookRotation, rotate, scale, sub, type Vec3 } from "../flight";
import { modelRotation } from "../collision-shapes";
import type { LandmarkCollider } from "./types";

// An old optical range station: a live mast, two offset reflectors, and a sheared counter-vane.
export const mastSections: { center: Vec3; size: Vec3 }[] = [
  { center: [0, -31, 0], size: [17, 32, 14] },
  { center: [0, 9, 0], size: [10, 50, 9] },
  { center: [0, 38, 0], size: [14, 10, 13] },
];
export const machinery: { center: Vec3; size: Vec3 }[] = [
  { center: [0, -50, 0], size: [24, 6, 22] },
  { center: [0, -14, 0], size: [13, 6, 12] },
  { center: [0, 43, 0], size: [14, 3, 14] },
  { center: [0, 53, 0], size: [14, 3, 14] },
  { center: [0, -32, -9], size: [12, 19, 6] },
];
export const ochreBands: { center: Vec3; size: Vec3 }[] = [
  { center: [0, -23, 0], size: [17.6, 6, 14.6] },
  { center: [0, 37, 0], size: [14.6, 4, 13.6] },
];
export const lensCenter: Vec3 = [0, 48, 0];
export const lensSize: Vec3 = [8, 7, 8];
export const vanes: { center: Vec3; size: Vec3; degrees: Vec3 }[] = [
  { center: [33, 17, 0], size: [40, 22, 2.6], degrees: [0, -18, 0] },
  { center: [25, -13, 4], size: [28, 16, 2.6], degrees: [0, 16, 0] },
];
// Three surviving structural courses end at different lengths; there is no invisible full wing.
export const brokenVane: { center: Vec3; size: Vec3 }[] = [
  { center: [-31, 22, -3], size: [22, 8, 3] },
  { center: [-28, 14, -3], size: [16, 8, 3] },
  { center: [-30, 6, -3], size: [20, 8, 3] },
];
export const supports: [Vec3, Vec3, number][] = [
  [[-4, 23, -4], [-21, 23, -6], 1.5],
  [[-4, 5, -4], [-21, 5, -6], 1.5],
  [[-4, -5, -4], [-29, 5, -6], 1.2],
  [[-21, 5, -6], [-21, 25, -6], 1.3],
  [[-21, 23, -6], [-40, 23, -6], 1.1],
  [[-21, 5, -6], [-38, 5, -6], 1.1],
];
for (const { center, size, degrees } of vanes) {
  const orientation = modelRotation(degrees);
  const rear = (point: Vec3) => add(center, rotate(orientation, point));
  const inner = rear([-size[0] / 2 + 2, 0, -2]);
  const outer = rear([size[0] / 2 - 2, 0, -2]);
  supports.push([[4, center[1], -3], inner, 1.6], [inner, outer, 1.5]);
  supports.push([[3, center[1] - 14, -4], rear([5, 0, -2]), 1.3]);
  for (const x of [-size[0] / 2 + 2, size[0] / 2 - 2]) {
    supports.push([rear([x, -size[1] / 2 + 1, -2]), rear([x, size[1] / 2 - 1, -2]), 1]);
  }
}
for (const x of [-5.2, 5.2]) for (const z of [-5.2, 5.2]) {
  supports.push([[x, 44, z], [x, 52, z], 0.65]);
}

export const colliders: LandmarkCollider[] = [
  ...[...mastSections, ...machinery, ...ochreBands, ...brokenVane, { center: lensCenter, size: lensSize }]
    .map(({ center, size }) => ({ kind: "BOX" as const, center, half: size.map(v => v / 2) as Vec3 })),
  ...vanes.map(({ center, size, degrees }) => ({
    kind: "BOX" as const, center, half: size.map(v => v / 2) as Vec3, orientation: modelRotation(degrees),
  })),
  ...supports.map(([a, b, radius]) => ({
    kind: "BOX" as const, center: scale(add(a, b), 0.5), half: [radius, radius, length(sub(b, a)) / 2] as Vec3,
    orientation: lookRotation(sub(b, a), [0, 1, 0]),
  })),
];
