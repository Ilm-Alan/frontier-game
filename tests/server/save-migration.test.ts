import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { startSystem } from "../harness/system";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Harness } from "../harness";
import { activeUpgrades } from "../../src/shared/ship-upgrades";
import { grantShip, saveShip, shipOf } from "../../src/server/system/ships";
import { CONTENT, SHIP_STOCK } from "../../src/shared/content";
import { starterInterior } from "../../src/shared/interior";
import { IncompatibleDatabase, migrateDatabase, type DatabaseShape, type Migration } from "../../src/server/save/database";
import { backupDirectory } from "../../src/server/save/backup";
import { backupNames } from "../harness/backups";

let h: Harness | undefined;
let dir: string | undefined;
// A migration announces itself and its backup on the console.
beforeEach(() => { spyOn(console, "log").mockImplementation(() => {}); });
afterEach(async () => {
  mock.restore();
  await h?.stop();
  h = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});
const start = (database: string) => startSystem({ database });
const scratch = (name: string) => join(dir = mkdtempSync(join(tmpdir(), `frontier-${name}-`)), "frontier.db");
/** The database file, byte for byte (closed: its WAL checkpointed into it). */
const fileHash = (path: string) => Bun.hash(readFileSync(path));
const shape = (statements: readonly string[], migrations: readonly Migration[] = [], first = 1): DatabaseShape => ({ statements, first, migrations, home: import.meta.path });
const version = (db: Database) => db.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version;

test("a save a newer build wrote stops the start and is left byte for byte as it was, with no backup", async () => {
  const path = scratch("refused-save");
  h = await start(path);
  grantShip(h.db, (await h.newPlayer("Ada")).id);
  await h.stop();
  h = undefined;
  const db = new Database(path);
  try { db.exec("PRAGMA user_version = 99"); } finally { db.close(); }
  const before = fileHash(path);
  const refused = await start(path).then(() => null, (error: unknown) => error);
  expect(refused).toBeInstanceOf(IncompatibleDatabase);
  expect(String(refused)).toContain("version 99");
  expect(String(refused)).toContain("left exactly as it was");
  expect(fileHash(path)).toBe(before);
  expect(backupNames(path)).toEqual([]);
});

