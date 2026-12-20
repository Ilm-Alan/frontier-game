// A shelf rack.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../../core/manifold";
import { meshPart, PAINTS } from "../../core/paint";
import { block } from "../../core/primitives";
import { place, CHALK, type PropBuilder } from "./kit";

/** Steel uprights, wood shelves and parts boxes, standing against a wall on its −z side. */
export const rack: PropBuilder = (slot, ctx) => {
  const random = ctx.rng(slot.id);
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const posts: Manifold[] = [], shelves: Manifold[] = [], boxes: [Manifold[], Manifold[]] = [[], []];
  const bays = Math.max(1, Math.round(w / 1.5));
  for (let k = 0; k <= bays; k++) {
    const x = -w / 2 + 0.05 + ((w - 0.1) * k) / bays;
    for (const z of [-d / 2 + 0.05, d / 2 - 0.05]) posts.push(block([x - 0.05, 0, z - 0.05], [x + 0.05, h, z + 0.05], 0.015));
  }
  const levels = [0.18, 0.95, 1.72].filter(y => y < h - 0.3);
  for (const y of levels) {
    // 5 mm inside the uprights' outer faces, which would otherwise share the shelf's ends and edges.
    shelves.push(block([-w / 2 + 0.005, y, -d / 2 + 0.005], [w / 2 - 0.005, y + 0.06, d / 2 - 0.005], 0.02));
    for (let k = 0; k < bays * 2; k++) {
      if (random() < 0.2) continue;
      const span = (w - 0.2) / (bays * 2), x = -w / 2 + 0.1 + span * (k + 0.5), bw = span * (0.6 + random() * 0.25);
      const bh = 0.3 + random() * 0.3;
      boxes[random() < 0.5 ? 0 : 1].push(block([x - bw / 2, y + 0.06, -d / 2 + 0.1], [x + bw / 2, y + 0.06 + bh, d / 2 - 0.12], 0.03));
    }
  }
  return [
    meshPart(`${slot.id}-frame`, place(slot, toMesh(Manifold.union(posts))), PAINTS.iron),
    meshPart(`${slot.id}-shelves`, place(slot, toMesh(Manifold.union(shelves))), PAINTS.wood),
    meshPart(`${slot.id}-boxes`, place(slot, toMesh(Manifold.union(boxes[0]))), PAINTS.terracotta),
    meshPart(`${slot.id}-boxes-chalk`, place(slot, toMesh(Manifold.union(boxes[1]))), CHALK),
  ];
};
