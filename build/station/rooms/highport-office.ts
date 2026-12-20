// Lunar Highport's harbour office: station arcades, laylights by the windows over an open apron between pad and staff,
// a warm pool on the listening desk and the south receiver, a picture light on the star plot behind the desk, and icon
// boards.
import type { AssetDocument } from "../../core/mesh";
import { buildRoom } from "../room";
import { yardRecipe } from "./yard";
import { officeLamps, signalArchive } from "../dock-dressing";

export function generateHighportOffice(): AssetDocument {
  const recipe = yardRecipe("HIGHPORT_OFFICE", 6.2, 4.6, 3.6);
  return buildRoom([{
    ...recipe,
    dressing: ctx => [
      ...recipe.dressing(ctx),
      ...signalArchive(ctx),
      // The feed bundle hangs down the east bay; a second pool falls down the south receiver's face.
      ...officeLamps(ctx, [-8.8, -4.4, 0, 4.4], [[-4.4, 1.6]], [[4, 7.4]]),
    ],
  }]);
}
