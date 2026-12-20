// Audio metrics, technical gates and loop-point search.
// bun build/audio/metrics.ts <file.wav|file.flac>… print the raw metrics of each file
// bun build/audio/metrics.ts --gates re-check every committed master through its recipe against the gates
// bun build/audio/metrics.ts --depth [cue…] the depth (centroid, sub share, onset crest, body) of each committed master
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { MIX, type Mix } from "../../src/shared/audio-content.ts";
import { CUE_GATE, CUE_IDS, KEY, LOOP_RULES, LOUDNESS_GROUP, ONSET_SHAPE_LIMIT, RECIPES, type AudioRecipe, type CueId, type LoopRule } from "./recipes.ts";
import {
  loudness, conformClasses, db, framePeak, frames, gain, liftedLevelDb, limit, MAX_LIMIT_DB, peak, readAudio, renderRecipe, renderTargets,
  repoPath, rms, scale, seconds, type Audio,
} from "./render.ts";

/** "Clipped" is |x| ≥ 0.999; leading silence is below −50 dBFS; attack is 10→90 % of the 5 ms envelope. */
const CLIP = .999;
const SILENCE_DBFS = -50;
const ENVELOPE_MS = 5;
/** The gate table. */
export const GATE = {
  attackMs: 15, leadMs: 5, preNoiseDbfs: -40, preNoiseWindowMs: 50, bodyOverLoop: 1.2, loopEdgeDb: 1, classRmsDb: 2,
  edgeS: .5,
} as const;
/** A windup is "rising at release" when its last 150 ms is louder by this much, or brighter by this fraction, than
 * the 150 ms before. Below these the change is within measurement noise of a steady sound. */
const RISE = { windowMs: 150, levelDb: .5, centroid: .02 } as const;
export const sha256 = (path: string): string => createHash("sha256").update(readFileSync(path)).digest("hex");
const round = (v: number, digits = 2): number => Number(v.toFixed(digits));

function movingMean(x: Float32Array, k: number): Float32Array {
  const out = new Float32Array(x.length), h = k >> 1;
  let s = 0, lo = 0, hi = 0;
  for (let i = 0; i < x.length; i++) {
    while (hi < Math.min(x.length, i + h + 1)) s += x[hi++]!;
    while (lo < i - h) s -= x[lo++]!;
    out[i] = s / (hi - lo);
  }
  return out;
}

/** Last 50 ms window within 10 dB of the file's RMS (where the body ends), seconds from the file start. */
function bodyEnd(a: Audio): number {
  const w = Math.round(.05 * a.sr), floor = rms(a) * gain(-10);
  let last = -1;
  for (let i = 0; (i + 1) * w <= frames(a); i++) if (rms(a, i * w, (i + 1) * w) >= floor) last = i;
  return last < 0 ? 0 : (last + 1) * w / a.sr;
}

function adjacentJumps(a: Audio): Float32Array {
  const n = frames(a), d = new Float32Array(Math.max(0, n - 1));
  for (const c of a.channels) for (let i = 1; i < n; i++) { const v = Math.abs(c[i]! - c[i - 1]!); if (v > d[i - 1]!) d[i - 1] = v; }
  return d;
}

function percentile(x: Float32Array, p: number): number {
  const s = Float32Array.from(x).sort();
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))]! : 0;
}

/** Wrap jump: the largest channel step from the last sample back to the first. */
function wrapJump(a: Audio): number {
  return Math.max(...a.channels.map(c => Math.abs(c[0]! - c[c.length - 1]!)));
}

/** The main event: the contiguous run of the 5 ms RMS envelope above −40 dBFS that holds the loudest point. */
function mainRun(a: Audio): { start: number; envelope: Float32Array } {
  const p = framePeak(a), energy = p.map(v => v * v);
  const envelope = movingMean(energy, Math.round(a.sr * ENVELOPE_MS / 1000)).map(Math.sqrt);
  let top = 0;
  for (let i = 1; i < envelope.length; i++) if (envelope[i]! > envelope[top]!) top = i;
  const t = gain(GATE.preNoiseDbfs);
  let start = top;
  while (start > 0 && envelope[start - 1]! >= t) start--;
  return { start, envelope };
}

export interface Transient { attackMs: number; envPeakAtMs: number; hitLeadMs: number; preNoiseDbfs: number }

/** Attack runs from the last sub-10 % point before the envelope first reaches 90 % of its max,
 * so pre-hit noise is measured by its own gate instead of stretching the attack. */
export function transient(a: Audio): Transient {
  const env = movingMean(framePeak(a), Math.max(1, Math.round(a.sr * ENVELOPE_MS / 1000)));
  let max = 0, at = 0;
  env.forEach((v, i) => { if (v > max) { max = v; at = i; } });
  const i90 = env.findIndex(v => v >= .9 * max);
  let i10 = i90;
  while (i10 > 0 && env[i10 - 1]! >= .1 * max) i10--;
  // The window stops 5 ms short of the run: the run's own rising edge is not pre-hit noise.
  const run = mainRun(a), w = Math.round(GATE.preNoiseWindowMs / 1000 * a.sr), edge = Math.round(.005 * a.sr);
  let pre = 0;
  for (let i = Math.max(0, run.start - w); i < run.start - edge; i++) pre = Math.max(pre, run.envelope[i]!);
  return { attackMs: round((i90 - i10) / a.sr * 1000), envPeakAtMs: round(at / a.sr * 1000),
    hitLeadMs: round(run.start / a.sr * 1000), preNoiseDbfs: round(db(pre)) };
}

