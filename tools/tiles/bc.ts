import { ANCHOR2, ANCHOR3A, ANCHOR3B, PARTITION2, PARTITION3, WEIGHTS } from "../../src/shared/bc7";

const enum PBits { None, Shared, Unique }
interface Mode {
  id: number;
  subsets: 1 | 2 | 3;
  partitionBits: number;
  colorBits: number;
  pbits: PBits;
  indexBits: 2 | 3 | 4;
}
const MODE0: Mode = { id: 0, subsets: 3, partitionBits: 4, colorBits: 4, pbits: PBits.Unique, indexBits: 3 };
const MODE1: Mode = { id: 1, subsets: 2, partitionBits: 6, colorBits: 6, pbits: PBits.Shared, indexBits: 3 };
const MODE2: Mode = { id: 2, subsets: 3, partitionBits: 6, colorBits: 5, pbits: PBits.None, indexBits: 2 };
const MODE3: Mode = { id: 3, subsets: 2, partitionBits: 6, colorBits: 7, pbits: PBits.Unique, indexBits: 2 };
const MODE6: Mode = { id: 6, subsets: 1, partitionBits: 0, colorBits: 7, pbits: PBits.Unique, indexBits: 4 };

/** Partitions encoded in full after ranking: two-subset (shared by modes 1 and 3) and three-subset. */
const TRY2 = 4;
const TRY3 = 2;
/** Mode 6 alone is kept when its squared error over the block is at most this (an RMS error of 1 / 255 per channel). */
const SMOOTH = 48;

/** The pixels of each subset of each partition, and each subset's anchor, for 1, 2 and 3 subsets. */
interface Layout { members: Uint8Array[]; anchors: number[] }
const LAYOUTS: Readonly<Record<1 | 2 | 3, Layout[]>> = {
  1: [{ members: [Uint8Array.from({ length: 16 }, (_, i) => i)], anchors: [0] }],
  2: Array.from(PARTITION2, (mask, p) => ({
    members: [0, 1].map(s => Uint8Array.from({ length: 16 }, (_, i) => i).filter(i => ((mask >> i) & 1) === s)),
    anchors: [0, ANCHOR2[p]!],
  })),
  3: Array.from(PARTITION3, (mask, p) => ({
    members: [0, 1, 2].map(s => Uint8Array.from({ length: 16 }, (_, i) => i).filter(i => ((mask >>> (2 * i)) & 3) === s)),
    anchors: [0, ANCHOR3A[p]!, ANCHOR3B[p]!],
  })),
};

/** The 8-bit value an n-bit endpoint expands to (n ≥ 4): its bits repeated into the low bits. */
const expand = (value: number, n: number): number => (value << (8 - n)) | (value >> (2 * n - 8));

// Scratch shared by every block of a call: the encoder runs one block at a time on one thread.
const block = new Float32Array(48);
/** The block's alpha a texel (255 for a level without), and the flat alpha mode 6 stores where it holds one. */
const blockAlpha = new Float32Array(16);
let flatAlpha = 255;
/** A subset's fit: its endpoint codes (per channel, without the p-bit), its p-bits and its squared error. */
interface Fit { e0: Int32Array; e1: Int32Array; p0: number; p1: number; error: number }
const newFit = (): Fit => ({ e0: new Int32Array(3), e1: new Int32Array(3), p0: 0, p1: 0, error: Infinity });
const candidate = newFit();
const trial = newFit();
const indices = new Uint8Array(16);
const trialIndices = new Uint8Array(16);
const palette = new Int32Array(48);
const lo = new Float32Array(3);
const hi = new Float32Array(3);

/** The nearest endpoint code to `x` (0 … 255) for `bits` of colour and p-bit `p` (−1: none). */
function quantize(x: number, bits: number, p: number): number {
  const n = p < 0 ? bits : bits + 1, top = (1 << bits) - 1;
  const guess = p < 0 ? Math.round((x * ((1 << n) - 1)) / 255) : Math.round(((x * ((1 << n) - 1)) / 255 - p) / 2);
  let best = 0, bestError = Infinity;
  for (let c = Math.max(0, guess - 1); c <= Math.min(top, guess + 1); c++) {
    const value = expand(p < 0 ? c : (c << 1) | p, n), error = Math.abs(value - x);
    if (error < bestError) { bestError = error; best = c; }
  }
  return best;
}

