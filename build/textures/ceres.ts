// Ceres from Dawn's measurements, not invented terrain. The framing camera's stereo terrain model gives the relief and
// its photometrically corrected reflectance the ground's tone: charcoal rock a little lighter or darker by region, and
// the pale salt deposits (Occator's faculae the brightest). Sources are light-free grids; their adjacent JSON files
// retain provenance and encoding.
// The packed map is sRGB-encoded RG = tangent normal east/north, B = painted tone (0..0.8 rock, 1 salt), A = height,
// as Mars's. Normals are derived before the height is quantised.
import { join, resolve } from "node:path";
import type { Pixels } from "../core/webp";
import { BODY_RELIEF } from "../../src/shared/look";

export const CERES_SOURCES = ["assets/data/ceres-dawn-hamo-dtm-12ppd.i16", "assets/data/ceres-dawn-fc-reflectance-5ppd.i16"] as const;
const ROOT = resolve(import.meta.dir, "../..");
const ELEVATION_W = 4320, ELEVATION_H = 2160, REFLECTANCE_W = 1800, REFLECTANCE_H = 900;
const DEG = Math.PI / 180;
/** The terrain model's datum (m): its heights stand above this sphere. */
const DATUM = 470_000;
/** The ellipsoid the terrain model's own heights fit best (m): Ceres spins flat, and the game draws it a sphere. */
const EQUATORIAL = 482_100, POLAR = 445_900;
/** Ceres's relief is drawn at its true share of its radius: 17 km of it on a 470 km world needs no exaggeration. */
const METRES_TO_RADII = 1 / DATUM;
/** The reflectance (1 the global mean) the rock's tone runs between, and where the salt begins and is whole. */
const ROCK = [0.86, 1.14] as const, SALT = [1.25, 2] as const;
/**
 * Below this the correction failed (ground in a crater wall's shadow near the poles): no measurement, as the source's
 * own gaps, and neither are the cells within GAP_MARGIN of one, where it was failing. The darkest real ground stays
 * above it.
 */
const MEASURED = 0.8, GAP_MARGIN = 2;
/** Unmeasured ground takes its measured neighbours' tone, fading to the mean over this many source cells. */
const FILL_REACH = 8;
/**
 * Latitudes (degrees) the reflectance is trusted to and by which it is the mean alone: toward the poles the sun grazes
 * the ground, and what is left of the measurement is the relief's own shading, which the engine lights itself.
 */
const TRUSTED = [55, 72] as const;

interface Sources { elevation: DataView; reflectance: Float32Array }
let sourcePromise: Promise<Sources> | undefined;

async function readSources(): Promise<Sources> {
  const [elevation, reflectance] = await Promise.all(CERES_SOURCES.map(file => Bun.file(join(ROOT, file)).arrayBuffer()));
  if (elevation!.byteLength !== ELEVATION_W * ELEVATION_H * 2 || reflectance!.byteLength !== REFLECTANCE_W * REFLECTANCE_H * 2)
    throw new Error("Ceres requires 4320x2160 i16 Dawn topography and 1800x900 i16 Dawn reflectance; see their source sidecars");
  const stored = new DataView(reflectance!);
  return { elevation: new DataView(elevation!), reflectance: filled(Float32Array.from({ length: REFLECTANCE_W * REFLECTANCE_H }, (_, i) => stored.getInt16(i * 2, true) / 5000)) };
}

/**
 * The reflectance with its unmeasured cells filled outward from the measured ones, ring by ring: each takes the mean
 * of the neighbours filled before it, drawn toward the global mean (1) the further it lies from a measurement.
 */
