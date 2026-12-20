// A room's map (bake-format.ts `roomMaps`): what a polished surface in the room mirrors of it. The baker's `roomMap`
// kernel gives the light the room shows along each direction from a point inside it (an octahedral map); here it
// becomes, level by level, the light about each direction through a GGX lobe of roughness k / (levels − 1), and the
// cosine-weighted mean about that direction. That mean is what a surface already holds about its mirror direction (its
// baked bounce, or the probes'), right in strength wherever it stands, under any mood and behind any wall; the light
// over it (bake-format.ts `roomMapDetail`) says how the room's light is laid out within it: 1 at the last level, the
// windows, lamps and lit walls as shapes at the first.
import { ROOM_MAP, ROOM_MAP_WORDS } from "../../src/engine/bake-format";

/** GGX samples a prefiltered texel. */
const SAMPLES = 48;
/** The side of the map the cosine-weighted mean is taken over. */
const BROAD = 16;

/** Octahedral coordinates (−1…1) of unit direction (x, y, z), into `out`. */
function octEncode(x: number, y: number, z: number, out: Float64Array): void {
  const sum = Math.abs(x) + Math.abs(y) + Math.abs(z);
  let u = x / sum, v = y / sum;
  if (z < 0) {
    const fu = (1 - Math.abs(v)) * (u >= 0 ? 1 : -1), fv = (1 - Math.abs(u)) * (v >= 0 ? 1 : -1);
    u = fu; v = fv;
  }
  out[0] = u; out[1] = v;
}

/** The unit direction at octahedral coordinates (u, v), into `out`. */
function octDecode(u: number, v: number, out: Float64Array): void {
  const z = 1 - Math.abs(u) - Math.abs(v), t = Math.max(-z, 0);
  const x = u + (u >= 0 ? -t : t), y = v + (v >= 0 ? -t : t), length = Math.hypot(x, y, z);
  out[0] = x / length; out[1] = y / length; out[2] = z / length;
}

/** A level's texel directions (3 floats each). */
function directions(n: number): Float64Array {
  const out = new Float64Array(n * n * 3), d = new Float64Array(3);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    octDecode(((x + 0.5) / n) * 2 - 1, ((y + 0.5) / n) * 2 - 1, d);
    out.set(d, (y * n + x) * 3);
  }
  return out;
}

/**
 * The map's light and mean (each rgb floats, level after level, each level half the last's side) from the light seen
 * along its texels' directions (`seen`: ROOM_MAP.size² rgb). The last level's light is the mean.
 */
