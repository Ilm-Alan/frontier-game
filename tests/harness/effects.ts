// The view's effects without a browser or a renderer: their sheets load from blank images, and nothing is drawn.
import { loadManifest } from "../../src/engine/assets";
import type { Sprite } from "../../src/engine/forward";
import type { Vec3 } from "../../src/engine/math";
import type { ViewContext } from "../../src/client/view/context";
import { createEffects, type Effects } from "../../src/client/view/effects";

interface Stage {
  actors: Parameters<typeof createEffects>[1];
  feel?: Partial<Parameters<typeof createEffects>[2]>;
  audio?: Partial<ViewContext["audio"]>;
  /** Receives each sprite the effects queue (default: dropped). */
  add?(sprite: Sprite): void;
  /** What the camera looks at, from [0, 3, 8]. */
  target?: Vec3;
}

/** Stands in for the browser pieces the effects load their sheets through; returns what puts the real ones back. */
export async function effectsBrowser(): Promise<() => void> {
  const saved = { document: globalThis.document, fetch: globalThis.fetch, createImageBitmap: globalThis.createImageBitmap };
  const image = () => ({ data: new Uint8ClampedArray(512 * 512 * 4) });
  Object.assign(globalThis, {
    document: { createElement: () => ({ getContext: () => ({ createImageData: image, getImageData: image, putImageData() {}, drawImage() {} }) }) },
    fetch: async (url: string) => new Response(url.includes("manifest") ? JSON.stringify({ build: "test", identity: true }) : new Uint8Array()),
    createImageBitmap: async () => ({ close() {} }),
  });
  await loadManifest();
  return () => { Object.assign(globalThis, saved); };
}

/** Effects for `stage`, their three sheets loaded; call between `effectsBrowser()` and its restore. */
export async function loadedEffects(stage: Stage): Promise<Effects> {
  const sheets = Promise.withResolvers<void>();
  let loaded = 0;
  const fx = createEffects({
    renderer: {
      fx: { upload(name: string) { if (name.endsWith(":straight") && ++loaded === 3) sheets.resolve(); }, ready: async () => {} },
      forward: { add: stage.add ?? (() => {}) },
      particles: { define: () => 0, emit() {}, advance() {}, clear() {} },
    },
    camera: () => ({ eye: [0, 3, 8], target: stage.target ?? [0, 1, 0] }),
    audio: { shot() {}, hit() {}, cue() {}, hold() {}, stop() {}, ...stage.audio },
  } as unknown as ViewContext, stage.actors, { localId: () => null, surge: () => 0, recoil() {}, hit() {}, ...stage.feel });
  await sheets.promise;
  return fx;
}
