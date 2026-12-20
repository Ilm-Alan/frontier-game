// Sundown's Sun Deck (SUNDOWN_SUN_DECK): the pressurized orbital arrival concourse and solar observatory. The
// transporter pad sits inside an inlaid brass-and-terracotta Sun Medallion facing west straight through the grand
// archway into The Long Bar; on the south wall a protruding 12 m glazed Sun Cupola under an overhead skylight frames
// the blazing 54° half-set sun behind Ruth Calloway's equatorial solar refractor telescope and reclining observatory
// chairs; the east windows look out onto the orbital docking berths and waiting ships; the north windows overlook the
// glowing heat-rejection radiator sails; and cooling racks fill the north-west corner.
// Its light: crisp golden sunlight through the cupola and skylight, cool sky-blue laylight banks over the arrival
// concourse, warm spots on Anselme's welcome podium, Ruth's telescope and the cooling service bay, warm pendants over
// the flanking observatory loungers, picture lights on the heliophysics gallery plates, and an amber door head over
// the grand portal to The Long Bar.
import { concat, type AssetDocument, type MeshData, type Part } from "../../core/mesh";
import type { Vec2 } from "../../core/types";
import { laylights, workLamps } from "../industry";
import { meshPart, PAINTS } from "../../core/paint";
import { polygon } from "../../core/primitives";
import { buildRoom, type RoomContext, type RoomRecipe } from "../room";
import { BEVEL, doorSurrounds, stationBands } from "./common";
import { observatoryPrints } from "./sundown-art";
import { WALL } from "../wall";

/** Inlaid Sun Medallion around the arrival transporter pad: concentric graphite & terracotta rings with eight solar rays. */
function sunMedallion(ctx: RoomContext): Part[] {
  const pad = ctx.layout.props.find(slot => slot.kind === "respawnPad");
  if (!pad) return [];
  const [cx, , cz] = pad.at, y = ctx.layout.floor.y + 0.004, n = 48;
  const up = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, y, 0, 1] as const;
  const pt = (r: number, a: number): Vec2 => [cx + r * Math.cos(a), -(cz + r * Math.sin(a))];
  const rings: MeshData[] = [], rays: MeshData[] = [];
  for (const [r0, r1] of [[1.52, 1.62], [2.15, 2.26]] as const) {
    for (let k = 0; k < n; k++) {
      const a0 = (k / n) * Math.PI * 2, a1 = ((k + 1) / n) * Math.PI * 2;
      rings.push(polygon([[pt(r0, a0), pt(r1, a0), pt(r1, a1), pt(r0, a1)]], [...up]));
    }
  }
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4, da = 0.045, r0 = 2.34, r1 = k % 2 === 0 ? 2.78 : 2.6;
    rays.push(polygon([[pt(r0, a - da), pt(r1, a), pt(r0, a + da)]], [...up]));
  }
  return [
    meshPart("medallion-rings", concat(rings, "medallion rings"), PAINTS.graphite),
    meshPart("medallion-rays", concat(rays, "medallion rays"), PAINTS.terracotta),
  ];
}

const SUN_DECK_RECIPE: RoomRecipe = {
  layout: "SUNDOWN_SUN_DECK",
  wallField: "wall-field",
  floor: "floor-terrace",
  bands: stationBands(9.6),
  structureTop: 9.6,
  pilasterEvery: 5.0,
  arcade: { pier: WALL.pier, spring: 6.4, base: 2.0, recess: WALL.recess, thickness: WALL.thickness, bevel: BEVEL },
  landmark: ctx => sunMedallion(ctx),
  dressing: ctx => {
    const { floor, ceiling } = ctx.layout;
    return [
      ...doorSurrounds(ctx, "DOOR_HEAD_AMBER"),
      ...observatoryPrints(ctx, {
        prefix: "deck-print",
        width: 1.85,
        height: 1.28,
        centerY: 3.3,
        variantOffset: 0,
        // Keep the NW service alcove clear of gallery art.
        include: (side, u) => !(side === "west" && u < -7) && !(side === "north" && u < 12),
      }),
      // Cool sky-blue laylight banks along the northern arrival concourse and east windows (clear of the south skylight).
      ...laylights("deck-laylights", [[16.5, -12.5], [16.5, -6.5], [22.2, -9.5]], floor.y + ceiling, true, 1.8, "LAYLIGHT_BANK"),
      // Warm hero spots over Anselme's welcome podium, Ruth's telescope dais, and the NW cooling service bay.
      ...workLamps("deck-spots", [[12.5, -2.5], [16.0, 4.4], [9.4, -14.8]], floor.y, ceiling, 6.2, "HIGH_BAY_SPOT"),
      // Warm lounge pendants over the flanking observatory recliner bays (also lifts the SE & SW corners warmly).
      ...workLamps("deck-lounger-pendants", [[10.8, 5.4], [22.2, 5.4]], floor.y, ceiling, 4.4, "BENCH_PENDANT"),
    ];
  },
};

export function generateSundownSunDeck(): AssetDocument {
  return buildRoom([SUN_DECK_RECIPE]);
}
