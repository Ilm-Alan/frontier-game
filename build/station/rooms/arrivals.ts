// Arrivals: the hero hub. The respawn pad faces the departures board across the floor, its lit screen and terracotta
// header behind the Quartermaster's post, waiting benches before it; Earth fills four tall arches on the sun side behind
// planters and small trees, an info kiosk on the way to Rosa's post by them; and an ochre route runs to every door, each
// framed in graphite under a warm strip of light and its sign.
// Terracotta banners in every blind arch give the hub its own accent.
// Its light: a sun side and a banner side. A brise-soleil shades the Earth arches above their
// first transom, so the sun lies as four pools by the windows, where Rosa and the outfitter stand; laylight rafts by
// those windows and over the plaza keep the east half the bright one, every banner hangs under its own picture light,
// and a warm pool lies on the waiting benches under the board, the lit place the Quartermaster stands before. No lamp
// is aimed at him or at the pad, which glows itself.
// The terrace link to the Garden is drawn here.
import { manifold, toMesh } from "../../core/manifold";
import { concat, multiply, transform, type AssetDocument, type MeshData, type Part } from "../../core/mesh";
import { laylights, pictureLights, workLamps, type PictureLight } from "../industry";
import type { Vec2 } from "../../core/types";
import { meshPart, PAINTS } from "../../core/paint";
import { polygon } from "../../core/primitives";
import { buildRoom, type RoomContext, type RoomRecipe } from "../room";
import { BEVEL, doorSurrounds, linkRecipe, stationBands } from "./common";
import { transomHeights } from "../kit";
import { WALL } from "../wall";

/**
 * A banner hangs in each blind arch from a rod just above the spring: `width` × `length` of cloth ending in a
 * swallowtail `notch` deep, midway into the arch's recess, with a chalk ring emblem `emblem` below the rod and a chalk
 * band `band` above the tails.
 */
const BANNER = { width: 1.2, length: 3.8, above: 0.7, notch: 0.4, emblem: { at: 1.1, outer: 0.34, inner: 0.24 }, band: { at: 0.75, height: 0.16 } } as const;

/**
 * The hub's banners, in its one accent colour: terracotta cloth, a chalk emblem and band, a graphite rod, each
 * under a picture light a hand over its rod.
 * The cloth is one face toward the room (its back is inside the recess), the marks a hair in front of it. They cast
 * no occlusion: a thin cloth would print a dark halo on the recess round it.
 */
function banners(ctx: RoomContext): Part[] {
  const { width, length, above, notch, emblem, band } = BANNER;
  const circle = (r: number, u: number, v: number): Vec2[] => Array.from({ length: 16 }, (_, k) => [u + r * Math.cos((k * Math.PI) / 8), v + r * Math.sin((k * Math.PI) / 8)]);
  const cloth: MeshData[] = [], marks: MeshData[] = [], rods: MeshData[] = [], lights: PictureLight[] = [];
  for (const plan of ctx.plans)
    for (const { arch, window } of plan.bays) {
      if (window) continue;
      const u = (arch.from + arch.to) / 2, top = arch.spring + above, bottom = top - length, w = ctx.spec.recess / 2;
      // Wall-local (u, v) in the plane at w, facing the room (−w).
      const at = (lift: number) => multiply(plan.frame.matrix, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, w - lift, 1]);
      cloth.push(polygon([[[u - width / 2, top], [u - width / 2, bottom], [u, bottom + notch], [u + width / 2, bottom], [u + width / 2, top]]], at(0)));
      const [bv0, bv1] = [bottom + notch + band.at, bottom + notch + band.at + band.height];
      // The emblem is a ring: its inner circle runs clockwise, a hole.
      marks.push(polygon([circle(emblem.outer, u, top - emblem.at), circle(emblem.inner, u, top - emblem.at).reverse()], at(0.004)),
        polygon([[[u - width / 2, bv0], [u + width / 2, bv0], [u + width / 2, bv1], [u - width / 2, bv1]]], at(0.004)));
      rods.push(transform(toMesh(manifold().Manifold.cylinder(width + 0.3, 0.04, 0.04, 8, true).rotate(0, 90, 0).translate(u, top + 0.04, w)), plan.frame.matrix));
      lights.push({ plan, from: u - width / 2 - 0.25, to: u + width / 2 + 0.25, v: top + 0.5, back: ctx.spec.recess });
    }
  return [
    meshPart("banners", concat(cloth, "banners"), PAINTS.terracotta, false),
    meshPart("banner-marks", concat(marks, "banner marks"), PAINTS.chalk, false),
    meshPart("banner-rods", concat(rods, "banner rods"), PAINTS.graphite, false),
    ...pictureLights("banner-lights", lights),
  ];
}