/** Integrity before DSP: damaged samples and silence are not technically usable proposals. */
function assertSignal(a: Audio): void {
  const n = frames(a);
  if (!Number.isInteger(a.sr) || a.sr <= 0 || !a.channels.length || !n || a.channels.some(channel => channel.length !== n))
    throw new Error("Invalid audio shape: positive sample rate and equal nonempty channels required");
  let signal = false;
  for (const channel of a.channels) for (const sample of channel) {
    if (!Number.isFinite(sample)) throw new Error("Nonfinite audio sample");
    signal ||= sample !== 0;
  }
  if (!signal) throw new Error("Silent audio is not a usable cue");
}

/** Advisory only: finite bass transients can be asymmetric without a persistent DC fault. */
function dcMetrics(a: Audio): { maxAbsMean: number; maxDcPowerPct: number } {
  let maxAbsMean = 0, maxDcPowerPct = 0;
  for (const channel of a.channels) {
    let sum = 0, power = 0;
    for (const sample of channel) { sum += sample; power += sample * sample; }
    const mean = sum / channel.length;
    maxAbsMean = Math.max(maxAbsMean, Math.abs(mean));
    maxDcPowerPct = Math.max(maxDcPowerPct, power ? 100 * mean * mean * channel.length / power : 0);
  }
  return { maxAbsMean, maxDcPowerPct };
}

interface RawMetrics {
  durationS: number; sr: number; channels: number; peakDbfs: number; rmsDbfs: number; loudnessDbfs: number;
  clippedSamples: number; leadSilenceMs: number; last20msRmsDbfs: number; bodyEndS: number;
  first05RmsDbfs: number; last05RmsDbfs: number; wrapJump: number; p99AdjacentJump: number; medianAdjacentJump: number;
  attackMs: number; envPeakAtMs: number; maxAbsMean: number; maxDcPowerPct: number;
}

export function rawMetrics(a: Audio): RawMetrics {
  let clipped = 0;
  for (const c of a.channels) for (const v of c) if (Math.abs(v) >= CLIP) clipped++;
  const p = framePeak(a), lead = p.findIndex(v => v >= gain(SILENCE_DBFS)), n = frames(a);
  const h = Math.round(GATE.edgeS * a.sr), jumps = adjacentJumps(a), t = transient(a);
  return {
    durationS: round(seconds(a), 4), sr: a.sr, channels: a.channels.length, peakDbfs: round(db(peak(a))),
    rmsDbfs: round(db(rms(a))), loudnessDbfs: round(db(loudness(a))), clippedSamples: clipped,
    leadSilenceMs: round((lead < 0 ? n : lead) / a.sr * 1000), last20msRmsDbfs: round(db(rms(a, n - Math.round(.02 * a.sr)))),
    bodyEndS: round(bodyEnd(a)), first05RmsDbfs: round(db(rms(a, 0, h))), last05RmsDbfs: round(db(rms(a, n - h))),
    wrapJump: round(wrapJump(a), 5), p99AdjacentJump: round(percentile(jumps, .99), 5),
    medianAdjacentJump: round(percentile(jumps, .5), 5), attackMs: t.attackMs, envPeakAtMs: t.envPeakAtMs,
    ...dcMetrics(a),
  };
}

// --- spectra ------------------------------------------------------------------------------------------------------

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j]!, re[i]!]; [im[i], im[j]] = [im[j]!, im[i]!]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2, tr = re[b]! * cr - im[b]! * ci, ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr; im[b] = im[a]! - ti; re[a]! += tr; im[a]! += ti;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
}

export function monoOf(a: Audio): Float32Array {
  const out = new Float32Array(frames(a));
  for (const c of a.channels) c.forEach((v, i) => { out[i]! += v / a.channels.length; });
  return out;
}

/** Magnitude spectra, Hann-windowed, centred frames (2048/512). Returns frames × (n/2 + 1). */
export function stft(x: Float32Array, n: number, hop: number): Float64Array[] {
  const win = Float64Array.from({ length: n }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / n));
  const count = 1 + Math.max(0, Math.floor(x.length / hop)), out: Float64Array[] = [];
  for (let f = 0; f < count; f++) {
    const re = new Float64Array(n), im = new Float64Array(n), at = f * hop - n / 2;
    for (let i = 0; i < n; i++) { const j = at + i; re[i] = j >= 0 && j < x.length ? x[j]! * win[i]! : 0; }
    fft(re, im);
    out.push(Float64Array.from({ length: n / 2 + 1 }, (_, k) => Math.hypot(re[k]!, im[k]!)));
  }
  return out;
}

function centroid(x: Float32Array, sr: number): number {
  let n = 1;
  while (n < x.length) n <<= 1;
  const re = new Float64Array(n), im = new Float64Array(n);
  x.forEach((v, i) => { re[i] = v * (.5 - .5 * Math.cos(2 * Math.PI * i / x.length)); });
  fft(re, im);
  let s = 0, w = 0;
  for (let k = 1; k <= n / 2; k++) { const m = Math.hypot(re[k]!, im[k]!); s += m; w += m * k * sr / n; }
  return s ? w / s : 0;
}

