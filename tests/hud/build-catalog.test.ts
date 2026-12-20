import { afterAll, beforeAll, expect, test } from "bun:test";
import { CONTENT } from "../../src/shared/content";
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

const press = (action: string) => page.evaluate(`window.frontierGallery.action(${JSON.stringify(action)}); window.frontierGallery.settle();`);
/** Whether the catalog shows, its recently used row's piece ids in order, its grid's, and the one held. */
const catalog = () => page.evaluate<{ shown: boolean; recent: string[]; grid: string[]; held: string | null }>(`(() => {
  const root = document.querySelector('.build-catalog'), ids = selector => [...root.querySelectorAll(selector)].map(tile => tile.dataset.decor);
  return { shown: root.checkVisibility({ checkVisibilityCSS: true }), recent: ids('.catalog-recent .tile[data-decor]'), grid: ids('.catalog-grid .tile[data-decor]'),
    held: root.querySelector('.tile[data-held]')?.dataset.decor ?? null };
})()`);

const box = (selector: string) => page.evaluate<number[]>(`(r => [r.left, r.top, r.right, r.bottom].map(Math.round))(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect())`);

test("in build mode keys 1–0 pick the recently used row, one slot a piece, which holds still under them; off, they pick nothing", async () => {
  await page.setViewport({ width: 1920, height: 1080, dpr: 1 });
  await page.evaluate(`window.frontierGallery.configure(false, false, false); window.frontierGallery.render("fit-decor", "INTERIOR"); window.frontierGallery.settle();`);
  // The fixture picked two pieces in each of four categories, then a furniture piece.
  const { recent, held } = await catalog();
  expect(recent.length).toBe(9);
  expect(held).toBe(recent[0]!);
  await press("ability2");
  expect(await catalog()).toMatchObject({ shown: true, held: recent[1], recent });
  await press("ability1");
  expect(await catalog()).toMatchObject({ held: recent[0], recent });

  // A piece already in the row keeps its slot.
  await page.evaluate(`document.querySelectorAll('.build-catalog .catalog-recent .tile')[3].click(); window.frontierGallery.settle();`);
  expect((await catalog()).recent).toEqual(recent);
  expect((await catalog()).held).toBe(recent[3]!);

  // A piece the row lacks comes in at key 1.
  await page.evaluate(`document.querySelector('.build-catalog [data-catalog-tab="PLANTS"]').click()`);
  const plant = (await catalog()).grid.find(id => !recent.includes(id))!;
  await page.evaluate(`document.querySelector('.build-catalog .catalog-grid .tile[data-decor="${plant}"]').click(); window.frontierGallery.settle();`);
  expect(await catalog()).toMatchObject({ held: plant, recent: [plant, ...recent] });

  await press("buildMode");
  expect(await catalog()).toMatchObject({ shown: false, held: null });
  await press("ability2");
  expect(await catalog()).toMatchObject({ shown: false, held: null });

  await press("buildMode");
  expect((await catalog()).shown).toBe(true);
  await press("ability2");
  expect((await catalog()).held).toBe(recent[0]!);
});

test("with a piece on the pointer the key line over the catalog names the keys that act on it, both turns as one; with none it is gone", async () => {
  const cues = () => page.evaluate<string[] | null>(`(line => line.checkVisibility({ checkVisibilityCSS: true })
    ? [...line.children].map(cue => [...cue.childNodes].map(node => node.textContent).join(' ')) : null)(document.querySelector('.build-keys'))`);
  await page.evaluate(`window.frontierGallery.configure(false, false, false); window.frontierGallery.render("build-catalog", "INTERIOR"); window.frontierGallery.settle();`);
  expect(await cues()).toEqual(["R T Turn", "Delete Remove"]);
  await page.evaluate(`window.frontierGallery.configure(false, false, false); window.frontierGallery.render("build-catalog-new", "INTERIOR"); window.frontierGallery.settle();`);
  expect(await cues()).toBeNull();
});

