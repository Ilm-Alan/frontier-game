// A world-space navigation map. Discovery hides identity, never geography or course selection.
import { dot, type FlightStats, type Vec3 } from "../../shared/flight";
import { boundaryDistance } from "../../shared/space-boundary";
import { screenRect } from "../hud/dom";
import { markBody, type MarkName } from "../hud/marks";
import { CHART_MAX_ZOOM, CHART_SIZE, clampChartProjection, edgeSymbolAt, fitRegion, frameBox, chartProjection, projectPoint, SOL_CHART, spreadEdgeSymbols, stopKey, stopTip, type ChartTip, type ChartPosition, type ChartProjection, type Stop } from "./chart";
import { CHART_PLACEMENTS } from "./chart-placements";
import { regionOf } from "../../shared/deep-space";
import { bodyStop, SOL, toSun } from "../../shared/space";
import { SPACE_EAST, SPACE_NORTH, spaceAttitude, type SpaceAttitude } from "../../shared/space-navigation";
import { resolveNavigationTarget, type NavigationDestination, type NavigationTarget } from "../../shared/waypoint";
import { getTooltip, type Tooltip } from "../hud/tooltip";
import { createMapViewport } from "../ui/map-viewport";
import { symbolFor, type SymbolChoice } from "../hud/symbols";
import "./space.css";
import { copyTable, say, template } from "../../shared/copy";
import { mapWindow, showMapWindow } from "../ui/map-window";

const MAP = copyTable("star map", "control", {
  GROUND_MAP: "Ground map",
  NEAR: template((area: string) => `Near ${area}`, ["Earth"]),
  GROUND_ZONE: template((zone: string) => `Ground map: ${zone}`, ["Ellis Yard"]),
  NO_GROUND_ZONE: "Visit a ground zone first",
});
import { finiteRange, readCharacterUi, writeCharacterUi } from "../character-ui-memory";

export interface StarMapView {
  ship: Vec3;
  /** The flown hull's collision size, null on foot: a world's distance is measured to where it stops this hull (space.ts `bodyStop`). */
  hull: Pick<FlightStats, "radius" | "keel"> | null;
  forward: Vec3;
  discovered: ReadonlySet<string>;
  course: NavigationTarget | null;
  quests: readonly { id: string; position: Vec3; label: string; waypointId?: string; activityId?: string }[];
}
interface StarMap {
  readonly open: boolean;
  toggle(open?: boolean): void;
  update(view: StarMapView): void;
  dispose(): void;
  reset(): void;
  setCharacter(characterId: string | null): void;
}
interface StarMapActions {
  select(target: NavigationTarget | null): void;
  groundMap?(): string | null;
  switchMap?(): void;
  changed?(open: boolean): void;
}
const SVG = "http://www.w3.org/2000/svg";
function node<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent: Element | null): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, String(value));
  parent?.append(element);
  return element;
}
function setAttribute(element: Element, name: string, value: string) {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}
function setClass(element: Element, name: string, on: boolean) {
  if (element.classList.contains(name) !== on) element.classList.toggle(name, on);
}
/** Symbolic worlds retain their surface art without growing into chart-sized physical discs. */
const WORLD_RADIUS = 24;
const RADIUS = { place: 16, unknown: 5 } as const;
/**
 * A browsable region's world off its chart: its disc's radius, its centre's distance inside the edge of the region's
 * widest view, and the least two stand apart along that edge, which keeps their discs clear of each other round a corner too.
 */
const EDGE = { radius: 15, inset: 30, spacing: 44 } as const;
/**
 * Room round the drawn composition in its widest view, so nothing drawn reaches the chart's edge symbols: an edge
 * world's disc stands `EDGE.inset` in from the edge and its quest badge (14 units) `EDGE.radius + 8` further in, 60
 * units in all; a place's own badge stands 3 units past its symbol's room; and 1 unit is left between.
 */
const FRAME_MARGIN = 64;
/** A callout's symbol size in chart units; its leader ends where it first meets that symbol's art. */
const CALLOUT = 32;
/** Cells a side of a mark's coverage grid over its 24-unit box. */
const COVERAGE = 96;
const coverage = new Map<MarkName, { cells: Uint8Array | null; waiting: Set<() => void> }>();
/**
 * Where `mark` lays paint (its ink edge included), read once its drawing has loaded as an image; null until then, and
 * always where there is no image to load (tests), calling `ready` when it arrives.
 */
function markCoverage(mark: MarkName, ready: () => void): Uint8Array | null {
  let entry = coverage.get(mark);
  if (!entry) {
    const loading = entry = { cells: null as Uint8Array | null, waiting: new Set<() => void>() };
    coverage.set(mark, loading);
    if (typeof Image !== "function") return null;
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = COVERAGE;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) return;
      context.drawImage(image, 0, 0, COVERAGE, COVERAGE);
      const { data } = context.getImageData(0, 0, COVERAGE, COVERAGE), cells = new Uint8Array(COVERAGE * COVERAGE);
      for (let i = 0; i < cells.length; i++) cells[i] = data[i * 4 + 3]! > 127 ? 1 : 0;
      loading.cells = cells;
      for (const done of loading.waiting) done();
      loading.waiting.clear();
    };
    // Only where paint lands matters: every colour token reads as solid ink.
    const drawing = markBody(mark).replace(/(fill|stroke)="[^"]*var\([^"]*"/g, '$1="#000"');
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${COVERAGE}" height="${COVERAGE}" viewBox="-12 -12 24 24">${drawing}</svg>`)}`;
  }
  if (!entry.cells) entry.waiting.add(ready);
  return entry.cells;
}
/**
 * Where a leader from a dot `(dx, dy)` off its callout's centre ends, as a share of the way from that centre out to the
 * dot: a unit inside the art where the line in first meets it (under its ink edge), or at the dot when it meets none (the
 * dot sits in a gap in the art, which marks it already).
 */
