import { copyTable, say, template } from "../../shared/copy";
import {
  quatYaw, yawQuat, type ActionId, type Cast, type CharacterView, type CombatHit, type Entity, type EventId, type Motion, type Quat, type ServerEvents, type SessionReady, type Telegraph, type Vec3,
} from "../../shared/protocol";
import { CONTENT } from "../../shared/content";
import { padAt, padReaches } from "../../shared/pads";
import { nearestCabinTarget, type CabinTargetKind } from "../cabin-target";
import { decorItem, type ShipInterior } from "../../shared/interior";
import { cabinOf, cabinWorld, helmInReach, petInReach, SOL } from "../../shared/space";
import { arcadeGame, cabinetInReach, nearestCabinet, zoneCabinetInReach } from "../../shared/arcade";
import { jukeboxInReach } from "../../shared/jukebox";
import { PAD_REACH } from "../../shared/reach";
import { seatInReach, seatSpots, type SeatSpot } from "../../shared/seating";
import { refusalText } from "../../shared/refusals";
import { WORLD_ID, zoneGeometry } from "../../shared/world";
import { movingOnFoot, RUN_SPEED } from "../../shared/ground";
import { incapacitated, runSpeed } from "../../shared/abilities";
import { characterStats, distance } from "../../shared/rules";
import type { Hud } from "../hud";
import { clickRole, type ClickRole } from "../hud/interaction";
import { actPicture, showAct, type Act } from "../hud/act";
import { cabinObjectiveMarkers, type ObjectiveMarker } from "../hud/objectives";
import type { DecorShown, Ray } from "../hud/decorate";
import type { QuestPlaceContext } from "../../shared/quest-guidance";
import { doneObjects } from "../../shared/quests";
import { dockedAt } from "../../shared/dock";
import { held, keyHint, type Action } from "../input/bindings";
import { TOUCH_SLOP, type LongPress } from "../input/touch";
import { autorunNext } from "../input/autorun";
import { groundPace, toggleNext } from "../input/toggles";
import type { Settings } from "../input/settings";
import type { Mouselook } from "../input/mouselook";
import { Prediction, type MoveInput, type Stepper } from "../net/prediction";
import { reported } from "../net/connection";
import type { Replica } from "../net/replica";
import { hitLanding, isFired } from "../shots";
import { Landings, type Held } from "../landings";
import type { ZoneMap } from "../ui/map";
import type { GroundView } from "../view/ground";
import { SPEECH_MS } from "../view/speech";
import type { Scene } from "./context";
import type { CameraPose } from "../../shared/camera";
import { FollowCamera, mouseRoles } from "./follow-camera";
import { cpuTimer } from "../cpu-timing";
import { showsAt } from "../presentation";
import { GAME_CURSORS, type GameCursor } from "../ui/cursors";

/** The interact prompts a cabin gives. */
const PROMPTS = copyTable("cabin prompts", "control", {
  FLY_OWN: "Fly Your Ship",
  FLY_OTHER: "Fly the Ship",
  PET: template((name: string) => `Pet ${name}`, ["Mara"]),
  PLAY: template((name: string) => `Play ${name}`, ["Asteroids"]),
  JUKEBOX: "Jukebox",
  SIT: "Sit",
});

/** A captain appearing within this many metres of a transporter pad has beamed in. */
const ARRIVAL_PAD = 1;
/** How often pings and the world's quest marks refresh, ms. The map's arrow follows the player every frame. */
const MAP_MS = 32;
/** A pinch's metres of boom per screen px its two fingers close: fingers apart draw the eye in. */
const PINCH_BOOM = 0.03;

/** Walking in a zone: its own world's movement (shared/world.ts zoneGeometry), as its shard steps it. */
const stepZone = (zoneId: string): Stepper => {
  const world = zoneGeometry(zoneId).world;
  return (motion, input, dt, path) => world.stepMovement(motion, input, dt, path);
};

interface GroundHost {
  view: GroundView;
  hud: Hud;
  replica: Replica;
  settings: Settings;
  /** Mouselook (input/mouselook.ts): the pointer locked, the mouse steering the character with the camera. */
  mouselook: Mouselook;
  /** Held key codes (input/keys.ts). */
  keys: ReadonlySet<string>;
  canvas: HTMLCanvasElement;
  /** The scene's DOM layer (the cabin's prompt, the beam menu). */
  layer: HTMLElement;
  /** The zone map (M): every tick reaches it, open or shut. */
  map: ZoneMap;
  send(op: string, d: unknown): number;
  /** Sits the captain on a cabin seat's cushion (ui/emotes.ts). */
  sit(spot: SeatSpot): void;
  now(): number;
  /** Transferring or waiting for resources: the character stands still and keeps its facing; the camera stays free. */
  paused(): boolean;
  /** Only the connection is lost: the character walks on, and a click still targets (the HUD works nothing else then). */
  offline(): boolean;
  /** The scene is being left: a transfer, or a load or a relocation not yet mounted. The new place's own is not. */
  leaving(): boolean;
  /** The character as its shard last sent it (its quests, for the cabin's markers). */
  character(): CharacterView | null;
}