/**
 * The squared error of `trial` (its codes and p-bits) over `members`, each member's nearest palette entry in
 * `trialIndices`. It stops early, returning at least `bound`, once the error reaches `bound`.
 */
function score(mode: Mode, members: Uint8Array, bound: number): number {
  const { colorBits, pbits } = mode, weights = WEIGHTS[mode.indexBits]!, count = weights.length;
  const n = pbits === PBits.None ? colorBits : colorBits + 1;
  for (let c = 0; c < 3; c++) {
    const a = expand(pbits === PBits.None ? trial.e0[c]! : (trial.e0[c]! << 1) | trial.p0, n);
    const b = expand(pbits === PBits.None ? trial.e1[c]! : (trial.e1[c]! << 1) | trial.p1, n);
    for (let k = 0; k < count; k++) palette[k * 3 + c] = ((64 - weights[k]!) * a + weights[k]! * b + 32) >> 6;
  }
  let error = 0;
  for (const i of members) {
    const r = block[i * 3]!, g = block[i * 3 + 1]!, b = block[i * 3 + 2]!;
    let best = 0, bestError = Infinity;
    for (let k = 0; k < count; k++) {
      const dr = palette[k * 3]! - r, dg = palette[k * 3 + 1]! - g, db = palette[k * 3 + 2]! - b;
      const e = dr * dr + dg * dg + db * db;
      if (e < bestError) { bestError = e; best = k; }
    }
    trialIndices[i] = best;
    error += bestError;
    if (error >= bound) return error;
  }
  return error;
}

/** Keeps `trial` in `candidate` and `indices` when its error beats the candidate's. */
function keep(mode: Mode, members: Uint8Array): boolean {
  const error = score(mode, members, candidate.error);
  if (error >= candidate.error) return false;
  candidate.e0.set(trial.e0);
  candidate.e1.set(trial.e1);
  candidate.p0 = trial.p0;
  candidate.p1 = trial.p1;
  candidate.error = error;
  for (const i of members) indices[i] = trialIndices[i]!;
  return true;
}

/** Quantises the float endpoints lo and hi for `mode` with every p-bit choice, keeping the best in `candidate`. */
function evaluate(mode: Mode, members: Uint8Array): void {
  const { colorBits, pbits } = mode;
  const combos = pbits === PBits.None ? 1 : pbits === PBits.Shared ? 2 : 4;
  for (let combo = 0; combo < combos; combo++) {
    const p0 = pbits === PBits.None ? -1 : combo & 1;
    const p1 = pbits === PBits.None ? -1 : pbits === PBits.Shared ? p0 : combo >> 1;
    for (let c = 0; c < 3; c++) {
      trial.e0[c] = quantize(lo[c]!, colorBits, p0);
      trial.e1[c] = quantize(hi[c]!, colorBits, p1);
    }
    trial.p0 = Math.max(0, p0);
    trial.p1 = Math.max(0, p1);
    keep(mode, members);
  }
}

/** Walks the candidate's endpoint codes one step at a time (and its p-bits), keeping each step that lowers the error. */
function perturb(mode: Mode, members: Uint8Array): void {
  const top = (1 << mode.colorBits) - 1;
  for (let round = 0; round < 8 && candidate.error > 0; round++) {
    let moved = false;
    for (let e = 0; e < 2; e++)
      for (let c = 0; c < 3; c++)
        for (const step of [-1, 1]) {
          trial.e0.set(candidate.e0); trial.e1.set(candidate.e1); trial.p0 = candidate.p0; trial.p1 = candidate.p1;
          const codes = e === 0 ? trial.e0 : trial.e1, value = codes[c]! + step;
          if (value < 0 || value > top) continue;
          codes[c] = value;
          if (keep(mode, members)) moved = true;
        }
    if (mode.pbits !== PBits.None)
      for (let flip = 1; flip <= (mode.pbits === PBits.Shared ? 1 : 3); flip++) {
        trial.e0.set(candidate.e0); trial.e1.set(candidate.e1);
        trial.p0 = candidate.p0 ^ (flip & 1);
        trial.p1 = mode.pbits === PBits.Shared ? trial.p0 : candidate.p1 ^ (flip >> 1);
        if (keep(mode, members)) moved = true;
      }
    if (!moved) break;
  }
}

