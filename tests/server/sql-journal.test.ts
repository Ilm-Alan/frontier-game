import { afterEach, describe, expect, test } from "bun:test";
import { Database, type Changes } from "bun:sqlite";
import { createSqlJournal, decodeSqlValue, encodeSqlValue } from "../../src/server/persistence/sql";
import type { SqlDatabase, SqlTransaction, SqlValue } from "../../src/server/persistence/types";

const SCHEMA = `
  PRAGMA foreign_keys = ON;
  CREATE TABLE characters (id TEXT PRIMARY KEY, credits INTEGER NOT NULL CHECK (credits >= 0), location TEXT);
  CREATE TABLE character_items (
    character_id TEXT NOT NULL REFERENCES characters(id), instance_id TEXT NOT NULL,
    count INTEGER NOT NULL CHECK (count > 0), PRIMARY KEY (character_id, instance_id));
  CREATE TABLE audit (id INTEGER PRIMARY KEY, character_id TEXT NOT NULL, credits INTEGER NOT NULL);
  CREATE TRIGGER audit_credits AFTER UPDATE OF credits ON characters BEGIN
    INSERT INTO audit (character_id, credits) VALUES (NEW.id, NEW.credits);
  END;
  INSERT INTO characters VALUES ('ada', 30, 'station'), ('bo', 10, 'ship');
  INSERT INTO character_items VALUES ('ada', 'part', 2), ('bo', 'fuel', 1);
`;
const natives: Database[] = [];
afterEach(() => {
  for (const native of natives) native.close(true);
  natives.length = 0;
});
function memory(schema = SCHEMA, options: { safeIntegers?: boolean; strict?: boolean } = {}) {
  const native = new Database(":memory:", { create: true, ...options });
  natives.push(native);
  native.exec(schema);
  return native;
}
function pair(schema = SCHEMA) {
  const native = memory(schema), replayNative = memory(schema);
  const commits: SqlTransaction[] = [], echoes: SqlTransaction[] = [];
  const journal = createSqlJournal(native, transaction => {
    expect(native.inTransaction).toBe(true); // Only the private checkpoint remains; facade transaction depth is zero.
    commits.push(transaction);
  });
  const replay = createSqlJournal(replayNative, transaction => echoes.push(transaction));
  return { native, replayNative, journal, replay, db: journal.db, commits, echoes };
}
function rows(db: SqlDatabase) {
  return {
    characters: db.query("SELECT * FROM characters ORDER BY id").all(),
    items: db.query("SELECT * FROM character_items ORDER BY character_id, instance_id").all(),
    audit: db.query("SELECT * FROM audit ORDER BY id").all(),
  };
}

