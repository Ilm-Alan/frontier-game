import type { Frame } from "./frame";
import type { Lighting } from "./lighting";
import { compose, shaderModule, type WgslModule } from "./shader";
import { AIR_OF } from "./sky-atmosphere";
import { mapModule, mipModule, prefilterModule, REFLECTION_LEVELS } from "./sky-map";
import { skyMapChanged } from "./sky-refresh";
import type { SkyLight } from "./sky-exposure";
import { HARMONICS_BYTES, HARMONICS_LEVEL, harmonicsProjectModule } from "./space-light";
import { SKY_FIELDS } from "../shared/sky-data";
import { BAKED_BINDING, BODY_CODE, CELLS_BINDING, FAINT_BINDING, FAINT_CELLS_BINDING, MAX_SKY_BODIES, skyDepthModule, skyPassModule, STARS_BINDING } from "./sky-view";
import { cloudDrift, EARTH_TEXTURES, EarthTurnClock, writeEarthPrime } from "../shared/earth-light";
import { BODY_MAPS, type SkyAssets } from "./sky-assets";

/** The octahedral sky map's side and its mips (down to 1 × 1). */
const MAP_SIZE = 256;
const MAP_MIPS = 9;
/** When the sky's inputs change (a doorway's light, the eye flying on) the map is redrawn at most every MAP_CHANGE_MS. */
const MAP_CHANGE_MS = 100;
/** WGSL `Sky`: the sun, the counts, the system's axes, and MAX_SKY_BODIES bodies of four vectors. */
const SKY_FLOATS = 16 + MAX_SKY_BODIES * 16;

export class Sky {
  /** The octahedral sky and GGX reflection map in layers 0 and 1, with their trilinear sampler. */
  readonly mapView: GPUTextureView;
  readonly mapSampler: GPUSampler;
  /**
   * The sky's light without the sun as nine spherical harmonics (space-light.ts `skyHarmonicsModule`), for the GI
   * sample group: projected from the map whenever it is drawn.
   */
  readonly harmonics: GPUBuffer;
  private readonly harmonicsWork: GPUBuffer;
  private readonly harmonicsGroup: GPUBindGroup;
  private readonly uniform: GPUBuffer;
  private readonly map: GPUTexture;
  private readonly bodySampler: GPUSampler;
  /** The bake revision this sky last bound, and the bake generation its map was last drawn from. */
  private boundBake = -1;
  private mapBake = -1;
  private group!: GPUBindGroup;
  private readonly depthGroup: GPUBindGroup;
  private readonly mapGroups: GPUBindGroup[];
  private readonly reflectionGroups: GPUBindGroup[];
  private targetGroup: GPUBindGroup | undefined;
  private readonly data = new Float32Array(SKY_FLOATS);
  private readonly earthTurn = new EarthTurnClock();
  private bodyCount = 0;
  private readonly inputs = new Float32Array(SKY_FLOATS + 5);
  private readonly drawn = new Float32Array(SKY_FLOATS + 5);
  private drawnAt = -Infinity;
  private mapDirty = true;

