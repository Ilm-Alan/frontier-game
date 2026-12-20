// A parts bin.
import { toMesh } from "../../core/manifold";
import { meshPart, PAINTS } from "../../core/paint";
import { block } from "../../core/primitives";
import { place, type PropBuilder } from "./kit";
import { heapFill, salvageOver, salvageParts, type Heap } from "./salvage";

/** An open terracotta parts tote under a steel rim, filled with small dark parts and drone salvage lying on top. */
export const bin: PropBuilder = (slot, ctx) => {
  const random = ctx.rng(slot.id);
  const [w, h, d] = slot.footprint;
  // The pressed tote stands 15 mm inside the rim, which is the footprint; the rim reaches 5 mm into the tote's mouth.
  const inset = 0.015, wall = 0.08, floor = 0.12;
  const body = block([-w / 2 + inset, 0, -d / 2 + inset], [w / 2 - inset, h - 0.02, d / 2 - inset], 0.05)
    .subtract(block([-w / 2 + wall, floor, -d / 2 + wall], [w / 2 - wall, h + 0.2, d / 2 - wall], 0.03));
  const rim = block([-w / 2, h - 0.09, -d / 2], [w / 2, h, d / 2], 0.02)
    .subtract(block([-w / 2 + 0.085, h - 0.2, -d / 2 + 0.085], [w / 2 - 0.085, h + 0.1, d / 2 - 0.085], 0.01));
  // Filled to a hand under the rim, so the tallest piece on the crown stays inside it; the fill's foot and sides stand
  // in the tote's base and walls.
  const crown = h - 0.22, heap: Heap = { half: [w / 2 - wall, d / 2 - wall], edge: Math.max(floor + 0.05, crown - 0.07), crown };
  return [
    meshPart(`${slot.id}-body`, place(slot, toMesh(body)), PAINTS.terracotta),
    meshPart(`${slot.id}-rim`, place(slot, toMesh(rim)), PAINTS.steel),
    meshPart(`${slot.id}-fill`, place(slot, toMesh(heapFill(heap, floor - 0.02, 0.01))), PAINTS.iron),
    ...salvageParts(`${slot.id}-parts`, slot, salvageOver(random, heap, [0.15, 0.35], 12)),
  ];
};
