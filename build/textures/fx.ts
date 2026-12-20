// The effect flipbooks (`fx-*`): 512², 4 × 4 frames of 128 px, drawn by code from FX below.
// Painted like the rest of the world and cartoon-clean: a few big shapes per frame, posterised values,
// crisp anti-aliased edges, never particle noise. Stored premultiplied (rgb × alpha, linear before the sRGB encode), so
// the runtime blends one way— premultiplied "over"— and an effect turns additive by zeroing its alpha.
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { encodePixels, type WebpEncoding } from "../core/webp";
import { temporaryOf, writeWhole } from "../core/cache";
import { assetFileReads } from "../core/asset-file";
import { generatorKey } from "../core/pack-key";
import type { Vec2 } from "../core/types";
import { rng } from "../core/random";

export const FX_IDS = ["fx-smoke", "fx-spark", "fx-flash", "fx-flame", "fx-shatter"] as const;
export type FxId = (typeof FX_IDS)[number];
type Rgb = readonly [number, number, number];
interface Sheet { id: FxId; width: number; height: number; rgba: Float32Array }

/** Every flipbook is 512² (SIZE), 4 × 4 frames of 128 px. */
const SIZE = 512;
const FX_WEBP: WebpEncoding = { kind: "lossless" };
const CACHE = join(resolve(import.meta.dir, "../.."), ".generated/assets/textures");

/**
 * The `fx-*` flipbooks: 512², 4 × 4 frames of 128 px, frame f at column f % 4, row ⌊f / 4⌋, played in order.
 * Painted, not particle noise: a few big shapes per frame, at most three values, crisp anti-aliased edges. Every
 * sheet except `flame` is neutral value, tinted at runtime; `flame` is painted on the flame ramp. Premultiplied alpha.
 * `light` is the painted light direction in image coordinates (y down): upper left, as every other sheet.
 */
export const FX = {
  grid: 4,
  light: [-0.6, -0.8],
  /** Posterised values, shadow → light. */
  values: [0.52, 0.74, 1],
  /** 5–7 grain-edged discs per puff; discs grow by `grow` and spread by `spread` over the flipbook, then dissolve. */
  smoke: { discs: [5, 7], radius: [0.18, 0.26], offset: [0.08, 0.24], grow: 0.6, spread: 0.9, rise: 0.12, grain: 2.5, dissolveFrom: 0.5 },
  /** One tapered streak, head at the top of the cell; it shortens, thins and splits over the flipbook. */
  spark: { length: 1.7, width: 0.16, splitFrom: 0.6 },
  /** A core disc with 6 rays that snap out over the first frames, then thin and fade. */
  flash: { rays: 6, core: [0.2, 0.36], ray: [0.55, 0.96], peak: 0.2 },
  /** Three stacked teardrops, nested on the flame ramp (terracotta → ochre → sun). */
  flame: { ramp: ["#D0704F", "#E8A847", "#FFE2B0"], nest: [1, 0.66, 0.36] },
  /** Triangular shards cracked from one plate that spread, turn and shrink. */
  shatter: { shards: 9, plate: 0.34, travel: 0.62 },
} as const;

/** sRGB #RRGGBB → linear, per channel. */
const linearOf = (srgb255: number): number => {
  const v = srgb255 / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

/** Linear sRGB 0–1 → 8-bit sRGB. */
const encode = (linear: number): number => {
  const v = Math.min(1, Math.max(0, linear));
  return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
};

/** A three-stop ramp's linear colour at t (dark → mid over 0–0.55, mid → light over 0.55–1), interpolated on sRGB values at 4096 steps. */
function rampColor(ramp: readonly [string, string, string], t: number): Rgb {
  const steps = 4096, positions = [0, 0.55, 1];
  const colours = ramp.map(hex => [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16)));
  const s = Math.round(Math.min(1, Math.max(0, t)) * (steps - 1)) / (steps - 1);
  const k = s > positions[1]! ? 1 : 0;
  const f = Math.min(1, Math.max(0, (s - positions[k]!) / (positions[k + 1]! - positions[k]!)));
  return [0, 1, 2].map(c => linearOf(colours[k]![c]! + (colours[k + 1]![c]! - colours[k]![c]!) * f)) as unknown as Rgb;
}