function leaderEnd(cells: Uint8Array, dx: number, dy: number): number {
  const length = Math.hypot(dx, dy), cellsPerUnit = COVERAGE / CALLOUT;
  for (let t = Math.min(length, CALLOUT * Math.SQRT1_2); t > 0; t -= 1 / cellsPerUnit) {
    const x = Math.floor(COVERAGE / 2 + dx / length * t * cellsPerUnit), y = Math.floor(COVERAGE / 2 + dy / length * t * cellsPerUnit);
    if (x >= 0 && x < COVERAGE && y >= 0 && y < COVERAGE && cells[y * COVERAGE + x]) return Math.max(0, t - 1) / length;
  }
  return 1;
}
/** A stop's symbol centre in its region's composition (an orbital structure's record, else chart-placements.ts); null at its anchor. */
function placementOf(stop: Stop): readonly [number, number] | null {
  const structure = SOL.structures.find(each => each.id === stop.id);
  return structure ? structure.chart : CHART_PLACEMENTS[stop.region]?.[stop.id] ?? null;
}
/**
 * A region's composition frame (`overview`: chart-placements.ts's units) and its widest view (`outermost`: everything the
 * composition draws, its anchors, symbols and worlds, and where a Warp into the region drops out, fitted to the chart).
 */
export function regionViews(region: string): { overview: ChartProjection; outermost: ChartProjection } {
  const overview = fitRegion(SOL_CHART, chartProjection([0, 0, 0]), region), at: ChartPosition = [0, 0, 0];
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const stop of SOL_CHART.stops.values()) {
    if (stop.region !== region) continue;
    projectPoint(overview, stop.position, at);
    const [x, y] = placementOf(stop) ?? at, reach = stop.body ? WORLD_RADIUS : RADIUS.place;
    left = Math.min(left, x - reach, at[0]); right = Math.max(right, x + reach, at[0]);
    top = Math.min(top, y - reach, at[1]); bottom = Math.max(bottom, y + reach, at[1]);
  }
  const arrival = SOL.warpAnchors.get(region);
  if (arrival) {
    projectPoint(overview, arrival.spread.center, at);
    // The arriving ship's arrow has a place's room, clear of the edge's symbols.
    const reach = arrival.spread.radius / overview.metresPerUnit + RADIUS.place;
    left = Math.min(left, at[0] - reach); right = Math.max(right, at[0] + reach);
    top = Math.min(top, at[1] - reach); bottom = Math.max(bottom, at[1] + reach);
  }
  return { overview, outermost: frameBox(overview, left - FRAME_MARGIN, top - FRAME_MARGIN, right + FRAME_MARGIN, bottom + FRAME_MARGIN) };
}

/** The symbol the chart draws for a stop: a race's start beacon's, or the place's or body's own artwork. */
export function chartSymbol(stop: Pick<Stop, "id" | "race">): SymbolChoice {
  return stop.race ? symbolFor("race", "START") : symbolFor("place", stop.id);
}

