import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "../../tools/lib/cdp";
import { PAGE_WAIT_MS, pageTimeouts, takeDom } from "../harness/dom";
import { serveHud } from "./fit";

pageTimeouts();

let page: Page, port: number, stop: (() => void) | undefined;
beforeAll(async () => {
  const server = await serveHud("tests/hud/gear-guess.fixture.ts");
  port = server.port!;
  stop = () => server.stop(true);
  page = await takeDom();
  await page.setViewport({ width: 1280, height: 900, dpr: 1 });
});
afterAll(async () => {
  await page?.close();
  stop?.();
});

async function withHud(run: (page: Page) => Promise<void>) {
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitFor("!!window.gearFixture", PAGE_WAIT_MS);
  await page.evaluate("localStorage.clear()");
  page.problems.length = 0;
  await run(page);
  expect(page.problems).toEqual([]);
}

const WINDOW = `{ sourceId: 'wreck-1', name: 'Wreck', items: [
  { instanceId: 'l0', itemId: 'IRON_ORE', count: 4 }, { instanceId: 'l1', itemId: 'FUSE_CLIP', count: 2 }] }`;

test("a loot row goes at the press with its sound, and a refusal brings it back", () => withHud(async page => {
  const seen = await page.evaluate<Record<string, unknown>>(`(() => {
    const f = window.gearFixture();
    f.hud.message('loot_window', ${WINDOW});
    const before = f.lootRows();
    document.querySelector('.loot-row[data-index="1"]').click();
    const taken = { rows: f.lootRows(), cues: [...f.cues], heard: f.hud.pressedLoot(), sent: f.commands.at(-1) };
    f.ack(1, 'REJECTED', 'BAGS_FULL');
    const refused = { rows: f.lootRows(), heard: f.hud.pressedLoot() };
    document.querySelector('.loot-row[data-index="0"]').click();
    f.hud.message('loot_window', { sourceId: 'wreck-1', name: 'Wreck', items: [null, { instanceId: 'l1', itemId: 'FUSE_CLIP', count: 2 }] });
    f.ack(2);
    return { before, taken, refused, applied: { rows: f.lootRows(), cues: [...f.cues], heard: f.hud.pressedLoot() } };
  })()`);
  expect(seen).toEqual({
    before: ["0", "1"],
    taken: { rows: ["0"], cues: ["loot_take"], heard: true, sent: { seq: 1, op: "loot_take", d: { sourceId: "wreck-1", index: 1 } } },
    refused: { rows: ["0", "1"], heard: false },
    applied: { rows: ["1"], cues: ["loot_take", "ui_deny", "loot_take"], heard: false },
  });
}), 30_000);

test("Take all and the interact key close the window at the press, and a refusal reopens it as it was", () => withHud(async page => {
  const seen = await page.evaluate<Record<string, unknown>>(`(() => {
    const f = window.gearFixture();
    f.hud.message('loot_window', ${WINDOW});
    document.querySelector('.loot-panel .panel-foot button').click();
    const button = { shown: f.lootShown(), sent: f.commands.at(-1) };
    f.ack(1, 'REJECTED', 'BAGS_FULL');
    const reopened = { shown: f.lootShown(), rows: f.lootRows() };
    f.hud.action('interact', true);
    const key = { shown: f.lootShown(), sent: f.commands.at(-1) };
    f.hud.message('loot_closed', { sourceId: 'wreck-1' });
    f.ack(2);
    return { button, reopened, key, after: f.lootShown() };
  })()`);
  expect(seen).toEqual({
    button: { shown: false, sent: { seq: 1, op: "loot_take", d: { sourceId: "wreck-1" } } },
    reopened: { shown: true, rows: ["0", "1"] },
    key: { shown: false, sent: { seq: 2, op: "loot_take", d: { sourceId: "wreck-1" } } },
    after: false,
  });
}), 30_000);

