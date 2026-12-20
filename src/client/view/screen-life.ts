// The life in a computer screen: how often a live canvas is redrawn, and how a screen reads while a captain is working
// it. Screens are textures, not per-frame draws, so their motion is a clock tick: the canvas is repainted only while it
// is on screen, at SCREEN_REDRAW_HZ, and its page re-uploaded. Everything here is pure, so the cadence and the working
// surge are tested without a GPU.

/** Redraws a second for one live screen, Hz: slow enough to be cheap, fast enough that a readout scrolls and a cursor blinks. */
export const SCREEN_REDRAW_HZ = 6;
/** Seconds a screen shows its working readout after the work starts, then the same again to settle back. */
const WORK_SURGE = { rise: 0.18, hold: 0.55, fade: 0.5 } as const;

/**
 * Whether a screen last drawn at `last` is due at `now` (both seconds on the same clock), at `hz` redraws a second.
 * A clock read twice within one tick gives the same answer, so a screen never repaints twice for one instant.
 */
function screenDue(last: number, now: number, hz = SCREEN_REDRAW_HZ): boolean {
  return now - last >= 1 / hz;
}

/**
 * How strongly a screen is in its working state at `now`, 0 (settled) to 1 (full): a quick rise from `since`, a hold,
 * then a fade to nothing by `since + WORK_SURGE.rise + hold + fade`. Pure.
 */
export function workingSurge(now: number, since: number, hold = WORK_SURGE.hold): number {
  const t = now - since;
  if (t <= 0) return 0;
  const rise = WORK_SURGE.rise;
  if (t < rise) return t / rise;
  const flat = rise + hold;
  if (t < flat) return 1;
  const fade = WORK_SURGE.fade;
  return t < flat + fade ? 1 - (t - flat) / fade : 0;
}

/**
 * Whether a screen repaints on this frame: only when it is due on the cadence, on screen, and facing the eye. Every
 * condition must hold, so a screen behind the camera or in an unloaded room costs nothing at all.
 */
export function shouldRepaint(now: number, last: number, { visible, facing }: { visible: boolean; facing: boolean }, hz = SCREEN_REDRAW_HZ): boolean {
  return visible && facing && screenDue(last, now, hz);
}

/** The longest a working screen stays stirred, seconds: where its own surge ends. */
export const WORK_VISIBLE_SECONDS = WORK_SURGE.rise + WORK_SURGE.hold + WORK_SURGE.fade;

/**
 * What a live screen draws with on one redraw: the clock it animates against, the working surge (0..1) that
 * brightens it and shows its working readout, and the work it records.
 */
export interface ScreenClock {
  /** Seconds, the same clock the frame's other animations use. */
  readonly seconds: number;
  /** 0 settled, 1 fully working (workingSurge). */
  readonly surge: number;
  /** The server's clock (ms): what a board reads the scheduled traffic at, as every client sees it. */
  readonly serverMs: number;
  /** How far through the work under way on it, 0 (none) to 1 (its WORK_SECONDS run out). */
  readonly work: number;
  /** Whether this captain has done the quest work it serves (the registry signed). */
  readonly done: boolean;
}
