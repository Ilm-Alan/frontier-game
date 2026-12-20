// Audio I/O (WAV, and FLAC for the masters) and the recipe renderer. Every operation edits generated audio: trim, gain, slice, crossfade,
// resample for a pitch (a tonal master into the key, a layer), fade, normalise. Nothing here synthesises a signal: synthesised cues fail by ear.
import { closeSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { AudioRecipe } from "./recipes.ts";

const REPO = resolve(import.meta.dir, "../..");

/** Planar float audio in [-1, 1]. */
export interface Audio { sr: number; channels: Float32Array[] }

export const frames = (a: Audio): number => a.channels[0]?.length ?? 0;
export const seconds = (a: Audio): number => frames(a) / a.sr;
export const db = (v: number): number => 20 * Math.log10(Math.max(v, 1e-12));
export const gain = (dB: number): number => 10 ** (dB / 20);

/** A WAV take (the generator's output, a render) or a FLAC master, by extension. */
export const readAudio = (path: string): Audio => path.endsWith(".flac") ? readFlac(path) : readWav(path);

/** A FLAC master: format from its STREAMINFO, samples decoded by ffmpeg at their own depth (16-bit as `readWav`
 * reads it, deeper as 32-bit), so a master reads exactly as the WAV it was encoded from. */
function readFlac(path: string): Audio {
  const head = Buffer.alloc(42), fd = openSync(path, "r");
  try { readSync(fd, head, 0, 42, 0); } finally { closeSync(fd); }
  if (head.toString("latin1", 0, 4) !== "fLaC" || (head[4]! & 0x7f) !== 0) throw new Error(`${path}: not a FLAC file`);
  const sr = (head[18]! << 12) | (head[19]! << 4) | (head[20]! >> 4), channels = ((head[20]! >> 1) & 7) + 1;
  const bits = (((head[20]! & 1) << 4) | (head[21]! >> 4)) + 1, wide = bits > 16;
  const r = Bun.spawnSync(["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", path, "-f", wide ? "s32le" : "s16le", "-"], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`ffmpeg could not decode ${path}:\n${r.stderr.toString()}`);
  const pcm = r.stdout, view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength), width = wide ? 4 : 2;
  const n = Math.floor(pcm.byteLength / (width * channels));
  const out = Array.from({ length: channels }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) for (let c = 0; c < channels; c++) {
    const p = (i * channels + c) * width;
    out[c]![i] = wide ? view.getInt32(p, true) / 2147483648 : view.getInt16(p, true) / 32768;
  }
  return { sr, channels: out };
}

/** Encodes a take losslessly as a FLAC master; no tags, so the same samples always give the same bytes. */
export function encodeFlac(from: string, to: string): void {
  const r = Bun.spawnSync(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", from, "-map_metadata", "-1",
    "-fflags", "+bitexact", "-flags:a", "+bitexact", "-c:a", "flac", "-compression_level", "12", to], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`ffmpeg could not encode ${from} as FLAC:\n${r.stderr.toString()}`);
}

function readWav(path: string): Audio {
  const buf = readFileSync(path);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const tag = (at: number) => buf.toString("latin1", at, at + 4);
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error(`${path}: not a RIFF/WAVE file`);
  let format = 0, channels = 0, sr = 0, bits = 0, dataAt = -1, dataLen = 0;
  for (let at = 12; at + 8 <= buf.length;) {
    const id = tag(at), len = view.getUint32(at + 4, true), body = at + 8;
    if (id === "fmt ") {
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sr = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
      if (format === 0xfffe) format = view.getUint16(body + 24, true);
    } else if (id === "data") { dataAt = body; dataLen = Math.min(len, buf.length - body); }
    at = body + len + (len & 1);
  }
  if (dataAt < 0 || !channels) throw new Error(`${path}: missing fmt or data chunk`);
  const width = bits / 8, n = Math.floor(dataLen / (width * channels));
  const out = Array.from({ length: channels }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) for (let c = 0; c < channels; c++) {
    const p = dataAt + (i * channels + c) * width;
    out[c]![i] = format === 3 ? (bits === 64 ? view.getFloat64(p, true) : view.getFloat32(p, true))
      : bits === 16 ? view.getInt16(p, true) / 32768
      : bits === 24 ? (((view.getUint8(p + 2) << 24) | (view.getUint8(p + 1) << 16) | (view.getUint8(p) << 8)) >> 8) / 8388608
      : bits === 32 ? view.getInt32(p, true) / 2147483648
      : (() => { throw new Error(`${path}: unsupported ${bits}-bit format ${format}`); })();
  }
  return { sr, channels: out };
}

