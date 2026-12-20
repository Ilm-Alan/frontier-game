import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { within } from "./deadline";
import { acquireGpu } from "./gpu-gate";
import { dieWithThisProcess } from "./owned";

const BUILDS = join(homedir(), ".cache/frontier/chrome/chrome");

function chromeBinary(): string {
  if (process.env.FRONTIER_CHROME) return process.env.FRONTIER_CHROME;
  const newest = (existsSync(BUILDS) ? readdirSync(BUILDS) : []).filter(name => name.startsWith("mac_arm-"))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  if (!newest) throw new Error("Chrome for Testing is not installed: bunx @puppeteer/browsers install chrome@stable --path ~/.cache/frontier/chrome (other platforms: set FRONTIER_CHROME)");
  return join(BUILDS, newest, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
}

/** CDP event params are external JSON; each handler reads the few fields it needs. */
type CdpParams = Record<string, any>;

/** A physical key by `KeyboardEvent.code`: letters, digits, F-keys and the common named keys. */
export function keyFor(code: string): { key: string; keyCode: number; text?: string } {
  const letter = /^Key([A-Z])$/.exec(code)?.[1];
  if (letter) return { key: letter.toLowerCase(), keyCode: letter.charCodeAt(0), text: letter.toLowerCase() };
  const digit = /^Digit([0-9])$/.exec(code)?.[1];
  if (digit) return { key: digit, keyCode: digit.charCodeAt(0), text: digit };
  const f = /^F([1-9]|1[0-2])$/.exec(code)?.[1];
  if (f) return { key: code, keyCode: 111 + Number(f) };
  const named: Record<string, { key: string; keyCode: number; text?: string }> = {
    Escape: { key: "Escape", keyCode: 27 }, Enter: { key: "Enter", keyCode: 13, text: "\r" }, Space: { key: " ", keyCode: 32, text: " " },
    Tab: { key: "Tab", keyCode: 9 }, Backspace: { key: "Backspace", keyCode: 8 }, Slash: { key: "/", keyCode: 191, text: "/" },
    ArrowLeft: { key: "ArrowLeft", keyCode: 37 }, ArrowUp: { key: "ArrowUp", keyCode: 38 },
    ArrowRight: { key: "ArrowRight", keyCode: 39 }, ArrowDown: { key: "ArrowDown", keyCode: 40 },
    ShiftLeft: { key: "Shift", keyCode: 16 }, ControlLeft: { key: "Control", keyCode: 17 }, AltLeft: { key: "Alt", keyCode: 18 },
  };
  const key = named[code];
  if (!key) throw new Error(`unknown key code ${code}`);
  return key;
}
type Handler = (params: CdpParams, sessionId?: string) => void;
interface Pending { resolve: (value: unknown) => void; reject: (error: Error) => void; method: string; sessionId?: string }
export interface Viewport { width: number; height: number; dpr: number }

/** The page needs a transport, not ownership of Chrome (tests supply a fake one). */
export interface Connection {
  readonly closed: Promise<void>;
  send<T = CdpParams>(method: string, params?: CdpParams, sessionId?: string): Promise<T>;
  on(method: string, handler: Handler): () => void;
  abandon(sessionId: string, reason: string): void;
}

/** The longest a Chrome may take to open its DevTools port: seconds when idle, far more on a machine under load. */
const LAUNCH_MS = 45_000;

/**
 * Every Chrome this process launched, killed on any exit or terminating signal, so a daemon or test that is killed or
 * crashes never leaves Chrome running; `dieWithThisProcess` covers the kill no handler sees.
 */
const LIVE = new Set<Bun.Subprocess>();
let reaping = false;
function reapOnExit() {
  if (reaping) return;
  reaping = true;
  const reap = () => { for (const chrome of LIVE) chrome.kill("SIGKILL"); };
  process.on("exit", reap);
  for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]] as const)
    process.on(signal, () => { reap(); process.exit(code); });
}

export class Browser {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly handlers = new Map<string, Set<Handler>>();
  private readonly events = new Set<(method: string, params: CdpParams, sessionId?: string) => void>();
  /** Resolves when Chrome's DevTools connection closes (Chrome quit or crashed). */
  readonly closed: Promise<void>;
  /** Why the connection closed, once it has: its close code, and whether the Chrome process went with it. */
  ended = "";
  get endpoint(): string { return this.socket.url; }
  get pid(): number { return this.chrome.pid; }
  get exited(): Promise<number> { return this.chrome.exited; }

