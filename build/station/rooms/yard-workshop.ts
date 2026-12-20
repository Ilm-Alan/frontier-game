// Ellis Yard's Workshop: Mara's bench with the hull registry on it beside her, the workshop's systems on the west wall
// console, racks of parts, a window onto Earth.
import { compose, transform, type AssetDocument } from "../../core/mesh";
import { buildRoom } from "../room";
import { yardRecipe } from "./yard";
import { homeRunner, workshopHome } from "../yard-dressing";

export function generateYardWorkshop(): AssetDocument {
  const recipe = yardRecipe("YARD_WORKSHOP", 6.2, 4.6, 3.6);
  const room = buildRoom([{ ...recipe,
    dressing: ctx => [...recipe.dressing(ctx), ...homeRunner("tea-runner", [-7.1, -10.7, -5.1, -8.3]), ...workshopHome(ctx)],
    anchors: ctx => {
      // The registry is the bench's screen, at Mara's elbow; the wall console shows the workshop's systems.
      const wall = ctx.anchors.find(anchor => anchor.name === "yard-workshop-registry-screen")!;
      if (wall.extras.anchor !== "screen") throw new Error("Ellis Yard's wall console needs its screen anchor");
      wall.extras = { ...wall.extras, screen: "STATUS" };
      const bench = ctx.anchors.find(anchor => anchor.name === "yard-workshop-bench-registry")!;
      if (bench.extras.anchor !== "screen") throw new Error("Mara's bench needs its registry screen");
      bench.extras = { ...bench.extras, screen: "REGISTRY" };
      return recipe.anchors!(ctx);
    },
  }]);
  // Stand the binding 2 mm proud of the box, including its underside: no coincident faces on the low parts tray.
  const straps = room.parts.find(part => part.name === "yard-workshop-parts-tray-straps")!;
  straps.mesh = transform(straps.mesh, compose([0, 0.002, 0]));
  return room;
}
