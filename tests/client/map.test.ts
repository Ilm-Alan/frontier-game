// Run on a minimal stand-in DOM (the suite has no DOM library): only what createMap touches.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CONTENT } from "../../src/shared/content";
import { WORLD_ID, zoneGeometry } from "../../src/shared/world";
import { zonePlaces } from "../../src/shared/discovery";
import { objectiveMarkers, type ObjectiveMarker } from "../../src/client/hud/objectives";
import { areaTip, createMap, markerTip, type ZoneMap } from "../../src/client/ui/map";
import type { MapPing, Vec3 } from "../../src/shared/protocol";
import { createMapPings } from "../../src/client/ui/map-pings";
import { createMarkers } from "../../src/client/view/markers";
import { chartGround } from "../../src/client/ui/map-ground";
import { SOLID } from "../../src/shared/terrain";

class FakeNode {
  readonly children: FakeNode[] = [];
  /** As Chromium gives it: its rects are screen px (hud/dom.ts screenRect). */
  readonly currentCSSZoom = 1;
  parent: FakeNode | null = null;
  readonly attributes = new Map<string, string>();
  readonly style = { display: "", setProperty() {} };
  textContent = "";
  hidden = false;
  /** The drawing's size in CSS px: none until its panel opens. */
  clientWidth = 0;
  clientHeight = 0;
  disabled = false;
  readonly dataset: Record<string, string> = {};
  readonly listeners = new Map<string, ((event: never) => void)[]>();
  screen = { left: 0, top: 0, width: 206, height: 206 };
  constructor(readonly tagName: string) {}
  setAttribute(name: string, value: string) { this.attributes.set(name, String(value)); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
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
  append(...nodes: FakeNode[]) {
    for (const node of nodes) {
      node.parent?.children.splice(node.parent.children.indexOf(node), 1);
      node.parent = this;
      this.children.push(node);
    }
  }
  prepend(...nodes: FakeNode[]) {
    this.append(...nodes);
    this.children.unshift(...this.children.splice(this.children.length - nodes.length));
  }
  replaceChildren(...nodes: FakeNode[]) {
    for (const child of this.children) child.parent = null;
    this.children.length = 0;
    this.append(...nodes);
  }
  addEventListener(type: string, listener: (event: never) => void) {
    this.listeners.set(type, [...this.listeners.get(type) ?? [], listener]);
  }
  emit(type: string, event: Record<string, unknown>) {
    for (const listener of this.listeners.get(type) ?? []) listener({ preventDefault() {}, stopPropagation() {}, ...event } as never);
  }
  getBoundingClientRect() { return this.screen; }
  setPointerCapture() {}
  remove() {
    this.parent?.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  querySelector(selector: string): FakeNode | null {
    return all(this, (node) => node !== this && node.classList.contains(selector.slice(1)))[0] ?? null;
  }
}
const all = (root: FakeNode, match: (node: FakeNode) => boolean): FakeNode[] =>
  [...(match(root) ? [root] : []), ...root.children.flatMap((child) => all(child, match))];

const saved: Record<string, unknown> = { document: globalThis.document, ResizeObserver: globalThis.ResizeObserver };
beforeAll(() => {
  Object.assign(globalThis, {
    document: { createElementNS: (_ns: string, name: string) => new FakeNode(name), createElement: (name: string) => new FakeNode(name) },
    // A panel opening is its drawing getting a size, which the game fits at once.
    ResizeObserver: class { observe() {} },
  });
});
afterAll(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete (globalThis as Record<string, unknown>)[key];
    else Object.assign(globalThis, { [key]: value });
  }
});

