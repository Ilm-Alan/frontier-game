// Item eligibility and offer budget shared by the authoritative trade and its inventory UI.
import type { Item } from "./content/types";

export const TRADE_STACK_CAP = 6;

/** Equipped holdings are excluded separately: only stacks in the captain's bags may enter an offer. */
export function isTradeableItem(item: Pick<Item, "kind"> | undefined): boolean {
  switch (item?.kind) {
    case "CONSUMABLE": case "BAG": case "HULL": case "BLUEPRINT": case "ROOM_BLUEPRINT": case "DECOR": case "MOOD":
    case "WEAPON": case "PART": case "MOD":
      return true;
    default:
      return false;
  }
}
