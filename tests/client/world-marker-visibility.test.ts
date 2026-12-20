import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Vec3 } from "../../src/engine/math";
import type { ObjectiveMarker } from "../../src/client/hud/objectives";
import type { ViewCamera } from "../../src/client/view/context";
import { createMarkers, STACK_TIER, stackIndex } from "../../src/client/view/markers";

// Only the DOM operations used by the real marker renderer and its SVG glyphs.
class Node {
  children: Node[] = [];
  parent: Node | null = null;
  className = "";
  currentCSSZoom = 1;
  hidden = false;
  textContent = "";
  innerHTML = "";
  dataset: Record<string, string> = {};
  style = { transform: "", opacity: "", zIndex: "" };
  attributes = new Map<string, string>();
  append(...nodes: Node[]) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
  setAttribute(key: string, value: string) { this.attributes.set(key, value); }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
}
const saved = { document: globalThis.document, innerWidth: globalThis.innerWidth, innerHeight: globalThis.innerHeight };
let panels: object[] = [];
beforeEach(() => {
  panels = [];
  Object.assign(globalThis, {
    document: { createElement: () => new Node(), createElementNS: () => new Node(), querySelectorAll: () => panels },
    innerWidth: 1000, innerHeight: 800,
  });
});
afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete (globalThis as Record<string, unknown>)[key];
    else Object.assign(globalThis, { [key]: value });
  }
});
function mount(ping = false, tracked = false) {
  const layer = new Node();
  const markers = createMarkers(layer as unknown as HTMLElement);
  // The work stands 2.5 m up its thing; a ping lies on the ground where it was made.
  const objective: ObjectiveMarker = { id: "objective", label: "Work", kind: "OBJECTIVE", position: [0, 0, 10], rise: 2.5, targetIds: [], tracked };
  if (ping) markers.pings([{ id: "ping", fromId: "friend", fromName: "Friend", zoneId: "zone", position: objective.position, durationMs: 1000, expiresAt: 1000 }]);
  else markers.set([objective]);
  const root = layer.children[0]!;
  const chevron = root.children.find(node => node.className === "world-marker-chevron")!;
  const gem = root.children.find(node => node.className.includes("world-marker-area"))!;
  const viewProj = new Float32Array(16);
  viewProj[0] = 1 / 50; viewProj[5] = 1 / 20; viewProj[15] = 1;
  const camera: ViewCamera = { eye: [0, 2.5, 0], target: [0, 2.5, 10], viewProj, fovY: 1 };
  const frame = (range = 10, visible = true, position: Vec3 | null = [-range, 0, 10]) => {
    markers.update(position, camera, visible);
  };
  return { markers, root, gem, chevron, camera, frame };
}
const trackedAt = (id: string, x: number): ObjectiveMarker => ({
  id, label: id, kind: "OBJECTIVE", position: [x, 0, 10], targetIds: [], tracked: true,
});
const guides = (root: Node) => root.children.filter(node => node.className === "world-marker-chevron");
const opacity = (node: Node) => Number(node.style.opacity || "1");