/** Every place of Faraday: a captain who has walked it all. */
const EVERYWHERE = zonePlaces(WORLD_ID).map((place) => place.key);
/** The game's map in its panel, shut, with `found` found. */
function mount(found: readonly string[] = EVERYWHERE, ping?: (position: Vec3) => void) {
  const fullSvg = new FakeNode("svg"), panel = new FakeNode("div");
  panel.hidden = true;
  const zoomIn = new FakeNode("button"), zoomOut = new FakeNode("button"), overview = new FakeNode("button");
  zoomIn.className = "map-zoom-in";
  zoomOut.className = "map-zoom-out";
  overview.className = "map-overview";
  panel.append(fullSvg, zoomIn, zoomOut, overview);
  const maps: ZoneMap = createMap(fullSvg as unknown as SVGSVGElement, panel as unknown as HTMLElement, ping);
  maps.discoveries(found);
  const outlines = all(fullSvg, (node) => node.classList.contains("map-room-outline"));
  const areas = [...new Set(zonePlaces(WORLD_ID).map(place => place.key))];
  const outlined = (areaId: string, as: string) => outlines[areas.indexOf(areaId)]!.classList.contains(as);
  const arrow = all(fullSvg, (node) => node.classList.contains("map-you"))[0]!;
  const has = (node: FakeNode, symbol: string) => node.children.some((child) => child.classList.contains(symbol));
  /** The quest symbols the full map draws besides the player, transporter pads and exits, each holding its tooltip. */
  const symbols = () => all(fullSvg, (node) => node.tagName === "g" && node !== arrow && node.getAttribute("data-tip") !== null &&
    !has(node, "map-transporter") && !has(node, "map-exit"));
  const transporters = () => all(fullSvg, (node) => node.tagName === "g" && has(node, "map-transporter"));
  /** The arrows out through doorways towards places not found yet. */
  const exits = () => all(fullSvg, (node) => node.tagName === "g" && has(node, "map-exit"));
  /** The rooms and links drawn: one group of shapes each, in the drawing over the hull (besides their areas' outlines). */
  const drawn = () => all(fullSvg, (node) => node.classList.contains("map-places"))[0]!.children
    .filter((node) => node.tagName === "g" && !node.classList.contains("map-room-outline")).length;
  return { maps, fullSvg, panel, zoomIn, zoomOut, overview, outlined, arrow, symbols, transporters, exits, drawn };
}
/** Standing in the middle of `roomId`'s floor. */
function middleOf(roomId: string): [number, number, number] {
  const floor = zoneGeometry(WORLD_ID).layouts.find(room => room.id === roomId)!.floor;
  return [(floor.minX + floor.maxX) / 2, floor.y, (floor.minZ + floor.maxZ) / 2];
}
/** A captain just down at Faraday from the yard: the station's work all ahead of them. */
const nothingToDo = { id: "quest-fixture", quests: [], completedQuestIds: ["PAPERWORK", "YOUR_SHIP", "REPORT_TO_ROSA"] };
const onStrays = { id: "quest-fixture", quests: [{ questId: "STRAYS", objectives: [], ready: false }], completedQuestIds: ["PAPERWORK", "YOUR_SHIP", "REPORT_TO_ROSA"] };

describe("the zone map follows the player", () => {
  test("walking from Arrivals to the Recovery Deck moves the map's arrow, with no outline round the room they're in, while the map is shut", () => {
    const { maps, outlined, arrow } = mount();
    const arrivals = middleOf("ARRIVALS"), recovery = middleOf("RECOVERY_DECK");
    maps.update(arrivals, 0, []);
    expect(arrow.getAttribute("transform")).toBe(`translate(${arrivals[0]} ${arrivals[2]}) rotate(180)`);
    expect(outlined("ARRIVALS", "map-room-current")).toBe(false);

    maps.update(recovery, Math.PI / 2, []);
    expect(arrow.getAttribute("transform")).toBe(`translate(${recovery[0]} ${recovery[2]}) rotate(${180 - Math.PI / 2 * 180 / Math.PI})`);
    expect(outlined("RECOVERY_DECK", "map-room-current")).toBe(false);
  });

  test("opened, the full map keeps following: every tick moves the arrow", () => {
    const { maps, fullSvg, panel, arrow } = mount();
    maps.update(middleOf("ARRIVALS"), 0, []);
    panel.hidden = false;
    Object.assign(fullSvg, { clientWidth: 800, clientHeight: 560 });
    maps.fit();
    expect(fullSvg.getAttribute("viewBox")).not.toBeNull();
    for (const z of [-4, -8, -12]) {
      maps.update([1, 0, z], 0.5, []);
      expect(arrow.getAttribute("transform")).toBe(`translate(1 ${z}) rotate(${180 - 0.5 * 180 / Math.PI})`);
    }
  });

  test("new quest markers replace the old ones, each saying what it is, and the tracked one's room is outlined", () => {
    const { maps, outlined, symbols } = mount();
    const fresh = objectiveMarkers(nothingToDo, "FARADAY_STATION"), strays = objectiveMarkers(onStrays, "FARADAY_STATION");
    expect(fresh.length).toBeGreaterThan(0);
    expect(fresh.some((marker) => marker.tracked)).toBe(false);
    expect(strays.some((marker) => marker.kind === "OBJECTIVE" && marker.tracked)).toBe(true);
    const here = middleOf("ARRIVALS");

    maps.update(here, 0, fresh);
    expect(symbols().map((node) => node.getAttribute("data-tip"))).toEqual(fresh.map((marker) => markerTip(marker).title));
    // A fresh arrival's offers are only their givers' "!": nothing is tracked, so no room is outlined.
    expect(outlined("ARRIVALS", "map-room-tracked")).toBe(false);

    maps.update(here, 0, strays);
    expect(symbols().map((node) => [node.getAttribute("data-tip"), node.getAttribute("data-tip-line")]))
      .toEqual(strays.map((marker) => [markerTip(marker).title, markerTip(marker).line ?? null]));
  });
});

