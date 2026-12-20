import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Page } from "../../tools/lib/cdp";
import { launchFit } from "./fit";
import { pageTimeouts } from "../harness/dom";

pageTimeouts();

/**
 * Automatic viewport scaling means HUD px are not screen px. Real pointer input (CDP Input, in screen px)
 * must land on what is drawn there: hover tips, drags from the bags and along the ability bar,
 * the map and decor picker, at a large and a compact viewport.
 */
// The scale's extremes bound every viewport in between.
const PROFILES = [
  { width: 2560, height: 1440 },
  { width: 1024, height: 576 },
] as const;

interface Point { x: number; y: number }
interface Box { left: number; top: number; right: number; bottom: number }

let page: Page | undefined, stop: (() => void) | undefined;
beforeAll(async () => {
  const launched = await launchFit();
  page = launched.page;
  stop = () => launched.server.stop(true);
});
afterAll(async () => {
  await page?.close();
  stop?.();
});

const frames = `(() => { const { promise, resolve } = Promise.withResolvers(); requestAnimationFrame(() => requestAnimationFrame(resolve)); return promise; })()`;
const settle = "window.frontierGallery.settle()";
// The fixture's one-off animations end before anything is measured: a fit fixture's refused press shakes
// ability 2's tile for 140 ms, with Web Animations the page's stylesheet does not stop.
async function render(fixture: string) {
  await page!.evaluate(`window.frontierGallery.render(${JSON.stringify(fixture)}, "ZONE"); ${settle}; for (const animation of document.getAnimations()) animation.finish();`);
}
function mouse(type: "mouseMoved" | "mousePressed" | "mouseReleased", at: Point, buttons = 0) {
  return page!.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons, clickCount: 1 });
}
async function click(at: Point) {
  await mouse("mouseMoved", at);
  await mouse("mousePressed", at, 1);
  await mouse("mouseReleased", at);
}
function box(selector: string): Promise<Box | null> {
  return page!.evaluate(`(() => {
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.checkVisibility({ checkVisibilityCSS: true }));
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  })()`);
}
async function centre(selector: string): Promise<Point> {
  const b = await box(selector);
  if (!b) throw new Error(`${selector} is not shown`);
  return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 };
}
// Slot n of the bar (0-based), in its row of six counted from the bottom (keys 1 to 6 first).
const tile = (slot: number) => `.bottom-centre .hud-bar .tiles[data-row="${Math.floor(slot / 6)}"] > :nth-child(${slot % 6 + 1})`;
const LABELS = `[...document.querySelectorAll('.bottom-centre .hud-bar .tile')].filter(t => t.checkVisibility()).map(t => t.dataset.name)`;
async function expectTooltipFits() {
  const placement = await page!.evaluate<{ inside: boolean; protectedClear: boolean; allRowsVisible: boolean; count: number; viewportOwner: boolean }>(`(() => {
    const tips = [...document.querySelectorAll('.hud-tip, .hud-tip-comparisons')], tip = document.querySelector('#shared-tooltip'), r = tip.getBoundingClientRect();
    // A tip never covers what it describes; the bags and the action bar are kept clear only of their own tips.
    const source = document.querySelector('[data-tooltip-source]');
    const own = source?.closest('.bags-panel, .hud-bar, .space-bar');
    const protectedClear = [...document.querySelectorAll('[data-tooltip-source]:not(svg)'), ...own ? [own] : []]
      .filter(el => el.checkVisibility({ checkVisibilityCSS: true })).every(el => {
        const b = el.getBoundingClientRect();
        return r.right <= b.left + 1 || r.left >= b.right - 1 || r.bottom <= b.top + 1 || r.top >= b.bottom - 1;
      });
    return { inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
      protectedClear,
      allRowsVisible: tip.scrollHeight <= tip.clientHeight + 1 && tip.scrollWidth <= tip.clientWidth + 1 &&
        [...tip.querySelectorAll('.tip-head, .tip-line')].every(el => { const row = el.getBoundingClientRect(); return row.top >= r.top - 1 && row.bottom <= r.bottom + 1; }),
      count: tips.length, viewportOwner: tip.parentElement === document.body };
  })()`);
  expect(placement).toEqual({ inside: true, protectedClear: true, allRowsVisible: true, count: 1, viewportOwner: true });
}

