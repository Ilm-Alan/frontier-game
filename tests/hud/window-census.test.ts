// Every window in the gallery is one frame: one head, one close, one head height, one width rule. A window that skips
// the frame shows here as a stray class, whatever its owner builds.
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Page } from "../../tools/lib/cdp";
import { launchFit, type Fit } from "./fit";
import { pageTimeouts } from "../harness/dom";

pageTimeouts();

let fit: Fit, page: Page;
beforeAll(async () => { fit = await launchFit(); page = fit.page; });
afterAll(async () => { await page?.close(); fit?.server.stop(true); });

interface Found { name: string; heads: number; closes: number; closesInHead: number; head: number; width: number; rule: number | null; docked: boolean }

/** Runs in the page: every shown window and what its frame made of it. */
const CENSUS = `(() => [...document.querySelectorAll('[data-window]')].filter(el => el.checkVisibility({ checkVisibilityCSS: true })).map(root => {
  const heads = root.querySelectorAll(':scope > .panel-head'), head = heads[0];
  const docked = !!root.closest('[data-hud-slot^="windows"]') && root.hasAttribute('data-hud-region');
  // A probe standing in the window reads the width the window's own --window-width asks for.
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;visibility:hidden;height:0;width:var(--window-width)';
  root.append(probe);
  const rule = probe.getBoundingClientRect().width;
  probe.remove();
  return { name: root.id || [...root.classList].find(name => name !== 'panel' && name !== 'plain') || root.tagName, heads: heads.length,
    closes: root.querySelectorAll('.close').length, closesInHead: head ? head.querySelectorAll('.close').length : 0,
    head: head ? Math.round(head.getBoundingClientRect().height * 10) / 10 : 0, width: Math.round(root.getBoundingClientRect().width * 10) / 10,
    rule: rule > 0 ? Math.round(rule * 10) / 10 : null, docked };
}))()`;

/** Visible `.panel` roots that are not windows: modal prompts and the front door's cards, which have no frame. */
const NOT_WINDOWS = ".confirm, .defeat-panel, .ship-loss-panel, .logout-panel, .auth-card";
const STRAYS = `[...document.querySelectorAll('.panel:not([data-window])')].filter(el => el.checkVisibility({ checkVisibilityCSS: true }) && !el.matches(${JSON.stringify(NOT_WINDOWS)})).map(el => el.className)`;

/** Head heights that differ from the frame's. */
const HEAD_HEIGHT_VARIANTS = ["bags-panel"];
/** Windows with their own width, not the window row's (the race card takes the right rail's). */
const OWN_WIDTH = ["settings-panel", "feedback-panel", "friend-add-panel", "map-panel", "menu-panel", "social-panel", "space-map", "bags-panel", "rc-card"];
/** Windows with no close of their own: the race card opens in its beacon's reach and closes out of it. */
const NO_CLOSE = ["rc-card"];

test("every window in every gallery state has one head, one close, one head height and the row's width", async () => {
  await page.setViewport({ width: 1728, height: 1117, dpr: 1 });
  const states = await page.evaluate<string[]>("window.frontierGallery.fixtures");
  const problems: string[] = [], seen = new Map<string, Found>();
  for (const state of states) {
    await page.evaluate(`window.frontierGallery.configure(false, false, false); window.frontierGallery.render(${JSON.stringify(state)}, "ZONE"); window.frontierGallery.settle(); for (const a of document.getAnimations()) a.finish(); window.frontierGallery.settle();`);
    for (const found of await page.evaluate<Found[]>(CENSUS)) {
      seen.set(found.name, found);
      if (found.heads !== 1) problems.push(`${state}: ${found.name} has ${found.heads} heads`);
      const closes = NO_CLOSE.includes(found.name) ? 0 : 1;
      if (found.closes !== closes || found.closesInHead !== closes) problems.push(`${state}: ${found.name} has ${found.closes} closes, ${found.closesInHead} in its head`);
      if (found.docked && found.rule !== null && Math.abs(found.width - found.rule) > 0.5) problems.push(`${state}: ${found.name} is ${found.width}px, the row's --window-width is ${found.rule}px`);
    }
    for (const stray of await page.evaluate<string[]>(STRAYS)) problems.push(`${state}: a .panel outside the frame: ${stray}`);
  }
  expect(problems).toEqual([]);
  const heights = new Map<number, string[]>();
  for (const [name, found] of seen) if (!HEAD_HEIGHT_VARIANTS.includes(name)) heights.set(found.head, [...heights.get(found.head) ?? [], name]);
  expect(heights.size > 1 ? [...heights].map(([height, names]) => `${height}px: ${names.join(", ")}`) : []).toEqual([]);
  // Each docked window answered to the row's width; the rest to their own.
  expect([...seen.values()].filter(found => !found.docked).map(found => found.name).filter(name => !OWN_WIDTH.includes(name))).toEqual([]);
});
