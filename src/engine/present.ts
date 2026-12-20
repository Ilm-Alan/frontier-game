// Presentation: the exposed frame's bloom, PBR Neutral, the look's grade and the sRGB encode, drawn into the canvas.
import type { Lighting } from "./lighting";
import { wgsl } from "./shader";
import { entry } from "./view";

/** Neutral is linear where AgX lifted: middle grey lands about where AgX put it. */
export const TONE_GAIN = 1.4;

/** What the passes that draw the canvas share: one triangle over it. */
export const screenModule = wgsl("screen", /* wgsl */ `
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(corner * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
}
`);

/**
 * Presentation: the bloom, PBR Neutral, the look's grade and the sRGB encode into the 8-bit canvas.
 *
 * It is its own pass after the bloom chain, which needs the whole frame resolved, so the glow it adds is this frame's
 * own (last frame's would trail whatever moves without motion vectors: a bolt, a spark). Keep the tone curve and
 * encode in f32: half precision loses the dark toe's residual light and rounds smooth sky gradients before encoding.
 */
export const presentModule = wgsl("present", /* wgsl */ `
struct PresentParams {
  // x: the bloom's share (look.ts RoomLook.bloom), 0 without the bloom; y: the grade's contrast; z: its saturation;
  // w: 1 where the look grades
  finish: vec4f,
  // rgb: what the grade multiplies the frame's shadows by, and its highlights (each of luminance 1)
  shadows: vec4f,
  highlights: vec4f,
}
@group(0) @binding(0) var hdr: texture_2d<f32>;
@group(0) @binding(1) var linearClamp: sampler;
@group(0) @binding(2) var<storage, read> exposure: vec4f;
@group(0) @binding(3) var bloomTex: texture_2d<f32>;
@group(0) @binding(4) var<uniform> params: PresentParams;

const TONE_GAIN = ${TONE_GAIN};

/**
 * The look's grade (look.ts Grade) over the tone-mapped frame \`c\`: its value (in the display's own gamma) steepened
 * about its middle, by a curve that leaves black, the middle and white where they are and the darkest and lightest
 * steps their own slope, so no shadow is crushed and no light burned; its chroma scaled; then its shadows and its
 * highlights tinted apart.
 */
fn graded(c: vec3f) -> vec3f {
  let luma = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  if (luma <= 1e-5) { return c; }
  let v = pow(min(luma, 1.0), 1.0 / 2.2);
  let s = v + params.finish.y * 16.0 * (v - 0.5) * v * v * (1.0 - v) * (1.0 - v);
  let value = pow(s, 2.2);
  let toned = mix(vec3f(value), c * (value / luma), params.finish.z);
  return clamp(toned * mix(params.shadows.rgb, params.highlights.rgb, smoothstep(0.0, 1.0, s)), vec3f(0.0), vec3f(1.0));
}

/**
 * Khronos PBR Neutral (Emmett Lalish, 2024): linear below 0.76, so a painted albedo under the key reaches the display
 * with its own hue and chroma; only highlights above it roll off, desaturating toward white.
 */
fn neutral(color: vec3f) -> vec3f {
  const start = 0.8 - 0.04;
  const desaturation = 0.15;
  const d = 1.0 - start;
  let x = min(color.r, min(color.g, color.b));
  // In the toe, subtract the common channel before adding its quadratic residual: do not cancel x against x − ε.
  var c = select(color - 0.04, (color - x) + 6.25 * x * x, x < 0.08);
  let peak = max(c.r, max(c.g, c.b));
  if (peak < start) { return c; }
  let newPeak = 1.0 - d * d / (peak + d - start);
  c *= newPeak / peak;
  let g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
  return mix(c, vec3f(newPeak), g);
}

// The same static, one-code triangular quantization dither as WebGL's final display pass. Apply only after encoding,
// never to scene light: the 8-bit canvas otherwise turns smooth sky gradients into visible contours.
fn displayNoise(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715)))); }
fn displayDither(p: vec2f) -> f32 { return (displayNoise(p) + displayNoise(p + vec2f(47.0, 17.0)) - 1.0) / 255.0; }

@fragment fn fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let exposed = exposure.x;
  let size = vec2i(textureDimensions(hdr));
  let c = textureLoad(hdr, vec2i(position.xy), 0).rgb * exposed;
  // The frame is the canvas's size: a fragment's centre is its pixel's.
  let uv = position.xy / vec2f(size);
  let bloom = textureSampleLevel(bloomTex, linearClamp, uv, 0.0).rgb * exposed;
  // Held under the existing highlight ceiling (PBR Neutral has long since reached white there).
  let lit = min(mix(c, bloom, params.finish.x), vec3f(4e4));
  let toned = max(neutral(lit * TONE_GAIN), vec3f(0.0));
  let mapped = select(toned, graded(toned), params.finish.w > 0.5);
  // The canvas is 8-bit unorm (not sRGB): encode here, once, at full precision.
  let curve = pow(mapped, vec3f(1.0 / 2.4));
  let srgb = select(1.055 * curve - 0.055, mapped * 12.92, mapped <= vec3f(0.0031308));
  return vec4f(srgb + displayDither(position.xy), 1.0);
}
`, [screenModule]);

/** The present pass's bindings (group 0), read by its fragment stage. */
export function presentLayout(device: GPUDevice): GPUBindGroupLayout {
  const F = GPUShaderStage.FRAGMENT;
  return device.createBindGroupLayout({
    label: "present",
    entries: [
      entry.texture(0, "float", "2d", F), entry.sampler(1, "filtering", F), entry.buffer(2, "read-only-storage", F),
      entry.texture(3, "float", "2d", F), entry.buffer(4, "uniform", F),
    ],
  });
}

/** Floats of the present pass's uniform (WGSL `PresentParams`). */
export const PRESENT_FLOATS = 12;

/** The present pass's uniform (WGSL `PresentParams`): the look's bloom share, 0 without the bloom, and its grade. */
export function packPresent(out: Float32Array, bloomShare: number, bloom: boolean, grade: Lighting["grade"]): Float32Array {
  out.fill(0);
  out[0] = bloom ? bloomShare : 0;
  if (grade) {
    out[1] = grade.contrast; out[2] = grade.saturation; out[3] = 1;
    out.set(grade.shadows, 4);
    out.set(grade.highlights, 8);
  }
  return out;
}