/** Fits one subset for `mode` into `candidate` and `indices` (which must start at an infinite error). */
function fitSubset(mode: Mode, members: Uint8Array): void {
  const count = members.length;
  let mr = 0, mg = 0, mb = 0;
  for (const i of members) { mr += block[i * 3]!; mg += block[i * 3 + 1]!; mb += block[i * 3 + 2]!; }
  mr /= count; mg /= count; mb /= count;
  let rr = 0, rg = 0, rb = 0, gg = 0, gb = 0, bb = 0;
  for (const i of members) {
    const r = block[i * 3]! - mr, g = block[i * 3 + 1]! - mg, b = block[i * 3 + 2]! - mb;
    rr += r * r; rg += r * g; rb += r * b; gg += g * g; gb += g * b; bb += b * b;
  }
  // The principal axis by power iteration, from the channel of largest spread.
  let ar = rr >= gg && rr >= bb ? 1 : 0, ag = gg > rr && gg >= bb ? 1 : 0, ab = ar || ag ? 0 : 1;
  for (let k = 0; k < 8; k++) {
    const nr = rr * ar + rg * ag + rb * ab, ng = rg * ar + gg * ag + gb * ab, nb = rb * ar + gb * ag + bb * ab;
    const length = Math.hypot(nr, ng, nb);
    if (length < 1e-12) break;
    ar = nr / length; ag = ng / length; ab = nb / length;
  }
  let tmin = Infinity, tmax = -Infinity;
  for (const i of members) {
    const t = (block[i * 3]! - mr) * ar + (block[i * 3 + 1]! - mg) * ag + (block[i * 3 + 2]! - mb) * ab;
    tmin = Math.min(tmin, t); tmax = Math.max(tmax, t);
  }
  const clamp = (v: number): number => Math.min(255, Math.max(0, v));
  lo[0] = clamp(mr + ar * tmin); lo[1] = clamp(mg + ag * tmin); lo[2] = clamp(mb + ab * tmin);
  hi[0] = clamp(mr + ar * tmax); hi[1] = clamp(mg + ag * tmax); hi[2] = clamp(mb + ab * tmax);
  evaluate(mode, members);
  // Least squares: the float endpoints that best explain the chosen indices, then quantised again.
  const weights = WEIGHTS[mode.indexBits]!;
  for (let pass = 0; pass < 2 && candidate.error > 0; pass++) {
    let aa = 0, ab2 = 0, bb2 = 0;
    const ax = [0, 0, 0], bx = [0, 0, 0];
    for (const i of members) {
      const t = weights[indices[i]!]! / 64, s = 1 - t;
      aa += s * s; ab2 += s * t; bb2 += t * t;
      for (let c = 0; c < 3; c++) { ax[c]! += s * block[i * 3 + c]!; bx[c]! += t * block[i * 3 + c]!; }
    }
    const det = aa * bb2 - ab2 * ab2;
    if (Math.abs(det) < 1e-9) break;
    for (let c = 0; c < 3; c++) {
      lo[c] = clamp((bb2 * ax[c]! - ab2 * bx[c]!) / det);
      hi[c] = clamp((aa * bx[c]! - ab2 * ax[c]!) / det);
    }
    const before = candidate.error;
    evaluate(mode, members);
    if (candidate.error >= before) break;
  }
  perturb(mode, members);
}

/** Sum of each subset's squared distance from its principal line: how well a partition suits the block. */
function lineError(members: Uint8Array): number {
  const count = members.length;
  if (count < 2) return 0;
  let mr = 0, mg = 0, mb = 0;
  for (const i of members) { mr += block[i * 3]!; mg += block[i * 3 + 1]!; mb += block[i * 3 + 2]!; }
  mr /= count; mg /= count; mb /= count;
  let rr = 0, rg = 0, rb = 0, gg = 0, gb = 0, bb = 0;
  for (const i of members) {
    const r = block[i * 3]! - mr, g = block[i * 3 + 1]! - mg, b = block[i * 3 + 2]! - mb;
    rr += r * r; rg += r * g; rb += r * b; gg += g * g; gb += g * b; bb += b * b;
  }
  let ar = 1, ag = 1, ab = 1, eigen = 0;
  for (let k = 0; k < 6; k++) {
    const nr = rr * ar + rg * ag + rb * ab, ng = rg * ar + gg * ag + gb * ab, nb = rb * ar + gb * ag + bb * ab;
    eigen = Math.hypot(nr, ng, nb);
    if (eigen < 1e-12) return 0;
    ar = nr / eigen; ag = ng / eigen; ab = nb / eigen;
  }
  return rr + gg + bb - eigen;
}