/** A real carry from one screen point to another: pressed, moved past the slop, carried over and let go. */
async function drag(from: Point, to: () => Promise<Point>) {
  await mouse("mouseMoved", from);
  await mouse("mousePressed", from, 1);
  await mouse("mouseMoved", { x: from.x + 12, y: from.y - 12 }, 1);
  await page!.evaluate(settle);
  const target = await to();
  await mouse("mouseMoved", target, 1);
  await mouse("mouseReleased", target);
  await page!.evaluate(settle);
}

describe("pointer input under the interface scale", () => {
  for (const profile of PROFILES) {
    test(`hover, drag, map and build catalog land where they are drawn at ${profile.width}×${profile.height}`, async () => {
      await page!.setViewport({ width: profile.width, height: profile.height, dpr: 1 });
      // Each profile starts from the kit's own bar: the drags below store an arrangement.
      await page!.evaluate(`localStorage.clear(); window.frontierGallery.configure(false, false, false, 8)`);

      // The tip under the pointer is the hovered bag slot's, on screen.
      await render("bags");
      await page!.evaluate(`document.querySelector('.hud-tip').hidden = true`);
      const slot = '.bags-panel .bag-grid [data-index="3"]';
      await mouse("mouseMoved", await centre(slot));
      await page!.evaluate(settle);
      const tip = await box('.hud-tip:not([hidden])');
      expect(tip).not.toBeNull();
      expect(await page!.evaluate<boolean>(`document.querySelector(${JSON.stringify(slot)}).hasAttribute('data-tooltip-source')`)).toBe(true);
      expect(tip!.left >= 0 && tip!.top >= 0 && tip!.right <= profile.width && tip!.bottom <= profile.height).toBe(true);
      await expectTooltipFits();
      // Ability tips stay near their tile while respecting the same navigation and viewport bounds.
      await mouse("mouseMoved", await centre(tile(1)));
      await page!.evaluate(settle);
      const abilityTip = (await box('.hud-tip:not([hidden])'))!;
      expect(abilityTip).not.toBeNull();
      await expectTooltipFits();
      await mouse("mouseMoved", { x: 0, y: 0 });

      // A consumable dragged from the bags lands on the bar slot under the drop point; a bar ability moves the same way.
      const before = await page!.evaluate<string[]>(LABELS);
      await drag(await centre('.bags-panel .bag-grid [data-index="0"]'), () => centre(tile(6)));
      const jolt = await page!.evaluate<string[]>(LABELS);
      expect(jolt.length).toBe(before.length + 1);
      expect(await page!.evaluate<string | null>(`document.querySelector(${JSON.stringify(tile(6))}).dataset.name`)).toBe(jolt.find(label => !before.includes(label)) ?? null);
      const first = await page!.evaluate<string>(`document.querySelector(${JSON.stringify(tile(0))}).dataset.name`);
      await drag(await centre(tile(0)), () => centre(tile(3)));
      expect(await page!.evaluate<string>(`document.querySelector(${JSON.stringify(tile(3))}).dataset.name`)).toBe(first);
      // Within the inventory, a stack moves to the slot under the drop point.
      await page!.evaluate(`window.frontierGallery.commands.length = 0`);
      await drag(await centre('.bags-panel .bag-grid [data-index="3"]'), () => centre('.bags-panel .bag-grid [data-index="13"]'));
      expect(await page!.evaluate<unknown[]>(`window.frontierGallery.commands`)).toEqual([{ op: "item_move", d: { from: 3, to: 13 } }]);
      // An equipped pack dragged from its header socket comes off into the slot under the drop point.
      await page!.evaluate(`window.frontierGallery.commands.length = 0`);
      await drag(await centre('.bags-panel .bag-sockets [data-slot="BAG_1"]'), () => centre('.bags-panel .bag-grid [data-index="13"]'));
      expect(await page!.evaluate<unknown[]>(`window.frontierGallery.commands`)).toEqual([{ op: "unequip", d: { slot: "BAG_1", to: 13 } }]);

      // The map: a symbol names itself on the same shared baseline; a room under the pointer lights. Pads carry no tip,
      // so this is the fixture with quest markers on the map.
      await render("map-discovery");
      const symbol = await page!.evaluate<{ at: Point; title: string }>(`(() => {
        const node = [...document.querySelectorAll('#zone-map [data-tip]')].find(node => {
          const r = node.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
          return r.width > 0 && document.elementFromPoint(x, y)?.closest('[data-tip]') === node;
        });
        const r = node.getBoundingClientRect();
        return { at: { x: r.left + r.width / 2, y: r.top + r.height / 2 }, title: node.getAttribute('data-tip') };
      })()`);
      await mouse("mouseMoved", symbol.at);
      const mapTitle = await page!.evaluate<string>(`document.querySelector('#shared-tooltip:not([hidden]) .tip-title').textContent`);
      expect(mapTitle).toContain(symbol.title);
      await expectTooltipFits();
      const room = await page!.evaluate<Point | null>(`(() => {
        const svg = document.querySelector('#zone-map'), r = svg.getBoundingClientRect();
        for (let j = 1; j < 12; j++) for (let i = 1; i < 12; i++) {
          const x = r.left + r.width * i / 12, y = r.top + r.height * j / 12, hit = document.elementFromPoint(x, y);
          if (hit && svg.contains(hit) && !hit.closest('[data-tip]')) return { x, y };
        }
        return null;
      })()`);
      expect(room).not.toBeNull();
      await mouse("mouseMoved", room!);
      const lit = await page!.evaluate<{ count: number; contains: boolean }>(`(() => {
        const lit = [...document.querySelectorAll('#zone-map .map-room-hover')];
        if (lit.length !== 1) return { count: lit.length, contains: false };
        const svg = lit[0].ownerSVGElement, point = svg.createSVGPoint();
        point.x = ${room!.x}; point.y = ${room!.y};
        const local = point.matrixTransform(lit[0].getScreenCTM().inverse());
        return { count: 1, contains: lit[0].isPointInFill(local) };
      })()`);
      // A point between rooms lights none; one inside lights the room it is in.
      if (lit.count) expect(lit).toEqual({ count: 1, contains: true });
      await mouse("mouseMoved", { x: 0, y: 0 });

      // Aboard your own cabin the build catalog stands in the action bar's place, on screen: a real click on a category
      // shows its pieces, and one on a tile puts that piece on the pointer.
      await render("build-catalog");
      const bar = await box(".build-catalog");
      expect(bar).not.toBeNull();
      expect(bar!.left >= 0 && bar!.top >= 0 && bar!.right <= profile.width && bar!.bottom <= profile.height).toBe(true);
      await click(await centre(`.build-catalog [data-catalog-tab="LIGHTING"]`));
      expect(await page!.evaluate<string | null>(`document.querySelector('.build-catalog .catalog-tab[aria-selected="true"]')?.dataset.catalogTab ?? null`)).toBe("LIGHTING");
      const piece = await page!.evaluate<string>(`document.querySelector('.build-catalog .catalog-grid .tile[data-decor]').dataset.decor`);
      const heldBefore = await page!.evaluate<string | null>(`document.querySelector('.build-catalog .catalog-grid .tile[data-held]')?.dataset.decor ?? null`);
      await click(await centre(`.build-catalog .catalog-grid .tile[data-decor="${piece}"]`));
      // A tile takes its piece onto the pointer, or puts it down when it was the one held.
      expect(await page!.evaluate<string | null>(`document.querySelector('.build-catalog .catalog-grid .tile[data-held]')?.dataset.decor ?? null`)).toBe(piece === heldBefore ? null : piece);
      expect(page!.problems).toEqual([]);
    });
  }

  // A real click on your own frame targets you (the target frame shows yourself), on foot and aboard alike.
  for (const scene of ["ZONE", "INTERIOR"] as const) test(`a click on your own frame targets you (${scene})`, async () => {
    await page!.evaluate(`window.frontierGallery.render("overview", ${JSON.stringify(scene)}); ${settle}`);
    await click(await centre(".player-frame .name"));
    await page!.evaluate(settle);
    expect(await page!.evaluate<string | null>(`document.querySelector('.target-frame:not(.space-target-frame)')?.dataset.disposition ?? null`)).toBe("self");
  });

  // A crowded place's callout stands off the place itself; its tip takes the callout's far side and never covers the place.
  test("a star-map callout's tip stands away from the place it marks", async () => {
    await page!.setViewport({ width: 1920, height: 1080, dpr: 1 });
    await page!.evaluate(`window.frontierGallery.render("starmap-charted", "HELM"); ${settle}`);
    const callouts = await page!.evaluate<{ id: string; at: Point }[]>(`[...document.querySelectorAll('.sm-label.crowded[visibility="visible"]')]
      .map(label => { const r = label.getBoundingClientRect(); return { id: label.dataset.stop, at: { x: r.left + r.width / 2, y: r.top + r.height / 2 } }; })`);
    expect(callouts.length).toBeGreaterThan(10);
    for (const { id, at } of callouts) {
      await mouse("mouseMoved", at);
      await page!.evaluate(frames);
      const placed = await page!.evaluate<{ shown: boolean; coversPlace: boolean; away: boolean }>(`(() => {
        const tip = document.querySelector('#shared-tooltip');
        const t = tip.getBoundingClientRect(), callout = document.querySelector('.sm-label[data-stop="${id}"]').getBoundingClientRect();
        const place = document.querySelector('.sm-stop[data-stop="${id}"]').getBoundingClientRect();
        const mid = r => [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
        const [cx, cy] = mid(callout), [px, py] = mid(place), [tx, ty] = mid(t);
        const horizontal = Math.abs(cx - px) >= Math.abs(cy - py);
        return { shown: !tip.hidden,
          coversPlace: t.left < place.right && t.right > place.left && t.top < place.bottom && t.bottom > place.top,
          away: horizontal ? Math.sign(tx - cx) === Math.sign(cx - px) : Math.sign(ty - cy) === Math.sign(cy - py) };
      })()`);
      expect({ id, ...placed }).toEqual({ id, shown: true, coversPlace: false, away: true });
    }
    await mouse("mouseMoved", { x: 0, y: 0 });
  });

  // A crowded place's leader runs from its dot to the edge of its callout's art: it meets the art, and never shows
  // through the art's gaps on the way to its centre. A dot already in a gap of its art (the undiscovered ring) has none.
  for (const fixture of ["starmap-charted", "starmap-empty"]) test(`a star-map leader stops where it meets its callout's art (${fixture})`, async () => {
    await page!.setViewport({ width: 1920, height: 1080, dpr: 1 });
    await page!.evaluate(`window.frontierGallery.render(${JSON.stringify(fixture)}, "HELM"); ${settle}`);
    // Each callout's art is read from its drawing as an image, which arrives after the first draw.
    await page!.waitFor(`[...document.querySelectorAll('.sm-leader[visibility="visible"]')].every(leader => {
      const [x, y] = leader.getAttribute('d').match(/-?[\\d.]+/g).slice(2).map(Number);
      const [lx, ly] = document.querySelector('.sm-label[data-stop="' + leader.dataset.stop + '"]').getAttribute('transform').match(/-?[\\d.]+/g).map(Number);
      return Math.hypot(x - lx - 16, y - ly - 16) > 0.5;
    })`, 5000);
    const leaders = await page!.evaluate<{ id: string; through: number; meets: boolean }[]>(`[...document.querySelectorAll('.sm-leader[visibility="visible"]')].map(leader => {
      const id = leader.dataset.stop, art = document.querySelector('.sm-label[data-stop="' + id + '"] > use');
      const [x0, y0, x1, y1] = leader.getAttribute('d').match(/-?[\\d.]+/g).map(Number), length = Math.hypot(x1 - x0, y1 - y0);
      const screen = (t) => new DOMPoint(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t).matrixTransform(leader.getScreenCTM());
      const on = (t) => { const p = screen(t); return document.elementFromPoint(p.x, p.y) === art; };
      // Short of its last 1.5 units (it ends a unit inside the art's ink edge) the line is never under its own art.
      let through = 0;
      if (length > 0) for (let t = 0; t <= 1 - 1.5 / length; t += 0.25 / length) if (on(t)) through++;
      return { id, through, meets: length === 0 || on(1) };
    })`);
    expect(leaders.length).toBeGreaterThan(10);
    expect(leaders.filter(leader => leader.through > 0 || !leader.meets)).toEqual([]);
  });
});

