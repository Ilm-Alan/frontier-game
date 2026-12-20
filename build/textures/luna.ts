import { join, resolve } from "node:path";
import type { Pixels } from "../core/webp";
import { BODY_RELIEF, LUNA_SEA_TONES, LUNA_TONE_CUTS } from "../../src/shared/look";

export const LUNA_SOURCES = ["assets/data/luna-lola-16ppd.i16", "assets/data/luna-wac-reflectance-16ppd.i16"] as const;
const ROOT = resolve(import.meta.dir, "../..");
const SOURCE_W = 5760, SOURCE_H = 2880;
const DEG = Math.PI / 180;
/**
 * The relief stands this many times its measured height, as Bonestell drew the Moon: crater walls and the basins'
 * mountain rings read under a high sun, and the terminator's shadows run long. Positions and proportions stay measured.
 */
const RELIEF_GAIN = 3;
const METRES_TO_RADII = RELIEF_GAIN / 1_737_400;
/** A stored reflectance sample over this is the reflectance. */
const REFLECTANCE_SCALE = 50000;
/**
 * The tracts' smoothing: each texel takes its neighbours within SMOOTH_REACH texels, the nearer and the closer in
 * brightness (SMOOTH_TONE, in natural-log reflectance) the more, SMOOTH_PASSES times over. Grain and specks melt into
 * their tract, and a shore or a ray's edge, a larger step than SMOOTH_TONE, stays where it is.
 */
const SMOOTH_REACH = 1, SMOOTH_TONE = 0.07, SMOOTH_PASSES = 2;
/**
 * The young craters' lift: how far a texel stands brighter than the ground LIFT_REACH degrees about it (natural-log
 * reflectance), times LIFT_GAIN, is added to it. Tycho's and Copernicus's rays and every fresh splash burn out of
 * their surroundings; nothing is darkened.
 */
const LIFT_REACH = 2.2, LIFT_GAIN = 0.9;
/**
 * Latitudes (degrees) the brightness is trusted to and by which the ground is the highlands' mean tone alone: about
 * the poles the laser's converging tracks and the frost in the craters the sun never reaches draw shapes across its
 * albedo that no eye sees, and the relief, measured well there, carries the look.
 */
const TRUSTED = [78, 86] as const;

interface Sources { elevation: DataView; reflectance: DataView }
let sourcePromise: Promise<Sources> | undefined;

async function readSources(): Promise<Sources> {
  const [elevation, reflectance] = await Promise.all(LUNA_SOURCES.map(file => Bun.file(join(ROOT, file)).arrayBuffer()));
  if (elevation!.byteLength !== SOURCE_W * SOURCE_H * 2 || reflectance!.byteLength !== SOURCE_W * SOURCE_H * 2)
    throw new Error("Luna requires 5760x2880 i16 LOLA shape and 5760x2880 i16 reflectance; see their source sidecars");
  return { elevation: new DataView(elevation!), reflectance: new DataView(reflectance!) };
}

/** Cell-centred cylindrical data: repeat longitude, clamp latitude at the nearest measured polar row. */
function sampler(width: number, height: number, at: (index: number) => number) {
  return (u: number, v: number): number => {
    const x = u * width - 0.5, y = Math.max(0, Math.min(height - 1, v * height - 0.5));
    const base = Math.floor(x), x0 = ((base % width) + width) % width, x1 = (x0 + 1) % width;
    const y0 = Math.floor(y), y1 = Math.min(y0 + 1, height - 1), fx = x - base, fy = y - y0;
    const a = at(y0 * width + x0), b = at(y0 * width + x1);
    const c = at(y1 * width + x0), d = at(y1 * width + x1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
}

const srgb = (v: number) => Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255);

/** `field` with its grain smoothed and its edges kept (SMOOTH_REACH, SMOOTH_TONE, SMOOTH_PASSES), wrapping east–west. */
function smoothTracts(field: Float32Array, width: number, height: number): Float32Array {
  const reach = SMOOTH_REACH, taps: { dx: number; dy: number; weight: number }[] = [];
  for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++)
    taps.push({ dx, dy, weight: Math.exp(-(dx * dx + dy * dy) / (2 * (reach / 1.5) ** 2)) });
  const closeness = -1 / (2 * SMOOTH_TONE * SMOOTH_TONE);
  let from = field;
  for (let pass = 0; pass < SMOOTH_PASSES; pass++) {
    const to = new Float32Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const here = from[y * width + x]!;
      let sum = 0, total = 0;
      for (const { dx, dy, weight } of taps) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        const value = from[ny * width + (x + dx + width) % width]!, apart = value - here;
        const w = weight * Math.exp(apart * apart * closeness);
        sum += value * w;
        total += w;
      }
      to[y * width + x] = sum / total;
    }
    from = to;
  }
  return from;
}

/**
 * `field` averaged over about `degrees` of ground either way: three box passes each way, the east–west one widening
 * with latitude as the texels narrow, wrapping east–west.
 */
