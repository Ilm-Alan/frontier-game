import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireSlot, releaseSlot } from "../../build/core/slots";

const kind = `test-${process.pid}`;
const dir = join(tmpdir(), `frontier-${kind}-slots`);
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("a slot its creator left empty (died before writing its PID) is reclaimed, not waited on forever", async () => {
  mkdirSync(dir, { recursive: true });
  const stale = join(dir, "slot-0");
  writeFileSync(stale, "");
  const minuteAgo = new Date(Date.now() - 60_000);
  utimesSync(stale, minuteAgo, minuteAgo);
  const slot = await acquireSlot(kind, 1, "FRONTIER_TEST_SLOTS");
  expect(slot).toBe(stale);
  expect(readFileSync(slot, "utf8")).toBe(String(process.pid));
  await releaseSlot(slot);
});
