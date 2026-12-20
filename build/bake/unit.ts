// Radiance production only: no transport, cache or scheduling dependencies. A room's bake: its scene, charts and grids
// laid out here, every ray traced on the GPU (kernels.ts, over gpu.ts's device), what the rays found finished here.
import type { Pack } from "../../src/engine/pack";
import type { Bvh } from "../../src/engine/bvh";
import { BAKE_KEY_SCALE, NO_CHART, ROOM_MAP, ROOM_MAP_RECORD_FLOATS, ROOM_MAP_WORDS, roomMapDetail, SUN_LIT, SUN_SHADE, SUN_TILE, SUN_TILE_BYTES } from "../../src/engine/bake-format";
import { LIGHT_FIELD_FLOATS, type LightField } from "../../src/engine/light-field";
import { linearColor, STATION_EXPOSURE, SUN_PEAK } from "../../src/shared/look";
import { ECLIPTIC_POLE } from "../../src/shared/sol-frame";
import { SKY_FIELD_TERMS } from "../../src/shared/space-sky";
import { buildCharts, grid, pack, type Chart, type Grid } from "./charts";
import { stationScene, type Scene } from "./scene";
import { C, chartSeed, CURVED_COS, CURVED_REACH, curvedBucket, type ExteriorEnvironment, type Quality, type RoomSky } from "./shared";
import { lookAt, roomBodies, SUN_UNIT } from "./light";
import type { BakeGpu } from "./gpu";
import { BAKE_WGSL, BINDINGS, GROUP, KERNELS, LAYOUT, MAX_BODIES, MAX_PROBE_RAYS, OPEN_SLOTS, OUT_WORDS, PARAMS_BYTES, SUN_PROBES, TASK_WORDS, WORDS } from "./kernels";
import { roomMapLight } from "./room-map";
import { dilate, fillPasses, LIFT, packBends, Surfaces, unpackBends, type Area, type Bend, type PackedBends } from "./surface";

/** Rays per stage (shared.ts `Quality`). */
export const QUALITY: Quality = {
  outside: 0.6, coarseSun: 8, coarseLamp: 4, coarseRays: 96, bounces: 4, gatherRays: 192, lampRays: 12, sunRays: 128, probeRays: 256,
  backfaceShare: 0.25,
};
/**
 * A draft bake's rays (bake.ts `draft`): lamp placement and colour, judged in seconds; cached apart, never shipped. Its
 * sun's rays are the full bake's: they shape only the layout (`Layout`), which a draft and a full bake share. Lamp
 * shadows and the bounces keep enough rays that a lamp's pool and the room's brightness read as the full bake's; the
 * gather and the probes take an eighth to a quarter of theirs (the bounce's smoothing hides the grain).
 */
export const DRAFT: Quality = { ...QUALITY, coarseSun: 2, coarseLamp: 1, coarseRays: 16, bounces: 3, gatherRays: 24, lampRays: 4, probeRays: 64 };

/**
 * Texel sizes (m): the light atlas on surfaces that face a room (finer on floors and walls than on ceilings), the
 * coarse bounce, the sun's tiles, the classification; and a neighbour's charts' coarse and classification grids (what
 * a room sees of a neighbour through a door is its light at large).
 */
const TEXEL = { light: 0.1, ceiling: 0.2, coarse: 0.25, sun: 0.02, classify: 0.1, neighbour: 1 } as const;
/** Metres the sun's cells on a chart reach past the points the sun was found to reach. */
const SUN_MARGIN = 0.15;
export const ATLAS_WIDTH = 4096;
/** The probes (client view/ground.ts PROBE_SPACING): over every room and link, as the live grid lies. */
export const PROBE_SPACING = 1.5;
/** The lamp grid's cells (m). */
const LAMP_CELL = 2;
/**
 * Mantissa bits kept in the file for the bounce, the light's direction and the probes: below their Monte Carlo grain,
 * so they cost nothing on screen, and the low bits are that grain (dropping them takes the bake's gzip 49 → 34 MB).
 */
const STORED_BITS = { indirect: 7, direction: 6, probes: 7 } as const;
/** A sun cell's texels a side its middle rays try (`sunCells`), and its coarse lattice's (the rim's rays). */
const SUN_CELL_SAMPLES = SUN_TILE / 2;
const SUN_CELL_LATTICE = 10;
/**
 * The most direct light a room's coarse texel sends on (albedo × direct, luminance, in shading units): twice the
 * brightest sunlit floor a room may show (look.ts SUN_PEAK at STATION_EXPOSURE). Nothing a room shows is lit brighter;
 * only a texel sampled against a lamp's face is.
 */
const COARSE_PEAK = (2 * SUN_PEAK) / STATION_EXPOSURE;
/** Tasks a dispatch takes at most, by its kernel's rays a task: each dispatch is a short piece of the GPU's time. */
const CHUNK = { classify: 65536, sunCenter: 65536, sunVotes: 32768, coarseDirect: 16384, coarseRays: 16384, light: 8192, probe: 1024, bounce: 65536, fill: 65536, roomMap: 8192 } as const;
/** How far over its floor a room's map is taken from (m), or half its height if that is less: about where an eye stands. */
const ROOM_MAP_HEIGHT = 2.25;
/** Tasks laid out at once at most: a stage over more goes in batches, bounding the tasks' and answers' memory. */
const BATCH = 1 << 21;

/** A double's high word, through one scratch double (its exponent for `rgb9e5`). */
const BITS_F64 = new Float64Array(1), BITS_HIGH = new Uint32Array(BITS_F64.buffer);
/** 2^(e − 24) for each rgb9e5 shared exponent e, and the one past the last. */
const SCALES = Float64Array.from({ length: 33 }, (_, e) => 2 ** (e - 24));

/** rgb as rgb9e5ufloat, each mantissa rounded to its top `bits`. */
function rgb9e5(r: number, g: number, b: number, bits = 9): number {
  const MAX = 65408;
  r = Math.min(Math.max(r, 0), MAX); g = Math.min(Math.max(g, 0), MAX); b = Math.min(Math.max(b, 0), MAX);
  const m = Math.max(r, g, b);
  BITS_F64[0] = m;
  // m's binary exponent (zero and the subnormals far under the floor).
  let e = Math.max(-16, ((BITS_HIGH[1]! >>> 20) & 0x7ff) - 1023) + 16;
  if (Math.floor(m / SCALES[e]! + 0.5) === 512) e++;
  const scale = SCALES[e]!, step = 1 << (9 - bits), top = 512 - step;
  const qr = Math.min(top, Math.round(r / scale / step) * step), qg = Math.min(top, Math.round(g / scale / step) * step), qb = Math.min(top, Math.round(b / scale / step) * step);
  return (qr | (qg << 9) | (qb << 18) | (Math.min(e, 31) << 27)) >>> 0;
}

/** A float as float16 bits, its mantissa rounded to its top `bits`. */
function half(value: number, bits = 10): number {
  const u = bitsOf(value);
  const sign = (u >>> 16) & 0x8000, exp = ((u >>> 23) & 0xff) - 127 + 15, drop = 23 - bits;
  if (exp <= 0) return sign;
  if (exp >= 31) return sign | 0x7bff;
  // Rounded: a carry out of the mantissa steps the exponent, as the bits run on.
  const mant = Math.round((u & 0x7fffff) / 2 ** drop) * 2 ** (drop - 13);
  return Math.min(sign | 0x7bff, sign | ((exp << 10) + mant));
}

// ---- random numbers (kernels.ts `seedOf`, `rnd`: a texel's are its chart's seed's, wherever it is traced) -------------

let state = 1;
function seed(a: number, b: number, c: number): void {
  let h = (Math.imul(a, 0x9e3779b1) ^ Math.imul(b + 0x7f4a7c15, 0x85ebca6b) ^ Math.imul(c + 0x165667b1, 0xc2b2ae35)) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16;
  state = h || 1;
}
function random(): number {
  state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
  return (state >>> 0) / 4294967296;
}

/**
 * The bake's kernels, for its GPU (gpu.ts `BakeGpu.open`): opened by the bake's caller, so this module (and the bake's
 * key, keys.ts `bakerCode`) holds what makes the light, never how Chrome is driven.
 */
export const BAKE_KERNELS = { code: BAKE_WGSL, entries: KERNELS, layout: LAYOUT } as const;

/** What every room's bake reads besides its scene: the packs, the rays, the probes and the shared light field. */
export interface Context {
  packs: readonly Pack[];
  /** Each pack's placement name: its room id, or the exterior pack's id (logs, errors and the room roots read it). */
  rooms: readonly string[];
  quality: Quality;
  /** A zone's fine sun-visibility grid, independent of its light, bounce and classification grids. */
  sunTexel?: number;
  /** Each room's scene: itself and its neighbours (indices into `rooms`, ascending). */
  reach: number[][];
  probeOrigin: [number, number, number];
  probeCounts: [number, number, number];
  /** The probe grid's spacing (m): PROBE_SPACING, a station's, unless given (a cabin's finer grid). */
  probeSpacing?: number;
  probeInside: Uint8Array;
  /** Each room's probes: the grid points it owns (its pack's bounds hold them first). */
  probes: Uint32Array[];
  /**
   * Each room's boxes whose maps it bakes (bake-format.ts `roomMaps`): the probes' boxes (a room's or a link's) whose
   * middles its pack's bounds hold first, each with its place among the zone's. None: a cabin's, the hull's.
   */
  roomBoxes?: { index: number; min: readonly number[]; max: readonly number[] }[][];
  /**
   * Each box's map kept as two, its light and then its mean (bake-format.ts `roomMapDetail`), in place of their
   * quotient: a cabin's, whose layers' light is summed under its mood before it is divided (cabin-light.ts).
   */
  roomMapsApart?: boolean;
  /** The exposure a glowing face shows at where it is not the station's (look.ts): a cabin's. */
  exposure?: number;
  field: LightField;
  /** Each room's sky (`rooms` order): its station's sun, sun disc and bodies. */
  skies?: readonly RoomSky[];
  log: (line: string) => void;
  exterior?: {
    scene: Scene;
    texel: (chart: Chart) => number;
    sun: number;
    classify: number;
    lampCell: number;
    spacing: number;
    environment: ExteriorEnvironment;
  };
}

/** Floats a unit's chart: û, v̂ (3 each), its light grid (texel u, v, origin u, v, width, height), its sun cells (first, cells u, v, cell, s0, t0). */
export const UNIT_CHART = 18;

/**
 * One room's part of the bake, as cached: its charts, each one's light texels (assembly packs every room's charts
 * into one atlas, as a bake of the whole station would), its sun tiles, its probes.
 */
