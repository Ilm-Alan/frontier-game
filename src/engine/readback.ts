// Dev readbacks of the last frame, resolved per pixel from its visibility buffer: the instance drawn there (the
// readability probe, client view/masks.ts), what the surface is (the frame value gate, build/preview/frame-gate.ts) and
// its albedo (the recipe measurements, tools/recipes).
import { FrameRecorder } from "./frame";
import { gbufferModule } from "./gbuffer";
import { compose, shaderModule, wgsl } from "./shader";
import { ARGS, bindGroup, entry, type SceneLayouts } from "./view";
import { BODY_PIXEL, COMPOSITED_PIXEL, lightModule, surfaceModule, viewModule } from "./wgsl";
import { TINT } from "./world";

/** Where the sky or a different native scene shows in `InstanceIds`. */
const NO_INSTANCE = 0xffffffff;

/** This native pass's visibility resolved to instance slots (`GpuWorld.instance`); composited windows have no local ref. */
export interface InstanceIds {
  /** The internal resolution: the visibility buffer's size, which the display is reconstructed from. */
  width: number;
  height: number;
  /** Row-major, top row first; `NO_INSTANCE` for sky or a composited native scene. */
  ids: Uint32Array;
}

/** A frame's albedo per pixel at the internal resolution (the G-buffer's colour: linear, light-free): RGB, row-major, top row first. */
export interface FrameAlbedo { width: number; height: number; rgb: Float32Array }

/**
 * A frame's surfaces per pixel, at the internal resolution: each word the material's family (bits 0–3, world.ts
 * `FAMILY`; `SKY_FAMILY` for sky or a composited native scene), whether it takes the room's accent (`SURFACE_ACCENT`), whether its own paint is
 * colourful (`SURFACE_COLOURFUL`: its displayed chroma over half its value, as a cyan strip's; a paint without its own
 * colour is white), whether the sun
 * reaches it through both maps (`SURFACE_SUNLIT`), and its shading normal's y quantized to 0–255 (bits 8–15).
 */
export interface Surfaces { width: number; height: number; codes: Uint32Array }
const SKY_FAMILY = 15;
const SURFACE_ACCENT = 16, SURFACE_COLOURFUL = 32, SURFACE_SUNLIT = 128;

/** What the camera's cull drew in each phase (every cluster and triangle it kept, glass too) and what occlusion hid. */
export interface CullStats { early: { clusters: number; triangles: number }; late: { clusters: number; triangles: number }; occluded: number }

const instanceIdsModule = wgsl("instance ids", /* wgsl */ `
@group(0) @binding(0) var visTex: texture_2d<u32>;
@group(0) @binding(1) var depthTex: texture_depth_2d;
@group(0) @binding(2) var<storage, read> refs: array<vec4u>;
@group(0) @binding(3) var<storage, read_write> ids: array<u32>;
@group(0) @binding(4) var<uniform> size: vec4u;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= size.x || id.y >= size.y) { return; }
  // The pixels from (size.z, size.w): the whole frame from its corner.
  let pixel = vec2i(id.xy + size.zw);
  var slot = ${NO_INSTANCE}u;
  // Reversed Z: sky has zero depth. A geometry word is (cluster ref << 7) | triangle; the ref's x is its instance.
  // Sky bodies and composited native scenes have depth, but never index this pass's ref table.
  let word = textureLoad(visTex, pixel, 0).r;
  if (textureLoad(depthTex, pixel, 0) != 0.0 && word != ${BODY_PIXEL}u && word != ${COMPOSITED_PIXEL}u) { slot = refs[word >> 7u].x; }
  ids[id.y * size.x + id.x] = slot;
}
`);

const albedoModule = wgsl("frame albedo", /* wgsl */ `
@group(0) @binding(0) var gbuffer: texture_2d_array<u32>;
@group(0) @binding(1) var<storage, read_write> rgb: array<f32>;
@group(0) @binding(2) var<uniform> size: vec4u;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= size.x || id.y >= size.y) { return; }
  let c = gbufferColor(gbuffer, vec2i(id.xy)).rgb;
  let i = (id.y * size.x + id.x) * 3u;
  rgb[i] = c.r;
  rgb[i + 1u] = c.g;
  rgb[i + 2u] = c.b;
}
`, [gbufferModule]);

