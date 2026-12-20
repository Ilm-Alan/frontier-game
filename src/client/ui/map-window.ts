import { CONTENT } from "../../shared/content";
import { WORLD_ID } from "../../shared/world";
import { MAP_CONTROLS, ZONE_MAP } from "./map-text";
import { h } from "../hud/dom";
import { markElement } from "../hud/marks";
import { windowFrame, type WindowFrame } from "../hud/window-frame";

/** What tells the two maps' windows apart; everything else about them is one window. */
export interface MapWindowSpec {
  /** The ground map's root id. */
  id?: string;
  /** The star map's root class: it can be built more than once (the gallery), so it has no id. */
  name?: string;
  /** The button that swaps to the other map. */
  switchLabel: string;
  chart: SVGSVGElement;
  close: () => void;
}

/** A map window's parts: the head's title and tools, and the chart it holds. */
export interface MapWindowParts {
  readonly frame: WindowFrame;
  readonly title: HTMLElement;
  readonly zoomOut: HTMLButtonElement;
  readonly zoomIn: HTMLButtonElement;
  readonly switchMap: HTMLButtonElement;
  readonly overview: HTMLButtonElement;
}

/**
 * The one map window the ground map (M on foot) and the star map are both built as, so swapping between them changes
 * the chart and the title, never the frame, the head or its tools. The caller places it and hears `close`.
 */
export function mapWindow(spec: MapWindowSpec): MapWindowParts {
  spec.chart.classList.add("map-chart");
  const button = (className: string, label: string, mark?: "minus" | "plus") => mark
    ? h(`button.btn.${className}`, { type: "button" }, h("span.mark-slot", null, markElement(mark)))
    : h(`button.btn.${className}`, { type: "button" }, label);
  const zoomOut = button("map-zoom-out", "", "minus"), zoomIn = button("map-zoom-in", "", "plus");
  const switchMap = button("map-switch", spec.switchLabel), overview = button("map-overview", MAP_CONTROLS.RESET_VIEW);
  const title = h("h2.map-title");
  const frame = windowFrame({
    tag: "div", id: spec.id, name: spec.name ? `${spec.name}.map-window` : "map-window", title: "Map", place: "centre",
    close: spec.close, head: [title],
    tools: h("div.map-controls", null, zoomOut, zoomIn, switchMap, overview), body: [spec.chart],
  });
  return { frame, title, zoomOut, zoomIn, switchMap, overview };
}

/** Whether a map window closed earlier in this task: the other map opening now is a swap, not a fresh open. */
let swapping = false;

/**
 * Shows or hides a map window. One map opening as the other closes takes its place at once: an open fade there would
 * flash the world through the gap between them.
 */
export function showMapWindow(root: HTMLElement, open: boolean) {
  if (open === !root.hidden) return;
  if (!open && !swapping) {
    swapping = true;
    queueMicrotask(() => { swapping = false; });
  }
  root.toggleAttribute("data-swapped", open && swapping);
  root.hidden = !open;
}

/** The zone map window (M): its head carries the title and the map's own controls, and it holds the chart. */
export interface MapWindow {
  readonly frame: WindowFrame;
  readonly svg: SVGSVGElement;
  readonly starMap: HTMLButtonElement;
}

/** Builds the window; the caller places it in the shell and hears `close`. */
export function createMapWindow(close: () => void): MapWindow {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.id = "zone-map";
  svg.setAttribute("class", "map-view");
  const { frame, title, switchMap } = mapWindow({ id: "map-panel", switchLabel: ZONE_MAP.STAR_MAP, chart: svg, close });
  title.textContent = CONTENT.zones[WORLD_ID]!.name;
  return { frame, svg, starMap: switchMap };
}
