// Open space's sky as light, for every consumer that cannot read the WebGPU sky map: the Galaxy's frame the measured
// backdrop stands in (engine/sky-backdrop.ts paints it), and the sky's radiance along a direction and its diffuse light
// as nine spherical harmonics, from the bodies (each a Lambert sphere under the sun, Earth at the mean colour WebGPU
// draws its day side in), near-black space and the environmental field (look.ts SKY_FIELD: the sun's dust glow, Earth's
// air and the Milky Way's broad light, as sky-backdrop.ts draws them). The exterior bake traces the radiance, carrying
// the Earthshine and the field the renderer projects from its drawn sky (space-light.ts `harmonicsProjectModule`).
// Radiance is the lit frame's (π over the physical, sky-view.ts): a white Lambert surface facing a sky of radiance L all
// round shows L. Pure numbers: no DOM, no GPU.
import { EARTH_LIGHT } from "./earth-light";
import { ECLIPTIC_POLE, equatorial } from "./sol-frame";
import { CERES_PAINT, linearColor, MARS_PAINT, SKY, SKY_FIELD, VENUS_PAINT } from "./look";

export type Vec3 = [number, number, number];

const DEG = Math.PI / 180;
const unit = (v: readonly number[]): Vec3 => {
  const l = Math.hypot(v[0]!, v[1]!, v[2]!);
  return [v[0]! / l, v[1]! / l, v[2]! / l];
};
const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const cross = (a: readonly number[], b: readonly number[]): Vec3 =>
  [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];

// ---- the sky's frame ------------------------------------------------------------------------------------------------

export const GALAXY_CORE = equatorial([-0.0548755604, -0.8734370902, -0.4838350155]);
export const GALAXY_SIDE = equatorial([0.4941094279, -0.4448296300, 0.7469822445]);
export const GALAXY_POLE = equatorial([-0.8676661490, -0.1980763734, 0.4559837762]);

/** A direction (the system's axes) by galactic longitude and latitude (degrees): where a real object stands. */
export const galacticDirection = (lon: number, lat: number): Vec3 => [0, 1, 2].map(k =>
  Math.cos(lat * DEG) * (Math.cos(lon * DEG) * GALAXY_CORE[k]! + Math.sin(lon * DEG) * GALAXY_SIDE[k]!) + Math.sin(lat * DEG) * GALAXY_POLE[k]!) as Vec3;

/**
 * The backdrop is painted at its display value: as radiance it is divided by the eye's exposure and present.ts's tone
 * gain (sky-view.ts BACKDROP), so it reads the same near-black at any exposure.
 */
export const BACKDROP_GAIN = 1 / 1.4;

// ---- the sky as light -----------------------------------------------------------------------------------------------

/**
 * Earth's day side as one diffuse colour: the mean of what sky-view.ts `earthGround` draws there (its cream-crowned
 * clouds, olive and ochre land and teal-navy sea under the graded haze and the air's limb), as WebGPU's sky map
 * projects it. Fitted per channel, over the whole sphere of normals, to WebGPU's sky harmonics read back at Faraday's
 * docking zone and in the combat zone: warm, as the drawn disc is.
 */
const EARTH_ALBEDO: Vec3 = [0.257, 0.214, 0.188];
/** Approximate mean body albedos: Luna's grey highlands, Mars's rust, Venus's gold cloud banks and Ceres's common rock. */
const BODY_ALBEDO: Readonly<Record<string, Vec3>> = {
  EARTH: EARTH_ALBEDO, LUNA: linearColor("#6B6964"), MARS: linearColor(MARS_PAINT.rust),
  VENUS: linearColor(VENUS_PAINT.gold), CERES: linearColor(CERES_PAINT.ground),
};
/** A body's day falls off as Earth's ground does toward its terminator (EARTH_LIGHT.dayPower). */
const DAY_POWER = EARTH_LIGHT.dayPower;
/** How far past a body's radius, as a share of it, an eye still stands on it: well over a pose's rounding, under a metre. */
const SURFACE = 1e-7;

