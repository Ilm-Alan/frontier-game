// The tooltip contract: an item's tip reads the same wherever it is hovered, an ability's header has one shape on the ground
// and in a ship, and each placement's chosen spot is the table's (a window's tooltips stand on its outer side).
import { describe, expect, test } from "bun:test";
import { HUD_TIP, windowItemTip, type ItemWindow } from "../../src/client/hud/item-tips";
import { abilityTip, choosePlacement, shipAbilityTip, tipObstacles, tipText, type Tip, type TipFrame, type TipPlacement } from "../../src/client/hud/tooltip";
import { resolveKit } from "../../src/shared/abilities";
import { CONTENT } from "../../src/shared/content";
import type { CharacterView, Stack } from "../../src/shared/protocol";

describe("an item's tip reads the same in every window that holds stacks", () => {
  const character = { level: 4, credits: 100, equipment: {}, weapon: null, quests: [], completedQuestIds: [], unlocks: { UPGRADE: [], ROOM: [], HULL: [], ITEM: [], DECOR: [], MOOD: [] } } as unknown as CharacterView;
  const view = { character, foods: [], comparing: false };
  const stackOf = (itemId: string, count: number) => ({ itemId, count, instanceId: `i-${itemId}` }) as Stack;
  const shared: ItemWindow[] = ["bar", "bags", "character", "loot", "quest", "trade"];
  const text = (window: ItemWindow, itemId: string, count: number, extra = {}) => tipText(windowItemTip(window, stackOf(itemId, count), view, extra).tip);

  test("every item reads the same in the bar, bags, character sheet, loot, quest rewards and trade", () => {
    for (const id of Object.keys(CONTENT.items)) for (const count of [1, 3]) {
      const reference = text("bags", id, count);
      for (const window of shared) expect(text(window, id, count), `${id} x${count} in ${window}`).toBe(reference);
    }
  });
  test("a vendor's tip is the bag's with its price line (current output: \"Costs\" in place of \"Sells for\", then its hint)", () => {
    for (const id of Object.keys(CONTENT.items)) {
      const bag = windowItemTip("bags", stackOf(id, 1), view).tip, shop = windowItemTip("vendor", stackOf(id, 1), view, { price: 10, stacks: true }).tip;
      expect(shop.title).toBe(bag.title);
      const priced = (tip: Tip) => tip.lines.findIndex(line => line.value !== undefined || line.text === "No sell value");
      if (CONTENT.items[id]!.kind === "QUEST") { expect(shop.lines.slice(0, bag.lines.length), id).toEqual(bag.lines); continue; }
      expect(shop.lines.slice(0, priced(shop)), id).toEqual(bag.lines.slice(0, priced(bag)));
      expect(shop.lines[priced(shop)]).toMatchObject({ text: "Costs", value: { amount: 10, unit: "CREDITS" } });
      expect(shop.lines.at(-1)).toEqual({ text: HUD_TIP.SHIFT_STACK, tone: "muted" });
    }
  });
  test("only the vendor prices and hints a stack row; only the bar words an empty slot", () => {
    const id = Object.keys(CONTENT.items)[0]!;
    expect(windowItemTip("bags", stackOf(id, 1), view, { price: 10, stacks: true }).tip.lines).toEqual(windowItemTip("bags", stackOf(id, 1), view).tip.lines);
    expect(windowItemTip("bar", stackOf(id, 0), view).tip.lines.at(-1)).toEqual({ text: HUD_TIP.NONE_LEFT, tone: "muted" });
    expect(windowItemTip("loot", stackOf(id, 0), view).tip.lines.at(-1)).not.toEqual({ text: HUD_TIP.NONE_LEFT, tone: "muted" });
  });
});

describe("an ability's header", () => {
  /** A tip's header: tone and whether it carries a right-hand part, for its first two lines. */
  const shape = (tip: Tip) => tip.lines.slice(0, 2).map(line => ({ tone: line.tone, right: line.right !== undefined }));
  const kitWith = (pick: (cost: number, cooldown: number) => boolean) => {
    for (const item of Object.values(CONTENT.items)) if (item.kind === "WEAPON") for (const ability of resolveKit(item.id).abilities)
      if (pick(ability.costs.length, ability.cooldownMs)) return abilityTip(ability.id, item.id, { level: 4, equipment: [] })!;
    throw new Error("no such ability");
  };
  const ship = shipAbilityTip({ kind: "VOLLEY", name: "Volley", range: 1500, cooldownMs: 12500, damage: 40, missiles: 4 } as never);
  test("a ground ability with no cost and a cooldown has the ship ability's header shape", () => {
    expect(shape(kitWith((costs, cooldown) => costs === 0 && cooldown > 0))).toEqual(shape(ship));
  });
  test("both put targeting on line one and delivery with its cooldown on line two", () => {
    expect(ship.lines[0]!.text).toMatch(/range$/);
    expect(ship.lines[1]).toMatchObject({ text: "Instant", right: expect.stringMatching(/cooldown$/) });
    const ground = kitWith((costs, cooldown) => costs === 0 && cooldown > 0);
    expect(ground.lines[0]!.text).toMatch(/range$|^Self$/);
    expect(ground.lines[1]!.right).toMatch(/cooldown$/);
  });
  test("a ground ability with a cost puts it left and the targeting right (the ship's abilities cost nothing)", () => {
    const costly = kitWith(costs => costs > 0);
    expect(costly.lines[0]!.right).toMatch(/range$|^Self$/);
    expect(costly.lines[0]!.text).not.toMatch(/range$/);
  });
});

