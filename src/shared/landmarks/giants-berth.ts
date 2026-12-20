import type { Vec3 } from "../flight";
import { modelRotation, shellPanels } from "../collision-shapes";
import type { LandmarkCollider } from "./types";

export const saddleShape = { center: [0, 0, 0] as Vec3, height: 24, bottom: 33, top: 33, thickness: 8, sides: 16, startAngle: Math.PI, endAngle: Math.PI * 2 };
export const padAngles = [200, 230, 270, 310, 340];
export const pad = { radius: 24, size: [6, 8, 21] as Vec3 };
export const pedestal = [
  { center: [0, -39, -3] as Vec3, size: [58, 7, 24] as Vec3 },
  { center: [0, -44, -5] as Vec3, size: [43, 4, 31] as Vec3 },
];
export const spareSphere = { center: [-52, -23, -63] as Vec3, radius: 13 };
export const spareCylinder = { center: [48, -25, -70] as Vec3, height: 30, bottom: 10, top: 10, thickness: 3, sides: 8, degrees: [90, 0, 0] as Vec3 };
export const lampBezels = [-30, 30].map(x => ({ center: [x, 2, 8] as Vec3, size: [8, 5, 5] as Vec3 }));

export const colliders: LandmarkCollider[] = [
  ...shellPanels(saddleShape),
  ...padAngles.map(angle => {
    const a = angle * Math.PI / 180;
    return { kind: "BOX" as const, center: [pad.radius * Math.cos(a), pad.radius * Math.sin(a), 0] as Vec3, half: pad.size.map(v => v / 2) as Vec3, orientation: modelRotation([0, 0, angle - 270]) };
  }),
  ...pedestal.map(({ center, size }) => ({ kind: "BOX" as const, center, half: size.map(v => v / 2) as Vec3 })),
  { kind: "ELLIPSOID", center: spareSphere.center, half: [spareSphere.radius, spareSphere.radius, spareSphere.radius] },
  ...shellPanels({ ...spareCylinder, orientation: modelRotation(spareCylinder.degrees) }),
  ...[-40, -10].map(y => ({ kind: "ELLIPSOID" as const, center: [48, y, -70] as Vec3, half: [10, 0.5, 10] as Vec3 })),
  ...[35, 61].map(x => ({ kind: "BOX" as const, center: [x, -25, -70] as Vec3, half: [2.5, 12.5, 17.5] as Vec3 })),
  { kind: "BOX", center: [-2, -43, -64], half: [70, 2, 2] },
  { kind: "BOX", center: [-52, -35.5, -64], half: [2, 7.5, 2] },
  { kind: "BOX", center: [48, -35.5, -70], half: [2, 7.5, 2] },
  { kind: "BOX", center: [0, -41.5, -34.5], half: [2.2, 2.2, Math.hypot(59, 3) / 2], orientation: modelRotation([-Math.atan2(3, 59) * 180 / Math.PI, 0, 0]) },
  ...lampBezels.map(({ center, size }) => ({ kind: "BOX" as const, center, half: size.map(v => v / 2) as Vec3 })),
];