export function roomMapLight(seen: Float32Array): { light: Float32Array; mean: Float32Array } {
  const { size, levels } = ROOM_MAP;
  // The plain levels: each the mean of the four texels above it (an octahedral map's texels are near equal).
  const plain: Float32Array[] = [seen];
  for (let n = size >> 1; n >= 1; n >>= 1) {
    const above = plain.at(-1)!, level = new Float32Array(n * n * 3), w = n * 2;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let c = 0; c < 3; c++) {
      const a = (y * 2 * w + x * 2) * 3 + c;
      level[(y * n + x) * 3 + c] = (above[a]! + above[a + 3]! + above[a + w * 3]! + above[a + w * 3 + 3]!) / 4;
    }
    plain.push(level);
  }
  const uv = new Float64Array(2), rgb = new Float64Array(3);
  // `plain` at level `m` (whole), bilinear at octahedral (u, v), added into `rgb` × `weight`.
  const tap = (m: number, u: number, v: number, weight: number) => {
    const n = size >> m, level = plain[m]!;
    const fx = Math.min(Math.max((u * 0.5 + 0.5) * n - 0.5, 0), n - 1), fy = Math.min(Math.max((v * 0.5 + 0.5) * n - 0.5, 0), n - 1);
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(x0 + 1, n - 1), y1 = Math.min(y0 + 1, n - 1), tx = fx - x0, ty = fy - y0;
    for (let c = 0; c < 3; c++) {
      const top = level[(y0 * n + x0) * 3 + c]! * (1 - tx) + level[(y0 * n + x1) * 3 + c]! * tx;
      const bottom = level[(y1 * n + x0) * 3 + c]! * (1 - tx) + level[(y1 * n + x1) * 3 + c]! * tx;
      rgb[c] = rgb[c]! + (top * (1 - ty) + bottom * ty) * weight;
    }
  };
  // The cosine-weighted mean about a direction, from the BROAD² level.
  const broadDirections = directions(BROAD), broadTexels = plain[Math.log2(size / BROAD)]!, about = new Float64Array(3);
  const broad = (nx: number, ny: number, nz: number) => {
    let weights = 0;
    about.fill(0);
    for (let i = 0; i < BROAD * BROAD; i++) {
      const w = nx * broadDirections[i * 3]! + ny * broadDirections[i * 3 + 1]! + nz * broadDirections[i * 3 + 2]!;
      if (w <= 0) continue;
      weights += w;
      for (let c = 0; c < 3; c++) about[c] = about[c]! + broadTexels[i * 3 + c]! * w;
    }
    for (let c = 0; c < 3; c++) about[c] = about[c]! / weights;
  };
  const light = new Float32Array(ROOM_MAP_WORDS * 3), mean = new Float32Array(ROOM_MAP_WORDS * 3);
  const texelAngle = (4 * Math.PI) / (size * size), d = new Float64Array(3);
  let at = 0;
  for (let k = 0; k < levels; k++) {
    const n = size >> k, roughness = k / (levels - 1), a2 = roughness ** 4;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++, at++) {
      octDecode(((x + 0.5) / n) * 2 - 1, ((y + 0.5) / n) * 2 - 1, d);
      const nx = d[0]!, ny = d[1]!, nz = d[2]!;
      broad(nx, ny, nz);
      mean.set(about, at * 3);
      // The last level is the mean itself: no detail.
      if (k === levels - 1) { light.set(about, at * 3); continue; }
      if (k === 0) {
        for (let c = 0; c < 3; c++) light[at * 3 + c] = seen[at * 3 + c]!;
        continue;
      }
      // A frame about N: T across it, B = N × T.
      const ux = Math.abs(nz) > 0.999 ? 1 : 0, uz = Math.abs(nz) > 0.999 ? 0 : 1;
      let tx = -uz * ny, ty = uz * nx - ux * nz, tz = ux * ny;
      const tl = Math.hypot(tx, ty, tz);
      tx /= tl; ty /= tl; tz /= tl;
      const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
      let weights = 0;
      rgb.fill(0);
      for (let i = 0; i < SAMPLES; i++) {
        // A Hammersley point, as a GGX half vector about N = V: its light's direction, and the level whose texel covers
        // the sample's solid angle (filtered importance sampling, as the sky's map: sky-map.ts).
        let bits = i;
        bits = ((bits << 16) | (bits >>> 16)) >>> 0;
        bits = (((bits & 0x55555555) << 1) | ((bits & 0xaaaaaaaa) >>> 1)) >>> 0;
        bits = (((bits & 0x33333333) << 2) | ((bits & 0xcccccccc) >>> 2)) >>> 0;
        bits = (((bits & 0x0f0f0f0f) << 4) | ((bits & 0xf0f0f0f0) >>> 4)) >>> 0;
        bits = (((bits & 0x00ff00ff) << 8) | ((bits & 0xff00ff00) >>> 8)) >>> 0;
        const xi = bits / 4294967296, phi = (2 * Math.PI * (i + 0.5)) / SAMPLES;
        const cosTheta = Math.sqrt((1 - xi) / (1 + (a2 - 1) * xi)), sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
        const hx = tx * sinTheta * Math.cos(phi) + bx * sinTheta * Math.sin(phi) + nx * cosTheta;
        const hy = ty * sinTheta * Math.cos(phi) + by * sinTheta * Math.sin(phi) + ny * cosTheta;
        const hz = tz * sinTheta * Math.cos(phi) + bz * sinTheta * Math.sin(phi) + nz * cosTheta;
        const lx = 2 * cosTheta * hx - nx, ly = 2 * cosTheta * hy - ny, lz = 2 * cosTheta * hz - nz;
        const nl = nx * lx + ny * ly + nz * lz;
        if (nl <= 0) continue;
        const denominator = cosTheta * cosTheta * (a2 - 1) + 1, pdf = a2 / (Math.PI * denominator * denominator) / 4;
        const lod = Math.min(Math.max(0.5 * Math.log2(1 / (SAMPLES * pdf * texelAngle)) + 1, 0), plain.length - 1);
        const lower = Math.floor(lod), upper = Math.min(lower + 1, plain.length - 1), between = lod - lower;
        octEncode(lx, ly, lz, uv);
        tap(lower, uv[0]!, uv[1]!, nl * (1 - between));
        if (between > 0) tap(upper, uv[0]!, uv[1]!, nl * between);
        weights += nl;
      }
      for (let c = 0; c < 3; c++) light[at * 3 + c] = rgb[c]! / weights;
    }
  }
  return { light, mean };
}
