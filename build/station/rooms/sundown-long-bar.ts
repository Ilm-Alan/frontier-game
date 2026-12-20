// Sundown's Long Bar (SUNDOWN_LONG_BAR) and its grand Promenade Link (SUNDOWN_PROMENADE_LINK): a golden-age orbital
// lounge running thirty metres along towering arched sun windows shaded by exterior brise-soleil louvers. The fluted
// mahogany-and-brass Long Bar counter stands along the north arcade under warm hanging pendants, with Osamu's upright
// piano dais in the north-east corner, Marisol's green-baize card tables and window booths along the sun promenade,
// Pearl Broussard's Pay Dirt arcade alcove with its framed poster at the west end, and Tiny Bello's barred archway on
// the north-west wall looking into Walter Ives's High Room.
// Its light: crisp blades of low 7° sunlight under the brise-soleil louvers, cool laylight banks over the sunlit
// promenade walk, warm pendant pools over the bar counter, card tables, piano stage and arcade machines, and picture
// lights on the terracotta banners and Pearl's poster.
import { manifold, toMesh } from "../../core/manifold";
import { compose, concat, multiply, transform, type AssetDocument, type MeshData, type Part } from "../../core/mesh";
import type { Vec2 } from "../../core/types";
import { laylights, pictureLights, workLamps, type PictureLight } from "../industry";
import { meshPart, PAINTS } from "../../core/paint";
import { polygon, yawQuat } from "../../core/primitives";
import { payDirtPoster } from "../../decor/paydirt";
import { BAR, CABINET, STAGE, TABLES } from "../../../src/shared/sundown";
import { buildRoom, type RoomContext, type RoomRecipe } from "../room";
import { transomHeights } from "../kit";
import { BEVEL, doorSurrounds, linkRecipe, stationBands } from "./common";
import { WALL } from "../wall";

const BANNER = { width: 1.15, length: 3.4, above: 0.65, notch: 0.36 } as const;

/** Terracotta swallowtail lounge banners with gold half-sun rings in unobstructed blind arches. */
function loungeBanners(ctx: RoomContext): Part[] {
  const { width, length, above, notch } = BANNER;
  const circle = (r: number, u: number, v: number): Vec2[] =>
    Array.from({ length: 16 }, (_, k) => [u + r * Math.cos((k * Math.PI) / 8), v + r * Math.sin((k * Math.PI) / 8)]);
  const cloth: MeshData[] = [], marks: MeshData[] = [], rods: MeshData[] = [], lights: PictureLight[] = [];
  for (const plan of ctx.plans) {
    for (const { arch, window } of plan.bays) {
      if (window) continue;
      if (arch.to - arch.from < 2.2) continue;
      const u = (arch.from + arch.to) / 2;
      // Leave the west arcade wall for Pearl's poster, and leave the bar's center clear for the back-bar emblem.
      if (plan.frame.side === "west") continue;
      if (plan.frame.side === "north" && u > BAR.x - BAR.width / 2 - 0.5 && u < BAR.x + BAR.width / 2 + 0.5) continue;
      const top = arch.spring + above, bottom = top - length, w = ctx.spec.recess / 2;
      const at = (lift: number) => multiply(plan.frame.matrix, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, w - lift, 1]);
      cloth.push(polygon([[[u - width / 2, top], [u - width / 2, bottom], [u, bottom + notch], [u + width / 2, bottom], [u + width / 2, top]]], at(0)));
      marks.push(
        polygon([circle(0.32, u, top - 1.05), circle(0.22, u, top - 1.05).reverse()], at(0.004)),
        polygon([[[u - width / 2, bottom + notch + 0.65], [u + width / 2, bottom + notch + 0.65], [u + width / 2, bottom + notch + 0.8], [u - width / 2, bottom + notch + 0.8]]], at(0.004)),
      );
      rods.push(transform(toMesh(manifold().Manifold.cylinder(width + 0.28, 0.036, 0.036, 10, true).rotate(0, 90, 0).translate(u, top + 0.04, w)), plan.frame.matrix));
      lights.push({ plan, from: u - width / 2 - 0.2, to: u + width / 2 + 0.2, v: top + 0.45, back: ctx.spec.recess });
    }
  }
  if (!cloth.length) return [];
  return [
    meshPart("bar-banners", concat(cloth, "bar banners"), PAINTS.terracotta, false),
    meshPart("bar-banner-marks", concat(marks, "bar banner marks"), PAINTS.ochre, false),
    meshPart("bar-banner-rods", concat(rods, "bar banner rods"), PAINTS.brass, false),
    ...pictureLights("bar-banner-lights", lights),
  ];
}

