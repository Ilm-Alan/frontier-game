import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { defaultBindings, rebind } from "../../src/client/input/bindings";
import { applyUiScale, defaultSettings, effectiveResolutionScale, loadSettings, parseSettings, resolutionLabel, resolutionRange, saveSettings, UI_BASE_SCALE, UI_REFERENCE_HEIGHT, UI_SCALE_FLOOR, uiLayout, worldResolution, type Settings } from "../../src/client/input/settings";
import { currentDisplay } from "../../src/client/input/display";
import { PlayerFrame, TargetFrame } from "../../src/client/hud/units";
import { motionAt, type CombatView, type Entity } from "../../src/shared/protocol";
import { withStorage } from "../harness/storage";

describe("settings", () => {
  test("accounts retain independent controls and HUD choices while graphics follow the device", () => {
    const defaults = defaultSettings();
    const changed: Settings = {
      autoLoot: true, interactOnTarget: false, muted: true, errorSound: false, cameraAdjust: "ALWAYS", shipCameraAdjust: "TURNING", bindings: rebind(defaultBindings(), "jump", 0, "KeyV").bindings,
      lookSensitivity: 1.5, swapCameraControls: true, invertY: true,
      volumes: { master: 0.8, music: 0.25, sfx: 0.6, ui: 0.45 }, hideButtons: true,
      centredFrames: true, clearChat: true, xpColour: "NEBULA", worldResolutionScale: 0.75, shadowDetail: "LOW", antialiasing: false, bloom: false, chatLines: 12,
    };
    withStorage((stores) => {
      stores.set("frontier.settings", JSON.stringify(changed));
      expect(loadSettings("new-account")).toEqual(defaults);
      saveSettings(changed, "account-a");
      expect(loadSettings("account-a")).toEqual(changed);
      const graphics = { worldResolutionScale: changed.worldResolutionScale, shadowDetail: changed.shadowDetail,
        antialiasing: changed.antialiasing, bloom: changed.bloom };
      expect(loadSettings("account-b")).toEqual({ ...defaults, ...graphics });
      expect(loadSettings(null)).toEqual({ ...defaults, ...graphics });
      saveSettings({ ...defaults, lookSensitivity: 2, chatLines: 15, ...graphics, bloom: true }, "account-b");
      expect(loadSettings("account-a")).toEqual({ ...changed, bloom: true });
      expect(loadSettings("account-b")).toEqual({ ...defaults, lookSensitivity: 2, chatLines: 15, ...graphics, bloom: true });
      saveSettings({ ...defaults, lookSensitivity: 3, chatLines: 20 }, null);
      expect(loadSettings("account-a")).toEqual({ ...changed, worldResolutionScale: defaults.worldResolutionScale,
        shadowDetail: defaults.shadowDetail, antialiasing: defaults.antialiasing, bloom: defaults.bloom });
      expect(loadSettings(null)).toEqual(defaults);
      stores.set("frontier.graphics", JSON.stringify({ lookSensitivity: 3, bindings: changed.bindings, bloom: false }));
      stores.set("frontier.settings.account-b", JSON.stringify({ ...changed, bloom: true, shadowDetail: "LOW" }));
      expect(loadSettings("account-b")).toEqual({ ...changed, worldResolutionScale: defaults.worldResolutionScale,
        shadowDetail: defaults.shadowDetail, antialiasing: defaults.antialiasing, bloom: false });
    });
  });

  test("corrupt or unavailable browser stores do not discard the other scope", () => {
    const saved = globalThis.localStorage, stores = new Map<string, string>();
    Object.assign(globalThis, { localStorage: {
      getItem: (key: string) => stores.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (key === "frontier.graphics") throw new Error("Quota exceeded");
        stores.set(key, value);
      },
    } });
    try {
      saveSettings({ ...defaultSettings(), invertY: true, lookSensitivity: 2 }, "account-a");
      expect(loadSettings("account-a")).toMatchObject({ invertY: true, lookSensitivity: 2 });
      stores.set("frontier.graphics", "{");
      expect(loadSettings("account-a")).toMatchObject({ invertY: true, lookSensitivity: 2, shadowDetail: "HIGH" });
      stores.set("frontier.graphics", JSON.stringify({ bloom: false }));
      stores.set("frontier.settings.account-a", "{");
      expect(loadSettings("account-a")).toEqual({ ...defaultSettings(), bloom: false });
      Object.assign(globalThis, { localStorage: {
        getItem() { throw new Error("Storage blocked"); },
        setItem() { throw new Error("Storage blocked"); },
      } });
      saveSettings({ ...defaultSettings(), invertY: true }, "account-a");
      expect(loadSettings("account-a")).toEqual(defaultSettings());
    } finally {
      if (saved === undefined) Reflect.deleteProperty(globalThis, "localStorage");
      else Object.assign(globalThis, { localStorage: saved });
    }
  });

  test("retired preferences are discarded without changing current settings", () => {
    const settings = parseSettings({ uiScale: 0.8, uiScaleVersion: 1, effectDensity: 0, graphics: "HIGH", hideButtons: true });
    expect(settings).toEqual({ ...defaultSettings(), hideButtons: true });
  });

  test("a stored field that isn't valid falls back alone: every other stored choice is kept", () => {
    const defaults = defaultSettings();
    const stored: Settings = {
      autoLoot: true, interactOnTarget: false, muted: true, errorSound: false, cameraAdjust: "ALWAYS", shipCameraAdjust: "TURNING", bindings: rebind(defaultBindings(), "jump", 0, "KeyV").bindings,
      lookSensitivity: 1.5, swapCameraControls: true, invertY: true,
      volumes: { master: 0.8, music: 0.25, sfx: 0.6, ui: 0.45 }, hideButtons: true,
      centredFrames: true, clearChat: true, xpColour: "NEBULA", worldResolutionScale: 0.75, shadowDetail: "LOW", antialiasing: false, bloom: false, chatLines: 12,
    };
    const invalid: Record<keyof Settings, unknown> = {
      autoLoot: "yes", interactOnTarget: "no", muted: 1, errorSound: "no", cameraAdjust: "SOMETIMES", shipCameraAdjust: "moving", bindings: "garbage",
      lookSensitivity: 99, swapCameraControls: "yes", invertY: 1, volumes: "loud", hideButtons: "yes", centredFrames: 1, chatLines: 4.5,
      clearChat: "yes", xpColour: "PURPLE", worldResolutionScale: "high", shadowDetail: "STANDARD", antialiasing: "no", bloom: null,
    };
    for (const field of Object.keys(invalid) as (keyof Settings)[])
      expect(parseSettings({ ...stored, [field]: invalid[field] }, 1)).toEqual({ ...stored, [field]: defaults[field] });
    // One bad volume falls back without the others.
    expect(parseSettings({ ...stored, volumes: { ...stored.volumes, music: 7 } }, 1))
      .toEqual({ ...stored, volumes: { ...stored.volumes, music: defaults.volumes.music } });
  });

  test("resolution clamps from half the page to each display's own pixels", () => {
    for (const dpr of [0.75, 1, 1.25, 2]) {
      expect(resolutionRange(dpr)).toMatchObject({ min: 0.5, max: dpr });
      expect(effectiveResolutionScale(0, dpr)).toBe(0.5);
      expect(effectiveResolutionScale(10, dpr)).toBe(dpr);
      expect(parseSettings({ worldResolutionScale: 10 }, dpr).worldResolutionScale).toBe(dpr);
      expect(effectiveResolutionScale(NaN, dpr)).toBe(Math.min(1, dpr));
      expect(worldResolution(dpr, 1512, 982, dpr)).toEqual([Math.round(1512 * dpr), Math.round(982 * dpr)]);
      expect(worldResolution(0.5, 1512, 982, dpr)).toEqual([756, 491]);
    }
  });

  test("the resolution label reports the actual world dimensions, including fractional DPR", () => {
    expect(resolutionLabel(1, 1512, 982, 2)).toBe("100% (1512×982)");
    expect(resolutionLabel(2, 1512, 982, 2)).toBe("200% (3024×1964)");
    expect(resolutionLabel(0.5, 1512, 982, 2)).toBe("50% (756×491)");
    expect(resolutionLabel(2, 1512, 982, 1.25)).toBe("125% (1890×1228)");
    expect(resolutionLabel(1, 1001, 701, 1.5)).toBe("100% (1001×701)");
  });

  test("the layout's breakpoints are measured in the interface scale's px, so they move with aspect and the floor", () => {
    const layout = (width: number, height: number, scale: number, flags: { narrow: boolean; tight: boolean; compact: boolean; short: boolean }) => {
      const drawn = uiLayout(width, height);
      expect(drawn.scale).toBeCloseTo(scale, 4);
      expect({ ...drawn, scale }).toEqual({ scale, ...flags, tall: false });
    };
    const proportional = (height: number) => UI_BASE_SCALE * height / UI_REFERENCE_HEIGHT;
    // Any 16:9 window above the floor draws the reference layout.
    layout(1920, 1080, UI_BASE_SCALE, { narrow: false, tight: false, compact: false, short: false });
    layout(3840, 2160, 2 * UI_BASE_SCALE, { narrow: false, tight: false, compact: false, short: false });
    // A 720p window still draws proportionally; at the floor the minimum window has 1280 × 720.
    layout(1280, 720, proportional(720), { narrow: false, tight: false, compact: false, short: false });
    layout(1024, 576, UI_SCALE_FLOOR, { narrow: true, tight: false, compact: true, short: true });
    layout(1024, 768, proportional(768), { narrow: true, tight: false, compact: false, short: false });
    layout(1024, 800, proportional(800), { narrow: true, tight: true, compact: false, short: false });
    // A narrow window hits the fit cap, leaving the HUD its minimum logical width.
    layout(1024, 1080, 1, { narrow: true, tight: true, compact: false, short: false });
  });

  test("a phone held upright draws the tall layout at the size it has on its side; a tablet upright keeps the wide one", () => {
    // An iPhone SE, on its side and upright, with and without the browser's bars: one size of text throughout.
    const side = uiLayout(667, 375);
    expect(side).toMatchObject({ tall: false, compact: true });
    expect(uiLayout(375, 667)).toMatchObject({ scale: side.scale, tall: true, compact: false, short: false });
    expect(uiLayout(375, 547)).toMatchObject({ scale: side.scale, tall: true });
    // The tall layout always has its least room, the wide one never less than its own.
    for (const [w, h] of [[320, 568], [375, 547], [375, 667], [402, 874], [440, 956], [600, 1000]] as const) {
      const { scale, tall } = uiLayout(w, h);
      expect(tall).toBe(true);
      expect(Math.min(w / scale / 576, h / scale / 840)).toBeGreaterThanOrEqual(1 - 1e-3);
    }
    for (const [w, h] of [[744, 1133], [820, 1180], [1024, 1366]] as const) {
      const { scale, tall } = uiLayout(w, h);
      expect(tall).toBe(false);
      expect(w / scale).toBeGreaterThanOrEqual(1024 - 1);
    }
  });
});

