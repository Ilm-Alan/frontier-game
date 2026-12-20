import type { EscLayer } from "../input/escape";

/**
 * - `row`: the window row down the left, two side by side: a person, the quest log, Character, Ship, Progress,
 *   Friends, a transporter, Trade, a jukebox.
 * - `centre`: the middle of the screen, one at a time: System, Settings, Feedback, the map.
 * - `own`: a place nothing shares, so it opens and closes by itself: the bags in their corner, loot and a shop, a
 *   popup over its window (Add friend), a race's briefing, a front-door card.
 */
export type WindowPlace = "row" | "centre" | "own";
export type SharedPlace = Exclude<WindowPlace, "own">;
/** The windows each shared place holds at once. */
const ROOM: Readonly<Record<SharedPlace, number>> = { row: 2, centre: 1 };

/** How a window stands under the rules: where, how it shuts, and Esc's step back out of it. */
export interface WindowStand {
  place: WindowPlace;
  close: () => void;
  /** One step back out of it for Esc: its innermost step first, else it closes (input/escape.ts EscLayer). */
  back: () => void;
  /** It opens beside the window that asks for it (the bags, for a shop or a trade): opened together, Esc backs out of that one first. */
  beside: boolean;
}
interface Standing extends WindowStand {
  /** When it opened, counted up from 1 across every window; 0 while shut. */
  since: number;
  /** It has stood in the page: taken out of it, it is forgotten (a scene's panel disposed, a HUD rebuilt). */
  attached: boolean;
  layer: EscLayer;
}
const standing = new Map<HTMLElement, Standing>();
/** `windowLayers`' list, made again only when a window comes or goes: it is read every frame. */
let layers: readonly EscLayer[] | null = null;
let opened = 0, syncing = false;
/** A window shows by its `hidden`, a `<dialog>` by its `open`: either changing is a window opened or shut. */
const watcher = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => syncWindows());
const shown = (root: HTMLElement) => root.isConnected !== false && (root.tagName === "DIALOG" ? root.hasAttribute("open") : !root.hidden);

/** Puts a window that can be shut under the rules (window-frame.ts calls this for every such window it builds). */
export function standWindow(root: HTMLElement, stand: WindowStand): void {
  standing.set(root, { ...stand, since: 0, attached: false, layer: { open: () => shown(root), back: stand.back } });
  layers = null;
  if (stand.place !== "own") watcher?.observe(root, { attributes: true, attributeFilter: ["hidden", "open"] });
}

/**
 * What Esc backs out of among the windows: every one that can be shut, each the same layer for as long as it stands.
 * Windows opened in the same look rank in this order (input/escape.ts), so one that opens beside another comes after it.
 */
export function windowLayers(): readonly EscLayer[] {
  if (!layers) {
    const windows = [...standing.values()];
    layers = [...windows.filter(window => !window.beside), ...windows.filter(window => window.beside)].map(window => window.layer);
  }
  return layers;
}

/**
 * Applies the places' rule now: in each, the windows open longest shut until it holds no more than its room. It runs
 * by itself whenever a window of a shared place opens or shuts; a layout about to measure the windows calls it first.
 */
export function syncWindows(): void {
  // A window the rule shuts comes back here; this pass has already counted it gone.
  if (syncing) return;
  syncing = true;
  try {
    const open: Record<SharedPlace, Standing[]> = { row: [], centre: [] };
    for (const [root, window] of standing) {
      if (root.isConnected === false) {
        if (window.attached) {
          standing.delete(root);
          layers = null;
        }
        continue;
      }
      window.attached = true;
      if (!shown(root)) window.since = 0;
      else {
        window.since ||= ++opened;
        if (window.place !== "own") open[window.place].push(window);
      }
    }
    for (const place of Object.keys(ROOM) as SharedPlace[]) {
      const here = open[place].sort((a, b) => a.since - b.since);
      for (const window of here.slice(0, Math.max(0, here.length - ROOM[place]))) {
        window.since = 0;
        window.close();
      }
    }
  } finally {
    syncing = false;
  }
}
