import { availableParallelism } from "node:os";
import { expect, test } from "bun:test";
import type { Page } from "../../tools/lib/cdp";
import { launchFit, type Fit } from "./fit";
import { pageTimeouts } from "../harness/dom";

/** Pages a sweep deals its states across: Chrome draws each in its own renderer, so a few run side by side. */
const PAGES = Math.max(1, Math.min(3, Math.floor(availableParallelism() / 3)));
pageTimeouts();

/**
 * The gallery's address query and the two window sizes each state is measured at; `states` names the few to draw, each
 * with its scene, where the query's subject is the same in every other.
 */
const SCREENS: readonly { name: string; query: string; viewports: readonly (readonly [number, number])[]; states?: readonly (readonly [string, string])[] }[] = [
  { name: "a mouse's HUD on a small laptop and a large monitor", query: "", viewports: [[1024, 576], [2560, 1440]] },
  { name: "a phone played by touch, on its side and upright (an iPhone SE)", query: "&touch", viewports: [[667, 375], [375, 667]] },
  // On its side under Safari's bars the phone is at its shortest.
  { name: "a phone's touch menu open, on foot, aboard and at the helm", query: "&touch&touch-menu", viewports: [[667, 311], [375, 667]],
    states: [["overview", "ZONE"], ["overview", "INTERIOR"], ["overview", "HELM"]] },
];

/** Runs in the page; returns one line per fault. */
const CHECK = `(() => {
  const vw = innerWidth, vh = innerHeight, problems = [];
  const shown = el => el instanceof HTMLElement && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  const name = el => el.id ? '#' + el.id : el.tagName.toLowerCase()
    + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : '');
  const rect = el => el.getBoundingClientRect();
  // The layout's regions, through the slots and display: contents wrappers that hold them. The right thumb's corner is
  // one surface: the ability bar's arc stands round the pad by design (input/touch.css).
  const regions = slots => {
    const out = [];
    const walk = parent => { for (const child of parent.children) {
      if (child.matches('[data-hud-slot]:not([data-hud-slot=touch-corner])') || getComputedStyle(child).display === 'contents') walk(child);
      else if (shown(child)) out.push(child);
    } };
    for (const slot of document.querySelectorAll(slots)) walk(slot);
    return out;
  };
  const laid = regions('.hud-layout > .hud-column > [data-hud-slot], .hud-layout > [data-hud-slot=thumbs], .hud-layout > [data-hud-slot=centre-notice]');
  // A phone held upright has no room beside a window, so open bags draw over the windows and Comms as a window does.
  const over = el => document.documentElement.hasAttribute('data-tall') && el.matches('.bags-panel');
  const blocks = laid.filter(el => !over(el));
  // Windows draw above the rest of the HUD and overlap one another when crowded; full-screen surfaces too, a menu
  // opened at the pointer or from the touch menu's opener, and a confirmation over what it asks about.
  const windows = [...regions('[data-hud-slot=windows], [data-hud-slot=windows-centre]'), ...laid.filter(over),
    ...[...document.querySelectorAll('#map-panel, .space-map, #settings-panel, #feedback-panel, dialog[open], .party-menu, .panel.confirm, [data-hud-slot=touch-menu]')].filter(shown)];
  for (const el of [...blocks, ...windows]) {
    const r = rect(el);
    if (r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5) problems.push('offscreen ' + name(el));
  }
  for (let i = 0; i < blocks.length; i++) for (let j = i + 1; j < blocks.length; j++) {
    // Bags and a race beacon's briefing intentionally cover the tracker while open; neither moves out of the other's way.
    const overTracker = (a, b) => a.matches('.bags-panel, .rc-card') && b.matches('.hud-tracker-rail');
    if (overTracker(blocks[i], blocks[j]) || overTracker(blocks[j], blocks[i])) continue;
    const a = rect(blocks[i]), b = rect(blocks[j]);
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1)
      problems.push('overlap ' + name(blocks[i]) + ' / ' + name(blocks[j]));
  }
  const page = document.documentElement;
  if (page.scrollWidth > vw + 1 || page.scrollHeight > vh + 1) problems.push('page scrolls');
  for (const root of [...blocks, ...windows]) for (const el of [root, ...root.querySelectorAll('*')]) {
    if (!(el instanceof HTMLElement) || el.tagName === 'TEXTAREA' || !shown(el)) continue;
    const tall = el.scrollHeight > el.clientHeight + 1, wide = el.scrollWidth > el.clientWidth + 1;
    if (!tall && !wide) continue;
    const style = getComputedStyle(el);
    if (tall && /auto|scroll/.test(style.overflowY) && !el.closest('[data-scroll]')) problems.push('scrollbar ' + name(el));
    if (wide && /auto|scroll/.test(style.overflowX)) problems.push('sideways scrollbar ' + name(el));
    // A box of text (only text and inline pieces) wider than itself spills or clips its words, unless it ends in an ellipsis.
    if (wide && !style.display.startsWith('inline') && style.textOverflow !== 'ellipsis' && el.textContent.trim()
      && [...el.children].every(child => getComputedStyle(child).display.startsWith('inline'))) problems.push('text overflows ' + name(el));
  }
  const owner = el => windows.find(w => w.contains(el));
  for (const button of [...blocks, ...windows].flatMap(b => [...b.querySelectorAll('button:not([disabled])')])) {
    if (!shown(button)) continue;
    // The part of the button its scrolling and clipping ancestors leave on screen.
    let l = 0, t = 0, r = vw, b = vh;
    for (let a = button; a; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (a !== button && s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const box = rect(a);
      l = Math.max(l, box.left); t = Math.max(t, box.top); r = Math.min(r, box.right); b = Math.min(b, box.bottom);
    }
    if (r - l < 2 || b - t < 2) continue;
    const hit = document.elementFromPoint((l + r) / 2, (t + b) / 2);
    if (!hit || button.contains(hit) || hit.contains(button) || owner(hit)) continue;
    problems.push('covered ' + name(button) + ' "' + button.textContent.trim().slice(0, 24) + '" by ' + name(hit));
  }
  return problems;
})()`;

