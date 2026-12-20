// Ellis Yard's Berth: the arrivals and departures hall under an 11 m roof, the transporter pad by the bay door open to
// space, a hull half built on the slip, the yard's charging bays.
// Its light: the open bay is the dark; a row of laylight rafts along the window wall is the
// cool side; warm pools lie on the hull on the slip, and the pad glows itself.
import type { AssetDocument } from "../../core/mesh";
import { buildRoom } from "../room";
import { yardRecipe } from "./yard";
import { bayField, bayPortal } from "../berth";
import { laylights, workLamps } from "../industry";

/**
 * The bay stands open on a containment field (the wall's door box stops a body, the view runs clear to space), so
 * it carries the portal's jambs and beacons but no leaf.
 */
export function generateYardBerth(): AssetDocument {
  const recipe = yardRecipe("YARD_BERTH", 9.8, 6, 5.5);
  return buildRoom([{ ...recipe,
    dressing: ctx => {
      const east = ctx.plans.find(plan => plan.frame.side === "east")!;
      const slip = ctx.layout.props.find(slot => slot.kind === "hullFrame")!.at;
      return [...recipe.dressing(ctx), ...bayPortal(east, east.doors[0]!), ...bayField(east, east.doors[0]!),
        ...laylights("laylights", [[27.6, -21.2], [30.8, -21.6], [33.6, -21.6]], ctx.layout.ceiling, true, 3.5),
        ...laylights("laylights-west", [[27.6, -15.6], [27.6, -9.6]], ctx.layout.ceiling, false, 3.5),
        ...workLamps("slip-lamps", [[slip[0] - 3, slip[2]], [slip[0], slip[2]], [slip[0] + 3, slip[2]]], 0, ctx.layout.ceiling, 6.2, "HIGH_BAY_SPOT")];
    },
  }]);
}