const surfacesModule = wgsl("surfaces", /* wgsl */ `
@group(2) @binding(0) var visTex: texture_2d<u32>;
@group(2) @binding(1) var depthTex: texture_depth_2d;
@group(2) @binding(2) var<storage, read> refs: array<vec4u>;
@group(2) @binding(3) var gbuffer: texture_2d_array<u32>;
@group(2) @binding(4) var staticShadow: texture_depth_2d;
@group(2) @binding(5) var dynamicShadow: texture_depth_2d;
@group(2) @binding(6) var shadowCompare: sampler_comparison;
@group(2) @binding(7) var<uniform> light: Light;
@group(2) @binding(8) var<storage, read_write> codes: array<u32>;

fn sunThrough(map: texture_depth_2d, matrix: mat4x4f, p: vec3f) -> f32 {
  let clip = matrix * vec4f(p, 1.0);
  let uv = clip.xy * vec2f(0.5, -0.5) + 0.5;
  if (any(uv <= vec2f(0.0)) || any(uv >= vec2f(1.0)) || clip.z <= 0.0 || clip.z >= 1.0) { return 1.0; }
  return textureSampleCompareLevel(map, shadowCompare, uv, clip.z);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2u(view.size.xy);
  if (any(id.xy >= size)) { return; }
  let pixel = vec2i(id.xy);
  let depth = textureLoad(depthTex, pixel, 0);
  let word = textureLoad(visTex, pixel, 0).r;
  if (depth == 0.0 || word == ${BODY_PIXEL}u || word == ${COMPOSITED_PIXEL}u) { codes[id.y * size.x + id.x] = ${SKY_FAMILY}u; return; }
  let material = materials[refs[word >> 7u].z];
  let normal = gbufferNormal(gbuffer, pixel).xyz;
  let ndc = vec2f((f32(pixel.x) + 0.5) * view.size.z * 2.0 - 1.0, 1.0 - (f32(pixel.y) + 0.5) * view.size.w * 2.0);
  let h = view.invViewProj * vec4f(ndc, depth, 1.0);
  // Off the surface by a few centimetres, so a floor does not shadow itself.
  let p = h.xyz / h.w + normal * 0.05 + light.sunDir.xyz * 0.05;
  var sun = select(0.0, sunThrough(staticShadow, light.staticShadow, p), dot(normal, light.sunDir.xyz) > 0.0);
  if (passRan(PASS_MOVING_SHADOWS)) { sun *= sunThrough(dynamicShadow, light.dynamicShadow, p); }
  let up = u32(clamp(normal.y * 127.5 + 127.5, 0.0, 255.0));
  // Chroma as displayed (about gamma 2), relative to the brightest channel: a cyan strip is colourful, a warm lamp is not.
  let paint = sqrt(material.color.rgb);
  let high = max(paint.r, max(paint.g, paint.b));
  let colourful = high - min(paint.r, min(paint.g, paint.b)) > 0.5 * high;
  codes[id.y * size.x + id.x] = min(material.params.x, 14u) | select(0u, ${SURFACE_ACCENT}u, material.params.z == ${TINT.accent}u)
    | select(0u, ${SURFACE_COLOURFUL}u, colourful) | select(0u, ${SURFACE_SUNLIT}u, sun > 0.5) | (up << 8u);
}
`, [viewModule, surfaceModule, lightModule, gbufferModule]);

/** What the readbacks read from the renderer's last frame. */
export interface FrameSources {
  vis: GPUTexture; depth: GPUTexture; gbuffer: GPUTexture; refs: GPUBuffer;
  staticShadow: GPUTexture; movingShadow: GPUTexture; shadowCompare: GPUSampler; light: GPUBuffer;
  viewGroup: GPUBindGroup; surfaceGroup: GPUBindGroup;
  /** The rect the frame drew, in pixels. */
  rect: readonly [number, number];
}

