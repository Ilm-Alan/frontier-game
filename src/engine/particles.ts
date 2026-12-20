// GPU particles: sparks, smoke, dust, debris, embers and motes, simulated and drawn on the GPU in their tens of
// thousands. The view defines looks (`define`: colour and size over life, drag, gravity, curl-noise turbulence,
// collision, a shape or an effect flipbook, lit or emissive, blended or added) and queues bursts each frame (`emit`).
// Each frame one compute pass spawns the bursts into free slots of a fixed pool, steps every live particle (bouncing
// off what the depth buffer shows, with the G-buffer's normal), culls it to the view and lists it for drawing: added
// particles in any order, blended ones counting-sorted back to front by distance. The forward pass then draws both
// lists as camera-facing or velocity-stretched quads, faded where they meet the scene's depth. Lit particles take
// the sun through the static shadow map (with forward scattering) and the probes; unlit ones give off light in display
// terms, eased under the added light's shoulder (forward.ts `unlitModule`).
import type { Frame } from "./frame";
import type { Vec3 } from "./math";
import { drawModule } from "./particle-draw";
import { BINS, CAPACITY, FLAGS, PARTICLE_BYTES, SPAWN_RADIAL, simulateModule } from "./particle-simulate";
import { compose, shaderModule } from "./shader";
import { HDR_FORMAT } from "./targets";

/** Bursts queued in one frame. */
const MAX_SPAWNS = 4096;
const SPAWN_BYTES = 128;
const MAX_KINDS = 256;
const KIND_BYTES = 128;
/** The longest step the simulation takes: a stalled tab resumes without flinging everything through the walls. */
const MAX_STEP = 1 / 20;

export type ParticleColor = readonly [number, number, number, number];

/** How one kind of particle looks and moves over its life. */
export interface ParticleLook {
  /** Linear RGB × intensity with alpha (an unlit look's light in display terms): at birth, at `mid` (0–1 of its life, default 0.5) and at death. */
  color: readonly [ParticleColor, ParticleColor, ParticleColor];
  mid?: number;
  /** Half-size in metres at birth and at death, eased by `sizeEase` (an exponent on life, default 1). */
  size: readonly [number, number];
  sizeEase?: number;
  /** A velocity-aligned streak whose length adds this many seconds of its flight (0: a billboard). */
  stretch?: number;
  /** Per second (exponential); gravity in m/s² downward (negative rises). */
  drag?: number;
  gravity?: number;
  /** Curl-noise turbulence: acceleration in m/s², and the noise's frequency per metre. */
  turbulence?: number;
  turbulenceScale?: number;
  /** Bounces off the depth buffer: the share of speed kept off the surface and lost along it; `die` ends it at the first hit. */
  bounce?: { restitution: number; friction: number; die?: boolean };
  /** Metres over which it fades into the surface behind it (soft particles). Default 0.3. */
  soft?: number;
  /**
   * A soft dot, a tapered streak with its hot head forward, a hard-edged chip (debris, grit) or an effect flipbook
   * (4 × 4 frames, stored premultiplied; `random` picks one frame a particle instead of playing them over its life).
   */
  shape: "dot" | "streak" | "chip" | { sheet: string; frames?: readonly [first: number, count: number]; random?: boolean };
  /** Albedo lit by the sun and the probes, `scatter` the forward-scattering anisotropy (0–0.9), `glow` light of its own on top (display terms). */
  lit?: { scatter?: number; glow?: number };
  /** Unlit and blended (fire): the share of its light added rather than blended over. */
  glow?: number;
  blend: "add" | "alpha";
  /** Fades over these shares of its life at birth and at death. */
  fade?: readonly [number, number];
  /** Spin in radians a second, either way at random. */
  spin?: number;
}