/**
 * The best block found so far: its mode, partition, error and fit per subset with their indices. Modes 4 and 5 add
 * the rotated channel (1 R, 2 G, 3 B), which they carry apart in the alpha slot with its own endpoints and indices,
 * and mode 4 which of its index sets (2- or 3-bit) the colour takes.
 */
const best = {
  mode: MODE6, partition: 0, error: Infinity, fits: [newFit(), newFit(), newFit()], indices: new Uint8Array(16),
  rotation: 0, indexMode: 0, alpha: [0, 0], alphaIndices: new Uint8Array(16),
};

/** Encodes `mode` with `partition`, keeping it in `best` when it beats it. */
function tryMode(mode: Mode, partition: number): void {
  const layout = LAYOUTS[mode.subsets][partition]!;
  let error = 0;
  const fits = [newFit(), newFit(), newFit()];
  for (let s = 0; s < mode.subsets; s++) {
    candidate.error = Infinity;
    fitSubset(mode, layout.members[s]!);
    const fit = fits[s]!;
    fit.e0.set(candidate.e0); fit.e1.set(candidate.e1); fit.p0 = candidate.p0; fit.p1 = candidate.p1; fit.error = candidate.error;
    error += candidate.error;
    if (error >= best.error) return;
  }
  best.mode = mode; best.partition = partition; best.error = error; best.fits = fits; best.indices.set(indices);
  best.rotation = 0;
}

const scalar = new Float32Array(16);
const scalarIndices = new Uint8Array(16);
const scalarTrial = new Uint8Array(16);

/** The squared error of endpoints a and b (`bits` each) with `indexBits` indices over `scalar`, indices to scalarTrial. */
function scoreScalar(a: number, b: number, bits: number, indexBits: number): number {
  const weights = WEIGHTS[indexBits]!, ea = expand(a, bits), eb = expand(b, bits);
  let error = 0;
  for (let i = 0; i < 16; i++) {
    let bestError = Infinity;
    for (let k = 0; k < weights.length; k++) {
      const d = (((64 - weights[k]!) * ea + weights[k]! * eb + 32) >> 6) - scalar[i]!, e = d * d;
      if (e < bestError) { bestError = e; scalarTrial[i] = k; }
    }
    error += bestError;
  }
  return error;
}

/** Fits `scalar` with two `bits` endpoints and `indexBits` indices: least squares, then a walk to better neighbours. */
function fitScalar(bits: number, indexBits: number): { error: number; a: number; b: number } {
  const top = (1 << bits) - 1, weights = WEIGHTS[indexBits]!;
  const code = (v: number): number => Math.min(top, Math.max(0, Math.round((v * top) / 255)));
  let a = code(Math.min(...scalar)), b = code(Math.max(...scalar));
  let error = scoreScalar(a, b, bits, indexBits);
  scalarIndices.set(scalarTrial);
  const consider = (na: number, nb: number): boolean => {
    if (na < 0 || nb < 0 || na > top || nb > top || (na === a && nb === b)) return false;
    const e = scoreScalar(na, nb, bits, indexBits);
    if (e >= error) return false;
    error = e; a = na; b = nb; scalarIndices.set(scalarTrial);
    return true;
  };
  for (let pass = 0; pass < 2 && error > 0; pass++) {
    let aa = 0, ab = 0, bb = 0, ax = 0, bx = 0;
    for (let i = 0; i < 16; i++) {
      const t = weights[scalarIndices[i]!]! / 64, s = 1 - t;
      aa += s * s; ab += s * t; bb += t * t; ax += s * scalar[i]!; bx += t * scalar[i]!;
    }
    const det = aa * bb - ab * ab;
    if (Math.abs(det) < 1e-9 || !consider(code((bb * ax - ab * bx) / det), code((aa * bx - ab * ax) / det))) break;
  }
  for (let moves = 0; moves < 16 && error > 0; moves++) {
    const a0 = a, b0 = b;
    let moved = false;
    for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) if (consider(a0 + da, b0 + db)) moved = true;
    if (!moved) break;
  }
  return { error, a, b };
}

