// Post-processing before tone mapping: the frame's exposure (the look's authored value, fixed per place) and bloom (a
// dual-filter mip chain: a 13-tap downsample, then a tent upsample added back up the chain).
// The chain's first level, a quarter of the display a side, is written by the temporal pass from its own pixels
// (temporal.ts: Karis-weighted 4 × 4 means), so bloom never reads the full-resolution image. Its taps are f16, as its
// levels hold them; each tap is weighed before it is summed, so no sum outruns f16 where the levels don't.
import type { Frame } from "./frame";
import { compose, shaderModule, wgsl } from "./shader";

const BLOOM_LEVELS = 5;

const bloomModule = wgsl("bloom", /* wgsl */ `
enable f16;

@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var linearClamp: sampler;
@group(0) @binding(2) var level: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var<uniform> settings: vec4f; // x: the weight of the level's own light (upsample), y: upsample radius
@group(0) @binding(4) var downsampled: texture_2d<f32>;

/** The source's light at \`uv\`, times \`weight\`. */
fn tap(uv: vec2f, weight: f16) -> vec3<f16> { return vec3<f16>(textureSampleLevel(source, linearClamp, uv, 0.0).rgb) * weight; }

/** Jimenez's 13-tap downsample. */
@compute @workgroup_size(8, 8)
fn down(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(level);
  if (any(id.xy >= size)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(size);
  let t = 1.0 / vec2f(textureDimensions(source));
  var sum = tap(uv, 0.125h);
  sum += tap(uv + t * vec2f(-2.0, -2.0), 0.03125h) + tap(uv + t * vec2f(2.0, -2.0), 0.03125h)
    + tap(uv + t * vec2f(-2.0, 2.0), 0.03125h) + tap(uv + t * vec2f(2.0, 2.0), 0.03125h);
  sum += tap(uv + t * vec2f(0.0, -2.0), 0.0625h) + tap(uv + t * vec2f(-2.0, 0.0), 0.0625h)
    + tap(uv + t * vec2f(2.0, 0.0), 0.0625h) + tap(uv + t * vec2f(0.0, 2.0), 0.0625h);
  sum += tap(uv + t * vec2f(-1.0, -1.0), 0.125h) + tap(uv + t * vec2f(1.0, -1.0), 0.125h)
    + tap(uv + t * vec2f(-1.0, 1.0), 0.125h) + tap(uv + t * vec2f(1.0, 1.0), 0.125h);
  textureStore(level, id.xy, vec4f(vec3f(sum), 1.0));
}

/** A 3×3 tent upsample of the smaller level, added to this level's own downsample. */
@compute @workgroup_size(8, 8)
fn up(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(level);
  if (any(id.xy >= size)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(size);
  let t = settings.y / vec2f(textureDimensions(source));
  var sum = tap(uv, 0.25h);
  sum += tap(uv + vec2f(-t.x, 0.0), 0.125h) + tap(uv + vec2f(t.x, 0.0), 0.125h)
    + tap(uv + vec2f(0.0, -t.y), 0.125h) + tap(uv + vec2f(0.0, t.y), 0.125h);
  sum += tap(uv - t, 0.0625h) + tap(uv + t, 0.0625h) + tap(uv + vec2f(t.x, -t.y), 0.0625h) + tap(uv + vec2f(-t.x, t.y), 0.0625h);
  let own = vec3<f16>(textureLoad(downsampled, id.xy, 0).rgb) * f16(settings.x);
  textureStore(level, id.xy, vec4f(vec3f(own + sum), 1.0));
}
`);

export class Post {
  /** vec4f: the exposure the frame is shown at (read by the present pass). */
  readonly exposure: GPUBuffer;
  private readonly exposureData = new Float32Array(4);
  /** The upsamples' settings: every level's, and the first level's (whose own light counts twice, below). */
  private readonly upSettings: { level: GPUBuffer; first: GPUBuffer };
  private readonly sampler: GPUSampler;
  private bloom: GPUTexture | undefined;
  private bloomResolved: GPUTexture | undefined;
  private bloomGroups: { down: GPUBindGroup[]; up: GPUBindGroup[] } | undefined;