describe("world marker visibility", () => {
  for (const pageZoom of [1.25]) {
    test(`objective and ping anchors retain physical coordinates at ${pageZoom * 100}% page zoom`, () => {
      Object.assign(globalThis, { innerWidth: 1000 / pageZoom, innerHeight: 800 / pageZoom });
      for (const ping of [false, true]) {
        const { root, gem, frame } = mount(ping);
        root.currentCSSZoom = 1 / pageZoom;
        frame();
        expect(gem.hidden).toBe(false);
        expect(gem.style.transform).toBe(ping ? "translate(500.0px, 400.0px)" : "translate(500.0px, 350.0px)");
      }
    });

    test(`tracked bearings retain their physical edge inset at ${pageZoom * 100}% page zoom`, () => {
      Object.assign(globalThis, { innerWidth: 1000 / pageZoom, innerHeight: 800 / pageZoom });
      const { root, chevron, camera, frame } = mount(false, true);
      root.currentCSSZoom = 1 / pageZoom;
      camera.viewProj[15] = -1;
      frame();
      expect(chevron.hidden).toBe(false);
      expect(chevron.style.transform).toBe("translate(956.0px, 400.0px)");
      expect(chevron.children[0]!.style.transform).toBe("rotate(0.000rad)");
      expect(chevron.children[1]!.style.transform).toBe("translate(-44.0px, 0.0px) translate(-50%, -50%)");
    });
  }

  for (const ping of [false, true]) {
    const kind = ping ? "ping" : "objective";
    test(`${kind} hides for scene, missing player and viewport, but stays anchored beneath HUD`, () => {
      const { gem, camera, frame } = mount(ping);
      frame();
      frame(10, false);
      expect(gem.hidden).toBe(true);
      frame();
      frame(10, true, null);
      expect(gem.hidden).toBe(true);
      frame();
      camera.viewProj[12] = 2;
      frame();
      expect(gem.hidden).toBe(true);
      camera.viewProj[12] = 0;
      frame();
      const anchor = gem.style.transform;
      panels = [{ checkVisibility: () => true, getBoundingClientRect: () => ({ left: 400, right: 600, top: 300, bottom: 500, width: 200, height: 200 }) }];
      frame();
      expect(gem.hidden).toBe(false);
      expect(gem.style.transform).toBe(anchor);
      expect(opacity(gem)).toBe(1);
      panels = [];
      frame();
      expect(gem.style.transform).toBe(anchor);
    });
  }

  test.each(["OBJECTIVE", "CONTACT"] as const)("watched %s guidance stays opaque at any distance but respects scene and player availability", (kind) => {
    const { markers, root, camera, frame } = mount();
    markers.set([{ ...trackedAt("destination", 0), kind, ...(kind === "CONTACT" ? { contactState: "READY" as const } : {}) }]);
    const gem = root.children.find(node => node.className.includes("world-marker-area"))!;
    const chevron = guides(root)[0]!;
    for (const range of [34, 37, 40, 41, 400]) {
      camera.viewProj[12] = 0;
      frame(range);
      expect(gem.hidden).toBe(false);
      expect(opacity(gem)).toBe(1);
      expect(chevron.hidden).toBe(true);
      camera.viewProj[12] = 2;
      frame(range);
      expect(gem.hidden).toBe(true);
      expect(chevron.hidden).toBe(false);
      expect(opacity(chevron)).toBe(1);
    }
    frame(400, false);
    expect(chevron.hidden).toBe(true);
    frame(400);
    expect(chevron.hidden).toBe(false);
    frame(400, true, null);
    expect(chevron.hidden).toBe(true);
  });

  test("distinct offscreen objectives each keep their direction beside a nearer onscreen objective", () => {
    const { markers, root, camera, frame } = mount();
    markers.set([trackedAt("near", 0), trackedAt("left", -20), trackedAt("right", 37)]);
    camera.viewProj[0] = 0.1;
    frame(0);
    const cues = guides(root);
    expect(cues).toHaveLength(3);
    expect(cues.map(cue => cue.hidden)).toEqual([true, false, false]);
    expect(opacity(cues[1]!)).toBe(1);
    expect(opacity(cues[2]!)).toBe(1);
    expect(cues[1]!.style.transform).not.toBe(cues[2]!.style.transform);
    const gems = root.children.filter(node => node.className.includes("world-marker-area"));
    expect(gems.map(gem => gem.hidden)).toEqual([false, true, true]);
    frame(0, false);
    expect(cues.every(cue => cue.hidden)).toBe(true);
    frame(0);
    frame(0, true, null);
    expect(cues.every(cue => cue.hidden)).toBe(true);
    frame(0);
    frame(0, true, [-20, 0, 10]);
    expect(cues.map(cue => cue.hidden)).toEqual([true, false, false]);
  });

  test("replacing objectives removes stale cues immediately and retains only current guides", () => {
    const { markers, root, camera, frame } = mount();
    camera.viewProj[0] = 0.1;
    markers.set([trackedAt("left", -20), trackedAt("right", 30)]);
    frame(0);
    const old = guides(root);
    expect(old.every(cue => !cue.hidden)).toBe(true);
    markers.set([trackedAt("right", 30)]);
    expect(old.every(cue => cue.parent === null)).toBe(true);
    expect(guides(root)).toHaveLength(1);
    expect(guides(root)[0]!.hidden).toBe(true);
    frame(0);
    expect(guides(root)[0]!.hidden).toBe(false);
    markers.set([{ ...trackedAt("right", 30), tracked: false }]);
    expect(guides(root)).toHaveLength(0);
    markers.set([]);
    expect(root.children).toHaveLength(0);
  });

  test("enemy objectives leave onscreen glyphs to nameplates but retain offscreen spawn guidance", () => {
    const { markers, root, camera, frame } = mount();
    markers.set([{ ...trackedAt("enemy", 0), targetIds: ["spawn"], enemyIds: ["SHEARS"] }]);
    frame();
    const gem = root.children.find(node => node.className.includes("world-marker-area"))!;
    const guide = guides(root)[0]!;
    expect(gem.hidden).toBe(true);
    expect(guide.hidden).toBe(true);
    camera.viewProj[12] = 2;
    frame();
    expect(gem.hidden).toBe(true);
    expect(guide.hidden).toBe(false);
    frame(400);
    expect(guide.hidden).toBe(false);
    expect(opacity(guide)).toBe(1);
  });
});

describe("world markers follow the camera of the frame they are placed in", () => {
  test("a camera that moves between two updates moves the gem with it, with no frame of lag", () => {
    const { gem, camera, frame } = mount(false, true);
    frame();
    expect(gem.style.transform).toBe("translate(500.0px, 350.0px)");
    camera.viewProj[12] = 0.1;
    frame();
    expect(gem.style.transform).toBe("translate(550.0px, 350.0px)");
    camera.viewProj[12] = -0.1;
    frame();
    expect(gem.style.transform).toBe("translate(450.0px, 350.0px)");
  });
});

describe("stack order of world overlays", () => {
  test("target over quest work over the rest, nearer over farther within each", () => {
    const tiers = [STACK_TIER.other, STACK_TIER.quest, STACK_TIER.target];
    for (let i = 1; i < tiers.length; i++) expect(stackIndex(tiers[i]!, 1000, 50)).toBeGreaterThan(stackIndex(tiers[i - 1]!, 0, 50));
    for (const tier of tiers) {
      expect(stackIndex(tier, 5, 50)).toBeGreaterThan(stackIndex(tier, 20, 50));
      expect(stackIndex(tier, 50, 50)).toBe(stackIndex(tier, 5000, 50));
    }
  });
});
