import type { Vec3 } from "../flight";
import { modelRotation, shellPanels } from "../collision-shapes";
import type { LandmarkCollider } from "./types";

export const capsule = { radius: 16, height: 30, domeDepth: 10.4 };
export const keel = [
  { center: [0, -17, -3] as Vec3, size: [12, 4, 28] as Vec3 },
  { center: [-18, -3, -5] as Vec3, size: [3, 16, 19] as Vec3 },
];
export const tugCab = { center: [65, -18, 0] as Vec3, height: 14, radius: 7, domeScale: 1.2 };
export const tugPlate = { center: [72.4, -18, 0] as Vec3, height: 1.2, radius: 7.3 };
export const tugCockpit = { center: [56, -15, 0] as Vec3, radius: 5, scale: [0.6, 0.8, 1] as Vec3 };
export const tugBell = { height: 7.2, bottom: 1.9, top: 4.2, centerX: 79.8, startX: 76.2 };

export const colliders: LandmarkCollider[] = [
  ...shellPanels({ center: [0, 0, 0], height: capsule.height, bottom: capsule.radius, top: capsule.radius, thickness: 3 }),
  ...[-1, 1].map(side => ({ kind: "ELLIPSOID" as const, center: [0, 0, side * capsule.height / 2] as Vec3, half: [capsule.radius, capsule.radius, capsule.domeDepth] as Vec3 })),
  ...keel.map(({ center, size }) => ({ kind: "BOX" as const, center, half: size.map(v => v / 2) as Vec3 })),
  ...shellPanels({ center: tugCab.center, height: tugCab.height, bottom: tugCab.radius, top: tugCab.radius, thickness: 2, sides: 8, orientation: modelRotation([0, 90, 0]) }),
  { kind: "ELLIPSOID", center: [tugCab.center[0] - tugCab.height / 2, tugCab.center[1], tugCab.center[2]], half: [tugCab.radius * tugCab.domeScale, tugCab.radius, tugCab.radius] },
  { kind: "ELLIPSOID", center: tugPlate.center, half: [tugPlate.height / 2, tugPlate.radius, tugPlate.radius] },
  { kind: "ELLIPSOID", center: tugCockpit.center, half: tugCockpit.scale.map(v => v * tugCockpit.radius) as Vec3 },
  ...[-6, 6].flatMap(y => [-9, 9].flatMap(z => shellPanels({ center: [tugBell.centerX, -18 + y, z], height: tugBell.height, bottom: tugBell.bottom, top: tugBell.top, thickness: 0.6, sides: 6, orientation: modelRotation([0, 90, 0]) }))),
];
