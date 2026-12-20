// The frame: the sun's shadow maps (the static casters' when the static world changes, the moving ones every frame),
// the camera's visibility buffer culled in two phases against occlusion (what was visible last frame, the depth
// pyramid of that, then the rest tested against it), the material pass into the G-buffer, ambient occlusion,
// lighting, temporal upscaling to the display, and tone mapping onto the canvas. Each pass lives in its own module;
// this one owns the targets and runs the passes the diagnostic switches allow (quality.ts). A scene is
// lit live (its probes traced, `placeProbes`), from its bake (`placeBaked`: the station), or from its rooms' bakes laid
// out as it is placed (`placeCabin`: the cabin); what moves stays live.
import { assetUrl, fetchAsset } from "./assets";
import { ArtDiagnostics, type ArtDiagnosticMode } from "./art-diagnostics";
import type { Bake } from "./bake-format";
import { BakedLight, type BakedAtlases } from "./baked";
import { CabinLight, type CabinScene } from "./cabin-light";
import { CapsuleOccluders } from "./capsules";
import { FrameRecorder, FrameTimer, type Frame, type PassTiming } from "./frame";
import { shippedFinish, type Finish, type FinishSplit } from "./finish";
import { Fxaa } from "./fxaa";
import { FigureShadows } from "./figure-shadows";
import type { ShadowView } from "./shadow-data";
import { Forward } from "./forward";
import { ProbeVolume, type ProbeBox } from "./gi";
import type { Gpu } from "./gpu";
import { HiZ } from "./hiz";
import { LIGHT_FLOATS, packLight, type Camera, type Lighting } from "./lighting";
import { LocalLights } from "./lights";
import { LightFieldMap, type LightField } from "./light-field";
import { mat4, vec3, type Vec3 } from "./math";
import { GPU_MEMORY_BUDGET } from "./memory";
import { lowMemoryDevice } from "./resource-tier";
import { Particles } from "./particles";
import { BC7_FORMAT, readKtx2Array } from "../shared/ktx2";
import { bc7TextureFormat, writeBc7Texture } from "./bc7";
import { createLayouts, createPipelines, type Layouts, type Pipelines } from "./pipelines";
import { Post } from "./post";
import { packPresent, PRESENT_FLOATS, TONE_GAIN } from "./present";
import { DEFAULT_SHADOW_SETTINGS, framePasses, PASSES, qualityOf, type PassId, type ShadowSettings, type Quality } from "./quality";
import { Readbacks, type CullStats, type FrameAlbedo, type FrameSources, type InstanceIds, type Surfaces } from "./readback";
import { SunShadows, sunCoverage } from "./shadows";
import { SUN_TAN } from "../shared/look";
import { encodeRecipes, PAINT_TILE, tileLayout } from "../shared/recipes";
import { SCREEN_SHEET_LAYERS } from "../shared/screens";
import { Skinning } from "./skinning";
import { Sky } from "./sky";
import { SkyAssets } from "./sky-assets";
import { SkyEye } from "./sky-exposure";
import type { SceneRenderer } from "./scene";
import { SpaceFrame, type Placement } from "./space";
import { SPACE_LIGHT_ON, spaceLightBits, type SpaceLightSwitches } from "./space-light";
import { configureTargets, createTargets, destroyTargets, TARGET_AO, TARGET_HISTORY, TARGET_INDIRECT, TARGET_RESOLVE, type Targets } from "./targets";
import { TextureArray } from "./textures";
import { bindGroup, CameraView, skyTurn, View, type SkyAxes } from "./view";
import { recordCamera, recordSunMaps } from "./visibility";
import { GpuWorld, type Instance, type PackHandle } from "./world";
import { spaceBakeMatrix } from "./space-bake";
import type { StandingBake } from "./standing-bake";
import { StandingBakeGpu } from "./standing-bake-gpu";
import { WindowView } from "./window-view";
import { WindowMask } from "./window-mask";

/** The weight in frames of a moving view's history: about the temporal pass's moving blend's window (1 / 0.06). */
const MOVED_WEIGHT = 16;
const NO_TIMINGS: readonly PassTiming[] = [];
const NO_OCCLUDERS: readonly never[] = [];
/**
 * Frames submitted but not yet done on the GPU that `render` allows before it skips a frame. Unbounded, several pages
 * at 60 fps oversubscribed the GPU until Metal's submit blocked and Chrome's GPU thread starved new devices for tens
 * of seconds; bounded, it always resolves, and a player's input is never more than this far behind.
 */
const MAX_FRAMES_IN_FLIGHT = 2;
/**
 * Counts the pipelines `device` compiles until the returned call ends the count, telling `built` each further share of
 * those begun that are done. Every stage begins its compiles within moments of the others and they land one by one
 * through the wait, so the share moves steadily; it only ever moves forward. The device's own methods come back after.
 */
function countPipelines(device: GPUDevice, built: (share: number) => void): () => void {
  const { createRenderPipelineAsync: render, createComputePipelineAsync: compute } = device;
  let begun = 0, done = 0, told = 0;
  const count = <T>(made: Promise<T>) => {
    begun++;
    void made.then(() => {
      done++;
      if (done / begun <= told) return;
      built(done / begun - told);
      told = done / begun;
    }, () => {});
    return made;
  };
  device.createRenderPipelineAsync = descriptor => count(render.call(device, descriptor));
  device.createComputePipelineAsync = descriptor => count(compute.call(device, descriptor));
  return () => {
    device.createRenderPipelineAsync = render;
    device.createComputePipelineAsync = compute;
  };
}

/**
 * A resolve of the frame to the display (temporal.ts) into a pair of images, the frame writing `index` and reading the
 * other: whether that other is a temporal history to blend with (`valid`; never after the look lab's plain resolve) and
 * whether it holds a frame at all (`previous`: open water reflects it), the still view's history weight (STILL in
 * temporal.ts) and the view it was kept for, and the frames it has drawn (its jitter's and its noise's count).
 */
interface Resolve { index: number; valid: boolean; previous: boolean; held: number; camera: Float64Array; frames: number }

/**
 * The look lab's right side of a split (finish.ts `FinishSplit`) while the two sides' scenes differ (TAA's jitter on
 * one side only), for the targets it was made with: its own resolve, its pair, its temporal and present groups.
 */
interface SplitSide {
  targets: Targets;
  history: GPUTexture[];
  emitters: GPUTexture[];
  resolve: Resolve;
  taa: GPUBindGroup[];
  present: GPUBindGroup[];
}

export class Renderer implements SceneRenderer {
  readonly backend = "WebGPU";
  readonly world: GpuWorld;
  /** The floating origin and what is placed in a star system's coordinates (space.ts): the helm's scene. */
  readonly space: SpaceFrame;
  /** The effect flipbooks the forward pass's sprites draw from. */
  readonly fx: TextureArray;
  /** The painted pictures' pages the screens' sprites draw from (forward.ts shape "screen"): a page each, 1024² each. */
  readonly screens: TextureArray;
  /** The paint recipes (src/shared/recipes.ts encodeRecipes): rgba32float, a row a recipe and the palette's ramps last. */
  readonly recipes: GPUTexture;
  /**
 * The paint's tiles (src/shared/recipes.ts PAINT_TILE): two arrays in the device's chosen format; until they
 * arrive the recipe table names no tile and surfaces paint in their flat colour.
 */
  private tiles: { a: GPUTexture; b: GPUTexture };
  private tilesLoading: Promise<void> = Promise.resolve();
  private tilesRefinement: Promise<void> | undefined;
  private tilesRefining = false;
  /** The GPU's per-pass timestamps; absent without `timestamp-query` (gpu.ts). */
  private readonly frameTimer: FrameTimer | undefined;
  private get timer(): FrameTimer | undefined { return this.lastExterior ? this.exterior!.timer : this.frameTimer; }
  private boundRefs: GPUBuffer | null = null;
  private windowMask!: WindowMask;
  private shadingMask: GPUTextureView | null = null;
  private cabinCamera: Camera | null = null;

  /** Resolves once requested effects, coarse sky maps and paint tiles load; refinement is explicit and post-reveal. */
  async texturesReady(scope?: "refine"): Promise<void> {
    if (scope === "refine" && !this.tilesRefinement && !lowMemoryDevice(this.gpu.device)) {
      this.tilesRefining = true;
      this.tilesRefinement = this.tilesLoading.then(() => this.loadTiles(false)).finally(() => { this.tilesRefining = false; });
    }
    await Promise.all([this.fx.ready(), this.sky.assets.ready(scope), scope === "refine" ? this.tilesRefinement ?? this.tilesLoading : this.tilesLoading]);
  }

  /** Resolves once the GPU has finished every frame submitted so far. */
  finished(): Promise<void> {
    return this.gpu.queue.onSubmittedWorkDone();
  }

