// The bodies' air (after Hillaire 2020): each atmosphere's coefficients, the transmittance and multiple-scattering
// tables integrated once at start (`sky luts`), and the lookups every pass that marches the air reads (`atmosphere`).
// Lengths are in the body's radii, the ground at 1, so one table serves a body of any size.
import { wgsl } from "./shader";
import type { BodyKind } from "./space";
import { SKY } from "../shared/look";
import { EARTH_LIGHT } from "../shared/earth-light";

export const DEG = Math.PI / 180;

export const f = (value: number) => value.toFixed(6);

/** The transmittance table (cosine of the zenith across, altitude down) and the multiple-scattering one, per atmosphere. */
export const TRANSMITTANCE_SIZE = [256, 64] as const;
export const MULTISCATTER_SIZE = [32, 32] as const;

/**
 * One atmosphere, per body radius: scattering and absorption at the ground, the scale heights, Mie's asymmetry, the
 * ozone layer's peak and half width, the top of the air, and the ground's albedo for the light it sends back up.
 * `rim`: the painted colour its limb eases toward against space (look.ts SKY); `limb`: how far that limb is lifted
 * there (Earth's luminous band, Mars's brighter veil, Venus's haze no brighter than its disc, never an outline).
 */
interface Air {
  rayleigh: readonly [number, number, number]; rayleighHeight: number;
  mie: readonly [number, number, number]; mieAbsorb: readonly [number, number, number]; mieHeight: number; mieG: number;
  ozone: readonly [number, number, number]; ozoneCenter: number; ozoneHalfWidth: number;
  top: number; groundAlbedo: number; rim: string; limb: number;
}

/** Each coefficient from an optical depth straight up (what Earth's or Mars's air gives) over the height it spreads over. */
const perHeight = (depth: readonly number[], height: number) => depth.map(d => d / height) as unknown as readonly [number, number, number];

/**
 * Earth's reference 8 km Rayleigh scale height expressed in radii. This keeps a thin orbital rim at any authored
 * body size; the old fixed angular width made the atmosphere engulf a low-orbit camera. Optical columns stay authored.
 */
const EARTH_RAYLEIGH = 8000 / 6_371_000;
const EARTH_AIR: Air = {
  rayleigh: perHeight([0.0464, 0.1085, 0.2648], EARTH_RAYLEIGH), rayleighHeight: EARTH_RAYLEIGH,
  mie: perHeight([0.0048, 0.0048, 0.0048], EARTH_RAYLEIGH / 4), mieAbsorb: perHeight([0.00048, 0.00048, 0.00048], EARTH_RAYLEIGH / 4),
  mieHeight: EARTH_RAYLEIGH / 4, mieG: 0.8,
  ozone: perHeight([0.00975, 0.0282, 0.00128], EARTH_RAYLEIGH * 1.9), ozoneCenter: EARTH_RAYLEIGH * 3.1, ozoneHalfWidth: EARTH_RAYLEIGH * 1.9,
  top: EARTH_RAYLEIGH * 6.5, groundAlbedo: 0.3, rim: SKY.rim, limb: EARTH_LIGHT.airLimb,
};

/**
 * Mars's thin air: a trace of Rayleigh, and the fine dust that rules it, scattering red and absorbing blue (the
 * butterscotch day sky; its forward scatter turns the sunset blue). A narrow clear veil, not fog over the whole disc.
 */
const MARS_HEIGHT = 11_100 / 3_389_500;
const MARS_AIR: Air = {
  rayleigh: perHeight([0.003, 0.007, 0.017], MARS_HEIGHT), rayleighHeight: MARS_HEIGHT,
  mie: perHeight([0.065, 0.047, 0.031], MARS_HEIGHT), mieAbsorb: perHeight([0.006, 0.012, 0.024], MARS_HEIGHT), mieHeight: MARS_HEIGHT, mieG: 0.65,
  ozone: [0, 0, 0], ozoneCenter: 0, ozoneHalfWidth: 1,
  top: MARS_HEIGHT * 7, groundAlbedo: 0.25, rim: SKY.marsRim, limb: EARTH_LIGHT.airLimb * 1.2,
};

/**
 * Venus over its cloud tops (the drawn sphere, about 70 km up): thin CO₂ and the sulphuric-acid upper haze, nearly
 * clear straight down, a little absorbing in the blue. The haze spreads from the cloud tops past 90 km on its own
 * deeper height: edge-on a soft warm halo, forward-scattering into long cusps at the crescent.
 */