export interface Unit {
  /** UNIT_CHART floats a chart, its sun cells counted from its first (−1 none). */
  charts: Float32Array;
  /** Its pack's triangles' charts (its own indices; NO_CHART for none). */
  triangleCharts: Uint32Array;
  /** Its charts' light texels in turn, each chart's width × height in rows. */
  lampLight: Uint32Array;
  indirect: Uint32Array;
  direction: Uint8Array;
  lightKey: Uint8Array;
  /** Its sun cells (tiles numbered from its first), and its tiles (`tiles` of them, SUN_TILE_BYTES each, one after another). */
  sunCells: Uint32Array;
  tiles: number;
  sun: Uint8Array;
  /** Its probes' grid points and their records and maps (encoded). */
  probes: Uint32Array;
  probeRecords: Float32Array;
  probeIrradiance: Uint16Array;
  probeDistance: Uint16Array;
  /** Its rooms' maps: each one's place among the zone's boxes, its record and its levels' words (bake-format.ts). */
  roomMapBoxes: Uint32Array;
  roomMapRecords: Float32Array;
  roomMaps: Uint32Array;
  stats: Record<string, number>;
}

/** Writes a grid into a chart's record at `at` (C.LIGHT or C.COARSE). */
function setGrid(charts: Float32Array, c: number, at: number, g: Grid, place: [number, number]): void {
  charts.set([g.texel[0], g.texel[1], g.origin[0], g.origin[1], g.width, g.height, place[0], place[1]], c * C.FLOATS + at);
}

/** A sun cell's state, as its rays find it (`sunCells`), and a tile texel's (`sunTiles`). */
const SHADE = 1, LIT = 2, MIXED = 3;

/** Tasks for a kernel, TASK_WORDS each: a chart's point (s, t) and five words of the stage's own. */
class Tasks {
  words = new Uint32Array(TASK_WORDS * 4096);
  private floats = new Float32Array(this.words.buffer);
  count = 0;
  push(c: number, s: number, t: number, a = 0, b = 0, c2 = 0, d = 0, e = 0): number {
    if ((this.count + 1) * TASK_WORDS > this.words.length) {
      const words = new Uint32Array(this.words.length * 2);
      words.set(this.words);
      this.words = words;
      this.floats = new Float32Array(words.buffer);
    }
    const o = this.count * TASK_WORDS;
    this.words[o] = c; this.floats[o + 1] = s; this.floats[o + 2] = t; this.words[o + 3] = a;
    this.words[o + 4] = b; this.words[o + 5] = c2; this.words[o + 6] = d; this.words[o + 7] = e;
    return this.count++;
  }
  get data(): Uint32Array { return this.words.subarray(0, this.count * TASK_WORDS); }
}
/** A float's f32 bits, through one scratch word (no array a call). */
const BITS_F32 = new Float32Array(1), BITS_U32 = new Uint32Array(BITS_F32.buffer);
function bitsOf(value: number): number { BITS_F32[0] = value; return BITS_U32[0]!; }

/**
 * A room's layout: all of its bake that its scene's geometry and its sun decide, and none of what its lamps, its paints
 * or the light field do (bake.ts caches it by keys.ts `layoutKeys`), so a change to a room's lamps or its fittings'
 * faces runs only the light's passes again (`lightRoom`). Its scene's tree; its charts' records, final (classified,
 * gridded, packed, their sun cells placed); each scene triangle's chart; the bent charts' bends; its sun
 * cells and tiles; and where each coarse texel and each light texel of its own charts lies on its chart.
 */
export interface Layout {
  bvh: Bvh;
  charts: Float32Array;
  chartTriangles: Uint32Array;
  chartOf: Int32Array;
  /** Its own charts, own … ownEnd − 1 (a scene's rooms' triangles run in turn, and so do their charts). */
  own: number;
  ownEnd: number;
  /** The bent charts' bends (surface.ts `Surfaces.bendOf`), packed. */
  bends: PackedBends;
  lightHeight: number;
  coarseTexels: number;
  /** (s, t) a coarse texel, in the coarse arrays' order (NaN where its chart has none), and the triangle under it. */
  coarsePoints: Float32Array;
  coarseTriangles: Uint32Array;
  /** (s, t) a light texel of the room's own charts, chart after chart, each one's rows (NaN none). */
  lightPoints: Float32Array;
  /** Its curved charts' texels and the neighbours each one's bounce is smoothed across. */
  curved: CurvedNeighbours;
  sunCells: Uint32Array;
  tiles: number;
  sun: Uint8Array;
  sunCharts: number;
}

/** A chart with no bend (`bendWords`). */
const NO_BEND = 0xffffffff;

/**
 * The bends' words (kernels.ts WORDS.bend), in chart order, each one's places counted from the first bend's
 * (`sceneWords` adds where they start); and each chart's first word among them (NO_BEND none).
 */
interface BendWords { words: Uint32Array; at: Uint32Array }
function bendWords(bends: ReadonlyMap<number, Bend>, count: number): BendWords {
  let size = 0;
  for (const bend of bends.values()) size += 9 + bend.start.length + bend.list.length + (bend.corners.length / 9) * 18;
  const words = new Uint32Array(size), at = new Uint32Array(count).fill(NO_BEND);
  let n = 0;
  for (let c = 0; c < count; c++) {
    const bend = bends.get(c);
    if (!bend) continue;
    const head = n, triangles = bend.corners.length / 9;
    at[c] = head;
    words[n++] = bitsOf(bend.s0); words[n++] = bitsOf(bend.t0); words[n++] = bitsOf(bend.cell);
    words[n++] = bend.cu; words[n++] = bend.cv; words[n++] = triangles;
    n += 3;
    words[head + 6] = n; words.set(bend.start, n); n += bend.start.length;
    words[head + 7] = n; words.set(bend.list, n); n += bend.list.length;
    words[head + 8] = n;
    for (let k = 0; k < triangles; k++) {
      for (let i = 0; i < 9; i++) words[n++] = bitsOf(bend.corners[k * 9 + i]!);
      for (let i = 0; i < 9; i++) words[n++] = bitsOf(bend.normals[k * 9 + i]!);
    }
  }
  return { words, at };
}

/** Room `r`'s part of the bake, laid out and lit at once (a cabin's and the hull's layouts are cached nowhere). */
export async function bakeRoom(gpu: BakeGpu, unit: number, r: number, ctx: Context): Promise<Unit> {
  const scene = ctx.exterior?.scene ?? stationScene(ctx.packs, ctx.reach[r]!, ctx.rooms.map(room => [`room:${room}`]));
  return lightRoom(gpu, unit, r, ctx, scene, await layoutRoom(gpu, unit, r, ctx, scene));
}

/** The sun room `r` is lit by: its direction, its disc's angular radius and two axes across it. */
interface Sun { dir: readonly [number, number, number]; angle: number; a: number[]; b: number[] }
function sunOf(ctx: Context, r: number): Sun {
  const dir = ctx.exterior?.environment.sun ?? ctx.skies![r]!.sunDirection;
  const angle = ctx.exterior ? Math.atan(ctx.exterior.environment.sunTan) : ctx.skies![r]!.sunAngularRadius;
  const across = Math.abs(dir[1]) >= 0.99 ? [0, dir[2], -dir[1]] : [-dir[2], 0, dir[0]];
  const a = across.map(v => v / Math.hypot(...across));
  return { dir, angle, a, b: [dir[1] * a[2]! - dir[2] * a[1]!, dir[2] * a[0]! - dir[0] * a[2]!, dir[0] * a[1]! - dir[1] * a[0]!] };
}

/** A scene's lamps' grid: cells `cell` a side over the scene's bounds from `lo`, each listing the lamps whose reach meets it. */
interface LampGrid { lamps: Float32Array; lo: number[]; cell: number; dims: [number, number, number]; start: number[]; list: number[]; mostNear: number }
function lampGrid(ctx: Context, scene: Scene, lamps: Float32Array): LampGrid {
  const cell = ctx.exterior?.lampCell ?? LAMP_CELL;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < scene.corners.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, scene.corners[i + k]!); hi[k] = Math.max(hi[k]!, scene.corners[i + k]!); }
  const dims = [0, 1, 2].map(k => Math.max(1, Math.ceil((hi[k]! - lo[k]!) / cell))) as [number, number, number];
  const cells: number[][] = Array.from({ length: dims[0] * dims[1] * dims[2] }, () => []);
  for (let l = 0; l < lamps.length / 16; l++) {
    const o = l * 16, reach = lamps[o + 3]! + Math.hypot(lamps[o + 8]!, lamps[o + 9]!, lamps[o + 10]!);
    const from = [0, 1, 2].map(k => Math.max(0, Math.floor((lamps[o + k]! - reach - lo[k]!) / cell)));
    const to = [0, 1, 2].map(k => Math.min(dims[k]! - 1, Math.floor((lamps[o + k]! + reach - lo[k]!) / cell)));
    for (let z = from[2]!; z <= to[2]!; z++) for (let y = from[1]!; y <= to[1]!; y++) for (let x = from[0]!; x <= to[0]!; x++) cells[(z * dims[1] + y) * dims[0] + x]!.push(l);
  }
  const start: number[] = [], list: number[] = [];
  for (const near of cells) { start.push(list.length); list.push(...near); }
  start.push(list.length);
  return { lamps, lo, cell, dims, start, list, mostNear: cells.reduce((most, near) => Math.max(most, near.length), 0) };
}

