// A game played by touch (touch-mode.ts): the thumb stick and the buttons that stand in for the held keys, the button
// that opens the menu buttons, a long press as the right button's click, and a prompt that is pressed where a key
// would be. The controls press bound actions, never keys of their own, so every rule the keys follow is theirs: the
// stick is W/S and A/D on foot (it runs and turns; while a finger drags the view it strafes, as the turn keys do under
// a steering drag) and the nose's four keys at the helm. The HUD's layout places them (hud/layout.ts): a corner each,
// at a thumb's size on any screen, the pad in the right thumb's corner with the ability bar's arc round it.
import "./touch.css";
import { copyTable } from "../../shared/copy";
import { cssZoom, h, screenRect } from "../hud/dom";
import { markElement, type MarkName } from "../hud/marks";
import type { Action } from "./bindings";
import { onTouchMode, touchMode } from "./touch-mode";

export type TouchScene = "ZONE" | "INTERIOR" | "HELM";
export interface TouchHost {
  /** A control pressed or let go: its action answers as its key would. */
  press(action: Action, down: boolean): void;
}

const TOUCH_TEXT = copyTable("touch controls", "control", {
  JUMP: "Jump", BUILD: "Build", SPEED: "Speed", BRAKE: "Brake", WARP: "Warp", ROLL_LEFT: "Roll left", ROLL_RIGHT: "Roll right",
  STAND: "Stand", MENU: "Menu",
});

export type Way = "up" | "down" | "left" | "right";
const WAYS: readonly Way[] = ["up", "down", "left", "right"];
/** What each way of the stick holds down: on foot the run and turn keys, at the helm the nose's (forward is nose down, as W is). */
const STICK: Readonly<Record<"GROUND" | "FLIGHT", Readonly<Record<Way, Action>>>> = {
  GROUND: { up: "moveForward", down: "moveBack", left: "turnLeft", right: "turnRight" },
  FLIGHT: { up: "flightPitchDown", down: "flightPitchUp", left: "flightYawLeft", right: "flightYawRight" },
};
/**
 * The pad's buttons, held as keys are, each its glyph alone (its name for a screen reader): the corner's first, then
 * the one beside it and the row over them (touch.css places each). `small` ones are that row's: Warp between the rolls.
 */
const BUTTONS: readonly { action: Action; label: string; mark: MarkName; scenes: readonly TouchScene[]; small?: true }[] = [
  { action: "flightThrottleUp", label: TOUCH_TEXT.SPEED, mark: "speed", scenes: ["HELM"] },
  { action: "flightThrottleDown", label: TOUCH_TEXT.BRAKE, mark: "brake", scenes: ["HELM"] },
  { action: "flightRollRight", label: TOUCH_TEXT.ROLL_RIGHT, mark: "rollRight", scenes: ["HELM"], small: true },
  { action: "flightQuickWarp", label: TOUCH_TEXT.WARP, mark: "warp", scenes: ["HELM"], small: true },
  { action: "flightRollLeft", label: TOUCH_TEXT.ROLL_LEFT, mark: "rollLeft", scenes: ["HELM"], small: true },
  { action: "jump", label: TOUCH_TEXT.JUMP, mark: "jump", scenes: ["ZONE", "INTERIOR"] },
];
/** What a key does once and no thumb needs at hand: pressed from the menu the opener opens, under the menu buttons. */
const MENU_ACTIONS: readonly { action: Action; label: string; scenes: readonly TouchScene[] }[] = [
  { action: "flightLeaveHelm", label: TOUCH_TEXT.STAND, scenes: ["HELM"] },
  { action: "buildMode", label: TOUCH_TEXT.BUILD, scenes: ["INTERIOR"] },
];
/**
 * The control of the stick and pad a finger presses `action` with: a way of the stick, a pad button (its glyph), or a
 * button in the opener's menu (its words); null where these have none (the menu buttons, the bar's tiles and the
 * prompt stand elsewhere).
 */
