// The dev panels' plain-DOM pieces: elements, and a panel frame docked right that follows the scene, keeps typed keys
// out of the game and shows every op's error inline.
import type { DevHost, DevScene } from "./index";
import { markElement } from "../hud/marks";
import { typingInto } from "../input/keys";

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function button(label: string, onClick: () => void, className = ""): HTMLButtonElement {
  const node = el("button", `btn ${className}`.trim(), label);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

export function numberInput(value: number, min?: number, max?: number): HTMLInputElement {
  const node = el("input");
  node.type = "number";
  node.step = "any";
  if (min !== undefined) node.min = String(min);
  if (max !== undefined) node.max = String(max);
  node.value = String(value);
  return node;
}

/** A labelled row of controls; Enter in any of its inputs presses `submit`. */
export function row(label: string, controls: HTMLElement[], submit?: HTMLButtonElement): HTMLElement {
  const node = el("div", "dev-row");
  node.append(el("span", "dev-label", label), ...controls);
  if (submit) {
    node.append(submit);
    node.addEventListener("keydown", event => {
      if (event.key === "Enter" && event.target instanceof HTMLInputElement) submit.click();
    });
  }
  return node;
}

export interface Panel {
  /** Shown only in the panel's scene. */
  body: HTMLElement;
  /** Runs an op: its error, or the `done` message, replaces the panel's status line; resolves undefined when it failed. */
  run<T>(work: () => Promise<T>, done?: (result: T) => string): Promise<T | undefined>;
  /**
   * Once the body is built: follows the scene from now on, calling `onActive(true)` whenever the scene becomes the
   * panel's (at once if it already is) and `onActive(false)` when it leaves it or the panel is disposed.
   */
  start(onActive: (active: boolean) => void): void;
  dispose(): void;
}

interface PanelOptions {
  title: string;
  scene: DevScene;
  /** Shown instead of the body in other scenes. */
  notice: string;
  /** Buttons always shown at the panel's foot. */
  actions: (panel: Panel) => HTMLElement[];
  onClose(): void;
}

export function mountPanel(host: DevHost, options: PanelOptions): Panel {
  const root = el("section", "dev-panel");
  const head = el("header", "dev-head");
  const close = button("", options.onClose, "dev-close");
  close.append(markElement("close"));
  head.append(el("span", "", options.title), close);
  const notice = el("p", "dev-notice", options.notice);
  const body = el("div", "dev-body");
  const foot = el("footer", "dev-foot");
  const status = el("p", "dev-status");
  root.append(head, notice, body, foot, status);

  // Escape leaves text entry; other typing stays with the field and non-text controls leave keys to gameplay.
  root.addEventListener("keydown", event => {
    if (!typingInto(event.target) || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    (event.target as HTMLElement).blur();
  });

  const panel: Panel = {
    body,
    async run(work, done) {
      try {
        const result = await work();
        if (done) {
          status.className = "dev-status";
          status.textContent = done(result);
        }
        return result;
      } catch (error) {
        status.className = "dev-status dev-error";
        status.textContent = error instanceof Error ? error.message : String(error);
        return undefined;
      }
    },
    start(onActive) {
      let active = false;
      const follow = (scene: DevScene | null) => {
        const next = scene === options.scene;
        body.hidden = !next;
        notice.hidden = next;
        if (next === active) return;
        active = next;
        onActive(next);
      };
      const unsubscribe = host.onScene(follow);
      follow(host.scene());
      stop = () => {
        unsubscribe();
        if (active) onActive(false);
      };
    },
    dispose() {
      stop();
      root.remove();
    },
  };
  let stop = () => {};
  foot.append(...options.actions(panel));
  host.root.append(root);
  return panel;
}
