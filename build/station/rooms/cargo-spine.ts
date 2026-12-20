// The Cargo Spine (Chapter Two): the long, low freight corridor north from the Recovery Deck to the Heavy Lift
// Bay. A belt conveyor runs down its west wall under a row of purge louvres, crates stand stacked to climb on its east
// side between arches glazed onto Earth, and four purge banks (a flush grille either side of the ochre route, a louvre
// above) cross the floor in sequence for the purge run. Cable trays and service pipes
// run its length; the Lift Bay's cranes and the Heart's warm light show through the far door.
// Its light: Earth and the sun through the east arches, a line of laylights down the route
// beside them, and the piers' warm sconces along the conveyor's quieter wall.
import { type AnchorSpec, type AssetDocument, type Part } from "../../core/mesh";
import type { RoomLayout } from "../../../src/shared/world";
import { louvre, louvreParts } from "../heavy";
import { cableTrays, hatch, laylights, panelParts, panelRecess, wallPipes, type FloorRect, type RecessPanel } from "../industry";
import { toWorld, type Bay, type WallPlan } from "../wall-plan";
import { buildRoom, type RoomContext, type RoomRecipe } from "../room";
import { BEVEL, stationBands } from "./common";
import { WALL } from "../wall";

/** The ring beam: bands and pilasters stop under it. */
const RING_BEAM = 6.3;
/** Service pipes run along both walls above the louvres and under the glazed arches' crowns. */
const PIPES_AT = 5.05;

/** The purge banks' z, south to north: one pair of floor grilles (`vent` props) at each bank in the layout. */
const ventBanks = (layout: RoomLayout): number[] => [...new Set(layout.props.filter(slot => slot.kind === "vent").map(slot => slot.at[2]))].sort((a, b) => b - a);

/** The west wall's blind bays, each with the purge bank (1-based, south first) it stands over, if one is within 2 m. */
function louvreBays(ctx: RoomContext): { plan: WallPlan; bay: Bay; bank: number | null }[] {
  const plan = ctx.plans.find(candidate => candidate.frame.side === "west")!;
  return plan.bays.filter(bay => !bay.window).map(bay => {
    const z = (bay.arch.from + bay.arch.to) / 2;
    const bank = ventBanks(ctx.layout).findIndex(at => Math.abs(at - z) < 2);
    return { plan, bay, bank: bank < 0 ? null : bank + 1 };
  });
}

/**
 * A purge louvre in each west blind arch: angled chalk slats in a graphite frame over a dark well at the recess's
 * back, from just over the sill to the spring. Every other blind arch is panelled in graphite ribs.
 */
function walls(ctx: RoomContext): Part[] {
  const { recess } = ctx.spec;
  const panels: RecessPanel[] = [];
  const louvred = louvreBays(ctx);
  const made = louvred.map(({ plan, bay }) => louvre(plan.frame.matrix, bay.arch, recess));
  for (const plan of ctx.plans)
    for (const bay of plan.bays)
      if (!bay.window && !louvred.some(entry => entry.bay === bay)) panels.push(panelRecess(plan, bay, recess));
  return [
    ...louvreParts("louvres", made),
    ...panelParts("panels", panels),
  ];
}

/**
 * Hatched floor: a threshold either side of the route inside each door, and a bay at each end of the conveyor where
 * its belt feeds on and off.
 */
function hazardFloor(ctx: RoomContext): Part[] {
  const { floor } = ctx.layout;
  const conveyor = ctx.layout.props.find(slot => slot.kind === "conveyor")!;
  const [x, , z] = conveyor.at, [w, , d] = conveyor.footprint;
  const rects: FloorRect[] = [
    ...[floor.minZ + 0.55, floor.maxZ - 1.3].flatMap(z0 => [[-1.9, z0, -0.45, z0 + 0.75], [0.45, z0, 1.9, z0 + 0.75]] as FloorRect[]),
    [x - w / 2, floor.minZ + 0.6, x + w / 2, z - d / 2 - 0.1], [x - w / 2, z + d / 2 + 0.1, x + w / 2, floor.maxZ - 0.6],
  ];
  return hatch("hazard", rects, floor.y);
}

/** Overhead: a cable tray down the east side, and a laylight down the route in each of the ceiling's bays. */
function overhead(ctx: RoomContext): Part[] {
  const { floor, ceiling } = ctx.layout, y = floor.y + ceiling - 0.9;
  return [
    ...cableTrays("trays", [{ from: [1.9, y, floor.minZ + 0.6], to: [1.9, y, floor.maxZ - 0.6] }], floor.y + ceiling),
    ...laylights("laylights", [-63.83, -59.5, -55.17, -50.83, -46.5, -42.17].map(z => [-0.4, z] as const), floor.y + ceiling, false),
  ];
}

/** A `vent` anchor at every purge grille's centre on the floor and every louvre's face, indexed by its bank. */
function ventAnchors(ctx: RoomContext): AnchorSpec[] {
  const grilles = ctx.layout.props.filter(slot => slot.kind === "vent").map((slot): AnchorSpec => ({
    name: `vent-${slot.id}`, position: slot.at, extras: { anchor: "vent", index: ventBanks(ctx.layout).indexOf(slot.at[2]) + 1 },
  }));
  const louvres = louvreBays(ctx).flatMap(({ plan, bay, bank }): AnchorSpec[] => bank === null ? [] : [{
    name: `vent-spine-louvre-${bank}`, position: toWorld(plan.frame, [(bay.arch.from + bay.arch.to) / 2, (bay.arch.sill + bay.arch.spring) / 2, 0]),
    rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], extras: { anchor: "vent", index: bank },
  }]);
  return [...grilles, ...louvres];
}

const SPINE: RoomRecipe = {
  layout: "CARGO_SPINE",
  wallField: "wall-field",
  floor: "floor-deck",
  bands: stationBands(RING_BEAM),
  structureTop: RING_BEAM,
  pilasterEvery: 4.5,
  arcade: { pier: WALL.pier, spring: 4.4, base: 1.3, recess: WALL.recess, thickness: WALL.thickness, bevel: BEVEL },
  landmark: () => [],
  dressing: ctx => [...hazardFloor(ctx), ...walls(ctx), ...wallPipes(ctx, PIPES_AT), ...overhead(ctx)],
  anchors: ventAnchors,
};

export function generateCargoSpine(): AssetDocument {
  return buildRoom([SPINE]);
}