export const DEPTH = { lowHz: 150, growlHz: 2000, onsetDb: -30, crestMs: 10, frameMs: 10, bodyDb: -15 } as const;
export interface Depth { centroidHz: number; lowSharePct: number; growlSharePct: number; crest10Db: number; bodyMs: number }
export function depth(a: Audio): Depth {
  const x = monoOf(a), sr = a.sr;
  let n = 1;
  while (n < x.length) n <<= 1;
  const re = new Float64Array(n), im = new Float64Array(n);
  x.forEach((v, i) => { re[i] = v; });
  fft(re, im);
  let mag = 0, weighted = 0, energy = 0, low = 0, growl = 0;
  for (let k = 1; k <= n / 2; k++) {
    const p = re[k]! * re[k]! + im[k]! * im[k]!, m = Math.sqrt(p), f = k * sr / n;
    mag += m; weighted += m * f; energy += p;
    if (f < DEPTH.lowHz) low += p;
    else if (f < DEPTH.growlHz) growl += p;
  }
  let top = 0;
  for (const v of x) top = Math.max(top, Math.abs(v));
  const onset = Math.max(0, x.findIndex(v => Math.abs(v) >= top * gain(DEPTH.onsetDb)));
  const head = x.subarray(onset, onset + Math.round(DEPTH.crestMs / 1000 * sr));
  let headPeak = 0, headSq = 0;
  for (const v of head) { headPeak = Math.max(headPeak, Math.abs(v)); headSq += v * v; }
  const w = Math.round(DEPTH.frameMs / 1000 * sr), levels: number[] = [];
  for (let i = onset; i + w <= x.length; i += w) {
    let s = 0;
    for (let j = i; j < i + w; j++) s += x[j]! * x[j]!;
    levels.push(Math.sqrt(s / w));
  }
  const loudest = Math.max(0, ...levels);
  let last = levels.length - 1;
  while (last >= 0 && levels[last]! < loudest * gain(DEPTH.bodyDb)) last--;
  return { centroidHz: Math.round(mag ? weighted / mag : 0), lowSharePct: round(energy ? 100 * low / energy : 0, 1),
    growlSharePct: round(energy ? 100 * growl / energy : 0, 1),
    crest10Db: round(db(headPeak) - db(Math.sqrt(headSq / Math.max(1, head.length)))), bodyMs: (last + 1) * DEPTH.frameMs };
}

/** Share of a render's spectral energy from 2 to 5 kHz, where the ear is most sensitive and hiss, rasp and fizz turn
 * harsh, and no cue may be harsh. Ranks takes; it binds nothing. */
export function harshPct(a: Audio): number {
  const x = monoOf(a);
  let n = 1;
  while (n < x.length) n <<= 1;
  const re = new Float64Array(n), im = new Float64Array(n);
  x.forEach((v, i) => { re[i] = v; });
  fft(re, im);
  let energy = 0, harsh = 0;
  for (let k = 1; k <= n / 2; k++) {
    const p = re[k]! * re[k]! + im[k]! * im[k]!, f = k * a.sr / n;
    energy += p;
    if (f >= 2000 && f < 5000) harsh += p;
  }
  return round(energy ? 100 * harsh / energy : 0, 1);
}

// --- audibility ---------------------------------------------------------------------------------------------------

/** IEC 61672 A-weighting's poles (Hz): how much quieter the ear finds a frequency at a game's listening levels than
 * the same level at 1 kHz (19 dB at 100 Hz, 30 dB at 50 Hz). */
const A_POLES_HZ = [20.598997, 107.65265, 737.86223, 12194.217] as const;

/** The A-weighting's power gain at `hz` (1 at 1 kHz): the analog response the biquads below follow, for weighting a
 * spectrum bin by bin. */
export function aWeightPower(hz: number): number {
  const [f1, f2, f3, f4] = A_POLES_HZ, response = (f: number) =>
    f4 * f4 * f ** 4 / ((f * f + f1 * f1) * Math.sqrt((f * f + f2 * f2) * (f * f + f3 * f3)) * (f * f + f4 * f4));
  return (response(hz) / response(1000)) ** 2;
}

/** A-weighting as three biquads by the bilinear transform, 0 dB at 1 kHz: s²/(s+ω1)², s²/((s+ω2)(s+ω3)), ω4²/(s+ω4)².
 * Each pole is pre-warped (2·sr·tan(πf/sr)), so the top pole still sits at 12 kHz rather than sliding toward Nyquist. */
function aWeighting(sr: number): { b: number[]; a: number[] }[] {
  const [w1, w2, w3, w4] = A_POLES_HZ.map(f => 2 * sr * Math.tan(Math.PI * f / sr)) as [number, number, number, number], k = 2 * sr;
  const z = (c: readonly number[]) => [c[0]! * k * k + c[1]! * k + c[2]!, 2 * c[2]! - 2 * c[0]! * k * k, c[0]! * k * k - c[1]! * k + c[2]!];
  const section = (num: readonly number[], den: readonly number[]) => {
    const b = z(num), a = z(den);
    return { b: b.map(v => v / a[0]!), a: a.map(v => v / a[0]!) };
  };
  const sections = [section([1, 0, 0], [1, 2 * w1, w1 * w1]), section([1, 0, 0], [1, w2 + w3, w2 * w3]),
    section([0, 0, w4 * w4], [1, 2 * w4, w4 * w4])];
  const w = 2 * Math.PI * 1000 / sr;
  const at = (c: number[]) => Math.hypot(c[0]! + c[1]! * Math.cos(w) + c[2]! * Math.cos(2 * w), c[1]! * Math.sin(w) + c[2]! * Math.sin(2 * w));
  const atKhz = sections.reduce((g, s) => g * at(s.b) / at(s.a), 1);
  sections[0]!.b = sections[0]!.b.map(v => v / atKhz);
  return sections;
}

/** The audio A-weighted. */
export function aWeighted(a: Audio): Audio {
  const sections = aWeighting(a.sr);
  return { sr: a.sr, channels: a.channels.map(c => {
    let x = Float64Array.from(c);
    for (const { b, a: d } of sections) {
      const y = new Float64Array(x.length);
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = 0; i < x.length; i++) {
        const v = b[0]! * x[i]! + b[1]! * x1 + b[2]! * x2 - d[1]! * y1 - d[2]! * y2;
        x2 = x1; x1 = x[i]!; y2 = y1; y1 = v; y[i] = v;
      }
      x = y;
    }
    return Float32Array.from(x);
  }) };
}