test("shared hints handle stale leave events, keyboard focus, hidden sources and removal", async () => {
  await page!.setViewport({ width: 1920, height: 1080, dpr: 1 });
  await render("start");
  const replacement = await page!.evaluate<string>(`(() => {
    const a = document.createElement('button'), b = document.createElement('button');
    a.id = 'tooltip-source-a'; b.id = 'tooltip-source-b';
    a.dataset.hint = 'First hint'; b.dataset.hint = 'Replacement hint';
    document.body.append(a, b);
    a.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    b.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    a.dispatchEvent(new PointerEvent('pointerout', { bubbles: true }));
    return document.querySelector('#shared-tooltip .tip-title').textContent;
  })()`);
  expect(replacement).toBe("Replacement hint");
  await expectTooltipFits();
  await page!.evaluate(`document.querySelector('#tooltip-source-b').hidden = true; ${frames}`);
  expect(await box("#shared-tooltip:not([hidden])")).toBeNull();
  await page!.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  await page!.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  await page!.evaluate(`document.querySelector('#tooltip-source-a').focus()`);
  expect(await page!.evaluate<string>(`document.querySelector('#shared-tooltip:not([hidden]) .tip-title').textContent`)).toBe("First hint");
  await page!.evaluate(`document.querySelector('#tooltip-source-a').remove();
    document.querySelector('#tooltip-source-b').remove(); ${frames}`);
  expect(await box("#shared-tooltip:not([hidden])")).toBeNull();
});

