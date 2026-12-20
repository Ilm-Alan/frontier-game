// A bench.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../../core/manifold";
import { meshPart, PAINTS } from "../../core/paint";
import { block } from "../../core/primitives";
import { place, type PropBuilder } from "./kit";

/**
 * Wood on terracotta enamel legs, standing on rubber feet. Seat height footprints (under 0.7 m) get three slats bolted to
 * the legs; taller ones are work benches: a thick top, four legs, a slatted shelf on steel stretchers.
 */
export const bench: PropBuilder = slot => {
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const legs: Manifold[] = [], wood: Manifold[] = [], steel: Manifold[] = [], feet: Manifold[] = [];
  const foot = 0.03;
  if (h < 0.7) {
    const seat = h - 0.06;
    for (let k = 0; k < 3; k++) {
      const z0 = -d / 2 + 0.04 + k * ((d - 0.08) / 3), z1 = z0 + (d - 0.08) / 3;
      wood.push(block([-w / 2, seat, z0 + 0.015], [w / 2, h, z1 - 0.015], 0.02));
      // A carriage bolt head through each slat into each leg.
      for (const x of [-w / 2 + 0.25, w / 2 - 0.25]) steel.push(block([x - 0.022, h - 0.004, (z0 + z1) / 2 - 0.022], [x + 0.022, h + 0.01, (z0 + z1) / 2 + 0.022], 0.006));
    }
    for (const x of [-w / 2 + 0.25, w / 2 - 0.25]) {
      legs.push(block([x - 0.07, foot - 0.01, -d / 2 + 0.08], [x + 0.07, seat, d / 2 - 0.08], 0.03));
      for (const z of [-d / 2 + 0.13, d / 2 - 0.13]) feet.push(block([x - 0.08, 0, z - 0.06], [x + 0.08, foot, z + 0.06], 0.01));
    }
  } else {
    const top = 0.09, shelf = 0.28;
    wood.push(block([-w / 2, h - top, -d / 2], [w / 2, h, d / 2], 0.03));
    for (let k = 0; k < 4; k++) {
      const z0 = -d / 2 + 0.1 + k * ((d - 0.2) / 4);
      wood.push(block([-w / 2 + 0.1, shelf, z0 + 0.01], [w / 2 - 0.1, shelf + 0.05, z0 + (d - 0.2) / 4 - 0.01], 0.015));
    }
    for (const x of [-w / 2 + 0.1, w / 2 - 0.1]) for (const z of [-d / 2 + 0.1, d / 2 - 0.1]) {
      legs.push(block([x - 0.06, foot - 0.01, z - 0.06], [x + 0.06, h - top, z + 0.06], 0.02));
      feet.push(block([x - 0.075, 0, z - 0.075], [x + 0.075, foot, z + 0.075], 0.01));
    }
    for (const z of [-d / 2 + 0.1, d / 2 - 0.1]) steel.push(block([-w / 2 + 0.1, shelf - 0.08, z - 0.04], [w / 2 - 0.1, shelf, z + 0.04], 0.015));
  }
  return [
    meshPart(`${slot.id}-wood`, place(slot, toMesh(Manifold.union(wood))), PAINTS.wood),
    meshPart(`${slot.id}-frame`, place(slot, toMesh(Manifold.union(legs))), PAINTS.terracotta),
    meshPart(`${slot.id}-steel`, place(slot, toMesh(Manifold.union(steel))), PAINTS.steel),
    meshPart(`${slot.id}-feet`, place(slot, toMesh(Manifold.union(feet))), PAINTS.rubber),
  ];
};
