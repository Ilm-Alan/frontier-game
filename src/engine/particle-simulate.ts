// The particles' simulation: the pool's layout and flags shared with the draw (`particle common`), and the compute pass
// that spawns bursts, steps and culls every live particle and sorts the blended ones (`particle simulate`).
import { scanModule } from "./scan";
import { gbufferModule } from "./gbuffer";
import { wgsl } from "./shader";
import { viewModule } from "./wgsl";

/** The pool: every particle alive at once. 64 bytes each. */
export const CAPACITY = 1 << 16;
export const PARTICLE_BYTES = 64;
/** Distance bins of the blended particles' sort, far to near over DEPTH_RANGE metres (logarithmic). */
export const BINS = 1024;
const DEPTH_RANGE = [0.2, 200] as const;

/** A look's flags (Kind.sheet.w). */
export const FLAGS = { lit: 1, add: 2, collide: 4, dieOnHit: 8, dot: 16, streak: 32, randomFrame: 64, stretch: 128, chip: 256 } as const;
/** A burst's flag (Spawn.flags): launch outward from the spawn sphere's centre. */
export const SPAWN_RADIAL = 1;

export const commonModule = wgsl("particle common", /* wgsl */ `
struct Particle {
  position: vec3f, age: f32,
  velocity: vec3f, life: f32,           // life 0: a free slot
  tint: vec3f, size: f32,
  kind: u32, seed: u32, rotation: f32, spin: f32,
}
struct Kind {
  color0: vec4f, color1: vec4f, color2: vec4f,
  size: vec4f,     // start, end, ease exponent, stretch seconds
  motion: vec4f,   // drag, gravity, turbulence, turbulence frequency
  bounce: vec4f,   // restitution, friction, soft metres, colour mid
  sheet: vec4f,    // layer, first frame, frames, flags
  light: vec4f,    // scattering anisotropy, glow, fade in, fade out
}
const F_LIT = ${FLAGS.lit}u;
const F_ADD = ${FLAGS.add}u;
const F_COLLIDE = ${FLAGS.collide}u;
const F_DIE_ON_HIT = ${FLAGS.dieOnHit}u;
const F_DOT = ${FLAGS.dot}u;
const F_STREAK = ${FLAGS.streak}u;
const F_CHIP = ${FLAGS.chip}u;
const F_RANDOM_FRAME = ${FLAGS.randomFrame}u;
const F_STRETCH = ${FLAGS.stretch}u;

fn kindFlags(k: Kind) -> u32 { return u32(k.sheet.w); }
/** Size (half-extent, metres) at life share t. */
fn particleSize(k: Kind, p: Particle, t: f32) -> f32 { return mix(k.size.x, k.size.y, pow(t, k.size.z)) * p.size; }
`);