/** A burst: `count` particles of `kind` spawned this frame. */
export interface ParticleBurst {
  /** Stable event or entity/tick identity, supplied by the caller. */
  seed: number;
  kind: number;
  count: number;
  at: Readonly<Vec3>;
  /** Spawn spread: within a sphere of `radius`, along the segment `line` from `at`, inside the box of half-extents `box`. */
  radius?: number;
  line?: Readonly<Vec3>;
  box?: Readonly<Vec3>;
  /** Launch directions within `cone` radians of `direction` (none: every way); `radial` flies out from the sphere's centre. */
  direction?: Readonly<Vec3>;
  cone?: number;
  radial?: boolean;
  /** Added to every particle's launch velocity (a moving emitter, a draft). */
  velocity?: Readonly<Vec3>;
  speed: readonly [number, number];
  life: readonly [number, number];
  /** Multiplies the look's size, picked in this range. Default 1. */
  size?: readonly [number, number];
  /** Multiplies the look's colour (linear). Default white. */
  tint?: Readonly<Vec3>;
  /** Multiplies the look's alpha (0–1, in 1/255 steps). Default 1. */
  opacity?: number;
  /** Seconds before the particles appear and start to move. */
  delay?: number;
}
export class Particles {
  private readonly particles: GPUBuffer;
  private readonly kinds: GPUBuffer;
  private readonly dead: GPUBuffer;
  private readonly counters: GPUBuffer;
  private readonly spawns: GPUBuffer;
  private readonly params: GPUBuffer;
  /** Indirect arguments: the added draw, the blended draw (4 vertices, instances counted on the GPU), the sort's scatter. */
  private readonly args: GPUBuffer;
  private readonly lists: { add: GPUBuffer; unsorted: GPUBuffer; sorted: GPUBuffer };
  private readonly kindData = new ArrayBuffer(MAX_KINDS * KIND_BYTES);
  private readonly kindNames = new Map<string, number>();
  /** Each look's spin, radians a second: applied at spawn, either way at random. */
  private readonly spins: number[] = [];
  private readonly spawnData = new ArrayBuffer(MAX_SPAWNS * SPAWN_BYTES);
  private readonly spawnFloats = new Float32Array(this.spawnData);
  private readonly spawnWords = new Uint32Array(this.spawnData);
  private readonly paramData = new ArrayBuffer(32);
  private readonly paramFloats = new Float32Array(this.paramData);
  private readonly paramWords = new Uint32Array(this.paramData);
  /** The floating origin's moves since the last step (space.ts), taken off every particle then. */
  private readonly shiftBy: [number, number, number] = [0, 0, 0];
  private readonly argsReset = new Uint32Array([4, 0, 0, 0, 4, 0, 0, 0, 0, 1, 1, 0]);
  private spawnCount = 0;
  private emitted = 0;
  private pending = 0;
  private clock = 0;
  private kindsDirty = false;
  private resetQueued = true;
  private minimumAge = 0;
  private maximumLife = 0;
  private active = false;
  private computeGroups: { all: GPUBindGroup; scatter: GPUBindGroup } | undefined;
  private drawGroups: { add: GPUBindGroup; alpha: GPUBindGroup } | undefined;
  /** The depth and normal the groups were last bound to (`resize`), so a new effects array rebinds them. */
  private bound: [GPUTexture, GPUTexture] | undefined;

