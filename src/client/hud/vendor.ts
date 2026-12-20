// A person's shop, opened from their conversation's menu in its place: grouped stock, or with Buyback what the captain
// sold, and Back to the menu. Gear sells by inventory right-click.
import { copyTable, say, template } from "../../shared/copy";
import { CONTENT, type Item } from "../../shared/content";
import { stackLimit } from "../../shared/inventory";
import { countItem, wearLevel } from "../../shared/loadout";
import { shopOnly, toBuy } from "../../shared/quests";
import { unlockOfItem } from "../../shared/unlocks";
import type { CharacterView, Stack, VendorOffer } from "../../shared/protocol";
import { artVersion } from "./art";
import { fillSlot } from "./bags";
import { h, setData, setHidden } from "./dom";
import type { VendorWindow } from "./state";
import { conversationFrame, type Speaker } from "./conversation";
import type { WindowFrame } from "./window-frame";
import { REFUSALS } from "../../shared/refusals";
import { value } from "./value";
import { blueprintRequirement, inspectable, itemKind, itemTone, tipOpenedByTap } from "./tooltip";
import { itemRow } from "./quests";

interface VendorHandlers {
  buy(vendorId: string, itemId: string, count: number): void;
  buyback(vendorId: string, entryId: string): void;
  /** Shows an offer tooltip; null hides it. `price` is the click cost; `stacks` enables the shift-click stack hint. */
  hover(element: HTMLElement | null, stack: Stack | null, price?: number, stacks?: boolean): void;
  close(): void;
  /** Back to the person's conversation menu. */
  back(): void;
}

/** Shopping categories in display order; item subtitles retain the exact consumable and decor types. */
const VENDOR_GROUPS = copyTable("vendor groups", "control", {
  QUEST: "Quest items", HULLS: "Ship hulls", WEAPONS: "Weapons", MODS: "Mods", PARTS: "Suit parts", BAGS: "Bags", JOLTS: "Jolts", TONICS: "Tonics", TEAS: "Teas",
  BAKES: "Bakes", PRESERVES: "Preserves", BLUEPRINTS: "Upgrade blueprints", ROOMS: "Room blueprints", MOODS: "Lighting moods", PETS: "Pets", DECOR: "Decor",
});
const GROUPS = Object.keys(VENDOR_GROUPS) as (keyof typeof VENDOR_GROUPS)[];
const VENDOR_TEXT = copyTable("vendor panel text", "control", {
  NOTHING_FOR_SALE: "Nothing for sale",
  BUYBACK: "Buyback",
  SHOP: "Shop",
  BACK: "Back",
  REQUIRES_LEVEL: template((level: number) => `Requires level ${level}`, [5]),
  REQUIRES: template((name: string) => `Requires ${name}`, ["Order Chip"]),
});
/** The panel group `item` is listed under; none for a kind no vendor stocks, so it is never shown. */
export function vendorGroup(item: Item): (typeof GROUPS)[number] | undefined {
  switch (item.kind) {
    case "HULL": return "HULLS";
    case "WEAPON": return "WEAPONS";
    case "MOD": return "MODS";
    case "PART": return "PARTS";
    case "BAG": return "BAGS";
    case "CONSUMABLE":
      return item.effect.kind === "JOLT" ? "JOLTS" : item.effect.kind === "TONIC" ? "TONICS"
        : item.effect.food === "TEA" ? "TEAS" : item.effect.food === "BAKE" ? "BAKES" : "PRESERVES";
    case "BLUEPRINT": return "BLUEPRINTS";
    case "ROOM_BLUEPRINT": return "ROOMS";
    case "MOOD": return "MOODS";
    case "QUEST": return "QUEST";
    case "DECOR": return item.pet ? "PETS" : "DECOR";
    default: return undefined;
  }
}
/** Group stock, then order by required level or upgrade tier, price and name without mutating the offers. */
function groupOffers(offers: readonly VendorOffer[]): { label: (typeof GROUPS)[number]; offers: VendorOffer[] }[] {
  const entries = offers.flatMap(offer => {
    const item = CONTENT.items[offer.itemId];
    return item ? [{ offer, item, group: vendorGroup(item),
      progression: "level" in item ? item.level : item.kind === "BLUEPRINT" ? CONTENT.upgrades[item.upgrade]!.tier : 0 }] : [];
  });
  return GROUPS.map(label => ({
    label,
    offers: entries.filter(entry => entry.group === label)
      .sort((a, b) => a.progression - b.progression || a.offer.price - b.offer.price || a.item.name.localeCompare(b.item.name))
      .map(entry => entry.offer),
  })).filter(group => group.offers.length);
}

