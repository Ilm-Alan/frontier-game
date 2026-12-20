// The depth pyramid (hi-Z): each level halves the one below, keeping per texel the farthest depth of the texels it
// covers (reversed-Z, so the minimum). Occlusion culling asks it: a sphere nearer than everything behind it is hidden.
//
// Level 0 is the depth buffer itself (read directly); pyramid mip j is level j + 1. The pyramid covers the frame's
// rect (`view.size`): level j's size is the rect's halved j times, rounding down as WebGPU mips do, and a level's last
// texel also covers the odd row or column the halving dropped, so texel ⌊p / 2^level⌋, clamped to the level's size,
// covers pixel p at every level: the bounds hold at the edges too.
//
// One dispatch builds four levels: each workgroup takes 16 × 16 source texels down to one through workgroup memory.
// A non-last texel of any level covers an exact power-of-two block; the last covers its row or column's rest.
// The last workgroup therefore takes up to 31 source texels a side, without needing another workgroup's results.
import type { Frame } from "./frame";
import { compose, shaderModule, wgsl } from "./shader";
import { viewModule } from "./wgsl";

/** Four outputs fit core WebGPU's storage-texture binding limit. */
const PASS_LEVELS = 4;
const SOURCE_SIDE = 1 << PASS_LEVELS;
const GROUP_SIDE = SOURCE_SIDE >> 2;
const SHARED_SIDE = GROUP_SIDE * 2;

/**
 * Reads the pyramid for its users, who declare `hizDepth` (the depth buffer) and `hiz` (the pyramid, every mip).
 * `hizCell` is the farthest depth over the cell of `level` that covers `pixel` (full resolution).
 */
export const hizReadModule = wgsl("hi-z read", /* wgsl */ `
fn hizLevels() -> i32 { return i32(textureNumLevels(hiz)) + 1; }

fn hizCell(pixel: vec2i, level: i32) -> f32 {
  let size = max(vec2i(view.size.xy) >> vec2u(u32(level)), vec2i(1));
  let p = clamp(pixel >> vec2u(u32(level)), vec2i(0), size - 1);
  if (level == 0) { return textureLoad(hizDepth, p, 0); }
  return textureLoad(hiz, p, level - 1).x;
}
`, [viewModule]);