describe("current saves", () => {
  test("places, pads and objective progress survive restarts without a backup", async () => {
    const path = scratch("current-place");
    h = await start(path);
    const captain = await h.newPlayer("Ada"), shipId = grantShip(h.db, captain.id);
    const ship = shipOf(h.db, captain.id)!;
    ship.state.throttle = 0.5;
    saveShip(h.db, ship);
    await h.stop();
    h = undefined;
    const db = new Database(path);
    const tables = ["accounts", "characters", "character_flags", "character_quests", "character_acquisitions", "ships"];
    let saved: unknown[][];
    try {
      db.exec(`UPDATE characters SET shard = 'ZONE:LUNAR_HIGHPORT', frame = 'LUNAR_HIGHPORT';
        INSERT INTO character_flags SELECT id, 'ZONE:LUNAR_HIGHPORT', 'PAD', 'HIGHPORT_OFFICE_PAD' FROM characters;
        INSERT INTO character_flags SELECT id, 'ZONE:LUNAR_HIGHPORT', 'DISCOVERY', 'HIGHPORT_OFFICE' FROM characters;
        INSERT INTO character_flags SELECT id, 'SYSTEM:SOL', 'DISCOVERY', 'LUNAR_HIGHPORT' FROM characters;
        INSERT INTO character_quests (character_id, quest_id, done, progress) SELECT id, 'LANE_PIRATES', 0, '{"CUTTERS":2}' FROM characters;
        INSERT INTO character_acquisitions SELECT id, 'places', 'ZONE:LUNAR_HIGHPORT:HIGHPORT_OFFICE', 123 FROM characters;
        INSERT INTO character_acquisitions SELECT id, 'places', 'SYSTEM:SOL:LUNAR_HIGHPORT', 123 FROM characters`);
      saved = tables.map(table => db.query(`SELECT * FROM ${table}`).all());
    } finally { db.close(); }
    h = await start(path);
    expect(tables.map(table => h!.db.query(`SELECT * FROM ${table}`).all())).toEqual(saved!);
    expect(shipOf(h.db, captain.id)).toMatchObject({ id: shipId, state: { throttle: 0.5 } });
    expect(backupNames(path)).toEqual([]);
  });

  test("straight upgrades, unlocks, blueprints and acquisition dates survive without a backup", async () => {
    const path = scratch("current-upgrades");
    h = await start(path);
    const captain = await h.newPlayer("Ada"), shipId = grantShip(h.db, captain.id);
    const learned = ["PURSUIT_CORE", "GUNNER_RIG", "BOOST_THRUSTERS", "CABIN_EXTENSION"];
    for (const id of learned) {
      h.db.query("INSERT INTO character_flags VALUES (?, '', 'UPGRADE', ?)").run(captain.id, id);
      h.db.query("INSERT INTO character_acquisitions VALUES (?, 'upgrades', ?, 123)").run(captain.id, id);
      h.db.query("INSERT INTO character_items VALUES (?, ?, ?, 1, 'PACK', 0, ?, NULL)").run(captain.id, id, `BLUEPRINT_${id}`, learned.indexOf(id));
    }
    const tables = ["accounts", "characters", "character_items", "character_flags", "character_acquisitions", "ships"];
    await h.stop();
    h = undefined;
    const db = new Database(path, { readonly: true });
    let saved: unknown[][];
    try { saved = tables.map(table => db.query(`SELECT * FROM ${table}`).all()); }
    finally { db.close(); }
    h = await start(path);
    expect(tables.map(table => h!.db.query(`SELECT * FROM ${table}`).all())).toEqual(saved!);
    expect(shipOf(h.db, captain.id)).toMatchObject({ id: shipId, upgrades: activeUpgrades(new Set(learned)) });
    expect(backupNames(path)).toEqual([]);
  });

  test("Shields saves preserve captains and damage across restarts", async () => {
    const path = scratch("shields-save");
    h = await start(path);
    const saved = [];
    for (const entry of [
      { name: "Dee", defense: { shields: 75 }, shields: 75 },
      { name: "Ed", defense: null, shields: SHIP_STOCK.defense.shields },
    ]) {
      const captain = await h.newPlayer(entry.name), shipId = grantShip(h.db, captain.id);
      h.db.query("UPDATE ships SET defense = ? WHERE id = ?").run(entry.defense ? JSON.stringify(entry.defense) : null, shipId);
      saved.push({ captainId: captain.id, shipId, shields: entry.shields, missingDefense: entry.defense === null });
    }
    for (let restart = 0; restart < 2; restart++) {
      await h.stop();
      h = await start(path);
      expect(h.db.query("SELECT COUNT(*) AS n FROM characters").get()).toEqual({ n: saved.length });
      for (const { captainId, shipId, shields, missingDefense } of saved) {
        expect(shipOf(h.db, captainId)).toMatchObject({ id: shipId, defense: { shields } });
        const row = h.db.query<{ defense: string | null }, [string]>("SELECT defense FROM ships WHERE id = ?").get(shipId)!;
        expect(row.defense === null ? null : JSON.parse(row.defense)).toEqual(missingDefense ? null : { shields });
      }
    }
  });

  test("valid finite flight state, upgrades and damage survive repeated save and restart without rerolling", async () => {
    const path = scratch("flight-save");
    h = await start(path);
    const captain = await h.newPlayer("Ada"), shipId = grantShip(h.db, captain.id);
    const ship = shipOf(h.db, captain.id)!;
    ship.state = {
      position: [1_000_000, -2_000_000, 3_000_000], velocity: [1.25, -2.5, 3.75], drift: [-4, 5, -6],
      orientation: [0, 0, 0, 1], spin: [0.1, -0.2, 0.3], throttle: 0.5, stun: 0.25,
    };
    ship.defense.shields = 12.5;
    const upgrade = Object.values(CONTENT.upgrades)[0]!;
    h.db.query("INSERT INTO character_flags VALUES (?, '', 'UPGRADE', ?)").run(captain.id, upgrade.id);
    saveShip(h.db, ship);
    const before = h.db.query("SELECT state, defense FROM ships WHERE id = ?").get(shipId);
    for (let restart = 0; restart < 2; restart++) {
      await h.stop();
      h = await start(path);
      expect(shipOf(h.db, captain.id)).toMatchObject({
        state: ship.state, defense: { shields: 12.5 }, upgrades: { [upgrade.kind]: upgrade.id },
      });
      expect(h.db.query("SELECT state, defense FROM ships WHERE id = ?").get(shipId)).toEqual(before);
    }
  });
});