/** Just enough of an element for hud/dom.ts's writers and the frames (the suite has no DOM library). */
class FakeElement {
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly properties = new Map<string, string>();
  readonly style = {
    getPropertyValue: (name: string) => this.properties.get(name) ?? "",
    setProperty: (name: string, value: string) => void this.properties.set(name, value),
  };
  className = "";
  textContent = "";
  parentElement: FakeElement | null = null;
  get childElementCount() { return this.children.length; }
  innerHTML = "";
  constructor(readonly tagName: string) {}
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  hasAttribute(name: string) { return this.attributes.has(name); }
  toggleAttribute(name: string, on: boolean) {
    if (on) this.attributes.set(name, "");
    else this.attributes.delete(name);
    return on;
  }
  append(...nodes: (FakeElement | string)[]) {
    for (const node of nodes) {
      if (typeof node === "string") {
        this.textContent += node;
        continue;
      }
      if (node.parentElement) node.parentElement.children.splice(node.parentElement.children.indexOf(node), 1);
      node.parentElement = this;
      this.children.push(node);
    }
  }
  insertBefore(node: FakeElement, before: FakeElement) {
    if (node.parentElement) node.parentElement.children.splice(node.parentElement.children.indexOf(node), 1);
    node.parentElement = this;
    this.children.splice(this.children.indexOf(before), 0, node);
  }
  replaceChildren(...nodes: FakeElement[]) {
    for (const child of this.children) child.parentElement = null;
    this.children.length = 0;
    this.append(...nodes);
  }
  addEventListener() {}
}
const find = (root: FakeElement, className: string): FakeElement =>
  root.className.split(" ").includes(className) ? root : root.children.map((child) => find(child, className)).find(Boolean)!;

