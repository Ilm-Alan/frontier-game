import { afterAll, afterEach } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { closeDom } from "./harness/chrome";

// A preload hook belongs to the whole test run, not whichever fixture imports the pool first.
afterAll(closeDom, 30_000);

// Tests never touch the real databases, backups or TLS identity: the files under state/ (a running server's -wal/-shm
// aside) are the same after every test as before the run.
const STATE = join(import.meta.dir, "../state");
const files = () => {
  try { return readdirSync(STATE, { recursive: true, encoding: "utf8" }).filter(name => !/\.sqlite-(wal|shm|journal)$/.test(name)).sort().join("\n"); }
  catch { return ""; }
};
const before = files();
afterEach(() => {
  if (files() !== before) throw new Error("This test added or removed files under state/, the real data: give it a temporary directory");
});