function createSheet(id: FxId): Sheet {
  const rgba = new Float32Array(SIZE * SIZE * 4);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 1;
  return { id, width: SIZE, height: SIZE, rgba };
}

const CELL = SIZE / FX.grid;
/** Cell units: a cell spans −1 … 1 on both axes, y down. */
const HALF = CELL / 2;
const FRAMES = FX.grid * FX.grid;
const LX = FX.light[0] / Math.hypot(...FX.light), LY = FX.light[1] / Math.hypot(...FX.light);

/** The three posterised neutral values (sRGB 0–1) as linear RGB. */
const VALUES = FX.values.map(value => {
  const v = value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  return [v, v, v] as const;
}) as unknown as readonly [Rgb, Rgb, Rgb];

/** Posterised lighting: a unit normal's facing toward the painted light picks one of the three values. */
function lit(nx: number, ny: number): Rgb {
  const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
  const facing = (nx * LX + ny * LY) * 0.8 + nz * 0.45;
  return VALUES[facing > 0.6 ? 2 : facing > 0.18 ? 1 : 0];
}

/** Coverage of a pixel whose centre lies `d` px outside an edge (negative inside). */
function coverage(d: number): number {
  return Math.min(1, Math.max(0, 0.5 - d));
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/**
 * One frame being painted: premultiplied linear RGBA, composited back to front with `over`. Shapes are signed
 * distance functions in cell units; `x`, `y` in `paint` are cell units, `i` the pixel's index within a cell, so a
 * field sampled at `i` stays put from frame to frame.
 */
class Frame {
  readonly rgba = new Float32Array(CELL * CELL * 4);
  constructor(readonly column: number, readonly row: number) {}
  /** Paints every pixel `shade` returns a colour and coverage for (straight alpha), over what is there. */
  paint(shade: (x: number, y: number, i: number) => { rgb: Rgb; alpha: number } | null) {
    for (let py = 0; py < CELL; py++)
      for (let px = 0; px < CELL; px++) {
        const result = shade((px + 0.5 - HALF) / HALF, (py + 0.5 - HALF) / HALF, py * CELL + px);
        if (!result || result.alpha <= 0) continue;
        const a = Math.min(1, result.alpha), i = (py * CELL + px) * 4, keep = 1 - a;
        for (let c = 0; c < 3; c++) this.rgba[i + c] = result.rgb[c]! * a + this.rgba[i + c]! * keep;
        this.rgba[i + 3] = a + this.rgba[i + 3]! * keep;
      }
  }
  /** Scales every pixel's premultiplied colour and alpha. */
  fade(amount: number) {
    for (let i = 0; i < this.rgba.length; i++) this.rgba[i]! *= amount;
  }
  write(sheet: Sheet) {
    for (let py = 0; py < CELL; py++)
      for (let px = 0; px < CELL; px++) {
        const from = (py * CELL + px) * 4, to = ((this.row * CELL + py) * SIZE + this.column * CELL + px) * 4;
        for (let c = 0; c < 4; c++) sheet.rgba[to + c] = this.rgba[from + c]!;
      }
  }
}

/** A transparent sheet with `draw(frame, t)` painted into every cell, t = 0 … 1 across the 16 frames. */
function flipbook(id: FxId, draw: (frame: Frame, t: number, index: number) => void): Sheet {
  const sheet = createSheet(id);
  sheet.rgba.fill(0);
  for (let index = 0; index < FRAMES; index++) {
    const frame = new Frame(index % FX.grid, Math.floor(index / FX.grid));
    draw(frame, index / (FRAMES - 1), index);
    frame.write(sheet);
  }
  return sheet;
}

const shape = (rgb: Rgb, alpha: number) => ({ rgb, alpha });

/** Distance from p to segment ab, and the position along it (0 at a, 1 at b). */
function segment(px: number, py: number, ax: number, ay: number, bx: number, by: number): [number, number] {
  const dx = bx - ax, dy = by - ay;
  const s = clamp01(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy));
  return [Math.hypot(px - ax - dx * s, py - ay - dy * s), s];
}

/**
 * Signed distance to a teardrop: a disc of radius r at (cx, cy) closed by the two tangents from a tip `h` above its
 * centre (image up, −y).
 */
