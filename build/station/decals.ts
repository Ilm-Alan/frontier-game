// Decal boxes for station marks (src/engine/pack-format.ts PackDecal): a mark lying on the floor over a rectangle, or
// standing on a wall face. Every mark has a cause: routes and stencils are painted, wear comes from what acts there.
import type { PackDecal } from "../../src/engine/pack-format";
import type { Vec3 } from "../core/types";
import type { FloorRect } from "./industry";

export type DecalMark = PackDecal["mark"];

/**
 * A mark over floor rectangle `rect` at height `y`: its u along the rectangle's longer side (wear streaks and cart
 * tracks run along u), its normal up, its box `depth` above and below `y`. A `roundRect` mark is sized to the
 * rectangle with corner radius `radius`.
 */
export function floorDecal(rect: FloorRect, y: number, depth: number, onto: number, feather: number,
  mark: DecalMark, alongZ = rect[3] - rect[1] > rect[2] - rect[0]): PackDecal {
  const [x0, z0, x1, z1] = rect;
  const [along, across] = alongZ ? [z1 - z0, x1 - x0] : [x1 - x0, z1 - z0];
  // u × v is up either way: x then −z, or z then x.
  const [u, v]: [Vec3, Vec3] = alongZ ? [[0, 0, 1], [1, 0, 0]] : [[1, 0, 0], [0, 0, -1]];
  return { center: [(x0 + x1) / 2, y, (z0 + z1) / 2], u, v, half: [along / 2, across / 2, depth], onto, feather, mark };
}

/** A roundRect shape `w` × `h` with corner radius `r`: a rectangular mark's own outline. */
export const rounded = (w: number, h: number, r: number) => ({ kind: "roundRect" as const, w, h, r });

/**
 * A mark standing on a wall at `center`: u along `right` (horizontal, the viewer's right facing the wall), v up, its
 * normal into the room, the box `half` (along u, up, through the face).
 */
export function wallDecal(center: Vec3, right: Vec3, half: Vec3, onto: number, feather: number, mark: DecalMark): PackDecal {
  return { center, u: right, v: [0, 1, 0], half, onto, feather, mark };
}