/** Where each part of a scene's words starts (kernels.ts WORDS; Params `bases`). */
interface Bases { nodes: number; leaves: number; triangles: number; charts: number; bends: number; lamps: number; gridStart: number; gridList: number; emission: number; inside: number; end: number }
/** A scene's words on the GPU: its tree and triangles, its charts and their bends, its lamps and their grid, its paints' emission, the probes' inside bits. */
interface SceneWords { words: Uint32Array; floats: Float32Array; base: Bases }
function sceneWords(scene: Scene, layout: Pick<Layout, "bvh" | "chartOf" | "charts">, bends: BendWords, grid: LampGrid, emission: Float32Array, inside: Uint32Array): SceneWords {
  const { bvh, chartOf, charts } = layout, bendAt = bends.at;
  const nodeWords = new Uint32Array(bvh.nodes.buffer, bvh.nodes.byteOffset, bvh.nodes.length);
  const triangles = scene.kind.length, count = charts.length / C.FLOATS;
  const base: Bases = { nodes: 0, leaves: nodeWords.length, triangles: 0, charts: 0, bends: 0, lamps: 0, gridStart: 0, gridList: 0, emission: 0, inside: 0, end: 0 };
  base.triangles = base.leaves + bvh.order.length * WORDS.leaf;
  base.charts = base.triangles + triangles * WORDS.triangle;
  base.bends = base.charts + count * WORDS.chart;
  base.lamps = base.bends + bends.words.length;
  base.gridStart = base.lamps + grid.lamps.length;
  base.gridList = base.gridStart + grid.start.length;
  base.emission = base.gridList + grid.list.length;
  base.inside = base.emission + emission.length;
  base.end = base.inside + inside.length;
  const words = new Uint32Array(base.end), floats = new Float32Array(words.buffer);
  words.set(nodeWords, base.nodes);
  for (let i = 0; i < bvh.order.length; i++) {
    const t = bvh.order[i]!, o = base.leaves + i * WORDS.leaf, P = scene.corners;
    for (let k = 0; k < 3; k++) {
      floats[o + k] = P[t * 9 + k]!;
      floats[o + 4 + k] = P[t * 9 + 3 + k]! - P[t * 9 + k]!;
      floats[o + 8 + k] = P[t * 9 + 6 + k]! - P[t * 9 + k]!;
    }
    words[o + 3] = scene.stops[t]!;
    words[o + 7] = t;
  }
  for (let t = 0; t < triangles; t++) {
    const o = base.triangles + t * WORDS.triangle;
    floats.set(scene.normals.subarray(t * 3, t * 3 + 3), o);
    words[o + 3] = chartOf[t]! >>> 0; words[o + 4] = scene.kind[t]!; words[o + 5] = scene.paint[t]!;
  }
  // A bend's places (its words 6-8) are counted from the first bend's here.
  words.set(bends.words, base.bends);
  for (let c = 0; c < count; c++) {
    const b = bendAt[c]!;
    if (b === NO_BEND) continue;
    for (const k of [6, 7, 8]) words[base.bends + b + k] = words[base.bends + b + k]! + base.bends;
  }
  floats.set(grid.lamps, base.lamps);
  words.set(grid.start, base.gridStart);
  words.set(grid.list, base.gridList);
  floats.set(emission, base.emission);
  words.set(inside, base.inside);
  const out = { words, floats, base };
  for (let c = 0; c < count; c++) chartWords(out, charts, bendAt, c);
  return out;
}
/** Chart `c`'s record among a scene's words, from its record in `charts`. */
function chartWords({ words, floats, base }: SceneWords, charts: Float32Array, bendAt: Uint32Array, c: number): void {
  const o = base.charts + c * WORDS.chart, h = c * C.FLOATS;
  for (let k = 0; k < 3; k++) { floats[o + k] = charts[h + C.N + k]!; floats[o + 4 + k] = charts[h + C.U + k]!; floats[o + 8 + k] = charts[h + C.V + k]!; }
  floats[o + 3] = charts[h + C.D]!;
  words[o + 7] = charts[h + C.FLAGS]!;
  words[o + 11] = charts[h + C.SEED]!;
  for (let k = 0; k < 4; k++) floats[o + 12 + k] = charts[h + C.COARSE + k]!;
  words[o + 16] = charts[h + C.COARSE + 4]!; words[o + 17] = charts[h + C.COARSE + 5]!; words[o + 18] = charts[h + C.COARSE + 6]!;
  words[o + 19] = bendAt[c] === NO_BEND ? NO_BEND : bendAt[c]! + base.bends;
  floats[o + 20] = charts[h + C.LIGHT]!; floats[o + 21] = charts[h + C.LIGHT + 1]!;
}

/** A room's work on the bake's GPU: its buffers (named by its unit), each dispatch's uniform (kernels.ts Params), its stages' times. */
class Bench {
  readonly laps: string[] = [];
  readonly started = performance.now();
  private mark = this.started;
  private waited = 0;
  private waitedAtMark = 0;
  readonly bindings: string[];
  private readonly params = new ArrayBuffer(PARAMS_BYTES);
  /** The coarse solution's texels and its final section, as the uniform gives them once they are known. */
  coarseTexels = 0;
  final = 0;

  constructor(readonly gpu: BakeGpu, readonly unit: number, readonly quality: Quality) {
    this.bindings = BINDINGS.map(buffer => this.name(buffer));
  }

  name(buffer: string): string { return `${this.unit}:${buffer}`; }

  /** Writes what every dispatch shares: the sun, the words' places, the lamps' grid, the rays, the probes, the sky. */
  setParams(ctx: Context, r: number, base: Bases, grid: LampGrid, sun: Sun): void {
    const pf = new Float32Array(this.params), pu = new Uint32Array(this.params), { quality } = this;
    pf.set([...sun.dir, sun.angle, ...sun.a, 0, ...sun.b, ctx.exterior ? 1 : 0], 0);
    pu.set([base.nodes, base.leaves, base.triangles, base.charts, base.lamps, base.gridStart, base.gridList, base.emission], 12);
    pf.set([...grid.lo, grid.cell], 20);
    pu.set([...grid.dims, grid.lamps.length / 16], 24);
    pu.set([quality.coarseSun, quality.coarseLamp, quality.coarseRays, quality.gatherRays, quality.lampRays, quality.sunRays, quality.probeRays, 0], 28);
    pf.set([...ctx.probeOrigin, ctx.exterior?.spacing ?? ctx.probeSpacing ?? PROBE_SPACING], 36);
    pu.set([...ctx.probeCounts, grid.mostNear], 40);
    pf[52] = quality.backfaceShare;
    skyParams(ctx.exterior?.environment ?? null, ctx.skies?.[r] ?? null, pf, pu);
  }

  /** A dispatch's uniform: its tasks `first` … `first + n`, and its stage's own two words. */
  private uniform(first: number, n: number, z: number, w: number): Uint8Array {
    const pu = new Uint32Array(this.params);
    pu.set([first, n, z, w], 44);
    pu.set([this.coarseTexels, this.final, this.quality.lampRays, 0], 48);
    return new Uint8Array(this.params.slice(0));
  }

  dispatch(kernel: string, first: number, n: number, groups: number, z = 0, w = 0): void {
    this.gpu.dispatch(kernel, this.uniform(first, n, z, w), this.bindings, [groups, 1, 1]);
  }

  /** `kernel` over the `count` tasks in its buffer, in dispatches of at most its CHUNK. */
  dispatchAll(kernel: keyof typeof CHUNK, count: number, z = 0, w = 0): void {
    for (let first = 0; first < count; first += CHUNK[kernel]) {
      const n = Math.min(CHUNK[kernel], count - first);
      this.dispatch(kernel, first, n, Math.ceil(n / GROUP), z, w);
    }
  }

  /** Runs `kernel` over `tasks`; the answers (`out` words a task). */
  async run(kernel: keyof typeof CHUNK, tasks: Tasks, out: number): Promise<Uint32Array> {
    if (!tasks.count) return new Uint32Array(0);
    this.gpu.buffer(this.name("tasks"), tasks.data);
    this.gpu.buffer(this.name("out"), tasks.count * out * 4);
    this.dispatchAll(kernel, tasks.count);
    return new Uint32Array((await this.answer(this.gpu.read(this.name("out"), 0, tasks.count * out * 4))).buffer);
  }

  /** Waits for the GPU's answer, counting the wait in the stage's time. */
  async answer<T>(answer: Promise<T>): Promise<T> {
    const from = performance.now();
    try { return await answer; } finally { this.waited += performance.now() - from; }
  }

  /** A stage's time, and the part of it spent waiting on the GPU's answers. */
  lap(name: string): void {
    const now = performance.now(), gpuPart = this.waited - this.waitedAtMark;
    this.laps.push(`${name} ${((now - this.mark) / 1000).toFixed(1)}${gpuPart >= 50 ? ` (gpu ${(gpuPart / 1000).toFixed(1)})` : ""}`);
    this.mark = now; this.waitedAtMark = this.waited;
  }

  /** Frees its buffers; its time and its stages', for the log. */
  close(): string {
    for (const buffer of BINDINGS) this.gpu.free(this.name(buffer));
    return `${((performance.now() - this.started) / 1000).toFixed(1)} s: ${this.laps.join(", ")}`;
  }
}

const outFloats = (answers: Uint32Array) => new Float32Array(answers.buffer, answers.byteOffset, answers.length);