function filled(reflectance: Float32Array): Float32Array {
  const w = REFLECTANCE_W, h = REFLECTANCE_H;
  // Each cell's ring out from the measured ground (0): -1 unmeasured, -2 queued for the next ring.
  const ring = new Int32Array(w * h);
  let edge: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (reflectance[i]! >= MEASURED) continue;
    const x = i % w, y = (i - x) / w;
    for (let ny = Math.max(0, y - GAP_MARGIN); ny <= Math.min(h - 1, y + GAP_MARGIN); ny++)
      for (let dx = -GAP_MARGIN; dx <= GAP_MARGIN; dx++) ring[ny * w + (x + dx + w) % w] = -1;
  }
  const neighbours = (i: number, visit: (j: number) => void): void => {
    const x = i % w, y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const ny = y + dy;
      if ((dx || dy) && ny >= 0 && ny < h) visit(ny * w + (x + dx + w) % w);
    }
  };
  for (let i = 0; i < w * h; i++) if (ring[i] === 0) neighbours(i, j => { if (ring[j] === -1) { ring[j] = -2; edge.push(j); } });
  const fade = Math.exp(-1 / FILL_REACH);
  for (let step = 1; edge.length; step++) {
    const next: number[] = [];
    const values = edge.map(i => {
      let sum = 0, count = 0;
      neighbours(i, j => { if (ring[j]! >= 0) { sum += reflectance[j]!; count++; } });
      return 1 + (sum / count - 1) * fade;
    });
    edge.forEach((i, k) => { reflectance[i] = values[k]!; ring[i] = step; });
    for (const i of edge) neighbours(i, j => { if (ring[j] === -1) { ring[j] = -2; next.push(j); } });
    edge = next;
  }
  return reflectance;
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
const ramp = ([from, to]: readonly [number, number], x: number) => Math.min(1, Math.max(0, (x - from) / (to - from)));

/** Paint the measured ground in the shared greys; the engine, not a source image, supplies all light. */
export async function paintCeres(width: number, height: number): Promise<Pixels> {
  const sources = await (sourcePromise ??= readSources());
  const elevation = sampler(ELEVATION_W, ELEVATION_H, i => sources.elevation.getInt16(i * 2, true));
  const reflectance = sampler(REFLECTANCE_W, REFLECTANCE_H, i => sources.reflectance[i]!);
  const heights = new Float32Array(width * height), data = new Uint8Array(width * height * 4);
  // The map's middle column is longitude 0; the sources' first is.
  const sourceU = (x: number) => ((x + 0.5) / width + 0.5) % 1;
  for (let y = 0; y < height; y++) {
    const phi = (90 - (y + 0.5) * 180 / height) * DEG;
    const ellipsoid = EQUATORIAL * POLAR / Math.hypot(POLAR * Math.cos(phi), EQUATORIAL * Math.sin(phi));
    for (let x = 0; x < width; x++)
      heights[y * width + x] = (elevation(sourceU(x), (y + 0.5) / height) + DATUM - ellipsoid) * METRES_TO_RADII;
  }

  const du = 2 * Math.PI / width, dv = Math.PI / height;
  for (let y = 0; y < height; y++) {
    const latitude = 90 - (y + 0.5) * 180 / height, cosLat = Math.cos(latitude * DEG);
    const trust = 1 - ramp(TRUSTED, Math.abs(latitude));
    const northRow = Math.max(0, y - 1) * width, southRow = Math.min(height - 1, y + 1) * width;
    for (let x = 0; x < width; x++) {
      const i = y * width + x, q = i * 4;
      const east = (heights[y * width + (x + 1) % width]! - heights[y * width + (x + width - 1) % width]!) / (2 * du * Math.max(cosLat, 0.025));
      const north = (heights[northRow + x]! - heights[southRow + x]!) / (2 * dv);
      const length = Math.sqrt(1 + east * east + north * north);
      const measured = 1 + (reflectance(sourceU(x), (y + 0.5) / height) - 1) * trust;
      const rock = ramp(ROCK, measured) * 0.8, salt = ramp(SALT, measured);
      data[q] = srgb(0.5 - east / length * 0.5);
      data[q + 1] = srgb(0.5 - north / length * 0.5);
      data[q + 2] = srgb(rock + (1 - rock) * salt * salt * (3 - 2 * salt));
      data[q + 3] = Math.round(Math.min(1, Math.max(0, heights[i]! / BODY_RELIEF.CERES + 0.5)) * 255);
    }
  }
  return { data, width, height, channels: 4 };
}
