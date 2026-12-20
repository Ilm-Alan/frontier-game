// The cue bank: every cue file but the music, end to end in one file, with its index (src/shared/audio-content.ts
// `CUE_BANK`, `CUE_INDEX`). The build measures each shipped file as the client hears it, decoded from its Opus, so the
// client mixes it at its level and lands it on its moment without measuring anything.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CUE_BANK, CUE_INDEX, MIX, TIMING, cueOfFile, type CueEntry, type Mix } from "../../src/shared/audio-content.ts";
import { RECIPES, type AudioRecipe } from "./recipes.ts";

/** The channels a cue is encoded with (build.ts `encode`): the speech-band buses mono, music stereo. */
export const encodedChannels = (recipe: AudioRecipe): number => recipe.bus === "sfx" || recipe.bus === "ui" ? 1 : 2;

/** The rate the build decodes at: Opus's own. A cue's level and arrival do not depend on it. */
const RATE = 48_000;
/** This module's own code: a kept measure is of the file and of the way it was measured. */
const CODE = createHash("sha256").update(readFileSync(import.meta.path)).digest("hex").slice(0, 16);

/** Seconds into a one-shot that its noise arrives (`TIMING`), from its channels at `sampleRate`. */
export function arrivalOf(channels: readonly Float32Array[], sampleRate: number): number {
  const n = channels[0]?.length ?? 0, half = Math.max(1, Math.round(sampleRate * TIMING.envelopeMs / 1000)) >> 1;
  // The peak over the channels, then its centred moving mean (metrics.ts `transient`'s envelope).
  const peak = new Float32Array(n);
  for (const channel of channels) for (let i = 0; i < n; i++) peak[i] = Math.max(peak[i]!, Math.abs(channel[i]!));
  const envelope = new Float32Array(n);
  let sum = 0, lo = 0, hi = 0, top = 0;
  for (let i = 0; i < n; i++) {
    while (hi < Math.min(n, i + half + 1)) sum += peak[hi++]!;
    while (lo < i - half) sum -= peak[lo++]!;
    envelope[i] = sum / (hi - lo);
    top = Math.max(top, envelope[i]!);
  }
  const floor = top * 10 ** (TIMING.belowDb / 20);
  return top > 0 ? Math.max(0, envelope.findIndex((v) => v >= floor)) / sampleRate : 0;
}

/** A cue's level as `Mix.level` measures it: RMS of the loudest 100 ms (10 ms hop), or a loop's whole-file RMS. */
export function cueLevel(channels: readonly Float32Array[], sampleRate: number, sustained: boolean): number {
  const n = channels[0]?.length ?? 0;
  const energy = (i: number) => {
    let sum = 0;
    for (const channel of channels) sum += channel[i]! * channel[i]! / channels.length;
    return sum;
  };
  const window = Math.round(sampleRate / 10), hop = Math.round(sampleRate / 100);
  let sum = 0;
  if (sustained || n <= window) {
    for (let i = 0; i < n; i++) sum += energy(i);
    return Math.sqrt(sum / Math.max(1, n));
  }
  let best = 0;
  for (let i = 0; i < window; i++) sum += energy(i);
  for (let at = 0; at + window <= n; at++) {
    if (at % hop === 0) best = Math.max(best, sum);
    if (at + window < n) sum += energy(at + window) - energy(at);
  }
  return Math.sqrt(best / window);
}

/** An Opus file decoded as the client decodes it: its own channels (the encoder's `-ac`), at `RATE`. */
function decode(opus: string, channels: number): Float32Array[] {
  const r = Bun.spawnSync(["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", opus, "-f", "f32le", "-ac", String(channels), "-ar", String(RATE), "-"],
    { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`ffmpeg could not decode ${opus}:\n${r.stderr.toString()}`);
  const bytes = r.stdout, samples = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4), frames = samples.length / channels;
  return Array.from({ length: channels }, (_, c) => Float32Array.from({ length: frames }, (_, i) => samples[i * channels + c]!));
}

/**
 * Writes the bank and its index into `outDir` from the Opus files in `cache`. A file's measure is kept beside it, keyed
 * by its encode's own key (`<name>.key`), so only a redone cue is decoded again. Returns the two written paths.
 */
export function writeCueBank(names: readonly string[], cache: string, outDir: string): string[] {
  const index: Record<string, CueEntry> = {}, parts: Uint8Array[] = [];
  let at = 0;
  for (const name of names) {
    const opus = join(cache, `${name}.opus`), stamp = join(cache, `${name}.key`), kept = join(cache, `${name}.cue.json`);
    const key = existsSync(stamp) ? `${readFileSync(stamp, "utf8")}:${CODE}` : null;
    const held = key && existsSync(kept) ? JSON.parse(readFileSync(kept, "utf8")) as { key: string; level: number; arrival: number } : null;
    let measured = held?.key === key ? held : null;
    if (!measured) {
      const mix: Mix = MIX[cueOfFile(name)], channels = decode(opus, encodedChannels(RECIPES[cueOfFile(name)]));
      const sustained = !!mix.sustained;
      measured = { key: key ?? "", level: cueLevel(channels, RATE, sustained), arrival: sustained ? 0 : arrivalOf(channels, RATE) };
      if (key) writeFileSync(kept, JSON.stringify(measured));
    }
    const bytes = readFileSync(opus);
    index[name] = { at, bytes: bytes.byteLength, level: measured.level, arrival: measured.arrival };
    parts.push(bytes);
    at += bytes.byteLength;
  }
  const bank = join(outDir, CUE_BANK), indexFile = join(outDir, CUE_INDEX);
  writeFileSync(bank, Buffer.concat(parts));
  writeFileSync(indexFile, JSON.stringify(index));
  return [bank, indexFile];
}
