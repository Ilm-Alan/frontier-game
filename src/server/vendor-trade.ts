// Ground vendor bag trades: buy, sell a stack and recover a recent non-salvage sale.
// The zone first validates the vendor NPC's reach, sight and station.
import type { Stack } from "../shared/protocol";
import { toBuy } from "../shared/quests";
import { BUYBACK_SLOTS, buyCost, recoverableSale, saleValue, spend } from "../shared/vendors";
import type { Characters } from "./character";
import type { Character } from "./character/character";
import { questView } from "./character/quests";
import { countItem, packed, takeStack } from "../shared/loadout";

export type VendorOp = "vendor_buy" | "vendor_sell" | "vendor_buyback";

/** Sells `stack` to the vendor for the credits it returns, holding a non-salvage sale for buyback. */
export function sellToVendor(characters: Characters, c: Character, vendorId: string, stack: Stack): number {
  const price = saleValue(vendorId, stack);
  takeStack(c, stack.instanceId);
  characters.addCredits(c, price, "SELL", stack.itemId);
  if (recoverableSale(stack.itemId)) {
    c.buyback.unshift({ stack, price });
    if (c.buyback.length > BUYBACK_SLOTS) c.buyback.length = BUYBACK_SLOTS;
    c.dirty.add("buyback");
  }
  return price;
}

/** A buy, sell or buyback; returns the credits a sale brought (0 for the others). */
export function vendorTrade(characters: Characters, c: Character, vendorId: string, op: VendorOp, d: Record<string, unknown>): number {
  if (op === "vendor_buy") {
    const itemId = d.itemId as string;
    const total = buyCost(vendorId, itemId, d.count as number, c.credits, toBuy(itemId, questView(c).quests, countItem(c, itemId)));
    characters.give(c, [{ item: itemId, quantity: d.count as number }], "VENDOR");
    characters.addCredits(c, -total, "BUY", itemId);
  } else if (op === "vendor_sell") return sellToVendor(characters, c, vendorId, packed(c, d.instanceId as string).stack);
  else {
    const index = c.buyback.findIndex(entry => entry.stack.instanceId === d.entryId);
    const entry = c.buyback[index];
    if (!entry) throw new Error("NOT_OWNED");
    spend(entry.price, c.credits);
    characters.give(c, [{ item: entry.stack.itemId, quantity: entry.stack.count }], "VENDOR");
    characters.addCredits(c, -entry.price, "BUYBACK", entry.stack.itemId);
    c.buyback.splice(index, 1);
    c.dirty.add("buyback");
  }
  return 0;
}
