import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Page } from "../../tools/lib/cdp";
import { launchFit } from "./fit";
import { pageTimeouts } from "../harness/dom";

pageTimeouts();

interface Point { x: number; y: number }
interface State {
  left: number; right: number; top: number; bottom: number; panelBottom: number;
  step: number; gap: number; zoom: number; lines: number; height: number; dragging: boolean; captured: boolean;
}
const PROFILES = [
  { width: 1024, height: 576 },
  { width: 2560, height: 1440 },
] as const;
const REFERENCE = { width: 1920, height: 1080 } as const;
let page: Page | undefined, stop: (() => void) | undefined;
beforeAll(async () => {
  const launched = await launchFit();
  page = launched.page;
  stop = () => launched.server.stop(true);
  await page.evaluate(`document.addEventListener("pointerdown", event => { window.chatResizePointer = event.pointerId; }, true)`);
});
afterAll(async () => {
  await page?.close();
  stop?.();
});

function mouse(type: "mouseMoved" | "mousePressed" | "mouseReleased", at: Point, buttons = 0) {
  return page!.send("Input.dispatchMouseEvent", { type, ...at, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons, clickCount: 1 });
}
function state(): Promise<State> {
  return page!.evaluate(`(() => {
    const grip = document.querySelector('.chat-grip'), list = document.querySelector('#chat-messages');
    const r = grip.getBoundingClientRect(), zoom = list.currentCSSZoom, css = getComputedStyle(list);
    // A line is a one-line message and the gap after it; the newest message has none below it.
    const gap = parseFloat(css.rowGap) * zoom;
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom,
      panelBottom: document.querySelector('#chat-panel').getBoundingClientRect().bottom,
      step: parseFloat(css.lineHeight) * zoom + gap, gap, zoom,
      lines: Number(document.documentElement.style.getPropertyValue('--chat-lines')),
      height: list.getBoundingClientRect().height, dragging: grip.hasAttribute('data-dragging'),
      captured: grip.hasPointerCapture(window.chatResizePointer ?? -1) };
  })()`);
}
async function reset(profile: { width: number; height: number }, lines = 8) {
  await mouse("mouseMoved", { x: 0, y: 0 });
  await page!.setViewport({ width: profile.width, height: profile.height, dpr: 1 });
  await page!.evaluate(`window.frontierGallery.configure(false, false, false, ${lines});
    window.frontierGallery.render("fit-stress", "ZONE"); window.frontierGallery.settle();
    for (const animation of document.getAnimations()) animation.finish();`);
  return state();
}
async function press(at: Point) {
  await mouse("mouseMoved", at);
  await mouse("mousePressed", at, 1);
}

