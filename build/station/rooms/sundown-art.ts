// Curated golden-age framed heliophysics & Sunward Line gallery plates for Sundown's arched blind wall niches.
// Cycles four distinct geometric compositions (Half-Sun Horizon, Heliocentric Orbit Chart, Solar Corona Eclipse,
// Sunward Line Transit) so no room repeats the same artwork down its arcade.
import { manifold, toMesh } from "../../core/manifold";
import { concat, multiply, transform, type MeshData, type Part } from "../../core/mesh";
import { flat, made, meshPart, PAINTS } from "../../core/paint";
import { block } from "../../space/faraday-kit";
import { hoop } from "../../space/depot-kit";
import { pictureLights, type PictureLight } from "../industry";
import type { RoomContext } from "../room";

const SKY_SLATE = made("matte", "slate", 0.3);
const DEEP_SPACE = made("matte", "graphite", 0.16);
const HORIZON_WOOD = flat("wood", 0.24);
const SUN_GOLD = made("matte", "ochre", 0.86);
const CORONA_TERRACOTTA = made("matte", "terracotta", 0.58);
const CREAM_CARD = made("matte", "chalk", 0.82);

export interface GalleryFilter {
  prefix: string;
  width: number;
  height: number;
  centerY: number;
  variantOffset?: number;
  include: (side: string, u: number) => boolean;
}

