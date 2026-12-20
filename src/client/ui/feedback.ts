// Feedback, from the menu: a dialog over the game
// with the player's words, a screenshot of the 3D view taken as it opens (always sent, never shown), and the
// diagnostics (src/client/diagnostics.ts), posted to the gateway's /api/feedback. Only its Close and Cancel buttons close it,
// never Esc or an outside click, and the draft stays; only typing in its text field takes keys from the world.
import { FEEDBACK, type FeedbackDiagnostics } from "../../shared/feedback";
import { windowFrame } from "../hud/window-frame";
import { copyTable, say, template } from "../../shared/copy";

export interface FeedbackHost {
  /** The canvas the game draws on, read for the screenshot. */
  canvas(): HTMLCanvasElement;
  /** The diagnostics as the report is sent. */
  diagnostics(): Promise<FeedbackDiagnostics>;
  /** The dialog closed: return focus to the game. */
  closed(): void;
}

export interface FeedbackDialog {
  readonly open: boolean;
  show(): void;
  close(): void;
}

/** JPEG qualities tried in turn until the screenshot fits FEEDBACK.shotMax. */
const QUALITIES = [0.85, 0.7, 0.5] as const;

/**
 * The 3D view as the next frame draws it, at most FEEDBACK.shotWidth wide, as a JPEG; null if it can't be read. Read in
 * an animation frame queued after the game's own, so the drawing buffer still holds that frame, and
 * the dialog, which is never drawn on the canvas, doesn't matter.
 */
async function capture(canvas: HTMLCanvasElement): Promise<Blob | null> {
  const drawn = Promise.withResolvers<HTMLCanvasElement | null>();
  requestAnimationFrame(() => {
    if (!canvas.width || !canvas.height) return drawn.resolve(null);
    const scale = Math.min(1, FEEDBACK.shotWidth / canvas.width);
    const out = document.createElement("canvas");
    out.width = Math.round(canvas.width * scale);
    out.height = Math.round(canvas.height * scale);
    try {
      out.getContext("2d")!.drawImage(canvas, 0, 0, out.width, out.height);
      drawn.resolve(out);
    } catch (error) {
      console.warn("The screenshot could not be taken", error);
      drawn.resolve(null);
    }
  });
  const out = await drawn.promise;
  if (!out) return null;
  for (const quality of QUALITIES) {
    const encoded = Promise.withResolvers<Blob | null>();
    out.toBlob(encoded.resolve, "image/jpeg", quality);
    const blob = await encoded.promise;
    if (blob && blob.size <= FEEDBACK.shotMax) return blob;
  }
  return null;
}

/** What the report dialog says when a report is not sent. */
const REPORT_ERRORS = copyTable("report errors", "chat", {
  LIMIT: template((seconds: string) => `Report limit reached. Wait ${seconds} seconds.`, ["30"], ["a few"]),
  EMPTY: "Report is empty.",
  TOO_LARGE: "Report is too large.",
  SESSION_ENDED: "Session ended. Sign in again to send.",
  FAILED: "Couldn't send report.",
  DRAFT_KEPT: "Couldn't send report. Your draft is still here.",
});

/** What a refusal from /api/feedback tells the player. */
function refusal(status: number, code: string | undefined, retryAfter: string | null): string {
  if (code === "TRY_LATER") return say(REPORT_ERRORS, "LIMIT", retryAfter ?? "a few");
  if (code === "EMPTY_REPORT") return REPORT_ERRORS.EMPTY;
  if (status === 413) return REPORT_ERRORS.TOO_LARGE;
  if (status === 401) return REPORT_ERRORS.SESSION_ENDED;
  return REPORT_ERRORS.FAILED;
}

