// The zone map (M), with zoom and pan. It lays the station's whole hull on a chart grid, unexplored decks left dark
// plate, and draws over it the rooms and links this character has found (shared/discovery.ts), an arrow out through
// each doorway towards a place not found yet, their transporter pads (the ones the character has reached marked: beamed
// down to and respawned at) and the quest markers the HUD reports (hud/objectives.ts), and it follows the player every
// frame, open or shut. Markers and pings say what they are in the shared tooltip; no permanent room labels.
// Open ground lies under it all, charted as the plan charts decks (map-ground.ts): floor, walls, the shadow the sun never
// leaves and contour lines. An area once found is outlined under the pointer and named at the chart's head, a room's
// and open ground's alike, with nothing drawn for it otherwise; open ground's pads are marked, found or not, as the
// ground is seen whole. Travel is by beam; there is no map travel.
import type { MapPing, Vec3 } from "../../shared/protocol";
import type { ObjectiveMarker } from "../hud/objectives";
import { propBox, propSolid, roomBoxes, WORLD_ID, zoneGeometry, type RoomId } from "../../shared/world";
import { type Box } from "../../shared/ground";
import { terrainHeight, type Terrain } from "../../shared/terrain";
import { zoneSun } from "../../shared/station-sun";
import { CONTENT, type ZoneArea } from "../../shared/content";
import { doorTowards, placeAt, zonePlaces, type MapPlace } from "../../shared/discovery";
import { groundAreaAt, outlinesMeet } from "../../shared/ground-areas";
import { screenRect } from "../hud/dom";
import { getTooltip, type Tooltip } from "../hud/tooltip";
import { markElement } from "../hud/marks";
import { WORLD_NAMES } from "../hud/interaction";
import { symbolFor, type SymbolChoice } from "../hud/symbols";
import { createMapViewport } from "./map-viewport";
import { groundChart } from "./map-ground";
import { copyTable, say, template } from "../../shared/copy";
import { PING_LABEL } from "../view/markers";

const MAP_TIP = copyTable("map tip", "tooltip", {
  LEVEL: template((level: number) => `Level ${level}`, [5]),
  LEVELS: template((low: number, high: number) => `Levels ${low}–${high}`, [5, 6]),
});

const NS = "http://www.w3.org/2000/svg";
const floorTop = (box: Box) => box.center[1] + box.size[1] / 2;
/**
 * Metres between the chart grid's lines, fixed to the station so panning reads as moving over it: the finest that
 * leaves GRID_PX on screen between lines, so a view of a whole crater is not one haze of lines.
 */
const GRID_METRES = [5, 10, 25, 50, 100, 250, 500, 1000];
const GRID_PX = 8;
/** How far the hull plate reaches past each place's floor, in metres: its plating and walls' outer skin. */
const HULL_MARGIN = 0.7;
/** The closest zoom, against the whole zone framed. */
const MAX_ZOOM = 8;
/**
 * Metres across the longer side of the view a zone's map opens on, where its floor is wider: a station opens whole, and
 * open ground on the stretch round the player that holds a level's worth of places.
 */
const OPEN_VIEW = 600;
let nextMapId = 0;
/**
 * Map symbols: the shape carries the meaning, colour only repeats it. The player, objectives, contacts and pings are
 * the interface's marks (hud/marks.ts); the rest are paths unit-sized around the origin. CSS scales both to a constant
 * screen size through `--map-px`.
 */
const SYMBOL_PATHS = {
  ring: "M-.85 0 A.85 .85 0 1 0 .85 0 A.85 .85 0 1 0 -.85 0 Z",
  // An arrowhead out through a doorway (north, turned to face out), centred on the doorway so it stays on it at every zoom.
  exit: "M0 -.6 L.85 .6 L0 .25 L-.85 .6 Z",
} as const;
type Shape = keyof typeof SYMBOL_PATHS;

/**
 * What a symbol says under the pointer: its title names the mark itself, in the words it has in the world (a person's
 * name, an objective's call, a pad as its world tooltip names it), and a line under it says what it belongs to. Never
 * where it is: the chart's head names the area under the pointer. An area's title is its name, its line its levels.
 */
export interface MapTip {
  title: string;
  line?: string;
}