function teardrop(x: number, y: number, cx: number, cy: number, r: number, h: number): number {
  const dx = Math.abs(x - cx), dy = y - cy;
  const sin = Math.min(0.95, r / h), cos = Math.sqrt(1 - sin * sin), height = r / sin;
  if (dy >= -r * sin) return Math.hypot(dx, dy) - r;
  const ty = dy + height;
  if (dx * sin + ty * cos < 0) return Math.hypot(dx, ty);
  return dx * cos - ty * sin;
}

/** Signed distance to a triangle. */
function triangle(x: number, y: number, points: readonly Vec2[]): number {
  let inside = true, distance = Infinity;
  for (let i = 0; i < 3; i++) {
    const [ax, ay] = points[i]!, [bx, by] = points[(i + 1) % 3]!;
    distance = Math.min(distance, segment(x, y, ax, ay, bx, by)[0]);
    if ((bx - ax) * (y - ay) - (by - ay) * (x - ax) < 0) inside = false;
  }
  // Winding either way: inside when all edges agree.
  if (!inside) {
    inside = true;
    for (let i = 0; i < 3; i++) {
      const [ax, ay] = points[i]!, [bx, by] = points[(i + 1) % 3]!;
      if ((bx - ax) * (y - ay) - (by - ay) * (x - ax) > 0) inside = false;
    }
  }
  return inside ? -distance : distance;
}

// ---- smoke -----------------------------------------------------------------------------------------

/**
 * A chunky toon puff: 5–7 crisp discs posterised to three values, lit from the upper left, growing and spreading; from
 * `dissolveFrom` the discs pop one after another, each shrinking away to nothing (a cartoon puff never frays).
 */
function smoke(): Sheet {
  const layout = FX.smoke;
  const random = rng("fx-smoke");
  const count = layout.discs[0] + Math.floor(random() * (layout.discs[1] - layout.discs[0] + 1));
  const between = ([a, b]: readonly [number, number]) => a + random() * (b - a);
  const discs = Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * Math.PI * 2 + random() * 0.6;
    const distance = i === 0 ? 0 : between(layout.offset);
    // The rim discs pop first, the heart of the puff last.
    const pop = layout.dissolveFrom + (1 - layout.dissolveFrom) * (i === 0 ? 0.55 : random() * 0.45);
    return { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance * 0.8, radius: between(layout.radius) * (i === 0 ? 1.25 : 1), pop };
  }).sort((a, b) => b.y - a.y); // back (lower) discs first; the upper ones overlap them
  return flipbook("fx-smoke", (frame, t) => {
    const grow = 0.8 + layout.grow * easeOut(t), spread = 1 + layout.spread * easeOut(t);
    for (const disc of discs) {
      const r = disc.radius * grow * (1 - smoothstep(disc.pop, Math.min(1, disc.pop + 0.3), t));
      if (r < 0.01) continue;
      const cx = disc.x * spread, cy = disc.y * spread - layout.rise * t;
      frame.paint((x, y) => {
        const d = (Math.hypot(x - cx, y - cy) - r) * HALF;
        return d > 1 ? null : shape(lit((x - cx) / r, (y - cy) / r), coverage(d));
      });
    }
  });
}

// ---- spark -----------------------------------------------------------------------------------------

/** One tapered streak, the hot head at the top of the cell; it shortens and thins, then splits in two. */
function spark(): Sheet {
  const layout = FX.spark;
  return flipbook("fx-spark", (frame, t) => {
    const head = -0.92, length = layout.length * (1 - 0.55 * t), width = layout.width * (1 - 0.55 * t);
    const split = smoothstep(layout.splitFrom, 1, t);
    frame.paint((x, y) => {
      const [d, s] = segment(x, y, 0, head, 0, head + length);
      // The gap opens behind the head as the streak burns out.
      if (split > 0 && s > 0.35 && s < 0.35 + 0.3 * split) return null;
      const half = width * (1 - s) ** 0.8 + 0.012;
      const alpha = coverage((d - half) * HALF) * (1 - s * 0.55);
      return alpha > 0 ? shape(VALUES[s < 0.3 ? 2 : s < 0.65 ? 1 : 0], alpha) : null;
    });
    frame.fade(1 - smoothstep(0.8, 1, t) * 0.8);
  });
}

