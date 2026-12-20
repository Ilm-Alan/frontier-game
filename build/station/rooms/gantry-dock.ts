// Gantry Works' dock office: station arcades, laylights by the windows, a warm pool on the clerk's desk and a picture
// light on the manifest board behind it, icon boards and an open apron between pad and staff.
// A working dock: its poster, and the wear its traffic has laid (every mark names its cause).
import type { AssetDocument } from "../../core/mesh";
import type { Vec3 } from "../../core/types";
import { DECAL_ONTO, type PackDecal } from "../../../src/engine/pack-format";
import { artName } from "../../../src/shared/art";
import type { RoomLayout } from "../../../src/shared/world";
import { floorDecal, rounded, wallDecal } from "../decals";
import { buildRoom } from "../room";
import { polylineLegs, routeLegs } from "./common";
import { yardRecipe } from "./yard";
import { officeLamps, receivingDock } from "../dock-dressing";
import { WALL } from "../wall";

/**
 * Gantry Works' recruitment poster in the west wall's blind arch south of the middle pier, 1 × 1.5 m, on the recess
 * back: its centre stands there, so it holds its arch open. It stands 0.25 m above the plan's 1.8 m centre so its foot
 * clears the arch's 1.2 m sill, which would otherwise fold its last 0.15 m over the sill's top.
 */
const POSTER: PackDecal = {
  center: [-11 - WALL.recess, 2.05, 2.5], u: [0, 0, -1], v: [0, 1, 0], half: [0.5, 0.75, 0.05], onto: DECAL_ONTO.wall, feather: 0,
  mark: { kind: "image", image: artName("decal", "GANTRY_WORKS_POSTER"), opacity: 1, rough: 0.6 },
};

/** dockDesk's enamel work surface (dock-fittings.ts): its top's slab from 1.02 to 1.15 m. */
const DESK_TOP = { from: 1.02, to: 1.15 } as const;

/** The wear the Gantry dock's traffic lays, from its layout (content/zones/gantry-works.ts). */
function dockWear(layout: RoomLayout): PackDecal[] {
  const { floor } = layout;
  // Feet: arrivals walk from the pad to the desk along the ochre routes; soles polish a band 1.4 m wide about each.
  const feet = routeLegs(layout, 1.4).map(([x0, z0, x1, z1]) => floorDecal([x0, z0, x1, z1], floor.y, 0.05, DECAL_ONTO.floor, 0.4,
    { kind: "wear", cause: "feet", shape: rounded(Math.max(x1 - x0, z1 - z0), Math.min(x1 - x0, z1 - z0), 0.5), amount: 0.8 }));
  // Carts: pallets come in from the Receiving Floor's door, roll north over the weigh bridge (its top takes the tracks
  // too), on up the apron and turn east to the pallet bay north of the stacks: the lane the room's views look along.
  const doorway = layout.walls.south.openings.find(opening => opening.to === "GANTRY_RECEIVING")!;
  const [sx, sz] = [doorway.along, floor.maxZ];
  const lane = polylineLegs([[sx, sz], [sx, -5], [6.6, -5]], 1.4, `${layout.id} cart lane`).map(([x0, z0, x1, z1]) =>
    floorDecal([x0, z0, x1, z1], floor.y + 0.1, 0.15, DECAL_ONTO.floor | DECAL_ONTO.object, 0.2,
      { kind: "wear", cause: "carts", shape: rounded(Math.max(x1 - x0, z1 - z0), Math.min(x1 - x0, z1 - z0), 0.1), amount: 1 }));
  // Carts: turning in at the door, pallet corners scuff the south wall's kick either side of its jambs.
  const scuffs = [-1, 1].map(s => wallDecal([sx + s * (doorway.width / 2 + 0.4), floor.y + 0.25, floor.maxZ - 0.03], [-1, 0, 0], [0.4, 0.25, 0.1],
    DECAL_ONTO.wall | DECAL_ONTO.object, 0.1, { kind: "wear", cause: "carts", shape: rounded(0.8, 0.5, 0.05), amount: 1 }));
  // Hands: the clerk and every arrival lean on the desk's front edge (it faces west): forearms and palms burnish a band
  // 0.12 m down its front face and 0.14 m back across its top.
  const desk = layout.props.find(slot => slot.kind === "dockDesk")!;
  const front: Vec3 = [desk.at[0] - desk.footprint[2] / 2, floor.y + DESK_TOP.to - 0.06, desk.at[2]];
  const hands = wallDecal(front, [0, 0, 1], [1.6, 0.08, 0.14], DECAL_ONTO.object, 0.04,
    { kind: "wear", cause: "hands", shape: rounded(3.2, 0.16, 0.04), amount: 1 });
  return [...feet, ...lane, ...scuffs, hands];
}

export function generateGantryDock(): AssetDocument {
  const recipe = yardRecipe("GANTRY_DOCK", 6.2, 4.6, 3.6);
  return buildRoom([{
    ...recipe,
    dressing: ctx => {
      ctx.decals.push(POSTER, ...dockWear(ctx.layout));
      return [
        ...recipe.dressing(ctx),
        ...receivingDock(ctx),
        // The hoist's runway hangs down the middle bay, the pipe run across the south.
        ...officeLamps(ctx, [-8.8, -4.4, 4.4, 8.8], [[-4.4, 1.6]]),
      ];
    },
  }]);
}
