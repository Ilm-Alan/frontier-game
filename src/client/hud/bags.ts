// Shared inventory for ground, cabin and helm scenes. Equipped packs add slots to the same grid.
// Item movement is server-authoritative. Salvage can be lost outdoors.
import { copyTable, say, template } from "../../shared/copy";
import { CONTENT, type CooldownGroup, type Item } from "../../shared/content";
import { cooldownGroup } from "../../shared/consumables";
import type { CharacterView, Stack } from "../../shared/protocol";
import { abandonedByDestroying, takenByAbandoning } from "../../shared/quests";
import { sellPrice } from "../../shared/vendors";
import { artVersion, itemArtHtml } from "./art";
import { cancelCarry, carrying, carrySource, carryTarget, onCarry } from "./carry";
import { showCooldown } from "./cooldown";
import { h, setData, setFraction, setHidden, setText } from "./dom";
import { windowFrame, type WindowFrame } from "./window-frame";
import { markElement } from "./marks";
import type { ConfirmQuestion } from "./chrome";
import { inspectable, itemTone } from "./tooltip";
import { abbreviate, amountDigits, amountWords, counted } from "../../shared/format";
import { setValue, value } from "./value";

const isSalvage = (stack: Stack | null): stack is Stack => !!stack && CONTENT.items[stack.itemId]?.kind === "SALVAGE";

/** Totals the salvage stacks, item count and sale value in the inventory. */
export function salvageSale(slots: readonly (Stack | null)[]): { stacks: number; items: number; credits: number } {
  let stacks = 0, items = 0, credits = 0;
  for (const stack of slots) {
    if (!isSalvage(stack)) continue;
    stacks++;
    items += stack.count;
    credits += (sellPrice(stack.itemId) ?? 0) * stack.count;
  }
  return { stacks, items, credits };
}
/** Names joined as prose: "A", "A and B", "A, B and C". */
const prose = (names: readonly string[]) => names.length < 2 ? names.join("") : say(BAGS_TEXT, "JOINED", names.slice(0, -1).join(", "), names.at(-1)!);
const BAGS_TEXT = copyTable("bags text", "control", {
  THIS_ITEM: "This item", THIS_QUEST: "This quest",
  EMPTY_PACK_SLOT: "Empty pack slot", SALVAGE_VALUE: "Carried salvage value",
  JOINED: template((head: string, last: string) => `${head} and ${last}`, ["A", "B"]),
  SALVAGE_VALUE_FULL: template((credits: string) => `Carried salvage value\n${credits}`, ["40 credits"]),
  CLOSE: template((key: string) => `Close (${key})`, ["B"]),
});
const BAGS_CONFIRM = copyTable("bags confirmations", "chat", {
  ABANDONS: template((names: readonly string[]) => `This abandons ${prose(names)}.`, [["A"]], [["A", "B"]], [["A", "B", "C"]]),
  DESTROYS: template((names: readonly string[]) => `This destroys ${prose(names)}.`, [["A"]], [["A", "B"]], [["A", "B", "C"]]),
});
/** The destroy confirmation: the stack as its bag tile, its name and count in its rarity, and any quests it would abandon. */
export function destroyQuestion(stack: Stack, active: readonly string[]): ConfirmQuestion {
  const item = CONTENT.items[stack.itemId];
  const abandons = abandonedByDestroying(stack.itemId, active).map(id => CONTENT.quests[id]!.name);
  const icon = h("span.slot");
  fillSlot(icon, stack, item);
  return {
    subject: { icon, text: item ? counted(item.name, stack.count) : BAGS_TEXT.THIS_ITEM, tone: item ? itemTone(item) : "common" },
    detail: abandons.length ? { text: say(BAGS_CONFIRM, "ABANDONS", abandons), marks: abandons.map(text => ({ text, tone: "quest" })) } : undefined,
  };
}
/** The abandon confirmation: the quest in its ochre, and the carried items abandoning it destroys, if any, in their rarity. */
export function abandonQuestion(questId: string, character: Pick<CharacterView, "quests" | "slots"> | null): ConfirmQuestion {
  const others = (character?.quests ?? []).map(entry => entry.questId).filter(id => id !== questId);
  const carried = (itemId: string) => (character?.slots ?? []).reduce((sum, stack) => sum + (stack?.itemId === itemId ? stack.count : 0), 0);
  const destroyed = takenByAbandoning(questId, others).flatMap(({ item, quantity }) => {
    const count = Math.min(quantity ?? Infinity, carried(item)), definition = CONTENT.items[item];
    return count > 0 && definition ? [{ text: counted(definition.name, count), tone: itemTone(definition) }] : [];
  });
  return {
    subject: { icon: null, text: CONTENT.quests[questId]?.name ?? BAGS_TEXT.THIS_QUEST, tone: "quest" },
    detail: destroyed.length ? { text: say(BAGS_CONFIRM, "DESTROYS", destroyed.map(({ text }) => text)), marks: destroyed } : undefined,
  };
}

// ---------------------------------------------------------------------------------------------------- view