// ---- flash -----------------------------------------------------------------------------------------

/** A radial burst: a two-tone core and six tapered rays that snap out by `peak`, then thin, shrink and fade. */
function flash(): Sheet {
  const layout = FX.flash;
  return flipbook("fx-flash", (frame, t) => {
    const rise = easeOut(clamp01(t / layout.peak)), fall = smoothstep(layout.peak, 1, t);
    const core = (layout.core[0] + (layout.core[1] - layout.core[0]) * rise) * (1 - fall * 0.75);
    const ray = (layout.ray[0] + (layout.ray[1] - layout.ray[0]) * rise) * (1 - fall * 0.35);
    const rayWidth = 0.17 * (1 - fall * 0.8);
    frame.paint((x, y) => {
      const radius = Math.hypot(x, y), angle = Math.atan2(y, x);
      // Six rays, alternately long and short, tapering to their tips.
      const sector = (2 * Math.PI) / layout.rays;
      const nearest = Math.round(angle / sector), off = angle - nearest * sector;
      const reach = ray * (nearest % 2 === 0 ? 1 : 0.72);
      const across = Math.abs(Math.sin(off)) * radius, along = radius / reach;
      const rayD = along > 1 ? (radius - reach) * HALF : (across - rayWidth * (1 - along) ** 1.2) * HALF;
      const discD = (radius - core) * HALF;
      const alpha = coverage(Math.min(rayD, discD));
      if (alpha <= 0) return null;
      return shape(VALUES[radius < core ? 2 : 1], alpha);
    });
    frame.fade(1 - smoothstep(0.55, 1, t));
  });
}

// ---- flame -----------------------------------------------------------------------------------------

/**
 * Three stacked teardrops, each nested three times on the flame ramp (terracotta outside, sun at the heart). The
 * stack kindles, the top tongue breaks off and rises, and the base gutters out.
 */
function flame(): Sheet {
  const layout = FX.flame;
  const ramp = layout.ramp as unknown as readonly [string, string, string];
  const colours = [0, 0.55, 1].map(position => rampColor(ramp, position));
  return flipbook("fx-flame", (frame, t) => {
    const kindle = easeOut(clamp01((t + 0.07) / 0.27)), gutter = smoothstep(0.55, 1, t);
    const sway = Math.sin(t * Math.PI * 3) * 0.06;
    const tongues = [
      { cx: 0, cy: 0.42 - 0.1 * t, r: 0.36 * kindle * (1 - gutter * 0.7), tip: 0.62 },
      { cx: sway * 0.6, cy: 0.02 - 0.25 * t, r: 0.24 * kindle * (1 - gutter * 0.55), tip: 0.44 },
      { cx: sway, cy: -0.36 - 0.42 * t, r: 0.15 * kindle * (1 - smoothstep(0.35, 0.9, t)), tip: 0.3 },
    ];
    for (const [layer, nest] of layout.nest.entries())
      for (const tongue of tongues) {
        if (tongue.r <= 0.01) continue;
        const r = tongue.r * nest, cy = tongue.cy + tongue.r * (1 - nest) * 0.45;
        frame.paint((x, y) => {
          const d = teardrop(x, y, tongue.cx, cy, r, tongue.tip * nest + r) * HALF;
          const alpha = coverage(d);
          return alpha > 0 ? shape(colours[layer] as unknown as Rgb, alpha) : null;
        });
      }
    frame.fade(1 - smoothstep(0.8, 1, t) * 0.8);
  });
}

// ---- shatter ---------------------------------------------------------------------------------------

