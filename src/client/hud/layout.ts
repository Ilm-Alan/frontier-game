import "./layout.css";
import { carrying } from "./carry";
import { cssZoom, fitProse, rectIn, setStyle, zoomToFit } from "./dom";
import { COVER_ATTRIBUTES, sceneShows } from "../visibility";

let settleCurrent: (() => void) | undefined;
/** Run the current HUD layout synchronously. */
export function layoutHudNow() { settleCurrent?.(); }

const selectors = [
  ".ground-hud:not(.space-target) > .top-left", ".ground-hud > .top-centre > *", ".ground-hud > .above-footer > *",
  ".space-target-frame", ".bottom-centre", ".decor-dock", ".xp-bar", ".hud-tracker-rail",
  "#chat-panel", "#party-frames", "#buttons", "#notice", ".party-prompt", "#touch-stick", "#touch-pad", "#touch-menu-button", "#touch-actions",
  ".panel-dock > .panel", "#shell > .panel:not(#settings-panel, #feedback-panel, #friend-add-panel, #map-panel)",
  ".sh-heading", ".sh-flight", ".fh-defense", ".space-bar",
  ".rc-run", ".sh-prompts", ".hl-card",
  ".rc-flash", ".rc-card", ".cabin-prompt", ".tutorial-goal", "#dev-layer > .dev-bar",
].join(",");
/** The window row's clearance from the frames above it and the menu buttons below, in the layout's px. */
const WINDOW_GAP = 12;
/** Preferred minimum window-row height in layout pixels; may overlap Comms to reach it. */
const WINDOW_ROW_MIN = 440;
/** The goal line's and the prompt's rows over the footer, with their gaps, in layout px: what tall bags stand clear of. */
const FLOATS_ROOM = 88;
/**
 * The top-left frames' band, in layout px: the self frame's name and shields (24 px rows), two resource rows (20 px,
 * 6 px apart) and one row of 30 px buff chips, 4 px apart. The self frame is this tall whatever it shows
 * (`--hud-frame-band`, layout.css), so the party frames under it and the window row never move: further buffs or
 * resources and a target's statuses or cast run on past it, over the party frames and under the windows.
 */
const FRAME_BAND = 136;
/** The band's buff row and the gap over it, in layout px: an open window stands over it, the buffs behind. */
const BUFF_ROW = 34;
/**
 * Projected overlays (tutorial cues, nameplates and world markers, helm markers and speech, combat floats) stand over
 * the HUD outside its flow: what appears, hides or restyles in them never moves it, so it never lays the HUD out again.
 */
const OVERLAYS = ".tutorial-layer, #world-markers, .combat-text, .sh-markers, .sh-speech";

/** A stretch of footer the window row keeps clear of: its top and left edge, in the layout's px. */
interface Footer { top: number; left: number }
/**
 * The footer's boxes as the stretches the window row clears, left to right: boxes over one another (the ability bar on
 * the XP bar) are one stretch, as tall as its tallest, and boxes side by side are stretches of their own.
 */
function footersOf(boxes: readonly DOMRect[]): Footer[] {
  const footers: (Footer & { right: number })[] = [];
  for (const box of [...boxes].sort((a, b) => a.left - b.left)) {
    const last = footers.at(-1);
    if (last && box.left <= last.right) {
      last.top = Math.min(last.top, box.top);
      last.right = Math.max(last.right, box.right);
    } else footers.push({ top: box.top, left: box.left, right: box.right });
  }
  return footers;
}

/**
 * A bar's rows never wrap (bar-slot.ts BAR_COLUMNS): where the band is narrower than its widest row, the rows shrink
 * whole. The arc in the right thumb's corner places its own tiles (input/touch.css) and is never shrunk.
 */