/** Mode 4's colour with 2- or 3-bit indices (its alpha takes the other set), and mode 5's. */
const MODE4_2: Mode = { id: 4, subsets: 1, partitionBits: 0, colorBits: 5, pbits: PBits.None, indexBits: 2 };
const MODE4_3: Mode = { ...MODE4_2, indexBits: 3 };
const MODE5: Mode = { id: 5, subsets: 1, partitionBits: 0, colorBits: 7, pbits: PBits.None, indexBits: 2 };
const original = new Float32Array(48);

/**
 * Modes 4 and 5 with each channel rotated out: the colour endpoints fit the other two channels and the block's alpha
 * in the rotated one's place (an opaque block's 255, which costs nothing), and the rotated channel gets its own
 * endpoints and indices. This is what a surface map needs where metalness steps across a block whose roughness and
 * cavity do not. A block that is not opaque also tries its alpha in that slot itself, beside the colour (rotation 0).
 */
function tryRotations(opaque: boolean): void {
  original.set(block);
  for (let rotation = opaque ? 1 : 0; rotation <= 3; rotation++) {
    const channel = rotation - 1;
    for (let i = 0; i < 16; i++) {
      if (rotation === 0) scalar[i] = blockAlpha[i]!;
      else { scalar[i] = original[i * 3 + channel]!; block[i * 3 + channel] = blockAlpha[i]!; }
    }
    for (const [mode, bits, indexBits, indexMode] of [[MODE5, 8, 2, 0], [MODE4_2, 6, 3, 0], [MODE4_3, 6, 2, 1]] as const) {
      candidate.error = Infinity;
      fitSubset(mode, LAYOUTS[1][0]!.members[0]!);
      if (candidate.error >= best.error) continue;
      const fit = fitScalar(bits, indexBits);
      if (candidate.error + fit.error >= best.error) continue;
      const [color] = best.fits = [newFit(), newFit(), newFit()];
      color!.e0.set(candidate.e0); color!.e1.set(candidate.e1);
      best.mode = mode; best.partition = 0; best.error = candidate.error + fit.error; best.indices.set(indices);
      best.rotation = rotation; best.indexMode = indexMode; best.alpha = [fit.a, fit.b]; best.alphaIndices.set(scalarIndices);
    }
    block.set(original);
  }
}

/** Up to `count` partitions of `subsets` subsets among the first `limit`, by ascending line error. */
function rankPartitions(subsets: 2 | 3, limit: number, count: number): number[] {
  const scores: [number, number][] = [];
  for (let p = 0; p < limit; p++) {
    let error = 0;
    for (const members of LAYOUTS[subsets][p]!.members) error += lineError(members);
    scores.push([error, p]);
  }
  return scores.sort((a, b) => a[0] - b[0]).slice(0, count).map(([, p]) => p);
}

