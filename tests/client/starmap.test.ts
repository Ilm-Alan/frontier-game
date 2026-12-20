// World-space map maths, discovery-safe content, and the live map on a minimal DOM.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { add, distance, type Vec3 } from "../../src/shared/flight";
import { distanceText } from "../../src/shared/format";
import { SOL } from "../../src/shared/space";
import { CHART_SIZE, chartProjection, projectPoint, SOL_CHART } from "../../src/client/space/chart";
import { createStarMap, regionViews, type StarMapView } from "../../src/client/space/starmap";
import { getTooltip } from "../../src/client/hud/tooltip";
import { resolveNavigationTarget, type NavigationTarget } from "../../src/shared/waypoint";
import { SOL_RACE_GUIDES } from "../../src/client/space/race";

/** A ship at a world's centre: in that world's region. */
const worldAt = (id: string): Vec3 => SOL_CHART.stops.get(id)!.position;
const place = (id: string): Vec3 => SOL.waypoints.get(id)!.position;
const PARKED = add(place("FARADAY"), [60, 20, -180]);
type Listener = (event: FakeEvent) => void;
interface FakeEvent { type: string; target: FakeNode; clientX: number; clientY: number; deltaY: number; button: number; pointerId: number; key?: string; preventDefault(): void; stopPropagation(): void }
class FakeNode {
  readonly children: (FakeNode | string)[] = [];
  parent: FakeNode | null = null;
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, Listener[]>();
  readonly style = { setProperty(this: Record<string, unknown>, name: string, value: string) { this[name] = value; } } as Record<string, unknown> & { setProperty(name: string, value: string): void };
  textContent = "";
  innerHTML = "";
  hidden = false;
  disabled = false;
  type = "";
  value = "";
  offsetWidth = 1000;
  offsetHeight = 600;
  clientWidth = 1000;
  clientHeight = 600;
  get currentCSSZoom() { return 1; }
  get id() { return this.getAttribute("id") ?? ""; }
  set id(value: string) { this.setAttribute("id", value); }
  get isConnected() { return true; }
  checkVisibility() { return !this.hidden; }
  matches() { return false; }
  contains(node: FakeNode | null) {
    for (let child = node; child; child = child.parent) if (child === this) return true;
    return false;
  }
  constructor(readonly tagName: string) {}
  setAttribute(name: string, value: string) { this.attributes.set(name, String(value)); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  hasAttribute(name: string) { return this.attributes.has(name); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  toggleAttribute(name: string, on: boolean) {
    if (on) this.attributes.set(name, ""); else this.attributes.delete(name);
    return on;
  }
  get className() { return this.getAttribute("class") ?? ""; }
  set className(value: string) { this.setAttribute("class", value); }
  get classList() {
    const names = new Set(this.className.split(/\s+/).filter(Boolean));
    const write = () => this.setAttribute("class", [...names].join(" "));
    return {
      contains: (name: string) => names.has(name),
      add: (name: string) => { names.add(name); write(); },
      remove: (name: string) => { names.delete(name); write(); },
      toggle: (name: string, on: boolean) => { if (on) names.add(name); else names.delete(name); write(); },
    };
  }
  append(...nodes: (FakeNode | string)[]) {
    for (const node of nodes) {
      if (typeof node !== "string") { node.remove(); node.parent = this; }
      this.children.push(node);
    }
  }
  replaceChildren(...nodes: FakeNode[]) {
    for (const child of this.children) if (typeof child !== "string") child.parent = null;
    this.children.length = 0;
    this.append(...nodes);
  }
  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  addEventListener(type: string, listener: Listener) { this.listeners.set(type, [...this.listeners.get(type) ?? [], listener]); }
  capturedPointer: number | null = null;
  setPointerCapture(id: number) { this.capturedPointer = id; }
  hasPointerCapture(id: number) { return this.capturedPointer === id; }
  releasePointerCapture(id: number) { if (this.capturedPointer === id) this.capturedPointer = null; }
  focused = false;
  focus() { this.focused = true; }
  closest(selector: string): FakeNode | null {
    const wanted = selector.split(",").map(part => part.trim().slice(1, -1));
    for (let node: FakeNode | null = this; node; node = node.parent) if (wanted.some(name => node!.attributes.has(name))) return node;
    return null;
  }
  getBoundingClientRect() { return { x: 0, y: 0, left: 0, top: 0, right: this.offsetWidth, bottom: this.offsetHeight, width: this.offsetWidth, height: this.offsetHeight }; }
  /** SVG text width at the chart's 12 px label face: about 7 px per character. */
  getComputedTextLength() { return this.textContent.length * 7; }
}
const all = (root: FakeNode, match: (node: FakeNode) => boolean): FakeNode[] =>
  [...(match(root) ? [root] : []), ...root.children.flatMap(child => typeof child === "string" ? [] : all(child, match))];
const text = (node: FakeNode): string => node.textContent + node.children.map(child => typeof child === "string" ? child : text(child)).join("");
function fire(target: FakeNode, type: string, at: { x: number; y: number; deltaY?: number; key?: string; button?: number } = { x: 400, y: 300 }) {
  let prevented = false, stopped = false;
  const event: FakeEvent = { type, target, clientX: at.x, clientY: at.y, deltaY: at.deltaY ?? 0, key: at.key, button: at.button ?? 0, pointerId: 1,
    preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } };
  for (let node: FakeNode | null = target; node; node = node.parent) {
    for (const listener of node.listeners.get(type) ?? []) listener(event);
    if (stopped) break;
  }
  return { prevented, stopped };
}
const values = (attribute: string | null): number[] => (attribute?.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/g) ?? []).map(Number);
/** Convert local SVG geometry to viewport coordinates through its ancestor transforms. */
function screen(node: FakeNode, point: readonly number[] = [0, 0]): number[] {
  let [x, y] = point as readonly [number, number];
  for (let current: FakeNode | null = node; current; current = current.parent) {
    const transforms = [...(current.getAttribute("transform") ?? "").matchAll(/(translate|scale)\(([^)]+)\)/g)];
    for (const transform of transforms.reverse()) {
      const [a = 0, b] = values(transform[2]!);
      if (transform[1] === "translate") { x += a; y += b ?? 0; }
      else { x *= a; y *= b ?? a; }
    }
  }
  return [x, y];
}
function routePoints(node: FakeNode): number[] {
  const points = values(node.getAttribute("d"));
  return points.flatMap((_, index) => index % 2 ? [] : screen(node, points.slice(index, index + 2)));
}
/** The view the chart opens on and Reset view returns to. */
const earthView = () => regionViews("EARTH").outermost;
/** Screen points through the chart's transforms, to well under a pixel's rounding. */
const rounded = (points: readonly number[]) => points.map(value => Math.round(value * 1e6) / 1e6);
const saved: Record<string, unknown> = { document: globalThis.document, Element: globalThis.Element, DOMRect: globalThis.DOMRect,
  requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame, ResizeObserver: globalThis.ResizeObserver };