test("a saved interior a content change broke loads with the offending pieces back on the bar, fixtures and the rest kept", async () => {
  h = await start(":memory:");
  const captain = await h.newPlayer("Ada"), shipId = grantShip(h.db, captain.id);
  const starter = starterInterior(), piece = starter.placements.find(p => CONTENT.items[p.item]?.kind === "DECOR" && !(CONTENT.items[p.item] as { role?: string }).role && !p.on)!;
  // A copy of a piece left in a room the ship holds but no longer has placed, as a change to its rooms would leave it.
  const spare = Object.keys(CONTENT.rooms).find(design => CONTENT.rooms[design]!.role !== "HELM" && !starter.rooms.some(r => r.design === design))!;
  const broken = { ...starter, rooms: [...starter.rooms, { design: spare, placement: null }], placements: [...starter.placements, { ...piece, id: "adrift", room: spare }] };
  h.db.query("INSERT OR REPLACE INTO ship_assemblies (ship_id, interior) VALUES (?,?)").run(shipId, JSON.stringify(broken));
  const loaded = shipOf(h.db, captain.id)!.interior;
  expect(loaded.placements).toEqual(starter.placements);
  expect(loaded.rooms).toEqual(broken.rooms);
  expect(JSON.parse(h.db.query<{ interior: string }, [string]>("SELECT interior FROM ship_assemblies WHERE ship_id = ?").get(shipId)!.interior)).toEqual(loaded);
});

function rejectShipLoad(characterId: string, column: string) {
  const tables = ["ships", "ship_assemblies", "character_flags"];
  const before = tables.map(table => h!.db.query(`SELECT * FROM ${table}`).all());
  const count = h!.db.query("SELECT total_changes() AS changes").get();
  const shipId = h!.db.query<{ id: string }, [string]>("SELECT id FROM ships WHERE owner_id = ?").get(characterId)!.id;
  expect(() => shipOf(h!.db, characterId)).toThrow(`ship ${shipId} ${column}`);
  expect(tables.map(table => h!.db.query(`SELECT * FROM ${table}`).all())).toEqual(before);
  expect(h!.db.query("SELECT total_changes() AS changes").get()).toEqual(count);
}

test("malformed flight saves throw; a ship saved under another layout of the system restarts at home", async () => {
  h = await start(":memory:");
  const captain = await h.newPlayer("Ada"), shipId = grantShip(h.db, captain.id);
  const row = h.db.query<{ state: string }, [string]>("SELECT state FROM ships WHERE id = ?").get(shipId)!;
  const saved = JSON.parse(row.state) as { layoutKey: string; state: Record<string, unknown>; region: string };
  const { velocity: _velocity, ...missingVelocity } = saved.state;
  const { region: _region, ...missingRegion } = saved;
  const invalid = ["{", "null", "[]", "1", ...[
    {}, { layoutKey: "", state: saved.state, region: saved.region }, { layoutKey: 1, state: saved.state, region: saved.region },
    { layoutKey: saved.layoutKey, state: null, region: saved.region }, { layoutKey: saved.layoutKey, state: [], region: saved.region },
    { layoutKey: "retired-layout", state: null, region: saved.region }, { layoutKey: "retired-layout", state: [], region: saved.region },
    missingRegion, { ...missingRegion, layoutKey: "retired-layout" },
    { ...saved, state: missingVelocity }, { ...saved, state: { ...saved.state, unknown: 1 } },
    { ...saved, region: "NOWHERE" }, { ...saved, region: 1 }, { ...saved, unknown: 1 },
    ...[{ position: null }, { position: [1, 2] }, { velocity: [1, "2", 3] }, { drift: {} },
      { orientation: [0, 0, 1] }, { spin: [0, null, 0] }, { throttle: "1" }, { stun: null }]
      .map(patch => ({ ...saved, state: { ...saved.state, ...patch } })),
  ].map(value => JSON.stringify(value)),
  JSON.stringify({ ...saved, state: { ...saved.state, throttle: "1e400" } }).replace('"1e400"', "1e400")];
  for (const raw of invalid) {
    h.db.query("UPDATE ships SET state = ? WHERE id = ?").run(raw, shipId);
    rejectShipLoad(captain.id, "state");
  }
  const moved = JSON.stringify({ layoutKey: "another-layout", state: { position: [0, 0, 0] }, region: saved.region });
  h.db.query("UPDATE ships SET state = ? WHERE id = ?").run(moved, shipId);
  const placed = shipOf(h.db, captain.id)!;
  expect(placed.state).toMatchObject({ velocity: [0, 0, 0], drift: [0, 0, 0], spin: [0, 0, 0], throttle: 0 });
  expect(placed.state.position.every(Number.isFinite)).toBe(true);
  expect(h.db.query("SELECT state FROM ships WHERE id = ?").get(shipId)).toEqual({ state: moved });
});

