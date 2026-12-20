import { add, length, lookRotation, scale, sub, type Vec3 } from "../flight";
import { shellPanels } from "../collision-shapes";
import type { LandmarkCollider } from "./types";

// The reflector faces +Z. Its bore is genuinely open around the small, stalk-mounted lantern.
export const reflector = { center: [0, 9, -1] as Vec3, height: 10, bottom: 40, top: 45, thickness: 8, sides: 48 };
export const frontRim = { center: [0, 9, 4.5] as Vec3, height: 1.5, bottom: 46, top: 46, thickness: 2, sides: 48 };
export const rearBand = { center: [0, 9, -6] as Vec3, height: 2, bottom: 40.8, top: 40.8, thickness: 2.5, sides: 48 };
export const instrument = { center: [0, 9, 5] as Vec3, half: [7, 10, 12] as Vec3 };
export const LAMP_AT: Vec3 = [0, 9, 16.4];
export const lens = { center: LAMP_AT, half: [4.5, 6, 2] as Vec3 };
export const stalk = { center: [0, -18, 3] as Vec3, size: [5, 42, 7] as Vec3 };
export const machinery = { center: [0, -43, 0] as Vec3, size: [26, 12, 20] as Vec3 };
export const deck = { center: [0, -39, 13] as Vec3, size: [20, 2, 8] as Vec3 };
export const hatchRim = { center: [0, -43, 10.2] as Vec3, size: [3.3, 5.3, 0.7] as Vec3 };
export const hatch = { center: [0, -43, 10.6] as Vec3, size: [2.5, 4.5, 0.3] as Vec3 };
export const servicePanels = [-1, 1].map(side => ({ center: [side * 7.7, -43, 10] as Vec3, size: [7, 7, 0.6] as Vec3 }));

// A short splayed cradle carries the reflector into the equipment keel, not through the aperture.
export const cradleBars: [Vec3, Vec3, number][] = [-1, 1].flatMap(side => [
  [[side * 10, -39, -5], [side * 23, -22, -4], 1.8],
  [[side * 10, -39, 5], [side * 23, -22, 2], 1.8],
] as [Vec3, Vec3, number][]);
export const rearRibs: [Vec3, Vec3, number][] = Array.from({ length: 8 }, (_, i): [Vec3, Vec3, number] => {
  const a = (22.5 + i * 45) * Math.PI / 180;
  return [[Math.cos(a) * 32.5, 9 + Math.sin(a) * 32.5, -6], [Math.cos(a) * 40, 9 + Math.sin(a) * 40, -6], 0.8];
});
export const handrails: [Vec3, Vec3, number][] = [];
for (const side of [-1, 1]) {
  for (const z of [10, 16]) handrails.push([[side * 9, -38, z], [side * 9, -36.8, z], 0.12]);
  handrails.push([[side * 9, -36.8, 10], [side * 9, -36.8, 16], 0.12]);
}

export const colliders: LandmarkCollider[] = [
  ...[reflector, frontRim, rearBand].flatMap(shape => shellPanels(shape)),
  { kind: "ELLIPSOID", ...instrument },
  { kind: "ELLIPSOID", ...lens },
  ...[stalk, machinery, deck, hatchRim, hatch, ...servicePanels].map(({ center, size }) => ({
    kind: "BOX" as const, center, half: size.map(v => v / 2) as Vec3,
  })),
  ...[...cradleBars, ...rearRibs, ...handrails].map(([a, b, radius]) => ({
    kind: "BOX" as const, center: scale(add(a, b), 0.5), half: [radius, radius, length(sub(b, a)) / 2] as Vec3,
    orientation: lookRotation(sub(b, a), [0, 1, 0]),
  })),
];