export function touchControl(action: Action): { stick: Way } | { pad: MarkName } | { menu: string } | null {
  for (const ways of [STICK.GROUND, STICK.FLIGHT]) {
    const way = WAYS.find(way => ways[way] === action);
    if (way) return { stick: way };
  }
  const button = BUTTONS.find(button => button.action === action);
  if (button) return { pad: button.mark };
  const item = MENU_ACTIONS.find(item => item.action === action);
  return item ? { menu: item.label } : null;
}
/** The menu the opener opens (hud/layout.ts fills it: the menu buttons, the XP bar and `MENU_ACTIONS`). */
const MENU = '[data-hud-slot="touch-menu"]';
/** The menu with its opener: a press on neither closes it. */
const MENU_AND_OPENER = '[data-hud-slot="touch-menu"], #touch-menu-button';
/** How far the knob leans, as a share of the stick's half width: it stays inside its well. */
const KNOB_TRAVEL = 0.5;
/** The stick's rest: a thumb within this share of its radius holds nothing. */
const DEAD = 0.3;
/** A way is held while the thumb's lean has at least this share along it: eight ways, the diagonals a 45° wedge each. */
const LEAN = Math.sin(Math.PI / 8);

/**
 * The ways a thumb at (`x`, `y`) from the stick's centre holds, in the stick's radii (y down). Exported for its test.
 */
export function stickWays(x: number, y: number): Readonly<Record<Way, boolean>> {
  const reach = Math.hypot(x, y);
  const held = (along: number) => reach >= DEAD && along / reach >= LEAN;
  return { up: held(-y), down: held(y), left: held(-x), right: held(x) };
}

/**
 * Mounts the stick and the pad in `shell`, hidden until the game is played by touch in a scene. `scene` names the one
 * on screen (null: none); `release` lets go of everything held.
 */
