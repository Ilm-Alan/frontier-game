// Open water (look.ts PAINT_FAMILIES `water`): a still pool's surface stirred by slow ripples, through which its bed
// reads. The generator lays one flat quad over each pool's opening, flush with the floor round it; the pool itself,
// its walls and bed, is never modelled. The material pass finds what the eye sees through each pixel of the surface:
// the ripples' normal bends the view into the water (Snell), the bent ray meets the pool's box (the quad's own
// rectangle, WATER.depth deep) on its bed or a wall, and what it meets is painted there, dimmed by the water it
// crossed. The sun reaching that point crosses the surface too: the walls shade it, and the same ripples gather it
// into caustics. The lighting pass lights the result as the surface (its bake, its sun) and lays the surface's
// reflection over it by its Fresnel: the bake's light about the mirror direction, the sun's glint and the lamps'.
import { linearColor, PALETTE } from "../shared/look";
import { wgsl } from "./shader";

/** One ripple train: its heading (degrees from +z, toward +x), wavelength and height (m), and speed (m/s). */
interface Wave { heading: number; length: number; height: number; speed: number }

/**
 * `freeboard`: the waterline below the opening (m), a band of dry wall showing above it. `depth`: the bed below the
 * waterline. `ior`: water's. `roughness`: the surface's (perceptual), its reflection a near mirror broken only by the
 * ripples. `waves`: the ripple trains, summed sines, mostly along +z (the channel's flow, entering at one grate and
 * leaving at the other), long and slow to short and slower: their slope bends the normal, their curvature gathers the
 * sun into caustics. The channel is calm: a lamp reflects in it as a long streak with a gentle wobble, never a curl.
 * `stretch`: the ripples run this many times longer along the channel (z) than across it. `fade`: a train fades out
 * as its wavelength falls under `fade[1]` pixels and is gone under `fade[0]`, so no ripple is finer than the frame can
 * draw (no shimmer at distance). `caustic`: the curvature's gain over the physical lens (1 − 1/ior); `width`, how near
 * its focus (|lens| under it) the sun gathers into a line; `floor`, the share of the sun the lit bed keeps between
 * lines; `bright`, the line's peak over that; `octave`, a second read of the same field at that scale, share of the clock and
 * strength, turned that many degrees, so the cells are large, uneven and never repeat. `absorb`: light lost per
 * metre through the water (linear RGB): red goes first, so depth turns the bed and the caustics' lines blue-green.
 * `body`: the slate-teal the water's body scatters back over the bed, thickening at `scatter` per metre of the way
 * through it, so in shade the water sits a step above the floor rather than a dark trench. `wall`: the pool's walls
 * (the rim's chalk). `tile`/`grout`/`joint`: the bed's stone flags (m), their joints' width (m) and the joints' value
 * as a share of the bed's paint. `wetline`: the band of wet chalk just above the waterline: its height (m), the
 * chalk's value there, and how far its gloss goes toward the water's.
 * `trace`: the reflection's march through the frame's depth (lighting.ts `waterReflection`): its first step (m), each
 * next step's growth, the steps, the halvings where it first passes behind a surface, how far behind it may lie and
 * still be what the water mirrors (m, and that share of its depth, the greater), the frame's margin (UV) over
 * which it fades out at the edge, and the mirror ray's rise (its y) over which it fades in from the horizon, where a
 * ripple tips it into the floor round the pool.
 */
export const WATER = {
  freeboard: 0.07,
  depth: 0.3,
  ior: 1.333,
  roughness: 0.05,
  waves: [
    { heading: 0, length: 1.9, height: 0.0032, speed: 0.2 },
    { heading: 23, length: 1.21, height: 0.0021, speed: 0.16 },
    { heading: -31, length: 0.9, height: 0.0015, speed: 0.14 },
    { heading: 57, length: 0.63, height: 0.0009, speed: 0.12 },
    { heading: -66, length: 0.49, height: 0.00065, speed: 0.1 },
    { heading: 104, length: 0.39, height: 0.00045, speed: 0.09 },
    { heading: -118, length: 0.32, height: 0.00035, speed: 0.08 },
  ] satisfies readonly Wave[],
  stretch: 2.2,
  fade: [3, 8],
  caustic: { gain: 300, width: 0.45, floor: 0.5, bright: 3, octave: [0.57, 0.6, 0.8, 37] },
  absorb: [1.5, 0.7, 0.55],
  body: "#829F99",
  scatter: 0.85,
  wall: PALETTE.chalk[1],
  tile: 0.6,
  grout: 0.022,
  joint: 0.35,
  wetline: { height: 0.025, value: 0.6, gloss: 0.4 },
  trace: { start: 0.05, growth: 1.3, steps: 24, bisect: 5, thickness: [0.2, 0.15], edge: 0.08, horizon: 0.05 },
} as const;

