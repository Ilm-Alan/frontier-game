// Venus as the eye sees it: an opaque sulphuric-acid cloud deck. Its structure follows the patterns Venus shows in
// ultraviolet (a dark equatorial Y opening into westward-pointing chevrons, mid-latitude spiral streaks, a bright polar
// collar about a calmer vortex); clouds change daily, so the pattern is authored, not a measured day. The surface shows
// only as the night side's thermal glow (Parker Solar Probe WISPR): cooler highlands dimmer than the hot lowlands.
// Packed sRGB R = upper-cloud brightness, G = lower-cloud opacity (night silhouettes), B = surface glow; A unused.
import { join, resolve } from "node:path";
import type { Pixels } from "../core/webp";
import { fbm3 } from "./noise";

export const VENUS_SOURCES = ["assets/data/venus-magellan-topography-8192.i16"] as const;
const ROOT = resolve(import.meta.dir, "../..");
const SOURCE_W = 8192, SOURCE_H = 4096;
/** GTDR's lowest point (metres above the 6,051 km reference sphere): the glow's brightest. */
const LOWEST = -2951;
/**
 * The glow's fall per metre of height. Surface temperature drops about 8 K/km from 740 K; near 1 µm the emitted light
 * then halves about every 3.5 km, so Maxwell Montes glows about a twentieth as bright as the lowest plains.
 */
const GLOW_FALL = Math.LN2 / 3500;
let sourcePromise: Promise<DataView> | undefined;

async function readElevation(): Promise<DataView> {
  const elevation = await Bun.file(join(ROOT, VENUS_SOURCES[0])).arrayBuffer();
  if (elevation.byteLength !== SOURCE_W * SOURCE_H * 2)
    throw new Error("Venus requires 8192x4096 i16 Magellan topography; see its source sidecar");
  return new DataView(elevation);
}