/** Room `r`'s layout (`Layout`) in `scene`, its scene: it and its neighbours. Reads none of the scene's lamps or paints. */
export async function layoutRoom(gpu: BakeGpu, unit: number, r: number, ctx: Context, scene: Scene): Promise<Layout> {
  const { quality } = ctx;
  const bench = new Bench(gpu, unit, quality);
  // The tree is built on a thread of its own (tree.ts) while the charts are made here.
  const tree = new Worker(new URL("./tree.ts", import.meta.url).href);
  const built = new Promise<Bvh>((done, fail) => {
    tree.onmessage = (event: MessageEvent<Bvh>) => done(event.data);
    tree.onerror = event => fail(new Error(`bake tree: ${event.message}`));
  });
  tree.postMessage(scene.corners);
  const { charts: list, chartOf } = buildCharts(scene);
  const bvh = await built.finally(() => tree.terminate());
  const count = list.length;
  const chartTriangles = new Uint32Array(scene.kind.length);
  const charts = new Float32Array(count * C.FLOATS);
  const seeds = ctx.rooms.map(() => 0);
  let cursor = 0, own = -1, ownEnd = -1;
  list.forEach((chart, c) => {
    const o = c * C.FLOATS;
    charts.set([...chart.n, ...chart.u, ...chart.v, chart.d], o);
    charts[o + C.TRIANGLES] = cursor;
    charts[o + C.TRIANGLES + 1] = chart.triangles.length;
    for (const t of chart.triangles) chartTriangles[cursor++] = t;
    charts[o + C.SEED] = chartSeed(chart.room, ctx.exterior ? c : seeds[chart.room]!++, !!ctx.exterior);
    if (chart.room === r) { if (own < 0) own = c; ownEnd = c + 1; } else charts[o + C.FLAGS] = C.DIM;
    setGrid(charts, c, C.LIGHT, grid(chart.min, chart.max, chart.room === r ? ctx.exterior?.classify ?? TEXEL.classify : TEXEL.neighbour), [0, 0]);
  });
  if (own < 0) throw new Error(`bake: ${ctx.rooms[r]} has no charts`);
  const S = new Surfaces(scene, charts, chartTriangles);
  const bends = new Map<number, Bend>();
  for (let c = 0; c < count; c++) {
    const bend = S.bendOf(c);
    if (bend) bends.set(c, bend);
  }
  const bent = bendWords(bends, count);
  const sun = sunOf(ctx, r), SUN = sun.dir;
  // No pass here reads the lamps, the paints' emission or the probes: their words are left empty.
  const lampless = lampGrid(ctx, scene, new Float32Array(0));
  const words = sceneWords(scene, { bvh, chartOf, charts }, bent, lampless, new Float32Array(0), new Uint32Array(0));
  bench.setParams(ctx, r, words.base, lampless, sun);
  gpu.buffer(bench.name("scene"), words.words);
  for (const placeholder of ["tasks", "out", "coarse", "hits", "open", "probeRays", "fills"]) gpu.buffer(bench.name(placeholder), 16);
  bench.lap("scene");
  try {
    // ---- classify: whether each chart faces a room, and where on it the sun falls ----
    // The room's own charts' classification points, kept: where a chart's light grid is its classification grid (a
    // wall's or floor's, both TEXEL.light), its texels' points are these.
    const classified: { area: Area; pts: Float32Array }[] = [];
    {
      const tasks = new Tasks(), owner: number[] = [];
      const steps = new Uint32Array(count);
      for (let c = 0; c < count; c++) {
        const area = S.gridOf(c, C.LIGHT), pts = new Float32Array(area.w * area.h * 2);
        S.samples(c, area, pts);
        if (c >= own && c < ownEnd) classified[c - own] = { area, pts };
        seed(1, S.chart(c, C.SEED), 0);
        const step = Math.max(1, Math.floor((area.w * area.h) / 8));
        const sunFaces = S.chart(c, C.N) * SUN[0] + S.chart(c, C.N + 1) * SUN[1] + S.chart(c, C.N + 2) * SUN[2] > 0;
        for (let i = 0; i < area.w * area.h; i++) {
          if (Number.isNaN(pts[i * 2]!)) continue;
          const cast = i % step === 0, flags = (cast ? 1 : 0) | (sunFaces ? 2 : 0);
          const at = state >>> 0;
          if (cast) { for (let k = 0; k < 16; k++) random(); steps[c]!++; }
          if (!flags) continue;
          tasks.push(c, pts[i * 2]!, pts[i * 2 + 1]!, flags, at);
          owner.push(c);
        }
      }
      const answers = await bench.run("classify", tasks, OUT_WORDS.classify);
      const escaped = new Uint32Array(count), extent = new Float64Array(count * 4);
      for (let c = 0; c < count; c++) extent.set([Infinity, Infinity, -Infinity, -Infinity], c * 4);
      const t = outFloats(tasks.data);
      for (let i = 0; i < tasks.count; i++) {
        const c = owner[i]!, answer = answers[i]!;
        escaped[c]! += answer & 255;
        if (answer & 256) {
          const s = t[i * TASK_WORDS + 1]!, v = t[i * TASK_WORDS + 2]!;
          extent[c * 4] = Math.min(extent[c * 4]!, s); extent[c * 4 + 1] = Math.min(extent[c * 4 + 1]!, v);
          extent[c * 4 + 2] = Math.max(extent[c * 4 + 2]!, s); extent[c * 4 + 3] = Math.max(extent[c * 4 + 3]!, v);
        }
      }
      for (let c = 0; c < count; c++) {
        const o = c * C.FLOATS, cast = steps[c]! * 8;
        charts[o + C.FLAGS] = (charts[o + C.FLAGS]! & C.DIM) | (!ctx.exterior && cast > 0 && escaped[c]! / cast > quality.outside ? C.OUTSIDE : 0)
          | (extent[c * 4]! <= extent[c * 4 + 2]! ? C.SUNLIT : 0);
        for (let k = 0; k < 4; k++) charts[o + C.SUN_EXTENT + k] = extent[c * 4 + k]!;
      }
    }
    bench.lap("classify");

    // Sizes from the classification: every chart's coarse grid; the room's own charts' light grids and sun cells.
    const lightGrids: Grid[] = [];
    let coarseTexels = 0, cellCount = 0, sunCharts = 0;
    list.forEach((chart, c) => {
      const o = c * C.FLOATS, flags = charts[o + C.FLAGS]!;
      const outside = !ctx.exterior && (flags & C.OUTSIDE) !== 0;
      const extent = Math.max(chart.max[0] - chart.min[0], chart.max[1] - chart.min[1]) + 1e-3;
      const light = grid(chart.min, chart.max, ctx.exterior ? ctx.exterior.texel(chart) : outside ? extent : chart.n[1] < -0.5 ? TEXEL.ceiling : TEXEL.light);
      // The coarse grid is read nearest, clamped: no padding.
      const coarse = grid(chart.min, chart.max, ctx.exterior ? ctx.exterior.texel(chart) : outside ? extent : Math.max(chart.room === r ? TEXEL.coarse : TEXEL.neighbour, light.texel[0]), 0);
      setGrid(charts, c, C.COARSE, coarse, [coarseTexels, 0]);
      coarseTexels += coarse.width * coarse.height;
      charts[o + C.SUN + 5] = -1;
      if (c < own || c >= ownEnd) return;
      lightGrids.push(light);
      if (!outside && flags & C.SUNLIT) {
        const e = [0, 1, 2, 3].map(k => charts[o + C.SUN_EXTENT + k]!);
        const margin = ctx.exterior?.classify ?? SUN_MARGIN;
        const s0 = Math.max(chart.min[0], e[0]! - margin), t0 = Math.max(chart.min[1], e[1]! - margin);
        const s1 = Math.min(chart.max[0], e[2]! + margin), t1 = Math.min(chart.max[1], e[3]! + margin);
        const cell = SUN_TILE * (ctx.exterior?.sun ?? ctx.sunTexel ?? TEXEL.sun);
        const cu = Math.max(1, Math.ceil((s1 - s0) / cell)), cv = Math.max(1, Math.ceil((t1 - t0) / cell));
        charts.set([cell, s0, t0, cu, cv, cellCount], o + C.SUN);
        cellCount += cu * cv;
        sunCharts++;
      }
    });
    bench.coarseTexels = coarseTexels;
    const lightHeight = pack(lightGrids, ATLAS_WIDTH);
    lightGrids.forEach((g, i) => setGrid(charts, own + i, C.LIGHT, g, [g.x, g.y]));
    for (let c = 0; c < count; c++) chartWords(words, charts, bent.at, c);
    gpu.write(bench.name("scene"), words.base.charts * 4, words.words.subarray(words.base.charts, words.base.charts + count * WORDS.chart));

    // ---- the sun's cells: wholly lit, wholly shaded, or crossed by its edge (a tile) ----
    const sunCells = new Uint32Array(cellCount);
    const sunProbes = Math.min(SUN_PROBES, quality.sunRays);
    const tileChart: number[] = [], tileCell: number[] = [];
    const sunCellOf = (c: number) => charts[c * C.FLOATS + C.SUN + 3]! * charts[c * C.FLOATS + C.SUN + 4]!;
    {
      // A cell is pure only where every ray tried agrees: the disc's middle from every other texel of the tile it would
      // have, and the disc's rim and middle from a coarser lattice, so a penumbra the middle ray never meets is not cut
      // off at the cell's border.
      const n = SUN_CELL_SAMPLES, m = SUN_CELL_LATTICE;
      const pts = new Float32Array(n * n * 2), rim = new Float32Array(m * m * 2);
      const middles = new Tasks(), middleCell: number[] = [], kinds = new Uint8Array(cellCount), covered = new Uint8Array(cellCount);
      const cellArea = (c: number, i: number, side: number) => {
        const g = c * C.FLOATS + C.SUN, cell = charts[g]!, cu = charts[g + 3]!;
        return { tu: cell / side, tv: cell / side, ox: charts[g + 1]! + (i % cu) * cell, oy: charts[g + 2]! + Math.floor(i / cu) * cell, w: side, h: side };
      };
      for (let c = own; c < ownEnd; c++) {
        const first = charts[c * C.FLOATS + C.SUN + 5]!;
        if (first < 0) continue;
        for (let i = 0; i < sunCellOf(c); i++) {
          if (!S.samples(c, cellArea(c, i, n), pts)) continue;
          covered[first + i] = 1;
          for (let k = 0; k < n * n; k++) if (!Number.isNaN(pts[k * 2]!)) { middles.push(c, pts[k * 2]!, pts[k * 2 + 1]!, 0); middleCell.push(first + i); }
        }
      }
      const middle = await bench.run("sunCenter", middles, OUT_WORDS.sunCenter);
      const lit = new Uint32Array(cellCount), seen = new Uint32Array(cellCount);
      for (let k = 0; k < middles.count; k++) {
        const cell = middleCell[k]!;
        if (middle[k] === 1) { lit[cell]!++; seen[cell]!++; } else if (middle[k] === 2) seen[cell]!++;
      }
      for (let i = 0; i < cellCount; i++) kinds[i] = lit[i] === 0 ? SHADE : lit[i] === seen[i] ? LIT : MIXED;
      // The rim's rays where the middle's agree: the cell is pure only if they do too.
      const rims = new Tasks(), rimCell: number[] = [];
      for (let c = own; c < ownEnd; c++) {
        const first = charts[c * C.FLOATS + C.SUN + 5]!;
        if (first < 0) continue;
        for (let i = 0; i < sunCellOf(c); i++) {
          if (kinds[first + i] === MIXED || !covered[first + i] || !S.samples(c, cellArea(c, i, m), rim)) continue;
          for (let k = 0; k < m * m; k++) if (!Number.isNaN(rim[k * 2]!)) { rims.push(c, rim[k * 2]!, rim[k * 2 + 1]!, 1); rimCell.push(first + i); }
        }
      }
      const rimAnswers = await bench.run("sunCenter", rims, OUT_WORDS.sunCenter);
      const reached = new Uint32Array(cellCount), tried = new Uint32Array(cellCount);
      for (let k = 0; k < rims.count; k++) {
        const got = rimAnswers[k]! & 0xffff;
        if (got === 0 && rimAnswers[k]! >> 16) continue;
        reached[rimCell[k]!]! += got;
        tried[rimCell[k]!]! += sunProbes - 1;
      }
      for (let i = 0; i < cellCount; i++) {
        let kind = kinds[i]!;
        if (kind !== MIXED && tried[i] && reached[i]! > 0 && (kind === SHADE || reached[i]! < tried[i]!)) kind = MIXED;
        sunCells[i] = kind === SHADE ? SUN_SHADE : kind === LIT ? SUN_LIT : 0;
        kinds[i] = kind;
      }
      // A tile for each cell the sun's edge crosses.
      for (let c = own; c < ownEnd; c++) {
        const first = charts[c * C.FLOATS + C.SUN + 5]!;
        if (first < 0) continue;
        for (let i = 0; i < sunCellOf(c); i++) {
          if (kinds[first + i] !== MIXED) continue;
          sunCells[first + i] = tileChart.length;
          tileChart.push(c);
          tileCell.push(i);
        }
      }
    }
    bench.lap("sunCells");
    const sun = new Uint8Array(Math.max(1, tileChart.length) * SUN_TILE_BYTES);
    await sunTiles(S, tileChart, tileCell, sun, (kernel, tasks, out) => bench.run(kernel, tasks, out));
    bench.lap("sunTiles");

    // ---- where the light's passes read the charts: each coarse texel's point and triangle, each own light texel's point ----
    const coarsePoints = new Float32Array(coarseTexels * 2), coarseTriangles = new Uint32Array(coarseTexels);
    for (let c = 0; c < count; c++) {
      const area = S.gridOf(c, C.COARSE), b = S.chart(c, C.COARSE + 6), pts = coarsePoints.subarray(b * 2, (b + area.w * area.h) * 2);
      if (!S.samples(c, area, pts)) continue;
      const cells = S.triangleCells(c, area);
      for (let i = 0; i < area.w * area.h; i++) if (!Number.isNaN(pts[i * 2]!)) coarseTriangles[b + i] = S.triangleAt(c, pts[i * 2]!, pts[i * 2 + 1]!, area, cells);
    }
    const lightPoints = new Float32Array(lightGrids.reduce((n, g) => n + g.width * g.height, 0) * 2);
    for (let c = own, at = 0; c < ownEnd; c++) {
      const area = S.gridOf(c, C.LIGHT), kept = classified[c - own]!, pts = lightPoints.subarray(at * 2, (at + area.w * area.h) * 2);
      const same = kept.area.tu === area.tu && kept.area.tv === area.tv && kept.area.ox === area.ox && kept.area.oy === area.oy && kept.area.w === area.w && kept.area.h === area.h;
      if (same) pts.set(kept.pts);
      else S.samples(c, area, pts);
      at += area.w * area.h;
    }
    bench.lap("points");
    const curved = curvedNeighbours(S, own, ownEnd, lightPoints, !!ctx.exterior);
    bench.lap("curved");
    return {
      bvh, charts, chartTriangles, chartOf, own, ownEnd, bends: packBends(bends), lightHeight, coarseTexels, coarsePoints, coarseTriangles, curved,
      lightPoints, sunCells, tiles: tileChart.length, sun, sunCharts,
    };
  } finally {
    ctx.log(`bake: ${ctx.rooms[r]} laid out in ${bench.close()}`);
  }
}