beforeAll(() => {
  Object.assign(globalThis, {
    document: { body: new FakeNode("body"), defaultView: { innerWidth: 1280, innerHeight: 720 },
      addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; },
      createElementNS: (_ns: string, name: string) => new FakeNode(name), createElement: (name: string) => new FakeNode(name) },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    // This DOM has no layout, so the chart's size is never observed.
    ResizeObserver: class { observe() {} },
    Element: FakeNode,
    DOMRect: class {
      constructor(readonly x = 0, readonly y = 0, readonly width = 0, readonly height = 0) {}
      get left() { return this.x; }
      get top() { return this.y; }
    },
  });
});
afterAll(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete (globalThis as Record<string, unknown>)[key]; else Object.assign(globalThis, { [key]: value });
  }
});
function open(view: Partial<StarMapView> = {}) {
  const layer = new FakeNode("div"), asked: (NavigationTarget | null)[] = [];
  const map = createStarMap(layer as unknown as HTMLElement, {
    select: target => asked.push(target), groundMap: () => null, switchMap() {},
  });
  const shown: StarMapView = { ship: PARKED, hull: null, forward: [0, 0, -1], discovered: new Set(SOL.waypoints.keys()), course: null, quests: [], ...view };
  map.toggle(true);
  map.update(shown);
  const root = layer.children[0] as FakeNode;
  const find = (cls: string) => all(root, node => node.classList.contains(cls))[0] ??
    all(document.body as unknown as FakeNode, node => node.classList.contains(cls))[0]!;
  const stopNode = (id: string) => all(root, node => node.classList.contains("sm-stop") && node.getAttribute("data-stop") === id)[0]!;
  return { map, root, asked, shown, find, stopNode };
}
function objectiveNode(root: FakeNode, id: string): FakeNode {
  return all(root, node => node.classList.contains("sm-stop-objective") && node.parent?.getAttribute("data-stop") === id)[0]!;
}
function panToShip(find: (className: string) => FakeNode) {
  const chart = find("sm-chart"), [x, y] = screen(find("sm-ship"));
  fire(chart, "pointerdown", { x: 500, y: 300 });
  fire(chart, "pointermove", { x: 1000 - x!, y: 600 - y! });
  fire(chart, "pointerup");
}

