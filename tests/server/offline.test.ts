import { expect, test } from "bun:test";
import initSqlJs from "sql.js";
import { browserDatabase } from "../../src/offline/sql";
import { DEFAULT_COLOURS } from "../../src/shared/suit";
import { createCaptain } from "../../src/server/character/create";
import { exportCaptain, importCaptain, localShape } from "../../src/server/save/portable";
import { openStore } from "../../src/server/save/native";
import { ZONE_SCHEMA } from "../../src/server/zone/persist";
import { shipOf } from "../../src/server/system/ships";

const SQL = await initSqlJs();
test("only the selected captain, ship and progress cross from hosted play to browser SQLite", () => {
  const hosted = openStore(":memory:", ZONE_SCHEMA);
  const native = new SQL.Database();
  const local = browserDatabase(native);
  try {
    for (const sql of localShape.statements) native.run(sql);
    native.run("PRAGMA foreign_keys = ON; INSERT INTO accounts VALUES ('local','local','')");
    hosted.exec("INSERT INTO accounts VALUES ('private-a','first-login','secret'), ('private-b','second-login','private-hash')");
    const a = createCaptain(hosted, "private-a", "Nina", DEFAULT_COLOURS);
    const b = createCaptain(hosted, "private-b", "Isaac", DEFAULT_COLOURS);
    hosted.query("UPDATE characters SET credits = 235 WHERE id = ?").run(a);
    hosted.query("INSERT INTO friends VALUES (?,?)").run(a,b);
    hosted.query("INSERT INTO sessions VALUES ('secret-token','private-a',1234)").run();
    const save = exportCaptain(hosted, a);
    expect(JSON.stringify(save)).not.toMatch(/private-|secret|first-login|second-login|Isaac/);
    expect(JSON.stringify(save)).not.toContain(b);
    const corrupt = structuredClone(save);
    corrupt.rows.ship_assemblies = [["unowned", "{}"]];
    expect(() => local.transaction(() => importCaptain(local, corrupt, "local"))()).toThrow();
    expect(local.query("SELECT * FROM characters").all()).toEqual([]);
    expect(local.transaction(() => importCaptain(local, save, "local"))()).toBe(a);
    expect(shipOf(local, a)?.id).toBe(shipOf(hosted, a)!.id);
    expect(local.query("SELECT name, credits FROM characters").all()).toEqual([{ name: "Nina", credits: 235 }]);
    expect(exportCaptain(local, a)).toEqual(save);
    expect(local.query("SELECT * FROM sessions").all()).toEqual([]);
  } finally { local.close(); hosted.close(); }
});

test("a failed nested savepoint rolls back only its own credits", () => {
  const native = new SQL.Database(), db = browserDatabase(native);
  try {
    native.run("CREATE TABLE credits (id TEXT PRIMARY KEY, n INTEGER CHECK (n >= 0))");
    const grant = db.query("INSERT INTO credits VALUES (?,?)");
    db.transaction(() => {
      grant.run("first", 5);
      expect(() => db.transaction(() => { grant.run("second", 7); grant.run("third", -1); })()).toThrow();
      grant.run("fourth", 9);
    }).immediate();
    expect(db.query("SELECT sum(n) AS total FROM credits").get()).toEqual({ total: 14 });
  } finally { db.close(); }
});