  private constructor(
    private readonly device: GPUDevice,
    private readonly pipelines: {
      emit: GPUComputePipeline; simulate: GPUComputePipeline; prefix: GPUComputePipeline; scatter: GPUComputePipeline; reset: GPUComputePipeline;
      add: GPURenderPipeline; alpha: GPURenderPipeline;
    },
    private readonly layouts: { all: GPUBindGroupLayout; scatter: GPUBindGroupLayout; draw: GPUBindGroupLayout },
    private readonly inputs: { fx: GPUTextureView; fxLayer: (name: string) => number },
    private readonly lightGroup: GPUBindGroup,
    private readonly sampler: GPUSampler,
  ) {
    const { STORAGE, COPY_DST, INDIRECT, UNIFORM } = GPUBufferUsage;
    const buffer = (label: string, size: number, usage: number = STORAGE) => device.createBuffer({ label: `particles ${label}`, size, usage });
    this.particles = buffer("pool", CAPACITY * PARTICLE_BYTES);
    this.kinds = buffer("kinds", MAX_KINDS * KIND_BYTES, STORAGE | COPY_DST);
    this.dead = buffer("free", CAPACITY * 4);
    this.counters = buffer("counters", 16 + BINS * 4, STORAGE | COPY_DST);
    this.spawns = buffer("spawns", MAX_SPAWNS * SPAWN_BYTES, STORAGE | COPY_DST);
    this.params = buffer("params", 32, UNIFORM | COPY_DST);
    this.args = buffer("args", 48, STORAGE | INDIRECT | COPY_DST);
    this.lists = { add: buffer("added", CAPACITY * 4), unsorted: buffer("unsorted", CAPACITY * 4), sorted: buffer("sorted", CAPACITY * 4) };
  }