describe("migrations", () => {
  const v1 = ["CREATE TABLE IF NOT EXISTS samples(id INTEGER PRIMARY KEY, value TEXT)"];
  const v2 = ["CREATE TABLE IF NOT EXISTS samples(id INTEGER PRIMARY KEY, value TEXT, size INTEGER NOT NULL DEFAULT 0)"];
  const sized: Migration = { version: 2, name: "sample sizes", up: db => db.exec("ALTER TABLE samples ADD COLUMN size INTEGER NOT NULL DEFAULT 0; UPDATE samples SET size = length(value)") };

  test("a new database is created at the latest version", () => {
    const db = new Database(":memory:");
    try {
      migrateDatabase(db, ":memory:", shape(v2, [sized]));
      expect(version(db)).toBe(2);
      db.exec("INSERT INTO samples(id, value) VALUES (1, 'new')");
      expect(db.query("SELECT * FROM samples").get()).toEqual({ id: 1, value: "new", size: 0 });
    } finally { db.close(); }
  });

  test("an older database migrates forward with its rows intact, after a verified backup of every committed row", () => {
    const path = scratch("migrate");
    const db = new Database(path, { create: true });
    try {
      db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;");
      migrateDatabase(db, path, shape(v1));
      // Committed, but only in the WAL.
      db.exec("INSERT INTO samples VALUES (7, 'saved'), (8, 'longer')");
      migrateDatabase(db, path, shape(v2, [sized]));
      expect(db.query("SELECT * FROM samples ORDER BY id").all()).toEqual([{ id: 7, value: "saved", size: 5 }, { id: 8, value: "longer", size: 6 }]);
      expect(version(db)).toBe(2);
      const backups = backupNames(path);
      expect(backups).toHaveLength(1);
      const backup = new Database(join(backupDirectory(path), backups[0]!), { readonly: true });
      try {
        expect(backup.query("PRAGMA integrity_check").all()).toEqual([{ integrity_check: "ok" }]);
        expect(version(backup)).toBe(1);
        expect(backup.query("SELECT * FROM samples ORDER BY id").all()).toEqual([{ id: 7, value: "saved" }, { id: 8, value: "longer" }]);
      } finally { backup.close(); }
      migrateDatabase(db, path, shape(v2, [sized]));
      expect(backupNames(path)).toEqual(backups);
    } finally { db.close(); }
  });

  test("a database this game did not write is refused and left as it was", () => {
    const path = scratch("foreign");
    let db = new Database(path, { create: true });
    db.exec(`${v1[0]}; INSERT INTO samples VALUES (7, 'saved')`);
    db.close();
    const before = fileHash(path);
    db = new Database(path);
    try { expect(() => migrateDatabase(db, path, shape(v1))).toThrow(IncompatibleDatabase); } finally { db.close(); }
    expect(fileHash(path)).toBe(before);
    expect(backupNames(path)).toEqual([]);
  });

  test("a database older than the first version kept is refused and left as it was, pointing at a reset", () => {
    const path = scratch("let-go");
    let db = new Database(path, { create: true });
    try { migrateDatabase(db, path, shape(v1)); db.exec("INSERT INTO samples VALUES (7, 'saved')"); } finally { db.close(); }
    const before = fileHash(path);
    db = new Database(path);
    let refused: unknown = null;
    try { migrateDatabase(db, path, shape(v2, [], 2)); } catch (error) { refused = error; } finally { db.close(); }
    expect(refused).toBeInstanceOf(IncompatibleDatabase);
    expect(String(refused)).toContain("bun run database reset");
    expect(fileHash(path)).toBe(before);
    expect(backupNames(path)).toEqual([]);
  });

  test("migrations are numbered in order from the first version, and statements create only what is absent", () => {
    const db = new Database(":memory:");
    try {
      expect(() => migrateDatabase(db, ":memory:", shape(v2, [{ ...sized, version: 3 }]))).toThrow("its place makes it 2");
      expect(() => migrateDatabase(db, ":memory:", shape(["CREATE TABLE samples(id INTEGER PRIMARY KEY)"]))).toThrow("IF NOT EXISTS");
    } finally { db.close(); }
  });

  test("a migration that rebuilds a table keeps the persistence worker's revision counter", () => {
    const path = scratch("revision");
    const db = new Database(path, { create: true });
    try {
      migrateDatabase(db, path, shape(v1));
      db.exec(`INSERT INTO samples VALUES (7, 'saved');
        CREATE TABLE _frontier_persistence(singleton INTEGER PRIMARY KEY CHECK(singleton = 1), revision INTEGER NOT NULL);
        INSERT INTO _frontier_persistence VALUES (1, 42)`);
      const strict = ["CREATE TABLE IF NOT EXISTS samples(id INTEGER PRIMARY KEY, value TEXT NOT NULL)"];
      const rebuild: Migration = { version: 2, name: "values required", up: db => db.exec(`
        CREATE TABLE samples_new(id INTEGER PRIMARY KEY, value TEXT NOT NULL);
        INSERT INTO samples_new SELECT id, coalesce(value, '') FROM samples;
        DROP TABLE samples; ALTER TABLE samples_new RENAME TO samples`) };
      migrateDatabase(db, path, shape(strict, [rebuild]));
      expect(db.query("SELECT * FROM samples").all()).toEqual([{ id: 7, value: "saved" }]);
      expect(db.query("SELECT revision FROM _frontier_persistence").get()).toEqual({ revision: 42 });
    } finally { db.close(); }
  });

  test.each(["creation", "verification"] as const)("backup %s failure aborts the migration without changing records", failure => {
    const path = scratch(`backup-${failure}`);
    const db = new Database(path, { create: true });
    const checked = ["CREATE TABLE IF NOT EXISTS samples(id INTEGER PRIMARY KEY, value INTEGER CHECK(value > 0))"];
    try {
      migrateDatabase(db, path, shape(checked));
      db.exec("INSERT INTO samples VALUES (7, 7)");
      // A file where the backups folder must go: creating the backup fails. A row breaking its CHECK fails verification.
      if (failure === "creation") writeFileSync(join(dir!, "backups"), "");
      else db.exec("PRAGMA ignore_check_constraints=ON; INSERT INTO samples VALUES (8, -1); PRAGMA ignore_check_constraints=OFF");
      const saved = db.query("SELECT * FROM samples ORDER BY id").all();
      const noted: Migration = { version: 2, name: "note", up: db => db.exec("CREATE TABLE notes(text TEXT)") };
      expect(() => migrateDatabase(db, path, shape([...checked, "CREATE TABLE IF NOT EXISTS notes(text TEXT)"], [noted]))).toThrow();
      expect(db.query("SELECT * FROM samples ORDER BY id").all()).toEqual(saved);
      expect(version(db)).toBe(1);
      expect(db.query("SELECT name FROM sqlite_schema WHERE name = 'notes'").all()).toEqual([]);
      if (failure === "verification") expect(backupNames(path)).toEqual([]);
    } finally { db.close(); }
  });

  test("invalid statements fail before touching the database or taking a backup", () => {
    const path = scratch("invalid-ddl");
    const db = new Database(path, { create: true });
    try {
      migrateDatabase(db, path, shape(v1));
      db.exec("INSERT INTO samples VALUES (7, 'saved')");
      expect(() => migrateDatabase(db, path, shape([...v2, "CREATE TABLE IF NOT EXISTS broken(("], [sized]))).toThrow();
      expect(db.query("SELECT * FROM samples").all()).toEqual([{ id: 7, value: "saved" }]);
      expect(version(db)).toBe(1);
      expect(backupNames(path)).toEqual([]);
    } finally { db.close(); }
  });

  test("tables and indexes a build adds are created at the next open, and the worker's revision table is kept", () => {
    const path = scratch("additions");
    let db = new Database(path, { create: true });
    try {
      migrateDatabase(db, path, shape(v1));
      db.exec(`INSERT INTO samples VALUES (7, 'saved');
        CREATE TABLE _frontier_persistence(singleton INTEGER PRIMARY KEY CHECK(singleton = 1), revision INTEGER NOT NULL);
        INSERT INTO _frontier_persistence VALUES (1, 42)`);
      db.close();
      db = new Database(path);
      const expanded = shape([...v1, "CREATE TABLE IF NOT EXISTS additions(id INTEGER PRIMARY KEY, sample_id INTEGER REFERENCES samples(id))",
        "CREATE INDEX IF NOT EXISTS samples_by_value ON samples(value)"]);
      migrateDatabase(db, path, expanded);
      migrateDatabase(db, path, expanded);
      db.exec("INSERT INTO additions VALUES (1, 7)");
      expect(db.query("SELECT * FROM additions").get()).toEqual({ id: 1, sample_id: 7 });
      expect(db.query("SELECT name FROM sqlite_schema WHERE type = 'index' AND name NOT GLOB 'sqlite_*'").all()).toEqual([{ name: "samples_by_value" }]);
      expect(db.query("SELECT revision FROM _frontier_persistence").get()).toEqual({ revision: 42 });
      expect(backupNames(path)).toEqual([]);
    } finally { db.close(); }
  });
});