describe("the interface settings apply", () => {
  const saved = globalThis.document, savedObserver = globalThis.ResizeObserver, root = new FakeElement("html");
  beforeAll(() => {
    // The one-row buff line measures itself; this DOM has no layout, so nothing is ever observed.
    Object.assign(globalThis, { ResizeObserver: class { observe() {} }, document: { documentElement: root, createElement: (tag: string) => new FakeElement(tag),
      createElementNS: (_namespace: string, tag: string) => new FakeElement(tag) } });
  });
  afterAll(() => {
    if (savedObserver === undefined) Reflect.deleteProperty(globalThis, "ResizeObserver");
    else Object.assign(globalThis, { ResizeObserver: savedObserver });
    if (saved === undefined) Reflect.deleteProperty(globalThis, "document");
    else Object.assign(globalThis, { document: saved });
  });

  test("Centred unit frames draw your shields and buffs over the ability bar, in place of the frame top left", () => {
    const meter = (value: number, max: number) => ({ value, max, regenPerSecond: 0, asOf: 0 });
    const combat = {
      shields: meter(842, 1210), defeated: false, inCombat: true, meters: {},
      statuses: [{ id: "OVERCLOCK", abilityId: "OVERCLOCK", sourceId: "me", startAt: 0, endsAt: 5000 }],
    } as unknown as CombatView;
    const frame = new PlayerFrame(() => {});
    const [full, compact] = [frame.root as unknown as FakeElement, frame.compact as unknown as FakeElement];
    frame.update("Adelinde", 4, combat, 1000, false);
    expect([full.hasAttribute("hidden"), compact.hasAttribute("hidden")]).toEqual([false, true]);
    expect(find(full, "reading").textContent).toBe("842 / 1,210");

    frame.update("Adelinde", 4, { ...combat, shields: meter(605, 1210) }, 1000, true);
    expect([full.hasAttribute("hidden"), compact.hasAttribute("hidden")]).toEqual([true, false]);
    expect(find(compact, "reading").textContent).toBe("605 / 1,210");
    expect(find(compact, "meter").properties.get("--fill")).toBe("0.5000");
    // The buffs, small, just over the bar; the hidden frame is left as it was.
    expect(find(compact, "statuses").children).toHaveLength(1);
    expect(find(full, "reading").textContent).toBe("842 / 1,210");

    frame.update("Adelinde", 4, combat, 1000, false);
    expect([full.hasAttribute("hidden"), compact.hasAttribute("hidden")]).toEqual([false, true]);
  });

  test("an aura's bearer reads one chip for it: the buff it lends back to its own bearer is not a second", () => {
    const meter = { value: 800, max: 1000, regenPerSecond: 0, asOf: 0 };
    const status = (id: string, sourceId: string) => ({ id, abilityId: "DEV_AEGIS", sourceId, startAt: 0, endsAt: 5000, stat: "armor", radius: 10, amount: 0.3 });
    const own = [status("RADIANCE", "me"), status("BOLSTERED", "me")];
    const chips = (statuses: object[]) => {
      const frame = new PlayerFrame(() => {});
      frame.update("Adelinde", 4, { shields: meter, defeated: false, inCombat: true, meters: {}, statuses } as unknown as CombatView, 1000, false);
      return find(frame.root as unknown as FakeElement, "statuses").children.length;
    };
    expect(chips(own)).toBe(1);
    // A buff lent by someone else's aura is its own chip.
    expect(chips([status("RADIANCE", "me"), status("BOLSTERED", "ally")])).toBe(2);
  });

  test("weapon resources retain current values and pips through depletion and kit changes", () => {
    const meter = (value: number, max = 100, regenPerSecond = 0) => ({ value, max, regenPerSecond, asOf: 0 });
    const base = { shields: meter(80), defeated: false, inCombat: true, statuses: [],
      meters: { FOCUS: meter(12, 100, 5), SURGE: meter(3, 5) } } as unknown as CombatView;
    const frame = new PlayerFrame(() => {}), full = frame.root as unknown as FakeElement;
    const focus = find(full, "focus"), surge = find(full, "surge"), pips = find(surge, "pips");
    const lit = () => pips.children.filter(pip => pip.hasAttribute("data-lit")).length;
    frame.update("Adelinde", 4, base, 1000, false);
    expect(focus.properties.get("--fill")).toBe("0.1700");
    expect([lit(), pips.children.length]).toEqual([3, 5]);

    frame.update("Adelinde", 4, { ...base, meters: { FOCUS: meter(0), SURGE: meter(0, 5) } }, 1000, false);
    expect([focus.properties.get("--fill"), lit()]).toEqual(["0.0000", 0]);
    expect(surge.dataset.full).toBeUndefined();
    frame.update("Adelinde", 4, { ...base, meters: { FOCUS: meter(100), SURGE: meter(5, 5) } }, 1000, false);
    expect([focus.properties.get("--fill"), lit()]).toEqual(["1.0000", 5]);
    expect(surge.dataset.full).toBe("");

    // A Focus-only kit removes Surge; another kit can change both capacities.
    frame.update("Adelinde", 4, { ...base, meters: { FOCUS: base.meters.FOCUS! } }, 1000, false);
    expect([focus.hasAttribute("hidden"), surge.hasAttribute("hidden"), pips.children.length]).toEqual([false, true, 0]);
    frame.update("Adelinde", 4, { ...base, meters: { FOCUS: meter(30, 60), SURGE: meter(1, 3) } }, 1000, false);
    expect(focus.properties.get("--fill")).toBe("0.5000");
    expect([lit(), pips.children.length, surge.dataset.full]).toEqual([1, 3, undefined]);
    frame.update("Adelinde", 4, { ...base, meters: {} }, 1000, false);
    expect(find(full, "player-resources").hasAttribute("hidden")).toBe(true);
  });

  test("Energy regenerates at its authoritative rate and moves into the compact frame", () => {
    const meter = (value: number, regenPerSecond: number) => ({ value, max: 1000, regenPerSecond, asOf: 0 });
    const state = { shields: meter(100, 0), meters: { ENERGY: meter(500, 5) },
      defeated: false, inCombat: true, statuses: [] } as unknown as CombatView;
    const frame = new PlayerFrame(() => {}), full = frame.root as unknown as FakeElement, compact = frame.compact as unknown as FakeElement;
    const energy = find(full, "energy");
    frame.update("Captain", 6, state, 2000, false);
    expect(energy.properties.get("--fill")).toBe("0.5100");
    expect(find(full, "focus").hasAttribute("hidden")).toBe(true);
    frame.update("Captain", 6, { ...state, inCombat: false, meters: { ENERGY: meter(500, 50) } }, 2000, true);
    expect(find(compact, "energy")).toBe(energy);
    expect(energy.properties.get("--fill")).toBe("0.6000");
    frame.update("Captain", 6, { ...state, meters: { ENERGY: meter(990, 50) } }, 2000, true);
    expect(energy.properties.get("--fill")).toBe("1.0000");
  });

  test("target crowd control names its restriction, counts down and refreshes duration without hiding other statuses", () => {
    const target: Entity = { id: "enemy", name: "Sentry", kind: "ENEMY", motion: motionAt([0, 0, 0]), asOf: 0,
      statuses: [{ id: "ROOTED", abilityId: "CRYO_BURST", sourceId: "me", startAt: 0, endsAt: 5000 }] };
    const frame = new TargetFrame(), root = frame.root as unknown as FakeElement;
    frame.update(target, 6, 1000);
    expect(find(root, "status").dataset.harmful).toBe("");
    expect(find(root, "time").textContent).toBe("4");
    target.statuses![0]!.endsAt = 2500;
    frame.update(target, 6, 1000);
    expect(find(root, "time").textContent).toBe("1.5");
    frame.update(target, 6, 2500);
    expect(find(root, "statuses").childElementCount).toBe(0);
  });

  test("full and centred frames move the single resource group and refresh its values rather than duplicating it", () => {
    const meter = (value: number) => ({ value, max: 100, regenPerSecond: 0, asOf: 0 });
    const base = { shields: meter(80), defeated: false, inCombat: true, statuses: [],
      meters: { FOCUS: meter(40), SURGE: { ...meter(2), max: 5 } } } as unknown as CombatView;
    const frame = new PlayerFrame(() => {});
    const full = frame.root as unknown as FakeElement, compact = frame.compact as unknown as FakeElement;
    const resources = find(full, "player-resources");
    frame.update("Adelinde", 4, base, 1000, false);
    frame.update("Adelinde", 4, { ...base, meters: { FOCUS: meter(0), SURGE: { ...meter(0), max: 5 } } }, 1000, true);
    expect([full.hasAttribute("hidden"), compact.hasAttribute("hidden")]).toEqual([true, false]);
    expect(find(full, "player-resources")).toBeUndefined();
    expect(find(compact, "player-resources")).toBe(resources);
    expect(find(resources, "focus").properties.get("--fill")).toBe("0.0000");
    expect(find(resources, "surge").dataset.full).toBeUndefined();
    frame.update("Adelinde", 4, { ...base, meters: { FOCUS: meter(100), SURGE: { ...meter(5), max: 5 } } }, 1000, false);
    expect(find(full, "player-resources")).toBe(resources);
    expect(find(compact, "player-resources")).toBeUndefined();
    expect(find(resources, "focus").properties.get("--fill")).toBe("1.0000");
    expect(find(resources, "surge").dataset.full).toBe("");
  });
});