/** Pearl's framed Pay Dirt poster hung on the west arcade wall beside the working cabinet under its own picture light. */
function arcadeWall(ctx: RoomContext): Part[] {
  const west = ctx.plans.find(p => p.frame.side === "west")!;
  const posterZ = CABINET[1] + 2.1;
  const poster = payDirtPoster().map(part => ({
    ...part,
    name: `pearl-poster-${part.name}`,
    mesh: transform(part.mesh, compose([ctx.layout.floor.minX - 0.002, 2.35, posterZ], yawQuat(Math.PI / 2))),
  }));
  // On the west wall, wall-local u runs along +z from floor.minZ to floor.maxZ.
  const lights = pictureLights("pearl-poster-light", [
    { plan: west, from: posterZ - 0.65, to: posterZ + 0.65, v: 3.35, back: 0 },
  ]);
  return [...poster, ...lights];
}

const LONG_BAR_RECIPE: RoomRecipe = {
  layout: "SUNDOWN_LONG_BAR",
  wallField: "wall-field",
  floor: "floor-terrace",
  bands: stationBands(8.8),
  structureTop: 8.8,
  pilasterEvery: 5.0,
  arcade: { pier: WALL.pier, spring: 6.1, base: 2.0, recess: WALL.recess, thickness: WALL.thickness, bevel: BEVEL },
  // Exterior brise-soleil shades the upper glazing of the south sun promenade so sunlight lies as crisp golden pools.
  sunshade: (_plan, bay) => transomHeights(bay)[0],
  landmark: ctx => arcadeWall(ctx),
  dressing: ctx => {
    const { floor, ceiling } = ctx.layout;
    const barPendants: [number, number][] = [-12.2, -10.3, -4.7, -2.8].map(x => [x, BAR.z]);
    return [
      ...doorSurrounds(ctx, "DOOR_HEAD_AMBER"),
      ...loungeBanners(ctx),
      // Cool sky-blue laylight banks over the sunlit south promenade walk, keeping the bar & card tables the warm side.
      ...laylights("bar-laylights", [[-18.0, 3.6], [-10.0, 3.6], [-2.0, 3.6]], floor.y + ceiling, true, 1.8, "LAYLIGHT_BANK"),
      // Warm hanging pendants hung cleanly over the bar counter (well above climb height & framing the Half-Sun sign), card tables, and arcade.
      ...workLamps("bar-pendants", barPendants, floor.y, ceiling, 3.65, "BENCH_PENDANT"),
      ...workLamps("table-pendants", [...TABLES, [CABINET[0] + 1.4, CABINET[1] - 0.4]], floor.y, ceiling, 4.1, "BENCH_PENDANT"),
      // Warm hero spots on Osamu's piano dais and Tiny Bello's barred VIP archway.
      ...workLamps("bar-spots", [[STAGE.x, STAGE.z + 0.8], [-19.0, -7.8]], floor.y, ceiling, 6.0, "HIGH_BAY_SPOT"),
    ];
  },
};

export function generateSundownLongBar(): AssetDocument {
  return buildRoom([
    LONG_BAR_RECIPE,
    linkRecipe("SUNDOWN_PROMENADE_LINK", "floor-terrace", { every: 3.5, spring: 4.0, base: 1.5 }),
  ]);
}
