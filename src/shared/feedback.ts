// Feedback: what the client sends with a report, the limits the
// gateway holds it to, and the scrubbing that keeps passwords and session secrets out of what is sent.
import type { ShadowSettings } from "../engine/quality";

export const FEEDBACK = {
  /** The report's words, in UTF-16 units (a textarea's `maxlength`). */
  textMax: 4000,
  /** The screenshot: a JPEG at most this many bytes, at most `shotWidth` wide. */
  shotMax: 1_048_576,
  shotWidth: 1280,
  /** The diagnostics, as JSON. */
  diagnosticsMax: 32_768,
  /** The helm trace inside the diagnostics, as JSON, on top of `diagnosticsMax` (10 s of frames at up to 240 fps). */
  helmTraceMax: 786_432,
  /** One report per account in this many ms. */
  intervalMs: 30_000,
  /** The client log lines sent, the newest, each cut to `logLineMax` characters. */
  logLines: 50,
  logLineMax: 400,
} as const;

/** The largest request body a report may need: the screenshot, the diagnostics, the words and the multipart framing. */
export const FEEDBACK_BODY_MAX = FEEDBACK.shotMax + FEEDBACK.diagnosticsMax + FEEDBACK.helmTraceMax + FEEDBACK.textMax * 4 + 16_384;

type Triple = [number, number, number];

/** Where the player was and what they were looking at; null outside a session. */
export interface FeedbackSession {
  characterId: string;
  name: string;
  level: number | null;
  /** The shard key (`ZONE:FARADAY_STATION`, `SYSTEM:SOL:EARTH`), the scene drawn and its frame. */
  shard: string;
  scene: string;
  frameId: string;
  /** The room on the zone's map under the player's feet; null aboard, at the helm or between rooms. */
  room: string | null;
  /** The player's feet on foot, the ship at the helm (Sol's coordinates). */
  position: Triple | null;
  /** On foot, radians, as the follow camera holds it. */
  facing: number | null;
  /**
 * Where the camera stands and the way it looks (a unit vector). On foot also the controls' heading (rad), pitch
 * (degrees) and the vertical field of view (degrees); at the helm those are null.
   */
  camera: { eye: Triple; forward: Triple; yaw: number | null; pitch: number | null; fovY: number | null } | null;
  target: { id: string; name: string; kind: string; position: Triple } | null;
  /** Members of the player's party, themselves included; 1 when alone. */
  partySize: number;
}

export interface FeedbackDiagnostics {
  /** The client's clock, ISO 8601. */
  time: string;
  /** The client bundle's content hash (its file name), or "dev" for an unhashed build. */
  build: string;
  userAgent: string;
  renderer: { adapter: string | null; shadowSettings: Readonly<ShadowSettings> };
  /** `density`: device px per CSS px at 100% browser zoom, as the client judged it (client/input/display.ts). */
  display: { window: [number, number]; canvas: [number, number]; devicePixelRatio: number; density: number; uiScale: number };
  /** Every setting but the key bindings. */
  settings: Record<string, unknown>;
  /** Over the last frames drawn before the report opened; null before any. */
  frames: { fps: number; frameMs: number; worstMs: number } | null;
  session: FeedbackSession | null;
  connection: { status: string; rttMs: number | null };
  /** The client's last log and error lines, oldest first, scrubbed. */
  log: string[];
  /** The helm's last frames, oldest first (src/client/space/helm-trace.ts), numbers at 5 significant digits; absent without any. */
  helm?: Record<string, number | boolean | string | number[]>[];
}

/**
 * A log line with anything secret-looking blanked: `password=…`, `token: …`, `session=…` and the like, and any long
 * base64url run (a session secret is 43 of them).
 */
export function scrubSecrets(line: string): string {
  return line
    .replace(/\b(password|passwd|secret|token|session|cookie|authorization|api[_-]?key)(["']?\s*[:=]\s*["']?)[^\s"',;&]+/gi, "$1$2[redacted]")
    .replace(/[A-Za-z0-9_-]{40,}/g, "[redacted]");
}