describe("browser page zoom", () => {
  const names = ["document", "navigator", "devicePixelRatio", "visualViewport", "outerWidth", "outerHeight"] as const;
  const saved = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  let root: FakeElement;
  beforeAll(() => {
    root = new FakeElement("html");
    Object.assign(globalThis, { document: { documentElement: root } });
  });
  afterAll(() => names.forEach((name, i) => {
    if (saved[i]) Object.defineProperty(globalThis, name, saved[i]);
    else Reflect.deleteProperty(globalThis, name);
  }));
  /**
   * Chrome at `zoom` on a display of `density`, its window 1512 wide at 100% (as maximised on a 14-inch MacBook), the
   * page `tall` under 200 of tab strip, toolbar and bars, with `beside` docked by it (a side panel, an inspector).
   */
  function chrome(platform: string, density: number, zoom: number, beside: number, tall = 745) {
    Object.assign(globalThis, {
      navigator: { platform }, devicePixelRatio: density * zoom, outerWidth: 1512, outerHeight: tall + 200,
      visualViewport: { width: (1512 - beside) / zoom, height: tall / zoom, scale: 1 },
    });
  }
  const ZOOMS = [2 / 3, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 3];
  /** Device px per interface px: the interface's size on the screen. */
  const drawn = () => Number(root.style.getPropertyValue("--ui-scale")) * devicePixelRatio;

  test("the interface spans the same device pixels and the world draws the same pixels at every zoom, a panel open or not", () => {
    for (const [platform, density] of [["MacIntel", 2], ["MacIntel", 1], ["Win32", 1.5], ["Win32", 1.25], ["Linux x86_64", 1]] as const)
      for (const beside of [0, 320, 560]) {
        chrome(platform, density, 1, beside);
        const at100 = currentDisplay();
        // A Mac's densities are far enough apart that a panel never hides its own; elsewhere one may read a step low,
        // the same step at every zoom.
        if (platform === "MacIntel" || !beside) expect(at100.density).toBe(density);
        applyUiScale();
        const size = drawn();
        expect(size).toBeCloseTo(uiLayout((1512 - beside) * density / at100.density, 745 * density / at100.density).scale * at100.density, 2);
        for (const zoom of ZOOMS) {
          chrome(platform, density, zoom, beside);
          const display = currentDisplay();
          expect(display.density).toBe(at100.density);
          expect(display.width).toBeCloseTo((1512 - beside) * density, 6);
          expect(display.height).toBeCloseTo(745 * density, 6);
          applyUiScale();
          expect(drawn()).toBeCloseTo(size, 2);
          // The world's pixels as the renderer draws them (the settings' resolution label reads the same).
          expect(worldResolution(1, display.width / display.density, display.height / display.density, display.density))
            .toEqual(worldResolution(1, at100.width / at100.density, at100.height / at100.density, at100.density));
        }
      }
  });

  test("a short window's readable floor and breakpoints hold at every zoom, never reached early by a zoomed-in page", () => {
    const at100 = uiLayout(1192, 600);
    for (const zoom of ZOOMS) {
      chrome("MacIntel", 2, zoom, 320, 600);
      applyUiScale();
      expect(drawn()).toBeCloseTo(at100.scale * 2, 2);
      expect(["data-narrow", "data-tight", "data-compact", "data-short"].map(name => root.hasAttribute(name)))
        .toEqual([at100.narrow, at100.tight, at100.compact, at100.short]);
    }
  });
});