/** Cell-centred east-positive geographic grid: periodic longitude, nearest polar row in latitude. */
function sampler(at: (index: number) => number) {
  return (u: number, v: number): number => {
    const x = u * SOURCE_W - 0.5, y = Math.max(0, Math.min(SOURCE_H - 1, v * SOURCE_H - 0.5));
    const base = Math.floor(x), x0 = ((base % SOURCE_W) + SOURCE_W) % SOURCE_W, x1 = (x0 + 1) % SOURCE_W;
    const y0 = Math.floor(y), y1 = Math.min(y0 + 1, SOURCE_H - 1), fx = x - base, fy = y - y0;
    const a = at(y0 * SOURCE_W + x0), b = at(y0 * SOURCE_W + x1);
    const c = at(y1 * SOURCE_W + x0), d = at(y1 * SOURCE_W + x1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
}

const srgb = (v: number) => {
  const c = Math.max(0, Math.min(1, v));
  return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255);
};
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Fractal value noise over longitude and latitude (radians), seamless around the planet and stretched into streaks:
 * `around` lattice cells per lap along them, `across` per radian of latitude, tilted so a lap climbs `climb` cells
 * (a spiral toward the pole). Each octave doubles all three, keeping every lap a whole lattice period. About −1 to 1.
 */
function spiralStreaks(seed: number, around: number, across: number, climb: number, octaves: number, gain: number) {
  const hash = (x: number, y: number, octave: number) => {
    // The lap's lattice step (around, climb) is one period: fold every corner back into the first lap.
    const lap = Math.floor(x / (around << octave));
    let h = (Math.imul(x - lap * (around << octave), 374761393) + Math.imul(y - lap * (climb << octave), 668265263) + seed + octave * 7919) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
  };
  const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  return (lon: number, lat: number) => {
    let sum = 0, amplitude = 1, total = 0;
    for (let octave = 0; octave < octaves; octave++) {
      const turn = lon / (2 * Math.PI);
      const x = turn * (around << octave), y = lat * across * 2 ** octave + turn * (climb << octave);
      const xi = Math.floor(x), yi = Math.floor(y), u = ease(x - xi), v = ease(y - yi);
      const bottom = hash(xi, yi, octave) + (hash(xi + 1, yi, octave) - hash(xi, yi, octave)) * u;
      const top = hash(xi, yi + 1, octave) + (hash(xi + 1, yi + 1, octave) - hash(xi, yi + 1, octave)) * u;
      sum += (bottom + (top - bottom) * v) * amplitude;
      total += amplitude;
      amplitude *= gain;
    }
    return sum / total * 1.6;
  };
}

export async function paintVenus(width: number, height: number): Promise<Pixels> {
  const source = await (sourcePromise ??= readElevation());
  const elevation = sampler(i => source.getInt16(i * 2, true));
  const warp = fbm3("venus-warp", 1.3, 3);
  // Each hemisphere's streaks spiral poleward; the two meet across the mottled tropics.
  const north = spiralStreaks(11, 7, 8, 10, 6, 0.56), south = spiralStreaks(23, 7, 8, 10, 6, 0.56);
  const polar = fbm3("venus-polar", 2.2, 5, 0.5);
  const cells = fbm3("venus-cells", 9, 4, 0.5);
  const lowerNorth = spiralStreaks(37, 4, 4, 5, 5, 0.55), lowerSouth = spiralStreaks(41, 4, 4, 5, 5, 0.55);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height, lat = Math.PI * (0.5 - v), a = Math.abs(lat), cosLat = Math.cos(lat);
    // The chevrons: features trail east with latitude, so each band's crest points west, the way the clouds run.
    const trail = Math.sqrt(lat * lat + 0.012);
    const toPole = smoothstep(1.2, 1.42, a), northern = smoothstep(-0.22, 0.22, lat);
    const band = 0.34 + 0.36 * smoothstep(0.42, 0.98, a);
    const collar = 0.17 * Math.exp(-(((a - 1.16) / 0.085) ** 2));
    const vortex = -0.12 * smoothstep(1.27, 1.5, a);
    const tropics = 1 - smoothstep(0.3, 0.72, a);
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width, lon = 2 * Math.PI * u;
      const p = [cosLat * Math.cos(lon), cosLat * Math.sin(lon), Math.sin(lat)] as const;
      const bend = warp(p), wlon = lon + 0.45 * bend, wlat = a + 0.06 * warp([p[2], p[0], p[1]]);
      const spiral = (northern > 0 ? north(wlon, wlat) * northern : 0) + (northern < 1 ? south(wlon, wlat) * (1 - northern) : 0);
      // Cut into banks with definite edges, not smears: broad tones, crisp edges, as Earth's clouds.
      const streak = Math.tanh(2.4 * spiral) * (1 - toPole) + toPole * Math.tanh(1.8 * polar(p));
      // The dark Y: one planetary wave along the equator, its arms swept back by the trail.
      const psi = lon - 0.95 * trail + 0.45 * bend;
      const wave = 0.5 + 0.5 * Math.cos(psi + 0.6);
      const dark = -0.32 * wave * wave * Math.exp(-((lat / 0.7) ** 2)) - 0.07 * (0.5 + 0.5 * Math.cos(2 * psi - 1.1)) * tropics;
      // Convective cells under the subsolar tropics: bright rims about darker cores.
      const cell = 0.5 - Math.abs(cells(p));
      const soft = band + collar + vortex + dark + streak * (0.17 + 0.07 * smoothstep(0.5, 1.05, a)) + cell * 0.12 * tropics;
      const upper = soft * 0.5 + smoothstep(0.22, 0.78, soft) * 0.5;
      // Below the haze the thicker middle and lower deck: broader banks, densest at mid-latitudes.
      const banks = (northern > 0 ? lowerNorth(wlon, wlat) * northern : 0) + (northern < 1 ? lowerSouth(wlon, wlat) * (1 - northern) : 0);
      const deck = 0.5 + 0.38 * ((1 - toPole) * banks + toPole * polar([p[1], p[2], p[0]])) + 0.15 * smoothstep(0.45, 1.0, a);
      const glow = Math.exp(-(elevation(u, v) - LOWEST) * GLOW_FALL);
      const q = (y * width + x) * 4;
      data[q] = srgb(upper);
      data[q + 1] = srgb(deck);
      data[q + 2] = srgb(glow);
      data[q + 3] = 255;
    }
  }
  return { data, width, height, channels: 4 };
}
