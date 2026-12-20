// How every database the server keeps opens (the game save, feedback, analytics): at its latest version, through its
// numbered migrations. A new database is created there. An older one is backed up and the backup verified, then every
// pending migration runs in one transaction. One written by a newer build or not written by this game throws an
// IncompatibleDatabase and is left exactly as it was.
//
// A database's statements are all `CREATE … IF NOT EXISTS`: what a build adds is created at the next open. Anything else
// that changes what a database holds ships with its migration; tests/server/save-shape.test.ts fails a schema change
// that has none.
import { Database } from "bun:sqlite";
import { relative, resolve } from "node:path";
import { backupDatabase } from "./backup";

/** Marks a database this game wrote; its `user_version` is then its migration version. */
export const APPLICATION_ID = 0x46524e54;

/** One numbered step that carries a database from the version before it to `version`. */
export interface Migration {
  readonly version: number;
  /** What it carries forward, as the log names it. */
  readonly name: string;
  /** Runs inside the open's one transaction, foreign-key enforcement off (a table may be rebuilt). */
  readonly up: (db: Database) => void;
}

/** A database's current statements and how every older one it keeps reaches them. */
export interface DatabaseShape {
  readonly statements: readonly string[];
  /** The oldest version it keeps: an older database is refused, never carried forward. */
  readonly first: number;
  /** Every migration, oldest first, numbered from `first` + 1 without gaps. */
  readonly migrations: readonly Migration[];
  /** The module the migrations live in (`import.meta.path`), named in a refusal. */
  readonly home: string;
}

/** A database this build cannot carry forward: it is left exactly as it was, and the server does not start. */
export class IncompatibleDatabase extends Error {
  override readonly name = "IncompatibleDatabase";
}

const pragma = (db: Database, name: "application_id" | "user_version" | "foreign_keys"): number =>
  db.query<Record<string, number>, []>(`PRAGMA ${name}`).get()![name]!;

/** Opens `db` (at `path`) at its shape's latest version, or throws without changing it. */
export function migrateDatabase(db: Database, path: string, shape: DatabaseShape): void {
  const latest = shape.first + shape.migrations.length;
  shape.migrations.forEach((migration, index) => {
    if (migration.version !== shape.first + 1 + index)
      throw new Error(`Migration "${migration.name}" is numbered ${migration.version}; its place makes it ${shape.first + 1 + index}`);
  });
  const refuse = (problems: readonly string[], remedy: string) => new IncompatibleDatabase([
    `This build cannot open the database ${path}, so it will not start; the database was left exactly as it was.`,
    ...problems.map(problem => `  - ${problem}`), remedy,
  ].join("\n"));
  // Invalid or non-idempotent statements fail before the database is touched or backed up.
  for (const sql of shape.statements) if (!/^\s*CREATE\s+(UNIQUE\s+)?(TABLE|INDEX)\s+IF\s+NOT\s+EXISTS\b/i.test(sql))
    throw new Error(`A database statement must be CREATE … IF NOT EXISTS: ${sql.trim().split("\n")[0]}`);
  const scratch = new Database(":memory:");
  try { for (const sql of shape.statements) scratch.exec(sql); } finally { scratch.close(); }
  // Assigned inside the transaction's callback, which narrowing does not follow.
  let migrated = undefined as { from: number; backup: string | null } | undefined;
  const foreignKeys = pragma(db, "foreign_keys");
  // Foreign-key enforcement cannot be changed inside the transaction, and a migration may rebuild a table.
  db.exec("PRAGMA foreign_keys = OFF");
  try {
    db.transaction(() => {
      // The persistence worker's revision table is outside the application's schema.
      const empty = !db.query("SELECT 1 FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND tbl_name != '_frontier_persistence'").get();
      if (!empty && pragma(db, "application_id") !== APPLICATION_ID)
        throw refuse(["It does not carry this game's mark, so no build of it wrote it."], "Restore a verified backup (bun run database restore).");
      const from = empty ? latest : pragma(db, "user_version");
      if (from > latest) throw refuse([`It is at version ${from}, which a newer build wrote; this build knows versions up to ${latest}.`],
        "Run a build at that version or later, or restore a backup taken before it was migrated (bun run database restore).");
      if (from < shape.first) throw refuse([`It is at version ${from}, older than any this build keeps (${shape.first} and later).`],
        "Start it over (bun run database reset), or run an older build.");
      if (from < latest) {
        let backup: string | null = null;
        if (path !== ":memory:") {
          // A separate reader snapshots the committed WAL data while this connection holds the writer lock: VACUUM INTO
          // cannot run inside this transaction.
          const source = new Database(path, { readonly: true });
          try { backup = backupDatabase(source, path); } finally { source.close(); }
        }
        migrated = { from, backup };
        for (const migration of shape.migrations.slice(from - shape.first)) migration.up(db);
      }
      for (const sql of shape.statements) db.exec(sql);
      if (migrated) {
        const problems = db.query<{ table: string; parent: string }, []>("PRAGMA foreign_key_check").all()
          .map(row => `${row.table} has a row whose ${row.parent} is gone`);
        if (problems.length) throw refuse(problems, `A migration in ${relative(resolve(import.meta.dir, "../../.."), shape.home)} left these rows behind.`);
      }
      if (pragma(db, "application_id") !== APPLICATION_ID) db.exec(`PRAGMA application_id = ${APPLICATION_ID}`);
      if (pragma(db, "user_version") !== latest) db.exec(`PRAGMA user_version = ${latest}`);
    }).immediate();
  } finally {
    db.exec(`PRAGMA foreign_keys = ${foreignKeys}`);
  }
  if (migrated) console.log(`Migrated ${path} from version ${migrated.from} to ${latest}${migrated.backup ? `; its previous data is backed up and verified at ${migrated.backup}` : ""}.`);
}
