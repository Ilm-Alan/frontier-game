let on = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
/** The mode is held on whatever pointer moves (`holdTouchMode`). */
let fixed = false;
const listeners = new Set<() => void>();

export const touchMode = () => on;
/** Runs after every change of the mode. */
export function onTouchMode(listener: () => void) {
  listeners.add(listener);
}
export function setTouchMode(next: boolean) {
  if (typeof document !== "undefined") document.documentElement.toggleAttribute("data-touch", next);
  if (next === on) return;
  on = next;
  for (const listener of listeners) listener();
}
/** Holds the mode on for good, whatever pointer is used after: a capture or a fixture drawing the touch layout with a mouse. */
export function holdTouchMode() {
  fixed = true;
  setTouchMode(true);
}

/** Follows the pointer in use from here on: a finger's press turns the mode on, a mouse's movement turns it off. */
export function watchTouchMode() {
  setTouchMode(on);
  window.addEventListener("pointerdown", event => { if (event.pointerType === "touch") setTouchMode(true); }, { capture: true, passive: true });
  window.addEventListener("pointermove", event => {
    if (on && !fixed && event.pointerType === "mouse" && (event.movementX || event.movementY)) setTouchMode(false);
  }, { capture: true, passive: true });
}
