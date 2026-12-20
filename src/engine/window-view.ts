// The actual system-space frame behind cabin depth, before cabin glass and the shared finish.
// Radiance, depth and motion cross the coordinate boundary together; the two lighting/bake states stay independent.
import type { Frame } from "./frame";
import { shaderModule } from "./shader";
import { COMPOSITED_PIXEL } from "./wgsl";

export class WindowView {
  private readonly exposure: GPUBuffer;
  private readonly exposureData = new Float32Array(4);
  private group: GPUBindGroup | null = null;
  private depthGroup: GPUBindGroup | null = null;
  private textures: readonly GPUTexture[] = [];
  private mask: GPUTexture | null = null;

  private constructor(private readonly device: GPUDevice, private readonly pipeline: GPUComputePipeline, private readonly depthPipeline: GPURenderPipeline) {
    this.exposure = device.createBuffer({ label: "window exposure", size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  static async create(device: GPUDevice): Promise<WindowView> {
    const module = await shaderModule(device, "cabin window frame", `
@group(0) @binding(0) var exterior: texture_2d<f32>;
@group(0) @binding(1) var depth: texture_depth_2d;
@group(0) @binding(2) var output: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var<uniform> exposure: vec4f;
@group(0) @binding(4) var exteriorGeometry: texture_2d_array<u32>;
@group(0) @binding(5) var geometry: texture_storage_2d_array<rgba32uint, write>;
@group(0) @binding(6) var mask: texture_storage_2d<r32uint, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(output);
  if (any(id.xy >= size)) { return; }
  let p = vec2i(id.xy);
  let window = textureLoad(depth, p, 0) == 0.0;
  textureStore(mask, p, vec4u(select(0u, 1u, window)));
  if (!window) { return; }
  let color = textureLoad(exterior, p, 0);
  textureStore(output, p, vec4f(color.rgb * exposure.x, color.a));
  textureStore(geometry, p, 0, textureLoad(exteriorGeometry, p, 0, 0));
  textureStore(geometry, p, 1, textureLoad(exteriorGeometry, p, 1, 0));
}`);
    const depth = await shaderModule(device, "cabin window depth", `
@group(0) @binding(0) var exterior: texture_depth_2d;
@group(0) @binding(1) var mask: texture_2d<u32>;
@vertex fn vertex(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((index << 1u) & 2u), f32(index & 2u)) * 2.0 - 1.0;
  return vec4f(p, 0.0, 1.0);
}
struct Depth { @builtin(frag_depth) depth: f32, @location(0) visibility: u32 }
@fragment fn fragment(@builtin(position) position: vec4f) -> Depth {
  let p = vec2i(position.xy);
  if (textureLoad(mask, p, 0).r == 0u) { discard; }
  return Depth(textureLoad(exterior, p, 0), ${COMPOSITED_PIXEL}u);
}`);
    const [pipeline, depthPipeline] = await Promise.all([
      device.createComputePipelineAsync({ label: "cabin window frame", layout: "auto", compute: { module } }),
      device.createRenderPipelineAsync({ label: "cabin window depth", layout: "auto", vertex: { module: depth, entryPoint: "vertex" },
        fragment: { module: depth, entryPoint: "fragment", targets: [{ format: "r32uint" }] }, depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "always" } }),
    ]);
    return new WindowView(device, pipeline, depthPipeline);
  }

  draw(frame: Frame, exterior: GPUTexture, exteriorDepth: GPUTexture, exteriorGeometry: GPUTexture, depth: GPUTexture, visibility: GPUTexture, output: GPUTexture, geometry: GPUTexture, ratio: number): void {
    if (!this.mask || this.mask.width !== output.width || this.mask.height !== output.height) {
      this.mask?.destroy();
      this.mask = this.device.createTexture({ label: "cabin window mask", size: [output.width, output.height], format: "r32uint", usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
      this.group = null;
    }
    if (!this.group || exterior !== this.textures[0] || exteriorDepth !== this.textures[1] || exteriorGeometry !== this.textures[2] || depth !== this.textures[3] || visibility !== this.textures[4] || output !== this.textures[5] || geometry !== this.textures[6]) {
      this.textures = [exterior, exteriorDepth, exteriorGeometry, depth, visibility, output, geometry];
      this.group = this.device.createBindGroup({ layout: this.pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: exterior.createView() }, { binding: 1, resource: depth.createView() },
        { binding: 2, resource: output.createView() }, { binding: 3, resource: { buffer: this.exposure } },
        { binding: 4, resource: exteriorGeometry.createView() }, { binding: 5, resource: geometry.createView() },
        { binding: 6, resource: this.mask.createView() },
      ] });
      this.depthGroup = this.device.createBindGroup({ layout: this.depthPipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: exteriorDepth.createView() }, { binding: 1, resource: this.mask.createView() },
      ] });
    }
    this.exposureData[0] = ratio;
    this.device.queue.writeBuffer(this.exposure, 0, this.exposureData);
    frame.compute("cabin exterior", pass => {
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, this.group!);
      pass.dispatchWorkgroups(Math.ceil(output.width / 8), Math.ceil(output.height / 8));
    });
    frame.render("cabin exterior depth", { colorAttachments: [{ view: visibility.createView(), loadOp: "load", storeOp: "store" }], depthStencilAttachment: { view: depth.createView(), depthLoadOp: "load", depthStoreOp: "store" } }, pass => {
      pass.setPipeline(this.depthPipeline);
      pass.setBindGroup(0, this.depthGroup!);
      pass.draw(3);
    });
  }
}