/** Writes `best` as a BC7 block at `out[offset]`, flipping each subset (and alpha) whose anchor index has its top bit set. */
function writeBlock(out: Uint8Array, offset: number): void {
  const { mode, partition, fits, indices: chosen } = best, layout = LAYOUTS[mode.subsets][partition]!;
  const top = 1 << (mode.indexBits - 1), last = (1 << mode.indexBits) - 1;
  for (let s = 0; s < mode.subsets; s++) {
    if (chosen[layout.anchors[s]!]! < top) continue;
    const fit = fits[s]!;
    const e0 = fit.e0.slice(); fit.e0.set(fit.e1); fit.e1.set(e0);
    [fit.p0, fit.p1] = [fit.p1, fit.p0];
    for (const i of layout.members[s]!) chosen[i] = last - chosen[i]!;
  }
  out.fill(0, offset, offset + 16);
  let position = offset * 8;
  const put = (value: number, bits: number): void => {
    for (let b = 0; b < bits; b++, position++) if ((value >> b) & 1) out[position >> 3]! |= 1 << (position & 7);
  };
  put(1 << mode.id, mode.id + 1);
  put(partition, mode.partitionBits);
  if (mode.id === 4 || mode.id === 5) {
    put(best.rotation, 2);
    if (mode.id === 4) put(best.indexMode, 1);
  }
  for (let c = 0; c < 3; c++)
    for (let s = 0; s < mode.subsets; s++) { put(fits[s]!.e0[c]!, mode.colorBits); put(fits[s]!.e1[c]!, mode.colorBits); }
  // Mode 6's alpha: the block's flat alpha at each endpoint's p-bit, within a code (an opaque block's 254 or 255).
  if (mode.id === 6) for (const p of [fits[0]!.p0, fits[0]!.p1]) put(quantize(flatAlpha, 7, p), 7);
  if (mode.id === 4 || mode.id === 5) {
    const alphaBits = mode.id === 5 ? 2 : 3 - best.indexMode, alpha = best.alphaIndices;
    if (alpha[0]! >= 1 << (alphaBits - 1)) {
      best.alpha.reverse();
      for (let i = 0; i < 16; i++) alpha[i] = (1 << alphaBits) - 1 - alpha[i]!;
    }
    for (const a of best.alpha) put(a, mode.id === 5 ? 8 : 6);
    // Mode 4 writes its 2-bit index set first; index mode 1 gives that set to alpha.
    const sets = best.indexMode === 1 ? [[alpha, alphaBits], [chosen, mode.indexBits]] as const : [[chosen, mode.indexBits], [alpha, alphaBits]] as const;
    for (const [set, bits] of sets) for (let i = 0; i < 16; i++) put(set[i]!, i === 0 ? bits - 1 : bits);
    return;
  }
  for (let s = 0; s < mode.subsets; s++) {
    if (mode.pbits === PBits.Unique) { put(fits[s]!.p0, 1); put(fits[s]!.p1, 1); }
    else if (mode.pbits === PBits.Shared) put(fits[s]!.p0, 1);
  }
  for (let i = 0; i < 16; i++) put(chosen[i]!, layout.anchors.includes(i) ? mode.indexBits - 1 : mode.indexBits);
}

/**
 * Loads the 4 × 4 block at (bx, by) of a level of `channels` floats a texel into `block` (RGB) and `blockAlpha`
 * (opaque without a fourth channel), wrapping past the edge of a level under 4 texels.
 */
function loadBlock(data: Float32Array, width: number, height: number, channels: 3 | 4, bx: number, by: number): void {
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 4; x++) {
      const source = (((by * 4 + y) % height) * width + ((bx * 4 + x) % width)) * channels, i = y * 4 + x;
      for (let c = 0; c < 3; c++) block[i * 3 + c] = data[source + c]!;
      blockAlpha[i] = channels === 4 ? data[source + 3]! : 255;
    }
}

/**
 * BC7 blocks of a level (`data` row-major, `channels` floats a texel on 0 … 255: RGB, or RGBA), 16 bytes each,
 * row-major. A level smaller than 4 × 4 fills its one block by wrapping.
 */
export function encodeBc7(data: Float32Array, width: number, height: number, channels: 3 | 4 = 3): Uint8Array {
  const columns = Math.ceil(width / 4), rows = Math.ceil(height / 4), out = new Uint8Array(columns * rows * 16);
  for (let by = 0; by < rows; by++)
    for (let bx = 0; bx < columns; bx++) {
      loadBlock(data, width, height, channels, bx, by);
      let low = 255, high = 0, sum = 0;
      for (const a of blockAlpha) { low = Math.min(low, a); high = Math.max(high, a); sum += a; }
      const opaque = low >= 254.5;
      best.error = Infinity;
      if (high - low <= 1) {
        flatAlpha = opaque ? 255 : sum / 16;
        tryMode(MODE6, 0);
      }
      if (best.error > SMOOTH) {
        if (opaque) {
          for (const p of rankPartitions(2, 64, TRY2)) { tryMode(MODE1, p); tryMode(MODE3, p); }
          for (const p of rankPartitions(3, 16, TRY3)) tryMode(MODE0, p);
          for (const p of rankPartitions(3, 64, TRY3)) tryMode(MODE2, p);
        }
        tryRotations(opaque);
      }
      writeBlock(out, (by * columns + bx) * 16);
    }
  return out;
}
