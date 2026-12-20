import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runDatabaseCommand } from "../../tools/database/main";
import { acquireDatabaseOwnership } from "../../src/server/persistence/ownership";
import { startServer, type RunningServer } from "../../src/server/gateway/http";
import { FeedbackStore, feedbackDatabase } from "../../src/server/gateway/feedback";
import { backupDirectory } from "../../src/server/save/backup";
import { shard as plain } from "../harness/plain-shard";

const directories: string[] = [];
let app: RunningServer | undefined;
afterEach(async () => {
  try { await app?.stop(); } finally {
    app = undefined;
    for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
  }
});
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "frontier-database-admin-"));
  directories.push(directory);
  return { directory, path: join(directory, "game.sqlite") };
}
function create(path: string, value = "original"): Database {
  const db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE saved(value TEXT); PRAGMA user_version=7;");
  db.query("INSERT INTO saved VALUES (?)").run(value);
  return db;
}
function value(path: string): string {
  const db = new Database(path, { readonly: true });
  try { return db.query<{ value: string }, []>("SELECT value FROM saved").get()!.value; }
  finally { db.close(); }
}
/** The target's backups folder, made: restore reads only from there. */
function backups(path: string): string {
  const directory = backupDirectory(path);
  mkdirSync(directory, { recursive: true });
  return directory;
}
function backupPath(output: string): string { return output.split("Backup retained: ")[1]!; }

test("backup includes committed WAL; restore restores original rows and retains the replaced save", () => {
  const { path } = fixture();
  const db = create(path);
  let backup: string;
  try {
    expect(existsSync(path + "-wal")).toBe(true);
    backup = backupPath(runDatabaseCommand(["backup", "--db", path]));
    expect(value(backup)).toBe("original");
    db.exec("UPDATE saved SET value='changed'");
  } finally { db.close(); }
  const retained = backupPath(runDatabaseCommand(["restore", "--db", path, "--from", backup!, "--confirm", path]));
  expect(value(path)).toBe("original");
  expect(value(retained)).toBe("changed");
  expect(value(backup!)).toBe("original");
});

test("reset requires an explicit matching confirmation and never deletes a sibling", () => {
  const { path } = fixture();
  create(path).close();
  const feedback = feedbackDatabase(path);
  const reports = new FeedbackStore(feedback);
  const reportId = reports.submit({ accountId: "retired-account", characterId: "retired-character", name: "Ada" },
    { text: "Keep this report", diagnostics: {}, screenshot: new Uint8Array([0xff, 0xd8, 0xff, 0x01]) });
  reports.close();
  expect(() => runDatabaseCommand(["reset"])).toThrow("explicit");
  expect(() => runDatabaseCommand(["reset", "--db", path])).toThrow("--confirm");
  expect(() => runDatabaseCommand(["reset", "--db", path, "--confirm", feedback])).toThrow("--confirm");
  expect(value(path)).toBe("original");
  const backup = backupPath(runDatabaseCommand(["reset", "--db", path, "--confirm", path]));
  expect(existsSync(path)).toBe(false);
  expect(value(backup)).toBe("original");
  const preserved = new FeedbackStore(feedback);
  try {
    expect(preserved.list()).toMatchObject([{ id: reportId, text: "Keep this report", characterName: "Ada" }]);
    expect(preserved.screenshot(reportId)).toEqual(new Uint8Array([0xff, 0xd8, 0xff, 0x01]));
  } finally { preserved.close(); }
});

test("invalid and aliased restore sources leave the target unchanged", () => {
  const { path } = fixture();
  create(path).close();
  const directory = backups(path), invalid = join(directory, "invalid.sqlite");
  writeFileSync(invalid, "not a database");
  const restore = (source: string) => runDatabaseCommand(["restore", "--db", path, "--from", source, "--confirm", path]);
  expect(() => restore(invalid)).toThrow();
  expect(() => restore(join(directory, "missing.sqlite"))).toThrow();
  const symbolic = join(directory, "symbolic.sqlite"), hard = join(directory, "hard.sqlite");
  symlinkSync(path, symbolic);
  linkSync(path, hard);
  expect(() => restore(symbolic)).toThrow("separate");
  expect(() => restore(hard)).toThrow("separate");
  expect(value(path)).toBe("original");
});

test("restore to an absent explicit target works without changing its source", () => {
  const { path } = fixture();
  const source = join(backups(path), "source.sqlite");
  create(source).close();
  runDatabaseCommand(["restore", "--db", path, "--from", source, "--confirm", path]);
  expect(value(path)).toBe("original");
  expect(value(source)).toBe("original");
});

test("restore rejects a backup whose copied rows violate its schema", () => {
  const { path } = fixture();
  create(path).close();
  const source = join(backups(path), "invalid-rows.sqlite"), db = new Database(source, { create: true });
  db.exec("CREATE TABLE saved(value INTEGER CHECK(value > 0)); PRAGMA ignore_check_constraints=ON; INSERT INTO saved VALUES (-1);");
  db.close();
  expect(() => runDatabaseCommand(["restore", "--db", path, "--from", source, "--confirm", path])).toThrow();
  expect(value(path)).toBe("original");
});

