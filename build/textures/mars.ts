// Mars from MGS measurements, not invented terrain. MOLA gives the relief and TES gives the albedo regions.
// Sources are compact, public-domain, light-free grids; their adjacent JSON files retain provenance and encoding.
// The packed map is sRGB-encoded RG = tangent normal east/north, B = painted tone (0..0.8 land, 1 ice), A = height.
// Normals are derived before the height is quantised, so small real craters survive without alpha-step stipple.
import { join, resolve } from "node:path";
import type { Pixels } from "../core/webp";
import { BODY_RELIEF } from "../../src/shared/look";

export const MARS_SOURCES = ["assets/data/mars-mola-16ppd.i16", "assets/data/mars-tes-albedo-8ppd.u8"] as const;
const ROOT = resolve(import.meta.dir, "../..");
const ELEVATION_W = 5760, ELEVATION_H = 2880, ALBEDO_W = 2880, ALBEDO_H = 1440;
const DEG = Math.PI / 180;

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** Vertical exaggeration on the compressed world: all topography stays in its measured position and proportion. */
const METRES_TO_RADII = 2.5 / 3_396_000;
interface Sources { elevation: DataView; albedo: Uint8Array }
let sourcePromise: Promise<Sources> | undefined;

async function readSources(): Promise<Sources> {
  const [elevation, albedo] = await Promise.all(MARS_SOURCES.map(file => Bun.file(join(ROOT, file)).arrayBuffer()));
  if (elevation!.byteLength !== ELEVATION_W * ELEVATION_H * 2 || albedo!.byteLength !== ALBEDO_W * ALBEDO_H)
    throw new Error("Mars requires 5760x2880 i16 MOLA elevation and 2880x1440 u8 TES albedo; see their source sidecars");
  return { elevation: new DataView(elevation!), albedo: new Uint8Array(albedo!) };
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

/** Paint the measured regions in the shared rust palette; the engine, not the source image, supplies all light. */
export async function paintMars(width: number, height: number): Promise<Pixels> {
  const sources = await (sourcePromise ??= readSources());
  const elevation = sampler(ELEVATION_W, ELEVATION_H, i => sources.elevation.getInt16(i * 2, true));
  const albedo = sampler(ALBEDO_W, ALBEDO_H, i => sources.albedo[i]! / 255);
  const heights = new Float32Array(width * height), data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++)
    heights[y * width + x] = elevation((x + 0.5) / width, (y + 0.5) / height) * METRES_TO_RADII;

  const southLat = -87 * DEG, southLon = -40 * DEG;
  const du = 2 * Math.PI / width, dv = Math.PI / height;
  for (let y = 0; y < height; y++) {
    const latitude = 90 - (y + 0.5) * 180 / height, phi = latitude * DEG;
    const cosLat = Math.cos(phi), sinLat = Math.sin(phi);
    const northRow = Math.max(0, y - 1) * width, southRow = Math.min(height - 1, y + 1) * width;
    for (let x = 0; x < width; x++) {
      const i = y * width + x, q = i * 4;
      const east = (heights[y * width + (x + 1) % width]! - heights[y * width + (x + width - 1) % width]!) / (2 * du * Math.max(cosLat, 0.025));
      const north = (heights[northRow + x]! - heights[southRow + x]!) / (2 * dv);
      const length = Math.sqrt(1 + east * east + north * north);
      const measured = albedo((x + 0.5) / width, (y + 0.5) / height);
      // Preserve the survey's subtle dust boundaries instead of collapsing most of a hemisphere into one flat step.
      let tone = smoothstep(0.06, 0.94, measured) * 0.8;
      // Sol's -24° sun leaves the broad winter north cap in dusk and lights the smaller residual south cap.
      const longitude = ((x + 0.5) * 360 / width - 180) * DEG;
      const southDot = sinLat * Math.sin(southLat) + cosLat * Math.cos(southLat) * Math.cos(longitude - southLon);
      const northIce = smoothstep(67, 70, latitude);
      const southIce = smoothstep(Math.cos(14 * DEG), Math.cos(10 * DEG), southDot);
      const frost = smoothstep(Math.cos(21 * DEG), Math.cos(14 * DEG), southDot) * (1 - southIce);
      tone += (1 - tone) * Math.max(northIce, southIce, frost * 0.65);
      data[q] = srgb(0.5 - east / length * 0.5);
      data[q + 1] = srgb(0.5 - north / length * 0.5);
      data[q + 2] = srgb(tone);
      data[q + 3] = Math.round((heights[i]! / BODY_RELIEF.MARS + 0.5) * 255);
    }
  }
  return { data, width, height, channels: 4 };
}