/** 16-bit PCM, rounded (no dither: dither is added noise). */
export function writeWav(path: string, a: Audio): void {
  const ch = a.channels.length, n = frames(a), bytes = n * ch * 2;
  const buf = Buffer.alloc(44 + bytes);
  buf.write("RIFF", 0, "latin1"); buf.writeUInt32LE(36 + bytes, 4); buf.write("WAVEfmt ", 8, "latin1");
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(ch, 22); buf.writeUInt32LE(a.sr, 24);
  buf.writeUInt32LE(a.sr * ch * 2, 28); buf.writeUInt16LE(ch * 2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "latin1"); buf.writeUInt32LE(bytes, 40);
  for (let i = 0, p = 44; i < n; i++) for (let c = 0; c < ch; c++, p += 2)
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(a.channels[c]![i]! * 32768))), p);
  writeFileSync(path, buf);
}

export const slice = (a: Audio, from: number, to: number): Audio =>
  ({ sr: a.sr, channels: a.channels.map(c => c.slice(Math.max(0, from), Math.min(c.length, to))) });

/** Per-frame absolute peak across channels. */
export function framePeak(a: Audio): Float32Array {
  const n = frames(a), out = new Float32Array(n);
  for (const c of a.channels) for (let i = 0; i < n; i++) { const v = Math.abs(c[i]!); if (v > out[i]!) out[i] = v; }
  return out;
}

export function peak(a: Audio): number {
  let p = 0;
  for (const c of a.channels) for (const v of c) { const m = Math.abs(v); if (m > p) p = m; }
  return p;
}

/** RMS over all channels of frames [from, to). */
export function rms(a: Audio, from = 0, to = frames(a)): number {
  from = Math.max(0, from); to = Math.min(frames(a), to);
  if (to <= from) return 0;
  let s = 0;
  for (const c of a.channels) for (let i = from; i < to; i++) s += c[i]! * c[i]!;
  return Math.sqrt(s / ((to - from) * a.channels.length));
}

/** Loudness used by the class gate and the class conform: the RMS of the loudest 100 ms (10 ms hop), about the span
 * the ear integrates a short sound over. It rises with any gain, unlike an RMS gated relative to the loudest window,
 * so a lift under the limiter always reads as louder; whole-file RMS would rank a sound by its silence and tail. */
const LOUDNESS_WINDOW_MS = 100;
export function loudness(a: Audio): number {
  const w = Math.max(1, Math.round(a.sr * LOUDNESS_WINDOW_MS / 1000)), hop = Math.max(1, Math.round(a.sr / 100)), n = frames(a);
  if (n <= w) return rms(a);
  const energy = new Float64Array(n);
  for (const c of a.channels) for (let i = 0; i < n; i++) energy[i]! += c[i]! * c[i]! / a.channels.length;
  let sum = 0, best = 0;
  for (let i = 0; i < w; i++) sum += energy[i]!;
  for (let at = 0; at + w <= n; at++) {
    if (at % hop === 0) best = Math.max(best, sum);
    if (at + w < n) sum += energy[at + w]! - energy[at]!;
  }
  return Math.sqrt(best / w);
}

export function scale(a: Audio, k: number): Audio {
  return { sr: a.sr, channels: a.channels.map(c => c.map(v => v * k)) };
}

function mono(a: Audio): Audio {
  if (a.channels.length === 1) return a;
  const n = frames(a), out = new Float32Array(n);
  for (const c of a.channels) for (let i = 0; i < n; i++) out[i]! += c[i]! / a.channels.length;
  return { sr: a.sr, channels: [out] };
}

/** First frame whose peak reaches `thresholdDbfs`, minus the pre-roll. */
function onsetFrame(a: Audio, thresholdDbfs: number, preRollMs: number): number {
  const t = gain(thresholdDbfs), p = framePeak(a);
  const i = p.findIndex(v => v >= t);
  return i < 0 ? 0 : Math.max(0, i - Math.round(a.sr * preRollMs / 1000));
}

/** Transposes by `cents` (resampling: a shift up also shortens the sound). */
export function resample(a: Audio, cents: number): Audio {
  if (!cents) return a;
  const r = 2 ** (cents / 1200), n = Math.floor((frames(a) - 1) / r);
  return { sr: a.sr, channels: a.channels.map(c => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = i * r, j = Math.floor(x), f = x - j; out[i] = c[j]! * (1 - f) + c[j + 1]! * f; }
    return out;
  }) };
}

function matchChannels(a: Audio, count: number): Audio {
  if (a.channels.length === count) return a;
  if (count === 1) return mono(a);
  const src = mono(a).channels[0]!;
  return { sr: a.sr, channels: Array.from({ length: count }, () => src.slice()) };
}

