// What a scene is handed: the shared renderer and canvas, a DOM layer of its own, the shared
// pack cache, the socket, the server clock, settings, audio and notices. Space's SpaceScene (src/client/space/) is built
// from this, and so are the ground scenes.
import type { Said } from "../../shared/copy";
import type { SceneRenderer } from "../../engine/scene";
import type { Destination } from "../../shared/protocol";
import type { GameAudio } from "../audio";
import type { DockedPanel } from "../hud";
import type { Action } from "../input/bindings";
import type { Mouselook } from "../input/mouselook";
import type { Settings } from "../input/settings";
import type { LoadedPack } from "../view/context";
import type { Notices } from "../ui/notices";

export interface SceneContext {
  readonly renderer: SceneRenderer;
  readonly canvas: HTMLCanvasElement;
  /** The scene's own DOM layer over the canvas (#scene-layer), shown only while it is the active scene. */
  readonly layer: HTMLElement;
  /** `/assets/<id>.pack`, loaded once and added to the renderer's world, held for good (view/pack-cache.ts); later calls share it. */
  pack(id: string): Promise<LoadedPack>;
  /** Sends a command; its sequence number, 0 when offline or mid-transfer. */
  send(op: string, d: unknown): number;
  /** The server clock, ms. */
  now(): number;
  /** Authority/resources are not ready; reveal animation alone does not block controls. */
  inputBlocked(): boolean;
  /** Only the connection is lost (input is blocked, but no transfer or load): targeting and the map still work. */
  offline(): boolean;
  /** Physical movement keys survive a placement, unlike one-shot actions. */
  movementHeld(action: Action): boolean;
  /** The live settings (input/settings.ts); a change is applied before the next frame. */
  readonly settings: Settings;
  /** Mouselook (input/mouselook.ts): while it is on the mouse turns the view and the cursor is hidden and locked. */
  readonly mouselook: Mouselook;
  readonly audio: GameAudio;
  /** Shared Feedback and independently positioned Discovery celebrations. */
  readonly notices: Notices;
  /** Informational announcements retained in chat. */
  system(text: Said<"chat">): void;
  /** Immediate refusal in Feedback, heard as a denial. */
  warn(text: Said<"feedback">, why?: string): void;
  /** The canvas in device pixels and the share of it the scene renders at (renderer.render's last arguments). */
  size(): { width: number; height: number; scale: number };
  /** Lays a scene's own window out in the HUD's window row. */
  dockPanel(root: HTMLElement): DockedPanel;
  /** Beams to a listed place, or (null) asks for destinations (ground may beam to the only ship); returns the command sequence, or 0 if unsent. */
  travel(destination: Destination | null): number;
  /** Warms the one destination the player is considering, without travelling. */
  prepareTravel(destination: Destination): void;
  /** The same captain menu used by ground units and party frames. */
  unitMenu(id: string, name: string, at: { x: number; y: number }): void;
  /** Whether captain `characterId` is in this captain's party. */
  inParty(characterId: string): boolean;
}

/** The three client scenes (protocol `Scene`). */
export type SceneId = "ZONE" | "INTERIOR" | "HELM";

/** A scene the manager mounts. Space's SpaceScene has this shape. */
export interface Scene {
  /** Becomes active with its authority snapshot; a continuing region handoff retains the current view and residents. */
  enter(snapshot: unknown, continuing?: boolean): void;
  exit(): void;
  /** Every server message while mounted; true when the scene consumed it. */
  message(op: string, d: unknown): boolean;
  frame(dt: number, time: number, serverNow: number): void;
  /** A bound action (FLIGHT context at the helm, GROUND on foot); true when consumed. */
  action(action: Action, down: boolean, repeat: boolean): boolean;
}