describe("full-map viewport navigation", () => {
  test("map keys neither change the viewport nor claim game input", () => {
    const { maps, fullSvg, zoomIn } = mount();
    Object.assign(fullSvg, { clientWidth: 800, clientHeight: 560, screen: { left: 40, top: 20, width: 1200, height: 840 } });
    maps.fit();
    for (let i = 0; i < 3; i++) zoomIn.emit("click", {});
    const zoomed = fullSvg.getAttribute("viewBox");
    for (const key of ["Tab", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "=", "-", "Home", "Enter", " ", "w", "q"]) {
      let prevented = false, stopped = false;
      fullSvg.emit("keydown", { key, preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } });
      expect(fullSvg.getAttribute("viewBox")).toBe(zoomed);
      expect([prevented, stopped]).toEqual([false, false]);
    }
  });
  test("zoom buttons, wheel, drag and overview retain pointer navigation", () => {
    const { maps, fullSvg, zoomIn, zoomOut, overview } = mount();
    Object.assign(fullSvg, { clientWidth: 800, clientHeight: 560, screen: { left: 40, top: 20, width: 1200, height: 840 } });
    maps.fit();
    const view = () => fullSvg.getAttribute("viewBox")!.split(" ").map(Number);
    const initial = view();
    zoomIn.emit("click", {});
    expect(view()[2]!).toBeLessThan(initial[2]!);
    zoomOut.emit("click", {});
    expect(view()).toEqual(initial);
    for (let i = 0; i < 3; i++) zoomIn.emit("click", {});
    let prevented = false;
    fullSvg.emit("wheel", { deltaY: -120, clientX: 640, clientY: 440, preventDefault() { prevented = true; } });
    const zoomed = view();
    expect(prevented).toBe(true);
    expect(zoomed[2]!).toBeLessThan(initial[2]!);
    fullSvg.emit("pointerdown", { button: 0, pointerId: 1, clientX: 640, clientY: 440 });
    fullSvg.emit("pointermove", { pointerId: 1, clientX: 640, clientY: 380 });
    fullSvg.emit("pointerup", { pointerId: 1 });
    expect(view()[1]!).toBeGreaterThan(zoomed[1]!);
    expect(view()[2]).toBe(zoomed[2]);
    overview.emit("click", {});
    expect(view()).toEqual(initial);
  });
});

describe("every place and symbol on the full map says what it is", () => {
  test("quest markers identify their quest; a person with work is identified by name", () => {
    for (const marker of [...objectiveMarkers(nothingToDo, "FARADAY_STATION"), ...objectiveMarkers(onStrays, "FARADAY_STATION")]) {
      const tip = markerTip(marker);
      if (marker.kind === "OBJECTIVE") expect(tip.line).toBe(CONTENT.quests.STRAYS!.name);
      if (marker.kind === "CONTACT") expect(tip).toEqual({ title: CONTENT.npcs[marker.targetIds[0]!]!.name });
    }
  });

  test("Faraday's main pad is drawn at its world position without needing a visit", () => {
    const { maps, transporters } = mount();
    const zone = CONTENT.zones.FARADAY_STATION!, [main] = zone.pads;
    maps.pads([]);
    expect(transporters().map(node => node.getAttribute("transform")))
      .toEqual([`translate(${main!.position[0]} ${main!.position[2]})`]);
  });
});