/** A body as the sky draws it: its centre from the eye (its apparent sphere's), its radius, toward its sun. */
export interface SkyBodyView { kind: string; center: readonly number[]; radius: number; toSun: readonly number[] }
/**
 * The sky seen from one point (engine/space.ts `SkyView` satisfies it): toward its sun, its bodies and the system's
 * axes in its own.
 */
export interface SkyViewIn { sunDirection: readonly number[]; bodies: readonly SkyBodyView[]; axes: { x: readonly number[]; y: readonly number[] } }

/**
 * The environmental field in a view's axes (sky-backdrop.ts skyFieldModule and the backdrop's broad glows): at `gain`
 * radiance per display value, toward the sun, the system's axes, and Earth's air (toward its centre, its apparent
 * radius and its sun), if Earth is in the sky.
 */
export interface SkyField {
  gain: number;
  toSun: Vec3;
  axes: readonly [Vec3, Vec3, Vec3];
  air: { axis: Vec3; rim: number; toSun: Vec3 } | null;
}

/** The sky as light: Lambert bodies under `bodySun`, near-black space (`space`) and the environmental field. */
export interface SkyLight {
  bodies: { center: Vec3; radius: number; toSun: Vec3; albedo: Vec3 }[];
  bodySun: Vec3;
  space: Vec3;
  field: SkyField;
}

/**
 * The sky's light from `view`, in its axes: the bodies under `sunColor` × `bodyLight` (a look's, engine/look.ts
 * `lightingOf`), mostly white as sky-view.ts `bodySun` keeps it, and the backdrop at `exposure`.
 */
