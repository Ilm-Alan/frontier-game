import type { Vec3 } from "../flight";
import { modelRotation, shellPanels } from "../collision-shapes";
import type { LandmarkCollider } from "./types";

export const tank = { center: [0, 0, -12] as Vec3, height: 88, bottom: 30, top: 30, thickness: 3 };
export const internalPipe = { center: [0, 0, -10] as Vec3, height: 67, bottom: 3.5, top: 3.5, thickness: 1, sides: 8 };
export const valveBox = { center: [0, -32, -39] as Vec3, size: [14, 6, 12] as Vec3 };
export const valveWheel = { center: [0, -44, -39] as Vec3, height: 2, bottom: 7, top: 7, thickness: 1.8, sides: 8, degrees: [90, 0, 0] as Vec3 };
export const repairCab = { center: [37, -15, 78] as Vec3, half: [7.7, 7, 10.15] as Vec3 };
export const repairSkid = { center: [37, -20, 78] as Vec3, size: [11, 4, 18] as Vec3 };
export const repairEngines = [-1, 1].map(side => ({
  side, center: [37 + side * 10, -18, 73] as Vec3, height: 11, bottom: 2.8, top: 3.5,
}));
export const peeledPetals = Array.from({ length: 8 }, (_, i) => {
  const angle = i * Math.PI / 4;
  return {
    center: [-31 * Math.sin(angle), 31 * Math.cos(angle), 35] as Vec3,
    size: [13, 2.2, 20 + i % 3 * 3] as Vec3,
    degrees: [-(25 + i % 3 * 9), 0, i * 45] as Vec3,
  };
});

export const canisterDropPosition = (i: number): Vec3 => {
  const t = i / 37, a = i * 2.399963;
  return [Math.sin(a) * (12 + t * 34) + t * 40, Math.cos(a) * (6 + t * 24) + t * 15, 49 + t * 245];
};
export const canisterDropRadius = (i: number): number => i < 7 ? 5 + i % 3 * 3 : 1.7 + (1 - i / 37) * 4;
const frozenCover = Array.from({ length: 7 }, (_, i) => {
  const r = canisterDropRadius(i);
  return { kind: "ELLIPSOID" as const, center: canisterDropPosition(i), half: [r, r * 0.8, r * 1.3] as Vec3 };
});

export const colliders: LandmarkCollider[] = [
  ...shellPanels(tank),
  // Shallow overlapping discs approximate only the retained rear half-dome.
  { kind: "ELLIPSOID", center: [0, 0, -56], half: [30, 30, 1] },
  { kind: "ELLIPSOID", center: [0, 0, -58.5], half: [29, 29, 2.5] },
  { kind: "ELLIPSOID", center: [0, 0, -62], half: [25, 25, 4.4] },
  ...shellPanels(internalPipe),
  ...peeledPetals.map(petal => ({
    kind: "BOX" as const, center: petal.center, half: petal.size.map(v => v / 2) as Vec3, orientation: modelRotation(petal.degrees),
  })),
  { kind: "BOX", center: valveBox.center, half: valveBox.size.map(v => v / 2) as Vec3 },
  { kind: "BOX", center: [0, -38, -39], half: [2, 6, 2] },
  ...shellPanels({ ...valveWheel, orientation: modelRotation(valveWheel.degrees) }),
  { kind: "ELLIPSOID", center: repairCab.center, half: repairCab.half },
  { kind: "BOX", center: repairSkid.center, half: repairSkid.size.map(v => v / 2) as Vec3 },
  ...repairEngines.map(({ center, height, top }) => ({ kind: "ELLIPSOID" as const, center, half: [top, top, height / 2] as Vec3 })),
  ...frozenCover,
];
