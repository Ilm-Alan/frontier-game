import { h, setText } from "./dom";
import { markElement } from "./marks";
import { standWindow, type SharedPlace } from "./windows";

/**
 * Where a window stands (windows.ts). One that shares its place is shut by the rule there, so it must say how it
 * closes; one on its own may have no close at all (a front-door card, a race's briefing), and then Esc passes it by.
 */
export type WindowStanding = { place: "own"; close?: () => void } | { place: SharedPlace; close: () => void };

/** What a window is made of; every window in the game (ground, shell, helm and front door) is built from this. */
export type WindowSpec = WindowParts & WindowStanding;
export interface WindowParts {
  /** The window's own class beside `panel` (`bags-panel`); a window known by its id has none. */
  name?: string;
  /** What the window is called: the head's text unless `head` says otherwise. */
  title: string;
  /** Which dock room the layout measures it against, when it stands in the dock. */
  dock?: "small" | "large";
  /** The element the root is; default a section. */
  tag?: "section" | "div" | "dialog";
  /** Declared variant: the root wears no `panel` class (a surface with its own dress: the star map, the decor picker). */
  plain?: boolean;
  /** Extra classes on the head and on the title heading the frame makes. */
  headClass?: string;
  headingClass?: string;
  id?: string;
  /** More attributes on the root. */
  attrs?: Record<string, string | number | boolean | null | undefined>;
  /** What the head holds before its tools, in place of the title heading. */
  head?: Node[];
  /** A group of tools in the head (the map's zoom buttons): the close button ends it, not the head. */
  tools?: HTMLElement;
  /** The close button's hover hint (the key bound to the window). */
  hint?: string;
  /** The person speaking, between the head and the body (a conversation). */
  speaker?: Node;
  body?: Node[];
  /** The foot bar the window ends in: its nodes (the frame makes the bar), or the bar itself when the window owns it. */
  foot?: Node[] | HTMLElement;
  /** Whether the window starts hidden; default true. */
  hidden?: boolean;
  /**
   * Esc's one step back out of the window, where that is not simply closing it: a step inside it first (a quest's
   * page back to the person's menu), or nothing at all (Feedback, which only its buttons close).
   */
  back?: () => void;
  /** It opens beside the window that asks for it (the bags, for a shop or a trade): opened together, Esc backs out of that one first. */
  beside?: boolean;
}

/** The one head: the title strip, whatever it holds, and its close button. */
export interface WindowFrame {
  readonly root: HTMLElement;
  readonly head: HTMLElement;
  /** The title heading the frame made (absent when the window brought its own head content). */
  readonly heading: HTMLElement | null;
  readonly closeButton: HTMLButtonElement | null;
  readonly foot: HTMLElement | null;
  /** Renames the window: the heading's text. */
  setTitle(title: string): void;
}

/**
 * A window: its root, head (one title strip with one close button), speaker, body and foot, in that order. The root
 * carries `data-window` (its place), which is how the layout, the census and the cursor surfaces find every window.
 * Built, it stands under the windows' rules (windows.ts), its place's and Esc's: nobody else puts a window under them.
 */
export function windowFrame(spec: WindowSpec): WindowFrame {
  const heading = spec.head ? null : h(`h2${spec.headingClass ? `.${spec.headingClass}` : ""}`, null, spec.title);
  const closeButton = spec.close
    ? h("button.close", { type: "button", "data-hint": spec.hint, onclick: spec.close }, markElement("close"))
    : null;
  const head = h(`header.panel-head${spec.headClass ? `.${spec.headClass}` : ""}`, null, ...heading ? [heading] : spec.head!, ...spec.tools ? [spec.tools] : []);
  if (closeButton) (spec.tools ?? head).append(closeButton);
  const foot = !spec.foot ? null : spec.foot instanceof HTMLElement ? spec.foot : h("footer.panel-foot", null, ...spec.foot);
  const root = h(`${spec.tag ?? "section"}${spec.plain ? "" : ".panel"}${spec.name ? `.${spec.name}` : ""}`, {
    id: spec.id, "data-hud-dock": spec.dock,
    "data-window": spec.place, hidden: spec.hidden ?? true, ...spec.attrs,
  }, head, spec.speaker, ...spec.body ?? [], foot);
  if (spec.close) standWindow(root, { place: spec.place, close: spec.close, back: spec.back ?? spec.close, beside: spec.beside === true });
  const frame: WindowFrame = {
    root, head, heading, closeButton, foot,
    setTitle(title) {
      if (heading) setText(heading, title);
    },
  };
  return frame;
}

