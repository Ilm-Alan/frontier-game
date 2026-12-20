import type { Vec3 } from "../flight";
import { modelRotation, shellPanels } from "../collision-shapes";
import type { LandmarkCollider } from "./types";

export const ringShape = { center: [0, 0, 0] as Vec3, height: 26, bottom: 117, top: 117, thickness: 26, sides: 32, startAngle: 4 * Math.PI / 180, endAngle: 266 * Math.PI / 180 };
export const ribAngles = Array.from({ length: 11 }, (_, i) => 12 + i * 24);
export const slips = [-2, -1, 0, 1, 2].map(i => ({ i, x: i * 36, y: -63 + Math.abs(i) * 11 }));
export const cacheLip = { center: [0, -90, 40] as Vec3, size: [22, 3, 22] as Vec3 };
export const ringInterior = { height: 22, outer: 114.5, inner: 93.5, wall: 2.5 };
export const rib = { height: 27.5, outer: 118, inner: 90, width: 2.2 };
export const launch = { hull: [11, 8, 25] as Vec3, canopy: [8, 4.2, 12] as Vec3, fin: [6, 1.8, 19] as Vec3, keel: [5, 3, 34] as Vec3 };
export const saddleSize: Vec3 = [5, 6, 7];
export const cacheRim = [
  { center: [-11, -87, 40] as Vec3, size: [2, 3, 22] as Vec3 },
  { center: [11, -87, 40] as Vec3, size: [2, 3, 22] as Vec3 },
  { center: [0, -87, 51] as Vec3, size: [22, 3, 2] as Vec3 },
];

export const colliders: LandmarkCollider[] = [
  ...shellPanels({ ...ringShape, thickness: ringInterior.wall }),
  ...shellPanels({ ...ringShape, bottom: ringInterior.inner, top: ringInterior.inner, thickness: ringInterior.wall }),
  ...[-12, 12].flatMap(z => shellPanels({ ...ringShape, center: [0, 0, z], height: 2 })),
  ...ribAngles.map(degrees => {
    const a = degrees * Math.PI / 180;
    return { kind: "BOX" as const, center: [Math.cos(a) * (rib.outer + rib.inner) / 2, Math.sin(a) * (rib.outer + rib.inner) / 2, 0] as Vec3, half: [(rib.outer - rib.inner) / 2, rib.width / 2, rib.height / 2] as Vec3, orientation: modelRotation([0, 0, degrees]) };
  }),
  ...slips.flatMap(({ i, x, y }) => [
    ...[-1, 1].flatMap(side => [
      { kind: "BOX" as const, center: [x + side * 12, y - 11, 18.5] as Vec3, half: [1.5, 1.5, 26.5] as Vec3 },
      ...[8, 31].map(z => ({ kind: "BOX" as const, center: [x + side * 12, y - 8, z] as Vec3, half: saddleSize.map(v => v / 2) as Vec3 })),
    ]),
    { kind: "BOX" as const, center: [x, y - 11, -8] as Vec3, half: [12, 1.5, 1.5] as Vec3 },
    ...(Math.abs(i) === 2 ? [] : [
      { kind: "ELLIPSOID" as const, center: [x, y, 22] as Vec3, half: launch.hull },
      { kind: "ELLIPSOID" as const, center: [x, y + 6, 29] as Vec3, half: launch.canopy },
      ...[-1, 1].map(side => ({ kind: "BOX" as const, center: [x + side * 12, y - 1, 10] as Vec3, half: launch.fin.map(v => v / 2) as Vec3, orientation: modelRotation([0, side * 18, 0]) })),
      { kind: "BOX" as const, center: [x, y - 7, 23] as Vec3, half: launch.keel.map(v => v / 2) as Vec3 },
    ]),
  ]),
  { kind: "BOX", center: cacheLip.center, half: cacheLip.size.map(v => v / 2) as Vec3 },
  ...cacheRim.map(({ center, size }) => ({ kind: "BOX" as const, center, half: size.map(v => v / 2) as Vec3 })),
];
