// Cut stock as it leaves the shear: sheet, plate, slats and chips with square edges.
import type { Manifold } from "manifold-3d";
import { manifold } from "../core/manifold";
import type { Vec3 } from "../core/types";

/**
 * A square-edged box between two corners: cut sheet and plate stock, whose sheared edges carry no chamfer, and chips too
 * small for one to show. A quarter of a chamfered block's vertices.
 */
export function sheet(min: Vec3, max: Vec3): Manifold {
  return manifold().Manifold.cube([max[0] - min[0], max[1] - min[1], max[2] - min[2]]).translate(min[0], min[1], min[2]);
}