const VENUS_HEIGHT = 4900 / 6_051_800;
const VENUS_HAZE = 9000 / 6_051_800;
const VENUS_AIR: Air = {
  rayleigh: perHeight([0.0023, 0.0054, 0.0132], VENUS_HEIGHT), rayleighHeight: VENUS_HEIGHT,
  mie: perHeight([0.022, 0.025, 0.03], VENUS_HAZE), mieAbsorb: perHeight([0.0005, 0.0012, 0.0035], VENUS_HAZE), mieHeight: VENUS_HAZE, mieG: 0.72,
  ozone: [0, 0, 0], ozoneCenter: 0, ozoneHalfWidth: 1,
  top: VENUS_HAZE * 6, groundAlbedo: 0.8, rim: SKY.venusRim, limb: EARTH_LIGHT.airLimb * 0.2,
};

/** The atmospheres in table order; a body without air (Luna) has none. */
export const AIRS: readonly Air[] = [EARTH_AIR, MARS_AIR, VENUS_AIR];
export const AIR_OF: Readonly<Record<BodyKind, number>> = { EARTH: 0, LUNA: -1, MARS: 1, VENUS: 2, CERES: -1 };

/** WGSL `Air` × AIRS.length, 20 floats each. */
export function packAirs(): Float32Array {
  const data = new Float32Array(AIRS.length * 20);
  AIRS.forEach((air, i) => data.set([
    ...air.rayleigh, air.rayleighHeight, ...air.mie, air.mieHeight, ...air.mieAbsorb, air.mieG,
    ...air.ozone, air.ozoneCenter, air.top, air.ozoneHalfWidth, air.groundAlbedo, 0,
  ], i * 20));
  return data;
}

/** Sphere intersections in body radii, shared by shading and depth so their limbs agree. */
export const sphereModule = wgsl("sky sphere", /* wgsl */ `
/** The sorted near/far distances, or (-1, -1) if the ray misses. */
fn raySphere(o: vec3f, d: vec3f, radius: f32) -> vec2f {
  let b = dot(o, d);
  // Closest approach avoids cancellation between squared distances for a distant small disc.
  let perpendicular = o - d * b;
  let h = radius * radius - dot(perpendicular, perpendicular);
  if (h < 0.0) { return vec2f(-1.0); }
  let s = sqrt(h);
  let q = -b - select(-s, s, b >= 0.0);
  if (q == 0.0) { return vec2f(0.0); }
  // The product of the roots avoids subtracting almost equal roots just above a large planet's ground.
  let r = length(o);
  let other = ((r - radius) * (r + radius)) / q;
  return vec2f(min(q, other), max(q, other));
}
`);

/** The atmospheres' coefficients and the tables' parametrisation, shared by their integration and every lookup. */
const airModule = wgsl("air", /* wgsl */ `
const AIR_COUNT = ${AIRS.length}u;
struct Air {
  rayleigh: vec4f,    // scattering per radius at the ground; w: scale height (radii)
  mie: vec4f,         // scattering per radius at the ground; w: scale height
  mieAbsorb: vec4f,   // absorption per radius at the ground; w: Mie's asymmetry
  ozone: vec4f,       // absorption per radius at the layer's peak; w: the peak's height
  shape: vec4f,       // x: the air's top above the ground, y: the ozone layer's half width, z: the ground's albedo
}
struct Airs { air: array<Air, ${AIRS.length}> }

/** Rayleigh, Mie and ozone densities \`altitude\` radii above the ground. */
fn airDensities(air: Air, altitude: f32) -> vec3f {
  let a = max(altitude, 0.0);
  return vec3f(exp(-a / air.rayleigh.w), exp(-a / air.mie.w), max(1.0 - abs(a - air.ozone.w) / air.shape.y, 0.0));
}

fn airScattering(air: Air, k: vec3f) -> vec3f { return air.rayleigh.rgb * k.x + air.mie.rgb * k.y; }

fn airExtinction(air: Air, k: vec3f) -> vec3f {
  return air.rayleigh.rgb * k.x + (air.mie.rgb + air.mieAbsorb.rgb) * k.y + air.ozone.rgb * k.z;
}

fn rayleighPhase(mu: f32) -> f32 { return 3.0 / (16.0 * PI) * (1.0 + mu * mu); }

/** Cornette–Shanks. */
fn miePhase(mu: f32, g: f32) -> f32 {
  let g2 = g * g;
  return 3.0 / (8.0 * PI) * (1.0 - g2) * (1.0 + mu * mu) / ((2.0 + g2) * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-4), 1.5));
}

/** The transmittance table's coordinate for a point \`r\` radii from the centre, toward zenith cosine \`mu\` (Bruneton). */
fn transmittanceUv(air: Air, r: f32, mu: f32) -> vec2f {
  let top = 1.0 + air.shape.x;
  let H = sqrt(top * top - 1.0);
  let rho = sqrt(max(r * r - 1.0, 0.0));
  let d = max(-r * mu + sqrt(max(r * r * (mu * mu - 1.0) + top * top, 0.0)), 0.0);
  let dMin = top - r;
  let dMax = rho + H;
  return vec2f((d - dMin) / max(dMax - dMin, 1e-6), rho / H);
}

/** The table's (r, mu) at \`uv\`. */
fn transmittanceRMu(air: Air, uv: vec2f) -> vec2f {
  let top = 1.0 + air.shape.x;
  let H = sqrt(top * top - 1.0);
  let rho = H * uv.y;
  let r = sqrt(rho * rho + 1.0);
  let dMin = top - r;
  let dMax = rho + H;
  let d = dMin + uv.x * (dMax - dMin);
  let mu = select(clamp((H * H - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0), 1.0, d <= 0.0);
  return vec2f(r, mu);
}

/** The multiple-scattering table's coordinate: the sun's zenith cosine across, the altitude down. */
fn multiscatterUv(air: Air, r: f32, muSun: f32) -> vec2f {
  return vec2f(muSun * 0.5 + 0.5, clamp((r - 1.0) / air.shape.x, 0.0, 1.0));
}
`, [sphereModule]);

