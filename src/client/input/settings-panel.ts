// Settings (Esc, then Settings): a pointer-only dialog over settings.ts's store, its tabs laid out by SETTINGS_TABS. Keybinds
// rebinds every action (bindings.ts): a key already in use swaps at once and the footer says what moved. Every change
// is written to the shared Settings object and reported through `changed`, which saves and applies it.
import {
  ACTIONS, ACTION_IDS, bindable, clearBinding, defaultBindings, keyLabel, rebind,
  resetAction, type Action, type BindingContext, type Bindings, type Slot,
} from "./bindings";
import { defaultSettings, RANGES, VOLUME_CHANNELS, resolutionLabel, resolutionRange, type Settings, type VolumeChannel } from "./settings";
import { copyTable, registerWords, say, template } from "../../shared/copy";
import { percent } from "../../shared/format";
import { currentDisplay } from "./display";
import { markSvg } from "../hud/marks";
import { h } from "../hud/dom";
import { windowFrame } from "../hud/window-frame";

/** Marks where a key or list goes in a status line built with `fill`: the text around it is the registered words. */
const SLOT = "\u0001";
/** The settings panel's own lines: its buttons and the Keybinds status line. */
const STATUS = copyTable("keybind status", "control", {
  PRESS_KEY: "Press a key", CONFIRM_RESET: "Confirm reset", RESET_ALL: "Reset all keys",
  RESET_ALL_ASK: "Reset all key bindings to their defaults?", ALL_RESET: "All keys reset",
  LINES: template((count: string) => `${count} lines`, ["10"]),
  CANCELS: template((esc: string) => `${esc} cancels`, ["Esc"]),
  CANCELS_CLEARS: template((esc: string, clear: string) => `${esc} cancels, ${clear} clears`, ["Esc", "Backspace"]),
  PRESS: template((escapes: string) => `Press a key: ${escapes}`, ["Esc cancels"]),
  COMBINATION: template((escapes: string) => `Ctrl, Alt and Meta combinations are unavailable: ${escapes}`, ["Esc cancels"]),
  UNAVAILABLE: template((escapes: string) => `Key unavailable: ${escapes}`, ["Esc cancels"]),
  AND: template((first: string, last: string) => `${first} and ${last}`, ["Move forward", "Move back"]),
  // What became of the action that held the key: it follows the new key's cap, which parts the two.
  MOVED_TO: template((who: string, key: string) => ` ${who} moved to ${key}`, ["Move back", "W"]),
  HAS_NO_KEY: template((who: string) => ` ${who} has no key`, ["Move back"]),
  HAVE_NO_KEY: template((who: string) => ` ${who} have no key`, ["Move back and Turn left"]),
  ASSIGNED: template((label: string, key: string, moved: string) => `${label} on ${key}${moved}`, ["Move forward", "W", " Move back moved to S"], ["Move forward", "W", ""]),
  RESET_ASK: template((label: string, cleared: string) => `Reset ${label}? Clears ${cleared}`, ["Move forward", "Move back W"]),
  RESET: template((label: string) => `${label} reset`, ["Move forward"]),
  RESET_CLEARED: template((label: string, cleared: string) => `${label} reset, cleared ${cleared}`, ["Move forward", "Move back W"]),
  KEY_CLEARED: template((label: string, which: string) => `${label} ${which} key cleared`, ["Move forward", "first"], ["Move forward", "second"]),
});

type Toggle = "swapCameraControls" | "interactOnTarget" | "invertY" | "autoLoot" | "muted" | "errorSound" | "hideButtons" | "centredFrames" | "clearChat" | "antialiasing" | "bloom";
type Slider = "lookSensitivity" | "worldResolutionScale" | "chatLines";
type Choice = "shadowDetail" | "cameraAdjust" | "shipCameraAdjust" | "xpColour";
interface ChoiceRow<F extends Choice> {
  kind: "choice"; field: F; label: string; options: readonly (readonly [Settings[F], string])[];
}
/** A setting's label and control, or one place's keys. */
type Row =
  | { kind: "slider"; field: Slider; label: string }
  | { kind: "volume"; channel: VolumeChannel; label: string }
  | { kind: "toggle"; field: Toggle; label: string }
  | ChoiceRow<"shadowDetail"> | ChoiceRow<"cameraAdjust"> | ChoiceRow<"shipCameraAdjust"> | ChoiceRow<"xpColour">
  | { kind: "keys"; actions: readonly Action[] };
