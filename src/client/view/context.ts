// What every part of the engine view is handed (index.ts builds it), and the narrow interfaces the parts use of each
// other. Parts: actors (people, machines, crew), effects (sparks, telegraphs, the beam), the station (doors, signs,
// screens) and the DOM overlays (labels, markers).
import type { Vec3, Mat4 } from "../../engine/math";
import type { Pack } from "../../engine/pack";
import type { SceneRenderer } from "../../engine/scene";
import type { PackHandle } from "../../engine/world";
import type { Priority } from "../../engine/assets";
import type { GameAudio } from "../audio";

export interface LoadedPack {
  readonly pack: Pack;
  readonly handle: PackHandle;
}

/** The camera the last frame drew with. */
export interface ViewCamera {
  readonly eye: Vec3;
  readonly target: Vec3;
  /** Unjittered view × projection of the display. */
  readonly viewProj: Mat4;
  readonly fovY: number;
}

export interface ViewContext {
  readonly renderer: SceneRenderer;
  /** `/assets/<id>.pack`, loaded and added to the world once (later calls share it); each call holds it. */
  pack(id: string, priority?: Priority): Promise<LoadedPack>;
  /**
   * Gives back one hold `pack` took; the last takes the pack out of the world (index.ts): its instances must be removed
   * first. A pack never given back stays (the actors, ships, chests, Sol's set).
   */
  release(id: string): void;
  readonly camera: () => ViewCamera;
  /** A world point in CSS viewport pixels; false behind the eye. */
  project(position: Vec3, out: { x: number; y: number }): boolean;
  /** The sounds the parts play: footsteps, shots, hits, one-off cues and keyed held loops. */
  readonly audio: Pick<GameAudio, "footstep" | "shot" | "hit" | "cue" | "hold" | "stop">;
}

export const LOOT_GONE_FADE = 0.45;

/**
 * Where on an actor something happens: effects, labels and markers ask the actors for these. `palm`: a little out from a
 * person's open right palm, where the suit's beam leaves when they work something from where they stand. `breech`: the
 * back end of a held weapon's bore line, where a launcher vents.
 */
export type AnchorName = "feet" | "chest" | "head" | "muzzle" | "breech" | "grip" | "palm" | "overhead";
/**
 * Where an actor's bubble and plate stand (the `overhead` anchor): this far over its head anchor, the animated head of
 * a machine, or the person's crown (Socket.Head).
 */
export const OVERHEAD = { head: 0.42, crown: 0.12 } as const;

export interface ActorAnchors {
  /** Writes the anchor's world position into `out`; false when the actor is not drawn here. */
  anchor(id: string, name: AnchorName, out: Vec3): boolean;
  /** The actor's facing (radians, about +Y), for effects that point where it looks. */
  yaw(id: string): number | null;
}

/** Where an effect plays, or where it runs to. */
export type EffectPlace = Vec3 | { actorId: string; anchor: AnchorName };

/** The effects the other parts raise (the crew's welds): each part keeps its own queue of sprites. */
export interface EffectsHook {
  play(effect: string, at: EffectPlace, options?: {
    scale?: number; color?: readonly [number, number, number]; to?: EffectPlace; seconds?: number;
    seed?: string | number;
  }): void;
  cameraKick(metres: number, ms: number): void;
}
