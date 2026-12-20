import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readStamp, STAMP, type BuildStamp } from "../../build/client/stamp";

test("a dist without a readable stamp counts as never built; a stamp round-trips", async () => {
  const dir = await mkdtemp(join(tmpdir(), "frontier-stamp-"));
  try {
    expect(readStamp(dir)).toBeNull();
    await writeFile(join(dir, STAMP), "{ not json");
    expect(readStamp(dir)).toBeNull();
    await writeFile(join(dir, STAMP), JSON.stringify({ identity: "a", small: "b", assets: "c" }));
    expect(readStamp(dir)).toBeNull();
    const stamp: BuildStamp = { identity: "a", small: "b", assets: "c", complete: true, smallFiles: ["wordmark-frontier.webp"] };
    await writeFile(join(dir, STAMP), JSON.stringify(stamp));
    expect(readStamp(dir)).toEqual(stamp);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