export const AUDIBLE = { floorDbA: -40, sustainedFloorDbA: -50, subHz: 150, maxSubPct: 98 } as const;

/** Share of the energy under `AUDIBLE.subHz`, from the Hann-windowed power spectra of 8192-sample frames (5 Hz bins at
 * 44.1 kHz) summed over the whole render. */
export function subSharePct(a: Audio): number {
  const n = 8192, spectra = stft(monoOf(a), n, n / 2), cut = AUDIBLE.subHz * n / a.sr;
  let all = 0, sub = 0;
  for (const s of spectra) for (let k = 1; k < s.length; k++) {
    const p = s[k]! * s[k]!;
    all += p;
    if (k < cut) sub += p;
  }
  return round(all ? 100 * sub / all : 0, 1);
}

/** The cue's A-weighted level (dBA) when the client sets it to `mix.level` (dBFS) by its unweighted loudness. */
export function mixDbA(a: Audio, mix: Pick<Mix, "level" | "sustained">): number {
  const measure = mix.sustained ? (x: Audio) => rms(x) : loudness;
  return round(mix.level + db(measure(aWeighted(a))) - db(measure(a)), 1);
}

// --- the key ------------------------------------------------------------------------------------------------------

/** The pitch analysis: 8192-sample frames (5.4 Hz bins at 44.1 kHz, a semitone apart from about 90 Hz), spectral peaks
 * from 70 Hz to 5 kHz within 30 dB of each frame's loudest, weighted by power so the strong partials lead. */
const PITCH = { n: 8192, hop: 2048, loHz: 70, hiHz: 5000, peakDb: -30, silent: 1e-4 } as const;
/** Where a take's pitched energy sits. `tuningCents`: the peaks' power-weighted mean offset from the A = 440 Hz
 * equal-tempered grid; `chroma`: their share per pitch class from C, once that offset is taken out; `noisiness`: the
 * mean spectral flatness of the frames (0 a pure tone, 1 white noise). */
export interface Pitch { tuningCents: number; chroma: number[]; noisiness: number }
export function pitch(a: Audio): Pitch {
  const x = monoOf(a), { n, hop } = PITCH, sr = a.sr;
  const win = Float64Array.from({ length: n }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / n));
  const lo = Math.ceil(PITCH.loHz * n / sr), hi = Math.floor(PITCH.hiHz * n / sr), mag = new Float64Array(hi + 2);
  const peaks: { midi: number; w: number }[] = [];
  let flatness = 0, counted = 0;
  for (let at = 0; at + n <= Math.max(x.length, n); at += hop) {
    const re = new Float64Array(n), im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = (x[at + i] ?? 0) * win[i]!;
    fft(re, im);
    let max = 0, power = 0, logPower = 0;
    for (let k = lo - 1; k <= hi + 1; k++) mag[k] = Math.hypot(re[k]!, im[k]!);
    for (let k = lo; k <= hi; k++) { max = Math.max(max, mag[k]!); power += mag[k]! ** 2; logPower += Math.log(mag[k]! ** 2 + 1e-20); }
    if (max < PITCH.silent) continue;
    flatness += Math.exp(logPower / (hi - lo + 1)) / (power / (hi - lo + 1));
    counted++;
    for (let k = lo; k <= hi; k++) {
      const m = mag[k]!;
      if (m < max * gain(PITCH.peakDb) || m < mag[k - 1]! || m <= mag[k + 1]!) continue;
      // Parabolic interpolation on the log magnitudes places the peak between bins.
      const l = Math.log(mag[k - 1]! + 1e-12), c = Math.log(m + 1e-12), r = Math.log(mag[k + 1]! + 1e-12);
      const offset = .5 * (l - r) / (l - 2 * c + r);
      peaks.push({ midi: 69 + 12 * Math.log2((k + offset) * sr / n / 440), w: m * m });
    }
  }
  let sin = 0, cos = 0;
  for (const p of peaks) { sin += p.w * Math.sin(2 * Math.PI * p.midi); cos += p.w * Math.cos(2 * Math.PI * p.midi); }
  const tuningCents = peaks.length ? Math.atan2(sin, cos) / (2 * Math.PI) * 100 : 0;
  const chroma = new Array<number>(12).fill(0);
  for (const p of peaks) chroma[((Math.round(p.midi - tuningCents / 100) % 12) + 12) % 12]! += p.w;
  const total = chroma.reduce((s, v) => s + v, 0) || 1;
  return { tuningCents: round(tuningCents, 1), chroma: chroma.map(v => round(v / total, 4)), noisiness: round(counted ? flatness / counted : 1, 4) };
}

/** Share of a chroma on `KEY`'s scale, after transposing it up `semitones`. */
export function keyShare(chroma: readonly number[], semitones = 0): number {
  return round(KEY.pitchClasses.reduce((s, pc) => s + chroma[(((pc - semitones) % 12) + 12) % 12]!, 0), 3);
}

/** The transposition (cents) that lands a tonal one-shot in `KEY`: its detune taken out, then the whole-semitone shift
 * within `KEY.maxShiftCents` whose notes weigh most in `KEY.landing`, each semitone moved costing 0.02 (so a take
 * already on the tonic triad stays where it is). Under `KEY.minShiftCents` (below what the ear hears) it stays put:
 * a resample costs a little top end for nothing. */
function keyShift(p: Pitch): number {
  const reach = Math.floor((KEY.maxShiftCents - Math.abs(p.tuningCents)) / 100);
  let best = 0, bestScore = -Infinity;
  for (let k = -reach; k <= reach; k++) {
    const score = p.chroma.reduce((s, v, pc) => s + v * (KEY.landing[(pc + k + 12) % 12] ?? 0), 0) - .02 * Math.abs(k);
    if (score > bestScore) { best = k; bestScore = score; }
  }
  const cents = Math.round(100 * best - p.tuningCents);
  return Math.abs(cents) < KEY.minShiftCents ? 0 : cents;
}

