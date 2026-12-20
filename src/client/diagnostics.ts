// What a feedback report says about the game (src/shared/feedback.ts FeedbackDiagnostics): the client's recent log
// lines, its frame times, and the snapshot taken as the report is sent. Nothing here reads a cookie, storage or a
// form field: the session cookie is HttpOnly and the password never leaves the front door's form.
import { FEEDBACK, scrubSecrets, type FeedbackDiagnostics, type FeedbackSession } from "../shared/feedback";
import type { Settings } from "./input/settings";
import type { HelmTraceSample } from "./space/helm-trace";

/** The newest log lines, scrubbed as they are kept. */
export class ClientLog {
  private readonly lines: string[] = [];
  push(level: string, parts: readonly unknown[]) {
    const time = new Date().toISOString().slice(11, 23);
    const text = parts.map((part) => part instanceof Error ? `${part.name}: ${part.message}${part.stack ? ` @ ${part.stack.split("\n")[1]?.trim() ?? ""}` : ""}`
      : typeof part === "string" ? part : safeJson(part)).join(" ");
    this.lines.push(scrubSecrets(`${time} ${level} ${text}`).slice(0, FEEDBACK.logLineMax));
    if (this.lines.length > FEEDBACK.logLines) this.lines.splice(0, this.lines.length - FEEDBACK.logLines);
  }
  recent(): string[] {
    return [...this.lines];
  }
  /** Keeps every console line and uncaught error from now on, passing each on to the console as before. */
  capture() {
    for (const level of ["log", "info", "warn", "error"] as const) {
      const original = console[level].bind(console);
      console[level] = (...parts: unknown[]) => {
        this.push(level, parts);
        original(...parts);
      };
    }
    window.addEventListener("error", (event) => this.push("uncaught", [event.error ?? event.message]));
    window.addEventListener("unhandledrejection", (event) => this.push("unhandled", [event.reason]));
  }
}
function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value)?.slice(0, FEEDBACK.logLineMax) ?? String(value);
  } catch {
    return String(value);
  }
}

/** The last frames' intervals: the frame loop ticks it, a report reads it. */
export class FrameMeter {
  private readonly intervals = new Float32Array(120);
  private count = 0;
  private last = -1;
  tick(time: number) {
    const interval = time - this.last;
    // A hidden tab's pause is not a frame.
    if (this.last >= 0 && interval < 1000) this.intervals[this.count++ % this.intervals.length] = interval;
    this.last = time;
  }
  summary(): FeedbackDiagnostics["frames"] {
    const n = Math.min(this.count, this.intervals.length);
    if (!n) return null;
    let sum = 0, worst = 0;
    for (let i = 0; i < n; i++) {
      sum += this.intervals[i]!;
      worst = Math.max(worst, this.intervals[i]!);
    }
    return { fps: 1000 / (sum / n), frameMs: sum / n, worstMs: worst };
  }
}

/** Everything the report's diagnostics are made of, gathered by main.ts at the moment the report is sent. */
export interface DiagnosticsSources {
  now: Date;
  /** The client bundle's URL: its hashed name is the build. */
  bundle: string;
  userAgent: string;
  renderer: Pick<FeedbackDiagnostics["renderer"], "shadowSettings">;
  adapter: string | null;
  window: [number, number];
  canvas: [number, number];
  devicePixelRatio: number;
  density: number;
  uiScale: number;
  settings: Settings;
  frames: FeedbackDiagnostics["frames"];
  session: FeedbackSession | null;
  connection: FeedbackDiagnostics["connection"];
  log: readonly string[];
  /** The helm's recent frames (helmTrace.recent()); omitted or empty off the helm. */
  helm?: readonly HelmTraceSample[];
}

/**
 * The trace sized for a report: numbers rounded to 5 significant digits, and if the JSON is still over
 * FEEDBACK.helmTraceMax, every other sample dropped (oldest-first order kept) until it fits.
 */
export function boundedHelm(samples: readonly HelmTraceSample[]): HelmTraceSample[] {
  const round = (v: number) => Number.isFinite(v) ? Number(v.toPrecision(5)) : 0;
  let out = samples.map((sample) => {
    const copy: HelmTraceSample = {};
    for (const [key, v] of Object.entries(sample)) copy[key] = typeof v === "number" ? round(v) : Array.isArray(v) ? v.map(round) : v;
    return copy;
  });
  while (out.length > 1 && JSON.stringify(out).length > FEEDBACK.helmTraceMax) out = out.filter((_, i) => i % 2 === 1);
  return out;
}

export function diagnostics(from: DiagnosticsSources): FeedbackDiagnostics {
  const { bindings: _bindings, ...settings } = from.settings;
  return {
    time: from.now.toISOString(),
    build: /main\.([0-9a-f]{8})\.js/.exec(from.bundle)?.[1] ?? "dev",
    userAgent: from.userAgent,
    renderer: { adapter: from.adapter, shadowSettings: { ...from.renderer.shadowSettings } },
    display: { window: from.window, canvas: from.canvas, devicePixelRatio: from.devicePixelRatio, density: from.density, uiScale: from.uiScale },
    settings,
    frames: from.frames,
    session: from.session,
    connection: from.connection,
    log: from.log.slice(-FEEDBACK.logLines),
    ...(from.helm?.length ? { helm: boundedHelm(from.helm) } : {}),
  };
}

/** The GPU the renderer draws on, as the browser names it; null where it won't say. */
export async function adapterName(): Promise<string | null> {
  try {
    const info = (await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" }))?.info;
    return info ? [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(" ") || null : null;
  } catch {
    return null;
  }
}
