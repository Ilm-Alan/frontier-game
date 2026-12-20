import { add, rotate, type Quat, type Vec3 } from "../flight";
import { modelRotation, shellPanels } from "../collision-shapes";
import type { LandmarkCollider } from "./types";

export const crew = { center: [0, 0, -30] as Vec3, height: 38, bottom: 12, top: 10 };
export const stage = { center: [15, -8, 35] as Vec3, height: 48, bottom: 12, top: 10, turn: [0, 12, -8] as Vec3 };
export const nozzle = { center: [21, -8, 67] as Vec3, height: 15, bottom: 11, top: 5 };
export const throat = { center: [21, -8, 58] as Vec3, height: 3, bottom: 5.8, top: 5.8, thickness: 1.1, sides: 8 };
export const strake = { center: [0, 14, 47] as Vec3, size: [1.2, 9, 18] as Vec3, frame: [15, -8, 0] as Vec3 };
export const seats = [-1, 1].map(side => ({
  side, degrees: [-12, 0, side * 6] as Vec3,
  blocks: [
    { center: [side * 5, 1, -14] as Vec3, size: [8, 3, 8] as Vec3 },
    { center: [side * 5, 7, -18] as Vec3, size: [8, 11, 2] as Vec3 },
    { center: [side * 5, 14, -18] as Vec3, size: [5, 3, 3] as Vec3 },
  ],
}));
export const hatch = { center: [-17, 16, -24] as Vec3, size: [17, 1.5, 12] as Vec3, degrees: [35, 12, -24] as Vec3 };
export const colliders: LandmarkCollider[] = [
  ...shellPanels({ ...crew, thickness: 1.7, startAngle: Math.PI }),
  ...shellPanels({ ...stage, thickness: 1.5, orientation: modelRotation(stage.turn) }),
  ...shellPanels({ ...nozzle, thickness: 1.6, sides: 10 }),
  ...shellPanels(throat),
];
function solid(center: Vec3, half: Vec3, orientation: Quat = [0, 0, 0, 1]) {
  colliders.push({ kind: "BOX", center, half, orientation });
}

// The liner is included in the crew shell. Bands and seams do not need separate collision.
for (const side of [-1, 1]) {
  solid([side * 10.15, 1, -30], [0.85, 1, 19], modelRotation([0, -side * Math.atan(2 / 38) * 180 / Math.PI, 0]));
}
for (let i = 0; i < 3; i++) {
  const orientation = modelRotation([0, 0, i * 120]);
  solid(add(strake.frame, rotate(orientation, strake.center)), strake.size.map(v => v / 2) as Vec3, orientation);
}
for (const { side, degrees, blocks } of seats) {
  const orientation = modelRotation(degrees);
  for (const { center, size } of blocks) solid(rotate(orientation, center), size.map(v => v / 2) as Vec3, orientation);
  solid([side * 5, -3, -16], [0.35, 0.35, 8]);
}
solid(hatch.center, hatch.size.map(v => v / 2) as Vec3, modelRotation(hatch.degrees));
