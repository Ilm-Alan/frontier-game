// The sky's static light, baked once. The Milky Way, its dust, hydrogen and cirrus never move in galactic axes, so the
// measured fields (sky-data.ts) are graded into a cube of the display's resolution (sky-backdrop.ts `skyBakeModule`:
// light in rgb, the faint stars' density in a) and the sky pass reads it with one filtered tap per pixel, keeping only
// the stars to draw sharply per pixel. The cube follows the largest frame the renderer draws, and is baked again when
// the fields refine or the frame outgrows it. Renderers share one (an exterior frame draws the same sky).
import type { Frame } from "./frame";
import { compose, shaderModule } from "./shader";
import { skyBakeModule } from "./sky-backdrop";

/** The cube's face sizes: a studio page's, the least a drawn sky gets, and the most (a retina frame's). */
export const BAKE_STUDIO = 256;
const BAKE_MIN = 1024;
const BAKE_MAX = 2048;
const BAKE_STEP = 256;

/**
 * The cube's face side for a frame `height` pixels high. A face spans 90° over its side in texels, its middle texel the
 * coarsest at 2 / side radians; a pixel of a 60° view spans 1.15 / height: a texel is about 1.4 of them, and the filter
 * interpolates the smooth light between (the hydrogen's grain, at 3 octaves, is the finest in it).
 */
function bakeFace(height: number): number {
  return Math.min(BAKE_MAX, Math.max(BAKE_MIN, Math.ceil(1.25 * height / BAKE_STEP) * BAKE_STEP));
}

export class SkyBake {
  /** The baked cube, as a cube for the sky pass; replaced (`revision` counts) when its size changes. */
  view!: GPUTextureView;
  revision = 0;
  /** Counts the bakes done: a sky's lighting map redraws when it changes. */
  generation = 0;
  face = 0;
  private texture: GPUTexture | undefined;
  private target!: GPUBindGroup;
  private dirty = true;
  private readonly cubeSampler: GPUSampler;

  private constructor(
    private readonly device: GPUDevice,
    private readonly pipeline: GPUComputePipeline,
    /** The layout of the group that bakes from a sky's fields: their cube and a nearest sampler. */
    readonly fieldsLayout: GPUBindGroupLayout,
    private readonly outputLayout: GPUBindGroupLayout,
  ) {
    this.cubeSampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    this.resize(BAKE_STUDIO);
  }

  /** The filtering sampler the sky pass reads the cube with. */
  get sampler(): GPUSampler { return this.cubeSampler; }

  static async create(device: GPUDevice): Promise<SkyBake> {
    const C = GPUShaderStage.COMPUTE;
    const output = device.createBindGroupLayout({
      label: "sky bake", entries: [{ binding: 0, visibility: C, storageTexture: { access: "write-only", format: "rgba16float", viewDimension: "2d-array" } }],
    });
    const fields = device.createBindGroupLayout({
      label: "sky bake fields", entries: [{ binding: 0, visibility: C, texture: { viewDimension: "cube" } }, { binding: 1, visibility: C, sampler: {} }],
    });
    const module = await shaderModule(device, "sky bake", compose("", [skyBakeModule]));
    const pipeline = await device.createComputePipelineAsync({
      label: "sky bake", layout: device.createPipelineLayout({ bindGroupLayouts: [output, fields] }), compute: { module, entryPoint: "main" },
    });
    return new SkyBake(device, pipeline, fields, output);
  }

  /** The measured fields changed: bake again. */
  invalidate(): void { this.dirty = true; }

  /** Grows to suit a drawn frame `height` pixels high (never shrinks: the largest frame sets it). */
  fit(height: number): void {
    const face = bakeFace(height);
    if (face > this.face) this.resize(face);
  }

  private resize(face: number): void {
    this.texture?.destroy();
    this.face = face;
    this.texture = this.device.createTexture({
      label: "sky bake", size: [face, face, 6], format: "rgba16float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    });
    this.view = this.texture.createView({ dimension: "cube" });
    this.target = this.device.createBindGroup({
      label: "sky bake", layout: this.outputLayout, entries: [{ binding: 0, resource: this.texture.createView({ dimension: "2d-array" }) }],
    });
    this.revision++;
    this.dirty = true;
  }

  /** Bakes the cube from `fields` (a group of the fields' cube and their nearest sampler) if it is stale. */
  record(frame: Frame, fields: GPUBindGroup): void {
    if (!this.dirty) return;
    this.dirty = false;
    this.generation++;
    frame.compute("sky bake", pass => {
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, this.target);
      pass.setBindGroup(1, fields);
      pass.dispatchWorkgroups(this.face / 8, this.face / 8, 6);
    });
  }
}
