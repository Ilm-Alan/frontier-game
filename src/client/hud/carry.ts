// Item and ability drags, as a game carries them. A press on a source that moves a few pixels lifts what the source
// holds onto the pointer as its painting, the source slot dimmed behind it; the target under the pointer lights when it
// would take it; letting go drops it there at once, or hands it back to its source as let go elsewhere (over the world,
// a bag stack is offered for destruction; off the bar, a consumable leaves it). Escape, a lost pointer or the window
// losing focus put it back. Never the browser's drag and drop: its cursor badges, its refused drop gliding home and its
// frozen hover belong to web pages, and it hides the game's cursor.
import type { Stack } from "../../shared/protocol";
import type { BarEntry } from "./bar";
import { h, screenRect } from "./dom";

/** What a drag holds: an inventory stack, a pack worn in a header socket, or a bar tile's entry. */
export type Carried =
  | { kind: "SLOT"; index: number; stack: Stack }
  | { kind: "PACK"; slotId: string }
  | { kind: "TILE"; index: number; entry: NonNullable<BarEntry> };

export interface CarrySource {
  /** What a press here lifts now; null lifts nothing (an empty slot), and the press stays a click. */
  lift(): Carried | null;
  /** Let go over nothing that takes it; `overInterface` when over a window or the bar rather than the world. */
  away?(carried: Carried, overInterface: boolean): void;
}
export interface CarryTarget {
  takes(carried: Carried): boolean;
  take(carried: Carried): void;
  /** What is carried came over this target, whether it takes it or not; null when it moved off or was let go. */
  over?(carried: Carried | null): void;
}

/** Pointer travel in screen px before a press becomes a lift; less stays a click. */
const SLOP = 4;
/** Where letting go counts as over the interface: the windows and the bar. Anywhere else is the world. */
const INTERFACE = ".panel, .hud-bar, .hud-tip";

const sources = new WeakMap<Element, CarrySource>();
const targets = new WeakMap<Element, CarryTarget>();
const listeners = new Set<(carried: Carried | null) => void>();
interface Held { carried: Carried; source: Element; icon: HTMLElement | null; grab: { x: number; y: number }; over: Element | null; at: Element | null; pointer: number | null }
let held: Held | null = null;
let pressed: { source: Element; pointer: number; x: number; y: number } | null = null;

/** Makes `element` a place a press can lift from. */
export function carrySource(element: HTMLElement, source: CarrySource) {
  sources.set(element, source);
  element.addEventListener("pointerdown", event => {
    if (event.button !== 0 || !event.isPrimary || held) return;
    pressed = { source: element, pointer: event.pointerId, x: event.clientX, y: event.clientY };
    listen();
  });
}
/** Makes `element` a place that can take what is carried. */
export function carryTarget(element: Element, target: CarryTarget) {
  targets.set(element, target);
}
/** Calls `listener` with what is lifted, and with null when it is let go or put back. */
export function onCarry(listener: (carried: Carried | null) => void) {
  listeners.add(listener);
}
/** What is on the pointer now. */
export function carrying(): Carried | null {
  return held?.carried ?? null;
}

/**
 * Lifts what the source `element` holds, its painting over the source until the pointer moves it (a press past the
 * slop, or a gallery fixture's held drag). False when there is nothing there to lift.
 */