  private constructor(
    private readonly socket: WebSocket,
    private readonly chrome: Bun.Subprocess,
    private readonly profile: string,
    readonly headed: boolean,
    readonly since: number,
  ) {
    const closed = Promise.withResolvers<void>();
    this.closed = closed.promise;
    socket.addEventListener("message", event => {
      const message = JSON.parse(String(event.data));
      if (message.id === undefined) {
        for (const handler of this.events) handler(message.method, message.params, message.sessionId);
        for (const handler of this.handlers.get(message.method) ?? []) handler(message.params, message.sessionId);
        return;
      }
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message}`));
      else pending.resolve(message.result);
    });
    socket.addEventListener("close", event => {
      this.ended = `DevTools socket closed (code ${event.code}${event.reason ? `: ${event.reason}` : ""}); Chrome ${this.chrome.exitCode === null ? "still running" : `exited with ${this.chrome.exitCode}`}`;
      for (const pending of this.pending.values()) pending.reject(new Error(`${pending.method}: Chrome closed the connection`));
      this.pending.clear();
      for (const handler of this.handlers.get("Connection.closed") ?? []) handler({});
      closed.resolve();
    });
  }

  /** Chrome for Testing on a private profile; DevTools picks its own port. Headless (new) unless `headed`, which opens
   * the windows off-screen (the trailer records from one). */
  static async launch(extraArgs: readonly string[] = [], { headed = false, onSpawn }: {
    headed?: boolean; onSpawn?: (owner: { pid: number; since: number; exited: Promise<number> }) => void;
  } = {}): Promise<Browser> {
    reapOnExit();
    const binary = chromeBinary();
    const profile = await mkdtemp(join(tmpdir(), "frontier-chrome-"));
    const since = Date.now();
    const chrome = Bun.spawn([
      binary, headed ? "--window-position=-2400,-2400" : "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
      "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--mute-audio",
      "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
      "--enable-unsafe-webgpu", "--enable-precise-memory-info", "--window-size=1920,1080", ...extraArgs, "about:blank",
    ], { stdout: "ignore", stderr: "ignore" });
    LIVE.add(chrome);
    dieWithThisProcess(chrome.pid, { remove: profile });
    onSpawn?.({ pid: chrome.pid, since, exited: chrome.exited });
    // Chrome writes "<port>\n<browser path>" once DevTools listens. Bun.file caches its stat, so re-open it each poll.
    const portFile = join(profile, "DevToolsActivePort");
    let port = "", path = "";
    for (const deadline = Date.now() + LAUNCH_MS; Date.now() < deadline && !path;) {
      await Bun.sleep(25);
      if (await Bun.file(portFile).exists()) [port = "", path = ""] = (await Bun.file(portFile).text()).split("\n");
    }
    const socket = port && path ? new WebSocket(`ws://127.0.0.1:${port}${path}`) : null;
    const open = Promise.withResolvers<void>();
    if (socket) {
      socket.onopen = () => open.resolve();
      socket.onerror = () => open.reject(new Error("Could not connect to Chrome DevTools"));
    }
    try {
      if (!socket) throw new Error(`Chrome (${binary}) did not open a DevTools port within ${LAUNCH_MS / 1000} s`);
      await within(open.promise, 15_000, () => new Error("Chrome DevTools handshake timed out"));
      return new Browser(socket, chrome, profile, headed, since);
    } catch (error) {
      socket?.close();
      chrome.kill("SIGKILL");
      LIVE.delete(chrome);
      await rm(profile, { recursive: true, force: true });
      throw error;
    }
  }

  send<T = CdpParams>(method: string, params: CdpParams = {}, sessionId?: string): Promise<T> {
    // A Chrome closed under a page (a relaunch) never answers it: fail at once, as the pending calls did.
    if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error(`${method}: Chrome closed the connection`));
    const id = this.nextId++;
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    this.pending.set(id, { resolve: value => resolve(value as T), reject, method, sessionId });
    this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return promise;
  }

