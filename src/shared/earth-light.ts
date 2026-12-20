export const EARTH_LEVELS = [
  { name: "global", west: -180, south: -90, east: 180, north: 90, width: 2048, height: 1024, terrainScale: 2, fade: 0 },
  { name: "band", west: -180, south: -6, east: 180, north: 90, width: 7200, height: 1920, terrainScale: 1, fade: 3 },
  { name: "region", west: -30, south: 30, east: 40, north: 66, width: 2800, height: 1440, terrainScale: 1, fade: 1.5 },
  { name: "near", west: -4, south: 42, east: 14, north: 54, width: 2160, height: 1440, terrainScale: 1, fade: 0.75 },
] as const;
export type EarthLevel = (typeof EARTH_LEVELS)[number];
/**
 * Earth's textures in binding order. A level whose fields and terrain share one grid is one two-layer texture (layer 0
 * the fields, 1 the terrain), so each renderer binds one sampler for it: the sky pass sits at WebGPU's limit of sixteen
 * sampled textures. The globe's two grids differ in size, so it is two textures.
 */
export interface EarthTexture { asset: string; level: string; layers: number }
export const EARTH_TEXTURES: readonly EarthTexture[] = EARTH_LEVELS.flatMap<EarthTexture>(({ name, terrainScale }) => terrainScale === 1
  ? [{ asset: `earth-${name}`, level: name, layers: 2 }]
  : [{ asset: `earth-${name}-fields`, level: name, layers: 1 }, { asset: `earth-${name}-terrain`, level: name, layers: 1 }]);
/**
 * The distance in degrees from `local` (a level's own coordinates, 0 to 1 from its north-west corner) to the nearest edge
 * the level has, as shader code for both WGSL and GLSL: a level has no edge across a wrap or at a pole, so a point inside
 * the band reaches the level's full weight (earthWeight fades over `fade` degrees).
 */
export function earthEdge(level: { west: number; south: number; east: number; north: number }): string {
  const f = (n: number) => Number.isInteger(n) ? `${n}.0` : `${n}`;
  const width = f(level.east - level.west), height = f(level.north - level.south);
  const edges = [
    ...earthWraps(level) ? [] : [`local.x * ${width}`, `(1.0 - local.x) * ${width}`],
    ...level.north < 90 ? [`local.y * ${height}`] : [], ...level.south > -90 ? [`(1.0 - local.y) * ${height}`] : [],
  ];
  return edges.reduce((nearest, edge) => `min(${nearest}, ${edge})`);
}
/** The shaders' name for an Earth texture (`earth-global-fields` is `earthGlobalFields`). */
export const earthSampler = (asset: string): string => asset.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
/** Whether the level's texture wraps east–west (it spans every longitude). */
export const earthWraps = (level: { west: number; east: number }): boolean => level.east - level.west >= 360;
/** Every Earth map's asset name (`/assets/<name>.ktx2`): each texture's, then the night's lights. */
export const EARTH_MAPS = [...EARTH_TEXTURES.map(({ asset }) => asset), "earth-night"] as const;