/** Room `r`'s part of the bake from its layout: its light's passes, traced in `scene` (it and its neighbours) on the baker's GPU (as `unit`). */
export async function lightRoom(gpu: BakeGpu, unit: number, r: number, ctx: Context, scene: Scene, layout: Layout): Promise<Unit> {
  const { quality } = ctx;
  const { charts, own, ownEnd, coarseTexels, lightHeight, coarsePoints } = layout;
  const count = charts.length / C.FLOATS;
  const bench = new Bench(gpu, unit, quality);
  const bends = unpackBends(layout.bends);
  const S = new Surfaces(scene, charts, layout.chartTriangles, bends);
  const sun = sunOf(ctx, r), SUN = sun.dir;
  const lamps = lampGrid(ctx, scene, scene.lamps);
  // A glowing face's light as it shows: its display level over the exposure (material.ts), in the bake's shading units.
  const exposure = ctx.exterior?.environment.exposure ?? ctx.exposure ?? STATION_EXPOSURE;
  const emission = new Float32Array(scene.paints.length * WORDS.emission);
  scene.paints.forEach((paint, p) => { if (paint.color) emission.set(linearColor(paint.color).map(c => c * (paint.level ?? 0) / exposure), p * WORDS.emission); });
  const inside = new Uint32Array(Math.ceil(ctx.probeInside.length / 4));
  new Uint8Array(inside.buffer).set(ctx.probeInside);
  const words = sceneWords(scene, layout, bendWords(bends, count), lamps, emission, inside);
  bench.setParams(ctx, r, words.base, lamps, sun);
  bench.coarseTexels = coarseTexels;
  const name = (buffer: string) => bench.name(buffer);
  gpu.buffer(name("scene"), words.words);
  for (const placeholder of ["tasks", "out", "coarse", "hits", "probeRays", "fills"]) gpu.buffer(name(placeholder), 16);
  const lampCount = lamps.lamps.length / 16;
  gpu.buffer(name("open"), lampCount * OPEN_SLOTS * quality.lampRays * 4);
  bench.dispatch("lampOpen", 0, lampCount * OPEN_SLOTS, Math.max(1, Math.ceil(lampCount * OPEN_SLOTS / GROUP)));
  bench.lap("scene");
  try {
    // ---- the coarse solution: its direct light here, its rays and bounces on the GPU ----
    const coarseAlbedo = new Float32Array(coarseTexels * 3), coarseDirect = new Float32Array(coarseTexels * 3);
    const look = new Float32Array(LIGHT_FIELD_FLOATS), paint = new Float64Array(3);
    const coarseValid = new Uint8Array(coarseTexels);
    {
      const tasks = new Tasks(), texel: number[] = [], nl: number[] = [];
      for (let c = 0; c < count; c++) {
        const o = c * C.FLOATS, b = charts[o + C.COARSE + 6]!, end = b + charts[o + C.COARSE + 4]! * charts[o + C.COARSE + 5]!;
        const flags = charts[o + C.FLAGS]!;
        for (let j = b; j < end; j++) {
          const s = coarsePoints[j * 2]!, t = coarsePoints[j * 2 + 1]!;
          if (Number.isNaN(s)) continue;
          S.onChart(c, s, t, LIFT);
          const facing = Math.max(S.normal[0]! * SUN[0] + S.normal[1]! * SUN[1] + S.normal[2]! * SUN[2], 0);
          tasks.push(c, s, t, (facing > 0 && flags & C.SUNLIT ? 1 : 0) | (flags & C.DIM ? 2 : 0));
          texel.push(j);
          nl.push(facing);
        }
      }
      const answers = outFloats(await bench.run("coarseDirect", tasks, OUT_WORDS.coarseDirect));
      for (let task = 0; task < tasks.count; task++) {
        const c = tasks.words[task * TASK_WORDS]!, j = texel[task]!;
        const at = answers.subarray(task * OUT_WORDS.coarseDirect, (task + 1) * OUT_WORDS.coarseDirect);
        if (at[0]! < 0) continue;
        coarseValid[j] = 1;
        S.onChart(c, coarsePoints[j * 2]!, coarsePoints[j * 2 + 1]!, LIFT);
        lookAt(ctx.field, S.point[0]!, S.point[2]!, S.normal[0]!, S.normal[2]!, look);
        S.surfaceAlbedo(layout.coarseTriangles[j]!, look.subarray(8, 11), paint);
        coarseAlbedo.set(paint, j * 3);
        const vis = at[0]!, facing = nl[task]!;
        const sr = look[0]! * vis * facing + at[1]!, sg = look[1]! * vis * facing + at[2]!, sb = look[2]! * vis * facing + at[3]!;
        // A room's coarse texel sampled a few centimetres from a lamp (its own housing, the pier round a sconce) stands for
        // a quarter-metre patch at that point's light: every gather ray that met it carried a spike, a soft dot on the walls.
        const shown = 0.2126 * paint[0]! * sr + 0.7152 * paint[1]! * sg + 0.0722 * paint[2]! * sb;
        const cap = !ctx.exterior && shown > COARSE_PEAK ? COARSE_PEAK / shown : 1;
        coarseDirect[j * 3] = sr * cap; coarseDirect[j * 3 + 1] = sg * cap; coarseDirect[j * 3 + 2] = sb * cap;
      }
      for (let c = 0; c < count; c++) {
        const o = c * C.FLOATS, w = charts[o + C.COARSE + 4]!, h = charts[o + C.COARSE + 5]!, b = charts[o + C.COARSE + 6]!;
        dilate(w, h, coarseValid.slice(b, b + w * h), b, w, [{ data: coarseDirect, channels: 3 }, { data: coarseAlbedo, channels: 3 }]);
      }
    }
    bench.lap("direct");
    {
      gpu.buffer(name("coarse"), coarseTexels * 15 * 4);
      gpu.write(name("coarse"), 0, coarseAlbedo);
      gpu.write(name("coarse"), coarseTexels * 3 * 4, coarseDirect);
      gpu.buffer(name("hits"), coarseTexels * quality.coarseRays * 4);
      bench.dispatch("uncover", 0, 0, Math.max(1, Math.ceil(coarseTexels / GROUP)));
      const rays = new Tasks(), bounces = new Tasks();
      const fills: { target: number; sources: number[] }[][] = [];
      for (let c = 0; c < count; c++) {
        const o = c * C.FLOATS, w = charts[o + C.COARSE + 4]!, h = charts[o + C.COARSE + 5]!, b = charts[o + C.COARSE + 6]!;
        const n = charts[o + C.FLAGS]! & C.OUTSIDE ? Math.max(4, quality.coarseRays >> 3) : quality.coarseRays;
        for (let i = 0; i < w * h; i++) {
          if (!coarseValid[b + i]) continue;
          seed(3, S.chart(c, C.SEED), i);
          const rx = random(), ry = random();
          rays.push(c, coarsePoints[(b + i) * 2]!, coarsePoints[(b + i) * 2 + 1]!, n, bitsOf(rx), bitsOf(ry), b + i);
          bounces.push(b + i, 0, 0, n);
        }
        fillPasses(w, h, coarseValid.slice(b, b + w * h)).forEach((pass, p) => {
          (fills[p] ??= []).push(...pass.map(({ target, sources }) => ({ target: b + target, sources: sources.map(s => b + s) })));
        });
      }
      // The bounce reads its texel (task word 0) and rays (word 3): kernels.ts `bounce` names them a, b.
      const bounceTasks = new Tasks();
      for (let i = 0; i < bounces.count; i++) bounceTasks.push(0, 0, 0, bounces.words[i * TASK_WORDS]!, bounces.words[i * TASK_WORDS + 3]!);
      const fillWords = new Uint32Array(Math.max(1, fills.reduce((n, pass) => n + pass.length, 0)) * 10);
      const passes: [number, number][] = [];
      let e = 0;
      for (const pass of fills) {
        passes.push([e, pass.length]);
        for (const { target, sources } of pass) {
          fillWords[e * 10] = target; fillWords[e * 10 + 1] = sources.length;
          sources.forEach((s, k) => { fillWords[e * 10 + 2 + k] = s; });
          e++;
        }
      }
      gpu.buffer(name("fills"), fillWords);
      gpu.buffer(name("tasks"), rays.data);
      bench.dispatchAll("coarseRays", rays.count);
      if (bounceTasks.count) gpu.buffer(name("tasks"), bounceTasks.data);
      for (let pass = 0; pass < quality.bounces; pass++) {
        const from = pass % 2 ? 9 : 6, to = pass % 2 ? 6 : 9;
        bench.dispatchAll("bounce", bounceTasks.count, from, to);
        for (const [first, n] of passes) bench.dispatch("fill", first, n, Math.ceil(n / GROUP), to);
      }
      await bench.answer(gpu.sync());
    }
    bench.lap("bounce");

    // ---- the light texels: the lamps, the final gather, the look's fill, the direction ----
    bench.final = quality.bounces % 2;
    const W = ATLAS_WIDTH, lightTexels = W * lightHeight;
    const lampLight = new Float32Array(lightTexels * 3), indirect = new Float32Array(lightTexels * 3), direction = new Float32Array(lightTexels * 4);
    const lightKey = new Uint8Array(lightTexels);
    const curvedFirst = layout.curved.first, curvedTexels = layout.curved.start.length - 1;
    // Each own chart's first point in the layout's `lightPoints`.
    const pointsAt = new Uint32Array(ownEnd - own);
    let texelCount = 0;
    for (let c = own; c < ownEnd; c++) {
      pointsAt[c - own] = texelCount;
      texelCount += charts[c * C.FLOATS + C.LIGHT + 4]! * charts[c * C.FLOATS + C.LIGHT + 5]!;
    }
    const curved: Curved = {
      points: new Float32Array(curvedTexels * 3), atlas: new Uint32Array(curvedTexels), valid: new Uint8Array(curvedTexels), smooth: new Float32Array(curvedTexels * 3),
    };
    {
      // In batches of charts, so the tasks and answers of a large room stay bounded.
      let c = own;
      while (c < ownEnd) {
        const tasks = new Tasks(), from = c, texel: number[] = [];
        for (; c < ownEnd && tasks.count < BATCH; c++) {
          const o = c * C.FLOATS, texels = charts[o + C.LIGHT + 4]! * charts[o + C.LIGHT + 5]!, at = pointsAt[c - own]!;
          const outside = (charts[o + C.FLAGS]! & C.OUTSIDE) !== 0, flat = !outside && !S.bendOf(c);
          for (let i = 0; i < texels; i++) {
            const s = layout.lightPoints[(at + i) * 2]!;
            if (Number.isNaN(s)) continue;
            seed(10, S.chart(c, C.SEED), i);
            const rx = random(), ry = random();
            tasks.push(c, s, layout.lightPoints[(at + i) * 2 + 1]!, (outside ? 1 : 0) | (flat ? 2 : 0), bitsOf(rx), bitsOf(ry));
            texel.push(i);
          }
        }
        const answers = outFloats(await bench.run("light", tasks, OUT_WORDS.light));
        let task = 0;
        for (let chart = from; chart < c; chart++) {
          const o = chart * C.FLOATS, w = charts[o + C.LIGHT + 4]!, h = charts[o + C.LIGHT + 5]!, X = charts[o + C.LIGHT + 6]!, Y = charts[o + C.LIGHT + 7]!;
          const pts = layout.lightPoints.subarray(pointsAt[chart - own]! * 2), valid = new Uint8Array(w * h), first = curvedFirst[chart - own]!;
          const at = (i: number) => (Y + Math.floor(i / w)) * W + X + (i % w);
          for (; task < tasks.count && tasks.words[task * TASK_WORDS] === chart; task++) {
            const i = texel[task]!, out = answers.subarray(task * OUT_WORDS.light, (task + 1) * OUT_WORDS.light);
            // Buried under another surface: nothing seen is here; the texel is filled from its neighbours' after.
            if (out[0]! < 0) continue;
            valid[i] = 1;
            S.onChart(chart, pts[i * 2]!, pts[i * 2 + 1]!, LIFT);
            const normal = S.normal;
            lookAt(ctx.field, S.point[0]!, S.point[2]!, normal[0]!, normal[2]!, look);
            const a = at(i);
            lampLight[a * 3] = out[1]!; lampLight[a * 3 + 1] = out[2]!; lampLight[a * 3 + 2] = out[3]!;
            const fr = look[4]!, fg = look[5]!, fb = look[6]!;
            indirect[a * 3] = out[8]! + fr; indirect[a * 3 + 1] = out[9]! + fg; indirect[a * 3 + 2] = out[10]! + fb;
            // The direction: the lamps' and the bounce's, by luminance (the gather's is already weighted by it).
            const bounce = 0.2126 * out[8]! + 0.7152 * out[9]! + 0.0722 * out[10]! + 0.2126 * fr + 0.7152 * fg + 0.0722 * fb;
            const sum = out[7]! + bounce;
            let ex = 0, ey = 0, ez = 0;
            if (sum > 0) { ex = (out[4]! + out[11]!) / sum; ey = (out[5]! + out[12]!) / sum; ez = (out[6]! + out[13]!) / sum; }
            const length = Math.hypot(ex, ey, ez);
            if (length > 1) { ex /= length; ey /= length; ez /= length; }
            direction[a * 4] = ex; direction[a * 4 + 1] = ey; direction[a * 4 + 2] = ez;
            direction[a * 4 + 3] = (normal[0]! * ex + normal[1]! * ey + normal[2]! * ez + 0.5) / 1.5;
            const key = (0.2126 * look[0]! + 0.7152 * look[1]! + 0.0722 * look[2]!) / (0.2126 * SUN_UNIT[0] + 0.7152 * SUN_UNIT[1] + 0.0722 * SUN_UNIT[2]);
            lightKey[a] = Math.round(Math.min(1, key / BAKE_KEY_SCALE) * 255);
            if (first >= 0) {
              const k = first + i;
              for (let e = 0; e < 3; e++) curved.points[k * 3 + e] = S.point[e]!;
              curved.atlas[k] = a;
              curved.valid[k] = 1;
            }
          }
          // A curved chart's bounce is smoothed across its neighbours after (`smoothCurved`), from its texels as gathered.
          if (first < 0) smoothBounce(w, h, valid, Y * W + X, W, indirect);
          dilate(w, h, valid.slice(), Y * W + X, W, [{ data: lampLight, channels: 3 }, { data: direction, channels: 4 }, { data: lightKey, channels: 1, round: true }]);
        }
      }
    }
    bench.lap("light");
    if (curvedTexels) {
      smoothCurved(S, curved, layout.curved, own, ownEnd, indirect);
      bench.lap("smooth");
    }

    // ---- the probes ----
    const probes = ctx.probes[r]!;
    const probeRecords = new Float32Array(probes.length * 4), probeIrradiance = new Uint16Array(probes.length * 64 * 3), probeDistance = new Uint16Array(probes.length * 144 * 2);
    if (probes.length) {
      if (quality.probeRays > MAX_PROBE_RAYS) throw new Error(`bake: ${quality.probeRays} probe rays past ${MAX_PROBE_RAYS}`);
      const tasks = new Tasks();
      for (const index of probes) tasks.push(index, 0, 0, words.base.inside);
      gpu.buffer(name("probeRays"), probes.length * (MAX_PROBE_RAYS + lamps.mostNear) * 16);
      gpu.buffer(name("tasks"), tasks.data);
      gpu.buffer(name("out"), probes.length * OUT_WORDS.probe * 4);
      for (let first = 0; first < probes.length; first += CHUNK.probe) {
        const n = Math.min(CHUNK.probe, probes.length - first);
        bench.dispatch("probe", first, n, Math.ceil(n / GROUP));
        bench.dispatch("probeMaps", first, n, Math.ceil(n * 208 / GROUP));
      }
      const out = outFloats(new Uint32Array((await bench.answer(gpu.read(name("out")))).buffer));
      for (let p = 0; p < probes.length; p++) {
        const o = p * OUT_WORDS.probe;
        probeRecords.set(out.subarray(o, o + 4), p * 4);
        for (let i = 0; i < 192; i++) probeIrradiance[p * 192 + i] = half(out[o + 8 + i]!, STORED_BITS.probes);
        for (let i = 0; i < 288; i++) probeDistance[p * 288 + i] = half(out[o + 200 + i]!, STORED_BITS.probes);
      }
    }
    bench.lap("probes");

    // ---- the rooms' maps: what each of its boxes shows from a point inside it, as the detail about its mean ----
    const boxes = ctx.roomBoxes?.[r] ?? [], each = ctx.roomMapsApart ? 2 : 1;
    const roomMapRecords = new Float32Array(boxes.length * each * ROOM_MAP_RECORD_FLOATS), roomMaps = new Uint32Array(boxes.length * each * ROOM_MAP_WORDS);
    if (boxes.length) {
      const spacing = ctx.exterior?.spacing ?? ctx.probeSpacing ?? PROBE_SPACING, [cx, cy] = ctx.probeCounts, texels = ROOM_MAP.size ** 2;
      const tasks = new Tasks();
      boxes.forEach(({ min, max }, b) => {
        // From the room's own probe nearest its middle at an eye's height: a probe stands clear of what fills the room.
        const want = [(min[0]! + max[0]!) / 2, min[1]! + Math.min(ROOM_MAP_HEIGHT, (max[1]! - min[1]!) / 2), (min[2]! + max[2]!) / 2];
        let at = want, nearest = Infinity;
        probes.forEach((index, p) => {
          if (probeRecords[p * 4 + 3]! >= 1) return;
          const grid = [index % cx, Math.floor(index / cx) % cy, Math.floor(index / (cx * cy))];
          const point = grid.map((g, k) => ctx.probeOrigin[k]! + g * spacing + probeRecords[p * 4 + k]!);
          if (point.some((v, k) => v < min[k]! + 0.25 || v > max[k]! - 0.25)) return;
          const away = Math.hypot(point[0]! - want[0]!, point[1]! - want[1]!, point[2]! - want[2]!);
          if (away < nearest) { nearest = away; at = point; }
        });
        for (let m = 0; m < each; m++) roomMapRecords.set([...at, ...min, ...max], (b * each + m) * ROOM_MAP_RECORD_FLOATS);
        for (let texel = 0; texel < texels; texel++) tasks.push(0, at[0]!, at[1]!, texel, ROOM_MAP.size, bitsOf(at[2]!));
      });
      const seen = outFloats(await bench.run("roomMap", tasks, OUT_WORDS.roomMap));
      boxes.forEach((_, b) => {
        const { light, mean } = roomMapLight(seen.subarray(b * texels * 3, (b + 1) * texels * 3));
        (ctx.roomMapsApart ? [light, mean] : [roomMapDetail(light, mean)]).forEach((levels, m) => {
          const o = (b * each + m) * ROOM_MAP_WORDS;
          for (let i = 0; i < ROOM_MAP_WORDS; i++) roomMaps[o + i] = rgb9e5(levels[i * 3]!, levels[i * 3 + 1]!, levels[i * 3 + 2]!);
        });
      });
    }
    bench.lap("maps");

    // Encode its charts' texels, chart by chart, and their records.
    const lampWords = new Uint32Array(texelCount), indirectWords = new Uint32Array(texelCount), directionBytes = new Uint8Array(texelCount * 4);
    const keyBytes = new Uint8Array(texelCount);
    // Each of the direction's stored levels as a byte.
    const levels = (1 << STORED_BITS.direction) - 1, levelBytes = Uint8Array.from({ length: levels + 1 }, (_, l) => Math.round(l * 255 / levels));
    const chartRecords = new Float32Array((ownEnd - own) * UNIT_CHART);
    let j = 0;
    for (let c = own; c < ownEnd; c++) {
      const o = c * C.FLOATS, first = curvedFirst[c - own]!;
      const R = c * C.FLOATS + C.LIGHT, w = charts[R + 4]!, h = charts[R + 5]!, X = charts[R + 6]!, Y = charts[R + 7]!, at = (c - own) * UNIT_CHART;
      for (let k = 0; k < 3; k++) { chartRecords[at + k] = charts[o + C.U + k]!; chartRecords[at + 3 + k] = charts[o + C.V + k]!; }
      for (let k = 0; k < 6; k++) chartRecords[at + 6 + k] = charts[R + k]!;
      // Its sun cells: the first (−1 none), cells along u and v, the cell, its origin.
      const firstCell = charts[o + C.SUN + 5]!;
      if (firstCell < 0) chartRecords.set([-1, 0, 0, 0, 0, 0], at + 12);
      else chartRecords.set([firstCell, charts[o + C.SUN + 3]!, charts[o + C.SUN + 4]!, charts[o + C.SUN]!, charts[o + C.SUN + 1]!, charts[o + C.SUN + 2]!], at + 12);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++, j++) {
        const i = (Y + y) * W + X + x;
        lampWords[j] = rgb9e5(lampLight[i * 3]!, lampLight[i * 3 + 1]!, lampLight[i * 3 + 2]!);
        // A curved chart's bounce is its smoothed one.
        const bounce = first < 0 ? indirect : curved.smooth, b = first < 0 ? i * 3 : (first + y * w + x) * 3;
        indirectWords[j] = rgb9e5(bounce[b]!, bounce[b + 1]!, bounce[b + 2]!, STORED_BITS.indirect);
        for (let k = 0; k < 4; k++) {
          const value = k < 3 ? 0.5 + 0.5 * direction[i * 4 + k]! : direction[i * 4 + 3]!;
          directionBytes[j * 4 + k] = levelBytes[Math.round(Math.min(Math.max(value, 0), 1) * levels)]!;
        }
        keyBytes[j] = lightKey[i]!;
      }
    }
    bench.lap("encode");
    const triangleCharts = new Uint32Array(ctx.packs[r]!.json.counts.triangles).fill(NO_CHART);
    for (let t = 0; t < scene.kind.length; t++) if (scene.room[t] === r && layout.chartOf[t]! >= 0) triangleCharts[scene.packTriangle[t]!] = layout.chartOf[t]! - own;
    return {
      charts: chartRecords, triangleCharts, lampLight: lampWords, indirect: indirectWords, direction: directionBytes, lightKey: keyBytes,
      sunCells: layout.sunCells, tiles: layout.tiles, sun: layout.sun,
      probes: new Uint32Array(probes), probeRecords, probeIrradiance, probeDistance,
      roomMapBoxes: Uint32Array.from(boxes.flatMap(box => Array.from({ length: each }, (_, m) => box.index * each + m))), roomMapRecords, roomMaps,
      stats: { charts: ownEnd - own, sceneCharts: count, coarseTexels, sunCharts: layout.sunCharts, sunCells: layout.sunCells.length, sunTiles: layout.tiles, probes: probes.length },
    } satisfies Unit;
  } finally {
    const rooms = ctx.reach[r]!.filter(room => room !== r).map(room => ctx.rooms[room]).join(", ");
    ctx.log(`bake: ${ctx.rooms[r]} (with ${rooms}) lit in ${bench.close()}`);
  }
}

