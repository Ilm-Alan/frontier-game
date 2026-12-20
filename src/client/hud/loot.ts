// Loot uses the same icon, name and item-type rows as quest rewards.
import { copyTable } from "../../shared/copy";
import { CONTENT } from "../../shared/content";
import type { Addition } from "../../shared/inventory";
import { lootPicks } from "../../shared/loot";
import type { Stack } from "../../shared/protocol";
import { fillSlot } from "./bags";
import { artVersion } from "./art";
import { h, setHidden, setText } from "./dom";
import { windowFrame, type WindowFrame } from "./window-frame";
import { itemRow } from "./quests";
import type { LootWindow } from "./state";
import { inspectable, itemKind, itemTone } from "./tooltip";

const LOOT_TEXT = copyTable("loot panel text", "control", {
  TAKE_ALL: "Take all", NOTHING_LEFT: "Nothing left",
});

interface LootHandlers {
  take(sourceId: string, index: number | null): void;
  hover(element: HTMLElement | null, stack: Stack | null): void;
  close(): void;
}

/**
 * The window once `index` (every stack when null) of source `sourceId` is taken: that row is gone, and a window left
 * with nothing closes, as the server's does. `got` is how many of each taken row the bags held, in row order: a row
 * they held less of keeps the rest. Another source's window is as it was.
 */
export function lootAfter(window: LootWindow | null, sourceId: string, index: number | null, got?: readonly number[]): LootWindow | null {
  if (!window || window.sourceId !== sourceId) return window;
  const items = [...window.items];
  lootPicks(items, index).forEach((at, pick) => {
    const stack = items[at]!, count = got?.[pick] ?? stack.count;
    if (count) items[at] = count < stack.count ? { ...stack, count: stack.count - count } : null;
  });
  return items.some(Boolean) ? { ...window, items } : null;
}
/** What a take of `index` (every stack when null) from source `sourceId`'s window gives the bags, as the server hands it over: one addition per stack, in row order. */
export function lootGiven(window: LootWindow | null, sourceId: string, index: number | null): Addition[] {
  if (!window || window.sourceId !== sourceId) return [];
  return lootPicks(window.items, index).map(at => ({ item: window.items[at]!.itemId, quantity: window.items[at]!.count }));
}

export class LootPanel {
  readonly frame: WindowFrame;
  readonly root: HTMLElement;
  private readonly title = h("h2");
  private readonly list = h("ul.loot-list", { "data-scroll": "" });
  private readonly takeAll: HTMLButtonElement;
  private shown: { art: number; sourceId: string; name: string; items: LootWindow["items"] } | null = null;
  private sourceId: string | null = null;

  constructor(private readonly handlers: LootHandlers) {
    this.takeAll = h("button.btn.primary", { type: "button" }, LOOT_TEXT.TAKE_ALL);
    this.frame = windowFrame({ name: "loot-panel", title: "Loot", place: "own", close: () => handlers.close(), head: [this.title], body: [this.list], foot: [this.takeAll] });
    this.root = this.frame.root;
  }

  update(loot: LootWindow | null) {
    setHidden(this.root, !loot);
    if (!loot) {
      this.shown = null;
      this.sourceId = null;
      return;
    }
    const art = artVersion(), shown = this.shown;
    if (shown && shown.art === art && shown.sourceId === loot.sourceId && shown.name === loot.name && shown.items === loot.items) return;
    this.shown = { art, sourceId: loot.sourceId, name: loot.name, items: loot.items };
    const entries = loot.items.flatMap((stack, index) => stack ? [{ stack, index }] : []);
    if (this.sourceId !== loot.sourceId) this.list.scrollTop = 0;
    this.sourceId = loot.sourceId;
    setText(this.title, loot.name);
    this.takeAll.onclick = () => this.handlers.take(loot.sourceId, null);
    const rows = entries.map(({ stack, index }) => {
      const item = CONTENT.items[stack.itemId];
      const icon = h("span.slot");
      fillSlot(icon, stack, item);
      const name = item?.name ?? stack.itemId;
      const row = itemRow("li.loot-row", icon, name, item ? itemTone(item) : null, itemKind(stack.itemId));
      row.dataset.index = String(index);
      row.addEventListener("click", () => this.handlers.take(loot.sourceId, index));
      row.addEventListener("contextmenu", (event) => { event.preventDefault(); this.handlers.take(loot.sourceId, index); });
      inspectable(row, () => this.handlers.hover(row, stack), () => this.handlers.hover(null, null));
      return row;
    });
    this.list.replaceChildren(...(rows.length ? rows : [h("li.empty", null, LOOT_TEXT.NOTHING_LEFT)]));
    this.takeAll.disabled = !rows.length;
  }
}
