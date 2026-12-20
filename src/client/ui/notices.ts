// Refusals and quest progress share bounded immediate feedback; discoveries keep their own queue.
import { copyTable, say, template, type Said } from "../../shared/copy";
import type { ObjectiveUpdate } from "../hud/quests";

const LEVEL_BANNER = copyTable("level banner", "name", { LEVEL: template((level: number) => `Level ${level}`, [2]) });

interface Slot<T> {
  /** Queues `item`; a duplicate restarts its time or keeps its place in the queue. An urgent item goes to the front. */
  push(item: T): void;
  /** Fades the current item out over `fadeMs` now; an ordinary item returns to the front of the queue. */
  retire(fadeMs: number): void;
  /** Suspends presentation and hold timers without dropping the current item or queue; a fade finishes at once. */
  pause(on: boolean): void;
  /** Empties the slot and the queue at once. */
  clear(): void;
}

/** A drawn item: `leave` starts its fade over the given time, `remove` takes it away. */
interface SlotView { leave(fadeMs: number): void; remove(): void }

/**
 * One slot showing `item`s in turn, never two at once: an item fades out entirely (`fadeMs`) before the next comes in.
 * `put` draws one. An `urgent` item supersedes urgent items still queued, and one retired is dropped; a retired ordinary
 * item comes back for a fresh hold. While `held()`, nothing new starts. `onShow` runs once per item, on its first presentation.
 */
function oneSlot<T>(
  key: (item: T) => string,
  put: (item: T) => SlotView,
  holdMs: number,
  fadeMs: number,
  urgent: (item: T) => boolean,
  held: () => boolean,
  onShow: (item: T) => void,
): Slot<T> {
  interface Entry { item: T; shown: boolean }
  const waiting: Entry[] = [];
  let paused = false;
  let current: { entry: Entry; key: string; view: SlotView; timer?: ReturnType<typeof setTimeout> } | null = null;
  let fading: { view: SlotView; timer: ReturnType<typeof setTimeout> } | null = null;
  function reschedule() {
    if (!current) return;
    clearTimeout(current.timer);
    if (!paused) current.timer = setTimeout(() => end(fadeMs), holdMs);
  }
  function advance() {
    if (paused || current || fading || held()) return;
    const entry = waiting.shift();
    if (!entry) return;
    current = { entry, key: key(entry.item), view: put(entry.item) };
    reschedule();
    if (!entry.shown) {
      entry.shown = true;
      onShow(entry.item);
    }
  }
  function end(ms: number) {
    const { view, timer } = current!;
    clearTimeout(timer);
    current = null;
    if (paused) return view.remove();
    view.leave(ms);
    fading = { view, timer: setTimeout(() => {
      fading = null;
      view.remove();
      advance();
    }, ms) };
  }
  function finishFade() {
    if (!fading) return;
    clearTimeout(fading.timer);
    fading.view.remove();
    fading = null;
  }
  return {
    push(item) {
      const id = key(item);
      if (current?.key === id) return reschedule();
      if (urgent(item)) {
        for (let i = waiting.length - 1; i >= 0; i--) if (urgent(waiting[i]!.item)) waiting.splice(i, 1);
        waiting.unshift({ item, shown: false });
      } else if (!waiting.some(other => key(other.item) === id)) waiting.push({ item, shown: false });
      advance();
    },
    retire(ms) {
      if (!current) return;
      const { entry } = current;
      end(ms);
      if (!urgent(entry.item)) waiting.unshift(entry);
    },
    pause(on) {
      if (paused === on) return;
      paused = on;
      if (on) {
        finishFade();
        clearTimeout(current?.timer);
      } else {
        reschedule();
        advance();
      }
    },
    clear() {
      waiting.length = 0;
      finishFade();
      if (current) {
        clearTimeout(current.timer);
        current.view.remove();
        current = null;
      }
    },
  };
}

/** Every discovery and refreshed feedback row gets a full hold. */
const NOTICE_MS = 5000;
/** How long an expired row takes to fade (ms; style.css matches it). */
const FADE_MS = 800;

/** A headline in the discovery feed: a place discovered, or (`level`) a level reached, in gold. */
interface Discovery { name: string; onShow?: () => void; level?: true }

