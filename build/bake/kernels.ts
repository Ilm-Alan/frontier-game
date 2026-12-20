// The bake's kernels (unit.ts drives them on gpu.ts's device): every ray the bake traces, in WGSL. A room's scene sits
// in one word buffer (its tree, its triangles, its charts and their bends, its lamps and their grid, the paints'
// emission); each stage's work comes as tasks the baker lays out on the CPU (a chart's texel at (s, t) and what that
// stage needs besides), and each task's answer goes to its own slots of `out`, so nothing races and a bake is the
// same however it is dispatched. Each kernel is the CPU baker's own procedure (its rays, their order and their random
// numbers: a texel's seed is its chart's, as before), traced in f32.
import { SKY_FIELD } from "../../src/shared/look";
import { GALAXY_CORE, GALAXY_POLE, SKY_FIELD_TERMS } from "../../src/shared/space-sky";
import { BEAM_WGSL } from "../../src/engine/lamp-beam";
import { STOPS } from "./trace";

/** Words a scene's parts take (unit.ts lays them out). */
export const WORDS = { node: 8, leaf: 12, triangle: 8, chart: 24, bend: 9, bendTriangle: 18, lamp: 16, emission: 4 } as const;
/** Words a task takes: (chart, s, t, a), (b, c, d, e). */
export const TASK_WORDS = 8;
/** Words of `out` each task's answer takes, per kernel. */
export const OUT_WORDS = { classify: 1, sunCenter: 1, sunVotes: 1, coarseDirect: 4, light: 14, probe: 8 + 64 * 3 + 144 * 2, roomMap: 3 } as const;
/** Rays across a room map's texel. */
export const ROOM_MAP_RAYS = 4;
/** Bodies the sky holds at most (the uniform's array). */
export const MAX_BODIES = 8;
/** `hitTexel`'s answers that are no coarse texel (coarseRays' records), and a coarse texel with no sample of its own. */
export const HIT = { dark: -1, back: -2, sky: -3, uncovered: -4 } as const;
/** A buried point (worker.ts `BURIED`): a surface within `reach` straight out, and most of `rays` stopped as near. */
export const BURIED = { reach: 0.03, rays: 16, share: 0.6 } as const;
/** Rays a sun texel tries first, the disc's middle and rim round (`sunProbe`). */
export const SUN_PROBES = 9;
/** Lamp shadow ray counts the lamps' open offsets are kept for: the light's, the coarse light's, a faint lamp's one. */
export const OPEN_SLOTS = 3;
/** Threads a workgroup. */
export const GROUP = 64;
/** Probe rays at most (the scratch a probe's rays keep). */
export const MAX_PROBE_RAYS = 256;
/** Bytes of a dispatch's uniform (`Params`). */
export const PARAMS_BYTES = 16 * (14 + MAX_BODIES * 3 + 8);

const f = (v: number) => {
  const s = String(v);
  return /[.eE]/.test(s) ? s : `${s}.0`;
};
const v3 = (v: readonly number[]) => `vec3f(${f(v[0]!)}, ${f(v[1]!)}, ${f(v[2]!)})`;
const { sun: SUN_FIELD, air: AIR_FIELD } = SKY_FIELD;