  abandon(sessionId: string, reason: string): void {
    for (const [id, pending] of this.pending) if (pending.sessionId === sessionId) {
      this.pending.delete(id);
      pending.reject(new Error(`${pending.method}: ${reason}`));
    }
  }

  /** Subscribes to an event; returns the unsubscribe. */
  on(method: string, handler: Handler): () => void {
    const handlers = this.handlers.get(method) ?? new Set();
    handlers.add(handler);
    this.handlers.set(method, handlers);
    return () => handlers.delete(handler);
  }

  onEvent(handler: (method: string, params: CdpParams, sessionId?: string) => void): () => void {
    this.events.add(handler);
    return () => this.events.delete(handler);
  }

  async newPage(viewport: Viewport = { width: 1920, height: 1080, dpr: 1 }, { gpuTurns = true }: { gpuTurns?: boolean } = {}): Promise<Page> {
    return within((async () => {
      const { browserContextId } = await this.send<{ browserContextId: string }>("Target.createBrowserContext", { disposeOnDetach: true });
      const { targetId } = await this.send<{ targetId: string }>("Target.createTarget", { url: "about:blank", newWindow: true, browserContextId });
      const { sessionId } = await this.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
      const page = new Page(this, sessionId, targetId, browserContextId);
      await Promise.all([
        page.send("Runtime.enable"),
        page.send("Page.enable"),
        page.send("Network.enable"),
        page.setViewport(viewport),
        page.send("Emulation.setFocusEmulationEnabled", { enabled: true }),
        ...gpuTurns ? [page.takeGpuTurns()] : [],
      ]);
      return page;
    })(), 60_000, () => new CallTimeout("Chrome did not open a page within 60 s"));
  }

  /** Closes Chrome, killing it if it does not go within seconds (a stalled one may never answer). */
  async close() {
    await within(this.send("Browser.close"), 3000, () => new Error("Chrome did not close")).catch(() => undefined);
    this.socket.close();
    await within(this.chrome.exited, 3000, () => new Error("Chrome did not exit")).catch(() => undefined);
    this.chrome.kill("SIGKILL");
    await this.chrome.exited;
    LIVE.delete(this.chrome);
    await rm(this.profile, { recursive: true, force: true });
  }
}

/** A call Chrome (or the page) did not answer in time: what it was and how long it was given. */
export class CallTimeout extends Error {}

/** The most any one call on a page may take, however long its caller waits: nothing waits on Chrome without end. */
export const PAGE_CALL_CAP_MS = 600_000;

