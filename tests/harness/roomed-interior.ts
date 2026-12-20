import { attachmentOptions, interiorBlockers, starterInterior, type ShipInterior } from "../../src/shared/interior";
import { SHIP_STOCK, STARTER_ROOM } from "../../src/shared/content";

/** The starter interior with its Lounge seated at a doorway, for scenarios that require a placed room. */
export function roomedInterior(): ShipInterior {
  const draft = starterInterior();
  for (const option of attachmentOptions(draft, STARTER_ROOM, 0)) {
    const interior: ShipInterior = { ...draft, rooms: draft.rooms.map(r => r.design === STARTER_ROOM ? { ...r, placement: option.placement } : r) };
    if (interiorBlockers(interior, { capacity: SHIP_STOCK.capacity }).length === 0) return interior;
  }
  throw new Error(`No ${STARTER_ROOM} attachment for the starter interior`);
}
