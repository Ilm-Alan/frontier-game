import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";

/**
 * Where a database's verified backups live: `<root>/backups/<database>/`. A database in a folder named `db` has its
 * folder's parent as root (state/db/frontier.sqlite -> state/backups/frontier/); any other database (a scratch server,
 * a test) has the folder it sits in. Backups never share a folder with a live database.
 */
export function backupDirectory(database: string): string {
  const folder = dirname(database);
  return join(basename(folder) === "db" ? dirname(folder) : folder, "backups", basename(database, extname(database)));
}

/** Whether `path` sits in a backups folder (`<root>/backups/<database>/<file>`): a snapshot, never a live database or a target. */
export function isBackupPath(path: string): boolean {
  return basename(dirname(dirname(path))) === "backups";
}

/** A committed WAL-inclusive snapshot, never an overwrite or a copy of the bare database file. */
export function backupDatabase(db: Database, path: string): string | null {
  if (path === ":memory:") return null;
  if (isBackupPath(path)) throw new Error(`${path} is a backup, not a database`);
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const directory = backupDirectory(path), backup = join(directory, `${stamp}-${randomUUID()}.sqlite`);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (existsSync(backup)) throw new Error(`Backup already exists: ${backup}`);
  try {
    db.query("VACUUM INTO ?").run(backup);
    chmodSync(backup, 0o600);
    // Use a writable handle so SQLite also checks CHECK constraints.
    const copy = new Database(backup, { readwrite: true });
    try {
      const rows = copy.query<{ integrity_check: string }, []>("PRAGMA integrity_check").all();
      if (rows.length !== 1 || rows[0]!.integrity_check !== "ok") throw new Error("Backup integrity check failed");
    } finally { copy.close(); }
    return backup;
  } catch (error) {
    rmSync(backup, { force: true });
    throw error;
  }
}