/** Equal-power loop: [start, end) with its head replaced by the material after `end` fading out into the head fading
 * in, so the wrap from the last sample to the first is the source's own continuity at `end`. */
function loopAudio(a: Audio, start: number, end: number, crossfadeMs: number): Audio {
  const s = Math.round(start * a.sr), e = Math.round(end * a.sr), x = Math.round(crossfadeMs / 1000 * a.sr);
  if (e + x > frames(a)) throw new Error(`loop end ${end}s + ${crossfadeMs}ms crossfade passes the end (${seconds(a).toFixed(3)}s)`);
  return { sr: a.sr, channels: a.channels.map(c => {
    const out = c.slice(s, e);
    for (let i = 0; i < x; i++) {
      const t = (i + .5) / x;
      out[i] = c[e + i]! * Math.cos(t * Math.PI / 2) + c[s + i]! * Math.sin(t * Math.PI / 2);
    }
    return out;
  }) };
}

interface Rendered {
  audio: Audio;
  /** Where the kept sound starts in the master, seconds. */
  trimStartS: number;
  /** Gain from the master to this render, dB (before the class conform). */
  gainDb: number;
}

/** Applies one recipe to one master. `master` overrides the recipe's master (variants, candidates). */
export function renderRecipe(recipe: AudioRecipe, load: (path: string) => Audio, master = recipe.master): Rendered {
  const prepare = (path: string): { audio: Audio; trim: number } => {
    const raw = load(path), audio = recipe.mono ? mono(raw) : raw;
    const trim = recipe.trimOnset ? onsetFrame(audio, recipe.trimOnset.thresholdDbfs, recipe.trimOnset.preRollMs) : 0;
    return { audio: slice(audio, trim, frames(audio)), trim };
  };
  const main = prepare(master);
  let a = resample(main.audio, recipe.pitchCents ?? 0);
  for (const layer of recipe.layers ?? []) {
    const l = scale(resample(matchChannels(prepare(layer.master).audio, a.channels.length), layer.pitchCents), gain(layer.gainDb));
    const off = Math.round(layer.offsetMs / 1000 * a.sr), n = Math.max(frames(a), off + frames(l));
    a = { sr: a.sr, channels: a.channels.map((c, k) => {
      const out = new Float32Array(n); out.set(c);
      l.channels[k]!.forEach((v, i) => { if (off + i >= 0) out[off + i]! += v; });
      return out;
    }) };
  }
  if (recipe.shapeOnset) {
    const n = Math.round(recipe.shapeOnset.firstMs / 1000 * a.sr), g = recipe.shapeOnset.gainDb;
    for (const c of a.channels) for (let i = 0; i < Math.min(n, c.length); i++) c[i]! *= gain(g * (1 - i / n));
  }
  if (recipe.length) {
    const n = Math.round(recipe.length.seconds * a.sr), f = Math.round(recipe.length.fadeOutMs / 1000 * a.sr);
    a = slice(a, 0, n);
    const len = frames(a);
    for (const c of a.channels) for (let i = Math.max(0, len - f); i < len; i++) c[i]! *= Math.cos(((i - (len - f) + 1) / f) * Math.PI / 2);
  }
  if (recipe.loop) a = loopAudio(a, recipe.loop.start, recipe.loop.end, recipe.loop.crossfadeMs);
  const k = gain(recipe.peakDbfs) / Math.max(peak(a), 1e-9);
  return { audio: scale(a, k), trimStartS: main.trim / main.audio.sr, gainDb: db(k) };
}

/** At most this much peak reduction lifts a quiet render toward its class: beyond it a generated transient audibly
 * flattens. */
export const MAX_LIMIT_DB = 6;
/** Look-ahead and release of the limiter: the look-ahead lets gain fall before a peak instead of clipping it; the
 * release returns gain over 60 ms so the body after a transient does not pump. */
const LOOKAHEAD_MS = 3;
const RELEASE_MS = 60;
/** A lifted render aims 1 dB under its class median: inside the ±2 dB gate with the least limiting. */
const LIFT_TARGET_DB = -1;
/** Step by which a lift backs off until the render's own gates accept it. */
const LIFT_BACKOFF_DB = .5;

function movingMin(x: Float32Array, radius: number): Float32Array {
  const out = new Float32Array(x.length), q: number[] = [];
  let head = 0;
  for (let i = 0; i < x.length + radius; i++) {
    if (i < x.length) { while (q.length > head && x[q[q.length - 1]!]! >= x[i]!) q.pop(); q.push(i); }
    const c = i - radius;
    if (c < 0) continue;
    while (q[head]! < c - radius) head++;
    out[c] = x[q[head]!]!;
  }
  return out;
}