export function createFeedback(root: HTMLElement, host: FeedbackHost): FeedbackDialog {
  // Esc (input/escape.ts) and outside clicks never lose a report: its buttons close it, or another window taking the
  // centre, and the words typed stay for the next time it opens.
  const frame = windowFrame({ tag: "dialog", id: "feedback-panel", title: "Feedback", place: "centre", hidden: false,
    close: () => dialog.close(), back: () => {}, attrs: { closedby: "none" } });
  const dialog = frame.root as HTMLDialogElement;
  dialog.insertAdjacentHTML("beforeend", `<p class="settings-note">Sent to the team with a screenshot, browser, settings, location and recent logs.</p>
    <form class="feedback-form" method="dialog">
      <textarea id="feedback-text" rows="7" maxlength="${FEEDBACK.textMax}"
        placeholder="Bug or suggestion? What led up to it?"></textarea>
      <div class="feedback-meta"><span class="feedback-count"></span></div>
      <p class="feedback-error"></p>
      <div class="feedback-actions">
        <button type="button" class="secondary feedback-cancel">Cancel</button>
        <button type="submit" class="btn primary feedback-send">Send</button>
      </div>
    </form>
    <div class="feedback-done" hidden>
      <p>Report sent. Thanks!</p>
      <div class="feedback-actions"><button type="button" class="btn primary feedback-done-close">Close</button></div>
    </div>`);
  root.append(dialog);
  const form = dialog.querySelector<HTMLFormElement>("form")!;
  const text = dialog.querySelector<HTMLTextAreaElement>("#feedback-text")!;
  const count = dialog.querySelector<HTMLElement>(".feedback-count")!;
  const error = dialog.querySelector<HTMLElement>(".feedback-error")!;
  const send = dialog.querySelector<HTMLButtonElement>(".feedback-send")!;
  const done = dialog.querySelector<HTMLElement>(".feedback-done")!;
  const doneClose = done.querySelector<HTMLButtonElement>(".feedback-done-close")!;
  /** The screenshot taken as the dialog opened. */
  let shot: Promise<Blob | null> = Promise.resolve(null);
  let sending = false;

  text.addEventListener("input", () => {
    count.textContent = `${text.value.length} / ${FEEDBACK.textMax}`;
    error.textContent = "";
  });
  dialog.querySelector<HTMLButtonElement>(".feedback-cancel")!.onclick = () => dialog.close();
  doneClose.onclick = () => dialog.close();
  dialog.addEventListener("close", () => {
    delete dialog.dataset.shot;
    host.closed();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (sending) return;
    if (!text.value.trim()) {
      error.textContent = REPORT_ERRORS.EMPTY;
      text.focus();
      return;
    }
    sending = true;
    send.disabled = true;
    error.textContent = "";
    try {
      const body = new FormData();
      body.append("report", JSON.stringify({ text: text.value, diagnostics: await host.diagnostics() }));
      const image = await shot;
      if (image) body.append("screenshot", image, "screenshot.jpg");
      const response = await fetch("/api/feedback", { method: "POST", body });
      if (response.ok) {
        // Said in the dialog itself: opened from Settings, a notice would sit under it.
        text.value = "";
        form.hidden = true;
        done.hidden = false;
        return;
      }
      const answer = await response.json().catch(() => null) as { error?: string } | null;
      error.textContent = refusal(response.status, answer?.error, response.headers.get("Retry-After"));
    } catch {
      error.textContent = REPORT_ERRORS.DRAFT_KEPT;
    } finally {
      sending = false;
      send.disabled = false;
    }
  });

  return {
    get open() {
      return dialog.open;
    },
    show() {
      if (dialog.open) return;
      // Sent with every report and never shown; `data-shot` marks it taken.
      shot = capture(host.canvas());
      void shot.then((blob) => {
        if (dialog.open) dialog.dataset.shot = blob ? "taken" : "none";
      });
      form.hidden = false;
      done.hidden = true;
      error.textContent = "";
      count.textContent = `${text.value.length} / ${FEEDBACK.textMax}`;
      dialog.show();
      text.focus();
    },
    close() {
      dialog.close();
    },
  };
}