// --- loops ----------------------------------------------------------------------------------------------------------

/** How the loop [start, end) would meet itself: the first/last 0.5 s level difference (the loop-edge gate) and brightness
 * difference (`airDb`), both dB. Level alone would pass a seam from a full section into a sparse intro. */
function seam(a: Audio, start: number, end: number, crossfadeMs: number): { diffDb: number; brightness: number } {
  const h = Math.round(GATE.edgeS * a.sr), s = Math.round(start * a.sr), e = Math.round(end * a.sr);
  const x = Math.round(crossfadeMs / 1000 * a.sr), head = new Float32Array(h), tail = new Float32Array(h);
  let sum = 0;
  for (const c of a.channels) for (let i = 0; i < h; i++) {
    const t = (i + .5) / x, v = i < x ? c[e + i]! * Math.cos(t * Math.PI / 2) + c[s + i]! * Math.sin(t * Math.PI / 2) : c[s + i]!;
    sum += v * v; head[i]! += v; tail[i]! += c[e - h + i]!;
  }
  const diffDb = Math.abs(db(Math.sqrt(sum / (h * a.channels.length))) - db(rms(a, e - h, e)));
  return { diffDb, brightness: Math.abs(airDb(head, a.sr) - airDb(tail, a.sr)) };
}

/** Energy above 2 kHz relative to the whole, dB: how much air and sparkle a passage has. A spectral centroid hides
 * this in music, where the low end carries 30–40 dB more energy than the pluck and pad harmonics above it. */
function airDb(x: Float32Array, sr: number): number {
  let n = 1;
  while (n < x.length) n <<= 1;
  const re = new Float64Array(n), im = new Float64Array(n);
  x.forEach((v, i) => { re[i] = v * (.5 - .5 * Math.cos(2 * Math.PI * i / x.length)); });
  fft(re, im);
  let all = 0, air = 0;
  for (let k = 1; k <= n / 2; k++) { const e = re[k]! ** 2 + im[k]! ** 2; all += e; if (k * sr / n >= 2000) air += e; }
  return db(Math.sqrt(air / Math.max(all, 1e-30)));
}

/** Nudge `end` within ±2 ms to the frame whose step from its predecessor is smallest: after the crossfade the wrap is
 * exactly that step. */
function quietSeam(a: Audio, end: number): number {
  const e = Math.round(end * a.sr), r = Math.round(.002 * a.sr);
  let best = e, bestJump = Infinity;
  for (let i = e - r; i <= e + r; i++) {
    const j = Math.max(...a.channels.map(c => Math.abs(c[i]! - c[i - 1]!)));
    if (j < bestJump) { bestJump = j; best = i; }
  }
  return best / a.sr;
}

function envelope10ms(a: Audio, from: number, count: number): number[] {
  const w = Math.round(.01 * a.sr), s = Math.round(from * a.sr);
  return Array.from({ length: count }, (_, i) => rms(a, s + i * w, s + (i + 1) * w));
}

function correlation(x: number[], y: number[]): number {
  const mx = x.reduce((s, v) => s + v, 0) / x.length, my = y.reduce((s, v) => s + v, 0) / y.length;
  let sxy = 0, sxx = 0, syy = 0;
  x.forEach((v, i) => { sxy += (v - mx) * (y[i]! - my); sxx += (v - mx) ** 2; syy += (y[i]! - my) ** 2; });
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
}

/** Loop points for one master under its rule: among the loops whose edges match within 0.75 dB (a margin under the
 * 1 dB gate) and 3 dB in brightness, the seam whose next 0.4 s envelope best matches the start's. */
function deriveLoop(rule: LoopRule, a: Audio): { start: number; end: number; crossfadeMs: number } {
  const body = bodyEnd(a), lead = Math.max(0, framePeak(a).findIndex(v => v >= gain(SILENCE_DBFS))) / a.sr;
  // 10 ms under the 1.2× limit leaves room for the ±2 ms seam nudge and the 10 ms rounding of the body end.
  const MARGIN_DB = .75, BRIGHTNESS_DB = 3, maxLoop = body / GATE.bodyOverLoop - .01;
  const tried: { start: number; end: number; crossfadeMs: number; diff: number; ok: boolean; score: number }[] = [];
  const attempt = (start: number, end: number, crossfadeMs: number, score: number): boolean => {
    const m = seam(a, start, end, crossfadeMs), ok = m.diffDb <= MARGIN_DB && m.brightness <= BRIGHTNESS_DB;
    tried.push({ start, end, crossfadeMs, diff: m.diffDb + m.brightness / 3, ok, score });
    return ok;
  };
  const start = lead + .25, W = 40, endMax = Math.min(start + maxLoop, body - rule.crossfadeMs / 1000 - W / 100);
  const head = envelope10ms(a, start, W);
  for (let end = start + rule.minS; end <= endMax; end += .005)
    attempt(start, end, rule.crossfadeMs, correlation(head, envelope10ms(a, end, W)));
  const ok = tried.filter(t => t.ok), pool = ok.length ? ok : tried;
  if (!pool.length) throw new Error(`no loop fits: body ends at ${body.toFixed(2)} s`);
  const pick = pool.reduce((b, t) => (ok.length ? t.score > b.score : t.diff < b.diff) ? t : b);
  return { start: round(pick.start, 4), end: round(quietSeam(a, pick.end), 4), crossfadeMs: round(pick.crossfadeMs, 1) };
}

// --- gates ----------------------------------------------------------------------------------------------------------

export interface Gate { gate: string; pass: boolean; value: number; limit: string }

