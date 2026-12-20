// The tip an item shows in each window that holds stacks (bags, the action bar, the character sheet, loot, a quest's
// rewards, a vendor, a trade). One function builds it, so what a window adds is visible in one place and tested for each:
// an item's text is the same wherever it is hovered, a vendor adds its price, and a window adds only its own hint.
import { CONTENT } from "../../shared/content";
import { copyTable, say, template } from "../../shared/copy";
import type { RunningFood } from "../../shared/consumables";
import { MOD_SOCKETS, type EquipmentSlot } from "../../shared/gear";
import type { CharacterView, Stack } from "../../shared/protocol";
import { gearSlot, itemTip, SLOT_NAMES, type Tip } from "./tooltip";

export const HUD_TIP = copyTable("hud item tips", "tooltip", {
  EQUIPPED: "Currently equipped", EMPTY_SOCKET: "Empty socket", NONE_LEFT: "None left in your bags", SHIFT_STACK: "Shift-click for a stack",
  EQUIPPED_IN: template((slot: string) => `Currently equipped: ${slot}`, ["Mod 1"]),
});

export type ItemWindow = "bar" | "bags" | "character" | "loot" | "quest" | "vendor" | "trade";

/**
 * What a window knows besides the stack: the vendor's asking price, whether its row stacks (a buyback's does not), and
 * the Character socket a carried stack is held over.
 */
export interface ItemTipExtra { price?: number; stacks?: boolean; over?: EquipmentSlot | "WEAPON" }

/** What the hover reads: the character holding the stack, the Foods running, and whether Shift (comparison) is held. */
export interface ItemTipView { character: CharacterView | null; foods: readonly RunningFood[]; comparing: boolean }

/** The hints a window adds under an item's own tip: the bar's empty slot, the vendor's stack row. */
function hintsOf(window: ItemWindow, stack: Stack, extra: ItemTipExtra): string[] {
  if (window === "bar" && stack.count === 0) return [HUD_TIP.NONE_LEFT];
  if (window === "vendor" && extra.stacks) return [HUD_TIP.SHIFT_STACK];
  return [];
}

/**
 * The item tip `window` shows for `stack`, and the equipped gear it compares against: every socket it could take while
 * Shift is held, or the one socket it is carried over, Shift or not.
 */
export function windowItemTip(window: ItemWindow, stack: Stack, view: ItemTipView, extra: ItemTipExtra = {}): { tip: Tip; comparisons: Tip[] } {
  const { character } = view;
  const tip = itemTip(stack.itemId, {
    count: stack.count, buyPrice: window === "vendor" ? extra.price : undefined, credits: character?.credits,
    owner: character ?? undefined,
    foods: view.foods,
  });
  for (const hint of hintsOf(window, stack, extra)) tip.lines.push({ text: hint, tone: "muted" });
  const item = CONTENT.items[stack.itemId], slot = gearSlot(item, character ?? undefined);
  const slots = extra.over ? [extra.over] : item?.kind === "MOD" ? MOD_SOCKETS : slot ? [slot] : [];
  const comparisons: Tip[] = [];
  if ((view.comparing || extra.over) && character) for (const slot of slots) {
    const equipped = slot === "WEAPON" ? character.weapon : character.equipment[slot];
    if (!equipped) continue;
    const comparison = itemTip(equipped.itemId, { count: equipped.count, owner: character });
    comparison.lines.unshift({ text: item?.kind === "MOD" && slot !== "WEAPON"
      ? say(HUD_TIP, "EQUIPPED_IN", SLOT_NAMES[slot]) : HUD_TIP.EQUIPPED, tone: "caption" });
    comparisons.push(comparison);
  }
  return { tip, comparisons };
}
