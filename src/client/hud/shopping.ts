// A vendor trade shown at the press: the character as the server's vendor trade (server/vendor-trade.ts) would leave it,
// judged with the same shared rules. A certain refusal throws its reason, so the press is refused and nothing is sent;
// null means the view's bags can't be replayed here, so there is no guess (the server still decides). Pure: no DOM.
import { countItem, packed } from "../../shared/loadout";
import type { CharacterView, Stack } from "../../shared/protocol";
import { toBuy } from "../../shared/quests";
import { BUYBACK_SLOTS, buyCost, recoverableSale, saleValue, spend } from "../../shared/vendors";
import { replayed, withItems } from "./gear";

/** `character` with `quantity` of `item` in the bags; BAGS_FULL is thrown when they don't fit. */
function stocked(character: CharacterView, item: string, quantity: number): CharacterView | null {
  const next = withItems(character, [{ item, quantity }]);
  if (next === "BAGS_FULL") throw new Error(next);
  return next;
}

/** `character` after buying `count` of `itemId`: the item in the bags, the price out of the credits. */
export function bought(character: CharacterView, vendorId: string, itemId: string, count: number): CharacterView | null {
  const wanted = toBuy(itemId, character.quests, countItem({ containers: [character.slots] }, itemId));
  const cost = buyCost(vendorId, itemId, count, character.credits, wanted);
  const next = stocked(character, itemId, count);
  return next && { ...next, credits: next.credits - cost };
}

/** `character` after buying back sale `entryId`: its stack in the bags, its price out of the credits, the entry gone. */
export function boughtBack(character: CharacterView, entryId: string): CharacterView | null {
  const entry = character.buyback.find(sale => sale.entryId === entryId);
  if (!entry) throw new Error("NOT_OWNED");
  spend(entry.price, character.credits);
  const next = stocked(character, entry.itemId, entry.count);
  return next && { ...next, credits: next.credits - entry.price, buyback: character.buyback.filter(sale => sale !== entry) };
}

/** `character` after selling the bag stack `instanceId`: the stack gone, its value in the credits, a recoverable one in the buyback. */
export function sold(character: CharacterView, vendorId: string, instanceId: string): CharacterView | null {
  let sale: Stack | null = null, price = 0;
  const next = replayed(character, loadout => {
    const held = packed(loadout, instanceId);
    price = saleValue(vendorId, held.stack);
    sale = held.stack;
    loadout.containers[held.container]![held.slot] = null;
    loadout.dirty.add("slots");
  });
  const stack = sale as Stack | null;
  if (!next || !stack) return null;
  const buyback = recoverableSale(stack.itemId)
    ? [{ entryId: stack.instanceId, itemId: stack.itemId, count: stack.count, price }, ...next.buyback].slice(0, BUYBACK_SLOTS)
    : next.buyback;
  return { ...next, credits: next.credits + price, buyback };
}