describe("clear live navigation map", () => {
  test("character zoom restores on a fresh chart, never its pan, and resets independently", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage"), stored = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    } });
    try {
      const activate = (chart: {
        map: { setCharacter(id: string): void; update(view: StarMapView): void; toggle(open: boolean): void };
        shown: StarMapView;
      }, id: string) => {
        chart.map.setCharacter(id);
        chart.map.update(chart.shown);
        chart.map.toggle(true);
      };
      const first = open();
      activate(first, "captain-a");
      const overview = first.find("sm-geography").getAttribute("transform");
      fire(first.find("map-zoom-in"), "click");
      fire(first.find("map-zoom-in"), "click");
      const zoomed = first.find("sm-geography").getAttribute("transform");
      panToShip(first.find);
      expect(first.find("sm-geography").getAttribute("transform")).not.toBe(zoomed);
      const reloaded = open();
      activate(reloaded, "captain-a");
      expect(reloaded.find("sm-geography").getAttribute("transform")).toBe(zoomed);
      activate(reloaded, "captain-b");
      expect(reloaded.find("sm-geography").getAttribute("transform")).toBe(overview);
      activate(reloaded, "captain-a");
      expect(reloaded.find("sm-geography").getAttribute("transform")).toBe(zoomed);
      fire(reloaded.find("map-overview"), "click");
      const reset = open();
      activate(reset, "captain-a");
      expect(reset.find("sm-geography").getAttribute("transform")).toBe(overview);
      for (const key of stored.keys()) stored.set(key, '"bad zoom"');
      activate(reset, "captain-b");
      activate(reset, "captain-a");
      expect(reset.find("sm-geography").getAttribute("transform")).toBe(overview);
    } finally {
      if (original) Object.defineProperty(globalThis, "localStorage", original);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });
  test("session reset closes the chart and discards its projection", () => {
    const { map, shown, find, stopNode } = open();
    const before = screen(stopNode("FARADAY"));
    fire(find("map-zoom-in"), "click");
    expect(screen(stopNode("FARADAY"))).not.toEqual(before);
    map.reset();
    expect(map.open).toBe(false);
    map.update(shown);
    map.toggle(true);
    expect(screen(stopNode("FARADAY"))).toEqual(before);
  });
  test("destination clicks set course; choosing the same destination or open chart clears it", () => {
    const { find, stopNode, asked } = open();
    // Open chart with no course asks nothing.
    fire(find("sm-chart"), "click");
    expect(asked).toEqual([]);
    fire(stopNode("THE_SCRAPLINE"), "click");
    expect(asked).toEqual([{ kind: "WAYPOINT", waypointId: "THE_SCRAPLINE" }]);
    const destination = screen(stopNode("THE_SCRAPLINE"));
    expect(find("sm-course-ring").classList.contains("sm-hidden")).toBe(false);
    const ring = find("sm-course-ring");
    expect(screen(ring, [Number(ring.getAttribute("cx")), Number(ring.getAttribute("cy"))])).toEqual(destination);
    fire(stopNode("THE_SCRAPLINE"), "click");
    expect(asked).toEqual([{ kind: "WAYPOINT", waypointId: "THE_SCRAPLINE" }, null]);
    expect(find("sm-course-ring").classList.contains("sm-hidden")).toBe(true);
    expect(find("sm-route-line").getAttribute("d")).toBe("");
    fire(stopNode("THE_SCRAPLINE"), "click");
    fire(find("sm-chart"), "click");
    expect(asked.at(-1)).toBeNull();
    expect(find("sm-route-line").getAttribute("d")).toBe("");
  });
  test("Overview keeps every regional destination at its true anchor and selectable", () => {
    const { root, find, stopNode, asked } = open({ discovered: new Set() });
    fire(find("map-overview"), "click");
    const regional = [...SOL_CHART.stops.values()].filter(stop => stop.region === "EARTH");
    for (const destination of regional) {
      const node = stopNode(destination.id);
      expect(node.classList.contains("sm-hidden")).toBe(false);
      const at = screen(node);
      expect(at[0]).toBeGreaterThan(0); expect(at[0]).toBeLessThan(CHART_SIZE.width);
      expect(at[1]).toBeGreaterThan(0); expect(at[1]).toBeLessThan(CHART_SIZE.height);
      expect(rounded(at)).toEqual(rounded(projectPoint(earthView(), destination.position).slice(0, 2)));
      fire(node, "click");
    }
    expect(asked).toEqual(regional.map(stop => stop.target));
    expect(all(root, node => node.classList.contains("sm-stop") && !node.classList.contains("sm-hidden"))).toHaveLength(regional.length);
  });
  test("only the course's dot is gold and draws over every callout and other dot; a quest's place keeps a plain dot and its badge", () => {
    const quest = { id: "Q", label: "Beyond the Bow", waypointId: "GANTRY_ROCKS", position: SOL.waypoints.get("GANTRY_ROCKS")!.position };
    const course = SOL_CHART.stops.get("race:FARADAY_LOOP")!.target;
    const { root, map, shown } = open({ course, quests: [quest] });
    const order = all(root, () => true);
    const at = (node: FakeNode) => order.indexOf(node);
    const dot = (id: string) => all(root, node => node.classList.contains("sm-anchor") && node.getAttribute("data-stop") === id)[0]!;
    const lastCallout = Math.max(...all(root, node => node.classList.contains("sm-label")).map(at));
    expect(at(dot("race:FARADAY_LOOP"))).toBeGreaterThan(lastCallout);
    expect(dot("race:FARADAY_LOOP").classList.contains("selected")).toBe(true);
    for (const other of all(root, node => node.classList.contains("sm-anchor") && node.getAttribute("data-stop") !== "race:FARADAY_LOOP"))
      expect(at(dot("race:FARADAY_LOOP")), other.getAttribute("data-stop")!).toBeGreaterThan(at(other));
    expect(objectiveNode(root, "GANTRY_ROCKS").classList.contains("sm-hidden")).toBe(false);
    expect(dot("GANTRY_ROCKS").classList.contains("selected")).toBe(false);
    expect(at(dot("GANTRY_ROCKS"))).toBeLessThan(lastCallout);
    map.update({ ...shown, course: null, quests: [] });
    const reordered = all(root, () => true);
    expect(reordered.indexOf(dot("race:FARADAY_LOOP"))).toBeLessThan(Math.min(...all(root, node => node.classList.contains("sm-label")).map(node => reordered.indexOf(node))));
  });
  test("a world has no dot: hovering lights its rim, and choosing it as the course turns the rim gold", () => {
    const { root, map, shown, stopNode } = open();
    const disc = all(root, node => node.classList.contains("sm-disc") && node.getAttribute("data-stop") === "EARTH")[0]!;
    const dot = all(root, node => node.classList.contains("sm-anchor") && node.getAttribute("data-stop") === "EARTH")[0]!;
    expect(dot.classList.contains("sm-hidden")).toBe(true);
    fire(stopNode("EARTH"), "pointermove");
    expect(disc.classList.contains("lit")).toBe(true);
    expect(disc.classList.contains("selected")).toBe(false);
    map.update({ ...shown, course: SOL_CHART.stops.get("EARTH")!.target });
    expect(disc.classList.contains("selected")).toBe(true);
    expect(dot.classList.contains("sm-hidden")).toBe(true);
  });
  test("only a displaced symbol has a dot; hovering its dot or callout lights the dot, its leader and a ring round the callout", () => {
    const { root, stopNode, find } = open();
    const part = (kind: string, id: string) => all(root, node => node.classList.contains(kind) && node.getAttribute("data-stop") === id)[0]!;
    // HAULERS_SPILL is drawn where it lies: a dot under it read as a neighbour's.
    expect(part("sm-anchor", "HAULERS_SPILL").classList.contains("sm-hidden")).toBe(true);
    expect(part("sm-anchor", "GANTRY_SPILLED_HOPPER").classList.contains("sm-hidden")).toBe(false);
    // The ring hovering lights stands round the callout, where the eye is, not round the dot.
    expect(all(part("sm-label", "GANTRY_SPILLED_HOPPER"), node => node.classList.contains("sm-stop-badge"))).toHaveLength(1);
    for (const target of [stopNode("GANTRY_SPILLED_HOPPER"), part("sm-label", "GANTRY_SPILLED_HOPPER")]) {
      fire(target, "pointermove");
      for (const lit of [part("sm-anchor", "GANTRY_SPILLED_HOPPER"), part("sm-leader", "GANTRY_SPILLED_HOPPER"), part("sm-label", "GANTRY_SPILLED_HOPPER")])
        expect(lit.classList.contains("lit")).toBe(true);
      fire(find("sm-chart"), "pointermove");
      expect(part("sm-leader", "GANTRY_SPILLED_HOPPER").classList.contains("lit")).toBe(false);
    }
  });
  describe("other regions on the chart's edge", () => {
    const edgeNode = (root: FakeNode, id: string) => all(root, node => node.classList.contains("sm-edge") && node.getAttribute("data-region") === id)[0]!;
    const shownStops = (root: FakeNode) => all(root, node => node.classList.contains("sm-stop") && !node.classList.contains("sm-hidden")).map(node => node.getAttribute("data-stop"));
    const regionStops = (region: string) => [...SOL_CHART.stops.values()].filter(stop => stop.region === region).map(stop => stop.id).sort();
    const inside = (node: FakeNode) => {
      const [x, y] = screen(node);
      expect(x).toBeGreaterThan(0); expect(x).toBeLessThan(CHART_SIZE.width);
      expect(y).toBeGreaterThan(0); expect(y).toBeLessThan(CHART_SIZE.height);
    };
    test("every other region's world stands at the widest view's edge along its bearing and pans and zooms with the map, leaving the chart as it zooms in; the shown region's own is hidden", () => {
      const { root, find, stopNode } = open(), chart = find("sm-chart"), worlds = ["LUNA", "MARS", "VENUS", "CERES"];
      expect(edgeNode(root, "EARTH").classList.contains("sm-hidden")).toBe(true);
      // The region's geography: overview units to the screen through its pan and zoom.
      let geography = stopNode("EARTH");
      while (!/scale\(/.test(geography.getAttribute("transform") ?? "")) geography = geography.parent!;
      const overview = regionViews("EARTH").overview, centre = [CHART_SIZE.width / 2, CHART_SIZE.height / 2] as const;
      for (const id of worlds) {
        const edge = edgeNode(root, id);
        expect(edge.classList.contains("sm-hidden")).toBe(false);
        inside(edge);
        const [x, y] = screen(edge), to = screen(geography, projectPoint(overview, SOL_CHART.stops.get(id)!.position));
        const bearing = Math.atan2(y! - centre[1], x! - centre[0]);
        expect(bearing).toBeCloseTo(Math.atan2(to[1]! - centre[1], to[0]! - centre[0]), 6);
        // Its arrow points outward along that bearing.
        const arrow = all(edge, node => node.classList.contains("sm-edge-arrow"))[0]!;
        expect(values(arrow.getAttribute("transform")!.match(/rotate\(([^)]+)\)/)![1]!)[0]!).toBeCloseTo(bearing * 180 / Math.PI, 6);
      }
      // Where each stands from a point of the map: it moves with the geography, so only zoom scales it.
      const fromEarth = () => worlds.map(id => {
        const [x, y] = screen(edgeNode(root, id)), [ex, ey] = screen(stopNode("EARTH"));
        return [x! - ex!, y! - ey!] as const;
      });
      const opened = fromEarth();
      fire(find("map-zoom-in"), "click");
      fromEarth().forEach(([x, y], index) => {
        expect(x).toBeCloseTo(opened[index]![0] * 2, 6);
        expect(y).toBeCloseTo(opened[index]![1] * 2, 6);
      });
      for (const id of worlds) {
        const [x, y] = screen(edgeNode(root, id));
        expect(x! < 0 || x! > CHART_SIZE.width || y! < 0 || y! > CHART_SIZE.height).toBe(true);
      }
      fire(chart, "pointerdown", { x: 500, y: 300 });
      fire(chart, "pointermove", { x: 150, y: 80 });
      fire(chart, "pointerup", { x: 150, y: 80 });
      fromEarth().forEach(([x, y], index) => {
        expect(x).toBeCloseTo(opened[index]![0] * 2, 6);
        expect(y).toBeCloseTo(opened[index]![1] * 2, 6);
      });
      fire(find("map-zoom-out"), "click");
      fromEarth().forEach(([x, y], index) => {
        expect(x).toBeCloseTo(opened[index]![0], 6);
        expect(y).toBeCloseTo(opened[index]![1], 6);
      });
      for (const id of worlds) inside(edgeNode(root, id));
    });
    test.each(["EARTH", "LUNA", "MARS", "VENUS", "CERES"])("near %s no world on the edge covers another: each is whole, inside the chart and in the order of their bearings round it", region => {
      const { root } = open({ ship: worldAt(region) }), others = ["EARTH", "LUNA", "MARS", "VENUS", "CERES"].filter(id => id !== region);
      const view = regionViews(region).outermost, centre = [CHART_SIZE.width / 2, CHART_SIZE.height / 2] as const;
      const stands = others.map(id => screen(edgeNode(root, id)) as [number, number]);
      for (const id of others) inside(edgeNode(root, id));
      // A disc is 15 units in radius.
      const covered: string[] = [];
      stands.forEach(([x, y], a) => stands.forEach(([otherX, otherY], b) => {
        if (a < b && Math.hypot(x - otherX, y - otherY) < 30) covered.push(`${others[a]} / ${others[b]}`);
      }));
      expect(covered).toEqual([]);
      /** The worlds in the order their points turn round the chart's centre, from the first of them. */
      const round = (points: readonly (readonly number[])[]) => {
        const turned = others.map((id, index) => ({ id, turn: Math.atan2(points[index]![1]! - centre[1], points[index]![0]! - centre[0]) }))
          .sort((a, b) => a.turn - b.turn).map(each => each.id);
        return [...turned.slice(turned.indexOf(others[0]!)), ...turned.slice(0, turned.indexOf(others[0]!))];
      };
      expect(round(stands)).toEqual(round(others.map(id => projectPoint(view, SOL_CHART.stops.get(id)!.position))));
    });
    test.each([...SOL_CHART.stops.values()].filter(stop => stop.body && stop.region === stop.id).map(stop => stop.id))("near %s the opening view keeps every place, world and the Warp arrival clear of the edge worlds and their quest badges", region => {
      const { root, stopNode } = open({ ship: worldAt(region) }), view = regionViews(region).outermost;
      const footprints = regionStops(region).map(id => ({ id, at: screen(stopNode(id)), reach: SOL_CHART.stops.get(id)!.body ? 24 : 16 }));
      const arrival = SOL.warpAnchors.get(region);
      if (arrival) footprints.push({ id: "arrival", at: [...projectPoint(view, arrival.spread.center)], reach: arrival.spread.radius / view.metresPerUnit + 16 });
      const touching: string[] = [];
      for (const edge of all(root, node => node.classList.contains("sm-edge") && !node.classList.contains("sm-hidden"))) {
        const disc = screen(edge), badge = screen(all(edge, node => node.classList.contains("sm-stop-objective"))[0]!);
        for (const { id, at, reach } of footprints) {
          if (Math.hypot(at[0]! - disc[0]!, at[1]! - disc[1]!) < reach + 15 || Math.hypot(at[0]! - badge[0]!, at[1]! - badge[1]!) < reach + 7)
            touching.push(`${id} / ${edge.getAttribute("data-region")}`);
        }
      }
      expect(touching).toEqual([]);
    });
    test("clicking one sets that body as the course and the map stays on the ship's region; clicking it again clears the course", () => {
      const { root, find, map, shown, asked } = open();
      const title = find("map-title"), earthTitle = text(title);
      fire(edgeNode(root, "MARS"), "click");
      expect(asked).toEqual([{ kind: "BODY", bodyId: "MARS" }]);
      expect(text(title)).toBe(earthTitle);
      expect(shownStops(root).sort()).toEqual(regionStops("EARTH"));
      map.update({ ...shown, course: { kind: "BODY", bodyId: "MARS" } });
      fire(edgeNode(root, "MARS"), "click");
      expect(asked.at(-1)).toBeNull();
      expect(shownStops(root).sort()).toEqual(regionStops("EARTH"));
    });
    test("a course to a stop or a world in another region is the gold ring on that region's symbol alone; a quest there is its badge", () => {
      const quest = { id: "Q", label: "Beyond the Bow", waypointId: "LUNAR_HIGHPORT", position: place("LUNAR_HIGHPORT") };
      const worlds = ["LUNA", "MARS", "VENUS", "CERES"];
      const marked = (root: FakeNode) => worlds.filter(id =>
        all(edgeNode(root, id), node => node.classList.contains("sm-edge-ring") && node.classList.contains("selected")).length > 0);
      const badged = (root: FakeNode) => worlds.filter(id =>
        all(edgeNode(root, id), node => node.classList.contains("sm-stop-objective") && !node.classList.contains("sm-hidden")).length > 0);
      const { root, map, shown, find } = open({ course: { kind: "WAYPOINT", waypointId: "LUNAR_HIGHPORT" } });
      expect(marked(root)).toEqual(["LUNA"]);
      // The route and exit cue belong to the region the ship is in.
      expect(find("sm-route-line").getAttribute("d")).toBe("");
      expect(find("sm-course-edge").classList.contains("sm-hidden")).toBe(true);
      map.update({ ...shown, course: { kind: "BODY", bodyId: "LUNA" } });
      expect(marked(root)).toEqual(["LUNA"]);
      map.update({ ...shown, course: { kind: "BODY", bodyId: "MARS" } });
      expect(marked(root)).toEqual(["MARS"]);
      map.update({ ...shown, course: { kind: "WAYPOINT", waypointId: "GANTRY_ROCKS" } });
      expect(marked(root)).toEqual([]);
      expect(badged(root)).toEqual([]);
      map.update({ ...shown, course: null, quests: [quest] });
      expect(badged(root)).toEqual(["LUNA"]);
      expect(marked(root)).toEqual([]);
    });
    test("a course in another region leaves the map on the ship's region, its stops and route", () => {
      const { root, find, stopNode } = open({ course: { kind: "WAYPOINT", waypointId: "LUNAR_HIGHPORT" } });
      expect(stopNode("LUNAR_HIGHPORT").classList.contains("sm-hidden")).toBe(true);
      expect(find("sm-ship").classList.contains("sm-hidden")).toBe(false);
      expect(find("sm-route-line").getAttribute("d")).toBe("");
      expect(edgeNode(root, "LUNA").classList.contains("sm-hidden")).toBe(false);
    });
  });
  test("a race is its own stop at its beacon: unknown until its host place is found, a course to the beacon, its quest's mark", () => {
    const beacon = SOL_RACE_GUIDES.get("FARADAY_LOOP")!.beacon, stop = SOL_CHART.stops.get("race:FARADAY_LOOP")!;
    expect(stop).toMatchObject({ target: { kind: "RACE", raceId: "FARADAY_LOOP" }, position: beacon.position, region: "EARTH" });
    expect(open({ discovered: new Set() }).stopNode(stop.id).classList.contains("unknown")).toBe(true);
    const quest = { ...beacon, label: "Fly the Loop" };
    const { root, find, stopNode, asked, map, shown } = open({ discovered: new Set(["FARADAY"]), quests: [quest] });
    const node = stopNode(stop.id);
    expect(node.classList.contains("unknown")).toBe(false);
    expect(all(root, child => child.tagName === "use" && child.parent?.getAttribute("data-stop") === stop.id)
      .map(use => use.getAttribute("href"))).toContain("#sm-glyph-race");
    expect(objectiveNode(root, stop.id).classList.contains("sm-hidden")).toBe(false);
    expect(objectiveNode(root, "FARADAY").classList.contains("sm-hidden")).toBe(true);
    fire(node, "click");
    expect(asked).toEqual([stop.target]);
    expect(resolveNavigationTarget(SOL, stop.target)).toEqual({ waypointId: "FARADAY", markerId: beacon.id, name: "The Faraday Loop", position: beacon.position });
    map.update({ ...shown, course: stop.target });
    expect(rounded(routePoints(find("sm-route-line")).slice(2))).toEqual(rounded(projectPoint(earthView(), beacon.position).slice(0, 2)));
  });
  test("all quest destinations stay marked and removed guides leave no stale map marks", () => {
    const quests = ["GANTRY_ROCKS", "KESTREL_WRECK"].map(id => ({ id, waypointId: id, position: place(id), label: id }));
    const free = { id: "ring", position: add(place("FARADAY"), [400, 0, 200]), label: "Next ring" };
    const { map, shown, root } = open({ quests: [...quests, free, free] });
    for (const id of ["GANTRY_ROCKS", "KESTREL_WRECK"])
      expect(objectiveNode(root, id).classList.contains("sm-hidden")).toBe(false);
    expect(all(root, node => node.classList.contains("sm-quest") && !node.classList.contains("sm-hidden")).map(node => node.getAttribute("data-quest"))).toEqual(["quest:ring"]);
    map.update({ ...shown, quests: [quests[1]!] });
    expect(objectiveNode(root, "GANTRY_ROCKS").classList.contains("sm-hidden")).toBe(true);
    expect(objectiveNode(root, "KESTREL_WRECK").classList.contains("sm-hidden")).toBe(false);
    expect(all(root, node => node.getAttribute("data-quest") === "quest:ring")).toEqual([]);
  });
  test.each([0, 2])("wheel zoom and button %i drag preserve geometry without selecting; Reset view restores projection and greys out there", button => {
    const { map, shown, find, stopNode, asked } = open(), chart = find("sm-chart");
    const original = screen(stopNode("FARADAY"));
    expect(find("map-overview").disabled).toBe(true);
    fire(find("map-zoom-in"), "click");
    expect(find("map-overview").disabled).toBe(false);
    fire(find("map-zoom-in"), "click");
    panToShip(find);
    // Wheeling down zooms out about the pointer: every place's offset from it shrinks by one factor.
    const offsets = () => ["EARTH", "FARADAY"].flatMap(id => { const [x, y] = screen(stopNode(id)); return [x! - 500, y! - 300]; });
    const before = offsets();
    fire(chart, "wheel", { x: 500, y: 300, deltaY: 100 });
    const after = offsets(), factor = after[0]! / before[0]!;
    expect(factor).toBeGreaterThan(0);
    expect(factor).toBeLessThan(1);
    for (const [i, offset] of before.entries()) expect(after[i]!).toBeCloseTo(offset * factor, 8);
    const beforePan = screen(find("sm-ship"));
    fire(stopNode("FARADAY"), "pointerdown", { x: 300, y: 200, button });
    if (button === 2) fire(chart, "contextmenu", { x: 300, y: 200, button });
    fire(chart, "pointermove", { x: 350, y: 240, button });
    fire(chart, "pointerup", { x: 350, y: 240, button });
    fire(stopNode("FARADAY"), button === 0 ? "click" : "auxclick", { x: 350, y: 240, button });
    const panned = screen(find("sm-ship"));
    expect(panned[0]).toBeCloseTo(beforePan[0]! + 50, 8); expect(panned[1]).toBeCloseTo(beforePan[1]! + 40, 8);
    map.update({ ...shown, ship: add(PARKED, [100, 50, 0]) });
    expect(screen(find("sm-ship"))).not.toEqual([500, 300]);
    fire(find("map-overview"), "click");
    expect(screen(stopNode("FARADAY"))).toEqual(original);
    expect(find("map-overview").disabled).toBe(true);
    expect(asked).toEqual([]);
  });
  test("cancelled gestures cannot select; closing releases capture and a fresh click still selects", () => {
    const { map, find, stopNode, asked } = open(), chart = find("sm-chart"), faraday = stopNode("FARADAY");
    fire(chart, "pointerdown");
    fire(chart, "pointercancel");
    fire(faraday, "click");
    expect(asked).toEqual([]);
    fire(chart, "pointerdown");
    fire(chart, "pointermove", { x: 450, y: 330 });
    expect(chart.capturedPointer).toBe(1);
    map.toggle(false);
    expect(chart.capturedPointer).toBeNull();
    map.toggle(true);
    fire(faraday, "pointerdown");
    fire(faraday, "pointerup");
    fire(faraday, "click");
    expect(asked).toEqual([{ kind: "WAYPOINT", waypointId: "FARADAY" }]);
  });
  test.each(["MARS", "VENUS", "CERES"])("arriving in %s isolates its destinations and keeps ship and regional places visible", region => {
    const { map, shown, find, stopNode } = open();
    fire(find("map-overview"), "click");
    const ship = worldAt(region);
    map.update({ ...shown, ship });
    const at = screen(find("sm-ship"));
    expect(at[0]).toBeGreaterThan(0); expect(at[0]).toBeLessThan(CHART_SIZE.width);
    expect(at[1]).toBeGreaterThan(0); expect(at[1]).toBeLessThan(CHART_SIZE.height);
    for (const destination of SOL_CHART.stops.values()) {
      expect(stopNode(destination.id)?.classList.contains("sm-hidden") ?? true).toBe(destination.region !== region);
    }
  });
  test("chart details share the document renderer and closing an old chart cannot erase its replacement", () => {
    const first = open(), second = open();
    fire(first.stopNode("FARADAY"), "pointermove");
    const tooltip = getTooltip(), root = tooltip.root;
    expect(root.parentElement ?? (root as unknown as FakeNode).parent).toBe(document.body);
    expect(all(first.root, node => node.classList.contains("hud-tip"))).toHaveLength(0);
    fire(second.stopNode("ELLIS_YARD"), "pointermove");
    const title = text(second.find("tip-title"));
    first.map.toggle(false);
    first.map.dispose();
    expect(tooltip.root).toBe(root);
    expect(root.hidden).toBe(false);
    expect(text(second.find("tip-title"))).toBe(title);
    second.map.toggle(false);
    expect(root.hidden).toBe(true);
    expect(all(document.body as unknown as FakeNode, node => node.classList.contains("hud-tip"))).toHaveLength(1);
  });
  test("a stop's distance is the helm's, to its extent or to where a world stops the ship, and inside it there is none", () => {
    const { stopNode } = open();
    const tip = (id: string) => {
      fire(stopNode(id), "pointermove");
      return text(getTooltip().root as unknown as FakeNode);
    };
    const faraday = SOL.waypoints.get("FARADAY")!;
    expect(distance(PARKED, faraday.position)).toBeLessThan(faraday.radius);
    expect(tip("FARADAY")).not.toContain("away");
    const yard = SOL.waypoints.get("ELLIS_YARD")!;
    expect(tip("ELLIS_YARD")).toContain(`${distanceText(distance(PARKED, yard.position) - yard.radius, "chart")} away`);
    const earth = SOL.bodies.find(body => body.id === "EARTH")!, hull = { radius: 4, keel: 7 }, stopped = earth.orbitalShell + hull.radius + hull.keel;
    const over = (centre: number) => {
      const { stopNode } = open({ ship: [earth.position[0], earth.position[1] + centre, earth.position[2]], hull });
      fire(stopNode("EARTH"), "pointermove");
      return text(getTooltip().root as unknown as FakeNode);
    };
    expect(over(stopped + 640)).toContain(`${distanceText(640, "chart")} away`);
    expect(over(stopped)).not.toContain("away");
  });
  test.each(["FARADAY", "ELLIS_GREENHOUSE"])("every part of chart location %s selects its area at the exact physical anchor", id => {
    const { root, stopNode, find, asked } = open();
    const owner = SOL.waypoints.get(id)!;
    const camera = earthView();
    const ship = projectPoint(camera, PARKED).slice(0, 2);
    const label = all(root, node => node.classList.contains("sm-label") && node.getAttribute("data-stop") === owner.id)[0]!;
    const targets = [
      stopNode(owner.id),
      ...all(stopNode(owner.id), node => node.classList.contains("sm-stop-hit") || node.classList.contains("sm-stop-badge") || node.tagName === "use"),
      ...all(label, node => node.tagName === "rect" || node.tagName === "use"),
    ];
    for (const target of targets) {
      fire(target, "click");
      expect(asked[asked.length - 1]).toEqual({ kind: "WAYPOINT", waypointId: owner.id });
      const destination = resolveNavigationTarget(SOL, asked[asked.length - 1]!)!;
      expect(destination).toEqual({ waypointId: owner.id, markerId: owner.id, name: owner.name, position: owner.position });
      expect(rounded(routePoints(find("sm-route-line")))).toEqual(rounded([...ship, ...projectPoint(camera, owner.position).slice(0, 2)]));
      fire(target, "click");
      expect(asked[asked.length - 1]).toBeNull();
      expect(find("sm-route-line").getAttribute("d")).toBe("");
    }
  });
  test("offscreen course cues clip at the chart edge without moving the real destination", () => {
    const { map, shown, find } = open();
    while (!find("map-zoom-in").disabled) fire(find("map-zoom-in"), "click");
    panToShip(find);
    map.update({ ...shown, course: { kind: "WAYPOINT", waypointId: "GANTRY_SPOIL_STACKS" } });
    const at = projectPoint(chartProjection(PARKED, earthView().metresPerUnit / 8), place("GANTRY_SPOIL_STACKS"));
    const route = routePoints(find("sm-route-line"));
    expect(route).toHaveLength(4);
    route.forEach((value, axis) => expect(value).toBeCloseTo([500, 300, at[0], at[1]][axis]!, 8));
    expect(find("sm-course-edge").classList.contains("sm-hidden")).toBe(false);
    const [x, y] = values(find("sm-course-edge").getAttribute("transform"));
    expect(x).toBeGreaterThanOrEqual(16);
    expect(x).toBeLessThanOrEqual(CHART_SIZE.width - 16);
    expect(y).toBeGreaterThanOrEqual(16);
    expect(y).toBeLessThanOrEqual(CHART_SIZE.height - 16);
  });
  // A course's or quest's dot is the largest a dot draws (5.5 radius and half its 1.5 outline, at overview zoom where dots
  // are largest beside the chart), and any place may become one.
  const TARGET_DOT = 6.25;
  test.each(SOL.bodies.map(body => body.id))("no %s destination's symbol or activities cover another's symbol, activities or targeted anchor dot", region => {
    const { root, stopNode } = open({ ship: worldAt(region) });
    type Box = { x0: number; y0: number; x1: number; y1: number };
    const box = (node: FakeNode, x: number, y: number, w: number, h: number): Box => {
      const [x0, y0] = screen(node, [x, y]), [x1, y1] = screen(node, [x + w, y + h]);
      return { x0: x0!, y0: y0!, x1: x1!, y1: y1! };
    };
    const shown = [...SOL_CHART.stops.values()].filter(destination => destination.region === region).map(destination => {
      const group = stopNode(destination.id), crowded = group.classList.contains("crowded");
      const label = all(root, node => node.classList.contains("sm-label") && node.getAttribute("data-stop") === destination.id)[0]!;
      const boxes: Box[] = all(label, node => node.classList.contains("sm-activity")).map(node => box(node, -7, -7, 14, 14));
      const disc = all(root, node => node.classList.contains("sm-disc") && node.getAttribute("data-stop") === destination.id)[0];
      if (disc) {
        const r = Number(disc.getAttribute("r")), cx = Number(disc.getAttribute("cx")), cy = Number(disc.getAttribute("cy"));
        boxes.push(box(disc, cx - r, cy - r, 2 * r, 2 * r));
      } else {
        const symbol = (crowded ? label : group).children.find(child => typeof child !== "string" && child.tagName === "use") as FakeNode;
        boxes.push(box(symbol, Number(symbol.getAttribute("x")), Number(symbol.getAttribute("y")), Number(symbol.getAttribute("width")), Number(symbol.getAttribute("height"))));
      }
      return { id: destination.id, boxes, anchor: crowded ? screen(group) : null };
    });
    const covered: string[] = [];
    for (const a of shown) for (const b of shown) {
      if (a === b) continue;
      if (a.id < b.id && a.boxes.some(one => b.boxes.some(other => one.x0 < other.x1 && other.x0 < one.x1 && one.y0 < other.y1 && other.y0 < one.y1)))
        covered.push(`${a.id} / ${b.id}`);
      const [x, y] = b.anchor ?? [];
      if (b.anchor && a.boxes.some(one => Math.hypot(x! - Math.min(Math.max(x!, one.x0), one.x1), y! - Math.min(Math.max(y!, one.y0), one.y1)) < TARGET_DOT))
        covered.push(`${a.id} over ${b.id}'s anchor`);
    }
    expect(covered).toEqual([]);
  });
  /** Each shown destination's anchor and the centre and radius of its drawn symbol (a world's disc, else its 32-unit glyph's art). */
  function drawnSymbols(region: string) {
    const { root, stopNode } = open({ ship: worldAt(region) });
    const symbols = [...SOL_CHART.stops.values()].filter(stop => stop.region === region).map(stop => {
      const group = stopNode(stop.id), crowded = group.classList.contains("crowded"), anchor = screen(group) as [number, number];
      const disc = all(root, node => node.classList.contains("sm-disc") && node.getAttribute("data-stop") === stop.id)[0];
      if (disc) return { id: stop.id, crowded, anchor, at: screen(disc, [Number(disc.getAttribute("cx")), Number(disc.getAttribute("cy"))]) as [number, number], r: Number(disc.getAttribute("r")) };
      const label = all(root, node => node.classList.contains("sm-label") && node.getAttribute("data-stop") === stop.id)[0]!;
      const glyph = (crowded ? label : group).children.find(child => typeof child !== "string" && child.tagName === "use") as FakeNode;
      const x = Number(glyph.getAttribute("x")), size = Number(glyph.getAttribute("width"));
      return { id: stop.id, crowded, anchor, at: screen(glyph, [x + size / 2, x + size / 2]) as [number, number], r: size / 2 - 1 };
    });
    return { root, symbols };
  }
  test.each(["EARTH", "LUNA", "MARS"])("no %s leader runs over another destination's anchor dot or through its symbol", region => {
    const { root, symbols } = drawnSymbols(region);
    const crossed: string[] = [];
    for (const stop of symbols.filter(symbol => symbol.crowded)) {
      const leader = all(root, node => node.classList.contains("sm-leader") && node.getAttribute("data-stop") === stop.id)[0]!;
      // Every displaced symbol is tied to its dot, however close it stands.
      expect(leader.getAttribute("visibility"), stop.id).toBe("visible");
      const [ax, ay, x1, y1] = routePoints(leader) as [number, number, number, number];
      // The leader starts under its own dot; only what shows past that dot's edge (radius and outline) can cross another.
      const run = Math.hypot(x1 - ax, y1 - ay), x0 = ax + (x1 - ax) / run * 3.75, y0 = ay + (y1 - ay) / run * 3.75;
      const dx = x1 - x0, dy = y1 - y0, length2 = dx * dx + dy * dy;
      const near = ([x, y]: [number, number]) => {
        const t = Math.min(Math.max(((x - x0) * dx + (y - y0) * dy) / length2, 0), 1);
        return Math.hypot(x0 + t * dx - x, y0 + t * dy - y);
      };
      for (const other of symbols) {
        if (other.id === stop.id) continue;
        // The dot's radius and outline plus the leader's half-width. A targeted dot covers its closest neighbours' own dots,
        // so their leaders can't all clear it.
        if (other.crowded && near(other.anchor) < 4.5) crossed.push(`${stop.id} over ${other.id}'s dot`);
        if (near(other.at) < other.r) crossed.push(`${stop.id} through ${other.id}`);
      }
    }
    expect(crossed).toEqual([]);
  });
  test("each transporter place's symbol is the nearest symbol to its true position", () => {
    const hubs = [...SOL.waypoints.values()].filter(waypoint => waypoint.activities.some(activity => activity.kind === "TRANSPORTER"));
    expect(hubs.length).toBeGreaterThan(0);
    for (const hub of hubs) {
      const { symbols } = drawnSymbols(SOL_CHART.stops.get(hub.id)!.region), symbol = symbols.find(each => each.id === hub.id)!;
      const from = (other: typeof symbol) => Math.hypot(other.at[0] - symbol.anchor[0], other.at[1] - symbol.anchor[1]);
      expect(symbols.filter(other => other !== symbol && from(other) <= from(symbol)).map(other => other.id), hub.id).toEqual([]);
    }
  });
  test.each(SOL.bodies.map(body => body.id))("a captain arriving at %s by Warp is on its chart's widest view", region => {
    const [x, y] = projectPoint(regionViews(region).outermost, SOL.warpAnchors.get(region)!.spread.center);
    expect(x).toBeGreaterThan(0);
    expect(x).toBeLessThan(CHART_SIZE.width);
    expect(y).toBeGreaterThan(0);
    expect(y).toBeLessThan(CHART_SIZE.height);
  });
});
