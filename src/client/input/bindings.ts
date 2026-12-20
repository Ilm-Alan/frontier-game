// The one key binding registry: every rebindable action, its defaults, the conflict rules and the live map every input
// check and on-screen key hint reads. Escape is fixed (the back-out key) and mouse buttons are never bindable: the
// look and orbit drags stay theirs.

import { copyTable, registerWords, say, template } from "../../shared/copy";

/** Key caps the registry builds rather than looks up. */
const KEY_CAPS = copyTable("key caps", "control", { LEFT_SHIFT: "Left Shift", RIGHT_SHIFT: "Right Shift", NUMPAD: template((key: string) => `Num ${key}`, ["+"]) });

/** GROUND includes zones and cabins; ABOARD includes cabins and the helm; FLIGHT is helm-only; BUILD is build mode in your own cabin, whose handled keys are its own. */
export type BindingContext = "ALL" | "GROUND" | "ABOARD" | "FLIGHT" | "BUILD";

const action = (label: string, context: BindingContext, primary: string | null, secondary: string | null = null) =>
  ({ label, context, defaults: [primary, secondary] as const });

/**
 * Registry order is the order Settings › Keybinds lists each place's keys in, and the order a repair keeps the first
 * holder of a duplicated key. A label names the action in that list and its messages.
 */
export const ACTIONS = registerWords("action labels", "control", {
  moveForward: action("Move forward", "GROUND", "KeyW", "ArrowUp"),
  moveBack: action("Move back", "GROUND", "KeyS", "ArrowDown"),
  turnLeft: action("Turn left", "GROUND", "KeyA", "ArrowLeft"),
  turnRight: action("Turn right", "GROUND", "KeyD", "ArrowRight"),
  strafeLeft: action("Strafe left", "GROUND", "KeyQ"),
  strafeRight: action("Strafe right", "GROUND", "KeyE"),
  jump: action("Jump", "GROUND", "Space"),
  autorun: action("Autorun", "GROUND", "KeyR"),
  walk: action("Toggle walk", "GROUND", "KeyZ"),
  ability1: action("Ability 1", "GROUND", "Digit1"),
  ability2: action("Ability 2", "GROUND", "Digit2"),
  ability3: action("Ability 3", "GROUND", "Digit3"),
  ability4: action("Ability 4", "GROUND", "Digit4"),
  ability5: action("Ability 5", "GROUND", "Digit5"),
  ability6: action("Ability 6", "GROUND", "Digit6"),
  ability7: action("Ability 7", "GROUND", "Digit7"),
  ability8: action("Ability 8", "GROUND", "Digit8"),
  ability9: action("Ability 9", "GROUND", "Digit9"),
  ability10: action("Ability 10", "GROUND", "Digit0"),
  // The upper rows start unbound: the player binds the slots they use.
  ability11: action("Ability 11", "GROUND", null),
  ability12: action("Ability 12", "GROUND", null),
  ability13: action("Ability 13", "GROUND", null),
  ability14: action("Ability 14", "GROUND", null),
  ability15: action("Ability 15", "GROUND", null),
  ability16: action("Ability 16", "GROUND", null),
  ability17: action("Ability 17", "GROUND", null),
  ability18: action("Ability 18", "GROUND", null),
  ability19: action("Ability 19", "GROUND", null),
  ability20: action("Ability 20", "GROUND", null),
  interact: action("Interact", "ALL", "KeyF"),
  targetNext: action("Next enemy", "ALL", "Tab"),
  targetSelf: action("Target self", "ALL", "F1"),
  targetParty1: action("Target party member 1", "ALL", "F2"),
  targetParty2: action("Target party member 2", "ALL", "F3"),
  targetParty3: action("Target party member 3", "ALL", "F4"),
  targetParty4: action("Target party member 4", "ALL", "F5"),
  character: action("Character", "ALL", "KeyC", "KeyH"),
  bag: action("Inventory", "ALL", "KeyB", "KeyI"),
  questLog: action("Quests", "ALL", "KeyL"),
  progress: action("Progress", "ALL", "KeyP"),
  map: action("Map", "ALL", "KeyM"),
  ship: action("Ship", "ALL", "KeyU"),
  chat: action("Chat", "ALL", "Enter"),
  chatCommand: action("Chat command", "ALL", "Slash"),
  social: action("Friends", "ALL", "KeyO"),
  screenshot: action("Take photo", "ALL", "F8"),
  mouselook: action("Mouselook", "ALL", "KeyG"),
  flightThrottleUp: action("Accelerate", "FLIGHT", "ShiftLeft", "ShiftRight"),
  flightThrottleDown: action("Brake", "FLIGHT", "Space"),
  flightPitchUp: action("Nose up", "FLIGHT", "KeyS", "ArrowUp"),
  flightPitchDown: action("Nose down", "FLIGHT", "KeyW", "ArrowDown"),
  flightYawLeft: action("Turn left", "FLIGHT", "KeyA", "ArrowLeft"),
  flightYawRight: action("Turn right", "FLIGHT", "KeyD", "ArrowRight"),
  flightRollLeft: action("Roll left", "FLIGHT", "KeyQ"),
  flightRollRight: action("Roll right", "FLIGHT", "KeyE"),
  flightLeaveHelm: action("Explore ship", "FLIGHT", "KeyX"),
  flightQuickWarp: action("Quick Warp", "FLIGHT", "KeyR"),
  flightAbility1: action("Ship ability 1", "FLIGHT", "Digit1"),
  flightAbility2: action("Ship ability 2", "FLIGHT", "Digit2"),
  flightAbility3: action("Ship ability 3", "FLIGHT", "Digit3"),
  flightAbility4: action("Ship ability 4", "FLIGHT", "Digit4"),
  flightAbility5: action("Ship ability 5", "FLIGHT", "Digit5"),
  flightAbility6: action("Ship ability 6", "FLIGHT", "Digit6"),
  flightAbility7: action("Ship ability 7", "FLIGHT", "Digit7"),
  flightAbility8: action("Ship ability 8", "FLIGHT", "Digit8"),
  // In your own cabin: build mode on and off.
  buildMode: action("Build mode", "GROUND", "KeyX"),
  // Build mode, while a piece is held: a quarter turn, and a fine one.
  decorRotate: action("Turn piece 90°", "BUILD", "KeyR"),
  decorRotateFine: action("Turn piece 15°", "BUILD", "KeyT"),
  // The Backspace of a Mac's keyboard is its delete key.
  decorRemove: action("Remove", "BUILD", "Delete", typeof navigator !== "undefined" && /Mac/.test(navigator.platform) ? "Backspace" : null),
} as const, actions => Object.values(actions).map(({ label }) => label));

