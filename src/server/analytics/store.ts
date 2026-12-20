import { Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { migrateDatabase, type DatabaseShape } from "../save/database";
import type { ServerVersion } from "../gateway/feedback";
import type { AnalyticsData, AnalyticsEvent, AnalyticsKind, RecordedEvent } from "./events";

/** The analytics file beside a server's database: state/db/frontier.sqlite records into state/db/frontier-analytics.sqlite. */
export function analyticsDatabase(database: string): string {
  if (database === ":memory:") return database;
  return join(dirname(database), `${basename(database, extname(database))}-analytics${extname(database) || ".sqlite"}`);
}

// Analytics have their own schema version, independent of the game save.
const SCHEMA = [
  // One server start: the code it ran (`build`: the source and content identity; `tuning`: the content and shared rules
  // alone, build/core/identity.ts; `commit_id`/`dirty`: the checkout).
  `CREATE TABLE IF NOT EXISTS runs (
    id INTEGER PRIMARY KEY, started_at INTEGER NOT NULL, build TEXT, tuning TEXT, commit_id TEXT, dirty INTEGER, dev INTEGER NOT NULL)`,
  // A character in the world, from sign-in to leaving it; `ended_at` null when the server stopped without saying.
  // `test`: a dev-login account's (agents' and tools' captains), never a player's.
  `CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY, run INTEGER NOT NULL REFERENCES runs(id), account_id TEXT NOT NULL, character_id TEXT NOT NULL,
    arrival TEXT NOT NULL, test INTEGER NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER)`,
  "CREATE INDEX IF NOT EXISTS sessions_by_character ON sessions(character_id, started_at)",
  // `data`: the kind's payload as JSON (events.ts AnalyticsData). `place`: the shard key it happened in.
  `CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY, at INTEGER NOT NULL, session INTEGER REFERENCES sessions(id), character_id TEXT NOT NULL,
    kind TEXT NOT NULL, level INTEGER, place TEXT NOT NULL, data TEXT NOT NULL)`,
  "CREATE INDEX IF NOT EXISTS events_by_kind ON events(kind, at)",
  "CREATE INDEX IF NOT EXISTS events_by_character ON events(character_id, at)",
];
/** Its statements and its migrations, oldest first, numbered from 2 (save/database.ts). */
export const ANALYTICS_SHAPE: DatabaseShape = { statements: SCHEMA, first: 1, migrations: [], home: import.meta.path };

/** What the server is running, stamped on its run. */
export interface RunInfo { build: string | null; tuning: string | null; version: ServerVersion | null; dev: boolean }

/** A stored event, its payload parsed. */
export type StoredEvent = { [K in AnalyticsKind]: {
  at: number; session: number | null; character: string; kind: K; level: number | null; place: string; data: AnalyticsData[K];
} }[AnalyticsKind];
export interface StoredSession {
  id: number; character: string; arrival: string; test: boolean; startedAt: number; endedAt: number | null;
  /** Its run's source and content identity, and its tuning (content and shared rules) identity. */
  build: string | null; tuning: string | null;
}

export class AnalyticsStore {
  private opened: Database | null = null;
  private run: number | null = null;
  private nextSession = 0;
  /** Each character's open session id. */
  private readonly open = new Map<string, number>();
  private sessions: [number, string, string, string, number, number][] = [];
  private ended: [number, number][] = [];
  private events: [RecordedEvent, number | null][] = [];
  private failing = false;

  /** An existing file is opened at once, so a file this build cannot carry forward stops the server's start. */
  constructor(readonly path: string, private readonly info: RunInfo, private readonly wallNow: () => number = Date.now,
    private readonly readOnly = false) {
    if (!readOnly && path !== ":memory:" && existsSync(path)) void this.db;
  }

  private get db(): Database {
    if (this.opened) return this.opened;
    if (this.readOnly) return (this.opened = new Database(this.path, { readonly: true }));
    if (this.path !== ":memory:") mkdirSync(dirname(this.path), { recursive: true });
    const db = new Database(this.path, { create: true });
    try {
      migrateDatabase(db, this.path, ANALYTICS_SHAPE);
      // Losing the last batch to a power cut is acceptable; a write that waits on the disk is not.
      db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;");
      this.nextSession = db.query<{ id: number | null }, []>("SELECT MAX(id) AS id FROM sessions").get()!.id ?? 0;
      return (this.opened = db);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  /** A character came into the world (not a shard transfer): their events from now on belong to this session. */
  begin(accountId: string, characterId: string, arrival: string, test: boolean) {
    this.end(characterId);
    // Session ids continue the file's, so the file is opened here, at the first sign-in.
    try { void this.db; }
    catch (error) { return this.failed(error); }
    const id = ++this.nextSession;
    this.open.set(characterId, id);
    this.sessions.push([id, accountId, characterId, arrival, Number(test), this.wallNow()]);
  }
  /** The character left the world. */
  end(characterId: string) {
    const id = this.open.get(characterId);
    if (id === undefined) return;
    this.open.delete(characterId);
    this.ended.push([id, this.wallNow()]);
  }
  /** Events, each in its character's session as it is now. */
  record(events: readonly RecordedEvent[]) {
    for (const event of events) this.events.push([event, this.open.get(event.character) ?? null]);
  }
  /** An event the gateway itself saw, stamped now. */
  recordAt(place: string, event: AnalyticsEvent) {
    this.record([{ ...event, at: this.wallNow(), place }]);
  }
  /** Writes what is buffered in one transaction; a failure drops it and is reported once until a write succeeds. */
  flush() {
    if (!this.sessions.length && !this.ended.length && !this.events.length) return;
    const sessions = this.sessions, ended = this.ended, events = this.events;
    this.sessions = [];
    this.ended = [];
    this.events = [];
    try {
      const db = this.db;
      this.run = db.transaction(() => {
        const run = this.run ?? Number(db.query("INSERT INTO runs (started_at, build, tuning, commit_id, dirty, dev) VALUES (?, ?, ?, ?, ?, ?)")
          .run(this.wallNow(), this.info.build, this.info.tuning, this.info.version?.commit ?? null,
            this.info.version ? Number(this.info.version.dirty) : null, Number(this.info.dev)).lastInsertRowid);
        const begin = db.query("INSERT INTO sessions (id, run, account_id, character_id, arrival, test, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
        for (const [id, account, character, arrival, test, at] of sessions) begin.run(id, run, account, character, arrival, test, at);
        const add = db.query("INSERT INTO events (at, session, character_id, kind, level, place, data) VALUES (?, ?, ?, ?, ?, ?, ?)");
        for (const [event, session] of events)
          add.run(event.at, session, event.character, event.kind, event.level, event.place, JSON.stringify(event.data));
        const end = db.query("UPDATE sessions SET ended_at = ? WHERE id = ?");
        for (const [id, at] of ended) end.run(at, id);
        return run;
      })();
      this.failing = false;
    } catch (error) {
      this.failed(error);
    }
  }
  private failed(error: unknown) {
    if (!this.failing) console.error("Analytics write failed:", error);
    this.failing = true;
  }

  /** Ends every open session and writes what is left. */
  close() {
    if (!this.readOnly) {
      for (const id of [...this.open.keys()]) this.end(id);
      this.flush();
    }
    this.opened?.close();
    this.opened = null;
  }

  allSessions(): StoredSession[] {
    return this.db.query<{ id: number; character_id: string; arrival: string; test: number; started_at: number; ended_at: number | null;
      build: string | null; tuning: string | null }, []>(
      `SELECT s.id, s.character_id, s.arrival, s.test, s.started_at, s.ended_at, r.build, r.tuning FROM sessions s JOIN runs r ON r.id = s.run
        ORDER BY s.started_at, s.id`).all()
      .map(row => ({ id: row.id, character: row.character_id, arrival: row.arrival, test: !!row.test, startedAt: row.started_at,
        endedAt: row.ended_at, build: row.build, tuning: row.tuning }));
  }
  /** Reading: every event, oldest first. */
  allEvents(): StoredEvent[] {
    return this.db.query<{ at: number; session: number | null; character_id: string; kind: AnalyticsKind; level: number | null; place: string; data: string }, []>(
      "SELECT at, session, character_id, kind, level, place, data FROM events ORDER BY at, id").all()
      .map(row => ({ at: row.at, session: row.session, character: row.character_id, kind: row.kind, level: row.level, place: row.place,
        data: JSON.parse(row.data) }) as StoredEvent);
  }
}