// Discovery: over the whole station's dark hull, the map draws only the places this captain has walked into, each
// room with the connectors it holds; work in a place not yet found shows at the nearest drawn doorway that leads there.
describe("the map draws only what this captain has found", () => {
  const places = zonePlaces(WORLD_ID);
  const middle = (id: string): [number, number, number] => {
    const floor = places.find((place) => place.id === id)!.floor;
    return [(floor.minX + floor.maxX) / 2, 0, (floor.minZ + floor.maxZ) / 2];
  };
  const outlines = (svg: FakeNode) => all(svg, (node) => node.classList.contains("map-room-outline")).length;
  const at = (node: FakeNode) => node.getAttribute("transform")!.match(/translate\((\S+) (\S+)\)/)!.slice(1).map(Number);

  test("a captain who has found only Arrivals sees Arrivals alone, with its terrace: no other place, outline or pad", () => {
    const { fullSvg, drawn, transporters } = mount(["ARRIVALS"]);
    expect(drawn()).toBe(2);
    expect(outlines(fullSvg)).toBe(1);
    expect(transporters()).toHaveLength(1);
    const nothing = mount([]);
    expect([nothing.drawn(), outlines(nothing.fullSvg), nothing.transporters().length]).toEqual([0, 0, 0]);
    // The hull lies under the map whatever is found: one plate per place, so unexplored decks read as dark station.
    expect(all(nothing.fullSvg, (node) => node.classList.contains("map-hull-plate"))).toHaveLength(places.length);
  });

  test("each find draws its place, the connectors it holds with it; a connector's own old key draws nothing", () => {
    const { maps, drawn } = mount(["ARRIVALS"]);
    maps.discoveries(["ARRIVALS", "GARDEN_TERRACE"]);
    expect(drawn()).toBe(3);
    maps.discoveries(["ARRIVALS", "arrival-court"]);
    expect(drawn()).toBe(2);
    maps.discoveries(["FABRICATION_COURT"]);
    expect(drawn()).toBe(2);
    maps.discoveries(["FABRICATION_COURT", "SHEARS_ALCOVE"]);
    expect(drawn()).toBe(3);
    maps.discoveries(EVERYWHERE);
    expect(drawn()).toBe(places.length);
  });

  test("an arrow points out through each drawn doorway towards a place not found, until it is found", () => {
    const { maps, exits } = mount(["ARRIVALS"]);
    // Arrivals alone is found, with its terrace: every doorway out of them leads somewhere not found yet.
    const out = places.filter((place) => place.key === "ARRIVALS").flatMap((place) => place.doors)
      .filter((door) => places.find((place) => place.id === door.to)!.key !== "ARRIVALS");
    expect(out.length).toBeGreaterThan(0);
    expect(exits()).toHaveLength(out.length);
    // Each stands in its doorway, turned so the arrowhead's north points out of the place, and says nothing under the pointer.
    expect(exits().map((node) => [node.getAttribute("transform"), node.getAttribute("data-tip")]))
      .toEqual(out.map((door) => [`translate(${door.at[0]} ${door.at[1]}) rotate(${Math.atan2(-door.inward[0], door.inward[1]) * 180 / Math.PI})`, null]));
    // North out of Arrivals into the Transfer Passage: no turn.
    const north = out.find((door) => door.to === "TRANSFER_PASSAGE")!;
    expect(Math.atan2(-north.inward[0], north.inward[1])).toBeCloseTo(0);
    maps.discoveries(EVERYWHERE);
    expect(exits()).toHaveLength(0);
  });

  test("work in a place not found shows on the nearest drawn doorway towards it, where its arrow out stands; an offer there is left to find", () => {
    const work: ObjectiveMarker = { id: "STRAYS:STRAYS", label: "Clear the strays", position: middle("RECOVERY_DECK"), kind: "OBJECTIVE", targetIds: [], tracked: true };
    const offer: ObjectiveMarker = { id: "IKO_BRANDT", label: "Iko Brandt", position: middle("CARGO_SPINE"), kind: "CONTACT", contactState: "OFFER", targetIds: ["IKO_BRANDT"], tracked: false };
    const { maps, symbols, exits } = mount(["ARRIVALS"]);
    const here = middle("ARRIVALS"), markers = [work, offer];
    /** The arrow out through the doorway from `from` to `to`, at its doorway's middle. */
    const arrowAt = (from: string, to: string) => {
      const door = places.find((place) => place.id === from)!.doors.find((each) => each.to === to)!;
      return exits().map(at).find(([x, z]) => x === door.at[0] && z === door.at[1])!;
    };
    maps.update(here, 0, markers);
    let shown = symbols();
    expect(shown.map((node) => [node.getAttribute("data-tip"), node.getAttribute("data-tip-line")])).toEqual([[markerTip(work).title, markerTip(work).line!]]);
    // Arrivals' door north to the Transfer Passage, the way to the Recovery Deck: in the wall at Arrivals' north edge (z −12).
    expect(at(shown[0]!)).toEqual(arrowAt("ARRIVALS", "TRANSFER_PASSAGE"));
    expect(at(shown[0]!)[1]).toBeLessThanOrEqual(-12);
    expect(at(shown[0]!)[1]).toBeGreaterThan(-13);

    maps.discoveries(["ARRIVALS", "TRANSFER_PASSAGE"]);
    maps.update(here, 0, markers);
    shown = symbols();
    // Now the Transfer Passage's door on to the Recovery Deck.
    expect(at(shown[0]!)).toEqual(arrowAt("TRANSFER_PASSAGE", "RECOVERY_DECK"));

    maps.discoveries(EVERYWHERE);
    maps.update(here, 0, markers);
    expect(symbols().map((node) => [node.getAttribute("data-tip"), at(node)])).toEqual([
      [markerTip(work).title, [work.position[0], work.position[2]]], [markerTip(offer).title, [offer.position[0], offer.position[2]]]]);
  });

  test("with nothing drawn, no doorway leads anywhere: the map shows no marker", () => {
    const { maps, symbols } = mount([]);
    maps.update(middle("ARRIVALS"), 0, objectiveMarkers(onStrays, "FARADAY_STATION"));
    expect(symbols()).toHaveLength(0);
  });
});

