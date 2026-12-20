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
  await page.setViewport({ width: 1024, height: 576, dpr: 1 });
  await page.evaluate('window.frontierGallery.configure(false, false, false)');
});
afterAll(async () => { await page?.close(); stop?.(); });

test("a region hidden while its owner was covered returns when the owner shows again, with no other trigger", async () => {
  const result = await page.evaluate<Record<string, boolean>>(`(async () => {
    const gallery = window.frontierGallery;
    gallery.render("fit-vendor", "INTERIOR");
    gallery.settle();
    document.getElementById("scene-layer")?.remove();
    const layer = Object.assign(document.createElement("div"), { id: "scene-layer" });
    const prompt = Object.assign(document.createElement("div"), { className: "cabin-prompt", textContent: "Fly Your Ship" });
    layer.append(prompt);
    document.body.append(layer);
    gallery.settle();
    // The layout's own scheduled pass (two frames), never gallery.settle.
    const frames = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    const shown = () => prompt.checkVisibility({ checkVisibilityCSS: true });
    const result = { start: shown() };
    for (const [name, on, off] of [
      ["uiHidden", () => document.body.toggleAttribute("data-ui-hidden", true), () => document.body.toggleAttribute("data-ui-hidden", false)],
      ["loading", () => document.body.toggleAttribute("data-world-loading", true), () => document.body.toggleAttribute("data-world-loading", false)],
    ]) {
      // Another change makes a pass while the owner is covered: its wrapper is hidden; uncovering must undo that alone.
      on(); gallery.settle(); await frames();
      result[name + "Hidden"] = !shown();
      off(); await frames();
      result[name + "Back"] = shown();
    }
    layer.remove();
    gallery.settle();
    return result;
  })()`);
  expect(result).toMatchObject({ start: true, uiHiddenHidden: true, uiHiddenBack: true, loadingBack: true });
  expect(page.problems).toEqual([]);
});