  /**
 * Dev: 0 lit, 1 albedo, 2 normals, 3 the sun's visibility (maps or the bake, contact and the painted step), 4 ambient
 * occlusion, 5 probe irradiance (a baked surface's bounce), 6 local lights, 7 the figures' shadows alone (the sun's
 * red, the lamps' green), 8 the bake's light alone (its lamps and bounce), 9 all light on a white diffuse receiver.
 */
  debugView = 0;
  /** Opt-in inspection only. Null preserves the ordinary game's entire frame path. */
  artMode: ArtDiagnosticMode | null = null;
  private artDiagnostics: ArtDiagnostics | null = null;

  async inspectGeometry(packs: readonly PackHandle[], instances: readonly Instance[]): Promise<void> {
    if (this.artDiagnostics) this.artDiagnostics.replace(packs, instances);
    else this.artDiagnostics = await ArtDiagnostics.create(this.gpu, this.world, packs, instances);
  }
  /**
 * The frame clock (ms): adaptation and shader time step by it; sky time falls back to it outside a server session.
 * A page drawing identical frames each run (shot's `--frames`, art and effects) steps it frame by frame.
 */
  clock: () => number = () => performance.now();
  /** Review multiplier only; ordinary play always uses the shared clock at 1×. */
  earthTurnSpeed = 1;
  /**
 * Each skippable pass's switch (quality.ts `PASSES`): off, the frame skips it. The bench's ledger
 * and the blind A/B stills turn them off one at a time.
 */
  readonly enabled = Object.fromEntries(PASSES.map(pass => [pass, true])) as Record<PassId, boolean>;
  /**
 * Dev: space-light ingredient switches for matched pricing and review; all enabled for players.
 * Room/cabin light fields fence both the look policy and shading bits.
 */
  spaceLight: SpaceLightSwitches = { ...SPACE_LIGHT_ON };
  private readonly shadowValues: ShadowSettings = { ...DEFAULT_SHADOW_SETTINGS };
  /** The live GPU payload was over its budget at the last frame (`watchBudget`). */
  private overBudget = false;
  private quality: Quality = qualityOf(this.shadowValues);
  /** This frame's sun-map half widths (shadows.ts `sunCoverage`). */
  private readonly coverage = [0, 0, 0];
  private readonly main: View;
  private readonly shadows: SunShadows;
  private readonly standingBake: StandingBakeGpu;
  /** Every figure's own shadow, a tile of one atlas each (figure-shadows.ts). */
  private readonly figureShadows: FigureShadows;
  private readonly figureLight: Vec3 = [0, 1, 0];
  private readonly lampView: ShadowView = { eye: [0, 0, 0], pixel: 0 };
  private readonly shadowEye = new Float32Array(4);
  private readonly light: GPUBuffer;
  private readonly taaParams: GPUBuffer;
  private readonly presentParams: GPUBuffer;
  private layouts!: Layouts;
  private pipelines!: Pipelines;
  /** Each cluster ref's visibility to the camera last frame (one word a ref), read by the early cull, written by the late. */
  private readonly seen: GPUBuffer;
  /** The frame's views by the name their groups go by (`<name>View`, `<name>Cull`), and the version of each one's indices its cull group binds. */
  private readonly views: readonly (readonly [string, View])[];
  private readonly boundIndices = new Map<View, number>();
  private hiz!: HiZ;
  private readbacks!: Readbacks;
  private targets: Targets | undefined;
  /** The lighting pass's group reads the moving casters' map and the figures' atlas: remade when shadow detail changes. */
  private lightingStale = true;
  private boundBakeTable: GPUBuffer | null = null;
  private boundBakeTexture: GPUTexture | null = null;
  private boundFigureAtlas: GPUTexture | null = null;
  private boundLampAtlas: GPUTexture | null = null;
  /** The effects array's revision the material, sprite and particle groups bind (textures.ts TextureArray). */
  private boundFx = 0;
  private boundScreens = 0;
  /** The world's occlusion texture the material group binds (`GpuWorld.occlusionVersion`): remade when a pack grows it. */
  private boundOcclusion = -1;
  private groups: Record<string, GPUBindGroup> = {};
  private readonly samplers: Record<"anisotropic" | "linearClamp" | "pointClamp" | "shadow", GPUSampler>;
  private readonly lightData = new Float32Array(LIGHT_FLOATS);
  private readonly lightWords = new Uint32Array(this.lightData.buffer);
  private readonly taaData = new Float32Array(4);
  private readonly presentData = new Float32Array(PRESENT_FLOATS);
  private readonly running = { ...this.enabled };
  private readonly contactPropsScratch: Instance[] = [];
  private readonly collectContactProp = (_: unknown, instance: Instance): void => { this.contactPropsScratch.push(instance); };
  private readonly lightFrame: Parameters<typeof packLight>[2] = {
    toSun: [0, 0, 0], sunTan: SUN_TAN, seconds: 0, debugView: 0,
    staticFit: { matrix: mat4.create(), texel: 1, depthRange: 1 },
    movingFit: { matrix: mat4.create(), texel: 1, depthRange: 1 },
    cascadeFits: null, staticStrength: 0, ran: { ...this.enabled, gtao: false, indirect: false, history: false },
    pcss: false, temporal: false, field: [0, 0, 0, 0], spaceLight: 0, air: { count: 0, boxes: new Float32Array(0) },
  };
  private readonly cameraOptions = Object.assign(new CameraView(), {
    refCount: 0, refTriangles: new Uint32Array(0), cone: true, subset: 0, occlusion: true, skyTurn: null as Float32Array | null,
  });
  private readonly skyTurnMatrix = mat4.create();
  private readonly recorder: FrameRecorder;
  /**
 * The frame's resolve into the history pair (`Resolve`): the whole frame's, or the left side's of the look lab's
 * split (its right side keeps its own while the sides' scenes differ, `SplitSide`).
 */
  private readonly resolved: Resolve = { index: 0, valid: false, previous: false, held: 0, camera: new Float64Array(7).fill(NaN), frames: 0 };
  /**
 * The finish (finish.ts): the player's Anti-aliasing setting, or the look lab's (scene.ts SceneRenderer) drawn whole
 * or left of the split; the split; and the display share the lab draws instead of the game's setting.
 */
  readonly finish: Finish = shippedFinish();
  finishSplit: FinishSplit | null = null;
  finishScale: number | null = null;
  /** The frame's GPU time is read whenever the adapter has timestamps: on, `gpuFrameMs` reports it. */
  frameTiming = false;
  /** Dev (engine scene.ts SceneRenderer.onFrame): called as each render ends. */
  onFrame: (() => void) | null = null;
  private gpuMs: number | null = null;
  private gpuSerial = 0;
  private gpuAt = 0;
  /** The split's right side while the sides' scenes differ (made with it, freed after it), and the side whose scene the next frame draws. */
  private split: SplitSide | null = null;
  private splitTurn = 0;
  /** FXAA (fxaa.ts), made when a finish asks for it and freed when none does. */
  private fxaa: Fxaa | null = null;
  /** The sky's axes the frame before drew it with (its turn since moves its pixels: View.write `skyTurn`). */
  private skyAxes: SkyAxes | null = null;
  private gi!: ProbeVolume;
  /** The station's bake (baked.ts), and whether the scene placed is lit from a bake (the station's or the cabin's). */
  private readonly baked: BakedLight;
  private bakedScene = false;
  private spaceBakedAt: Placement | null = null;
  private spaceBakedBake: Bake | null = null;
  private readonly spaceBakedMatrix = mat4.create();
  private spaceBakedFlags = -1;
  /** The cabin's light (cabin-light.ts), made when a cabin is first placed, and whether the cabin is the scene placed. */
  private cabin: CabinLight | null = null;
  private cabinPlaced = false;
  /** The placed cabin's decor (its contact pools). */
  private cabinPieces: CabinScene["pieces"] = [];
  /** The emitters' lights: gathered from the placed instances, culled and clustered each frame. */
  private readonly lights: LocalLights;
  /** Space, the sun and Earth: the background pixels and the map the probes and glass read. */
  private sky!: Sky;
  /** What the sky's backdrop shows at: adapts to the view in open space (sky-exposure.ts). */
  private readonly skyEye = new SkyEye();
  private post!: Post;
  private skinning!: Skinning;
  /** The nearest figures' capsules, which the occlusion pass darkens the room's light about (capsules.ts). */
  private readonly capsules: CapsuleOccluders;
  /** The look each surface is lit under, by where it stands (light-field.ts); the scene sets it with its probes. */
  private readonly lightField: LightFieldMap;
  /** Glass and sprites over the lit frame: effects queue their sprites here each frame. */
  private frameForward!: Forward;
  get forward(): Forward { return this.submittingExterior ? this.exterior!.forward : this.frameForward; }
  /** GPU particles keep their own coordinate frame in each environment. */
  private frameParticles!: Particles;
  get particles(): Particles { return this.submittingExterior ? this.exterior!.particles : this.frameParticles; }
  private exterior: Renderer | null = null;
  private exteriorLoading: Promise<void> | null = null;
  private submittingExterior = false;
  private windowFrame = false;
  private windowSkipped = false;
  private windowExposure = 1;
  private exteriorExposure = 1;
  private windowView!: WindowView;
  private rawFrame = false;
  private jitterFrame: number | null = null;
  private lastExterior = false;
  private lastFrameTime = 0;
  /** Frames submitted whose GPU work has not finished (MAX_FRAMES_IN_FLIGHT). */
  private inFlight = 0;
  /** This frame's rect: the internal resolution it draws, in pixels (its targets' size). */
  private rect: [number, number] = [1, 1];