const pingAt = (fromId = "self", position: Vec3 = middleOf("ARRIVALS")): MapPing => ({
  id: `ping-${fromId}`, fromId, fromName: fromId === "self" ? "Ada" : "Cora", zoneId: WORLD_ID,
  position, durationMs: 5000, expiresAt: 123456,
});

describe("map pings", () => {
  test("remembered maps retain discovery but hide live marks and refuse remote pings", () => {
    const sent: Vec3[] = [], { maps, fullSvg, arrow, drawn } = mount(["ARRIVALS"], position => sent.push(position));
    maps.update(middleOf("ARRIVALS"), 0, []);
    maps.pings([pingAt()]);
    maps.present(false);
    expect(arrow.style.display).toBe("none");
    expect(drawn()).toBe(2);
    expect(all(fullSvg, node => node.classList.contains("map-ping"))).toHaveLength(0);
    maps.pings([pingAt("party")]);
    expect(all(fullSvg, node => node.classList.contains("map-ping"))).toHaveLength(0);
    Object.assign(fullSvg, { clientWidth: 800, clientHeight: 560, screen: { left: 40, top: 20, width: 1200, height: 840 } });
    maps.fit();
    fullSvg.emit("click", { button: 0, clientX: 640, clientY: 440 });
    expect(sent).toEqual([]);
    maps.present(true);
    expect(arrow.style.display).toBe("");
    fullSvg.emit("click", { button: 0, clientX: 640, clientY: 440 });
    expect(sent).toHaveLength(1);
  });
  test.each([0, 2])("full-map button %i resolves its viewBox while a pan never pings", button => {
    const sent: Vec3[] = [], { maps, fullSvg } = mount(EVERYWHERE, position => sent.push(position));
    maps.update(middleOf("ARRIVALS"), 0, []);
    Object.assign(fullSvg, { clientWidth: 800, clientHeight: 560, screen: { left: 40, top: 20, width: 1200, height: 840 } });
    maps.fit();
    const [x, z, width, height] = fullSvg.getAttribute("viewBox")!.split(" ").map(Number);
    const here = middleOf("RECOVERY_DECK");
    const click = { button, clientX: 40 + (here[0] - x!) / width! * 1200, clientY: 20 + (here[2] - z!) / height! * 840 };
    const event = button === 0 ? "click" : "auxclick";
    fullSvg.emit(event, click);
    expect(sent[0]![0]).toBeCloseTo(here[0]);
    expect(sent[0]![1]).toBe(here[1]);
    expect(sent[0]![2]).toBeCloseTo(here[2]);
    fullSvg.emit("pointerdown", { ...click, pointerId: 1 });
    if (button === 2) fullSvg.emit("contextmenu", click);
    fullSvg.emit("pointermove", { ...click, pointerId: 1, clientX: click.clientX + 30 });
    fullSvg.emit("pointerup", { ...click, pointerId: 1 });
    fullSvg.emit(event, click);
    expect(sent).toHaveLength(1);
  });

  test("a full-map click off every floor pings the background, level with the player", () => {
    const sent: Vec3[] = [], { maps, fullSvg } = mount(EVERYWHERE, position => sent.push(position));
    const here = middleOf("ARRIVALS");
    maps.update(here, 0, []);
    Object.assign(fullSvg, { clientWidth: 800, clientHeight: 560, screen: { left: 40, top: 20, width: 1200, height: 840 } });
    maps.fit();
    const [x, z] = fullSvg.getAttribute("viewBox")!.split(" ").map(Number);
    fullSvg.emit("click", { button: 0, clientX: 40, clientY: 20 });
    expect(sent).toHaveLength(1);
    const [px, py, pz] = sent[0]!;
    expect(zoneGeometry(WORLD_ID).layouts.some(({ floor }) => px >= floor.minX && px <= floor.maxX && pz >= floor.minZ && pz <= floor.maxZ)).toBe(false);
    expect(px).toBeCloseTo(x!);
    expect(pz).toBeCloseTo(z!);
    expect(py).toBe(here[1]);
  });

  test("own and party echoes appear on the map, disappear together, and cannot leak into another zone", () => {
    const { maps, fullSvg } = mount();
    const pings = [pingAt(), pingAt("party", middleOf("RECOVERY_DECK"))];
    maps.pings(pings);
    expect(all(fullSvg, node => node.classList.contains("map-ping"))).toHaveLength(2);
    expect(all(fullSvg, node => node.getAttribute("data-tip") === "Cora's ping")).toHaveLength(1);
    maps.pings([]);
    expect(all(fullSvg, node => node.classList.contains("map-ping"))).toHaveLength(0);
    maps.setZone(Object.keys(CONTENT.zones).find(id => id !== WORLD_ID)!);
    maps.pings(pings);
    expect(all(fullSvg, node => node.classList.contains("map-ping"))).toHaveLength(0);
  });

  test("ping lifetime is five seconds from receipt, replaces the sender's previous mark, and resets on leaving", () => {
    const pings = createMapPings();
    pings.receive(pingAt(), 100);
    const first = pings.read(100);
    expect(pings.read(5099)).toBe(first);
    pings.receive(pingAt("party"), 200);
    pings.receive({ ...pingAt(), id: "replacement" }, 300);
    expect(pings.read(300).map(ping => ping.id)).toEqual(["ping-party", "replacement"]);
    expect(pings.read(5200).map(ping => ping.id)).toEqual(["replacement"]);
    expect(pings.read(5300)).toEqual([]);
    pings.receive(pingAt(), 6000);
    pings.clear();
    expect(pings.read(6000)).toEqual([]);
  });

  test("every quest state is the same mark and colour role on the ground map as on the world's markers", () => {
    const states = [
      { state: "OBJECTIVE", mark: "objective", role: "quest" }, { state: "OFFER", mark: "offer", role: "quest" },
      { state: "INCOMPLETE", mark: "report", role: "dim" }, { state: "READY", mark: "report", role: "quest" },
    ] as const;
    const at = middleOf("ARRIVALS");
    const marker = (state: string): ObjectiveMarker => state === "OBJECTIVE"
      ? { id: "work", label: "Work", position: at, kind: "OBJECTIVE", targetIds: [], tracked: true }
      : { id: `giver-${state}`, label: state, position: at, kind: "CONTACT", contactState: state as "OFFER", targetIds: [`giver-${state}`], tracked: true };
    const drawnAs = (node: FakeNode) => ({ mark: /emblem-(\w+)/.exec(node.children[0]!.getAttribute("class")!)![1], role: node.getAttribute("data-role") });
    for (const { state, mark, role } of states) {
      const { maps, fullSvg } = mount();
      maps.update(at, 0, [marker(state)]);
      const shown = all(fullSvg, node => node.getAttribute("data-role") !== null && node.classList.contains("map-mark") && !node.classList.contains("map-player") && !node.classList.contains("map-transporter"));
      expect(shown.map(drawnAs), `ground map ${state}`).toEqual([{ mark, role }]);
    }
    // The world draws only the work and a giver ready to hand in; its markers and nameplates read the same table.
    for (const { state, mark, role } of states.filter(each => each.state === "OBJECTIVE" || each.state === "READY")) {
      const layer = new FakeNode("div"), markers = createMarkers(layer as unknown as HTMLElement);
      markers.set([marker(state)]);
      const world = all(layer, node => node.classList.contains("world-marker-area"));
      expect(world.map(node => ({ mark: /emblem-(\w+)/.exec(node.children[0]!.getAttribute("class")!)![1], role: node.dataset.role })), `world ${state}`).toEqual([{ mark, role }]);
    }
  });

  test("world ping marks survive objective refreshes without becoming tracked quest guides and clear at expiry", () => {
    const layer = new FakeNode("div"), markers = createMarkers(layer as unknown as HTMLElement);
    const pings = [pingAt()];
    markers.pings(pings);
    markers.set([]);
    const ping = all(layer, node => node.classList.contains("world-marker-ping"))[0]!;
    markers.pings(pings);
    expect(all(layer, node => node.classList.contains("world-marker-ping"))).toEqual([ping]);
    markers.pings([]);
    expect(all(layer, node => node.classList.contains("world-marker-ping"))).toHaveLength(0);
  });
});