/** The tables as a march reads them (their textures and sampler bound by the pass, under these names). */
export const atmosphereModule = wgsl("atmosphere", /* wgsl */ `
/**
 * The sunlight reaching a point \`r\` radii out toward zenith cosine \`mu\` through the air of table \`layer\`: none
 * below the horizon, eased over the sun's own disc (\`sunSize\`, radians) as it sets.
 */
fn sunThroughAir(air: Air, layer: i32, r: f32, mu: f32, sunSize: f32) -> vec3f {
  let horizon = -sqrt(max(1.0 - 1.0 / (r * r), 0.0));
  let uv = transmittanceUv(air, r, max(mu, horizon));
  let t = textureSampleLevel(transmittanceLut, lutSampler, uv, layer, 0.0).rgb;
  return t * smoothstep(horizon - sunSize, horizon + sunSize, mu);
}

/** The light all orders of scattering past the first bring to a point, per unit of scattering (Hillaire's Ψms). */
fn multiscatter(air: Air, layer: i32, r: f32, muSun: f32) -> vec3f {
  return textureSampleLevel(multiscatterLut, lutSampler, multiscatterUv(air, r, muSun), layer, 0.0).rgb;
}
`, [airModule]);

export const lutModule = wgsl("sky luts", /* wgsl */ `
@group(0) @binding(0) var<uniform> airs: Airs;
@group(0) @binding(1) var transmittanceOut: texture_storage_2d_array<rgba16float, write>;
@group(0) @binding(2) var multiscatterOut: texture_storage_2d_array<rgba16float, write>;
@group(0) @binding(3) var transmittanceLut: texture_2d_array<f32>;
@group(0) @binding(4) var lutSampler: sampler;

const PI = 3.14159265;
const TRANSMITTANCE_STEPS = 48u;
const MULTISCATTER_STEPS = 24u;
const DIRECTIONS = 64u;

/** exp of minus the optical depth from \`p\` along \`d\` out to the air's top (or to the ground, where it is 0). */
fn opticalDepthToTop(air: Air, p: vec3f, d: vec3f) -> vec3f {
  let top = raySphere(p, d, 1.0 + air.shape.x).y;
  let dt = max(top, 0.0) / f32(TRANSMITTANCE_STEPS);
  var tau = vec3f(0.0);
  for (var i = 0u; i < TRANSMITTANCE_STEPS; i++) {
    let q = p + d * ((f32(i) + 0.5) * dt);
    tau += airExtinction(air, airDensities(air, length(q) - 1.0)) * dt;
  }
  return tau;
}

@compute @workgroup_size(8, 8)
fn transmittance(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(transmittanceOut);
  if (any(id.xy >= size)) { return; }
  let air = airs.air[id.z];
  let rmu = transmittanceRMu(air, (vec2f(id.xy) + 0.5) / vec2f(size));
  let p = vec3f(0.0, rmu.x, 0.0);
  let d = vec3f(sqrt(max(1.0 - rmu.y * rmu.y, 0.0)), rmu.y, 0.0);
  textureStore(transmittanceOut, id.xy, id.z, vec4f(exp(-opticalDepthToTop(air, p, d)), 1.0));
}

fn tableSun(air: Air, layer: i32, r: f32, mu: f32) -> vec3f {
  let horizon = -sqrt(max(1.0 - 1.0 / (r * r), 0.0));
  if (mu < horizon) { return vec3f(0.0); }
  return textureSampleLevel(transmittanceLut, lutSampler, transmittanceUv(air, r, mu), layer, 0.0).rgb;
}

var<workgroup> secondOrder: array<vec3f, DIRECTIONS>;
var<workgroup> transfer: array<vec3f, DIRECTIONS>;

/**
 * Hillaire's Ψms for one texel (sun zenith cosine across, altitude down): the second order of scattering and the
 * share of light each order hands to the next, gathered over 64 directions by the workgroup, summed as a geometric
 * series over every order.
 */
@compute @workgroup_size(${64})
fn multiscatterMain(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) k: u32) {
  let size = textureDimensions(multiscatterOut);
  let air = airs.air[group.z];
  let layer = i32(group.z);
  let uv = (vec2f(group.xy) + 0.5) / vec2f(size);
  let muSun = uv.x * 2.0 - 1.0;
  let r = 1.0 + max(uv.y * air.shape.x, 1e-5);
  let p = vec3f(0.0, r, 0.0);
  let sun = vec3f(sqrt(max(1.0 - muSun * muSun, 0.0)), muSun, 0.0);
  // A uniform sphere of directions: an 8 × 8 grid in (cos θ, φ).
  let cell = vec2f(f32(k % 8u) + 0.5, f32(k / 8u) + 0.5) / 8.0;
  let cosTheta = 1.0 - 2.0 * cell.x;
  let sinTheta = sqrt(max(1.0 - cosTheta * cosTheta, 0.0));
  let phi = cell.y * 2.0 * PI;
  let d = vec3f(cos(phi) * sinTheta, cosTheta, sin(phi) * sinTheta);
  let ground = raySphere(p, d, 1.0);
  let hitsGround = ground.x > 0.0;
  let end = select(raySphere(p, d, 1.0 + air.shape.x).y, ground.x, hitsGround);
  let dt = max(end, 0.0) / f32(MULTISCATTER_STEPS);
  let uniformPhase = 1.0 / (4.0 * PI);
  var throughput = vec3f(1.0);
  var light = vec3f(0.0);
  var handed = vec3f(0.0);
  for (var i = 0u; i < MULTISCATTER_STEPS; i++) {
    let q = p + d * ((f32(i) + 0.5) * dt);
    let height = length(q);
    let k3 = airDensities(air, height - 1.0);
    let scatter = airScattering(air, k3);
    let extinction = max(airExtinction(air, k3), vec3f(1e-6));
    let through = exp(-extinction * dt);
    let sunlight = tableSun(air, layer, height, dot(q / height, sun));
    let s = scatter * uniformPhase * sunlight;
    light += throughput * (s - s * through) / extinction;
    handed += throughput * (scatter - scatter * through) / extinction;
    throughput *= through;
  }
  if (hitsGround) {
    let q = p + d * ground.x;
    let n = normalize(q);
    light += throughput * tableSun(air, layer, 1.0, dot(n, sun)) * max(dot(n, sun), 0.0) * air.shape.z / PI;
  }
  secondOrder[k] = light;
  transfer[k] = handed;
  workgroupBarrier();
  if (k != 0u) { return; }
  var sumLight = vec3f(0.0);
  var sumTransfer = vec3f(0.0);
  for (var i = 0u; i < DIRECTIONS; i++) { sumLight += secondOrder[i]; sumTransfer += transfer[i]; }
  // Each direction stands for 1/64 of the sphere (its solid angle times the isotropic phase).
  let L = sumLight / f32(DIRECTIONS);
  let fms = sumTransfer / f32(DIRECTIONS);
  textureStore(multiscatterOut, group.xy, group.z, vec4f(L / max(vec3f(1.0) - fms, vec3f(1e-3)), 1.0));
}
`, [airModule]);