describe("tip placement: the chosen spot is the table's, one test per row", () => {
  const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
  const frame = (placement: TipPlacement, over: Partial<TipFrame>): TipFrame => ({
    width: 1000, height: 800, margin: 8, gap: 8, w: 100, h: 50, placement,
    source: null, group: null, away: null, bags: null, bars: [], lastSide: -1, ...over,
  });
  const leftWindow = rect(0, 50, 300, 500), rightWindow = rect(700, 50, 1000, 500);

  test("world: the viewport's bottom right corner, standing on the bags there", () => {
    expect(choosePlacement(frame("world", {}))).toEqual({ x: 892, y: 742, side: 0 });
    expect(choosePlacement(frame("world", { bags: rect(700, 600, 1000, 800) }))).toMatchObject({ x: 892, y: 600 - 8 - 50 });
  });
  test("away: on the marker's far side from the place it stands in for, along the longer separation", () => {
    const source = rect(500, 300, 530, 330);
    expect(choosePlacement(frame("marker", { source, away: rect(700, 300, 730, 330) }))).toMatchObject({ x: 500 - 8 - 100, side: -1 });
    expect(choosePlacement(frame("marker", { source, away: rect(500, 100, 530, 130) }))).toMatchObject({ y: 338, side: -1 });
  });
  test("panel: a window on the left half's tips stand on its right, at the hovered height", () => {
    const source = rect(20, 100, 60, 140);
    expect(choosePlacement(frame("panel", { source, group: leftWindow }))).toMatchObject({ x: 308, y: 100, side: 2 });
  });
  test("panel: a window on the right half's tips stand on its left", () => {
    const source = rect(720, 100, 760, 140);
    expect(choosePlacement(frame("panel", { source, group: rightWindow }))).toMatchObject({ x: 700 - 8 - 100, y: 100, side: 2 });
  });
  test("panel: the outer side wins when it has room, whichever side the tip last stood on", () => {
    const source = rect(20, 100, 60, 140);
    expect(choosePlacement(frame("panel", { source, group: leftWindow, lastSide: 3 }))!.side).toBe(2);
  });
  test("panel: slides up or down to clear the HUD without leaving its outer side", () => {
    const source = rect(200, 100, 330, 140);
    const chosen = choosePlacement(frame("panel", { source, group: leftWindow }))!;
    expect(chosen.side).toBe(2);
    expect(chosen.x).toBe(308);
    expect(chosen.y === 100).toBe(false);
  });
  test("inventory: above the window flush with its right edge, and clear of the bags only for their own tips", () => {
    const bags = rect(600, 400, 900, 780), source = rect(620, 420, 660, 460);
    expect(choosePlacement(frame("inventory", { source, group: bags, bags }))).toMatchObject({ x: 800, y: 400 - 8 - 50, side: 0 });
    expect(tipObstacles(frame("inventory", { source, bags }))).toContainEqual(bags);
    expect(tipObstacles(frame("panel", { source, bags }))).not.toContainEqual(bags);
  });
  test("bar: above the bar over the slot, and clear of every action bar only for their own tips", () => {
    const bar = rect(300, 700, 700, 760), slot = rect(340, 710, 380, 750), other = rect(300, 640, 700, 690);
    expect(choosePlacement(frame("bar", { source: slot, group: bar, bars: [bar] }))).toMatchObject({ x: 310, y: 700 - 8 - 50, side: 0 });
    expect(tipObstacles(frame("bar", { source: slot, bars: [bar, other] }))).toEqual(expect.arrayContaining([bar, other]));
    expect(tipObstacles(frame("control", { source: slot, bars: [bar, other] }))).not.toContainEqual(bar);
  });
  test("control: above the control, then below, then beside it on the side nearer the screen's middle", () => {
    const control = rect(100, 300, 140, 340);
    expect(choosePlacement(frame("control", { source: control, group: control }))).toMatchObject({ x: 70, y: 242, side: 0 });
    expect(choosePlacement(frame("control", { source: rect(100, 4, 140, 44), group: rect(100, 4, 140, 44) }))).toMatchObject({ y: 52, side: 1 });
  });
  test("marker: beside it first (the side nearer the middle), then below and above", () => {
    const marker = rect(800, 300, 830, 330);
    expect(choosePlacement(frame("marker", { source: marker, group: marker }))).toMatchObject({ x: 800 - 8 - 100, y: 300, side: 2 });
  });
});
