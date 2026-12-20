// Ground-only window neighbours are orbital hardware: live space light, never a room bake or room shadow caster.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import type { Part } from "../core/mesh";
import { flat, meshPart, PAINTS } from "../core/paint";
import { block } from "../core/primitives";
import { DEPOT_PAINT } from "./depot-kit";

/** Adjacent processing bay: open strongback, furnace pair, tap chutes and casting trays. Coordinates are room-local. */
export function receivingBay(): Part[] {
  const { Manifold } = manifold(), furnace: Manifold[] = [], hot: Manifold[] = [], frame: Manifold[] = [];
  for (const x of [-5.5, 5.5]) {
    furnace.push(Manifold.cylinder(7, 2.1, 1.7, 12, true).rotate(90, 0, 0).translate(x, 3, -20));
    for (const y of [0.3, 2, 4.6, 6]) frame.push(Manifold.cylinder(0.28, 2.2, 2.2, 12, true).rotate(90, 0, 0).translate(x, y, -20));
    hot.push(block([x - 1.6, 2.7, -17.95], [x + 1.6, 3.2, -17.84], 0.025));
    frame.push(block([x - 0.45, 0.55, -19], [x + 0.45, 0.95, -15], 0.07));
    hot.push(block([x - 0.28, 0.96, -18.8], [x + 0.28, 1.02, -15.2], 0.015));
  }
  for (const x of [-9.5, 0, 9.5]) frame.push(block([x - 0.18, -0.4, -16], [x + 0.18, 7.3, -15.64], 0.04));
  frame.push(block([-10, 7, -16.2], [10, 7.5, -15.4], 0.06), block([-9, -0.6, -23], [9, -0.3, -13], 0.06));
  return [meshPart("bay-furnaces", toMesh(Manifold.union(furnace)), flat("terracotta", 0.4)),
    meshPart("bay-strongback", toMesh(Manifold.union(frame)), PAINTS.graphite),
    meshPart("bay-pours", toMesh(Manifold.union(hot)), DEPOT_PAINT.furnaceWindow, false)];
}