function fitBarRows(rows: HTMLElement, arc: boolean) {
  setStyle(rows, "zoom", "");
  if (arc) return;
  let widest = 0;
  for (const row of rows.children) {
    if (!(row instanceof HTMLElement) || row.hidden) continue;
    const tiles = [...row.children].filter((tile): tile is HTMLElement => tile instanceof HTMLElement && !tile.hidden);
    const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
    widest = Math.max(widest, tiles.reduce((sum, tile) => sum + tile.offsetWidth, 0) + gap * Math.max(0, tiles.length - 1));
  }
  const zoom = widest > 0 ? Math.min(1, rows.clientWidth / widest) : 1;
  if (zoom < 1) setStyle(rows, "zoom", String(+zoom.toFixed(4)));
}
/**
 * Wrapped text keeps its box at the full width it was offered, its lines short of one edge, so the box centres but its
 * words do not. Narrow the box to its longest line.
 */
function hugLines(text: HTMLElement) {
  text.style.removeProperty("width");
  if (!text.checkVisibility()) return;
  const range = document.createRange();
  range.selectNodeContents(text);
  const lines = [...range.getClientRects()];
  if (lines.length < 2) return;
  const width = (Math.max(...lines.map(line => line.right)) - Math.min(...lines.map(line => line.left))) / cssZoom(text);
  text.style.setProperty("width", `${Math.ceil(width)}px`);
}
/** A window's buttons standing over the foot of the scroller that ends it (hud.css), and that scroller. */
const FLOATING_FOOT = ".conversation-main > .panel-foot, .panel:has(> .hud-panel-body > [data-scroll]:last-child) > .panel-foot";
/**
 * The scroller under floating buttons makes room below its last line only when something it shows would otherwise lie
 * under a button: a list that runs past the window, or a line or picture in a button's corner. Content that fits
 * beside the buttons keeps no room, so it shows no scrollbar.
 */
function clearFoot(foot: HTMLElement) {
  const owner = foot.parentElement!;
  const scroller = owner.querySelector<HTMLElement>(owner.matches(".conversation-main") ? "[data-scroll]" : ":scope > .hud-panel-body > [data-scroll]:last-child");
  if (!scroller) return;
  const top = scroller.scrollTop;
  scroller.removeAttribute("data-foot-room");
  const buttons = [...foot.children].map(button => button.getBoundingClientRect());
  const under = (box: DOMRect) => box.width > 0 && box.height > 0
    && buttons.some(button => box.left < button.right && box.right > button.left && box.top < button.bottom && box.bottom > button.top);
  let room = scroller.scrollHeight > scroller.clientHeight + 1;
  // What the scroller shows: each line of its text, and each box that holds no text (a picture, an icon).
  const range = document.createRange(), walker = document.createTreeWalker(scroller, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node && !room; node = walker.nextNode()) {
    if (node instanceof Text) {
      if (!node.data.trim()) continue;
      range.selectNodeContents(node);
      room = [...range.getClientRects()].some(under);
    } else if (!(node as Element).childElementCount && !node.textContent!.trim()) room = under((node as Element).getBoundingClientRect());
  }
  if (!room) return;
  scroller.setAttribute("data-foot-room", "");
  scroller.scrollTop = top;
}

type WindowSlot = "windows" | "windows-centre";
type Slot = "left-top" | "left-units" | "left-bottom" | "centre-top" | "centre-notice" | "centre-bottom" | "centre-frames" | "above-footer" | "right-body" | "thumbs" | "touch-corner" | "touch-menu" | WindowSlot;
const WINDOW_SLOTS: readonly WindowSlot[] = ["windows", "windows-centre"];
/** A window of the centre place (hud/windows.ts) stands centred; the row's stack from the left. */
function windowSlot(element: HTMLElement): WindowSlot {
  return element.dataset.window === "centre" ? "windows-centre" : "windows";
}
interface Region {
  element: HTMLElement;
  owner: HTMLElement;
  context: HTMLElement;
  source: HTMLElement | null;
  dock: boolean;
  fitKey?: string;
}

/**
 * CSS owns sizes. JS preserves scene ownership, places the window row and centres the centre column on the screen
 * between unequal rails. Crowded windows overlap without closing or displacing their neighbours offscreen.
 */