export function skyLight(view: SkyViewIn, sunColor: readonly number[], bodyLight: number, exposure: number): SkyLight {
  const sun = sunColor.map(c => c * bodyLight);
  const grey = 0.2126 * sun[0]! + 0.7152 * sun[1]! + 0.0722 * sun[2]!;
  const radiance = BACKDROP_GAIN / exposure;
  const x = view.axes.x, y = view.axes.y, z = cross(x, y);
  const earth = view.bodies.find(body => body.kind === "EARTH");
  const earthAway = earth ? Math.hypot(earth.center[0]!, earth.center[1]!, earth.center[2]!) : 0;
  return {
    // The body the eye stands on is no part of its sky, as the drawn map leaves it out (sky-view.ts `raySphere` from
    // its surface): its lit ground reaches a surface through the look's `groundBounce`, and the backdrop shows below
    // the horizon. A surface eye stands a rounding error either side of the radius; kept, its whole lit hemisphere
    // came in as sky, and WebGL2's open ground drew its shade six times WebGPU's.
    bodies: view.bodies.filter(body => Math.hypot(body.center[0]!, body.center[1]!, body.center[2]!) > body.radius * (1 + SURFACE)).map(body => ({
      center: [body.center[0]!, body.center[1]!, body.center[2]!], radius: body.radius,
      toSun: [body.toSun[0]!, body.toSun[1]!, body.toSun[2]!], albedo: BODY_ALBEDO[body.kind] ?? BODY_ALBEDO.LUNA!,
    })),
    bodySun: sun.map(c => grey + (c - grey) * EARTH_LIGHT.sunChroma) as Vec3,
    space: linearColor(SKY.deep).map(c => c * radiance) as Vec3,
    field: {
      gain: radiance, toSun: unit(view.sunDirection), axes: [unit(x), unit(y), unit(z)],
      air: earth && earthAway > earth.radius ? {
        axis: unit(earth.center), rim: Math.asin(earth.radius / earthAway), toSun: [earth.toSun[0]!, earth.toSun[1]!, earth.toSun[2]!],
      } : null,
    },
  };
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const { sun: SUN_FIELD, air: AIR_FIELD } = SKY_FIELD;
const SUN_FIELD_COLOR = linearColor(SUN_FIELD.color);
const AIR_DAY = linearColor(AIR_FIELD.day), AIR_DUSK = linearColor(AIR_FIELD.dusk);
const AIR_NIGHT = linearColor(AIR_FIELD.night).map(c => c * AIR_FIELD.nightLevel);
const BAND_GLOW = linearColor(SKY_FIELD.galaxy.tone).map(c => c * SKY.galaxy.level * SKY_FIELD.galaxy.share);
const BAND_WIDTH = Math.sin(SKY_FIELD.galaxy.width * DEG);
/** The field's derived terms, for the bake's GPU sky (build/bake/kernels.ts), which evaluates `skyRadiance` itself. */
export const SKY_FIELD_TERMS = { sunColor: SUN_FIELD_COLOR, airDay: AIR_DAY, airDusk: AIR_DUSK, airNight: AIR_NIGHT, bandGlow: BAND_GLOW, bandWidth: BAND_WIDTH, dayPower: DAY_POWER } as const;

/** Adds the field's broad light along unit d (x, y, z) to `out`: the sun's dust glow and the Milky Way's light. */
function addBroadField(field: SkyField, x: number, y: number, z: number, out: { [k: number]: number }): void {
  const d = [x, y, z], [sx, sy, sz] = field.axes;
  // The sun's dust glow (sky-backdrop.ts sunField), about the ecliptic's plane.
  const pole = [0, 1, 2].map(k => sx[k]! * ECLIPTIC_POLE[0] + sy[k]! * ECLIPTIC_POLE[1] + sz[k]! * ECLIPTIC_POLE[2]);
  const phi = Math.acos(Math.min(Math.max(dot(d, field.toSun), -1), 1));
  const lat = Math.asin(Math.min(Math.max(dot(d, pole), -1), 1)) - Math.asin(Math.min(Math.max(dot(field.toSun, pole), -1), 1));
  const width = (SUN_FIELD.band.width + SUN_FIELD.band.flare * Math.exp(-phi / (SUN_FIELD.band.flareReach * DEG))) * DEG;
  let sun = Math.exp(-phi / (SUN_FIELD.inner.reach * DEG)) * SUN_FIELD.inner.level
    + Math.exp(-phi / (SUN_FIELD.band.reach * DEG) - (lat * lat) / (width * width)) * SUN_FIELD.band.level;
  sun *= field.gain;
  for (let k = 0; k < 3; k++) out[k] = out[k]! + SUN_FIELD_COLOR[k]! * sun;
  // The Milky Way's painted light (sky-backdrop.ts milkyWay), broadly, in the system's axes.
  const s = [dot(d, sx), dot(d, sy), dot(d, sz)];
  const acrossBand = dot(s, GALAXY_POLE), toCore = Math.max(dot(s, GALAXY_CORE), 0);
  const band = Math.exp(-(acrossBand * acrossBand) / (BAND_WIDTH * BAND_WIDTH)) * (1 + (SKY_FIELD.galaxy.core - 1) * toCore * toCore) * field.gain;
  for (let k = 0; k < 3; k++) out[k] = out[k]! + BAND_GLOW[k]! * band;
}

/** Adds Earth's air past its limb along unit d (x, y, z) to `out` (sky-backdrop.ts airField). */
function addAirField(field: SkyField, x: number, y: number, z: number, out: { [k: number]: number }): void {
  const air = field.air;
  if (!air) return;
  const d = [x, y, z];
  const c = Math.min(Math.max(dot(d, air.axis), -1), 1), above = Math.acos(c) - air.rim;
  if (above <= 0) return;
  const glow = (Math.exp(-above / (AIR_FIELD.near.reach * air.rim)) * AIR_FIELD.near.level
    + Math.exp(-above / (AIR_FIELD.broad.reach * air.rim)) * AIR_FIELD.broad.level)
    * (1 + AIR_FIELD.forward[0] * Math.max(dot(d, field.toSun), 0) ** AIR_FIELD.forward[1]) * field.gain;
  const side = d.map((v, k) => v - air.axis[k]! * c), across = Math.max(Math.hypot(...side), 1e-6);
  const lit = dot(side.map((v, k) => (v / across) * Math.cos(air.rim) - air.axis[k]! * Math.sin(air.rim)), air.toSun);
  const dusk = smoothstep(-0.3, -0.02, lit), day = smoothstep(0.02, 0.45, lit);
  for (let k = 0; k < 3; k++) {
    const tint = AIR_NIGHT[k]! + (AIR_DUSK[k]! - AIR_NIGHT[k]!) * dusk;
    out[k] = out[k]! + (tint + (AIR_DAY[k]! - tint) * day) * glow;
  }
}

/** The nearest body unit d meets (its index; the distance into `hit[0]`), or −1. */
function nearestBody(sky: SkyLight, dx: number, dy: number, dz: number, hit: number[]): number {
  let nearest = Infinity, index = -1;
  for (let i = 0; i < sky.bodies.length; i++) {
    const { center: c, radius } = sky.bodies[i]!;
    const along = dx * c[0] + dy * c[1] + dz * c[2];
    const h = radius * radius - (c[0] * c[0] + c[1] * c[1] + c[2] * c[2] - along * along);
    if (h < 0 || along <= 0) continue;
    const t = along - Math.sqrt(h);
    if (t > 0 && t < nearest) { nearest = t; index = i; }
  }
  hit[0] = nearest;
  return index;
}

/** Body `i`'s day where unit d meets it `t` from the eye: its Lambert toward the sun, eased as Earth's ground. */
function bodyDay(sky: SkyLight, i: number, dx: number, dy: number, dz: number, t: number): number {
  const { center: c, toSun, radius } = sky.bodies[i]!;
  const lit = ((dx * t - c[0]) * toSun[0] + (dy * t - c[1]) * toSun[1] + (dz * t - c[2]) * toSun[2]) / radius;
  return lit > 0 ? lit ** DAY_POWER : 0;
}

const scratch = [0];
/** The sky's radiance along unit d, without the sun's disc and halo (direct light, shadowed elsewhere), into `out`. */
export function skyRadiance(sky: SkyLight, dx: number, dy: number, dz: number, out: { [k: number]: number }): void {
  const i = nearestBody(sky, dx, dy, dz, scratch);
  if (i >= 0) {
    const day = bodyDay(sky, i, dx, dy, dz, scratch[0]!), albedo = sky.bodies[i]!.albedo;
    for (let k = 0; k < 3; k++) out[k] = albedo[k]! * sky.bodySun[k]! * day;
    return;
  }
  for (let k = 0; k < 3; k++) out[k] = sky.space[k]!;
  addBroadField(sky.field, dx, dy, dz, out);
  addAirField(sky.field, dx, dy, dz, out);
}

/** Harmonics a sky's light takes: nine, rgb each. */
export const SKY_HARMONICS = 9;
/**
 * Each harmonic's factor (as space-light.ts FACTORS): its basis constant squared, so `skyIrradiance` reads the bare
 * polynomials, times its band's cosine factor (Ramamoorthi and Hanrahan 2001: 1, 2/3 and 1/4).
 */
const FACTORS = [
  0.282095 ** 2, (0.488603 ** 2 * 2) / 3, (0.488603 ** 2 * 2) / 3, (0.488603 ** 2 * 2) / 3, 1.092548 ** 2 / 4, 1.092548 ** 2 / 4,
  0.315392 ** 2 / 4, 1.092548 ** 2 / 4, 0.546274 ** 2 / 4,
];
/**
 * Directions sampled over a body's cap: a Fibonacci spiral, even in solid angle and fixed to the cap, so its light
 * moves smoothly with it. CAP_SAMPLES over a cap of CAP_FULL steradians (30° in radius) or more, down to CAP_LEAST
 * over a far body's speck.
 */
const CAP_SAMPLES = 256;
const CAP_FULL = 2 * Math.PI * (1 - Math.cos(30 * DEG));
const CAP_LEAST = 16;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** Directions over the whole sphere the field's broad light is sampled at (a Fibonacci sphere, about 6° apart). */
const FIELD_SAMPLES = 1024;
/**
 * Earth's air is sampled on rings about Earth fixed to it, so its light moves smoothly with it: AIR_RINGS out from the
 * limb, closest near it where the air is brightest, to AIR_REACH broad reaches past it, AIR_ARCS round each.
 */
const AIR_RINGS = 48;
const AIR_ARCS = 64;
const AIR_REACH = 8;

/** Adds radiance (r, g, b) over solid angle w along d (x, y, z) to the nine sums. */
function accumulate(sums: Float64Array, x: number, y: number, z: number, r: number, g: number, b: number, w: number): void {
  const basis = [1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y];
  for (let k = 0; k < 9; k++) {
    const s = basis[k]! * w;
    sums[k * 3] = sums[k * 3]! + r * s;
    sums[k * 3 + 1] = sums[k * 3 + 1]! + g * s;
    sums[k * 3 + 2] = sums[k * 3 + 2]! + b * s;
  }
}

/**
 * Calls `visit` with directions (x, y, z) spread evenly over the cap about unit `axis` whose edge is `cos` from it,
 * and the solid angle each stands for.
 */
function overCap(axis: readonly number[], cos: number, visit: (x: number, y: number, z: number, w: number) => void): void {
  const e1 = unit(cross(Math.abs(axis[1]!) < 0.9 ? [0, 1, 0] : [1, 0, 0], axis)), e2 = cross(axis, e1);
  const solid = 2 * Math.PI * (1 - cos);
  const count = Math.max(CAP_LEAST, Math.min(CAP_SAMPLES, Math.ceil((CAP_SAMPLES * solid) / CAP_FULL)));
  for (let i = 0; i < count; i++) {
    const c = 1 - ((i + 0.5) / count) * (1 - cos), s = Math.sqrt(Math.max(0, 1 - c * c)), phi = i * GOLDEN;
    const a = s * Math.cos(phi), b = s * Math.sin(phi);
    visit(axis[0]! * c + e1[0] * a + e2[0] * b, axis[1]! * c + e1[1] * a + e2[1] * b, axis[2]! * c + e1[2] * a + e2[2] * b, solid / count);
  }
}

/**
 * The sky's diffuse light as nine harmonics (rgb each, `out[k * 3 + c]`), as space-light.ts projects the drawn sky:
 * evaluated with `skyIrradiance`'s polynomials about a normal, they give the cosine-weighted mean radiance there.
 * Space's flat base over the whole sphere, then each body's cap in place of what it covers, each sampled on its own
 * cap so a body's light moves smoothly with it; then the field's broad light over the sphere and Earth's air on rings
 * about Earth, wherever no body stands.
 */
export function skyHarmonics(sky: SkyLight, out: Float32Array | Float64Array = new Float32Array(SKY_HARMONICS * 3)): Float32Array | Float64Array {
  const sums = new Float64Array(SKY_HARMONICS * 3);
  const base = sky.space;
  // Space's flat base over the whole sphere lands in the constant harmonic alone.
  for (let c = 0; c < 3; c++) sums[c] = base[c]! * 4 * Math.PI;
  const hit = [0];
  sky.bodies.forEach((body, i) => {
    const distance = Math.hypot(...body.center);
    if (distance <= body.radius) return;
    const albedo = body.albedo, sun = sky.bodySun;
    overCap(body.center.map(c => c / distance), Math.sqrt(1 - (body.radius / distance) ** 2), (x, y, z, w) => {
      if (nearestBody(sky, x, y, z, hit) !== i) return;
      const day = bodyDay(sky, i, x, y, z, hit[0]!);
      accumulate(sums, x, y, z, albedo[0] * sun[0] * day - base[0], albedo[1] * sun[1] * day - base[1], albedo[2] * sun[2] * day - base[2], w);
    });
  });
  const rgb = [0, 0, 0];
  for (let i = 0; i < FIELD_SAMPLES; i++) {
    const z = 1 - (2 * (i + 0.5)) / FIELD_SAMPLES, r = Math.sqrt(1 - z * z), x = r * Math.cos(i * GOLDEN), y = r * Math.sin(i * GOLDEN);
    if (nearestBody(sky, x, y, z, hit) >= 0) continue;
    rgb.fill(0);
    addBroadField(sky.field, x, y, z, rgb);
    accumulate(sums, x, y, z, rgb[0]!, rgb[1]!, rgb[2]!, (4 * Math.PI) / FIELD_SAMPLES);
  }
  const air = sky.field.air;
  if (air) {
    const axis = air.axis, e1 = unit(cross(Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], axis)), e2 = cross(axis, e1);
    const reach = Math.min(air.rim * (1 + AIR_REACH * AIR_FIELD.broad.reach), Math.PI);
    for (let ring = 0; ring < AIR_RINGS; ring++) {
      // Quadratic spacing from the limb: each ring the band between two angles from Earth's centre.
      const from = air.rim + (reach - air.rim) * (ring / AIR_RINGS) ** 2, to = air.rim + (reach - air.rim) * ((ring + 1) / AIR_RINGS) ** 2;
      const theta = (from + to) / 2, w = (2 * Math.PI * (Math.cos(from) - Math.cos(to))) / AIR_ARCS;
      const c = Math.cos(theta), s = Math.sin(theta);
      for (let arc = 0; arc < AIR_ARCS; arc++) {
        const phi = ((arc + 0.5) / AIR_ARCS) * 2 * Math.PI, a = s * Math.cos(phi), b = s * Math.sin(phi);
        const x = axis[0] * c + e1[0] * a + e2[0] * b, y = axis[1] * c + e1[1] * a + e2[1] * b, z = axis[2] * c + e1[2] * a + e2[2] * b;
        if (nearestBody(sky, x, y, z, hit) >= 0) continue;
        rgb.fill(0);
        addAirField(sky.field, x, y, z, rgb);
        accumulate(sums, x, y, z, rgb[0]!, rgb[1]!, rgb[2]!, w);
      }
    }
  }
  for (let k = 0; k < 9; k++) for (let c = 0; c < 3; c++) out[k * 3 + c] = sums[k * 3 + c]! * FACTORS[k]!;
  return out;
}