export class VendorPanel {
  readonly frame: WindowFrame;
  readonly root: HTMLElement;
  private readonly speaker: Speaker;
  private readonly list = h("div.offer-list", { "data-scroll": "" });
  private readonly footer = h("footer.panel-foot.shop-actions");
  /** Showing what the captain sold here, in place of the stock. */
  private buyback = false;
  private shown: {
    art: number;
    npcId: string;
    vendorId: string;
    stock: VendorWindow["stock"];
    level: number;
    credits: number;
    buyback: CharacterView["buyback"];
    unlocks: CharacterView["unlocks"];
    slots: CharacterView["slots"];
    quests: CharacterView["quests"];
    showing: boolean;
  } | null = null;
  private vendor: VendorWindow | null = null;
  private character: CharacterView | null = null;

  constructor(private readonly handlers: VendorHandlers) {
    const { frame, speaker } = conversationFrame({
      name: "vendor-panel", title: "Vendor", place: "own", dock: "large", close: () => handlers.close(), speaks: true, body: [this.list], foot: this.footer,
      // A shop under a person's menu backs out to the menu first.
      back: () => { if (!this.back()) handlers.close(); },
    });
    this.frame = frame;
    this.root = frame.root;
    this.speaker = speaker!;
  }

  /** Back to the person's menu, as the Back button and Esc do; false when the shop is all they offer. */
  back(): boolean {
    const vendor = this.vendor, character = this.character;
    if (!vendor || !character || shopOnly(vendor.npcId, character)) return false;
    this.handlers.back();
    return true;
  }

  update(vendor: VendorWindow | null, character: CharacterView | null) {
    setHidden(this.root, !vendor || !character);
    const newSession = vendor?.talk !== this.vendor?.talk || vendor?.npcId !== this.vendor?.npcId
      || vendor?.vendorId !== this.vendor?.vendorId;
    if (newSession) {
      this.list.scrollTop = 0;
      this.shown = null;
      this.buyback = false;
      this.handlers.hover(null, null);
    }
    this.vendor = vendor;
    this.character = character;
    if (vendor) this.render();
  }

  private render() {
    const vendor = this.vendor, character = this.character;
    if (!vendor || !character) return;
    const definition = CONTENT.vendors[vendor.vendorId];
    // Buyback empties as the captain buys it all back: the stock again.
    if (!character.buyback.length) this.buyback = false;
    const art = artVersion(), shown = this.shown, showing = this.buyback;
    if (shown && shown.art === art && shown.npcId === vendor.npcId && shown.vendorId === vendor.vendorId
      && shown.stock === vendor.stock && shown.level === character.level && shown.credits === character.credits
      && shown.buyback === character.buyback && shown.unlocks === character.unlocks && shown.slots === character.slots
      && shown.quests === character.quests && shown.showing === showing) return;
    const turned = shown?.showing !== showing;
    this.shown = { art, npcId: vendor.npcId, vendorId: vendor.vendorId, stock: vendor.stock, level: character.level,
      credits: character.credits, buyback: character.buyback, unlocks: character.unlocks, slots: character.slots, quests: character.quests, showing };
    // A page under the person's menu: their portrait column and name, their greeting left on the menu.
    this.speaker.page(vendor.npcId, definition?.name ?? "Vendor");
    this.handlers.hover(null, null);

    const buy = (offer: VendorOffer) => (all: boolean) =>
      this.handlers.buy(vendor.vendorId, offer.itemId, all ? this.stackOf(offer.itemId, offer.price, character) : 1);
    const listScroll = turned ? 0 : this.list.scrollTop;
    if (showing) {
      this.list.replaceChildren(h("section.offer-group.recent-sales", null, h("h3", null, VENDOR_TEXT.BUYBACK),
        h("ul.shop-stock", null, ...character.buyback.map(entry =>
          this.row({ instanceId: entry.entryId, itemId: entry.itemId, count: entry.count }, entry.price,
            character.credits, () => this.handlers.buyback(vendor.vendorId, entry.entryId), true)))));
    } else {
      // A quest item leaves the shelf once the captain carries all their quests ask to buy (shared toBuy).
      const stock = vendor.stock.filter(({ itemId }) => CONTENT.items[itemId]?.kind !== "QUEST" || this.wanted(itemId, character) > 0);
      const shelves = groupOffers(stock).map(({ label, offers }) => h("section.offer-group", null, h("h3", null, VENDOR_GROUPS[label]),
        h("ul.shop-stock", null, ...offers.map(offer => this.row({ instanceId: offer.itemId, itemId: offer.itemId, count: 1 }, offer.price, character.credits, buy(offer))))));
      this.list.replaceChildren(...shelves.length ? shelves : [h("p.empty", null, VENDOR_TEXT.NOTHING_FOR_SALE)]);
    }
    this.list.scrollTop = listScroll;
    // Back to the menu, unless the shop is all the person offers; Buyback turns the list to what was sold, greyed with nothing sold.
    this.footer.replaceChildren(
      ...shopOnly(vendor.npcId, character) ? [] : [h("button.pill.dialog-back", { type: "button", onclick: () => this.back() }, VENDOR_TEXT.BACK)],
      h("button.btn.buyback-toggle", { type: "button", disabled: !showing && !character.buyback.length,
        onclick: () => { this.buyback = !showing; this.render(); } }, showing ? VENDOR_TEXT.SHOP : VENDOR_TEXT.BUYBACK));
  }

