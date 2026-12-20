import { wgsl } from "./shader";

/** Two RGBA32Uint layers retain the original half-float, UNORM8 and UINT16 target values exactly. */
export const gbufferModule = wgsl("gbuffer", /* wgsl */ `
fn gbufferColor(tex: texture_2d_array<u32>, pixel: vec2i) -> vec4f {
  let words = textureLoad(tex, pixel, 0, 0);
  return vec4f(unpack2x16float(words.x), unpack2x16float(words.y));
}
fn gbufferNormal(tex: texture_2d_array<u32>, pixel: vec2i) -> vec4f {
  let words = textureLoad(tex, pixel, 0, 0);
  let nr = vec4f(unpack2x16float(words.z), unpack2x16float(words.w));
  // Half-float packing changes a unit normal's length. Restore it without changing the zero sky sentinel.
  return vec4f(nr.xyz * inverseSqrt(max(dot(nr.xyz, nr.xyz), 1e-8)), nr.w);
}
fn gbufferMaterial(tex: texture_2d_array<u32>, pixel: vec2i) -> vec4f {
  return unpack4x8unorm(textureLoad(tex, pixel, 1, 0).x);
}
fn gbufferMotion(tex: texture_2d_array<u32>, pixel: vec2i) -> vec2f {
  return unpack2x16float(textureLoad(tex, pixel, 1, 0).y);
}
fn gbufferLightmap(tex: texture_2d_array<u32>, pixel: vec2i) -> vec4u {
  let words = textureLoad(tex, pixel, 1, 0).zw;
  return vec4u(words.x & 65535u, words.x >> 16u, words.y & 65535u, words.y >> 16u);
}
`);
