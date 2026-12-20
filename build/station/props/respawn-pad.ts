// The respawn pad.
import { concat, type MeshData } from "../../core/mesh";
import type { Vec2 } from "../../core/types";
import { glow, meshPart, PAINTS } from "../../core/paint";
import { polygon } from "../../core/primitives";
import { place, CHALK, type PropBuilder } from "./kit";

/**
 * The respawn pad: a 2 m chalk disc laid flush on the deck with a steel rim and two emissive rings, one at the
 * rim and one round the feet of whoever stands on it, all within 15 mm of the floor so it stays floor dressing. Its
 * rings are the creation pad's pale cyan glass: a pad glows itself and no lamp is aimed at it. They are
 * 32-sided: at its 1 m radius the sides stray 5 mm from true, under a pixel at gameplay distance.
 */
export const respawnPad: PropBuilder = slot => {
  const r = slot.footprint[0] / 2, sides = 32;
  const ring = (r0: number, r1: number, y: number): MeshData => {
    const outer: Vec2[] = [], inner: Vec2[] = [];
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      outer.push([Math.cos(a) * r1, Math.sin(a) * r1]);
      if (r0 > 0) inner.push([Math.cos(a) * r0, Math.sin(a) * r0]);
    }
    // In the xz plane facing up: local +z of the polygon turns to +y.
    return polygon(r0 > 0 ? [outer, inner.reverse()] : [outer], [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, y, 0, 1]);
  };
  return [
    meshPart(`${slot.id}-disc`, place(slot, concat([ring(0, r * 0.3, 0.008), ring(r * 0.46, r * 0.86, 0.008)], slot.id)), CHALK),
    meshPart(`${slot.id}-rim`, place(slot, ring(r * 0.93, r, 0.008)), PAINTS.iron),
    // A glow, not a lamp washing the figure and the surrounding room in its colour.
    meshPart(`${slot.id}-ring`, place(slot, concat([ring(r * 0.86, r * 0.93, 0.01), ring(r * 0.3, r * 0.46, 0.01)], slot.id)), glow("padGlass"), false),
  ];
};
