// The client's view on Frontier's own engine: the GPU and the renderer shared by every scene, the pack cache, the
// camera the DOM overlays project with, the menu's orbit, and the ground view (view/ground.ts) that ZONE and INTERIOR
// draw with, loaded once behind the menu or a transfer's fade. Space's SpaceScene draws HELM on the same renderer.
import { fetchAsset, promote } from "../../engine/assets";
import { createGpu, GpuUnavailable, gpuTurn, watchGpuLoss, type Gpu } from "../../engine/gpu";
import { readPack } from "../../engine/pack";
import { mat4, type Vec3 } from "../../engine/math";
import type { Camera } from "../../engine/lighting";
import type { ShadowSettings } from "../../engine/quality";
import { Renderer } from "../../engine/renderer";
import type { SceneRenderer } from "../../engine/scene";
import { createPackCache } from "./pack-cache";
import { contextLost, contextRestored, preferWebgl2, recoverGraphics, RendererStartFailed, webgl2Preferred } from "./recovery";
import { verticalFov } from "../../shared/camera";
import { SPACE_MODELS } from "../../shared/space";
import { copyTable } from "../../shared/copy";
import type { MusicTrack } from "../../shared/audio-content";
import { createAudio, type GameAudio } from "../audio";
import { effectiveResolutionScale } from "../input/settings";
import { currentDisplay } from "../input/display";
import { createActors, type ActorFeet, type Actors } from "./actors";
import type { LoadedPack, ViewCamera, ViewContext } from "./context";
import { createMenu, type CreationPreview, type MenuView } from "./menu";
import type { CreationPad } from "./creation-pad";
import { createLoadingProgress, showLoadingCover } from "../ui/loading";
import { cabinLightId, type ShipInterior } from "../../shared/interior";
import { arrivalRooms } from "../../shared/room-residency";
import { loadZoneLight, provideZoneGround, zonePacks } from "./station";
import { cabinPacks } from "./cabin-model";
import { decorPacks } from "./decor";
import { cabinBaker } from "./cabin-light";

declare global {
  interface Window {
    /** Dev only (`?dev`): the engine, for pass timings and inspection. */
    frontierEngine?: SceneRenderer;
    /** Dev only: the creation person's transporter pad, its switch for shots with and without it. */
    frontierCreationPad?: CreationPad;
  }
}

const DEGREES = Math.PI / 180;

interface CanvasSize { width: number; height: number; scale: number }

/** The WebGL2 renderer, supplied by the browser entry (runtime.ts) in every build; the WebGPU-only trailer entry has none. */
export type RendererFallback = (canvas: HTMLCanvasElement) => Promise<SceneRenderer>;

export interface View {
  readonly renderer: SceneRenderer;
  readonly recovering: boolean;
  /** The session pauses presentation, then asks its existing socket for a fresh scene after graphics are rebuilt. */
  recovery: { before(): Promise<void>; after(): Promise<void> } | null;
  /** The canvas the renderer draws on. */
  readonly canvas: HTMLCanvasElement;
  readonly ctx: ViewContext;
  readonly audio: GameAudio;
  readonly menu: MenuView;
  /** The people, enemies and weapons, once their packs have loaded (the creation preview and the ground view share them). */
  readonly actors: Promise<Actors>;
  /** Late-bound links to session authority and the ground effects built after the shared view. */
  readonly hooks: { hitStopped(id: string): boolean; musicHeard(trackId: MusicTrack): void; feet: ActorFeet | null };
  /** Sets the camera the overlays project with this frame (scenes that render themselves call it too). */
  setCamera(camera: Camera): void;
  /** The canvas sized to the window in device pixels, and the share of it the scene renders at. */
  size(): CanvasSize;
  /** Loads every pack a resident set needs into the world, holding none (ViewContext `pack` holds). */
  preload(packs: readonly string[]): Promise<LoadedPack[]>;
  /** Starts loading packs ahead of need (engine/assets.ts NEXT: low priority, never ahead of what the player waits on). */
  prefetch(packs: readonly string[]): void;
  /** Warms one likely ground arrival's immutable assets at NEXT priority, without creating GPU resources. */
  prepareArrival(zoneId: string, position?: Readonly<Vec3>): void;
  /** Warms only this cabin and its placed pieces; actual residency still belongs to GroundView.loadCabin. */
  prepareCabin(interior: ShipInterior | null): void;
  /**
 * Settings, live: `worldResolutionScale` is world pixels per CSS pixel; shadow detail and distance control dynamic
 * shadows; `antialiasing` and `bloom` control the finish.
 */
  setGraphics(graphics: ShadowSettings & { worldResolutionScale: number; antialiasing: boolean; bloom: boolean }): void;
}

