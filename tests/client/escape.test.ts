import { expect, test } from "bun:test";
import { EscLayers } from "../../src/client/input/escape";

/** A window Esc closes; `steps` inner steps (a picker, a draft) go first. */
function window(name: string, log: string[], steps = 0) {
  const layer = {
    shown: false, steps,
    open: () => layer.shown,
    back: () => {
      if (layer.steps > 0) layer.steps--;
      else layer.shown = false;
      log.push(name);
    },
  };
  return layer;
}

test("Esc backs out of the window opened last, whatever order the windows are listed in", () => {
  const log: string[] = [];
  const character = window("character", log), bags = window("bags", log);
  const esc = new EscLayers(() => [character, bags]);
  bags.shown = true;
  esc.watch();
  character.shown = true;
  esc.watch();
  expect(esc.back()).toBe(true);
  expect(esc.back()).toBe(true);
  expect(esc.back()).toBe(false);
  expect(log).toEqual(["character", "bags"]);
});

test("windows that open together close owner first: a vendor before the bags it opened", () => {
  const log: string[] = [];
  const vendor = window("vendor", log), bags = window("bags", log);
  const esc = new EscLayers(() => [vendor, bags]);
  bags.shown = vendor.shown = true;
  esc.back();
  expect(log).toEqual(["vendor"]);
});

test("one step per press: a window with a step inside stays newest until it closes; a reopened window is newest again", () => {
  const log: string[] = [];
  const map = window("map", log), customization = window("customization", log, 1);
  const esc = new EscLayers(() => [customization, map]);
  map.shown = true;
  esc.watch();
  customization.shown = true;
  esc.back();
  expect(customization.shown).toBe(true);
  esc.back();
  expect(customization.shown).toBe(false);
  customization.shown = true;
  customization.steps = 0;
  esc.back();
  expect(log).toEqual(["customization", "customization", "customization"]);
  expect(map.shown).toBe(true);
});

test("closing everything backs each open window all the way out, newest first, and leaves one Esc never closes", () => {
  const log: string[] = [];
  const bags = window("bags", log), customization = window("customization", log, 2), map = window("map", log);
  const feedback = { open: () => true, back: () => {} };
  const esc = new EscLayers(() => [feedback, bags, customization, map]);
  bags.shown = true;
  esc.watch();
  customization.shown = true;
  expect(esc.closeAll()).toBe(true);
  expect(log).toEqual(["customization", "customization", "customization", "bags"]);
  // Only what Esc cannot close is left: nothing closed, and Esc still has nothing to back out of but it.
  expect(esc.closeAll()).toBe(false);
  expect(feedback.open()).toBe(true);
});
