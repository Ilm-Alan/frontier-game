// Sundown's High Room (SUNDOWN_HIGH_ROOM) and the open arch from The Long Bar (SUNDOWN_VIP_LINK). Walter Ives's
// private card salon overlooks the glowing orange north thermal radiator sails through three arched viewports;
// Henrietta Luo keeps her office in the north-west corner, at her counting desk on its own carpet; and the south
// archway looks straight back into The Long Bar past Tiny Bello.
// Its light: cool sky laylights by the north radiator viewports, a warm focused pool on Walter's high table, a warm
// pendant over Henrietta's desk, picture lights on varied heliophysics prints, and amber door headers framing the arch.
import { concat, type AssetDocument, type MeshData, type Part } from "../../core/mesh";
import type { Mat4, Vec2 } from "../../core/types";
import { laylights, workLamps } from "../industry";
import { made, meshPart, PAINTS } from "../../core/paint";
import { polygon } from "../../core/primitives";
import { CASHIER_DESK, HIGH_TABLE } from "../../../src/shared/sundown";
import { buildRoom, type RoomContext, type RoomRecipe } from "../room";
import { BEVEL, doorSurrounds, linkRecipe, stationBands } from "./common";
import { observatoryPrints } from "./sundown-art";
import { WALL } from "../wall";

const CARPET = made("rough", "crimson", 0.34);

/**
 * An inlaid brass-bordered crimson carpet centred on (cx, cz), its field `hw` by `hd` metres either side: Walter
 * Ives's under his high table, Henrietta's under her office.
 */
function carpet(ctx: RoomContext, name: string, [cx, cz]: readonly [number, number], hw: number, hd: number): Part[] {
  const plane = (y: number): Mat4 => [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, y, 0, 1];
  const quad = (x0: number, z0: number, x1: number, z1: number): Vec2[] => [
    [x0, -z1], [x1, -z1], [x1, -z0], [x0, -z0],
  ];
  const frame = (hw0: number, hd0: number, hw1: number, hd1: number, y: number): MeshData[] => {
    const m = plane(y);
    return [
      polygon([quad(cx - hw1, cz - hd1, cx + hw1, cz - hd0)], m),
      polygon([quad(cx - hw1, cz + hd0, cx + hw1, cz + hd1)], m),
      polygon([quad(cx - hw1, cz - hd0, cx - hw0, cz + hd0)], m),
      polygon([quad(cx + hw0, cz - hd0, cx + hw1, cz + hd0)], m),
    ];
  };
  const y0 = ctx.layout.floor.y + 0.004;
  const field: MeshData[] = [polygon([quad(cx - hw, cz - hd, cx + hw, cz + hd)], plane(y0))];
  const border: MeshData[] = [
    ...frame(hw, hd, hw + 0.16, hd + 0.16, y0),
    ...frame(hw - 0.18, hd - 0.18, hw - 0.1, hd - 0.1, y0 + 0.002),
  ];
  return [
    meshPart(`${name}-carpet-field`, concat(field, `${name} carpet field`), CARPET),
    meshPart(`${name}-carpet-border`, concat(border, `${name} carpet border`), PAINTS.brass),
  ];
}

const HIGH_ROOM_RECIPE: RoomRecipe = {
  layout: "SUNDOWN_HIGH_ROOM",
  wallField: "wall-field",
  floor: "floor-terrace",
  bands: stationBands(6.9),
  structureTop: 6.9,
  pilasterEvery: 4.5,
  arcade: { pier: WALL.pier, spring: 4.9, base: 1.8, recess: WALL.recess, thickness: WALL.thickness, bevel: BEVEL },
  landmark: ctx => [
    ...carpet(ctx, "salon", HIGH_TABLE, 2.84, 2.39),
    // Henrietta's office: her desk, her chair behind it and the captain's side in front.
    ...carpet(ctx, "office", [CASHIER_DESK.x, CASHIER_DESK.z - 0.3], 1.9, 1.6),
  ],
  dressing: ctx => {
    const { floor, ceiling } = ctx.layout;
    return [
      ...doorSurrounds(ctx, "DOOR_HEAD_AMBER"),
      ...observatoryPrints(ctx, { prefix: "salon-print", width: 1.6, height: 1.12, centerY: 2.95, variantOffset: 1, include: () => true }),
      // Cool sky-blue laylights by the north radiator viewports so Walter's table reads as the room's warm island.
      ...laylights("high-laylights", [[-16.5, -20.2], [-10.0, -20.2]], floor.y + ceiling, true, 0.9, "LAYLIGHT"),
      // Warm pendant over Henrietta Luo's desk and a focused warm spot over Walter Ives's high table.
      ...workLamps("high-pendants", [[CASHIER_DESK.x, CASHIER_DESK.z]], floor.y, ceiling, 3.8, "BENCH_PENDANT"),
      ...workLamps("high-spot", [HIGH_TABLE], floor.y, ceiling, 5.2, "HIGH_BAY_SPOT"),
    ];
  },
};

export function generateSundownHighRoom(): AssetDocument {
  const vip = linkRecipe("SUNDOWN_VIP_LINK", "floor-terrace", { every: 3.0, spring: 3.2, base: 1.2 });
  return buildRoom([
    HIGH_ROOM_RECIPE,
    // Amber door headers at z = -10 & -12 light the arch's threshold from both rooms.
    { ...vip, dressing: ctx => doorSurrounds(ctx, "DOOR_HEAD_AMBER") },
  ]);
}
