import type { Page } from "./cdp";
import type { ShowRequest } from "./request";

/** A page that stopped drawing: Chrome's GPU process is stalled, and only a relaunch frees it. */
export class GpuStalled extends Error {}

/** `work`'s value, or `late` thrown once `ms` pass first. */
export async function within<T>(work: Promise<T>, ms: number, late: () => Error): Promise<T> {
  const { promise, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => reject(late()), ms);
  try {
    return await Promise.race([work, promise]);
  } finally {
    clearTimeout(timer);
  }
}

/** The most a subject's view may take to draw and be captured, past its own settle: a view takes a second or two. */
export const SHOW_DEADLINE_MS = 120_000;
/** What each fixed-clock frame a view asks for (`--frames`) adds to its deadline: a frame at HIGH takes some 50 ms. */
const FRAME_ALLOWANCE_MS = 250;

/** A view's explicit settle and frame count extend its drawing budget. */
export function viewDeadlineMs(show: Pick<ShowRequest, "settleMs" | "frames">, ms = SHOW_DEADLINE_MS): number {
  return ms + (show.settleMs ?? 0) + (show.frames ?? 0) * FRAME_ALLOWANCE_MS;
}

/** Draws one view of a subject page and captures it; a page that has not answered by its deadline is GpuStalled. */
export function showView(page: Pick<Page, "evaluate" | "png">, show: ShowRequest, ms = SHOW_DEADLINE_MS): Promise<{ view: string; settledMs: number; captureMs: number; png: Uint8Array }> {
  const deadline = viewDeadlineMs(show, ms);
  const drawn = (async () => {
    const shown = await page.evaluate<{ view: string; settledMs: number }>(`window.frontierShot.show(${JSON.stringify(show)})`);
    const started = performance.now();
    const png = await page.png();
    return { ...shown, png, captureMs: Math.round(performance.now() - started) };
  })();
  return within(drawn, deadline, () => new GpuStalled(`view ${show.view} not drawn within ${deadline / 1000} s: Chrome's GPU process is stalled or the page hung`));
}