test("tall tooltips show complete information without capturing pointer or keyboard input", async () => {
  for (const [width, height] of [[1024, 576], [1280, 720]] as const) {
    await page!.setViewport({ width, height, dpr: 1 });
    await page!.evaluate(`window.frontierGallery.configure(false, false, false, 8)`);
    await render("tooltip-tall");
    await mouse("mouseMoved", await centre('.bags-panel .bag-grid [data-index="3"]'));
    await page!.evaluate(settle);
    await expectTooltipFits();
    expect(await page!.evaluate<{ tabIndex: number; pointer: string }>(`(() => {
      const tip = document.querySelector('#shared-tooltip');
      return { tabIndex: tip.tabIndex, pointer: getComputedStyle(tip).pointerEvents };
    })()`)).toEqual({ tabIndex: -1, pointer: "none" });
    await mouse("mouseMoved", await centre("#shared-tooltip"));
    expect(await box("#shared-tooltip:not([hidden])")).toBeNull();
  }
});

test("Shift compares bag gear beside its tooltip, whether pressed before or during hover", async () => {
  const slot = '.bags-panel .bag-grid [data-index="3"]';
  const shift = (down: boolean) => page!.send("Input.dispatchKeyEvent", {
    type: down ? "keyDown" : "keyUp", key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16, modifiers: down ? 8 : 0,
  });
  for (const { width, height } of PROFILES) {
    await page!.setViewport({ width, height, dpr: 1 });
    await mouse("mouseMoved", { x: 0, y: 0 });
    await render("weapon");
    await mouse("mouseMoved", await centre(slot));
    await page!.evaluate(frames);
    const original = await box("#shared-tooltip");
    await shift(true);
    try {
      await page!.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...await centre(slot), modifiers: 8 });
      await page!.evaluate(frames);
      const pair = await page!.evaluate(`(() => {
        const main = document.querySelector('#shared-tooltip'), equipped = document.querySelector('#shared-tooltip-comparison');
        const a = main.getBoundingClientRect(), b = equipped.getBoundingClientRect();
        const bags = document.querySelector('.bags-panel').getBoundingClientRect();
        const clear = r => r.right <= bags.left || r.left >= bags.right || r.bottom <= bags.top || r.top >= bags.bottom;
        return { titles: [main, equipped].map(el => el.querySelector('.tip-title').textContent),
          beside: b.right < a.left,
          inside: [a,b].every(r => r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight),
          avoidsBags: clear(a) && clear(b),
          unclipped: [main,equipped].every(el => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1),
          equippedLabel: equipped.textContent.includes('Currently equipped') };
      })()`);
      expect(pair).toEqual({ titles: ["Warden's Sidearm", "Prototype Plasma SMG"], beside: true, inside: true,
        avoidsBags: true, unclipped: true, equippedLabel: true });
      expect(await box("#shared-tooltip")).toEqual(original);
      await shift(false);
      expect(await box("#shared-tooltip-comparison")).toBeNull();
      expect(await box("#shared-tooltip:not([hidden])")).not.toBeNull();
      expect(await box("#shared-tooltip")).toEqual(original);
      await shift(true);
      expect(await box("#shared-tooltip-comparison")).not.toBeNull();
      await page!.send("Input.dispatchMouseEvent", {
        type: "mouseMoved", ...await centre('.bags-panel .bag-grid [data-index="0"]'), modifiers: 8,
      });
      expect(await box("#shared-tooltip-comparison")).toBeNull();
      await mouse("mouseMoved", { x: 0, y: 0 });
      expect(await box("#shared-tooltip:not([hidden])")).toBeNull();
      await page!.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...await centre(slot), modifiers: 8 });
      expect(await box("#shared-tooltip-comparison")).not.toBeNull();
      await mouse("mouseMoved", { x: 0, y: 0 });
    } finally { await shift(false); }
  }
});

