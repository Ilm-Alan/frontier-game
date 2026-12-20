import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { solidsText, writeZoneSolids } from "../../build/core/solids-cache";
import type { SolidBox } from "../../src/shared/world";

const BOX: SolidBox[] = [[-1, -1, 1, 1, 1]];

async function fixture(run: (file: string, lock: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "frontier-zone-solids-"));
  try { await run(join(dir, "prop-solids.json"), join(dir, "publication.sqlite")); }
  finally { await rm(dir, { recursive: true, force: true }); }
}

test("concurrent generators merge each zone onto the latest combined collision", async () => {
  await fixture(async (file, lock) => {
    const ownership = Object.fromEntries(["A", "B", "C", "D"].map(zone => [zone, [`${zone}-old`]]));
    await Bun.write(file, solidsText(Object.fromEntries(Object.keys(ownership).map(zone => [`${zone}-old`, BOX]))));
    const module = resolve(import.meta.dir, "../../build/core/solids-cache.ts");
    const children = Object.keys(ownership).map(zone => Bun.spawn([process.execPath, "-e", `
      import { writeZoneSolids } from ${JSON.stringify(module)};
      writeZoneSolids(${JSON.stringify(file)}, [{ zone: ${JSON.stringify(zone)}, solids: ${JSON.stringify({ [`${zone}-new`]: BOX })} }],
        ${JSON.stringify(ownership)}, false, ${JSON.stringify(lock)});
    `], { stdout: "pipe", stderr: "pipe" }));
    for (const child of children) {
      const error = await new Response(child.stderr).text();
      expect(await child.exited, error).toBe(0);
    }
    expect(await Bun.file(file).json()).toEqual(Object.fromEntries(Object.keys(ownership).map(zone => [`${zone}-new`, BOX])));
  });
});

test("a missing combined source cannot silently publish an incomplete world", async () => {
  await fixture(async (file, lock) => {
    expect(() => writeZoneSolids(file, [{ zone: "A", solids: { a: BOX } }], { A: ["a"], B: ["b"] }, false, lock))
      .toThrow("partial collision publication needs the combined solids source");
    expect(await Bun.file(file).exists()).toBe(false);
    writeZoneSolids(file, [{ zone: "A", solids: { a: BOX } }], { A: ["a"] }, true, lock);
    expect(await Bun.file(file).json()).toEqual({ a: BOX });
  });
});