export class Readbacks {
  private readonly recorder: FrameRecorder;
  private constructor(
    private readonly device: GPUDevice,
    private readonly pipelines: { ids: GPUComputePipeline; surfaces: GPUComputePipeline; albedo: GPUComputePipeline },
    private readonly layouts: { ids: GPUBindGroupLayout; surfaces: GPUBindGroupLayout; albedo: GPUBindGroupLayout },
  ) { this.recorder = new FrameRecorder(device); }

  static async create(device: GPUDevice, scene: SceneLayouts): Promise<Readbacks> {
    const ids = device.createBindGroupLayout({
      label: "instance ids",
      entries: [entry.texture(0, "uint"), entry.texture(1, "depth"), entry.buffer(2, "read-only-storage"), entry.buffer(3, "storage"), entry.buffer(4, "uniform")],
    });
    const surfaces = device.createBindGroupLayout({
      label: "surfaces",
      entries: [
        entry.texture(0, "uint"), entry.texture(1, "depth"), entry.buffer(2, "read-only-storage"), entry.texture(3, "uint", "2d-array"),
        entry.texture(4, "depth"), entry.texture(5, "depth"), entry.sampler(6, "comparison"), entry.buffer(7, "uniform"), entry.buffer(8, "storage"),
      ],
    });
    const albedo = device.createBindGroupLayout({
      label: "frame albedo", entries: [entry.texture(0, "uint", "2d-array"), entry.buffer(1, "storage"), entry.buffer(2, "uniform")],
    });
    const [idsShader, surfacesShader, albedoShader] = await Promise.all([instanceIdsModule, surfacesModule, albedoModule].map(source =>
      shaderModule(device, source.name, compose("", [source]))));
    const layout = (...groups: GPUBindGroupLayout[]) => device.createPipelineLayout({ bindGroupLayouts: groups });
    const [idsPipeline, surfacesPipeline, albedoPipeline] = await Promise.all([
      device.createComputePipelineAsync({ label: "instance ids", layout: layout(ids), compute: { module: idsShader!, entryPoint: "main" } }),
      device.createComputePipelineAsync({
        label: "surfaces", layout: layout(scene.view, scene.surface, surfaces), compute: { module: surfacesShader!, entryPoint: "main" },
      }),
      device.createComputePipelineAsync({ label: "frame albedo", layout: layout(albedo), compute: { module: albedoShader!, entryPoint: "main" } }),
    ]);
    return new Readbacks(device, { ids: idsPipeline, surfaces: surfacesPipeline, albedo: albedoPipeline }, { ids, surfaces, albedo });
  }