/** Lifts by `liftDb`, then a look-ahead peak limiter holds every sample under `ceilingDbfs`. Gain only: it turns the
 * generated sound's own peaks down and its body up, and adds nothing. */
export function limit(a: Audio, liftDb: number, ceilingDbfs: number): Audio {
  const lifted = scale(a, gain(liftDb)), c = gain(ceilingDbfs), p = framePeak(lifted), n = p.length;
  const need = p.map(v => Math.min(1, c / Math.max(v, 1e-12)));
  const L = Math.max(1, Math.round(a.sr * LOOKAHEAD_MS / 1000)), held = movingMin(need, L);
  // A centred mean over half the hold keeps every averaged value under the need at any peak it covers.
  const h = L >> 1, g = new Float32Array(n), r = Math.exp(-1 / (a.sr * RELEASE_MS / 1000));
  let sum = 0, lo = 0, hi = 0, prev = 1;
  for (let i = 0; i < n; i++) {
    while (hi < Math.min(n, i + h + 1)) sum += held[hi++]!;
    while (lo < i - h) sum -= held[lo++]!;
    prev = Math.min(sum / (hi - lo), prev * r + (1 - r));
    g[i] = prev;
  }
  const out = { sr: a.sr, channels: lifted.channels.map(ch => ch.map((v, i) => v * g[i]!)) };
  const over = peak(out) / c;
  return over > 1 ? scale(out, 1 / over) : out;
}

/** Loudness reachable by lifting under the ceiling with at most `MAX_LIMIT_DB` of limiting, dB. */
export const liftedLevelDb = (a: Audio, ceilingDbfs: number): number => db(loudness(limit(a, MAX_LIMIT_DB, ceilingDbfs)));

interface Conformed { audio: Audio; medianDb: number; gainDb: number; limitedDb: number }

/** Conform loudness inside a class of sound. Every render arrives at its peak ceiling. One louder (`loudness`) than
 * the class median is turned down to it; one quieter is lifted toward it (1 dB under) with at most `MAX_LIMIT_DB` of
 * look-ahead limiting, so a peaky sound is not left quieter than its class by its crest factor alone. `accept` bounds
 * the lift: a shot or impact is lifted only as far as its onset still meets its attack and lead gates. The class gate
 * (±2 dB of the median) then holds or names the cue that cannot get there. */
export function conformClasses<K>(items: readonly { key: K; cls: string; audio: Audio; ceilingDbfs: number; accept?: (a: Audio) => boolean }[]): Map<K, Conformed> {
  const out = new Map<K, Conformed>();
  for (const cls of new Set(items.map(i => i.cls))) {
    const members = items.filter(i => i.cls === cls), levels = members.map(m => db(loudness(m.audio)));
    const medianDb = median(levels);
    members.forEach((m, i) => {
      const level = levels[i]!, target = medianDb + LIFT_TARGET_DB;
      if (level >= medianDb) { out.set(m.key, { audio: scale(m.audio, gain(medianDb - level)), medianDb, gainDb: medianDb - level, limitedDb: 0 }); return; }
      if (level >= target) { out.set(m.key, { audio: m.audio, medianDb, gainDb: 0, limitedDb: 0 }); return; }
      // Renders arrive at their ceiling, so the lift is also the most the limiter takes off a peak.
      const at = (lift: number) => limit(m.audio, lift, m.ceilingDbfs);
      let lo = 0, hi = MAX_LIMIT_DB;
      if (db(loudness(at(hi))) <= target) lo = hi;
      else for (let k = 0; k < 14; k++) { const mid = (lo + hi) / 2; if (db(loudness(at(mid))) < target) lo = mid; else hi = mid; }
      let lift = lo === MAX_LIMIT_DB ? lo : hi, audio = at(lift);
      while (lift > 0 && m.accept && !m.accept(audio)) { lift = Math.max(0, lift - LIFT_BACKOFF_DB); audio = lift ? at(lift) : m.audio; }
      out.set(m.key, { audio, medianDb, gainDb: lift, limitedDb: lift });
    });
  }
  return out;
}

export function median(v: readonly number[]): number {
  const s = [...v].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Output names: the cue, then `<cue>-2`, `<cue>-3`… for its variants. */
export function renderTargets(recipe: AudioRecipe): { name: string; master: string }[] {
  return [recipe.master, ...(recipe.variants ?? [])].map((master, i) => ({ name: i ? `${recipe.cue}-${i + 1}` : recipe.cue, master }));
}

export const repoPath = (p: string): string => resolve(REPO, p);