export type Action = keyof typeof ACTIONS;
export const ACTION_IDS = Object.keys(ACTIONS) as Action[];
/** The ability bar's slots, 1 first: keys 1–9 and 0 bind 1–10, and 11–20 start unbound (shared/content BAR_SLOTS). */
export const ABILITY_ACTIONS = ["ability1", "ability2", "ability3", "ability4", "ability5", "ability6", "ability7", "ability8", "ability9",
  "ability10", "ability11", "ability12", "ability13", "ability14", "ability15", "ability16", "ability17", "ability18",
  "ability19", "ability20"] as const satisfies readonly Action[];
/** The helm's ship ability slots, 1 first (the ability bar's keys at the helm). */
export const FLIGHT_ABILITY_ACTIONS = ["flightAbility1", "flightAbility2", "flightAbility3", "flightAbility4",
  "flightAbility5", "flightAbility6", "flightAbility7", "flightAbility8"] as const satisfies readonly Action[];
/** Each action's primary and secondary key (KeyboardEvent.code), null where unbound. */
export type Bindings = Record<Action, [string | null, string | null]>;
export type Slot = 0 | 1;

/**
 * Keyboard codes a binding may hold. Ctrl, Alt and Meta are left out: the world ignores any key pressed with them, so
 * the browser and the system keep their shortcuts.
 */
const BINDABLE = /^(Key[A-Z]|Digit\d|Numpad(\d|Add|Subtract|Multiply|Divide|Decimal|Enter)|F([1-9]|1[0-2])|Arrow(Up|Down|Left|Right)|Space|Enter|Tab|Shift(Left|Right)|CapsLock|Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Insert|Home|End|PageUp|PageDown|IntlBackslash)$/;
/** Whether `code` may be bound, to `id` when given: build mode's actions also take Delete and Backspace. */
export const bindable = (code: string, id?: Action) => BINDABLE.test(code) || id !== undefined && ACTIONS[id].context === "BUILD" && (code === "Delete" || code === "Backspace");