  /** Runs `dispatch` into a storage buffer of `words` words per pixel of the frame's rect and reads it back. */
  private async read(rect: readonly [number, number], label: string, dispatch: (pass: GPUComputePassEncoder, out: GPUBuffer) => void, words = 1): Promise<Uint32Array> {
    const device = this.device;
    const bytes = rect[0] * rect[1] * 4 * words;
    const out = device.createBuffer({ label, size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const readback = device.createBuffer({ label: `${label} readback`, size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    try {
      this.recorder.record(undefined, frame => {
        frame.compute(label, pass => dispatch(pass, out));
        frame.encoder.copyBufferToBuffer(out, 0, readback, 0, bytes);
      });
      await readback.mapAsync(GPUMapMode.READ);
      const result = new Uint32Array(readback.getMappedRange().slice(0));
      readback.unmap();
      return result;
    } finally {
      out.destroy();
      readback.destroy();
    }
  }

  /** The visibility buffer resolved to instance slots over `size` pixels from `origin` (the whole frame, or one pixel). */
  private async instanceSlots(frame: FrameSources, size: readonly [number, number], origin: readonly [number, number]): Promise<Uint32Array> {
    const [width, height] = size;
    const uniform = this.device.createBuffer({ label: "instance ids size", size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    try {
      this.device.queue.writeBuffer(uniform, 0, new Uint32Array([width, height, origin[0], origin[1]]));
      return await this.read(size, "instance ids", (pass, out) => {
        pass.setPipeline(this.pipelines.ids);
        pass.setBindGroup(0, bindGroup(this.device, this.layouts.ids, [
          frame.vis.createView(), frame.depth.createView(), { buffer: frame.refs }, { buffer: out }, { buffer: uniform },
        ]));
        pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
      });
    } finally {
      uniform.destroy();
    }
  }

  async instanceIds(frame: FrameSources): Promise<InstanceIds> {
    const [width, height] = frame.rect;
    return { width, height, ids: await this.instanceSlots(frame, frame.rect, [0, 0]) };
  }

  async albedo(frame: FrameSources): Promise<FrameAlbedo> {
    const [width, height] = frame.rect;
    const size = this.device.createBuffer({ label: "frame albedo size", size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    try {
      this.device.queue.writeBuffer(size, 0, new Uint32Array([width, height, 0, 0]));
      const words = await this.read(frame.rect, "frame albedo", (pass, out) => {
        pass.setPipeline(this.pipelines.albedo);
        pass.setBindGroup(0, bindGroup(this.device, this.layouts.albedo, [frame.gbuffer.createView(), { buffer: out }, { buffer: size }]));
        pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
      }, 3);
      return { width, height, rgb: new Float32Array(words.buffer) };
    } finally {
      size.destroy();
    }
  }

  async surfaces(frame: FrameSources): Promise<Surfaces> {
    const [width, height] = frame.rect;
    const codes = await this.read(frame.rect, "surfaces", (pass, out) => {
      pass.setPipeline(this.pipelines.surfaces);
      pass.setBindGroup(0, frame.viewGroup);
      pass.setBindGroup(1, frame.surfaceGroup);
      pass.setBindGroup(2, bindGroup(this.device, this.layouts.surfaces, [
        frame.vis.createView(), frame.depth.createView(), { buffer: frame.refs }, frame.gbuffer.createView(), frame.staticShadow.createView(),
        frame.movingShadow.createView(), frame.shadowCompare, { buffer: frame.light }, { buffer: out },
      ]));
      pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
    });
    return { width, height, codes };
  }

  /**
 * What the camera's cull drew last frame, from its view's counts (`args`, view.ts ARGS): clusters and triangles per
 * phase (`late` is zero with occlusion off) and the clusters in the frustum that occlusion rejected.
 */
  async cullStats(args: GPUBuffer): Promise<CullStats> {
    const device = this.device;
    const bytes = 5 * 4;
    const readback = device.createBuffer({ label: "cull stats readback", size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    try {
      const encoder = device.createCommandEncoder({ label: "cull stats" });
      encoder.copyBufferToBuffer(args, ARGS.counts * 4, readback, 0, bytes);
      device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      const [early, late, earlyTriangles, lateTriangles, occluded] = new Uint32Array(readback.getMappedRange());
      readback.unmap();
      return { early: { clusters: early!, triangles: earlyTriangles! }, late: { clusters: late!, triangles: lateTriangles! }, occluded: occluded! };
    } finally {
      readback.destroy();
    }
  }

  /** Art-only: nonempty camera geometry draw commands, not fullscreen lighting/post passes or shadow maps. */
  async artStats(args: GPUBuffer, transparent: boolean): Promise<{ triangles: number; draws: number }> {
    const bytes = ARGS.words * 4;
    const readback = this.device.createBuffer({ label: "art draw stats", size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    try {
      const encoder = this.device.createCommandEncoder({ label: "art draw stats" });
      encoder.copyBufferToBuffer(args, 0, readback, 0, bytes);
      this.device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      const words = new Uint32Array(readback.getMappedRange());
      let triangles = 0, draws = 0;
      for (const phase of [0, ARGS.late]) for (let draw = 0; draw < (transparent ? 5 : 4); draw++) {
        if (draw === 4 && phase !== 0) continue; // Forward's glass draw uses only the merged early argument.
        const indices = words[phase + draw * 5]!;
        if (indices && words[phase + draw * 5 + 1]) { triangles += indices / 3; draws++; }
      }
      readback.unmap();
      return { triangles, draws };
    } finally { readback.destroy(); }
  }
}