/** A cracked plate of triangular shards: they fly out along their centroids, turn and shrink; two-tone facets. */
function shatter(): Sheet {
  const layout = FX.shatter;
  const random = rng("fx-shatter");
  const count = layout.shards;
  // A fan of jittered wedges around an off-centre crack point.
  const rim = Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * Math.PI * 2 + (random() - 0.5) * 0.35;
    const r = layout.plate * (0.85 + random() * 0.3);
    return [Math.cos(angle) * r, Math.sin(angle) * r] as Vec2;
  });
  const crack: Vec2 = [0.04, 0.03];
  const shards = rim.map((point, i) => {
    const next = rim[(i + 1) % count]!;
    const points = [crack, point, next] as const;
    const cx = (crack[0] + point[0] + next[0]) / 3, cy = (crack[1] + point[1] + next[1]) / 3;
    return {
      points: points.map(([x, y]) => [x - cx, y - cy] as Vec2), cx, cy,
      spin: (random() - 0.5) * 4, speed: 0.75 + random() * 0.5, light: i % 2 === 0,
    };
  });
  return flipbook("fx-shatter", (frame, t) => {
    const out = easeOut(t) * layout.travel, shrink = 1 - 0.6 * smoothstep(0.3, 1, t);
    for (const shard of shards) {
      const length = Math.hypot(shard.cx, shard.cy) || 1;
      const ox = shard.cx + (shard.cx / length) * out * shard.speed, oy = shard.cy + (shard.cy / length) * out * shard.speed + 0.25 * t * t;
      const angle = shard.spin * t, cos = Math.cos(angle), sin = Math.sin(angle);
      const points = shard.points.map(([x, y]) => [ox + (x * cos - y * sin) * shrink, oy + (x * sin + y * cos) * shrink] as Vec2);
      // The lit facet faces the light: the painted two tones turn with the shard.
      const facing = shard.light === (Math.cos(angle * 2) > -0.2);
      frame.paint((x, y) => {
        const d = triangle(x, y, points) * HALF;
        if (d > 1) return null;
        // A bright chipped edge on the side toward the light.
        const edge = d > -2.2 && (x - ox) * LX + (y - oy) * LY > 0;
        return shape(VALUES[edge ? 2 : facing ? 1 : 0], coverage(d));
      });
    }
    frame.fade(1 - smoothstep(0.65, 1, t));
  });
}

export const FX_SHEETS = {
  "fx-smoke": smoke,
  "fx-spark": spark,
  "fx-flash": flash,
  "fx-flame": flame,
  "fx-shatter": shatter,
} as const satisfies Readonly<Record<FxId, () => Sheet>>;

/** Premultiplied RGBA as 8-bit: sRGB-encoded premultiplied colour, linear alpha. */
export function fxPixels(sheet: Sheet): { data: Uint8Array; width: number; height: number; channels: 4 } {
  const data = new Uint8Array(sheet.width * sheet.height * 4);
  for (let p = 0; p < sheet.width * sheet.height; p++) {
    for (let c = 0; c < 3; c++) data[p * 4 + c] = encode(sheet.rgba[p * 4 + c]!);
    data[p * 4 + 3] = Math.round(clamp01(sheet.rgba[p * 4 + 3]!) * 255);
  }
  return { data, width: sheet.width, height: sheet.height, channels: 4 };
}

/**
 * Writes the flipbooks to `outDir` as `<id>.webp`. Each comes from.generated/assets/textures/<id>-<hash>.webp, where the
 * hash covers this module's code and the data it reads (build/core/pack-key.ts `generatorKey`); a miss draws and encodes it.
 */
export async function writeFlipbooks(outDir: string): Promise<readonly { name: string; bytes: number }[]> {
  const hash = await generatorKey({ id: "flipbooks", entry: "build/textures/fx.ts", extra: [], reads: assetFileReads });
  await mkdir(CACHE, { recursive: true });
  await mkdir(outDir, { recursive: true });
  const existing = await readdir(CACHE);
  const written: { name: string; bytes: number }[] = [];
  for (const id of FX_IDS) {
    const name = `${id}.webp`, cached = join(CACHE, `${id}-${hash}.webp`);
    if (!(await Bun.file(cached).exists())) {
      await encodePixels(fxPixels(FX_SHEETS[id]()), temporaryOf(cached), FX_WEBP);
      await rename(temporaryOf(cached), cached);
      const stale = new RegExp(`^${id}-[0-9a-f]{64}\\.(?:webp|ktx2)$`);
      await Promise.all(existing.filter(file => stale.test(file) && file !== `${id}-${hash}.webp`).map(file => rm(join(CACHE, file), { force: true })));
    }
    const bytes = new Uint8Array(await Bun.file(cached).arrayBuffer());
    await writeWhole(join(outDir, name), bytes);
    written.push({ name, bytes: bytes.byteLength });
  }
  return written;
}