export function createStarMap(layer: HTMLElement, actions: StarMapActions): StarMap {
  const chart = SOL_CHART;
  const svg = node("svg", { class: "sm-chart", viewBox: `0 0 ${CHART_SIZE.width} ${CHART_SIZE.height}`, preserveAspectRatio: "xMidYMid meet" }, null);
  const { frame, title, zoomOut, zoomIn, switchMap: groundMap, overview } = mapWindow({
    name: "space-map", switchLabel: MAP.GROUND_MAP, chart: svg, close: () => map.toggle(false),
  });
  const root = frame.root;
  layer.append(root);
  const defs = node("defs", {}, svg);
  const symbols = new Set<MarkName>([symbolFor("place", "UNKNOWN").mark, symbolFor("quest", "OBJECTIVE").mark, symbolFor("call", "POINTER").mark, symbolFor("self", "YOU").mark]);
  const markOf = (stop: Stop): MarkName => chartSymbol(stop).mark;
  for (const stop of chart.stops.values()) symbols.add(markOf(stop));
  for (const name of symbols) {
    node("symbol", { id: `sm-glyph-${name}`, viewBox: "-12 -12 24 24" }, defs).innerHTML = markBody(name);
    // Read now, with the game's start, so every leader already ends at its art the first time the map opens.
    markCoverage(name, coverageLoaded);
  }
  const glyph = (parent: Element, symbol: SymbolChoice, size: number) =>
    node("use", { href: `#sm-glyph-${symbol.mark}`, "data-role": symbol.role, x: -size / 2, y: -size / 2, width: size, height: size }, parent);
  // A dark well lit from the sun's edge (`setupRegion`), under a faint fixed starfield: the sky beyond every chart,
  // unmoved by pan or zoom. Seeded, so it is the same field every time; drawn past the chart's edges to fill any
  // window's letterbox.
  const stars = node("g", { class: "sm-stars", "pointer-events": "none" }, svg);
  let seed = 0x5eed;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  for (let i = 0; i < 420; i++) {
    const x = -500 + random() * (CHART_SIZE.width + 1000), y = -400 + random() * (CHART_SIZE.height + 800), bright = random() ** 3, tint = random();
    node("circle", { cx: x.toFixed(1), cy: y.toFixed(1), r: (0.6 + bright).toFixed(2), "fill-opacity": (0.2 + bright * 0.45).toFixed(2),
      class: tint < 0.15 ? "warm" : tint < 0.3 ? "cool" : "" }, stars);
  }
  const geography = node("g", { class: "sm-geography" }, svg);
  // Every line, the route and each leader, runs behind the worlds, symbols and dots it meets, into its icon's centre.
  const courseLine = node("path", { class: "sm-route-line", "pointer-events": "none" }, geography);
  const leadersLayer = node("g", { class: "sm-leaders", "pointer-events": "none" }, geography);
  const bodies = node("g", { class: "sm-bodies" }, geography);
  const stopsLayer = node("g", { class: "sm-stops" }, geography);
  // True-position dots of places drawn off their position, outside their stops' groups so a course's can rise above every
  // callout (`raiseAnchor`). A symbol at its true position and a world have none: they are their own mark.
  const anchorsLayer = node("g", { class: "sm-anchors", "pointer-events": "none" }, geography);
  const labelsLayer = node("g", { class: "sm-labels", "pointer-events": "none" }, geography);
  interface Tile {
    group: SVGGElement; symbol: SVGUseElement | null; hit: SVGCircleElement; badge: SVGCircleElement; objective: SVGGElement;
    label: SVGGElement; labelWidth: number; labelHeight: number;
    calloutSymbol: SVGUseElement; labelHit: SVGRectElement; leader: SVGPathElement; anchor: SVGCircleElement; raised: boolean;
    disc: SVGCircleElement | null; art: SVGGElement | null; r: number; at: ChartPosition; known: boolean | null; crowded: boolean;
    offsetX: number; offsetY: number; mark: MarkName;
  }
  const tiles = new Map<string, Tile>();
  for (const stop of chart.stops.values()) {
    const disc = stop.body ? node("circle", { class: `sm-disc sm-body-${stop.body.kind.toLowerCase()}`, "data-stop": stop.id }, bodies) : null;
    const art = stop.body ? node("g", { class: "sm-world-art", "data-stop": stop.id, "pointer-events": "none" }, bodies) : null;
    if (art) glyph(art, chartSymbol(stop), 24);
    const group = node("g", { class: `sm-stop${stop.body ? " body" : ""}`, "data-stop": stop.id }, stopsLayer);
    const hit = node("circle", { class: "sm-stop-hit", r: 18 }, group);
    const badge = node("circle", { class: "sm-stop-badge" }, group);
    const symbol = stop.body ? null : glyph(group, chartSymbol(stop), 32);
    const anchor = node("circle", { class: "sm-anchor sm-hidden", "data-stop": stop.id }, anchorsLayer);
    const objective = node("g", { class: "sm-stop-objective sm-hidden", transform: "translate(17 -17)", "pointer-events": "all" }, group);
    node("rect", { x: -7, y: -7, width: 14, height: 14, fill: "transparent" }, objective);
    glyph(objective, symbolFor("quest", "OBJECTIVE"), 14);
    const label = node("g", { class: `sm-label${stop.body ? " body" : ""}`, "data-stop": stop.id, visibility: "hidden" }, labelsLayer);
    const labelHit = node("rect", { class: "sm-label-hit", x: -4, y: -2, width: 0, height: 0 }, label);
    const calloutSymbol = glyph(label, chartSymbol(stop), CALLOUT);
    const leader = node("path", { class: "sm-leader", "data-stop": stop.id, visibility: "hidden" }, leadersLayer);
    tiles.set(stop.id, { group, symbol, hit, badge, objective, label, calloutSymbol, labelHit, leader, anchor, raised: false,
      labelWidth: 0, labelHeight: 0, disc, art, r: RADIUS.place, at: [0, 0, 0], known: null, crowded: false, offsetX: 0, offsetY: 0,
      mark: chartSymbol(stop).mark });
  }
  // The course's ring overlays place artwork without intercepting map input.
  const courseRing = node("circle", { class: "sm-course-ring", "pointer-events": "none" }, geography);
  const courseEdge = node("g", { class: "sm-course-edge sm-hidden", "pointer-events": "none" }, svg);
  glyph(courseEdge, symbolFor("call", "POINTER"), 22);
  // Every other region's world stands at the edge of the region's widest view along its bearing from that view's centre,
  // slid along the edge off any neighbour it would cover, at a point of the map that pans and zooms with the geography:
  // zooming in carries it out of the chart, never over places. A button to course to it. Above the geography; each
  // carries the course's ring and the quest badge.
  const edgesLayer = node("g", { class: "sm-edges" }, svg);
  interface Edge { group: SVGGElement; ring: SVGCircleElement; arrow: SVGPathElement; objective: SVGGElement; world: Stop; anchor: Vec3 }
  const edges = new Map<string, Edge>();
  for (const world of chart.stops.values()) {
    if (!world.body || world.region !== world.id) continue;
    const group = node("g", { class: "sm-edge sm-hidden", "data-region": world.id }, edgesLayer);
    node("circle", { class: "sm-edge-hit", r: EDGE.radius + 5 }, group);
    const arrow = node("path", { class: "sm-edge-arrow", d: `M ${EDGE.radius + 3} -8 L ${EDGE.radius + 14} 0 L ${EDGE.radius + 3} 8 Z`, "pointer-events": "none" }, group);
    node("circle", { class: "sm-edge-disc", r: EDGE.radius }, group);
    glyph(node("g", { class: "sm-world-art", "pointer-events": "none", transform: `scale(${EDGE.radius / 12})` }, group), chartSymbol(world), 24);
    const ring = node("circle", { class: "sm-edge-ring", r: EDGE.radius + 2, "pointer-events": "none" }, group);
    const objective = node("g", { class: "sm-stop-objective sm-hidden" }, group);
    glyph(objective, symbolFor("quest", "OBJECTIVE"), 14);
    edges.set(world.id, { group, ring, arrow, objective, world, anchor: [0, 0, 0] });
  }
  const questLayer = node("g", {}, geography);
  // You ride over everything, deaf to the pointer, so you never block a destination under you: the ground map's arrow, at
  // one screen size however far the chart zooms, turned to the ship's heading. Flying straight up or down has none, and
  // the arrow keeps the one it had.
  const shipMark = node("g", { class: "sm-ship", "pointer-events": "none" }, geography);
  const nose = glyph(node("g", { class: "sm-you" }, shipMark), symbolFor("self", "YOU"), 24);
  // The course's and hovered place's dots: over callouts, other dots, the route line that ends on them and the ship, so
  // where to fly is never covered.
  const raisedAnchors = node("g", { class: "sm-anchors", "pointer-events": "none" }, geography);
  const questMarks = new Map<string, {
    group: SVGGElement;
    at: ChartPosition; seen: boolean; visible: boolean;
  }>();
  const questStops = new Set<string>();
  let tooltip: Tooltip | null = null;

  // `regionOverview` is the composition's frame: chart-placements.ts's units and the geography's own. `outermost` is the
  // widest view, the drawn composition fitted to the chart; zoom, pan and Reset view keep within it.
  let last: StarMapView | null = null, projection: ChartProjection | null = null, regionOverview: ChartProjection | null = null, outermost: ChartProjection | null = null;
  let characterId: string | null = null, preferredZoom = 1, dotZoom = 0;
  let geometryDirty = true, region = "", labelledCourse = "", labelledQuest = "";
  /** The quests' key and regions as last laid out, and what that layout was made from; null when the chart must be laid out afresh. */
  let questKey = "";
  const questRegions = new Set<string>();
  let laid: { quests: StarMapView["quests"]; questCount: number; discovered: ReadonlySet<string>; known: number; course: string; hovered: string | null;
    metresPerUnit: number; centre0: number; centre1: number; centre2: number } | null = null;
  let courseKey = "", destination: NavigationDestination | null = null, cachedTarget: NavigationTarget | null = null;
  function resolveCourse(target: NavigationTarget | null): boolean {
    if (target === null && cachedTarget === null || target && cachedTarget
      && stopKey(target) === stopKey(cachedTarget)) return true;
    const resolved = resolveNavigationTarget(chart.system, target);
    if (target && !resolved) return false;
    cachedTarget = target;
    courseKey = target ? stopKey(target) : "";
    destination = resolved;
    return true;
  }
  function select(target: NavigationTarget | null) {
    if (!last || !resolveCourse(target)) return;
    actions.select(target);
    last = { ...last, course: target };
    draw(last);
  }
  let hovered: string | null = null, tipStamp = "";
  let pointer: { x: number; y: number } | null = null;
  const shipAt: ChartPosition = [0, 0, 0], courseAt: ChartPosition = [0, 0, 0];
  const shipScreen: ChartPosition = [0, 0, 0], courseScreen: ChartPosition = [0, 0, 0], overviewCenter: ChartPosition = [0, 0, 0];
  const edgeScreen: ChartPosition = [0, 0, 0];
  const attitude: SpaceAttitude = { heading: null, pitch: 0 };
  const known = (stop: Stop, view: StarMapView) => !!stop.body || view.discovered.has(stop.race?.placeId ?? stop.id);
  const raceStops = new Map([...chart.stops.values()].flatMap(stop => stop.race ? [[stop.race.activityId, stop] as const] : []));
  /** The stop a quest guide marks: a race's own stop for a race objective, else its place's. */
  const questStop = (quest: StarMapView["quests"][number]): Stop | undefined =>
    raceStops.get(quest.activityId ?? "") ?? (quest.waypointId ? chart.stops.get(quest.waypointId) : undefined);

  function showTip() {
    if (!hovered || !pointer || !last) { tooltip?.hide(svg); return; }
    const edge = hovered.startsWith("region:") ? edges.get(hovered.slice(7)) : undefined, stop = edge?.world ?? chart.stops.get(hovered);
    const metres = stop ? boundaryDistance(last.ship, stop.boundary.position, stop.body ? bodyStop(stop.body, last.hull) : stop.boundary.radius) : 0;
    const guide = last.quests.find(quest => `quest:${quest.id}` === hovered);
    const stamp = `${hovered}|${stop ? known(stop, last) : ""}|${metres < 1000}|${Math.round(metres < 1000 ? metres : metres / 1000)}|${labelledQuest}`;
    if (stamp !== tipStamp || tooltip?.showing !== svg) {
      tipStamp = stamp;
      const said: ChartTip = stop ? stopTip(stop, { known: known(stop, last), metres }) : { title: guide?.label ?? "Objective", lines: [] };
      if (stop) for (const quest of last.quests) if (questStop(quest) === stop
        && !said.lines.some(line => line.text === quest.label)) said.lines.push({ text: quest.label, tone: "muted" });
      // A crowded place's tip stands off its callout on the far side from the place itself, clear of its dot and leader.
      const tile = tiles.get(hovered);
      (tooltip ??= getTooltip()).show(svg, { art: null, title: said.title, tone: "common",
        lines: said.lines,
      }, edge?.group ?? (tile?.crowded ? tile.label : tile?.group) ?? questMarks.get(hovered)?.group ?? svg, { away: tile?.crowded ? tile.group : null });
    }
  }
  /** Sizes a stop's backing and hit area for its rank. */
  function rank(tile: Tile, r: number) {
    tile.r = r;
    setAttribute(tile.badge, "r", String(r));
    setAttribute(tile.hit, "r", String(Math.max(r, 12)));
  }
  function setupRegion() {
    // The well is lit from the side the region's sun stands on; the sun's own chart from its middle.
    const world = chart.system.bodies.find(body => body.id === region)!;
    let sunX = 0, sunY = 0;
    if (world !== chart.system.sun) {
      const sun = toSun(chart.system, world.position), east = dot(sun, SPACE_EAST), south = -dot(sun, SPACE_NORTH), plane = Math.hypot(east, south);
      sunX = east / plane * 80; sunY = south / plane * 80;
    }
    svg.style.setProperty("--sm-sun-x", `${50 + sunX}%`);
    svg.style.setProperty("--sm-sun-y", `${50 + sunY}%`);
    for (const stop of chart.stops.values()) {
      if (stop.region !== region) continue;
      const tile = tiles.get(stop.id)!, placement = placementOf(stop);
      projectPoint(regionOverview!, stop.position, tile.at);
      tile.crowded = placement !== null;
      tile.offsetX = placement ? placement[0] - tile.at[0] : 0;
      tile.offsetY = placement ? placement[1] - tile.at[1] : 0;
      setClass(tile.group, "crowded", tile.crowded);
      setClass(tile.label, "crowded", tile.crowded);
      setAttribute(tile.calloutSymbol, "visibility", tile.crowded ? "inherit" : "hidden");
      // A crowded place's hover ring and quest badge stand round its callout, where the eye is.
      for (const part of [tile.badge, tile.objective]) (tile.crowded ? tile.label : tile.group).append(part);
      setAttribute(tile.badge, "cx", String(tile.crowded ? 16 : 0));
      setAttribute(tile.badge, "cy", String(tile.crowded ? 16 : 0));
      tile.labelWidth = tile.crowded ? 32 : 0;
      tile.labelHeight = tile.crowded ? 34 : 0;
      setAttribute(tile.calloutSymbol, "transform", `translate(${tile.labelWidth / 2} 16)`);
      setAttribute(tile.labelHit, "width", String(tile.labelWidth + 8));
      setAttribute(tile.labelHit, "height", String(tile.labelHeight + 2));
    }
  }
  /** The chart's region is always the ship's. */
  function showRegion(id: string, zoom: number): ChartProjection {
    ({ overview: regionOverview, outermost } = regionViews(id));
    region = id;
    setupRegion();
    const opened: ChartProjection = { ...outermost, center: [...outermost.center] };
    opened.metresPerUnit /= zoom;
    clampChartProjection(opened, outermost);
    title.textContent = say(MAP, "NEAR", regionOf(chart.system, chart.stops.get(id)!.position).name);
    geometryDirty = true;
    for (const stop of chart.stops.values()) {
      const { group, disc, art, anchor, crowded } = tiles.get(stop.id)!;
      setClass(group, "sm-hidden", stop.region !== region);
      // A symbol drawn at its true position is its own mark; a dot under it would read as another place's.
      setClass(anchor, "sm-hidden", stop.region !== region || !crowded);
      if (disc) setClass(disc, "sm-hidden", stop.region !== region);
      if (art) setClass(art, "sm-hidden", stop.region !== region);
    }
    // Each world's place on the widest view, as a point of the chart's plane; the arrow points outward along its true
    // bearing wherever it was slid to, and the quest badge sits on the inward side, clear of it.
    const { center, east, north, metresPerUnit } = outermost!, badge = EDGE.radius + 8;
    for (const [other, edge] of edges) setClass(edge.group, "sm-hidden", other === id);
    const others = [...edges.values()].filter(edge => edge.world.id !== id);
    const stands = others.map(edge => edgeSymbolAt(outermost!, center, edge.world.position, EDGE.inset));
    const bearings = stands.map(at => Math.atan2(at[1] - CHART_SIZE.height / 2, at[0] - CHART_SIZE.width / 2));
    spreadEdgeSymbols(stands, EDGE.inset, EDGE.spacing);
    others.forEach((edge, index) => {
      const at = stands[index]!, angle = bearings[index]!;
      const x = (at[0] - CHART_SIZE.width / 2) * metresPerUnit, y = (CHART_SIZE.height / 2 - at[1]) * metresPerUnit;
      for (let i = 0; i < 3; i++) edge.anchor[i] = center[i]! + east[i]! * x + north[i]! * y;
      setAttribute(edge.arrow, "transform", `rotate(${angle * 180 / Math.PI})`);
      setAttribute(edge.objective, "transform", `translate(${-Math.cos(angle) * badge} ${-Math.sin(angle) * badge})`);
    });
    return opened;
  }
  function draw(view: StarMapView) {
    const shown = regionOf(chart.system, view.ship).id;
    if (!projection || shown !== region) projection = showRegion(shown, preferredZoom);
    projectPoint(regionOverview!, view.ship, shipAt);
    projectPoint(projection, view.ship, shipScreen);
    // Everything below the ship's own mark follows only the view of the chart, what is known, the course, the quests and
    // the hover; those are checked, and the pass over every stop runs only when one has changed.
    const place = laid;
    const layoutChanged = geometryDirty || !place || place.quests !== view.quests || place.questCount !== view.quests.length
      || place.discovered !== view.discovered || place.known !== view.discovered.size || place.course !== courseKey || place.hovered !== hovered
      || place.metresPerUnit !== projection.metresPerUnit || place.centre0 !== projection.center[0] || place.centre1 !== projection.center[1]
      || place.centre2 !== projection.center[2];
    let namesDirty = false;
    if (layoutChanged) {
      laid = { quests: view.quests, questCount: view.quests.length, discovered: view.discovered, known: view.discovered.size, course: courseKey, hovered,
        metresPerUnit: projection.metresPerUnit, centre0: projection.center[0]!, centre1: projection.center[1]!, centre2: projection.center[2]! };
      const zoomScale = regionOverview!.metresPerUnit / projection.metresPerUnit;
      projectPoint(projection, regionOverview!.center, overviewCenter);
      setAttribute(geography, "transform", `translate(${overviewCenter[0] - CHART_SIZE.width / 2 * zoomScale} ${overviewCenter[1] - CHART_SIZE.height / 2 * zoomScale}) scale(${zoomScale})`);
      // Dots and the lines meeting them keep one screen size, so zooming in parts places that stand close together.
      if (zoomScale !== dotZoom) {
        dotZoom = zoomScale;
        geography.style.setProperty("--sm-dot", String(1 / zoomScale));
      }
      zoomIn.disabled = projection.metresPerUnit <= outermost!.metresPerUnit / CHART_MAX_ZOOM;
      zoomOut.disabled = projection.metresPerUnit >= outermost!.metresPerUnit;
      // Fully zoomed out, clampChartProjection pins the centre, so that view is the one Reset view returns to.
      overview.disabled = zoomOut.disabled;
      const course = courseKey ? chart.stops.get(courseKey)! : null;
      questStops.clear();
      for (const mark of questMarks.values()) mark.seen = false;
      questKey = "";
      questRegions.clear();
      for (const quest of view.quests) {
        const id = `quest:${quest.id}`, stop = questStop(quest);
        const position = stop?.position ?? quest.position, questRegion = regionOf(chart.system, position).id, inRegion = questRegion === region;
        questRegions.add(questRegion);
        if (stop && inRegion) questStops.add(stop.id);
        let mark = questMarks.get(id);
        if (!mark) {
          const group = node("g", { class: "sm-quest", "data-quest": id }, questLayer);
          glyph(group, symbolFor("quest", "OBJECTIVE"), 28);
          mark = { group, at: [0, 0, 0], seen: false, visible: false };
          questMarks.set(id, mark);
        }
        if (mark.seen) continue;
        mark.seen = true;
        mark.visible = inRegion && !stop;
        projectPoint(regionOverview!, position, mark.at);
        setClass(mark.group, "sm-hidden", !mark.visible);
        setAttribute(mark.group, "transform", `translate(${mark.at[0]} ${mark.at[1]})`);
        questKey += `${id}|${quest.label}|${stop?.id ?? ""}|${mark.at[0]}|${mark.at[1]};`;
      }
      for (const [id, mark] of questMarks) if (!mark.seen) {
        mark.group.remove();
        questMarks.delete(id);
      }
      namesDirty = geometryDirty || labelledCourse !== courseKey || labelledQuest !== questKey;
      for (const stop of chart.stops.values()) {
        const tile = tiles.get(stop.id)!, isKnown = known(stop, view), selected = course?.id === stop.id, knowledgeChanged = tile.known !== isKnown;
        setClass(tile.group, "selected", selected);
        setClass(tile.label, "selected", selected);
        setClass(tile.anchor, "selected", selected);
        if (tile.disc) setClass(tile.disc, "selected", selected);
        setClass(tile.objective, "sm-hidden", !questStops.has(stop.id));
        raiseAnchor(tile, selected || hovered === stop.id);
        if (knowledgeChanged) {
          tile.known = isKnown;
          setClass(tile.group, "unknown", !isKnown);
          setClass(tile.label, "unknown", !isKnown);
          if (!stop.body) rank(tile, !isKnown ? RADIUS.unknown * 32 / 24 : RADIUS.place);
          namesDirty = true;
        }
        if (knowledgeChanged) {
          const shown = isKnown ? chartSymbol(stop) : symbolFor("place", "UNKNOWN"), href = `#sm-glyph-${shown.mark}`;
          tile.mark = shown.mark;
          for (const symbol of [tile.symbol, tile.calloutSymbol]) if (symbol) {
            setAttribute(symbol, "href", href);
            setAttribute(symbol, "data-role", shown.role);
          }
        }
        if (geometryDirty) {
          projectPoint(regionOverview!, stop.position, tile.at);
          if (tile.disc) {
            const radius = WORLD_RADIUS;
            setAttribute(tile.disc, "cx", String(tile.at[0])); setAttribute(tile.disc, "cy", String(tile.at[1])); setAttribute(tile.disc, "r", String(radius));
            if (tile.art) setAttribute(tile.art, "transform", `translate(${tile.at[0]} ${tile.at[1]}) scale(${radius / 12})`);
            rank(tile, Math.min(radius, RADIUS.place));
          }
        }
        const badgeOffset = stop.body ? WORLD_RADIUS * .75 : 12;
        setAttribute(tile.objective, "transform", tile.crowded
          ? `translate(${tile.labelWidth / 2 + badgeOffset} ${16 - badgeOffset})`
          : `translate(${badgeOffset} ${-badgeOffset})`);
        if (stop.region !== region) setAttribute(tile.label, "visibility", "hidden");
      }
      if (geometryDirty) for (const stop of chart.stops.values()) {
        if (stop.region !== region) continue;
        const tile = tiles.get(stop.id)!;
        setAttribute(tile.group, "transform", `translate(${tile.at[0]} ${tile.at[1]})`);
        setAttribute(tile.anchor, "cx", String(tile.at[0])); setAttribute(tile.anchor, "cy", String(tile.at[1]));
      }
    }
    const course = courseKey ? chart.stops.get(courseKey)! : null;
    setAttribute(shipMark, "transform", `translate(${shipAt[0]} ${shipAt[1]})`);
    const { heading } = spaceAttitude(view.forward, attitude);
    if (heading !== null) setAttribute(nose, "transform", `rotate(${heading})`);
    const courseRegion = destination ? regionOf(chart.system, destination.position).id : "", courseInRegion = courseRegion === region;
    for (const [id, edge] of edges) {
      setClass(edge.ring, "selected", id === courseRegion);
      setClass(edge.group, "selected", id === courseRegion);
      setClass(edge.objective, "sm-hidden", !questRegions.has(id));
      if (id === region) continue;
      projectPoint(projection, edge.anchor, edgeScreen);
      setAttribute(edge.group, "transform", `translate(${edgeScreen[0]} ${edgeScreen[1]})`);
    }
    // A crowded course is marked by its gold true-position dot alone; a ring round its callout read as the destination.
    setClass(courseRing, "sm-hidden", !courseInRegion || !!course?.body || tiles.get(course!.id)!.crowded);
    let edgeVisible = false;
    if (courseInRegion) {
      const tile = tiles.get(course!.id)!;
      const at = projectPoint(projection, destination!.position, courseScreen);
      projectPoint(regionOverview!, destination!.position, courseAt);
      setAttribute(courseRing, "cx", String(tile.at[0])); setAttribute(courseRing, "cy", String(tile.at[1]));
      setAttribute(courseRing, "r", String(tile.r + 7));
      setAttribute(courseLine, "d", `M${shipAt[0]} ${shipAt[1]}L${courseAt[0]} ${courseAt[1]}`);
      if (at[0] < 0 || at[0] > CHART_SIZE.width || at[1] < 0 || at[1] > CHART_SIZE.height) {
        // Inset only the exit cue, never the destination. A panned-off ship may not cross the chart at all.
        let enter = 0, exit = 1;
        for (let axis = 0; axis < 2; axis++) {
          const from = shipScreen[axis]!, delta = at[axis]! - from, extent = axis === 0 ? CHART_SIZE.width : CHART_SIZE.height;
          if (delta === 0) {
            if (from < 16 || from > extent - 16) { exit = -1; break; }
          } else {
            const near = (16 - from) / delta, far = (extent - 16 - from) / delta;
            enter = Math.max(enter, Math.min(near, far));
            exit = Math.min(exit, Math.max(near, far));
          }
        }
        edgeVisible = exit >= enter && exit < 1;
        if (edgeVisible) {
          const dx = at[0] - shipScreen[0], dy = at[1] - shipScreen[1];
          setAttribute(courseEdge, "transform", `translate(${shipScreen[0] + dx * exit} ${shipScreen[1] + dy * exit}) rotate(${Math.atan2(dy, dx) * 180 / Math.PI})`);
        }
      }
    } else setAttribute(courseLine, "d", "");
    setClass(courseEdge, "sm-hidden", !edgeVisible);
    if (namesDirty) {
      for (const [id, tile] of tiles) {
        const stop = chart.stops.get(id)!;
        const visible = stop.region === region && !stop.body && tile.labelHeight > 0;
        setAttribute(tile.label, "visibility", visible ? "visible" : "hidden");
        setAttribute(tile.leader, "visibility", visible && tile.crowded ? "visible" : "hidden");
        if (!visible) continue;
        if (tile.crowded) {
          // Every callout is tied to its dot by a line, however close: a dot beside several symbols is otherwise anyone's.
          // It stops a unit inside the art's ink edge where it first meets it, never showing through gaps in the art.
          const x = tile.at[0] + tile.offsetX, y = tile.at[1] + tile.offsetY, dx = tile.at[0] - x, dy = tile.at[1] - y;
          const cells = markCoverage(tile.mark, coverageLoaded);
          const reach = cells && (dx || dy) ? leaderEnd(cells, dx, dy) : 0;
          setAttribute(tile.label, "transform", `translate(${x - tile.labelWidth / 2} ${y - 16})`);
          setAttribute(tile.leader, "d", `M${tile.at[0]} ${tile.at[1]}L${x + dx * reach} ${y + dy * reach}`);
        } else setAttribute(tile.label, "transform", `translate(${tile.at[0] - tile.labelWidth / 2} ${tile.at[1] + 18})`);
      }
      // Priority changes stacking only, never the regional arrangement.
      for (const id of questStops) labelsLayer.append(tiles.get(id)!.label);
      raiseStop(courseKey);
      if (hovered) raiseStop(hovered);
      labelledCourse = courseKey;
      labelledQuest = questKey;
    }
    geometryDirty = false;
    if (hovered) showTip();
  }
  /** A callout's art coverage arrived: its leader now stops at the art's edge. */
  function coverageLoaded() {
    geometryDirty = true;
    if (last && !root.hidden) draw(last);
  }
  function switchMap() {
    if (actions.groundMap?.()) actions.switchMap?.();
  }
  groundMap.addEventListener("click", switchMap);
  function showOverview() {
    if (!last) return;
    projection = { ...outermost!, center: [...outermost!.center] };
    preferredZoom = 1;
    writeCharacterUi(characterId, "star-map-zoom", preferredZoom);
    draw(last);
  }
  function landsOn(event: MouseEvent): string | null {
    const hit = event.target instanceof Element ? event.target.closest("[data-quest], [data-stop], [data-region]") : null;
    if (!hit) return null;
    if (hit.getAttribute("data-region") !== null) return `region:${hit.getAttribute("data-region")}`;
    if (hit.getAttribute("data-quest") !== null) return hit.getAttribute("data-quest");
    return hit.getAttribute("data-stop");
  }
  function zoom(factor: number, pointer?: { x: number; y: number }) {
    if (!projection || !last) return;
    const previous = projection.metresPerUnit;
    projection.metresPerUnit = Math.max(outermost!.metresPerUnit / CHART_MAX_ZOOM, Math.min(outermost!.metresPerUnit, previous * factor));
    if (pointer) {
      const rect = screenRect(svg), units = Math.max(CHART_SIZE.width / rect.width, CHART_SIZE.height / rect.height);
      const x = (pointer.x - rect.left - rect.width / 2) * units * (previous - projection.metresPerUnit);
      const y = (pointer.y - rect.top - rect.height / 2) * units * (previous - projection.metresPerUnit);
      for (let i = 0; i < 3; i++) projection.center[i] = projection.center[i]! + projection.east[i]! * x - projection.north[i]! * y;
      clampChartProjection(projection, outermost!);
    }
    if (!pointer) clampChartProjection(projection, outermost!);
    preferredZoom = outermost!.metresPerUnit / projection.metresPerUnit;
    if (previous !== projection.metresPerUnit) writeCharacterUi(characterId, "star-map-zoom", preferredZoom);
    draw(last);
  }
  function pan(center: Readonly<Vec3>, x: number, y: number, units: number) {
    if (!projection || !last) return;
    for (let i = 0; i < 3; i++) projection.center[i] = center[i]! + (projection.east[i]! * x - projection.north[i]! * y) * units;
    clampChartProjection(projection, outermost!);
    draw(last);
  }
  const viewport = createMapViewport(svg, {
    zoomIn, zoomOut, overview, zoomStep: 2,
    enabled: () => !root.hidden && !!projection && !!last,
    beginDrag() {
      if (!projection) return null;
      const center: Vec3 = [...projection.center];
      return (x, y) => {
        if (!projection) return;
        const rect = screenRect(svg);
        pan(center, x, y, Math.max(CHART_SIZE.width / rect.width, CHART_SIZE.height / rect.height) * projection.metresPerUnit);
      };
    },
    zoom(factor, anchor) { zoom(1 / factor, anchor); },
    resetView: showOverview,
    hover(event) {
      if (hovered) highlight(hovered, false);
      pointer = event ? { x: event.clientX, y: event.clientY } : null;
      hovered = event ? landsOn(event) : null;
      if (hovered) highlight(hovered, true);
      showTip();
    },
    click: chooseDestination,
  });
  // Chart units per CSS pixel, as the ground map's --map-px: your arrow takes its screen size from it on both maps.
  new ResizeObserver(() => {
    const { clientWidth, clientHeight } = svg;
    if (clientWidth && clientHeight) svg.style.setProperty("--map-px", String(Math.max(CHART_SIZE.width / clientWidth, CHART_SIZE.height / clientHeight)));
  }).observe(svg);
  function raiseStop(id: string) {
    const tile = tiles.get(id);
    if (!tile) return;
    leadersLayer.append(tile.leader);
    stopsLayer.append(tile.group);
    labelsLayer.append(tile.label);
  }
  /** Lifts the course's or the hovered place's dot over callouts, other dots and the route line; returns the rest. */
  function raiseAnchor(tile: Tile, raised: boolean) {
    if (raised === tile.raised) return;
    tile.raised = raised;
    (raised ? raisedAnchors : anchorsLayer).append(tile.anchor);
  }
  function highlight(id: string, on: boolean) {
    const edge = id.startsWith("region:") ? edges.get(id.slice(7)) : undefined;
    if (edge) { setClass(edge.group, "lit", on); return; }
    const tile = tiles.get(id);
    if (!tile) return;
    for (const element of [tile.group, tile.label, tile.leader, tile.anchor]) setClass(element, "lit", on);
    if (tile.disc) setClass(tile.disc, "lit", on);
    raiseAnchor(tile, on || id === courseKey);
    if (on) raisedAnchors.append(tile.anchor);
    raiseStop(on ? id : courseKey);
  }
  function chooseDestination(event: MouseEvent) {
    if (!last) return;
    const id = landsOn(event);
    // Clicking open chart clears the course, as clicking the course's own place does.
    if (!id) {
      if (last.course) select(null);
      return;
    }
    if (id.startsWith("region:")) {
      // Another body's edge symbol is a course to that body; the map stays on the ship's region.
      const body = chart.stops.get(id.slice(7));
      if (body) select(last.course && stopKey(last.course) === body.id ? null : body.target);
      return;
    }
    if (!chart.stops.has(id)) return;
    const stop = chart.stops.get(id)!;
    if (stop.region !== region) return;
    select(last.course && stopKey(last.course) === id ? null : stop.target);
  }
  const map: StarMap = {
    setCharacter(id) {
      if (id === characterId) return;
      map.reset();
      characterId = id;
      preferredZoom = readCharacterUi(id, "star-map-zoom", (value): value is number =>
        finiteRange(value, 1, CHART_MAX_ZOOM), 1);
    },
    get open() { return !root.hidden; },
    toggle(open?: boolean) {
      laid = null;
      showMapWindow(root, open ?? !!root.hidden);
      layer.toggleAttribute("data-star-map", !root.hidden);
      const zone = actions.groundMap?.() ?? null;
      groundMap.disabled = !zone;
      groundMap.setAttribute("data-hint", zone ? say(MAP, "GROUND_ZONE", zone) : MAP.NO_GROUND_ZONE);
      actions.changed?.(!root.hidden);
      if (root.hidden) viewport.reset();
      else {
        if (last) draw(last);
      }
    },
    update(view) {
      if (!resolveCourse(view.course)) view = { ...view, course: last?.course ?? null };
      last = view;
      if (!root.hidden) draw(view);
    },
    reset() {
      map.toggle(false);
      last = null;
      projection = null;
      preferredZoom = readCharacterUi(characterId, "star-map-zoom", (value): value is number =>
        finiteRange(value, 1, CHART_MAX_ZOOM), 1);
    },
    dispose() { viewport.dispose(); layer.removeAttribute("data-star-map"); root.remove(); },
  };
  return map;
}