describe("SQL journal", () => {
  test("binding codec preserves named values, signed BigInts and byte views through JSON", () => {
    const storage = new Uint8Array([99, 0, 255, 12, 88]);
    const encoded = encodeSqlValue({
      $integer: -9_007_199_254_740_995n, $bytes: storage.subarray(1, 4),
      bigint: "ordinary named key", bytes: false, named: null, $number: 1.25,
    });
    storage.fill(42);
    const roundTrip = JSON.parse(JSON.stringify(encoded)) as SqlValue;
    expect(decodeSqlValue(roundTrip)).toEqual({
      $integer: -9_007_199_254_740_995n, $bytes: new Uint8Array([0, 255, 12]),
      bigint: "ordinary named key", bytes: false, named: null, $number: 1.25,
    });
    expect(Object.isFrozen(encoded)).toBe(true);
    expect(encoded !== null && typeof encoded === "object" && "named" in encoded && Object.isFrozen(encoded.named)).toBe(true);
    for (const value of [null, true, false, 0, 1.5, "captain", 9_007_199_254_740_995n])
      expect(decodeSqlValue(encodeSqlValue(value))).toBe(value);
    const words = new Uint16Array([0x0102, 0xfffe]);
    expect(decodeSqlValue(encodeSqlValue(words))).toEqual(new Uint8Array(words.buffer));
  });

  test("successful outer commit replays actual SQL with identical conditional change metadata", () => {
    const { db, journal, commits, replay, echoes } = pair();
    const metadata: Changes[] = [];
    const returned = db.transaction(() => {
      expect(db.inTransaction).toBe(true);
      metadata.push(db.query("INSERT INTO characters VALUES (?, ?, ?)").run("cy", 7, "station"));
      const spend = db.prepare("UPDATE characters SET credits = credits - ?1 WHERE id = ?2 AND credits >= ?1");
      metadata.push(spend.run(8, "ada"));
      expect(db.query("SELECT credits FROM characters WHERE id = 'ada'").get()).toEqual({ credits: 22 });
      metadata.push(spend.run(100, "ada"));
      expect(db.query("SELECT changes() AS rawChanges, last_insert_rowid() AS lastInsertRowid").get()).toEqual({
        rawChanges: 0, lastInsertRowid: metadata[0]!.lastInsertRowid,
      });
      metadata.push(db.query("INSERT INTO character_items VALUES (?, ?, ?)").run("cy", "ore", 3));
      expect(commits).toHaveLength(0);
      return "read-your-writes";
    }).immediate();
    expect(returned).toBe("read-your-writes");
    expect(commits).toHaveLength(1);
    expect(commits[0]).toHaveLength(4);
    expect(Object.isFrozen(commits[0])).toBe(true);
    for (const statement of commits[0]!) {
      expect(Object.isFrozen(statement)).toBe(true);
      expect(Object.isFrozen(statement.bindings)).toBe(true);
    }

    const oracle = memory();
    const replayedMetadata: Changes[] = [];
    oracle.transaction(() => {
      for (const statement of commits[0]!) {
        const bindings = statement.bindings.map(decodeSqlValue);
        replayedMetadata.push(oracle.run(statement.sql, bindings));
      }
    })();
    expect(replayedMetadata).toEqual(metadata);
    replay.rebase(commits, []);
    expect(rows(replay.db)).toEqual(rows(db));
    expect(rows(oracle)).toEqual(rows(db));
    expect(echoes).toEqual([]);
    journal.rebase(commits, []);
    expect(rows(db)).toEqual(rows(oracle));
    expect(commits).toHaveLength(1);
  });

  test("nested native savepoints roll back both captains and truncate only the failed capture", () => {
    const { db, commits, replay } = pair();
    db.transaction(() => {
      db.query("UPDATE characters SET location = ? WHERE id = ?").run("outside", "ada");
      expect(() => db.transaction(() => {
        db.query("UPDATE characters SET credits = credits - 4 WHERE id = 'ada'").run();
        db.query("UPDATE characters SET credits = credits + 4 WHERE id = 'bo'").run();
        throw new Error("nested failure");
      }).exclusive()).toThrow("nested failure");
      expect(db.query("SELECT id, credits FROM characters ORDER BY id").all()).toEqual([
        { id: "ada", credits: 30 }, { id: "bo", credits: 10 },
      ]);
      db.transaction(() => {
        db.query("UPDATE characters SET location = 'nested' WHERE id = 'bo'").run();
      }).deferred();
    }).immediate();
    expect(commits).toHaveLength(1);
    expect(commits[0]).toHaveLength(2);
    expect(rows(db).audit).toEqual([]);
    replay.rebase(commits, []);
    expect(rows(replay.db)).toEqual(rows(db));
    const before = rows(db);
    expect(() => db.transaction(() => {
      db.query("UPDATE characters SET credits = 0 WHERE id = 'ada'").run();
      db.transaction(() => db.query("UPDATE characters SET credits = 0 WHERE id = 'bo'").run())();
      throw new Error("outer failure");
    })()).toThrow("outer failure");
    expect(rows(db)).toEqual(before);
    expect(commits).toHaveLength(1);
    expect(db.inTransaction).toBe(false);
  });

  test("a real trigger failure rolls back a multi-character trade and emits nothing", () => {
    const schema = `${SCHEMA}
      CREATE TRIGGER reject_bo BEFORE INSERT ON character_items WHEN NEW.character_id = 'bo' BEGIN
        SELECT RAISE(ABORT, 'injected item failure');
      END;`;
    const { db, commits, replay } = pair(schema);
    const before = rows(db);
    expect(() => db.transaction(() => {
      db.query("UPDATE characters SET credits = credits - 5 WHERE id = 'ada'").run();
      db.query("UPDATE characters SET credits = credits + 5 WHERE id = 'bo'").run();
      db.query("DELETE FROM character_items WHERE character_id = 'ada' AND instance_id = 'part'").run();
      db.query("INSERT INTO character_items VALUES ('bo', 'part', 2)").run();
    })()).toThrow("injected item failure");
    expect(rows(db)).toEqual(before);
    expect(commits).toEqual([]);
    expect(rows(replay.db)).toEqual(before);

    db.transaction(() => {
      expect(() => db.transaction(() => {
        db.query("UPDATE characters SET credits = 1 WHERE id IN ('ada', 'bo')").run();
        db.query("DELETE FROM character_items WHERE character_id = 'ada'").run();
        db.query("INSERT INTO character_items VALUES ('bo', 'part', 2)").run();
      })()).toThrow("injected item failure");
      db.query("UPDATE characters SET location = 'saved' WHERE id = 'ada'").run();
    })();
    expect(commits).toHaveLength(1);
    expect(commits[0]).toHaveLength(1);
    expect(rows(db).items).toEqual(before.items);
    expect(rows(db).audit).toEqual([]);
    replay.rebase(commits, []);
    expect(rows(replay.db)).toEqual(rows(db));
  });

  test("prepared and cached statements preserve native bound values, named parameters, BigInts and blobs", () => {
    const schema = "CREATE TABLE payload (id INTEGER PRIMARY KEY, label TEXT, huge INTEGER, bytes BLOB)";
    const { db, commits, replay } = pair(schema);
    const bytes = new Uint8Array([0, 128, 255]);
    const prepared = db.prepare("INSERT INTO payload (label, huge, bytes) VALUES (?, ?, ?)", ["prepared", 9_007_199_254_740_995n, bytes]);
    bytes.fill(7);
    prepared.run();
    prepared.run();
    const sql = "INSERT INTO payload (label, huge, bytes) VALUES ($label, $huge, $bytes)";
    const insert = db.query(sql);
    const named = { $label: "named", $huge: -9_007_199_254_740_995n, $bytes: new Uint8Array([4, 5]) };
    insert.run(named);
    named.$label = "changed by caller";
    named.$bytes.fill(9);
    expect(db.query(sql)).toBe(insert);
    db.query(sql).run();
    expect(commits).toHaveLength(4);
    expect(commits[0]![0]!.bindings).toEqual(commits[1]![0]!.bindings);
    expect(commits[2]![0]!.bindings).toEqual(commits[3]![0]!.bindings);
    const read = "SELECT label, CAST(huge AS TEXT) AS huge, bytes FROM payload ORDER BY id";
    expect(db.query(read).all()).toEqual([
      { label: "prepared", huge: "9007199254740995", bytes: new Uint8Array([0, 128, 255]) },
      { label: "prepared", huge: "9007199254740995", bytes: new Uint8Array([0, 128, 255]) },
      { label: "named", huge: "-9007199254740995", bytes: new Uint8Array([4, 5]) },
      { label: "named", huge: "-9007199254740995", bytes: new Uint8Array([4, 5]) },
    ]);
    replay.rebase(commits, []);
    expect(replay.db.query(read).all()).toEqual(db.query(read).all());
  });

  test("strict named bindings and safe-integer change metadata remain native", () => {
    const schema = "CREATE TABLE payload (id INTEGER PRIMARY KEY, value INTEGER)";
    const native = memory(schema, { strict: true, safeIntegers: true });
    const destination = memory(schema, { strict: true, safeIntegers: true });
    const commits: SqlTransaction[] = [];
    const { db } = createSqlJournal(native, transaction => commits.push(transaction));
    const replay = createSqlJournal(destination, () => { throw new Error("foreign echo"); });
    const inserted = db.query("INSERT INTO payload (id, value) VALUES ($id, $value)").run({
      id: 9_007_199_254_740_995n, value: -9_007_199_254_740_995n,
    });
    expect(inserted).toEqual({ changes: 1, lastInsertRowid: 9_007_199_254_740_995n });
    expect(db.query("SELECT * FROM payload").get()).toEqual({ id: 9_007_199_254_740_995n, value: -9_007_199_254_740_995n });
    replay.rebase(commits, []);
    expect(replay.db.query("SELECT * FROM payload").all()).toEqual(db.query("SELECT * FROM payload").all());
  });

  test("every native statement execution method and direct run/exec writes are captured", () => {
    const { db, commits, replay } = pair("CREATE TABLE entries (id INTEGER PRIMARY KEY, label TEXT)");
    db.run("INSERT INTO entries VALUES (?, ?)", [1, "db.run"]);
    db.exec("INSERT INTO entries VALUES (?, ?)", [2, "db.exec"]);
    db.query("INSERT INTO entries VALUES (?, ?)").run(3, "query.run");
    expect(db.query("INSERT INTO entries VALUES (?, ?) RETURNING label").get(4, "query.get")).toEqual({ label: "query.get" });
    expect(db.query("INSERT INTO entries VALUES (?, ?) RETURNING label").all(5, "query.all")).toEqual([{ label: "query.all" }]);
    expect(db.query("INSERT INTO entries VALUES (?, ?) RETURNING label").values(6, "query.values")).toEqual([["query.values"]]);
    expect(db.query("INSERT INTO entries VALUES (?, ?) RETURNING label").raw(7, "query.raw")).toHaveLength(1);
    expect(Array.from(db.query("INSERT INTO entries VALUES (?, ?) RETURNING label").iterate(8, "query.iterate"))).toEqual([{ label: "query.iterate" }]);
    const iterable = db.prepare("INSERT INTO entries VALUES (?, ?) RETURNING label", [9, "statement.iterator"]);
    expect(Array.from(iterable)).toEqual([{ label: "statement.iterator" }]);
    db.prepare("INSERT INTO entries VALUES (?, ?)").run(10, "prepare.run");
    class ReturnedRow { label!: string }
    const mapped = db.prepare("INSERT INTO entries VALUES (?, ?) RETURNING label");
    expect(Object.is(mapped.as(ReturnedRow), mapped)).toBe(true);
    expect(mapped.get(11, "mapped write")).toBeInstanceOf(ReturnedRow);
    expect(commits).toHaveLength(11);
    expect(commits.every(transaction => transaction.length === 1)).toBe(true);
    replay.rebase(commits, []);
    expect(replay.db.query("SELECT * FROM entries ORDER BY id").all()).toEqual(db.query("SELECT * FROM entries ORDER BY id").all());
    expect(() => db.query("SELECT * FROM entries").native).toThrow("private");
  });

  test("SQL batches, first-statement preparation, comments and trigger bodies replay without hidden writes", () => {
    const { db, commits, replay } = pair("CREATE TABLE entries (id INTEGER PRIMARY KEY, label TEXT)");
    db.exec("SELECT ';not a boundary'; /* ; */ INSERT INTO entries VALUES (1, 'batch'); -- tail\n SELECT 1");
    db.query("INSERT INTO entries VALUES (2, 'first only'); INSERT INTO entries VALUES (99, 'ignored')").run();
    db.prepare<unknown, string[]>("INSERT INTO entries VALUES (3, ?); INSERT INTO entries VALUES (98, 'ignored')", ["prepared only"]).run();
    db.exec(`CREATE TRIGGER rewrite AFTER INSERT ON entries WHEN NEW.id = 4 BEGIN
      UPDATE entries SET label = CASE WHEN NEW.label = ';' THEN 'quoted;value' ELSE 'other' END WHERE id = NEW.id;
      INSERT INTO entries VALUES (5, 'trigger;row');
    END;`);
    db.query("INSERT INTO entries VALUES (4, ';')").run();
    const beforeReads = commits.length;
    db.query("/* SELECT ; */ -- ignored UPDATE\n SELECT * FROM entries").all();
    db.prepare("EXPLAIN SELECT * FROM entries").values();
    db.run("SELECT ';'; -- comment\n SELECT 2");
    db.exec("PRAGMA user_version; SELECT 1");
    expect(commits).toHaveLength(beforeReads);
    expect(db.query("SELECT id FROM entries ORDER BY id").values()).toEqual([[1], [2], [3], [4], [5]]);
    replay.rebase(commits, []);
    expect(replay.db.query("SELECT * FROM entries ORDER BY id").all()).toEqual(db.query("SELECT * FROM entries ORDER BY id").all());
    db.query("WITH selected AS (SELECT 1) UPDATE entries SET label = 'with' WHERE id IN selected").run();
    expect(commits).toHaveLength(beforeReads + 1);
    replay.rebase([commits[commits.length - 1]!], []);
    expect(replay.db.query("SELECT * FROM entries ORDER BY id").all()).toEqual(db.query("SELECT * FROM entries ORDER BY id").all());
  });

  test("foreign rebase is atomic across the batch, does not echo, and leaves local capture usable after failure", () => {
    const { db, commits, replay, echoes } = pair();
    db.transaction(() => {
      db.query("UPDATE characters SET credits = credits - 3 WHERE id = 'ada'").run();
      db.query("UPDATE characters SET credits = credits + 3 WHERE id = 'bo'").run();
    })();
    replay.rebase(commits, []);
    expect(echoes).toEqual([]);
    expect(rows(replay.db)).toEqual(rows(db));
    const before = rows(replay.db);
    const valid: SqlTransaction = [{ sql: "UPDATE characters SET credits = 0 WHERE id = ?", bindings: ["ada"] }];
    const invalid: SqlTransaction = [{ sql: "INSERT INTO character_items VALUES (?, ?, ?)", bindings: ["missing", "ore", 1] }];
    expect(() => replay.rebase([valid, invalid], [])).toThrow();
    expect(rows(replay.db)).toEqual(before);
    expect(echoes).toEqual([]);
    replay.db.query("UPDATE characters SET location = 'after failure' WHERE id = 'bo'").run();
    expect(echoes).toHaveLength(1);
    expect(echoes[0]).toHaveLength(1);
    expect(() => db.transaction(() => replay.rebase([], []))()).not.toThrow();
    expect(() => replay.db.transaction(() => replay.rebase([], []))()).toThrow("during a local transaction");
  });

  test("writer-ordered foreign and own absolute updates survive rebases with the same prepared statements", () => {
    const { native, db, journal, commits } = pair();
    const read = db.query("SELECT location FROM characters WHERE id = ?");
    db.query("UPDATE characters SET location = ? WHERE id = ?").run("gateway-assignment", "ada");
    const local = commits[0]!;
    const foreign: SqlTransaction = [{
      sql: "UPDATE characters SET location = ? WHERE id = ?", bindings: ["old-child-save", "ada"],
    }];
    expect(db.inTransaction).toBe(false);
    expect(native.inTransaction).toBe(true);
    journal.rebase([foreign], [local]);
    expect(read.get("ada")).toEqual({ location: "gateway-assignment" });
    expect(db.query("SELECT location FROM characters WHERE id = ?")).toBe(read);
    expect(commits).toEqual([local]);
    expect(db.inTransaction).toBe(false);
    journal.rebase([local], []);
    expect(read.get("ada")).toEqual({ location: "gateway-assignment" });
    expect(native.inTransaction).toBe(false);
    const oracle = memory();
    oracle.query("UPDATE characters SET location = ? WHERE id = ?").run("old-child-save", "ada");
    oracle.query("UPDATE characters SET location = ? WHERE id = ?").run("gateway-assignment", "ada");
    expect(rows(db)).toEqual(rows(oracle));
  });

  test("foreign named replay cannot replace bindings retained by a cached application statement", () => {
    const { db, journal, commits } = pair();
    const sql = "UPDATE characters SET credits = credits + $amount WHERE id = $id";
    const increment = db.query(sql);
    increment.run({ $amount: 3, $id: "ada" });
    journal.rebase([commits[0]!], []);
    journal.rebase([[{ sql, bindings: [encodeSqlValue({ $amount: 7, $id: "bo" })] }]], []);
    increment.run();
    expect(db.query("SELECT id, credits FROM characters ORDER BY id").all()).toEqual([
      { id: "ada", credits: 36 }, { id: "bo", credits: 17 },
    ]);
    expect(commits).toHaveLength(2);
    journal.rebase([commits[1]!], []);
    expect(db.query("SELECT id, credits FROM characters ORDER BY id").all()).toEqual([
      { id: "ada", credits: 36 }, { id: "bo", credits: 17 },
    ]);
  });

  test("foreign disjoint writes and partial own acknowledgements replay pending increments only once", () => {
    const { native, db, journal, commits } = pair();
    const increment = db.prepare("UPDATE characters SET credits = credits + ? WHERE id = ?");
    increment.run(7, "ada");
    db.query("UPDATE characters SET location = 'optimistic' WHERE id = 'ada'").run();
    const first = commits[0]!, second = commits[1]!;
    const foreign: SqlTransaction = [{
      sql: "UPDATE characters SET credits = credits + ? WHERE id = ?", bindings: [11, "bo"],
    }];
    journal.rebase([foreign], [first, second]);
    expect(db.query("SELECT id, credits FROM characters ORDER BY id").all()).toEqual([
      { id: "ada", credits: 37 }, { id: "bo", credits: 21 },
    ]);
    expect(rows(db).audit).toEqual([
      { id: 1, character_id: "bo", credits: 21 }, { id: 2, character_id: "ada", credits: 37 },
    ]);
    journal.rebase([first], [second]);
    expect(readCredits()).toBe(37);
    expect(db.query("SELECT location FROM characters WHERE id = 'ada'").get()).toEqual({ location: "optimistic" });
    expect(db.inTransaction).toBe(false);
    expect(native.inTransaction).toBe(true);
    journal.rebase([second], []);
    expect(readCredits()).toBe(37);
    expect(native.inTransaction).toBe(false);
    expect(commits).toEqual([first, second]);
    // Previously bound parameters still belong to the same native statement after rollback/replay.
    increment.run();
    expect(readCredits()).toBe(44);
    expect(commits).toHaveLength(3);
    function readCredits() {
      return db.query<{ credits: number }, []>("SELECT credits FROM characters WHERE id = 'ada'").get()!.credits;
    }
  });

  test("RAISE(ROLLBACK) cannot erase earlier optimistic commits or leak a caught failed outer transaction", () => {
    const schema = `${SCHEMA}
      CREATE TRIGGER rollback_bo BEFORE INSERT ON character_items WHEN NEW.character_id = 'bo' BEGIN
        SELECT RAISE(ROLLBACK, 'rollback the trade');
      END;`;
    const { db, journal, commits, replay } = pair(schema);
    db.query("UPDATE characters SET location = 'earlier staged write' WHERE id = 'ada'").run();
    const before = rows(db);
    expect(() => db.transaction(() => {
      db.query("UPDATE characters SET credits = 0 WHERE id IN ('ada', 'bo')").run();
      db.query("INSERT INTO character_items VALUES ('bo', 'part', 2)").run();
    })()).toThrow("rollback the trade");
    expect(rows(db)).toEqual(before);
    expect(commits).toHaveLength(1);
    expect(() => db.transaction(() => {
      expect(() => db.transaction(() => {
        db.query("INSERT INTO character_items VALUES ('bo', 'part', 2)").run();
      })()).toThrow("rollback the trade");
      db.query("UPDATE characters SET credits = 1 WHERE id IN ('ada', 'bo')").run();
    })()).toThrow();
    expect(rows(db)).toEqual(before);
    expect(commits).toHaveLength(1);
    expect(db.inTransaction).toBe(false);
    replay.rebase(commits, []);
    journal.rebase(commits, []);
    expect(rows(db)).toEqual(rows(replay.db));
  });

  test("raw transaction controls cannot bypass capture, even after a write in a SQL batch", () => {
    const { db, commits } = pair();
    const before = rows(db);
    expect(() => db.run("BEGIN")).toThrow("db.transaction()");
    expect(() => db.prepare("SAVEPOINT hidden")).toThrow("db.transaction()");
    expect(() => db.query("COMMIT")).toThrow("db.transaction()");
    expect(() => db.exec("UPDATE characters SET credits = 0; COMMIT")).toThrow("db.transaction()");
    expect(rows(db)).toEqual(before);
    expect(db.inTransaction).toBe(false);
    expect(commits).toEqual([]);
  });
});
