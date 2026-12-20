import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildIdentity, tuningIdentity } from "../../build/core/identity";

test("code builds follow source bytes across checkouts, not commits or asset publications", async () => {
  const root = await mkdtemp(join(tmpdir(), "frontier-identity-"));
  const left = join(root, "left"), right = join(root, "right");
  const inputs = ["package.json", "bun.lock", "tsconfig.json", "tsconfig.webgl2.json",
    "build/client/main.ts", "build/core/identity.ts", "build/core/asset-file.ts", "tools/lib/bundle.ts",
    "src/server/main.ts", "src/client/main.ts", "src/shared/protocol.ts", "src/shared/landmarks/dead-telescope.ts", "content/items.ts"];
  try {
    for (const file of inputs) await Bun.write(join(left, file), `original ${file}`);
    for (const file of [...inputs].reverse()) await Bun.write(join(right, file), `original ${file}`);
    const original = await buildIdentity(left);
    expect(await buildIdentity(right)).toBe(original);
    for (const file of ["src/server/main.ts", "src/client/main.ts", "src/shared/protocol.ts", "src/shared/landmarks/dead-telescope.ts", "content/items.ts", "bun.lock"]) {
      await Bun.write(join(left, file), `changed ${file}`);
      expect(await buildIdentity(left)).not.toBe(original);
      await Bun.write(join(left, file), `original ${file}`);
    }
    await Bun.write(join(left, "src/server/new.ts"), "untracked runtime code");
    expect(await buildIdentity(left)).not.toBe(original);
    await rm(join(left, "src/server/new.ts"));
    for (const file of [".git/HEAD", "docs/notes.md", "tests/example.test.ts", "dist/assets/manifest.json",
      ".generated/assets/example.pack", "build/space/landmarks/dead-telescope.ts", "src/shared/prop-solids.json", "src/shared/hull-solids.json"])
      await Bun.write(join(left, file), "not runtime source");
    expect(await buildIdentity(left)).toBe(original);
    await rm(join(left, "src/server/main.ts"));
    expect(await buildIdentity(left)).not.toBe(original);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the tuning identity follows content and shared rules alone", async () => {
  const root = await mkdtemp(join(tmpdir(), "frontier-tuning-"));
  try {
    for (const file of ["content/items.ts", "src/shared/rules.ts", "src/server/main.ts", "src/client/main.ts"])
      await Bun.write(join(root, file), `original ${file}`);
    const original = await tuningIdentity(root);
    for (const file of ["src/server/main.ts", "src/client/main.ts", "docs/notes.md"]) await Bun.write(join(root, file), "changed");
    expect(await tuningIdentity(root)).toBe(original);
    for (const file of ["content/items.ts", "src/shared/rules.ts"]) {
      await Bun.write(join(root, file), "changed");
      expect(await tuningIdentity(root)).not.toBe(original);
      await Bun.write(join(root, file), `original ${file}`);
    }
    expect(await tuningIdentity(root)).toBe(original);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
