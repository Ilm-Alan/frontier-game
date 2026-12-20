import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeClips } from "../../src/client/anim/bank";
import { CLIPS, MODEL_SETS } from "../../src/client/anim";
import { PERSON_SET } from "../../src/client/anim/person";
import { clipDistance } from "../../build/clips/clips";

const ROOT = join(import.meta.dir, "../..");

/** A set with its clips by id and its numbers to a millionth: what two authorings of the same set must agree on. */
const normalize = (value: unknown): string => JSON.stringify(value, (_, v: unknown) => {
  if (v && typeof v === "object" && "rotations" in v && "mask" in v && "id" in v) return { clip: v.id };
  if (typeof v === "function") return "fn";
  return typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v;
});

test("the baked bank reproduces every clip the animation code derives, and a client that installs it authors the same sets from it", async () => {
  const derived = Bun.spawn([process.execPath, "build/clips/clips.ts", "--derive"], { cwd: ROOT, stdout: "pipe", stderr: "inherit" });
  const bytes = new Uint8Array(await new Response(derived.stdout).arrayBuffer());
  expect(await derived.exited).toBe(0);
  const bank = decodeClips(bytes);
  let worst = 0;
  for (const [id, clip] of CLIPS) {
    const baked = bank.get(id);
    expect(baked, id).toBeDefined();
    worst = Math.max(worst, clipDistance(clip, baked!));
  }
  // Float32 values: a relative 6e-8 on numbers of at most a few metres.
  expect(worst).toBeLessThan(1e-6);

  const dir = await mkdtemp(join(tmpdir(), "frontier-clip-bank-")), file = join(dir, "clips.bin");
  try {
    await Bun.write(file, bytes);
    const script = `
      import { decodeClips } from "./src/client/anim/bank";
      import { installClips } from "./src/client/anim/clip";
      const bank = decodeClips(new Uint8Array(await Bun.file(${JSON.stringify(file)}).arrayBuffer()));
      installClips(bank);
      const { CLIPS, MODEL_SETS } = await import("./src/client/anim");
      const { PERSON_SET } = await import("./src/client/anim/person");
      const normalize = ${normalize};
      console.log(JSON.stringify({ played: [...CLIPS].every(([id, clip]) => clip === bank.get(id)), sets: normalize({ PERSON_SET, MODEL_SETS }) }));
    `;
    const installed = Bun.spawn([process.execPath, "-e", script], { cwd: ROOT, stdout: "pipe", stderr: "inherit" });
    const out = JSON.parse(await new Response(installed.stdout).text()) as { played: boolean; sets: string };
    expect(await installed.exited).toBe(0);
    expect(out.played).toBe(true);
    expect(out.sets).toBe(normalize({ PERSON_SET, MODEL_SETS }));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