/** The harmonics' light about unit n (space-light.ts `skyIrradiance`): the cosine-weighted mean radiance there. */
export function skyIrradiance(h: ArrayLike<number>, n: readonly number[], out: Vec3 = [0, 0, 0]): Vec3 {
  const [x, y, z] = n as [number, number, number];
  const basis = [1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y];
  for (let c = 0; c < 3; c++) {
    let e = 0;
    for (let k = 0; k < 9; k++) e += h[k * 3 + c]! * basis[k]!;
    out[c] = Math.max(e, 0);
  }
  return out;
}

/**
 * The sky's light as the shade takes it: Earthshine and the environmental field. Earth's day as
 * light is cool, blue-green sea and land under white cloud, though its painted disc's mean is warm (EARTH_ALBEDO): the
 * light takes `tint`'s hue (`hex` at unit luminance) `cool` of the way, leaving the field's own colours most of theirs.
 * `flat` and `lobe` weigh the light every face takes alike (the harmonics' constant band) and the light that follows
 * where Earth and the field stand (the rest), so faces turned to Earth glow and faces turned away keep the field's dim
 * colour. Open space reads it (space-light.ts `earthshine`); Faraday's exterior
 * bake cools Earth's light by the same tint (build/bake/exterior.ts).
 */
export const EARTHSHINE = { hex: "#8CCFD9", cool: 0.45, flat: 1.2, lobe: 0.65 } as const;
/** EARTHSHINE.hex at unit luminance (Rec. 709). */
export const EARTHSHINE_TINT: Vec3 = (() => {
  const c = linearColor(EARTHSHINE.hex);
  return c.map(v => v / (0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!)) as Vec3;
})();

/** Colour `c` cooled to Earthshine's hue (EARTHSHINE `cool` of the way at its luminance), into `out`. */
export function earthshineColor(c: readonly number[], out: Vec3 = [0, 0, 0]): Vec3 {
  const grey = 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  for (let k = 0; k < 3; k++) out[k] = c[k]! + (grey * EARTHSHINE_TINT[k]! - c[k]!) * EARTHSHINE.cool;
  return out;
}

/** Earthshine about unit n from the sky's harmonics `h` (as space-light.ts `earthshine`): shaped and cooled, into `out`. */
export function earthshine(h: ArrayLike<number>, n: readonly number[], out: Vec3 = [0, 0, 0]): Vec3 {
  const [x, y, z] = n as [number, number, number];
  const basis = [1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y];
  for (let c = 0; c < 3; c++) {
    let e = h[c]! * EARTHSHINE.flat;
    for (let k = 1; k < 9; k++) e += h[k * 3 + c]! * basis[k]! * EARTHSHINE.lobe;
    out[c] = e;
  }
  earthshineColor(out, out);
  for (let c = 0; c < 3; c++) out[c] = Math.max(out[c]!, 0);
  return out;
}