test("gear carried over a Character socket compares with what that socket holds; a socket it doesn't fit shows its own tip", async () => {
  const bag = (index: number) => `.bags-panel .bag-grid [data-index="${index}"]`, socket = (id: string) => `.character-panel .gear-slot[data-slot="${id}"]`;
  const seen = () => page!.evaluate<{ tip: string | null; beside: string[]; label: string | null; ghost: string | null; modDeltas: number }>(`(() => {
    const main = document.querySelector('#shared-tooltip:not([hidden])'), equipped = document.querySelector('#shared-tooltip-comparison:not([hidden])');
    return { tip: main?.querySelector('.tip-title').textContent ?? null,
      beside: equipped ? [...equipped.querySelectorAll('.tip-title')].map(title => title.textContent) : [],
      label: equipped?.textContent.match(/Currently equipped(: Mod \\d)?/)?.[0] ?? null,
      ghost: document.querySelector('.gear-slot[data-ghost]')?.dataset.slot ?? null,
      modDeltas: document.querySelectorAll('.character-mod-stats .plate-delta:not([hidden])').length };
  })()`);
  const point = async (selector: string, buttons = 0) => {
    await mouse("mouseMoved", await centre(selector), buttons);
    await page!.evaluate(frames);
    return seen();
  };
  const lift = async (selector: string) => {
    const at = await centre(selector);
    await mouse("mouseMoved", at);
    await mouse("mousePressed", at, 1);
    await mouse("mouseMoved", { x: at.x + 8, y: at.y + 8 }, 1);
    return seen();
  };
  // Let go over the window's title, which takes nothing: the stack goes back to its slot.
  const putBack = async () => {
    const at = await centre(".character-panel h2");
    await mouse("mouseMoved", at, 1);
    await mouse("mouseReleased", at);
    return seen();
  };
  await page!.setViewport({ width: 1280, height: 720, dpr: 1 });
  await mouse("mouseMoved", { x: 0, y: 0 });
  await render("panels");
  // A mod worn in Mod 1, and another in the bags beside the spare weapon and the stabiliser.
  await page!.evaluate(`(() => {
    const gallery = window.frontierGallery, c = gallery.character, slots = [...c.slots];
    slots[5] = { instanceId: 'carried-mod', itemId: 'FEED_RECUPERATOR', count: 1 };
    gallery.message('character_update', { slots, equipment: { ...c.equipment, MOD_1: { instanceId: 'worn-mod', itemId: 'QUICKSTART_SOLENOID', count: 1 } } });
    ${settle};
  })()`);
  const plating = (await point(socket("PLATING"))).tip, stabiliser = (await point(bag(4))).tip;
  expect(plating && stabiliser).toBeTruthy();

  expect((await lift(bag(3))).tip).toBeNull();
  expect(await point(socket("WEAPON"), 1)).toMatchObject({ tip: "Warden's Sidearm", beside: ["Prototype Plasma SMG"], label: "Currently equipped", ghost: "WEAPON" });
  expect(await page!.evaluate(`(() => {
    const rects = ['#shared-tooltip', '#shared-tooltip-comparison'].map(id => document.querySelector(id).getBoundingClientRect());
    const held = document.querySelector(${JSON.stringify(socket("WEAPON"))}).getBoundingClientRect();
    return { inside: rects.every(r => r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight),
      clearOfSocket: rects.every(r => r.right <= held.left || r.left >= held.right || r.bottom <= held.top || r.top >= held.bottom) };
  })()`)).toEqual({ inside: true, clearOfSocket: true });
  expect(await point(socket("PLATING"), 1)).toMatchObject({ tip: plating, beside: [] });
  expect((await putBack()).tip).toBeNull();

  await lift(bag(4));
  expect(await point(socket("STABILISER"), 1)).toMatchObject({ tip: stabiliser, beside: [], ghost: "STABILISER" });
  await putBack();

  // A mod compares with the mod socket it is over, and the stat rows and the ghost show that swap.
  await lift(bag(5));
  expect(await point(socket("MOD_1"), 1)).toEqual({ tip: "Feed Recuperator", beside: ["Quickstart Solenoid"], label: "Currently equipped: Mod 1", ghost: "MOD_1", modDeltas: 2 });
  expect(await point(socket("MOD_3"), 1)).toEqual({ tip: "Feed Recuperator", beside: [], label: null, ghost: "MOD_3", modDeltas: 1 });
  expect(await putBack()).toMatchObject({ tip: null, ghost: null });
  await mouse("mouseMoved", { x: 0, y: 0 });
});