export function defaultBindings(): Bindings {
  return Object.fromEntries(ACTION_IDS.map((id) => [id, [...ACTIONS[id].defaults]])) as Bindings;
}

/** Keys may be shared only when their actions cannot run in the same scene. */
export function overlaps(a: Action, b: Action): boolean {
  const x = ACTIONS[a].context, y = ACTIONS[b].context;
  // Build mode consumes the keys it handles, so it may share them with the scenes' own.
  if (x === "BUILD" || y === "BUILD") return x === y || x === "ALL" || y === "ALL" || x === "ABOARD" || y === "ABOARD";
  return x === "ALL" || y === "ALL" || x === y || x === "ABOARD" || y === "ABOARD";
}

interface Conflict { action: Action; slot: Slot }
/** Every other binding that holds `code` where `action` is read too. */
export function conflicts(bindings: Bindings, action: Action, slot: Slot, code: string): Conflict[] {
  const found: Conflict[] = [];
  for (const other of ACTION_IDS) {
    if (!overlaps(action, other)) continue;
    for (const s of [0, 1] as const)
      if (bindings[other][s] === code && !(other === action && s === slot)) found.push({ action: other, slot: s });
  }
  return found;
}

interface Rebind {
  bindings: Bindings;
  /** Each binding the change moved: its new key, the one `action` gave up, or null where that would clash again. */
  displaced: (Conflict & { code: string | null })[];
}
/**
 * Binds `code` to `action`'s slot. A conflicting binding takes the key the slot held before (the swap), unless that
 * key would clash for it in turn, when it is left unbound. The input map is never changed.
 */
export function rebind(bindings: Bindings, action: Action, slot: Slot, code: string): Rebind {
  const next = copy(bindings), previous = bindings[action][slot], displaced: Rebind["displaced"] = [];
  const clashes = conflicts(bindings, action, slot, code);
  next[action][slot] = code;
  for (const clash of clashes) {
    next[clash.action][clash.slot] = null;
    const given = previous && !conflicts(next, clash.action, clash.slot, previous).length ? previous : null;
    next[clash.action][clash.slot] = given;
    displaced.push({ ...clash, code: given });
  }
  return { bindings: next, displaced };
}

export function clearBinding(bindings: Bindings, action: Action, slot: Slot): Bindings {
  const next = copy(bindings);
  next[action][slot] = null;
  return next;
}

/** The action's default keys back; any binding they clash with gives its key up. */
export function resetAction(bindings: Bindings, action: Action): Bindings {
  let next = clearBinding(clearBinding(bindings, action, 0), action, 1);
  for (const slot of [0, 1] as const) {
    const code = ACTIONS[action].defaults[slot];
    if (!code) continue;
    for (const clash of conflicts(next, action, slot, code)) next = clearBinding(next, clash.action, clash.slot);
    next[action][slot] = code;
  }
  return next;
}

/**
 * A stored map carried forward slot by slot, whatever build saved it: each stored key or deliberate unbinding is kept,
 * and only a slot that is missing (an action added since), malformed or not bindable takes its default; actions no
 * longer in the registry are dropped. A key held twice where both are read goes first to the player's stored choices,
 * then to the defaults, each in registry order; a stored key that loses falls back to its default, and a default that
 * clashes is left unbound, so a key the player chose is never taken by an action added later.
 */
export function repairBindings(stored: unknown): Bindings {
  const source = stored && typeof stored === "object" ? stored as Record<string, unknown> : {};
  const next = Object.fromEntries(ACTION_IDS.map((id) => [id, [null, null]])) as Bindings;
  const place = (id: Action, slot: Slot, code: string | null) => {
    if (code && conflicts(next, id, slot, code).length) return false;
    next[id][slot] = code;
    return true;
  };
  const unplaced: [Action, Slot][] = [];
  for (const id of ACTION_IDS) {
    const entry = Object.hasOwn(source, id) ? source[id] : undefined;
    for (const slot of [0, 1] as const) {
      const code: unknown = Array.isArray(entry) ? entry[slot] : undefined;
      if (!(code === null || typeof code === "string" && bindable(code, id) && place(id, slot, code))) unplaced.push([id, slot]);
    }
  }
  for (const [id, slot] of unplaced) place(id, slot, ACTIONS[id].defaults[slot]);
  return next;
}

