import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { backupDatabase, backupDirectory, isBackupPath } from "../../src/server/save/backup";
import { acquireDatabaseOwnership, canonicalDatabasePath } from "../../src/server/persistence/ownership";

export const DATABASE_HELP = `Usage:
  bun run database backup --db PATH
  bun run database restore --db PATH --from BACKUP --confirm PATH
  bun run database reset --db PATH --confirm PATH

Stop the server before every command (older servers do not hold ownership locks).
There is no default target. Pass gameplay and feedback paths separately.
Backups go to state/backups/<database>/<timestamp>-<uuid>.sqlite (a db folder's sibling), never beside the live database; the command prints the path. Existing backups are never overwritten.
--db may not be inside a backups folder, and restore's BACKUP must be in the target's own backups folder.
Restore/reset require --confirm to resolve to the exact --db path and retain a pre-operation backup when the target exists.
Restore validates and snapshots BACKUP before replacing the target. Reset removes only the explicit database and its SQLite sidecars.
A server never resets a database: it migrates an older one forward at its start, after a verified backup, and refuses to start on one older than the first version it keeps or written by a newer build. Reset is the one deliberate way to start a database over.
`;

function integrity(db: Database): void {
  const rows = db.query("PRAGMA integrity_check").values();
  if (rows.length !== 1 || rows[0]?.[0] !== "ok") throw new Error("Database integrity check failed");
}

function sameFile(left: string, right: string): boolean {
  if (left === right) return true;
  if (!existsSync(left) || !existsSync(right)) return false;
  const a = statSync(left), b = statSync(right);
  return a.dev === b.dev && a.ino === b.ino;
}

function checkpoint(db: Database): void {
  const result = db.query("PRAGMA wal_checkpoint(TRUNCATE)").get() as { busy: number };
  if (result.busy !== 0) throw new Error("Database is busy; stop all database users first");
}

export function runDatabaseCommand(args: readonly string[]): string {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) return DATABASE_HELP;
  const command = args[0];
  if (command !== "backup" && command !== "restore" && command !== "reset") throw new Error(DATABASE_HELP);
  const options = new Map<string, string>();
  for (let i = 1; i < args.length; i += 2) {
    const key = args[i]!, value = args[i + 1];
    if (!["--db", "--from", "--confirm"].includes(key) || options.has(key) || !value || value.startsWith("--"))
      throw new Error(`Invalid argument: ${key}\n${DATABASE_HELP}`);
    options.set(key, value);
  }
  const requested = options.get("--db");
  if (!requested || requested === ":memory:") throw new Error("An explicit on-disk --db PATH is required");
  const path = canonicalDatabasePath(requested);
  if (isBackupPath(path)) throw new Error(`--db ${path} is inside a backups folder; backups are snapshots, never the target`);
  if (command !== "restore" && options.has("--from")) throw new Error("--from is only valid for restore");
  if (command === "backup" && options.has("--confirm")) throw new Error("--confirm is only valid for restore/reset");
  if (command !== "backup" && (!options.get("--confirm") || canonicalDatabasePath(options.get("--confirm")!) !== path))
    throw new Error("Restore/reset require --confirm PATH matching --db PATH exactly");
  const from = options.get("--from");
  if (command === "restore" && (!from || from === ":memory:")) throw new Error("Restore requires --from BACKUP");
  const source = from ? canonicalDatabasePath(from) : undefined;
  if (source && (sameFile(path, source) || ["-wal", "-shm", "-journal"].some(suffix =>
    sameFile(path + suffix, source) || sameFile(path, source + suffix))))
    throw new Error("Restore source must be separate from the target and its SQLite sidecars");
  if (source && dirname(source) !== canonicalDatabasePath(backupDirectory(path)))
    throw new Error(`Restore source must be a file in ${backupDirectory(path)}, this database's backups folder`);
  const release = acquireDatabaseOwnership(path);
  let releaseSource: (() => void) | undefined;
  let staged: string | undefined;
  try {
    if (source) {
      releaseSource = acquireDatabaseOwnership(source);
      if (!statSync(source).isFile() || statSync(source).size === 0) throw new Error("Restore source must be a nonempty SQLite database");
      const input = new Database(source, { readonly: true });
      try {
        integrity(input);
        staged = `${path}.restore-${randomUUID()}.sqlite`;
        input.exec(`VACUUM INTO '${staged.replaceAll("'", "''")}'`);
        chmodSync(staged, 0o600);
      } finally { input.close(); }
      const snapshot = new Database(staged, { readwrite: true });
      try { integrity(snapshot); } finally { snapshot.close(); }
    }
    let backup: string | null = null;
    if (existsSync(path)) {
      const db = new Database(path, { readwrite: true });
      try {
        backup = backupDatabase(db, path);
        if (command !== "backup") checkpoint(db);
      } finally { db.close(); }
    } else if (command === "backup") throw new Error(`Database does not exist: ${path}`);
    if (command !== "backup") {
      // Checkpoint succeeded and all handles are closed; no committed WAL remains.
      for (const suffix of ["-wal", "-shm", "-journal"]) rmSync(path + suffix, { force: true });
      if (command === "restore") { renameSync(staged!, path); staged = undefined; }
      else rmSync(path, { force: true });
    }
    return `${command}: ${path}\n${backup ? `Backup retained: ${backup}` : "Target was absent; no pre-operation backup needed."}`;
  } finally {
    try { if (staged) rmSync(staged, { force: true }); }
    finally { try { releaseSource?.(); } finally { release(); } }
  }
}

if (import.meta.main) {
  try { console.log(runDatabaseCommand(Bun.argv.slice(2))); }
  catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
}