  private constructor(readonly gpu: Gpu, rays: boolean, private readonly shared?: Renderer) {
    const device = gpu.device;
    this.recorder = new FrameRecorder(device);
    // The effect flipbooks, and the canvases (signs, screens, labels) drawn into layers with `fx.upload`: 512² each.
    if (shared) {
      this.fx = shared.fx;
      this.screens = shared.screens;
      this.recipes = shared.recipes;
      this.tiles = shared.tiles;
      this.world = shared.world;
      this.space = shared.space;
    } else {
      this.fx = new TextureArray(device, 512, 64, "rgba8unorm-srgb", name => assetUrl(`${name}.webp`));
      this.screens = new TextureArray(device, 1024, SCREEN_SHEET_LAYERS, "rgba8unorm-srgb", name => assetUrl(`${name}.webp`));
      const recipes = encodeRecipes(false);
      this.recipes = device.createTexture({
        label: "paint recipes", size: [recipes.width, recipes.height], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      device.queue.writeTexture({ texture: this.recipes }, recipes.data, { bytesPerRow: recipes.width * 16 }, [recipes.width, recipes.height]);
      this.tiles = this.createTiles(PAINT_TILE.coarseSize);
      this.world = new GpuWorld(device, name => this.fx.layer(name), rays);
      this.space = new SpaceFrame(this.world, delta => {
        const exterior = this.exterior ?? this;
        exterior.main.shift(delta);
        exterior.particles.shift(delta);
        if (exterior.spaceBakedAt) exterior.updateSpaceBaked();
        exterior.standingBake.rebase(this.space.originAt);
      });
    }
    this.frameTimer = gpu.timestamps ? new FrameTimer(device) : undefined;
    this.lights = new LocalLights(device, this.world);
    this.baked = new BakedLight(device);
    this.capsules = new CapsuleOccluders(device);
    this.lightField = new LightFieldMap(device);
    this.main = new View(device, "main");
    this.shadows = new SunShadows(device);
    this.standingBake = new StandingBakeGpu(device);
    this.figureShadows = new FigureShadows(device);
    this.views = [
      ["main", this.main], ["sunStatic", this.shadows.staticView], ["sunDynamic", this.shadows.movingView],
      ...this.shadows.cascadeViews.map((view, layer) => [`sunCascade${layer}`, view] as const), ["sunFigures", this.figureShadows.view],
    ];
    this.light = device.createBuffer({ label: "light", size: LIGHT_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.taaParams = device.createBuffer({ label: "taa", size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.presentParams = device.createBuffer({ label: "present", size: PRESENT_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.seen = device.createBuffer({ label: "seen", size: (this.world.refs.size / 16) * 4, usage: GPUBufferUsage.STORAGE });
    this.samplers = {
      anisotropic: device.createSampler({
        addressModeU: "repeat", addressModeV: "repeat", magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", maxAnisotropy: 16,
      }),
      linearClamp: device.createSampler({ magFilter: "linear", minFilter: "linear" }),
      pointClamp: device.createSampler({}),
      // Lit where the receiver is no deeper than the map's nearest occluder (ordinary depth: near 0).
      shadow: device.createSampler({ compare: "less-equal", magFilter: "linear", minFilter: "linear" }),
    };
  }

  /**
 * Body-free studio pages (`bodyMaps` false) keep the sky's bindings but never fetch unused planetary or sky maps; `rays`: the
 * world holds a ray tracing scene (the shot and art pages' studio GI; GpuWorld). `built` hears each further share of the
 * build's pipelines compiled (the loading orbit): on a cold shader cache compiling is nearly all of startup.
 */
  static async create(gpu: Gpu, { bodyMaps = true, rays = false, built }: { bodyMaps?: boolean; rays?: boolean; built?: (share: number) => void } = {}): Promise<Renderer> {
    const renderer = new Renderer(gpu, rays);
    await renderer.build(bodyMaps, built);
    renderer.setShadows(DEFAULT_SHADOW_SETTINGS);
    return renderer;
  }

  loadExterior(): Promise<void> {
    return this.exteriorLoading ??= (async () => {
      const exterior = new Renderer(this.gpu, false, this);
      await exterior.build(true);
      await exterior.texturesReady();
      exterior.setShadows(this.shadowSettings);
      exterior.placeProbes([], 0);
      this.exterior = exterior;
    })();
  }

  renderExterior(draw: () => void, cabinCamera: Camera | null): boolean {
    const window = cabinCamera !== null;
    const exterior = this.exterior;
    if (!exterior) throw new Error("Exterior frame was not loaded");
    this.watchBudget();
    // At the helm only the exterior frame draws: this frame's targets go until a cabin or zone frame makes them again.
    // Its cached shadow maps, the cabin's bake and its figure atlas stay, so a camera switch back aboard redraws none of them.
    if (!window && this.targets) {
      destroyTargets(this.targets);
      this.targets = undefined;
    }
    this.windowFrame = false;
    this.lastExterior = !window;
    const ready = !this.busy;
    this.windowSkipped = window && !ready;
    this.submittingExterior = true;
    exterior.rawFrame = window;
    exterior.cabinCamera = cabinCamera;
    exterior.jitterFrame = window ? this.resolved.frames : null;
    exterior.clock = this.clock;
    exterior.earthTurnSpeed = this.earthTurnSpeed;
    exterior.finish.aa = this.finish.aa;
    exterior.finishScale = this.finishScale;
    exterior.frameTiming = this.frameTiming;
    exterior.finishSplit = window ? null : this.finishSplit;
    exterior.debugView = this.debugView;
    exterior.spaceLight = this.spaceLight;
    for (const pass of PASSES) exterior.enabled[pass] = this.enabled[pass];
    this.world.renderLayer(this.space.instances, true);
    try {
      draw();
      this.windowFrame = ready && window && exterior.targets !== undefined;
      this.windowExposure = exterior.exteriorExposure;
      if (!window) this.onFrame?.();
    } finally {
      this.submittingExterior = false;
      this.world.renderLayer(this.space.instances, !window);
    }
    return ready;
  }

  get passTimings(): readonly PassTiming[] { return this.lastExterior ? this.exterior!.passTimings : this.timer?.latest ?? NO_TIMINGS; }

  /** The last frame's sizes in device pixels: internal (the rect drawn) and display (the canvas's); null before one. */
  get resolution(): { internal: [number, number]; display: [number, number] } | null {
    if (this.lastExterior) return this.exterior!.resolution;
    const t = this.targets;
    return t ? { internal: [...this.rect], display: [t.outWidth, t.outHeight] } : null;
  }

  get shadowSettings(): Readonly<ShadowSettings> { return this.shadowValues; }

  /** Player-selected shadow detail, independent of scene lighting and render resolution. */
  setShadows(settings: ShadowSettings): void {
    const quality = qualityOf(settings);
    this.exterior?.setShadows(settings);
    this.shadowValues.shadowDetail = settings.shadowDetail;
    this.quality = quality;
    this.shadows.setSize(quality.movingShadows.size);
    this.figureShadows.setDetail(quality.figureShadows);
    this.lightingStale = true;
  }

  /** Takes the player's Settings › Graphics › Anti-aliasing (TAA, else a plain resolve) and Bloom (the `bloom` pass). */
  setFinish({ antialiasing, bloom }: { antialiasing: boolean; bloom: boolean }): void {
    this.finish.aa = antialiasing ? "taa" : "off";
    this.enabled.bloom = bloom;
  }

  /** Frames on which the probes traced since they were placed (the check that play holds: 0 once settled). */
  get probeTraces(): number { return this.lastExterior ? this.exterior!.probeTraces : this.gi.traces; }

  /**
 * What a scene placed still settles behind the load veil (the veil and the shot stills wait for it): the probes'
 * settle and the lamps' static shadow tiles.
 */
  get settling(): boolean {
    if (this.lastExterior) return this.exterior!.settling;
    const lamps = this.enabled.lampShadows;
    return (!this.shared && this.cabinPlaced && this.exterior?.settling) || (this.enabled.probes && this.gi.settling) || (lamps && this.lights.shadows.pending);
  }

  /**
 * What still changes the light behind play once the veil has lifted (the shot stills wait for it with `settling`):
 * full Earth maps and paint arrays.
 */
  get refining(): boolean {
    if (this.lastExterior) return this.exterior!.refining || this.tilesRefining;
    return (!this.shared && this.cabinPlaced && this.exterior?.refining) || this.tilesRefining || this.sky.assets.refining;
  }

  private createTiles(size: number): { a: GPUTexture; b: GPUTexture } {
    const device = this.gpu.device;
    const create = (map: "a" | "b") => device.createTexture({
      label: `paint tiles ${map} ${size}`, format: bc7TextureFormat(device, map === "a"),
      size: [size, size, tileLayout().layers], mipLevelCount: Math.log2(size) + 1,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    return { a: create("a"), b: create("b") };
  }

  /**
   * Arrival requests only the exact coarse suffix; full native blocks are requested solely by explicit refinement.
   * Normalized UV gradients keep their LOD meaning at either base size. Publish a complete pair before retiring
   * the coarse bindings; failures reject readiness and leave the currently resident pair intact.
   */
  private async loadTiles(coarse: boolean): Promise<void> {
    const device = this.gpu.device, { layers } = tileLayout(), size = coarse ? PAINT_TILE.coarseSize : PAINT_TILE.size;
    const levels = Math.log2(size) + 1;
    const files = await Promise.all((["a", "b"] as const).map(async map => {
      const name = `${PAINT_TILE.assets[map]}${coarse ? "-coarse" : ""}.ktx2`;
      const file = readKtx2Array(await (await fetchAsset(name, coarse ? "now" : "next")).arrayBuffer(), name);
      if (file.vkFormat !== (map === "a" ? BC7_FORMAT.srgb : BC7_FORMAT.unorm)) throw new Error(`${name}: wrong tile transfer function`);
      if (file.width !== size || file.height !== size || file.layers !== layers || file.levels.length !== levels)
        throw new Error(`${name}: ${file.layers} layers of ${file.width} × ${file.height}, ${file.levels.length} levels; the layout wants ${layers} of ${size}², ${levels} (bun run build --tiles)`);
      return [map, file] as const;
    }));
    const next = coarse ? this.tiles : this.createTiles(size);
    try {
      for (const [map, file] of files) writeBc7Texture(device, next[map], file);
    } catch (error) {
      if (!coarse) { next.a.destroy(); next.b.destroy(); }
      throw error;
    }
    if (!coarse) {
      const previous = this.tiles;
      this.tiles = next;
      this.lightingStale = true;
      if (this.targets) this.bindLighting(this.targets);
      previous.a.destroy();
      previous.b.destroy();
    } else {
      const recipes = encodeRecipes(true);
      device.queue.writeTexture({ texture: this.recipes }, recipes.data, { bytesPerRow: recipes.width * 16 }, [recipes.width, recipes.height]);
    }
  }

  private async build(bodyMaps: boolean, built?: (share: number) => void): Promise<void> {
    const device = this.gpu.device, w = this.world;
    const L = this.layouts = createLayouts(device);
    this.tilesLoading = this.shared ? this.shared.tilesLoading : this.loadTiles(true);
    const counted = built ? countPipelines(device, built) : null;
    // No stage waits on another's compile (the probes wait only for the sky's maps), so a cold shader cache compiles
    // every pipeline at once rather than one stage after another.
    const probes = ProbeVolume.layouts(device);
    // The exterior frame draws the renderer's sky from its own eye: its maps, tables and bake are the renderer's.
    const sky = Sky.create(device, this.light, L.view, this.shared ? Promise.resolve(this.shared.sky.assets) : SkyAssets.create(device, bodyMaps));
    const [post, windowMask, windowView, made, , gi, pipelines, skinning, forward, particles, hiz, readbacks] = await Promise.all([
      Post.create(device),
      this.shared?.windowMask ?? WindowMask.create(device),
      this.shared ? null : WindowView.create(device),
      sky,
      this.lights.compile(L.view, L.geometry),
      ProbeVolume.create(device, w, probes, sky.then(sky => ({
        light: this.light, staticShadow: this.shadows.staticMap, shadowCompare: this.samplers.shadow,
        recipes: this.recipes.createView(), lightGrid: this.lights.buffers.grid,
        skyMap: sky.mapView, skySampler: sky.mapSampler, skyHarmonics: sky.harmonics,
        lightField: this.lightField,
      }))),
      createPipelines(device, L, probes.sample, this.gpu.format),
      Skinning.create(device, w),
      Forward.create(device, {
        viewLayout: L.view, surfaceLayout: L.surface, giLayout: probes.sample, refs: w.refs, light: this.light,
        triangles: this.main.indices,
        fx: this.fx.view, fxLayer: name => this.fx.layer(name), screens: this.screens.view, screensLayer: name => this.screens.layer(name),
        staticShadow: this.shadows.staticMap, shadowCompare: this.samplers.shadow,
        standingDepth: this.standingBake.atlas, standingFrames: this.standingBake.table,
      }),
      Particles.create(device, {
        viewLayout: L.view, giLayout: probes.sample, fx: this.fx.view, fxLayer: name => this.fx.layer(name), light: this.light,
        staticShadow: this.shadows.staticMap, shadowCompare: this.samplers.shadow,
      }),
      HiZ.create(device),
      Readbacks.create(device, L),
    ]).finally(() => counted?.());
    this.post = post;
    this.windowMask = windowMask;
    if (windowView) this.windowView = windowView;
    this.sky = made;
    this.gi = gi;
    // A one-probe grid until the world places the real one, so the lighting pass always has a volume to read.
    this.gi.place([{ min: [0, 0, 0], max: [1, 1, 1] }], 1);
    this.pipelines = pipelines;
    this.skinning = skinning;
    this.frameForward = forward;
    this.frameParticles = particles;
    this.hiz = hiz;
    this.readbacks = readbacks;
    const geometry = [[0, w.positions], [1, w.geometry], [4, w.instances]] as const;
    this.groups.geometry = device.createBindGroup({ layout: L.geometry,
      entries: geometry.map(([binding, buffer]) => ({ binding, resource: { buffer } })) });
    this.groups.lightingScene = device.createBindGroup({ layout: L.lightingScene, entries: [{ binding: 4, resource: { buffer: w.instances } }] });
    this.groups.surface = device.createBindGroup({ layout: L.surface,
      entries: ([...geometry, [5, w.normals], [6, w.surfaces], [7, w.materials]] as const).map(([binding, buffer]) =>
        ({ binding, resource: { buffer } })) });
    for (const [name, view] of this.views) this.groups[`${name}View`] = bindGroup(device, L.view, [{ buffer: view.uniform }, this.windowMask.full]);
    this.shadingMask = this.windowMask.full;
    this.bindViews();
  }

  /** Binds each view's cull group, again whenever its indices were remade (View.write grows them with the refs). */
  private bindViews(): void {
    const refs = this.world.refs;
    if (this.boundRefs !== refs) {
      this.boundRefs = refs;
      this.boundIndices.clear();
      this.lightingStale = true;
    }
    for (const [name, view] of this.views) {
      if (this.boundIndices.get(view) === view.indicesVersion) continue;
      this.groups[`${name}Cull`] = bindGroup(this.gpu.device, this.layouts.cull, [
        { buffer: this.world.refs }, { buffer: view.indices }, { buffer: view.args }, { buffer: view.cullParams },
      ]);
      if (name === "sunFigures") this.groups.sunFiguresRaster = bindGroup(this.gpu.device, this.layouts.figureRaster, [
        { buffer: refs }, { buffer: this.figureShadows.data }, { buffer: view.indices },
      ]);
      else this.groups[`${name}Raster`] = bindGroup(this.gpu.device, this.layouts.raster, [
        { buffer: refs }, { buffer: view.indices },
      ]);
      this.boundIndices.set(view, view.indicesVersion);
      if (name === "main") this.frameForward?.bindRefs(refs, view.indices);
    }
  }

  private resize(width: number, height: number, outWidth: number, outHeight: number, features: number): Targets {
    const t = this.targets, device = this.gpu.device;
    const sameSize = t && t.width === width && t.height === height && t.outWidth === outWidth && t.outHeight === outHeight;
    if (sameSize && !configureTargets(device, t, features)) {
      if (this.lightingStale) this.bindLighting(t);
      return t;
    }
    if (t && !sameSize) destroyTargets(t);
    const targets = sameSize ? t : createTargets(device, width, height, outWidth, outHeight, features);
    this.targets = targets;
    this.resolved.index = 0;
    this.resolved.valid = false;
    this.resolved.previous = false;
    const L = this.layouts;
    const view = (texture: GPUTexture) => texture.createView();
    const gathered = (layer: number) => targets.gathered.createView({ dimension: "2d", baseArrayLayer: Math.max(0, layer), arrayLayerCount: 1 });
    this.groups.gtao = bindGroup(device, L.gtao, [view(targets.depth), view(targets.gbuffer), gathered(targets.layers.ao), { buffer: this.capsules.buffer }]);
    this.groups.indirect = bindGroup(device, L.indirect, [
      view(targets.depth), view(targets.gbuffer), gathered(targets.layers.ao), { buffer: this.light }, gathered(targets.layers.indirect), gathered(targets.layers.indirect < 0 ? -1 : targets.layers.indirect + 1),
    ]);
    this.sky.target(targets.depth, targets.vis, targets.gbuffer);
    this.particles.resize(targets.depth, targets.gbuffer);
    this.hiz.resize(targets.depth);
    this.groups.occlusion = bindGroup(device, L.occlusion, [{ buffer: this.seen }, this.hiz.view!, view(targets.depth)]);
    this.bindLighting(targets);
    const bloom = this.post.bloomView(outWidth, outHeight);
    const bloomSeed = this.post.bloomView(outWidth, outHeight, "seed");
    for (const k of [0, 1]) {
      this.groups[`taa${k}`] = bindGroup(device, L.taa, [
        view(targets.hdr), view(targets.depth), view(targets.gbuffer), view(targets.history[1 - k]!), this.samplers.linearClamp,
        view(targets.history[k]!), { buffer: this.taaParams }, bloomSeed, view(targets.emitters[1 - k]!), view(targets.emitters[k]!),
      ]);
      this.groups[`present${k}`] = bindGroup(device, L.present, [
        view(targets.history[k]!), this.samplers.linearClamp, { buffer: this.post.exposure }, bloom, { buffer: this.presentParams },
      ]);
    }
    return targets;
  }

  /**
 * The groups that read the frame's targets and what the scene sets: the material pass's (the G-buffer, the look
 * field, the bake's chart table) and the lighting pass's (the G-buffer, the sun maps, the lamps, the
 * bake's atlases and the image of the frame before), one lighting group for each history the frame reads
 * (`lighting<k>` beside `taa<k>`, which reads history 1 − k).
 */
  private bindLighting(targets: Targets): void {
    const { material, lighting } = this.lightingGroups(targets, this.light, targets.history[1]);
    Object.assign(this.groups, { material, lighting0: lighting, lighting1: this.lightingGroups(targets, this.light, targets.history[0]).lighting });
    const bake = this.cabinPlaced && this.cabin ? this.cabin : this.baked;
    this.boundBakeTable = bake.table;
    this.boundBakeTexture = bake.atlases.packed;
    this.boundFigureAtlas = this.figureShadows.atlas;
    this.boundLampAtlas = this.lights.shadows.maps;
    this.lightingStale = false;
  }

  /** Publication can replace handles while the frame is being encoded, before any consumer uses them. */
  private refreshLighting(cabin: CabinLight | null, targets?: Targets): void {
    const bake = cabin ?? this.baked;
    if (this.boundBakeTable !== bake.table || this.boundBakeTexture !== bake.atlases.packed) this.lightingStale = true;
    if (this.boundFigureAtlas !== this.figureShadows.atlas || this.boundLampAtlas !== this.lights.shadows.maps) this.lightingStale = true;
    if (this.boundFx !== this.fx.revision || this.boundScreens !== this.screens.revision) {
      this.boundFx = this.fx.revision;
      this.boundScreens = this.screens.revision;
      this.frameForward.bindFx(this.fx.view, this.screens.view);
      this.frameParticles.bindFx(this.fx.view);
      this.lightingStale = true;
    }
    if (targets && this.lightingStale) this.bindLighting(targets);
  }

  private lightingGroups(targets: Targets, light: GPUBuffer, previous: GPUTexture): { material: GPUBindGroup; lighting: GPUBindGroup } {
    const view = (texture: GPUTexture) => texture.createView();
    // The cabin's bake while it is placed, else the station's (empty where neither is).
    const bake: { table: GPUBuffer; atlases: BakedAtlases } = this.cabinPlaced && this.cabin ? this.cabin : this.baked;
    const materialResources: [number, GPUBindingResource][] = [
      [0, { buffer: this.world.refs }], [1, view(targets.vis)], [2, view(targets.depth)], [3, this.samplers.anisotropic],
      [4, { buffer: light }], [5, view(targets.gbuffer)], [9, this.lightField.view], [10, { buffer: bake.table }],
      [12, view(this.world.occlusion)], [13, { buffer: this.world.occlusionRuns }], [14, this.recipes.createView()],
      [15, view(this.world.decals)], [16, view(this.world.decalGrid)], [17, this.fx.view], [18, view(this.tiles.a)], [19, view(this.tiles.b)],
    ];
    const material = this.gpu.device.createBindGroup({
      layout: this.layouts.material, entries: materialResources.map(([binding, resource]) => ({ binding, resource })),
    });
    this.boundOcclusion = this.world.occlusionVersion;
    const atlases = bake.atlases;
    const resources: [number, GPUBindingResource][] = [
      [0, view(targets.depth)], [1, view(targets.gbuffer)], [3, targets.gathered.createView({ dimension: "2d-array" })], [4, view(this.shadows.staticMap)],
      [5, view(this.shadows.movingMap)], [6, this.samplers.shadow], [7, this.samplers.pointClamp], [8, { buffer: light }],
      [9, view(targets.hdr)], [10, this.samplers.linearClamp],
      [14, { buffer: this.lights.buffers.lights }], [15, { buffer: this.lights.buffers.clusters }],
      [16, view(this.figureShadows.atlas)], [18, this.lights.shadows.mapsView], [19, { buffer: this.lights.shadows.data }],
      [20, { buffer: this.figureShadows.data }],
      [23, atlases.packed.createView({ dimension: "2d-array" })], [29, view(previous)],
      [30, view(targets.vis)], [31, { buffer: this.world.refs }], [32, view(this.standingBake.atlas)], [33, { buffer: this.standingBake.table }],
      [34, view(this.shadows.cascadeMap)],
    ];
    const lighting = this.gpu.device.createBindGroup({
      layout: this.layouts.lighting, entries: resources.map(([binding, resource]) => ({ binding, resource })),
    });
    return { material, lighting };
  }

  /**
 * Forgets the temporal history and restarts the frames' jitter and noise sequences: the next frame starts clean (a
 * cut, a teleport), and two runs from the same cut draw alike frame for frame.
 */
  cut(): void {
    this.skyEye.cut();
    this.exterior?.cut();
    this.windowFrame = false;
    this.windowSkipped = false;
    for (const resolve of this.split ? [this.resolved, this.split.resolve] : [this.resolved]) {
      resolve.valid = false;
      resolve.previous = false;
      resolve.frames = 0;
    }
    this.main.reset();
  }

  /** A recent frame's GPU milliseconds while `frameTiming` is on (eased over about half a second); null without timestamps. */
  gpuFrameMs(): number | null { return this.lastExterior ? this.exterior!.gpuFrameMs() : this.frameTiming ? this.gpuMs : null; }

  /** Own allocation payloads, not Chrome's shared GPU process footprint or opaque driver state. */
  gpuMemory() {
    return { ...this.gpu.memory.snapshot(), budgetBytes: GPU_MEMORY_BUDGET[this.quality.shadowDetail], shadowDetail: this.quality.shadowDetail };
  }

  /** Warns once each time the live payload crosses the detail's budget (memory.ts GPU_MEMORY_BUDGET), as play gets there. */
  private watchBudget(): void {
    const bytes = this.gpu.memory.bytes, budget = GPU_MEMORY_BUDGET[this.quality.shadowDetail], over = bytes > budget;
    if (over && !this.overBudget)
      console.warn(`GPU memory ${Math.round(bytes / 1e6)} MB is over the ${Math.round(budget / 1e6)} MB budget at ${this.quality.shadowDetail} shadows`);
    this.overBudget = over;
  }

  /**
 * The look lab's right side while the split's two sides' scenes differ (`wanted`): made for the frame's targets,
 * again when they change, and freed (its pair too) once it is no longer wanted. A new side draws first.
 */
  private splitSide(targets: Targets, wanted: boolean): SplitSide | null {
    let side = this.split;
    if (side && (!wanted || side.targets !== targets)) {
      for (const texture of [...side.history, ...side.emitters]) texture.destroy();
      side = this.split = null;
    }
    if (!wanted || side) return side;
    const device = this.gpu.device, L = this.layouts;
    const bloom = this.post.bloomView(targets.outWidth, targets.outHeight);
    const bloomSeed = this.post.bloomView(targets.outWidth, targets.outHeight, "seed");
    const make = (label: string, format: GPUTextureFormat) => device.createTexture({
      label, size: [targets.outWidth, targets.outHeight], format, usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    const history = [make("right history a", "rgba16float"), make("right history b", "rgba16float")];
    const emitters = [make("right emitters a", "r32uint"), make("right emitters b", "r32uint")];
    this.splitTurn = 1;
    return this.split = {
      targets, history, emitters, resolve: { index: 0, valid: false, previous: false, held: 0, camera: new Float64Array(7).fill(NaN), frames: 0 },
      taa: [0, 1].map(k => bindGroup(device, L.taa, [
        targets.hdr.createView(), targets.depth.createView(), targets.gbuffer.createView(), history[1 - k]!.createView(), this.samplers.linearClamp,
        history[k]!.createView(), { buffer: this.taaParams }, bloomSeed, emitters[1 - k]!.createView(), emitters[k]!.createView(),
      ])),
      present: history.map(image => bindGroup(device, L.present, [
        image.createView(), this.samplers.linearClamp, { buffer: this.post.exposure }, bloom, { buffer: this.presentParams },
      ])),
    };
  }

  /**
 * The present pass into the canvas, from `group`'s image: whole, or over columns `from`–`to` for the
 * look lab's split (`side`). With FXAA (fxaa.ts) it presents the whole picture into FXAA's and draws from there.
 */
  private present(frame: Frame, canvas: GPUTextureView, group: GPUBindGroup, fxaa: Fxaa | null, side: "left" | "right" | null,
    from: number, to: number, height: number, loadOp: GPULoadOp): void {
    if (to <= from) return;
    const P = this.pipelines, name = side ? `present ${side}` : "present";
    if (fxaa) frame.render(name, { colorAttachments: [{ view: fxaa.pictureView!, loadOp: "clear", storeOp: "store" }] }, pass => {
      pass.setPipeline(P.present);
      pass.setBindGroup(0, group);
      pass.draw(3);
    });
    frame.render(fxaa ? (side ? `fxaa ${side}` : "fxaa") : name, {
      colorAttachments: [{ view: canvas, loadOp, storeOp: "store", clearValue: [0, 0, 0, 1] }],
    }, pass => {
      pass.setPipeline(fxaa ? fxaa.pipeline : P.present);
      pass.setBindGroup(0, fxaa ? fxaa.group! : group);
      if (side) pass.setScissorRect(from, 0, to - from, height);
      pass.draw(3);
    });
  }

  placeProbes(boxes: readonly ProbeBox[], spacing: number, field?: LightField): void {
    this.leaveCabin();
    this.clearSpaceBaked();
    if (this.lightField.set(field ?? null)) this.lightingStale = true;
    this.gi.place(boxes, spacing);
    // The same rooms and links fence the local lights.
    this.lights.setRegions(boxes);
    this.bakedScene = false;
  }

  /**
 * Lights the scene from its bake (bake-format.ts; the station): `packs` are the bake's rooms as the world holds
 * them, whose instances the scene marks baked (`GpuWorld.setBaked`). The probes are the bake's, never traced; the
 * baked lamps' light and its static shadows are the bake's alone. The light field still lights what moves,
 * the air and the accents; `boxes` fence the lights that are not baked.
 */
  placeBaked(bake: Bake, packs: readonly PackHandle[], field: LightField, boxes: readonly ProbeBox[]): void {
    this.leaveCabin();
    this.clearSpaceBaked();
    if (this.lightField.set(field)) this.lightingStale = true;
    if (this.baked.load(bake, packs)) this.lightingStale = true;
    this.gi.load(bake);
    this.lights.setRegions(boxes);
    this.bakedScene = true;
  }

  /**
   * The station's bake goes: its atlas and chart table for the placeholders a fresh renderer has, and, where no cabin
   * lights the scene, its probes' grid too. A main frame lit from the space bake keeps it.
   */
  releaseBaked(): void {
    if (this.spaceBakedAt) return;
    if (this.bakedScene && !this.cabinPlaced) {
      this.gi.place([], 0);
      this.lights.setRegions([]);
      this.bakedScene = false;
    }
    if (this.baked.unload()) this.lightingStale = true;
  }

  placeStandingBaked(bake: StandingBake): void {
    if (this.exterior) return this.exterior.placeStandingBaked(bake);
    this.standingBake.load(bake, this.space.originAt);
    this.forward.placeStandingBaked(this.standingBake.atlas, this.standingBake.table);
    this.lightingStale = true;
  }

  /** A stationary exterior binds its lightmaps everywhere; its probes light only the docking volume. */
  placeSpaceBaked(bake: Bake, packs: readonly PackHandle[], at: Placement): void {
    if (this.exterior) return this.exterior.placeSpaceBaked(bake, packs, at);
    this.leaveCabin();
    if (this.lightField.set(null)) this.lightingStale = true;
    if (this.baked.load(bake, packs, true)) this.lightingStale = true;
    this.lights.setRegions([]);
    this.bakedScene = false;
    this.spaceBakedAt = at;
    this.spaceBakedBake = bake;
    this.spaceBakedFlags = -1;
    this.updateSpaceBaked();
  }

  private updateSpaceBaked(): void {
    const at = this.spaceBakedAt;
    const bake = this.spaceBakedBake;
    if (!at || !bake) return;
    const flags = (this.spaceLight.station ? 1 : 0) | (this.spaceLight.probes ? 2 : 0);
    if (this.spaceLight.probes) this.gi.load(bake);
    else if (this.spaceBakedFlags < 0 || (this.spaceBakedFlags & 2) !== 0) this.gi.place([], 0);
    spaceBakeMatrix(this.spaceBakedMatrix, at, this.space.originAt);
    this.baked.setSpaceTransform(this.spaceBakedMatrix, this.spaceLight.station);
    this.gi.setSpaceTransform(flags !== 0 ? this.spaceBakedMatrix : null, this.spaceLight.probes);
    this.spaceBakedFlags = flags;
  }

  private clearSpaceBaked(): void {
    this.spaceBakedAt = null;
    this.spaceBakedBake = null;
    this.spaceBakedFlags = -1;
    this.gi.setSpaceTransform(null);
  }

  /**
   * Lights the cabin from its rooms' bakes (cabin-light.ts), laid out at once: `scene` its rooms (the probes' and the
   * lamps' fences), light field, mood, rooms and decor. Its probes are the rooms' baked ones turned with them, never
   * traced; its lamps' light is baked, with no live shadow on it, as the station's; its sun is live, and its decor lit
   * live (the probes, the sun, its own lamps). A placement keeping its rooms and mood (decor placed or moved) relays
   * nothing but the window mask.
   */
  placeCabin(scene: CabinScene): void {
    this.windowMask.place([...scene.rooms.flatMap(room => room.parts.map(part => ({ pack: part.handle.pack, instances: part.instances }))), ...scene.pieces]);
    this.clearSpaceBaked();
    if (this.lightField.set(scene.field)) this.lightingStale = true;
    this.lights.setRegions(scene.boxes);
    this.cabin ??= new CabinLight(this.gpu.device, this.world);
    if (this.cabin.place(scene)) this.lightingStale = true;
    this.gi.load(this.cabin.probes!, this.cabin.rooms);
    this.cabinPieces = scene.pieces;
    if (!this.cabinPlaced) {
      this.cabinPlaced = true;
      this.lightingStale = true;
    }
    this.bakedScene = true;
  }

  /** Another scene is placed: the cabin's light goes (a cabin placed again lays it afresh). */
  private leaveCabin(): void {
    if (!this.cabinPlaced) return;
    this.cabin?.clear();
    this.windowMask.place(null);
    this.cabinPlaced = false;
    this.cabinPieces = [];
    this.lightingStale = true;
  }

  /** What the dev readbacks read: the last frame's targets and views. */
  private frameSources(label: string): FrameSources {
    const targets = this.targets;
    if (!targets) throw new Error(`${label}: nothing drawn yet`);
    return {
      vis: targets.vis, depth: targets.depth, gbuffer: targets.gbuffer, refs: this.world.refs,
      staticShadow: this.shadows.staticMap, movingShadow: this.shadows.movingMap, shadowCompare: this.samplers.shadow, light: this.light,
      viewGroup: this.groups.mainView!, surfaceGroup: this.groups.surface!, rect: this.rect,
    };
  }

  /**
 * Dev (the readability probe): the last frame's visibility buffer, resolved per pixel to its instance's slot. Call it
 * before the next `render`: the resolve is queued behind the frame that drew the buffer.
 */
  readInstanceIds(): Promise<InstanceIds> {
    if (this.lastExterior) return this.exterior!.readInstanceIds();
    return this.readbacks.instanceIds(this.frameSources("readInstanceIds"));
  }

  /** Dev (the frame value gate): the last frame's surfaces per pixel (readback.ts `Surfaces`). Call it before the next `render`. */
  readSurfaces(): Promise<Surfaces> {
    if (this.lastExterior) return this.exterior!.readSurfaces();
    return this.readbacks.surfaces(this.frameSources("readSurfaces"));
  }

  /** Dev (the recipe measurements, tools/recipes): the last frame's albedo per pixel, linear. Call it before the next `render`. */
  readAlbedo(): Promise<FrameAlbedo> {
    if (this.lastExterior) return this.exterior!.readAlbedo();
    return this.readbacks.albedo(this.frameSources("readAlbedo"));
  }

  /**
 * Dev: what the camera's cull drew last frame. Clusters and triangles per phase (`late` is zero with occlusion off)
 * and the clusters in the frustum that occlusion rejected. Call it before the next `render`, like `readInstanceIds`.
 */
  readCullStats(): Promise<CullStats> {
    if (this.lastExterior) return this.exterior!.readCullStats();
    return this.readbacks.cullStats(this.main.args);
  }
  /** Art inspection's submitted camera geometry, excluding fullscreen and shadow passes. */
  readArtStats(): Promise<{ triangles: number; draws: number }> {
    if (this.lastExterior) return this.exterior!.readArtStats();
    if (this.artMode && this.artDiagnostics) return Promise.resolve({ triangles: this.artDiagnostics.triangles, draws: this.artDiagnostics.triangles ? 1 : 0 });
    return this.readbacks.artStats(this.main.args, this.enabled.forward);
  }

  /** The GPU holds all the frames it takes, here or for the exterior's own renderer: `render` or `renderExterior` would skip this frame. */
  get busy(): boolean { return this.full || (this.exterior?.busy ?? false); }
  private get full(): boolean { return this.inFlight >= MAX_FRAMES_IN_FLIGHT; }

  /**
 * Draws a frame. `width`×`height` is the display (canvas) size; `renderScale` is the world/display pixel ratio,
 * set by the client from the player's CSS-pixel resolution setting (the look lab's `finishScale` stands in for it
 * while set). The temporal pass reconstructs it. Nothing else changes it: a frame's cost never lowers it, so a heavy
 * moment shows as a lower frame rate, never a softer picture.
 * While the GPU is `busy` the frame is skipped and its queued sprites dropped (the caller queues them again); the
 * canvas keeps the frame before, so a scene asks `busy` first and runs no frame it cannot draw.
 */
  render(camera: Camera, lighting: Lighting, width: number, height: number, renderScale = 1): void {
    if (this.submittingExterior) {
      if (this.busy) { this.exterior!.forward.clear(); return; }
      return this.exterior!.render(camera, lighting, width, height, renderScale);
    }
    if (!this.shared) this.watchBudget();
    if (this.shared && this.tiles !== this.shared.tiles) {
      this.tiles = this.shared.tiles;
      this.lightingStale = true;
    }
    this.exteriorExposure = lighting.exposure;
    this.lastExterior = false;
    const background = this.windowFrame ? this.exterior?.targets : undefined;
    this.windowFrame = false;
    if (this.windowSkipped) {
      this.windowSkipped = false;
      this.forward.clear();
      return;
    }
    if (this.full) {
      this.forward.clear();
      return;
    }
    if (!this.shared && this.exterior) this.world.renderLayer(this.space.instances, false);
    const { device, queue, context } = this.gpu;
    if (this.artMode) {
      const diagnostics = this.artDiagnostics;
      if (!diagnostics) throw new Error("Art diagnostics require inspectGeometry before rendering");
      this.world.focus.splice(0, 3, ...camera.eye);
      this.world.flush();
      this.recorder.record(undefined, frame => {
        this.skinning.update(frame);
        diagnostics.draw(frame, camera, width, height, this.artMode!, vec3.normalize(lighting.sunDirection));
        return false;
      });
      this.forward.clear();
      this.inFlight++;
      void queue.onSubmittedWorkDone().then(() => this.inFlight--, () => this.inFlight--);
      return;
    }
    const q = this.quality;
    const scale = this.finishScale ?? renderScale;
    const maxWidth = Math.max(1, Math.round(width * scale)), maxHeight = Math.max(1, Math.round(height * scale));
    const cabin = this.cabinPlaced ? this.cabin : null;
    this.refreshLighting(cabin);
    if (this.world.occlusionVersion !== this.boundOcclusion) this.lightingStale = true;
    if (this.spaceBakedAt && this.spaceBakedFlags !== ((this.spaceLight.station ? 1 : 0) | (this.spaceLight.probes ? 2 : 0))) this.updateSpaceBaked();
    const now = this.clock();
    const dt = this.lastFrameTime ? (now - this.lastFrameTime) / 1000 : 0;
    this.lastFrameTime = now;
    const timed = this.frameTiming ? this.timer?.latestFrame : undefined;
    if (timed && timed.serial !== this.gpuSerial) {
      // Eased over about half a second; a first reading, or one after a pause, stands as it is.
      this.gpuMs = this.gpuMs === null ? timed.spanMs : this.gpuMs + (timed.spanMs - this.gpuMs) * Math.min(1, (now - this.gpuAt) / 500);
      this.gpuSerial = timed.serial;
      this.gpuAt = now;
    }
    this.world.details.update(camera, maxHeight);
    const inWidth = maxWidth, inHeight = maxHeight;
    this.rect[0] = inWidth; this.rect[1] = inHeight;
    this.world.focus.splice(0, 3, ...camera.eye);
    this.world.flush();
    this.bindViews();
    const refCount = this.world.refCount;
    // The finish (finish.ts): the whole frame's, or the look lab's split's two. Where the sides' scenes differ (TAA's
    // jitter on one side only), they take turns: a frame draws one side's scene into that side's own resolve, so TAA's
    // history and its jitter's sequence see its own frames alone, and every frame presents both sides' latest.
    // Elsewhere they share the frame's one resolve, and only the present differs.
    const a = this.finish, b = this.finishSplit?.b ?? null;
    const at = this.finishSplit ? Math.round(Math.min(1, Math.max(0, this.finishSplit.at)) * width) : width;
    const run = framePasses(this.enabled, refCount, this.running);
    if (lighting.standing !== undefined && !this.world.occlusionUseful(camera, maxWidth / maxHeight)) run.occlusion = false;
    // The perspective sphere bounds of HiZ are not valid for parallel inspection rays. Frustum/cone culling stays.
    if (camera.orthographic) run.occlusion = false;
    // Contact shading: the capsules of the figures and live props, without full-screen GTAO. Probe gather is unnecessary on baked surfaces.
    const contactProps = this.contactPropsScratch;
    contactProps.length = 0;
    if (run.capsules && (this.bakedScene || this.cabinPlaced)) this.world.movers.forEach(this.collectContactProp);
    // A cabin's decor is lit live: each piece's contact pool grounds it on the baked room it stands in.
    if (run.capsules && this.cabinPlaced) for (const piece of this.cabinPieces) for (const instance of piece.instances) contactProps.push(instance);
    const capsules = run.capsules ? this.capsules.update(queue, this.shared ? NO_OCCLUDERS : this.world.occluders, contactProps, camera.eye) : 0;
    const ao = capsules > 0;
    const gather = ao && !this.bakedScene;
    const keepHistory = a.aa === "taa" || b?.aa === "taa" || this.world.hasWater;
    const features = TARGET_RESOLVE | (ao ? TARGET_AO : 0) | (gather ? TARGET_INDIRECT : 0) | (keepHistory ? TARGET_HISTORY : 0);
    const targets = this.resize(maxWidth, maxHeight, width, height, features);
    const right = this.splitSide(targets, b !== null && (a.aa === "taa") !== (b.aa === "taa"));
    const turn = right ? this.splitTurn : 0;
    this.splitTurn = 1 - turn;
    const drawn = turn ? b! : a, resolve = turn ? right!.resolve : this.resolved;
    const taa = drawn.aa === "taa";
    const roomLight = this.lightField.params[3] > 0;
    const spaceFlags = roomLight ? 0 : spaceLightBits(this.spaceLight);
    const paintedLight = !roomLight && (spaceFlags !== 0 || this.spaceLight.station || this.spaceLight.probes);

    const skyAxes = lighting.sky.axes;
    // The frame's noise (the sun's and lamps' shadow taps, GTAO's slices, the half-resolution
    // passes' pick) turns each frame only for TAA to resolve: without it the frame holds one pattern, so a still view
    // never shimmers.
    const phase = taa ? this.jitterFrame ?? resolve.frames++ : 0;
    const options = this.cameraOptions.write(camera, width, height, this.rect, phase, taa);
    const mask = this.windowMask.prepare(this.cabinCamera, width, height, this.rect, phase, taa);
    if (this.shadingMask !== mask) {
      this.shadingMask = mask;
      this.groups.mainView = bindGroup(device, this.layouts.view, [{ buffer: this.main.uniform }, mask]);
    }
    options.refCount = refCount; options.refTriangles = this.world.refTriangles; options.occlusion = run.occlusion;
    options.skyTurn = this.skyAxes && skyTurn(this.skyAxes, skyAxes, camera.eye, this.skyTurnMatrix);
    this.main.write(queue, options);
    this.skyAxes = skyAxes;

    // Receiver relevance admits actor shadows at every distance; shadow detail controls their texel density.
    const toSun = this.lightFrame.toSun, direction = lighting.sunDirection;
    const sunLength = Math.sqrt(direction[0] * direction[0] + direction[1] * direction[1] + direction[2] * direction[2]) || 1;
    for (let axis = 0; axis < 3; axis++) toSun[axis] = lighting.sunDirection[axis]! / sunLength;
    const staticDraw = this.shadows.fit(
      queue, this.world, toSun, lighting.shadowCenter, sunCoverage(lighting.shadowRadius, this.coverage), this.main.planes, lighting.standing,
    );
    const { staticFit, movingFit } = this.shadows;
    const cascadeFits = run.movingShadows ? this.shadows.cascadeFits : null;
    const pixel = (2 * Math.tan(camera.fovY / 2)) / inHeight;
    this.lampView.eye = camera.eye; this.lampView.pixel = pixel; this.lampView.planes = this.shadows.seen?.planes;
    this.shadowEye.set(camera.eye); this.shadowEye[3] = pixel;
    queue.writeBuffer(this.lights.shadows.data, 0, this.shadowEye);
    // Every figure's one shadow falls along the frame's sun wherever it stands, mirrored above the floor where the sun
    // stands below it.
    const figureLight = this.figureLight;
    figureLight[0] = toSun[0]; figureLight[1] = Math.abs(toSun[1]); figureLight[2] = toSun[2];
    const figures = this.figureShadows.fit(
      queue, this.world, figureLight, camera.eye, pixel, run.figureShadows ? q.figureShadows : null, this.shadows.seen, lighting.figureDimming ? 1 : 0,
    );
    this.bindViews();

    const lightFrame = this.lightFrame;
    lightFrame.seconds = now / 1000; lightFrame.debugView = this.debugView;
    lightFrame.staticFit = staticFit; lightFrame.movingFit = movingFit; lightFrame.cascadeFits = cascadeFits;
    lightFrame.staticStrength = this.shadows.strength; lightFrame.pcss = q.movingShadows.filter === "pcss"; lightFrame.temporal = taa;
    lightFrame.field = this.lightField.params; lightFrame.air = this.lightField.air; lightFrame.spaceLight = spaceFlags;
    const ran = lightFrame.ran as Record<keyof typeof lightFrame.ran, boolean>;
    for (const pass of PASSES) ran[pass as keyof typeof ran] = run[pass];
    ran.gtao = ao; ran.indirect = gather; ran.figureShadows = figures > 0; ran.history = keepHistory && this.resolved.previous;
    packLight(this.lightData, lighting, lightFrame, this.lightWords);
    this.lightData[65] = targets.layers.ao; this.lightData[66] = targets.layers.indirect;
    queue.writeBuffer(this.light, 0, this.lightData);
    this.sky.update(lighting, now, this.skyEye.see(lighting, camera, width / height, now), this.earthTurnSpeed);
    // The weight in frames of a still pixel's history (temporal.ts STILL): none after a cut, then a frame more each
    // frame the view holds; a moving view's history weighs about as much as its blend's window.
    const previous = resolve.camera, eye = camera.eye, target = camera.target;
    const same = previous[0] === eye[0] && previous[1] === eye[1] && previous[2] === eye[2]
      && previous[3] === target[0] && previous[4] === target[1] && previous[5] === target[2] && previous[6] === camera.fovY;
    resolve.held = !resolve.valid ? 0 : same ? resolve.held + 1 : MOVED_WEIGHT;
    previous[0] = eye[0]; previous[1] = eye[1]; previous[2] = eye[2];
    previous[3] = target[0]; previous[4] = target[1]; previous[5] = target[2]; previous[6] = camera.fovY;
    // The temporal resolve's alone: a plain one (`off` and the look lab's `fxaa`) reads none of it and no history.
    this.taaData[0] = taa && resolve.valid ? 1 : 0; this.taaData[1] = lighting.exposure * TONE_GAIN;
    this.taaData[2] = resolve.held; this.taaData[3] = same ? 1 : 0;
    queue.writeBuffer(this.taaParams, 0, this.taaData);
    queue.writeBuffer(this.presentParams, 0, packPresent(this.presentData, lighting.bloom, run.bloom, lighting.grade));
    if (a.aa === "fxaa" || b?.aa === "fxaa") {
      this.fxaa ??= new Fxaa(device, this.gpu.format, this.samplers.linearClamp);
      this.fxaa.prepare(width, height);
    } else if (this.fxaa) {
      this.fxaa.destroy();
      this.fxaa = null;
    }
    if (run.probes) this.gi.watch(toSun);
    this.post.expose(lighting.exposure);

    const P = this.pipelines, G = this.groups;
    // The image each side shows: the one this frame resolves into where it drew its scene, else its last.
    const history = this.resolved.index, left = turn ? 1 - history : history;
    const shown = right ? (turn ? right.resolve.index : 1 - right.resolve.index) : left;
    const dispatch = (frame: Frame, name: string, pipeline: GPUComputePipeline, group: GPUBindGroup, w: number, h: number, surface = false) =>
      frame.compute(name, pass => {
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, G.mainView!);
        pass.setBindGroup(1, surface ? G.surface! : pipeline === P.lighting || pipeline === P.lightingPainted ? G.lightingScene! : G.geometry!);
        pass.setBindGroup(2, group);
        if (pipeline === P.lighting || pipeline === P.indirect || pipeline === P.lightingPainted || pipeline === P.indirectPainted) pass.setBindGroup(3, this.gi.sampleGroup!);
        pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8));
      });

    const rect = this.rect;
    this.recorder.record(this.timer, frame => {
      if (this.cabinCamera) this.windowMask.record(frame);
      this.refreshLighting(cabin, targets);
      this.skinning.update(frame);
      const { staticView, movingView, staticMap, movingMap, cascadeViews, cascadeMap } = this.shadows;
      recordSunMaps(frame, P, G, refCount, {
        static: staticDraw ? { view: staticView, map: staticMap } : undefined,
        moving: run.movingShadows ? { view: movingView, map: movingMap } : undefined,
        cascades: cascadeFits ? { views: cascadeViews, map: cascadeMap } : undefined,
        figures: figures > 0 ? this.figureShadows : undefined,
      });
      this.sky.prepare(frame);
      if (run.probes) this.gi.update(frame);
      if (run.localLights || run.lampShadows) {
        this.lights.update(frame, { view: G.mainView!, geometry: G.geometry! }, this.lampView, run.lampShadows, q.lampShadows, run.localLights, dt);
      }
      this.refreshLighting(cabin, targets);
      recordCamera(frame, P, G, this.hiz, {
        vis: targets.vis, depth: targets.depth, view: this.main, rect, refCount, occlusion: run.occlusion,
        bodies: encoder => { if (run.sky && !background && !camera.orthographic) this.sky.drawDepth(encoder, G.mainView!); },
      });
      dispatch(frame, "material", P.material, G.material!, inWidth, inHeight, true);
      if (run.sky && !background) this.sky.draw(frame, G.mainView!, inWidth, inHeight);
      if (ao) {
        dispatch(frame, "gtao", P.gtao, G.gtao!, Math.ceil(inWidth / 2), Math.ceil(inHeight / 2));
        if (gather) dispatch(frame, "indirect", paintedLight ? P.indirectPainted : P.indirect, G.indirect!, Math.ceil(inWidth / 2), Math.ceil(inHeight / 2));
      }
      dispatch(frame, "lighting", paintedLight ? P.lightingPainted : P.lighting, G[`lighting${history}`]!, inWidth, inHeight);
      if (background && background.width === targets.hdr.width && background.height === targets.hdr.height)
        this.windowView.draw(frame, background.hdr, background.depth, background.gbuffer, targets.depth, targets.vis, targets.hdr, targets.gbuffer, this.windowExposure / lighting.exposure);
      if (run.particles) this.particles.simulate(frame, G.mainView!);
      if (run.forward) {
        this.forward.draw(
          frame, { view: G.mainView!, surface: G.surface!, gi: this.gi.sampleGroup! }, targets.hdr, targets.depth, this.main, rect,
          pass => { if (run.particles) this.particles.draw(pass); },
          this.spaceBakedAt !== null && (this.spaceLight.station || this.spaceLight.probes),
        );
      }
      if (!this.rawFrame) {
        dispatch(frame, "taa", taa ? P.taa : P.taaPlain, turn ? right!.taa[resolve.index]! : G[`taa${history}`]!, width, height);
        if (run.bloom) this.post.bloomPass(frame);
        const canvas = context.getCurrentTexture(), canvasView = canvas.createView();
        const fxaa = this.fxaa;
        this.present(frame, canvasView, G[`present${left}`]!, a.aa === "fxaa" ? fxaa : null, b ? "left" : null, 0, at, height, "clear");
        if (b) {
          this.present(frame, canvasView, right ? right.present[shown]! : G[`present${left}`]!, b.aa === "fxaa" ? fxaa : null, "right", at, width, height,
            at > 0 ? "load" : "clear");
        }
      }
      // Marks setup/static-light work for consumers of latestFrame. Explicit ledgers start after setup,
      // but include any such work that recurs during play (a moving scene may redraw static sun maps).
      const lampFaces = run.lampShadows ? this.lights.shadows.stats.staticFaces : 0;
      return (taa && !resolve.valid) || staticDraw || lampFaces > 0 || (run.probes && (this.gi.traced || this.gi.settling));
    });
    this.lights.shadows.retire();
    this.inFlight++;
    void queue.onSubmittedWorkDone().then(() => this.inFlight--, () => this.inFlight--);
    resolve.index = keepHistory ? 1 - resolve.index : 0;
    resolve.valid = taa;
    resolve.previous = true;
    this.onFrame?.();
  }
}
