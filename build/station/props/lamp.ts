// A lantern post.
import { manifold, toMesh } from "../../core/manifold";
import type { Paint } from "../../core/mesh";
import { glow, lamp as lampPart, meshPart, PAINTS } from "../../core/paint";
import { block } from "../../core/primitives";
import { place, type PropBuilder } from "./kit";

/**
 * The lantern's glass (a diffuser keeps a readable warm face, never a white one): a deep warm
 * opal that shows as warm cream at the station's exposure and casts nothing; the light comes from the mantle inside it.
 */
const LANTERN_GLASS: Paint = glow("lanternGlass");

/**
 * A graphite post on a chalk plinth under a glazed lantern: four opal panes in a brass cage (corner posts, a mullion
 * and a rail across each face) between a brass collar and cap, under a brass finial; a mantle inside lights the room.
 */
export const lamp: PropBuilder = slot => {
  const [w, h] = slot.footprint;
  const { Manifold } = manifold();
  const post = w * 0.28, lantern = w * 0.6, glow = [h - 0.64, h - 0.24] as const, half = lantern / 2, bar = 0.018;
  const mid = (glow[0] + glow[1]) / 2, mantle = [0.08, 0.16] as const;
  // The post and finial stop inside the brass collar and cap, so no two of their faces share a plane.
  const brass = Manifold.union([
    block([-lantern * 0.62, glow[0] - 0.06, -lantern * 0.62], [lantern * 0.62, glow[0], lantern * 0.62], 0.02),
    block([-lantern * 0.72, glow[1], -lantern * 0.72], [lantern * 0.72, glow[1] + 0.14, lantern * 0.72], 0.04),
    block([-0.05, glow[1] + 0.1, -0.05], [0.05, h, 0.05], 0.02),
    ...[-1, 1].flatMap(sx => [-1, 1].map(sz => block([sx * half - bar, glow[0] - 0.01, sz * half - bar], [sx * half + bar, glow[1] + 0.01, sz * half + bar], 0.006))),
    block([-half - 0.006, mid - 0.012, -half - 0.006], [half + 0.006, mid + 0.012, half + 0.006], 0.004),
    block([-0.008, glow[0], -half - 0.004], [0.008, glow[1], half + 0.004], 0.003),
    block([-half - 0.004, glow[0], -0.008], [half + 0.004, glow[1], 0.008], 0.003),
  ]);
  // The mantle is the lamp (catalogue LANTERN); the glass round it glows faintly.
  return [
    meshPart(`${slot.id}-plinth`, place(slot, toMesh(block([-w / 2, 0, -w / 2], [w / 2, 0.3, w / 2], 0.06))), PAINTS.chalk),
    meshPart(`${slot.id}-post`, place(slot, toMesh(block([-post / 2, 0.3, -post / 2], [post / 2, glow[0] - 0.03, post / 2], 0.03))), PAINTS.graphite),
    meshPart(`${slot.id}-brass`, place(slot, toMesh(brass)), PAINTS.brass),
    meshPart(`${slot.id}-glass`, place(slot, toMesh(block([-half + 0.01, glow[0], -half + 0.01], [half - 0.01, glow[1], half - 0.01], 0.01))), LANTERN_GLASS, false),
    lampPart(`${slot.id}-light`, place(slot, toMesh(block([-mantle[0] / 2, mid - mantle[1] / 2, -mantle[0] / 2], [mantle[0] / 2, mid + mantle[1] / 2, mantle[0] / 2], 0.01))), "LANTERN"),
  ];
};
