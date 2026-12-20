// A crate.
import { manifold, toMesh } from "../../core/manifold";
import { made, meshPart } from "../../core/paint";
import { block } from "../../core/primitives";
import { place, type PropBuilder } from "./kit";

/** A crate, 1.0 or 1.4 m, bevel 0.06, with graphite straps. */
export const crate: PropBuilder = slot => {
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const straps = Manifold.union([-1, 1].map(s => block([s * w * 0.28 - 0.06, -0.001, -d / 2 - 0.012], [s * w * 0.28 + 0.06, h + 0.012, d / 2 + 0.012], 0.02)))
    .intersect(block([-w / 2 - 0.02, 0, -d / 2 - 0.02], [w / 2 + 0.02, h + 0.02, d / 2 + 0.02], 0.02));
  return [
    meshPart(`${slot.id}-box`, place(slot, toMesh(block([-w / 2 + 0.015, 0, -d / 2 + 0.015], [w / 2 - 0.015, h, d / 2 - 0.015], 0.06))), made("enamel", "terracotta", 0.6)),
    meshPart(`${slot.id}-straps`, place(slot, toMesh(straps)), made("metal", "graphite", 0.5)),
  ];
};