test("an unowned piece shown with All picks nothing, and its tooltip says where it comes from", async () => {
  await page.evaluate(`window.frontierGallery.configure(false, false, false); window.frontierGallery.render("build-catalog-all", "INTERIOR"); window.frontierGallery.settle();`);
  const tip = await page.evaluate<string>(`document.querySelector('#shared-tooltip')?.innerText ?? ''`);
  expect(tip.split("\n").filter(line => line.trim()).length).toBe(2);
  await page.evaluate(`document.querySelector('.build-catalog .catalog-grid .tile[data-unowned]').click(); window.frontierGallery.settle();`);
  expect((await catalog()).held).toBeNull();
});

test("the recently used row's keys follow Settings › Keybinds", async () => {
  await page.evaluate(`window.frontierGallery.configure(false, false, false); window.frontierGallery.render("fit-decor", "INTERIOR"); window.frontierGallery.settle();`);
  const keys = () => page.evaluate<string[]>(`[...document.querySelectorAll('.build-catalog .catalog-recent .tile kbd')].map(kbd => kbd.hidden ? '' : kbd.textContent)`);
  expect((await keys()).slice(0, 3)).toEqual(["1", "2", "3"]);
  // Key 2 given to the first slot: the first slot reads 2, and the second takes the 1 it gave up.
  await page.evaluate(`window.frontierGallery.bind("ability1", "Digit2")`);
  expect((await keys()).slice(0, 3)).toEqual(["2", "1", "3"]);
  await page.evaluate(`window.frontierGallery.bind("ability1", null)`);
  expect((await keys()).slice(0, 3)).toEqual(["1", "2", "3"]);
});

