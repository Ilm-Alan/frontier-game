// The particles' draw: camera-facing or velocity-stretched quads in the forward pass, faded where they meet the scene's
// depth, lit ones by the sun through the static shadow map and the probes (`particle draw`); an unlit one's light, and a
// lit one's own glow, in display terms (forward.ts `unlitModule`).
import { particleShapeModule, unlitModule } from "./forward";
import { giSampleModule } from "./gi";
import { commonModule } from "./particle-simulate";
import { wgsl } from "./shader";
import { lightModule, viewModule } from "./wgsl";

export const drawModule = wgsl("particle draw", /* wgsl */ `
@group(1) @binding(0) var<storage, read> particles: array<Particle>;
@group(1) @binding(1) var<storage, read> kinds: array<Kind>;
@group(1) @binding(2) var<storage, read> order: array<u32>;
@group(1) @binding(3) var fxTex: texture_2d_array<f32>;
@group(1) @binding(4) var fxSampler: sampler;
@group(1) @binding(5) var sceneDepth: texture_depth_2d;
@group(2) @binding(0) var<uniform> light: Light;
@group(2) @binding(1) var staticShadow: texture_depth_2d;
@group(2) @binding(2) var shadowCompare: sampler_comparison;

struct Out {
  @builtin(position) position: vec4f,
  @location(0) local: vec2f,
  @location(1) color: vec4f,
  @location(2) @interpolate(flat) look: vec4u,   // flags, layer, soft (f32 bits)
  @location(3) distance: f32,
  /** Its flipbook frame's cell (column, row) in the 4 × 4 sheet. */
  @location(4) @interpolate(flat) cell: vec2f,
}

/** The sun's visibility at p through the static map at its strength (1 outside it). */
fn sunVisibility(p: vec3f) -> f32 {
  let clip = light.staticShadow * vec4f(p, 1.0);
  let uv = clip.xy * vec2f(0.5, -0.5) + 0.5;
  if (all(uv > vec2f(0.0)) && all(uv < vec2f(1.0)) && clip.z > 0.0 && clip.z < 1.0) {
    return mix(1.0, textureSampleCompareLevel(staticShadow, shadowCompare, uv, clip.z), light.staticStrength.x);
  }
  return 1.0;
}

@vertex
fn vs(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> Out {
  let slot = order[instance];
  let p = particles[slot];
  let k = kinds[p.kind & 0xffu];
  let flags = kindFlags(k);
  let t = clamp(p.age / p.life, 0.0, 1.0);
  let corner = vec2f(f32(vertex & 1u), f32(vertex >> 1u)) * 2.0 - 1.0;
  let size = particleSize(k, p, t);
  let right = vec3f(view.view[0].x, view.view[1].x, view.view[2].x);
  let up = vec3f(view.view[0].y, view.view[1].y, view.view[2].y);
  let toEye = normalize(view.eye.xyz - p.position);
  var across: vec3f;
  var along: vec3f;
  var halfWidth = size;
  var halfLength = size;
  var center = p.position;
  let speed = length(p.velocity);
  if ((flags & F_STRETCH) != 0u && speed > 1e-3) {
    // Laid along its flight and turned to face the eye about it, its head at the particle, its tail behind.
    along = p.velocity / speed;
    across = cross(along, toEye);
    let l = length(across);
    across = select(right, across / l, l > 1e-3);
    halfLength = size + speed * k.size.w * 0.5;
    center = p.position - along * (halfLength - size);
  } else {
    let angle = p.rotation + p.spin * p.age;
    let c = cos(angle); let s = sin(angle);
    across = right * c + up * s;
    along = up * c - right * s;
  }
  let world = center + across * corner.x * halfWidth + along * corner.y * halfLength;

  // Colour over life, with its fades.
  let mid = k.bounce.w;
  var color = select(mix(k.color1, k.color2, (t - mid) / max(1.0 - mid, 1e-3)), mix(k.color0, k.color1, t / max(mid, 1e-3)), t < mid);
  color = vec4f(color.rgb * p.tint, color.a * f32((p.kind >> 8u) & 0xffu) / 255.0);
  if (k.light.z > 0.0) { color.a *= clamp(t / k.light.z, 0.0, 1.0); }
  if (k.light.w > 0.0) { color.a *= clamp((1.0 - t) / k.light.w, 0.0, 1.0); }
  if ((flags & F_LIT) != 0u) {
    // A puff is lit as a rough ball: each corner's normal leans out from the middle toward the eye, so the sun side
    // is brighter; light through it scatters forward (Henyey–Greenstein, 1 when isotropic) toward an eye facing the sun.
    let n = normalize((across * corner.x + along * corner.y) * 0.75 + toEye * 0.65);
    let L = light.sunDir.xyz;
    let g = k.light.x;
    let cosine = dot(-L, toEye);
    let phase = (1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * cosine, 1e-4), 1.5);
    let wrap = clamp(dot(n, L) * 0.5 + 0.5, 0.0, 1.0);
    let sun = surfaceLook(p.position, vec3f(0.0)).sun * sunVisibility(p.position) * (0.35 * wrap + 0.25 * phase);
    color = vec4f(color.rgb * (sun + giIrradianceAt(p.position, n, toEye) + k.light.y / light.params.x), color.a);
  }
  var frame = k.sheet.y;
  if ((flags & F_RANDOM_FRAME) != 0u) { frame += floor(f32(p.seed & 0xffffu) / 65536.0 * k.sheet.z); }
  else { frame += min(floor(t * k.sheet.z), k.sheet.z - 1.0); }
  var out: Out;
  let clip = view.viewProj * vec4f(world, 1.0);
  out.position = clip;
  out.cell = vec2f(frame % 4.0, floor(frame / 4.0));
  out.local = corner;
  out.color = color;
  out.look = vec4u(flags, u32(k.sheet.x), bitcast<u32>(k.bounce.z), bitcast<u32>(select(k.light.y, 0.0, (flags & F_LIT) != 0u)));
  out.distance = clip.w;
  return out;
}

@fragment
fn fs(in: Out) -> @location(0) vec4f {
  // A texel in from the cell's sides, as effects.ts cellUv, so the neighbouring frames never bleed in. Sampled before
  // any branch: implicit derivatives need uniform control flow.
  let inset = 4.0 / f32(textureDimensions(fxTex).x);
  let uv = (in.cell + mix(vec2f(inset), vec2f(1.0 - inset), in.local * vec2f(0.5, -0.5) + 0.5)) / 4.0;
  let texel = textureSample(fxTex, fxSampler, uv, i32(in.look.y));
  let flags = in.look.x;
  var cover = texel;
  if ((flags & F_DOT) != 0u) {
    let r = 1.0 - dot(in.local, in.local);
    let a = max(r, 0.0) * max(r, 0.0);
    cover = vec4f(a, a, a, a);
  } else if ((flags & F_STREAK) != 0u) {
    let a = streakCover(in.local);
    cover = vec4f(a, a, a, a);
  } else if ((flags & F_CHIP) != 0u) {
    let a = chipCover(in.local);
    cover = vec4f(a, a, a, a);
  }
  // Soft against the scene behind it, and against the eye.
  let depth = textureLoad(sceneDepth, vec2i(in.position.xy), 0);
  let scene = select(1e6, view.projection.z / depth, depth > 0.0);
  let soft = clamp((scene - in.distance) / bitcast<f32>(in.look.z), 0.0, 1.0) * clamp((in.distance - view.projection.z - 0.15) / 0.6, 0.0, 1.0);
  let alpha = in.color.a * soft;
  // Premultiplied: a sheet's texel already is (its rgb carries its coverage). Added particles' colour ignores alpha,
  // which carries their cover; fire adds its glow share and blends the rest. An unlit particle's colour is display
  // light, eased under the shoulder.
  let blended = cover.a * alpha * (1.0 - bitcast<f32>(in.look.w));
  var shown = in.color.rgb * cover.rgb * alpha;
  if ((flags & F_LIT) == 0u) { shown = unlitShoulder(shown) / light.params.x; }
  return vec4f(shown, select(blended, cover.a * alpha, (flags & F_ADD) != 0u));
}
`, [viewModule, commonModule, lightModule, giSampleModule, unlitModule, particleShapeModule]);