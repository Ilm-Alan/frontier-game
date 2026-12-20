// Where a change strands saved data without a migration: each database's baseline (its schema at the first version)
// must open through its migrations into exactly the schema this build declares.
import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveShape } from "../../src/server/shard/store";
import { SHARD_SOURCES } from "../../src/server/shard/registry";
import { FEEDBACK_SHAPE } from "../../src/server/gateway/feedback";
import { ANALYTICS_SHAPE } from "../../src/server/analytics/store";
import { APPLICATION_ID, migrateDatabase, type DatabaseShape } from "../../src/server/save/database";

let dir: string | undefined;
afterEach(() => {
  mock.restore();
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

/** A database's structure as SQLite holds it: each table's columns, keys, indexes and checks, whatever DDL text made it. */
function structure(db: Database): string {
  const tables = db.query<{ name: string; sql: string }, []>(`SELECT name, sql FROM sqlite_schema WHERE type = 'table'
    AND name NOT GLOB 'sqlite_*' AND name != '_frontier_persistence' ORDER BY name`).all();
  return JSON.stringify(tables.map(({ name, sql }) => ({
    name,
    columns: db.query(`SELECT name, upper(type) AS type, "notnull", replace(dflt_value, ' ', '') AS dflt, pk, hidden FROM pragma_table_xinfo(?) ORDER BY cid`).all(name),
    keys: db.query(`SELECT "table", "from", "to", on_update, on_delete FROM pragma_foreign_key_list(?) ORDER BY "table", "from"`).all(name),
    indexes: db.query<{ name: string; unique: number; partial: number }, [string]>(`SELECT name, "unique", partial FROM pragma_index_list(?) ORDER BY name`).all(name)
      .map(index => ({ ...index, columns: db.query(`SELECT name, "desc", coll FROM pragma_index_xinfo(?) WHERE key ORDER BY seqno`).all(index.name) })),
    checks: [...sql.matchAll(/CHECK\s*\((?:[^()]|\([^()]*\))*\)/gi)].map(match => match[0].replace(/\s+/g, "").toUpperCase()).sort(),
    flags: db.query("SELECT wr, strict FROM pragma_table_list WHERE schema = 'main' AND name = ?").get(name),
  })), null, 1);
}

const DATABASES: readonly (readonly [string, DatabaseShape])[] = [
  ["save", saveShape([...new Set(Object.values(SHARD_SOURCES).flatMap(source => source.module.schema))])],
  ["feedback", FEEDBACK_SHAPE],
  ["analytics", ANALYTICS_SHAPE],
];

test.each(DATABASES)("the %s database at its first version opens in this build into exactly the schema it declares", (name, shape) => {
  // A migration names its backup and versions on the console.
  spyOn(console, "log").mockImplementation(() => {});
  const path = join(dir = mkdtempSync(join(tmpdir(), `frontier-${name}-baseline-`)), `${name}.sqlite`);
  const saved = new Database(path, { create: true }), fresh = new Database(":memory:");
  try {
    saved.exec(readFileSync(join(import.meta.dir, "baselines", `${name}.sql`), "utf8"));
    saved.exec(`PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = ${shape.first}`);
    migrateDatabase(saved, path, shape);
    migrateDatabase(fresh, ":memory:", shape);
    // A schema change without its migration fails here: the saved database differs from a new one.
    expect(structure(saved), `the ${name} database's schema changed without a migration: add one to ${shape.home}`).toBe(structure(fresh));
  } finally { saved.close(); fresh.close(); }
});
