// Layered textures: 2D arrays with one layer per named image, every layer the same size, assigned on first request
// and filled as its file arrives. The effect flipbooks, image decals and canvases arrive as images, their mips
// generated on the GPU.
import { shaderModule } from "./shader";

const MIP_WGSL = /* wgsl */ `
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var linearClamp: sampler;
struct Out { @builtin(position) position: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> Out {
  let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return Out(vec4f(uv * vec2f(2, -2) + vec2f(-1, 1), 0, 1), uv);
}
@fragment fn fs(in: Out) -> @location(0) vec4f { return textureSampleLevel(source, linearClamp, in.uv, 0.0); }
`;

const mipPipelines = new WeakMap<GPUDevice, Map<GPUTextureFormat, Promise<GPURenderPipeline>>>();

/**
 * Fills mips 1… of `layer` of a 2D (or 2D array) texture from its mip 0: each level a linear half of the one above.
 * `texture` may be a getter, read when the work is encoded: a growing array's current texture, not the one it had.
 */
export async function generateMips(device: GPUDevice, of: GPUTexture | (() => GPUTexture), layer = 0): Promise<void> {
  const format = typeof of === "function" ? of().format : of.format;
  let cache = mipPipelines.get(device);
  if (!cache) mipPipelines.set(device, cache = new Map());
  let pending = cache.get(format);
  if (!pending) {
    pending = shaderModule(device, "mips", MIP_WGSL).then(module => device.createRenderPipelineAsync({
      label: `mips ${format}`, layout: "auto",
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format }] },
    }));
    cache.set(format, pending);
  }
  const pipeline = await pending;
  const texture = typeof of === "function" ? of() : of;
  const sampler = device.createSampler({ minFilter: "linear", magFilter: "linear" });
  const encoder = device.createCommandEncoder({ label: "mips" });
  for (let level = 1; level < texture.mipLevelCount; level++) {
    const source = texture.createView({ dimension: "2d", baseMipLevel: level - 1, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1 });
    const target = texture.createView({ dimension: "2d", baseMipLevel: level, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1 });
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view: target, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }] });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: source }, { binding: 1, resource: sampler }],
    }));
    pass.draw(3);
    pass.end();
  }
  device.queue.submit([encoder.finish()]);
}

/** Layers a TextureArray holds at first and grows by (1.4 MB each at 512² RGBA8 with mips). */
const GROWTH = 16;

/**
 * A 2D array texture whose layers are named, each loaded on its first request: images and canvases (8-bit RGBA),
 * resized to the layer's size, their mips generated on the GPU. It holds `GROWTH` layers at first and is remade a
 * chunk larger, its layers copied, when a name needs one more: a station's effects take a few, a cabin's screens
 * more. `revision` counts the remakes; whoever binds `view` binds it again when it changes.
 */
export class TextureArray {
  texture: GPUTexture;
  view: GPUTextureView;
  revision = 0;
  readonly mips: number;
  private readonly layers = new Map<string, number>();
  private readonly pending: Promise<void>[] = [];

  constructor(
    private readonly device: GPUDevice,
    readonly size: number,
    /** The most layers it may grow to. */
    readonly capacity: number,
    readonly format: GPUTextureFormat,
    private readonly url: (name: string) => string,
  ) {
    this.mips = Math.floor(Math.log2(size)) + 1;
    this.texture = this.create(Math.min(capacity, GROWTH));
    this.view = this.texture.createView({ dimension: "2d-array" });
  }

  private create(layers: number): GPUTexture {
    return this.device.createTexture({
      label: `texture array ${this.format}`, size: [this.size, this.size, layers], format: this.format, mipLevelCount: this.mips,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT,
    });
  }

  /** The layer for `name`, starting its load on first request. */
  layer(name: string): number {
    const known = this.layers.get(name);
    if (known !== undefined) return known;
    const layer = this.take(name);
    this.pending.push(this.load(name, layer));
    return layer;
  }

  /** Resolves once every requested layer has loaded. */
  async ready(): Promise<void> {
    while (this.pending.length) await Promise.all(this.pending.splice(0));
  }

  /** Draws `source` (size × size: a sign's or screen's canvas) into the layer called `name`, taking a layer the first time. */
  upload(name: string, source: HTMLCanvasElement | OffscreenCanvas | ImageBitmap): number {
    const layer = this.layers.get(name) ?? this.take(name);
    this.device.queue.copyExternalImageToTexture({ source }, { texture: this.texture, origin: [0, 0, layer] }, [this.size, this.size]);
    this.pending.push(generateMips(this.device, () => this.texture, layer));
    return layer;
  }

  /** Assigns the next free layer to `name`, remaking the array a chunk larger when it is full. */
  private take(name: string): number {
    const layer = this.layers.size;
    if (layer >= this.capacity) throw new Error(`texture array full: ${name}`);
    if (layer >= this.texture.depthOrArrayLayers) this.grow(Math.min(this.capacity, this.texture.depthOrArrayLayers + GROWTH));
    this.layers.set(name, layer);
    return layer;
  }

  /** Every taken layer, every mip, copied into a larger array; queued before anything that writes the new one. */
  private grow(layers: number): void {
    const before = this.texture, encoder = this.device.createCommandEncoder({ label: "texture array grow" });
    this.texture = this.create(layers);
    for (let mip = 0; mip < this.mips; mip++) {
      const side = Math.max(1, this.size >> mip);
      encoder.copyTextureToTexture({ texture: before, mipLevel: mip }, { texture: this.texture, mipLevel: mip }, [side, side, this.layers.size]);
    }
    this.device.queue.submit([encoder.finish()]);
    before.destroy();
    this.view = this.texture.createView({ dimension: "2d-array" });
    this.revision++;
  }

  private async load(name: string, layer: number): Promise<void> {
    const response = await fetch(this.url(name));
    if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
    const image = await createImageBitmap(await response.blob(), {
      colorSpaceConversion: "none", premultiplyAlpha: "none", resizeWidth: this.size, resizeHeight: this.size, resizeQuality: "high",
    });
    this.device.queue.copyExternalImageToTexture({ source: image }, { texture: this.texture, origin: [0, 0, layer] }, [this.size, this.size]);
    image.close();
    await generateMips(this.device, () => this.texture, layer);
  }
}
