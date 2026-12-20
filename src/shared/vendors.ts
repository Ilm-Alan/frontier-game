// Credits and vendors: universal resale values, specialty stock and recent recoverable sales.
// Credits are the only currency.
import { CONTENT, type Item } from "./content";
import { budgetLevel } from "./gear";
import { isSalvage } from "./inventory";
import { gearShelfPrice, INCOME } from "./rules";

/** Recoverable non-salvage sales retained for the player, newest first. */
export const BUYBACK_SLOTS = 5;

/**
 * An item's shelf price, sold or not: its authored price (what every shop asks, or would ask for a find no shelf sells),
 * or a piece of gear's at its budget level when none is authored; null for salvage, quest items (a shelf that sells one
 * never buys it back) and the unlocks no captain ever carries.
 */
export function shelfPrice(it: Item): number | null {
  if (it.kind === "QUEST") return null;
  if ("price" in it && it.price !== undefined) return it.price;
  return it.kind === "WEAPON" || it.kind === "PART" || it.kind === "MOD" ? gearShelfPrice(budgetLevel(it)) : null;
}
/**
 * Credits a shop sells an item for, the same at every shop that stocks it: its authored price (hours of income at the
 * level it is pitched); null when none is authored.
 */
export function itemPrice(itemId: string): number | null {
  const it = CONTENT.items[itemId];
  if (!it) throw new RangeError(`unknown item ${itemId}`);
  return "price" in it && it.price !== undefined ? it.price : null;
}
/** The credits a stack of salvage is worth (non-salvage items count nothing). */
export function salvageValue(items: readonly { item: string; quantity: number }[]): number {
  return items.reduce((sum, { item, quantity }) => sum + (isSalvage(item) ? sellPrice(item)! * quantity : 0), 0);
}
/** Every merchant buys every sellable item at the same resale value. */
export function vendorBuys(vendorId: string, itemId: string): boolean {
  return !!CONTENT.vendors[vendorId] && sellPrice(itemId) !== null;
}
/**
 * Credits any merchant pays for one: salvage its own value (it is the pay), any other good one flat share of its shelf
 * price (`INCOME.resale`), at least 1; null for unknown items and those with no shelf price.
 */
export function sellPrice(itemId: string): number | null {
  const it = CONTENT.items[itemId];
  if (!it) return null;
  if (it.kind === "SALVAGE") return it.value;
  const shelf = shelfPrice(it);
  return shelf === null ? null : Math.max(1, Math.round(shelf * INCOME.resale));
}
/** Salvage is a permanent cash conversion; other sellable goods can be recovered. */
export function recoverableSale(itemId: string): boolean {
  return sellPrice(itemId) !== null && !isSalvage(itemId);
}
const NO_STOCK: readonly string[] = [];

/** A vendor's fixed authored shelf, in display order. */
export function vendorStock(vendorId: string): readonly string[] {
  return CONTENT.vendors[vendorId]?.stock ?? NO_STOCK;
}
/** Credits a vendor sells one for: its price; null when absent from its shelf. */
export function buyPrice(vendorId: string, itemId: string): number | null {
  return vendorStock(vendorId).includes(itemId) ? itemPrice(itemId) : null;
}

/**
 * Credits `count` of an item costs at a vendor. A quest item sells only up to the `wanted` more its quests still ask for
 * (shared/quests.ts toBuy). Throws the server's refusal: NOT_SOLD_HERE (off its shelf), CARRY_LIMIT (more of a quest
 * item than wanted) or NOT_ENOUGH_CREDITS. Bag room is asked of the bags afterwards.
 */
export function buyCost(vendorId: string, itemId: string, count: number, credits: number, wanted: number): number {
  const price = buyPrice(vendorId, itemId);
  if (price === null) throw new Error("NOT_SOLD_HERE");
  if (CONTENT.items[itemId]!.kind === "QUEST" && count > wanted) throw new Error("CARRY_LIMIT");
  return spend(price * count, credits);
}
/** `cost` credits out of `credits`, or NOT_ENOUGH_CREDITS. */
export function spend(cost: number, credits: number): number {
  if (credits < cost) throw new Error("NOT_ENOUGH_CREDITS");
  return cost;
}
/** Credits a vendor pays for a stack, or NOT_SOLD_HERE when it won't buy it. */
export function saleValue(vendorId: string, stack: { itemId: string; count: number }): number {
  if (!vendorBuys(vendorId, stack.itemId)) throw new Error("NOT_SOLD_HERE");
  return sellPrice(stack.itemId)! * stack.count;
}