test("Auto loot is one command: the window never shows between the press and the answer, and a refusal leaves it open", () => withHud(async page => {
  const seen = await page.evaluate<Record<string, unknown>>(`(() => {
    const f = window.gearFixture();
    f.settings.autoLoot = true;
    f.hud.action('interact', true);
    const sent = f.commands.map(command => ({ op: command.op, d: command.d }));
    const cues = [...f.cues];
    f.hud.message('loot_window', ${WINDOW});
    const arriving = f.lootShown();
    f.hud.message('loot_closed', { sourceId: 'wreck-1' });
    f.ack(1);
    const taken = f.lootShown();
    f.hud.action('interact', true);
    f.hud.message('loot_window', ${WINDOW});
    f.ack(2, 'REJECTED', 'BAGS_FULL');
    const refused = { shown: f.lootShown(), rows: f.lootRows() };
    f.hud.message('loot_closed', { sourceId: 'wreck-1' });
    f.settings.autoLoot = false;
    f.hud.action('interact', true, true);
    const inverted = f.commands.at(-1);
    f.hud.action('interact', true);
    const manual = f.commands.at(-1);
    return { sent, cues, arriving, taken, refused, inverted, manual };
  })()`);
  expect(seen).toEqual({
    sent: [{ op: "interact", d: { entityId: "wreck-1", takeAll: true } }],
    cues: ["loot_take"],
    arriving: false,
    taken: false,
    refused: { shown: true, rows: ["0", "1"] },
    inverted: { seq: 3, op: "interact", d: { entityId: "wreck-1", takeAll: true } },
    manual: { seq: 4, op: "interact", d: { entityId: "wreck-1" } },
  });
}), 30_000);

test("a bag move shows at the press, and a refusal puts every slot back as it was", () => withHud(async page => {
  const seen = await page.evaluate<Record<string, unknown>>(`(() => {
    const f = window.gearFixture();
    const start = f.bags();
    f.drop(0, 5);
    const swapped = f.bags();
    f.drop(1, 2);
    const merged = f.bags();
    f.ack(1, 'REJECTED', 'INVALID');
    const one = f.bags();
    f.ack(2, 'REJECTED', 'INVALID');
    return { start, swapped, merged, one, back: f.bags(), sent: f.commands.map(command => command.d) };
  })()`);
  expect(seen).toEqual({
    start: ["BAYWARD_PULSE_GUN×1", "IRON_ORE×3", "IRON_ORE×2", ...Array(13).fill(null)],
    swapped: [null, "IRON_ORE×3", "IRON_ORE×2", null, null, "BAYWARD_PULSE_GUN×1", ...Array(10).fill(null)],
    merged: [null, null, "IRON_ORE×5", null, null, "BAYWARD_PULSE_GUN×1", ...Array(10).fill(null)],
    one: ["BAYWARD_PULSE_GUN×1", null, "IRON_ORE×5", ...Array(13).fill(null)],
    back: ["BAYWARD_PULSE_GUN×1", "IRON_ORE×3", "IRON_ORE×2", ...Array(13).fill(null)],
    sent: [{ from: 0, to: 5 }, { from: 1, to: 2 }],
  });
}), 30_000);

test("offline, a bag move is neither sent nor shown and says it waits on the reconnection; a world click targets and says the same", () => withHud(async page => {
  const seen = await page.evaluate<Record<string, unknown>>(`(() => {
    const f = window.gearFixture(false, true);
    const start = f.bags();
    f.drop(0, 5);
    const moved = { bags: f.bags(), attempted: [...f.attempted], feedback: [...f.feedback] };
    f.feedback.length = f.attempted.length = 0;
    f.hud.toggle('progress');
    const progress = { attempted: [...f.attempted], feedback: [...f.feedback] };
    f.attempted.length = 0;
    f.hud.click('wreck-1', 'INTERACT', false);
    return { start, moved, progress, target: f.hud.target(), clicked: f.attempted, feedback: f.feedback };
  })()`);
  expect(seen.moved).toEqual({ bags: seen.start, attempted: ["item_move"], feedback: ["Can't do that while reconnecting"] });
  // The Progress window's own refresh is not the player's press: it goes unsent without a word.
  expect(seen.progress).toEqual({ attempted: ["completion_open"], feedback: [] });
  // A right-click on the wreck targets it and tries no command: it says it waits on the reconnection, as the move did.
  expect(seen.target).toBe("wreck-1");
  expect(seen.clicked).toEqual([]);
  expect(seen.feedback).toEqual(["Can't do that while reconnecting"]);
}), 30_000);

