// The clip bank (src/client/anim/bank.ts): every clip the game plays, derived once here so a page load solves no leg or arm.
// The animation code itself derives them, in a process of its own (so every clip the client authors is in the bank, however
// the build process was started), and the bank is cached by that code's import graph and the data it reads (build/core/pack-key.ts
// `generatorKey`): editing a clip, the rig or a weapon's model rewrites it; nothing else does.
import { join } from "node:path";
import { CLIP_BANK, encodeClips } from "../../src/client/anim/bank";
import { recordClips, type Clip } from "../../src/client/anim/clip";
import { CONTENT } from "../../src/shared/content";
import { assetFileReads } from "../core/asset-file";
import { cached, writeWhole } from "../core/cache";
import { generatorKey, type PackReads } from "../core/pack-key";
import type { AssetId } from "../core/types";

const ROOT = join(import.meta.dir, "../..");

/** What the animation code reads of content: the abilities, whose presentation a weapon's model times its shots and gestures from (anim/person/kit.ts `ability`). */
export const clipReads = (): PackReads => ({ ...assetFileReads(), "CONTENT.abilities": CONTENT.abilities });

/**
 * How far apart two compiled clips are: the largest absolute difference of any key time, value or mask entry, Infinity
 * where their shape (fields, channels, key counts) differs.
 */
export function clipDistance(a: Clip, b: Clip): number {
  if (a.id !== b.id || a.rig !== b.rig || a.duration !== b.duration || a.loop !== b.loop || a.speed !== b.speed || a.additive !== b.additive) return Infinity;
  if (a.events.length !== b.events.length || a.events.some((event, i) => event.t !== b.events[i]!.t || event.event !== b.events[i]!.event)) return Infinity;
  if (a.mask.length !== b.mask.length) return Infinity;
  let worst = 0;
  for (let i = 0; i < a.mask.length; i++) worst = Math.max(worst, Math.abs(a.mask[i]! - b.mask[i]!));
  for (const kind of ["rotations", "moves", "curves"] as const) {
    if (a[kind].length !== b[kind].length) return Infinity;
    for (let c = 0; c < a[kind].length; c++) {
      const x = a[kind][c]!, y = b[kind][c]!;
      if (x.slot !== y.slot || x.width !== y.width || x.times.length !== y.times.length || x.values.length !== y.values.length) return Infinity;
      for (let i = 0; i < x.times.length; i++) worst = Math.max(worst, Math.abs(x.times[i]! - y.times[i]!));
      for (let i = 0; i < x.values.length; i++) worst = Math.max(worst, Math.abs(x.values[i]! - y.values[i]!));
    }
  }
  return worst;
}

/**
 * Derives every clip by importing the animation code (anim/index.ts, whose person and machine sets author them all), and
 * encodes the bank. Run in a fresh process: a clip authored before this recorded it would be missing.
 */
export async function deriveClipBank(): Promise<Uint8Array> {
  const recorded = recordClips();
  // Dynamic, once the recorder runs: the clips are authored as the animation modules load.
  const { CLIPS } = await import("../../src/client/anim");
  const clips: Clip[] = [];
  for (const [id, authored] of recorded) {
    const last = authored.at(-1)!;
    // One id may be authored more than once: a stance's track clip for each gun that shares a base (equal each time), or a
    // machine's authored clip that its grounding replaces under the same id (machines/common.ts groundedClip), the last of
    // which the sets hold.
    if (authored.some(other => clipDistance(last, other) !== 0) && CLIPS.get(id) !== last) throw new Error(`clip ${id} is authored twice, differently, and the animation sets do not hold the last`);
    clips.push(last);
  }
  const missing = [...CLIPS.keys()].filter(id => !recorded.has(id));
  if (missing.length) throw new Error(`clips played but never recorded (authored before the bank's recorder started?): ${missing.join(", ")}`);
  return encodeClips(clips);
}

/** Writes `<outDir>/clips.bin` from .generated/assets/clips-<hash>.bin; a miss derives the bank (a few seconds). */
export async function writeClips(outDir: string): Promise<readonly { name: string; bytes: number }[]> {
  const key = await generatorKey({ id: "clips", entry: "build/clips/clips.ts", extra: [], reads: clipReads });
  const bytes = await cached("clips" as AssetId, key, async () => {
    const child = Bun.spawn([process.execPath, join(import.meta.dir, "clips.ts"), "--derive"], { cwd: ROOT, stdout: "pipe", stderr: "inherit" });
    const out = new Uint8Array(await new Response(child.stdout).arrayBuffer());
    if (await child.exited !== 0) throw new Error("deriving the clip bank failed");
    return out;
  }, undefined, "bin");
  await writeWhole(join(outDir, CLIP_BANK), bytes);
  return [{ name: CLIP_BANK, bytes: bytes.byteLength }];
}

// `bun build/clips/clips.ts --derive`: the bank on stdout; `<outDir>` instead writes it as the build does (through the cache).
if (import.meta.main) {
  const arg = process.argv[2];
  if (!arg) throw new Error("Usage: bun build/clips/clips.ts --derive | <outDir>");
  if (arg === "--derive") await Bun.write(Bun.stdout, await deriveClipBank());
  else for (const { name, bytes } of await writeClips(arg)) console.log(`${name}: ${bytes} B`);
}