/** An error's first line, with the first stack frame that names where it was thrown, at most `max` characters. */
export function oneLine(text: string, max = 300): string {
  const lines = text.split("\n").map(line => line.trim()).filter(Boolean);
  const where = lines.slice(1).find(line => line.startsWith("at "));
  const line = where ? `${lines[0] ?? ""} (${where})` : lines[0] ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/**
 * What a page's problems (`Page.problems`) say went wrong, in at most two plain lines: the first error it threw, and the
 * console errors it logged (or, when it did neither, the requests that failed).
 */
export function problemCauses(problems: readonly string[]): string[] {
  const of = (prefix: string) => problems.filter(each => each.startsWith(prefix)).map(each => oneLine(each.slice(prefix.length), 200));
  const thrown = of("exception: "), logged = of("console.error: "), failed = of("HTTP ");
  const more = (list: string[]) => list.length > 1 ? ` (and ${list.length - 1} more)` : "";
  const lines: string[] = [];
  if (thrown.length) lines.push(`The page threw: ${thrown[0]}${more(thrown)}`);
  if (logged.length) lines.push(`The page logged an error: ${logged[0]}${more(logged)}`);
  if (!lines.length && failed.length) lines.push(`A request of the page failed: HTTP ${failed[0]}${more(failed)}`);
  return lines;
}

export class Page {
  /** Console errors, uncaught exceptions and failed requests, in order; the caller takes them with `splice`. */
  readonly problems: string[] = [];
  viewport: Viewport = { width: 0, height: 0, dpr: 0 };
  private readonly subscriptions = new Set<() => void>();
  private closing: Promise<void> | null = null;
  private readonly ended = Promise.withResolvers<never>();
  /** The machine's GPU turn, once a document of this page asked for it: held until the page closes or Chrome goes. */
  private gpuTurn: Promise<(() => void) | null> | null = null;
  private readonly gpuWait = new AbortController();

  constructor(readonly browser: Connection, readonly sessionId: string, readonly targetId: string, private readonly contextId?: string) {
    void this.ended.promise.catch(() => undefined);
    this.on("Runtime.consoleAPICalled", ({ type, args }) => {
      if (type === "error") this.problems.push(`console.error: ${args.map((arg: CdpParams) => arg.value ?? arg.description ?? "").join(" ")}`);
    });
    this.on("Runtime.exceptionThrown", ({ exceptionDetails }) =>
      this.problems.push(`exception: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`));
    this.on("Network.responseReceived", ({ response }) => {
      if (response.status >= 400) this.problems.push(`HTTP ${response.status}: ${response.url}`);
    });
  }

  /** Lets this page's documents ask for the machine's GPU turn (src/engine/gpu.ts `gpuTurn`); the binding survives navigation. */
  async takeGpuTurns(): Promise<void> {
    this.on("Runtime.bindingCalled", ({ name }) => {
      if (name !== "frontierGpuGate") return;
      this.gpuTurn ??= acquireGpu("", { signal: this.gpuWait.signal }).catch((error: unknown) => {
        if (!this.gpuWait.signal.aborted) {
          const message = error instanceof Error ? error.message : String(error);
          this.problems.push(`GPU turn: ${message}`);
          console.error(message);
        }
        return null;
      });
      void this.gpuTurn.then(release => release && !this.closing ? this.send("Runtime.evaluate", { expression: "globalThis.frontierGpuGranted?.()" }) : undefined)
        .catch(() => undefined);
    });
    const lost = this.browser.on("Connection.closed", () => this.releaseGpuTurn());
    this.subscriptions.add(lost);
    await this.send("Runtime.addBinding", { name: "frontierGpuGate" });
  }

  private releaseGpuTurn(): void {
    this.gpuWait.abort(new Error("page closed"));
    void this.gpuTurn?.then(release => release?.());
  }

  /** One CDP call on this page; a call Chrome does not answer within `timeoutMs` (default: the cap no call may exceed) fails. */
  send<T = CdpParams>(method: string, params: CdpParams = {}, timeoutMs = PAGE_CALL_CAP_MS): Promise<T> {
    if (this.closing) return Promise.reject(new Error("page closed"));
    return within(Promise.race([this.browser.send<T>(method, params, this.sessionId), this.ended.promise]), timeoutMs,
      () => new CallTimeout(`${method}: Chrome did not answer within ${Math.round(timeoutMs / 1000)} s`));
  }

  /**
   * Emulates `viewport` in a window just its size, as a real window holding that page would be: the game reads the
   * display's density from the page's size against its window's (src/client/input/display.ts), and a viewport larger
   * than its window is one no browser could show.
   */
  async setViewport(viewport: Viewport): Promise<void> {
    if (viewport.width === this.viewport.width && viewport.height === this.viewport.height && viewport.dpr === this.viewport.dpr) return;
    const { windowId } = await this.browser.send<{ windowId: number }>("Browser.getWindowForTarget", { targetId: this.targetId });
    await this.browser.send("Browser.setWindowBounds", { windowId, bounds: { width: viewport.width, height: viewport.height } });
    await this.send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.dpr, mobile: false });
    this.viewport = { ...viewport };
  }

  /** Navigates and resolves once the document's DOMContentLoaded fired (within `timeoutMs`); a URL differing only in its fragment reloads. */
  async goto(url: string, timeoutMs = 120_000): Promise<void> {
    const loaded = this.next("Page.domContentEventFired");
    void loaded.catch(() => undefined); // A failed navigate may close the transport before it can await this event.
    await within((async () => {
      const { errorText, loaderId } = await this.send<{ errorText?: string; loaderId?: string }>("Page.navigate", { url });
      if (errorText) throw new Error(`Could not open ${url}: ${errorText}`);
      // A same-document navigation (only the fragment moved) loads nothing: reload, so the page starts afresh as asked.
      if (!loaderId) await this.send("Page.reload");
      await loaded;
    })(), timeoutMs, () => new CallTimeout(`${url} did not finish loading within ${Math.round(timeoutMs / 1000)} s`));
  }

  /** Whether `close` has been asked: a closed page is never reused. */
  get isClosed(): boolean { return this.closing !== null; }

  /** Closing a target also fails its outstanding calls and event waits, even if Chrome stopped answering. */
  close(): Promise<void> {
    this.closing ??= (async () => {
      const error = new Error("page closed");
      this.ended.reject(error);
      this.browser.abandon(this.sessionId, error.message);
      for (const off of this.subscriptions) off();
      this.subscriptions.clear();
      await within((async () => {
        await this.browser.send("Target.closeTarget", { targetId: this.targetId });
        if (this.contextId) await this.browser.send("Target.disposeBrowserContext", { browserContextId: this.contextId });
      })(), 10_000, () => new Error("Chrome did not close page within 10 s")).catch(() => undefined);
      this.releaseGpuTurn();
    })();
    return this.closing;
  }

  on(method: string, handler: (params: CdpParams) => void): () => void {
    const off = this.browser.on(method, (params, sessionId) => {
      if (sessionId === this.sessionId) handler(params);
    });
    this.subscriptions.add(off);
    return () => { off(); this.subscriptions.delete(off); };
  }

  /** Resolves on this page's next `method` event. */
  next(method: string): Promise<CdpParams> {
    const { promise, resolve, reject } = Promise.withResolvers<CdpParams>();
    const off = this.on(method, params => {
      off();
      closed();
      resolve(params);
    });
    const closed = this.browser.on("Connection.closed", () => {
      off();
      closed();
      reject(new Error("Chrome closed the connection while waiting for a page event"));
    });
    return Promise.race([promise, this.ended.promise]).finally(() => { off(); closed(); });
  }

  /** A page expression's value (a promise is awaited); a page that does not answer within `timeoutMs` fails with it named. */
  async evaluate<T = unknown>(expression: string, timeoutMs = PAGE_CALL_CAP_MS): Promise<T> {
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, timeoutMs).catch(error => {
      throw error instanceof CallTimeout ? new CallTimeout(`the page did not answer within ${Math.round(timeoutMs / 1000)} s: ${expression.replace(/\s+/g, " ").slice(0, 120)}`) : error;
    });
    if (exceptionDetails) throw new Error(`Page code failed: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
    return result.value as T;
  }

  /**
   * Polls a page expression until it is truthy; `failure`, when truthy, fails the wait with its value at once, and so does
   * `fault`, a cause the caller sees outside the page (a build that failed, an error the page threw). A page that stops
   * answering ends the wait at its timeout (plus a short grace), never later: each poll is bounded by what is left.
   */
  async waitFor<T = unknown>(expression: string, timeoutMs: number, failure?: string, fault?: () => string | null | undefined): Promise<T> {
    const deadline = performance.now() + timeoutMs;
    const poll = async <V>(source: string): Promise<V | undefined> => {
      try {
        return await this.evaluate<V>(source, Math.max(1000, deadline - performance.now() + 2000));
      } catch (error) {
        if (error instanceof CallTimeout) throw new Error(`Timed out after ${timeoutMs} ms waiting for ${expression}: the page stopped answering (${error.message})`);
        if (/Chrome closed the connection|Renderer restarted|page closed/.test(String(error))) throw error;
        return undefined; // The execution context disappears while navigating.
      }
    };
    while (performance.now() < deadline) {
      const faulted = fault?.();
      if (faulted) throw new Error(faulted);
      if (failure) {
        const failed = await poll<unknown>(failure);
        if (failed) throw new Error(String(failed));
      }
      const value = await poll<T>(expression);
      if (value) return value;
      await Bun.sleep(15);
    }
    throw new Error(`Timed out after ${timeoutMs} ms waiting for ${expression}`);
  }

  /** The first uncaught error the page threw since its problems were last taken, in one line. */
  thrown(): string | undefined {
    const problem = this.problems.find(each => each.startsWith("exception: "));
    return problem && oneLine(problem.slice("exception: ".length));
  }

  /** Waits for two rendered frames. */
  frames(): Promise<unknown> {
    return this.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
  }

  /** The page as PNG bytes. */
  async png(): Promise<Uint8Array> {
    const { data } = await this.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
    return Buffer.from(data, "base64");
  }
}