export interface GroundScene extends Scene {
  dispose(): void;
  /** The local player's predicted feet and facing, and the camera's heading (HUD host). */
  readonly position: Vec3;
  readonly facing: number;
  readonly yaw: number;
  /** Predicted translation or airborne motion, not the server's last replicated velocity. */
  readonly moving: boolean;
  /** The local player's predicted motion (what a stationary action is judged by). */
  readonly motion: Readonly<Motion>;
  /** The camera as the last frame framed it, with the controls' heading (rad) and pitch (degrees); null before a frame (a feedback report reads it). */
  readonly camera: { pose: Readonly<CameraPose>; yaw: number; pitch: number } | null;
  movementDirection(): Vec3 | undefined;
  /** Where the pointer (the screen's centre in Mouselook) meets the floor at `height`; null looking at the sky. */
  pointerGround(height: number): Vec3 | null;
  /** The ray from the eye through the pointer, in the cabin's frame aboard; null while the pointer is off the world (over the HUD) or without a camera. Build mode's: Mouselook never steers there. */
  pointerRay(): Ray | null;
  /** Aboard, decorating: the placed piece `ray` is visibly on (view/ground.ts pieceOn), or null. */
  pieceOn(ray: Ray): string | null;
  /** Aboard, decorating: the pieces and ghosts the cabin draws (null: the interior's own). */
  decorate(shown: DecorShown | null): void;
  /** Build mode's open shelf, its models fetched ahead. */
  prefetchDecor(items: readonly string[]): void;
  /** The ground an ability is being placed on, drawn as it will lie; null ends it. */
  reticle(shape: Telegraph | null): void;
  /** Which scene it is drawing now. */
  readonly scene: "ZONE" | "INTERIOR";
  /** Dev (the `cam-path` scenario): starts a fresh trace of the drawn camera, or stops it; what it recorded. */
  devTrace(on: boolean): readonly CameraSample[];
}
/** What the interact key works aboard: the dog, the helm, the transporter pad, a jukebox, an arcade cabinet (its game) or a seat (its cushion). */
type CabinTarget = { kind: "PET" | "HELM" | "PAD" | "JUKEBOX"; label: string } | { kind: "ARCADE"; label: string; game: string } | { kind: "SEAT"; label: string; spot: SeatSpot };
/**
 * One drawn frame of the follow camera: the clock (ms), the character's facing, the boom's heading and length, the feet
 * and the eye, and the frame's input: the mouse's turn (rad), its held buttons, the turn keys and the movement keys.
 */
interface CameraSample {
  t: number; facing: number; yaw: number; pitch: number; zoom: number; boom: number; feet: Vec3; eye: Vec3;
  input: { look: number; buttons: number; turn: number; forward: number; strafe: number };
}

/**
 * Seconds a jump press waits for footing: pressed in the air this close to landing, it jumps on touchdown. There is no
 * grace the other way: leaving the floor, by a jump or off a ledge, takes the jump away until the feet are down again.
 */
const JUMP_BUFFER_S = 0.15;

