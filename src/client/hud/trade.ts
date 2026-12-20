// The zone server owns trade offers and the final swap; this panel does not move inventory locally.
import { say, type Said } from "../../shared/copy";
import { CONTENT } from "../../shared/content";
import type { CharacterView, Stack, TradeView } from "../../shared/protocol";
import { TRADE } from "../../shared/refusals";
import { isTradeableItem, TRADE_STACK_CAP } from "../../shared/trade";
import { slotButton } from "./bags";
import { carryTarget } from "./carry";
import { h, setData, setHidden, setText } from "./dom";
import { holdInspectable } from "./tooltip";
import { windowFrame, type WindowFrame } from "./window-frame";
import { markElement, markSvg } from "./marks";
import { setValue, value } from "./value";

interface TradeHandlers {
  send(op: string, d: unknown): void;
  hover(element: HTMLElement | null, stack: Stack | null): void;
  /** Reports client-side validation failures through the shared warning display. */
  warn(text: Said<"feedback">): void;
  changed(open: boolean): void;
}

export class TradePanel {
  readonly frame: WindowFrame;
  readonly root: HTMLElement;
  private readonly yours = h("div.trade-items");
  private readonly theirs = h("div.trade-items");
  private readonly yourName = h("h3", null, "You");
  private readonly otherName = h("h3");
  private readonly yourReady = h("span.trade-ready", { hidden: true }, markElement("check"), "Ready");
  private readonly otherReady = h("span.trade-ready", { hidden: true }, markElement("check"), "Ready");
  private readonly yourSide: HTMLElement;
  private readonly otherSide: HTMLElement;
  private readonly otherCredits = value(0, "CREDITS", { size: "purse" });
  private readonly credits = h("input", { type: "number", min: 0, step: 1, value: 0 });
  private readonly creditsMark = h("span.value-mark");
  private readonly accept = h("button.btn.primary", { type: "button" }, "Accept");
  private trade: TradeView | null = null;
  private character: CharacterView | null = null;
  constructor(private readonly handlers: TradeHandlers) {
    this.yourSide = h("section.trade-side", null,
      h("div.trade-side-head", null, this.yourName, this.yourReady), this.yours,
      h("label.trade-credits", null, this.credits, this.creditsMark));
    this.otherSide = h("section.trade-side", null,
      h("div.trade-side-head", null, this.otherName, this.otherReady), this.theirs,
      h("div.trade-credits", null, this.otherCredits));
    this.frame = windowFrame({
      name: "trade-panel", title: "Trade", place: "row", dock: "large", close: () => this.cancel(),
      body: [h("div.trade-columns", null, this.yourSide, this.otherSide)], foot: [this.accept],
    });
    this.root = this.frame.root;
    this.creditsMark.innerHTML = markSvg("credits");
    // A stack carried from the bags is offered as the bags hold it now, never as it was when lifted.
    carryTarget(this.yours, {
      takes: carried => carried.kind === "SLOT",
      take: carried => {
        const stack = carried.kind === "SLOT" ? this.character?.slots[carried.index] : null;
        if (stack) this.add(stack);
      },
    });
    this.credits.addEventListener("change", () => {
      if (!this.trade || !this.credits.validity.valid) return;
      const credits = Number(this.credits.value);
      if (!Number.isSafeInteger(credits) || credits < 0) return;
      this.offer(this.trade.yours.items, credits);
    });
    this.accept.onclick = () => handlers.send("trade_accept", {});
  }

  get open() { return this.trade !== null; }

  update(trade: TradeView | null) {
    const wasOpen = this.open;
    this.trade = trade;
    this.root.hidden = !trade;
    if (!trade) {
      if (wasOpen) this.handlers.changed(false);
      return;
    }
    setText(this.otherName, trade.theirs.name);
    setData(this.yourSide, "ready", trade.yours.accepted ? "" : null);
    setData(this.otherSide, "ready", trade.theirs.accepted ? "" : null);
    setHidden(this.yourReady, !trade.yours.accepted);
    setHidden(this.otherReady, !trade.theirs.accepted);
    this.renderItems(this.yours, trade.yours.items, true);
    this.renderItems(this.theirs, trade.theirs.items, false);
    this.credits.value = String(trade.yours.credits);
    setValue(this.otherCredits, trade.theirs.credits, { size: "purse" });
    this.drawAccept();
    if (!wasOpen) this.handlers.changed(true);
  }

  private drawAccept() {
    this.accept.disabled = !!this.trade?.yours.accepted;
  }

  inventory(character: CharacterView | null) {
    this.character = character;
    this.credits.max = String(character?.credits ?? 0);
  }

  add(stack: Stack) {
    if (!this.trade) return;
    const packed = this.character?.slots.find(item => item?.instanceId === stack.instanceId);
    if (!packed) return this.handlers.warn(TRADE.NOT_IN_BAGS);
    if (!isTradeableItem(CONTENT.items[packed.itemId])) return this.handlers.warn(TRADE.CANT_TRADE_ITEM);
    if (this.trade.yours.items.some(item => item.instanceId === packed.instanceId)) return;
    if (this.trade.yours.items.length >= TRADE_STACK_CAP) return this.handlers.warn(say(TRADE, "STACK_CAP", TRADE_STACK_CAP));
    this.offer([...this.trade.yours.items, packed], this.trade.yours.credits);
  }

  cancel() {
    if (!this.trade) return;
    this.handlers.send("trade_cancel", {});
    this.update(null);
  }

  private offer(items: Stack[], credits: number) {
    this.handlers.send("trade_offer", { items: items.map(item => item.instanceId), credits });
  }

  private renderItems(root: HTMLElement, items: Stack[], own: boolean) {
    root.replaceChildren(...Array.from({ length: TRADE_STACK_CAP }, (_, index) => {
      const stack = items[index] ?? null;
      const button = slotButton(stack);
      if (stack) {
        button.onmouseenter = () => this.handlers.hover(button, stack);
        button.onmouseleave = () => this.handlers.hover(null, null);
        // A tap on your own offer takes it back, so a finger reads a stack by resting on it.
        holdInspectable(button, () => this.handlers.hover(button, stack), () => this.handlers.hover(null, null));
        if (own) button.onclick = () => {
          if (this.trade) this.offer(this.trade.yours.items.filter(item => item.instanceId !== stack.instanceId), this.trade.yours.credits);
        };
      }
      return button;
    }));
  }
}