export function mountTouchControls(shell: HTMLElement, host: TouchHost) {
  let scene: TouchScene | null = null;
  const held = new Set<Action>();
  const set = (action: Action, down: boolean) => {
    if (held.has(action) === down) return;
    if (down) held.add(action); else held.delete(action);
    host.press(action, down);
  };

  const knob = h("i.touch-knob");
  const stick = h("div.touch-stick", { id: "touch-stick", hidden: true },
    ...WAYS.map(way => h("i.touch-way", { "data-way": way }, markElement("back"))), knob);
  let thumb: number | null = null;
  const lean = (event: PointerEvent | null) => {
    const ways = STICK[scene === "HELM" ? "FLIGHT" : "GROUND"];
    if (!event) {
      knob.style.translate = "";
      for (const way of WAYS) { set(ways[way], false); stick.removeAttribute(`data-${way}`); }
      return;
    }
    const box = screenRect(stick), radius = box.width / 2;
    let x = (event.clientX - box.left - radius) / radius, y = (event.clientY - box.top - radius) / radius;
    const reach = Math.hypot(x, y);
    if (reach > 1) { x /= reach; y /= reach; }
    // The knob in the stick's own px, whatever zoom it stands under.
    const travel = radius / cssZoom(stick) * KNOB_TRAVEL;
    knob.style.translate = `${(x * travel).toFixed(1)}px ${(y * travel).toFixed(1)}px`;
    const now = stickWays(x, y);
    for (const way of WAYS) { set(ways[way], now[way]); stick.toggleAttribute(`data-${way}`, now[way]); }
  };
  stick.addEventListener("pointerdown", event => {
    if (thumb !== null) return;
    thumb = event.pointerId;
    stick.setPointerCapture(event.pointerId);
    stick.dataset.held = "";
    lean(event);
    event.preventDefault();
  });
  stick.addEventListener("pointermove", event => { if (event.pointerId === thumb) lean(event); });
  const rest = (event: PointerEvent) => {
    if (event.pointerId !== thumb) return;
    thumb = null;
    delete stick.dataset.held;
    lean(null);
  };
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) stick.addEventListener(type, rest);

  const pad = h("div.touch-pad", { id: "touch-pad", hidden: true });
  const buttons = BUTTONS.map(({ action, label, mark, scenes, small }) => {
    const button = h("button.btn.touch-button", { type: "button", "data-touch-action": action, "data-small": small ?? false, "aria-label": label }, markElement(mark));
    let finger: number | null = null;
    button.addEventListener("pointerdown", event => {
      if (finger !== null) return;
      finger = event.pointerId;
      button.setPointerCapture(event.pointerId);
      button.dataset.held = "";
      set(action, true);
      event.preventDefault();
    });
    const up = (event: PointerEvent) => {
      if (event.pointerId !== finger) return;
      finger = null;
      delete button.dataset.held;
      set(action, false);
    };
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) button.addEventListener(type, up);
    pad.append(button);
    return { button, scenes, release: () => { finger = null; delete button.dataset.held; } };
  });

  // The menu: one button beside the stick opens the menu buttons, which a mouse's HUD keeps on screen, with the XP bar
  // over them and under them what a key does once (MENU_ACTIONS). It closes on a choice and on a press anywhere else.
  const root = document.documentElement;
  const opener = h("button.btn.touch-button", { id: "touch-menu-button", type: "button", hidden: true, "aria-label": TOUCH_TEXT.MENU, "aria-pressed": "false" }, markElement("drawer"));
  const actions = h("div", { id: "touch-actions", hidden: true });
  const menuActions = MENU_ACTIONS.map(({ action, label, scenes }) => {
    const button = h("button.btn", { type: "button", "data-touch-action": action, onclick: () => { host.press(action, true); host.press(action, false); } }, label);
    actions.append(button);
    return { button, scenes };
  });
  const menuOpen = () => root.hasAttribute("data-touch-menu");
  function openMenu(open: boolean) {
    if (open === menuOpen()) return;
    root.toggleAttribute("data-touch-menu", open);
    opener.setAttribute("aria-pressed", String(open));
  }
  opener.addEventListener("click", () => openMenu(!menuOpen()));
  document.addEventListener("pointerdown", event => {
    if (menuOpen() && event.target instanceof Element && !event.target.closest(MENU_AND_OPENER)) openMenu(false);
  }, true);
  document.addEventListener("click", event => {
    if (menuOpen() && event.target instanceof Element && event.target.closest("button")?.closest(MENU)) openMenu(false);
  });
  shell.append(stick, pad, opener, actions);

  function release() {
    thumb = null;
    delete stick.dataset.held;
    for (const way of WAYS) stick.removeAttribute(`data-${way}`);
    knob.style.translate = "";
    for (const { release } of buttons) release();
    for (const action of [...held]) set(action, false);
  }
  function show() {
    const on = touchMode() && scene !== null;
    stick.hidden = pad.hidden = opener.hidden = !on;
    pad.dataset.scene = scene === "HELM" ? "helm" : "ground";
    for (const { button, scenes } of [...buttons, ...menuActions]) button.hidden = !scene || !scenes.includes(scene);
    actions.hidden = !on || menuActions.every(({ button }) => button.hidden);
    if (!on) { release(); openMenu(false); }
  }
  onTouchMode(show);
  window.addEventListener("blur", release);
  document.addEventListener("visibilitychange", release);
  // A prompt naming a key is pressed where the key would be: `data-press` holds its action, or `escape` for the
  // back-out key, which is no action and is answered as the key itself.
  document.addEventListener("click", event => {
    if (!touchMode() || !(event.target instanceof Element)) return;
    const press = event.target.closest<HTMLElement>("[data-press]")?.dataset.press as Action | "escape" | undefined;
    if (!press) return;
    if (press === "escape") {
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true, cancelable: true }));
      return;
    }
    host.press(press, true);
    host.press(press, false);
  });
  show();
  return {
    scene(next: TouchScene | null) {
      if (next === scene) return;
      // What was held was the last scene's: the stick's ways name other actions in the next.
      release();
      scene = next;
      show();
    },
    release,
  };
}

/** A finger held still this long is the right button's click. */
const HOLD_MS = 450;
/** Travel, in screen px, past which a press is a drag: a finger never rests as still as a mouse. */
export const TOUCH_SLOP = 10;
/** After a touch, mouse events this soon (ms) are the browser's stand-ins for it, never a mouse. */
const STAND_IN_MS = 800;

/** A `longpress` event's detail: where the finger rests, in screen px, and its pointer. */
export interface LongPress { x: number; y: number; pointerId: number }