export function markerTip(marker: ObjectiveMarker): MapTip {
  if (marker.kind === "OBJECTIVE") return { title: marker.label, line: CONTENT.quests[marker.id.slice(0, marker.id.indexOf(":"))]?.name };
  return { title: CONTENT.npcs[marker.targetIds[0] ?? marker.id]?.name ?? marker.label };
}
/** A room or ground area's tooltip: its name, plus its level or level range when authored. */
export function areaTip(area: Pick<ZoneArea, "name" | "levels">): MapTip {
  if (!area.levels) return { title: area.name };
  const [low, high] = area.levels;
  return { title: area.name, line: low === high ? say(MAP_TIP, "LEVEL", low) : say(MAP_TIP, "LEVELS", low, high) };
}

function element<K extends keyof SVGElementTagNameMap>(name: K, attributes: Record<string, string>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}
function symbol(shape: Shape, className: string): SVGElement {
  return element("path", { d: SYMBOL_PATHS[shape], class: `map-symbol ${className}` });
}
/** A mark as a nested `<svg>` in map units (one per mark unit, 24 across), in a group CSS scales by `--map-px`. */
function mark(symbol: SymbolChoice, className: string): SVGGElement {
  const group = element("g", { class: `map-mark ${className}`, "data-role": symbol.role }), svg = markElement(symbol.mark);
  for (const key of ["x", "y"]) svg.setAttribute(key, "-12");
  for (const key of ["width", "height"]) svg.setAttribute(key, "24");
  group.append(svg);
  return group;
}
/** A group saying `tip` under the pointer (read by the map's tooltip). */
function tipped(group: SVGGElement, tip: MapTip) {
  group.setAttribute("data-tip", tip.title);
  if (tip.line) group.setAttribute("data-tip-line", tip.line);
  return group;
}
/** A symbol at `at`; one with a `tip` says it under the pointer, one without leaves the room under it to speak. */
function placed(at: readonly number[], child: SVGElement, tip?: MapTip) {
  const group = element("g", { transform: `translate(${at[0]} ${at[2]})` });
  if (tip) tipped(group, tip);
  group.append(child);
  return group;
}

/**
 * A station area's outline on the plan: its floors filled as one, and only their outer edge drawn, so a room and the
 * links it holds read as one place with no line across the doorways between them.
 */
function floorsOutline(floors: readonly MapPlace["floor"][]): SVGGElement {
  const fill = floors.map(f => `M${f.minX} ${f.minZ}H${f.maxX}V${f.maxZ}H${f.minX}Z`).join("");
  let edge = "";
  for (const f of floors) for (const side of [
    { across: true, at: f.minZ, from: f.minX, to: f.maxX, against: (o: typeof f) => o.maxZ === f.minZ },
    { across: true, at: f.maxZ, from: f.minX, to: f.maxX, against: (o: typeof f) => o.minZ === f.maxZ },
    { across: false, at: f.minX, from: f.minZ, to: f.maxZ, against: (o: typeof f) => o.maxX === f.minX },
    { across: false, at: f.maxX, from: f.minZ, to: f.maxZ, against: (o: typeof f) => o.minX === f.maxX },
  ]) {
    // The side, less the stretches where another of the floors lies against it.
    const draw = (from: number, to: number) => { edge += side.across ? `M${from} ${side.at}H${to}` : `M${side.at} ${from}V${to}`; };
    const against = floors.filter(o => o !== f && side.against(o)).map(o => side.across ? [o.minX, o.maxX] as const : [o.minZ, o.maxZ] as const);
    let start = side.from;
    for (const [low, high] of against.sort((p, q) => p[0] - q[0])) {
      if (high <= start || low >= side.to) continue;
      if (low > start) draw(start, low);
      start = Math.max(start, high);
    }
    if (start < side.to) draw(start, side.to);
  }
  const group = element("g", { class: "map-room-outline" });
  group.append(element("path", { d: fill, stroke: "none" }), element("path", { d: edge, fill: "none", "vector-effect": "non-scaling-stroke" }));
  return group;
}

export interface ZoneMap {
  /** A new character's map opens on its zone's opening view. */
  setCharacter(characterId: string | null): void;
  /** The zone drawn (Faraday's until set): its rooms, its shapes and its pads. */
  setZone(zoneId: string): void;
  /** Remembered geography has no local player, live objectives or party pings. */
  present(on: boolean): void;
  /** The player's feet and facing, and the markers to show (the same array until they change). */
  update(position: Vec3, facing: number, objectives: readonly ObjectiveMarker[]): void;
  /** Unexpired own and party pings, supplied by the HUD. */
  pings(pings: readonly MapPing[]): void;
  /** The pads this character has reached (CharacterView.padIds) in the zone drawn; the main pad always counts. */
  pads(ids: readonly string[]): void;
  /** What this character has found in the zone drawn (CharacterView.discoveries): the places the map draws. */
  discoveries(ids: readonly string[]): void;
  /** The room the player stood in at the last update; null between rooms or before any. */
  room(): RoomId | null;
  /**
 * Fits the view to the drawing's size now, as the map opens: its ResizeObserver does so only at the next frame,
 * after that frame's pointer moves have hit-tested the unfitted drawing.
   */
  fit(): void;
  /** Fits the view as the map opens, centred on the player where one stands in it, at the zoom left in this zone. */
  open(): void;
}