/** Framed heliophysics & transit plates hung inside qualifying blind wall arches under warm picture lights. */
export function observatoryPrints(ctx: RoomContext, opts: GalleryFilter): Part[] {
  const { Manifold } = manifold();
  const frames: MeshData[] = [], darkBg: MeshData[] = [], slateBg: MeshData[] = [];
  const terracotta: MeshData[] = [], gold: MeshData[] = [], cream: MeshData[] = [], wood: MeshData[] = [];
  const lights: PictureLight[] = [];
  const { width: w, height: h, centerY: v, prefix } = opts;
  let index = opts.variantOffset ?? 0;

  for (const plan of ctx.plans) {
    for (const bay of plan.bays) {
      if (bay.window || bay.arch.to - bay.arch.from < 2.2) continue;
      const u = (bay.arch.from + bay.arch.to) / 2;
      if (!opts.include(plan.frame.side, u)) continue;
      const back = ctx.spec.recess - 0.02;
      const m = multiply(plan.frame.matrix, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, u, v, back, 1]);
      const add = (bag: MeshData[], solid: ReturnType<typeof block>) => bag.push(transform(toMesh(solid), m));

      // Brass outer gallery frame + cream mat inset (wall-local -z faces into the room).
      add(frames, block([-w / 2 - 0.07, -h / 2 - 0.07, -0.055], [w / 2 + 0.07, h / 2 + 0.07, 0.012], 0.015)
        .subtract(block([-w / 2, -h / 2, -0.1], [w / 2, h / 2, 0.1], 0)));
      const iw = w - 0.14, ih = h - 0.14;
      add(cream, block([-w / 2, -h / 2, -0.032], [w / 2, h / 2, -0.004], 0)
        .subtract(block([-iw / 2, -ih / 2, -0.06], [iw / 2, ih / 2, 0.06], 0)));

      const variant = index++ % 4;
      if (variant === 0) {
        // Plate 0: Half-Sun over Chromosphere Horizon.
        const hh = -ih / 2 + ih * 0.34, r = ih * 0.32;
        add(slateBg, block([-iw / 2, hh + 0.002, -0.012], [iw / 2, ih / 2, 0.004], 0));
        add(wood, block([-iw / 2, -ih / 2, -0.012], [iw / 2, hh - 0.002, 0.004], 0));
        add(terracotta, block([-iw / 2 + 0.004, hh - 0.06, -0.02], [iw / 2 - 0.004, hh, -0.013], 0));
        add(gold, Manifold.cylinder(0.01, r, r, 28).translate([0, hh, -0.026])
          .intersect(block([-r - 0.05, hh + 0.002, -0.04], [r + 0.05, hh + r + 0.05, 0.01], 0)));
      } else if (variant === 1) {
        // Plate 1: Heliocentric Orbital Chart (Sol + concentric brass orbit ellipses & planet markers).
        add(darkBg, block([-iw / 2, -ih / 2, -0.012], [iw / 2, ih / 2, 0.004], 0));
        add(gold, Manifold.cylinder(0.01, ih * 0.15, ih * 0.15, 24).translate([-iw * 0.14, 0, -0.025]));
        for (const [rx, ry] of [[0.24, 0.2], [0.42, 0.34], [0.58, 0.44]] as const) {
          const ring = hoop(ih * ry - 0.012, ih * ry + 0.012, -0.022, -0.014, 32)
            .rotate([90, 0, 0]).scale([rx / ry, 1, 1]).translate([-iw * 0.08, 0, 0])
            .intersect(block([-iw / 2 + 0.01, -ih / 2 + 0.01, -0.04], [iw / 2 - 0.01, ih / 2 - 0.01, 0.01], 0));
          add(frames, ring);
        }
        add(terracotta, Manifold.cylinder(0.01, 0.05, 0.05, 16).translate([iw * 0.14, ih * 0.24, -0.027]));
        add(cream, Manifold.cylinder(0.01, 0.06, 0.06, 16).translate([iw * 0.3, -ih * 0.16, -0.027]));
      } else if (variant === 2) {
        // Plate 2: Solar Corona Eclipse (dark disc, blazing ochre corona ring & streamer spikes).
        add(slateBg, block([-iw / 2, -ih / 2, -0.012], [iw / 2, ih / 2, 0.004], 0));
        const r = ih * 0.24;
        add(gold, hoop(r * 0.92, r * 1.38, -0.021, -0.014, 32).rotate([90, 0, 0]));
        for (const deg of [0, 45, 90, 135, 180, 225, 270, 315]) {
          add(terracotta, block([-0.018, r * 1.25, -0.02], [0.018, r * 1.78, -0.013], 0).rotate([0, 0, deg]));
        }
        add(darkBg, Manifold.cylinder(0.01, r * 0.96, r * 0.96, 28).translate([0, 0, -0.029]));
      } else {
        // Plate 3: Sunward Line Transit Poster (split terracotta/slate field, rising sun arc, golden dart hull).
        add(terracotta, block([-iw / 2, -ih / 2, -0.012], [-0.002, ih / 2, 0.004], 0));
        add(slateBg, block([0.002, -ih / 2, -0.012], [iw / 2, ih / 2, 0.004], 0));
        add(wood, block([-iw / 2 + 0.005, -ih / 2 + 0.005, -0.019], [iw / 2 - 0.005, -ih / 2 + ih * 0.22, -0.013], 0));
        add(gold, Manifold.cylinder(0.01, ih * 0.26, ih * 0.26, 28).translate([iw * 0.16, ih * 0.1, -0.025])
          .intersect(block([-iw / 2 + 0.01, -ih / 2 + 0.01, -0.04], [iw / 2 - 0.01, ih / 2 - 0.01, 0.01], 0)));
        add(cream, block([-iw * 0.28, -0.028, -0.031], [iw * 0.24, 0.028, -0.023], 0).rotate([0, 0, 26]).translate([-iw * 0.04, -ih * 0.04, 0]));
      }
      lights.push({ plan, from: u - w / 2 - 0.15, to: u + w / 2 + 0.15, v: v + h / 2 + 0.3, back: ctx.spec.recess });
    }
  }

  if (!frames.length) return [];
  const out: Part[] = [meshPart(`${prefix}-frames`, concat(frames, `${prefix} frames`), PAINTS.brass, false)];
  if (darkBg.length) out.push(meshPart(`${prefix}-dark`, concat(darkBg, `${prefix} dark`), DEEP_SPACE, false));
  if (slateBg.length) out.push(meshPart(`${prefix}-slate`, concat(slateBg, `${prefix} slate`), SKY_SLATE, false));
  if (terracotta.length) out.push(meshPart(`${prefix}-terracotta`, concat(terracotta, `${prefix} terracotta`), CORONA_TERRACOTTA, false));
  if (gold.length) out.push(meshPart(`${prefix}-gold`, concat(gold, `${prefix} gold`), SUN_GOLD, false));
  if (cream.length) out.push(meshPart(`${prefix}-cream`, concat(cream, `${prefix} cream`), CREAM_CARD, false));
  if (wood.length) out.push(meshPart(`${prefix}-wood`, concat(wood, `${prefix} wood`), HORIZON_WOOD, false));
  return [...out, ...pictureLights(`${prefix}-lights`, lights)];
}