interface SlotHandlers {
  /** Shows an item tooltip; null hides it. */
  hover(element: HTMLElement | null, stack: Stack | null): void;
  /** Uses, equips or sells an item on right-click or primary action. */
  activate(index: number, stack: Stack): void;
  move(from: number, to: number): void;
  /** Equips a bag, swapping with any bag already in that socket. */
  equipBag(index: number, slotId: string): void;
  /** Unequips a pack into `to`, or the first free inventory slot if omitted. */
  unequipBag(slotId: string, to?: number): void;
  /** Opens a destroy confirmation when a stack is let go over the world, outside every window. */
  discard(stack: Stack): void;
  close(): void;
}

/** Creates an item slot with its icon, stack count, rarity ring (gear only) and salvage styling. */
export function slotButton(stack: Stack | null, extra: string = ""): HTMLButtonElement {
  const item = stack ? CONTENT.items[stack.itemId] : undefined;
  const button = h(`button.slot${extra}`, { type: "button" });
  fillSlot(button, stack, item);
  return button;
}
export function fillSlot(button: HTMLElement, stack: Stack | null, item: Item | undefined = stack ? CONTENT.items[stack.itemId] : undefined) {
  button.innerHTML = item ? itemArtHtml(item) : "";
  if (stack && stack.count > 1) button.append(h("span.count", null, String(stack.count)));
  setData(button, "tone", item && "rarity" in item ? itemTone(item) : null);
  setData(button, "quest", item?.kind === "QUEST" ? "" : null);
  setData(button, "salvage", item?.kind === "SALVAGE" ? "" : null);
  setData(button, "empty", item ? null : "");
  setData(button, "name", item?.name ?? null);
}

export class BagsPanel {
  readonly frame: WindowFrame;
  readonly root: HTMLElement;
  private readonly sockets: HTMLElement;
  private readonly grid: HTMLElement;
  private readonly cooldownSlots: { root: HTMLElement; timer: HTMLElement; group: CooldownGroup }[] = [];
  // Credits use a coin icon; the salvage value uses a text label aligned with its amount.
  private readonly creditsValue = value(0, "CREDITS", { size: "purse" });
  private readonly salvageValue = h("span.bag-value");
  private readonly credits = h("span.purse", null, this.creditsValue);
  private readonly salvage = h("span.salvage", null, h("span.bag-label", null, "Risk"), this.salvageValue);
  // Show credits and salvage value in the header instead of a title or footer.
  private readonly stats = h("div.bag-stats", null, this.credits, this.salvage);
  private creditsAmount = 0;
  private riskAmount = 0;
  private shown: {
    art: number;
    bags: CharacterView["bags"];
    slots: CharacterView["slots"];
    equipment: CharacterView["equipment"];
    weapon: CharacterView["weapon"];
  } | null = null;
  private character: CharacterView | null = null;

  constructor(private readonly handlers: SlotHandlers, keyHint: string) {
    this.sockets = h("div.bag-sockets");
    this.grid = h("div.bag-grid");
    this.frame = windowFrame({
      name: "bags-panel", title: "Inventory", place: "own", beside: true, dock: "small", close: () => handlers.close(), hint: say(BAGS_TEXT, "CLOSE", keyHint),
      head: [this.stats, this.sockets], body: [h("div.bags-side", null, this.grid)],
    });
    this.root = this.frame.root;
    this.root.addEventListener("hudroomchange", () => this.fit());
    // A tooltip gives way to what is lifted from here.
    onCarry(carried => { if (carried?.kind === "SLOT" || carried?.kind === "PACK") handlers.hover(null, null); });
  }

  update(character: CharacterView) {
    this.character = character;
    if (!this.open) return;
    this.creditsAmount = character.credits;
    this.riskAmount = salvageSale(character.slots).credits;
    const art = artVersion(), shown = this.shown;
    if (shown && shown.art === art && shown.bags === character.bags && shown.slots === character.slots
      && shown.equipment === character.equipment && shown.weapon === character.weapon) {
      this.showAmounts();
      return;
    }
    this.shown = { art, bags: character.bags, slots: character.slots, equipment: character.equipment, weapon: character.weapon };
    // A carried stack keeps the pointer: the slot it left stays :hover under the pointer capture, but shows no tip.
    const inspected = carrying() ? null : this.grid.querySelector<HTMLElement>(".slot:hover, [data-tooltip-source]");
    this.sockets.replaceChildren(...Array.from({ length: 4 }, (_, index) => this.socket(character.bags[index] ?? null, `BAG_${index + 1}`)));
    this.cooldownSlots.length = 0;
    // Reuse slot elements to preserve pointer state; handlers read the current stack.
    const rows = character.slots.map((stack, index) => {
      const button = this.grid.children[index] as HTMLElement | undefined;
      const added = button ?? this.slot(index, stack);
      if (button) fillSlot(button, stack);
      else this.grid.append(added);
      setData(added, "state", null);
      setFraction(added, "--sweep", 0);
      const item = stack ? CONTENT.items[stack.itemId] : undefined;
      const group = item?.kind === "CONSUMABLE" ? cooldownGroup(item.effect) : null;
      if (group) {
        const timer = h("span.cooldown-count");
        added.append(h("span.sweep"), timer);
        this.cooldownSlots.push({ root: added, timer, group });
      }
      return added;
    });
    while (this.grid.childElementCount > rows.length) this.grid.lastElementChild!.remove();
    this.fit();
    if (inspected) this.handlers.hover(inspected.isConnected ? inspected : null,
      character.slots[Number(inspected.dataset.index)] ?? null);
  }

