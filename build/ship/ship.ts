// Exterior modules only: cabin geometry is independently assembled from reusable local room and helm packs.
import { SHIP_MODELS } from "../../src/shared/content";
import type { AssetDocument } from "../core/mesh";
import { drawingLodDocuments } from "../core/drawing-lod";
import type { HullDesign } from "./parts";
import { shipModules } from "./modules";
import { WAYFARER } from "./hulls/wayfarer";
import { VOYAGER } from "./hulls/voyager";
import { PIONEER } from "./hulls/pioneer";
import { PATHFINDER } from "./hulls/pathfinder";

const HULLS: Readonly<Record<string, { design: HullDesign }>> = {
  WAYFARER: { design: WAYFARER },
  VOYAGER: { design: VOYAGER },
  PIONEER: { design: PIONEER },
  PATHFINDER: { design: PATHFINDER },
};

export function generateShips(): AssetDocument[] {
  for (const hull of SHIP_MODELS) {
    const design = HULLS[hull.id]?.design;
    if (!design) throw new Error(`generateShips: no design for hull ${hull.id}`);
    for (const [slot, variant] of Object.entries(hull.parts))
      if (design.variants[slot as keyof typeof hull.parts] !== variant)
        throw new Error(`generateShips: ${hull.id}'s ${slot} is ${variant} in content/ships.ts, ${design.variants[slot as keyof typeof hull.parts]} in its design`);
  }
  const documents = Object.values(HULLS).flatMap(({ design }) => shipModules(design));
  return [...documents, ...documents.flatMap(document => drawingLodDocuments(document).slice(1))];
}

