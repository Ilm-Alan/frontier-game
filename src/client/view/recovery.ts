// What graphics recovery (view/index.ts `restore`) leans on: rebuilding more than once, since a weak GPU often loses its
// context again while the replacement uploads, waiting for a lost WebGL2 context to return, and remembering for the
// tab that WebGPU could not be brought back so the next load starts on WebGL2.

/** A rebuild that fails is started again this many times in all, each after a longer pause. */
export const REBUILD_ATTEMPTS = 3;
/** A lost WebGL2 context the browser has not restored by then ends the attempt. */
export const CONTEXT_RESTORE_MS = 15_000;

/** The browser did not give a lost WebGL2 context back in time: another rebuild attempt would only wait again. */
export class ContextNotRestored extends Error {}

/** Runs `build` until it succeeds or the attempts run out, in which case the last attempt's error is thrown. */
export async function rebuild<T>(build: (attempt: number) => Promise<T>, failed: (error: unknown, attempt: number) => void,
  attempts = REBUILD_ATTEMPTS, wait = (ms: number) => {
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, ms);
    return promise;
  }): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await build(attempt);
    } catch (error) {
      if (attempt >= attempts || error instanceof ContextNotRestored) throw error;
      failed(error, attempt);
      await wait(500 * attempt);
    }
  }
}

/** Starting a renderer failed: a new WebGPU device or WebGL2 program set would not come up, as opposed to losing one that did. */
export class RendererStartFailed extends Error {}

export type RecoveryEnd =
  | { end: "restored" }
  /** WebGPU would not come back and WebGL2 is available: this tab's next load starts on it (`preferWebgl2` is set). */
  | { end: "webgl2"; error: unknown }
  /** Nothing more to try in this page: the player is offered the Reload button. */
  | { end: "reload"; error: unknown };

/** The recovery policy: rebuild with retries, then hand a WebGPU that cannot start over to WebGL2 or give up to the Reload button. */
export async function recoverGraphics(build: (attempt: number) => Promise<void>, { webgl, fallback, failed, attempts, wait, prefer = preferWebgl2 }: {
  /** The lost graphics were WebGL2's (they return on the same canvas) rather than WebGPU's. */
  webgl: boolean;
  fallback: boolean;
  failed: (error: unknown, attempt: number) => void;
  attempts?: number;
  wait?: (ms: number) => Promise<void>;
  prefer?: (on: boolean) => void;
}): Promise<RecoveryEnd> {
  try {
    await rebuild(build, failed, attempts, wait);
    return { end: "restored" };
  } catch (error) {
    if (error instanceof RendererStartFailed && !webgl && fallback) {
      prefer(true);
      return { end: "webgl2", error };
    }
    return { end: "reload", error };
  }
}

type GlCanvas = Pick<HTMLCanvasElement, "getContext" | "addEventListener" | "removeEventListener">;

/** Whether the canvas's WebGL2 context is lost right now. */
export function contextLost(canvas: Pick<HTMLCanvasElement, "getContext">): boolean {
  return canvas.getContext("webgl2")?.isContextLost() ?? true;
}

/** Whether the canvas holds a WebGL2 context that is lost right now (false on a WebGPU canvas). */
export function webgl2ContextLost(canvas: Pick<HTMLCanvasElement, "getContext">): boolean {
  return canvas.getContext("webgl2")?.isContextLost() === true;
}

/** Resolves once the canvas's WebGL2 context is usable (at once when it is), rejects when the browser has not restored it in time. */
export function contextRestored(canvas: GlCanvas, timeout = CONTEXT_RESTORE_MS): Promise<void> {
  if (!contextLost(canvas)) return Promise.resolve();
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const timer = setTimeout(() => {
    canvas.removeEventListener("webglcontextrestored", restored);
    reject(new ContextNotRestored("The WebGL2 context was not restored."));
  }, timeout);
  function restored() {
    clearTimeout(timer);
    resolve();
  }
  canvas.addEventListener("webglcontextrestored", restored, { once: true });
  return promise;
}

const PREFER_WEBGL2 = "frontier-webgl2";

/** Whether this tab's WebGPU could not be recovered, so loads start on WebGL2 (a closed tab forgets it). */
export function webgl2Preferred(storage: Pick<Storage, "getItem"> = sessionStorage): boolean {
  try { return storage.getItem(PREFER_WEBGL2) === "1"; } catch { return false; }
}

export function preferWebgl2(on: boolean, storage: Pick<Storage, "setItem" | "removeItem"> = sessionStorage): void {
  try {
    if (on) storage.setItem(PREFER_WEBGL2, "1");
    else storage.removeItem(PREFER_WEBGL2);
  } catch { /* storage refused: the next load simply tries WebGPU first */ }
}