type Run = (kernel: "sunVotes", tasks: Tasks, out: number) => Promise<Uint32Array>;

/**
 * The sun's tiles: the disc's visibility over each texel of a tile and its padding, from points over each texel's
 * footprint. Each ray goes from its own point of the footprint (an R2 sequence, the same for every texel) toward its
 * own part of the disc (the Vogel spiral, the same `n` for every texel), so no texel is noisier than its neighbour and
 * the visibility is a smooth function of position. Most of a tile is wholly lit or wholly shaded: first each texel's
 * probe rays (the disc's rim all round, and its middle); a texel they all agree on, and whose neighbours all agree the
 * same, is that. A penumbra varies smoothly over many texels: every other texel along each axis (the odd ones, so the
 * lattice is the same in every tile and its padding) takes every ray, and the texels between them their neighbours'
 * mean where that agrees with the texel's own probes (an edge sharper than the lattice does not); the rest take every
 * ray as well.
 */
async function sunTiles(S: Surfaces, tileChart: readonly number[], tileCell: readonly number[], sun: Uint8Array, run: Run): Promise<void> {
  const side = SUN_TILE + 2, texels = side * side;
  for (let from = 0; from < tileChart.length;) {
    const to = Math.min(tileChart.length, from + Math.max(1, Math.floor(BATCH / texels)));
    const count = (to - from) * texels;
    const pts = new Float32Array(count * 2), valid = new Uint8Array(count), lit = new Uint32Array(count), voted = new Uint32Array(count);
    const visibility = new Float32Array(count), state = new Uint8Array(count), mixed = new Uint8Array(count);
    const first = new Tasks(), firstTexel: number[] = [];
    const texelOf = new Float64Array(to - from);
    for (let tile = from; tile < to; tile++) {
      const c = tileChart[tile]!, index = tileCell[tile]!, g = c * C.FLOATS + C.SUN;
      const cell = S.charts[g]!, cu = S.charts[g + 3]!, texel = cell / SUN_TILE;
      texelOf[tile - from] = texel;
      const ox = S.charts[g + 1]! + (index % cu) * cell - texel, oy = S.charts[g + 2]! + Math.floor(index / cu) * cell - texel;
      const at = (tile - from) * texels, own = pts.subarray(at * 2, (at + texels) * 2);
      S.samples(c, { tu: texel, tv: texel, ox, oy, w: side, h: side }, own);
      for (let i = 0; i < texels; i++) if (!Number.isNaN(own[i * 2]!)) { first.push(c, own[i * 2]!, own[i * 2 + 1]!, 0, bitsOf(texel)); firstTexel.push(at + i); }
    }
    const votes = await run("sunVotes", first, OUT_WORDS.sunVotes);
    for (let k = 0; k < first.count; k++) {
      const i = firstTexel[k]!;
      lit[i] = votes[k]! & 0xffff; voted[i] = votes[k]! >>> 16;
      // Every probe's point buried: nothing seen is here, and the texel is filled from its neighbours' (`dilate`).
      if (!voted[i]) continue;
      valid[i] = 1;
      state[i] = lit[i] === 0 ? SHADE : lit[i] === voted[i] ? LIT : MIXED;
    }
    for (let i = 0; i < count; i++) {
      if (!valid[i]) continue;
      const t = i % texels, x = t % side, y = Math.floor(t / side), at = i - t;
      let alike = state[i] !== MIXED;
      for (let dy = -1; dy <= 1 && alike; dy++) for (let dx = -1; dx <= 1 && alike; dx++) {
        const X = x + dx, Y = y + dy;
        if (X >= 0 && Y >= 0 && X < side && Y < side && valid[at + Y * side + X] && state[at + Y * side + X] !== state[i]) alike = false;
      }
      if (alike) visibility[i] = state[i] === LIT ? 1 : 0;
      else mixed[i] = 1;
    }
    /** Every ray for `list`'s texels: visibility over the probes' votes and the rest's. */
    const trace = async (list: number[]): Promise<void> => {
      const tasks = new Tasks();
      for (const i of list) tasks.push(tileChart[from + Math.floor(i / texels)]!, pts[i * 2]!, pts[i * 2 + 1]!, 1, bitsOf(texelOf[Math.floor(i / texels)]!));
      const answers = await run("sunVotes", tasks, OUT_WORDS.sunVotes);
      list.forEach((i, k) => { visibility[i] = (lit[i]! + (answers[k]! & 0xffff)) / (voted[i]! + (answers[k]! >>> 16)); });
    };
    const odd = (i: number) => ((i % texels) % side) % 2 === 1 && Math.floor((i % texels) / side) % 2 === 1;
    const odds: number[] = [];
    for (let i = 0; i < count; i++) if (mixed[i] && odd(i)) odds.push(i);
    await trace(odds);
    const rest: number[] = [];
    for (let i = 0; i < count; i++) {
      if (!mixed[i] || odd(i)) continue;
      const t = i % texels, x = t % side, y = Math.floor(t / side), at = i - t;
      let sum = 0, n = 0, low = 1, high = 0, usable = x > 0 && y > 0;
      for (let Y = y - (y + 1) % 2; usable && Y <= y + (y + 1) % 2; Y += 2) for (let X = x - (x + 1) % 2; X <= x + (x + 1) % 2; X += 2) {
        const q = at + Y * side + X;
        if (!valid[q]) { usable = false; break; }
        sum += visibility[q]!; n++; low = Math.min(low, visibility[q]!); high = Math.max(high, visibility[q]!);
      }
      if (usable && high - low <= 0.5 && Math.abs(sum / n - lit[i]! / voted[i]!) <= 0.34) visibility[i] = sum / n;
      else rest.push(i);
    }
    await trace(rest);
    for (let tile = from; tile < to; tile++) {
      const at = (tile - from) * texels;
      dilate(side, side, valid.subarray(at, at + texels), at, side, [{ data: visibility, channels: 1 }]);
      for (let i = 0; i < texels; i++) sun[tile * texels + i] = Math.round(Math.min(1, visibility[at + i]!) * 255);
    }
    from = to;
  }
}

