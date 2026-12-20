import { add, length, lookRotation, rotate, scale, sub, type Vec3 } from "../flight";
import { modelRotation, shellPanels } from "../collision-shapes";
import type { LandmarkCollider } from "./types";

export const barrel = { center: [0, 0, 0] as Vec3, height: 68, bottom: 12, top: 12, thickness: 1.7 };
export const instrument = { center: [0, 0, -38] as Vec3, height: 13, bottom: 13, top: 12, thickness: 2 };
export const baffle = { center: [0, 0, 24] as Vec3, height: 18, bottom: 10.2, top: 10.2, thickness: 0.7 };
export const wingSize: Vec3 = [44, 0.8, 34];
export const apertureCover = { center: [-21, 0, 36] as Vec3, radius: 11.7, height: 1.4 };
export const instrumentCases = [-1, 1].map(side => ({ center: [side * 5, -10, -38] as Vec3, size: [7, 6, 10] as Vec3 }));
export const wingRotation = modelRotation([0, 0, -18]);
export const coverRotation: Vec3 = [0, -67, 0];
const wingCenter = add([23, 0, -8], rotate(wingRotation, [22, 0, 0]));
export const cradleBars: [Vec3, Vec3, number][] = [];
for (const side of [-1, 1]) {
  cradleBars.push([[side * 14, -24, -30], [side * 14, -24, 17], 1]);
  for (const z of [-29, 16]) cradleBars.push([[side * 14, -24, z], [side * 15, -10, z], 0.8]);
}
for (const z of [-29, 16]) cradleBars.push([[-14, -24, z], [14, -24, z], 1]);
const barCollider = ([a, b, radius]: [Vec3, Vec3, number]) => ({
  kind: "BOX" as const, center: scale(add(a, b), 0.5), half: [radius, radius, length(sub(b, a)) / 2] as Vec3,
  orientation: lookRotation(sub(b, a), [0, 1, 0]),
});

export const colliders: LandmarkCollider[] = [
  ...shellPanels(barrel),
  ...shellPanels(instrument),
  ...shellPanels(baffle),
  { kind: "BOX", center: [-45, 0, -8], half: wingSize.map(v => v / 2) as Vec3 },
  { kind: "BOX", center: wingCenter, half: wingSize.map(v => v / 2) as Vec3, orientation: wingRotation },
  { kind: "ELLIPSOID", center: apertureCover.center, half: [apertureCover.radius, apertureCover.radius, apertureCover.height / 2], orientation: modelRotation(coverRotation) },
  ...cradleBars.map(barCollider),
  ...instrumentCases.map(({ center, size }) => ({ kind: "BOX" as const, center, half: size.map(v => v / 2) as Vec3 })),
];