/**
 * The arrival plaza's medallion inlaid round the respawn pad: two graphite rings [inner, outer radius] and a
 * terracotta diamond on the outer ring toward each door and the windows, laid 3 mm up like the route.
 * The pad's placement keeps the entire medallion clear of the route, with at least 40 cm of floor between them.
 */
export const MEDALLION = { rings: [[1.55, 1.61], [2.05, 2.13]], diamond: 0.16, segments: 64, lift: 0.003 } as const;

function medallion(ctx: RoomContext): Part[] {
  const pad = ctx.layout.props.find(slot => slot.kind === "respawnPad");
  if (!pad) throw new Error(`${ctx.layout.id}: the medallion needs the respawn pad`);
  const [cx, , cz] = pad.at, y = ctx.layout.floor.y + MEDALLION.lift, n = MEDALLION.segments;
  // Local (x, y) → world (x, floor, −y), facing up.
  const up = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, y, 0, 1] as const;
  const point = (r: number, a: number): Vec2 => [cx + r * Math.cos(a), -(cz + r * Math.sin(a))];
  const rings: MeshData[] = [], diamonds: MeshData[] = [];
  for (const [r0, r1] of MEDALLION.rings)
    for (let k = 0; k < n; k++) {
      const [a0, a1] = [(k / n) * Math.PI * 2, ((k + 1) / n) * Math.PI * 2];
      rings.push(polygon([[point(r0, a0), point(r1, a0), point(r1, a1), point(r0, a1)]], [...up]));
    }
  const [, outer] = MEDALLION.rings[1]!, s = MEDALLION.diamond;
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2, [dx, dz] = [Math.cos(a), Math.sin(a)], r = outer + s + 0.08;
    diamonds.push(polygon([[point(r - s, a), [cx + dx * r - dz * s * 0.6, -(cz + dz * r + dx * s * 0.6)], point(r + s, a), [cx + dx * r + dz * s * 0.6, -(cz + dz * r - dx * s * 0.6)]]], [...up]));
  }
  return [meshPart("medallion", concat(rings, "medallion"), PAINTS.graphite), meshPart("medallion-diamonds", concat(diamonds, "medallion diamonds"), PAINTS.terracotta)];
}

/** The waiting benches' middle, before the departures board: the plaza's one warm pool. */
const WAITING = [-3.4, 6.2] as const;

const ARRIVALS: RoomRecipe = {
  layout: "ARRIVALS",
  wallField: "wall-field",
  floor: "floor-terrace",
  bands: stationBands(10.1),
  structureTop: 10.1,
  pilasterEvery: 5.5,
  arcade: { pier: WALL.pier, spring: 6.7, base: 2.2, recess: WALL.recess, thickness: WALL.thickness, bevel: BEVEL },
  sunshade: (_plan, bay) => transomHeights(bay)[0],
  landmark: () => [],
  // Narrow ochre routes (room.ts paints them), so the way leads without shouting; the lit door heads say where it goes.
  // Laylight banks hang by the Earth windows and over the plaza's way from the Transfer door to the Garden's, so the
  // lit deck is the way a captain walks and the banner walls stay quieter.
  dressing: ctx => {
    const { floor, ceiling } = ctx.layout;
    return [...medallion(ctx), ...banners(ctx), ...doorSurrounds(ctx, "DOOR_HEAD"),
      ...laylights("laylights", [[7.6, -7.4], [7.6, 0], [7.6, 7.4], [0.6, -8], [0.6, 7]], floor.y + ceiling, false, 3.5, "LAYLIGHT_BANK"),
      ...workLamps("waiting-spot", [WAITING], floor.y, ceiling, 6.2, "HIGH_BAY_SPOT")];
  },
};

export function generateArrivals(): AssetDocument {
  return buildRoom([ARRIVALS, linkRecipe("arrivals-terrace", "floor-terrace", { every: 4, spring: 3.2, base: 1 })]);
}