function broad(field: Float32Array, width: number, height: number, degrees: number): Float32Array {
  const radius = degrees / 360 * width / 2;
  let from = field;
  const sums = new Float64Array(2 * width + 1);
  for (let pass = 0; pass < 3; pass++) {
    const across = new Float32Array(width * height), to = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
      const cosLat = Math.cos((90 - (y + 0.5) * 180 / height) * DEG);
      const r = Math.min(Math.floor(width / 2) - 1, Math.max(1, Math.round(radius / Math.max(cosLat, 0.02))));
      // Prefix sums over the row laid end to end twice, so a wrapped window is one difference.
      for (let x = 0; x < 2 * width; x++) sums[x + 1] = sums[x]! + from[y * width + x % width]!;
      for (let x = 0; x < width; x++) {
        const lo = x - r + width, hi = x + r + 1 + width;
        across[y * width + x] = (sums[hi > 2 * width ? hi - width : hi]! - sums[hi > 2 * width ? lo - width : lo]!) / (2 * r + 1);
      }
    }
    const r = Math.max(1, Math.round(radius));
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let y = -r; y <= r; y++) sum += across[Math.min(height - 1, Math.max(0, y)) * width + x]!;
      for (let y = 0; y < height; y++) {
        to[y * width + x] = sum / (2 * r + 1);
        sum += across[Math.min(height - 1, y + r + 1) * width + x]! - across[Math.max(0, y - r) * width + x]!;
      }
    }
    from = to;
  }
  return from;
}

/**
 * The tone (0 to 1) of a natural-log reflectance: the paint's cuts (look.ts LUNA_TONE_CUTS) each fall at their own
 * step's edge, evenly spaced, with the brightness between two cuts spread evenly between them in log reflectance.
 */
function toneOf(logReflectance: number): number {
  const cuts = LUNA_TONE_CUTS, last = cuts.length - 1;
  // Cut k sits at (k + ½) of the tones' cuts.length spans; the ends run on at their neighbour's rate.
  let k = 0;
  while (k < last - 1 && logReflectance > Math.log(cuts[k + 1]!)) k++;
  const a = Math.log(cuts[k]!), b = Math.log(cuts[k + 1]!);
  return Math.min(1, Math.max(0, (k + 0.5 + (logReflectance - a) / (b - a)) / cuts.length));
}

/** Paint the measured ground's tone for the shared greys; the engine, not a source image, supplies all light. */
export async function paintLuna(width: number, height: number): Promise<Pixels> {
  const sources = await (sourcePromise ??= readSources());
  const elevation = sampler(SOURCE_W, SOURCE_H, i => sources.elevation.getInt16(i * 2, true) * 0.5);
  const reflectance = sampler(SOURCE_W, SOURCE_H, i => sources.reflectance.getInt16(i * 2, true) / REFLECTANCE_SCALE);
  const heights = new Float32Array(width * height), measured = new Float32Array(width * height), data = new Uint8Array(width * height * 4);
  // The map's middle column is longitude 0; the sources' first is.
  const sourceU = (x: number) => ((x + 0.5) / width + 0.5) % 1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    heights[y * width + x] = elevation(sourceU(x), (y + 0.5) / height) * METRES_TO_RADII;
    measured[y * width + x] = Math.log(reflectance(sourceU(x), (y + 0.5) / height));
  }
  const tracts = smoothTracts(measured, width, height);
  // The ground about a texel is its own kind's: a sea's among the seas, a highland's among the highlands, so a shore
  // lifts neither side of itself.
  const shore = Math.log(LUNA_TONE_CUTS[LUNA_SEA_TONES - 1]!);
  const land = tracts.map(v => Math.min(1, Math.max(0, (v - shore) / 0.1 + 0.5)));
  const landShare = broad(land, width, height, LIFT_REACH), landSum = broad(tracts.map((v, i) => v * land[i]!), width, height, LIFT_REACH);
  const all = broad(tracts, width, height, LIFT_REACH);
  const ground = tracts.map((_, i) => {
    const high = landSum[i]! / Math.max(landShare[i]!, 1e-4), low = (all[i]! - landSum[i]!) / Math.max(1 - landShare[i]!, 1e-4);
    return land[i]! * (landShare[i]! > 0.02 ? high : all[i]!) + (1 - land[i]!) * (landShare[i]! < 0.98 ? low : all[i]!);
  });
  // The highlands' mean tone, each texel by its ground area, over the latitudes the camera measured.
  let highlandSum = 0, highlandArea = 0;
  for (let y = Math.round(height / 6); y < Math.round(height * 5 / 6); y++) {
    const area = Math.cos((90 - (y + 0.5) * 180 / height) * DEG);
    for (let x = 0; x < width; x++) {
      highlandSum += tracts[y * width + x]! * land[y * width + x]! * area;
      highlandArea += land[y * width + x]! * area;
    }
  }
  const highlands = highlandSum / highlandArea;

  const du = 2 * Math.PI / width, dv = Math.PI / height;
  for (let y = 0; y < height; y++) {
    const latitude = 90 - (y + 0.5) * 180 / height, cosLat = Math.cos(latitude * DEG);
    const trust = 1 - Math.min(1, Math.max(0, (Math.abs(latitude) - TRUSTED[0]) / (TRUSTED[1] - TRUSTED[0])));
    const northRow = Math.max(0, y - 1) * width, southRow = Math.min(height - 1, y + 1) * width;
    for (let x = 0; x < width; x++) {
      const i = y * width + x, q = i * 4;
      const east = (heights[y * width + (x + 1) % width]! - heights[y * width + (x + width - 1) % width]!) / (2 * du * Math.max(cosLat, 0.025));
      const north = (heights[northRow + x]! - heights[southRow + x]!) / (2 * dv);
      const length = Math.sqrt(1 + east * east + north * north);
      data[q] = srgb(0.5 - east / length * 0.5);
      data[q + 1] = srgb(0.5 - north / length * 0.5);
      const lifted = tracts[i]! + Math.max(0, tracts[i]! - ground[i]!) * LIFT_GAIN;
      data[q + 2] = srgb(toneOf(highlands + (lifted - highlands) * trust));
      data[q + 3] = Math.round(Math.min(1, Math.max(0, heights[i]! / BODY_RELIEF.LUNA + 0.5)) * 255);
    }
  }
  return { data, width, height, channels: 4 };
}