export const EARTH_LIGHT = {
  /** Metres either side of sea level the terrain's height channel spans (a signed square root about 0.5). */
  heightRange: 6000,
  /** How much the measured slopes are steepened, so relief reads from orbit as a painter would draw it. */
  reliefGain: 2,
  /** The procedural ridges' slope at full strength, scaled by how rugged the measured ground is. */
  reliefDetail: 0.2,
  /** Radiance under the common exposure. */
  surfaceKey: 0.5,
  dayPower: 0.9,
  /** Cloud bases and the tallest tops, in Earth radii above the ground. */
  cloudBase: 600 / 6_371_000,
  cloudHeight: 11_000 / 6_371_000,
  /** How much of the ground a cloud's shadow darkens at full cover. */
  cloudShadow: 0.82,
  cloudKey: 0.8,
  /** Metres: the smallest cloud form the day's density holds (earth-data.py's averaging); the clouds' fractal starts here. */
  cloudFeature: 8000,
  /**
   * The cover finer than the maps hold (sky-view.ts cloudDetail): its broadest octave's strength in density (the cuts
   * stand 0.22 apart), each finer octave's share of the last, and the octave's size in pixels over which it fades in,
   * so it never paints grain and stays off the globe seen whole.
   */
  cloudDetail: 0.5,
  cloudDetailFall: 0.65,
  cloudDetailPixels: [2, 4.5],
  /**
   * The day's clouds drift east at this speed along the equator (m/s; slower poleward, as the whole field turns about
   * the axis relative to the turning ground, 7.5° of longitude an hour). A time-lapse, a few times a jet stream: real
   * winds of a few metres a second move under a tenth of a pixel in twenty seconds, where this moves weather one or two
   * pixels at Ellis Yard's helm and five to seven at Faraday's windows, alive to a long look and never a scroll seen
   * within a second. The field the finer geographic levels hold drifts with it: some five hours into a session the
   * clouds over Europe have come from west of the region level, at the globe's coarser detail.
   */
  cloudWind: 230,
  /**
   * The town lights' radiance: the towns' sodium (`cityLevel`), the suburbs' amber and the cores' white as shares of it,
   * and the light dome over each lit region at `cityHalo` of it, read `cityHaloMips` mip levels coarser than the pixel.
   */
  cityLevel: 0.45,
  citySuburb: 0.3,
  cityCore: 2.5,
  cityHalo: 0.07,
  cityHaloMips: 2,
  /** The night side's moonlight: the share of the day's paint (ground) and of the cloud tones it keeps, cool and dim, so the towns carry the night. */
  moonGround: 0.006,
  moonCloud: 0.002,
  glintLevel: 1.4,
  sunChroma: 0.2,
  /**
   * How far Earth's clouds are graded from neutral toward the game's crowns and cool blue-grey shade, 0 to 1, and with
   * it how much the haze over the disc is greyed.
   */
  grade: 0.8,
  airDisc: 0.14 * Math.PI,
  airLimb: 1.6 * Math.PI,
} as const;

/**
 * The clouds' additional eastward turn at shared sky time `ms` (radians, in [0, 2π)): the renderer's drift,
 * computed here in double precision so the shaders only ever see the wrapped angle.
 */
export function cloudDrift(ms: number): number {
  return ((ms / 1000) * EARTH_LIGHT.cloudWind / 6_371_000) % (2 * Math.PI);
}

/** A shared-clock time-lapse: Earth turns east once in ninety minutes beneath a fixed sun and fixed stations. */
export const EARTH_TURN_MS = 90 * 60 * 1000;
export function earthTurn(ms: number): number {
  return ((ms % EARTH_TURN_MS + EARTH_TURN_MS) % EARTH_TURN_MS) / EARTH_TURN_MS * (2 * Math.PI);
}

/** Writes the turned geographic zero meridian without allocating or moving the sun, the pole or the body's sphere. */
export function writeEarthPrime(out: Float32Array, offset: number, north: readonly number[], prime: readonly number[], angle: number): void {
  const c = Math.cos(angle), s = Math.sin(angle);
  const x = prime[0]!, y = prime[1]!, z = prime[2]!, nx = north[0]!, ny = north[1]!, nz = north[2]!;
  const along = (nx * x + ny * y + nz * z) * (1 - c);
  out[offset] = x * c + (ny * z - nz * y) * s + nx * along;
  out[offset + 1] = y * c + (nz * x - nx * z) * s + ny * along;
  out[offset + 2] = z * c + (nx * y - ny * x) * s + nz * along;
}

/** Review-only speed changes preserve the phase; at the shipped speed the absolute server clock is authoritative. */
export class EarthTurnClock {
  private speed = 1;
  private offset = 0;
  angle(ms: number, speed: number): number {
    if (speed !== this.speed) {
      this.offset += ms * (this.speed - speed);
      this.speed = speed;
    }
    return earthTurn(ms * speed + this.offset);
  }
}