/** Four levels from the depth buffer (`first`) or the last-built pyramid mip. */
const reduceModule = (first: boolean) => wgsl(`hi-z from ${first ? "depth" : "level"}`, /* wgsl */ `
@group(0) @binding(0) var source: ${first ? "texture_depth_2d" : "texture_2d<f32>"};
${Array.from({ length: PASS_LEVELS }, (_, k) => `@group(0) @binding(${k + 1}) var level${k + 1}: texture_storage_2d<r32float, write>;`).join("\n")}
@group(0) @binding(${PASS_LEVELS + 1}) var<uniform> params: vec4u; // xy: the source's rect, z: the levels to write (the pyramid may end sooner)

// Level 2 occupies the larger region; levels 3 and 4 alternate between the smaller and larger regions.
var<workgroup> levels: array<f32, ${SHARED_SIDE * SHARED_SIDE + GROUP_SIDE * GROUP_SIDE}>;

/** Level k's size, k levels above the source. */
fn size(k: u32) -> vec2i { return max(vec2i(params.xy) >> vec2u(k), vec2i(1)); }

/** The last texel of level k - 1 under texel q of level k: q·2 + 1, or the level's last under its last (the dropped one too). */
fn under(q: vec2i, k: u32) -> vec2i { return select(q * 2 + 1, size(k - 1u) - 1, q == size(k) - 1); }

fn store(k: u32, q: vec2i, farthest: f32) {
  if (k > params.z) { return; }
  let value = vec4f(farthest, 0.0, 0.0, 0.0);
  switch k {
${Array.from({ length: PASS_LEVELS }, (_, k) => `    ${k + 1 < PASS_LEVELS ? `case ${k + 1}u` : "default"}: { textureStore(level${k + 1}, q, value); }`).join("\n")}
  }
}

@compute @workgroup_size(${GROUP_SIDE}, ${GROUP_SIDE})
fn main(@builtin(workgroup_id) workgroupId: vec3u, @builtin(local_invocation_id) invocation: vec3u) {
  let tile = vec2i(workgroupId.xy);
  // Include the row and column dropped by the final halving in the last workgroup.
  let atEnd = tile == size(${PASS_LEVELS}u) - 1;
  // Levels 1 and 2 from the source: each invocation takes level-2 texels and writes the level-1 texels under them.
  let count2 = select(vec2i(${GROUP_SIDE}), size(2u) - tile * ${GROUP_SIDE}, atEnd);
  for (var y = i32(invocation.y); y < count2.y; y += ${GROUP_SIDE}) {
    for (var x = i32(invocation.x); x < count2.x; x += ${GROUP_SIDE}) {
      let q2 = tile * ${GROUP_SIDE} + vec2i(x, y);
      let end1 = under(q2, 2u);
      var farthest2 = 1.0;
      for (var y1 = q2.y * 2; y1 <= end1.y; y1++) {
        for (var x1 = q2.x * 2; x1 <= end1.x; x1++) {
          let end0 = under(vec2i(x1, y1), 1u);
          var farthest1 = 1.0;
          for (var y0 = y1 * 2; y0 <= end0.y; y0++) {
            for (var x0 = x1 * 2; x0 <= end0.x; x0++) { farthest1 = min(farthest1, textureLoad(source, vec2i(x0, y0), 0)${first ? "" : ".x"}); }
          }
          store(1u, vec2i(x1, y1), farthest1);
          farthest2 = min(farthest2, farthest1);
        }
      }
      store(2u, q2, farthest2);
      levels[y * ${SHARED_SIDE} + x] = farthest2;
    }
  }
  workgroupBarrier();
  // Finish in shared memory, alternating regions after every barrier.
  let p = vec2i(invocation.xy);
  for (var k = 3u; k <= ${PASS_LEVELS}u; k++) {
    let odd = (k & 1u) == 1u;
    let span = ${SOURCE_SIDE} >> k;
    let count = select(vec2i(span), size(k) - tile * span, atEnd);
    if (all(p < count)) {
      let q = tile * span + p;
      let end = under(q, k) - tile * span * 2;
      let below = select(${SHARED_SIDE * SHARED_SIDE}, 0, odd);
      let stride = select(${GROUP_SIDE}, ${SHARED_SIDE}, odd);
      var farthest = 1.0;
      for (var y = p.y * 2; y <= end.y; y++) {
        for (var x = p.x * 2; x <= end.x; x++) { farthest = min(farthest, levels[below + y * stride + x]); }
      }
      store(k, q, farthest);
      levels[${SHARED_SIDE * SHARED_SIDE} - below + p.y * (${GROUP_SIDE + SHARED_SIDE} - stride) + p.x] = farthest;
    }
    workgroupBarrier();
  }
}
`);

export class HiZ {
  /** The pyramid: mip j holds level j + 1 (half the depth buffer's size at mip 0). */
  private texture: GPUTexture | undefined;
  /** Every mip, for the readers' `hiz` binding (`hizReadModule`). */
  view: GPUTextureView | undefined;
  /** Per dispatch: its source, its four levels' mips and its parameters. */
  private groups: GPUBindGroup[] = [];
  /** Per dispatch, at a 256-byte stride: its source's rect and how many levels it writes (`params` in the reduce). */
  private paramBuffer: GPUBuffer | undefined;
  /** The rect the parameters were last written for, and each dispatch's workgroups. */
  private rect: [number, number] = [0, 0];
  private grids: [number, number][] = [];

  private constructor(
    private readonly device: GPUDevice,
    private readonly layouts: { fromDepth: GPUBindGroupLayout; fromLevel: GPUBindGroupLayout },
    private readonly pipelines: { fromDepth: GPUComputePipeline; fromLevel: GPUComputePipeline },
    /** Where a dispatch past the pyramid's last mip writes its levels: a layer each, never read. */
    private readonly spare: GPUTexture,
  ) {}