// CDP supplies real Chrome hit testing and pointer capture, not a dispatched pointerdown on the intended element.
describe("Comms' one bounded resize bar", () => {
  for (const profile of PROFILES) {
    test(`top-left grab follows screen motion 1:1 at ${profile.width}×${profile.height}`, async () => {
      const before = await reset(profile);
      expect(before.height + before.gap).toBeCloseTo(8 * before.step, 0);
      // The grip's corner: inside its grab margin, outside the painted bar.
      const at = { x: before.left + before.zoom, y: before.top + before.zoom };
      await press(at);
      expect(await state()).toMatchObject({ lines: 8, dragging: true, captured: true });
      for (const delta of [0.3, 0.7, 1, 2.3, -1.7, 0]) {
        // Once captured, horizontal travel outside the bar must not stop the resize.
        await mouse("mouseMoved", { x: before.right + 60, y: at.y - delta * before.step }, 1);
        // Read immediately after input: no settle(), timer, animation frame or wait may be needed to snap.
        const next = await state(), lines = Math.round(8 + delta);
        expect(next).toMatchObject({ lines, dragging: true, captured: true });
        expect(next.height + next.gap).toBeCloseTo(lines * before.step, 0);
        expect(next.top - before.top).toBeCloseTo((8 - lines) * before.step, 0);
        expect(next.panelBottom).toBeCloseTo(before.panelBottom, 0);
        // The grabbed point stays under the pointer to within half a whole-line snap, at every zoom.
        const grabbedY = next.top + at.y - before.top;
        expect(Math.abs(grabbedY - (at.y - delta * before.step))).toBeLessThanOrEqual(before.step / 2 + 1);
      }
      await mouse("mouseReleased", at);
      expect(await state()).toMatchObject({ lines: 8, dragging: false, captured: false });
      await mouse("mouseMoved", { x: at.x, y: at.y - 3 * before.step });
      expect((await state()).lines).toBe(8);
    });

    test(`nothing just outside the bar's grab margin resizes at ${profile.width}×${profile.height}`, async () => {
      for (const edge of ["above", "below", "left", "right"] as const) {
        const before = await reset(profile);
        const at = { x: edge === "left" ? before.left - 2 : edge === "right" ? before.right + 2 : (before.left + before.right) / 2,
          y: edge === "above" ? before.top - 2 : edge === "below" ? before.bottom + 2 : (before.top + before.bottom) / 2 };
        expect(await page!.evaluate<boolean>(`!!document.elementFromPoint(${at.x}, ${at.y})?.closest('.chat-grip')`)).toBe(false);
        expect(await page!.evaluate<string>(`getComputedStyle(document.elementFromPoint(${at.x}, ${at.y})).cursor`)).not.toBe("ns-resize");
        await press(at);
        expect(await state()).toMatchObject({ lines: 8, dragging: false, captured: false });
        const to = { x: at.x, y: at.y - 3 * before.step };
        await mouse("mouseMoved", to, 1);
        expect(await state()).toMatchObject({ lines: 8, dragging: false, captured: false });
        await mouse("mouseReleased", to);
      }
    });
  }

  test("a short history keeps the configured height, its lines on the entry row, and resizes from that edge", async () => {
    const full = await reset(REFERENCE, 20);
    await page!.evaluate(`document.querySelectorAll('#chat-messages li').forEach((line, i) => { if (i >= 5) line.remove(); }); window.frontierGallery.settle();`);
    const before = await state();
    expect(before.lines).toBe(20);
    expect(before.top).toBeCloseTo(full.top, 0);
    expect(before.height + before.gap).toBeCloseTo(20 * before.step, 0);
    const newest = await page!.evaluate<number>(`document.querySelector('#chat-messages li:last-child').getBoundingClientRect().bottom`);
    expect(newest).toBeCloseTo(await page!.evaluate<number>(`document.querySelector('#chat-messages').getBoundingClientRect().bottom`), 0);
    const at = { x: (before.left + before.right) / 2, y: (before.top + before.bottom) / 2 };
    await press(at);
    await mouse("mouseMoved", { x: at.x, y: at.y + before.step }, 1);
    const next = await state();
    expect(next.lines).toBe(19);
    expect(next.height + next.gap).toBeCloseTo(19 * before.step, 0);
    expect(next.top - before.top).toBeCloseTo(before.step, 0);
    await mouse("mouseReleased", { x: at.x, y: at.y + before.step });
  });

  test("capture loss and a real touch cancellation end the drag and permit a fresh grab", async () => {
    // Restore enough history after the short-history case without changing the production component.
    await page!.evaluate(`const list = document.querySelector('#chat-messages'); while (list.children.length < 24) list.append(list.firstElementChild.cloneNode(true));`);
    let before = await reset(REFERENCE);
    let at = { x: (before.left + before.right) / 2, y: (before.top + before.bottom) / 2 };
    await press(at);
    await page!.evaluate(`document.querySelector('.chat-grip').releasePointerCapture(window.chatResizePointer)`);
    await mouse("mouseMoved", { x: at.x, y: at.y - before.step }, 1);
    expect(await state()).toMatchObject({ lines: 8, dragging: false, captured: false });
    await mouse("mouseReleased", at);

    await page!.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    try {
      before = await reset(REFERENCE);
      at = { x: (before.left + before.right) / 2, y: (before.top + before.bottom) / 2 };
      const touch = (type: string, points: Point[]) => page!.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(point => ({ ...point, id: 1 })) });
      await touch("touchStart", [at]);
      expect(await state()).toMatchObject({ dragging: true, captured: true });
      await touch("touchMove", [{ x: at.x, y: at.y - 2 * before.step }]);
      expect((await state()).lines).toBe(10);
      await touch("touchCancel", []);
      expect(await state()).toMatchObject({ lines: 10, dragging: false, captured: false });
      await page!.evaluate(`document.querySelector('.chat-grip').dispatchEvent(new PointerEvent('pointermove', { pointerId: window.chatResizePointer, clientY: 0 }))`);
      expect((await state()).lines).toBe(10);
    } finally {
      await page!.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
    before = await reset(REFERENCE);
    at = { x: (before.left + before.right) / 2, y: (before.top + before.bottom) / 2 };
    await press(at);
    await mouse("mouseMoved", { x: at.x, y: at.y - before.step }, 1);
    expect((await state()).lines).toBe(9);
    await mouse("mouseReleased", { x: at.x, y: at.y - before.step });
    expect(await state()).toMatchObject({ lines: 9, dragging: false, captured: false });
    expect(page!.problems).toEqual([]);
  });
});