export function createGroundScene(host: GroundHost, which: () => "ZONE" | "INTERIOR"): GroundScene {
  const { view, hud, replica, settings, keys, canvas } = host;
  const prediction = new Prediction(stepZone(WORLD_ID), {
    position: [0, 0, 0], velocity: [0, 0, 0], orientation: [0, 0, 0, 1], acceleration: [0, 0, 0], angularVelocity: [0, 0, 0], locomotion: "GROUNDED",
  });
  let active = false;
  let scene: "ZONE" | "INTERIOR" = "ZONE";
  let selfId: string | null = null;
  /** The guessed cast drawn on the self actor while the server's entity carries none (frame). */
  let imposed: Cast | null = null;
  /**
   * Where the player stood as their own channel began: moving off it ends their beam at once, as the server ends the
   * channel for it (shard onMoved) a round trip later. Null once ended, or with no channel.
   */
  let workedFrom: Vec3 | null = null;
  // The one owner of the character's facing and the camera round them (follow-camera.ts): steered before the character
  // moves each frame, framed round where they then stand.
  const camera = new FollowCamera();
  // Seconds left on the latest jump press (JUMP_BUFFER_S).
  let jumpBuffer = 0;
  let motionControls = "";
  let motionActionPending = false;
  let autorun = false, toggleAutorun = false;
  let walking = false;
  // The turn keys turned the character this frame: only they step its feet round a standing turn; any other turn (the
  // mouse's, a cast facing its target) pivots on them.
  let turnKeys = false;
  // The mouse's roles held (follow-camera.ts mouseRoles): 1 orbits, 2 steers.
  let dragging = false, mouseButtons = 0, lastX = 0, lastY = 0;
  let pointerStart: { x: number; y: number; button: number; id: number } | null = null;
  // Fingers on the view: one drags it, steering as Mouselook's turn does (the character faces where it looks, and the
  // stick's turn keys strafe); two pinch the boom in and out, the wheel's zoom.
  const fingers = new Map<number, { x: number; y: number }>();
  let pinch = 0;
  const spread = () => {
    const [a, b] = [...fingers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  let hoverPending = false, hoverX = 0, hoverY = 0, hovered: string | null = null, pickedOnMove = false;
  let cursor: GameCursor = "default";
  /**
   * The pointer over `id` (or nothing): the HUD's world tooltip for it, and its cursor on the canvas. Aboard, a piece a
   * click would work (clickedTarget) wears the use cursor, dim beyond its reach.
   */
  function hover(id: string | null) {
    hovered = id;
    const over = hud.hover(id), piece = hoverPending ? clickedTarget(hoverX, hoverY, id) : null;
    const next = piece === "FAR" ? "use-far" : piece ? "use" : over;
    if (cursor === next) return;
    cursor = next;
    canvas.style.setProperty("--game-cursor", GAME_CURSORS[next]);
  }
  let lastMap = -Infinity;
  /** The local motion's latest server sample: footfalls never use a client playback counter. */
  let motionAsOf = 0;
  let lastMarkers: readonly ObjectiveMarker[] | null = null;
  let questPlace: QuestPlaceContext = { scene: "ZONE" };
  let cabinCharacter: CharacterView | null = null;
  /** The character whose done quest work the zone's screens were last given. */
  let doneCharacter: CharacterView | null = null;
  let shownTarget: string | null = null;
  /** Aboard: the ship's interior and whose ship it is (session.space, then `ship_refit`), and the snapshot it was read from. */
  let decor: { shipId: string; ownerId: string; interior: ShipInterior } | null = null;
  let decorFrom: SessionReady | null = null;
  /** Aboard: whether the ship is a disabled derelict (`session.space.state`, then `ship_state`). The server refuses a beam from one. */
  let derelict = false;
  /** The last cast each caster started, for the attack its release plays. */
  const casts = new Map<string, Cast>();
  /** Shots already drawn (one per action, however many targets it hit). */
  const shots = new Set<ActionId | EventId>();
  /** What hits still in the air will do to their targets (landings.ts). */
  const landings = new Landings();
  let trace: CameraSample[] | null = null;
  let framedPose: Readonly<CameraPose> | null = null;
  const traced = { look: 0, buttons: 0, turn: 0, forward: 0, strafe: 0 };
  const prompt = document.createElement("div");
  prompt.className = "cabin-prompt";
  prompt.hidden = true;
  host.layer.append(prompt);
  const listeners = new AbortController();

  // ---- the mouse: by default right-drag turns the character with the camera, left-drag orbits the camera alone
  // (settings.swapCameraControls trades them), both buttons run; clicks retain their fixed target/interact roles.
  // Mouselook keeps the steering role on for good, with the pointer locked: the mouse's movement is the drag's ----
  /**
   * Mouselook is on, on foot or in the cabin (suspended by a window or not): the mouse, while it is locked, turns the character with the
   * camera as a held steering drag does, and the turn keys strafe.
   */
  const looking = () => host.mouselook.engaged && active;
  /** The mouse roles in force: the held buttons', or steering alone in Mouselook. */
  const roles = () => looking() ? 2 : mouseButtons;
  /** The mouse moved `dx`, `dy` px: it turns the camera, and with the steering role the character too (never while paused). */
  function lookBy(dx: number, dy: number, steering: boolean) {
    // Dragging down looks further down, 0.23° per pixel at 100 % (Invert Y reverses it).
    const look = -dx * 0.005 * settings.lookSensitivity;
    traced.look += look;
    const statuses = { statuses: (selfId ? replica.entities.get(selfId)?.statuses : undefined) ?? [] };
    const locked = host.paused() || incapacitated(statuses, host.now());
    camera.look(look, -dy * 0.23 * settings.lookSensitivity * (settings.invertY ? -1 : 1), steering && !locked);
  }
  canvas.addEventListener("pointerdown", (event) => {
    if (!active || host.mouselook.on) return;
    canvas.focus();
    const touch = event.pointerType === "touch";
    if (touch) {
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      // A finger arrives where it lands, with no move before it: what the pointer rests on is there from the press.
      hoverX = event.clientX;
      hoverY = event.clientY;
      hoverPending = pickedOnMove = true;
      if (fingers.size > 1) {
        // The second finger makes it a pinch: the first's drag and its tap are over.
        pinch = spread();
        dragging = false;
        mouseButtons = 0;
        pointerStart = null;
        hover(null);
        return;
      }
      hover(view.pick(hoverX, hoverY));
    }
    pointerStart = { x: event.clientX, y: event.clientY, button: event.button, id: event.pointerId };
    if (event.button !== 0 && event.button !== 2) return;
    dragging = true;
    mouseButtons = touch ? 2 : mouseRoles(event.buttons, settings.swapCameraControls);
    lastX = event.clientX;
    lastY = event.clientY;
    canvas.setPointerCapture(event.pointerId);
  }, { signal: listeners.signal });
  canvas.addEventListener("pointermove", (event) => {
    if (!active || host.mouselook.on) return;
    const finger = fingers.get(event.pointerId);
    if (finger) {
      finger.x = event.clientX;
      finger.y = event.clientY;
      if (fingers.size > 1) {
        const now = spread();
        camera.zoomBy((pinch - now) * PINCH_BOOM);
        pinch = now;
        return;
      }
    } else if (event.pointerType === "touch") return;
    hoverX = event.clientX;
    hoverY = event.clientY;
    // A finger dragging the view picks nothing on its way (build mode's piece follows it all the same).
    const sweeping = !!finger && (!pointerStart || Math.hypot(hoverX - pointerStart.x, hoverY - pointerStart.y) >= TOUCH_SLOP);
    hoverPending = pickedOnMove = true;
    hover(sweeping ? null : view.pick(hoverX, hoverY));
    if (!dragging || pointerStart && event.pointerId !== pointerStart.id) return;
    // A second button pressed or released mid-drag arrives here, not as its own pointerdown or pointerup.
    if (!finger) mouseButtons = mouseRoles(event.buttons, settings.swapCameraControls);
    lookBy(event.clientX - lastX, event.clientY - lastY, !!(mouseButtons & 2));
    lastX = event.clientX;
    lastY = event.clientY;
  }, { signal: listeners.signal });
  const stopLooking = host.mouselook.onChange(() => {
    if (!host.mouselook.on) return;
    // The cursor is gone: nothing is under it, and a drag in progress is over.
    dragging = false;
    mouseButtons = 0;
    pointerStart = null;
    hoverPending = false;
    hover(null);
  });
  const stopMouse = host.mouselook.onLook((dx, dy) => { if (looking()) lookBy(dx, dy, true); });
  /** A click at (`x`, `y`) with a button's `role`: aboard a piece the interact key works, else what the HUD makes of what is there. */
  function clickAt(x: number, y: number, role: ClickRole, shift: boolean) {
    const picked = view.pick(x, y), target = clickedTarget(x, y, picked);
    // Aboard, a click on a piece the interact key works does what the key does beside it, with either button, as a click on a machine does on a station.
    if (target === "FAR") return hud.warn(refusalText("OUT_OF_RANGE"), "cabin_click_far");
    if (target) return workCabin(target, false);
    hud.click(picked, role, shift, { x, y });
  }
  canvas.addEventListener("pointerup", (event) => {
    const finger = fingers.delete(event.pointerId);
    // A pinch's fingers lift as they came: neither is a tap, and the one left drags nothing.
    if (finger && (fingers.size > 0 || !pointerStart)) return;
    const tapped = !!pointerStart && event.button === pointerStart.button && event.pointerId === pointerStart.id &&
      Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) < (finger ? TOUCH_SLOP : 5);
    dragging = false;
    mouseButtons = 0;
    pointerStart = null;
    if (!active || host.paused() || !tapped || (event.button !== 0 && event.button !== 2)) return;
    clickAt(event.clientX, event.clientY, clickRole(event.button), event.shiftKey);
  }, { signal: listeners.signal });
  // A finger held still (input/touch.ts) is the right button's click where it rests; its lift is then no tap.
  canvas.addEventListener("longpress", (event) => {
    const { x, y, pointerId } = (event as CustomEvent<LongPress>).detail;
    if (pointerStart?.id !== pointerId) return;
    dragging = false;
    mouseButtons = 0;
    pointerStart = null;
    if (active && !host.paused()) clickAt(x, y, "INTERACT", false);
  }, { signal: listeners.signal });
  for (const type of ["lostpointercapture", "pointercancel"] as const) canvas.addEventListener(type, (event) => {
    // The hold's own cancel (touch.ts) ends a carry, never this finger: it is still down.
    if (event.isTrusted === false) return;
    fingers.delete(event.pointerId);
    dragging = false;
    mouseButtons = 0;
  }, { signal: listeners.signal });
  canvas.addEventListener("pointerleave", () => {
    hoverPending = false;
    hover(null);
  }, { signal: listeners.signal });
  canvas.addEventListener("wheel", (event) => {
    if (!active) return;
    event.preventDefault();
    camera.zoomBy(event.deltaY * 0.01);
  }, { passive: false, signal: listeners.signal });
  addEventListener("pagehide", () => camera.flushPreferences(), { signal: listeners.signal });

  function sendMotion() {
    const update = prediction.due(performance.now(), motionActionPending ? 0 : undefined);
    if (update) {
      const seq = host.send("motion_update", update);
      prediction.sent(seq);
      if (seq) motionActionPending = false;
    }
  }
  function movementDirection(): Vec3 | undefined {
    const forward = Number(autorun || held(keys, "moveForward") || roles() === 3) - Number(held(keys, "moveBack"));
    let strafe = Number(held(keys, "strafeRight")) - Number(held(keys, "strafeLeft"));
    if (roles() & 2) strafe = Math.max(-1, Math.min(1, strafe + Number(held(keys, "turnRight")) - Number(held(keys, "turnLeft"))));
    const length = Math.hypot(strafe, forward);
    if (!length) return undefined;
    const facing = camera.facing;
    return [(forward * Math.sin(facing) - strafe * Math.cos(facing)) / length, 0,
      (forward * Math.cos(facing) + strafe * Math.sin(facing)) / length];
  }

  /** A new movement context: a snapshot or a placement put the player at `motion`. */
  function place(entity: Entity, motion: Motion, contextId: string, frameId: string, continuing = false) {
    // Read the live layout so room changes use the same world as the server, retaining collision path points.
    const stepAboard: Stepper = (motion, input, dt, path) => cabinWorld(cabinOf(decor!.interior)).stepMovement(motion, input, dt, path);
    prediction.reset({ contextId, entityId: entity.id, frameId, motion, asOf: host.now() }, scene === "INTERIOR" ? stepAboard : stepZone(frameId));
    if (!continuing) camera.place(quatYaw(motion.orientation));
    dragging = false;
    mouseButtons = 0;
    pointerStart = null;
    fingers.clear();
    jumpBuffer = 0;
    motionControls = "";
    motionActionPending = false;
    view.clear();
    casts.clear();
    shots.clear();
    landings.clear();
    selfId = entity.id;
    motionAsOf = entity.asOf;
    replica.reset(entity);
    // Jumps arc, and are animated, under the gravity of the world stood in: the zone's ground or the cabin's deck.
    const standIn = scene === "INTERIOR" ? cabinWorld(cabinOf(decor!.interior)) : zoneGeometry(frameId).world;
    replica.gravity = standIn.gravity;
    // Feet kick dust and leave prints only on a body's ground (a zone with a `surface`), never on a deck.
    view.setGround(standIn, scene !== "INTERIOR" && !!CONTENT.zones[frameId]?.surface);
    view.setActor(entity, true);
    imposed = null;
    if (entity.cast) casts.set(entity.id, entity.cast);
  }

  /**
 * A channel starting plays its look. Working a chest or an interactable, they reach toward it and the suit's beam
 * runs to it until the channel goes, without turning the player.
 */
  function channelChanged(before: Entity | undefined, after: Entity) {
    const was = before?.channel, now = after.channel;
    if (was?.actionId === now?.actionId) return;
    if (after.id === selfId) workedFrom = now ? [...prediction.motion.position] : null;
    if (was) view.working(after.id, null);
    if (!now) return;
    const seconds = Math.max(0, now.endAt - host.now()) / 1000;
    view.working(after.id, { kind: now.kind, objectId: now.objectId, seconds });
  }

  /** Whether `at` is on a transporter pad here: a zone's pad, or the cabin's. */
  function onPad(at: Readonly<Vec3>): boolean {
    if (scene === "INTERIOR") {
      if (!decor) return false;
      return padReaches(cabinOf(decor.interior).pad, at, ARRIVAL_PAD);
    }
    return !!questPlace.zoneId && padAt(CONTENT.zones[questPlace.zoneId]?.pads ?? [], at, ARRIVAL_PAD) !== null;
  }

  function replicate(op: keyof ServerEvents, d: unknown) {
    const before = op === "entity_update" ? replica.entities.get((d as ServerEvents["entity_update"]).id)
      : op === "combat_hit" ? replica.entities.get((d as CombatHit).targetId) : undefined;
    // Another player transferred away (beamed up from a zone, by the transporter from a cabin): its look where they stood.
    const leave = op === "entity_leave" ? d as ServerEvents["entity_leave"] : null;
    const away = leave?.reason === "TRANSFERRED" && replica.entities.get(leave.id)?.kind === "PLAYER";
    const change = replica.apply(op, d as never);
    if (!change) return;
    if (change.kind === "leave") {
      if (away) view.beamed(change.id, true);
      view.removeActor(change.id, leave?.reason === "EXPIRED", away);
      casts.delete(change.id);
      return;
    }
    view.setActor(change.entity, change.entity.id === selfId);
    if (change.entity.id === selfId) imposed = null;
    // Another captain appearing on a transporter pad has beamed in: their arrival is seen as their going was.
    if (change.kind === "enter" && change.entity.kind === "PLAYER" && change.entity.id !== selfId && onPad(change.entity.motion.position)) {
      view.beamed(change.entity.id, false);
      view.arrive(change.entity.id);
    }
    channelChanged(before, change.entity);
    if (change.kind === "enter" && change.entity.cast) {
      casts.set(change.entity.id, change.entity.cast);
      view.telegraph(change.entity.id, change.entity.cast, host.now());
    }
  }

  /** A shot drawn for `shotId` (one per action, however many targets it hit); false if it already was. */
  function drawn(shotId: ActionId | EventId): boolean {
    if (shots.has(shotId)) return false;
    shots.add(shotId);
    if (shots.size > 64) shots.delete(shots.values().next().value!);
    return true;
  }
  function combatHit(hit: CombatHit) {
    // A projectile was drawn as it left (`combat_launch`); an instant one is drawn as its hit comes. What fires nothing
    // (a damage-over-time tick, a mod's own blow) draws no shot (an auto's pulses do: shots.ts), and an enemy's blow is
    // its swing (view `impact`).
    const source = replica.entities.get(hit.sourceId);
    if (isFired(hit) && source?.kind !== "ENEMY" && drawn(hit.actionId ?? hit.eventId)) view.shot(hit.sourceId, hit.targetId, hit.abilityId, hit.actionId ?? hit.eventId);
    if (hit.interrupted) view.telegraph(hit.targetId, null, host.now());
    view.impact(hit);
  }

  /** What each cabin target's prompt shows it works, played by touch (hud/act.ts). */
  const CABIN_ACTS: Readonly<Record<CabinTarget["kind"], Act>> = { HELM: "helm", PAD: "transporter", ARCADE: "use", JUKEBOX: "use", PET: "pet", SEAT: "use" };
  /** A cabin target with its prompt. */
  function prompted(target: CabinTargetKind): CabinTarget {
    switch (target.kind) {
      case "HELM": return { kind: "HELM", label: decor?.ownerId === selfId ? PROMPTS.FLY_OWN : PROMPTS.FLY_OTHER };
      case "PAD": return { kind: "PAD", label: "Transporter" };
      case "ARCADE": return { kind: "ARCADE", label: say(PROMPTS, "PLAY", arcadeGame(target.game)?.name ?? target.game), game: target.game };
      case "JUKEBOX": return { kind: "JUKEBOX", label: PROMPTS.JUKEBOX };
      case "PET": return { kind: "PET", label: say(PROMPTS, "PET", target.name) };
      case "SEAT": return { kind: "SEAT", label: PROMPTS.SIT, spot: target.spot };
    }
  }
  /** What the interact key works aboard (cabin-target.ts), with its prompt. */
  function cabinTarget(): CabinTarget | null {
    // On a zone's floor the one thing of this kind is a cabinet standing there (content `Zone.cabinets`), and the key
    // is its own only while the HUD has nothing open that answers to it.
    if (scene === "ZONE") {
      const game = hud.holdsInteract() ? null : zoneCabinetInReach(questPlace.zoneId ?? null, prediction.motion.position, "CLIENT");
      return game ? prompted({ kind: "ARCADE", game }) : null;
    }
    if (scene !== "INTERIOR" || !decor) return null;
    // A derelict's console can still be sat at; its pad cannot beam (a disabled ship), so it never claims the key from Tow home.
    const target = nearestCabinTarget(decor.interior, prediction.motion.position, derelict, replica.entities.values(), !!replica.entities.get(selfId ?? "")?.emote?.seat);
    return target && prompted(target);
  }
  /**
   * Aboard and out of build mode, the piece drawn at a canvas pixel that the interact key works from beside it (the
   * helm, the pad, a cabinet, a jukebox, a pet), `picked` being the entity there: the target when the captain is in its
   * reach, "FAR" when not, null on anything else (a person keeps their menu). Offline nothing in the world works.
   */
  function clickedTarget(x: number, y: number, picked: string | null): CabinTarget | "FAR" | null {
    if (!active || scene !== "INTERIOR" || !decor || hud.building() || host.offline()) return null;
    if (picked !== null && replica.entities.get(picked)?.kind !== "PET") return null;
    const ray = view.ray(x, y), id = ray && view.pieceOn(ray);
    const placed = id ? decor.interior.placements.find(placement => placement.id === id) : undefined, item = placed ? decorItem(placed.item) : null;
    if (!item) return null;
    const interior = decor.interior, cabin = cabinOf(interior), at = prediction.motion.position as Vec3;
    switch (item.role) {
      case "HELM": return helmInReach(cabin, at, "CLIENT") ? prompted({ kind: "HELM" }) : "FAR";
      // A derelict's pad cannot beam.
      case "TRANSPORTER": return derelict ? null : padReaches(cabin.pad, at, PAD_REACH.CLIENT) ? prompted({ kind: "PAD" }) : "FAR";
      case "ARCADE": return !item.game ? null : nearestCabinet(interior, at, "CLIENT", item.game) ? prompted({ kind: "ARCADE", game: item.game }) : "FAR";
      case "JUKEBOX": return jukeboxInReach(interior, at, "CLIENT") !== null ? prompted({ kind: "JUKEBOX" }) : "FAR";
      case "PET": {
        const name = item.pet?.name;
        if (!name) return null;
        for (const entity of replica.entities.values()) {
          if (entity.kind === "PET" && entity.pet?.name === name) return petInReach(at, entity.motion.position) ? prompted({ kind: "PET", name }) : "FAR";
        }
        return null;
      }
      default: {
        if (!seatSpots(interior, placed!).length) return null;
        const taken = new Set<string>();
        for (const entity of replica.entities.values()) if (entity.emote?.seat) taken.add(entity.emote.seat);
        const spot = seatInReach(interior, at, taken, placed!.id);
        // A seat in reach with every cushion sat on answers nothing: the captain's own, most often.
        return spot ? prompted({ kind: "SEAT", spot }) : seatInReach(interior, at, new Set(), placed!.id) ? null : "FAR";
      }
    }
  }
  /** Works a cabin target: by the interact key (`key`, the console's screens burning brighter while it is held) or by a click on it. Flying or beaming leaves build mode first. */
  function workCabin(target: CabinTarget, key: boolean) {
    if (target.kind === "HELM" || target.kind === "PAD") hud.endBuilding();
    switch (target.kind) {
      case "PET": return host.send("pet_pet", {});
      case "HELM":
        // The console's screens answer the taking: they burn brighter while the helm is handed over.
        if (key) view.helmWorking(true);
        return host.send("helm_take", {});
      case "PAD": return host.hud.transport();
      case "ARCADE": return hud.openArcade(target.game);
      case "JUKEBOX": return hud.openJukebox();
      case "SEAT": return host.sit(target.spot);
    }
  }
  /** The prompt for what the interact key works here; the HUD hears whether the cabin claims the key (it then leaves the key off Tow home). */
  function updatePrompt() {
    const target = active ? cabinTarget() : null, label = target?.label ?? null;
    hud.claimInteract(target !== null);
    hud.padReach(target?.kind === "PAD");
    // The cabinet's window stays open while its cabinet is in reach, whatever else the key would work.
    hud.arcadeReach(!active ? null : scene === "ZONE" ? zoneCabinetInReach(questPlace.zoneId ?? null, prediction.motion.position, "CLIENT")
      : scene === "INTERIOR" && decor ? cabinetInReach(decor.interior, prediction.motion.position, "CLIENT") : null);
    // So does the jukebox's.
    hud.jukeboxReach(active && scene === "INTERIOR" && !!decor && jukeboxInReach(decor.interior, prediction.motion.position, "CLIENT") !== null);
    if (label === shownTarget) return;
    shownTarget = label;
    prompt.hidden = !label;
    if (!label) return;
    const key = document.createElement("kbd"), picture = actPicture(), words = document.createElement("span");
    key.textContent = keyHint("interact");
    showAct(picture, CABIN_ACTS[target!.kind]);
    words.textContent = label;
    // Played by touch, the prompt is pressed where its key would be (input/touch.ts).
    prompt.dataset.press = "interact";
    prompt.replaceChildren(key, picture, words);
  }

  /** Aboard: the ship's interior from a new session's snapshot (a return from the helm keeps what `ship_refit` said since). */
  function readDecor(session: SessionReady) {
    if (session !== decorFrom) {
      decorFrom = session;
      const space = session.space;
      decor = space ? { shipId: space.ship.id, ownerId: space.ship.ownerId, interior: space.interior } : null;
    }
    view.setCabin(scene === "INTERIOR" ? decor?.interior ?? null : null);
  }

  /** The captain's Momentum, as the server reads it from their build (shard `moveSpeed`); worked out once per view. */
  const strides = new WeakMap<CharacterView, number>();
  function strideOf(character: CharacterView | null): number {
    if (!character) return 0;
    let stride = strides.get(character);
    if (stride === undefined) {
      stride = characterStats(character.level, character.weapon ? { item: character.weapon.itemId } : null,
        Object.values(character.equipment).flatMap(stack => stack ? [stack.itemId] : [])).mod.stride;
      strides.set(character, stride);
    }
    return stride;
  }
  /** Steers, then walks on that facing; returns actual horizontal travel speed after collision. */
  function walk(dt: number, time: number): number {
    const self = selfId ? replica.entities.get(selfId) : undefined;
    const statuses = { statuses: self?.statuses ?? [] };
    const blocked = incapacitated(statuses, host.now());
    const free = !hud.immobile() && !host.paused() && !blocked;
    const forwardHeld = held(keys, "moveForward"), backHeld = held(keys, "moveBack");
    autorun = autorunNext(autorun, toggleAutorun, !free || forwardHeld || backHeld || roles() === 3 ||
      !!self?.channel || !!(self?.cast && !self.cast.mobile));
    toggleAutorun = false;
    const forward = free ? Number(autorun || forwardHeld || roles() === 3) - Number(backHeld) : 0;
    let strafe = free ? Number(held(keys, "strafeRight")) - Number(held(keys, "strafeLeft")) : 0;
    // The turn keys turn the character and the camera with them; with the mouse steering, they strafe instead.
    let turn = free ? Number(held(keys, "turnRight")) - Number(held(keys, "turnLeft")) : 0;
    if (roles() & 2) {
      strafe = Math.max(-1, Math.min(1, strafe + turn));
      turn = 0;
    }
    const jumping = jumpBuffer > 0 && prediction.motion.locomotion === "GROUNDED";
    const controls = `${forward},${strafe},${turn},${walking}`;
    if (controls !== motionControls || jumping) motionActionPending = true;
    motionControls = controls;
    // Paused, a held drag keeps only its orbit and Mouselook none: the camera turns, the character's facing stays.
    const roleMask = blocked ? 0 : host.paused() ? 1 : 3;
    const buttons = (looking() ? 2 : dragging ? mouseButtons : 0) & roleMask;
    Object.assign(traced, { buttons, turn, forward, strafe });
    turnKeys = turn !== 0;
    camera.steer({ dt, turn, buttons });
    if (!free) {
      if (blocked && !host.paused()) {
        prediction.hold(prediction.motion.orientation);
        sendMotion();
      }
      jumpBuffer = 0;
      return 0;
    }
    const facing = camera.facing;
    const length = Math.max(1, Math.hypot(strafe, forward));
    // Status movement bonuses scale both paces, Momentum too out of combat; the walking pace also applies to autorun.
    // The dev sandbox's multiplier (`zone.speed`) rides the combat view, so prediction runs as fast as the server allows.
    const run = scene === "ZONE" ? runSpeed({ statuses: self?.statuses ?? [] }, host.now(), hud.combat()?.inCombat ? 0 : strideOf(hud.character())) * (hud.combat()?.devSpeed ?? 1) : RUN_SPEED;
    if (run === 0) {
      prediction.hold(yawQuat(facing) as Quat);
      jumpBuffer = 0;
      sendMotion();
      return 0;
    }
    const speed = groundPace(walking, forward < 0, run);
    // Character-forward: W/S along the facing, the strafes along its right, (−cos facing, sin facing).
    const input: MoveInput = {
      x: ((forward * Math.sin(facing) - strafe * Math.cos(facing)) / length) * speed,
      z: ((forward * Math.cos(facing) + strafe * Math.sin(facing)) / length) * speed,
      jump: jumping && run > 0,
      yaw: facing,
    };
    jumpBuffer = jumping ? 0 : Math.max(0, jumpBuffer - dt);
    const beforeX = prediction.motion.position[0], beforeZ = prediction.motion.position[2];
    prediction.step(input, dt, time);
    if (workedFrom && distance(prediction.motion.position, workedFrom) > 0.005) {
      workedFrom = null;
      view.working(selfId!, null);
    }
    sendMotion();
    return dt > 0 ? Math.hypot(prediction.motion.position[0] - beforeX, prediction.motion.position[2] - beforeZ) / dt : 0;
  }

  return {
    movementDirection,
    pointerGround: height => view.groundAt(...(host.mouselook.on ? [innerWidth / 2, innerHeight / 2] as const : [hoverX, hoverY] as const), height),
    pointerRay: () => hoverPending ? view.ray(hoverX, hoverY) : null,
    pieceOn: ray => view.pieceOn(ray),
    decorate: shown => view.decorate(scene === "INTERIOR" ? shown : null),
    prefetchDecor: items => view.prefetchDecor(items),
    reticle: shape => view.reticle(shape),
    dispose() {
      camera.flushPreferences();
      listeners.abort();
      stopLooking();
      stopMouse();
      prompt.remove();
    },
    get position() {
      return prediction.motion.position;
    },
    get moving() {
      return movingOnFoot(prediction.motion);
    },
    get motion() {
      return prediction.motion;
    },
    get facing() {
      return camera.facing;
    },
    get yaw() {
      return camera.yaw;
    },
    get camera() {
      return framedPose && { pose: framedPose, yaw: camera.yaw, pitch: camera.pitch };
    },
    get scene() {
      return scene;
    },
    devTrace(on) {
      const recorded = trace ?? [];
      trace = on ? [] : null;
      return recorded;
    },
    enter(snapshot, continuing = false) {
      const session = snapshot as SessionReady;
      camera.setCharacter(session.player.id);
      active = true;
      canvas.classList.add("game-cursor");
      canvas.style.setProperty("--game-cursor", GAME_CURSORS.default);
      cursor = "default";
      if (!continuing) autorun = toggleAutorun = false;
      scene = which();
      if (!continuing) view.setScene(scene, session.zone?.zoneId);
      readDecor(session);
      derelict = session.space?.state.derelict != null;
      const shipState = session.space?.state.state;
      questPlace = {
        scene, zoneId: session.zone?.zoneId,
        dockedAt: shipState ? dockedAt(SOL.stations, shipState.position, Math.hypot(...shipState.velocity))?.id : null,
      };
      cabinCharacter = null;
      lastMarkers = null;
      place(session.player, session.movement.motion, session.movement.contextId, session.movement.frameId, continuing);
    },
    exit() {
      camera.flushPreferences();
      active = false;
      hoverPending = false;
      hover(null);
      canvas.classList.remove("game-cursor");
      canvas.style.removeProperty("--game-cursor");
      autorun = toggleAutorun = false;
      dragging = false;
      fingers.clear();
      mouseButtons = 0;
      // The prompt goes with the scene: the helm's HUD shares its layer.
      updatePrompt();
      view.setScene(null);
      view.clear();
    },
    message(op, d) {
      switch (op as keyof ServerEvents) {
        case "entity_motion":
          replicate("entity_motion", d);
          return true;
        case "entity_enter": case "entity_update": case "entity_leave":
          if (landings.arrive({ op, d } as Held, performance.now())) replicate(op as keyof ServerEvents, d);
          return false;
        case "phase_shift": {
          const { sourceId, movement, reason } = d as ServerEvents["phase_shift"];
          const before = replica.entities.get(sourceId)?.motion.position;
          if (before && reason === "TELEPORT") view.phaseShift(sourceId, before, movement.motion.position);
          if (sourceId === selfId) {
            prediction.reset(movement, stepZone(movement.frameId));
            motionAsOf = movement.asOf;
          }
          replicate("phase_shift", d);
          return false;
        }
        case "player_placed": {
          const placed = d as ServerEvents["player_placed"];
          place(placed.entity, placed.movement.motion, placed.movement.contextId, placed.movement.frameId);
          if (placed.reason === "RESPAWN") view.respawned(placed.movement.motion.position, `respawn:${placed.movement.asOf}`);
          return false;
        }
        case "motion_ack": {
          const ack = d as ServerEvents["motion_ack"];
          const outcome = prediction.ack(ack, performance.now());
          if (outcome !== "IGNORED") motionAsOf = ack.asOf;
          if (outcome === "RESYNC") host.send("state_request", {});
          return true;
        }
        case "action_start": {
          const { sourceId, action } = d as ServerEvents["action_start"];
          casts.set(sourceId, action);
          if (showsAt(action.abilityId, "START")) view.utility(sourceId, action, "START");
          // A captain's own ability with an area shows its ground too (an instant's lands as it is cast).
          if (sourceId !== selfId || action.shape) view.telegraph(sourceId, action, host.now());
          if (action.shape && action.endAt <= action.startAt && replica.entities.get(sourceId)?.kind === "PLAYER") view.attack(sourceId, action);
          // A charge resets any earlier one of theirs whose end went unheard (it ended out of the viewer's range).
          if (action.endAt > action.startAt && !action.mobile && replica.entities.get(sourceId)?.kind === "PLAYER" && sourceId !== selfId) {
            view.charging(sourceId, null);
            view.charging(sourceId, Math.max(0, action.endAt - host.now()) / 1000, action.channel);
          }
          return false;
        }
        case "action_end": {
          const { sourceId, actionId, outcome } = d as ServerEvents["action_end"];
          const cast = casts.get(sourceId);
          if (cast?.actionId !== actionId) return false;
          casts.delete(sourceId);
          // An attack lands on release: its dust, jet or saw along the shape it locked at cast start.
          if (outcome === "COMPLETE" && cast.shape && ["ENEMY", "PLAYER"].includes(replica.entities.get(sourceId)?.kind ?? "")) view.attack(sourceId, cast);
          if (outcome === "COMPLETE" && showsAt(cast.abilityId, "END")) view.utility(sourceId, cast, "END");
          view.telegraph(sourceId, null, host.now());
          if (sourceId !== selfId) view.charging(sourceId, null);
          return false;
        }
        case "item_used": {
          const { sourceId, itemId } = d as ServerEvents["item_used"];
          view.use(sourceId, itemId);
          return false;
        }
        case "combat_launch": {
          const launch = d as ServerEvents["combat_launch"];
          if (replica.entities.get(launch.sourceId)?.kind === "ENEMY" || drawn(launch.actionId)) view.launch(launch);
          return false;
        }
        case "combat_hit": {
          const hit = d as CombatHit;
          combatHit(hit);
          // A blow that defeats the captain lands at once: their defeat is the whole HUD's, which never waits.
          const landsIn = hit.targetId === selfId && hit.defeated ? 0 : 1000 * hitLanding(hit, replica.entities.get(hit.sourceId));
          if (landings.arrive({ op: "combat_hit", d: hit }, performance.now(), landsIn)) replicate("combat_hit", hit);
          return false;
        }
        case "level_up":
          view.levelUp((d as ServerEvents["level_up"]).sourceId);
          return false;
        case "chat_broadcast": {
          const chat = d as ServerEvents["chat_broadcast"];
          if (chat.channel === "LOCAL" && !chat.emote) view.bubble(chat.fromId, { author: chat.fromName, text: chat.message, channel: chat.channel, until: performance.now() + SPEECH_MS });
          return false;
        }
        case "window_ships":
          view.windowShips((d as ServerEvents["window_ships"]).ships);
          return true;
        case "ship_refit": {
          const refit = d as ServerEvents["ship_refit"];
          if (decor?.shipId !== refit.shipId) return false;
          decor.interior = refit.interior;
          if (scene === "INTERIOR") view.setCabin(decor.interior);
          cabinCharacter = null;
          return false;
        }
        case "ship_state": {
          const state = d as ServerEvents["ship_state"];
          if (decor?.shipId === state.shipId) derelict = state.derelict !== null;
          return false;
        }
        default:
          return false;
      }
    },
    action(action: Action, down, repeat) {
      if (down && (action === "moveForward" || action === "moveBack")) autorun = toggleAutorun = false;
      if (action === "autorun") {
        if (down && !repeat) toggleAutorun = !toggleAutorun;
        return true;
      }
      if (action === "walk") {
        walking = toggleNext(walking, down, repeat);
        return true;
      }
      if ((scene === "INTERIOR" || scene === "ZONE") && action === "interact" && down && !repeat) {
        const target = cabinTarget();
        if (target) { workCabin(target, true); return true; }
      }
      if (action === "interact" && !down && scene === "INTERIOR") view.helmWorking(false);
      if (action === "jump") {
        if (down && !repeat) jumpBuffer = JUMP_BUFFER_S;
        return true;
      }
      return ["moveForward", "moveBack", "strafeLeft", "strafeRight", "turnLeft", "turnRight"].includes(action);
    },
    frame(dt, time, serverNow) {
      if (!active) return;
      // The frame's clock, as the HUD's numbers read it, so a hit's Shields and its number land in the same frame.
      for (const held of landings.due(time)) reported(() => replicate(held.op, held.d));
      // A pointer resting on the canvas is picked again each frame; one that moved this frame was picked on its move.
      hover(hoverPending && !pickedOnMove ? view.pick(hoverX, hoverY) : hovered);
      pickedOnMove = false;
      const speed = walk(dt, time);
      camera.follow(dt, speed, settings.cameraAdjust);
      cpuTimer.set("animationScene");
      // The contact the player talks to turns to face them; no other turns to a player passing by.
      view.talk(hud.talkingTo());
      for (const id of replica.remotes()) {
        const motion = replica.motionAt(id, serverNow);
        if (motion) view.updateActor(id, motion, dt, undefined, undefined, undefined, serverNow);
      }
      const visual = prediction.visual(dt);
      const target = hud.target(), targetEntity = target ? replica.entities.get(target) : undefined;
      // The charge-up starts with the HUD's cast bar, on the press, from its guess: the rig and the charge effect are drawn
      // from the guessed cast until the server's own replaces it (same ability and kind, so nothing restarts), and a
      // refusal takes the guess away like a cancellation, without a discharge.
      const self = selfId ? replica.entities.get(selfId) : undefined;
      const cast = scene === "ZONE" ? hud.combat()?.cast ?? null : null;
      const guessed = self && !self.cast ? cast : null;
      if (self && guessed !== imposed) {
        imposed = guessed;
        view.setActor(guessed ? { ...self, cast: guessed } : self, true);
      }
      if (selfId) {
        view.charging(selfId, cast && !cast.mobile && cast.endAt > cast.startAt ? Math.max(0, cast.endAt - serverNow) / 1000 : null, cast?.channel);
        view.updateActor(selfId, visual, dt, !!targetEntity?.hostile, !turnKeys, motionAsOf, serverNow);
      }
      cpuTimer.set("hud");
      if (scene === "ZONE") {
        const character = host.character();
        if (character && character !== doneCharacter) {
          view.setWorkDone(doneObjects(character));
          view.setQuests(character);
          doneCharacter = character;
        }
        // Leaving, the marks stand as they were until the black is down: the HUD lets go of the zone's quests at
        // `shard_changed`, while the beam out still plays. The place arrived at shows its own at once.
        const markers = host.leaving() && lastMarkers ? lastMarkers : hud.markers();
        host.map.update(visual.position, camera.facing, markers);
        if (time - lastMap >= MAP_MS) {
          const pings = hud.pings();
          host.map.pings(pings);
          view.setPings(pings);
          if (markers !== lastMarkers) {
            view.setObjectives(markers);
            view.setEligibleObjectives(hud.eligibleObjectives());
          }
          lastMarkers = markers;
          lastMap = time;
        }
      }
      if (scene === "INTERIOR" && decor) {
        const character = host.character(), markers = hud.markers();
        if (character !== cabinCharacter || markers !== lastMarkers) {
          view.setObjectives(cabinObjectiveMarkers(character, cabinOf(decor.interior), questPlace));
          cabinCharacter = character;
          lastMarkers = markers;
        }
      }
      updatePrompt();
      cpuTimer.set("animationScene");
      const framed = camera.frame(visual.position, view.framing(dt, serverNow), dt);
      framedPose = framed;
      const eye = view.render({ position: visual.position, camera: framed, dt, time, serverNow });
      // Project combat text with the camera just drawn, as the view's nameplates do.
      cpuTimer.set("hud");
      hud.frame(time);
      trace?.push({ t: time, facing: camera.facing, yaw: camera.yaw, pitch: camera.pitch, zoom: camera.zoom, boom: camera.reach, feet: [...visual.position], eye: [...eye], input: { ...traced } });
      traced.look = 0;
    },
  };
}
