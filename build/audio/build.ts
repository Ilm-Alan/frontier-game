// Renders every recipe from its committed master and encodes Opus.
// bun build/audio/build.ts [--out <dir>]: .generated/audio/<cue>.wav and .opus, then <dir>/audio/ (default dist/assets):
// each music track's .opus, its levels (music.json) and the cue bank of every other cue (cues.bin, cues.json).
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CUE_IDS, LOUDNESS_GROUP, RECIPES, type AudioRecipe, type CueId } from "./recipes.ts";
import { acceptFor } from "./metrics.ts";
import { conformClasses, frames, readAudio, renderRecipe, renderTargets, repoPath, rms, writeWav, type Audio } from "./render.ts";
import { encodedChannels, writeCueBank } from "./cue-bank.ts";
import { streams } from "../../src/shared/audio-content.ts";

const CACHE = repoPath(".generated/audio");
const FFMPEG_MAJOR = 8;

export interface Built { name: string; cue: CueId; master: string; audio: Audio; conformDb: number; limitedDb: number }

/** Every output of every recipe, loudness-conformed within its class. */
export function renderAll(): Built[] {
  const missing = CUE_IDS.flatMap(cue => renderTargets(RECIPES[cue]).filter(t => !existsSync(repoPath(t.master))).map(t => t.master));
  if (missing.length) throw new Error(`audio masters missing:\n  ${missing.join("\n  ")}`);
  const cache = new Map<string, Audio>();
  const load = (p: string) => cache.get(p) ?? (cache.set(p, readAudio(repoPath(p))), cache.get(p)!);
  const items = CUE_IDS.flatMap(cue => renderTargets(RECIPES[cue]).map(t => ({ key: t.name, cue, master: t.master,
    cls: LOUDNESS_GROUP[cue], ceilingDbfs: RECIPES[cue].peakDbfs, accept: acceptFor(cue), audio: renderRecipe(RECIPES[cue], load, t.master).audio })));
  const conform = conformClasses(items);
  return items.map(i => {
    const c = conform.get(i.key)!;
    return { name: i.key, cue: i.cue, master: i.master, audio: c.audio, conformDb: c.gainDb, limitedDb: c.limitedDb };
  });
}

/** ffmpeg ≥ 8 with libopus is a build prerequisite; the Stable Audio runtime never is. */
function requireFfmpeg(): void {
  const help = `bun run build encodes the audio cues and needs ffmpeg >= ${FFMPEG_MAJOR} with libopus on PATH.\n` +
    "  macOS: brew install ffmpeg\n" +
    "  Linux: apt's ffmpeg is older than 8 on current Debian/Ubuntu; use a static build from\n" +
    "    https://github.com/BtbN/FFmpeg-Builds/releases (ffmpeg-n8.*-linux64-gpl) and put its bin/ on PATH";
  if (!Bun.which("ffmpeg")) throw new Error(`ffmpeg not found.\n${help}`);
  const run = (args: string[]) => Bun.spawnSync(["ffmpeg", "-hide_banner", ...args], { stdout: "pipe", stderr: "pipe" }).stdout.toString();
  const major = Number(/ffmpeg version n?(\d+)/.exec(run(["-version"]))?.[1]);
  if (!(major >= FFMPEG_MAJOR)) throw new Error(`ffmpeg ${major || "(unknown version)"} found.\n${help}`);
  if (!/\blibopus\b/.test(run(["-encoders"]))) throw new Error(`ffmpeg has no libopus encoder.\n${help}`);
}

function encodeArgs(recipe: AudioRecipe): string[] {
  const speech = recipe.bus === "sfx" || recipe.bus === "ui";
  return ["-c:a", "libopus", "-b:a", speech ? "64k" : "96k", "-ac", String(encodedChannels(recipe)), "-vbr", "on", "-compression_level", "10"];
}