/** The catalog's open tab, as its root says. */
const tab = () => page.evaluate<string | undefined>("document.querySelector('.build-catalog').dataset.tab");
const clickIn = (selector: string) => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click(); window.frontierGallery.settle();`);

test("the first time a captain opens the catalog it opens on All; after that on the tab they used last, remembered for that captain", async () => {
  await page.evaluate(`window.frontierGallery.configure(false, false, false); window.frontierGallery.render("build-catalog-new", "INTERIOR"); window.frontierGallery.settle();`);
  // Nothing remembered for this captain: the catalog opens on All.
  const remembered = `Object.keys(localStorage).filter(key => key.endsWith(':build-tab'))`;
  await page.evaluate(`for (const key of ${remembered}) localStorage.removeItem(key)`);
  await press("buildMode");
  await press("buildMode");
  expect(await tab()).toBe("ALL");
  // Every tab is there in one row: All, the piece categories, then Rooms, Styles and Lighting, and search at the end.
  expect(await page.evaluate<string[]>("[...document.querySelectorAll('.build-catalog .catalog-tabs > *')].map(tab => tab.dataset.catalogTab ?? (tab.hasAttribute('data-catalog-find') ? 'SEARCH' : '?'))"))
    .toEqual(["ALL", "FURNITURE", "LIGHTING", "WALL", "PLANTS", "RUGS", "PROPS", "PETS", "FIXTURES", "ARCADE", "ROOMS", "STYLES", "MOODS", "SEARCH"]);
  // A tab used, build mode left and taken up again: it opens there, as it does from what the captain's storage keeps.
  await clickIn('.build-catalog [data-catalog-tab="ROOMS"]');
  await press("buildMode");
  await page.evaluate(`window.frontierGallery.settle()`);
  expect(await page.evaluate<string[]>(`${remembered}.map(key => localStorage.getItem(key))`)).toEqual(['"ROOMS"']);
  await page.evaluate(`for (const key of ${remembered}) localStorage.setItem(key, '"MOODS"')`);
  await press("buildMode");
  expect(await tab()).toBe("MOODS");
});

test("Rooms: a library room pressed joins at once and is chosen, one in the cabin chosen shows Turn and Remove, refused greyed with what to do", async () => {
  await page.evaluate(`window.frontierGallery.configure(false, false, false); window.frontierGallery.render("build-rooms", "INTERIOR"); window.frontierGallery.settle();`);
  const room = await page.evaluate<string>(`[...document.querySelectorAll('.build-catalog .tile[data-catalog-room]:not([data-placed]):not([data-refused]):not([data-unowned])')]
    .map(tile => tile.dataset.catalogRoom).find(design => !${JSON.stringify(Object.keys(CONTENT.rooms).filter(design => CONTENT.rooms[design]!.role === "HELM"))}.includes(design))`);
  const sent = await page.evaluate<number>("window.frontierGallery.commands.length");
  const count = () => page.evaluate<{ text: string; full: boolean }>("(c => ({ text: c.textContent, full: 'full' in c.dataset }))(document.querySelector('.build-catalog .catalog-title .catalog-count'))");
  const [placed, capacity] = (await count()).text.split(" / ").map(Number) as [number, number];
  expect(placed).toBeLessThan(capacity);
  await clickIn(`.build-catalog [data-catalog-room="${room}"]`);
  // The count beside the tab's name follows the room joined.
  expect(await count()).toEqual({ text: `${placed + 1} / ${capacity}`, full: placed + 1 >= capacity });
  // One press: the room is sent to the cabin, its tile now in the cabin and chosen, Turn and Remove beside its name.
  expect(await page.evaluate<string[]>(`window.frontierGallery.commands.slice(${sent}).map(command => command.op)`)).toEqual(["interior_apply"]);
  expect(await page.evaluate<boolean>(`!!document.querySelector('.build-catalog [data-catalog-room="${room}"][data-placed][data-held]')`)).toBe(true);
  expect(await page.evaluate<string[]>("[...document.querySelectorAll('.build-catalog .catalog-title [data-turn-room], .build-catalog .catalog-title [data-remove-room]')].map(button => button.textContent)")).toEqual(["Turn room", "Remove room"]);

  await page.evaluate(`window.frontierGallery.configure(false, false, false); window.frontierGallery.render("build-rooms-chosen", "INTERIOR"); window.frontierGallery.settle();`);
  expect(await page.evaluate<boolean>("!!document.querySelector('.build-catalog [data-turn-room]')")).toBe(true);
  expect(await page.evaluate<boolean>("!!document.querySelector('.build-catalog [data-remove-room][data-refused]')")).toBe(true);
  expect(await page.evaluate<string>(`document.querySelector('#shared-tooltip')?.innerText ?? ''`)).toMatch(/^Remove the .+ first: the .+ is (its|their) only way in/);
  // Pressed anyway, it says why and sends nothing.
  const before = await page.evaluate<number>("window.frontierGallery.commands.length");
  await clickIn(".build-catalog [data-remove-room]");
  expect(await page.evaluate<number>("window.frontierGallery.commands.length")).toBe(before);
});

test("Styles and Lighting have Owned and All as every tab does: Owned what can be used now, All the rest greyed, a mood not learned refused", async () => {
  const rows = (attribute: string) => page.evaluate<{ id: string; checked: boolean; refused: boolean }[]>(`[...document.querySelectorAll('.build-catalog [data-${attribute}]')]
    .map(row => ({ id: row.dataset.${attribute}, checked: row.getAttribute('aria-checked') === 'true', refused: row.hasAttribute('data-refused') }))`);
  const everything = (on: boolean) => page.evaluate(`document.querySelector('.build-catalog [data-catalog-switch="${on ? "ALL" : "OWNED"}"]').click(); window.frontierGallery.settle();`);
  await page.evaluate(`window.frontierGallery.configure(false, false, false); window.frontierGallery.render("build-styles", "INTERIOR"); window.frontierGallery.settle();`);
  expect(await page.evaluate<string>("document.querySelector('.build-catalog .catalog-title').innerText")).toBe("Lounge");
  expect(await page.evaluate<boolean>("document.querySelector('.build-catalog .catalog-switches').checkVisibility({ visibilityProperty: true })")).toBe(true);
  // Owned: only the styles the room can be furnished in now, the one it stands in first and Empty last.
  await everything(false);
  const usable = await rows("style");
  expect(usable[0]).toMatchObject({ checked: true, refused: false });
  expect(usable.at(-1)).toMatchObject({ id: "EMPTY", refused: false });
  expect(usable.some(style => style.refused)).toBe(false);
  // All: the styles lacking pieces too, greyed, in their places.
  await everything(true);
  const styles = await rows("style");
  expect(styles.length).toBeGreaterThan(usable.length);
  expect(styles.filter(style => !style.refused)).toEqual(usable);
  await page.evaluate(`document.querySelector('.build-catalog [data-style][data-refused]').dispatchEvent(new MouseEvent('mouseenter')); window.frontierGallery.settle();`);
  expect(await page.evaluate<string>(`document.querySelector('#shared-tooltip')?.innerText ?? ''`)).toMatch(/^Missing pieces/);

  await page.evaluate(`window.frontierGallery.configure(false, false, false); window.frontierGallery.render("build-lighting", "INTERIOR"); window.frontierGallery.settle();`);
  await everything(false);
  expect(await rows("mood")).toEqual([{ id: "WARM", checked: true, refused: false }, { id: "COOL", checked: false, refused: false }]);
  await everything(true);
  expect(await rows("mood")).toEqual([{ id: "WARM", checked: true, refused: false }, { id: "COOL", checked: false, refused: false },
    { id: "DIM", checked: false, refused: true }, { id: "VIVID", checked: false, refused: true }]);
  await page.evaluate(`document.querySelector('.build-catalog [data-mood="DIM"]').dispatchEvent(new MouseEvent('mouseenter')); window.frontierGallery.settle();`);
  // Its tooltip says where it comes from; pressed, nothing is sent.
  expect((await page.evaluate<string>(`document.querySelector('#shared-tooltip')?.innerText ?? ''`)).split("\n").filter(line => line.trim()).length).toBe(2);
  const before = await page.evaluate<number>("window.frontierGallery.commands.length");
  await clickIn('.build-catalog [data-mood="DIM"]');
  expect(await page.evaluate<number>("window.frontierGallery.commands.length")).toBe(before);
  await clickIn('.build-catalog [data-mood="COOL"]');
  expect(await page.evaluate<{ op: string }[]>("window.frontierGallery.commands.slice(-1)")).toEqual([expect.objectContaining({ op: "interior_apply" })]);
});

test("in build mode the interact key at a doorway opens nothing", async () => {
  await page.evaluate(`window.frontierGallery.configure(false, false, false); window.frontierGallery.render("build-rooms", "INTERIOR"); window.frontierGallery.settle();`);
  const sent = await page.evaluate<number>("window.frontierGallery.commands.length"), panels = await page.evaluate<number>("document.querySelectorAll('[data-hud-region]:not([hidden])').length");
  await press("interact");
  expect(await page.evaluate<number>("window.frontierGallery.commands.length")).toBe(sent);
  expect(await page.evaluate<number>("document.querySelectorAll('[data-hud-region]:not([hidden])').length")).toBe(panels);
});

test("in build mode away from doorways the interact key neither sets down nor picks up a piece", async () => {
  await page.evaluate(`window.frontierGallery.configure(false, false, false); window.frontierGallery.render("fit-decor", "INTERIOR"); window.frontierGallery.settle();`);
  const before = await catalog(), sent = await page.evaluate<number>("window.frontierGallery.commands.length");
  await press("interact");
  expect((await catalog()).held).toBe(before.held);
  expect(await page.evaluate<number>("window.frontierGallery.commands.length")).toBe(sent);
});

test("bags opened in build mode stand above the panel", async () => {
  for (const [width, height] of [[1920, 1080], [1280, 720]] as const) {
    await page.setViewport({ width, height, dpr: 1 });
    await page.evaluate(`window.frontierGallery.configure(false, false, false); window.frontierGallery.render("fit-decor", "INTERIOR"); window.frontierGallery.settle();`);
    await press("bag");
    const [bags, panel] = [await box(".bags-panel"), await box(".build-catalog")];
    expect(bags[3]!).toBeLessThanOrEqual(panel[1]!);
    await press("bag");
  }
});

test("the panel keeps its place and height whatever it shows: Owned or All, a piece picked, a category, search", async () => {
  await page.setViewport({ width: 1280, height: 720, dpr: 1 });
  // A new captain: one row of tiles.
  await page.evaluate(`localStorage.clear(); window.frontierGallery.configure(false, false, false); window.frontierGallery.render("build-catalog-new", "INTERIOR"); window.frontierGallery.settle();`);
  const resting = await box(".build-catalog"), picked = (await catalog()).grid.at(-1)!;
  for (const step of [
    `document.querySelector('.build-catalog [data-catalog-switch="ALL"]').click()`,
    `document.querySelector('.build-catalog [data-catalog-switch="OWNED"]').click()`,
    `document.querySelector('.build-catalog .catalog-grid .tile[data-decor="${picked}"]').click()`,
    `document.querySelector('.build-catalog [data-catalog-tab="LIGHTING"]').click()`,
    `document.querySelector('.build-catalog [data-catalog-find]').click()`,
    `document.querySelector('.build-catalog [data-catalog-tab="FURNITURE"]').click()`,
  ]) {
    await page.evaluate(`${step}; window.frontierGallery.settle();`);
    expect(await box(".build-catalog")).toEqual(resting);
  }
  expect((await catalog()).recent[0]).toBe(picked);
});

test("a press on a tile picks it even when the catalog changes under it before the release", async () => {
  await page.setViewport({ width: 1920, height: 1080, dpr: 1 });
  await page.evaluate(`localStorage.clear(); window.frontierGallery.configure(false, false, false); window.frontierGallery.render("build-catalog-new", "INTERIOR"); window.frontierGallery.settle();`);
  // A piece the captain lacks, the last in the catalog's order (so the pressed tile stays where it
  // is), to be learned while the button is down.
  const learned = await page.evaluate<string>(`(() => {
    document.querySelector('.build-catalog [data-catalog-switch="ALL"]').click();
    const id = [...document.querySelectorAll('.build-catalog .catalog-grid .tile[data-unowned]')].at(-1).dataset.decor;
    document.querySelector('.build-catalog [data-catalog-switch="OWNED"]').click();
    return id;
  })()`);
  const tile = await page.evaluate<{ x: number; y: number; id: string }>(`(() => {
    const tile = document.querySelector('.build-catalog .catalog-grid .tile[data-decor]:not([data-held])'), r = tile.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, id: tile.dataset.decor };
  })()`);
  const mouse = (type: "mouseMoved" | "mousePressed" | "mouseReleased") =>
    page.send("Input.dispatchMouseEvent", { type, x: tile.x, y: tile.y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: type === "mouseMoved" ? 0 : 1 });
  await mouse("mouseMoved");
  await mouse("mousePressed");
  await page.evaluate(`(() => {
    const unlocks = window.frontierGallery.character.unlocks;
    window.frontierGallery.message("character_update", { unlocks: { ...unlocks, DECOR: [...unlocks.DECOR, ${JSON.stringify(learned)}] } });
    window.frontierGallery.settle();
  })()`);
  expect((await catalog()).grid).toContain(learned);
  await mouse("mouseReleased");
  expect((await catalog()).held).toBe(tile.id);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1, button: "none", buttons: 0 });
});