export interface Evaluation {
  raw: RawMetrics;
  render: Record<string, number>;
  gates: Gate[];
  pass: boolean;
  /** Loudness after the peak ceiling, before the class conform (dB): what the class median is taken over. */
  levelDb: number;
  /** Loudness the class conform could lift it to (dB), with at most `MAX_LIMIT_DB` of limiting. */
  liftedDb: number;
  /** The recipe as evaluated (candidate loops carry their own derived points). */
  recipe: AudioRecipe;
  audio: Audio;
}

/** A transient candidate gets the least onset boost inside `ONSET_SHAPE_LIMIT` that brings its attack under the gate:
 * the lowest whole-dB gain first, then the shortest span in 10 ms steps, so the generated attack changes no more than
 * it must. Recipes hold what this found for the committed master. */
function deriveShape(recipe: AudioRecipe, load: (p: string) => Audio, masterPath: string): AudioRecipe {
  const { shapeOnset: _, ...plain } = recipe;
  if (transient(renderRecipe(plain, load, masterPath).audio).attackMs <= GATE.attackMs) return plain;
  for (let gainDb = 1; gainDb <= ONSET_SHAPE_LIMIT.gainDb; gainDb++)
    for (let firstMs = 10; firstMs <= ONSET_SHAPE_LIMIT.firstMs; firstMs += 10) {
      const r: AudioRecipe = { ...plain, shapeOnset: { firstMs, gainDb } };
      if (transient(renderRecipe(r, load, masterPath).audio).attackMs <= GATE.attackMs) return r;
    }
  return { ...plain, shapeOnset: { ...ONSET_SHAPE_LIMIT } };
}

/** A tonal one-shot candidate is transposed into `KEY` (`keyShift` on its render untransposed). Recipes hold what this
 * found for the committed master. */
function deriveTune(recipe: AudioRecipe, load: (p: string) => Audio, masterPath: string): AudioRecipe {
  const { pitchCents: _, ...plain } = recipe, cents = keyShift(pitch(renderRecipe(plain, load, masterPath).audio));
  return cents ? { ...plain, pitchCents: cents } : plain;
}

/** Every per-cue gate for one master through one recipe. `derive` finds a candidate's own loop points, key
 * transposition and onset gain first, as the committed recipe holds them for its master. The class RMS gate needs the
 * whole class: `classGate`. */
