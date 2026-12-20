// Ellis Yard's common shell: calm painted cream fields, human-scale furniture islands and a boom-safe high roof.
import { type RoomRecipe } from "../room";
import { BEVEL, doorSurrounds, stationBands } from "./common";
import { WALL } from "../wall";

/** A yard room under a ring beam at `ringBeam`, its blind arches springing at `spring`, a pilaster every `pilasterEvery` bays. */
export function yardRecipe(layout: RoomRecipe["layout"], ringBeam: number, pilasterEvery: number, spring: number): RoomRecipe {
  return {
    layout, wallField: "wall-field", floor: "floor-deck", bands: stationBands(ringBeam), structureTop: ringBeam, pilasterEvery,
    arcade: { pier: WALL.pier, spring, base: 1.2, recess: WALL.recess, thickness: WALL.thickness, bevel: BEVEL },
    landmark: () => [],
    // A yard room carries no anchors of its own: its subclass adds the screens' and the bay door's.
    anchors: () => [],
    dressing: ctx => doorSurrounds({
      ...ctx, plans: ctx.plans.filter(plan => !ctx.layout.walls[plan.frame.side].openings.some(opening => opening.to === "SPACE")),
    }, "DOOR_HEAD_AMBER"),
  };
}