test("backups live beside the db folder, never in it; the backups folder is never a target, nor the db folder a source", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "frontier-database-admin-")));
  directories.push(root);
  mkdirSync(join(root, "db"));
  const path = join(root, "db", "game.sqlite"), other = join(root, "db", "other.sqlite");
  create(path).close();
  create(other, "other").close();
  const backup = backupPath(runDatabaseCommand(["backup", "--db", path]));
  expect(backup).toMatch(new RegExp(`^${root}/backups/game/\\d{8}T\\d{6}Z-[0-9a-f-]{36}\\.sqlite$`));
  expect(readdirSync(join(root, "db")).every(name => /^(game|other)\.sqlite(-wal|-shm)?$/.test(name))).toBe(true);
  for (const command of [["backup"], ["reset", "--confirm", backup], ["restore", "--from", path, "--confirm", backup]])
    expect(() => runDatabaseCommand([command[0]!, "--db", backup, ...command.slice(1)])).toThrow("backups folder");
  // A live database, or another database's backup, is not this one's backup.
  expect(() => runDatabaseCommand(["restore", "--db", path, "--from", other, "--confirm", path])).toThrow("backups folder");
  const foreign = backupPath(runDatabaseCommand(["backup", "--db", other]));
  expect(() => runDatabaseCommand(["restore", "--db", path, "--from", foreign, "--confirm", path])).toThrow("backups folder");
  expect(value(path)).toBe("original");
});

test("managed server blocks admin commands for gameplay and lazy feedback, including symlink aliases", async () => {
  const { directory, path } = fixture();
  const source = { module: plain, path: new URL("../harness/plain-shard.ts", import.meta.url).pathname };
  app = await startServer({ port: 0, database: path, hosts: "inproc", shards: [{ kind: "ZONE", id: "FARADAY_STATION" }],
    sources: { ZONE: source, SYSTEM: source }, hashCost: { memoryCost: 64, timeCost: 1 } });
  const alias = join(directory, "alias");
  symlinkSync(directory, alias);
  for (const target of [path, feedbackDatabase(path), join(alias, "game.sqlite")]) {
    expect(() => runDatabaseCommand(["backup", "--db", target])).toThrow("Cannot own database");
    expect(() => runDatabaseCommand(["reset", "--db", target, "--confirm", target])).toThrow("Cannot own database");
  }
  await app.stop(); app = undefined;
  expect(existsSync(backupPath(runDatabaseCommand(["backup", "--db", path])))).toBe(true);
});

test("failed startup releases its gameplay claim when feedback is already owned", async () => {
  const { path } = fixture();
  const release = acquireDatabaseOwnership(feedbackDatabase(path));
  const source = { module: plain, path: new URL("../harness/plain-shard.ts", import.meta.url).pathname };
  try {
    await expect(startServer({ port: 0, database: path, hosts: "inproc", shards: [],
      sources: { ZONE: source, SYSTEM: source } })).rejects.toThrow("Cannot own database");
    acquireDatabaseOwnership(path)();
  } finally { release(); }
});

test("parent traversal follows symlinks before choosing the database to reset", () => {
  const { directory, path } = fixture();
  const actual = join(directory, "actual"), target = join(actual, "game.sqlite");
  mkdirSync(join(actual, "nested"), { recursive: true });
  symlinkSync(join(actual, "nested"), join(directory, "alias"));
  create(path, "decoy").close();
  create(target, "intended").close();
  const requested = `${directory}/alias/../game.sqlite`;
  const backup = backupPath(runDatabaseCommand(["reset", "--db", requested, "--confirm", requested]));
  expect(existsSync(path)).toBe(true);
  expect(value(path)).toBe("decoy");
  expect(existsSync(target)).toBe(false);
  expect(value(backup)).toBe("intended");
});

test("hard-link aliases cannot bypass database ownership", () => {
  const { directory, path } = fixture();
  create(path).close();
  const release = acquireDatabaseOwnership(path);
  const alias = join(directory, "alias.sqlite");
  linkSync(path, alias);
  try {
    expect(() => runDatabaseCommand(["backup", "--db", alias])).toThrow();
    expect(() => runDatabaseCommand(["reset", "--db", alias, "--confirm", alias])).toThrow();
    expect(existsSync(alias)).toBe(true);
    expect(value(path)).toBe("original");
  } finally { release(); }
});

test("dangling symlinks cannot acquire an ownership key that changes when the target appears", () => {
  const { directory, path } = fixture();
  const alias = join(directory, "dangling.sqlite");
  symlinkSync(path, alias);
  let release: (() => void) | undefined;
  try {
    expect(() => { release = acquireDatabaseOwnership(alias); }).toThrow();
    expect(existsSync(path)).toBe(false);
    acquireDatabaseOwnership(path)();
  } finally { release?.(); }
});

test("database ownership is released by process death", async () => {
  const { path } = fixture();
  const module = resolve(import.meta.dir, "../../src/server/persistence/ownership.ts");
  const child = Bun.spawn([process.execPath, "-e", `
    import { acquireDatabaseOwnership } from ${JSON.stringify(module)};
    const release = acquireDatabaseOwnership(${JSON.stringify(path)});
    console.log("ready");
    await Bun.stdin.text();
    release();
  `], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  try {
    const reader = child.stdout.getReader();
    try { expect(new TextDecoder().decode((await reader.read()).value)).toContain("ready"); }
    finally { reader.releaseLock(); }
    expect(() => acquireDatabaseOwnership(path)).toThrow("Cannot own database");
    child.kill("SIGKILL"); await child.exited;
    acquireDatabaseOwnership(path)();
  } finally { child.kill(); await child.exited; }
});
