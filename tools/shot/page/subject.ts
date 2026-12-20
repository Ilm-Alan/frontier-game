import type { Pack } from "../../../src/engine/pack";
import type { GlRenderer } from "../../../src/engine-gl/renderer";
import type { Renderer } from "../../../src/engine/renderer";
import type { MeshHandle, PackHandle } from "../../../src/engine/world";

export interface ShotHost {
  /** Created on the page's canvas, WebGPU's or (`--backend webgl2`) WebGL2's; the subject adds its meshes to `renderer.world`. */
  readonly renderer: Renderer | GlRenderer;
  /** `/assets/<id>.pack`, fetched (the daemon regenerates it first when its generator changed); not added to the world. */
  loadPack(id: string): Promise<Pack>;
  /** `/assets/<id>.pack` added to the world once (later calls share it); `rays`: its surfaces join the probes' rays. */
  pack(id: string, rays?: boolean): Promise<{ pack: Pack; handle: PackHandle }>;
  /** The shot's width / height. */
  readonly aspect: number;
  /** Options the shot was asked with (`--colours`, `--pose`, ...), by name. */
  readonly options: Readonly<Record<string, string>>;
  /** Studio backdrop geometry, excluded from camera bounds and diagnostic silhouettes. */
  readonly backgroundMeshes?: Set<MeshHandle>;
}

export interface ShotSubject {
  /** View names; `--view` picks by name or index, `all` takes every one. */
  readonly views: readonly string[];
  /** Switches to a view: places the camera and calls `renderer.cut()`. */
  enter(view: number): void;
  /** Draws one frame of `view`: queues its sprites, then `renderer.render(...)` at `width`×`height` display pixels. */
  draw(view: number, seconds: number, width: number, height: number): void;
  /** Interactive pages (/review): advances what moves (a playing clip) to `seconds` on the page clock. */
  tick?(seconds: number): void;
  /** Interactive pages: where a view's camera stands, so the viewer can orbit from it. */
  viewPose?(view: number): { eye: readonly [number, number, number]; target: readonly [number, number, number] };
  /** Interactive pages: a free camera (the viewer's orbit and zoom), until the next `enter`. */
  lookFrom?(eye: readonly [number, number, number], target: readonly [number, number, number]): void;
}