test("equipping and unequipping swap at the press with one equip sound, and a refusal restores the weapon and the bags", () => withHud(async page => {
  const seen = await page.evaluate<Record<string, unknown>>(`(() => {
    const f = window.gearFixture();
    const worn = () => ({ weapon: f.hud.character().weapon.itemId, slot0: f.hud.character().slots[0]?.itemId ?? null });
    document.querySelector('.bags-panel [data-index="0"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const equipped = { ...worn(), cues: [...f.cues] };
    f.ack(1);
    const answered = [...f.cues];
    document.querySelector('.bags-panel [data-index="0"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    f.ack(2, 'REJECTED', 'IN_COMBAT');
    const refused = worn();
    document.querySelector('.character-panel [data-slot="WEAPON"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const off = { weapon: f.hud.character().weapon, slot3: f.hud.character().slots[3]?.itemId ?? null };
    f.ack(3, 'REJECTED', 'BAGS_FULL');
    return { equipped, answered, refused, off, restored: worn(), sent: f.commands.map(command => command.op) };
  })()`);
  expect(seen).toEqual({
    equipped: { weapon: "BAYWARD_PULSE_GUN", slot0: "WARDEN_SIDEARM", cues: ["equip"] },
    answered: ["equip"],
    refused: { weapon: "WARDEN_SIDEARM", slot0: "BAYWARD_PULSE_GUN" },
    off: { weapon: null, slot3: "WARDEN_SIDEARM" },
    restored: { weapon: "WARDEN_SIDEARM", slot0: "BAYWARD_PULSE_GUN" },
    sent: ["equip", "equip", "unequip"],
  });
}), 30_000);

test("a take lands its items in the bags at the press as the server places them, and a refusal takes them out again", () => withHud(async page => {
  const seen = await page.evaluate<Record<string, unknown>>(`(() => {
    const f = window.gearFixture();
    f.hud.message('loot_window', ${WINDOW});
    const start = f.bags().slice(0, 5);
    document.querySelector('.loot-panel .panel-foot button').click();
    const taken = f.bags().slice(0, 5);
    f.ack(1, 'REJECTED', 'BAGS_FULL');
    return { start, taken, refused: f.bags().slice(0, 5) };
  })()`);
  expect(seen).toEqual({
    start: ["BAYWARD_PULSE_GUN×1", "IRON_ORE×3", "IRON_ORE×2", null, null],
    taken: ["BAYWARD_PULSE_GUN×1", "IRON_ORE×7", "IRON_ORE×2", "FUSE_CLIP×2", null],
    refused: ["BAYWARD_PULSE_GUN×1", "IRON_ORE×3", "IRON_ORE×2", null, null],
  });
}), 30_000);

test("bags that can't hold a stack leave it in the window with no guess or sound; one that fits goes", () => withHud(async page => {
  const seen = await page.evaluate<Record<string, unknown>>(`(() => {
    const f = window.gearFixture(true);
    f.hud.message('loot_window', ${WINDOW});
    document.querySelector('.loot-row[data-index="1"]').click();
    const stuck = { rows: f.lootRows(), cues: [...f.cues], heard: f.hud.pressedLoot(), sent: f.commands.at(-1).d };
    document.querySelector('.loot-row[data-index="0"]').click();
    return { stuck, merged: { rows: f.lootRows(), ore: f.bags()[1], cues: [...f.cues] } };
  })()`);
  expect(seen).toEqual({
    stuck: { rows: ["0", "1"], cues: [], heard: false, sent: { sourceId: "wreck-1", index: 1 } },
    merged: { rows: ["1"], ore: "IRON_ORE×7", cues: ["loot_take"] },
  });
}), 30_000);

test("Take all with full bags takes what tops up their stacks at the press and leaves the rest in the window", () => withHud(async page => {
  const seen = await page.evaluate<Record<string, unknown>>(`(() => {
    const f = window.gearFixture(true);
    f.hud.message('loot_window', { sourceId: 'wreck-1', name: 'Wreck', items: [
      { instanceId: 'l0', itemId: 'IRON_ORE', count: 20 }, { instanceId: 'l1', itemId: 'IRON_ORE', count: 20 },
      { instanceId: 'l2', itemId: 'FUSE_CLIP', count: 2 }] });
    document.querySelector('.loot-panel .panel-foot button').click();
    const left = [...document.querySelectorAll('.loot-row')].map(row => [row.dataset.index, row.querySelector('.count')?.textContent ?? '1']);
    return { left, ore: f.bags().slice(1, 3), cues: [...f.cues], shown: f.lootShown() };
  })()`);
  expect(seen).toEqual({
    left: [["1", "5"], ["2", "2"]],
    ore: ["IRON_ORE×20", "IRON_ORE×20"],
    cues: ["loot_take"],
    shown: true,
  });
}), 30_000);