test("equipping swaps the hovered bag tooltip and Shift comparison without another pointer event", async () => {
  const source = '.bags-panel .bag-grid [data-index="3"]';
  for (const shift of [false, true]) {
    await page!.setViewport({ width: 1280, height: 720, dpr: 1 });
    await mouse("mouseMoved", { x: 0, y: 0 });
    await render("weapon");
    await mouse("mouseMoved", await centre(source));
    if (shift) await page!.send("Input.dispatchKeyEvent", {
      type: "keyDown", key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16, modifiers: 8,
    });
    const swap = () => page!.evaluate(`(() => {
      const gallery = window.frontierGallery, c = gallery.character, slots = [...c.slots], weapon = slots[3];
      slots[3] = c.weapon;
      gallery.message('character_update', { slots, weapon });
      gallery.settle();
    })()`);
    const titles = () => page!.evaluate(`({
      item: document.querySelector('#shared-tooltip:not([hidden]) .tip-title')?.textContent ?? null,
      equipped: document.querySelector('#shared-tooltip-comparison:not([hidden]) .tip-title')?.textContent ?? null,
    })`);
    try {
      await swap();
      await page!.evaluate(frames);
      expect(await titles()).toEqual({ item: "Prototype Plasma SMG", equipped: shift ? "Warden's Sidearm" : null });
      await swap();
      await page!.evaluate(frames);
      expect(await titles()).toEqual({ item: "Warden's Sidearm", equipped: shift ? "Prototype Plasma SMG" : null });
      await page!.send("Input.dispatchKeyEvent", {
        type: shift ? "keyUp" : "keyDown", key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16, modifiers: shift ? 0 : 8,
      });
      expect(await titles()).toEqual({ item: "Warden's Sidearm", equipped: shift ? null : "Prototype Plasma SMG" });
      // Activation must use the replacement stack, not the stack captured when the slot was created.
      await page!.evaluate(`(() => {
        const gallery = window.frontierGallery, c = gallery.character, slots = [...c.slots], weapon = slots[3];
        slots[3] = c.weapon; gallery.message('character_update', { slots, weapon }); gallery.settle();
        document.querySelector(${JSON.stringify(source)}).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      })()`);
      expect(await page!.evaluate(`window.frontierGallery.commands.at(-1)`)).toMatchObject({
        op: "equip", d: { instanceId: "PROTOTYPE_PLASMA_SMG-0" },
      });
    } finally {
      await page!.send("Input.dispatchKeyEvent", {
        type: "keyUp", key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16, modifiers: 0,
      });
    }
  }
});
