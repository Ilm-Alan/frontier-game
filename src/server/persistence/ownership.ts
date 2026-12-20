import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

/** Resolve existing ancestors too, so an absent save through a symlink has one owner. */
export function canonicalDatabasePath(path: string): string {
  const parent = dirname(path);
  if (parent === path) return realpathSync(path);
  const absolute = join(canonicalDatabasePath(parent), basename(path));
  if (existsSync(absolute)) return realpathSync(absolute);
  if (lstatSync(absolute, { throwIfNoEntry: false })?.isSymbolicLink())
    throw new Error(`Database path contains dangling symlink ${absolute}; use its target path directly.`);
  return absolute;
}

/** SQLite OS locks survive neither normal exit nor a crash. Never unlink the lock inode. */
export function acquireDatabaseOwnership(path: string): () => void {
  if (path === ":memory:") return () => {};
  const canonical = canonicalDatabasePath(path);
  if (existsSync(canonical) && statSync(canonical).nlink > 1)
    throw new Error(`Cannot own hard-linked database ${canonical}: aliases do not share SQLite WAL files.`);
  const directory = join(tmpdir(), "frontier-database-owners-v1");
  mkdirSync(directory, { recursive: true });
  const key = createHash("sha256").update(canonical).digest("hex");
  let lock: Database | undefined;
  try {
    lock = new Database(join(directory, `${key}.sqlite`), { create: true });
    lock.exec("PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE;");
  } catch (cause) {
    lock?.close();
    throw new Error(`Cannot own database ${canonical}: stop its server or other database command first.`, { cause });
  }
  return () => { lock?.close(); lock = undefined; };
}
