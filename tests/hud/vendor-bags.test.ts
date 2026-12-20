import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "../../tools/lib/cdp";
import { launchFit } from "./fit";
import { pageTimeouts } from "../harness/dom";

pageTimeouts();

let page: Page, stop: () => void;
beforeAll(async () => {
  const launched = await launchFit();
  page = launched.page;
  stop = () => launched.server.stop(true);
});
afterAll(async () => { await page?.close(); stop?.(); });

test("an unaccepted shop action never falls through, while normal bag use outside shops is unchanged", async () => {
  await page.setViewport({ width: 1920, height: 1080, dpr: 1 });
  const refused = await page.evaluate<unknown[]>(`(() => {
    const gallery = window.frontierGallery;
    gallery.render('vendor','ZONE');
    // Unknown shops accept no items: exercise the refusal path with otherwise usable items.
    gallery.message('vendor_open',{talk:'unaccepted',vendorId:'UNKNOWN_SHOP',npcId:'FARADAY_STORES_KEEPER',stock:[]});
    gallery.commands.length = 0;
    for (const index of [0,3,5]) document.querySelector('.bags-panel .bag-grid [data-index="'+index+'"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
    return [...gallery.commands];
  })()`);
  expect(refused).toEqual([]);
  const used = await page.evaluate<{ op: string; d: Record<string, unknown> }[]>(`(() => {
    const gallery = window.frontierGallery;
    document.querySelector('.vendor-panel .close').click();
    gallery.commands.length = 0;
    for (const index of [0,3,5]) document.querySelector('.bags-panel .bag-grid [data-index="'+index+'"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
    return [...gallery.commands];
  })()`);
  // The blueprint is already unlocked: the press is refused on the spot and sends nothing.
  expect(used.map(command => command.op)).toEqual(["item_use", "equip"]);
});

test("a vendor press and an item use answer at once and roll back on refusal; Accept stays pressable until accepted", async () => {
  await page.setViewport({ width: 1920, height: 1080, dpr: 1 });
  const result = await page.evaluate<Record<string, unknown>>(`(() => {
    const gallery = window.frontierGallery;
    const answer = (status, reason) => gallery.message('command_result', { ack: gallery.sequence, status, reason });
    const busy = element => element.getAttribute('aria-busy') === 'true';
    const credits = () => Number(document.querySelector('.bags-panel .purse').textContent.replace(/\D/g, ''));
    const out = {};

    gallery.render('vendor', 'ZONE');
    gallery.commands.length = 0;
    const row = document.querySelector('.vendor-panel .shop-row:not([aria-disabled="true"])');
    const before = credits();
    row.click();
    out.buyOp = gallery.commands.at(-1).op;
    out.buyShown = [credits() < before, busy(document.querySelector('.vendor-panel .shop-row'))];
    answer('REJECTED', 'BAGS_FULL');
    out.buyRefused = credits() === before;

    // Selling is the bags' right-click while the vendor is open.
    let index = -1;
    for (const slot of document.querySelectorAll('.bags-panel .bag-grid [data-index]')) {
      gallery.commands.length = 0;
      slot.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      if (gallery.commands.at(-1)?.op === 'vendor_sell') { index = Number(slot.dataset.index); break; }
    }
    const sold = () => document.querySelector('.bags-panel .bag-grid [data-index="' + index + '"]');
    out.sellShown = [index >= 0 && sold().hasAttribute('data-empty'), credits() > before, busy(sold())];
    answer('REJECTED', 'OUT_OF_REACH');
    out.sellRefused = [!sold().hasAttribute('data-empty'), credits() === before];

    // Closing the shop closes the bags it opened: open them again to watch the use.
    document.querySelector('.vendor-panel .close').click();
    gallery.action('bag');
    // An item use answers at once: the stack is one fewer, no ring; the Jolt group's cooldown refuses the next Jolt on the press.
    const slot = n => document.querySelector('.bags-panel .bag-grid [data-index="' + n + '"]');
    const count = n => slot(n).querySelector('.count')?.textContent ?? '';
    const press = n => slot(n).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    gallery.commands.length = 0;
    const heldBefore = count(0);
    press(0);
    out.useOp = gallery.commands.at(-1).op;
    out.useShown = [heldBefore, count(0), busy(slot(0))];
    gallery.commands.length = 0;
    press(23);
    out.useCooldown = gallery.commands.length;
    answer('REJECTED', 'IN_COMBAT');
    out.useRefused = [count(0), busy(slot(0))];
    press(23);
    out.useAgain = gallery.commands.at(-1)?.op;
    answer('REJECTED', 'IN_COMBAT');

    const trade = { id: 't', yours: { id: 'a', name: 'Ada', items: [], credits: 0, accepted: false },
      theirs: { id: 'b', name: 'Cora', items: [], credits: 0, accepted: false } };
    gallery.message('trade_state', { trade });
    const accept = document.querySelector('.trade-panel .panel-foot .primary');
    gallery.commands.length = 0;
    accept.click();
    out.acceptOp = gallery.commands.at(-1).op;
    out.acceptPressed = accept.disabled;
    answer('REJECTED', 'INVALID');
    out.acceptRefused = accept.disabled;
    gallery.message('trade_state', { trade: { ...trade, yours: { ...trade.yours, accepted: true } } });
    out.acceptAccepted = accept.disabled;
    return out;
  })()`);
  expect(result).toEqual({
    buyOp: "vendor_buy", buyShown: [true, false], buyRefused: true,
    sellShown: [true, true, false], sellRefused: [true, true],
    useOp: "item_use", useShown: ["3", "2", false], useCooldown: 0, useRefused: ["3", false], useAgain: "item_use",
    acceptOp: "trade_accept", acceptPressed: false, acceptRefused: false, acceptAccepted: true,
  });
});
