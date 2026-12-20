// The compatibility renderer: the game drawn on WebGL2 where the engine's WebGPU path can't start.
// It exists so the game plays in more browsers, plainly. One forward pass
// into a multisampled target: every pack mesh's depth first, then its colour (station light from its bake, movers
// from its probes and actual lamps; cabin light from placed lamps and the sun). Room/cabin sun and compact lamps
// cast posed silhouettes, and live subjects occlude ambient light at contact. In space the assembled hardware's
// resident sun fields shade itself and a receiver-fitted live map shades moving subjects. Sky, glass, sprites and
// particles follow, then resolve, the bright-source bloom, scale and dither (the look lab's finish: finish.ts). Each
// surface is displayed as it shades (shaders.ts), retained at 10-bit precision until final dither, beside what of its
// light passes the display's white, in that light's colour (for the bloom). Compatibility still omits screen-space
// GTAO, temporal antialiasing, volumetric shafts and normal maps; cabins approximate bounced light rather than tracing
// a WebGPU bake.
import type { Bake } from "../engine/bake-format";
import type { Antialias, Finish, FinishSplit } from "../engine/finish";
import { DRAPE_CAPACITY, SPRITE_SHAPES, type Sprite } from "../engine/forward";
import type { ProbeBox } from "../engine/gi";
import type { Camera, Lighting } from "../engine/lighting";
import type { AirBox, LightField } from "../engine/light-field";
import { mat4, type Vec3 } from "../engine/math";
import { lightingOf } from "../engine/look";
import { SPACE_LOOK } from "../shared/look";
import { SCREEN_SHEET_LAYERS } from "../shared/screens";
import { FIGURE_LIGHT } from "../shared/figure-light";
import { DEFAULT_SHADOW_SETTINGS, type ShadowSettings } from "../engine/quality";
import type { SceneRenderer } from "../engine/scene";
import { sameSunFit, standingFit, type Fit } from "../engine/shadows";
import { BODY_CODE, MAX_SKY_BODIES } from "../engine/sky-view";
import { SkyEye, type SkyLight } from "../engine/sky-exposure";
import { AIR_OF } from "../engine/sky-atmosphere";
import { SPACE_LIGHT } from "../engine/space-light";
import { earthshine, SKY_HARMONICS, skyHarmonics, skyLight } from "../shared/space-sky";
import { SpaceFrame, type Placement } from "../engine/space";
import { spaceBakeMatrix } from "../engine/space-bake";
import type { StandingBake } from "../engine/standing-bake";
import { StandingBakeFrames } from "../engine/standing-bake-frame";
import { FAMILY, isDrawn, type Instance, type PackHandle } from "../engine/world";
import { glOutlineCode } from "../engine/outline";
import { BODY_SAMPLERS, EARTH_ARRAYS, EARTH_LATTICE, EARTH_SAMPLERS, bakeLattice, createLattice, LATTICE_PROGRAM, loadBodyMaps, loadEarth } from "./earth";
import { encodeRecipes, RECIPE_KINDS } from "../shared/recipes";
import { cloudDrift, EarthTurnClock, writeEarthPrime } from "../shared/earth-light";
import { AMBIENT_DIRECTIONS, AMBIENT_FLOATS, evenAmbient, fitAmbient, writeAmbient } from "./ambient";
import { BAKED_SUN, GlBake } from "./bake";
import { fieldSun } from "./field-sun";
import { compilesInParallel, createPrograms, createTexture, finishProgram, programDone, startPrograms, uniformsOf, type ProgramBuild } from "./gl";
import { loadTiles, placeholderTiles } from "./tiles";
import { MeasuredSky, SKY_SAMPLERS } from "./sky";
import { GlFrameTimer } from "./timer";
import { CpuParticles } from "./particles";
import {
  BLOOM_DOWN_FRAGMENT, BLOOM_EXTRACT_FRAGMENT, BLOOM_UP_FRAGMENT, DEPTH_FRAGMENT, DRAW_BAKED, DRAW_BINDING,
  DRAW_GLASS, DRAW_VEC4S, ENV_SIZE, FRAME_FLOATS, FXAA_FRAGMENT, PRESENT_FRAGMENT, SKY_FRAGMENT, SKY_VERTEX,
  SPRITE_FRAGMENT, SPRITE_VERTEX, surfaceFragment, surfaceVertex,
  UNIT,
} from "./shaders";
import { EffectLayers } from "./textures";
import { GlWorld, surfaceKey, SURFACE_KEYS, type GlMesh } from "./world";
import { GlLamps, LAMP_BINDING } from "./lamps";
import { GlContact } from "./contact";
import { GROUND_SUN_SCALE, StaticSun, STATIC_SUN_BINDING, STATIC_SUN_SIZES } from "./static-sun";

const SPRITE_CAPACITY = 16384;
const SPRITE_FLOATS = 24;
/** The key's share on what moves through a baked room; the live sun's static layer and live silhouettes shadow it. */
const MOVING_KEY = 0.8;
/** Warm ambient approximation aboard ship, in display terms; actual placed lamps provide the direct light. */
const INTERIOR_LIGHT: Vec3 = [0.9, 0.72, 0.5];
/**
 * Open space's look (look.ts SPACE_LOOK), which lights what stands outside a baked room's probes, at its exposure over
 * the room's: its key's luminance, its trace of fill and its share of the sky's light (`skyFill`).
 */
const SPACE = lightingOf(SPACE_LOOK);
/**
 * How far apart (ms) open space's ambient light and environment follow the sky: Earth's light about a ship turns slowly
 * as it flies.
 */
const OPEN_LIGHT_MS = 250;
const lumaOf = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
/**
 * Open space's receiver-fitted live standing map: its side in texels (WebGPU's static map is 4096²).
 */
const STANDING_SIZE = 2048;
/** The bloom chain's levels, its first a quarter of the target a side (WebGPU's: post.ts). */
const BLOOM_LEVELS = 5;
/**
 * How far (target pixels) past the split a side's own camera pass draws: the bloom chain's reach (its first level's
 * 4-pixel cells, then each level's taps two texels down and one up: 4 + 2 × (8 + 16 + 32 + 64)), so each side's bloom,
 * limb and FXAA by the split read what that side draws.
 */