/** A room's curved charts' light texels (`CurvedNeighbours.first` places each chart's): their points, atlas places, coverage, smoothed bounce. */
interface Curved { points: Float32Array; atlas: Uint32Array; valid: Uint8Array; smooth: Float32Array }

/**
 * A flat chart's bounce (its texel (x, y) the atlas's base + y·row + x): the gather's noise under a 1-2-1 tent over its
 * covered texels (30 cm on a wall; contact shading is wider), then filled out to its padding.
 */
function smoothBounce(w: number, h: number, valid: Uint8Array, base: number, row: number, indirect: Float32Array): void {
  const smooth = new Float64Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!valid[y * w + x]) continue;
    let weights = 0, r = 0, g = 0, b = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const X = x + dx, Y = y + dy;
      if (X < 0 || Y < 0 || X >= w || Y >= h || !valid[Y * w + X]) continue;
      const k = (2 - Math.abs(dx)) * (2 - Math.abs(dy)), j = (base + Y * row + X) * 3;
      r += indirect[j]! * k; g += indirect[j + 1]! * k; b += indirect[j + 2]! * k;
      weights += k;
    }
    const i = (y * w + x) * 3;
    smooth[i] = r / weights; smooth[i + 1] = g / weights; smooth[i + 2] = b / weights;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
    if (valid[y * w + x]) for (let k = 0; k < 3; k++) indirect[(base + y * row + x) * 3 + k] = smooth[(y * w + x) * 3 + k]!;
  dilate(w, h, valid.slice(), base, row, [{ data: indirect, channels: 3 }]);
}

