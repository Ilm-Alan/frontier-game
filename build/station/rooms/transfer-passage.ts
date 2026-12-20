// The Transfer Passage and the berth link: the link between the hub and the spokes, with the berth link
// opening east off it to Observation and the Passage's Earth window framed at the link's end. The
// Passage holds a bench between two planted troughs, under two hanging light troughs pooling warm light along its route;
// the link ends in a window seat onto Earth behind a rail, a small tree in the corner and a status screen.
import type { AnchorSpec, AssetDocument, MeshData, Part } from "../../core/mesh";
import { concat, transform } from "../../core/mesh";
import { toMesh } from "../../core/manifold";
import { lamp, meshPart, PAINTS } from "../../core/paint";
import { block } from "../../core/primitives";
import { toWorld, type WallPlan } from "../wall-plan";
import { trough, troughMeshes, troughParts, type Planting } from "../troughs";
import { buildRoom, type RoomContext, type RoomRecipe } from "../room";
import { BEVEL, linkRecipe, stationBands } from "./common";
import { WALL } from "../wall";

/** The Passage's planting: smaller mounds, closer, than the Garden's, a curtain of strands, smooth at arm's length. */
const PLANTING: Planting = { clump: [0.42, 0.16], spacing: 0.8, trail: 1.35, strands: 0.42, fine: 0.18 };

/** A planted trough on the sill of each blind arch of `plan` listed in `bays` (the Garden's troughs, in the station's corridors). */
function troughs(ctx: RoomContext, plan: WallPlan, bays: readonly number[]): Part[] {
  const out = troughMeshes();
  for (const i of bays) {
    const { arch, window } = plan.bays[i]!;
    if (window) throw new Error(`${ctx.layout.id}: a trough needs a blind arch, not bay ${i} of the ${plan.frame.side} wall`);
    trough(out, plan, arch, ctx.spec.recess, PLANTING, `${plan.frame.side}:${i}`, ctx.rng(`trough-${plan.frame.side}-${i}`));
  }
  return troughParts(out, `troughs-${plan.frame.side}`);
}

/** A sign face stands this far off its plate. */
const SIGN = { proud: 0.045 } as const;
const facing = (yaw: number): [number, number, number, number] => [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];

/**
 * Two light troughs hung down the Passage's middle (z −16): a graphite channel on two rods from the ceiling with a warm
 * face underneath (catalogue TROUGH), so each half of the corridor has a warm pool and it reads lit at the level of the
 * rooms it joins, not only at its ends. Each face's length follows the route, with `bottom` above the floor.
 */
const LIGHT_TROUGHS = { at: [-14, -18], length: 2, width: 0.16, bottom: 4.8, housing: { width: 0.34, height: 0.18 } } as const;

function lightTroughs(ctx: RoomContext): Part[] {
  const { floor, ceiling } = ctx.layout;
  const { length, width, bottom, housing } = LIGHT_TROUGHS;
  const y = floor.y + bottom, top = floor.y + ceiling;
  const shades: MeshData[] = [], faces: MeshData[] = [];
  for (const z of LIGHT_TROUGHS.at) {
    const channel = block([-housing.width / 2, y + 0.02, z - length / 2 - 0.08], [housing.width / 2, y + 0.02 + housing.height, z + length / 2 + 0.08], 0.03);
    const rods = [-1, 1].map(s => block([-0.025, y + housing.height, z + s * (length / 2 - 0.2) - 0.025], [0.025, top, z + s * (length / 2 - 0.2) + 0.025], 0.008));
    shades.push(toMesh(rods.reduce((solid, rod) => solid.add(rod), channel)));
    faces.push(toMesh(block([-width / 2, y, z - length / 2], [width / 2, y + 0.03, z + length / 2], 0.005)));
  }
  return [
    meshPart("light-trough-shades", concat(shades, "light troughs"), PAINTS.graphite, false),
    lamp("light-trough-glow", concat(faces, "light trough faces"), "TROUGH"),
  ];
}

const PASSAGE: RoomRecipe = {
  layout: "TRANSFER_PASSAGE",
  wallField: "wall-field",
  floor: "floor-deck",
  bands: stationBands(5.45),
  structureTop: 5.45,
  pilasterEvery: 4,
  arcade: { pier: WALL.pier, spring: 3.6, base: 1.2, recess: WALL.recess, thickness: WALL.thickness, bevel: BEVEL },
  landmark: () => [],
  dressing: ctx => [
    ...troughs(ctx, ctx.plans.find(plan => plan.frame.side === "west")!, [0, 1]),
    ...lightTroughs(ctx),
  ],
};

/** The berth link's status screen, in its south blind arch, on a graphite plate at the back of the recess. */
function statusBoard(ctx: RoomContext): { parts: Part[]; anchors: AnchorSpec[] } {
  const plan = ctx.plans.find(candidate => candidate.frame.side === "south")!;
  const { arch } = plan.bays[0]!;
  const u = (arch.from + arch.to) / 2, w = ctx.spec.recess - 0.03;
  const [pw, ph, v] = [2, 1.15, arch.spring - 0.55];
  const board = transform(toMesh(block([u - pw / 2, v - ph / 2, w - 0.02], [u + pw / 2, v + ph / 2, w + 0.03], 0.012)), plan.frame.matrix);
  const position = toWorld(plan.frame, [u, v, w - 0.02 - SIGN.proud / 3]);
  return {
    parts: [meshPart("boards", concat([board], "boards"), PAINTS.graphite)],
    anchors: [{ name: `screen-${ctx.layout.id}-status`, position, rotation: facing(Math.PI),
      extras: { anchor: "screen", screen: "STATUS", width: pw - 0.16, height: ph - 0.14 } }],
  };
}

export function generateTransferPassage(): AssetDocument {
  const link = linkRecipe("transfer-berth", "floor-deck", { every: 6, spring: 3.2, base: 1 });
  return buildRoom([PASSAGE, {
    ...link,
    dressing: ctx => [...link.dressing(ctx), ...statusBoard(ctx).parts],
    anchors: ctx => statusBoard(ctx).anchors,
  }]);
}
