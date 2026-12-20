// A planter.
import { meshPart, PAINTS } from "../../core/paint";
import { rectRing, slab } from "../../core/primitives";
import { FOLIAGE, paintedFoliage } from "../foliage";
import { place, type PropBuilder } from "./kit";
import { SOIL, shrubs } from "./plants";

/** A chamfered chalk box with a wood cap rail, soil and 3–5 planted shrubs. */
export const planter: PropBuilder = (slot, ctx) => {
  const random = ctx.rng(slot.id);
  const [w, h, d] = slot.footprint;
  const inset = 0.03, cap = 0.1, rail = 0.13, c = 0.03;
  // On the lattice (rectRing).
  const body = rectRing(w - 2 * inset, d - 2 * inset, [[0.06, 0], [0, 0.06], [0, h - cap]], [[0.06, 0], [0, 0.06], [0, h - cap], [0.12, h - cap], [0.12, 0]]);
  // The wood cap rail overhangs the body by `inset`: underside, outer face, chamfer, top, and its lip down to the soil.
  const rim = rectRing(w, d, [[inset, h - cap], [0, h - cap], [0, h - c], [c, h], [rail, h], [rail, h - 0.05]],
    [[inset, h - cap], [0, h - cap], [0, h - c], [c, h], [rail, h], [rail, h - cap]]);
  const count = Math.min(5, Math.max(3, Math.round(Math.max(w, d) / 0.75)));
  const size = Math.min(w, d) * 0.4;
  const planted = shrubs(slot.id, random, count, w - rail * 2, d - rail * 2, h - 0.05, size);
  return [
    meshPart(`${slot.id}-body`, place(slot, body), PAINTS.chalk),
    meshPart(`${slot.id}-rim`, place(slot, rim), PAINTS.terracotta),
    meshPart(`${slot.id}-soil`, place(slot, slab(-w / 2 + rail, -d / 2 + rail, w / 2 - rail, d / 2 - rail, h - 0.05)), SOIL),
    meshPart(`${slot.id}-stems`, place(slot, planted.stems), FOLIAGE, false),
    meshPart(`${slot.id}-shrubs`, place(slot, paintedFoliage(planted.leaves)), FOLIAGE),
  ];
};