/** The kernels' WGSL. */
export const BAKE_WGSL = /* wgsl */ `
const NONE = 0xffffffffu;
const INF = 1e30;
const PI = 3.141592653589793;
const STOP_BOUNCE = ${STOPS.bounce}u;
const STOP_SUN = ${STOPS.sun}u;
const STOP_LAMP = ${STOPS.lamp}u;
const KIND_SURFACE = 0u;
const KIND_EMITTER = 1u;
const LIFT = 0.002;
const GOLDEN_ANGLE = ${f(Math.PI * (3 - Math.sqrt(5)))};
const R2 = vec2f(0.7548776662466927, 0.5698402909980532);
const FOOTPRINT = vec2f(0.41421356237309503, 0.7320508075688772);
const FOOTPRINT_TEXELS = 1.5;
const BURIED_REACH = ${f(BURIED.reach)};
const BURIED_RAYS = ${BURIED.rays}u;
const BURIED_MOST = ${Math.floor((1 - BURIED.share) * BURIED.rays)}u;
const SUN_PROBES = ${SUN_PROBES}u;
const SHADING_COS = 0.5;
const FAINT = 0.002;
const HIT_DARK = ${HIT.dark};
const HIT_BACK = ${HIT.back};
const HIT_SKY = ${HIT.sky};
const HIT_UNCOVERED = ${HIT.uncovered};
const LUM = vec3f(0.2126, 0.7152, 0.0722);
const DEG = ${f(Math.PI / 180)};
const MAX_PROBE_RAYS = ${MAX_PROBE_RAYS}u;
/** A probe's scratch: its rays, then the shares of the lamps its cell lists. */
fn probeBase(slot: u32) -> u32 { return slot * (MAX_PROBE_RAYS + P.probeCounts.w); }

struct Params {
  sun: vec4f,           // toward the sun; w its angular radius
  sunA: vec4f,          // two axes across it (its disc's rays); sunB.w 1 for the exterior
  sunB: vec4f,
  bases: vec4u,         // in scene: the tree's nodes, its leaves, the triangles, the charts
  bases2: vec4u,        // the lamps, the lamp grid's cell starts, its lists, the paints' emission
  grid: vec4f,          // the lamp grid's origin and cell
  gridDims: vec4u,      // its cells along x, y, z; lamps
  rays: vec4u,          // coarseSun, coarseLamp, coarseRays, gatherRays
  rays2: vec4u,         // lampRays, sunRays, probeRays, bodies
  probe: vec4f,         // the probe grid's origin and spacing
  probeCounts: vec4u,   // its points along x, y, z; the most lamps a lamp cell lists
  task: vec4u,          // the dispatch's first task, how many, and two words of its own
  coarse: vec4u,        // coarse texels, the buffer the gather reads (0 A, 1 B), the open table's rays a slot, 0
  misc: vec4f,          // backface share, 0, 0, 0
  bodies: array<vec4f, ${MAX_BODIES * 3}>, // each: centre and radius, toward its sun and the power of its day, colour
  sky: array<vec4f, 8>, // the exterior's field (unit.ts \`skyParams\`)
}

@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> scene: array<u32>;
@group(0) @binding(2) var<storage, read> tasks: array<vec4u>;
@group(0) @binding(3) var<storage, read_write> out: array<u32>;
// The coarse solution, 3 floats a texel in sections: albedo, direct, A, B (the bounce's two), the sky its rays saw.
@group(0) @binding(4) var<storage, read_write> coarse: array<f32>;
@group(0) @binding(5) var<storage, read_write> hits: array<i32>;
@group(0) @binding(6) var<storage, read_write> openTable: array<u32>;
@group(0) @binding(7) var<storage, read_write> probeRays: array<vec4f>;
@group(0) @binding(8) var<storage, read> fills: array<u32>;

fn wf(i: u32) -> f32 { return bitcast<f32>(scene[i]); }
fn w3(i: u32) -> vec3f { return vec3f(wf(i), wf(i + 1u), wf(i + 2u)); }
fn put(i: u32, v: f32) { out[i] = bitcast<u32>(v); }

// ---- random numbers (worker.ts) ---------------------------------------------------------------------------------------

fn seedOf(a: u32, b: u32, c: u32) -> u32 {
  var h = (a * 0x9e3779b1u) ^ ((b + 0x7f4a7c15u) * 0x85ebca6bu) ^ ((c + 0x165667b1u) * 0xc2b2ae35u);
  h ^= h >> 16u; h *= 0x7feb352du; h ^= h >> 15u; h *= 0x846ca68bu; h ^= h >> 16u;
  return select(h, 1u, h == 0u);
}
fn rnd(state: ptr<function, u32>) -> f32 {
  var s = *state;
  s ^= s << 13u; s ^= s >> 17u; s ^= s << 5u;
  *state = s;
  // The CPU's s / 2³², rounded to f32 (never 1).
  return min(f32(s) * ${f(1 / 2 ** 32)}, ${f(1 - 2 ** -24)});
}
fn radical(i: u32) -> f32 { return f32(reverseBits(i) >> 8u) * ${f(1 / 2 ** 24)}; }

// ---- rays (trace.ts) --------------------------------------------------------------------------------------------------

struct Hit { t: f32, tri: u32 }

fn slab(node: u32, o: vec3f, inv: vec3f, far: f32) -> f32 {
  let b = P.bases.x + node * 8u;
  let t0 = (w3(b) - o) * inv;
  let t1 = (w3(b + 4u) - o) * inv;
  let lo = max(max(min(t0.x, t1.x), min(t0.y, t1.y)), min(t0.z, t1.z));
  let hi = min(min(max(t0.x, t1.x), max(t0.y, t1.y)), max(t0.z, t1.z));
  return select(INF, max(lo, 0.0), hi >= max(lo, 0.0) && lo < far);
}

/** The nearest triangle selected by \`mask\` along o + t d within (0, far) (tri NONE: none); with \`any\`, the first found. */
fn trace(o: vec3f, d: vec3f, far: f32, mask: u32, any: bool) -> Hit {
  let inv = 1.0 / select(d, vec3f(1e-12), d == vec3f(0.0));
  var best = far;
  var found = NONE;
  var stack: array<u32, 64>;
  var top = 0u;
  var node = 0u;
  loop {
    let b = P.bases.x + node * 8u;
    let count = scene[b + 7u];
    if (count > 0u) {
      let first = scene[b + 3u];
      for (var i = first; i < first + count; i++) {
        let l = P.bases.y + i * 12u;
        if ((scene[l + 3u] & mask) == 0u) { continue; }
        let e1 = w3(l + 4u);
        let e2 = w3(l + 8u);
        let p = cross(d, e2);
        let det = dot(e1, p);
        if (det > -1e-12 && det < 1e-12) { continue; }
        let id = 1.0 / det;
        let tv = o - w3(l);
        let u = dot(tv, p) * id;
        if (u < 0.0 || u > 1.0) { continue; }
        let q = cross(tv, e1);
        let v = dot(d, q) * id;
        if (v < 0.0 || u + v > 1.0) { continue; }
        let t = dot(e2, q) * id;
        if (t <= 0.0 || t >= best) { continue; }
        best = t;
        found = scene[l + 7u];
        if (any) { return Hit(best, found); }
      }
    } else {
      let left = scene[b + 3u];
      let nl = slab(left, o, inv, best);
      let nr = slab(left + 1u, o, inv, best);
      if (nl < INF && nr < INF) {
        if (top < 64u) {
          stack[top] = select(left, left + 1u, nl <= nr);
          top++;
        }
        node = select(left + 1u, left, nl <= nr);
        continue;
      }
      if (nl < INF) { node = left; continue; }
      if (nr < INF) { node = left + 1u; continue; }
    }
    var next = NONE;
    while (top > 0u) {
      top--;
      let candidate = stack[top];
      if (slab(candidate, o, inv, best) < INF) { next = candidate; break; }
    }
    if (next == NONE) { break; }
    node = next;
  }
  return Hit(best, found);
}
fn blocked(o: vec3f, d: vec3f, far: f32, mask: u32) -> bool { return trace(o, d, far, mask, true).tri != NONE; }

// ---- charts (surface.ts) ---------------------------------------------------------------------------------------------

struct Chart { n: vec3f, d: f32, u: vec3f, flags: u32, v: vec3f, seed: u32, coarse: vec4f, cw: u32, ch: u32, cbase: u32, bend: u32, light: vec2f }
fn chart(c: u32) -> Chart {
  let o = P.bases.w + c * ${WORDS.chart}u;
  return Chart(w3(o), wf(o + 3u), w3(o + 4u), scene[o + 7u], w3(o + 8u), scene[o + 11u], vec4f(wf(o + 12u), wf(o + 13u), wf(o + 14u), wf(o + 15u)),
    scene[o + 16u], scene[o + 17u], scene[o + 18u], scene[o + 19u], vec2f(wf(o + 20u), wf(o + 21u)));
}

struct Bent { h: f32, n: vec3f }
/** A bent chart's surface over (s, t): its height off the plane and its vertex normals there (surface.ts \`surfaceAt\`). */
fn surfaceAt(ch: Chart, s: f32, t: f32) -> Bent {
  let b = ch.bend;
  let s0 = wf(b); let t0 = wf(b + 1u); let cell = wf(b + 2u);
  let cu = scene[b + 3u]; let cv = scene[b + 4u]; let count = scene[b + 5u];
  let starts = scene[b + 6u]; let list = scene[b + 7u]; let tris = scene[b + 8u];
  let i = u32(clamp(floor((s - s0) / cell), 0.0, f32(cu - 1u)));
  let j = u32(clamp(floor((t - t0) / cell), 0.0, f32(cv - 1u)));
  let begin = scene[starts + j * cu + i];
  let to = scene[starts + j * cu + i + 1u];
  let all = begin == to;
  let end = select(to, count, all);
  var best = -INF;
  var height = 0.0;
  var at = tris;
  var w = vec3f(1.0, 0.0, 0.0);
  for (var n = select(begin, 0u, all); n < end; n++) {
    let a = tris + select(scene[list + n], n, all) * ${WORDS.bendTriangle}u;
    let sa = wf(a); let ta = wf(a + 1u); let sb = wf(a + 3u); let tb = wf(a + 4u); let sc = wf(a + 6u); let tc = wf(a + 7u);
    let area = (sb - sa) * (tc - ta) - (sc - sa) * (tb - ta);
    if (abs(area) < 1e-14) { continue; }
    let b1 = ((s - sa) * (tc - ta) - (sc - sa) * (t - ta)) / area;
    let b2 = ((sb - sa) * (t - ta) - (s - sa) * (tb - ta)) / area;
    let b0 = 1.0 - b1 - b2;
    let inside = min(b0, min(b1, b2));
    if (inside <= best) { continue; }
    best = inside;
    height = b0 * wf(a + 2u) + b1 * wf(a + 5u) + b2 * wf(a + 8u);
    at = a;
    w = vec3f(b0, b1, b2);
    if (inside >= -1e-6) { break; }
  }
  w = max(w, vec3f(0.0));
  let nn = w.x * w3(at + 9u) + w.y * w3(at + 12u) + w.z * w3(at + 15u);
  let l = length(nn);
  var n = ch.n;
  if (l > 1e-20 && dot(nn / l, ch.n) >= SHADING_COS) { n = nn / l; }
  return Bent(height, n);
}

struct Surf { p: vec3f, n: vec3f }
/** A point of the chart at (s, t), lifted off its surface, and the surface's normal there (surface.ts \`onChart\`). */
fn onChart(ch: Chart, s: f32, t: f32, lift: f32) -> Surf {
  var d = ch.d + lift;
  var n = ch.n;
  if (ch.bend != NONE) {
    let bent = surfaceAt(ch, s, t);
    d += bent.h;
    n = bent.n;
  }
  return Surf(ch.u * s + ch.v * t + ch.n * d, n);
}

struct Axes { t: vec3f, b: vec3f }
fn axes(ch: Chart, n: vec3f) -> Axes {
  if (ch.bend == NONE) { return Axes(ch.u, ch.v); }
  let t = normalize(ch.u - n * dot(ch.u, n));
  return Axes(t, cross(n, t));
}

/** Ray k of a gather of \`rays\` about n: cosine-weighted, a Hammersley set turned by (rx, ry). */
fn bounceRay(k: u32, rays: u32, rx: f32, ry: f32, n: vec3f, a: Axes) -> vec3f {
  let xi = fract((f32(k) + 0.5) / f32(rays) + rx);
  let yi = fract(radical(k) + ry);
  let phi = 2.0 * PI * xi;
  let s = sqrt(yi);
  return a.t * (cos(phi) * s) + a.b * (sin(phi) * s) + n * sqrt(1.0 - yi);
}

/** Whether a point is buried under a thin overlay (worker.ts \`buried\`). */
fn buried(ch: Chart, p: vec3f, n: vec3f) -> bool {
  if (!blocked(p, n, BURIED_REACH, STOP_BOUNCE)) { return false; }
  let a = axes(ch, n);
  var open = 0u;
  for (var k = 0u; k < BURIED_RAYS; k++) {
    if (!blocked(p, bounceRay(k, BURIED_RAYS, 0.0, 0.0, n, a), BURIED_REACH, STOP_BOUNCE)) {
      open++;
      if (open > BURIED_MOST) { return false; }
    }
  }
  return true;
}

// ---- the sun ---------------------------------------------------------------------------------------------------------

fn sunReaches(p: vec3f, k: u32, n: u32) -> bool {
  let r = P.sun.w * sqrt((f32(k) + 0.5) / f32(n));
  let phi = f32(k) * GOLDEN_ANGLE;
  let d = normalize(P.sun.xyz + P.sunA.xyz * (cos(phi) * r) + P.sunB.xyz * (sin(phi) * r));
  return !blocked(p, d, 1e4, STOP_SUN);
}
fn sunVisibility(p: vec3f, rays: u32) -> f32 {
  var lit = 0u;
  for (var k = 0u; k < rays; k++) { if (sunReaches(p, k, rays)) { lit++; } }
  return f32(lit) / f32(rays);
}
fn sunProbe(j: u32, n: u32) -> u32 { return select(n - j, 0u, j == 0u); }
fn sunProbed(p: vec3f) -> bool {
  let n = P.rays2.y;
  for (var j = 0u; j < min(SUN_PROBES, n); j++) { if (sunReaches(p, sunProbe(j, n), n)) { return true; } }
  return false;
}
/** 1 reached, 0 stopped, −1 the point is buried (no vote). */
fn sunVote(ch: Chart, s: Surf, k: u32, n: u32) -> i32 {
  if (sunReaches(s.p, k, n)) { return 1; }
  return select(0, -1, buried(ch, s.p, s.n));
}

// ---- the lamps (light.ts) --------------------------------------------------------------------------------------------

fn lampF(l: u32, k: u32) -> f32 { return wf(P.bases2.x + l * ${WORDS.lamp}u + k); }
fn lampV(l: u32, k: u32) -> vec3f { return w3(P.bases2.x + l * ${WORDS.lamp}u + k); }
${BEAM_WGSL}
fn pattern(l: u32, o: vec3f) -> f32 {
  let n = lampV(l, 12u);
  if (dot(n, n) < 0.5) { return 1.0; }
  let c = dot(n, o);
  let wrap = lampF(l, 11u);
  let cone = lampF(l, 15u);
  if (cone > -1.5) { return beamPattern(c, cone, wrap); }
  return clamp((c + wrap) / (1.0 + wrap), 0.0, 1.0);
}
fn lampReach(l: u32, p: vec3f) -> f32 {
  let axis = lampV(l, 8u);
  let a = lampV(l, 0u) - axis;
  let b = 2.0 * axis;
  let t = clamp(dot(p - a, b) / max(dot(b, b), 1e-8), 0.0, 1.0);
  let tv = p - (a + b * t);
  let d = length(tv);
  let reach = lampF(l, 3u);
  if (d >= reach) { return 0.0; }
  let x = d / reach;
  let window = clamp(1.0 - x * x * x * x, 0.0, 1.0);
  return window * window * pattern(l, tv / max(d, 1e-4));
}
fn lampIrradiance(l: u32, p: vec3f, n: vec3f) -> f32 {
  let axis = lampV(l, 8u);
  let l0 = lampV(l, 0u) - axis - p;
  let l1 = lampV(l, 0u) + axis - p;
  let d0 = max(length(l0), 1e-4);
  let d1 = max(length(l1), 1e-4);
  let nl = clamp((dot(n, l0) / d0 + dot(n, l1) / d1) * 0.5, 0.0, 1.0);
  let r = lampF(l, 7u);
  return (2.0 * nl) / (d0 * d1 + dot(l0, l1) + 2.0 * r * r);
}
struct LampPoint { p: vec3f, off: vec3f }
/** Shadow ray k of \`rays\`'s point of lamp l (light.ts \`lampPoint\`). */
fn lampPoint(l: u32, k: u32, rays: u32) -> LampPoint {
  let a = (f32(k) + 0.5) / f32(rays);
  let b = fract(R2.x * f32(k));
  let c = fract(0.5 + R2.y * f32(k));
  let r = lampF(l, 7u) * select(0.0, pow(b, 1.0 / 3.0), b > 0.0);
  let z = c * 2.0 - 1.0;
  let phi = 2.0 * PI * fract(a * 7.31 + b * 3.17);
  let w = sqrt(max(0.0, 1.0 - z * z));
  return LampPoint(lampV(l, 0u) + lampV(l, 8u) * (a * 2.0 - 1.0), vec3f(r * w * cos(phi), r * w * sin(phi), r * z));
}
fn openSlot(rays: u32) -> u32 {
  if (rays == P.rays2.x) { return 0u; }
  if (rays == P.rays.y) { return 1u; }
  return 2u;
}
/** The share of lamp l's shadow rays from p that reach it (worker.ts \`lampVisibility\`); \`spread\` a flat texel's footprint. */
fn lampVisibility(l: u32, p: vec3f, rays: u32, spread: vec2f, a: Axes, ch: Chart, n: vec3f) -> f32 {
  let open = (l * ${OPEN_SLOTS}u + openSlot(rays)) * P.coarse.z;
  var lit = 0u;
  var votes = 0u;
  for (var k = 0u; k < rays; k++) {
    let lp = lampPoint(l, k, rays);
    var o = p;
    if (spread.x > 0.0) {
      o += a.t * ((fract(0.5 + FOOTPRINT.x * f32(k)) - 0.5) * spread.x) + a.b * ((fract(0.5 + FOOTPRINT.y * f32(k)) - 0.5) * spread.y);
    }
    let side = select(0u, 1u, dot(lp.off, o - lp.p) < 0.0);
    let along = select(0.0, select(1.0, -1.0, side == 1u), ((openTable[open + k] >> side) & 1u) == 1u);
    let dv = lp.p + along * lp.off - o;
    let d = length(dv);
    if (d < 0.03 || !blocked(o, dv / d, d - 0.02, STOP_LAMP)) { lit++; votes++; continue; }
    if (spread.x > 0.0 && buried(ch, o, n)) { continue; }
    votes++;
  }
  return select(0.0, f32(lit) / f32(votes), votes > 0u);
}
struct Cell { begin: u32, end: u32 }
fn nearLamps(p: vec3f) -> Cell {
  let g = P.grid;
  let dims = P.gridDims;
  let i = u32(clamp(floor((p.x - g.x) / g.w), 0.0, f32(dims.x - 1u)));
  let j = u32(clamp(floor((p.y - g.y) / g.w), 0.0, f32(dims.y - 1u)));
  let k = u32(clamp(floor((p.z - g.z) / g.w), 0.0, f32(dims.z - 1u)));
  let cell = (k * dims.y + j) * dims.x + i;
  return Cell(scene[P.bases2.y + cell], scene[P.bases2.y + cell + 1u]);
}
fn lampAt(n: u32) -> u32 { return scene[P.bases2.z + n]; }

// ---- the sky ---------------------------------------------------------------------------------------------------------

/** space-sky.ts \`addBroadField\` and \`addAirField\`, over the exterior's field in P.sky. */
fn field(d: vec3f) -> vec3f {
  let gain = P.sky[0].w;
  let toSun = P.sky[1].xyz;
  let phi = acos(clamp(dot(d, toSun), -1.0, 1.0));
  let lat = asin(clamp(dot(d, P.sky[5].xyz), -1.0, 1.0)) - P.sky[5].w;
  let width = (${f(SUN_FIELD.band.width)} + ${f(SUN_FIELD.band.flare)} * exp(-phi / (${f(SUN_FIELD.band.flareReach)} * DEG))) * DEG;
  let glow = (exp(-phi / (${f(SUN_FIELD.inner.reach)} * DEG)) * ${f(SUN_FIELD.inner.level)}
    + exp(-phi / (${f(SUN_FIELD.band.reach)} * DEG) - (lat * lat) / (width * width)) * ${f(SUN_FIELD.band.level)}) * gain;
  var out = ${v3(SKY_FIELD_TERMS.sunColor)} * glow;
  let s = vec3f(dot(d, P.sky[2].xyz), dot(d, P.sky[3].xyz), dot(d, P.sky[4].xyz));
  let across = dot(s, ${v3(GALAXY_POLE)});
  let toCore = max(dot(s, ${v3(GALAXY_CORE)}), 0.0);
  out += ${v3(SKY_FIELD_TERMS.bandGlow)} * (exp(-(across * across) / ${f(SKY_FIELD_TERMS.bandWidth ** 2)}) * (1.0 + ${f(SKY_FIELD.galaxy.core - 1)} * toCore * toCore) * gain);
  if (P.sky[1].w == 0.0) { return out; }
  let axis = P.sky[6].xyz;
  let rim = P.sky[6].w;
  let c = clamp(dot(d, axis), -1.0, 1.0);
  let above = acos(c) - rim;
  if (above <= 0.0) { return out; }
  let forward = max(dot(d, toSun), 0.0);
  let air = (exp(-above / (${f(AIR_FIELD.near.reach)} * rim)) * ${f(AIR_FIELD.near.level)} + exp(-above / (${f(AIR_FIELD.broad.reach)} * rim)) * ${f(AIR_FIELD.broad.level)})
    * (1.0 + ${f(AIR_FIELD.forward[0])} * select(0.0, pow(forward, ${f(AIR_FIELD.forward[1])}), forward > 0.0)) * gain;
  let side = d - axis * c;
  let lit = dot((side / max(length(side), 1e-6)) * cos(rim) - axis * sin(rim), P.sky[7].xyz);
  let dusk = smoothstep(-0.3, -0.02, lit);
  let day = smoothstep(0.02, 0.45, lit);
  let tint = ${v3(SKY_FIELD_TERMS.airNight)} + (${v3(SKY_FIELD_TERMS.airDusk)} - ${v3(SKY_FIELD_TERMS.airNight)}) * dusk;
  return out + (tint + (${v3(SKY_FIELD_TERMS.airDay)} - tint) * day) * air;
}
/** The sky's radiance along unit d: the room's bodies (light.ts \`sky\`), or the exterior's sky (space-sky.ts \`skyRadiance\`). */
fn sky(d: vec3f) -> vec3f {
  var nearest = INF;
  var out = vec3f(0.0);
  var met = false;
  for (var i = 0u; i < P.rays2.w; i++) {
    let c = P.bodies[i * 3u].xyz;
    let radius = P.bodies[i * 3u].w;
    let along = dot(d, c);
    let disc = radius * radius - (dot(c, c) - along * along);
    if (disc < 0.0 || along <= 0.0) { continue; }
    let hit = along - sqrt(disc);
    if (hit <= 0.0 || hit >= nearest) { continue; }
    nearest = hit;
    met = true;
    let lit = dot(d * hit - c, P.bodies[i * 3u + 1u].xyz) / radius;
    let power = P.bodies[i * 3u + 1u].w;
    out = P.bodies[i * 3u + 2u].xyz * select(0.0, select(pow(lit, power), lit, power == 1.0), lit > 0.0);
  }
  if (met || P.sunB.w == 0.0) { return out; }
  return P.sky[0].xyz + field(d);
}

// ---- what a bounce ray meets (worker.ts) ------------------------------------------------------------------------------

fn emission(tri: u32) -> vec3f { return w3(P.bases2.w + scene[P.bases.z + tri * ${WORDS.triangle}u + 5u] * ${WORDS.emission}u); }
fn triangleKind(tri: u32) -> u32 { return scene[P.bases.z + tri * ${WORDS.triangle}u + 4u]; }
/** The coarse texel a bounce ray's hit lands in, or HIT_DARK on an emitter, HIT_BACK on a back face. */
fn hitTexel(o: vec3f, d: vec3f, hit: Hit) -> i32 {
  let t = P.bases.z + hit.tri * ${WORDS.triangle}u;
  if (dot(d, w3(t)) > 0.0) { return HIT_BACK; }
  if (scene[t + 4u] != KIND_SURFACE) { return HIT_DARK; }
  let ch = chart(scene[t + 3u]);
  let p = o + d * hit.t;
  let x = u32(clamp(floor((dot(p, ch.u) - ch.coarse.z) / ch.coarse.x), 0.0, f32(ch.cw - 1u)));
  let y = u32(clamp(floor((dot(p, ch.v) - ch.coarse.w) / ch.coarse.y), 0.0, f32(ch.ch - 1u)));
  return i32(ch.cbase + y * ch.cw + x);
}
struct Radiance { rgb: vec3f, back: bool }
/** The radiance leaving a bounce ray's hit, from the coarse solution's section \`buffer\` (worker.ts \`hitRadiance\`). */
fn hitRadiance(o: vec3f, d: vec3f, hit: Hit, buffer: u32) -> Radiance {
  let texel = hitTexel(o, d, hit);
  if (texel < 0) {
    if (P.sunB.w != 0.0 && texel == HIT_DARK && triangleKind(hit.tri) == KIND_EMITTER) { return Radiance(emission(hit.tri), false); }
    return Radiance(vec3f(0.0), texel == HIT_BACK);
  }
  let n = P.coarse.x;
  let i = u32(texel) * 3u;
  let albedo = vec3f(coarse[i], coarse[i + 1u], coarse[i + 2u]);
  let direct = vec3f(coarse[3u * n + i], coarse[3u * n + i + 1u], coarse[3u * n + i + 2u]);
  let bounce = vec3f(coarse[buffer * n + i], coarse[buffer * n + i + 1u], coarse[buffer * n + i + 2u]);
  return Radiance(albedo * (direct + bounce), false);
}
/** The coarse solution's section the gather and the probes read: A (6) or B (9), in units of 3 × texels. */
fn finalSection() -> u32 { return select(6u, 9u, P.coarse.y == 1u); }

// ---- kernels ---------------------------------------------------------------------------------------------------------

struct Task { c: u32, s: f32, t: f32, a: u32, b: u32, c2: u32, d: u32, e: u32, index: u32 }
fn task(id: u32) -> Task {
  let i = P.task.x + id;
  let x = tasks[i * 2u];
  let y = tasks[i * 2u + 1u];
  return Task(x.x, bitcast<f32>(x.y), bitcast<f32>(x.z), x.w, y.x, y.y, y.z, y.w, i);
}

/** Each lamp's shadow rays' offsets: whether each stays in the open, drawn (bit 0) and turned about (bit 1). */
@compute @workgroup_size(${GROUP}) fn lampOpen(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.gridDims.w * ${OPEN_SLOTS}u) { return; }
  let l = id.x / ${OPEN_SLOTS}u;
  let slot = id.x % ${OPEN_SLOTS}u;
  let rays = select(select(1u, P.rays.y, slot == 1u), P.rays2.x, slot == 0u);
  for (var k = 0u; k < rays; k++) {
    let lp = lampPoint(l, k, rays);
    let d = length(lp.off);
    var bits = 0u;
    for (var side = 0u; side < 2u; side++) {
      let turn = select(1.0, -1.0, side == 1u);
      if (d < 1e-4 || !blocked(lp.p, turn * lp.off / d, d, STOP_LAMP)) { bits |= 1u << side; }
    }
    openTable[id.x * P.coarse.z + k] = bits;
  }
}

/** A light texel of the classification: rays out over its hemisphere (task a bit 0, state b) and whether it sees the sun (bit 1). */
@compute @workgroup_size(${GROUP}) fn classify(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.task.y) { return; }
  let k = task(id.x);
  let ch = chart(k.c);
  let s = onChart(ch, k.s, k.t, LIFT);
  var escaped = 0u;
  if ((k.a & 1u) != 0u) {
    var state = k.b;
    for (var r = 0u; r < 8u; r++) {
      let a = rnd(&state);
      let b = rnd(&state);
      let phi = 2.0 * PI * a;
      let sn = sqrt(b);
      let d = ch.u * (cos(phi) * sn) + ch.v * (sin(phi) * sn) + ch.n * sqrt(1.0 - b);
      if (!blocked(s.p, d, 1e4, STOP_BOUNCE | STOP_SUN)) { escaped++; }
    }
  }
  let probed = (k.a & 2u) != 0u && sunProbed(s.p);
  out[k.index] = escaped | select(0u, 256u, probed);
}

/** A sun cell's sample: its middle ray (a 0: 1 lit, 2 shaded, 0 buried) or its rim's rays (a 1: those reached, 65536 if buried and none did). */
@compute @workgroup_size(${GROUP}) fn sunCenter(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.task.y) { return; }
  let k = task(id.x);
  let ch = chart(k.c);
  let s = onChart(ch, k.s, k.t, LIFT);
  if (k.a == 0u) {
    if (!blocked(s.p, P.sun.xyz, 1e4, STOP_SUN)) { out[k.index] = 1u; }
    else { out[k.index] = select(2u, 0u, buried(ch, s.p, s.n)); }
    return;
  }
  let n = P.rays2.y;
  var got = 0u;
  for (var p = 1u; p < min(SUN_PROBES, n); p++) { if (sunReaches(s.p, sunProbe(p, n), n)) { got++; } }
  out[k.index] = got | select(0u, 65536u, got == 0u && buried(ch, s.p, s.n));
}

/**
 * A sun tile's texel's votes over its footprint (b its texel, m): its probe rays (a 0) or the rest of the disc's (a 1).
 * Answers rays lit + 65536 × votes.
 */
@compute @workgroup_size(${GROUP}) fn sunVotes(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.task.y) { return; }
  let k = task(id.x);
  let ch = chart(k.c);
  let texel = bitcast<f32>(k.b) * 1.5;
  let n = P.rays2.y;
  let probes = min(SUN_PROBES, n);
  let count = select(n - probes, probes, k.a == 0u);
  var lit = 0u;
  var votes = 0u;
  for (var j = 0u; j < count; j++) {
    let r = select(j + 1u, sunProbe(j, n), k.a == 0u);
    let s = onChart(ch, k.s + (fract(0.5 + R2.x * f32(r)) - 0.5) * texel, k.t + (fract(0.5 + R2.y * f32(r)) - 0.5) * texel, LIFT);
    let vote = sunVote(ch, s, r, n);
    if (vote > 0) { lit++; }
    if (vote >= 0) { votes++; }
  }
  out[k.index] = lit | (votes << 16u);
}

/**
 * A coarse texel's direct light: buried (−1), else the sun's visibility (a bit 0: the sun reaches its face; bit 1: a
 * neighbour's texel, over its footprint) and the lamps', shadowed. Answers visibility, lamps rgb.
 */
@compute @workgroup_size(${GROUP}) fn coarseDirect(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.task.y) { return; }
  let k = task(id.x);
  let ch = chart(k.c);
  let s = onChart(ch, k.s, k.t, LIFT);
  let o = k.index * ${OUT_WORDS.coarseDirect}u;
  if (buried(ch, s.p, s.n)) { put(o, -1.0); return; }
  var vis = 0.0;
  if ((k.a & 1u) != 0u) {
    if ((k.a & 2u) != 0u) {
      let rays = P.rays.x * 2u;
      var lit = 0u;
      var votes = 0u;
      for (var r = 0u; r < rays; r++) {
        let q = onChart(ch, k.s + (fract(0.5 + R2.x * f32(r)) - 0.5) * ch.coarse.x, k.t + (fract(0.5 + R2.y * f32(r)) - 0.5) * ch.coarse.y, LIFT);
        let vote = sunVote(ch, q, r, rays);
        if (vote > 0) { lit++; }
        if (vote >= 0) { votes++; }
      }
      vis = select(0.0, f32(lit) / f32(votes), votes > 0u);
    } else { vis = sunVisibility(s.p, P.rays.x); }
  }
  let a = axes(ch, s.n);
  var lamps = vec3f(0.0);
  let cell = nearLamps(s.p);
  for (var m = cell.begin; m < cell.end; m++) {
    let l = lampAt(m);
    let reach = lampReach(l, s.p);
    if (reach <= 0.0) { continue; }
    let e = reach * lampIrradiance(l, s.p, s.n);
    if (e <= 0.0) { continue; }
    lamps += lampV(l, 4u) * (e * lampVisibility(l, s.p, P.rays.y, vec2f(0.0), a, ch, s.n));
  }
  put(o, vis); put(o + 1u, lamps.x); put(o + 2u, lamps.y); put(o + 3u, lamps.z);
}

/** Marks every coarse texel as having no rays of its own; coarseRays overwrites the sampled ones. */
@compute @workgroup_size(${GROUP}) fn uncover(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.coarse.x) { return; }
  hits[id.x * P.rays.z] = HIT_UNCOVERED;
}

/** A coarse texel's bounce rays (a its rays; b, c its random turn; d its texel): what each meets, and the sky they see summed. */
@compute @workgroup_size(${GROUP}) fn coarseRays(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.task.y) { return; }
  let k = task(id.x);
  let ch = chart(k.c);
  let s = onChart(ch, k.s, k.t, LIFT);
  let a = axes(ch, s.n);
  let at = k.d * P.rays.z;
  var sum = vec3f(0.0);
  for (var r = 0u; r < k.a; r++) {
    let d = bounceRay(r, k.a, bitcast<f32>(k.b), bitcast<f32>(k.c2), s.n, a);
    let hit = trace(s.p, d, 1e4, STOP_BOUNCE, false);
    if (hit.tri != NONE) {
      let texel = hitTexel(s.p, d, hit);
      hits[at + r] = texel;
      if (P.sunB.w != 0.0 && texel == HIT_DARK && triangleKind(hit.tri) == KIND_EMITTER) { sum += emission(hit.tri); }
    } else {
      hits[at + r] = HIT_SKY;
      sum += sky(d);
    }
  }
  let i = 12u * P.coarse.x + k.d * 3u;
  coarse[i] = sum.x; coarse[i + 1u] = sum.y; coarse[i + 2u] = sum.z;
}

/** One bounce at a sampled coarse texel (a its texel, b its rays), from section task.z into task.w. */
@compute @workgroup_size(${GROUP}) fn bounce(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.task.y) { return; }
  let k = task(id.x);
  let n = P.coarse.x;
  let begin = P.task.z * n;
  let at = k.a * P.rays.z;
  let j = k.a * 3u;
  var sum = vec3f(coarse[12u * n + j], coarse[12u * n + j + 1u], coarse[12u * n + j + 2u]);
  for (var r = 0u; r < k.b; r++) {
    let texel = hits[at + r];
    if (texel < 0) { continue; }
    let q = u32(texel) * 3u;
    sum += vec3f(coarse[q], coarse[q + 1u], coarse[q + 2u])
      * (vec3f(coarse[3u * n + q], coarse[3u * n + q + 1u], coarse[3u * n + q + 2u]) + vec3f(coarse[begin + q], coarse[begin + q + 1u], coarse[begin + q + 2u]));
  }
  let to = P.task.w * n + j;
  sum /= f32(k.b);
  coarse[to] = sum.x; coarse[to + 1u] = sum.y; coarse[to + 2u] = sum.z;
}

/** One pass of the coarse texels' fill (surface.ts \`fillPasses\`) in section task.z: each target the mean of its sources. */
@compute @workgroup_size(${GROUP}) fn fill(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.task.y) { return; }
  let e = (P.task.x + id.x) * 10u;
  let section = P.task.z * P.coarse.x;
  let count = fills[e + 1u];
  var sum = vec3f(0.0);
  for (var m = 0u; m < count; m++) {
    let q = section + fills[e + 2u + m] * 3u;
    sum += vec3f(coarse[q], coarse[q + 1u], coarse[q + 2u]);
  }
  let t = section + fills[e] * 3u;
  sum /= f32(count);
  coarse[t] = sum.x; coarse[t + 1u] = sum.y; coarse[t + 2u] = sum.z;
}

/**
 * A light texel (a bit 0: it faces no room; bit 1: flat; b, c its gather's random turn): buried (−1), else its lamps
 * (rgb, their direction and luminance) and its gather over the coarse solution (rgb, direction).
 */
@compute @workgroup_size(${GROUP}) fn light(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.task.y) { return; }
  let k = task(id.x);
  let ch = chart(k.c);
  let s = onChart(ch, k.s, k.t, LIFT);
  let o = k.index * ${OUT_WORDS.light}u;
  if (buried(ch, s.p, s.n)) { put(o, -1.0); return; }
  let outside = (k.a & 1u) != 0u;
  let flat = (k.a & 2u) != 0u;
  let rays = select(P.rays.w, max(4u, P.rays.w >> 4u), outside);
  let lampRays = select(P.rays2.x, 1u, outside);
  let a = axes(ch, s.n);
  var lamps = vec3f(0.0);
  var toward = vec3f(0.0);
  var total = 0.0;
  let cell = nearLamps(s.p);
  for (var m = cell.begin; m < cell.end; m++) {
    let l = lampAt(m);
    let reach = lampReach(l, s.p);
    if (reach <= 0.0) { continue; }
    let e = reach * lampIrradiance(l, s.p, s.n);
    if (e <= 0.0) { continue; }
    let color = lampV(l, 4u);
    let lum0 = e * dot(LUM, color);
    var f = 0.0;
    if (flat && lum0 >= FAINT) { f = e * lampVisibility(l, s.p, lampRays, FOOTPRINT_TEXELS * ch.light, a, ch, s.n); }
    else { f = e * lampVisibility(l, s.p, select(lampRays, 1u, lum0 < FAINT), vec2f(0.0), a, ch, s.n); }
    if (f <= 0.0) { continue; }
    lamps += color * f;
    let lum = f * dot(LUM, color);
    total += lum;
    let tv = lampV(l, 0u) - s.p;
    let td = length(tv);
    toward += select(tv, tv / td, td > 0.0) * lum;
  }
  let rx = bitcast<f32>(k.b);
  let ry = bitcast<f32>(k.c2);
  let section = finalSection();
  var gathered = vec3f(0.0);
  var dir = vec3f(0.0);
  for (var r = 0u; r < rays; r++) {
    let d = bounceRay(r, rays, rx, ry, s.n, a);
    let hit = trace(s.p, d, 1e4, STOP_BOUNCE, false);
    var rgb = vec3f(0.0);
    if (hit.tri != NONE) { rgb = hitRadiance(s.p, d, hit, section).rgb; } else { rgb = sky(d); }
    gathered += rgb;
    dir += d * dot(LUM, rgb);
  }
  gathered /= f32(rays);
  dir /= f32(rays);
  put(o, 1.0);
  put(o + 1u, lamps.x); put(o + 2u, lamps.y); put(o + 3u, lamps.z);
  put(o + 4u, toward.x); put(o + 5u, toward.y); put(o + 6u, toward.z); put(o + 7u, total);
  put(o + 8u, gathered.x); put(o + 9u, gathered.y); put(o + 10u, gathered.z);
  put(o + 11u, dir.x); put(o + 12u, dir.y); put(o + 13u, dir.z);
}

fn probeDir(k: u32, rays: u32, rot: f32) -> vec3f {
  let phi = 2.0 * PI * fract(f32(k) * 0.6180339887) + rot;
  let c = 1.0 - f32(2u * k + 1u) / f32(rays);
  let s = sqrt(max(0.0, 1.0 - c * c));
  return vec3f(cos(phi) * s, sin(phi) * s, c);
}
struct Traced { back: u32, misses: u32 }
/** A probe's rays from x into its scratch (radiance, signed distance: negative a back face). */
fn probeTrace(slot: u32, x: vec3f, rays: u32, rot: f32) -> Traced {
  var back = 0u;
  var misses = 0u;
  let section = finalSection();
  for (var k = 0u; k < rays; k++) {
    let d = probeDir(k, rays, rot);
    let hit = trace(x, d, 1e4, STOP_BOUNCE, false);
    var value = vec4f(0.0);
    if (hit.tri == NONE) {
      misses++;
      value = vec4f(sky(d), 1e4);
    } else {
      let r = hitRadiance(x, d, hit, section);
      if (r.back) { back++; value = vec4f(r.rgb, -hit.t); } else { value = vec4f(r.rgb, hit.t); }
    }
    probeRays[probeBase(slot) + k] = value;
  }
  return Traced(back, misses);
}

/** A probe (a its grid point): relocated out of geometry (worker.ts \`probe\`), its rays kept; its record and the lamps it sees. */
@compute @workgroup_size(${GROUP}) fn probe(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.task.y) { return; }
  let k = task(id.x);
  let index = k.c;
  let counts = P.probeCounts.xyz;
  let g = vec3u(index % counts.x, (index / counts.x) % counts.y, index / (counts.x * counts.y));
  let spacing = P.probe.w;
  let home = P.probe.xyz + vec3f(g) * spacing;
  let rays = P.rays2.z;
  var state = seedOf(30u, index, 0u);
  let rot = rnd(&state) * 2.0 * PI;
  var offset = vec3f(0.0);
  let share = P.misc.x;
  for (var step = 0u; step < 4u; step++) {
    let traced = probeTrace(k.index, home + offset, rays, rot);
    var back = INF; var backRay = 0u; var front = INF; var frontRay = 0u;
    for (var r = 0u; r < rays; r++) {
      let t = probeRays[probeBase(k.index) + r].w;
      if (t < 0.0 && -t < back) { back = -t; backRay = r; }
      if (t > 0.0 && t < front) { front = t; frontRay = r; }
    }
    var moved = offset;
    if (f32(traced.back) > share * f32(rays)) { moved = offset + probeDir(backRay, rays, rot) * (back + 0.3); }
    else if (front < 0.3) { moved = offset - probeDir(frontRay, rays, rot) * (0.3 - front); }
    else { break; }
    if (length(moved) / spacing >= 0.45) { break; }
    offset = moved;
  }
  let traced = probeTrace(k.index, home + offset, rays, rot);
  let inside = (scene[k.a + (index >> 5u)] >> (index & 31u)) & 1u;
  var buriedShare = f32(traced.back) / (share * f32(rays));
  if (inside == 0u) { buriedShare = max(buriedShare, f32(traced.misses) / (0.35 * f32(rays))); }
  let o = k.index * ${OUT_WORDS.probe}u;
  put(o, offset.x); put(o + 1u, offset.y); put(o + 2u, offset.z); put(o + 3u, min(buriedShare, 2.0));
  let x = home + offset;
  // The lamps it sees, each shadowed once: their shares after its rays.
  let cell = nearLamps(x);
  let none = Chart(vec3f(0.0), 0.0, vec3f(0.0), 0u, vec3f(0.0), 0u, vec4f(0.0), 0u, 0u, 0u, NONE, vec2f(0.0));
  for (var m = cell.begin; m < cell.end; m++) {
    let l = lampAt(m);
    let reach = lampReach(l, x);
    var seen = 0.0;
    if (reach > 0.0) { seen = reach * lampVisibility(l, x, P.rays2.x, vec2f(0.0), Axes(vec3f(0.0), vec3f(0.0)), none, vec3f(0.0)); }
    probeRays[probeBase(k.index) + rays + (m - cell.begin)] = vec4f(seen, 0.0, 0.0, 0.0);
  }
}

fn octDirection(x: u32, y: u32, n: u32) -> vec3f {
  let e = (vec2f(f32(x), f32(y)) + 0.5) / f32(n) * 2.0 - 1.0;
  let z = 1.0 - abs(e.x) - abs(e.y);
  let t = max(-z, 0.0);
  let v = vec3f(e.x + select(t, -t, e.x >= 0.0), e.y + select(t, -t, e.y >= 0.0), z);
  return normalize(v);
}

/** A probe's map texel (task.z its first probe slot): irradiance texels 0–63, distance texels 64–207. */
@compute @workgroup_size(${GROUP}) fn probeMaps(@builtin(global_invocation_id) id: vec3u) {
  let slot = id.x / 208u;
  let texel = id.x % 208u;
  if (slot >= P.task.y) { return; }
  let k = task(slot);
  let rays = P.rays2.z;
  let base = probeBase(k.index);
  let o = k.index * ${OUT_WORDS.probe}u;
  let offset = vec3f(bitcast<f32>(out[o]), bitcast<f32>(out[o + 1u]), bitcast<f32>(out[o + 2u]));
  let index = k.c;
  let counts = P.probeCounts.xyz;
  let g = vec3u(index % counts.x, (index / counts.x) % counts.y, index / (counts.x * counts.y));
  let x = P.probe.xyz + vec3f(g) * P.probe.w + offset;
  var state = seedOf(30u, index, 0u);
  let rot = rnd(&state) * 2.0 * PI;
  if (texel < 64u) {
    let d = octDirection(texel % 8u, texel / 8u, 8u);
    var sum = vec3f(0.0);
    var weights = 0.0;
    for (var r = 0u; r < rays; r++) {
      let ray = probeRays[base + r];
      let w = select(max(dot(d, probeDir(r, rays, rot)), 0.0), 0.0, ray.w < 0.0);
      sum += ray.xyz * w;
      weights += w;
    }
    sum /= max(weights, 1e-4);
    let cell = nearLamps(x);
    for (var m = cell.begin; m < cell.end; m++) {
      let share = probeRays[base + rays + (m - cell.begin)].x;
      if (share <= 0.0) { continue; }
      let l = lampAt(m);
      sum += lampV(l, 4u) * (share * lampIrradiance(l, x, d));
    }
    let at = o + 8u + texel * 3u;
    put(at, sum.x); put(at + 1u, sum.y); put(at + 2u, sum.z);
    return;
  }
  let t = texel - 64u;
  let d = octDirection(t % 12u, t / 12u, 12u);
  let far = P.probe.w * 1.5;
  var m1 = 0.0;
  var m2 = 0.0;
  var weights = 0.0;
  for (var r = 0u; r < rays; r++) {
    let c = max(dot(d, probeDir(r, rays, rot)), 0.0);
    let w = select(0.0, pow(c, 50.0), c > 0.0);
    let distance = min(abs(probeRays[base + r].w), far);
    m1 += distance * w;
    m2 += distance * distance * w;
    weights += w;
  }
  let at = o + 8u + 192u + t * 2u;
  put(at, m1 / max(weights, 1e-4)); put(at + 1u, m2 / max(weights, 1e-4));
}

// ---- the rooms' maps (room-map.ts) -----------------------------------------------------------------------------------

/** The unit direction at octahedral coordinates e (−1…1), as the engine's maps hold theirs (gi-common.ts giOctDecode). */
fn octDecode(e: vec2f) -> vec3f {
  let z = 1.0 - abs(e.x) - abs(e.y);
  let t = max(-z, 0.0);
  return normalize(vec3f(e.x + select(t, -t, e.x >= 0.0), e.y + select(t, -t, e.y >= 0.0), z));
}

/**
 * What a room shows along d from x: the coarse solution's light where the ray lands, a glowing face as it shows (a
 * lamp's, a screen's), the sky through the glazing; a face met from behind is passed through.
 */
fn seenAlong(x: vec3f, d: vec3f) -> vec3f {
  let section = finalSection();
  var o = x;
  for (var step = 0u; step < 4u; step++) {
    let hit = trace(o, d, 1e4, STOP_BOUNCE, false);
    if (hit.tri == NONE) { return sky(d); }
    let texel = hitTexel(o, d, hit);
    if (texel == HIT_BACK) { o += d * (hit.t + 0.01); continue; }
    if (texel == HIT_DARK) { return select(vec3f(0.0), emission(hit.tri), triangleKind(hit.tri) == KIND_EMITTER); }
    return hitRadiance(o, d, hit, section).rgb;
  }
  return vec3f(0.0);
}

/** A room map's texel (a its texel, b the map's side; s, t and c the point it is seen from): the mean of rays across it. */
@compute @workgroup_size(${GROUP}) fn roomMap(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.task.y) { return; }
  let k = task(id.x);
  let x = vec3f(k.s, k.t, bitcast<f32>(k.c2));
  let corner = vec2f(f32(k.a % k.b), f32(k.a / k.b));
  var sum = vec3f(0.0);
  for (var r = 0u; r < ${ROOM_MAP_RAYS}u; r++) {
    let e = (corner + fract(vec2f(0.5) + R2 * f32(r))) / f32(k.b) * 2.0 - 1.0;
    sum += seenAlong(x, octDecode(e));
  }
  sum /= ${ROOM_MAP_RAYS}.0;
  let o = k.index * ${OUT_WORDS.roomMap}u;
  put(o, sum.x); put(o + 1u, sum.y); put(o + 2u, sum.z);
}
`;

/** Every kernel's entry point. */
export const KERNELS = ["lampOpen", "classify", "sunCenter", "sunVotes", "coarseDirect", "uncover", "coarseRays", "bounce", "fill", "light", "probe", "probeMaps", "roomMap"] as const;
/** The bindings after the uniform, in order (gpu.ts `module`). */
export const BINDINGS = ["scene", "tasks", "out", "coarse", "hits", "open", "probeRays", "fills"] as const;
export const LAYOUT = ["read", "read", "storage", "storage", "storage", "storage", "storage", "read"] as const;