  static async create(device: GPUDevice): Promise<HiZ> {
    const C = GPUShaderStage.COMPUTE;
    const outputs: GPUBindGroupLayoutEntry[] = Array.from({ length: PASS_LEVELS }, (_, k) => (
      { binding: k + 1, visibility: C, storageTexture: { access: "write-only", format: "r32float" } }
    ));
    const params: GPUBindGroupLayoutEntry = { binding: PASS_LEVELS + 1, visibility: C, buffer: { type: "uniform" } };
    const layouts = {
      fromDepth: device.createBindGroupLayout({
        label: "hi-z from depth", entries: [{ binding: 0, visibility: C, texture: { sampleType: "depth" } }, ...outputs, params],
      }),
      fromLevel: device.createBindGroupLayout({
        label: "hi-z from level", entries: [{ binding: 0, visibility: C, texture: { sampleType: "unfilterable-float" } }, ...outputs, params],
      }),
    };
    const [fromDepth, fromLevel] = await Promise.all(([true, false] as const).map(async first => {
      const module = reduceModule(first);
      return device.createComputePipelineAsync({
        label: module.name,
        layout: device.createPipelineLayout({ bindGroupLayouts: [first ? layouts.fromDepth : layouts.fromLevel] }),
        compute: { module: await shaderModule(device, module.name, compose("", [module])), entryPoint: "main" },
      });
    }));
    const spare = device.createTexture({
      label: "hi-z spare", size: [1, 1, PASS_LEVELS - 1], format: "r32float", usage: GPUTextureUsage.STORAGE_BINDING,
    });
    return new HiZ(device, layouts, { fromDepth: fromDepth!, fromLevel: fromLevel! }, spare);
  }

  /** Fits the pyramid to the depth buffer's allocation (reallocated only when that changes) and binds its dispatches. */
  resize(depth: GPUTexture): void {
    const width = Math.max(1, depth.width >> 1), height = Math.max(1, depth.height >> 1);
    if (!this.texture || this.texture.width !== width || this.texture.height !== height) {
      this.texture?.destroy();
      this.paramBuffer?.destroy();
      const levels = Math.floor(Math.log2(Math.max(width, height))) + 1;
      this.texture = this.device.createTexture({
        label: "hi-z", size: [width, height], format: "r32float", mipLevelCount: levels,
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
      });
      this.paramBuffer = this.device.createBuffer({
        label: "hi-z params", size: Math.ceil(levels / PASS_LEVELS) * 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this.view = this.texture.createView();
      this.rect = [0, 0];
    }
    const texture = this.texture, paramBuffer = this.paramBuffer!, levels = texture.mipLevelCount;
    const mip = (j: number) => texture.createView({ baseMipLevel: j, mipLevelCount: 1 });
    this.groups = Array.from({ length: Math.ceil(levels / PASS_LEVELS) }, (_, d) => {
      const first = d * PASS_LEVELS;
      return this.device.createBindGroup({
        layout: d === 0 ? this.layouts.fromDepth : this.layouts.fromLevel,
        entries: [
          { binding: 0, resource: d === 0 ? depth.createView() : mip(first - 1) },
          ...Array.from({ length: PASS_LEVELS }, (_, k) => (
            { binding: k + 1, resource: first + k < levels ? mip(first + k) : this.spare.createView({ dimension: "2d", baseArrayLayer: first + k - levels, arrayLayerCount: 1 }) }
          )),
          { binding: PASS_LEVELS + 1, resource: { buffer: paramBuffer, offset: d * 256, size: 16 } },
        ],
      });
    });
  }

  /** Rebuilds every level from the depth buffer as it stands, over its top-left `width` × `height` (the frame's rect). */
  build(frame: Frame, name: string, width: number, height: number): void {
    if (this.rect[0] !== width || this.rect[1] !== height) {
      this.rect = [width, height];
      const levels = this.texture!.mipLevelCount;
      const data = new Uint32Array(this.groups.length * 64);
      this.grids = this.groups.map((_, d) => {
        // The source's rect: the frame's at level 0, else the mip below the dispatch's first level.
        const shift = d * PASS_LEVELS;
        const source = [Math.max(1, width >> shift), Math.max(1, height >> shift)] as const;
        data.set([source[0], source[1], Math.min(PASS_LEVELS, levels - shift)], d * 64);
        return [Math.max(1, source[0] >> PASS_LEVELS), Math.max(1, source[1] >> PASS_LEVELS)];
      });
      this.device.queue.writeBuffer(this.paramBuffer!, 0, data);
    }
    frame.compute(name, pass => {
      this.grids.forEach(([x, y], d) => {
        pass.setPipeline(d === 0 ? this.pipelines.fromDepth : this.pipelines.fromLevel);
        pass.setBindGroup(0, this.groups[d]!);
        pass.dispatchWorkgroups(x, y);
      });
    });
  }
}