describe("open ground is charted as the plan charts decks", () => {
  // A bowl: a level floor 60 m round with a boulder on it, a cliff rising 40 m over the next 10 m, a gentle rim beyond;
  // the sun low in the west.
  const cell = 2, size = 101, x0 = -100;
  const heights = new Float32Array(size * size);
  for (let row = 0; row < size; row++) for (let column = 0; column < size; column++) {
    const x = x0 + column * cell, z = x0 + row * cell, r = Math.hypot(x, z), boulder = Math.hypot(x + 35, z - 30);
    heights[row * size + column] = r < 60 ? (boulder < 3 ? 6 : boulder < 5 ? 6 - (boulder - 3) * 3 : 0) : r < 70 ? (r - 60) * 4 : 40 + (r - 70) * 0.1;
  }
  const chart = chartGround({ x0, z0: x0, cell, width: size, depth: size, heights }, [-0.8, 0.6, 0]);
  const loops = (data: string) => data.split("M").length - 1;
  const points = (data: string) => {
    const numbers = data.replace(/[MZ]/g, " ").trim().split(/\s+/).map(Number);
    return numbers.filter((_, k) => k % 2 === 0).map((x, k) => [x, numbers[2 * k + 1]!] as const);
  };
  const xs = (data: string) => points(data).map(([x]) => x);

  test("the cliff is one line round the floor at its foot, nothing drawn beyond it, and steep ground on the floor a wall shape on it", () => {
    expect(loops(chart.floor)).toBe(1);
    for (const [x, z] of points(chart.floor)) expect(Math.abs(Math.hypot(x, z) - 59)).toBeLessThan(3);
    expect(loops(chart.walls)).toBe(1);
    // Round the boulder's 5 m foot, within a grid square or so (the walls cover every square a walker slides off).
    for (const [x, z] of points(chart.walls)) expect(Math.hypot(x + 35, z - 30)).toBeLessThan(9);
  });
  test("the sun low in the west leaves the floor under the west wall in shadow, and the rest lit", () => {
    expect(loops(chart.shadow)).toBeGreaterThan(0);
    // Shadow reaches from the west wall about 40 m ÷ tan(36.9°) ≈ 53 m east: on the floor it stays in the west half.
    expect(Math.min(...xs(chart.shadow))).toBeLessThan(-55);
    const onFloor = points(chart.shadow).filter(([x, z]) => Math.hypot(x, z) < 58);
    expect(onFloor.length).toBeGreaterThan(0);
    expect(Math.max(...onFloor.map(([x]) => x))).toBeLessThan(0);
  });
  test("height reads by contour lines, every 10 m with every 50 m stronger", () => {
    expect(loops(chart.contours)).toBeGreaterThanOrEqual(3);
  });
  test("rock standing on the floor is a wall shape on it, a block's top too, a lone spire a dot, a post nothing, and a glass pond a shape of its own", () => {
    // A stand of rock ten metres square, a spire too slim to cover any grid point, a block a body stands on, a
    // pylon's post, and a pond in half-metre strips.
    const solids = [15, 15, 25, 25, -1, 30, SOLID.wall, -20.6, -20.9, -19.6, -19.9, -1, 20, SOLID.wall, 16, -24, 24, -16, -1, 3, SOLID.top, -30.4, 9.6, -29.6, 10.4, -1, 9, SOLID.post];
    for (let z = -36; z < -24; z += 0.5) solids.push(-6, z, 6, z + 0.5, -1, 0.04, SOLID.glass);
    const rocky = chartGround({ x0, z0: x0, cell, width: size, depth: size, heights, solids: new Float32Array(solids) }, [-0.8, 0.6, 0]);
    const shapes = rocky.walls.split("M").slice(1).map(points);
    expect(shapes).toHaveLength(4);
    const about = (x: number, z: number, within: number) => shapes.filter(shape => shape.every(([px, pz]) => Math.hypot(px - x, pz - z) < within));
    expect(about(20, -20, 8)).toHaveLength(1);
    expect(about(-30, 10, 6)).toHaveLength(0);
    expect(about(20, 20, 9)).toHaveLength(1);
    expect(about(-20, -20, 3)).toHaveLength(1);
    expect(loops(rocky.glass)).toBe(1);
    for (const [x, z] of points(rocky.glass)) expect(Math.max(Math.abs(x), Math.abs(z + 30))).toBeLessThan(8);
    expect(loops(chart.glass)).toBe(0);
  });
  test("a station's deck is floor to its own edge, charting what stands on it and nothing that stands over a walker's head", () => {
    const flat = new Float32Array(41 * 21), deckOf = (solids: number[]) => chartGround({ x0: -20, z0: -10, cell: 1, width: 41, depth: 21, heights: flat, solids: new Float32Array(solids) }, [0, 0.12, 1], true);
    // A hall's four walls with a door in its south side, its roof over them, and a table inside.
    const hall = [-10, -6, 10, -5.5, 0, 7, SOLID.top, -10, -6, -9.5, 4, 0, 7, SOLID.top, 9.5, -6, 10, 4, 0, 7, SOLID.top, -10, 3.5, -2, 4, 0, 7, SOLID.top, 2, 3.5, 10, 4, 0, 7, SOLID.top];
    const deck = deckOf([...hall, -10, -6, 10, 4, 7, 7.6, SOLID.top, -1, -2, 1, 0, 0, 0.8, SOLID.top]);
    // The floor is the whole grid, one line round its edge.
    expect(loops(deck.floor)).toBe(1);
    expect(Math.min(...xs(deck.floor))).toBeLessThan(-19);
    expect(Math.max(...xs(deck.floor))).toBeGreaterThan(19);
    // The walls are one shape, open at the door, and the table another: the roof over them charts nothing.
    expect(deck.walls).toBe(deckOf([...hall, -1, -2, 1, 0, 0, 0.8, SOLID.top]).walls);
    const shapes = deck.walls.split("M").slice(1).map(points);
    expect(shapes.some(shape => shape.every(([x, z]) => Math.abs(x) < 2.6 && z > -3.6 && z < 1.6))).toBe(true);
    expect(shapes.flat().some(([x, z]) => Math.abs(x) < 1 && z > 3)).toBe(false);
    // On a world's surface the same flat ground with no cliff is all beyond the rim, as before.
    expect(chartGround({ x0: -20, z0: -10, cell: 1, width: 41, depth: 21, heights: flat }, [0, 0.12, 1]).floor).toBe("");
  });
});

test("area tooltips show a level range for multi-level areas, a single level for single-level ones, and no level line when omitted", () => {
  const area = (zone: string, id: string) => CONTENT.zones[zone]!.areas.find(candidate => candidate.id === id)!;
  expect(areaTip(area("TYCHO", "TYCHO_BOULDER_FIELD"))).toEqual({ title: "The Boulder Field", line: "Levels 6–8" });
  expect(areaTip(area("SUNDOWN", "SUNDOWN_DECK"))).toEqual({ title: "The Deck", line: "Level 5" });
  expect(areaTip(area("FARADAY_STATION", "RECOVERY_DECK"))).toEqual({ title: "Recovery Deck", line: "Levels 1–2" });
  expect(areaTip(area("FARADAY_STATION", "REACTOR_HEART"))).toEqual({ title: "Reactor Heart", line: "Level 4" });
  expect(areaTip(area("FARADAY_STATION", "ARRIVALS"))).toEqual({ title: "Arrivals" });
  expect(areaTip(area("GANTRY_WORKS", "GANTRY_RECEIVING"))).toEqual({ title: "Receiving Floor", line: "Levels 2–3" });
});
