// What the ship generators read of content (src/shared/content, content/), for their packs' keys (build/core/pack-key.ts).
import type { PackReads } from "../core/pack-key";
import { CONTENT, SHIP_MODELS, type DecorItem } from "../../src/shared/content";
import { interiorPackId, interiorRoot, type InteriorPart } from "../../src/shared/interior";

/** One modular interior pack: its design (the room definition, its styles) and the items its default style places, which its walls are built round. */
export function interiorReads(part: InteriorPart): PackReads {
  const definition = CONTENT.rooms[part.design];
  const placed = [...new Set(definition?.styles[0]?.placements.map(placement => placement.item) ?? [])].sort().map(id => CONTENT.items[id]);
  return { "CONTENT.items": placed, "CONTENT.rooms": definition, interiorPartLayout: definition, interiorPackId: interiorPackId(part), interiorRoot: interiorRoot(part) };
}

/** One recipe item's pack (build/ship/interiors/items.ts): the item. */
export const decorItemReads = (item: DecorItem): PackReads => ({ "CONTENT.items": item });

/** The ship pack: every hull model. */
export const shipReads = (): PackReads => ({ SHIP_MODELS });

/** The dev haul lineup (build/preview/haul-lineup.ts): the hull models and each hull's livery. */
export const haulLineupReads = (): PackReads => ({ ...shipReads(), "CONTENT.ships": { WAYFARER: CONTENT.ships.WAYFARER?.parts } });