  static async create(device: GPUDevice, inputs: {
    viewLayout: GPUBindGroupLayout; giLayout: GPUBindGroupLayout;
    fx: GPUTextureView; fxLayer: (name: string) => number; light: GPUBuffer; staticShadow: GPUTexture; shadowCompare: GPUSampler;
  }): Promise<Particles> {
    const { VERTEX: V, FRAGMENT: F, COMPUTE: C } = GPUShaderStage;
    const [simulate, draw] = await Promise.all([
      shaderModule(device, "particle simulate", compose("", [simulateModule])),
      shaderModule(device, "particle draw", compose("", [drawModule])),
    ]);
    const buffer = (binding: number, type: GPUBufferBindingType, visibility: number = C): GPUBindGroupLayoutEntry => ({ binding, visibility, buffer: { type } });
    const all = device.createBindGroupLayout({
      label: "particle simulate",
      entries: [
        buffer(0, "uniform"), buffer(1, "storage"), buffer(2, "read-only-storage"), buffer(3, "storage"), buffer(4, "storage"),
        buffer(5, "read-only-storage"), buffer(6, "storage"), buffer(7, "storage"), buffer(8, "storage"),
        { binding: 10, visibility: C, texture: { sampleType: "depth" } },
        { binding: 11, visibility: C, texture: { sampleType: "uint", viewDimension: "2d-array" } },
      ],
    });
    // The scatter reads the indirect arguments as its dispatch, so its group leaves them out.
    const scatterLayout = device.createBindGroupLayout({
      label: "particle scatter", entries: [buffer(4, "storage"), buffer(8, "storage"), buffer(9, "storage")],
    });
    const drawLayout = device.createBindGroupLayout({
      label: "particle draw",
      entries: [
        buffer(0, "read-only-storage", V), buffer(1, "read-only-storage", V), buffer(2, "read-only-storage", V),
        { binding: 3, visibility: F, texture: { viewDimension: "2d-array" } },
        { binding: 4, visibility: F, sampler: { type: "filtering" } },
        { binding: 5, visibility: F, texture: { sampleType: "depth" } },
      ],
    });
    const lightLayout = device.createBindGroupLayout({
      label: "particle light",
      entries: [
        buffer(0, "uniform", V | F),
        { binding: 1, visibility: V, texture: { sampleType: "depth" } },
        { binding: 2, visibility: V, sampler: { type: "comparison" } },
      ],
    });
    const compute = (entryPoint: string, group: GPUBindGroupLayout) => device.createComputePipelineAsync({
      label: `particles ${entryPoint}`, layout: device.createPipelineLayout({ bindGroupLayouts: [inputs.viewLayout, group] }),
      compute: { module: simulate, entryPoint },
    });
    // Each takes its cover off the lit frame's alpha (forward.ts: the share no effect covers, for the temporal pass).
    const premultiplied: GPUBlendState = { color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }, alpha: { srcFactor: "zero", dstFactor: "one-minus-src-alpha" } };
    const additive: GPUBlendState = { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "zero", dstFactor: "one-minus-src-alpha" } };
    const render = (blend: GPUBlendState) => device.createRenderPipelineAsync({
      label: "particles", layout: device.createPipelineLayout({ bindGroupLayouts: [inputs.viewLayout, drawLayout, lightLayout, inputs.giLayout] }),
      vertex: { module: draw, entryPoint: "vs" },
      fragment: { module: draw, entryPoint: "fs", targets: [{ format: HDR_FORMAT, blend }] },
      primitive: { topology: "triangle-strip" },
      depthStencil: { format: "depth32float", depthWriteEnabled: false, depthCompare: "greater" },
    });
    const [emit, step, prefix, scatter, reset, add, alpha] = await Promise.all([
      compute("emit", all), compute("simulate", all), compute("prefix", all), compute("scatter", scatterLayout), compute("reset", all),
      render(additive), render(premultiplied),
    ]);
    const lightGroup = device.createBindGroup({
      layout: lightLayout,
      entries: [
        { binding: 0, resource: { buffer: inputs.light } }, { binding: 1, resource: inputs.staticShadow.createView() },
        { binding: 2, resource: inputs.shadowCompare },
      ],
    });
    const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" });
    return new Particles(
      device, { emit, simulate: step, prefix, scatter, reset, add, alpha }, { all, scatter: scatterLayout, draw: drawLayout },
      { fx: inputs.fx, fxLayer: inputs.fxLayer }, lightGroup, sampler,
    );
  }

  /** Registers (or redefines) a look under `name`; returns the kind its bursts name. */
  define(name: string, look: ParticleLook): number {
    let index = this.kindNames.get(name);
    if (index === undefined) {
      index = this.kindNames.size;
      if (index >= MAX_KINDS) throw new Error(`particles: more than ${MAX_KINDS} looks`);
      this.kindNames.set(name, index);
    }
    const f = new Float32Array(this.kindData, index * KIND_BYTES, KIND_BYTES / 4);
    look.color.forEach((color, i) => f.set(color, i * 4));
    const shape = look.shape;
    let flags = look.blend === "add" ? FLAGS.add : 0;
    if (look.lit) flags |= FLAGS.lit;
    if (look.bounce) flags |= FLAGS.collide | (look.bounce.die ? FLAGS.dieOnHit : 0);
    if (look.stretch) flags |= FLAGS.stretch;
    // Shapes sample layer 0 too (the fragment samples before it branches) and ignore it.
    let sheet: [number, number, number] = [0, 0, 1];
    if (shape === "dot") flags |= FLAGS.dot;
    else if (shape === "streak") flags |= FLAGS.streak;
    else if (shape === "chip") flags |= FLAGS.chip;
    else {
      const [first, count] = shape.frames ?? [0, 16];
      sheet = [this.inputs.fxLayer(shape.sheet), first, count];
      if (shape.random) flags |= FLAGS.randomFrame;
    }
    f.set([look.size[0], look.size[1], look.sizeEase ?? 1, look.stretch ?? 0], 12);
    f.set([look.drag ?? 0, look.gravity ?? 0, look.turbulence ?? 0, look.turbulenceScale ?? 0.6], 16);
    f.set([look.bounce?.restitution ?? 0, look.bounce?.friction ?? 0, look.soft ?? 0.3, look.mid ?? 0.5], 20);
    f.set([...sheet, flags], 24);
    f.set([look.lit?.scatter ?? 0, look.lit?.glow ?? look.glow ?? 0, look.fade?.[0] ?? 0, look.fade?.[1] ?? 0], 28);
    this.spins[index] = look.spin ?? 0;
    this.kindsDirty = true;
    return index;
  }

  private putVector(at: number, value: Readonly<Vec3> | undefined, fallback = 0): void {
    const f = this.spawnFloats;
    f[at] = value?.[0] ?? fallback; f[at + 1] = value?.[1] ?? fallback; f[at + 2] = value?.[2] ?? fallback;
  }

  /** Queues a burst for this frame; what passes the frame's budget or the free slots is dropped. */
  emit(burst: ParticleBurst): void {
    const count = Math.min(Math.floor(burst.count), CAPACITY - this.emitted);
    if (count <= 0 || this.spawnCount >= MAX_SPAWNS) return;
    if (this.minimumAge >= this.maximumLife) { this.minimumAge = 0; this.maximumLife = 0; }
    this.minimumAge = Math.min(this.minimumAge, -Math.fround(burst.delay ?? 0));
    const life = Math.fround(Math.max(1e-3, burst.life[0], burst.life[1]));
    // The spawn shader's f32 interpolation can round above either endpoint.
    this.maximumLife = Math.max(this.maximumLife, life + Math.abs(life) * 2 ** -21);
    const o = this.spawnCount++ * (SPAWN_BYTES / 4), f = this.spawnFloats, w = this.spawnWords;
    this.putVector(o, burst.at);
    w[o + 3] = this.emitted;
    this.putVector(o + 4, burst.direction);
    f[o + 7] = burst.cone ?? Math.PI;
    this.putVector(o + 8, burst.velocity);
    f[o + 11] = burst.radius ?? 0;
    this.putVector(o + 12, burst.line);
    f[o + 15] = burst.delay ?? 0;
    this.putVector(o + 16, burst.box);
    w[o + 19] = burst.kind | (Math.round(Math.min(1, Math.max(0, burst.opacity ?? 1)) * 255) << 8);
    this.putVector(o + 20, burst.tint, 1);
    w[o + 23] = burst.seed;
    f[o + 24] = burst.speed[0]; f[o + 25] = burst.speed[1]; f[o + 26] = burst.life[0]; f[o + 27] = burst.life[1];
    f[o + 28] = burst.size?.[0] ?? 1; f[o + 29] = burst.size?.[1] ?? 1;
    f[o + 30] = this.spins[burst.kind] ?? 0;
    w[o + 31] = burst.radial ? SPAWN_RADIAL : 0;
    this.emitted += count;
  }

  /** Advances the simulation's clock by `dt` seconds at the next frame (the view's clock: held effects pass 0). */
  advance(dt: number): void {
    this.pending += dt;
  }

  /** The floating origin moved by `delta`: the next step moves every particle with it. */
  shift(delta: readonly [number, number, number]): void {
    for (let k = 0; k < 3; k++) this.shiftBy[k] = this.shiftBy[k]! + delta[k]!;
  }

  /** Frees every particle at the next frame. */
  clear(): void {
    this.resetQueued = true;
    this.spawnCount = 0;
    this.emitted = 0;
    this.minimumAge = 0;
    this.maximumLife = 0;
  }

  /** The effects array was remade larger (textures.ts TextureArray): the draws read the new one. */
  bindFx(fx: GPUTextureView): void {
    this.inputs.fx = fx;
    if (this.bound) this.resize(...this.bound);
  }

  /** Binds this frame size's depth and G-buffer normal (the collision and the soft edges read them). */
  resize(depth: GPUTexture, normal: GPUTexture): void {
    this.bound = [depth, normal];
    const device = this.device;
    const group = (layout: GPUBindGroupLayout, entries: Record<number, GPUBindingResource>) => device.createBindGroup({
      layout, entries: Object.entries(entries).map(([binding, resource]) => ({ binding: Number(binding), resource })),
    });
    const depthView = depth.createView();
    this.computeGroups = {
      all: group(this.layouts.all, {
        0: { buffer: this.params }, 1: { buffer: this.particles }, 2: { buffer: this.kinds }, 3: { buffer: this.dead }, 4: { buffer: this.counters },
        5: { buffer: this.spawns }, 6: { buffer: this.args }, 7: { buffer: this.lists.add }, 8: { buffer: this.lists.unsorted },
        10: depthView, 11: normal.createView(),
      }),
      scatter: group(this.layouts.scatter, { 4: { buffer: this.counters }, 8: { buffer: this.lists.unsorted }, 9: { buffer: this.lists.sorted } }),
    };
    const draw = (list: GPUBuffer) => group(this.layouts.draw, {
      0: { buffer: this.particles }, 1: { buffer: this.kinds }, 2: { buffer: list }, 3: this.inputs.fx, 4: this.sampler, 5: depthView,
    });
    this.drawGroups = { add: draw(this.lists.add), alpha: draw(this.lists.sorted) };
  }

  /**
   * Spawns this frame's bursts, steps the pool and lists what the camera (`view`, group 0) sees. After the scene's
   * depth and normals, before the forward pass.
   */
  simulate(frame: Frame, view: GPUBindGroup): void {
    const groups = this.computeGroups;
    if (!groups) return;
    const dt = Math.min(this.pending, MAX_STEP);
    this.pending = 0;
    this.clock = (this.clock + dt) % 1000;
    this.active = this.resetQueued || this.emitted > 0 || this.minimumAge < this.maximumLife;
    this.minimumAge = Math.fround(this.minimumAge + Math.fround(dt));
    if (!this.active) { this.shiftBy.fill(0); return; }
    const queue = this.device.queue;
    if (this.kindsDirty) {
      queue.writeBuffer(this.kinds, 0, this.kindData, 0, this.kindNames.size * KIND_BYTES);
      this.kindsDirty = false;
    }
    const f = this.paramFloats, w = this.paramWords;
    f[0] = dt; f[1] = this.clock; w[2] = this.spawnCount; w[3] = this.emitted;
    f[4] = this.shiftBy[0]; f[5] = this.shiftBy[1]; f[6] = this.shiftBy[2]; f[7] = 0;
    this.shiftBy.fill(0);
    queue.writeBuffer(this.params, 0, this.paramData);
    if (this.spawnCount) queue.writeBuffer(this.spawns, 0, this.spawnData, 0, this.spawnCount * SPAWN_BYTES);
    queue.writeBuffer(this.args, 0, this.argsReset);
    // Everything but the free count: the blended count and the sort's bins start each frame at zero.
    frame.encoder.clearBuffer(this.counters, 4, 12 + BINS * 4);
    const P = this.pipelines;
    frame.compute("particles", pass => {
      pass.setBindGroup(0, view);
      pass.setBindGroup(1, groups.all);
      if (this.resetQueued) {
        pass.setPipeline(P.reset);
        pass.dispatchWorkgroups(CAPACITY / 64);
        this.resetQueued = false;
      }
      if (this.emitted) {
        pass.setPipeline(P.emit);
        pass.dispatchWorkgroups(Math.ceil(this.emitted / 64));
      }
      pass.setPipeline(P.simulate);
      pass.dispatchWorkgroups(CAPACITY / 64);
      pass.setPipeline(P.prefix);
      pass.dispatchWorkgroups(1);
      pass.setPipeline(P.scatter);
      pass.setBindGroup(1, groups.scatter);
      pass.dispatchWorkgroupsIndirect(this.args, 32);
    });
    this.spawnCount = 0;
    this.emitted = 0;
  }

  /** Draws the listed particles in the forward pass (its view in group 0, the probes in group 3): blended, then added. */
  draw(pass: GPURenderPassEncoder): void {
    const groups = this.drawGroups;
    if (!groups || !this.active) return;
    pass.setBindGroup(2, this.lightGroup);
    pass.setPipeline(this.pipelines.alpha);
    pass.setBindGroup(1, groups.alpha);
    pass.drawIndirect(this.args, 16);
    pass.setPipeline(this.pipelines.add);
    pass.setBindGroup(1, groups.add);
    pass.drawIndirect(this.args, 0);
  }
}