export function evaluate(cue: CueId, masterPath: string, recipe: AudioRecipe = RECIPES[cue], derive = false,
  post?: (a: Audio) => Audio): Evaluation {
  const raw = readAudio(masterPath), kind = CUE_GATE[cue], rule = LOOP_RULES[cue];
  assertSignal(raw);
  const load = (p: string) => p === masterPath ? raw : readAudio(repoPath(p));
  let r = derive && rule ? { ...recipe, loop: deriveLoop(rule, raw) } : recipe;
  if (derive && r.tonal && !r.loop) r = deriveTune(r, load, masterPath);
  if (derive && kind === "transient") r = deriveShape(r, load, masterPath);
  const out = renderRecipe(r, load, masterPath), levelDb = round(db(loudness(out.audio)));
  const liftedDb = round(kind === "transient" ? transientLiftedDb(out.audio, r.peakDbfs) : liftedLevelDb(out.audio, r.peakDbfs));
  const a = post ? post(out.audio) : out.audio, m = rawMetrics(raw);
  assertSignal(a);
  const gates: Gate[] = [
    { gate: "raw near-rail samples (>= 0.999)", pass: m.clippedSamples === 0, value: m.clippedSamples, limit: "0" },
    { gate: "peak after recipe (dBFS)", pass: db(peak(a)) <= r.peakDbfs + .01, value: round(db(peak(a))), limit: `<= ${r.peakDbfs}` },
  ];
  const render: Record<string, number> = { durationS: round(seconds(a), 3), peakDbfs: round(db(peak(a))),
    loudnessDbfs: round(db(loudness(a))), trimStartMs: round(out.trimStartS * 1000), gainDb: round(out.gainDb) };
  Object.assign(render, dcMetrics(a));
  if (kind !== "loop" && r.bus !== "music") Object.assign(render, depth(a), { harshPct: harshPct(a) });
  if (r.length && kind !== "windup") {
    // How loud the sound still is just before its fade: a take that has ended by itself fades out clean.
    const fadeAt = frames(a) - Math.round(r.length.fadeOutMs / 1000 * a.sr);
    render.tailDb = round(db(rms(a, fadeAt - Math.round(.1 * a.sr), fadeAt)) - db(loudness(a)));
  }
  // Heard where it plays (`AUDIBLE`): a sub layer is measured, not bound.
  const mix: Mix = MIX[cue], dbA = mixDbA(a, mix), sub = subSharePct(a), floor = mix.sustained ? AUDIBLE.sustainedFloorDbA : AUDIBLE.floorDbA;
  Object.assign(render, { mixDbA: dbA, subSharePct: sub });
  if (!r.sub) gates.push(
    { gate: "A-weighted digital level at nominal mix", pass: dbA >= floor, value: dbA, limit: `>= ${floor} dBFS (A-weighted; mix ${mix.level} dBFS)` },
    { gate: `energy under ${AUDIBLE.subHz} Hz (%)`, pass: sub <= AUDIBLE.maxSubPct, value: sub, limit: `<= ${AUDIBLE.maxSubPct}` },
  );
  if (r.tonal) {
    const p = pitch(a), share = keyShare(p.chroma);
    Object.assign(render, { keyShare: share, detuneCents: p.tuningCents, noisiness: p.noisiness, ...(r.pitchCents ? { pitchCents: r.pitchCents } : {}) });
    gates.push({ gate: `in ${KEY.name} (share on the scale)`, pass: share >= KEY.minShare && Math.abs(p.tuningCents) <= KEY.maxDetuneCents,
      value: share, limit: `>= ${KEY.minShare}, detune within ±${KEY.maxDetuneCents} cents (${p.tuningCents})` });
  }
  if (kind === "transient") {
    // At the peak ceiling: the class conform only turns a transient down, and the −40 dBFS run threshold is set there.
    const t = transient(scale(a, gain(r.peakDbfs) / Math.max(peak(a), 1e-9))), pre = transient(raw);
    Object.assign(render, { attackMs: t.attackMs, hitLeadMs: t.hitLeadMs, preNoiseDbfs: pre.preNoiseDbfs });
    gates.push(
      { gate: "attack after shaping (ms)", pass: t.attackMs <= GATE.attackMs, value: t.attackMs, limit: `<= ${GATE.attackMs}` },
      { gate: "lead after trim (ms)", pass: t.hitLeadMs <= GATE.leadMs, value: t.hitLeadMs, limit: `<= ${GATE.leadMs}` },
      { gate: "pre-hit noise, 50 ms before onset (dBFS)", pass: pre.preNoiseDbfs <= GATE.preNoiseDbfs, value: pre.preNoiseDbfs, limit: `<= ${GATE.preNoiseDbfs}` },
    );
  }
  if (kind === "windup") {
    // In the render's time: a transposition up shortens the master's body.
    const windupS = r.length!.seconds, bodyFromOnset = round((m.bodyEndS - out.trimStartS) / 2 ** ((r.pitchCents ?? 0) / 1200), 3);
    const w = Math.round(RISE.windowMs / 1000 * a.sr), end = frames(a) - Math.round(20 / 1000 * a.sr);
    const mono = monoOf(a), last = mono.slice(end - w, end), before = mono.slice(end - 2 * w, end - w);
    const levelRise = round(db(rms({ sr: a.sr, channels: [last] })) - db(rms({ sr: a.sr, channels: [before] })));
    const centroidRise = round(centroid(last, a.sr) / Math.max(1, centroid(before, a.sr)) - 1, 3);
    Object.assign(render, { bodyFromOnsetS: bodyFromOnset, levelRiseDb: levelRise, centroidRise });
    gates.push(
      { gate: "raw body from onset >= windup (s)", pass: bodyFromOnset >= windupS, value: bodyFromOnset, limit: `>= ${windupS}` },
      { gate: "rising at release (level dB | centroid)", pass: levelRise >= RISE.levelDb || centroidRise >= RISE.centroid,
        value: levelRise, limit: `level >= ${RISE.levelDb} dB or centroid >= +${RISE.centroid * 100}% (centroid ${centroidRise})` },
    );
  }
  if (kind === "loop") {
    const loop = r.loop!, loopS = loop.end - loop.start, h = Math.round(GATE.edgeS * a.sr);
    const edge = round(Math.abs(db(rms(a, 0, h)) - db(rms(a, frames(a) - h))));
    const wrap = wrapJump(a), p99 = percentile(adjacentJumps(a), .99);
    Object.assign(render, { loopStart: loop.start, loopEnd: loop.end, loopS: round(loopS, 3), edgeDiffDb: edge, edgeAirDiffDb: round(seam(a, 0, frames(a) / a.sr, 0).brightness), wrapJump: round(wrap, 5), p99AdjacentJump: round(p99, 5) });
    gates.push(
      { gate: "raw body >= 1.2x loop (s)", pass: m.bodyEndS >= GATE.bodyOverLoop * loopS, value: m.bodyEndS, limit: `>= ${round(GATE.bodyOverLoop * loopS)}` },
      { gate: "first/last 0.5 s RMS (dB)", pass: edge <= GATE.loopEdgeDb, value: edge, limit: `<= ${GATE.loopEdgeDb}` },
      { gate: "wrap jump <= p99 adjacent", pass: wrap <= p99, value: round(wrap, 5), limit: `<= ${round(p99, 5)}` },
    );
  }
  return { raw: m, render, gates, pass: gates.every(g => g.pass), levelDb, liftedDb, recipe: r, audio: a };
}

/** Whether a render still meets its onset gates (attack, lead) at its peak ceiling: what bounds a transient's lift. */
function onsetHolds(a: Audio, ceilingDbfs: number): boolean {
  const t = transient(scale(a, gain(ceilingDbfs) / Math.max(peak(a), 1e-9)));
  return t.attackMs <= GATE.attackMs && t.hitLeadMs <= GATE.leadMs;
}

/** The class conform's `accept` for a cue: transients keep their onset gates; other cues take any lift. */
export function acceptFor(cue: CueId): ((a: Audio) => boolean) | undefined {
  const ceiling = RECIPES[cue].peakDbfs;
  return CUE_GATE[cue] === "transient" ? a => onsetHolds(a, ceiling) : undefined;
}

/** Loudness a transient reaches under the largest lift (0.5 dB steps, at most `MAX_LIMIT_DB`) its onset gates accept. */
function transientLiftedDb(a: Audio, ceilingDbfs: number): number {
  for (let lift = MAX_LIMIT_DB; lift > 0; lift -= .5) {
    const l = limit(a, lift, ceilingDbfs);
    if (onsetHolds(l, ceilingDbfs)) return db(loudness(l));
  }
  return db(loudness(a));
}

/** "RMS within ±2 dB of the class median", on the level after the class conform (`conformClasses`). */
export function classGate(afterDb: number, medianDb: number): Gate {
  return { gate: "loudness vs class median (dB)", pass: Math.abs(afterDb - medianDb) <= GATE.classRmsDb,
    value: round(afterDb - medianDb), limit: `within ±${GATE.classRmsDb} of ${round(medianDb)}` };
}