  private constructor(
    private readonly device: GPUDevice,
    private readonly light: GPUBuffer,
    private readonly layouts: Record<"sky" | "target" | "map" | "mip" | "prefilter" | "depth" | "harmonics", GPUBindGroupLayout>,
    private readonly pipelines: {
      pass: GPUComputePipeline; map: GPUComputePipeline; mip: GPUComputePipeline; prefilter: GPUComputePipeline;
      depth: GPURenderPipeline; harmonics: GPUComputePipeline;
    },
    readonly assets: SkyAssets,
  ) {
    const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING;
    // Copyable, so dev tools can read the map back.
    this.map = device.createTexture({
      label: "sky map and reflections", size: [MAP_SIZE, MAP_SIZE, 2], format: "rgba16float", mipLevelCount: MAP_MIPS, usage: usage | GPUTextureUsage.COPY_SRC,
    });
    this.mapView = this.map.createView({ dimension: "2d-array" });
    this.mapSampler = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" });
    this.uniform = device.createBuffer({ label: "sky", size: SKY_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.bodySampler = device.createSampler({
      addressModeU: "repeat", magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", maxAnisotropy: 16,
    });
    this.bindSky();
    assets.use(() => {
      this.bindSky();
      this.mapDirty = true;
    });
    this.depthGroup = device.createBindGroup({ label: "sky depth", layout: layouts.depth, entries: [{ binding: 0, resource: { buffer: this.uniform } }] });
    const entries = (list: GPUBindingResource[]) => list.map((resource, binding) => ({ binding, resource }));
    const level = (mip: number) => this.map.createView({ dimension: "2d", baseArrayLayer: 0, arrayLayerCount: 1, baseMipLevel: mip, mipLevelCount: 1 });
    this.mapGroups = Array.from({ length: MAP_MIPS }, (_, mip) => mip === 0
      ? device.createBindGroup({ label: "sky map", layout: layouts.map, entries: entries([level(0)]) })
      : device.createBindGroup({ label: `sky mip ${mip}`, layout: layouts.mip, entries: entries([level(mip - 1), level(mip)]) }));
    const mapSource = this.map.createView({ dimension: "2d", baseArrayLayer: 0, arrayLayerCount: 1 });
    this.reflectionGroups = Array.from({ length: REFLECTION_LEVELS }, (_, level) => device.createBindGroup({
      label: `sky reflections ${level}`, layout: layouts.prefilter,
      entries: entries([mapSource, this.mapSampler, this.map.createView({
        dimension: "2d", baseArrayLayer: 1, arrayLayerCount: 1, baseMipLevel: level, mipLevelCount: 1,
      })]),
    }));
    this.harmonics = device.createBuffer({ label: "sky harmonics", size: HARMONICS_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.harmonicsWork = device.createBuffer({ label: "sky harmonics work", size: HARMONICS_BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    this.harmonicsGroup = device.createBindGroup({
      label: "sky harmonics", layout: layouts.harmonics,
      entries: entries([level(HARMONICS_LEVEL), { buffer: this.uniform, size: 16 }, { buffer: this.harmonicsWork }]),
    });
  }

  /** `assets`: what this sky draws from, its own or another sky's (the exterior frame's sky takes the renderer's). */
  static async create(device: GPUDevice, light: GPUBuffer, viewLayout: GPUBindGroupLayout, assets: Promise<SkyAssets>): Promise<Sky> {
    const { COMPUTE: C, FRAGMENT: F } = GPUShaderStage;
    const layout = (label: string, entries: GPUBindGroupLayoutEntry[]) => device.createBindGroupLayout({ label, entries });
    const storage = (binding: number): GPUBindGroupLayoutEntry =>
      ({ binding, visibility: C, storageTexture: { access: "write-only", format: "rgba16float" } });
    const uniform = (binding: number, visibility: number = C): GPUBindGroupLayoutEntry => ({ binding, visibility, buffer: { type: "uniform" } });
    const texture = (binding: number, viewDimension: GPUTextureViewDimension = "2d"): GPUBindGroupLayoutEntry =>
      ({ binding, visibility: C, texture: { viewDimension } });
    const layouts = {
      sky: layout("sky", [
        uniform(0), uniform(1), uniform(2), texture(3), texture(4, "3d"), texture(6, "2d-array"), { binding: 7, visibility: C, sampler: {} },
        texture(8, "2d-array"), texture(9, "2d-array"), { binding: 10, visibility: C, sampler: {} },
        texture(BAKED_BINDING, "cube"), { binding: BAKED_BINDING + 1, visibility: C, sampler: {} },
        ...EARTH_TEXTURES.map(({ layers }, i) => texture(13 + i, layers > 1 ? "2d-array" : "2d")),
        { binding: STARS_BINDING, visibility: C, buffer: { type: "read-only-storage" } },
        { binding: CELLS_BINDING, visibility: C, buffer: { type: "read-only-storage" } },
        { binding: FAINT_BINDING, visibility: C, buffer: { type: "read-only-storage" } },
        { binding: FAINT_CELLS_BINDING, visibility: C, buffer: { type: "read-only-storage" } },
      ]),
      target: layout("sky target", [
        { binding: 0, visibility: C, texture: { sampleType: "depth" } }, { binding: 1, visibility: C, texture: { sampleType: "uint" } },
        { binding: 2, visibility: C, storageTexture: { access: "write-only", format: "rgba32uint", viewDimension: "2d-array" } },
      ]),
      map: layout("sky map", [storage(0)]),
      mip: layout("sky mip", [{ binding: 0, visibility: C, texture: { sampleType: "unfilterable-float" } }, storage(1)]),
      prefilter: layout("sky prefilter", [texture(0), { binding: 1, visibility: C, sampler: {} }, storage(2)]),
      depth: layout("sky depth", [uniform(0, F)]),
      harmonics: layout("sky harmonics", [
        { binding: 0, visibility: C, texture: { sampleType: "unfilterable-float" } }, uniform(1),
        { binding: 2, visibility: C, buffer: { type: "storage" } },
      ]),
    };
    const module = (label: string, source: WgslModule) => shaderModule(device, label, compose("", [source]));
    const pipeline = async (label: string, source: WgslModule, groups: GPUBindGroupLayout[]) =>
      device.createComputePipelineAsync({
        label, layout: device.createPipelineLayout({ bindGroupLayouts: groups }), compute: { module: await module(label, source), entryPoint: "main" },
      });
    // The pass compiles beside the assets' bake and tables.
    const [pass, map, mip, prefilter, harmonics, depth, made] = await Promise.all([
      pipeline("sky", skyPassModule, [viewLayout, layouts.sky, layouts.target]),
      pipeline("sky map", mapModule, [layouts.map, layouts.sky]),
      pipeline("sky mip", mipModule, [layouts.mip]),
      pipeline("sky prefilter", prefilterModule, [layouts.prefilter]),
      pipeline("sky harmonics", harmonicsProjectModule, [layouts.harmonics]),
      module("sky depth", skyDepthModule).then(depthModule => device.createRenderPipelineAsync({
        label: "sky depth", layout: device.createPipelineLayout({ bindGroupLayouts: [viewLayout, layouts.depth] }),
        vertex: { module: depthModule, entryPoint: "vs" },
        fragment: { module: depthModule, entryPoint: "fs", targets: [{ format: "r32uint" }] },
        primitive: { topology: "triangle-list" },
        depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" },
      })),
      assets,
    ]);
    return new Sky(device, light, layouts, { pass, map, mip, prefilter, depth, harmonics }, made);
  }

  /** The sky group: the light, the bodies, the air, each map as loaded so far, the tables, and the star catalogue. */
  private bindSky(): void {
    const a = this.assets;
    const arrayView = (texture: GPUTexture) => texture.createView({ dimension: "2d-array" });
    const entries: GPUBindGroupEntry[] = [
      { binding: 0, resource: { buffer: this.light } }, { binding: 1, resource: { buffer: this.uniform } },
      { binding: 2, resource: { buffer: a.airs } }, { binding: 4, resource: a.lattice.createView() },
      ...BODY_MAPS.flatMap((map, slot) => map.name === SKY_FIELDS.name ? [] : [{
        binding: map.binding, resource: a.maps[slot]!.createView({ dimension: "layers" in map && map.layers > 1 ? "2d-array" : "2d" }),
      }]),
      { binding: 7, resource: this.bodySampler }, { binding: 8, resource: arrayView(a.transmittance) },
      { binding: 9, resource: arrayView(a.multiscatter) }, { binding: 10, resource: a.lutSampler },
      { binding: BAKED_BINDING, resource: a.bake.view }, { binding: BAKED_BINDING + 1, resource: a.bake.sampler },
      { binding: STARS_BINDING, resource: { buffer: a.stars } }, { binding: CELLS_BINDING, resource: { buffer: a.cells } },
      { binding: FAINT_BINDING, resource: { buffer: a.faint } }, { binding: FAINT_CELLS_BINDING, resource: { buffer: a.faintCells } },
    ];
    this.boundBake = a.bake.revision;
    this.group = this.device.createBindGroup({ label: "sky", layout: this.layouts.sky, entries });
  }

  /**
   * The frame's sky: the bodies as the eye sees them, the stars and the drawn backdrop at `light` (sky-exposure.ts),
   * and whether the map needs drawing.
   */
  update(lighting: Lighting, now: number, light: SkyLight, turnSpeed: number): void {
    const { sky } = lighting;
    const d = this.data;
    d.fill(0);
    d[0] = sky.sunDirection[0]; d[1] = sky.sunDirection[1]; d[2] = sky.sunDirection[2]; d[3] = sky.sunAngularRadius;
    const bodies = sky.bodies;
    this.bodyCount = Math.min(bodies.length, MAX_SKY_BODIES);
    d[4] = this.bodyCount;
    d[6] = Math.min(sky.behindSun, this.bodyCount);
    d.set(sky.axes.x, 8);
    d.set(sky.axes.y, 12);
    for (let i = 0; i < this.bodyCount; i++) {
      const body = bodies[bodies.length - this.bodyCount + i]!, o = 16 + i * 16;
      d[o] = body.center[0]; d[o + 1] = body.center[1]; d[o + 2] = body.center[2]; d[o + 3] = body.radius;
      d.set(body.north, o + 4); d[o + 7] = BODY_CODE[body.kind];
      d.set(body.prime, o + 8);
      d.set(body.toSun, o + 12); d[o + 15] = AIR_OF[body.kind];
    }
    // The visible geographic frame stays exact; the lighting map follows changes resolved at its own texel size.
    const skyTime = lighting.skyTime ?? now, turn = this.earthTurn.angle(skyTime, turnSpeed);
    const drift = cloudDrift(skyTime);
    for (let i = 0; i < this.bodyCount; i++) {
      const body = bodies[bodies.length - this.bodyCount + i]!;
      if (body.kind !== "EARTH") continue;
      const o = 16 + i * 16;
      writeEarthPrime(d, o + 8, body.north, body.prime, turn);
      d[o + 11] = drift;
    }
    d[5] = light.stars; d[7] = light.gain;
    this.device.queue.writeBuffer(this.uniform, 0, d);
    const inputs = this.inputs;
    inputs.set(d);
    inputs.set(lighting.sunColor, SKY_FLOATS);
    inputs[SKY_FLOATS + 3] = lighting.bodyLight ?? 1; inputs[SKY_FLOATS + 4] = lighting.exposure;
    const changed = now - this.drawnAt > MAP_CHANGE_MS && skyMapChanged(this.drawn, inputs, MAP_SIZE);
    if (this.mapDirty || changed) {
      this.mapDirty = true;
      this.drawn.set(inputs);
      this.drawnAt = now;
    }
  }

  /** Redraws the map, its mips, its GGX levels and its harmonics when the sky changed. */
  prepare(frame: Frame): void {
    const { bake } = this.assets;
    if (this.boundBake !== bake.revision) this.bindSky();
    if (this.assets.fieldsLoaded) bake.record(frame, this.assets.fieldsGroup);
    if (this.mapBake !== bake.generation) {
      this.mapBake = bake.generation;
      this.mapDirty = true;
    }
    if (!this.mapDirty) return;
    this.mapDirty = false;
    frame.compute("sky map", pass => {
      pass.setPipeline(this.pipelines.map);
      pass.setBindGroup(0, this.mapGroups[0]!);
      pass.setBindGroup(1, this.group);
      pass.dispatchWorkgroups(MAP_SIZE / 8, MAP_SIZE / 8);
      pass.setPipeline(this.pipelines.mip);
      for (let mip = 1; mip < MAP_MIPS; mip++) {
        pass.setBindGroup(0, this.mapGroups[mip]!);
        const side = MAP_SIZE >> mip;
        pass.dispatchWorkgroups(Math.ceil(side / 8), Math.ceil(side / 8));
      }
    });
    frame.compute("sky reflections", pass => {
      pass.setPipeline(this.pipelines.prefilter);
      for (let level = 0; level < REFLECTION_LEVELS; level++) {
        pass.setBindGroup(0, this.reflectionGroups[level]!);
        const side = MAP_SIZE >> level;
        pass.dispatchWorkgroups(Math.ceil(side / 8), Math.ceil(side / 8));
      }
    });
    frame.compute("sky harmonics", pass => {
      pass.setPipeline(this.pipelines.harmonics);
      pass.setBindGroup(0, this.harmonicsGroup);
      pass.dispatchWorkgroups(1);
    });
    frame.encoder.copyBufferToBuffer(this.harmonicsWork, 0, this.harmonics, 0, HARMONICS_BYTES);
  }

  /** Binds the frame's depth, visibility buffer and packed G-buffer (after a resize). */
  target(depth: GPUTexture, vis: GPUTexture, gbuffer: GPUTexture): void {
    if (this.assets.bodyMaps) this.assets.bake.fit(gbuffer.height);
    this.targetGroup = this.device.createBindGroup({
      label: "sky target", layout: this.layouts.target,
      entries: [{ binding: 0, resource: depth.createView() }, { binding: 1, resource: vis.createView() },
        { binding: 2, resource: gbuffer.createView({ dimension: "2d-array" }) }],
    });
  }

  /** The bodies' depth into the camera's visibility pass (its viewport set): nothing when the sky holds none. */
  drawDepth(pass: GPURenderPassEncoder, viewGroup: GPUBindGroup): void {
    if (!this.bodyCount) return;
    pass.setPipeline(this.pipelines.depth);
    pass.setBindGroup(0, viewGroup);
    pass.setBindGroup(1, this.depthGroup);
    pass.draw(3);
  }

  /** The full-resolution sky into every background and body pixel of the G-buffer. */
  draw(frame: Frame, viewGroup: GPUBindGroup, width: number, height: number): void {
    frame.compute("sky", pass => {
      pass.setPipeline(this.pipelines.pass);
      pass.setBindGroup(0, viewGroup);
      pass.setBindGroup(1, this.group);
      pass.setBindGroup(2, this.targetGroup!);
      pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
    });
  }
}