  /** Updates visible cooldowns between inventory messages, including aboard ship. */
  tick(now: number) {
    if (!this.open || !this.character) return;
    for (const { root, timer, group } of this.cooldownSlots)
      showCooldown(root, timer, this.character.cooldowns[group], now);
  }

  private socket(bag: Stack | null, slotId: string): HTMLElement {
    const button = slotButton(bag, ".socket");
    button.dataset.slot = slotId;
    const item = bag ? CONTENT.items[bag.itemId] : undefined;
    if (item?.kind === "BAG") {
      button.querySelector(".count")?.remove();
      button.append(h("span.count", null, String(item.slots)));
    }
    if (!item) button.append(markElement("slotPack", "empty-mark"));
    if (bag) {
      inspectable(button, () => this.handlers.hover(button, bag), () => this.handlers.hover(null, null));
      carrySource(button, { lift: () => ({ kind: "PACK", slotId }) });
    } else button.dataset.hint = BAGS_TEXT.EMPTY_PACK_SLOT;
    const unequip = () => { if (bag) this.handlers.unequipBag(slotId); };
    button.addEventListener("contextmenu", event => { event.preventDefault(); unequip(); });
    // A pack from the bags goes on here, swapping out the one worn.
    carryTarget(button, {
      takes: carried => carried.kind === "SLOT" && CONTENT.items[carried.stack.itemId]?.kind === "BAG",
      take: carried => { if (carried.kind === "SLOT") this.handlers.equipBag(carried.index, slotId); },
    });
    return button;
  }

  private slot(index: number, stack: Stack | null): HTMLElement {
    const button = slotButton(stack);
    button.dataset.index = String(index);
    carrySource(button, {
      lift: () => {
        const stack = this.character?.slots[index];
        return stack ? { kind: "SLOT", index, stack } : null;
      },
      // Let go over the world, a stack is offered for destruction; over a window, it stays where it was.
      away: (carried, overInterface) => { if (carried.kind === "SLOT" && !overInterface) this.handlers.discard(carried.stack); },
    });
    button.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      const stack = this.character?.slots[index];
      if (stack) this.handlers.activate(index, stack);
    });
    inspectable(button, () => this.handlers.hover(button, this.character?.slots[index] ?? null), () => this.handlers.hover(null, null));
    carryTarget(button, {
      takes: carried => carried.kind === "PACK" || carried.kind === "SLOT" && carried.index !== index,
      take: carried => {
        // A pack comes off into this slot; the server refuses a pack still holding items, or this slot inside it.
        if (carried.kind === "PACK") this.handlers.unequipBag(carried.slotId, index);
        else if (carried.kind === "SLOT") this.handlers.move(carried.index, index);
      },
    });
    return button;
  }

  /** Sets the row count and non-grid height used by CSS to fit tiles within the dock, then the header amounts to the width that leaves. */
  private fit() {
    this.root.style.setProperty("--bag-rows", String(Math.max(1, Math.ceil(this.grid.childElementCount / 8))));
    if (this.root.offsetHeight) this.root.style.setProperty("--bag-chrome", `${this.root.offsetHeight - this.grid.offsetHeight}px`);
    this.showAmounts();
  }

  /**
   * Each header amount in full where it fits its column, else abbreviated ("1.2M") with the full figure in its hint.
   * A hint appears only when it says what the header doesn't: credits only when abbreviated, Risk always for its meaning.
   */
  private showAmounts() {
    const credits = this.creditsAmount, risk = this.riskAmount;
    setValue(this.creditsValue, credits, { size: "purse" });
    setText(this.salvageValue, amountDigits(risk));
    const room = this.stats.clientWidth;
    const creditsLong = room > 0 && this.credits.scrollWidth > room, riskLong = room > 0 && this.salvage.scrollWidth > room;
    if (creditsLong) setValue(this.creditsValue, credits, { size: "purse", abbreviated: true });
    if (riskLong) setText(this.salvageValue, abbreviate(risk));
    setData(this.credits, "hint", creditsLong ? amountWords(credits, "CREDITS") : null);
    setData(this.salvage, "hint", riskLong ? say(BAGS_TEXT, "SALVAGE_VALUE_FULL", amountWords(risk, "CREDITS")) : BAGS_TEXT.SALVAGE_VALUE);
  }

  get open() {
    return !this.root.hidden;
  }
  setOpen(open: boolean) {
    setHidden(this.root, !open);
    if (open) {
      this.shown = null;
      if (this.character) this.update(this.character);
      this.fit();
    } else if (this.root.contains(document.querySelector("[data-lifted]"))) cancelCarry();
  }
}
