import type { LandmarkCollider } from "./types";

export const bankOffset = 56;
export const colliders: LandmarkCollider[] = [
  { kind: "ELLIPSOID", center: [-bankOffset, -5, 0], half: [22, 29, 66] },
  { kind: "ELLIPSOID", center: [bankOffset, -5, 0], half: [22, 29, 66] },
  { kind: "ELLIPSOID", center: [0, -4, -52], half: [38, 20, 20] },
  { kind: "ELLIPSOID", center: [0, -20, 97], half: [25, 18, 23] },
];