export const simulateModule = wgsl("particle simulate", /* wgsl */ `
// shift: the floating origin's move this frame (space.ts), taken off every particle's position.
struct Params { dt: f32, time: f32, spawns: u32, emitted: u32, shift: vec4f }
struct Spawn {
  position: vec3f, first: u32,
  direction: vec3f, cone: f32,
  velocity: vec3f, radius: f32,
  line: vec3f, delay: f32,
  box: vec3f, kind: u32,                // kind in the low byte, opacity (0–255) in the next
  tint: vec3f, seed: u32,
  speed: vec2f, life: vec2f,
  size: vec2f, spin: f32, flags: u32,
}
struct Counters { dead: atomic<i32>, alpha: atomic<u32>, pad0: u32, pad1: u32, bins: array<atomic<u32>, ${BINS}> }

@group(1) @binding(0) var<uniform> params: Params;
@group(1) @binding(1) var<storage, read_write> particles: array<Particle>;
@group(1) @binding(2) var<storage, read> kinds: array<Kind>;
@group(1) @binding(3) var<storage, read_write> dead: array<u32>;
@group(1) @binding(4) var<storage, read_write> counters: Counters;
@group(1) @binding(5) var<storage, read> spawns: array<Spawn>;
@group(1) @binding(6) var<storage, read_write> args: array<atomic<u32>, 12>;
@group(1) @binding(7) var<storage, read_write> addList: array<u32>;
@group(1) @binding(8) var<storage, read_write> unsorted: array<u32>;
@group(1) @binding(9) var<storage, read_write> sorted: array<u32>;
@group(1) @binding(10) var sceneDepth: texture_depth_2d;
@group(1) @binding(11) var sceneGbuffer: texture_2d_array<u32>;

fn pcg(v: u32) -> u32 {
  let state = v * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
fn random(state: ptr<function, u32>) -> f32 {
  *state = pcg(*state);
  return f32(*state >> 8u) / 16777216.0;
}

/** Any unit vector within \`cone\` radians of \`axis\` (a zero axis: every way). */
fn inCone(axis: vec3f, cone: f32, state: ptr<function, u32>) -> vec3f {
  let hasAxis = dot(axis, axis) > 1e-8;
  let spread = select(3.14159265, cone, hasAxis);
  let z = 1.0 - random(state) * (1.0 - cos(spread));
  let phi = random(state) * 6.2831853;
  let s = sqrt(max(0.0, 1.0 - z * z));
  let local = vec3f(s * cos(phi), s * sin(phi), z);
  if (!hasAxis) { return local; }
  let n = normalize(axis);
  let a = normalize(cross(n, select(vec3f(0.0, 0.0, 1.0), vec3f(0.0, 1.0, 0.0), abs(n.y) < 0.9)));
  let b = cross(n, a);
  return a * local.x + b * local.y + n * local.z;
}

@compute @workgroup_size(64)
fn emit(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.emitted) { return; }
  // The burst this particle belongs to: the last whose first index is at or before it.
  var lo = 0u;
  var hi = params.spawns - 1u;
  while (lo < hi) {
    let mid = (lo + hi + 1u) / 2u;
    if (spawns[mid].first <= i) { lo = mid; } else { hi = mid - 1u; }
  }
  let s = spawns[lo];
  // A free slot off the stack; a full pool drops the particle.
  let free = atomicSub(&counters.dead, 1);
  if (free <= 0) { atomicAdd(&counters.dead, 1); return; }
  let slot = dead[u32(free - 1)];
  var state = pcg(s.seed ^ pcg(i - s.first + 0x9e3779b9u));
  var offset = vec3f(0.0);
  if (s.radius > 0.0) { offset = inCone(vec3f(0.0), 0.0, &state) * s.radius * pow(random(&state), 0.3333); }
  var position = s.position + offset + s.line * random(&state);
  position += s.box * (vec3f(random(&state), random(&state), random(&state)) * 2.0 - 1.0);
  var heading = inCone(s.direction, s.cone, &state);
  if ((s.flags & ${SPAWN_RADIAL}u) != 0u && dot(offset, offset) > 1e-8) { heading = normalize(offset); }
  var p: Particle;
  // Spawned in this frame's coordinates: the step that follows takes the origin's move off, so put it back first.
  p.position = position + params.shift.xyz;
  // Held back by its delay: it waits, unseen and unmoved, at a negative age.
  p.age = -s.delay;
  p.velocity = s.velocity + heading * mix(s.speed.x, s.speed.y, random(&state));
  p.life = max(mix(s.life.x, s.life.y, random(&state)), 1e-3);
  p.tint = s.tint;
  p.size = mix(s.size.x, s.size.y, random(&state));
  p.kind = s.kind;
  p.seed = state;
  p.rotation = random(&state) * 6.2831853;
  p.spin = (random(&state) * 2.0 - 1.0) * s.spin;
  particles[slot] = p;
}

/**
 * Curl of a vector potential built from products of sines at two scales: divergence-free by construction, so smoke
 * swirls and curls without bunching up or thinning out. About unit magnitude.
 */
fn curlOctave(p: vec3f, f: f32, t: f32) -> vec3f {
  let a = f * p;
  let b = 1.3 * f * p;
  let sy = sin(a.y + t); let cy = cos(a.y + t);
  let sz = sin(a.z + 1.7 * t); let cz = cos(a.z + 1.7 * t);
  let sx = sin(a.x + 2.3 * t); let cx = cos(a.x + 2.3 * t);
  let sbz = sin(b.z + 0.5); let cbz = cos(b.z + 0.5);
  let sbx = sin(b.x + 1.1); let cbx = cos(b.x + 1.1);
  let sby = sin(b.y + 2.9); let cby = cos(b.y + 2.9);
  // psi = (sy·cbz, sz·cbx, sx·cby); curl = (dψz/dy − dψy/dz, dψx/dz − dψz/dx, dψy/dx − dψx/dy), over f.
  return vec3f(
    -sx * sby * 1.3 - cz * cbx,
    -sy * sbz * 1.3 - cx * cby,
    -sz * sbx * 1.3 - cy * cbz,
  );
}
fn curl(p: vec3f, t: f32) -> vec3f {
  // The finer octave in a reflected frame (q = R p, R its own inverse); turned back by R it stays divergence-free.
  let q = vec3f(p.x * 0.6 + p.z * 0.8, p.y, p.x * 0.8 - p.z * 0.6);
  let u = curlOctave(q, 2.3, t * 1.1);
  return 0.6 * curlOctave(p, 1.0, t * 0.7) + 0.35 * vec3f(u.x * 0.6 + u.z * 0.8, u.y, u.x * 0.8 - u.z * 0.6);
}

/**
 * Bounces a particle moving to \`x\` off what the depth buffer shows there: when it has just passed behind the visible
 * surface (by no more than it could travel in a step, plus a margin), it is set back on the surface and its velocity
 * reflected about the G-buffer's normal. Off screen nothing stops it.
 */
fn collide(x: ptr<function, vec3f>, v: ptr<function, vec3f>, k: Kind) -> bool {
  let clip = view.viewProjNoJitter * vec4f(*x, 1.0);
  if (clip.w <= view.projection.z) { return false; }
  let ndc = clip.xy / clip.w;
  if (any(abs(ndc) >= vec2f(1.0))) { return false; }
  let pixel = vec2i((ndc * vec2f(0.5, -0.5) + 0.5) * view.size.xy);
  let depth = textureLoad(sceneDepth, pixel, 0);
  if (depth <= 0.0) { return false; }
  let surface = view.projection.z / depth;
  let behind = clip.w - surface;
  if (behind <= 0.0 || behind > 0.25 + length(*v) * params.dt * 2.0) { return false; }
  let n = gbufferNormal(sceneGbuffer, pixel).xyz;
  if (dot(n, n) < 0.5) { return false; }
  let eye = view.eye.xyz;
  *x = eye + (*x - eye) * (surface / clip.w) + n * 0.01;
  let vn = dot(*v, n);
  if (vn < 0.0) { *v = (*v - vn * n) * (1.0 - k.bounce.y) - vn * n * k.bounce.x; }
  return true;
}

@compute @workgroup_size(64)
fn simulate(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= ${CAPACITY}u) { return; }
  let life = particles[i].life;
  if (life <= 0.0) { return; }
  var p = particles[i];
  p.position -= params.shift.xyz;
  let dt = params.dt;
  p.age += dt;
  if (p.age < 0.0) {
    particles[i].age = p.age;
    particles[i].position = p.position;
    return;
  }
  let k = kinds[p.kind & 0xffu];
  let flags = kindFlags(k);
  if (p.age >= p.life) {
    particles[i].life = 0.0;
    dead[u32(atomicAdd(&counters.dead, 1))] = i;
    return;
  }
  var v = p.velocity;
  v.y -= k.motion.y * dt;
  if (k.motion.z > 0.0) { v += curl(p.position * k.motion.w, params.time) * k.motion.z * dt; }
  v *= exp(-k.motion.x * dt);
  var x = p.position + v * dt;
  if ((flags & F_COLLIDE) != 0u && dt > 0.0 && collide(&x, &v, k) && (flags & F_DIE_ON_HIT) != 0u) { p.life = p.age; }
  p.position = x;
  p.velocity = v;
  particles[i] = p;

  // Listed for drawing only where the view can see it.
  let t = p.age / p.life;
  let reach = particleSize(k, p, t) * 1.5 + length(v) * k.size.w;
  for (var plane = 0u; plane < 6u; plane++) {
    if (dot(view.planes[plane].xyz, x) + view.planes[plane].w < -reach) { return; }
  }
  if ((flags & F_ADD) != 0u) {
    addList[atomicAdd(&args[1], 1u)] = i;
    return;
  }
  let distance01 = log2(max(dot(x - view.eye.xyz, view.forward.xyz), ${DEPTH_RANGE[0]}) / ${DEPTH_RANGE[0]}) / ${Math.log2(DEPTH_RANGE[1] / DEPTH_RANGE[0]).toFixed(6)};
  let bin = ${BINS - 1}u - min(u32(clamp(distance01, 0.0, 1.0) * ${BINS}.0), ${BINS - 1}u);
  atomicAdd(&counters.bins[bin], 1u);
  unsorted[atomicAdd(&counters.alpha, 1u)] = i | (bin << 16u);
}

/** The blended particles' bins turned into their first places in the sorted list (far bins first; scan.ts). */
@compute @workgroup_size(256)
fn prefix(@builtin(local_invocation_index) t: u32) {
  var local: array<u32, ${BINS / 256}>;
  var total = 0u;
  for (var j = 0u; j < ${BINS / 256}u; j++) {
    local[j] = atomicLoad(&counters.bins[t * ${BINS / 256}u + j]);
    total += local[j];
  }
  var run = scanExclusive(total, t, 256u).x;
  for (var j = 0u; j < ${BINS / 256}u; j++) {
    atomicStore(&counters.bins[t * ${BINS / 256}u + j], run);
    run += local[j];
  }
  if (t == 0u) {
    let count = atomicLoad(&counters.alpha);
    atomicStore(&args[5], count);
    atomicStore(&args[8], (count + 63u) / 64u);
  }
}

@compute @workgroup_size(64)
fn scatter(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= atomicLoad(&counters.alpha)) { return; }
  let key = unsorted[id.x];
  sorted[atomicAdd(&counters.bins[key >> 16u], 1u)] = key & 0xffffu;
}

/** Frees every slot (a cut: the particles of the last place are gone). */
@compute @workgroup_size(64)
fn reset(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= ${CAPACITY}u) { return; }
  particles[id.x].life = 0.0;
  dead[id.x] = id.x;
  if (id.x == 0u) { atomicStore(&counters.dead, ${CAPACITY}); }
}
`, [viewModule, commonModule, scanModule, gbufferModule]);