// Publishing measured zone collision: keep untouched zones, even when another generator publishes beside this one.
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SolidBox } from "../../src/shared/world";
import { CACHE, temporaryOf } from "./cache";

type Solids = Readonly<Record<string, readonly SolidBox[]>>;

/** One prop per line, with stable ordering across partial and complete builds. */
export const solidsText = (solids: Solids): string =>
  `{\n${Object.keys(solids).sort().map(id => `  ${JSON.stringify(id)}: ${JSON.stringify(solids[id])}`).join(",\n")}\n}\n`;

/**
 * Publish validated zone results onto the latest combined source, or replace it for a complete build. SQLite's
 * process-safe immediate transaction protects the read/merge/rename, without a stale lock after a killed generator.
 * The transaction does no asynchronous work; measurement and validation happen before taking it.
 */
export function writeZoneSolids(file: string, zones: readonly { zone: string; solids: Solids }[],
  ownership: Readonly<Record<string, readonly string[]>>, complete: boolean,
  lock = join(CACHE, "prop-solids.lock.sqlite")): { changed: boolean; solids: Solids } {
  mkdirSync(dirname(lock), { recursive: true });
  const database = new Database(lock);
  try {
    database.exec("PRAGMA busy_timeout = 30000");
    database.exec("CREATE TABLE IF NOT EXISTS zone_props (zone TEXT PRIMARY KEY, ids TEXT NOT NULL)");
    return database.transaction(() => {
      const before = existsSync(file) ? readFileSync(file, "utf8") : null;
      if (before === null && !complete) throw new Error(`${file}: partial collision publication needs the combined solids source`);
      const solids: Record<string, readonly SolidBox[]> = complete ? {} : JSON.parse(before!);
      if (complete) database.exec("DELETE FROM zone_props");
      const seed = database.query("INSERT OR IGNORE INTO zone_props (zone, ids) VALUES (?, ?)");
      for (const [zone, ids] of Object.entries(ownership)) seed.run(zone, JSON.stringify(ids));
      const previous = database.query<{ ids: string }, [string]>("SELECT ids FROM zone_props WHERE zone = ?");
      const remember = database.query("INSERT OR REPLACE INTO zone_props (zone, ids) VALUES (?, ?)");
      for (const { zone, solids: measured } of zones) {
        const ids: string[] = JSON.parse(previous.get(zone)?.ids ?? "[]");
        for (const id of [...ids, ...(ownership[zone] ?? [])]) delete solids[id];
        Object.assign(solids, measured);
        remember.run(zone, JSON.stringify(Object.keys(measured)));
      }
      const text = solidsText(solids);
      if (before === text) return { changed: false, solids };
      const temporary = temporaryOf(file);
      writeFileSync(temporary, text);
      renameSync(temporary, file);
      return { changed: true, solids };
    }).immediate();
  } finally {
    database.close();
  }
}
