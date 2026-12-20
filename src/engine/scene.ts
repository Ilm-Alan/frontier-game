// The renderer as the client draws with it: the world it places meshes in, the sprites, particles and effect layers
// it queues, and the frame. The engine's renderer on WebGPU (renderer.ts) meets it (
// "Rendering"); what the client never touches (pass switches, readbacks, timings) is reached by narrowing to
// `Renderer`, as the dev tools do.
import type { Bake } from "./bake-format";
import type { Figure } from "./capsules";
import type { Sprite } from "./forward";
import type { Finish, FinishSplit } from "./finish";
import type { ProbeBox } from "./gi";
import type { Camera, Lighting } from "./lighting";
import type { LightField } from "./light-field";
import type { Mat4, Vec3 } from "./math";
import type { Pack } from "./pack";
import type { ParticleBurst, ParticleLook } from "./particles";
import type { ShadowSettings } from "./quality";
import type { Placement, SpaceFrame } from "./space";
import type { StandingBake } from "./standing-bake";
import type { Instance, InstanceOptions, MeshHandle, PackHandle } from "./world";
import type { CameraSurfaces } from "./camera-surfaces";

/** What the client does with the world (world.ts `GpuWorld` documents each call). */
export interface SceneWorld {
  /** Exact scenery triangles, shared with the renderer's instance transforms and lifetime: what blocks the camera, and what a pointer is on. */
  readonly cameraObstruction: CameraSurfaces;
  /** `zone`: one of the packs of the zone stood in (world.ts GpuWorld `addPack`). */
  addPack(pack: Pack, options?: { zone?: boolean }): PackHandle;
  /**
   * `addPack` without a frame paying for all of it: in slices of `budgetMs()` (Infinity: at once), one a frame, the pack
   * placeable only once this resolves. A world without it adds in one call.
   */
  addPackSliced?(pack: Pack, budgetMs: () => number, report?: (ms: number) => void, options?: { zone?: boolean }): Promise<PackHandle>;
  removePack(handle: PackHandle): void;
  addInstance(mesh: MeshHandle, world?: Mat4, options?: InstanceOptions): Instance;
  removeInstance(instance: Instance): void;
  setVisible(instance: Instance, visible: boolean): void;
  setCover(instance: Instance, cover: number): void;
  setBaked(instance: Instance, baked: boolean): void;
  setDynamic(instance: Instance): void;
  touch(instance: Instance): void;
  shiftPrevious(instance: Instance, delta: Readonly<Vec3>): void;
  allocateJoints(count: number): number;
  releaseJoints(first: number, count: number): void;
  setJoints(first: number, matrices: Float32Array): void;
  /** The posed figures whose capsules darken the room about them (capsules.ts). */
  readonly occluders: Set<Figure>;
}

export interface SceneRenderer {
  readonly world: SceneWorld;
  readonly space: SpaceFrame;
  readonly forward: { add(sprite: Sprite): void };
  readonly particles: {
    define(name: string, look: ParticleLook): number;
    emit(burst: ParticleBurst): void;
    advance(dt: number): void;
    clear(): void;
  };
  /** The effect layers: flipbooks by name, and canvases drawn into a layer (signs, screens, telegraphs). */
  readonly fx: { upload(name: string, source: HTMLCanvasElement | OffscreenCanvas | ImageBitmap): number; ready(): Promise<void> };
  /** The screens sheet: a page `size` px square for each painted picture (view/screens.ts), drawn into with `upload`. */
  readonly screens: { readonly size: number; upload(name: string, source: HTMLCanvasElement | OffscreenCanvas | ImageBitmap): number };
  readonly shadowSettings: Readonly<ShadowSettings>;
  /** What a placed scene still settles behind the load veil. */
  readonly settling: boolean;
  /**
   * The GPU holds all the frames it takes: a frame submitted now is skipped and the canvas keeps the one before. A scene
   * asks first and runs no frame it cannot draw, so what it places over the canvas never gets ahead of the picture.
   */
  readonly busy: boolean;
  /** Live Earth-turn review multiplier (1 in ordinary play). */
  earthTurnSpeed: number;
  /**
 * The finish the frame is drawn with (finish.ts), whole or left of the look lab's split: the player's (`setFinish`),
 * or the lab's while it is open. Set its fields in place (`engine.finish.aa = "fxaa"`).
   */
  readonly finish: Finish;
  /** Dev look lab: another finish drawn right of the split in the same frame. Null: none (play). */
  finishSplit: FinishSplit | null;
  /** Dev look lab: the share of the display the world renders at, instead of the game's resolution setting. Null: the setting's. */
  finishScale: number | null;
  /**
 * Dev look lab: time every frame on the GPU (timestamp queries, whenever the adapter has them).
   */
  frameTiming: boolean;
  /** A recent frame's GPU time (ms) while `frameTiming` is on, or null where this renderer can't tell. */
  gpuFrameMs(): number | null;
  /**
 * Dev: called as each `render` ends, while the canvas still holds the frame it drew (a WebGPU canvas's image is gone
 * to a 2D canvas's drawImage once the frame is presented): the look lab's
 * loupe reads it there. Null: none.
   */
  onFrame: (() => void) | null;
  setShadows(settings: ShadowSettings): void;
  /** The player's Anti-aliasing (TAA, else a plain resolve) and Bloom settings. */
  setFinish(options: { antialiasing: boolean; bloom: boolean }): void;
  texturesReady(scope?: "refine"): Promise<void>;
  /** Resolves once every frame submitted so far has been drawn. */
  finished(): Promise<void>;
  render(camera: Camera, lighting: Lighting, width: number, height: number, renderScale?: number): void;
  /** Draws the system exterior; false means backpressure skipped it. A cabin camera masks its window frame; null presents the open helm. */
  renderExterior(draw: () => void, cabinCamera: Camera | null): boolean;
  /** Prepares independent exterior frame lighting while sharing the world's uploaded geometry. */
  loadExterior(): Promise<void>;
  cut(): void;
  placeProbes(boxes: readonly ProbeBox[], spacing: number, field?: LightField): void;
  placeBaked(bake: Bake, packs: readonly PackHandle[], field: LightField, boxes: readonly ProbeBox[]): void;
  /** Gives back the station's bake (`placeBaked`) and its probes: nothing placed afterwards draws from it, until `placeBaked` brings one again. */
  releaseBaked(): void;
  /** Resident offline fixed-sun depth fields, in their stable one-based metadata order. */
  placeStandingBaked(bake: StandingBake): void;
  /** The exterior transport baked for a space placement's packs. */
  placeSpaceBaked(bake: Bake, packs: readonly PackHandle[], at: Placement): void;
}