  /** How many more of quest item `itemId` the captain's quests ask to buy. */
  private wanted(itemId: string, character: CharacterView): number {
    return toBuy(itemId, character.quests, countItem({ containers: [character.slots] }, itemId));
  }

  /** Computes the affordable stack size, with a minimum of one item; a quest item stops at what its quests want. */
  private stackOf(itemId: string, price: number, character: CharacterView): number {
    const limit = CONTENT.items[itemId]?.kind === "QUEST" ? this.wanted(itemId, character) : stackLimit(itemId);
    return Math.max(1, Math.min(limit, Math.floor(character.credits / Math.max(1, price))));
  }

  /** Renders a stock offer or a buyback entry at its original sale price. */
  private row(stack: Stack, price: number, credits: number, buy: (all: boolean) => void, buyback = false): HTMLElement {
    const item = CONTENT.items[stack.itemId];
    const icon = h("span.slot");
    fillSlot(icon, stack, item);
    const name = `${item?.name ?? stack.itemId}${stack.count > 1 ? ` ×${stack.count}` : ""}`;
    const row = itemRow("li.offer-row.shop-row", icon, name, item ? itemTone(item) : null, itemKind(stack.itemId));
    row.dataset.shopFocus = `${buyback ? "buyback" : "offer"}:${stack.instanceId}`;
    row.setAttribute("aria-disabled", String(price > credits));
    const wear = item && "level" in item ? wearLevel(item) ?? item.level : 0;
    if (!buyback && wear > (this.character?.level ?? 0)) {
      row.querySelector(".reward-text")!.append(h("span.shop-restriction", null, say(VENDOR_TEXT, "REQUIRES_LEVEL", wear)));
    }
    const needs = !buyback && this.character ? blueprintRequirement(stack.itemId, this.character.unlocks) : null;
    if (needs) row.querySelector(".reward-text")!.append(h("span.shop-restriction", null, say(VENDOR_TEXT, "REQUIRES", needs.name)));
    const unlock = unlockOfItem(stack.itemId);
    if (!buyback && unlock && this.character?.unlocks[unlock.kind].includes(unlock.id)) {
      row.querySelector(".reward-text")!.append(h("span.shop-unlocked", null, REFUSALS.ALREADY_UNLOCKED));
    }
    row.append(h("span.shop-price", null,
      value(price, "CREDITS", { size: "body", state: price > credits ? "short" : "plain" })));
    setData(row, "short", price > credits ? "" : null);
    // A finger's first tap on a row reads its tip, as a pointer's rest does before its click; the next one buys.
    row.addEventListener("click", (event) => { if (price <= credits && !tipOpenedByTap(row)) buy(event.shiftKey); });
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      if (price <= credits) buy(event.shiftKey);
    });
    const inspect = () => {
      row.setAttribute("aria-current", "true");
      this.handlers.hover(row, stack, price, !buyback && item?.kind !== "QUEST" && stackLimit(stack.itemId) > 1);
    };
    const leave = () => {
      row.removeAttribute("aria-current");
      this.handlers.hover(null, null);
    };
    inspectable(row, inspect, leave);
    return row;
  }
}