/** Each curved texel's neighbours for the smoothing of its bounce (`curvedNeighbours`, `smoothCurved`). */
interface CurvedNeighbours {
  /** Each own chart's first curved texel (−1: not curved); its texels follow, each one's rows. */
  first: Int32Array;
  /** Each curved texel's neighbours: list[start[k]] … list[start[k + 1] − 1]. */
  start: Uint32Array;
  list: Uint32Array;
}

/**
 * The neighbours each curved texel's bounce is smoothed across (`smoothCurved`): the room's curved texels within
 * CURVED_REACH of its light texels whose normals stand within CURVED_COS of its own (itself among them), among those its
 * charts cover (a buried one is passed over when the bounce is smoothed). A chart is curved where it has a bend and
 * faces a room (any of the hull's). The covered texels are hashed by point, a cell as wide as the reach most of them
 * have (a chart narrower than a texel has a shorter one); a texel reads the cells its own reach meets, and of each
 * bucket only the texels of the cell it was read for.
 */
function curvedNeighbours(S: Surfaces, own: number, ownEnd: number, lightPoints: Float32Array, exterior: boolean): CurvedNeighbours {
  const first = new Int32Array(ownEnd - own).fill(-1), pointsAt = new Uint32Array(ownEnd - own);
  const reaches = new Map<number, number>();
  let count = 0, at = 0;
  for (let c = own; c < ownEnd; c++) {
    const texels = S.chart(c, C.LIGHT + 4) * S.chart(c, C.LIGHT + 5);
    pointsAt[c - own] = at;
    at += texels;
    if (!S.bendOf(c) || (!exterior && S.chart(c, C.FLAGS) & C.OUTSIDE)) continue;
    first[c - own] = count;
    count += texels;
    const reach = CURVED_REACH * Math.max(S.chart(c, C.LIGHT), S.chart(c, C.LIGHT + 1));
    reaches.set(reach, (reaches.get(reach) ?? 0) + texels);
  }
  let cell = 0;
  for (const [reach, texels] of reaches) if (texels > (reaches.get(cell) ?? 0)) cell = reach;
  // Each covered texel's point and normal (as `lightRoom` finds them) and its cell.
  const P = new Float32Array(count * 3), N = new Float32Array(count * 3), covered = new Uint8Array(count), cells = new Int32Array(count * 3);
  let coveredCount = 0;
  for (let c = own; c < ownEnd; c++) {
    const f = first[c - own]!;
    if (f < 0) continue;
    const texels = S.chart(c, C.LIGHT + 4) * S.chart(c, C.LIGHT + 5), from = pointsAt[c - own]!;
    for (let i = 0; i < texels; i++) {
      const s = lightPoints[(from + i) * 2]!;
      if (Number.isNaN(s)) continue;
      S.onChart(c, s, lightPoints[(from + i) * 2 + 1]!, LIFT);
      const k = f + i;
      for (let e = 0; e < 3; e++) { P[k * 3 + e] = S.point[e]!; N[k * 3 + e] = S.normal[e]!; cells[k * 3 + e] = Math.floor(P[k * 3 + e]! / cell); }
      covered[k] = 1;
      coveredCount++;
    }
  }
  const buckets = 2 ** Math.ceil(Math.log2(Math.max(2, coveredCount * 2))), mask = buckets - 1;
  const bucketOf = new Uint32Array(count), bucketStart = new Uint32Array(buckets + 1);
  for (let k = 0; k < count; k++) {
    if (!covered[k]) continue;
    bucketOf[k] = curvedBucket(cells[k * 3]!, cells[k * 3 + 1]!, cells[k * 3 + 2]!, mask);
    bucketStart[bucketOf[k]! + 1]!++;
  }
  for (let b = 0; b < buckets; b++) bucketStart[b + 1]! += bucketStart[b]!;
  const hashed = new Uint32Array(coveredCount), next = bucketStart.slice(0, buckets);
  for (let k = 0; k < count; k++) if (covered[k]) hashed[next[bucketOf[k]!]!++] = k;
  const start = new Uint32Array(count + 1);
  let list = new Uint32Array(Math.max(16, coveredCount * 8)), n = 0;
  for (let c = own; c < ownEnd; c++) {
    const f = first[c - own]!;
    if (f < 0) continue;
    const texels = S.chart(c, C.LIGHT + 4) * S.chart(c, C.LIGHT + 5);
    const reach = CURVED_REACH * Math.max(S.chart(c, C.LIGHT), S.chart(c, C.LIGHT + 1)), span = Math.ceil(reach / cell);
    for (let i = 0; i < texels; i++) {
      const k = f + i;
      if (covered[k]) {
        const x = P[k * 3]!, y = P[k * 3 + 1]!, z = P[k * 3 + 2]!, cx = cells[k * 3]!, cy = cells[k * 3 + 1]!, cz = cells[k * 3 + 2]!;
        for (let Z = cz - span; Z <= cz + span; Z++) for (let Y = cy - span; Y <= cy + span; Y++) for (let X = cx - span; X <= cx + span; X++) {
          const bucket = curvedBucket(X, Y, Z, mask);
          for (let q = bucketStart[bucket]!; q < bucketStart[bucket + 1]!; q++) {
            const m = hashed[q]!;
            if (cells[m * 3] !== X || cells[m * 3 + 1] !== Y || cells[m * 3 + 2] !== Z) continue;
            const ex = P[m * 3]! - x, ey = P[m * 3 + 1]! - y, ez = P[m * 3 + 2]! - z;
            if (Math.sqrt(ex * ex + ey * ey + ez * ez) >= reach) continue;
            if (N[m * 3]! * N[k * 3]! + N[m * 3 + 1]! * N[k * 3 + 1]! + N[m * 3 + 2]! * N[k * 3 + 2]! < CURVED_COS) continue;
            if (n === list.length) { const grown = new Uint32Array(n * 2); grown.set(list); list = grown; }
            list[n++] = m;
          }
        }
      }
      start[k + 1] = n;
    }
  }
  return { first, start, list: list.slice(0, n) };
}

/**
 * Each curved chart's bounce smoothed across its neighbours (`curvedNeighbours`), into `curved.smooth`: each covered
 * texel's the mean of its neighbours' bounce as gathered, weighed by a tent over the distance; then filled out to its
 * padding. Each small chart of a hull draws its own noise and a chart's tent stops at its edge: across them the bounce
 * steps from facet to facet.
 */
function smoothCurved(S: Surfaces, curved: Curved, near: CurvedNeighbours, own: number, ownEnd: number, indirect: Float32Array): void {
  const P = curved.points, { start, list } = near;
  for (let c = own; c < ownEnd; c++) {
    const first = near.first[c - own]!;
    if (first < 0) continue;
    const area = S.gridOf(c, C.LIGHT), w = area.w, h = area.h, reach = CURVED_REACH * Math.max(area.tu, area.tv);
    const valid = curved.valid.slice(first, first + w * h);
    for (let i = 0; i < w * h; i++) {
      if (!valid[i]) continue;
      const k = first + i, x = P[k * 3]!, y = P[k * 3 + 1]!, z = P[k * 3 + 2]!;
      let r = 0, g = 0, b = 0, weights = 0;
      for (let q = start[k]!; q < start[k + 1]!; q++) {
        const m = list[q]!;
        if (!curved.valid[m]) continue;
        const ex = P[m * 3]! - x, ey = P[m * 3 + 1]! - y, ez = P[m * 3 + 2]! - z;
        const weight = 1 - Math.sqrt(ex * ex + ey * ey + ez * ez) / reach, a = curved.atlas[m]! * 3;
        r += indirect[a]! * weight; g += indirect[a + 1]! * weight; b += indirect[a + 2]! * weight;
        weights += weight;
      }
      curved.smooth[k * 3] = r / weights; curved.smooth[k * 3 + 1] = g / weights; curved.smooth[k * 3 + 2] = b / weights;
    }
    dilate(w, h, valid, first, w, [{ data: curved.smooth, channels: 3 }]);
  }
}

/**
 * The sky the kernels read (kernels.ts Params `bodies`, `sky`): a room's bodies (light.ts `roomBodies`), or the
 * exterior's (space-sky.ts `skyRadiance`: its bodies under its sun, near-black space and the field). The bodies are
 * scaled together so the farthest stands a unit away: their discs and their order are the same, within f32's reach.
 */
function skyParams(exterior: ExteriorEnvironment | null, room: RoomSky | null, pf: Float32Array, pu: Uint32Array): void {
  const bodies = exterior
    ? exterior.bodies.map(body => ({ center: body.center, radius: body.radius, toSun: body.toSun, color: body.albedo.map((a, k) => a * exterior.bodySun[k]!), power: SKY_FIELD_TERMS.dayPower }))
    : roomBodies(room!).map(body => ({ ...body, power: 1 }));
  if (bodies.length > MAX_BODIES) throw new Error(`bake: ${bodies.length} sky bodies past ${MAX_BODIES}`);
  const scale = Math.max(1e-30, ...bodies.map(body => Math.hypot(...body.center)));
  pu[35] = bodies.length;
  bodies.forEach((body, i) => pf.set([...body.center.map(v => v / scale), body.radius / scale, ...body.toSun, body.power, ...body.color, 0], 56 + i * 12));
  if (!exterior) return;
  const { field } = exterior, [sx, sy, sz] = field.axes;
  const pole = [0, 1, 2].map(k => sx[k]! * ECLIPTIC_POLE[0] + sy[k]! * ECLIPTIC_POLE[1] + sz[k]! * ECLIPTIC_POLE[2]);
  const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  const at = 56 + MAX_BODIES * 12;
  pf.set([...exterior.space, field.gain, ...field.toSun, field.air ? 1 : 0, ...sx, 0, ...sy, 0, ...sz, 0,
    ...pole, Math.asin(Math.min(Math.max(dot(field.toSun, pole), -1), 1)),
    ...(field.air ? [...field.air.axis, field.air.rim, ...field.air.toSun, 0] : [0, 0, 0, 0, 0, 0, 0, 0])], at);
}