/** The packs every ground scene draws people and machines from: the person (players, contacts, crew), machines, weapons. */
export const ACTOR_PACKS = ["person", "machines", "weapons"] as const;
/** The ships' hulls (the ships seen outside a window). A cabin's packs load as its interior comes aboard (view/ground.ts `loadCabin`). */
export const SHIP_PACKS = ["ship"] as const;
/** Sol's set: what the helm and the cabin's windows draw (the station outside, the depots, rocks, wrecks, beacons, enemies); off the boot path, loaded at the first beam up or helm. */
export const SPACE_PACKS: readonly string[] = [SPACE_MODELS.station.pack, SPACE_MODELS.depots.pack, SPACE_MODELS.rocks.pack, SPACE_MODELS.wreck.pack, SPACE_MODELS.beacon.pack, SPACE_MODELS.enemies.pack, SPACE_MODELS.landmarks.pack];
/** Try WebGPU on capabilities alone. Only an initialization failure may start the runtime's lazy fallback. `built` hears WebGPU's build stages land. */
async function startRenderer(canvas: HTMLCanvasElement, fallback?: RendererFallback, built?: (share: number) => void): Promise<{ renderer: SceneRenderer; canvas: HTMLCanvasElement; gpu?: Gpu }> {
  await gpuTurn();
  if (fallback && webgl2Preferred()) {
    try {
      return { renderer: await fallback(canvas), canvas };
    } catch (error) {
      preferWebgl2(false);
      throw new GpuUnavailable("WebGL2 could not initialize.", { cause: error });
    }
  }
  let gpu: Gpu | undefined;
  try {
    gpu = await createGpu(canvas);
    return { renderer: await Renderer.create(gpu, { built }), canvas, gpu };
  } catch (error) {
    gpu?.device.destroy();
    if (!fallback) throw error;
    console.warn("[engine] WebGPU initialization failed; trying WebGL2:", error);
    // A canvas that acquired a WebGPU context cannot acquire WebGL2, even after destroying its device.
    const target = canvas.cloneNode(false) as HTMLCanvasElement;
    canvas.replaceWith(target);
    try {
      return { renderer: await fallback(target), canvas: target };
    } catch (fallbackError) {
      throw new GpuUnavailable("Neither WebGPU nor WebGL2 could initialize.", {
        cause: new AggregateError([error, fallbackError], "Renderer initialization failed"),
      });
    }
  }
}

/** The loading cover's last resort words. */
const RELOAD_OFFER = { ...copyTable("graphics reload message", "chat", { MESSAGE: "Graphics could not be restored. Reloading the game keeps your captain signed in." }), ...copyTable("graphics reload button", "control", { BUTTON: "Reload game" }) };

/** The loading cover's last resort: a Reload button, which brings the signed-in captain back on a fresh page. */
function offerReload(loading: HTMLElement) {
  const message = document.createElement("p");
  message.textContent = RELOAD_OFFER.MESSAGE;
  const reload = document.createElement("button");
  reload.type = "button";
  reload.className = "btn primary";
  reload.textContent = RELOAD_OFFER.BUTTON;
  reload.addEventListener("click", () => location.reload());
  const panel = document.createElement("div");
  panel.append(message, reload);
  loading.replaceChildren(panel);
  reload.focus();
}

