// The probes' light at half resolution: each texel of the ambient occlusion
// reads the probes once, at the pixel its occlusion was found for (gtao.ts), about its bent normal and about its
// mirror direction, and the lighting pass takes them up with the occlusion's own depth-aware weights. The probes'
// light is smooth across a surface and its direction is already the half-resolution bent normal's, so a quarter of
// the reads give the same light; a pixel whose own surface none of its four texels lies on reads the probes itself.
// The reflection's alpha is its sky share (gi.ts GiPair `sky`), which the lighting pass reads sharp at full resolution.
import { giSampleModule, giSamplePaintedModule } from "./gi";
import { gbufferModule } from "./gbuffer";
import { wgsl } from "./shader";
import { entry } from "./view";
import { lightModule, viewModule } from "./wgsl";

function indirectShader(prototype: boolean) { return wgsl("indirect", /* wgsl */ `
@group(2) @binding(0) var depthTex: texture_depth_2d;
@group(2) @binding(1) var gbuffer: texture_2d_array<u32>;
@group(2) @binding(2) var aoTex: texture_2d<f32>;
@group(2) @binding(3) var<uniform> light: Light;
@group(2) @binding(4) var indirectOut: texture_storage_2d<rgba16float, write>;
@group(2) @binding(5) var reflectedOut: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(indirectOut))) { return; }
  let texel = textureLoad(aoTex, vec2i(id.xy), 0);
  // The sky: nothing to light.
  if (texel.a <= 0.0) { return; }
  // The full-resolution pixel the occlusion pass read for this texel this frame (gtao.ts \`main\`).
  let pixel = halfPixel(id.xy);
  let ndc = vec2f((f32(pixel.x) + 0.5) * view.size.z * 2.0 - 1.0, 1.0 - (f32(pixel.y) + 0.5) * view.size.w * 2.0);
  let h = view.invViewProj * vec4f(ndc, textureLoad(depthTex, pixel, 0), 1.0);
  let P = h.xyz / h.w;
  let N = gbufferNormal(gbuffer, pixel).xyz;
  var V = normalize(view.eye.xyz - P);
  if (view.eye.w == 0.0) { V = -view.forward.xyz; }
  let bent = giOctDecode(texel.rg);
  let pair = giIrradiancePair(P, N, V, select(N, bent, dot(bent, N) > 0.0), reflect(-V, N));
  textureStore(indirectOut, id.xy, vec4f(pair.normal, 1.0));
  textureStore(reflectedOut, id.xy, vec4f(pair.reflected, pair.sky));
}
`, [viewModule, lightModule, gbufferModule, prototype ? giSamplePaintedModule : giSampleModule]); }
export const indirectModule = indirectShader(false);
export const indirectPaintedModule = indirectShader(true);

/** The pass's own bindings (group 2): depth, normals and the filtered occlusion in, the light, the two half-resolution lights out. */
export function indirectLayout(device: GPUDevice): GPUBindGroupLayout {
  return device.createBindGroupLayout({
    label: "indirect",
    entries: [
      entry.texture(0, "depth"), entry.texture(1, "uint", "2d-array"), entry.texture(2, "unfilterable-float"), entry.buffer(3, "uniform"),
      entry.storage(4, "rgba16float"), entry.storage(5, "rgba16float"),
    ],
  });
}
