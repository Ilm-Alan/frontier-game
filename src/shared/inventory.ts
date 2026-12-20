import { CONTENT, item } from "./content";
import type { Stack } from "./protocol/zone";

/** Slots supplied by the built-in kitbag. */
export const BACKPACK_SLOTS = 16;
/** Equipped packs, each adding its own slots. */
export const BAG_SLOTS = 4;

/** Salvage is everything collected to sell: scrap, ore, curios. */
export function isSalvage(itemId: string): boolean {
  return CONTENT.items[itemId]?.kind === "SALVAGE";
}

export const STACKS = { SCRAP: 5, ORE: 20, CURIO: 1, TROPHY: 1, QUEST: 20, CONSUMABLE: 5 } as const;
/** How many of an item one stack holds: salvage by its category, consumables and quest items by kind (`STACKS`), the rest one. */
export function stackLimit(itemId: string): number {
  const it = CONTENT.items[itemId];
  if (!it) throw new RangeError(`unknown item ${itemId}`);
  return it.kind === "SALVAGE" ? STACKS[it.category] : it.kind === "CONSUMABLE" || it.kind === "QUEST" ? STACKS[it.kind] : 1;
}
/** Additional copies that fit, including partial stacks and empty slots. */
export function inventoryRoom(slots: readonly ({ itemId: string; count: number } | null)[], itemId: string): number {
  const limit = stackLimit(itemId);
  let room = 0;
  for (const stack of slots) {
    if (!stack) room += limit;
    else if (stack.itemId === itemId) room += Math.max(0, limit - stack.count);
  }
  return room;
}

export interface Addition { item: string; quantity: number }
/**
 * Where as much of `additions` as fits lands in `containers` (the backpack first, then each pack's slots): each tops up
 * stacks of the same item before filling empty slots in order, and what finds no room is left out. Returns copies of
 * the containers, the instance ids that received something, and how many of each addition went in (`placed`, in their
 * order); `newId` names each stack it starts.
 */
export function placeWhatFits(containers: readonly (readonly (Stack | null)[])[], additions: readonly Addition[], newId: () => string):
  { containers: (Stack | null)[][]; touched: Set<string>; placed: number[] } {
  const plan = containers.map((container) => container.map((stack) => stack && { ...stack }));
  const touched = new Set<string>();
  const placed = additions.map(({ item: itemId, quantity }) => {
    item(itemId);
    const limit = stackLimit(itemId);
    let left = quantity;
    for (const container of plan) for (const stack of container) {
      if (!left) break;
      if (!stack || stack.itemId !== itemId || stack.count >= limit) continue;
      const put = Math.min(left, limit - stack.count);
      stack.count += put;
      left -= put;
      touched.add(stack.instanceId);
    }
    for (const container of plan) for (let slot = 0; slot < container.length && left; slot++) {
      if (container[slot]) continue;
      const put = Math.min(left, limit);
      const stack: Stack = { instanceId: newId(), itemId, count: put };
      container[slot] = stack;
      left -= put;
      touched.add(stack.instanceId);
    }
    return quantity - left;
  });
  return { containers: plan, touched, placed };
}
/** `placeWhatFits`, all or nothing: throws BAGS_FULL when any addition does not fit whole. */
export function placeItems(containers: readonly (readonly (Stack | null)[])[], additions: readonly Addition[], newId: () => string):
  { containers: (Stack | null)[][]; touched: Set<string> } {
  const { containers: plan, touched, placed } = placeWhatFits(containers, additions, newId);
  if (placed.some((count, at) => count < additions[at]!.quantity)) throw new Error("BAGS_FULL");
  return { containers: plan, touched };
}