  private constructor(
    private readonly device: GPUDevice,
    private readonly pipelines: Record<"down" | "up", GPUComputePipeline>,
  ) {
    this.exposure = device.createBuffer({ label: "exposure", size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    // The chain once began at half the display; its first level now stands for that one too, so the bloom keeps its
    // strength (every level adds about the frame's light once).
    const settings = (own: number) => {
      const buffer = device.createBuffer({ label: "bloom level", size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(buffer, 0, new Float32Array([own, 1, 0, 0]));
      return buffer;
    };
    this.upSettings = { level: settings(1), first: settings(2) };
    this.sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  }

  static async create(device: GPUDevice): Promise<Post> {
    const bloom = await shaderModule(device, "bloom", compose("", [bloomModule]));
    const pipeline = (entryPoint: string) =>
      device.createComputePipelineAsync({ label: entryPoint, layout: "auto", compute: { module: bloom, entryPoint } });
    const [down, up] = await Promise.all([pipeline("down"), pipeline("up")]);
    return new Post(device, { down, up });
  }

  /** The temporal seed and resolved bloom use separate chains so no storage texture is read while being written. */
  bloomView(width: number, height: number, phase: "seed" | "resolved" = "resolved"): GPUTextureView {
    const w = Math.max(1, Math.ceil(width / 4)), h = Math.max(1, Math.ceil(height / 4));
    if (!this.bloom || this.bloom.width !== w || this.bloom.height !== h) {
      this.bloom?.destroy();
      this.bloomResolved?.destroy();
      this.bloom = this.device.createTexture({
        label: "bloom", size: [w, h], format: "rgba16float", mipLevelCount: BLOOM_LEVELS,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
      });
      this.bloomResolved = this.device.createTexture({
        label: "bloom resolved", size: [w, h], format: "rgba16float", mipLevelCount: BLOOM_LEVELS,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
      });
      this.bloomGroups = undefined;
    }
    return (phase === "seed" ? this.bloom : this.bloomResolved!).createView({ baseMipLevel: 0, mipLevelCount: 1 });
  }

  /** The frame shows at the look's authored exposure (fixed per place; the light field blends it across doors). */
  expose(exposure: number): void {
    this.exposureData[0] = exposure;
    this.device.queue.writeBuffer(this.exposure, 0, this.exposureData);
  }

  /** Builds the rest of the bloom chain down from its first level (written by this frame's temporal pass) and back up. */
  bloomPass(frame: Frame): void {
    const bloom = this.bloom!;
    if (!this.bloomGroups) {
      const mip = (texture: GPUTexture, level: number) => texture.createView({ baseMipLevel: level, mipLevelCount: 1 });
      this.bloomGroups = {
        // down[i] fills level i + 1 from level i.
        down: Array.from({ length: BLOOM_LEVELS - 1 }, (_, i) =>
          this.device.createBindGroup({
            layout: this.pipelines.down.getBindGroupLayout(0), entries: [
              { binding: 0, resource: mip(bloom, i) }, { binding: 1, resource: this.sampler }, { binding: 2, resource: mip(bloom, i + 1) },
            ],
          })),
        // Each upsample combines the unmodified downsample with the next resolved level.
        up: Array.from({ length: BLOOM_LEVELS - 1 }, (_, i) => this.device.createBindGroup({
          layout: this.pipelines.up.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: mip(i === BLOOM_LEVELS - 2 ? bloom : this.bloomResolved!, i + 1) },
            { binding: 1, resource: this.sampler }, { binding: 2, resource: mip(this.bloomResolved!, i) },
            { binding: 3, resource: { buffer: i === 0 ? this.upSettings.first : this.upSettings.level } },
            { binding: 4, resource: mip(bloom, i) },
          ],
        })),
      };
    }
    const chain = this.bloomGroups;
    frame.compute("bloom", pass => {
      for (let i = 1; i < BLOOM_LEVELS; i++) {
        pass.setPipeline(this.pipelines.down);
        pass.setBindGroup(0, chain.down[i - 1]!);
        pass.dispatchWorkgroups(Math.ceil((bloom.width >> i) / 8), Math.ceil((bloom.height >> i) / 8));
      }
      for (let i = BLOOM_LEVELS - 2; i >= 0; i--) {
        pass.setPipeline(this.pipelines.up);
        pass.setBindGroup(0, chain.up[i]!);
        pass.dispatchWorkgroups(Math.ceil((bloom.width >> i) / 8), Math.ceil((bloom.height >> i) / 8));
      }
    });
  }
}