/** The map in its panel `controls`: zoom and pan (its buttons found there), every watched quest's rooms outlined, and marker tooltips. */
export function createMap(svg: SVGSVGElement, controls: HTMLElement, ping?: (position: Vec3) => void): ZoneMap {
  /**
   * The zone drawn: its rooms and links (each by its floor, with the area holding it), its places, their shapes,
   * outlines and pads, rebuilt by `setZone`.
   */
  let zoneId = "";
  let present = true;
  let rooms: { id: RoomId; key: string; floor: Box }[] = [];
  let places: readonly MapPlace[] = [];
  /** Each room's and link's drawing by its id, and the ones drawn (their area found). */
  const layers = new Map<string, SVGGElement>();
  let found: ReadonlySet<string> = new Set();
  let shown = new Set<string>();
  type Room = (typeof rooms)[number];
  const over = (room: Room, x: number, z: number) =>
    Math.abs(x - room.floor.center[0]) <= room.floor.size[0] / 2 && Math.abs(z - room.floor.center[2]) <= room.floor.size[2] / 2;
  /** The room the player stands in: the highest floor under their feet. */
  function roomAt(position: readonly number[]): Room | undefined {
    let found: Room | undefined;
    for (const room of rooms) {
      if (floorTop(room.floor) > position[1]! + 0.5 || !over(room, position[0]!, position[2]!)) continue;
      if (!found || floorTop(room.floor) > floorTop(found.floor)) found = room;
    }
    return found;
  }
  const title = controls.querySelector<HTMLElement>(".map-title");
  // Open ground under everything (map-ground.ts), each part one path; their data is set per zone, empty for a zone
  // without it. The shadow, contours and crags are clipped to the floor, and the floor's edge, the rim's foot, is drawn
  // over them as one wall line, as a room's edge is.
  const floorId = `ground-map-floor-clip-${++nextMapId}`;
  const groundPath = (className: string) => element("path", { class: className, "fill-rule": "evenodd" });
  const floorClip = element("clipPath", { id: floorId });
  const floorOutline = groundPath("");
  floorClip.append(floorOutline);
  const groundFloor = groundPath("map-ground-floor");
  const clipped = element("g", { "clip-path": `url(#${floorId})` });
  const groundShadow = groundPath("map-ground-shadow"), contours = groundPath("map-contour"), majorContours = groundPath("map-contour map-contour-major");
  const groundWalls = groundPath("map-ground-wall"), groundGlass = groundPath("map-ground-glass");
  // Contours over the crags, so a mountain reads by its lines as the rest of the ground does; glass lies level, over
  // its own hollow's lines.
  clipped.append(groundShadow, groundWalls, contours, majorContours, groundGlass);
  const rimLine = groundPath("map-ground-rim");
  const groundLayer = element("g", { class: "map-ground" });
  groundLayer.append(floorClip, groundFloor, clipped, rimLine);
  svg.append(groundLayer);
  /** The zone's height grid, or undefined for a station's rooms alone. */
  let ground: Terrain | undefined;
  // The station's hull, found or not, under everything else: edges first, then plates, so overlaps merge into one outline.
  const hull = element("g", { class: "map-hull" });
  svg.append(hull);
  const drawing = element("g", { class: "map-places" });
  svg.append(drawing);
  const exits = element("g", {});
  svg.append(exits);
  /** Each area's outline on a station's plan, by area: its rooms and links as one place, shown while hovered or tracked. */
  const outlines = new Map<string, SVGGElement>();
  // Open ground's areas, each its outline with the places cut out of it, drawn only while the pointer is over a found
  // one, as a room's outline is: nothing marks them otherwise. Kept on the floor, never past the rim.
  const regionLayer = element("g", { class: "map-regions", "clip-path": `url(#${floorId})` });
  svg.append(regionLayer);
  const regions = new Map<string, SVGPathElement>();
  /** The areas of open ground (anchored on no room's floor): their pads marked, found or not, and their names said under the pointer once found. */
  let groundAreas: readonly ZoneArea[] = [];
  let openAreas = new Set<string>();
  const outlineOf = (id: string): SVGElement => outlines.get(id) ?? regions.get(id)!;
  const pads = element("g", {});
  svg.append(pads);
  let reachedPads: readonly string[] = [];
  let currentRoom: RoomId | null = null;
  /** The areas holding tracked work, outlined. */
  const trackedPlaces = new Set<string>();
  /** Each station area's outline, wearing `tracked` where tracked work stands in it. */
  const markTracked = (on: boolean) => {
    for (const [id, outline] of outlines) outline.classList.toggle("map-room-tracked", on && trackedPlaces.has(id));
  };
  const markers = element("g", {});
  svg.append(markers);
  const pingLayer = element("g", { class: "map-pings" });
  svg.append(pingLayer);
  let lastPings: readonly MapPing[] | null = null;
  // On top, but deaf to the pointer, so it never blocks what stands under it.
  const player = element("g", { class: "map-you" });
  player.append(mark(symbolFor("self", "YOU"), "map-player"));
  svg.append(player);

  const areaLabel = element("g", { class: "map-area-label" });
  const areaName = element("text", { class: "map-area-name", y: "30" }), areaLevels = element("text", { class: "map-area-levels", y: "50" });
  areaLabel.append(areaName, areaLevels);
  svg.append(areaLabel);
  const floorFillId = `ground-map-floor-${++nextMapId}`;
  const defs = element("defs", {});
  const floorFill = element("linearGradient", { id: floorFillId, x1: "0", y1: "0", x2: "0", y2: "1" });
  floorFill.append(element("stop", { offset: "0", class: "map-floor-light" }), element("stop", { offset: "1", class: "map-floor-shade" }));
  defs.append(floorFill);
  svg.append(defs);
  svg.style.setProperty("--map-floor-fill", `url(#${floorFillId})`);
  const bounds = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };

  /** Lays the zone's whole hull; draws each place's deck, walls at walking height and quiet prop footprints; then its outlines and pads. */
  function drawZone(id: string) {
    zoneId = id;
    if (title) title.textContent = CONTENT.zones[id]!.name;
    const geometry = zoneGeometry(id);
    places = zonePlaces(id);
    rooms = geometry.layouts.map(({ id: room, boxPrefix }) =>
      ({ id: room as RoomId, key: places.find(place => place.id === room)!.key, floor: geometry.boxes.find(box => box.id === `${boxPrefix}-floor`)! }));
    const plates = (className: string) => places.map(({ floor }) => element("rect", {
      x: String(floor.minX - HULL_MARGIN), y: String(floor.minZ - HULL_MARGIN), class: className,
      width: String(floor.maxX - floor.minX + 2 * HULL_MARGIN), height: String(floor.maxZ - floor.minZ + 2 * HULL_MARGIN),
    }));
    hull.replaceChildren(...plates("map-hull-edge"), ...plates("map-hull-plate"));
    ground = geometry.world.terrain;
    drawGround(id);
    // The view frames the places, and open ground's floor: the rock beyond its rim is never drawn, so never framed.
    const frame = [...places.map(place => place.floor), ...ground ? [groundChart(id, ground, zoneSun(id)).bounds] : []];
    bounds.minX = frame.length ? Math.min(...frame.map(floor => floor.minX)) - 3 : 0;
    bounds.maxX = frame.length ? Math.max(...frame.map(floor => floor.maxX)) + 3 : 0;
    bounds.minZ = frame.length ? Math.min(...frame.map(floor => floor.minZ)) - 3 : 0;
    bounds.maxZ = frame.length ? Math.max(...frame.map(floor => floor.maxZ)) + 3 : 0;
    layers.clear();
    for (const layout of geometry.layouts) {
      const layer = element("g", {});
      // A plan cuts through the walls, not their headers: projecting every height seals doors and paints over glass.
      const cutHeight = layout.floor.y + 1.5;
      layer.append(...roomBoxes({ ...layout, props: [] }).filter(box => box.kind === "FLOOR"
        || (box.center[1] - box.size[1] / 2 <= cutHeight && floorTop(box) > cutHeight)).map(box => element("rect", {
        x: String(box.center[0] - box.size[0] / 2), y: String(box.center[2] - box.size[2] / 2),
        width: String(box.size[0]), height: String(box.size[2]), class: `map-${box.kind.toLowerCase()}`,
      })));
      for (const slot of layout.props) {
        if (!slot.collides) continue;
        if (!propSolid(slot)) {
          const box = propBox(slot, "WALL");
          layer.append(element("rect", {
            x: String(box.center[0] - box.size[0] / 2), y: String(box.center[2] - box.size[2] / 2),
            width: String(box.size[0]), height: String(box.size[2]), class: "map-wall",
          }));
        } else {
          layer.append(element("rect", {
            x: String(-slot.footprint[0] / 2), y: String(-slot.footprint[2] / 2),
            width: String(slot.footprint[0]), height: String(slot.footprint[2]), class: "map-prop",
            transform: `translate(${slot.at[0]} ${slot.at[2]}) rotate(${-slot.yaw * 180 / Math.PI})`,
          }));
        }
      }
      layers.set(layout.id, layer);
    }
    outlines.clear();
    for (const place of places) if (!outlines.has(place.key))
      outlines.set(place.key, floorsOutline(places.filter(other => other.key === place.key).map(other => other.floor)));
    currentRoom = null;
    lit = null;
    lastX = NaN;
    reveal();
    renderView();
  }
  /**
   * Open ground under the hull: its chart, made once for the zone, and its areas' hover outlines, each with the places
   * lying inside it (the innermost that holds them) cut out. A zone without open ground has none.
   */
  function drawGround(id: string) {
    groundAreas = ground ? (CONTENT.zones[id]?.areas ?? []).filter(area => !placeAt(places, area.anchor)) : [];
    openAreas = new Set(groundAreas.map(area => area.id));
    const outlined = groundAreas.filter(area => area.outline), ring = (area: ZoneArea) => `M${area.outline!.join("L")}Z`;
    regions.clear();
    for (const area of outlined) {
      const holes = outlined.filter(inner => {
        if (inner === area || outlinesMeet(inner.outline!, area.outline!) !== "INSIDE") return false;
        // Cut out only where this is the innermost place holding it: nothing between them.
        return !outlined.some(between => between !== area && between !== inner
          && outlinesMeet(inner.outline!, between.outline!) === "INSIDE" && outlinesMeet(between.outline!, area.outline!) === "INSIDE");
      });
      regions.set(area.id, element("path", { class: "map-room-outline", "fill-rule": "evenodd", d: [area, ...holes].map(ring).join("") }));
    }
    regionLayer.replaceChildren(...regions.values());
    const chart = ground && groundChart(id, ground, zoneSun(id));
    for (const [path, data] of [[floorOutline, chart?.floor], [groundFloor, chart?.floor], [rimLine, chart?.floor], [groundShadow, chart?.shadow],
      [contours, chart?.contours], [majorContours, chart?.majorContours], [groundWalls, chart?.walls], [groundGlass, chart?.glass]] as const) {
      if (data) path.setAttribute("d", data);
      else path.removeAttribute("d");
    }
  }
  /**
   * Draws the places found over the hull, the rest left dark plate: their shapes, outlines and pads, an arrow out
   * through every doorway that leads somewhere not found yet, and the markers again (one may now stand in a drawn place
   * rather than at its doorway). The view frames the whole hull.
   */
  function reveal() {
    shown = new Set(places.filter(place => found.has(place.key)).map(place => place.id));
    drawing.replaceChildren(...places.filter(place => shown.has(place.id)).map(place => layers.get(place.id)!),
      ...[...outlines].filter(([key]) => found.has(key)).map(([, outline]) => outline));
    exits.replaceChildren(...places.filter(place => shown.has(place.id)).flatMap(place => place.doors.filter(door => !shown.has(door.to)).map(door => {
      const outward = Math.atan2(-door.inward[0], door.inward[1]) * 180 / Math.PI;
      const drawn = element("g", { transform: `translate(${door.at[0]} ${door.at[1]}) rotate(${outward})` });
      drawn.append(symbol("exit", "map-exit"));
      return drawn;
    })));
    if (lit && !found.has(lit)) light(null);
    drawPads();
    lastObjectives = null;
  }
  function drawPads() {
    pads.replaceChildren(...(CONTENT.zones[zoneId]?.pads ?? []).filter(pad => found.has(pad.area) || openAreas.has(pad.area)).map((pad) => {
      const reached = !!pad.main || reachedPads.includes(pad.id);
      const drawn = placed(pad.position, mark(symbolFor("activity", "TRANSPORTER"), "map-transporter"), { title: WORLD_NAMES.PAD });
      drawn.setAttribute("class", "map-pad");
      drawn.setAttribute("data-reached", String(reached));
      drawn.prepend(symbol("ring", "map-pad-edge"), symbol("ring", "map-pad-ring"));
      return drawn;
    }));
  }
  // The view: `units` metres per CSS pixel of the drawing, the view's corner and size in metres.
  let width = 0, height = 0, units = 1, baseUnits = 1;
  /** The zoom against the whole zone framed; until chosen for the zone, the first view picks the opening one (OPEN_VIEW). */
  let zoom = 1, zoomChosen = false;
  let characterId: string | null = null;
  let centerX = (bounds.minX + bounds.maxX) / 2, centerZ = (bounds.minZ + bounds.maxZ) / 2;
  let viewX = 0, viewZ = 0;
  const zoomIn = controls.querySelector<HTMLButtonElement>(".map-zoom-in");
  const zoomOut = controls.querySelector<HTMLButtonElement>(".map-zoom-out");
  const resetButton = controls.querySelector<HTMLButtonElement>(".map-overview");
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

  function renderView() {
    if (!width || !height) return;
    baseUnits = Math.max((bounds.maxX - bounds.minX) / Math.max(1, width - 32), (bounds.maxZ - bounds.minZ) / Math.max(1, height - 32));
    if (!zoomChosen) {
      zoom = clamp(baseUnits * Math.max(width, height) / OPEN_VIEW, 1, MAX_ZOOM);
      zoomChosen = true;
    }
    units = baseUnits / zoom;
    const viewWidth = width * units, viewHeight = height * units;
    const boundCenter = (center: number, min: number, max: number, span: number) =>
      span >= max - min ? (min + max) / 2 : clamp(center, min + span / 2, max - span / 2);
    centerX = boundCenter(centerX, bounds.minX, bounds.maxX, viewWidth);
    centerZ = boundCenter(centerZ, bounds.minZ, bounds.maxZ, viewHeight);
    viewX = centerX - viewWidth / 2;
    viewZ = centerZ - viewHeight / 2;
    svg.setAttribute("viewBox", `${viewX} ${viewZ} ${viewWidth} ${viewHeight}`);
    svg.style.setProperty("--map-px", String(units));
    areaLabel.setAttribute("transform", `translate(${centerX} ${viewZ}) scale(${units})`);
    paintGrid(viewX, viewZ, units);
    if (zoomIn) zoomIn.disabled = zoom >= MAX_ZOOM;
    if (zoomOut) zoomOut.disabled = zoom <= 1;
    // Fully zoomed out the whole station fits, centred, so that view is the one Reset view returns to.
    if (resetButton) resetButton.disabled = zoom <= 1;
  }
  /** Aligns the CSS chart grid with the station's metres: `left`/`top` are the metres at the drawing's corner. */
  function paintGrid(left: number, top: number, perPixel: number) {
    const size = (GRID_METRES.find(metres => metres / perPixel >= GRID_PX) ?? GRID_METRES.at(-1)!) / perPixel;
    svg.style.setProperty("--chart-grid", `${size}px`);
    svg.style.setProperty("--chart-grid-x", `${(-left / perPixel) % size}px`);
    svg.style.setProperty("--chart-grid-y", `${(-top / perPixel) % size}px`);
  }
  function changeZoom(next: number, x = width / 2, y = height / 2) {
    const previous = zoom;
    zoom = clamp(next, 1, MAX_ZOOM);
    const nextUnits = baseUnits / zoom;
    if (previous !== zoom) {
      centerX += (x - width / 2) * (units - nextUnits);
      centerZ += (y - height / 2) * (units - nextUnits);
      renderView();
    }
  }
  /** Fully zoomed out, the whole zone framed. */
  function overview() {
    zoom = 1;
    zoomChosen = true;
    centerX = (bounds.minX + bounds.maxX) / 2;
    centerZ = (bounds.minZ + bounds.maxZ) / 2;
    renderView();
  }
  /** The view a zone's map opens on (OPEN_VIEW), chosen afresh; the zoom then stays as left until the zone changes. */
  function openingView() {
    zoomChosen = false;
    centerX = (bounds.minX + bounds.maxX) / 2;
    centerZ = (bounds.minZ + bounds.maxZ) / 2;
    renderView();
  }

  let tooltip: Tooltip | null = null;
  let tipStamp = "";
  let tipTarget: Element | null = null;
  /** The pointer over the map (client px) while it is there and not dragging; the area it lights and names. */
  let pointer: { x: number; y: number } | null = null;
  let lit: string | null = null;
  function light(id: string | null) {
    if (id === lit) return;
    if (lit) outlineOf(lit).classList.remove("map-room-hover");
    lit = id;
    const said = id ? areaTip(CONTENT.zones[zoneId]!.areas.find(area => area.id === id)!) : null;
    areaName.textContent = said?.title ?? "";
    areaLevels.textContent = said?.line ?? "";
    if (id) outlineOf(id).classList.add("map-room-hover");
  }
  /** Where client point (x, y) falls on the drawing, in CSS px from its corner. */
  function pixel(x: number, y: number) {
    const rect = screenRect(svg);
    return { x: (x - rect.left) * width / (rect.width || 1), y: (y - rect.top) * height / (rect.height || 1) };
  }
  /** Clicks use the displayed SVG bounds, including HUD zoom. */
  function placePing(event: MouseEvent) {
    if (!present || !ping || (event.button !== 0 && event.button !== 2) || !Number.isFinite(lastY)) return;
    fit();
    const rect = screenRect(svg);
    if (!rect.width || !rect.height) return;
    const point = pixel(event.clientX, event.clientY);
    const x = viewX + point.x * units, z = viewZ + point.y * units;
    // Anywhere on the map, floor or not: on open ground the ping stands on it, off every floor elsewhere level with the player.
    const place = places.find(({ floor }) => x >= floor.minX && x <= floor.maxX && z >= floor.minZ && z <= floor.maxZ);
    ping([x, place?.floor.y ?? (ground ? terrainHeight(ground, x, z) : lastY), z]);
  }
  /** Says what is under the pointer: a symbol in the tooltip beside it, and the found area it is over at the chart's head; nothing beyond the station. */
  function showTip() {
    const hit = pointer && document.elementFromPoint(pointer.x, pointer.y);
    // A pointer no longer over the drawing (the map closed under it) is let go.
    if (!pointer || !hit || !svg.contains(hit)) {
      pointer = null;
      tooltip?.hide(svg);
      return light(null);
    }
    const node = hit.closest("[data-tip]");
    const at = pixel(pointer.x, pointer.y), x = viewX + at.x * units, z = viewZ + at.y * units;
    // On a room or link, the area holding it; off every room, the area of open ground there. Found, it is named and outlined.
    const room = rooms.find((candidate) => shown.has(candidate.id) && over(candidate, x, z));
    const area = room ? CONTENT.zones[zoneId]?.areas.find((candidate) => candidate.id === room.key) : ground ? groundAreaAt(groundAreas, x, z) : null;
    light(area && found.has(area.id) ? area.id : null);
    if (!node) {
      tooltip?.hide(svg);
      return;
    }
    const title = node.getAttribute("data-tip")!, line = node.getAttribute("data-tip-line");
    const stamp = `${title}\n${line ?? ""}`;
    if (stamp === tipStamp && node === tipTarget && tooltip?.showing === svg) return;
    tipTarget = node;
    tipStamp = stamp;
    (tooltip ??= getTooltip()).show(svg, { art: null, title, tone: "common", lines: line ? [{ text: line, tone: "muted" }] : [] }, node);
  }
  const panTo = (x: number, z: number) => {
    centerX = x; centerZ = z;
    renderView();
    showTip();
  };
  createMapViewport(svg, {
    zoomIn, zoomOut, overview: resetButton,
    zoomStep: 1.4,
    beginDrag() {
      const startX = centerX, startZ = centerZ;
      return (x, y) => {
        const rect = screenRect(svg);
        panTo(startX + x * width / (rect.width || 1) * units, startZ + y * height / (rect.height || 1) * units);
      };
    },
    zoom(factor, anchor) {
      const at = anchor && pixel(anchor.x, anchor.y);
      changeZoom(zoom * factor, at?.x, at?.y);
      showTip();
    },
    resetView() { overview(); showTip(); },
    hover(event) {
      pointer = event ? { x: event.clientX, y: event.clientY } : null;
      showTip();
    },
    click: placePing,
  });
  /** Fits the view to the drawing's size in its own CSS px; nothing while it has none (its panel shut). */
  function fit() {
    const { clientWidth, clientHeight } = svg;
    if (!clientWidth || !clientHeight || (clientWidth === width && clientHeight === height)) return;
    width = clientWidth;
    height = clientHeight;
    renderView();
  }
  new ResizeObserver(fit).observe(svg);

  let lastObjectives: readonly ObjectiveMarker[] | null = null;
  let lastX = NaN, lastY = NaN, lastZ = NaN, lastFacing = NaN;
  /** Each pin shown where its marker stands, and where it was drawn: a walking contact's moves with them (hud/objectives.ts). */
  let pins: { group: SVGElement; marker: ObjectiveMarker; x: number; z: number }[] = [];
  /**
 * Where the map shows a marker, or null for none: where it stands in a drawn place (or off every floor); at the
 * nearest drawn doorway towards it when it stands in a place not found yet, except a giver's offer, which exploring finds.
   */
  function shownAt(marker: ObjectiveMarker): { at: readonly number[]; beyond: boolean } | null {
    const at = marker.position, place = placeAt(places, at);
    if (!place || shown.has(place.id)) return { at, beyond: false };
    if (marker.contactState === "OFFER") return null;
    const door = doorTowards(places, other => shown.has(other.id), place, [at[0], at[2]]);
    return door && { at: [door[0], at[1], door[1]], beyond: true };
  }
  drawZone(WORLD_ID);
  return {
    setCharacter(id) {
      if (id === characterId) return;
      characterId = id;
      openingView();
    },
    fit,
    open() {
      fit();
      // A zoomed view opens on the player, never on the zone's middle or wherever it was last left: on open ground
      // the middle can lie a kilometre off. Fully zoomed out the whole zone fits, so this changes nothing there.
      if (!present || !Number.isFinite(lastX)) return;
      centerX = lastX;
      centerZ = lastZ;
      renderView();
    },
    present(on) {
      present = on;
      markTracked(on);
      for (const group of [player, markers, pingLayer]) group.style.display = on ? "" : "none";
      if (!on) {
        lastPings = null;
        pingLayer.replaceChildren();
        pointer = null;
        tooltip?.hide(svg);
      }
    },
    setZone(id) {
      if (id === zoneId) return;
      drawZone(id);
      lastPings = null;
      pingLayer.replaceChildren();
      openingView();
    },
    update(position, facing, objectives) {
      const changedObjectives = objectives !== lastObjectives;
      if (changedObjectives) {
        lastObjectives = objectives;
        trackedPlaces.clear();
        pins = [];
        markers.replaceChildren(...objectives.flatMap((marker) => {
          const { kind, contactState, tracked } = marker, where = shownAt(marker);
          if (!where) return [];
          if (tracked && !where.beyond) {
            const room = roomAt(where.at)?.key;
            if (room) trackedPlaces.add(room);
          }
          const shape = kind === "CONTACT"
            ? mark(symbolFor("quest", contactState!), `map-marker-contact${contactState === "INCOMPLETE" ? " map-marker-incomplete" : contactState === "READY" ? " map-marker-ready" : ""}`)
            : mark(symbolFor("quest", "OBJECTIVE"), "map-objective");
          shape.setAttribute("data-work", marker.work ?? "QUEST");
          const group = placed(where.at, shape, markerTip(marker));
          if (tracked) group.prepend(symbol("ring", "map-tracked-ring"));
          if (!where.beyond) pins.push({ group, marker, x: where.at[0]!, z: where.at[2]! });
          return [group];
        }));
      }
      for (const pin of pins) {
        const [x, , z] = pin.marker.position;
        if (x === pin.x && z === pin.z) continue;
        pin.group.setAttribute("transform", `translate(${x} ${z})`);
        pin.x = x;
        pin.z = z;
      }
      const moved = position[0] !== lastX || position[1] !== lastY || position[2] !== lastZ;
      if (moved) currentRoom = roomAt(position)?.id ?? null;
      if (changedObjectives) markTracked(true);
      if (moved || facing !== lastFacing) {
        // SVG x is station-local x and SVG y is station-local z; −y stays deck-up, not astronomical north.
        player.setAttribute("transform", `translate(${position[0]} ${position[2]}) rotate(${180 - facing * 180 / Math.PI})`);
        lastX = position[0]; lastY = position[1]; lastZ = position[2]; lastFacing = facing;
      }
      // What lies under a still pointer changes as the markers move; the player's arrow is deaf to it.
      if (pointer && changedObjectives) showTip();
    },
    pads(ids) {
      reachedPads = ids;
      drawPads();
    },
    pings(pings) {
      if (!present) return;
      if (pings === lastPings) return;
      lastPings = pings;
      pingLayer.replaceChildren(...pings.filter(ping => ping.zoneId === zoneId).map(ping => {
        const drawn = placed(ping.position, mark(symbolFor("call", "PING"), "map-ping"), { title: say(PING_LABEL, "OF", ping.fromName) });
        // The pulse's widest reach, unseen: the group's bounds hold still, so its tooltip and hover area don't pulse.
        drawn.prepend(element("rect", { class: "map-ping-reach", x: "-12", y: "-12", width: "24", height: "24" }));
        return drawn;
      }));
    },
    discoveries(ids) {
      found = new Set(ids);
      reveal();
      if (pointer) showTip();
    },
    room: () => currentRoom,
  };
}