const copy = (bindings: Bindings) =>
  Object.fromEntries(ACTION_IDS.map((id) => [id, [...bindings[id]]])) as Bindings;

// The live map. settings.ts owns persistence; the settings panel installs every change here.
let live = defaultBindings();
const listeners = new Set<() => void>();
export function setBindings(bindings: Bindings) {
  live = bindings;
  for (const listener of listeners) listener();
}
/** Runs after every change of the live map: static hints re-read their keys. */
export function onBindingsChange(listener: () => void) {
  listeners.add(listener);
}

/** The bound action in the current scene, including shared on-foot controls. */
export function actionFor(code: string, where: "ZONE" | "CABIN" | "FLIGHT"): Action | null {
  for (const id of ACTION_IDS) {
    const context = ACTIONS[id].context;
    if ((context === "ALL" || context === where || context === "GROUND" && where !== "FLIGHT" || context === "ABOARD" && where !== "ZONE")
      && (live[id][0] === code || live[id][1] === code)) return id;
  }
  return null;
}
/** The code a touch control (touch.ts) holds an action down as: no key's, so no binding can take it. */
export const touchCode = (id: Action) => `Touch:${id}`;
/** Either of the action's keys is down, or its touch control. */
export function held(keys: ReadonlySet<string>, id: Action): boolean {
  const [primary, secondary] = live[id];
  return !!primary && keys.has(primary) || !!secondary && keys.has(secondary) || keys.has(touchCode(id));
}
/** Whether `code` is one of the action's keys. */
export function bound(id: Action, code: string): boolean {
  return live[id][0] === code || live[id][1] === code;
}

const NAMED: Record<string, string> = registerWords("key labels", "control", {
  ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Space: "Space", Enter: "Enter", Tab: "Tab",
  ShiftLeft: "Shift", ShiftRight: "Shift", CapsLock: "Caps Lock", Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[",
  BracketRight: "]", Backslash: "\\", IntlBackslash: "\\", Semicolon: "Semicolon", Quote: "'", Comma: ",", Period: ".", Slash: "/",
  Insert: "Insert", Home: "Home", End: "End", PageUp: "Page Up", PageDown: "Page Down", Escape: "Esc",
} as Record<string, string>, names => Object.values(names));
/** A key as its cap reads. `precise` tells the two Shifts apart (the Keybinds tab lists both). */
export function keyLabel(code: string, precise = false): string {
  if (precise && (code === "ShiftLeft" || code === "ShiftRight")) return code === "ShiftLeft" ? KEY_CAPS.LEFT_SHIFT : KEY_CAPS.RIGHT_SHIFT;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (code.startsWith("Numpad")) return say(KEY_CAPS, "NUMPAD", ({ Add: "+", Subtract: "-", Multiply: "*", Divide: "/", Decimal: ".", Enter: "Enter" } as Record<string, string>)[code.slice(6)] ?? code.slice(6));
  return NAMED[code] ?? code;
}
export const UNBOUND = "unbound";
/** The key a hint names for the action: its primary, else its secondary. */
export function keyHint(id: Action): string {
  const code = live[id][0] ?? live[id][1];
  return code ? keyLabel(code) : UNBOUND;
}
/** Every key bound to the action, as the Keybinds tab names them (the two Shifts apart): its primary, then its secondary. */
export function keyHints(id: Action): string[] {
  return live[id].flatMap(code => code ? [keyLabel(code, true)] : []);
}
/** Fills `{key:action}` in player-facing text with the live key. */
function fillKeys(text: string): string {
  return text.replace(/\{key:(\w+)\}/g, (token, id: string) => Object.hasOwn(ACTIONS, id) ? keyHint(id as Action) : token);
}
/**
 * Re-reads every static hint under `root`: `data-key` (the element's text is the action's key) and
 * `data-key-placeholder` (templates with `{key:action}`).
 */
export function refreshKeyHints(root: ParentNode = document) {
  for (const element of root.querySelectorAll<HTMLElement>("[data-key]")) element.textContent = keyHint(element.dataset.key as Action);
  for (const element of root.querySelectorAll<HTMLInputElement>("[data-key-placeholder]")) element.placeholder = fillKeys(element.dataset.keyPlaceholder!);
}
