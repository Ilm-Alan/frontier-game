import { Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { FEEDBACK, FEEDBACK_BODY_MAX } from "../../shared/feedback";
import { isRecord } from "../../shared/protocol/envelope";
import { migrateDatabase, type DatabaseShape } from "../save/database";

/** The reports file beside a server's database: state/db/frontier.sqlite keeps its reports in state/db/frontier-feedback.sqlite. */
export function feedbackDatabase(database: string): string {
  if (database === ":memory:") return database;
  return join(dirname(database), `${basename(database, extname(database))}-feedback${extname(database) || ".sqlite"}`);
}

/** A refusal: the HTTP layer answers `{ error: code }` with `status` (and Retry-After, in seconds, when rate-limited). */
export class FeedbackError extends Error {
  constructor(readonly code: string, readonly status = 400, readonly retryAfterS = 0) {
    super(code);
  }
}

/** Who sent a report: the session's account and character, never anything the client says about itself. */
export interface Reporter { accountId: string; characterId: string; name: string }
/** A report as submitted, before validation. */
export interface Submission { text: unknown; diagnostics: unknown; screenshot: Uint8Array | null }
/**
 * The code the server runs, read once at its start: the checkout's commit, and whether its tracked or new files differed
 * from that commit (the player then ran more than the commit). The client's own `build` reads "dev" on an unhashed
 * build, so this is what names the version a report came from.
 */
export interface ServerVersion { commit: string; dirty: boolean }
/** A stored report, without its screenshot's bytes. */
export interface FeedbackReport {
  id: number;
  /** ms since 1970, the server's clock. */
  createdAt: number;
  accountId: string;
  characterId: string;
  characterName: string;
  text: string;
  diagnostics: Record<string, unknown>;
  /** The server's code as it took the report; null when it ran outside a git checkout. */
  server: ServerVersion | null;
  /** The screenshot's size in bytes; 0 without one. */
  shotBytes: number;
}

/** The git checkout at `root` as `ServerVersion`, or null outside one (or without git). */
export function serverVersion(root: string): ServerVersion | null {
  const git = (...args: string[]) => {
    try {
      const run = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "ignore" });
      return run.exitCode === 0 ? run.stdout.toString().trim() : null;
    } catch {
      return null;
    }
  };
  const commit = git("rev-parse", "--verify", "HEAD");
  if (!commit) return null;
  return { commit, dirty: (git("status", "--porcelain") ?? "") !== "" };
}

