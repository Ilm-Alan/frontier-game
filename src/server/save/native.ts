import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { isBackupPath } from "./backup";
import { migrateDatabase } from "./database";
import { saveShape } from "../shard/store";
/** Opens a native SQLite connection. Process-mode authorities never call this on the shared save file. */
export function openDatabase(path: string, synchronous: "NORMAL" | "FULL" = "NORMAL"): Database {
  if (path !== ":memory:") {
    if (isBackupPath(path)) throw new Error(`${path} is a backup, never a live database`);
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new Database(path, { create: true });
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = ${synchronous}; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;`);
  return db;
}
/** Opens the gameplay schema before any shard starts. */
export function openStore(path: string, schemas: readonly string[] = []): Database {
  const db = openDatabase(path, "FULL");
  try {
    migrateDatabase(db, path, saveShape(schemas));
    db.query("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