/** `built` hears each share of the renderer's build as it lands (WebGL2 reports none). */
export async function createView(world: HTMLCanvasElement, dev: boolean, fallback?: RendererFallback, built?: (share: number) => void): Promise<View> {
  const started = await startRenderer(world, fallback, built);
  let { renderer, gpu } = started;
  const { canvas } = started;
  let recovering = false;
  let graphics: Parameters<View["setGraphics"]>[0] | null = null;
  if (dev) window.frontierEngine = renderer;
  const hooks: View["hooks"] = { hitStopped: (_id: string) => false, musicHeard: (_trackId: MusicTrack) => {}, feet: null };
  // The ground view's tracks take the feet once it is built; the menu's figure leaves none.
  const feet: ActorFeet = {
    step: (id, motion, heading, left) => hooks.feet?.step(id, motion, heading, left),
    land: (id, motion, heading, speed) => hooks.feet?.land(id, motion, heading, speed),
    air: (id, motion, dt) => hooks.feet?.air(id, motion, dt),
    outdoors: () => hooks.feet?.outdoors() ?? false,
  };
  const audio = createAudio({ dev, heard: trackId => hooks.musicHeard(trackId) });
  if (dev) window.frontierAudio = audio;
  let worldResolutionScale = 1;
  const size = (): CanvasSize => {
    // Present at device resolution and draw the world against the display's density, neither of which a browser zoom
    // changes (input/display.ts).
    const display = currentDisplay(), { density } = display;
    const width = Math.max(1, Math.round(display.width)), height = Math.max(1, Math.round(display.height));
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    return { width, height, scale: effectiveResolutionScale(worldResolutionScale, density) / density };
  };

  // The pack cache (pack-cache.ts): every ViewContext `pack` holds one, the last hold given back takes it out.
  let packs = createPackCache(renderer.world,
    async (id, priority) => readPack(await (await fetchAsset(`${id}.pack`, priority)).arrayBuffer(), `${id}.pack`),
    id => promote(`${id}.pack`));

  const camera: ViewCamera & { eye: Vec3; target: Vec3; viewProj: Float32Array; fovY: number } = {
    eye: [0, 0, 0], target: [0, 0, -1], viewProj: mat4.create(), fovY: verticalFov(innerWidth / innerHeight) * DEGREES,
  };
  const scratchView = mat4.create(), scratchProjection = mat4.create();
  function setCamera(next: Camera) {
    camera.eye[0] = next.eye[0]; camera.eye[1] = next.eye[1]; camera.eye[2] = next.eye[2];
    camera.target[0] = next.target[0]; camera.target[1] = next.target[1]; camera.target[2] = next.target[2];
    camera.fovY = next.fovY;
    mat4.lookAt(scratchView, camera.eye, camera.target);
    mat4.multiply(camera.viewProj, mat4.perspective(scratchProjection, next.fovY, innerWidth / innerHeight, next.near), scratchView);
  }
  function project(position: Readonly<Vec3>, out: { x: number; y: number }): boolean {
    const [x, y, z] = position;
    const m = camera.viewProj;
    const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
    if (w <= 0.08) return false;
    out.x = ((m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / w + 1) * innerWidth / 2;
    out.y = (1 - (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / w) * innerHeight / 2;
    return Number.isFinite(out.x) && Number.isFinite(out.y);
  }
  let ctx: ViewContext = { renderer, pack: packs.pack, release: packs.release, camera: () => camera, project, audio };
  let actors = createActors(ctx, { hitStopped: (id) => hooks.hitStopped(id), feet });
  let menu = createMenu(ctx, { size, setCamera }, actors);
  let preview: CreationPreview | null = null, turns = 0;
  const previewState = new Map<string, () => void>();
  const creation = menu.creation.then(initial => {
    preview = initial;
    const stable: CreationPreview = {
      show(on) {
        previewState.set("show", () => preview!.show(on));
        preview!.show(on);
      },
      dress(colours) {
        previewState.set("dress", () => preview!.dress(colours));
        preview!.dress(colours);
      },
      turn(radians) {
        turns += radians;
        preview!.turn(radians);
      },
      highlight(lit) {
        previewState.set("highlight", () => preview!.highlight(lit));
        preview!.highlight(lit);
      },
      pick: (x, y) => preview!.pick(x, y),
      place(area) {
        previewState.set("place", () => preview!.place(area));
        preview!.place(area);
      },
    };
    return stable;
  });
  const menuHost: MenuView = {
    creation,
    render: time => { if (!recovering) menu.render(time); },
    hide: () => menu.hide(),
    prewarm: fixtures => menu.prewarm(fixtures),
    get pad() { return menu.pad; },
  };
  if (dev) window.frontierCreationPad = menu.pad;

  /** `webgl`: the WebGL2 context was lost, and comes back on the same canvas; else the WebGPU device was and a new one is requested. */
  async function restore(reason: string, webgl: boolean) {
    // A loss while rebuilding fails that attempt's context check below, which starts the next attempt.
    if (recovering) return;
    recovering = true;
    window.frontierReady = false;
    const loading = document.getElementById("loading")!;
    const progress = createLoadingProgress(loading.querySelector<HTMLElement>(".loading-orbit")!);
    progress.start(2000);
    const completed = progress.tasks(4);
    showLoadingCover(loading, true);
    loading.showPopover();
    try {
      await view.recovery?.before();
      completed();
      const result = await recoverGraphics(async () => {
        if (webgl) await contextRestored(canvas);
        else gpu?.device.destroy();
        let next: { renderer: SceneRenderer; gpu?: Gpu };
        let lost = false;
        try {
          next = webgl ? { renderer: await fallback!(canvas) } : await startRenderer(canvas);
        } catch (error) {
          throw new RendererStartFailed("The renderer could not start.", { cause: error });
        }
        if (next.gpu) void next.gpu.device.lost.then(() => { lost = true; });
        if (webgl && contextLost(canvas)) throw new Error("The WebGL2 context was lost again while it was being rebuilt.");
        completed();
        renderer = next.renderer;
        gpu = next.gpu;
        packs = createPackCache(renderer.world,
          async (id, priority) => readPack(await (await fetchAsset(`${id}.pack`, priority)).arrayBuffer(), `${id}.pack`),
          id => promote(`${id}.pack`));
        ctx = { renderer, pack: packs.pack, release: packs.release, camera: () => camera, project, audio };
        hooks.hitStopped = () => false;
        hooks.feet = null;
        actors = createActors(ctx, { hitStopped: id => hooks.hitStopped(id), feet });
        menu = createMenu(ctx, { size, setCamera }, actors);
        if (graphics) view.setGraphics(graphics);
        // The original menu may have failed with the lost device. Only the replacement gates recovery.
        preview = await menu.creation;
        if (webgl && contextLost(canvas)) throw new Error("The WebGL2 context was lost again while the menu was being rebuilt.");
        if (lost) throw new Error("The WebGPU device was lost again while it was being rebuilt.");
      }, {
        webgl, fallback: !!fallback,
        failed: (error, attempt) => console.warn(`[engine] Graphics rebuild attempt ${attempt} failed; trying again:`, error),
      });
      if (result.end !== "restored") {
        recovering = true;
        progress.stop();
        console.error("[engine] Graphics recovery failed:", result.error);
        // WebGPU that cannot be brought back: this load starts over on WebGL2 (startRenderer), where the session plays on.
        if (result.end === "webgl2") location.reload();
        else offerReload(loading);
        return;
      }
      completed();
      for (const [key, apply] of previewState) if (key !== "show") apply();
      preview!.turn(turns);
      previewState.get("show")?.();
      if (dev) {
        window.frontierEngine = renderer;
        window.frontierCreationPad = menu.pad;
      }
      if (gpu) watchGpuLoss(gpu.device, info => void restore(info.reason, false));
      recovering = false;
      await view.recovery?.after();
      if (!window.frontierReady) {
        menu.render(performance.now());
        await renderer.finished();
        window.frontierReady = true;
      }
      await progress.finish();
      progress.stop();
      showLoadingCover(loading, false);
      loading.hidePopover();
      console.info(`[engine] Graphics restored after ${reason}; session retained.`);
    } catch (error) {
      recovering = true;
      progress.stop();
      console.error("[engine] Graphics recovery failed:", error);
      offerReload(loading);
    }
  }

  function prefetchAssets(names: readonly string[]) {
    for (const name of names) void fetchAsset(name, "next").catch(() => {});
  }

  const view: View = {
    get renderer() { return renderer; },
    get ctx() { return ctx; },
    get actors() { return actors; },
    get recovering() { return recovering; },
    recovery: null,
    canvas, audio, menu: menuHost, hooks, setCamera, size,
    preload: (ids) => Promise.all(ids.map(id => packs.load(id, "now"))),
    prefetch: (ids) => ids.forEach(id => void packs.load(id, "next").catch(() => {})),
    prepareArrival(zoneId, position) {
      const rooms = arrivalRooms(zoneId, position);
      prefetchAssets([...zonePacks(zoneId, rooms), "chest"].map(id => `${id}.pack`));
      void loadZoneLight(zoneId, "next", rooms).catch(() => {});
      void provideZoneGround(zoneId, "next").catch(() => {});
    },
    prepareCabin(interior) {
      if (!interior) return;
      const ids = [...new Set([...cabinPacks(interior), ...decorPacks(interior)])];
      prefetchAssets(ids.map(id => `${id}.pack`));
      if (cabinBaker(renderer)) prefetchAssets([...new Set(interior.rooms.flatMap(room => room.placement ? [`${cabinLightId(room.design)}.bake`] : []))]);
    },
    setGraphics(next) {
      graphics = next;
      worldResolutionScale = next.worldResolutionScale;
      renderer.setShadows(next);
      renderer.setFinish(next);
    },
  };
  if (gpu) watchGpuLoss(gpu.device, info => void restore(info.reason, false));
  else canvas.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    void restore("WebGL2 context loss", true);
  });
  return view;
}