function encode(recipe: AudioRecipe, wav: string, out: string): void {
  const args = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", wav, ...encodeArgs(recipe), out];
  const r = Bun.spawnSync(args, { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`ffmpeg failed for ${wav}:\n${r.stderr.toString()}`);
}

/**
 * The build's inputs: every master and the code that renders them. Unchanged, the cached Opus files are reused as they
 * are. The masters (about 200 MB) count by size and modification time, as build/client/stamp.ts keys this data.
 */
function inputsKey(): string {
  const hash = createHash("sha256");
  for (const file of ["recipes.ts", "render.ts", "metrics.ts", "build.ts"]) hash.update(readFileSync(join(import.meta.dir, file)));
  const masters = repoPath("assets/audio");
  for (const file of readdirSync(masters).filter(name => name.endsWith(".flac")).sort()) {
    const { size, mtimeMs } = statSync(join(masters, file));
    hash.update(`${file}\0${size}\0${mtimeMs}\0`);
  }
  return hash.digest("hex");
}
/** Relative shipped path of a streamed music track, including the encoding's extension; every other cue is in the bank. */
export const opusFile = (name: string): string => `audio/${name}.opus`;
export const MUSIC_METADATA = "audio/music.json";
export interface MusicMetadata { rms: number; duration: number }
/** The rendered music's whole-file level, without retaining minutes of decoded samples in the client. */
export function musicMetadata(audio: Audio): MusicMetadata {
  return { rms: rms(audio), duration: frames(audio) / audio.sr };
}

/** Renders to.generated/audio and encodes Opus there, then writes <outDir>/audio: each music track's file, and the cue
 * bank (cue-bank.ts) of every other. Unchanged inputs skip the render; an unchanged render keeps its Opus file. */
export function buildAudio(outDir: string): string[] {
  requireFfmpeg();
  mkdirSync(CACHE, { recursive: true });
  mkdirSync(join(outDir, "audio"), { recursive: true });
  const names = CUE_IDS.flatMap(cue => renderTargets(RECIPES[cue]).map(t => t.name));
  const key = inputsKey(), stamp = join(CACHE, "inputs.key");
  if (!existsSync(stamp) || readFileSync(stamp, "utf8") !== key || !names.every(name => existsSync(join(CACHE, `${name}.opus`)))) {
    for (const b of renderAll()) {
      const wav = join(CACHE, `${b.name}.wav`), opus = join(CACHE, `${b.name}.opus`), fileStamp = join(CACHE, `${b.name}.key`);
      writeWav(wav, b.audio);
      const fileKey = createHash("sha256").update(readFileSync(wav)).update(JSON.stringify(RECIPES[b.cue])).update(encodeArgs(RECIPES[b.cue]).join(" ")).digest("hex");
      if (!existsSync(opus) || !existsSync(fileStamp) || readFileSync(fileStamp, "utf8") !== fileKey) {
        encode(RECIPES[b.cue], wav, opus);
        writeFileSync(fileStamp, fileKey);
      }
    }
    writeFileSync(stamp, key);
  }
  const outputs = names.filter(streams).map(name => {
    const out = join(outDir, opusFile(name));
    copyFileSync(join(CACHE, `${name}.opus`), out);
    return out;
  });
  outputs.push(...writeCueBank(names.filter(name => !streams(name)), CACHE, outDir));
  const music: Record<string, MusicMetadata> = {};
  for (const cue of CUE_IDS) {
    const recipe = RECIPES[cue];
    if (recipe.bus !== "music" || !cue.startsWith("music_")) continue;
    // Kept by the render's own key (its WAV and recipe), so the minutes of music are read only when one changes.
    const stamp = join(CACHE, `${cue}.key`), kept = join(CACHE, `${cue}.music.json`);
    const key = existsSync(stamp) ? readFileSync(stamp, "utf8") : null;
    const held = key && existsSync(kept) ? JSON.parse(readFileSync(kept, "utf8")) as { key: string } & MusicMetadata : null;
    music[cue] = held?.key === key ? { rms: held.rms, duration: held.duration } : musicMetadata(readAudio(join(CACHE, `${cue}.wav`)));
    if (key && held?.key !== key) writeFileSync(kept, JSON.stringify({ key, ...music[cue] }));
  }
  const metadata = join(outDir, MUSIC_METADATA);
  writeFileSync(metadata, JSON.stringify(music));
  return [...outputs, metadata];
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  try {
    const at = args.indexOf("--out"), out = at >= 0 ? args[at + 1]! : repoPath("dist/assets");
    console.log(`audio: ${buildAudio(out).length} files (the music, its levels and the cue bank) in ${join(out, "audio")}`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