/**
 * The most of the sun the material target's B carries for what reads through the water (lighting.ts), stored as the
 * square root of its share of this, so the dim bed keeps fine steps under the caustics' bright lines.
 */
export const WATER_SUN_RANGE = 8;

const vec3 = (v: readonly number[]) => `vec3f(${v.map(c => c.toFixed(5)).join(", ")})`;
const waves = WATER.waves.map(w => {
  const k = (2 * Math.PI) / w.length, a = (w.heading * Math.PI) / 180;
  // Stretched along the channel (z): each train's wave vector shortened along z, so its ripples run long down the
  // pool and a lamp reflects as a streak.
  return `vec4f(${(k * Math.sin(a)).toFixed(5)}, ${((k * Math.cos(a)) / WATER.stretch).toFixed(5)}, ${w.height}, ${(k * w.speed).toFixed(5)})`;
});

export const waterModule = wgsl("water", /* wgsl */ `
const WATER_FREEBOARD = ${WATER.freeboard};
const WATER_DEPTH = ${WATER.depth};
const WATER_IOR = ${WATER.ior};
const WATER_ROUGHNESS = ${WATER.roughness};
const WATER_SUN_RANGE = ${WATER_SUN_RANGE}.0;
// Each train: its wave vector (x, z; 2π / wavelength along its heading), height and angular speed.
const WATER_WAVES = array<vec4f, ${waves.length}>(${waves.join(", ")});
const WATER_FADE = vec2f(${WATER.fade[0]}.0, ${WATER.fade[1]}.0);
const WATER_CAUSTIC = vec4f(${WATER.caustic.gain}, ${WATER.caustic.width}, ${WATER.caustic.bright}, ${WATER.caustic.floor});
// The caustics' second octave: the field read at this scale, turned 37°, at this share of the clock, this strong.
const WATER_OCTAVE = vec4f(${WATER.caustic.octave.join(", ")});
const WATER_BODY = ${vec3(linearColor(WATER.body))};
const WATER_SCATTER = ${WATER.scatter};
const WATER_ABSORB = ${vec3(WATER.absorb)};
const WATER_WALL = ${vec3(linearColor(WATER.wall))};
const WATER_TILE = ${WATER.tile};
const WATER_GROUT = ${WATER.grout};
const WATER_JOINT = ${WATER.joint};
const WATER_WETLINE = vec3f(${WATER.wetline.height}, ${WATER.wetline.value}, ${WATER.wetline.gloss});

/**
 * The surface at p (xz) at \`time\` (s): its slope (∂h/∂x, ∂h/∂z) and its curvature (the Laplacian), each train faded
 * by how many pixels its wavelength covers at this pixel's footprint (m).
 */
fn waterWaves(p: vec2f, time: f32, footprint: f32) -> vec3f {
  var s = vec3f(0.0);
  for (var i = 0u; i < ${waves.length}u; i++) {
    let w = WATER_WAVES[i];
    let k2 = dot(w.xy, w.xy);
    let pixels = 6.2831853 / sqrt(k2) / max(footprint, 1e-5);
    let a = w.z * smoothstep(WATER_FADE.x, WATER_FADE.y, pixels);
    // The phase's time wrapped at its own period, so an hour's clock keeps f32's precision.
    let phase = dot(w.xy, p) - (w.w * time) % 6.2831853;
    s += a * vec3f(w.xy * cos(phase), -k2 * sin(phase));
  }
  return s;
}

fn waterHash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }

/**
 * The bed's stone flags at p (xz): each flag its own small step of the paint's value, the joints a darker share of
 * it, their line widened to the pixel's footprint and faded out as it thins under it.
 */
fn waterTiles(p: vec2f, paint: vec3f, footprint: f32) -> vec3f {
  let cell = p / WATER_TILE;
  let tile = floor(cell);
  let value = 0.6 + 0.8 * waterHash(tile);
  let edge = min(fract(cell), 1.0 - fract(cell)) * WATER_TILE;
  let half = 0.5 * WATER_GROUT;
  let blur = max(footprint, 1e-4);
  let joint = (1.0 - smoothstep(half - blur * 0.5, half + blur * 0.5, min(edge.x, edge.y))) * min(WATER_GROUT / blur, 1.0);
  return paint * mix(value, WATER_JOINT, joint);
}

/** Where the ray (o, d) leaves the pool (lo…hi in xz, down to y = bottom): its distance, and the face's inward normal. */
fn waterBox(o: vec3f, d: vec3f, lo: vec2f, hi: vec2f, bottom: f32) -> vec4f {
  var s = (bottom - o.y) / min(d.y, -1e-4);
  var face = vec3f(0.0, 1.0, 0.0);
  if (abs(d.x) > 1e-5) {
    let sx = (select(lo.x, hi.x, d.x > 0.0) - o.x) / d.x;
    if (sx < s) { s = max(sx, 0.0); face = vec3f(-sign(d.x), 0.0, 0.0); }
  }
  if (abs(d.z) > 1e-5) {
    let sz = (select(lo.y, hi.y, d.z > 0.0) - o.z) / d.z;
    if (sz < s) { s = max(sz, 0.0); face = vec3f(0.0, 0.0, -sign(d.z)); }
  }
  return vec4f(s, face);
}

/** How far inside the opening lo…hi the point p (xz) lies (negative outside). */
fn waterInside(p: vec2f, lo: vec2f, hi: vec2f) -> f32 { return min(min(p.x - lo.x, hi.x - p.x), min(p.y - lo.y, hi.y - p.y)); }

/**
 * What the eye sees at \`position\` on the pool's opening (lo…hi in xz, seen from v toward the eye): the dry wall above
 * the waterline (WATER_FREEBOARD down), or the water there. Under the ripples' normal (\`normal\`, at the point the view
 * meets the water) the view bends into it and meets the bed or a wall: \`albedo\` is its paint dimmed and tinted by the
 * water it crossed. \`sun\` is the sun's irradiance on what is seen as a share of the sun's full light (its cosine there,
 * the walls' shade, the ripples' caustics, the water on its way down), as √(its share of WATER_SUN_RANGE); \`open\` how much of the
 * light about the pool reaches it; \`wet\` 1 on the water, 0 on a dry wall, between on the wet band just above the
 * waterline (WATER_WETLINE: its height, the chalk's value there, and how far it goes toward the water's gloss).
 */
struct WaterSeen { albedo: vec3f, normal: vec3f, sun: f32, open: f32, wet: f32 }
fn waterSeen(position: vec3f, v: vec3f, lo: vec2f, hi: vec2f, paint: vec3f, sunDir: vec3f, time: f32, footprint: f32) -> WaterSeen {
  let top = position.y;
  let level = top - WATER_FREEBOARD;
  let up = vec3f(0.0, 1.0, 0.0);
  let facing = max(sunDir.y, 0.05);
  // Down through the air to the waterline: a wall met first is dry, lit where the sun clears the far rim.
  let dry = waterBox(position, -v, lo, hi, level);
  if (dry.z < 0.5) {
    let wall = position - v * dry.x;
    let face = dry.yzw;
    let rim = waterInside(wall.xz + sunDir.xz * (top - wall.y) / facing, lo, hi);
    let sun = smoothstep(-0.005, 0.005, rim) * max(dot(face, sunDir), 0.0);
    let open = mix(0.5, 0.85, (wall.y - level) / WATER_FREEBOARD);
    let band = 1.0 - smoothstep(0.6 * WATER_WETLINE.x, WATER_WETLINE.x, wall.y - level);
    return WaterSeen(WATER_WALL * mix(1.0, WATER_WETLINE.y, band), up, sqrt(min(sun / WATER_SUN_RANGE, 1.0)), open, band * WATER_WETLINE.z);
  }
  let surface = position - v * dry.x;
  let slope = waterWaves(surface.xz, time, footprint).xy;
  let n = normalize(vec3f(-slope.x, 1.0, -slope.y));
  let d = refract(-v, n, 1.0 / WATER_IOR);
  // The nearest of the pool's faces the bent ray meets: the bed, or a wall across x or along z.
  let wet = waterBox(surface, d, lo, hi, level - WATER_DEPTH);
  let hit = surface + d * wet.x;
  let face = wet.yzw;
  let under = level - hit.y;
  let paintHere = select(WATER_WALL, waterTiles(hit.xz, paint, footprint), face.y > 0.5);
  // The sun into the water, bent at the calm surface: from the hit back up to where it entered, and on up through the
  // air past the rim. Either crossing outside the opening is a wall's shade.
  let into = -refract(-sunDir, up, 1.0 / WATER_IOR);
  let travel = under / max(into.y, 1e-3);
  let entry = hit.xz + into.xz * travel;
  let rim = entry + sunDir.xz * WATER_FREEBOARD / facing;
  let inside = min(waterInside(entry, lo, hi), waterInside(rim, lo, hi));
  let reaches = smoothstep(-0.005, 0.005, inside) * max(dot(face, into), 0.0);
  // The caustic: the ripples where the sun entered, a lens of strength (1 − 1/ior) × its curvature over the way down,
  // with a second, larger and slower octave of the same field turned across it so no two cells match. Where the
  // lens passes its focus the light gathers into a thin bright line; between lines the bed keeps the sun's own light.
  let o = WATER_OCTAVE;
  let turn = mat2x2f(cos(radians(o.w)), sin(radians(o.w)), -sin(radians(o.w)), cos(radians(o.w)));
  let curve = waterWaves(entry, time, footprint).z + o.z * o.x * o.x * waterWaves(turn * entry * o.x + vec2f(3.7, 1.3), time * o.y, footprint * o.x).z;
  let lens = 1.0 + WATER_CAUSTIC.x * (1.0 - 1.0 / WATER_IOR) * travel * curve;
  let ridge = 1.0 - smoothstep(0.0, WATER_CAUSTIC.y, abs(lens));
  let line = ridge * ridge * ridge;
  let sun = reaches * (WATER_CAUSTIC.w + WATER_CAUSTIC.z * line) * exp(-dot(WATER_ABSORB, vec3f(0.3333)) * travel);
  // The light about it: open over the bed's middle, less down a wall and into the corners.
  let walls = mix(0.5, 1.0, smoothstep(0.0, WATER_DEPTH, waterInside(hit.xz, lo, hi))) * mix(0.85, 0.6, under / WATER_DEPTH);
  // What the water lets through of the bed, and over it the slate-teal its body scatters back, thickening with the
  // way through it: the body is lit near the surface by the room about it, not down in the pool's corners, and not by
  // the sun, which lights the bed alone (its share scaled to what the bed is of the colour seen).
  let haze = 1.0 - exp(-WATER_SCATTER * wet.x);
  let bed = paintHere * exp(-WATER_ABSORB * wet.x) * (1.0 - haze);
  let seen = bed + WATER_BODY * haze;
  let open = mix(walls, 0.9, haze);
  let bedShare = dot(bed, vec3f(0.2126, 0.7152, 0.0722)) / max(dot(seen, vec3f(0.2126, 0.7152, 0.0722)), 1e-4);
  // The caustics' lines carry the sun the water tinted on its way down (its own depth's colour, about grey's value).
  let sunHue = exp(-WATER_ABSORB * travel);
  let hue = mix(vec3f(1.0), sunHue / max(dot(sunHue, vec3f(0.2126, 0.7152, 0.0722)), 1e-3), 0.5 * line / (1.0 + line));
  return WaterSeen(seen * hue, n, sqrt(min(sun * bedShare / WATER_SUN_RANGE, 1.0)), open, 1.0);
}
`);
