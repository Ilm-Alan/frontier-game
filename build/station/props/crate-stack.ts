// A crate stack.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../../core/manifold";
import { CRATE_PALLET, crateStackCrates } from "../../../src/shared/world";
import { made, meshPart, PAINTS } from "../../core/paint";
import { block } from "../../core/primitives";
import { place, type PropBuilder } from "./kit";

/**
 * Crates of 1.0–1.4 m stacked inside the footprint on a wood pallet: the bottom row and the crate on top that
 * world.ts's crateStackCrates lays out, which players stand on and climb.
 */
export const crateStack: PropBuilder = slot => {
  const [w, , d] = slot.footprint;
  const { Manifold } = manifold();
  const bodies: [Manifold[], Manifold[]] = [[], []], straps: Manifold[] = [];
  for (const { min: [x0, y0, z0], max: [x1, y1, z1], tone: shade } of crateStackCrates(slot)) {
    bodies[shade].push(block([x0 + 0.015, y0, z0 + 0.015], [x1 - 0.015, y1, z1 - 0.015], 0.06));
    const cx = (x0 + x1) / 2, sx = (x1 - x0) * 0.28;
    for (const s of [-1, 1]) straps.push(block([cx + s * sx - 0.06, y0 + 0.002, z0 - 0.004], [cx + s * sx + 0.06, y1 + 0.012, z1 + 0.004], 0.02));
  }
  // The pallet: a low wood deck, its runners' ends notched out of each side.
  const pallet = CRATE_PALLET;
  const boards = block([-w / 2, 0, -d / 2], [w / 2, pallet, d / 2], 0.02)
    .subtract(Manifold.union([-1, 1].map(k => block([-w / 2 - 0.1, -0.1, k * (d / 4) - d / 8 + 0.05], [w / 2 + 0.1, pallet - 0.045, k * (d / 4) + d / 8 - 0.05], 0.01))));
  return [
    meshPart(`${slot.id}-crates`, place(slot, toMesh(Manifold.union(bodies[0]))), made("enamel", "terracotta", 0.6)),
    meshPart(`${slot.id}-crates-chalk`, place(slot, toMesh(Manifold.union(bodies[1]))), made("enamel", "chalk", 0.72)),
    meshPart(`${slot.id}-pallet`, place(slot, toMesh(boards)), PAINTS.wood),
    meshPart(`${slot.id}-straps`, place(slot, toMesh(Manifold.union(straps))), made("metal", "graphite", 0.5)),
  ];
};
