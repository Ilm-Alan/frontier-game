// A guard rail.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../../core/manifold";
import { meshPart, PAINTS } from "../../core/paint";
import { block } from "../../core/primitives";
import { place, cylinder, type PropBuilder } from "./kit";

/** A guard rail: a 0.12 m chrome top tube over a graphite mid rail and posts every 1.5 m along the footprint's width, each post on a steel foot plate. */
export const rail: PropBuilder = slot => {
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const tube = (y: number, r: number) => cylinder(w, r, 10).rotate(0, 90, 0).translate(0, y, 0);
  const posts: Manifold[] = [], plates: Manifold[] = [];
  const count = Math.max(1, Math.round(w / 1.5)), plate = Math.min(0.07, d / 2);
  // Posts stand inside their plates, so their undersides never share the floor's plane.
  for (let k = 0; k <= count; k++) {
    const x = -w / 2 + (w * k) / count;
    posts.push(block([x - 0.05, 0.01, -0.05], [x + 0.05, h - 0.02, 0.05], 0.015));
    plates.push(block([x - 0.08, 0, -plate], [x + 0.08, 0.025, plate], 0.008));
  }
  // The top tube runs the full width; the posts and mid rail stop 5 mm inside its end caps and the plates 10 mm, so no
  // two of their end faces share a plane.
  const within = (inset: number) => block([-w / 2 + inset, 0, -plate - 0.01], [w / 2 - inset, h, plate + 0.01], 0.002);
  return [
    meshPart(`${slot.id}-rail`, place(slot, toMesh(Manifold.union([tube(h * 0.5, 0.035), ...posts]).intersect(within(0.005)))), PAINTS.graphite),
    meshPart(`${slot.id}-top`, place(slot, toMesh(tube(h - 0.06, 0.06))), PAINTS.chrome),
    meshPart(`${slot.id}-plates`, place(slot, toMesh(Manifold.union(plates).intersect(within(0.01)))), PAINTS.iron),
  ];
};