/** The level a candidate would reach in the class conform, without rendering the class: turned down to the median,
 * kept within 1 dB under it, or lifted by at most `MAX_LIMIT_DB` of limiting toward 1 dB under it. */
export function conformedLevelDb(levelDb: number, liftedDb: number, medianDb: number): number {
  return levelDb >= medianDb ? medianDb : levelDb >= medianDb - 1 ? levelDb : Math.min(medianDb - 1, liftedDb);
}

export interface CandidateEvaluation extends Evaluation { medianDb: number; gainDb: number; limitedDb: number }
export type CandidateEvaluator = (path: string) => CandidateEvaluation;

/** One authoritative candidate verdict, including the actual class treatment it would receive if committed. */
export function candidateEvaluator(cue: CueId): CandidateEvaluator {
  const cache = new Map<string, Audio>();
  const load = (path: string) => cache.get(path) ?? (cache.set(path, readAudio(repoPath(path))), cache.get(path)!);
  const group = LOUDNESS_GROUP[cue];
  const members = CUE_IDS.filter(other => LOUDNESS_GROUP[other] === group)
    .flatMap(other => renderTargets(RECIPES[other]).filter(target => existsSync(repoPath(target.master))).map(target => ({
      key: target.name, cls: group, audio: renderRecipe(RECIPES[other], load, target.master).audio,
      ceilingDbfs: RECIPES[other].peakDbfs, accept: acceptFor(other),
    })));
  // A cue that is its own group (a music track) is its own baseline.
  if (!members.length && group !== cue) throw new Error(`${cue}: no committed loudness-group baseline`);
  return path => {
    const derived = evaluate(cue, path, RECIPES[cue], true);
    const replacement = { key: cue, cls: group, audio: derived.audio, ceilingDbfs: derived.recipe.peakDbfs, accept: acceptFor(cue) };
    const items = members.some(member => member.key === cue)
      ? members.map(member => member.key === cue ? replacement : member) : [...members, replacement];
    const conformed = conformClasses(items).get(cue)!;
    const final = evaluate(cue, path, derived.recipe, false, () => conformed.audio);
    const gates = [...final.gates, classGate(db(loudness(conformed.audio)), conformed.medianDb)];
    return { ...final, gates, pass: gates.every(gate => gate.pass),
      medianDb: conformed.medianDb, gainDb: conformed.gainDb, limitedDb: conformed.limitedDb };
  };
}

// --- CLI ------------------------------------------------------------------------------------------------------------

function sourceBytes(): number {
  const dir = repoPath("assets/audio");
  return existsSync(dir) ? readdirSync(dir).reduce((s, f) => s + statSync(join(dir, f)).size, 0) : 0;
}

/** Every committed master through its recipe and its class conform, against the gates; plus sidecars and the
 * source cap. The gates run on the conformed audio, which is what the build encodes. */
function checkGates(): boolean {
  const rows: { name: string; cue: CueId; path: string; first: Evaluation }[] = [];
  const problems: string[] = [];
  for (const cue of CUE_IDS) for (const t of renderTargets(RECIPES[cue])) {
    const path = repoPath(t.master);
    if (!existsSync(path)) { problems.push(`${t.name}: missing master ${t.master}`); continue; }
    const side = `${path}.json`;
    if (!existsSync(side)) problems.push(`${t.name}: missing sidecar ${side}`);
    else if (JSON.parse(readFileSync(side, "utf8")).sha256 !== sha256(path)) problems.push(`${t.name}: sidecar sha256 does not match the master`);
    rows.push({ name: t.name, cue, path, first: evaluate(cue, path) });
  }
  const conform = conformClasses(rows.map(r => ({ key: r.name, cls: LOUDNESS_GROUP[r.cue], audio: r.first.audio, ceilingDbfs: RECIPES[r.cue].peakDbfs, accept: acceptFor(r.cue) })));
  let ok = !problems.length;
  for (const r of rows) {
    const c = conform.get(r.name)!, e = evaluate(r.cue, r.path, RECIPES[r.cue], false, () => c.audio);
    const gates = [...e.gates, classGate(db(loudness(c.audio)), c.medianDb)], failed = gates.filter(g => !g.pass);
    ok &&= !failed.length;
    const conformNote = c.limitedDb ? `lift ${round(c.gainDb)} dB (limited)` : `gain ${round(c.gainDb)} dB`;
    console.log(`${failed.length ? "FAIL" : "pass"} ${r.name.padEnd(16)} ${conformNote.padEnd(22)} ${gates.map(g => `${g.gate}=${g.value}`).join("  ")}`);
    for (const g of failed) console.log(`     ✗ ${g.gate}: ${g.value} (limit ${g.limit})`);
  }
  console.log(`assets/audio: ${(sourceBytes() / 1048576).toFixed(1)} MB`);
  for (const p of problems) console.log(`FAIL ${p}`);
  return ok && !problems.length;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args[0] === "--gates") {
    if (!checkGates()) { console.error("audio gates failed"); process.exit(1); }
    console.log("audio gates passed");
  } else if (args[0] === "--depth") {
    // The depth of each committed master through its recipe (before the class conform, which only changes level).
    const cues = args.length > 1 ? args.slice(1) as CueId[] : [...CUE_IDS];
    for (const cue of cues) for (const t of renderTargets(RECIPES[cue]))
      console.log(JSON.stringify({ name: t.name, ...depth(evaluate(cue, repoPath(t.master)).audio) }));
  } else if (args.length) {
    for (const p of args) console.log(JSON.stringify({ file: basename(p), ...rawMetrics(readAudio(p)) }));
  } else {
    console.error("usage: bun build/audio/metrics.ts --gates | --depth [cue…] | <file.wav|file.flac>…");
    process.exit(2);
  }
}