export function mountHudLayout(fitDock: () => void, centred: () => boolean) {
  const root = document.createElement("div");
  root.className = "hud-layout";
  root.style.setProperty("--hud-frame-band", `${FRAME_BAND}px`);
  const slots = {} as Record<Slot, HTMLElement>;
  for (const side of ["left", "centre", "right"] as const) {
    const column = document.createElement("div");
    column.className = `hud-column hud-column-${side}`;
    root.append(column);
    for (const part of side === "right" ? ["body"] : ["top", "bottom"]) {
      const slot = document.createElement("div");
      const name = `${side}-${part}` as Slot;
      slot.dataset.hudSlot = name;
      column.append(slot);
      slots[name] = slot;
    }
  }
  const units = document.createElement("div");
  units.dataset.hudSlot = "left-units";
  slots["left-top"].append(units);
  slots["left-units"] = units;
  // The surfaces that float over the footer stand in one stack hung from its top edge (layout.css), never over one another.
  const aboveFooter = document.createElement("div");
  aboveFooter.dataset.hudSlot = "above-footer";
  slots["centre-bottom"].append(aboveFooter);
  slots["above-footer"] = aboveFooter;
  // With centred unit frames, your frame and your target's stand side by side in one band over the ability bar (layout.css).
  const centreFrames = document.createElement("div");
  centreFrames.dataset.hudSlot = "centre-frames";
  slots["centre-bottom"].append(centreFrames);
  slots["centre-frames"] = centreFrames;
  // The tall layout's own rows (layout.css): what hangs from the instruments' band in the wide one (Feedback, Discovery,
  // an invitation) hangs under Comms and the tracker instead, over the open view; and last the stick and the pad of a
  // game played by touch, a corner each. Played by touch, the right thumb's corner holds the pad and, round it, the
  // ability bar's arc (input/touch.css): on the right rail's floor, or at the end of the tall layout's thumbs' row. The
  // menu its opener opens (input/touch.ts) holds the menu buttons, the XP bar and the scene's own actions, over the opener.
  for (const name of ["centre-notice", "thumbs", "touch-corner", "touch-menu"] as const) {
    const slot = document.createElement("div");
    slot.dataset.hudSlot = name;
    root.append(slot);
    slots[name] = slot;
  }
  // Windows share a top edge and stack from the left; the menu uses its own centred slot.
  // All window slots draw above the rest of the HUD.
  for (const name of WINDOW_SLOTS) {
    const slot = document.createElement("div");
    slot.dataset.hudSlot = name;
    root.append(slot);
    slots[name] = slot;
  }
  const windows = slots.windows;
  document.body.append(root);
  const regions = new Map<HTMLElement, Region>();
  /** The row's windows in the order they opened, oldest first. */
  const windowOrder: HTMLElement[] = [];
  /** Previous layout positions in layout pixels, used to animate window movement. */
  let stackLefts = new Map<HTMLElement, number>();
  /** The footers the window row last measured with nothing carried (none: empty); undefined until first measured. */
  let restingFooters: readonly Footer[] | undefined;
  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; settle(); });
  }
  function panelBody(panel: HTMLElement) {
    let body = panel.querySelector<HTMLElement>(":scope > .hud-panel-body");
    if (!body) {
      body = document.createElement("div");
      body.className = "hud-panel-body";
      panel.insertBefore(body, panel.querySelector(":scope > .panel-foot"));
    }
    for (const child of [...panel.children]) {
      if (child !== body && !child.matches(".panel-head, .panel-foot")) body.append(child);
    }
  }
  /**
   * `element`'s box in the layout's px, from the layout's own corner: the layout stands inside the display's cut-outs
   * (layout.css), so the page's corner is not its own.
   */
  const boxOf = (element: Element): DOMRect => {
    const box = rectIn(element, root), origin = rectIn(root, root);
    return new DOMRect(box.left - origin.left, box.top - origin.top, box.width, box.height);
  };
  /** The tall layout (settings.ts `tallLayout`, a phone held upright) stacks what the wide one keeps in rails. */
  const tall = () => document.documentElement.hasAttribute("data-tall");
  /** Played by touch (input/touch-mode.ts). */
  const touch = () => document.documentElement.hasAttribute("data-touch");
  function destination(region: Region): Slot {
    const { element } = region;
    if (region.dock) return element.matches(".bags-panel") ? "right-body" : windowSlot(element);
    if (element.matches(".fh-compact, .self-bar") || element.matches(".target-frame") && centred()) return "centre-frames";
    if (element.matches("#party-frames")) return "left-units";
    if (element.matches(".top-left, .target-frame, .fh-defense")) return "left-top";
    // Played by touch (input/touch.ts): the stick and the menu's opener stand under Comms, and the pad with the ability
    // bar round it in the right thumb's corner; tall, all share the last row. The menu buttons and the XP bar wait in
    // the opener's menu.
    if (element.matches("#touch-stick, #touch-menu-button")) return tall() ? "thumbs" : "left-bottom";
    // Played by touch the prompts are the action button there too, over the ability bar's arc (input/touch.css).
    if (element.matches("#touch-pad") || touch() && element.matches(".bottom-centre, .space-bar, .interact-prompt, .cabin-prompt, .sh-prompts")) return "touch-corner";
    if (element.matches("#touch-actions") || touch() && element.matches("#buttons, .xp-bar")) return "touch-menu";
    if (element.matches("#buttons") && tall()) return "centre-bottom";
    if (element.matches("#notice, .party-prompt") && tall()) return "centre-notice";
    if (element.matches("#chat-panel, #buttons, .dev-bar")) return "left-bottom";
    if (element.matches(".hud-tracker-rail, .rc-card")) return "right-body";
    if (element.matches(".panel") && !region.source) return windowSlot(element);
    if (element.matches(".ship-loss, .defeat, .tutorial-goal, .cabin-prompt, .interact-prompt, .build-keys, .cast-bar")) return "above-footer";
    if (element.matches(".bottom-centre, .decor-dock, .xp-bar, .sh-prompts, .sh-flight, .space-bar")) return "centre-bottom";
    return "centre-top";
  }
  function register(element: HTMLElement) {
    if (regions.has(element) || element.closest("[data-hud-region]")) return;
    const owner = element.parentElement!;
    const source = element.closest<HTMLElement>(".ground-hud, .space-hud");
    const context = document.createElement("div");
    context.dataset.hudContext = "";
    const dock = owner.classList.contains("panel-dock");
    const region: Region = { element, owner, source, context, dock };
    if (dock) {
      const dockContext = document.createElement("div");
      dockContext.className = "panel-dock";
      dockContext.dataset.hudContext = "";
      context.append(dockContext);
      dockContext.append(element);
    } else context.append(element);
    element.dataset.hudRegion = "";
    if (element.matches(".panel")) {
      panelBody(element);
      // Resizing one window can reposition the others.
      resize.observe(element);
    }
    if (element.matches("#notice")) {
      const feedback = element.querySelector(".feedback-feed");
      if (feedback) resize.observe(feedback);
    }
    if (element.matches(".party-prompt")) resize.observe(element);
    regions.set(element, region);
    slots[destination(region)].append(context);
  }
  /**
   * Place the window row at a fixed point just under the frames' bars, over their buff row. Only the viewport, the UI
   * scale and settings move it, never what the frames, prompts or bar show. Short viewports allow overlap; inventory
   * does not reduce window space.
   */
  function placeWindows() {
    const style = getComputedStyle(root), pad = parseFloat(style.paddingTop) || 0, gap = parseFloat(style.columnGap) || 0;
    const shown = (element: HTMLElement) => element.checkVisibility({ checkVisibilityCSS: true });
    const top = centred() ? pad : pad + FRAME_BAND - BUFF_ROW + WINDOW_GAP;
    const floor = root.clientHeight - pad;
    // The row ends above whatever stands highest on the left rail's floor (the menu buttons, or Comms over the stick's
    // row); the tall layout keeps nothing there, and its row ends at the footer.
    const bases = tall() ? [] : [...slots["left-bottom"].querySelectorAll<HTMLElement>("#buttons, #chat-panel")].filter(shown);
    let bottom = bases.length ? Math.min(...bases.map(base => boxOf(base).top)) - WINDOW_GAP : floor;
    if (bottom - top < WINDOW_ROW_MIN) bottom = Math.min(floor, top + WINDOW_ROW_MIN);
    let right = root.clientWidth - pad;
    // The footer's fixed content bounds the band: the ability bar, the XP bar, the helm's flight block and, with centred
    // unit frames, their band, which keeps its height whatever the frames show. The stack floating above it changes
    // nothing, nor does the helm's prompt. Nor do the empty slots the ability bar lays out as drop targets while
    // something is carried: the row keeps the footers it had at rest.
    let footers = restingFooters;
    if (!carrying() || footers === undefined) {

      footers = footersOf([...slots["centre-bottom"].querySelectorAll<HTMLElement>("[data-hud-region]")]
        .filter(element => shown(element) && !aboveFooter.contains(element)
          && element.matches(":not(.sh-prompts)"))
        .map(element => element.querySelector<HTMLElement>(":scope > .hud-bar") ?? element)
        .filter(element => !element.hidden && !element.matches(".build-catalog"))
        .map(element => boxOf(element)));
      if (!carrying()) restingFooters = footers;
    }
    // How far down a window taller than the row (the character board) may reach: over Comms to the screen's floor, but
    // never into a footer the row ends above. Each footer is cleared on its own, the row ending above it where that
    // leaves a row's height and left of it where it does not.
    let reach = floor;
    for (const footer of footers) {
      if (bottom <= footer.top - WINDOW_GAP || footer.left - gap >= right) continue;
      if (footer.top - WINDOW_GAP - top >= WINDOW_ROW_MIN) bottom = reach = footer.top - WINDOW_GAP;
      else right = footer.left - gap;
    }
    // Keep enough horizontal room for a full window when the footer overlaps the row.
    right = Math.max(right, Math.min(root.clientWidth - pad, pad + 440));
    root.style.setProperty("--hud-windows-top", `${top}px`);
    root.style.setProperty("--hud-windows-bottom", `${root.clientHeight - bottom}px`);
    root.style.setProperty("--hud-window-room", `${bottom - top}px`);
    root.style.setProperty("--hud-windows-right", `${root.clientWidth - right}px`);
    root.style.setProperty("--hud-window-reach", `${reach - top}px`);
  }
  /**
   * The dev bar (dev/index.ts) stands on the floor right of Comms, its width bounded short of the centre band, which
   * holds the footer and everything floating over it; it wraps upward to fit. It draws over a window reaching that low.
   */
  function placeDevBar(gap: number) {
    const bar = slots["left-bottom"].querySelector<HTMLElement>(".dev-bar");
    if (!bar) return;
    const slot = boxOf(slots["left-bottom"]), chat = slots["left-bottom"].querySelector<HTMLElement>("#chat-panel");
    const left = chat?.checkVisibility({ checkVisibilityCSS: true }) ? boxOf(chat).right + gap - slot.left : 0;
    setStyle(bar, "left", `${left}px`);
    setStyle(bar, "max-width", `${Math.max(0, boxOf(slots["centre-bottom"]).left - gap - slot.left - left)}px`);
  }
  /** Invitations clear live Feedback; Discovery stands a line under Feedback's top unless an invitation stands there. */
  function placeInvitation() {
    const prompt = root.querySelector<HTMLElement>(":is([data-hud-slot='centre-top'], [data-hud-slot='centre-notice']) .party-prompt");
    const notice = root.querySelector<HTMLElement>(":is([data-hud-slot='centre-top'], [data-hud-slot='centre-notice']) #notice");
    const feedback = notice?.querySelector<HTMLElement>(".feedback-feed");
    let discoveryTop = 0;
    if (prompt && notice && prompt.checkVisibility({ checkVisibilityCSS: true })) {
      const box = boxOf(prompt), anchor = boxOf(notice);
      const base = box.top - (parseFloat(getComputedStyle(prompt).marginTop) || 0);
      const floor = feedback?.checkVisibility({ checkVisibilityCSS: true }) ? boxOf(feedback).bottom : anchor.top;
      const gap = Math.max(32, floor + 12 - base);
      setStyle(prompt, "margin-top", `${gap}px`);
      discoveryTop = base + gap + box.height + 12 - anchor.top;
    }
    setStyle(root, "--hud-invitation-bottom", `${discoveryTop}px`);
  }
  function settle() {
    noteOpened(changes.takeRecords());
    root.dataset.scene = document.querySelector<HTMLElement>("#shell")?.dataset.scene ?? "ZONE";
    root.toggleAttribute("data-centred", centred());
    for (const element of document.querySelectorAll<HTMLElement>(selectors)) register(element);
    for (const [element, region] of regions) {
      if (!region.owner.isConnected || !element.isConnected) {
        region.context.remove();
        regions.delete(element);
        const index = windowOrder.indexOf(element);
        if (index >= 0) windowOrder.splice(index, 1);
        continue;
      }
      if (region.source) {
        region.context.className = `${region.source.className} ${region.owner === region.source ? "" : region.owner.className}`;
        for (const attribute of ["data-scene", "data-shown"]) {
          const value = region.source.getAttribute(attribute);
          if (value === null) region.context.removeAttribute(attribute);
          else if (region.context.getAttribute(attribute) !== value) region.context.setAttribute(attribute, value);
        }
      }
      const scene = region.source?.dataset.scene;
      let visibilityOwner = region.owner;
      while (getComputedStyle(visibilityOwner).display === "contents" && visibilityOwner.parentElement) visibilityOwner = visibilityOwner.parentElement;
      const shown = visibilityOwner.checkVisibility({ checkVisibilityCSS: true }) && sceneShows(element, scene);
      region.context.hidden = !shown;
      if (destination(region) === "windows") {
        const index = windowOrder.indexOf(element);
        if (shown && !element.hidden && index < 0) windowOrder.push(element);
        else if ((!shown || element.hidden) && index >= 0) windowOrder.splice(index, 1);
      }
    }
    units.hidden = ![...regions.values()].some(region => destination(region) === "left-units"
      && !region.context.hidden && !region.element.hidden
      && (!region.element.matches("#party-frames") || region.element.childElementCount > 0));
    const cornerRail = tall() ? slots.thumbs : slots["right-body"];
    if (slots["touch-corner"].parentElement !== cornerRail) cornerRail.append(slots["touch-corner"]);
    for (const region of regions.values()) {
      const slot = slots[destination(region)];
      if (region.context.parentElement !== slot) slot.append(region.context);
    }
    // Opening order controls stacking: newer windows draw over earlier ones when their places overlap.
    windowOrder.forEach((element, index) => {
      const context = regions.get(element)!.context;
      if (windows.children[index] !== context) windows.insertBefore(context, windows.children[index] ?? null);
    });
    // Keep the centre band screen-centred and clear of both rails; open bags never narrow it, as they stop short of it.
    // Bars and guidance wrap within this band rather than extending under a window. The tall layout has no rails beside
    // its band: the footer and the instruments take the layout's whole width.
    const middle = root.clientWidth / 2;
    if (tall()) {
      const style = getComputedStyle(root);
      root.style.setProperty("--hud-centre-shift", "0px");
      root.style.setProperty("--hud-centre-width", `${Math.max(0, root.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0))}px`);
    } else {
      const centre = boxOf(slots["centre-bottom"].parentElement!);
      const left = boxOf(slots["left-bottom"].parentElement!), right = boxOf(slots["right-body"].parentElement!);
      const width = Math.max(0, (Math.min(middle - left.right, right.left - middle) - 16) * 2);
      const slide = Math.max(0, (centre.width - width) / 2);
      const shift = Math.min(slide, Math.max(-slide, middle - (centre.left + centre.right) / 2));
      root.style.setProperty("--hud-centre-shift", `${shift}px`);
      root.style.setProperty("--hud-centre-width", `${width}px`);
    }
    // The build catalog docks right of the band, shrinking whole to the room there and under the tracker.
    root.style.setProperty("--hud-middle", `${middle}px`);
    root.style.setProperty("--hud-height", `${root.clientHeight}px`);

    const catalog = slots["centre-bottom"].querySelector<HTMLElement>(".build-catalog");
    let bagsFloor = 0;
    if (catalog?.checkVisibility()) {
      const box = boxOf(catalog), body = boxOf(slots["right-body"]);
      if (box.right > body.left) bagsFloor = Math.max(0, body.bottom - box.top + (parseFloat(getComputedStyle(root).columnGap) || 0) / 2);
    }
    // Played by touch, the right thumb's corner holds the rail's floor and the bags stand above it. Tall, the rail is a
    // band under the frames and the bags stand lower, on the view's floor: above the two rows that float over the footer
    // (the goal line and the prompt), so their floor is under the band's.
    const corner = slots["touch-corner"];
    const padFloor = !tall() && corner.checkVisibility() ? boxOf(corner).height + WINDOW_GAP : 0;
    if (tall()) bagsFloor = boxOf(slots["right-body"]).bottom - boxOf(slots["centre-bottom"]).top + WINDOW_GAP + FLOATS_ROOM;
    else bagsFloor = Math.max(bagsFloor, padFloor);
    root.style.setProperty("--hud-bags-floor", `${bagsFloor}px`);
    root.style.setProperty("--hud-pad-floor", `${padFloor}px`);
    // The touch menu opens from its opener: beside it on the rail's floor, where a wide screen is short of height, and
    // over the thumbs' row, from the stick's left edge, on a tall one.
    const opener = root.querySelector<HTMLElement>("#touch-menu-button"), stick = root.querySelector<HTMLElement>("#touch-stick");
    if (opener?.checkVisibility() && stick) {
      const from = boxOf(stick), button = boxOf(opener);
      root.style.setProperty("--touch-menu-left", `${tall() ? from.left : button.right + WINDOW_GAP}px`);
      root.style.setProperty("--touch-menu-bottom", `${root.clientHeight - (tall() ? boxOf(slots.thumbs).top - WINDOW_GAP : Math.max(from.bottom, button.bottom))}px`);
    }
    // The tracker is told the room its rail leaves it and draws the whole quests that fit (QuestTracker): the rail's
    // height, less what stands on its floor (the pad, and in build mode the catalog over it), or the tall layout's
    // band. It hears when the room changes, and again whenever it stands taller than it.
    const tracker = slots["right-body"].querySelector<HTMLElement>(".quest-tracker");
    if (tracker) {
      const room = slots["right-body"].clientHeight - (tall() ? 0 : bagsFloor);
      if (tracker.dataset.room !== String(room) || boxOf(tracker).height > room) {
        tracker.dataset.room = String(room);
        tracker.dispatchEvent(new CustomEvent("hudroomchange", { detail: room }));
      }
    }
    placeWindows();
    placeDevBar(parseFloat(getComputedStyle(root).columnGap) || 0);
    placeInvitation();
    for (const prose of root.querySelectorAll<HTMLElement>(".speech")) fitProse(prose);
    // A beacon's briefing is one grid of times and pay at its rail's full width; a narrower rail shrinks it whole.
    const briefing = slots["right-body"].querySelector<HTMLElement>(".rc-card");
    if (briefing?.checkVisibility()) zoomToFit(briefing, slots["right-body"].clientWidth);
    // Only dock capacity needs measurement; CSS has already reserved map, party, chat and footer space. Each window and
    // the bags take their slot's full height: the tracker stands under the bags, never shrinking them.
    for (const region of regions.values()) {
      if (region.context.hidden || region.element.hidden || !region.element.matches(".panel")) continue;
      const needsFit = region.element.dataset.dockRoom === undefined;
      const room = slots[destination(region)].clientHeight - (region.element.matches(".bags-panel") ? bagsFloor : 0);
      region.element.dataset.dockRoom = String(room);
      region.element.style.setProperty("--hud-dock-room", `${room}px`);
      // Narrow bags pack their header tighter (layout.css). Measured here, in the layout's px: Safari 18 answers a
      // container query in the px of the screen, so at a phone's scale it packed bags of any width.
      if (region.element.matches(".bags-panel")) {
        region.element.toggleAttribute("data-narrow", region.element.clientWidth - 2 * (parseFloat(getComputedStyle(region.element).paddingLeft) || 0) <= 280);
      }
      const key = `${room}:${region.element.clientWidth}:${region.element.offsetLeft}:${region.element.offsetTop}`;
      if (needsFit || region.fitKey !== key) {
        region.fitKey = key;
        region.element.dispatchEvent(new CustomEvent("hudroomchange", { bubbles: true, detail: room }));
      }
    }
    // Share the available horizontal span through overlap, never eviction or offscreen displacement.
    const shownWindows = windowOrder.filter(element => !element.hidden);
    const placed = (element: HTMLElement) => boxOf(element).left - (parseFloat(getComputedStyle(element).translate) || 0);
    const stack = boxOf(windows), rowGap = parseFloat(getComputedStyle(windows).columnGap) || 0;
    let next = 0;
    for (const element of shownWindows) {
      const width = boxOf(element).width;
      const left = Math.min(next, Math.max(0, stack.width - width));
      element.style.marginLeft = `${left - next}px`;
      next = left + width + rowGap;
    }
    for (const rows of root.querySelectorAll<HTMLElement>(".hud-bar > .bar-row")) fitBarRows(rows, corner.contains(rows));
    for (const text of root.querySelectorAll<HTMLElement>("[data-hug-lines]")) hugLines(text);
    for (const foot of root.querySelectorAll<HTMLElement>(FLOATING_FOOT)) clearFoot(foot);
    fitDock();
    // Animate from the current visible position, including any active slide, to the new layout position.
    // Subtract the current translation to calculate the unanimated destination.
    const lefts = new Map<HTMLElement, number>();
    for (const element of shownWindows) {
      if (!element.isConnected || element.hidden || regions.get(element)?.context.hidden !== false) continue;
      const seen = boxOf(element).left, left = placed(element);
      const was = stackLefts.get(element);
      lefts.set(element, left);
      if (was === undefined || Math.abs(was - left) <= 1) continue;
      for (const slide of element.getAnimations()) if (slide.id === "stack-slide") slide.cancel();
      element.animate([{ translate: `${seen - left}px 0` }, { translate: "0 0" }], { id: "stack-slide", duration: 220, easing: "ease-out" });
    }
    stackLefts = lefts;
  }
  /** Notes each window's opening, in order, even when several open between two layout passes. */
  function noteOpened(records: MutationRecord[]) {
    for (const record of records) {
      if (record.type !== "attributes" || !["hidden", "open"].includes(record.attributeName ?? "") || !(record.target instanceof HTMLElement)) continue;
      const region = regions.get(record.target);
      if (!region || destination(region) !== "windows") continue;
      const index = windowOrder.indexOf(record.target);
      if (index >= 0) windowOrder.splice(index, 1);
      if (!record.target.hidden) windowOrder.push(record.target);
    }
  }
  const changes = new MutationObserver(records => {
    noteOpened(records);
    if (records.some(record => record.target instanceof Element && record.target.closest(OVERLAYS) ? false
      : record.type === "childList" &&
        !(record.target instanceof Element && record.target.hasAttribute("data-hud-slot")) &&
        [...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element)
      || record.type === "childList" && record.target instanceof Element && record.target.matches(".speech, [data-hug-lines]")
      || record.type === "attributes" && record.target instanceof Element && !record.target.hasAttribute("data-hud-context")
        && record.target.getAttribute(record.attributeName!) !== record.oldValue)) schedule();
  });
  changes.observe(document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true,
    attributeFilter: ["hidden", "open", "class", "data-scene", "data-shown", "data-star-map", ...COVER_ATTRIBUTES] });
  new MutationObserver(schedule).observe(document.documentElement, { attributes: true,
    attributeFilter: ["style", "data-buttons-hidden", "data-short", "data-tight", "data-tall", "data-touch"] });
  const resize = new ResizeObserver(schedule);
  for (const slot of Object.values(slots)) resize.observe(slot);
  window.addEventListener("resize", schedule);
  document.fonts.addEventListener("loadingdone", schedule);
  settleCurrent = settle;
  settle();
}