// Reports have their own schema version, independent of the game save.
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, account_id TEXT NOT NULL, character_id TEXT NOT NULL,
    character_name TEXT NOT NULL, text TEXT NOT NULL, diagnostics TEXT NOT NULL, screenshot BLOB)`,
  "CREATE INDEX IF NOT EXISTS feedback_by_account ON feedback(account_id, created_at)",
];
/** Its statements and its migrations, oldest first, numbered from 2 (save/database.ts). */
export const FEEDBACK_SHAPE: DatabaseShape = { statements: SCHEMA, first: 1, migrations: [], home: import.meta.path };

interface Row {
  id: number; created_at: number; account_id: string; character_id: string; character_name: string; text: string;
  diagnostics: string; shot_bytes: number;
}

/** The text as stored: trimmed, control characters but newlines and tabs dropped. */
function cleanText(text: unknown): string {
  if (typeof text !== "string") throw new FeedbackError("INVALID_INPUT");
  const clean = text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
  if (!clean) throw new FeedbackError("EMPTY_REPORT");
  if (clean.length > FEEDBACK.textMax) throw new FeedbackError("TOO_LARGE", 413);
  return clean;
}

/**
 * The reports file, opened at its first use (a server that never takes a report never makes one), or at once when it
 * exists, so a file this build cannot carry forward stops the server's start. `version` (read once
 * at the server's start) is stamped on every report it takes, as the stored diagnostics' `server` key: inside the JSON
 * column, so the table's statements, and the reports a running server already holds, stand.
 */
export class FeedbackStore {
  private opened: Database | null = null;
  constructor(readonly path: string, private readonly now: () => number = Date.now,
    private readonly version: ServerVersion | null = null, private readonly readOnly = false) {
    if (!readOnly && path !== ":memory:" && existsSync(path)) void this.db;
  }

  private get db(): Database {
    if (this.opened) return this.opened;
    if (this.readOnly) return (this.opened = new Database(this.path, { readonly: true }));
    if (this.path !== ":memory:") mkdirSync(dirname(this.path), { recursive: true });
    const db = new Database(this.path, { create: true });
    try {
      migrateDatabase(db, this.path, FEEDBACK_SHAPE);
      db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;");
      return (this.opened = db);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  /**
 * Validates and stores a report; its id. Refusals: INVALID_INPUT, EMPTY_REPORT, TOO_LARGE (413), NOT_JPEG,
 * TRY_LATER (429, an account's second report within FEEDBACK.intervalMs). A refused report never counts.
 */
  submit(reporter: Reporter, submission: Submission): number {
    const text = cleanText(submission.text);
    const reported = submission.diagnostics;
    if (!isRecord(reported)) throw new FeedbackError("INVALID_INPUT");
    const { helm, ...rest } = reported;
    if (helm !== undefined && !Array.isArray(helm)) throw new FeedbackError("INVALID_INPUT");
    if (JSON.stringify(rest).length > FEEDBACK.diagnosticsMax || (helm && JSON.stringify(helm).length > FEEDBACK.helmTraceMax)) throw new FeedbackError("TOO_LARGE", 413);
    const diagnostics = JSON.stringify({ ...reported, server: this.version });
    const shot = submission.screenshot;
    if (shot && shot.length > FEEDBACK.shotMax) throw new FeedbackError("TOO_LARGE", 413);
    if (shot && !(shot.length > 3 && shot[0] === 0xff && shot[1] === 0xd8 && shot[2] === 0xff)) throw new FeedbackError("NOT_JPEG");
    const now = this.now();
    return this.db.transaction(() => {
      const last = this.db.query<{ created_at: number }, [string]>(
        "SELECT created_at FROM feedback WHERE account_id = ? ORDER BY created_at DESC LIMIT 1").get(reporter.accountId);
      const wait = last ? last.created_at + FEEDBACK.intervalMs - now : 0;
      if (wait > 0) throw new FeedbackError("TRY_LATER", 429, Math.ceil(wait / 1000));
      return Number(this.db.query(`INSERT INTO feedback (created_at, account_id, character_id, character_name, text, diagnostics, screenshot)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(now, reporter.accountId, reporter.characterId, reporter.name, text, diagnostics, shot).lastInsertRowid);
    })();
  }

  /** Reports newest first, those from `since` (ms since 1970) on when given. */
  list(since = 0): FeedbackReport[] {
    return this.db.query<Row, [number]>(`SELECT id, created_at, account_id, character_id, character_name, text, diagnostics,
      COALESCE(length(screenshot), 0) AS shot_bytes FROM feedback WHERE created_at >= ? ORDER BY created_at DESC, id DESC`)
      .all(since).map((row) => {
        const { server, ...diagnostics } = JSON.parse(row.diagnostics) as Record<string, unknown>;
        return {
          id: row.id, createdAt: row.created_at, accountId: row.account_id, characterId: row.character_id,
          characterName: row.character_name, text: row.text, diagnostics, server: (server as ServerVersion | undefined) ?? null,
          shotBytes: row.shot_bytes,
        };
      });
  }

  /** A report's screenshot (JPEG), or null. */
  screenshot(id: number): Uint8Array<ArrayBuffer> | null {
    return this.db.query<{ screenshot: Uint8Array<ArrayBuffer> | null }, [number]>("SELECT screenshot FROM feedback WHERE id = ?").get(id)?.screenshot ?? null;
  }

  close() {
    this.opened?.close();
    this.opened = null;
  }
}

/**
 * Reads a report from `POST /api/feedback`: multipart form data, `report` the JSON `{ text, diagnostics }` and
 * `screenshot` an optional JPEG file. Throws TOO_LARGE past FEEDBACK_BODY_MAX, INVALID_INPUT for anything else malformed.
 */
export async function readSubmission(req: Request): Promise<Submission> {
  if (Number(req.headers.get("content-length") ?? 0) > FEEDBACK_BODY_MAX) throw new FeedbackError("TOO_LARGE", 413);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw new FeedbackError("INVALID_INPUT");
  }
  const report = form.get("report"), shot = form.get("screenshot");
  if (typeof report !== "string" || report.length > FEEDBACK.diagnosticsMax + FEEDBACK.helmTraceMax + FEEDBACK.textMax * 4) throw new FeedbackError("INVALID_INPUT");
  let body: unknown;
  try {
    body = JSON.parse(report);
  } catch {
    throw new FeedbackError("INVALID_INPUT");
  }
  if (!isRecord(body)) throw new FeedbackError("INVALID_INPUT");
  if (shot !== null && typeof shot === "string") throw new FeedbackError("INVALID_INPUT");
  return { text: body.text, diagnostics: body.diagnostics, screenshot: shot ? new Uint8Array(await shot.arrayBuffer()) : null };
}