interface Tab { id: "controls" | "keybinds" | "interface" | "graphics" | "audio"; label: string; sections: readonly { title?: string; rows: readonly Row[] }[] }

/** A section's keys: its places' actions, build mode's own toggle listed with build mode's keys rather than the ground's. */
const actionsOf = (...contexts: BindingContext[]): Action[] => [
  ...contexts.includes("BUILD") ? ["buildMode" as const] : [],
  ...ACTION_IDS.filter((id) => id !== "buildMode" && contexts.includes(ACTIONS[id].context)),
];
/** The Keybinds tab's sections; a status line names an action's place by its section's title. */
const KEY_SECTIONS: readonly (readonly [string, readonly BindingContext[]])[] = registerWords("key sections", "control", [
  ["Ground", ["GROUND"]], ["Ship", ["FLIGHT", "ABOARD"]], ["Build mode", ["BUILD"]], ["Shared", ["ALL"]],
], sections => sections.map(([title]) => title));
/** Settings › Keybinds' sections as their titles and actions, in its order. */
const KEYBIND_GROUPS: readonly { title: string; actions: readonly Action[] }[] = KEY_SECTIONS.map(([title, contexts]) => ({ title, actions: actionsOf(...contexts) }));
const VOLUME_LABELS: Record<VolumeChannel, string> = registerWords("volume labels", "control", { master: "Master", music: "Music", sfx: "Effects", ui: "Interface" }, labels => Object.values(labels));

/** The panel, tab by tab: every setting once, every key binding once. */
const SETTINGS_TABS = registerWords<readonly Tab[]>("settings tabs", "control", [
  {
    id: "controls", label: "Controls", sections: [
      {
        rows: [
          { kind: "slider", field: "lookSensitivity", label: "Sensitivity" },
          { kind: "toggle", field: "swapCameraControls", label: "Swap camera controls" },
          { kind: "toggle", field: "interactOnTarget", label: "Interact on target" },
          { kind: "toggle", field: "invertY", label: "Invert Y" },
          { kind: "toggle", field: "autoLoot", label: "Auto loot" },
          { kind: "choice", field: "cameraAdjust", label: "Adjust camera", options: [["ALWAYS", "Always"], ["MOVING", "While moving"], ["NEVER", "Never"]] },
          { kind: "choice", field: "shipCameraAdjust", label: "Adjust ship camera", options: [["ALWAYS", "Always"], ["MOVING_OR_TURNING", "While in motion"], ["TURNING", "While turning"]] },
        ],
      },
    ],
  },
  {
    id: "keybinds", label: "Keybinds", sections: KEYBIND_GROUPS.map(({ title, actions }) => ({ title, rows: [{ kind: "keys", actions }] })),
  },
  {
    id: "interface", label: "Interface", sections: [
      {
        rows: [
          { kind: "slider", field: "chatLines", label: "Chat lines" },
          { kind: "toggle", field: "clearChat", label: "Transparent chat" },
          { kind: "toggle", field: "centredFrames", label: "Centred unit frames" },
          { kind: "toggle", field: "hideButtons", label: "Hide HUD buttons" },
          { kind: "choice", field: "xpColour", label: "XP colour", options: [["STARLIGHT", "Starlight"], ["NEBULA", "Nebula"]] },
        ],
      },
    ],
  },
  {
    id: "graphics", label: "Graphics", sections: [
      {
        rows: [
          { kind: "slider", field: "worldResolutionScale", label: "Resolution" },
          { kind: "toggle", field: "antialiasing", label: "Anti-aliasing" },
          { kind: "toggle", field: "bloom", label: "Bloom" },
          { kind: "choice", field: "shadowDetail", label: "Shadows", options: [["LOW", "Low"], ["HIGH", "High"]] },
        ],
      },
    ],
  },
  {
    id: "audio", label: "Audio", sections: [
      { rows: [
        { kind: "toggle", field: "muted", label: "Mute all sound" },
        { kind: "toggle", field: "errorSound", label: "Error sound" },
        ...VOLUME_CHANNELS.map((channel): Row => ({ kind: "volume", channel, label: VOLUME_LABELS[channel] })),
      ] },
    ],
  },
], tabs => tabs.flatMap(({ label, sections }) => [label, ...sections.flatMap(({ title, rows }) => [...title ? [title] : [],
  ...rows.flatMap(row => row.kind === "keys" ? [] : [row.label, ...row.kind === "choice" ? row.options.map(([, option]) => option) : []])])]));