/**
 * The page-wide rules of a finger, once per page:
 * - held still, it is the right button's click: what it rests on hears `contextmenu`, as a right-click sends it, and
 *   `longpress` (the world's canvases answer that one, their clicks being pointer presses); the lift that follows is
 *   no click, and a carry (hud/carry.ts) the press began is over;
 * - the mouse events a browser sends after a touch never hover anything: a tip is a tap's own (hud/tooltip.ts);
 * - a text field let go puts the page back where the on-screen keyboard found it.
 */
export function watchTouchGestures() {
  interface Press { id: number; x: number; y: number; target: Element; timer: ReturnType<typeof setTimeout>; fired: boolean }
  let press: Press | null = null;
  let lastTouch = -Infinity;
  const drop = () => {
    if (press) clearTimeout(press.timer);
    press = null;
  };
  const swallowClick = () => {
    const swallow = (click: Event) => { click.stopImmediatePropagation(); click.preventDefault(); };
    window.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 400);
  };
  window.addEventListener("pointerdown", event => {
    if (event.pointerType !== "touch") return;
    lastTouch = event.timeStamp;
    // A second finger makes it a gesture of two (a pinch), never a hold.
    if (press) return drop();
    if (!(event.target instanceof Element) || event.target.closest(".touch-stick, .touch-button, input, textarea")) return;
    const mine: Press = {
      id: event.pointerId, x: event.clientX, y: event.clientY, target: event.target, fired: false,
      timer: setTimeout(() => {
        // A stack already lifted (hud/carry.ts lifts sooner than a hold gives up) is a carry to its end.
        if (press !== mine || !mine.target.isConnected || document.body.hasAttribute("data-carrying")) return;
        mine.fired = true;
        const at = { bubbles: true, cancelable: true, clientX: mine.x, clientY: mine.y, view: window };
        mine.target.dispatchEvent(new PointerEvent("pointercancel", { ...at, pointerId: mine.id, pointerType: "touch" }));
        mine.target.dispatchEvent(new MouseEvent("contextmenu", { ...at, button: 2, buttons: 2 }));
        mine.target.dispatchEvent(new CustomEvent<LongPress>("longpress", { bubbles: true, detail: { x: mine.x, y: mine.y, pointerId: mine.id } }));
      }, HOLD_MS),
    };
    press = mine;
  }, { capture: true, passive: true });
  window.addEventListener("pointermove", event => {
    if (event.pointerType !== "touch") return;
    lastTouch = event.timeStamp;
    if (press && !press.fired && event.pointerId === press.id && Math.hypot(event.clientX - press.x, event.clientY - press.y) > TOUCH_SLOP) drop();
  }, { capture: true, passive: true });
  for (const type of ["pointerup", "pointercancel"] as const) window.addEventListener(type, event => {
    if (event.pointerType !== "touch" || !event.isTrusted) return;
    lastTouch = event.timeStamp;
    if (press?.id !== event.pointerId) return;
    if (press.fired) swallowClick();
    drop();
  }, { capture: true, passive: true });
  // Where the browser sends its own contextmenu for a held finger, the hold above has already spoken, or will.
  window.addEventListener("contextmenu", event => {
    if (!event.isTrusted || event.timeStamp - lastTouch > STAND_IN_MS) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { capture: true });
  // A finger has no hover. The browser's stand-ins for one arrive right after a touch, and again whenever the page
  // lays out under where the last tap fell (a tile appearing there would show its tip), as mouse events and as a
  // mouse's pointer events: none reaches the HUD while the game is played by touch. A real mouse's first movement
  // ends that (touch-mode.ts).
  for (const type of ["mouseover", "mouseenter", "mousemove", "mouseout", "mouseleave", "pointerover", "pointerenter", "pointerout", "pointerleave"] as const) {
    window.addEventListener(type, event => {
      if (event instanceof PointerEvent && event.pointerType !== "mouse") return;
      if (touchMode() || event.timeStamp - lastTouch < STAND_IN_MS) event.stopImmediatePropagation();
    }, { capture: true });
  }
  document.addEventListener("focusout", event => {
    if (touchMode() && (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)) scrollTo(0, 0);
  });
}