test("gear changes the bar at the press, snaps it back on a refusal, and is refused at once in a fight", () => withHud(async page => {
  const seen = await page.evaluate<Record<string, unknown>>(`(() => {
    const f = window.gearFixture();
    const before = f.bar();
    const press = () => document.querySelector('.bags-panel [data-index="0"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    press();
    const after = f.bar();
    f.ack(1, 'REJECTED', 'ON_COOLDOWN');
    const restored = f.bar();
    f.hud.message('combat', { inCombat: true });
    const sent = f.commands.length, cues = f.cues.length;
    press();
    return { changed: JSON.stringify(before) !== JSON.stringify(after), restored: JSON.stringify(restored) === JSON.stringify(before),
      refusedAtOnce: f.commands.length === sent && f.cues.slice(cues).join() === 'ui_deny', weapon: f.hud.character().weapon.itemId };
  })()`);
  expect(seen).toEqual({ changed: true, restored: true, refusedAtOnce: true, weapon: "WARDEN_SIDEARM" });
}), 30_000);

test("a buff chip right-clicked off your frame goes at the press without your menu; a refusal brings it back, a debuff stays", () => withHud(async page => {
  const seen = await page.evaluate<Record<string, unknown>>(`(() => {
    const f = window.gearFixture();
    f.hud.message('character_update', { buffs: [{ itemId: 'QUICKWIRE_TONIC', startAt: 0, endsAt: 20000 }] });
    f.hud.message('combat', { statuses: [
      { id: 'OVERCLOCK', sourceId: 'captain', startAt: 0, endsAt: 5000 },
      { id: 'TONIC', abilityId: 'QUICKWIRE_TONIC', sourceId: 'captain', startAt: 0, endsAt: 20000 },
      { id: 'SLOWED', sourceId: 'enemy', startAt: 0, endsAt: 5000 }] });
    const chips = () => {
      f.hud.frame(performance.now());
      return [...document.querySelectorAll('.player-frame .status')].map(chip => chip.dataset.hint.split('\\n')[0]);
    };
    const right = name => {
      const chip = [...document.querySelectorAll('.player-frame .status')].find(chip => chip.dataset.hint.startsWith(name));
      chip.dispatchEvent(new PointerEvent('pointerdown', { button: 2, bubbles: true }));
      chip.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }));
      chip.dispatchEvent(new PointerEvent('pointerup', { button: 2, bubbles: true }));
    };
    const before = chips();
    right('Quickwire');
    const tonic = { chips: chips(), buffs: f.hud.character().buffs.length, sent: f.commands.at(-1), menus: f.menus.length };
    f.ack(1, 'REJECTED', 'TRANSFERRING');
    const refused = chips();
    right('Overclock');
    const overclock = { chips: chips(), sent: f.commands.at(-1), menus: f.menus.length };
    right('Slowed');
    return { before, tonic, refused, overclock, slowed: { chips: chips(), sent: f.commands.length, menus: f.menus } };
  })()`);
  expect(seen).toEqual({
    before: ["Slowed", "Overclock", "Quickwire No. 3"],
    tonic: { chips: ["Slowed", "Overclock"], buffs: 0, sent: { seq: 1, op: "buff_cancel", d: { itemId: "QUICKWIRE_TONIC" } }, menus: 0 },
    refused: ["Slowed", "Overclock", "Quickwire No. 3"],
    overclock: { chips: ["Slowed", "Quickwire No. 3"], sent: { seq: 2, op: "buff_cancel", d: { status: "OVERCLOCK" } }, menus: 0 },
    // A control laid on you is not yours to end: the right-click is the frame's own, your menu.
    slowed: { chips: ["Slowed", "Quickwire No. 3"], sent: 2, menus: ["captain"] },
  });
}), 30_000);

test("a chest take-all that left items says why when its window opens", () => withHud(async page => {
  const seen = await page.evaluate<unknown[]>(`(() => {
    const f = window.gearFixture();
    f.hud.message('loot_window', { ...${WINDOW}, refused: 'BAGS_FULL' });
    return [f.lootShown(), f.cues];
  })()`);
  expect(seen).toEqual([true, ["ui_deny"]]);
}), 30_000);
