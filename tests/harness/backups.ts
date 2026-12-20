import { existsSync, readdirSync } from "node:fs";
import { backupDirectory } from "../../src/server/save/backup";

/** The file names in a database's backups folder, oldest first (none when it has never been backed up). */
export function backupNames(database: string): string[] {
  const directory = backupDirectory(database);
  return existsSync(directory) ? readdirSync(directory).sort() : [];
}