const PLACES = Object.fromEntries(KEY_SECTIONS.flatMap(([title, contexts]) => contexts.map((context) => [context, title]))) as Record<BindingContext, string>;
/** Labels two places share ("Turn left"): only these need their place in a message. */
const SHARED_LABELS = new Set(ACTION_IDS.map((id) => ACTIONS[id].label).filter((label, i, all) => all.indexOf(label) !== i));
const GRAPHICS_FIELDS = ["worldResolutionScale", "antialiasing", "bloom", "shadowDetail"] as const;

interface SettingsPanel {
  readonly open: boolean;
  /** Opens it over the game without taking the gameplay keyboard. */
  show(): void;
  close(): void;
}

/**
 * The panel in `host`. `changed` hears each change once the Settings object holds it; `closed` runs however it closes
 * (Esc, its close button, `close()`).
 */
export function createSettingsPanel(host: HTMLElement, settings: Settings, changed: (field: keyof Settings) => void, closed: () => void): SettingsPanel {
  // The game routes Escape after text entry and binding capture; outside clicks never close the window.
  const frame = windowFrame({ tag: "dialog", id: "settings-panel", title: "Settings", place: "centre", hidden: false,
    close: () => dialog.close(), attrs: { closedby: "none" } });
  const dialog = frame.root as HTMLDialogElement;
  dialog.insertAdjacentHTML("beforeend", `<div class="settings-tabs">${SETTINGS_TABS.map(({ id, label }, index) =>
      `<button type="button" class="btn" id="settings-tab-${id}" data-tab="${id}" aria-selected="${!index}" tabindex="-1">${label}</button>`).join("")}</div>
    ${SETTINGS_TABS.map(({ id }, index) => `<section class="settings-section" id="settings-${id}" data-scroll${index ? " hidden" : ""}></section>`).join("")}
    <div class="settings-foot" hidden><p class="binding-status" id="binding-status"></p><button type="button" class="pill" id="bindings-reset-cancel" hidden>Cancel</button><button type="button" class="pill" id="bindings-reset-all"></button></div>
    <div class="settings-foot" id="graphics-foot" hidden><button type="button" class="pill" id="graphics-reset">Reset graphics defaults</button></div>`);
  host.append(dialog);
  const tabs = [...dialog.querySelectorAll<HTMLButtonElement>(".settings-tabs button")];
  const foot = dialog.querySelector<HTMLElement>(".settings-foot")!;
  const status = foot.querySelector<HTMLElement>(".binding-status")!;
  const resetAll = foot.querySelector<HTMLButtonElement>("#bindings-reset-all")!;
  const resetCancel = foot.querySelector<HTMLButtonElement>("#bindings-reset-cancel")!;
  const graphicsFoot = dialog.querySelector<HTMLElement>("#graphics-foot")!;
  const refreshControls: (() => void)[] = [];
  function refresh() {
    for (const render of refreshControls) render();
  }
  graphicsFoot.querySelector<HTMLButtonElement>("#graphics-reset")!.onclick = () => {
    const defaults = defaultSettings();
    const fields = GRAPHICS_FIELDS.filter(field => settings[field] !== defaults[field]);
    Object.assign(settings, {
      worldResolutionScale: defaults.worldResolutionScale, antialiasing: defaults.antialiasing, bloom: defaults.bloom,
      shadowDetail: defaults.shadowDetail,
    });
    refresh();
    for (const field of fields) changed(field);
  };

  function select(tab: HTMLButtonElement) {
    for (const other of tabs) {
      const on = other === tab;
      other.setAttribute("aria-selected", String(on));
      dialog.querySelector<HTMLElement>(`#settings-${other.dataset.tab}`)!.hidden = !on;
    }
    // The footer serves the keys: it shows on Keybinds alone.
    foot.hidden = tab.id !== "settings-tab-keybinds";
    graphicsFoot.hidden = tab.id !== "settings-tab-graphics";
    cancel();
  }
  for (const tab of tabs) {
    tab.onclick = () => select(tab);
  }
  dialog.addEventListener("close", () => {
    cancel();
    closed();
  });

  // ── the rows ──────────────────────────────────────────────────────────────────────────────────────────────────
  /** A row: the setting's name in the first column, its control in the second. */
  function row(setting: string, label: HTMLElement, control: HTMLElement) {
    const element = document.createElement("div");
    element.className = "setting";
    element.dataset.setting = setting;
    element.append(label, control);
    return element;
  }
  function named(tag: "label" | "span", setting: string, text: string) {
    const label = document.createElement(tag);
    if (tag === "label") label.setAttribute("for", `setting-${setting}`);
    label.textContent = text;
    return label;
  }
  function slider(setting: string, label: string, range: { min: number; max: number; step: number }, value: () => number,
    write: (value: number) => void) {
    const control = document.createElement("span");
    control.className = "setting-control";
    control.innerHTML = `<input id="setting-${setting}" type="range" min="${range.min}" max="${range.max}" step="${range.step}" /><output for="setting-${setting}"></output>`;
    const input = control.querySelector("input")!, output = control.querySelector("output")!;
    const show = () => {
      const { width, height, density } = currentDisplay();
      output.textContent = setting === "worldResolutionScale" ? resolutionLabel(Number(input.value), width / density, height / density, density)
        : setting === "chatLines" ? say(STATUS, "LINES", input.value) : percent(Number(input.value));
      const min = Number(input.min), max = Number(input.max);
      input.style.setProperty("--fill", String(max > min ? (Number(input.value) - min) / (max - min) : 0));
    };
    refreshControls.push(() => { input.value = String(value()); show(); });
    if (setting === "worldResolutionScale") addEventListener("resize", () => {
      const range = resolutionRange(currentDisplay().density);
      input.min = String(range.min);
      input.max = String(range.max);
      input.value = String(settings.worldResolutionScale);
      show();
    });
    input.addEventListener("input", () => {
      show();
      write(Number(input.value));
    });
    return row(setting, named("label", setting, label), control);
  }
  /** An on/off setting: one box, ticked when on. Its name is its label, so pressing the name ticks it too. */
  function toggle({ field, label }: Extract<Row, { kind: "toggle" }>) {
    const control = document.createElement("span");
    control.className = "setting-control";
    control.innerHTML = `<span class="tickbox"><input id="setting-${field}" type="checkbox" />${markSvg("check")}</span>`;
    const input = control.querySelector("input")!;
    refreshControls.push(() => { input.checked = settings[field]; });
    input.onchange = () => {
      settings[field] = input.checked;
      changed(field);
    };
    return row(field, named("label", field, label), control);
  }
  function choice<F extends Choice>({ field, label, options }: ChoiceRow<F>) {
    const control = document.createElement("span");
    control.className = "setting-control segmented";
    for (const [value, text] of options) {
      const option = document.createElement("label");
      option.innerHTML = `<input type="radio" name="setting-${field}" /><span></span>`;
      option.querySelector("span")!.textContent = text;
      const input = option.querySelector("input")!;
      refreshControls.push(() => { input.checked = settings[field] === value; });
      input.onchange = () => {
        settings[field] = value;
        changed(field);
      };
      control.append(option);
    }
    return row(field, named("span", field, label), control);
  }

  // ── the keys ──────────────────────────────────────────────────────────────────────────────────────────────────
  /** The slot waiting for a key. */
  let listening: { action: Action; slot: Slot; button: HTMLButtonElement } | null = null;
  let resetArmed: Action | "all" | null = null;
  const bindingRows: HTMLElement[] = [];
  function keys(actions: readonly Action[]) {
    const list = document.createElement("div");
    list.className = "binding-list";
    for (const id of actions) {
      const binding = document.createElement("div");
      binding.className = "binding-row";
      binding.dataset.action = id;
      binding.innerHTML = `<span></span><button type="button" class="binding-key" data-slot="0"></button><button type="button" class="binding-key" data-slot="1"></button><button type="button" class="binding-reset">${markSvg("reset")}</button>`;
      binding.querySelector("span")!.textContent = ACTIONS[id].label;
      bindingRows.push(binding);
      list.append(binding);
    }
    return list;
  }
  /** An action as a message names it: with its place when its label is shared and it isn't the place being set. */
  const said = (id: Action, place: BindingContext) => {
    const { label, context } = ACTIONS[id];
    return context === place || !SHARED_LABELS.has(label) ? label : `${label} (${PLACES[context]})`;
  };
  /** A status line: its text, with every key drawn as the keycap the list beside it shows. */
  const line = (strings: TemplateStringsArray, ...values: (string | Node | (string | Node)[])[]) =>
    strings.flatMap((text, i) => i < values.length ? [text, ...[values[i]!].flat()] : [text]);
  /** `text` built with `SLOT` where a node goes: the pieces around each slot, with the nodes between. */
  const fill = (text: string, ...nodes: (string | Node | (string | Node)[])[]) =>
    text.split(SLOT).flatMap((part, i) => i < nodes.length ? [part, ...[nodes[i]!].flat()] : [part]);
  const cap = (code: string) => h("kbd", null, keyLabel(code, true));
  function renderBindings() {
    for (const binding of bindingRows) {
      const id = binding.dataset.action as Action, codes = settings.bindings[id];
      for (const button of binding.querySelectorAll<HTMLButtonElement>(".binding-key")) {
        const slot = Number(button.dataset.slot) as Slot, code = codes[slot];
        const waiting = listening?.action === id && listening.slot === slot;
        button.textContent = waiting ? STATUS.PRESS_KEY : code ? keyLabel(code, true) : "None";
        button.classList.toggle("listening", waiting);
        button.classList.toggle("unbound", !code && !waiting);
      }
      const defaults = ACTIONS[id].defaults;
      binding.querySelector<HTMLButtonElement>(".binding-reset")!.disabled = codes[0] === defaults[0] && codes[1] === defaults[1];
    }
    resetAll.textContent = resetArmed ? STATUS.CONFIRM_RESET : STATUS.RESET_ALL;
    resetAll.classList.toggle("armed", resetArmed !== null);
    resetCancel.hidden = resetArmed === null;
  }
  function commit(next: Bindings, message: (string | Node)[]) {
    settings.bindings = next;
    resetArmed = null;
    status.replaceChildren(...message);
    renderBindings();
    changed("bindings");
  }
  function cancel() {
    listening = null;
    resetArmed = null;
    status.textContent = "";
    renderBindings();
  }
  /** What a waiting slot answers to: Esc, and Backspace except in build mode (where it is a bindable key). */
  const escapes = (action: Action) => ACTIONS[action].context === "BUILD" ? fill(say(STATUS, "CANCELS", SLOT), cap("Escape"))
    : fill(say(STATUS, "CANCELS_CLEARS", SLOT, SLOT), cap("Escape"), cap("Backspace"));
  function listen(action: Action, slot: Slot, button: HTMLButtonElement) {
    cancel();
    listening = { action, slot, button };
    status.replaceChildren(...fill(say(STATUS, "PRESS", SLOT), escapes(action)));
    renderBindings();
  }
  /** Binds the key; an action that held it swaps at once, and the status line says what moved. */
  function assign(code: string) {
    const { action, slot } = listening!;
    listening = null;
    const { bindings, displaced } = rebind(settings.bindings, action, slot, code);
    const place = ACTIONS[action].context;
    const byKey = new Map<string | null, string[]>();
    for (const other of displaced) byKey.set(other.code, [...byKey.get(other.code) ?? [], said(other.action, place)]);
    // A key's cap parts what it ends from what follows; an outcome ending in words takes a comma before the next.
    const outcomes = [...byKey].map(([to, names]) => {
      const who = names.length > 1 ? say(STATUS, "AND", names.slice(0, -1).join(", "), names.at(-1)!) : names[0]!;
      return { capped: !!to, parts: to ? fill(say(STATUS, "MOVED_TO", who, SLOT), cap(to)) : [say(STATUS, names.length > 1 ? "HAVE_NO_KEY" : "HAS_NO_KEY", who)] };
    });
    const moved = outcomes.flatMap(({ parts }, i) => i && !outcomes[i - 1]!.capped ? [",", ...parts] : parts);
    commit(bindings, fill(say(STATUS, "ASSIGNED", ACTIONS[action].label, SLOT, SLOT), cap(code), moved));
  }
  function reset(action: Action, confirmed = false) {
    const next = resetAction(settings.bindings, action);
    const removed = ACTION_IDS.filter((id) => id !== action).flatMap((id) => {
      const codes = settings.bindings[id].filter((code, slot) => code && next[id][slot] !== code);
      return codes.length ? [line`${said(id, ACTIONS[action].context)} ${codes.flatMap((code, i) => line`${i ? " " : ""}${cap(code!)}`)}`] : [];
    }).flatMap((entry, i) => i ? [", ", ...entry] : entry);
    cancel();
    if (removed.length && !confirmed) {
      resetArmed = action;
      status.replaceChildren(...fill(say(STATUS, "RESET_ASK", ACTIONS[action].label, SLOT), removed));
      renderBindings();
      return;
    }
    commit(next, removed.length ? fill(say(STATUS, "RESET_CLEARED", ACTIONS[action].label, SLOT), removed) : [say(STATUS, "RESET", ACTIONS[action].label)]);
  }
  dialog.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button") : null;
    const binding = button?.closest<HTMLElement>(".binding-row");
    if (!button || !binding) return;
    const action = binding.dataset.action as Action;
    if (button.classList.contains("binding-key")) listen(action, Number(button.dataset.slot) as Slot, button);
    else if (button.classList.contains("binding-reset")) reset(action);
  });
  resetAll.onclick = () => {
    if (!resetArmed) {
      cancel();
      resetArmed = "all";
      status.textContent = STATUS.RESET_ALL_ASK;
      renderBindings();
      return;
    }
    if (resetArmed === "all") commit(defaultBindings(), [STATUS.ALL_RESET]);
    else reset(resetArmed, true);
  };
  resetCancel.onclick = () => cancel();
  // A slot waiting for a key takes the next one before anything else hears it: the world, the panel, the browser. Its
  // Esc is cancelled here, so it backs out of the slot and never closes the dialog.
  window.addEventListener("keydown", (event) => {
    if (resetArmed && event.code === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel();
      return;
    }
    if (!listening) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    const { action, slot } = listening, editor = ACTIONS[action].context === "BUILD";
    if (event.ctrlKey || event.altKey || event.metaKey)
      status.replaceChildren(...fill(say(STATUS, "COMBINATION", SLOT), escapes(action)));
    else if (event.code === "Escape") cancel();
    else if (!editor && (event.code === "Backspace" || event.code === "Delete")) {
      listening = null;
      commit(clearBinding(settings.bindings, action, slot), [say(STATUS, "KEY_CLEARED", ACTIONS[action].label, slot ? "second" : "first")]);
    } else if (!bindable(event.code, action))
      status.replaceChildren(...fill(say(STATUS, "UNAVAILABLE", SLOT), escapes(action)));
    else assign(event.code);
  }, { capture: true });

  // Every control stays mounted; a tab longer than the window scrolls its section (the header, tabs and footer stay put).
  for (const tab of SETTINGS_TABS) {
    const section = dialog.querySelector<HTMLElement>(`#settings-${tab.id}`)!;
    tab.sections.forEach(({ title, rows }, index) => {
      const group = document.createElement("div");
      group.className = "settings-group";
      // Only Keybinds' groups are headed: its places repeat the same actions' names. A tab of settings is one group,
      // named by its tab.
      if (title) group.append(h("h3", null, title));
      section.append(group);
      for (const entry of rows) {
        if (entry.kind === "keys") {
          group.append(keys(entry.actions));
          continue;
        }
        let control: HTMLElement;
        if (entry.kind === "toggle") control = toggle(entry);
        else if (entry.kind === "choice") control = choice(entry);
        else if (entry.kind === "volume") {
          const { channel } = entry;
          control = slider(`volume-${channel}`, entry.label, RANGES.volume, () => settings.volumes[channel], (value) => {
            settings.volumes[channel] = value;
            changed("volumes");
          });
        } else {
          const { field } = entry;
          control = slider(field, entry.label, field === "worldResolutionScale" ? resolutionRange(currentDisplay().density) : RANGES[field], () => settings[field], (value) => {
            settings[field] = value;
            changed(field);
          });
        }
        group.append(control);
      }
    });
  }

  cancel();
  refresh();
  return {
    get open() {
      return dialog.open;
    },
    show() {
      if (dialog.open) return;
      refresh();
      dialog.show();
      if (dialog.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    },
    close() {
      dialog.close();
    },
  };
}