/** Draws `states` in `page` in turn, each measured at both `viewports`; one line per fault. */
async function sweep(page: Page, states: readonly (readonly [string, string])[], viewports: readonly (readonly [number, number])[]): Promise<string[]> {
  const found: string[] = [];
  // A resize reaches the page's scale and layout listeners by the next frame, as after a real window resize.
  const resize = async (width: number, height: number) => {
    await page.setViewport({ width, height, dpr: 1 });
    await page.evaluate("(() => { const { promise, resolve } = Promise.withResolvers(); requestAnimationFrame(resolve); return promise; })()");
  };
  await resize(viewports[0]![0], viewports[0]![1]);
  for (const [index, [state, scene]] of states.entries()) {
    // Each state is drawn once and measured at both sizes; alternating their order resizes the page once per state.
    const sizes = index % 2 ? [...viewports].reverse() : viewports;
    await page.evaluate(`window.frontierGallery.render(${JSON.stringify(state)}, ${JSON.stringify(scene)})`);
    for (const [n, [width, height]] of sizes.entries()) {
      if (n) await resize(width, height);
      const problems = await page.evaluate<string[]>(`window.frontierGallery.settle(); for (const a of document.getAnimations()) a.finish(); window.frontierGallery.settle(); ${CHECK}`);
      for (const problem of new Set(problems)) found.push(`${state}/${scene}@${width}x${height}: ${problem}`);
    }
  }
  return found;
}

for (const { name, query, viewports, states: only } of SCREENS) test(`no gallery state draws HUD parts over each other, off screen, overflowing, scrolling or covering a button: ${name}`, async () => {
  const fits: Fit[] = [await launchFit(query)];
  try {
    const states = only ?? (await fits[0]!.page.evaluate<string[]>("window.frontierGallery.fixtures")).map(state => [state, "ZONE"] as const);
    fits.push(...await Promise.all(Array.from({ length: Math.min(PAGES, states.length) - 1 }, () => launchFit(query))));
    const found = (await Promise.all(fits.map((fit, shard) => sweep(fit.page, states.filter((_, i) => i % fits.length === shard), viewports)))).flat();
    expect(fits.flatMap(({ page }) => page.problems)).toEqual([]);
    expect(found.sort()).toEqual([]);
  } finally {
    for (const fit of fits) {
      await fit.page.close();
      fit.server.stop(true);
    }
  }
});
