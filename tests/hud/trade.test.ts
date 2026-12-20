import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "../../tools/lib/cdp";
import { CONTENT } from "../../src/shared/content";
import { TRADE_STACK_CAP } from "../../src/shared/trade";
import { pageTimeouts, takeDom } from "../harness/dom";

pageTimeouts();

let page: Page;
beforeAll(async () => {
  const built = await Bun.build({ entrypoints: ["tests/hud/carry.fixture.ts"], target: "browser", format: "esm" });
  if (!built.success) throw new Error(built.logs.join("\n"));
  const script = await built.outputs.find(output => output.kind === "entry-point")!.text();
  page = await takeDom();
  await page.goto("data:text/html,<body></body>");
  // The runtime-built blob must load in Chrome's DOM realm, not via a static import in Bun.
  await page.evaluate(`(async () => {
    const url = URL.createObjectURL(new Blob([${JSON.stringify(script)}], { type: 'text/javascript' }));
    try { window.tradeFixture = await import(url); }
    finally { URL.revokeObjectURL(url); }
  })()`);
});
afterAll(async () => { await page?.close(); });

const emptyTrade = {
  id: "trade", yours: { id: "self", name: "Ada", items: [], credits: 0, accepted: false },
  theirs: { id: "other", name: "Bo", items: [], credits: 0, accepted: false },
};

test("only legal packed kinds can be offered, using the current inventory rather than a stale or spoofed stack", async () => {
  const kinds = ["CONSUMABLE", "BAG", "HULL", "BLUEPRINT", "ROOM_BLUEPRINT", "DECOR", "MOOD", "WEAPON", "PART", "MOD", "SALVAGE", "QUEST"];
  const stacks = kinds.map((kind, index) => ({ instanceId: `packed-${index}`, itemId: Object.values(CONTENT.items).find(item => item.kind === kind)!.id, count: 1 }));
  const result = await page.evaluate<{
    offered: string[]; refused: number; stale: number; canonical: string[]; duplicate: number; capped: { offered: number; warned: boolean };
  }>(`(() => {
    const commands = [], warnings = [];
    const panel = new tradeFixture.TradePanel({ send: (op, d) => commands.push({op, d}), hover() {}, warn: text => warnings.push(text), changed() {} });
    const stacks = ${JSON.stringify(stacks)}, trade = ${JSON.stringify(emptyTrade)};
    panel.inventory({ slots: stacks, credits: 100 });
    panel.update(trade);
    for (const stack of stacks) panel.add(stack);
    const offered = commands.map(command => command.d.items[0]), refused = warnings.length;
    commands.length = warnings.length = 0;
    // Equipped gear, installed bags and removed items are absent from packed slots.
    panel.inventory({ slots: [], credits: 100, weapon: stacks[7], equipment: { MATRIX: stacks[8] }, bags: [stacks[1]] });
    for (const stack of [stacks[7], stacks[8], stacks[1]]) panel.add(stack);
    panel.inventory(null);
    panel.add(stacks[0]);
    const stale = warnings.length;
    if (commands.length) throw new Error('Unpacked item was offered');
    // Resolve by instance id and validate the authoritative local stack, not caller-supplied item data.
    panel.inventory({ slots: [stacks[10]], credits: 100 });
    panel.add({ ...stacks[0], instanceId: stacks[10].instanceId });
    if (commands.length) throw new Error('Spoofed salvage was offered');
    panel.inventory({ slots: [stacks[0]], credits: 100 });
    panel.add({ ...stacks[10], instanceId: stacks[0].instanceId });
    const canonical = commands.at(-1).d.items;
    panel.update({ ...trade, yours: { ...trade.yours, items: [stacks[0]] } });
    commands.length = 0;
    panel.add(stacks[0]);
    const duplicate = commands.length;
    panel.inventory({ slots: stacks, credits: 100 });
    panel.update({ ...trade, yours: { ...trade.yours, items: stacks.slice(0, ${TRADE_STACK_CAP}) } });
    const warningsBeforeCap = warnings.length;
    panel.add(stacks[9]);
    return { offered, refused, stale, canonical, duplicate, capped: { offered: commands.length, warned: warnings.length === warningsBeforeCap + 1 } };
  })()`);
  expect(result.offered).toEqual(stacks.slice(0, 10).map(stack => stack.instanceId));
  expect(result.refused).toBe(2);
  expect(result.stale).toBe(4);
  expect(result.canonical).toEqual([stacks[0]!.instanceId]);
  expect(result.duplicate).toBe(0);
  expect(result.capped).toEqual({ offered: 0, warned: true });
});

test("dropping salvage cannot bypass item eligibility", async () => {
  const result = await page.evaluate<{ offered: string[]; refused: number }>(`(() => {
    const commands = [], warnings = [];
    const panel = new tradeFixture.TradePanel({ send: (op, d) => commands.push({op, d}), hover() {}, warn: text => warnings.push(text), changed() {} });
    document.body.replaceChildren(panel.root);
    const good = { instanceId: 'tonic', itemId: 'SHIELD_JOLT', count: 3 };
    const salvage = { instanceId: 'salvage', itemId: 'FUSE_CLIP', count: 5 };
    panel.inventory({ slots: [good, salvage], credits: 100 });
    panel.update(${JSON.stringify(emptyTrade)});
    for (const [index, stack] of [good, salvage].entries()) tradeFixture.carryTo(panel.root.querySelector('.trade-items'), index, stack);
    return { offered: commands.flatMap(command => command.d.items), refused: warnings.length };
  })()`);
  expect(result).toEqual({ offered: ["tonic"], refused: 1 });
});

test("visibility callbacks follow transitions, and only local cancellation sends a command once", async () => {
  const result = await page.evaluate<{
    changes: { open: boolean; hidden: boolean; reported: boolean }[]; commands: string[];
  }>(`(() => {
    const changes = [], commands = [];
    const panel = new tradeFixture.TradePanel({
      send: op => commands.push(op), hover() {}, warn() {},
      changed: open => changes.push({ open, hidden: panel.root.hidden, reported: panel.open }),
    });
    const trade = ${JSON.stringify(emptyTrade)};
    panel.update(null);
    panel.update(trade);
    panel.update({ ...trade, theirs: { ...trade.theirs, accepted: true } });
    panel.cancel();
    panel.cancel();
    panel.update(null);
    panel.update(trade);
    // Server completion/cancellation (and session reset) close without sending a cancellation.
    panel.update(null);
    panel.update(null);
    panel.update(trade);
    panel.root.querySelector('.close').click();
    panel.root.querySelector('.close').click();
    return { changes, commands };
  })()`);
  expect(result.changes).toEqual(Array.from({ length: 6 }, (_, index) => ({
    open: index % 2 === 0, hidden: index % 2 !== 0, reported: index % 2 === 0,
  })));
  expect(result.commands).toEqual(["trade_cancel", "trade_cancel"]);
});