export function lift(element: Element, at?: { x: number; y: number }, pointer: number | null = null): boolean {
  const source = sources.get(element), carried = source?.lift();
  if (!carried) return false;
  if (held) putDown();
  const box = screenRect(element), art = element.querySelector(".painting, .stand-in");
  let icon: HTMLElement | null = null;
  if (art) {
    icon = h("div.carry-icon", null, art.cloneNode(true));
    icon.style.width = `${box.width}px`;
    icon.style.height = `${box.height}px`;
    // A tile may draw its edge over its art (::after): the lifted copy wears it too.
    icon.style.boxShadow = [getComputedStyle(element, "::after").boxShadow, getComputedStyle(element).boxShadow].filter(shadow => shadow !== "none").join(", ") || "none";
    document.body.append(icon);
  }
  const point = at ?? { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  held = { carried, source: element, icon, grab: { x: point.x - box.left, y: point.y - box.top }, over: null, at: null, pointer };
  element.toggleAttribute("data-lifted", true);
  document.body.toggleAttribute("data-carrying", true);
  for (const listener of listeners) listener(carried);
  follow(point.x, point.y);
  return true;
}

/**
 * Lets go of what is carried over `element` (the topmost thing under the pointer; null when the pointer left the
 * window): the nearest target there that takes it does; otherwise its source gets it back as let go elsewhere, except
 * off the window, which puts it back. True when something was carried.
 */
export function dropCarried(element: Element | null): boolean {
  if (!held) return false;
  const { carried, source } = held;
  const target = element ? takerAt(element, carried) : null;
  putDown();
  if (target) targets.get(target)!.take(carried);
  else if (element) sources.get(source)?.away?.(carried, !!element.closest(INTERFACE));
  return true;
}
/** Puts what is carried back where it came from; false when nothing is. Esc's first step while carrying. */
export function cancelCarry(): boolean {
  if (!held) return false;
  putDown();
  return true;
}

function takerAt(element: Element, carried: Carried): Element | null {
  for (let at: Element | null = element; at; at = at.parentElement) if (targets.get(at)?.takes(carried)) return at;
  return null;
}
/** The nearest target at `element` that is told what is held over it. */
function watcherAt(element: Element): Element | null {
  for (let at: Element | null = element; at; at = at.parentElement) if (targets.get(at)?.over) return at;
  return null;
}
function follow(x: number, y: number) {
  if (!held) return;
  if (held.icon) held.icon.style.translate = `${x - held.grab.x}px ${y - held.grab.y}px`;
  const hit = document.elementFromPoint(x, y), over = hit ? takerAt(hit, held.carried) : null, at = hit ? watcherAt(hit) : null;
  if (at !== held.at) {
    const left = held.at;
    held.at = at;
    if (left) targets.get(left)?.over?.(null);
    if (at) targets.get(at)?.over?.(held.carried);
  }
  if (over === held.over) return;
  held.over?.removeAttribute("data-drop-over");
  over?.setAttribute("data-drop-over", "");
  held.over = over;
}
function putDown() {
  if (!held) return;
  const { source, icon, over, at, pointer } = held;
  held = null;
  icon?.remove();
  over?.removeAttribute("data-drop-over");
  if (at) targets.get(at)?.over?.(null);
  source.removeAttribute("data-lifted");
  document.body.removeAttribute("data-carrying");
  if (pointer !== null && source.hasPointerCapture(pointer)) source.releasePointerCapture(pointer);
  for (const listener of listeners) listener(null);
}

// The pointer, once: a press on a source becomes a lift past the slop; a lift follows the pointer and lands on release.
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener("pointermove", event => {
    if (pressed && !held && event.pointerId === pressed.pointer
      && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) >= SLOP) {
      const { source, pointer, x, y } = pressed;
      pressed = null;
      if (lift(source, { x, y }, pointer)) source.setPointerCapture(pointer);
    }
    if (held && event.pointerId === held.pointer) follow(event.clientX, event.clientY);
  });
  window.addEventListener("pointerup", event => {
    if (pressed?.pointer === event.pointerId) pressed = null;
    if (!held || event.pointerId !== held.pointer) return;
    const inside = event.clientX >= 0 && event.clientY >= 0 && event.clientX < innerWidth && event.clientY < innerHeight;
    dropCarried(inside ? document.elementFromPoint(event.clientX, event.clientY) : null);
    // The release ends a drag, never a press: the click it would make on the source is swallowed.
    const swallow = (click: Event) => { click.stopImmediatePropagation(); click.preventDefault(); };
    window.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallow, { capture: true }));
  });
  window.addEventListener("pointercancel", event => {
    if (pressed?.pointer === event.pointerId) pressed = null;
    if (held?.pointer === event.pointerId) putDown();
  });
  // A source taken away mid-drag (its window closed) loses the pointer, the document's loss once it has left the
  // page: what it held goes back.
  window.addEventListener("lostpointercapture", event => {
    if (held?.pointer === event.pointerId && (event.target === held.source || !held.source.isConnected)) putDown();
  }, true);
  window.addEventListener("blur", () => { pressed = null; putDown(); });
}