const SPLIT_REACH = 256;
/** How far (display pixels) FXAA reads about a pixel: its search's last step and its neighbourhood (FXAA_FRAGMENT). */
const FXAA_REACH = 32;
type Mode = { kind: "open" } | { kind: "interior" } | { kind: "baked"; bake: GlBake };
const OPEN_MODE: Mode = { kind: "open" };
/** What `stampLight` compares from frame to frame: the mode, the space bake, exposure, the key's colour, the sun over the horizon, the face switch, two revisions and the space bake's matrix. */
const LIGHT_KEY = 26;
/** Draw blocks apart (slots) that one upload call spans rather than two. */
const UPLOAD_GAP = 8;
const Y_AXIS: Vec3 = [0, 1, 0];
const NO_AIR: readonly AirBox[] = [];
const BLENDS = ["alpha", "add"] as const;
type ProgramName = "sky" | "sprite" | "present" | "bloomExtract" | "bloomDown" | "bloomUp";
const WINDOW_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_exterior;
uniform sampler2D u_exteriorEdge;
layout(location = 0) out vec4 o_color;
layout(location = 1) out vec4 o_edge;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  o_color = texelFetch(u_exterior, p, 0);
  o_edge = texelFetch(u_exteriorEdge, p, 0);
}`;
/** A built program, its uniforms and the light atlas size last set on it (`GlRenderer.drawMesh` sets it on first use under a new size). */
interface Program { program: WebGLProgram; uniforms: Record<string, WebGLUniformLocation>; size: readonly [number, number] | null }
interface ProgramSource { label: string; vertex: string; fragment: string }
/** The programs every renderer builds as it starts, in the order the constructor names them. */
const STARTING_PROGRAMS: readonly ProgramSource[] = [
  { label: "sky", vertex: SKY_VERTEX, fragment: SKY_FRAGMENT },
  { label: "sprites", vertex: SPRITE_VERTEX, fragment: SPRITE_FRAGMENT },
  { label: "present", vertex: SKY_VERTEX, fragment: PRESENT_FRAGMENT },
  { label: "bloom extract", vertex: SKY_VERTEX, fragment: BLOOM_EXTRACT_FRAGMENT },
  { label: "bloom down", vertex: SKY_VERTEX, fragment: BLOOM_DOWN_FRAGMENT },
  { label: "bloom up", vertex: SKY_VERTEX, fragment: BLOOM_UP_FRAGMENT },
];
const WINDOW_PROGRAM: ProgramSource = { label: "cabin exterior", vertex: SKY_VERTEX, fragment: WINDOW_FRAGMENT };
const FXAA_PROGRAM: ProgramSource = { label: "fxaa", vertex: SKY_VERTEX, fragment: FXAA_FRAGMENT };
const surfaceProgram = (kind: number, inputs: number, fades: boolean): ProgramSource => ({
  label: `surface ${RECIPE_KINDS[kind] ?? "plain"} inputs ${inputs}${fades ? " fading" : ""}`, vertex: surfaceVertex(inputs),
  fragment: surfaceFragment(kind, inputs, fades),
});
const depthProgram = (inputs: number): ProgramSource => ({ label: `surface depth inputs ${inputs}`, vertex: surfaceVertex(inputs), fragment: DEPTH_FRAGMENT });
/**
 * Programs the renderer can build, for a check with no renderer running (tools/webgl2/compile.ts): the starting ones and
 * the lattice's bake, those built at first use, each recipe kind's surface program fading and not at the barest and the
 * fullest vertex layout, the plain surface's and the depth pass's at every layout.
 */
export function rendererPrograms(): ProgramSource[] {
  const layouts = Array.from({ length: 16 }, (_, inputs) => inputs), kinds = [-1, ...RECIPE_KINDS.map((_, kind) => kind)];
  return [
    ...STARTING_PROGRAMS, LATTICE_PROGRAM, WINDOW_PROGRAM, FXAA_PROGRAM,
    ...kinds.flatMap(kind => [0, 15].flatMap(inputs => [false, true].map(fades => surfaceProgram(kind, inputs, fades)))),
    ...layouts.filter(inputs => inputs !== 0 && inputs !== 15).map(inputs => surfaceProgram(-1, inputs, false)),
    ...layouts.map(depthProgram),
  ];
}
/** A camera pass's target: the multisampled colour, limb and depth, the plain ones they resolve into, and the bloom's. */
interface Target {
  width: number; height: number; samples: number; msaa: WebGLFramebuffer; resolve: WebGLFramebuffer; edges: WebGLFramebuffer;
  color: WebGLTexture; edge: WebGLTexture; depth: WebGLTexture; buffers: WebGLRenderbuffer[];
  /** The bloom chain's levels (BLOOM_LEVELS, each half the last a side) and their framebuffers; null unbloomable. */
  bloom: { levels: WebGLTexture[]; framebuffers: WebGLFramebuffer[]; sizes: [number, number][] } | null;
}
/** WEBGL_provoking_vertex, which TypeScript's DOM types leave out. */
interface ProvokingVertex { readonly FIRST_VERTEX_CONVENTION_WEBGL: GLenum; provokingVertexWEBGL(mode: GLenum): void }
/** A visible instance, its mesh and surface program key (world.ts `surfaceKey`). */
type Draw = [instance: Instance, mesh: GlMesh, surface: number];
const NO_DRAWS: readonly Draw[] = [];
/** By program (a recipe kind's for a layout), then by pack (one vertex array a layout's run). */
const byProgram = (a: Draw, b: Draw) => a[2] - b[2] || a[1].pack.order - b[1].pack.order;
/** Reuse draw tuples after the visible set warms up; sorting never changes the pool's stable slots. */
function queueDraw(draws: Draw[], pool: Draw[], instance: Instance, mesh: GlMesh): void {
  const i = draws.length;
  const draw = pool[i] ?? (pool[i] = [instance, mesh, 0]);
  // The surface program an instance draws with: its mesh's recipe kind's (glass: the plain one) for its layout; fading while part-covered.
  draw[0] = instance; draw[1] = mesh; draw[2] = surfaceKey(mesh.kind, mesh.inputs, instance.cover < 1);
  draws.push(draw);
}

export class GlRenderer implements SceneRenderer {
  readonly backend = "WebGL2";
  readonly world: GlWorld;
  readonly space: SpaceFrame;
  readonly fx: EffectLayers;
  /** The painted pictures' pages (view/screens.ts), 512² on the lean tier, one a picture. */
  readonly screens: EffectLayers;
  private readonly localParticles: CpuParticles;
  private readonly exteriorParticles: CpuParticles;
  get particles(): CpuParticles { return this.drawingExterior ? this.exteriorParticles : this.localParticles; }
  readonly forward = { add: (sprite: Sprite) => { if (this.sprites.length < SPRITE_CAPACITY) this.sprites.push(sprite); } };
  /** Nothing settles: the bake is read as it is. */
  readonly settling = false;
  /** A GL frame is always drawn. */
  readonly busy = false;
  /** The shader/frame clock (ms); Earth uses Lighting.skyTime in play, this clock in standalone captures. */
  clock: () => number = () => performance.now();
  /** Review multiplier only; ordinary play always uses the shared clock at 1×. */
  earthTurnSpeed = 1;
  standingBakeEnabled = true;
  private standingBakeFrames: StandingBakeFrames | null = null;
  private standingBakeLoaded: StandingBake | null = null;
  private readonly standingBakeAtlas: WebGLTexture;
  private readonly shadowValues: ShadowSettings = { ...DEFAULT_SHADOW_SETTINGS };
  private sprites: Sprite[] = [];
  /** The cabin windows' exterior frame's sprites, kept apart from the main frame's (renderExterior). */
  private exteriorSprites: Sprite[] = [];
  private mode: Mode = { kind: "open" };
  private bake: GlBake | null = null;
  /** The station's live light field while a baked station is placed: how much of the sun reaches where each thing stands (field-sun.ts). */
  private lightField: LightField | null = null;
  private readonly fieldColor: Vec3 = [0, 0, 0];
  private spaceBakedAt: Placement | null = null;
  private exteriorBake: GlBake | null = null;
  private exteriorAt: Placement | null = null;
  private drawingExterior = false;
  /** What the sky's backdrop shows at, the frame's and the exterior's own: each adapts to its view in open space (sky-exposure.ts). */
  private readonly skyEyes = [new SkyEye(), new SkyEye()] as const;
  private exteriorLoaded = false;
  private rawExterior = false;
  private windowFrame = false;
  private windowProgram: Program | null = null;
  private readonly spaceBakedMatrix = mat4.create();
  private readonly spaceBakedWorld = mat4.create();
  private readonly identity = mat4.create();
  private readonly bakePoint = new Float32Array(4);
  private bloomEnabled = true;
  private readonly opaqueDraws: Draw[] = [];
  private readonly glassDraws: Draw[] = [];
  private readonly shadowDraws: Draw[] = [];
  private readonly opaquePool: Draw[] = [];
  private readonly glassPool: Draw[] = [];
  private readonly shadowPool: Draw[] = [];
  private readonly viewPlanes = new Float64Array(20);
  private readonly shadowPlanes = new Float64Array(20);
  private readonly earth: Promise<void>;
  /** Luna's, Mars's and Venus's maps (earth.ts loadBodyMaps). */
  private readonly bodyMaps: Promise<void>;
  /** Dedicated GL developer GPU timing ledger (timer.ts). */
  readonly timer: GlFrameTimer;
  readonly lamps: GlLamps;
  private exteriorLamps: GlLamps | null = null;
  /** A/B switch: what moves through a baked room, and a cabin's every surface, take the static casters' sun (static-sun.ts). */
  staticSunShadows = true;
  private readonly staticSun: StaticSun;
  /** The corners of open ground's static casters, which its sun map spans. */
  private readonly groundLow: Vec3 = [0, 0, 0];
  private readonly groundHigh: Vec3 = [0, 0, 0];
  private readonly groundSpan = { low: this.groundLow, high: this.groundHigh };
  /** A/B switch: live figures and rigid props occlude ambient light, never a room's static AO twice. */
  contactGrounding = true;
  /**
   * A/B switch: what moves in a baked room reads the probes face by face, as WebGPU's pixels do (bake.ts ambientAt),
   * else its middle's cell alike for every face.
   */
  ambientFaces = true;
  private readonly contact: GlContact;
  /** The look lab's finish (engine scene.ts SceneRenderer.finish); its fields are read each frame. */
  readonly finish: Finish = { aa: "fxaa" };
  /** The look lab's split (engine scene.ts SceneRenderer.finishSplit). */
  finishSplit: FinishSplit | null = null;
  /** The look lab's render scale, over `render`'s (engine scene.ts SceneRenderer.finishScale). */
  finishScale: number | null = null;
  /** The look lab's frame timing (engine scene.ts SceneRenderer.frameTiming): the timer fences every frame while on. */
  get frameTiming(): boolean { return this.timer.live; }
  set frameTiming(on: boolean) { this.timer.live = on; }
  gpuFrameMs(): number | null { return this.timer.liveMs(); }
  /** Dev (engine scene.ts SceneRenderer.onFrame): called as each render() ends. */
  onFrame: (() => void) | null = null;
  /** The most samples ≤ 4 every camera target format has (samplesOf), found as first wanted. */
  private samples: number | null = null;
  /** The bloom chain's float levels render only with EXT_color_buffer_float; without it the frame draws no bloom. */
  private readonly bloomable: boolean;
  /** The paint's tiles streaming in (tiles.ts); surfaces paint in their flat colour until they have. */
  private readonly tiles: Promise<void>;
  private readonly measuredSky: MeasuredSky;
  private environmentRevision = -1;
  /** 1 once all geographic levels and the night map have loaded through either BC7 upload path. */
  private earthDetail = 0;
  private readonly programs: Record<ProgramName, WebGLProgram>;
  private readonly uniforms: Record<ProgramName, Record<string, WebGLUniformLocation>>;
  /**
   * The surface programs by `surfaceKey`, each built for one recipe kind (or none) and one layout (shaders.ts
   * surfaceVertex, surfaceFragment), started as the packs holding meshes that draw with them load (`wantSurfaces`).
   */
  private readonly surfaces: (Program | undefined)[] = new Array(SURFACE_KEYS);
  /** The depth pass's programs by layout (GL_INPUTS bits): surfaceVertex with DEPTH_FRAGMENT. */
  private readonly depths: (WebGLProgram | undefined)[] = new Array(16);
  /** Surface (`surface`: a key, else −1) and depth (`depth`: a layout) programs whose compile is under way, and which of each are started. */
  private readonly building: { build: ProgramBuild; surface: number; depth: number }[] = [];
  /** Programs queued to start (`wantSurfaces`): keys, and depth layouts as −1 − layout. */
  private readonly toStart: number[] = [];
  private readonly surfaceStarted = new Uint8Array(SURFACE_KEYS);
  private readonly depthStarted = new Uint8Array(16);
  /** The programs this frame cannot go without (`buildSurfaces`), by key and by layout. */
  private readonly neededSurface = new Uint8Array(SURFACE_KEYS);
  private readonly neededDepth = new Uint8Array(16);
  /** The static casters' pass as lamps.ts draws a lamp's faces with it. */
  private readonly staticCasters = (matrix: Float32Array): void => this.drawStaticCasters(matrix);
  /** `stampLight`'s next key, before it is compared with the last. */
  private readonly lightNow = new Float64Array(LIGHT_KEY);
  /** Which layer every instance's `renderable` was last set for, and under which membership and placements: set again only when one changes. */
  private layerMarked: "exterior" | "main" | null = null;
  private layerMembership = -1;
  private layerLayout = -1;
  /** `stepStanding`'s sun and boxes this frame, and as the standing fit was last made from them. */
  private readonly standingNow = new Float64Array(15);
  private readonly standingKey = new Float64Array(15);
  private readonly standingSun: Vec3 = [0, 0, 0];
  /** `stepStanding`'s fit as made, before it is taken as the standing map's. */
  private readonly standingFit: Fit = { matrix: mat4.create(), texel: 1, depthRange: 1 };
  /** The standing casters shown, counted for each camera layer (main, exterior) under the placements and membership it saw. */
  private readonly standingShown = [0, 1].map(() => ({ count: 0, layout: -1, membership: -1, layer: null as "exterior" | "main" | null }));
  /** A new program's samplers and Frame block bound, its uniforms found. */
  private readonly setUp: (program: WebGLProgram) => Record<string, WebGLUniformLocation>;
  /** The logical light atlas size, set on each surface vertex program as it is built. */
  private bakeSize: readonly [number, number] | null = null;
  /** The surface program in use while the frame's meshes draw; null wherever another program may have been bound since. */
  private current: WebGLProgram | null = null;
  /** The vertex array drawMesh last bound (reset wherever another is bound between its runs). */
  private currentVao: WebGLVertexArrayObject | null = null;
  private readonly frameBuffer: WebGLBuffer;
  private readonly frameData = new Float32Array(FRAME_FLOATS);
  /**
   * Each instance slot's Draw block (writeDraws), `drawStride` bytes apart: kept between frames, written where what it
   * holds changed and uploaded to `drawBuffer` where it was written. `blockLit`: the light state (`light.stamp`) its
   * lit part was written under (0: none); `blockDirty`: written since it was uploaded, within [dirtyFrom, dirtyTo].
   */
  private drawBlocks = new Float32Array(0);
  private blockOwners: (Instance | undefined)[] = [];
  private blockMeshes: (GlMesh | undefined)[] = [];
  private blockLit = new Uint32Array(0);
  private blockDirty = new Uint8Array(0);
  private dirtyFrom = Infinity;
  private dirtyTo = -1;
  /**
   * What a block's lit part (ambient light, the sun's reach) was written from, once a frame (`stampLight`): a block
   * written under the same `stamp` is still right. Kept per camera context (the frame's, the cabin windows' exterior).
   */
  private readonly light = { stamp: 0, scale: 1, away: 1, outsideSun: 0, frameSun: 1e-5, sunUp: false };
  private readonly lightSeen = [0, 1].map(() => ({ key: new Float64Array(LIGHT_KEY), bake: null as GlBake | null, field: null as LightField | null, stamp: 0 }));
  private stamps = 0;
  /** Bumped each time `openAmbient` is fitted afresh. */
  private openAmbientRevision = 0;
  private readonly drawBuffer: WebGLBuffer;
  private drawBufferBytes = 0;
  /** A Draw block's bytes rounded up to the context's uniform buffer offset alignment. */
  private readonly drawStride: number;
  private readonly spriteData = new Float32Array(SPRITE_CAPACITY * SPRITE_FLOATS);
  private readonly spriteBuffer: WebGLBuffer;
  /** The frame's drapes' corners (x, y, z each; forward.ts Sprite drape), and their buffer: attribute 6, a corner a vertex. */
  private readonly drapeData = new Float32Array(DRAPE_CAPACITY * 3);
  private readonly drapeBuffer: WebGLBuffer;
  /** Each of the frame's drapes as writeSprites laid it out: its sprite, first corner, corners and whether it adds. */
  private readonly drapeDraws: number[] = [];
  private readonly spriteVao: WebGLVertexArrayObject;
  private readonly skyVao: WebGLVertexArrayObject;
  /** The cabin's even light (INTERIOR_LIGHT) as an ambient light, at an exposure of one. */
  private readonly interiorAmbient = new Float32Array(AMBIENT_FLOATS);
  /** The camera pass's targets: the frame's (or the split's left), and the split's right where it has its own pass. */
  private readonly targets: [Target | null, Target | null, Target | null] = [null, null, null];
  /** FXAA's input (PRESENT_FRAGMENT undithered, display size) and program, made as first wanted; the texture freed unused. */
  private fxaaFrame: { width: number; height: number; texture: WebGLTexture; framebuffer: WebGLFramebuffer } | null = null;
  private fxaa: Program | null = null;
  /** The frame's sprites as writeSprites laid them out: how many, the blended ones first (the drapes after them all). */
  private spriteCount = 0;
  private spritesBlended = 0;
  /** Whether this frame's sprites read the scene's depth: a volume, or a sprite or particle fading into what is behind it. */
  private spriteDepth = false;
  private readonly noEdge = new Float32Array(4);
  private readonly matrices = { view: mat4.create(), projection: mat4.create(), viewProj: mat4.create(), inverse: mat4.create() };
  private readonly sphere = new Float32Array(4);
  private readonly skyBodies = new Float32Array(MAX_SKY_BODIES * 16);
  /** The sky's two axes (x, then y), as SKY_FRAGMENT's `u_axes` takes them. */
  private readonly skyAxes = new Float32Array(8);
  /** The camera's right and up in the world, as the frame's sprites and particles face it. */
  private readonly cameraRight: Vec3 = [0, 0, 0];
  private readonly cameraUp: Vec3 = [0, 0, 0];
  private readonly earthTurn = new EarthTurnClock();
  /**
   * What stands in open space takes as its ambient light (ambient.ts): the sky's light (space-sky.ts harmonics, as
   * WebGPU's space-light bounce reads them), Earthshine from where Earth stands, over the look's trace of fill; past a
   * baked room's probes, open space's look's (`updateOpenAmbient`).
   */
  private readonly openAmbient = new Float32Array(AMBIENT_FLOATS);
  /** The square root of the open light about each of AMBIENT_DIRECTIONS, what `openAmbient` is fitted to. */
  private readonly openRoots = new Float32Array(AMBIENT_DIRECTIONS.length * 3);
  private readonly harmonics = new Float32Array(SKY_HARMONICS * 3);
  private readonly irradiance: Vec3 = [0, 0, 0];
  private openAmbientAt = -Infinity;
  private openAmbientMode: Mode["kind"] = "interior";
  /**
   * Open space's environment, refreshed OPEN_LIGHT_MS apart and mipmapped for rough reflections. Its own unit keeps
   * the resident bake's direction atlas bound while flying around a baked station.
   */
  private readonly environment: { texture: WebGLTexture; framebuffer: WebGLFramebuffer };
  private environmentAt = -Infinity;
  private environmentExterior = false;
  /**
   * Open space's receiver-fitted standing caster union. Availability is binary: no held structure or strength fade.
   * Refit when the snapped receiver footprint or caster depth changes; redraw when standing visibility changes.
   */
  private readonly standing: {
    framebuffer: WebGLFramebuffer; enabled: boolean; fit: Fit; shown: number; version: number;
  };

  private constructor(private readonly gl: WebGL2RenderingContext) {
    this.timer = new GlFrameTimer(gl);
    this.fx = new EffectLayers(gl, UNIT.fx);
    this.screens = new EffectLayers(gl, UNIT.screens, 512, SCREEN_SHEET_LAYERS);
    this.world = new GlWorld(gl, { joints: UNIT.joints, decals: UNIT.decals, decalGrid: UNIT.decalGrid }, name => this.fx.layer(name), bases => this.wantSurfaces(bases));
    this.localParticles = new CpuParticles(name => this.fx.layer(name));
    this.exteriorParticles = new CpuParticles(name => this.fx.layer(name));
    this.space = new SpaceFrame(this.world, delta => {
      this.exteriorParticles.shift(delta);
      this.standingBakeFrames?.rebase(this.space.originAt);
      this.updateSpaceBaked();
    });
    this.standingBakeAtlas = createTexture(gl, UNIT.standingBake, gl.TEXTURE_2D, "nearest");
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16UI, 1, 1, 0, gl.RED_INTEGER, gl.UNSIGNED_SHORT, new Uint16Array([65535]));
    this.lamps = new GlLamps(gl, UNIT.lampMaps);
    evenAmbient(INTERIOR_LIGHT, this.interiorAmbient, 0);
    this.contact = new GlContact(gl);
    // Every unit starts with a texture of its sampler's kind, so a program never samples a missing one.
    for (const unit of [UNIT.charts, UNIT.bloom]) {
      createTexture(gl, unit, gl.TEXTURE_2D, "nearest");
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    }
    // Unbaked surfaces still require a complete integer-array sampler; a real bake replaces this binding before use.
    createTexture(gl, UNIT.baked, gl.TEXTURE_2D_ARRAY, "nearest");
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R32UI, 8, 1, 1);
    // Earth's relief placeholders lie flat (127.5 about the middle) until the maps load.
    EARTH_SAMPLERS.forEach((name, i) => {
      const target = EARTH_ARRAYS[i] ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D;
      createTexture(gl, UNIT.earth + i, target, "nearest");
      const flat = new Uint8Array(name.startsWith("u_earthRelief") ? [128, 128, 0, 255] : [0, 0, 0, 255]);
      if (EARTH_ARRAYS[i]) gl.texImage3D(target, 0, gl.RGBA8, 1, 1, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([...flat, ...flat]));
      else gl.texImage2D(target, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, flat);
    });
    // Mars's, Venus's, Ceres's and Luna's mid-grey, flat-relief placeholders until their maps load.
    BODY_SAMPLERS.forEach((_, i) => {
      createTexture(gl, UNIT.bodies + i, gl.TEXTURE_2D_ARRAY, "nearest");
      gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, 1, 1, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(16).fill(128));
    });
    createTexture(gl, UNIT.sunCells, gl.TEXTURE_2D, "nearest");
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32UI, 1, 1, 0, gl.RED_INTEGER, gl.UNSIGNED_INT, new Uint32Array(1));
    // The paint recipes (src/shared/recipes.ts), read texel by texel, naming their tiles once those have streamed in.
    const recipes = encodeRecipes(false);
    createTexture(gl, UNIT.recipes, gl.TEXTURE_2D, "nearest");
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, recipes.width, recipes.height, 0, gl.RGBA, gl.FLOAT, recipes.data);
    placeholderTiles(gl, { a: UNIT.tileA, b: UNIT.tileB });
    this.tiles = loadTiles(gl, { a: UNIT.tileA, b: UNIT.tileB }, UNIT.recipes);
    this.earth = loadEarth(gl, UNIT.earth).then(() => { this.earthDetail = 1; });
    this.bodyMaps = loadBodyMaps(gl, UNIT.bodies);
    this.measuredSky = new MeasuredSky(gl, { fields: UNIT.backdrop, stars: UNIT.tileA, cells: UNIT.tileB, faint: UNIT.faint, faintCells: UNIT.faintCells });
    const lattice = createLattice(gl, UNIT.lattice);
    // Open space's standing structure's sun map, depth compared (less-equal) with bilinear taps.
    const standingMap = createTexture(gl, UNIT.standing, gl.TEXTURE_2D, "linear");
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, STANDING_SIZE, STANDING_SIZE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    const standingBuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, standingBuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, standingMap, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.standing = {
      framebuffer: standingBuffer, enabled: false, fit: { matrix: mat4.create(), texel: 1, depthRange: 1 }, shown: -1, version: -1,
    };
    // Unit9 belongs to the edge texture only in presentation; opaque shading uses it for the static sun map.
    this.staticSun = new StaticSun(gl, UNIT.edge, STATIC_SUN_SIZES[this.shadowValues.shadowDetail]);

    this.bloomable = gl.getExtension("EXT_color_buffer_float") !== null;
    // The lattice's bake compiles with them (a driver builds them at once) and draws once they are built; so do the finish's FXAA and the cabin window's, which play never waits on.
    const [sky, sprite, present, bloomExtract, bloomDown, bloomUp, latticeBake, fxaa, window] = createPrograms(gl, [...STARTING_PROGRAMS, LATTICE_PROGRAM, FXAA_PROGRAM, WINDOW_PROGRAM]);
    bakeLattice(gl, latticeBake!, lattice);
    this.programs = { sky: sky!, sprite: sprite!, present: present!, bloomExtract: bloomExtract!, bloomDown: bloomDown!, bloomUp: bloomUp! };
    this.frameBuffer = gl.createBuffer();
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.frameBuffer);
    gl.bufferData(gl.UNIFORM_BUFFER, this.frameData.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.frameBuffer);
    this.drawBuffer = gl.createBuffer();
    const align = gl.getParameter(gl.UNIFORM_BUFFER_OFFSET_ALIGNMENT) as number;
    this.drawStride = Math.ceil((DRAW_VEC4S * 16) / align) * align;
    const samplers: Record<string, number> = {
      u_joints: UNIT.joints, u_charts: UNIT.charts, u_baked: UNIT.baked,
      u_environment: UNIT.environment, u_sunCells: UNIT.sunCells, u_fx: UNIT.fx, u_screens: UNIT.screens, u_resolved: UNIT.resolved, u_recipes: UNIT.recipes,
      u_tileA: UNIT.tileA, u_tileB: UNIT.tileB, u_edge: UNIT.edge, u_depth: UNIT.depth,
      u_decals: UNIT.decals, u_decalGrid: UNIT.decalGrid, u_standing: UNIT.standing,
      u_standingBake: UNIT.standingBake,
      u_lampMaps: UNIT.lampMaps,
      u_staticSun: UNIT.edge, u_bloom: UNIT.bloom, u_frame: UNIT.resolved,
      ...Object.fromEntries(EARTH_SAMPLERS.map((name, i) => [name, UNIT.earth + i])), [EARTH_LATTICE]: UNIT.lattice,
      ...Object.fromEntries(BODY_SAMPLERS.map((name, i) => [name, UNIT.bodies + i])),
      ...Object.fromEntries(SKY_SAMPLERS.map((name, i) => [name, [UNIT.backdrop, UNIT.tileA, UNIT.tileB, UNIT.faint, UNIT.faintCells][i]!])),
    };
    this.setUp = program => {
      const block = gl.getUniformBlockIndex(program, "Frame");
      if (block !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, block, 0);
      const draw = gl.getUniformBlockIndex(program, "Draw");
      if (draw !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, draw, DRAW_BINDING);
      const lamps = gl.getUniformBlockIndex(program, "Lamps");
      if (lamps !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, lamps, LAMP_BINDING);
      const staticSun = gl.getUniformBlockIndex(program, "StaticSun");
      if (staticSun !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, staticSun, STATIC_SUN_BINDING);
      this.contact.bind(program);
      gl.useProgram(program);
      const found = uniformsOf(gl, program);
      for (const [sampler, unit] of Object.entries(samplers)) if (found[sampler]) gl.uniform1i(found[sampler], unit);
      return found;
    };
    const uniforms = {} as Record<ProgramName, Record<string, WebGLUniformLocation>>;
    for (const [name, program] of Object.entries(this.programs) as [ProgramName, WebGLProgram][]) uniforms[name] = this.setUp(program);
    this.uniforms = uniforms;
    this.fxaa = { program: fxaa!, uniforms: this.setUp(fxaa!), size: null };
    this.windowProgram = { program: window!, uniforms: uniformsOf(gl, window!), size: null };
    // The final pass owns dithering, not the individual shaded/blended fragments.
    gl.disable(gl.DITHER);
    // A vertex without a chart (any pack the bake doesn't cover): attribute 5 off reads this.
    gl.vertexAttrib4f(5, -1, 0, 0, 1);

    const provoking = gl.getExtension("WEBGL_provoking_vertex") as ProvokingVertex | null;
    provoking?.provokingVertexWEBGL(provoking.FIRST_VERTEX_CONVENTION_WEBGL);

    this.skyVao = gl.createVertexArray();
    this.spriteVao = gl.createVertexArray();
    this.spriteBuffer = gl.createBuffer();
    this.drapeBuffer = gl.createBuffer();
    gl.bindVertexArray(this.spriteVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.drapeBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.drapeData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 3, gl.FLOAT, false, 12, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.spriteData.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 6; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, SPRITE_FLOATS * 4, i * 16);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.bindVertexArray(null);
    const environment = createTexture(gl, UNIT.environment, gl.TEXTURE_2D, "mipmap");
    gl.texStorage2D(gl.TEXTURE_2D, Math.log2(ENV_SIZE) + 1, gl.RGBA8, ENV_SIZE, ENV_SIZE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const environmentBuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, environmentBuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, environment, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.environment = { texture: environment, framebuffer: environmentBuffer };
  }

  /** The compatibility renderer on `canvas`; throws when the browser has no WebGL2. */
  static create(canvas: HTMLCanvasElement): GlRenderer {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("This browser has no WebGL2.");
    const renderer = new GlRenderer(gl);
    const error = gl.getError();
    if (error !== gl.NO_ERROR || gl.isContextLost()) throw new Error(`WebGL2 initialization failed (GL error ${error}).`);
    return renderer;
  }

  get shadowSettings(): Readonly<ShadowSettings> { return this.shadowValues; }

  /** Retain preferences across renderer recovery; detail sizes the static sun map. */
  setShadows(settings: ShadowSettings): void {
    this.shadowValues.shadowDetail = settings.shadowDetail;
    this.staticSun.resize(STATIC_SUN_SIZES[settings.shadowDetail]);
  }

  /** GL's real spatial AA path; the shared player's setting never claims temporal antialiasing here. */
  setFinish(options: { antialiasing: boolean; bloom: boolean }): void {
    this.finish.aa = options.antialiasing ? "fxaa" : "off";
    this.bloomEnabled = options.bloom;
  }

  async texturesReady(): Promise<void> {
    await Promise.all([this.fx.ready(), this.earth, this.bodyMaps, this.tiles, this.measuredSky.ready()]);
  }

  /** Resolves once every frame submitted so far has been drawn and every surface program started so far (`wantSurfaces`) is built. */
  async finished(): Promise<void> {
    await this.programsBuilt();
    const gl = this.gl, sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!;
    gl.flush();
    return new Promise(resolve => {
      const poll = () => {
        if (gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED) setTimeout(poll, 4);
        else {
          gl.deleteSync(sync);
          resolve();
        }
      };
      poll();
    });
  }

  loadExterior(): Promise<void> {
    this.exteriorLamps ??= new GlLamps(this.gl, UNIT.lampMaps);
    this.exteriorLoaded = true;
    return Promise.resolve();
  }

  renderExterior(draw: () => void, cabinCamera: Camera | null): boolean {
    const window = cabinCamera !== null;
    const mode = this.mode, bake = this.bake, size = this.bakeSize, at = this.spaceBakedAt, sprites = this.sprites;
    if (!this.exteriorLamps) throw new Error("Exterior frame was not loaded");
    this.exteriorLamps.enabled = this.lamps.enabled;
    this.exteriorLamps.shadows = this.lamps.shadows;
    this.windowFrame = false;
    if (!this.environmentExterior) this.environmentAt = -Infinity;
    this.environmentExterior = true;
    this.mode = OPEN_MODE;
    this.bake = this.exteriorBake;
    this.bakeSize = this.bake?.lightSize ?? null;
    this.spaceBakedAt = this.exteriorAt;
    this.updateSpaceBaked();
    this.bake?.bind();
    this.exteriorSprites.length = 0;
    this.sprites = this.exteriorSprites;
    this.drawingExterior = true;
    this.rawExterior = window;
    this.markLayer("exterior");
    try {
      draw();
      this.windowFrame = window;
    } finally {
      this.mode = mode;
      this.bake = bake;
      this.bakeSize = size;
      this.spaceBakedAt = at;
      this.bake?.bind();
      this.sprites = sprites;
      this.drawingExterior = false;
      this.rawExterior = false;
      this.markLayer(window ? "main" : "exterior");
    }
    return true;
  }
  /** Marks each instance drawn by the layer it belongs to: "exterior" draws what the space frame places, "main" the rest. */
  private markLayer(layer: "exterior" | "main"): void {
    const space = this.space, world = this.world;
    if (this.layerMarked === layer && this.layerMembership === space.membership && this.layerLayout === world.layout) return;
    const outside = layer === "exterior";
    for (const instance of world.instances) if (instance) instance.renderable = space.instances.has(instance) === outside;
    this.layerMarked = layer;
    this.layerMembership = space.membership;
    this.layerLayout = world.layout;
  }

  /** No temporal history; invalidate the cached map at a cut. */
  cut(): void {
    for (const eye of this.skyEyes) eye.cut();
    this.windowFrame = false;
    this.standing.version = -1;
  }

  /** The cabin (`boxes`) or open space (none): live sun shadows, with actual local lamps aboard. */
  placeProbes(boxes: readonly ProbeBox[], _spacing: number): void {
    this.spaceBakedAt = null;
    this.lightField = null;
    this.mode = boxes.length ? { kind: "interior" } : { kind: "open" };
  }

  /** The station: its rooms lit from the bake (read once a bake), what moves from the bake's probes. */
  placeBaked(bake: Bake, packs: readonly PackHandle[], field: LightField, _boxes: readonly ProbeBox[]): void {
    this.spaceBakedAt = null;
    this.lightField = field;
    this.loadBake(bake, packs);
    this.mode = { kind: "baked", bake: this.bake! };
  }

  /** The station's bake goes with its atlas; a main frame lit from the space bake (no exterior frame) keeps it. */
  releaseBaked(): void {
    if (this.spaceBakedAt) return;
    this.bake?.dispose();
    this.bake = null;
    this.bakeSize = null;
    this.lightField = null;
    if (this.mode.kind === "baked") this.mode = { kind: "open" };
  }

  private loadBake(bake: Bake, packs: readonly PackHandle[]): void {
    if (this.bake?.bake !== bake) {
      this.bake?.dispose();
      this.bake = new GlBake(this.gl, bake, this.world, packs);
      this.bakeSize = this.bake.lightSize;
    } else this.bake.load(this.world, packs);
  }

  /** The exterior's real transport and docking probes, in its authored station frame. */
  placeSpaceBaked(bake: Bake, packs: readonly PackHandle[], at: Placement): void {
    // Single-coordinate art/studio scenes bind the transport directly; game windows retain it independently.
    if (!this.exteriorLoaded) {
      this.loadBake(bake, packs);
      this.spaceBakedAt = at;
      this.mode = { kind: "open" };
      this.updateSpaceBaked();
      return;
    }
    if (this.exteriorBake?.bake !== bake) {
      this.exteriorBake?.dispose();
      this.exteriorBake = new GlBake(this.gl, bake, this.world, packs);
    } else this.exteriorBake.load(this.world, packs);
    this.exteriorAt = at;
    this.bake?.bind();
  }

  private updateSpaceBaked(): void {
    if (!this.spaceBakedAt) return;
    spaceBakeMatrix(this.spaceBakedMatrix, this.spaceBakedAt, this.space.originAt);
    mat4.invert(this.spaceBakedWorld, this.spaceBakedMatrix);
  }

  placeStandingBaked(bake: StandingBake): void {
    if (this.standingBakeLoaded === bake) return;
    const gl = this.gl, frames = new StandingBakeFrames(bake);
    frames.rebase(this.space.originAt);
    gl.activeTexture(gl.TEXTURE0 + UNIT.standingBake);
    gl.bindTexture(gl.TEXTURE_2D, this.standingBakeAtlas);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16UI, bake.json.width, bake.json.height, 0, gl.RED_INTEGER, gl.UNSIGNED_SHORT, bake.depth);
    this.standingBakeFrames = frames;
    this.standingBakeLoaded = bake;
  }

  render(camera: Camera, lighting: Lighting, width: number, height: number, renderScale = 1): void {
    const gl = this.gl;
    if (!this.drawingExterior && this.exteriorLoaded) {
      this.markLayer("main");
      if (this.environmentExterior) this.environmentAt = -Infinity;
      this.environmentExterior = false;
    }
    this.timer.begin();
    // Programs the driver has finished building since the last frame (`wantSurfaces`) are taken without waiting for any other.
    if (this.building.length) this.takeBuilt();
    if (this.toStart.length) this.startQueued(1);
    const scale = this.finishScale ?? renderScale;
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    this.world.details.update(camera, h);
    // The split needs a second camera pass only when its spatial sample count differs.
    const a = this.finish, split = this.rawExterior ? null : this.finishSplit, b = split?.b ?? null;
    const samples = this.samplesOf(a.aa);
    const own = b !== null && this.samplesOf(b.aa) !== samples;
    const target = this.targetAt(this.rawExterior ? 2 : 0, w, h, samples);
    this.world.flushJoints();
    const { view, projection, viewProj, inverse } = this.matrices;
    mat4.lookAt(view, camera.eye, camera.target, camera.up);
    if (camera.orthographic) {
      const half = camera.orthographic.height / 2;
      mat4.orthographic(projection, -half * width / height, half * width / height, -half, half, camera.near, camera.orthographic.far);
    } else mat4.perspective(projection, camera.fovY, width / height, camera.near);
    mat4.multiply(viewProj, projection, view);
    mat4.invert(inverse, viewProj);
    const now = this.clock();
    const standing = this.stepStanding(lighting);
    this.writeFrame(camera, lighting, now);
    this.updateOpenAmbient(lighting, now);
    this.stampLight(lighting);
    this.drawEnvironment(lighting, now);
    // Open ground (the open mode with no ship to fit the shadows to, and no portrait's lamps) is shaded by one map of
    // every static caster, and its figures are grounded as a room's are.
    const ground = this.mode.kind === "open" && lighting.shadowRadius === undefined && !lighting.everyLamp
      && this.world.staticBounds(this.groundLow, this.groundHigh);
    this.contact.update(this.world, camera.eye, this.contactGrounding && (this.mode.kind !== "open" || ground), !!lighting.figureDimming, viewProj, w, h);
    if (standing) this.drawStanding();
    const sunVersion = this.staticSunShadows && (this.mode.kind !== "open" || ground) ? this.world.staticVersion : null;
    this.staticSun.resize(STATIC_SUN_SIZES[this.shadowValues.shadowDetail] * (ground ? GROUND_SUN_SCALE : 1));
    if (this.staticSun.update(lighting, sunVersion, this.mode.kind === "interior", ground ? this.groundSpan : undefined)) {
      this.staticSun.target();
      this.drawStaticCasters(this.staticSun.fit.matrix);
    }
    this.staticSun.bind();
    // Open space's portrait takes every lamp (`everyLamp`: the creation menu's key, fill and pad); the helm the few in view
    // that give the eye most (lamps.ts GL_OPEN_LAMPS: the station's floods on its hull and slip).
    const planes = frustum(viewProj, this.viewPlanes);
    // Lamps shadow with static geometry alone: no mover casts into their maps.
    const lamps = this.drawingExterior ? this.exteriorLamps! : this.lamps;
    lamps.draw(this.world, this.mode.kind === "baked" || this.spaceBakedAt ? this.bake!.bake : null,
      this.mode.kind === "interior" || lighting.everyLamp === true, this.mode.kind === "open" ? planes : null,
      camera.eye, lighting.shadowCenter, now,
      this.staticCasters,
      this.spaceBakedAt ? this.spaceBakedWorld : undefined);

    // What the camera sees, opaque first (by pack, one vertex array a run), then the glass over the sky.
    const opaque = this.opaqueDraws, glass = this.glassDraws;
    opaque.length = 0; glass.length = 0;
    const { instances, instanceMeshes } = this.world;
    for (let i = 0; i < instances.length; i++) {
      const instance = instances[i];
      if (!instance || !isDrawn(instance)) continue;
      const sphere = this.world.sphereOf(instance, this.sphere);
      if (!inside(planes, sphere)) continue;
      const mesh = instanceMeshes[i]!;
      queueDraw(mesh.family === FAMILY.glass ? glass : opaque, mesh.family === FAMILY.glass ? this.glassPool : this.opaquePool, instance, mesh);
    }
    this.buildSurfaces(opaque, glass);
    // By program (a recipe kind's for a layout), then by pack (one vertex array a layout's run).
    opaque.sort(byProgram);
    this.writeDraws(opaque, glass, true);
    this.writeSprites(camera, lighting);
    const skyLight = this.skyEyes[this.drawingExterior ? 1 : 0].see(lighting, camera, width / height, now);
    const cut = split ? Math.round(Math.min(Math.max(split.at, 0), 1) * width) : width;
    const cutAt = cut * w / width;
    this.drawCamera(target, lighting, camera.near, now, width, height, skyLight, opaque, glass, 0,
      own ? Math.min(w, Math.ceil(cutAt) + SPLIT_REACH) : w);
    if (this.rawExterior) {
      this.timer.end();
      return;
    }
    // The bloom (built from the resolved frame and its measure of the light past white) at the look's share, then the
    // present pass, each side from its own camera pass's target.
    const share = this.bloomEnabled ? lighting.bloom : 0;
    gl.bindVertexArray(this.skyVao);
    let bloomed = share > 0 && target.bloom !== null;
    if (bloomed) this.drawBloom(target.bloom!);
    this.present(a, bloomed ? share : 0, width, height, 0, cut, lighting.grade);
    if (b) {
      let side = target;
      if (own) {
        side = this.targetAt(1, w, h, this.samplesOf(b.aa));
        this.drawCamera(side, lighting, camera.near, now, width, height, skyLight, opaque, glass,
          Math.max(0, Math.floor(cutAt) - SPLIT_REACH), w);
        gl.bindVertexArray(this.skyVao);
        bloomed = false;
      } else {
        // FXAA on the left took the resolved frame's unit for its input.
        gl.activeTexture(gl.TEXTURE0 + UNIT.resolved);
        gl.bindTexture(gl.TEXTURE_2D, target.color);
      }
      const glow = share > 0 && side.bloom !== null;
      if (glow && !bloomed) this.drawBloom(side.bloom!);
      this.present(b, glow ? share : 0, width, height, cut, width, lighting.grade);
    }
    // What the lab no longer draws with is freed.
    if (!own && this.targets[1]) {
      this.disposeTarget(this.targets[1]);
      this.targets[1] = null;
    }
    if (this.fxaaFrame && a.aa !== "fxaa" && b?.aa !== "fxaa") {
      gl.deleteFramebuffer(this.fxaaFrame.framebuffer);
      gl.deleteTexture(this.fxaaFrame.texture);
      this.fxaaFrame = null;
    }
    this.timer.end();
    if (!this.drawingExterior) this.windowFrame = false;
    this.onFrame?.();
  }

  /**
   * The camera's view into `target` (between target columns `x0` and `x1`, scissored where that is not all of it):
   * the frame's opaque draws (depth first), the sky, the glass and the sprites, resolved; leaves the resolved colour,
   * bloom measure and depth bound for the bloom and present passes.
   */
  private drawCamera(target: Target, lighting: Lighting, near: number, now: number, width: number, height: number, skyLight: SkyLight,
    opaque: readonly Draw[], glass: readonly Draw[], x0: number, x1: number): void {
    const gl = this.gl, { width: w, height: h } = target, scissor = x0 > 0 || x1 < w;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.msaa);
    gl.viewport(0, 0, w, h);
    if (scissor) {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(x0, 0, x1 - x0, h);
    }
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.depthFunc(gl.GREATER);
    gl.clearDepth(0);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    // Glass and sprites cover the bloom measure beneath them with the same blend as their colour.
    gl.clearBufferfv(gl.COLOR, 1, this.noEdge);
    // Depth first so each opaque pixel shades only its nearest surface; fading surfaces stipple in their colour pass.
    this.current = null;
    this.currentVao = null;
    gl.colorMask(false, false, false, false);
    for (let i = 0; i < opaque.length; i++) {
      const draw = opaque[i]!, depth = draw[2] & 1 ? undefined : this.depths[(draw[2] >> 1) % 16];
      if (depth) this.drawMesh(draw[1], draw[0].index, depth, null);
    }
    gl.colorMask(true, true, true, true);
    gl.depthFunc(gl.GEQUAL);
    for (let i = 0; i < opaque.length; i++) {
      const draw = opaque[i]!, surface = this.surfaces[draw[2]]!;
      this.drawMesh(draw[1], draw[0].index, surface.program, surface);
    }

    if (!this.drawingExterior && this.windowFrame && this.targets[2]) {
      const window = this.windowProgram!, exterior = this.targets[2]!;
      gl.useProgram(window.program);
      gl.bindVertexArray(this.skyVao);
      gl.uniform1i(window.uniforms.u_exterior!, UNIT.resolved);
      gl.uniform1i(window.uniforms.u_exteriorEdge!, UNIT.bloom);
      gl.uniform1f(window.uniforms.u_skyDepth!, 0);
      gl.activeTexture(gl.TEXTURE0 + UNIT.resolved);
      gl.bindTexture(gl.TEXTURE_2D, exterior.color);
      gl.activeTexture(gl.TEXTURE0 + UNIT.bloom);
      gl.bindTexture(gl.TEXTURE_2D, exterior.edge);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else this.drawSky(lighting, near, w / width, h / height, now, skyLight);

    gl.enable(gl.BLEND);
    gl.depthMask(false);
    this.current = null;
    this.currentVao = null;
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
    for (let i = 0; i < glass.length; i++) {
      const draw = glass[i]!, surface = this.surfaces[draw[2]]!;
      this.drawMesh(draw[1], draw[0].index, surface.program, surface);
    }

    this.drawSprites(target);
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // Resolve at internal size, then sample once at display size; tone mapping is applied only once.
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.msaa);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.resolve);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.readBuffer(gl.COLOR_ATTACHMENT1);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.edges);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.disable(gl.DEPTH_TEST);
    gl.activeTexture(gl.TEXTURE0 + UNIT.resolved);
    gl.bindTexture(gl.TEXTURE_2D, target.color);
    gl.activeTexture(gl.TEXTURE0 + UNIT.edge);
    gl.bindTexture(gl.TEXTURE_2D, target.edge);
    gl.activeTexture(gl.TEXTURE0 + UNIT.depth);
    gl.bindTexture(gl.TEXTURE_2D, target.depth);
    if (scissor) gl.disable(gl.SCISSOR_TEST);
  }

  /**
   * The present pass (shaders.ts PRESENT_FRAGMENT) for `finish` between display columns `x0` and `x1` (scissored where
   * that is not the whole width), with the bloom at `share` (0 none) and the look's `grade`: to the canvas, or for FXAA
   * undithered into its display-size input (a little past those columns, for what it reads about them) and from that
   * through FXAA_FRAGMENT.
   */
  private present(finish: Finish, share: number, width: number, height: number, x0: number, x1: number, grade: Lighting["grade"]): void {
    if (x1 <= x0) return;
    const gl = this.gl, u = this.uniforms.present, fxaa = finish.aa === "fxaa", scissor = x0 > 0 || x1 < width;
    gl.useProgram(this.programs.present);
    gl.uniform2f(u.u_displaySize!, width, height);
    gl.uniform1f(u.u_bloomShare!, share);
    gl.uniform1f(u.u_dither!, fxaa ? 0 : 1);
    gl.uniform3f(u.u_grade!, grade?.contrast ?? 0, grade?.saturation ?? 1, grade ? 1 : 0);
    if (grade) {
      gl.uniform3fv(u.u_gradeShadows!, grade.shadows);
      gl.uniform3fv(u.u_gradeHighlights!, grade.highlights);
    }
    gl.viewport(0, 0, width, height);
    if (scissor) gl.enable(gl.SCISSOR_TEST);
    if (fxaa) {
      const frame = this.fxaaFrameAt(width, height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame.framebuffer);
      if (scissor) {
        const from = Math.max(0, x0 - FXAA_REACH);
        gl.scissor(from, 0, Math.min(width, x1 + FXAA_REACH) - from, height);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.activeTexture(gl.TEXTURE0 + UNIT.resolved);
      gl.bindTexture(gl.TEXTURE_2D, frame.texture);
      const filter = this.fxaa!;
      gl.useProgram(filter.program);
      gl.uniform2f(filter.uniforms.u_displaySize!, width, height);
      gl.uniform1f(filter.uniforms.u_dither!, 1);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (scissor) gl.scissor(x0, 0, x1 - x0, height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (scissor) gl.disable(gl.SCISSOR_TEST);
  }

  /** FXAA's display-size input (RGB10_A2, as the resolve, so the dither after it still has the sub-code colour). */
  private fxaaFrameAt(width: number, height: number): NonNullable<typeof this.fxaaFrame> {
    const gl = this.gl, held = this.fxaaFrame;
    if (held && held.width === width && held.height === height) return held;
    if (held) {
      gl.deleteFramebuffer(held.framebuffer);
      gl.deleteTexture(held.texture);
    }
    // Made on the resolved frame's unit, which the present pass about to draw into it still reads: that stays bound.
    gl.activeTexture(gl.TEXTURE0 + UNIT.resolved);
    const resolved = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    const texture = createTexture(gl, UNIT.resolved, gl.TEXTURE_2D, "linear");
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGB10_A2, width, height);
    gl.bindTexture(gl.TEXTURE_2D, resolved);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return (this.fxaaFrame = { width, height, texture, framebuffer });
  }

  /**
   * The bloom chain (shaders.ts BLOOM_*_FRAGMENT), as post.ts builds WebGPU's: its first level from the resolved frame,
   * each next one down from the last, then back up, each level's tent added over the one above. Leaves the first level
   * bound for the present pass.
   */
  private drawBloom({ levels, framebuffers, sizes }: NonNullable<Target["bloom"]>): void {
    const gl = this.gl;
    gl.useProgram(this.programs.bloomExtract);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffers[0]!);
    gl.viewport(0, 0, sizes[0]![0], sizes[0]![1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0 + UNIT.bloom);
    gl.useProgram(this.programs.bloomDown);
    for (let i = 1; i < BLOOM_LEVELS; i++) {
      gl.bindTexture(gl.TEXTURE_2D, levels[i - 1]!);
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffers[i]!);
      gl.viewport(0, 0, sizes[i]![0], sizes[i]![1]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.useProgram(this.programs.bloomUp);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = BLOOM_LEVELS - 2; i >= 0; i--) {
      gl.uniform1f(this.uniforms.bloomUp.u_gain!, i === 0 ? 0.5 : 1);
      gl.bindTexture(gl.TEXTURE_2D, levels[i + 1]!);
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffers[i]!);
      gl.viewport(0, 0, sizes[i]![0], sizes[i]![1]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.BLEND);
    gl.bindTexture(gl.TEXTURE_2D, levels[0]!);
  }

  /**
   * Complete standing caster union this frame, fitted to nearby moving receivers. A changed fit/geometry is
   * immediately fully shadowed; an empty selection immediately disables the map.
   */
  private stepStanding(lighting: Lighting): boolean {
    const s = this.standing, box = lighting.standing;
    const wasEnabled = s.enabled;
    s.enabled = !!box;
    if (!box) return false;
    // The standing casters shown, counted afresh only when what is drawn changed since this camera layer last counted.
    const counted = this.standingShown[this.layerMarked === "exterior" ? 1 : 0]!;
    if (counted.layout !== this.world.layout || counted.membership !== this.space.membership || counted.layer !== this.layerMarked) {
      let n = 0;
      for (const instance of this.world.instances) if (instance?.standing && instance.castsShadow && isDrawn(instance)) n++;
      counted.count = n; counted.layout = this.world.layout; counted.membership = this.space.membership; counted.layer = this.layerMarked;
    }
    const shown = counted.count;
    // The fit follows the sun and the boxes alone: with those as they were, it is the last one, and nothing is built to find that out.
    const key = this.standingNow, toSun = lighting.sunDirection, length = Math.sqrt(toSun[0] * toSun[0] + toSun[1] * toSun[1] + toSun[2] * toSun[2]);
    key[0] = length > 0 ? toSun[0] / length : 0; key[1] = length > 0 ? toSun[1] / length : 0; key[2] = length > 0 ? toSun[2] / length : 0;
    for (let k = 0; k < 3; k++) { key[3 + k] = box.min[k]!; key[6 + k] = box.max[k]!; key[9 + k] = box.receiverMin[k]!; key[12 + k] = box.receiverMax[k]!; }
    let kept = wasEnabled;
    for (let k = 0; kept && k < key.length; k++) kept = key[k] === this.standingKey[k];
    let fit = s.fit;
    if (!kept) {
      const sun = this.standingSun;
      sun[0] = key[0]!; sun[1] = key[1]!; sun[2] = key[2]!;
      fit = standingFit(sun, box, STANDING_SIZE, this.standingFit);
      this.standingKey.set(key);
    }
    const dirty = !wasEnabled || box.version !== s.version || shown !== s.shown || (!kept && !sameSunFit(fit, s.fit));
    if (dirty) {
      if (fit !== s.fit) {
        s.fit.matrix.set(fit.matrix);
        s.fit.texel = fit.texel;
        s.fit.depthRange = fit.depthRange;
      }
      s.shown = shown;
      s.version = box.version;
    }
    return dirty;
  }

  /**
   * Draws the standing map: every shown standing caster in its fit's view, both faces, depth alone (the depth pass's
   * programs, under the sun's matrix in the Frame block's viewProj for the pass).
   */
  private drawStanding(): void {
    const gl = this.gl, { fit, framebuffer } = this.standing;
    const planes = frustum(fit.matrix, this.shadowPlanes), casters = this.shadowDraws;
    casters.length = 0;
    const { instances, instanceMeshes } = this.world;
    for (let i = 0; i < instances.length; i++) {
      const instance = instances[i];
      if (!instance?.standing || !instance.castsShadow || !isDrawn(instance) || instance.mesh.source.occludes === false) continue;
      if (!inside(planes, this.world.sphereOf(instance, this.sphere))) continue;
      const mesh = instanceMeshes[i]!;
      queueDraw(casters, this.shadowPool, instance, mesh);
    }
    this.buildSurfaces(NO_DRAWS, NO_DRAWS, casters);
    this.writeDraws(casters, NO_DRAWS, false);
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.frameBuffer);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, fit.matrix);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, STANDING_SIZE, STANDING_SIZE);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
    gl.clearDepth(1);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    this.current = null;
    this.currentVao = null;
    for (let i = 0; i < casters.length; i++) this.drawMesh(casters[i]![1], casters[i]![0].index, this.depths[(casters[i]![2] >> 1) % 16]!, null);
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.frameBuffer);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, this.matrices.viewProj);
  }

  /**
   * Sun/lamp depth from what never moves, through `matrix`: the static sun map (static-sun.ts) and a lamp's static faces,
   * drawn whole (a camera's cover fade never opens it). No mover casts into either.
   */
  private drawStaticCasters(matrix: Float32Array): void {
    const gl = this.gl, planes = frustum(matrix, this.shadowPlanes), draws = this.shadowDraws;
    draws.length = 0;
    const { instances, instanceMeshes } = this.world;
    for (let i = 0; i < instances.length; i++) {
      const instance = instances[i];
      if (!instance || !instance.castsShadow || instance.mesh.source.occludes === false) continue;
      if (instance.dynamic || !isDrawn(instance)) continue;
      if (!inside(planes, this.world.sphereOf(instance, this.sphere))) continue;
      const mesh = instanceMeshes[i]!;
      if (mesh.family === FAMILY.glass) continue;
      queueDraw(draws, this.shadowPool, instance, mesh);
    }
    this.buildSurfaces(NO_DRAWS, NO_DRAWS, draws);
    this.writeDraws(draws, NO_DRAWS, false);
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.frameBuffer);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, matrix);
    gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true); gl.depthFunc(gl.LESS);
    gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT);
    this.current = null; this.currentVao = null;
    for (let i = 0; i < draws.length; i++) this.drawMesh(draws[i]![1], draws[i]![0].index, this.depths[(draws[i]![2] >> 1) % 16]!, null);
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.frameBuffer);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, this.matrices.viewProj);
  }

  /**
   * The shared temporal-AA request uses spatial multisampling here, never simulated temporal history. Ordinary GL play
   * explicitly selects FXAA (`setFinish`); the lab's shared `taa` value resolves with the most supported samples ≤ 4.
   */
  private samplesOf(aa: Antialias): number {
    if (aa !== "taa") return 0;
    if (this.samples === null) {
      const gl = this.gl;
      const colorSamples = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGB10_A2, gl.SAMPLES) as Int32Array;
      const limbSamples = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA8, gl.SAMPLES) as Int32Array;
      const depthSamples = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.DEPTH_COMPONENT32F, gl.SAMPLES) as Int32Array;
      // Each list runs from the most samples down: the most of four or fewer that all three take.
      this.samples = colorSamples.find(count => count <= 4 && limbSamples.includes(count) && depthSamples.includes(count)) ?? 0;
    }
    return this.samples;
  }

  /** The camera pass's target in `slot` (0 the frame's or the split's left, 1 the split's right), rebuilt for a new size or sample count. */
  private targetAt(slot: 0 | 1 | 2, width: number, height: number, samples: number): Target {
    const held = this.targets[slot];
    if (held && held.width === width && held.height === height && held.samples === samples) return held;
    if (held) this.disposeTarget(held);
    return (this.targets[slot] = this.buildTarget(width, height, samples));
  }

  private disposeTarget(target: Target): void {
    const gl = this.gl;
    gl.deleteFramebuffer(target.msaa);
    gl.deleteFramebuffer(target.resolve);
    gl.deleteFramebuffer(target.edges);
    for (const texture of [target.color, target.edge, target.depth]) gl.deleteTexture(texture);
    for (const buffer of target.buffers) gl.deleteRenderbuffer(buffer);
    for (const texture of target.bloom?.levels ?? []) gl.deleteTexture(texture);
    for (const framebuffer of target.bloom?.framebuffers ?? []) gl.deleteFramebuffer(framebuffer);
  }

  /**
   * The target at `width` × `height` with `samples` (colour, the opaque surfaces' limb, depth), and the plain ones it
   * resolves into.
   */
  private buildTarget(width: number, height: number, samples: number): Target {
    const gl = this.gl;
    // RGB10_A2 is core WebGL2, the same four bytes/pixel as RGBA8, but keeps sub-code-value colour for dithering.
    // Alpha is not sampled: source alpha still blends at fragment precision. No optional HDR extension is needed.
    const buffers: WebGLRenderbuffer[] = [];
    const framebuffer = (attachments: [GLenum, GLenum][]) => {
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      for (const [attachment, format] of attachments) {
        const buffer = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, width, height);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, buffer);
        buffers.push(buffer);
      }
      return fb;
    };
    // The bloom's measure in its light's colour and the limb's luminance (shaders.ts o_edge): the colour's bytes. The
    // measure's hue keeps the sun's bloom warm where the display bleaches its disc white (sky-sun); the limb alone (R8, a
    // quarter) cost a third of a full-colour limb on this tile GPU.
    const msaa = framebuffer([[gl.COLOR_ATTACHMENT0, gl.RGB10_A2], [gl.COLOR_ATTACHMENT1, gl.RGBA8], [gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT32F]]);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    const resolve = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, resolve);
    const color = createTexture(gl, UNIT.resolved, gl.TEXTURE_2D, "linear");
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGB10_A2, width, height);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
    const depth = createTexture(gl, UNIT.depth, gl.TEXTURE_2D, "nearest");
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT32F, width, height);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
    const edges = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, edges);
    const edge = createTexture(gl, UNIT.edge, gl.TEXTURE_2D, "linear");
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, edge, 0);
    // The bloom chain, f16 as WebGPU's (post.ts): its first level a quarter of the target a side, each next half the last.
    let bloom: Target["bloom"] = null;
    if (this.bloomable) {
      bloom = { levels: [], framebuffers: [], sizes: [] };
      for (let i = 0; i < BLOOM_LEVELS; i++) {
        const size: [number, number] = [Math.max(1, Math.ceil(width / 4) >> i), Math.max(1, Math.ceil(height / 4) >> i)];
        const level = createTexture(gl, UNIT.bloom, gl.TEXTURE_2D, "linear");
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, size[0], size[1]);
        const fb = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, level, 0);
        bloom.levels.push(level);
        bloom.framebuffers.push(fb);
        bloom.sizes.push(size);
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { width, height, samples, msaa, resolve, edges, color, edge, depth, buffers, bloom };
  }

  /** The Frame block: the current camera, authored light, exposure and space bake transform. */
  private writeFrame(camera: Camera, lighting: Lighting, now: number): void {
    const d = this.frameData, gl = this.gl, eye = camera.eye, target = camera.target, key = lighting.sunColor, toSun = lighting.sunDirection;
    const sunLength = Math.sqrt(toSun[0] * toSun[0] + toSun[1] * toSun[1] + toSun[2] * toSun[2]);
    d.set(this.matrices.viewProj, 0);
    d.set(this.matrices.inverse, 16);
    d[32] = eye[0]; d[33] = eye[1]; d[34] = eye[2]; d[35] = now / 1000;
    if (sunLength > 0) { d[36] = toSun[0] / sunLength; d[37] = toSun[1] / sunLength; d[38] = toSun[2] / sunLength; } else { d[36] = 0; d[37] = 0; d[38] = 0; }
    d[39] = lighting.sky.sunAngularRadius;
    d[40] = key[0]; d[41] = key[1]; d[42] = key[2]; d[43] = lighting.exposure;
    d[44] = 0; d[45] = 0; d[46] = 0;
    d[47] = this.mode.kind === "baked" ? MOVING_KEY : 1;
    // Only the station's rooms hold air: what is drawn through a window, in a cabin or in a menu takes none.
    const air = this.mode.kind === "baked" ? this.lightField?.air?.boxes ?? NO_AIR : NO_AIR;
    d[48] = air.length; d[49] = 0; d[50] = 0; d[51] = 0;
    d.set(lighting.accent, 52);
    d[55] = 0;
    d.fill(0, 56, 60);
    // The figures' staging lamps stand in the camera's axes (shared/figure-light.ts): its right, its up, and back toward the eye.
    let bx = eye[0] - target[0], by = eye[1] - target[1], bz = eye[2] - target[2];
    const backLength = Math.sqrt(bx * bx + by * by + bz * bz);
    if (backLength > 0) { bx /= backLength; by /= backLength; bz /= backLength; } else { bx = 0; by = 0; bz = 0; }
    const above = camera.up ?? Y_AXIS;
    let rx = above[1]! * bz - above[2]! * by, ry = above[2]! * bx - above[0]! * bz, rz = above[0]! * by - above[1]! * bx;
    const rightLength = Math.sqrt(rx * rx + ry * ry + rz * rz);
    if (rightLength > 0) { rx /= rightLength; ry /= rightLength; rz /= rightLength; } else { rx = 0; ry = 0; rz = 0; }
    const ux = by * rz - bz * ry, uy = bz * rx - bx * rz, uz = bx * ry - by * rx;
    const keyAt = FIGURE_LIGHT.key.toward, rimAt = FIGURE_LIGHT.rim.toward;
    d[60] = rx * keyAt[0] + ux * keyAt[1] + bx * keyAt[2];
    d[61] = ry * keyAt[0] + uy * keyAt[1] + by * keyAt[2];
    d[62] = rz * keyAt[0] + uz * keyAt[1] + bz * keyAt[2];
    d[63] = lighting.figureLight ? 1 : 0;
    d[64] = rx * rimAt[0] + ux * rimAt[1] + bx * rimAt[2];
    d[65] = ry * rimAt[0] + uy * rimAt[1] + by * rimAt[2];
    d[66] = rz * rimAt[0] + uz * rimAt[1] + bz * rimAt[2];
    d[67] = 0;
    d.fill(0, 112, FRAME_FLOATS);
    for (let i = 0; i < air.length; i++) {
      const { min, max, albedo, density } = air[i]!, at = 112 + i * 12;
      d[at] = min[0]; d[at + 1] = min[1]; d[at + 2] = min[2]; d[at + 3] = density;
      d[at + 4] = max[0]; d[at + 5] = max[1]; d[at + 6] = max[2]; d[at + 7] = 0;
      d[at + 8] = albedo[0]; d[at + 9] = albedo[1]; d[at + 10] = albedo[2]; d[at + 11] = 0;
    }
    d.set(BAKED_SUN, 68);
    if (this.mode.kind === "interior") { d[72] = INTERIOR_LIGHT[0]; d[73] = INTERIOR_LIGHT[1]; d[74] = INTERIOR_LIGHT[2]; d[75] = 1; }
    else { d[72] = 0; d[73] = 0; d[74] = 0; d[75] = this.mode.kind === "open" ? -1 : 0; }
    d.set(this.standing.fit.matrix, 76);
    d[92] = this.standing.enabled ? 1 : 0;
    d[93] = this.standing.fit.texel;
    d[94] = 0;
    d.set(this.spaceBakedAt ? this.spaceBakedMatrix : this.identity, 96);
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.frameBuffer);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, d);
  }

  /**
   * Starts building the surface programs for the meshes a pack brings (`bases`, world.ts `surfaceBase`): each fading and
   * not, and the depth pass's for its layout, so no mesh turned into view later waits on a compile. A driver that
   * builds programs in the background (KHR_parallel_shader_compile) takes them all at once while the pack's
   * scene loads; `finished` waits for them and `render` takes each as it is done. Without one asking is what builds them,
   * so they are built here, with the pack.
   */
  private wantSurfaces(bases: readonly number[]): void {
    for (const base of bases) this.toStart.push(base * 2, base * 2 + 1, -1 - (base & 15));
    if (!compilesInParallel(this.gl)) {
      this.startQueued(Infinity);
      while (this.building.length) this.finishProgramAt(0);
    }
  }

  /**
   * Starts up to `count` of the programs `wantSurfaces` queued (a key; a depth layout as −1 − layout): starting one is a
   * driver call or two a shader with its source, so a frame starts one, and `finished` starts the rest.
   */
  private startQueued(count: number): void {
    for (let n = 0; n < count && this.toStart.length; n++) {
      const entry = this.toStart.shift()!;
      if (entry >= 0) this.startProgram(entry, -1);
      else this.startProgram(-1, -1 - entry);
    }
  }

  /** Starts building surface program `surface` (a key), or when that is −1 the depth program of layout `depth`, unless it is begun already. */
  private startProgram(surface: number, depth: number): void {
    if (surface >= 0 ? this.surfaceStarted[surface] : this.depthStarted[depth]) return;
    if (surface >= 0) this.surfaceStarted[surface] = 1;
    else this.depthStarted[depth] = 1;
    const source = surface >= 0 ? surfaceProgram(Math.floor(surface / 32) - 1, (surface >> 1) % 16, (surface & 1) === 1) : depthProgram(depth);
    this.building.push({ build: startPrograms(this.gl, [source])[0]!, surface, depth });
  }

  /** Takes the program being built at `building[i]`, waiting for it where it is not done, and sets it up for drawing. */
  private finishProgramAt(i: number): void {
    const entry = this.building[i]!, last = this.building.pop()!;
    if (last !== entry) this.building[i] = last;
    const program = finishProgram(this.gl, entry.build);
    if (entry.surface >= 0) this.surfaces[entry.surface] = { program, uniforms: this.setUp(program), size: null };
    else {
      this.setUp(program);
      this.depths[entry.depth] = program;
    }
    // Setting a program up bound it.
    this.current = null;
  }

  /** Takes every program the driver has finished building, waiting for none. */
  private takeBuilt(): void {
    for (let i = this.building.length - 1; i >= 0; i--) if (programDone(this.gl, this.building[i]!.build)) this.finishProgramAt(i);
  }

  /** Resolves once every program started so far is built. */
  private async programsBuilt(): Promise<void> {
    this.startQueued(Infinity);
    while (this.building.length && !this.gl.isContextLost()) {
      this.takeBuilt();
      if (!this.building.length) break;
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, 4);
      await promise;
    }
  }

  /**
   * Takes, together, the programs the frame's meshes draw with that are not built yet (begun when their pack loaded;
   * only a mesh the packs did not announce starts one here): the surface programs of `opaque` and `glass`, and the depth
   * pass's (one a layout) for the opaque ones that never discard and for shadow-map `casters`.
   */
  private buildSurfaces(opaque: readonly Draw[], glass: readonly Draw[], casters: readonly Draw[] = NO_DRAWS): void {
    let missing = false;
    for (let i = 0; i < opaque.length; i++) {
      const key = opaque[i]![2], layout = (key >> 1) % 16;
      if (!this.surfaces[key]) { this.startProgram(key, -1); this.neededSurface[key] = 1; missing = true; }
      if ((key & 1) === 0 && !this.depths[layout]) { this.startProgram(-1, layout); this.neededDepth[layout] = 1; missing = true; }
    }
    for (let i = 0; i < glass.length; i++) {
      const key = glass[i]![2];
      if (!this.surfaces[key]) { this.startProgram(key, -1); this.neededSurface[key] = 1; missing = true; }
    }
    for (let i = 0; i < casters.length; i++) {
      const layout = (casters[i]![2] >> 1) % 16;
      if (!this.depths[layout]) { this.startProgram(-1, layout); this.neededDepth[layout] = 1; missing = true; }
    }
    if (!missing) return;
    for (let i = this.building.length - 1; i >= 0; i--) {
      const { surface, depth } = this.building[i]!;
      if (surface >= 0 ? this.neededSurface[surface] : this.neededDepth[depth]) this.finishProgramAt(i);
    }
    this.neededSurface.fill(0);
    this.neededDepth.fill(0);
  }

  /**
   * Names the light the draw blocks' lit part is written under (`light.stamp`), for the camera context drawing: it
   * changes when anything that part reads does (the mode, the bake and its probes, the light field, the frame's key
   * and exposure, the open ambient, the space bake's matrix), and a block written under the same stamp stays as it is.
   */
  private stampLight(lighting: Lighting): void {
    const seen = this.lightSeen[this.drawingExterior ? 1 : 0]!, key = this.lightNow, mode = this.mode.kind, color = lighting.sunColor;
    const scale = 1 / Math.max(lighting.exposure, 1e-4), sunUp = this.frameData[37]! > 0.05;
    key[0] = mode === "open" ? 0 : mode === "interior" ? 1 : 2;
    key[1] = this.spaceBakedAt ? 1 : 0;
    key[2] = lighting.exposure; key[3] = color[0]; key[4] = color[1]; key[5] = color[2];
    key[6] = sunUp ? 1 : 0;
    key[7] = this.ambientFaces ? 1 : 0;
    key[8] = this.bake?.revision ?? 0;
    key[9] = this.openAmbientRevision;
    for (let k = 0; k < 16; k++) key[10 + k] = this.spaceBakedAt ? this.spaceBakedMatrix[k]! : 0;
    let same = seen.bake === this.bake && seen.field === this.lightField;
    for (let k = 0; same && k < LIGHT_KEY; k++) same = seen.key[k] === key[k];
    if (!same) {
      seen.key.set(key);
      seen.bake = this.bake;
      seen.field = this.lightField;
      seen.stamp = ++this.stamps;
    }
    // In a baked room, what stands past the probes (a ship outside the windows) is lit as open space lights it, as
    // WebGPU's light field has it (light-field.ts spaceAt): open space's cube and sun at its exposure over the room's,
    // the sun as a share of the frame's key on what moves.
    const light = this.light, away = mode === "baked" ? (SPACE.exposure ?? 1) * scale : 1;
    light.stamp = seen.stamp;
    light.scale = scale;
    light.away = away;
    light.outsideSun = lumaOf(SPACE.sunColor) * away / Math.max(lumaOf(color) * MOVING_KEY, 1e-4);
    light.frameSun = Math.max(lumaOf(color), 1e-5);
    light.sunUp = sunUp;
  }

  /**
   * Writes (where it changed) and uploads the Draw blocks of the instances `opaque` and `glass` draw. `lit`: a colour
   * pass, whose blocks hold the light their instances are lit under; a depth pass reads none.
   */
  private writeDraws(opaque: readonly Draw[], glass: readonly Draw[], lit: boolean): void {
    for (let i = 0; i < opaque.length; i++) this.writeBlock(opaque[i]![0], opaque[i]![1], 0, lit);
    for (let i = 0; i < glass.length; i++) this.writeBlock(glass[i]![0], glass[i]![1], DRAW_GLASS, lit);
    this.uploadBlocks();
  }

  /**
   * Brings `instance`'s Draw block up to date: what its instance and mesh fix when either is new, its matrix, tints,
   * paint, glow and cover where they differ from what the block holds, and, for a colour pass, its light where its
   * place or the frame's light (`stampLight`) changed since it was written. A block written is marked to upload.
   */
  private writeBlock(instance: Instance, mesh: GlMesh, flags: number, lit: boolean): void {
    const index = instance.index;
    if (index >= this.blockLit.length) this.growBlocks(index + 1);
    const d = this.drawBlocks, o = index * (this.drawStride / 4);
    let changed = false;
    if (this.blockOwners[index] !== instance || this.blockMeshes[index] !== mesh) {
      this.blockOwners[index] = instance;
      this.blockMeshes[index] = mesh;
      d[o + 36] = mesh.color[0]; d[o + 37] = mesh.color[1]; d[o + 38] = mesh.color[2];
      d[o + 39] = mesh.family;
      d[o + 40] = mesh.level; d[o + 41] = mesh.tint; d[o + 42] = instance.skin ? instance.skin.joints : -1;
      d[o + 68] = mesh.recipe; d[o + 69] = mesh.ramp; d[o + 70] = mesh.range[0]; d[o + 71] = mesh.range[1];
      // The paint's seed: the instance's own, or none for a piece of a larger surface, whose paint runs on across the pieces.
      d[o + 72] = mesh.decals; d[o + 73] = instance.seamless ? 0 : instance.index; d[o + 74] = instance.sunBake ?? 0; d[o + 75] = instance.standing ? 1 : 0;
      this.blockLit[index] = 0;
      changed = true;
    }
    if (copyChanged(d, o, instance.world)) { this.blockLit[index] = 0; changed = true; }
    if (copyChanged(d, o + 16, instance.tint)) changed = true;
    if (copyChanged(d, o + 28, instance.paint)) changed = true;
    if (copyChanged(d, o + 32, instance.glow)) changed = true;
    if (putChanged(d, o + 35, instance.cover)) changed = true;
    // A leaf keeps its piece's group and takes no rim (outline.ts): its tier is left out of its code.
    const outline = instance.outline ?? 0;
    if (putChanged(d, o + 99, glOutlineCode(instance.mesh.paint.family === "foliage" ? outline & ~3 : outline) / 255)) changed = true;
    const baked = (this.mode.kind === "baked" || this.spaceBakedAt !== null) && instance.baked;
    if (putChanged(d, o + 43, flags | (baked ? DRAW_BAKED : 0))) changed = true;
    if (lit) {
      const sunBake = instance.sunBake ?? 0;
      if (sunBake !== 0) {
        const record = this.standingBakeFrames?.records[sunBake];
        if (!record) throw new Error(`standing sun field ${sunBake} must be resident before drawing ${instance.mesh.name}`);
        if (copyChanged(d, o + 76, record)) changed = true;
        if (putChanged(d, o + 98, this.standingBakeEnabled ? 1 : 0)) changed = true;
      }
      if (this.blockLit[index] !== this.light.stamp) {
        this.writeLight(instance, d, o);
        this.blockLit[index] = this.light.stamp;
        changed = true;
      }
    }
    if (changed) {
      this.blockDirty[index] = 1;
      if (index < this.dirtyFrom) this.dirtyFrom = index;
      if (index > this.dirtyTo) this.dirtyTo = index;
    }
  }

  /** The light about `instance`, into its block `d` at `o`: its ambient light and the sun's share on it. */
  private writeLight(instance: Instance, d: Float32Array, o: number): void {
    const { scale, away, outsideSun, frameSun, sunUp } = this.light, interior = this.mode.kind === "interior";
    // In a baked room, the probes about its middle where they reach it (else open space's light), and the sun's share
    // on it, whole while the sun stands over the horizon: what shadows it is the static casters' where each fragment
    // stands (static-sun.ts staticSun).
    let ambient: Float32Array | null = null;
    // The sun there: the look's where it stands (field-sun.ts), over the frame's.
    let reach = 1;
    if (this.mode.kind === "baked" || this.spaceBakedAt) {
      const p = this.world.sphereOf(instance, this.sphere);
      if (this.lightField && !this.spaceBakedAt) reach = lumaOf(fieldSun(this.lightField, p[0]!, p[1]!, p[2]!, this.fieldColor)) / frameSun;
      if (this.spaceBakedAt) {
        const m = this.spaceBakedMatrix, q = this.bakePoint;
        for (let k = 0; k < 3; k++) q[k] = m[k]! * p[0]! + m[k + 4]! * p[1]! + m[k + 8]! * p[2]! + m[k + 12]!;
        ambient = this.bake!.ambientAt(q, this.ambientFaces);
      } else ambient = this.bake!.ambientAt(p, this.ambientFaces);
    }
    if (ambient) {
      writeAmbient(ambient, 1, d, o);
      d[o + 47] = this.spaceBakedAt || sunUp ? reach : 0;
    } else {
      writeAmbient(interior ? this.interiorAmbient : this.openAmbient, interior ? scale : away, d, o);
      d[o + 47] = this.mode.kind !== "baked" ? 1 : this.lightField ? reach / MOVING_KEY : outsideSun;
    }
    d[o + 99] = ambient && this.spaceBakedAt ? 1 : 0;
  }

  /** Room for `count` instance slots' blocks (their first frame uploads them whole, as a new buffer). */
  private growBlocks(count: number): void {
    const capacity = Math.max(256, 2 ** Math.ceil(Math.log2(count)));
    const blocks = new Float32Array(capacity * (this.drawStride / 4)), lit = new Uint32Array(capacity), dirty = new Uint8Array(capacity);
    blocks.set(this.drawBlocks);
    lit.set(this.blockLit);
    dirty.set(this.blockDirty);
    this.drawBlocks = blocks;
    this.blockLit = lit;
    this.blockDirty = dirty;
  }

  /** Uploads the blocks written since the last upload: each run of them (runs UPLOAD_GAP slots apart or less join) in one call. */
  private uploadBlocks(): void {
    const gl = this.gl, blocks = this.drawBlocks, bytes = this.drawStride, stride = bytes / 4, dirty = this.blockDirty;
    if (!blocks.length) return;
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.drawBuffer);
    if (this.drawBufferBytes < blocks.byteLength) {
      gl.bufferData(gl.UNIFORM_BUFFER, blocks.byteLength, gl.DYNAMIC_DRAW);
      this.drawBufferBytes = blocks.byteLength;
      gl.bufferSubData(gl.UNIFORM_BUFFER, 0, blocks);
      dirty.fill(0);
    } else {
      let first = -1, last = -1;
      for (let i = this.dirtyFrom; i <= this.dirtyTo; i++) {
        if (!dirty[i]) continue;
        dirty[i] = 0;
        if (first >= 0 && i - last <= UPLOAD_GAP) { last = i; continue; }
        if (first >= 0) gl.bufferSubData(gl.UNIFORM_BUFFER, first * bytes, blocks, first * stride, (last - first + 1) * stride);
        first = last = i;
      }
      if (first >= 0) gl.bufferSubData(gl.UNIFORM_BUFFER, first * bytes, blocks, first * stride, (last - first + 1) * stride);
    }
    this.dirtyFrom = Infinity;
    this.dirtyTo = -1;
  }

  /**
   * The open ambient light (`openAmbient`) from the frame's sky, OPEN_LIGHT_MS apart or at once in another mode:
   * Earthshine (space-sky.ts `earthshine`) about each of AMBIENT_DIRECTIONS, in the open at SPACE_LIGHT.bounce by the
   * look's sky fill over open space's (the helm's is open space's own; open ground names more), as the painted light
   * on WebGPU (gi.ts giSkyIrradiance); past a baked room's probes at open space's look's `skyFill` share.
   */
  private updateOpenAmbient(lighting: Lighting, now: number): void {
    const mode = this.mode.kind;
    if (mode === "interior" || (mode === this.openAmbientMode && now - this.openAmbientAt < OPEN_LIGHT_MS)) return;
    this.openAmbientAt = now;
    this.openAmbientMode = mode;
    const look = mode === "baked" ? SPACE : lighting, share = mode === "baked" ? SPACE.skyFill : SPACE_LIGHT.bounce * lighting.skyFill / SPACE.skyFill;
    skyHarmonics(skyLight(lighting.sky, look.sunColor, look.bodyLight ?? 1, look.exposure ?? 1), this.harmonics);
    // Open ground's own light joins the sky's: none of it on a face turned up, all of it on one turned down.
    const bounce = mode === "baked" ? undefined : lighting.groundBounce;
    AMBIENT_DIRECTIONS.forEach((direction, t) => {
      earthshine(this.harmonics, direction, this.irradiance);
      const below = 0.5 - 0.5 * direction[1];
      for (let k = 0; k < 3; k++) this.openRoots[t * 3 + k] = Math.sqrt(Math.max(this.irradiance[k]! * share + (bounce?.[k] ?? 0) * below, 0));
    });
    fitAmbient(this.openRoots, this.openAmbient, 0);
    this.openAmbientRevision++;
  }

  /** Draws a mesh with `program` (`surface`: the colour pass's, which reads the light atlas size) and the Draw block of instance slot `index`. */
  private drawMesh(mesh: GlMesh, index: number, program: WebGLProgram, surface: Program | null): void {
    const gl = this.gl;
    if (this.current !== program) {
      gl.useProgram(program);
      this.current = program;
      // The light atlas size the surface reads (u_lightSize), set the first time it draws under a new one.
      if (surface !== null && this.bakeSize !== null && surface.size !== this.bakeSize) {
        gl.uniform2f(surface.uniforms.u_lightSize!, this.bakeSize[0], this.bakeSize[1]);
        surface.size = this.bakeSize;
      }
    }
    gl.bindBufferRange(gl.UNIFORM_BUFFER, DRAW_BINDING, this.drawBuffer, index * this.drawStride, DRAW_VEC4S * 16);
    if (this.currentVao !== mesh.run.vao) {
      gl.bindVertexArray(mesh.run.vao);
      this.currentVao = mesh.run.vao;
    }
    gl.drawArrays(gl.TRIANGLES, mesh.first, mesh.count);
  }

  /**
   * The sky (shaders.ts SKY_FRAGMENT): one draw over every pixel nothing nearer than the bodies' farthest point covers,
   * early-tested so what stands before the sky never runs its shading; the stars and backdrop at `sky`'s light
   * (sky-exposure.ts).
   */
  private drawSky(lighting: Lighting, near: number, displayScaleX: number, displayScaleY: number, now: number, sky: SkyLight): void {
    const gl = this.gl, u = this.uniforms.sky;
    const depth = this.skyUniforms(lighting, now, near);
    gl.uniform2f(u.u_displayScale!, displayScaleX, displayScaleY);
    gl.uniform1f(u.u_stars!, sky.stars);
    gl.uniform1f(u.u_gain!, sky.gain);
    gl.uniform1i(u.u_env!, 0);
    // Its clip depth above the far plane (SKY_VERTEX), at least the least step that stays off it.
    gl.uniform1f(u.u_skyDepth!, depth ? Math.max(2 * depth, 2 ** -23) : 0);
    gl.depthMask(false);
    gl.depthFunc(gl.GEQUAL);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthMask(true);
    gl.depthFunc(gl.GREATER);
  }

  /**
   * The sky program bound with this frame's bodies, axes and light (SKY_FRAGMENT); returns the reversed depth of the
   * bodies' farthest reach in front of `near` (0 for none).
   */
  private skyUniforms(lighting: Lighting, now: number, near: number): number {
    // The same server-clock geographic turn and independent weather drift as WebGPU.
    const skyTime = lighting.skyTime ?? now;
    const drift = cloudDrift(skyTime), turn = this.earthTurn.angle(skyTime, this.earthTurnSpeed);
    const gl = this.gl, bodies = this.skyBodies, view = this.matrices.view;
    // Reversed depth is near / distance along the view: the bodies' farthest reach in front of the near plane.
    let depth = 0;
    const sky = lighting.sky;
    for (let i = 0; i < sky.bodies.length; i++) {
      const b = sky.bodies[i]!, o = i * 16;
      bodies.set(b.center, o); bodies[o + 3] = b.radius;
      bodies.set(b.north, o + 4); bodies[o + 7] = BODY_CODE[b.kind];
      bodies.set(b.prime, o + 8); bodies[o + 11] = b.kind === "EARTH" ? drift : 0;
      if (b.kind === "EARTH") writeEarthPrime(bodies, o + 8, b.north, b.prime, turn);
      bodies.set(b.toSun, o + 12); bodies[o + 15] = AIR_OF[b.kind];
      const far = b.radius - (b.center[0] * view[2]! + b.center[1] * view[6]! + b.center[2] * view[10]!);
      if (far > near) depth = depth ? Math.min(depth, near / far) : near / far;
    }
    const u = this.uniforms.sky;
    gl.bindVertexArray(this.skyVao);
    gl.useProgram(this.programs.sky);
    this.measuredSky.bind();
    gl.uniform1i(u.u_skyFieldLevels!, this.measuredSky.fieldLevels);
    gl.uniform4fv(u.u_bodies!, bodies);
    gl.uniform1i(u.u_bodyCount!, lighting.sky.bodies.length);
    gl.uniform1i(u.u_beyondSun!, lighting.sky.behindSun);
    this.skyAxes.set(lighting.sky.axes.x, 0);
    this.skyAxes.set(lighting.sky.axes.y, 4);
    gl.uniform4fv(u.u_axes!, this.skyAxes);
    gl.uniform1f(u.u_bodyLight!, lighting.bodyLight ?? 1);
    gl.uniform1f(u.u_earthDetail!, this.earthDetail);
    return depth;
  }

  /**
   * Open space's environment (`environment`), OPEN_LIGHT_MS apart: the sky program over its octahedral texels without
   * stars or the sun's disc, then its mips.
   */
  private drawEnvironment(lighting: Lighting, now: number): void {
    const gl = this.gl;
    if (this.mode.kind !== "open") {
      this.environmentAt = -Infinity;
      return;
    }
    gl.activeTexture(gl.TEXTURE0 + UNIT.environment);
    gl.bindTexture(gl.TEXTURE_2D, this.environment.texture);
    if (now - this.environmentAt < OPEN_LIGHT_MS && this.environmentRevision === this.measuredSky.revision) return;
    this.environmentAt = now;
    this.environmentRevision = this.measuredSky.revision;
    const u = this.uniforms.sky;
    this.skyUniforms(lighting, now, 1);
    gl.uniform2f(u.u_displayScale!, 1, 1);
    gl.uniform1f(u.u_stars!, 0);
    gl.uniform1f(u.u_gain!, 1);
    gl.uniform1i(u.u_env!, 1);
    gl.uniform1f(u.u_skyDepth!, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.environment.framebuffer);
    gl.viewport(0, 0, ENV_SIZE, ENV_SIZE);
    gl.activeTexture(gl.TEXTURE0 + UNIT.environment);
    gl.bindTexture(gl.TEXTURE_2D, this.environment.texture);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  /**
   * This frame's sprites and particles laid out for drawSprites (each camera pass's): the blended ones, then the added
   * ones, then the drapes; forgotten after.
   */
  private writeSprites(camera: Camera, lighting: Lighting): void {
    const gl = this.gl, view = this.matrices.view, right = this.cameraRight, up = this.cameraUp;
    right[0] = view[0]!; right[1] = view[4]!; right[2] = view[8]!;
    up[0] = view[1]!; up[1] = view[5]!; up[2] = view[9]!;
    // The scene's own sprites come first; the particles after them fade into the scene without standing nearer the eye
    // (particle-draw.ts), where a depth-faded sprite does (forward.ts).
    const own = this.sprites.length;
    this.particles.draw(this.forward.add, camera.eye, right, up, camera.near);
    const sprites = this.sprites, draws = this.drapeDraws;
    this.spriteCount = 0;
    draws.length = 0;
    if (!sprites.length) return;
    // The blended ones first, then the added ones, each written in place.
    const data = this.spriteData;
    let count = 0, blended = 0, depth = false;
    const eye = camera.eye, near2 = camera.near * 2, ortho = !!camera.orthographic;
    const record = (s: Sprite, i: number, o: number) => {
      const uv = s.uv, fade = s.shape === "drape" ? 0 : s.depthFade ?? 0;
      data.set(s.center, o); data[o + 3] = s.blend === "alpha" ? 1 : 0;
      data.set(s.right, o + 4); data[o + 7] = s.lit ? 1 : 0;
      data.set(s.up, o + 8); data[o + 11] = s.shape === "volume" ? 0 : fade;
      if (fade > 0 && i < own && s.shape !== "volume") {
        // forward.ts: it stands `fade` nearer the eye, the same on screen (scaled about the eye; along the view in
        // an orthographic one), so a glow centred on a surface keeps its middle whole.
        if (ortho) for (let k = 0; k < 3; k++) data[o + k] = s.center[k]! + view[k * 4 + 2]! * fade;
        else {
          const gap = Math.hypot(s.center[0] - eye[0], s.center[1] - eye[1], s.center[2] - eye[2]);
          const scale = Math.min(1, Math.max(gap - fade, near2) / Math.max(gap, 1e-4));
          for (let k = 0; k < 3; k++) {
            data[o + k] = eye[k]! + (s.center[k]! - eye[k]!) * scale;
            data[o + 4 + k] = s.right[k]! * scale; data[o + 8 + k] = s.up[k]! * scale;
          }
        }
      }
      data.set(s.color, o + 12);
      if (uv) data.set(uv, o + 16);
      else { data[o + 16] = 0; data[o + 17] = 0; data[o + 18] = 1; data[o + 19] = 1; }
      if (s.shape === "flame") data[o + 16] = s.root ?? 0;
      data[o + 20] = s.texture ? s.shape === "screen" ? this.screens.layer(s.texture) : this.fx.layer(s.texture) : 0;
      data[o + 21] = SPRITE_SHAPES[s.shape]; data[o + 22] = s.param ?? 0; data[o + 23] = s.softness ?? 0.1;
      depth ||= s.shape === "volume" || fade > 0;
    };
    for (const blend of BLENDS) {
      for (let i = 0; i < sprites.length; i++) {
        const s = sprites[i]!;
        if (s.blend === blend && s.shape !== "drape") record(s, i, count++ * SPRITE_FLOATS);
      }
      if (blend === "alpha") blended = count;
    }
    const flat = count;
    let corners = 0;
    for (let i = 0; i < sprites.length; i++) {
      const s = sprites[i]!, vertices = s.drape?.vertices ?? 0;
      if (s.shape !== "drape" || corners + vertices > DRAPE_CAPACITY) continue;
      const from = s.drape!.positions, at = corners * 3;
      for (let k = 0; k < vertices * 3; k++) this.drapeData[at + k] = from[k]!;
      draws.push(count, corners, vertices, s.blend === "add" ? 1 : 0);
      corners += vertices;
      record(s, i, count++ * SPRITE_FLOATS);
    }
    gl.useProgram(this.programs.sprite);
    const light = this.frameData, interior = this.mode.kind === "interior", exposure = Math.max(lighting.exposure, 1e-4);
    // A lit sprite (smoke, dust) takes the fill and some of the key.
    gl.uniform3f(this.uniforms.sprite.u_spriteLight!,
      interior ? INTERIOR_LIGHT[0] / exposure : light[44]! + light[40]! * 0.3,
      interior ? INTERIOR_LIGHT[1] / exposure : light[45]! + light[41]! * 0.3,
      interior ? INTERIOR_LIGHT[2] / exposure : light[46]! + light[42]! * 0.3);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count * SPRITE_FLOATS);
    if (corners) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.drapeBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.drapeData, 0, corners * 3);
    }
    this.spriteCount = flat;
    this.spritesBlended = blended;
    this.spriteDepth = depth;
    // Forgotten: the list is the next frame's.
    sprites.length = 0;
  }

  /**
   * The frame's sprites (writeSprites) over the camera pass's `target`. A volume and a depth-faded sprite read the
   * scene's depth, so the multisampled depth is resolved into the target's plain one first and bound for them.
   */
  private drawSprites(target: Target): void {
    const gl = this.gl, count = this.spriteCount, blended = this.spritesBlended, draws = this.drapeDraws;
    if (!count && !draws.length) return;
    if (this.spriteDepth) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.msaa);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.resolve);
      gl.blitFramebuffer(0, 0, target.width, target.height, 0, 0, target.width, target.height, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.msaa);
      gl.activeTexture(gl.TEXTURE0 + UNIT.depth);
      gl.bindTexture(gl.TEXTURE_2D, target.depth);
    }
    gl.useProgram(this.programs.sprite);
    gl.bindVertexArray(this.spriteVao);
    // The drapes first, each on its own (its sprite's values from its record, a corner a vertex): they lie on the
    // ground, under whatever else plays there.
    for (let d = 0; d < draws.length; d += 4) {
      if (draws[d + 3]) gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ZERO, gl.ONE);
      else gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteBuffer);
      for (let i = 0; i < 6; i++) gl.vertexAttribPointer(i, 4, gl.FLOAT, false, SPRITE_FLOATS * 4, i * 16 + draws[d]! * SPRITE_FLOATS * 4);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.drapeBuffer);
      gl.vertexAttribPointer(6, 3, gl.FLOAT, false, 12, draws[d + 1]! * 12);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, draws[d + 2]!, 1);
    }
    if (draws.length) {
      gl.vertexAttribPointer(6, 3, gl.FLOAT, false, 12, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteBuffer);
      for (let i = 0; i < 6; i++) gl.vertexAttribPointer(i, 4, gl.FLOAT, false, SPRITE_FLOATS * 4, i * 16);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteBuffer);
    if (blended) {
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, blended);
    }
    if (count > blended) {
      // Added light joins a frame already displayed, so it screens (s + d(1 − s)) rather than adds: two displayed
      // lights summed clip each channel at 1 and bleach a glow white over a bright surface (a cyan ring over a chalk
      // floor), where WebGPU adds them as light and its tone curve keeps the glow's hue. The
      // screen compresses as that curve does, and over any background lies nearer WebGPU's result than the sum.
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ZERO, gl.ONE);
      for (let i = 0; i < 6; i++) gl.vertexAttribPointer(i, 4, gl.FLOAT, false, SPRITE_FLOATS * 4, i * 16 + blended * SPRITE_FLOATS * 4);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count - blended);
      for (let i = 0; i < 6; i++) gl.vertexAttribPointer(i, 4, gl.FLOAT, false, SPRITE_FLOATS * 4, i * 16);
    }
  }
}

/** The view's side planes and its near plane (reversed-Z: in front where clip z ≤ w), each a, b, c, d with a unit normal. */
function frustum(m: Float32Array, planes: Float64Array): Float64Array {
  for (let p = 0; p < 5; p++) {
    const sign = p % 2 === 0 && p < 4 ? 1 : -1, r = p < 4 ? p >> 1 : 2;
    for (let k = 0; k < 4; k++) planes[p * 4 + k] = m[k * 4 + 3]! + sign * m[k * 4 + r]!;
    const length = Math.hypot(planes[p * 4]!, planes[p * 4 + 1]!, planes[p * 4 + 2]!);
    for (let k = 0; k < 4; k++) planes[p * 4 + k] = planes[p * 4 + k]! / length;
  }
  return planes;
}

/** Whether a sphere (x, y, z, radius) reaches inside every plane. */
function inside(planes: Float64Array, s: Float32Array): boolean {
  for (let p = 0; p < 20; p += 4) {
    if (planes[p]! * s[0]! + planes[p + 1]! * s[1]! + planes[p + 2]! * s[2]! + planes[p + 3]! < -s[3]!) return false;
  }
  return true;
}

/** Writes `source` into `d` at `at` where it differs from what is there (as the float32s it will hold); whether it did. */
function copyChanged(d: Float32Array, at: number, source: ArrayLike<number>): boolean {
  let changed = false;
  for (let k = 0; k < source.length; k++) {
    const value = Math.fround(source[k]!);
    if (d[at + k] !== value) {
      d[at + k] = value;
      changed = true;
    }
  }
  return changed;
}

/** `copyChanged` for one value. */
function putChanged(d: Float32Array, at: number, value: number): boolean {
  const stored = Math.fround(value);
  if (d[at] === stored) return false;
  d[at] = stored;
  return true;
}