export interface Notices {
  /** A refusal appears immediately alongside objective feedback, exactly as given: one line, no final period. */
  feedback(text: Said<"feedback">): void;
  /** A discovery headline; `onShow` runs on its first presentation only, never on resume or after a level-up. */
  discovery(name: string, onShow?: () => void): void;
  /**
   * A level reached: its headline comes up `afterMs` from now, on the burst of light the world shows (beats.ts LEVEL_UP).
   * Whatever headline shows fades out by then, a discovery to follow the level; a newer level supersedes a pending one.
   */
  levelUp(level: number, afterMs: number): void;
  /** Live progress replaces the same objective in place. */
  objective(update: ObjectiveUpdate): void;
  /** Turn-in clears this quest's progress lines without adding a message. */
  questComplete(questId: string): void;
  /** Hides both surfaces and suspends holds; resuming gives current entries a full hold. */
  pause(on: boolean): void;
  clear(): void;
  readonly root: HTMLElement;
}

const part = (tag: string, className: string, text: string | HTMLElement) => {
  const element = document.createElement(tag);
  element.className = className;
  element.append(text);
  return element;
};

/** Independent discovery and feedback surfaces, sharing only visibility and lifecycle. */
export function createNotices(root: HTMLElement): Notices {
  let paused = false;
  const levelTimers = new Set<ReturnType<typeof setTimeout>>();
  const feedbackRoot = part("div", "feedback-feed", "");
  const discoveryRoot = part("div", "discovery-feed", "");
  root.append(feedbackRoot, discoveryRoot);
  // Least recently updated first; DOM order stays fixed when a count changes.
  const rows = new Map<string, { questId?: string; element: HTMLElement; timer?: ReturnType<typeof setTimeout>; leaving: boolean }>();
  const settle = () => {
    root.hidden = paused || (!rows.size && !discoveryRoot.childElementCount);
  };
  const removeRow = (key: string) => {
    const row = rows.get(key);
    if (!row) return;
    clearTimeout(row.timer);
    row.element.remove();
    rows.delete(key);
    settle();
  };
  const holdRow = (key: string) => {
    const row = rows.get(key)!;
    clearTimeout(row.timer);
    row.leaving = false;
    row.element.classList.remove("leaving");
    if (!paused) row.timer = setTimeout(() => {
      row.leaving = true;
      row.element.classList.add("leaving");
      row.timer = setTimeout(() => removeRow(key), FADE_MS);
    }, NOTICE_MS);
  };
  const feedbackLine = (key: string, text: string, questId?: string) => {
    let row = rows.get(key);
    if (!row) {
      if (rows.size === 3) removeRow(rows.keys().next().value!);
      row = { questId, element: part("p", `feedback-row ${questId === undefined ? "feedback-refusal" : "feedback-objective"}`, ""), leaving: false };
      feedbackRoot.prepend(row.element);
    } else rows.delete(key);
    rows.set(key, row);
    row.element.textContent = text;
    holdRow(key);
    settle();
  };
  // A level reached comes due on its burst: a discovery reported meanwhile waits to follow it.
  const slot = oneSlot<Discovery>(item => item.name, item => {
    const element = document.createElement("div");
    element.className = item.level ? "discovery level" : "discovery";
    if (!item.level) element.append(part("div", "discovery-kicker", "Discovered"));
    element.append(part("div", "discovery-name", item.name));
    discoveryRoot.append(element);
    settle();
    return {
      leave(fadeMs) {
        element.style.transitionDuration = `${fadeMs}ms`;
        element.classList.add("leaving");
      },
      remove() {
        element.remove();
        settle();
      },
    };
  }, NOTICE_MS, FADE_MS, item => item.level === true, () => levelTimers.size > 0, item => item.onShow?.());
  settle();
  return {
    root,
    feedback(text) {
      feedbackLine("refusal", text);
    },
    discovery(name, onShow) {
      slot.push({ name, onShow });
    },
    levelUp(level, afterMs) {
      for (const timer of levelTimers) clearTimeout(timer);
      levelTimers.clear();
      // Cleared by the burst, so the level comes in on it.
      slot.retire(Math.min(FADE_MS, afterMs));
      const timer = setTimeout(() => {
        levelTimers.delete(timer);
        slot.push({ name: say(LEVEL_BANNER, "LEVEL", level), level: true });
      }, afterMs);
      levelTimers.add(timer);
    },
    objective({ questId, id, feedback, current, required }) {
      feedbackLine(`objective:${id}`, required > 1 ? `${feedback}: ${current}/${required}` : feedback, questId);
    },
    questComplete(questId) {
      for (const [key, row] of rows) if (row.questId === questId) removeRow(key);
    },
    pause(on) {
      if (paused === on) return;
      paused = on;
      for (const [key, row] of rows) {
        if (on) {
          clearTimeout(row.timer);
          if (row.leaving) removeRow(key);
        } else holdRow(key);
      }
      slot.pause(on);
      settle();
    },
    clear() {
      for (const timer of levelTimers) clearTimeout(timer);
      levelTimers.clear();
      slot.clear();
      for (const key of rows.keys()) removeRow(key);
      settle();
    },
  };
}
