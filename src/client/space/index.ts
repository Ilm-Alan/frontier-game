// The HELM scene: flying your ship in a star system. The scene manager (src/client/scenes/)
// mounts it whenever the player takes a helm. It flies its own ship with the shared flight model (fixed 1/120 s steps)
// and reports it to the system shard, which takes or refuses each report; interpolates everyone else's ships, and draws open space
// through Engine's floating origin: Sol's sky, stations, rocks and wrecks, ships, speed dust and engine glow, behind a
// chase camera that looks along the nose. Over it: the flight HUD, the target HUD and the star map; in the HUD's panel
// dock beside the character, bags and quest log (hud/index.ts dockPanel), the same transporter used on the ground.
//
// Flight: held accelerate and brake, keys for pitch, yaw and roll fly the ship. Either mouse button's drag is free look:
// it turns the camera about the ship and never the ship, and it eases back by Adjust ship camera (helm-camera.ts). Clicks
// use the ground's select/attack/menu roles. Tab cycles marked enemies and rocks (targets.ts).
// 1 starts the guns' auto at the target; 2+ use ship abilities. A hostile ability pressed without a target takes what Tab would. The shard
// fires and decides every hit; each `space_bolt` (yours too) is flown here to its target's live position and sparks
// there. Mining (Mine): target a rock, 1; the live broken set hides broken rocks and keeps them out of
// the flight world; the fragments drift as SALVAGE entities until a ship scoops them.
import type { Camera } from "../../engine/lighting";
import { TOUCH_SLOP, type LongPress } from "../input/touch";
import { SOL_SKY } from "../../shared/space";
import { fieldOfView, HELM_FOV_DEGREES } from "../../shared/camera";
import { CONTENT, HELM_ABILITIES, SHIP_STOCK } from "../../shared/content";
import {
  add, cloneState, cross, distance, dot, forwardOf, IDLE_INPUT, length, lookRotation,
  normalize, posePart, rightOf, rotate, scale, speedOf, sub, upOf,
  type Collider, type FlightInput, type FlightState, type FlightStats, type Quat, type Vec3,
} from "../../shared/flight";
import { blocked, GUNNERY, gunsBlock, nextShotAfter, offCone, rockSolidAt, volleyMount } from "../../shared/gunnery";
import { helmAbilityRefusal, helmRefusal } from "../../shared/helm-press";
import { enemyOnly } from "../../shared/ship-abilities";
import { dockedAt, dockZoneAt, shipStopped } from "../../shared/dock";
import { boundaryDistance, boundaryGap } from "../../shared/space-boundary";
import { hullBound } from "../../shared/enemy-hull";
import type { BodyShape } from "./fight-fx";
import { MINE, mineableName, rockSolid, SOL_MINEABLES } from "../../shared/mining";
import { type AbilitySlotView, type CharacterView, type Entity, type ServerEvents, type SessionReady, type ShipStateEvent, type SpaceSession } from "../../shared/protocol";
import { SOL, systemWorld, localPoseUp, type Station, type WarpAnchor } from "../../shared/space";
import { SPACE_UP, spaceAttitude, type SpaceAttitude } from "../../shared/space-navigation";
import { FlightSamples, Pilot } from "../../shared/pilot";
import { flightPathJumped, flightPathPeak, flightPathState, type FlightPathRide } from "../../shared/flight-path";
import { RollPilot, rideRollOf } from "../../shared/ride-roll";
import { inFatigueSpace, regionOf, SOL_REGION_EDGES } from "../../shared/deep-space";
import { quickWarpRefusal, warpAtMaxSpeed, warpFlightRefusal, warpTarget } from "../../shared/warp";
import { resolveNavigationTarget, type NavigationTarget, type NavigationDestination } from "../../shared/waypoint";
import { hullRadius, SOL_TRAFFIC, TrafficScratch, trafficInterest, trafficPose, vehicleParts, type TrafficSchedule } from "../../shared/traffic";
import { nowhere, TransporterPanel } from "../hud/transporter";
import { nextTarget } from "../hud/targeting";
import { clickRole, type ClickRole } from "../hud/interaction";
import { getTooltip } from "../hud/tooltip";
import { rankMark } from "../hud/marks";
import { GAME_CURSORS, type GameCursor } from "../ui/cursors";
import { FLIGHT_ABILITY_ACTIONS, type Action } from "../input/bindings";
import { currentDisplay } from "../input/display";
import { ExteriorReplica } from "./exterior-replica";
import { PoseCorrection } from "../net/correction";
import type { Scene, SceneContext } from "../scenes/context";
import { HelmCamera } from "./helm-camera";
import { LOOK_PER_PIXEL, MOUSELOOK, mouselookKeys, MouselookSteer, type Steer } from "./mouselook";
import { helmTrace, type HelmTraceSample } from "./helm-trace";
import { createFlightHud, frameHalf, HELM_PROMPTS, type HudMarker } from "./hud";
import { createFlightEffects, flightShake, type EngineShip } from "./effects";
import { viewGauge } from "./fight";
import { oreHue } from "./mining";
import { createMiningFx, type DrawnBolt, type DrawnFragment } from "./mining-fx";
import { createArcadeStage, type ArcadeShow } from "./arcade-stage";
import { createScenery, type Scenery } from "./scenery";
import type { FieldViewState } from "./field-view";
import { CollisionOverlay, type CollisionOverlayOptions, type CollisionOverlayState } from "./collision-overlay";
import { CHASE_BOOM, chaseScale, createShipModels, type ShipPose } from "./ships";
import { ShipBank } from "./bank";
import { ChaseBoom } from "./chase-boom";
import { createStarMap } from "./starmap";
import { createCombat } from "./combat";
import { createRaceClient } from "./race-client";
import { questGuides, questMarkers, questRings } from "./quest-client";
import { say, type Said } from "../../shared/copy";
import { helmNotice, HELM_PRESS, REFUSALS, warpRefusal } from "../../shared/refusals";
import { targetOrder } from "./targets";
import { createTargetHud, type TargetBar, type TargetView } from "./target-hud";
import { createSpeech, SPEECH_MS } from "../view/speech";
import { STACK_TIER, stackIndex } from "../view/markers";
import { cpuTimer } from "../cpu-timing";
import { helmHudShown, helmTargetShown, setCover } from "../visibility";
import { spaceMarkers, type NavigationGuide, type RockPlate } from "./markers";
import type { CourseRings } from "./race";
import { pickSpaceObject, spaceInteraction, type SpaceObject } from "./interaction";

/**
 * The chase camera: on the boom (ships.ts CHASE_BOOM, the Wayfarer's, scaled for a hull by chaseScale), looking straight
 * along the nose, so the screen's centre is the heading: what lies there far off is on the nose (Warp's aim). The boom
 * stands as high as keeps the Wayfarer, seen that much from above, clear of the flight panel below her.
 * It is rigidly behind the ship, taking its whole attitude (pitch, turn and roll: there is no level to hold it to), but
 * never the hull's cosmetic bank (bank.ts), which would swing the whole world with every tap of a turn key.
 * The boom and field of view are fixed for the hull, without velocity lag, speed widening or camera springs.
 * The whole boom stays clear of stations, rocks and other ships, `clearance` short of their near face
 * (conservative near-plane corner clearance). Retraction is immediate; only collision-shortened boom length
 * recovers gradually, so passing a far face or leaving an edge cannot pop the camera back to its full distance.
 */
const CHASE = { near: 0.3, clearance: 0.75 } as const;
/**
 * The camera drags' turn: radians a pixel at sensitivity 1, and how far free look may tilt up or down. Free look
 * eases back behind the attitude by the ground's swing (scenes/follow-camera.ts FollowSwing), with its release grace.
 */
const ORBIT = { perPixel: LOOK_PER_PIXEL, pitchMax: 1.2 } as const;
/** A press that moves less than this (CSS px) before it is let go is a click (as on the ground). */
const CLICK_PIXELS = 5;
/** A bolt whose target is not here flies straight for this long (s of its speed) and goes; a missile turns at this rate (1/s). */
const BOLT = { seconds: 3, missileTurn: 3.5 } as const;
/** A missile's landing on a rock: a burst this many metres across. */
const MISSILE_BURST = 1.6;
/** A rock's break is heard within this many metres. */
const BREAK_HEARD = 3000;
/** Nearer ships' speech draws over farther ones within this many metres of the eye. */
const SPEECH_DEPTH = 500;

/**
 * A bolt or missile the shard reported (`space_bolt`), in flight: from `shipId` toward `targetId` at `speed`, drawn as
 * `kind`; `travelled` of its `range` (the end of a bolt whose target is not here). `key`: its sound's (a missile's
 * rocket rides it, audio.ts `carry`).
 */
interface Bolt { key: string; shipId: string; kind: DrawnBolt["kind"]; targetId: string | null; position: Vec3; velocity: Vec3; speed: number; travelled: number; range: number }
interface FrameShip extends EngineShip {
  cargo: ShipPose["cargo"]; position: Vec3; orientation: Quat; entity: Entity | null;
  derelict: boolean;
}
type PeerEntity = Entity & { ship: NonNullable<Entity["ship"]> };
interface PeerFrameShip extends FrameShip { entity: PeerEntity; bank: ShipBank }

function isPeerShip(entity: Entity): entity is PeerEntity {
  return entity.kind === "SHIP" && !!entity.ship;
}

function createFrameShip(): FrameShip {
  return { id: "", hull: "", cargo: null, position: [0, 0, 0], orientation: [0, 0, 0, 1], entity: null, power: 0, turn: 0, warping: false, derelict: false };
}

/** The active pointer press: either button's drag is free look; a click uses its ground interaction role. A finger's is `slop` px before it is a drag. */
interface Press { id: number; x0: number; y0: number; x: number; y: number; moved: boolean; slop: number }
/** The keys' turn axes, each in [−1, 1]. */
interface Steering { pitch: number; yaw: number; roll: number }
/** Dev hooks for the shot tools (`window.frontierDev.space`). */
export interface SpaceDevHooks {
  camera(c: { eye: Vec3; target: Vec3; up?: Vec3; fovY?: number; near?: number } | null): void;
  pose(p: { position?: Vec3; waypointId?: string; forward?: Vec3; speed?: number }): void;
  starMap(open: boolean): void;
  hud(on: boolean): void;
  /** Holds the projected-ring clock for matched stills; omit seconds to resume. */
  rings(seconds?: number): void;
  /** Holds the civilian schedule clock (gateway seconds) for staged traffic stills; omit to resume. */
  traffic(seconds?: number): void;
  /** Matched performance captures: civilian evaluation/submission, landmark rendering, the booster's breakup, the stations' moving parts and lamps, and the fields' pieces only; omit to inspect. */
  activity(options?: { traffic?: boolean; landmarks?: boolean; debris?: boolean; motion?: boolean; fields?: boolean }): { traffic: boolean; landmarks: boolean; debris: boolean | null; motion: boolean | null; fields: FieldViewState | null; civilians: number; landmarkInstances: { enabled: boolean; placed: number; visible: number } | null };
  /** Developer X-ray of nearby pilot-world solids; disabled by default, removed on leaving flight. */
  collisions(options?: CollisionOverlayOptions): CollisionOverlayState;
  /** The real predicted flight and gameplay camera, for route-capture provenance; `at` is server time now and
 * `trafficEpochMs` the civilians' schedule epoch, so a scenario can meet a lane. */
  flight(): { position: Vec3; velocity: Vec3; mode: string; eye: Vec3 | null; rotation: Quat | null; at: number; trafficEpochMs: number } | null;
  /** Native exterior camera and resident evidence for matched cabin/helm shots. Detached from live render state. */
  exterior(): { camera: Camera; focus: Vec3; at: number; window: boolean; origin: Vec3; residents: number; visible: number } | null;
  /** Read-only travel evidence: the last rendered pose/clock and the most recent authoritative tick. */
  travel(): { state: FlightState; flightPath: ShipStateEvent["flightPath"]; at: number; authoritativeAt: number; candidateId: string | null; readiness: string; orbit: { yaw: number; pitch: number } } | null;
  /** Picks an area's exact navigation anchor, as the star map does. */
  course(target: NavigationTarget | null): void;
  /** Detached read-only evidence of the selected target and its resolved destination. */
  navigation(): { target: NavigationTarget | null; destination: NavigationDestination | null };
  /** The last drawn frame's helm markers with their world positions, selected state and whether they stand on screen. */
  markers(): { id: string; name: string; kind: HudMarker["kind"]; position: Vec3; selected: boolean; onScreen: boolean }[];
  /** Targets `id` (a rock's mining id, an enemy's or ship's entity id), as a click does; null clears it. */
  select(id: string | null): void;
  /** Switches the guns' auto on at the target (as 1 does) or off. */
  guns(on: boolean): void;
  /** Uses the ability on bar slot `slot` (1–8), as its key does. */
  ability(slot: number): void;
  /** Where a world point draws, in CSS px (null off screen): scenarios point the mouse at ships. */
  project(position: Vec3): { x: number; y: number } | null;
  /** Holds normal accelerate/brake controls until this throttle target is reached; never places the ship. */
  throttle(value: number): void;
  /** Scripted turn axes in [−1, 1] (as the turn and pitch keys), or null to hand them back to the keys. */
  steer(yaw: number | null, pitch?: number): void;
  /**
 * Orbits the camera `yaw` and `pitch` radians about the ship, as an orbiting drag would: held there (`held`, the
 * default; (0, 0) hands it back), or let go there, as a drag's release, to follow the Follow setting.
 */
  orbit(yaw: number, pitch: number, held?: boolean): void;
  /** Holds the last drawn frame (the scene stops stepping and drawing) so a shot captures that exact moment. */
  freeze(on: boolean): void;
  /**
 * Puts the camera close by entity `id` (an enemy), looking at it, or `behind` it looking past it at your
 * ship, or `from` that offset off it (metres, the system's axes) looking at it; null hands back the chase camera.
 */
  watch(id: string | null, behind?: boolean, from?: Vec3): void;
  /** Starts a fresh trace of every drawn frame (the `helm-follow-*` scenarios), or stops it; what it recorded (helm-trace.ts). */
  trace(on: boolean): readonly HelmTraceSample[];
}
/**
 * The helm as its last drawn frame left it, for the tutorial: speed, the step Quick Warp waits on (`SLOW` under full
 * speed, null on a ride, at a derelict or wherever it would be refused) and the station whose docking zone the ship is in.
 */
export interface HelmReadout {
  speed: number;
  quickWarp: "SLOW" | "READY" | null;
  warping: boolean;
  dock: { station: string; stopped: boolean } | null;
}
export interface SpaceScene extends Scene {
  /** Builds exterior residents behind the arrival cover, including scenery's complete dependency set. */
  prepare(): Promise<void>;
  /** Observe transport arrival before scene-loading queues, in estimated server milliseconds. */
  received(stampedAt: number, serverNow: number): void;
  /** Releases presentation listeners and dock ownership before rebuilding graphics. Call after exit. */
  dispose(): void;
  /** Mounts or hides the same exterior residents behind a cabin's local view. */
  cabin(snapshot: SessionReady | null): void;
  /** Borrowed continuous ship presentation, using the helm's authoritative-input predictor and correction policy. */
  cabinPose(dt: number, serverNow: number): Pick<FlightState, "position" | "orientation" | "velocity"> | null;
  /** Draws the real exterior from the cabin eye before its local geometry and lighting. */
  drawCabin(ship: CabinExteriorShip, camera: Camera, dt: number, serverNow: number): void;
  /**
   * Draws the cabin arcade's stage (arcade-stage.ts) for `show` above the ship instead of the cabin; false when there is
   * no show or its models are still loading, and the cabin draws as ever.
   */
  drawArcade(ship: CabinExteriorShip, show: ArcadeShow | null, dt: number, serverNow: number): boolean;
  /** The captain's own controls are live: at the helm, not on a ride, a derelict's, nor with another captain flying. */
  readonly flying: boolean;
  /** The helm's camera as the last frame drew it; null before a frame (a feedback report reads it). */
  readonly view: { readonly eye: Vec3; readonly rotation: Quat } | null;
  /** Writes the own ship's rendered world position, not its authoritative or uncorrected predictor pose. */
  ownPosition(out: Vec3): boolean;
  /** Projects a world point with the last drawn helm camera into viewport CSS pixels. */
  project(position: Vec3, out: { x: number; y: number }): boolean;
  /**
   * Where combat text over `id` (a captain: their ship) stands, viewport CSS px: atop its plate, or a little over the
   * ship when it wears none (your own); false off screen or gone.
   */
  floatAnchor(id: string, out: { x: number; y: number }): boolean;
  /** Esc with nothing open at the helm: clears the selected target and stops its guns. False when there was none. */
  clearTarget(): boolean;
  /** Select a ship by the same path as a click on it. */
  select(id: string): void;
  /** Targets your own ship (F1, a click on its frame). A hostile ability pressed then takes what Tab would instead. */
  selectSelf(): void;
  /**
 * The star map from the cabin (the map key reads the place): `open` or toggled, the ship drawn
 * where it lies with the places `discovered` so far; it holds still until the next open.
 */
  cabinStarMap(open: boolean | undefined, ship: { readonly position: Readonly<Vec3>; readonly orientation: Readonly<Quat>; readonly velocity: Readonly<Vec3> } | null, discovered: readonly string[]): void;
  /** Browse the star chart at the station corresponding to a ground zone. */
  groundStarMap(zoneId: string): void;
  /** Explicit character identity for browser-local chart zoom, independent of the current ship or pilot. */
  setCharacter(characterId: string | null): void;
  /** Account/session boundary: discard chart state and discoveries. */
  resetMap(): void;
  /** Whether the star map is open (at the helm or from the cabin). */
  readonly starMapOpen: boolean;
  /** The helm's last drawn readout; null away from the helm or before its HUD has drawn. */
  readonly helm: HelmReadout | null;
}

interface CabinExteriorShip { position: Readonly<Vec3>; orientation: Readonly<Quat>; velocity: Readonly<Vec3> }
export function createSpaceScene(ctx: SceneContext, mapActions: {
  groundMap(): string | null;
  switchMap(): void;
  changed(open: boolean): void;
}): SpaceScene {
  const hud = createFlightHud(ctx.layer, {
    interact: () => action("interact", true, false),
  });
  hud.show(false);
  /** Selection and its cached resolution remain independent of any physical interaction. */
  let course: NavigationTarget | null = null;
  let destination: NavigationDestination | null = null;
  const discovered = new Set<string>();
  /** Proximity hysteresis and the rocks' plates belong to this helm session, never the shared marker registry. */
  const visibleMarkers = new Set<string>(), rockPlates = { at: -Infinity, rocks: new Map<string, RockPlate>() };
  const map = createStarMap(ctx.layer, {
    ...mapActions,
    select(id) {
      setCourse(id);
    },
  });
  const ships = createShipModels(ctx, "SPACE");
  ships.visible(false);
  let scenery: Scenery | null = null;
  let cabinActive = false;
  const cabinEye: Vec3 = [0, 0, 0], cabinDirection: Vec3 = [0, 0, 0], cabinUp: Vec3 = [0, 0, 0];
  const cabinRotation: Quat = [0, 0, 0, 1];
  const replica = new ExteriorReplica();

  // ---- own ship ----
  let session: SpaceSession | null = null;
  let trafficSchedule: TrafficSchedule = { epochMs: 0, vehicles: [] };
  let trafficSeconds: number | null = null;
  let trafficEnabled = true, landmarksEnabled = true, civilianCount = 0;
  let stats: FlightStats | null = null;
  let state: FlightState | null = null;
  /** Your own flight, reported as flown; a ship you don't fly follows the shard's state. */
  let pilot: Pilot | null = null;
  /** Only while on a committed ride: the pilot's roll, the one control the ride leaves them. */
  let rollPilot: RollPilot | null = null;
  let authoritativeAt = 0, inputFrame = 0, actionMask = 0;
  const samples = new FlightSamples();
  /** The attitude of the latest ship_state, for the trace. */
  let serverOrientation: Quat | null = null;
  /** The controls flown from the last report on. */
  let predictedInput: FlightInput = { ...IDLE_INPUT };
  const correction = new PoseCorrection();
  const bank = new ShipBank();
  const cabinPresentation = { position: [0, 0, 0] as Vec3, orientation: [0, 0, 0, 1] as Quat, velocity: [0, 0, 0] as Vec3 };
  /** Bursty socket delivery requires one rebase, not one replay per queued server tick. */
  let pendingState: ShipStateEvent | null = null;
  let flightPath: ShipStateEvent["flightPath"] = null;
  /** Destroyed: when your frozen derelict is towed home (server ms); null while it flies. */
  let derelict: number | null = null;
  /** The warpStart command awaiting its result. */
  let warpStartSeq = 0;
  /** The helm_leave awaiting its result, held through an acceptance until the scene is left: the controls are dropped meanwhile. */
  let leaveSeq = 0;
  let inCombat = false;
  let drawnRotation: Quat = [0, 0, 0, 1];
  let travelState: FlightState | null = null, travelAt = 0;
  let impact = 0;

  // ---- mining ----
  /** Rocks broken now: the scenery hides them, and the flight world (read live) leaves them out. */
  const broken = new Set<string>();
  /** Rocks tapped by a pilot outside your party (`rock_taps`): greyed in the target frame. */
  let foreignRocks = new Set<string>();
  const world = systemWorld(SOL, broken);
  let collisionOverlay: CollisionOverlay | null = null;
  function clearCollisionOverlay() {
    collisionOverlay?.dispose();
    collisionOverlay = null;
  }
  /** Authoritative rock health, including damage dealt by other pilots. */
  const rockHealth = new Map<string, number>();
  /**
   * The session snapshot the ship's state was taken from (`seed`). Taking or leaving the helm is a camera switch that
   * re-enters with the same snapshot, which by then is older than what the shard has sent since: only a new one reseeds.
   */
  let seededFrom: SpaceSession | null = null;
  /** The character as the shard last sent it, for quest guidance. */
  let character: CharacterView | null = null;
  let transporterAt: Station | null = null;
  /** The pad key's request, until the server answers: it beamed, refused, or sent the list to open. */
  let transportAsk = 0;
  const transporter = new TransporterPanel(destination => ctx.travel(destination), () => openTransporter(null),
    destination => ctx.prepareTravel(destination), () => selfId);
  const stationDock = ctx.dockPanel(transporter.root);
  const bolts: Bolt[] = [];
  /** The last authoritative ship state tick and the scene's stepped effect clock. */
  let shakeTick = 0, effectSeconds = 0;
  const miningFx = createMiningFx(ctx);
  const arcadeStage = createArcadeStage(ctx, miningFx);
  // Aboard, the ship's frame only reads: nothing is targeted from the cabin.
  const combat = createCombat(ctx, { replica, miningFx, impact: k => { impact = Math.max(impact, k); }, selectSelf: () => { if (session && active) retarget(session.ship.id); } });
  const race = createRaceClient(ctx);
  const questCourses: CourseRings[] = [];
  /** The transporter works only from your own ship. */
  let selfId: string | null = null;

  // ---- targeting, guns and abilities ----
  /** The combat target: a rock's mining id, or an enemy's or ship's entity id. */
  let target: string | null = null;
  /** The target the guns' auto runs at (the shard's `space_auto`), null while off. */
  let auto: string | null = null;
  /** Pending local target/cancel intent takes precedence over older server replies. */
  let autoRequest: { seq: number; target: string | null } | null = null;
  let abilities: AbilitySlotView[] = [];
  /** Ship action commands awaiting their result, identified by their unified bar slot. */
  const pending = new Map<number, number>();
  /** The first gun shot a press showed at once (flash and report): the shard's own bolt for it is neither flashed nor heard again. */
  let shotAhead: { seq: number; target: string; before: number } | null = null;
  /** Server ms of the last own gun shot seen or shown, and the mount it left from. */
  let lastGunAt = -Infinity, lastMount = 0;
  /** The cooldown an ability command shows from its press until its result, by command. */
  const cooldownAhead = new Map<number, { slot: number; readyAt: number }>();
  /** A volley's launch shown at the press: its rocket loops (one per missile) until the shard's missiles take them over. */
  let volleyAhead: { seq: number; target: string; rockets: { key: string; position: Vec3; velocity: Vec3 }[] } | null = null;
  const targetHud = createTargetHud(ctx.layer, {
    ability: useAbility, hover: (element, tip) => stationDock.hover(element, tip),
    menu: at => captainMenu(target, at),
  });
  targetHud.show(false);

  // ---- input ----
  let frozen = false;
  /** The entity a shot's camera looks at close up (SpaceDevHooks.watch). */
  let watched: { id: string; behind: boolean; from?: Vec3 } | null = null;
  let steering: Steering = { pitch: 0, yaw: 0, roll: 0 };
  let press: Press | null = null;
  const pointer = { x: 0, y: 0, over: false };
  const tooltip = getTooltip();
  let cursor: GameCursor = "default";
  const pointerDirection: Vec3 = [0, 0, 1];
  const objects = new Map<string, SpaceObject>();
  const pickObjects: SpaceObject[] = [];
  const fixedObjects: SpaceObject[] = [];
  for (const mineable of SOL_MINEABLES.values()) fixedObjects.push({
    id: mineable.rock.id, kind: "MINEABLE", name: mineableName(mineable), level: mineable.level,
    position: mineable.rock.position, radius: rockSolid(mineable.rock), mineable,
  });
  /** Scripted turn axes for review captures. */
  let devStick: { yaw: number; pitch: number } | null = null;
  /** Capture tools request the same held accelerate/brake controls as the keyboard, not a client pose. */
  let devThrottle: number | null = null;
  /**
 * The helm's camera (helm-camera.ts), whether a shot holds free look where it is, and whether another captain has
 * the helm.
 */
  const camera = new HelmCamera(ORBIT.pitchMax);
  let devOrbit = false, otherFlies = false;
  const orbitNow = { yaw: 0, pitch: 0 };
  /** The keys' turn as of the last input, for the trace, and whether the last frame rebased on a ship_state (and its ack). */
  let keysNow: Steering = { pitch: 0, yaw: 0, roll: 0 };
  let reconciled = false, lastAck = 0;
  let active = false;

  // ---- camera ----
  /** The view's vertical field of view (rad) on a `width` × `height` screen: hand flight, acceleration and Warp all frame alike. */
  const helmFov = (width: number, height: number) => fieldOfView(HELM_FOV_DEGREES, width / Math.max(1, height)) * Math.PI / 180;
  /** The last drawn view, for clicks and Tab: the eye, its rotation and the viewport (CSS px). */
  let lastView: { eye: Vec3; rotation: Quat; w: number; h: number } | null = null;
  const drawnView = { eye: [0, 0, 0] as Vec3, rotation: [0, 0, 0, 1] as Quat, w: 0, h: 0 };
  const css = { w: 0, h: 0 };
  const projectDelta: Vec3 = [0, 0, 0], projectRotation: Quat = [0, 0, 0, 1];
  const hudProjection = { ahead: false, x: 0, y: 0, dx: 0, dy: 0 };
  /** A world point in viewport CSS px by the last drawn helm camera; false behind it or off screen. */
  function projectToHud(position: readonly number[], out: { x: number; y: number }): boolean {
    if (!active || !lastView) return false;
    const point = project(position, lastView.eye, lastView.rotation, lastView.w, lastView.h, hudProjection);
    if (!point.ahead || point.x < 0 || point.x > lastView.w || point.y < 0 || point.y > lastView.h) return false;
    out.x = point.x; out.y = point.y;
    return true;
  }
  /** Combat text over a ship with no plate (your own) stands this far (m) over its middle. */
  const FLOAT_LIFT = 2.1;
  const floatAt: Vec3 = [0, 0, 0];
  const ownFrameShip = createFrameShip();
  const peerShips = new Map<string, PeerFrameShip>(), poses: PeerFrameShip[] = [];
  const civilians: FrameShip[] = [], frameShips: FrameShip[] = [], combatShips: FrameShip[] = [];
  const civilianPool = new Map<string, { scratch: TrafficScratch; ship: FrameShip }>();
  const fragments: DrawnFragment[] = [], fragmentPool: DrawnFragment[] = [];
  const effectsView = { position: [0, 0, 0] as Vec3, eye: drawnView.eye, rotation: drawnView.rotation, fovY: HELM_FOV_DEGREES * Math.PI / 180, seconds: 0, velocity: [0, 0, 0] as Vec3, warping: false };
  const cameraAxis: Vec3 = [0, 0, 0], boom: Vec3 = [0, 0, 0], cameraOffset: Vec3 = [0, 0, 0];
  const engineCamera: Camera = { eye: [0, 0, 0], target: [0, 0, 0], up: [0, 1, 0], fovY: HELM_FOV_DEGREES * Math.PI / 180, near: CHASE.near };
  const exteriorFrame = {
    eye: [0, 0, 0] as Vec3, target: [0, 0, 0] as Vec3, up: [0, 1, 0] as Vec3, focus: [0, 0, 0] as Vec3,
    at: 0, window: false, fovY: 0, near: 0,
  };
  const watchDirection: Vec3 = [0, 0, 0], watchSide: Vec3 = [0, 0, 0], watchOffset: Vec3 = [0, 0, 0];
  const navigationNose: Vec3 = [0, 0, 0], navigationAttitude: SpaceAttitude = { heading: null, pitch: 0 };
  const navigationUp: Vec3 = [0, 1, 0];
  /** Other ships' measured hull and cargo solids, posed exactly where this frame draws them. Never our own hull. */
  const cameraShips: Collider[] = [];
  const cameraPartPool: Collider[] = [];
  const chaseBoom = new ChaseBoom(CHASE.clearance);
  let override: Parameters<SpaceDevHooks["camera"]>[0] = null;
  let hudShown = true;
  let drawnMarkers: readonly HudMarker[] = [];
  const dockReadout = { station: "", stopped: false };
  const rideReadout = { progress: 0, peak: 0 };
  const arrivalReadout = { anchorId: "", startedAt: 0, arrivesAt: 0, marked: false };
  /** `startedAt` of the ride whose planet was marked on the last frame drawn before it began; a ride joined under way has none. */
  let markedRideAt = -1;
  const helmReadout: HelmReadout = { speed: 0, quickWarp: null, warping: false, dock: null };
  let helmDrawn = false;
  const effects = createFlightEffects(ctx);
  // Speech over each speaker's ship, as on foot over their head: a projected overlay outside the scaled scene layer.
  const speechLayer = document.createElement("div");
  speechLayer.className = "sh-speech";
  document.body.append(speechLayer);
  const speech = createSpeech(speechLayer);
  const speechUp: Vec3 = [0, 0, 0], speechTop: Vec3 = [0, 0, 0];
  const speechScreen = { ahead: false, x: 0, y: 0, dx: 0, dy: 0 };

  function speakerShip(id: string, serverNow: number): FrameShip | null {
    if (id === selfId) return ownFrameShip;
    const speaker = replica.entities.get(id);
    const at = speaker ? (replica.motionAt(id, serverNow) ?? speaker.motion).position : null;
    let nearest: PeerFrameShip | null = null, apart = Infinity;
    for (const ship of poses) {
      if (ship.entity.lingering) continue;
      if (!at) {
        if (ship.entity.ship.ownerId === id) return ship;
        continue;
      }
      const gap = distance(ship.position, at);
      if (gap < apart) { apart = gap; nearest = ship; }
    }
    return nearest && apart <= (CONTENT.ships[nearest.hull]?.radius ?? 0) ? nearest : null;
  }
  /** Each speaker's bubble at its hull's top as seen (the view's up), while the HUD shows. No range gate here: the server's local-chat reach is the gate. */
  function placeSpeech(eye: Vec3, rotation: Quat, serverNow: number) {
    speech.begin();
    const now = performance.now();
    upOf(rotation, speechUp);
    for (const id of speech.speakers()) {
      const ship = hudShown && speech.speaking(id, now) ? speakerShip(id, serverNow) : null;
      if (ship) {
        const radius = CONTENT.ships[ship.hull]?.radius ?? 0;
        for (let k = 0; k < 3; k++) speechTop[k] = ship.position[k]! + speechUp[k]! * radius;
        project(speechTop, eye, rotation, css.w, css.h, speechScreen);
      }
      if (!ship || !speechScreen.ahead) { speech.hide(id); continue; }
      speech.show(id, null, speechScreen.x, speechScreen.y, stackIndex(STACK_TIER.other, distance(eye, ship.position), SPEECH_DEPTH), now);
    }
    speech.sweep(() => true);
  }

  // ---- mouse roles match ground clicks; either button's drag is free look, which stays free while input is blocked ----
  function onPointerDown(event: PointerEvent) {
    if (!active || ctx.mouselook.on || (event.button !== 0 && event.button !== 2) || press) return;
    pointer.x = event.clientX; pointer.y = event.clientY; pointer.over = true;
    tooltip.hideWorld();
    ctx.canvas.focus();
    press = { id: event.pointerId, x0: event.clientX, y0: event.clientY, x: event.clientX, y: event.clientY, moved: false,
      slop: event.pointerType === "touch" ? TOUCH_SLOP : CLICK_PIXELS };
    ctx.canvas.setPointerCapture(event.pointerId);
  }
  function onPointerMove(event: PointerEvent) {
    if (ctx.mouselook.on) { press = null; return; }
    pointer.x = event.clientX; pointer.y = event.clientY; pointer.over = true;
    if (!press) { updateHover(); return; }
    if (event.pointerId !== press.id) return;
    const dx = event.clientX - press.x, dy = event.clientY - press.y;
    press.x = event.clientX;
    press.y = event.clientY;
    press.moved ||= Math.hypot(press.x - press.x0, press.y - press.y0) >= press.slop;
    if (!press.moved) return;
    // Dragging down looks further down (Invert Y reverses it); about the camera's right a negative turn lowers the view.
    const k = ORBIT.perPixel * (ctx.settings.lookSensitivity ?? 1);
    camera.look(-dx * k, -dy * k * (ctx.settings.invertY ? -1 : 1));
  }
  /** A click at (`x`, `y`) with a button's `role`, on whatever is marked there. */
  function clickAt(x: number, y: number, role: ClickRole) {
    // Offline a click targets, or opens a captain's menu, and works nothing in the world.
    const offline = ctx.offline();
    if (!active || !(offline || !ctx.inputBlocked()) || flightPath || derelict !== null) return;
    const object = objectAt(x, y);
    if (!object) { if (role === "TARGET") retarget(null); }
    else if (object.kind === "ENEMY" || object.kind === "MINEABLE") {
      // The right click is key 1, aimed at what was clicked; the left only selects.
      if (role === "INTERACT" && !offline) useAbility(1, object.id);
      else retarget(object.id);
    } else if (object.kind === "SHIP") {
      retarget(object.id);
      if (role === "INTERACT") captainMenu(object.id, { x, y });
    }
  }
  function onPointerUp(event: PointerEvent) {
    if (!press || event.pointerId !== press.id) return;
    // A press that moved was a free-look drag; one that did not is a click, whichever button.
    const clicked = !press.moved;
    press = null;
    if (clicked) clickAt(event.clientX, event.clientY, clickRole(event.button));
    updateHover();
  }
  /** A finger held still (input/touch.ts) is the right button's click where it rests; its lift is then no click. */
  function onLongPress(event: Event) {
    const { x, y, pointerId } = (event as CustomEvent<LongPress>).detail;
    if (press?.id !== pointerId || press.moved) return;
    press.moved = true;
    clickAt(x, y, "INTERACT");
  }
  /** Auto starts only by attacking: selecting another target, or none, stops a running one. */
  function retarget(id: string | null) {
    if (id && replica.entities.get(id)?.lingering) id = null;
    if (id === target) return;
    target = id;
    if ((autoRequest ? autoRequest.target : auto) !== null) setGuns(false);
  }
  function onLostCapture() {
    press = null;
  }
  function onPointerLeave() {
    pointer.over = false;
    clearHover();
  }
  function clearHover() {
    tooltip.hideWorld();
    if (cursor !== "default") { cursor = "default"; ctx.canvas.style.setProperty("--game-cursor", GAME_CURSORS.default); }
  }
  function captainMenu(id: string | null, at: { x: number; y: number }) {
    const entity = id ? replica.entities.get(id) : undefined;
    const ship = entity?.lingering ? undefined : entity?.ship;
    if (ship && ship.ownerId !== selfId) ctx.unitMenu(ship.ownerId, ship.ownerName, at);
  }
  function attackableTarget(id: string | null): boolean {
    if (!id) return false;
    if (SOL_MINEABLES.has(id)) return !broken.has(id);
    const entity = replica.entities.get(id);
    return entity?.kind === "SPACE_ENEMY" && !entity.derelict;
  }
  /** `blocked`'s `isTarget` for target `at`: a rock's own solid is no cover for itself. */
  const coverOf = (at: { position: Vec3; rock: boolean }) => at.rock ? rockSolidAt(at.position) : () => false;
  /** What stops the guns firing at target `id` from the ship's pose now. */
  function fireBlock(id: string) {
    const at = targetAt(id);
    return !state || !at ? "OUT_OF_RANGE" as const
      : gunsBlock(state.position, forwardOf(state.orientation), at.position, at.reach(state.position), ownGuns().range, GUNNERY.cone, world, coverOf(at));
  }
  /** The flown ship's guns as its bar reads them (reach and cadence with its upgrades), stock before the bar arrives. */
  function ownGuns(): { range: number; interval: number } {
    const guns = abilities.find(a => a.kind === "GUNS");
    return guns?.kind === "GUNS" ? { range: guns.range, interval: guns.interval } : SHIP_STOCK.guns;
  }
  /** Projects `p` with the last drawn view (CSS px). */
  function seen(p: readonly number[]) {
    const v = lastView!;
    return project(p, v.eye, v.rotation, v.w, v.h);
  }
  /** Reuses descriptors while moving bodies and pickups follow their rendered, interpolated poses. */
  function collectObjects() {
    pickObjects.length = 0;
    if (!state || !session) return;
    for (const object of fixedObjects) {
      if (object.mineable && (broken.has(object.id) || boundaryDistance(state.position, object.position, 0) >= MINE.picked)) continue;
      objects.set(object.id, object);
      pickObjects.push(object);
    }
    for (const entity of replica.entities.values()) {
      if (entity.lingering || entity.id === session.ship.id || entity.kind !== "SHIP" && entity.kind !== "SPACE_ENEMY" && entity.kind !== "SALVAGE") continue;
      const body = combat.bodyAt(entity.id), motion = replica.motionAt(entity.id, ctx.now()) ?? entity.motion;
      let object = objects.get(entity.id);
      if (!object) {
        object = { id: entity.id, kind: "SHIP", name: "", position: motion.position, radius: 1 };
        objects.set(entity.id, object);
      }
      object.entity = entity; object.level = entity.level;
      object.kind = entity.derelict ? "DERELICT" : entity.kind === "SPACE_ENEMY" ? "ENEMY" : entity.kind === "SALVAGE" ? "LOOT" : "SHIP";
      object.name = entity.ship?.ownerName ?? (entity.spaceEnemy ? CONTENT.spaceEnemies[entity.spaceEnemy.enemyId]?.name : undefined) ?? entity.name;
      object.position = body?.position ?? motion.position;
      object.shape = body ?? undefined;
      object.radius = body?.bound ?? (entity.ship ? CONTENT.ships[entity.ship.hull]?.radius : undefined)
        ?? (entity.spaceEnemy ? hullBound(CONTENT.spaceEnemies[entity.spaceEnemy.enemyId]?.hull ?? [1, 1, 1]) : undefined) ?? 1;
      pickObjects.push(object);
    }
    for (const [id, object] of objects) if (object.entity && (!replica.entities.has(id) || replica.entities.get(id)?.lingering)) objects.delete(id);
  }
  function objectAt(x: number, y: number): SpaceObject | null {
    if (!lastView || !state || !session) return null;
    collectObjects();
    const marker = hud.pickMarker(x, y);
    if (marker) {
      const object = objects.get(marker.id);
      if (object && pickObjects.includes(object)) return object;
      return null;
    }
    const t = Math.tan((override?.fovY ?? helmFov(lastView.w, lastView.h)) / 2);
    pointerDirection[0] = -(x / lastView.w * 2 - 1) * t * lastView.w / lastView.h;
    pointerDirection[1] = (1 - y / lastView.h * 2) * t;
    pointerDirection[2] = 1;
    normalize(pointerDirection, pointerDirection);
    rotate(lastView.rotation, pointerDirection, pointerDirection);
    const object = pickSpaceObject(pickObjects, lastView.eye, pointerDirection, 28 * 2 * t / lastView.h, visibleMarkers);
    if (object && blocked(lastView.eye, object.position, object.shape?.reach(lastView.eye) ?? object.radius, world,
      coverOf({ position: object.position, rock: !!object.mineable }))) return null;
    return object;
  }
  function updateHover() {
    if (!active || !hudShown || !pointer.over || press?.moved || map.open || ctx.mouselook.on
      || document.elementFromPoint(pointer.x, pointer.y) !== ctx.canvas) { clearHover(); return; }
    const object = objectAt(pointer.x, pointer.y);
    if (!object || !state || !session) { clearHover(); return; }
    const interaction = spaceInteraction(object, {
      distance: boundaryDistance(state.position, object.position,
        object.kind === "ENEMY" ? object.shape?.reach(state.position) ?? object.radius : object.kind === "MINEABLE" ? object.radius : 0),
      scoopReach: session.scoopReach,
      block: attackableTarget(object.id) ? fireBlock(object.id) : null,
      tapped: object.mineable ? foreignRocks.has(object.id) : !!object.entity?.spaceEnemy?.tapped,
      owner: character ?? undefined,
    });
    tooltip.world(interaction.tip);
    if (cursor !== interaction.cursor) {
      cursor = interaction.cursor;
      ctx.canvas.style.setProperty("--game-cursor", GAME_CURSORS[cursor]);
    }
  }
  /**
   * Where target `id` is now and its shape: a whole rock (its sphere), or a body or ship placed this frame (fight-fx.ts
   * BodyShape); null when it is gone.
   */
  function targetAt(id: string): (Pick<BodyShape, "position" | "reach" | "support" | "bound"> & { rock: boolean }) | null {
    if (replica.entities.get(id)?.lingering) return null;
    const rock = SOL_MINEABLES.get(id);
    if (rock) {
      if (broken.has(id)) return null;
      const radius = rockSolid(rock.rock);
      return { position: rock.rock.position, reach: () => radius, support: () => radius, bound: radius, rock: true };
    }
    const body = combat.bodyAt(id);
    return body ? { position: body.position, reach: body.reach, support: body.support, bound: body.bound, rock: false } : null;
  }
  /** What Tab cycles, in order (targets.ts targetOrder): marked enemies and whole rocks, from the view. */
  function tabOrder(): { id: string }[] {
    if (!state || !session) return [];
    const rocks: { id: string; position: Vec3 }[] = [];
    for (const id of visibleMarkers) {
      const rock = broken.has(id) ? undefined : SOL_MINEABLES.get(id);
      if (rock) rocks.push({ id, position: rock.rock.position });
    }
    return targetOrder(replica.entities.values(), rocks, e => combat.bodyAt(e.id)?.position ?? [...e.motion.position] as Vec3,
      state.position, forwardOf(lastView?.rotation ?? state.orientation), session.ship.id, visibleMarkers);
  }
  /** Tab: the next in tabOrder after the target, wrapping. */
  function cycleTarget() {
    const next = nextTarget(tabOrder(), target);
    if (next) retarget(next);
    else ctx.warn(HELM_PRESS.NOTHING_TO_TARGET);
  }

  /** The station whose docking zone your own ship is in, outside a flight path, moving or not. */
  function ownDockZone(): Station | null {
    return derelict === null && !flightPath && state && session && session.ship.ownerId === selfId ? dockZoneAt(SOL.stations, state.position) : null;
  }
  /** The station whose docking zone your own ship has stopped in: docked. */
  function ownDock(): Station | null {
    return state && ownDockZone() ? dockedAt(SOL.stations, state.position, speedOf(state)) : null;
  }
  /** Opens the same transporter panel used on the ground with the list the server sent, or closes it when leaving range. */
  function openTransporter(at: Station | null, list?: ServerEvents["navigation"]) {
    const was = transporter.open;
    const opened = !!at && transporterAt !== at;
    transporterAt = at;
    if (opened || !at) transporter.setOpen(!!at);
    if (opened && list) transporter.update(list);
    if (transporter.open === was) return;
    ctx.audio.cue(transporter.open ? "ui_open" : "ui_close", { why: "transporter" });
    stationDock.fit();
  }

  // ---- guns and abilities ----
  function deny(text: Said<"feedback">, slot: number, why: string) {
    ctx.warn(text, why);
    targetHud.deny(slot);
  }
  /** The target the guns' auto runs at as the player last asked for it until the shard answers, else the shard's. */
  const autoShown = (): string | null => autoRequest ? autoRequest.target : auto;
  /** The bar as shown: a pressed ability's cooldown runs from the press, ahead of the shard's `readyAt`. */
  function shownAbilities(): readonly AbilitySlotView[] {
    if (!cooldownAhead.size) return abilities;
    return abilities.map(a => {
      let readyAt = a.readyAt;
      for (const ahead of cooldownAhead.values()) if (ahead.slot === a.slot) readyAt = Math.max(readyAt, ahead.readyAt);
      return readyAt === a.readyAt ? a : { ...a, readyAt };
    });
  }
  /** Why the shard would refuse this press of `slot` at `targetId`: the shared judgement of the helm's ability presses, from the ship as replicated. */
  function abilityRefusal(slot: number, targetId: string | null): string | null {
    if (!state) return null;
    const dark = helmRefusal(derelict !== null);
    if (dark) return dark;
    const ability = shownAbilities().find(a => a.slot === slot);
    const at = attackableTarget(targetId) ? targetAt(targetId!) : null, entity = targetId ? replica.entities.get(targetId) : undefined;
    const friend = friendlyTarget(targetId), friendBody = friend ? combat.bodyAt(friend) : null;
    return helmAbilityRefusal({
      ability: ability ?? null, flightPath: !!flightPath, readyAt: ability?.readyAt ?? 0, now: ctx.now(),
      from: state.position, targetId,
      target: at && { position: at.position, radius: at.reach(state.position), isTarget: coverOf(at), enemy: !at.rock, boss: entity?.rank === "BOSS" },
      friend: friendBody && { position: friendBody.position, radius: friendBody.bound, isTarget: () => false }, world,
    });
  }
  /** The friendly ship target `id` names for a friendly ability: another ship, not destroyed; null for anything else, which leaves the ability on your own. */
  function friendlyTarget(id: string | null): string | null {
    const entity = id ? replica.entities.get(id) : undefined;
    return entity?.kind === "SHIP" && !entity.lingering && !entity.derelict && id !== session?.ship.id ? id : null;
  }
  /** Sends the press, or says at once why the shard would refuse it (false). */
  function sendAbility(slot: number, targetId: string | null): boolean {
    const refusal = abilityRefusal(slot, targetId);
    if (refusal) {
      deny(helmNotice(refusal), slot, refusal);
      return false;
    }
    const wasAuto = autoShown();
    const seq = ctx.send("space_ability", { slot, target: targetId });
    if (!seq) return true;
    pending.set(seq, slot);
    if (slot === 1) autoRequest = { seq, target: targetId };
    const ability = abilities.find(a => a.slot === slot);
    if (ability) showAhead(seq, ability, targetId, wasAuto);
    return true;
  }
  /**
   * What the shared rules say the shard will do with an ability just sent, shown now and taken back at a refusal. The
   * guns switching on, with the target in range, arc and sight and the shot due (`nextShotAfter`),
   * fire their first bolt here and now: the flash and report, while the shard's bolt for it still flies from its own
   * event. Otherwise they show armed (`autoShown`). Any other ability starts its cooldown.
   */
  function showAhead(seq: number, ability: AbilitySlotView, targetId: string | null, wasAuto: string | null) {
    if (!state || !session) return;
    const now = ctx.now();
    if (ability.kind === "GUNS") {
      if (targetId === null) return;
      if (wasAuto !== null || fireBlock(targetId) !== null || now < nextShotAfter(lastGunAt, ownGuns().interval)) return;
      const mounts = CONTENT.ships[session.ship.hull]?.mounts;
      shotAhead = { seq, target: targetId, before: lastGunAt };
      lastGunAt = now;
      if (mounts) {
        lastMount = (lastMount + 1) % mounts.length;
        miningFx.muzzle(ownFrameShip, mounts[lastMount]!);
      }
      ctx.audio.cue("ship_gun", { when: 0, why: "own" });
    } else {
      cooldownAhead.set(seq, { slot: ability.slot, readyAt: now + ability.cooldownMs });
      if (ability.kind === "VOLLEY" && targetId !== null) launchAhead(seq, ability, targetId);
    }
  }
  /**
   * A volley's launch shown at the press: a flash at each missile's mount and its rocket's loop there, riding on toward
   * the target. The shard's own missile events take these loops over (and add the missiles), so they never sound twice.
   */
  function launchAhead(seq: number, ability: Extract<AbilitySlotView, { kind: "VOLLEY" }>, targetId: string) {
    const volley = HELM_ABILITIES[ability.abilityId ?? ""], mounts = session && CONTENT.ships[session.ship.hull]?.mounts;
    const aim = targetAt(targetId), speed = volley?.kind === "VOLLEY" ? volley.speed : 0;
    if (!speed) return;
    if (!aim || !state || !mounts) return;
    const rockets: { key: string; position: Vec3; velocity: Vec3 }[] = [];
    for (let i = 0; i < ability.missiles; i++) {
      const offset = volleyMount(mounts, i);
      miningFx.muzzle(ownFrameShip, offset);
      const position = add(ownFrameShip.position, rotate(ownFrameShip.orientation, offset));
      const velocity = add(scale(normalize(sub(aim.position, position)), speed), state.velocity);
      const key = `ahead:${seq}:${i}`;
      ctx.audio.cue("missile_loop", { at: position, velocity, key, loop: true, why: key });
      rockets.push({ key, position, velocity });
    }
    volleyAhead = { seq, target: targetId, rockets };
  }
  /** Moves each rocket loop shown ahead along its way until the shard's missile takes it over. */
  function flyRockets(dt: number) {
    if (!volleyAhead) return;
    for (const rocket of volleyAhead.rockets) {
      rocket.position = add(rocket.position, scale(rocket.velocity, dt));
      ctx.audio.carry(rocket.key, rocket.position);
    }
  }
  /** The volley's command is answered: its missiles are the shard's now, and any loop they did not take over ends. */
  function endVolleyAhead() {
    if (!volleyAhead) return;
    for (const rocket of volleyAhead.rockets) ctx.audio.stop(rocket.key);
    volleyAhead = null;
  }
  /** The mount a gun bolt left from: the one on the side of the hull its origin lies. */
  function mountOf(mounts: readonly Readonly<Vec3>[], origin: Vec3): number {
    const side = dot(sub(origin, ownFrameShip.position), rightOf(ownFrameShip.orientation));
    let best = 0;
    for (let i = 1; i < mounts.length; i++) if (Math.abs(-mounts[i]![0] - side) < Math.abs(-mounts[best]![0] - side)) best = i;
    return best;
  }
  /** The button starts only. Target clearing and developer controls explicitly cancel. */
  function setGuns(on: boolean) {
    if (on) useAbility(1);
    else sendAbility(1, null);
  }
  /** An ability key, or a click's press (`intended`: the enemy it was on, which a hostile ability aims at as its own acquisition would). */
  function useAbility(slot: number, intended?: string) {
    // A ride or a dead console refuses before any target is sought, as the shard judges it.
    const stopped = helmRefusal(derelict !== null) ?? (flightPath ? "IN_FLIGHT_PATH" : null);
    if (stopped) return deny(helmNotice(stopped), slot, stopped);
    const ability = abilities.find(a => a.slot === slot), hostile = ability?.target === "HOSTILE";
    // Taunt, EMP, Ion Snare and the Electronics Jammer take an enemy only, so a rock never counts or is picked for them.
    const rocksToo = !ability || !enemyOnly(ability.kind);
    const takes = (id: string | null) => attackableTarget(id) && (rocksToo || !SOL_MINEABLES.has(id!));
    if (hostile && intended && takes(intended)) retarget(intended);
    else if (hostile && !takes(target)) {
      // Takes exactly what Tab would (an enemy or, for the guns and volley, a rock), so the target frame shows what the press fires at.
      const next = nextTarget(tabOrder().filter(t => rocksToo || !SOL_MINEABLES.has(t.id)), target);
      if (!next) return deny(helmNotice("NO_TARGET"), slot, "no target");
      retarget(next);
    }
    // A friendly one goes to the friendly ship targeted, else to your own; one on yourself takes no target.
    const aim = hostile ? target : ability?.target === "FRIENDLY" ? friendlyTarget(target) : null;
    if (sendAbility(slot, aim) && ability) targetHud.pressed(slot);
  }

  // ---- bolts ----
  /**
 * Moves every bolt along this frame toward its target's live position (a missile turning onto it, a gun's bolt
 * straight at it); one that reaches it sparks there and goes. One whose target is not here flies on straight and
 * goes at its range.
 */
  function flyBolts(dt: number) {
    for (let i = bolts.length - 1; i >= 0; i--) {
      const b = bolts[i]!, step = b.speed * dt;
      const aim = b.targetId ? targetAt(b.targetId) : null;
      if (aim) {
        const to = sub(aim.position, b.position), d = length(to), gap = boundaryGap(d, aim.reach(b.position));
        if (gap <= step) {
          land(b, aim.rock, add(b.position, scale(to, gap / Math.max(d, 1e-6))));
          bolts.splice(i, 1);
          continue;
        }
        const want = scale(to, 1 / d);
        const dir = b.kind === "MISSILE" ? normalize(add(scale(b.velocity, 1 / b.speed), scale(want, 1 - Math.exp(-dt * BOLT.missileTurn)))) : want;
        b.velocity = scale(dir, b.speed);
      }
      b.position = add(b.position, scale(b.velocity, dt));
      b.travelled += step;
      if (b.kind === "MISSILE") ctx.audio.carry(b.key, b.position);
      if (b.travelled < b.range) continue;
      bolts.splice(i, 1);
      if (b.kind === "MISSILE") ctx.audio.stop(b.key);
    }
  }
  /** A bolt reached its target at `point`: a rock's spark and bite, or combat's on a body or ship; a missile's rocket ends. */
  function land(b: Bolt, rock: boolean, point: Vec3) {
    const own = b.shipId === session?.ship.id;
    if (b.kind === "MISSILE") ctx.audio.stop(b.key);
    if (!rock) return combat.landed({ key: b.key, missile: b.kind === "MISSILE", own }, b.targetId!, point);
    const m = SOL_MINEABLES.get(b.targetId!)!, hue = oreHue(m.ore);
    if (b.kind === "MISSILE") miningFx.burst(point, MISSILE_BURST, hue, `${b.key}:missile`);
    miningFx.spark(point, hue, `${b.key}:rock`);
    // Heard where it bites as it does: another ship's 4 dB down.
    ctx.audio.cue("bolt_rock", { at: point, when: 0, ...(own ? {} : { gainDb: -4 }), why: m.rock.id });
  }

  // ---- Mouselook (mouselook.ts): the camera is the mouse's alone and the ship turns after it ----
  const steer = new MouselookSteer(), steered: Steer = { pitch: 0, yaw: 0, roll: 0 };
  const mouselookOff: (() => void)[] = [];
  /** Whether the frame flies by Mouselook, the last frame's duration and its clock (s) for the steering. */
  let aiming = false, frameDt = 1 / 60, frameSeconds = 0;
  /** Takes or gives back the camera as Mouselook comes on or its conditions end (a ride, a derelict's rest, another captain). */
  function syncAim() {
    const want = active && ctx.mouselook.engaged && flightPath === null && derelict === null && !otherFlies;
    if (want === aiming) return;
    aiming = want;
    if (aiming) {
      camera.enter();
      steer.reset();
      press = null;
      clearHover();
    }
    samples.changed();
  }
  /** The mouse moved (CSS px): the camera turns at once, and the sweep is measured for the ship to follow. */
  function mouseLooked(dx: number, dy: number, seconds: number) {
    if (!aiming) return;
    // Moving right turns the view right and down looks down (Invert Y reverses it), as the ground's mouse does.
    const k = ORBIT.perPixel * (ctx.settings.lookSensitivity ?? 1), yaw = dx * k, pitch = -dy * k * (ctx.settings.invertY ? -1 : 1);
    camera.mouseTurn(yaw, pitch);
    steer.turned(seconds, yaw, pitch);
  }

  // ---- prediction ----
  const key = (a: Action) => ctx.movementHeld(a) ? 1 : 0;
  /** The keys' turn axes. */
  const keyTurn = (): Steering => ({ pitch: key("flightPitchUp") - key("flightPitchDown"), yaw: key("flightYawRight") - key("flightYawLeft"), roll: key("flightRollRight") - key("flightRollLeft") });
  const flightActions: readonly Action[] = ["flightPitchUp", "flightPitchDown", "flightYawRight", "flightYawLeft", "flightRollRight", "flightRollLeft", "flightThrottleUp", "flightThrottleDown"];
  function inputNow(): FlightInput {
    // The helm is being left: the ship is flown by no one, as the shard will have it.
    if (leaveSeq) {
      keysNow = { pitch: 0, yaw: 0, roll: 0 };
      steering = { pitch: 0, yaw: 0, roll: 0 };
      return { ...IDLE_INPUT };
    }
    // Mouselook (on, or suspended by a window: the mouse is then still and the ship holds its heading): pitch and yaw are computed
    // from where the camera looks, and the keys' pitch and yaw become the throttle and the roll (mouselookKeys), read as actions, so
    // a key held across a toggle changes meaning at once.
    const mouse = aiming && !!pilot && !!stats;
    let remap: ReturnType<typeof mouselookKeys> | null = null;
    if (mouse) {
      remap = mouselookKeys({
        pitchUp: key("flightPitchUp"), pitchDown: key("flightPitchDown"), yawLeft: key("flightYawLeft"), yawRight: key("flightYawRight"),
        rollLeft: key("flightRollLeft"), rollRight: key("flightRollRight"), throttleUp: key("flightThrottleUp"), throttleDown: key("flightThrottleDown"),
      });
      const own = pilot!.state;
      steer.command(own.orientation, camera.aim, own.spin, stats!, frameDt, frameSeconds, remap.roll, steered);
      keysNow = { pitch: 0, yaw: 0, roll: 0 };
      steering = { pitch: steered.pitch, yaw: steered.yaw, roll: steered.roll };
    } else {
      const keys = keysNow = keyTurn();
      steering = { pitch: devStick?.pitch ?? keys.pitch, yaw: devStick?.yaw ?? keys.yaw, roll: keys.roll };
    }
    const throttle = pilot?.state.throttle ?? 0;
    return { ...steering,
      // A scripted throttle holds until it is reached; the last thousandth would otherwise leave a full throttle at 0.9996.
      throttleUp: devThrottle === null ? remap ? remap.throttleUp : !!key("flightThrottleUp") : throttle < devThrottle - 0.001 || devThrottle >= 1 && throttle < 1,
      throttleDown: devThrottle === null ? remap ? remap.throttleDown : !!key("flightThrottleDown") : throttle > devThrottle + 0.001 || devThrottle <= 0 && throttle > 0,
    };
  }
  function resetControls(resetPointer = true) {
    if (resetPointer) press = null;
    devStick = null;
    devThrottle = null;
    steering = { pitch: 0, yaw: 0, roll: 0 };
    predictedInput = { ...IDLE_INPUT };
    samples.reset();
    actionMask = 0;
    steer.reset();
  }
  /** Bound work per frame, not how long responsive controls may run without a snapshot. Derelicts never predict motion. */
  function predictTo(now: number) {
    if (!pilot || derelict !== null) return;
    // A committed ride flies itself; only its roll is predicted.
    if (flightPath) { rollPilot?.predict(predictedInput, now); return; }
    const hit = pilot.predict(predictedInput, now);
    state = pilot.state;
    if (hit > 2) impact = Math.max(impact, Math.min(1, hit / 40));
  }
  /** The roll of a ride a replicated pose is on, rebased on that pose; null off a ride. */
  function rideRolling(event: Pick<ShipStateEvent, "flightPath" | "state" | "context" | "ack" | "input" | "at">, now: number): RollPilot | null {
    if (!event.flightPath || !stats) return null;
    const roll = rideRollOf(event.flightPath, event.state, event.at);
    const rolling = new RollPilot(SOL, stats, world, roll, event.context, event.at);
    rolling.reconcile({ state: roll, context: event.context, ack: event.ack, input: event.input, at: event.at }, now);
    return rolling;
  }
  /**
   * Your own flight stands within a context; a new one, a ride, a derelict or another captain's flight takes the shard's.
   * A placement drops the controls and shows its pose at once; a refused report keeps them and eases back.
   */
  function reconcile(event: ShipStateEvent, now: number) {
    if (!session || event.shipId !== session.ship.id || !pilot) return;
    const placed = event.context !== pilot.context;
    const wasRiding = flightPath !== null, riding = event.flightPath !== null;
    // Combat can change without a new pose/input acknowledgement in the same server tick.
    if (event.context >= pilot.context && event.at >= authoritativeAt) inCombat = event.inCombat;
    // A derelict is the server's alone: controls drop, and its state is taken as of its tick. A ride takes the controls
    // when it begins and gives them back when it ends; during it the roll stays the pilot's.
    const steered = riding !== wasRiding || event.derelict !== null || derelict !== null;
    const corrected = placed && event.corrected && !steered, moved = placed && !corrected;
    predictTo(now);
    const before = pilot.state;
    // Free flight leaves the attitude to the pilot; the shard's is taken for a route, a derelict, or when someone else flies.
    otherFlies = event.pilotId !== selfId;
    const adopt = riding || event.derelict !== null || derelict !== null || otherFlies;
    if (!pilot.reconcile(event, riding || event.derelict !== null ? event.at : now, adopt)) return;
    reconciled = true;
    lastAck = event.ack;
    if (riding) warpStartSeq = 0;
    shakeTick = event.at;
    // Your own impacts shook the ship as you flew them; the shard's echo of them is for its crew.
    if (otherFlies) impact = Math.max(impact, Math.min(1, event.impact / 40));
    if (moved || (event.derelict !== null) !== (derelict !== null)) chaseBoom.reset();
    flightPath = event.flightPath;
    // A Warp keeps a course into the region it rides to (a place chosen on that region's chart) and leaves behind any
    // other, and the region's planet itself, which the ride has reached.
    const into = wasRiding ? null : warpingInto();
    if (into) markedRideAt = hudShown && drawnMarkers.some(marker => marker.id === into.id) ? flightPath!.startedAt : -1;
    if (into && destination && (destination.markerId === into.id || regionOf(SOL, destination.position).id !== into.id)) setCourse(null);
    // Towed home: the fight the ship was lost in is behind it, and so is its target.
    if (derelict !== null && event.derelict === null) retarget(null);
    derelict = event.derelict;
    authoritativeAt = event.at;
    serverOrientation = event.state.orientation;
    if (!riding) rollPilot = null;
    else if (!rollPilot || placed) rollPilot = rideRolling(event, now);
    else rollPilot.reconcile({ state: rideRollOf(event.flightPath!, event.state, event.at), context: event.context, ack: event.ack, input: event.input, at: event.at }, now, otherFlies);
    // Committed travel owns the ship's controls, not the player's camera drag.
    if (moved || steered) resetControls(!riding && !wasRiding);
    if (moved || steered || riding) {
      correction.reset();
      // A ride's start and end are placements only to drop the controls; the hull eases out of its lean (bank.ts) as it would off a turn.
      if (moved && riding === wasRiding) bank.reset();
      drawnRotation = pilot.state.orientation;
    } else correction.rebase(before, pilot.state);
    state = pilot.state;
    if (riding || derelict !== null) openTransporter(null);
  }
  /**
   * Reports your flight so far and takes the controls held from here. Real action edges wake the next rendered frame;
   * computed steering changes use the heartbeat: a controller crossing zero is not a key press. All events in one frame
   * coalesce into one report.
   */
  function sendSample(serverNow: number) {
    if (!pilot || derelict !== null || !active || ctx.inputBlocked() && !ctx.offline()) return;
    const flying = flightPath ? rollPilot : pilot;
    if (!flying) return;
    // The interval so far flew under the previous controls; the new ones start now.
    predictTo(serverNow);
    const wanted = inputNow(), input = flightPath ? { ...IDLE_INPUT, roll: wanted.roll } : wanted;
    let mask = 0;
    for (let i = 0; i < flightActions.length; i++) mask |= key(flightActions[i]!) << i;
    if (mask !== actionMask) samples.changed();
    actionMask = mask;
    predictedInput = input;
    // Offline the ship flies on under the controls and reports nothing: the reconnection's snapshot is the shard's flight.
    if (ctx.offline() || !samples.due(serverNow, inputFrame, !flightPath || input.roll !== 0)) return;
    ctx.send("flight_update", flying.report(input));
  }
  /** The map course is guidance only. */
  function setCourse(target: NavigationTarget | null) {
    const resolved = resolveNavigationTarget(SOL, target);
    if (target !== null && resolved === null) return;
    course = target === null ? null : { ...target };
    destination = resolved;
  }
  /** The region of the course's destination, whose planet Warp reaches within the wider cone; null with no course. */
  const courseRegion = () => destination ? regionOf(SOL, destination.position).id : null;
  /** The marker's candidate ring, the prompt and Interact share one candidate: the aim nearest the nose within the cone, none on a ride or a derelict. */
  const warpOnNose = (): WarpAnchor | null => state && !flightPath && derelict === null ? warpTarget(SOL, state, courseRegion()) : null;
  /** The region's arrival a ride is carrying you to in another region; null off a ride or on a Quick Warp within one. */
  function warpingInto(): WarpAnchor | null {
    const point = flightPath ? SOL.warpAnchors.get(flightPath.destinationId) : undefined;
    return point && point.id !== flightPath!.originId ? point : null;
  }
  /** The ride into another region with its timing, in the one readout the markers read each frame; null off one. */
  function arrival() {
    const point = warpingInto();
    if (!point) return null;
    arrivalReadout.anchorId = point.id;
    arrivalReadout.startedAt = flightPath!.startedAt;
    arrivalReadout.arrivesAt = flightPath!.arrivesAt;
    arrivalReadout.marked = flightPath!.startedAt === markedRideAt;
    return arrivalReadout;
  }
  /** The ride's elapsed share of its time at `now`, 0–1, and its top speed, in the one readout the HUD reads each frame. */
  function rideProgress(ride: FlightPathRide, now: number) {
    rideReadout.progress = Math.min(1, Math.max(0, (now - ride.startedAt) / Math.max(1, ride.arrivesAt - ride.startedAt)));
    rideReadout.peak = flightPathPeak(ride.route);
    return rideReadout;
  }
  /** The one prompt object Warp shows, its words said again only when the candidate changes. */
  const warpSaid = { id: "", text: "", ready: false };
  /** Warp owns Interact at full speed with a candidate on the nose, whether or not the shard would refuse it. */
  function warpPrompt(candidate: WarpAnchor | null): { text: string; ready: boolean } | null {
    if (!candidate || !state || !stats || !warpAtMaxSpeed(state, stats)) return null;
    if (warpSaid.id !== candidate.id) {
      warpSaid.id = candidate.id;
      warpSaid.text = say(HELM_PROMPTS, "WARP", SOL.bodies.find(body => body.id === candidate.id)!.name);
    }
    warpSaid.ready = warpFlightRefusal({ flightPath: false, inCombat, system: SOL, state, stats }, candidate.id, courseRegion()) === null;
    return warpSaid;
  }
  function warnWarp(reason: string) {
    ctx.warn(warpRefusal(reason), reason);
  }

  // ---- drawing ----
  function project(p: readonly number[], eye: Vec3, rotation: Quat, width: number, height: number,
    out = { ahead: false, x: 0, y: 0, dx: 0, dy: 0 }) {
    projectRotation[0] = -rotation[0]; projectRotation[1] = -rotation[1];
    projectRotation[2] = -rotation[2]; projectRotation[3] = rotation[3];
    const d = rotate(projectRotation, sub(p, eye, projectDelta), projectDelta);
    const t = Math.tan(helmFov(width, height) / 2), aspect = width / height;
    const x = -d[0] / (d[2] * t * aspect), y = d[1] / (d[2] * t);
    out.ahead = d[2] > 0.1;
    out.x = (0.5 + x / 2) * width; out.y = (0.5 - y / 2) * height;
    out.dx = -d[0]; out.dy = d[1];
    return out;
  }
  function markerAt(p: readonly number[], eye: Vec3, rotation: Quat, w: number, h: number) {
    const s = project(p, eye, rotation, w, h);
    const margin = 46;
    if (s.ahead && s.x > margin && s.x < w - margin && s.y > margin && s.y < h - margin) return { x: s.x, y: s.y, onScreen: true, angle: 0 };
    // Off screen: on the edge, toward it.
    const angle = Math.atan2(s.dx, s.dy);
    const sx = Math.sin(angle), sy = -Math.cos(angle);
    const k = Math.min((w / 2 - margin) / Math.max(1e-6, Math.abs(sx)), (h / 2 - margin) / Math.max(1e-6, Math.abs(sy)));
    const spot = { x: w / 2 + sx * k, y: h / 2 + sy * k };
    const edgeAim = s.ahead ? { x: s.x, y: s.y } : { x: w / 2 + sx * Math.max(w, h) * 4, y: h / 2 + sy * Math.max(w, h) * 4 };
    return { x: spot.x, y: spot.y, onScreen: false,
      angle: Math.atan2(edgeAim.x - spot.x, spot.y - edgeAim.y), edgeAim };
  }
  /** The target frame's view of target `id` from the ship at `position` (nose `nose`, up `up`), or null when it is gone. */
  function targetView(id: string, position: Vec3, nose: Vec3, up: Vec3): TargetView | null {
    if (!session || !lastView) return null;
    // Your own ship (F1 or a click on its frame): its frame and bars only; nothing to aim at, so no ring or cue.
    if (id === session.ship.id) {
      const own = replica.entities.get(id);
      return own ? { ...entityView(own), disposition: "self", tapped: false, gap: null, bounds: null, turn: null } : null;
    }
    const at = targetAt(id);
    if (!at) return null;
    const rock = SOL_MINEABLES.get(id);
    let view: Pick<TargetView, "name" | "level" | "star" | "disposition" | "bars" | "tapped">;
    if (rock) {
      view = {
        name: mineableName(rock), level: rock.level, star: null, disposition: "neutral",
        bars: [{ label: "HEALTH", share: Math.max(0, Math.min(1, rockHealth.get(id) ?? 1)), kind: "health" }], tapped: foreignRocks.has(id),
      };
    } else {
      const e = replica.entities.get(id);
      if (!e) return null;
      view = { ...entityView(e), tapped: !!e.spaceEnemy?.tapped };
    }
    const reach = at.reach(position);
    // The corners fit the target's outline across the view, its larger half (a hull long across the screen as tall).
    const outline = Math.max(at.support(upOf(lastView.rotation)), at.support(rightOf(lastView.rotation)));
    const centre = seen(at.position), edge = seen(add(at.position, scale(upOf(lastView.rotation), outline)));
    // Outside the guns' arc, the turn cue sits where the nose points, at the target's range, off screen when free look
    // turns the view away (on the ship itself when that point is behind the camera), and points the way the nose turns
    // to the target in the camera's axes, so free look still reads true. Dead astern every way is as short: over the
    // top. `share` is how much of the turn is left past the arc's edge.
    const to = sub(at.position, position), span = length(to);
    let turn: TargetView["turn"] = null;
    if (offCone(nose, to, span, reach, GUNNERY.cone)) {
      const side = sub(to, scale(nose, dot(to, nose))), way = length(side) > 1e-4 * span ? side : up;
      const { rotation } = lastView, ahead = add(position, scale(nose, span)), nosePoint = seen(ahead);
      const aim = nosePoint.ahead ? nosePoint : seen(position);
      const off = Math.acos(Math.max(-1, Math.min(1, dot(to, nose) / span)));
      turn = {
        x: aim.x, y: aim.y, angle: Math.atan2(-dot(way, upOf(rotation)), dot(way, rightOf(rotation))),
        share: Math.max(0, (off - GUNNERY.cone) / (Math.PI - GUNNERY.cone)),
      };
    }
    return {
      ...view,
      gap: attackableTarget(id) ? boundaryDistance(position, at.position, reach) : null,
      bounds: centre.ahead ? { x: centre.x, y: centre.y, size: frameHalf(Math.abs(edge.y - centre.y)) } : null,
      turn,
    };
  }
  /** An enemy's or ship's name, rarity, disposition and bars from its entity. */
  function entityView(e: Entity): Pick<TargetView, "name" | "level" | "star" | "disposition" | "bars"> {
    const def = e.spaceEnemy ? CONTENT.spaceEnemies[e.spaceEnemy.enemyId] : undefined;
    const bars: TargetBar[] = e.defense ? [{ label: "SHIELDS", share: viewGauge(e.defense).share, kind: "shields" }] : [];
    if (e.spaceEnemy) return { name: def?.name ?? e.spaceEnemy.enemyId, level: e.level, star: rankMark(e.rank), disposition: e.hostile ? "hostile" : "neutral", bars };
    return { name: e.ship?.ownerName ?? e.name, level: e.level, star: null, disposition: "player", bars };
  }

  /** Both viewpoints submit the same residents, floating-origin camera, environment, shadows and server clock. */
  function drawEnvironment(eye: Vec3, rotation: Quat, fovY: number, near: number, focus: Readonly<Vec3>, dt: number, serverNow: number, cabinCamera: Camera | null, draw?: () => void,
    focusRadius = hullRadius(session!.ship.hull)) {
    const { width, height, scale } = ctx.size(), display = currentDisplay();
    const submitted = ctx.renderer.renderExterior(() => {
      const camera = ctx.renderer.space.camera(eye, rotation, fovY, near, engineCamera);
      // The fields' tiers are judged in CSS px at 100% zoom, so a browser zoom never changes what is drawn.
      scenery!.update(eye, rotation, fovY, display.height / display.density, dt, serverNow / 1000);
      draw?.();
      const lighting = ctx.renderer.space.lighting(SOL_SKY, focus, focusRadius);
      lighting.skyTime = serverNow;
      cpuTimer.set("recordSubmit");
      ctx.renderer.render(camera, lighting, width, height, scale);
    }, cabinCamera);
    if (submitted) {
      for (let k = 0; k < 3; k++) { exteriorFrame.eye[k] = eye[k]!; exteriorFrame.focus[k] = focus[k]!; }
      forwardOf(rotation, exteriorFrame.target); add(eye, exteriorFrame.target, exteriorFrame.target);
      upOf(rotation, exteriorFrame.up);
      exteriorFrame.at = serverNow; exteriorFrame.window = cabinCamera !== null; exteriorFrame.fovY = fovY; exteriorFrame.near = near;
      if (collisionOverlay && cabinCamera === null) {
        if (map.open) collisionOverlay.hide();
        else collisionOverlay.draw(eye, rotation, fovY, near, serverNow);
      }
    }
  }

  function placeCivilians(position: Readonly<Vec3>, serverNow: number, count: number): number {
    let civilianIndex = 0;
    if (trafficEnabled) {
      const ids = trafficSeconds === null ? trafficSchedule.vehicles : trafficInterest(SOL_TRAFFIC, position, trafficSeconds * 1000);
      for (const id of ids) {
        const vehicle = SOL_TRAFFIC.vehicles.get(id)!;
        let entry = civilianPool.get(id);
        if (!entry) { entry = { scratch: new TrafficScratch(), ship: createFrameShip() }; civilianPool.set(id, entry); }
        const p = entry.ship, motion = trafficPose(SOL_TRAFFIC, vehicle, trafficSeconds === null ? serverNow : trafficSeconds * 1000, trafficSchedule.epochMs, entry.scratch);
        p.id = id; p.hull = vehicle.hull; p.cargo = vehicle.cargo;
        p.position = motion.position; p.orientation = motion.orientation; p.power = motion.power; p.warping = motion.warping;
        civilians[civilianIndex++] = p; frameShips[count++] = p;
      }
    }
    civilians.length = civilianIndex;
    civilianCount = civilianIndex;
    return count;
  }

  /** Peer hulls use the same interpolated public replica in flight and through cabin windows. */
  function placePeers(serverNow: number, dt: number) {
    let count = 0;
    for (const e of replica.entities.values()) {
      if (!isPeerShip(e) || e.id === session?.ship.id) continue;
      let p = peerShips.get(e.id);
      if (!p) { p = { ...createFrameShip(), entity: e, bank: new ShipBank() }; peerShips.set(e.id, p); }
      const motion = e.lingering ? e.motion : replica.motionAt(e.id, serverNow) ?? e.motion;
      p.id = e.id; p.hull = e.ship.hull; p.cargo = e.ship.cargo; p.entity = e; p.derelict = !!e.derelict;
      for (let k = 0; k < 3; k++) p.position[k] = motion.position[k]!;
      p.orientation = p.bank.step(motion.orientation, e.lingering ? 0 : dt, e.derelict || e.activity === "FLIGHT_PATH" ? 0 : undefined);
      p.power = e.derelict ? 0 : e.activity === "FLYING" ? 0.7 : e.activity === "FLIGHT_PATH" ? 1 : 0;
      p.warping = e.activity === "FLIGHT_PATH";
      poses[count++] = p;
    }
    poses.length = count;
  }

  function drawWorldFx(view: typeof effectsView, serverNow: number) {
    effects.draw(view, frameShips);
    let count = 0;
    for (const entity of replica.entities.values()) {
      if (entity.kind !== "SALVAGE" || !entity.salvage) continue;
      const motion = replica.motionAt(entity.id, serverNow) ?? entity.motion;
      const fragment = fragmentPool[count] ?? (fragmentPool[count] = { id: "", position: [0, 0, 0], itemId: "", seam: false });
      fragment.id = entity.id; fragment.itemId = entity.salvage.itemId; fragment.seam = entity.salvage.seam;
      for (let k = 0; k < 3; k++) fragment.position[k] = motion.position[k]!;
      fragments[count++] = fragment;
    }
    fragments.length = count;
    miningFx.draw(view, bolts, fragments);
    combat.draw(view);
  }
  /** The shard drains the ship in Deep Space unless it is on a ride or a wreck. */
  function inDeepSpace(position: Vec3): boolean {
    return flightPath === null && derelict === null && inFatigueSpace(SOL_REGION_EDGES, position);
  }
  /**
   * What the shard keeps sending about the ship (its Shields, the bar, the guns' target, a race, broken rocks, flight
   * stats) starts from a session's snapshot once; the helm and the cabin then share it, updated by messages alone.
   */
  function seed(space: SpaceSession, name: string | null, level: number | undefined) {
    if (space === seededFrom) return;
    seededFrom = space;
    stats = space.stats;
    auto = space.auto;
    abilities = space.abilities;
    broken.clear();
    rockHealth.clear();
    for (const id of space.broken) broken.add(id);
    foreignRocks = new Set(space.tappedRocks);
    for (const id of space.discovered) discovered.add(id);
    combat.enter(space, name, level);
    race.enter(space);
  }

  /** Helm and cabin advance one predictor/correction clock; only the input producer differs. */
  function advanceShip(pilot: Pilot, dt: number, serverNow: number, sampleInput: (now: number) => void) {
    correction.step(dt);
    if (pendingState) {
      const event = pendingState;
      pendingState = null;
      reconcile(event, serverNow);
    }
    sampleInput(serverNow);
    predictTo(serverNow);
    state = flightPath ? flightPathState(flightPath, serverNow, rollPilot?.state) : pilot.state;
    return correction.pose(state);
  }
  function followShipInput() {
    predictedInput = session!.state.input;
  }

  function frame(dt: number, time: number, serverNow: number) {
    cpuTimer.set("networkSimulation");
    if (!active || !state || !stats || !session || !pilot || frozen) return;
    effectSeconds += dt;
    inputFrame++;
    const { width, height } = ctx.size();
    // The canvas fills the window: its CSS size is the window's, read without laying the page out mid-frame.
    css.w = innerWidth || width; css.h = innerHeight || height;
    syncAim();
    frameDt = dt; frameSeconds = time / 1000;

    const presented = advanceShip(pilot, dt, serverNow, sendSample);
    const input = predictedInput, flown = state;
    travelState = flown;
    travelAt = serverNow;
    const position = presented.position;
    // The hull is drawn leaning into the turn by its yaw rate as the attitude changes, the same for every ship (bank.ts);
    // the attitude flown, reported and followed by the camera never includes it.
    drawnRotation = bank.step(flown.orientation, dt, flightPath || derelict !== null ? 0 : undefined);
    impact *= Math.exp(-dt * 3);

    cpuTimer.set("animationScene");
    // Ships: ours as predicted, everyone else's as replicated.
    let shipCount = 1, combatCount = 1;
    ownFrameShip.id = session.ship.id; ownFrameShip.hull = session.ship.hull;
    ownFrameShip.position = position; ownFrameShip.orientation = drawnRotation; ownFrameShip.derelict = derelict !== null;
    frameShips[0] = combatShips[0] = ownFrameShip;
    placePeers(serverNow, dt);
    for (const peer of poses) {
      frameShips[shipCount++] = peer;
      if (!peer.entity.lingering) combatShips[combatCount++] = peer;
    }
    // A staged clock must use its matching interest too: a live courier may be at the other end of the transfer.
    shipCount = placeCivilians(position, serverNow, shipCount);
    frameShips.length = shipCount; combatShips.length = combatCount;
    ships.set(frameShips);
    combat.place(serverNow, combatShips);
    combat.frame(inDeepSpace(state.position));

    // Bolts fly to their targets as placed this frame.
    flyBolts(dt);
    flyRockets(dt);
    // The station window stays open only while the ship stays in its docking zone.
    const own = session.ship.ownerId === selfId;
    const dock = own ? ownDock() : null;
    if (transporter.open && transporterAt !== dock) openTransporter(null);

    // Camera: rigid behind the ship's attitude (the keys turn both together), turned by free look, which eases back by
    // Adjust ship camera. It follows the ship's position. Collision alone shortens the boom, with bounded release.
    // A ride comes about at flight speed first; it looks and sounds like Warp from the jump.
    const speed = speedOf(state), warping = flightPath?.kind === "WARP" && flightPathJumped(flightPath, serverNow);
    // The local up, only for a shot's placed and close-up cameras.
    const localUp = override || watched ? localPoseUp(SOL, position) : cameraAxis;
    const attitude = presented.orientation;
    const share = devOrbit || aiming ? 0 : camera.ease(dt, ctx.settings.shipCameraAdjust, speed, keyTurn(), flown.spin, !!press);
    if (!aiming && camera.mouselook) camera.leave(attitude);
    // The camera rolls only by the roll keys (the roll reference); the ship's roll holds on it.
    const chase = camera.step(attitude, share, dt, aiming ? steer.takeRoll() : 0);
    const stand = chaseScale(session.ship.hull);
    cameraOffset[0] = 0; cameraOffset[1] = CHASE_BOOM.up * stand; cameraOffset[2] = -CHASE_BOOM.back * stand;
    rotate(chase, cameraOffset, boom);
    let cameraPartCount = 0;
    const cameraReach = length(boom) + CHASE.clearance;
    for (let s = 1; s < frameShips.length; s++) {
      const ship = frameShips[s]!;
      if (ship.entity?.lingering) continue;
      const separation = distance(position, ship.position);
      for (const part of vehicleParts(ship)) {
        const extent = part.kind === "SPHERE" ? part.radius : length(part.half);
        if (separation > cameraReach + length(part.center) + extent) continue;
        const index = cameraPartCount++;
        const posed = posePart(part, ship.position, ship.orientation, cameraPartPool[index]);
        cameraPartPool[index] = posed; cameraShips[index] = posed;
      }
    }
    cameraShips.length = cameraPartCount;
    const eye = add(position, scale(boom, chaseBoom.step(position, boom, dt, world, cameraShips), cameraOffset), drawnView.eye);
    const viewRotation = drawnView.rotation;
    for (let k = 0; k < 4; k++) viewRotation[k] = chase[k]!;
    const shake = impact * 0.6;
    if (shake > 0.01) add(eye, scale(flightShake(shakeTick, effectSeconds), shake, cameraOffset), eye);
    if (override) {
      eye[0] = override.eye[0]; eye[1] = override.eye[1]; eye[2] = override.eye[2];
      lookRotation(sub(override.target, override.eye, cameraOffset), override.up ?? localUp, viewRotation);
    }
    // A shot's close-up on a fight's body: off its side, a little toward your ship and above, looking at it; or, behind,
    // over its shoulder looking past it at your ship (its bolts fly away down the view).
    const watchedLook = watched ? replica.entities.get(watched.id) : undefined;
    const watchedEnemy = watchedLook?.spaceEnemy?.enemyId;
    if (watched && watchedLook && watchedEnemy) {
      const at = (replica.motionAt(watchedLook.id, serverNow) ?? watchedLook.motion).position;
      const r = hullBound(CONTENT.spaceEnemies[watchedEnemy]?.hull ?? [4, 4, 4]), toShip = normalize(sub(position, at, watchDirection), watchDirection);
      if (watched.from) {
        add(at, watched.from, eye);
        lookRotation(scale(watched.from, -1, watchOffset), localUp, viewRotation);
      } else if (watched.behind) {
        normalize(cross(toShip, localUp, watchSide), watchSide);
        for (let k = 0; k < 3; k++) eye[k] = at[k]! - toShip[k]! * r * 5 + localUp[k]! * r * 1.2 + watchSide[k]! * r * 0.8;
        lookRotation(sub(add(at, scale(toShip, r * 12, watchOffset), watchOffset), eye, watchOffset), localUp, viewRotation);
      } else {
        normalize(cross(toShip, localUp, watchSide), watchSide);
        for (let k = 0; k < 3; k++) eye[k] = at[k]! + toShip[k]! * r * 2.5 + watchSide[k]! * r * 6 + localUp[k]! * r * 1.5;
        lookRotation(sub(at, eye, watchOffset), localUp, viewRotation);
      }
    }
    drawnView.w = css.w; drawnView.h = css.h; lastView = drawnView;
    const look = camera.orbit(orbitNow);
    helmTrace.push({
      t: time, dt, look: !!press?.moved, orbit: [look.yaw, look.pitch],
      keyPitch: keysNow.pitch, keyYaw: keysNow.yaw, keyRoll: keysNow.roll, keyThrottleUp: key("flightThrottleUp"), keyThrottleDown: key("flightThrottleDown"),
      ship: [...flown.orientation], spin: [...flown.spin], axes: [steering.pitch, steering.yaw, steering.roll],
      drawn: [...drawnRotation], camera: [...viewRotation], context: pilot.context, ack: lastAck, reconciled,
      mouselook: aiming, ...(aiming && { aim: [...camera.aim], gap: steer.gap, twist: steer.twist, sweep: [...steer.sweepRate], taper: MOUSELOOK.taper, window: MOUSELOOK.window }),
      ...(serverOrientation && { server: [...serverOrientation] }),
    });
    reconciled = false;

    ships.visible(true);
    const flightStats = stats;
    const viewFov = override?.fovY ?? helmFov(css.w, css.h);
    drawEnvironment(eye, viewRotation, viewFov, override?.near ?? CHASE.near, position, dt, serverNow, null, () => {
      const state = flown, stats = flightStats;
      ownFrameShip.power = derelict !== null ? 0 : flown.throttle; ownFrameShip.warping = warping;
      ownFrameShip.turn = derelict !== null ? 0 : Math.min(1, Math.max(Math.abs(flown.spin[0]!) / stats.pitchRate,
        Math.abs(flown.spin[1]!) / stats.yawRate, Math.abs(flown.spin[2]!) / stats.rollRate));
      effectsView.position = position; effectsView.seconds = dt; effectsView.velocity = flown.velocity; effectsView.warping = warping;
      effectsView.fovY = viewFov;
      drawWorldFx(effectsView, serverNow);
      cpuTimer.set("hud");
      race.frame({
        view: { eye, rotation: viewRotation, fovY: viewFov, seconds: dt }, ship: state.position, now: serverNow,
        flying: !flightPath && derelict === null && own, hudShown, discovered,
        questRings: questRings(character, position, questCourses),
      });
      const quests = questMarkers(character, dock?.id ?? null);

      // HUD.
      if (hudShown) {
        const candidate = warpOnNose();
        const markers = spaceMarkers({
          ship: position, hull: stats, eye, rotation: viewRotation, course: destination, target, warpCandidate: candidate?.id ?? null, warpingInto: arrival(),
          quests, discovered, charting: flightPath === null && derelict === null, visible: visibleMarkers, rockPlates, broken, rockHealth, ships: poses, replica, now: serverNow,
          ownShip: session?.ship.id ?? null, inParty: ctx.inParty, playerLevel: character?.level ?? 1,
          markerAt: p => markerAt(p, eye, viewRotation, css.w, css.h),
        });
        drawnMarkers = markers;
        const selected = target ? targetView(target, state.position, forwardOf(state.orientation), upOf(state.orientation)) : null;
        const nosed = spaceAttitude(forwardOf(drawnRotation, navigationNose), navigationAttitude);
        navigationUp[0] = dot(SPACE_UP, rightOf(attitude, cameraAxis));
        navigationUp[1] = dot(SPACE_UP, upOf(attitude, cameraAxis));
        navigationUp[2] = dot(SPACE_UP, forwardOf(attitude, cameraAxis));
        const zone = ownDockZone();
        hud.update({
          speed, topSpeed: stats.maxSpeed, throttle: state.throttle,
          travel: flightPath ? rideProgress(flightPath, serverNow) : null, heading: nosed.heading, pitch: nosed.pitch, referenceUp: navigationUp,
          markers,
          // Once the helm is being left nothing at it answers Interact, so it offers nothing.
          warp: leaveSeq ? null : warpPrompt(candidate),
          race: leaveSeq ? null : race.prompt,
          impact,
          // A beacon in reach or a race command under way owns Interact over the transporter.
          dock: leaveSeq || race.interacting || !zone ? null : transporter.open ? { name: zone.name, stopped: true, beam: transporter.tiles.preferred?.name ?? null }
            : { name: zone.name, stopped: zone === dock, beam: null },
        });
        helmReadout.speed = speed;
        helmReadout.warping = flightPath?.kind === "WARP";
        helmReadout.quickWarp = flightPath || derelict !== null ? null : !warpAtMaxSpeed(state, stats) ? "SLOW"
          : quickWarpRefusal({ flightPath: false, inCombat, system: SOL, state, stats }) === null ? "READY" : null;
        if (zone) { dockReadout.station = zone.id; dockReadout.stopped = zone === dock; }
        helmReadout.dock = zone ? dockReadout : null;
        helmDrawn = true;
        targetHud.show(hudShown && derelict === null);
        targetHud.update(selected, shownAbilities(), autoShown() !== null, serverNow, character?.level ?? 1);
      }
      placeSpeech(eye, viewRotation, serverNow);
      if (map.open) {
        map.update({
          ship: position, hull: stats, forward: forwardOf(drawnRotation), discovered,
          course, quests,
        });
      }
      updateHover();

      cpuTimer.set("animationScene");
      // The helm's sound follows the flight; the chase camera hears.
      ctx.audio.flight({
        listener: { position: eye, forward: forwardOf(viewRotation), up: upOf(viewRotation) },
        position, speed, maxSpeed: stats.maxSpeed, throttle: state.throttle,
        braking: input.throttleDown && !warping && !shipStopped(speed), flightPath: warping,
        impact, world,
        ships: poses.map(p => ({ id: p.id, position: p.position as Vec3, activity: p.entity.activity })),
      });
    });
    cpuTimer.set("animationScene");
  }

  // ---- messages ----
  function message(op: string, d: unknown): boolean {
    transporter.message(op, d);
    // Placements and renewed interest start fresh visual turn histories, including cabin exterior relays.
    const exterior = op === "exterior" ? d as ServerEvents["exterior"] : null;
    const entityOp = exterior?.op ?? op, entityData = exterior?.d ?? d;
    if (entityOp === "entity_enter") peerShips.delete((entityData as ServerEvents["entity_enter"]).entity.id);
    else if (entityOp === "entity_leave") peerShips.delete((entityData as ServerEvents["entity_leave"]).id);
    else if (entityOp === "entity_update") {
      const update = entityData as ServerEvents["entity_update"];
      if (update.motion) peerShips.get(update.id)?.bank.reset();
    } else if (op === "player_placed") peerShips.clear();
    // Same-scene cabin placements reset server interest too; consume before the fresh admissions.
    if (cabinActive && replica.receive(op, d)) return true;
    if (op === "navigation") {
      // Left with nowhere to go, the open window closes and says so (hud/transporter.ts `nowhere`).
      const list = d as ServerEvents["navigation"], none = transporter.open ? nowhere(list) : null;
      if (none) { openTransporter(null); ctx.warn(none); }
      else transporter.update(list);
      return false;
    }
    if (op === "exterior") return true;
    // A level reached at the helm: the ship wrapped in gold (the headline and the stinger are the same as on foot).
    if (op === "level_up") {
      combat.levelled((d as ServerEvents["level_up"]).level);
      if (active) effects.levelUp();
      return false;
    }
    if (op === "discovered") {
      const found = d as ServerEvents["discovered"];
      discovered.add(found.placeId);
      ctx.notices.discovery(found.name);
      return active;
    }
    // Mining state, guns and the bar follow the shard aboard too.
    switch (op) {
      case "character":
        character = d as CharacterView;
        for (const id of character.discoveries) discovered.add(id);
        return false;
      case "character_update":
        if (!character) return false;
        character = { ...character, ...(d as ServerEvents["character_update"]) };
        for (const id of (d as ServerEvents["character_update"]).discoveries ?? []) discovered.add(id);
        return false;
      case "space_auto": {
        const next = (d as ServerEvents["space_auto"]).targetId;
        auto = next;
        // The guns went off with no command of ours still out: the shot shown ahead has nothing to match.
        if (next === null && autoRequest === null) shotAhead = null;
        return active;
      }
      case "space_abilities":
        abilities = (d as ServerEvents["space_abilities"]).bar;
        return active;
      case "space_ability_used": {
        const used = d as ServerEvents["space_ability_used"];
        abilities = abilities.map(entry => entry.slot === used.slot ? { ...entry, readyAt: used.readyAt } : entry);
        return active;
      }
      case "rock_taps":
        foreignRocks = new Set((d as ServerEvents["rock_taps"]).ids);
        return active;
      case "rocks_broken":
      case "rocks_restored": {
        const { ids } = d as ServerEvents["rocks_broken"] | ServerEvents["rocks_restored"];
        for (const id of ids) {
          rockHealth.delete(id);
          if (op === "rocks_restored") { broken.delete(id); continue; }
          broken.add(id);
          if (id === target) target = null;
          const rock = SOL_MINEABLES.get(id);
          if ((!active && !cabinActive) || !rock) continue;
          miningFx.burst(rock.rock.position, rock.rock.radius, oreHue(rock.ore), `rocks_broken:${id}:${(d as ServerEvents["rocks_broken"]).at}`);
          const position = active ? state?.position : session?.state.state.position;
          if (position && boundaryDistance(position, rock.rock.position, 0) < BREAK_HEARD) ctx.audio.cue("rock_break", { at: rock.rock.position, why: id });
        }
        scenery?.setBroken(broken);
        return active;
      }
    }
    if (op === "traffic_schedule") {
      trafficSchedule = d as TrafficSchedule;
      if (session) session.traffic = trafficSchedule;
      return true;
    }
    if (!active && !cabinActive) return false;
    if (combat.message(op, d) || race.message(op, d)) return true;
    switch (op) {
      case "chat_broadcast": {
        const chat = d as ServerEvents["chat_broadcast"];
        if (active && chat.channel === "LOCAL" && !chat.emote) speech.say(chat.fromId, { author: chat.fromName, text: chat.message, channel: chat.channel, until: performance.now() + SPEECH_MS });
        return false;
      }
      case "rock_hit": {
        const hit = d as ServerEvents["rock_hit"];
        scenery?.hit(hit.id, hit.health, hit.max);
        rockHealth.set(hit.id, hit.health / Math.max(1, hit.max));
        return true;
      }
      case "space_bolt": {
        const bolt = d as ServerEvents["space_bolt"];
        const own = bolt.shipId === session?.ship.id, missile = bolt.kind === "MISSILE";
        const enemyRange = combat.enemyBolt(bolt.shipId);
        const hull = own ? session!.ship.hull : replica.entities.get(bolt.shipId)?.ship?.hull;
        const speed = length(bolt.velocity);
        if (speed < 1) return true;
        const aim = bolt.targetId ? targetAt(bolt.targetId) : null;
        const guns = !missile && hull ? own ? ownGuns().range : SHIP_STOCK.guns.range : undefined;
        // A bolt leaves its muzzle as drawn and flies its whole way from there, however late its event: your gun's from
        // its mount on your hull as you see it (the shard's origin trails a predicted hull flying ahead of it), your
        // missile from the rocket the press already launched. Advanced by the event's lateness instead, it popped in down
        // its path, or behind a fast hull, or past its target and flew back at it.
        const mounts = own && active && !missile ? CONTENT.ships[session!.ship.hull]?.mounts : undefined;
        const mount = mounts ? mountOf(mounts, bolt.origin) : 0;
        const rocket = own && active && missile && volleyAhead && volleyAhead.target === bolt.targetId ? volleyAhead.rockets.shift() : undefined;
        const from = mounts ? add(ownFrameShip.position, rotate(ownFrameShip.orientation, mounts[mount]!)) : rocket ? rocket.position : [...bolt.origin] as Vec3;
        // A bolt whose target is here ends there; its range only ends one whose target is not.
        const range = Math.max(enemyRange ?? guns ?? speed * BOLT.seconds, aim ? distance(from, aim.position) + aim.bound : 0);
        const b: Bolt = {
          key: rocket?.key ?? `bolt:${bolt.shipId}:${bolt.at}:${bolt.kind}:${bolt.targetId}:${bolt.origin}:${bolt.velocity}`, shipId: bolt.shipId,
          kind: missile ? "MISSILE" : own ? "OWN" : enemyRange !== null ? "ENEMY" : "OTHER",
          targetId: bolt.targetId, position: from, velocity: [...bolt.velocity], speed, travelled: 0, range,
        };
        bolts.push(b);
        // Your own gun's flash comes with its bolt, unless the press already showed this shot (`showAhead`); a missile
        // the press launched already sounds (its loop is the bolt's from here).
        let shownAhead = !!rocket;
        if (mounts) {
          if (shotAhead && bolt.targetId === shotAhead.target) {
            shotAhead = null;
            shownAhead = true;
          } else miningFx.muzzle(ownFrameShip, mounts[mount]!);
          lastGunAt = bolt.at;
          lastMount = mount;
        }
        // Its gun as it leaves, a bolt zipping past the eye, a missile's rocket riding it (audio.ts `spaceBolt`).
        if (!shownAhead) ctx.audio.spaceBolt({
          key: b.key, kind: b.kind, origin: from, position: b.position, velocity: b.velocity,
          seconds: range / speed, atYou: !!session && bolt.targetId === session.ship.id,
        });
        return true;
      }
      case "salvage_scooped": {
        const scoop = d as ServerEvents["salvage_scooped"];
        if (active || cabinActive) miningFx.collect(scoop);
        ctx.audio.cue("ore_scoop", { why: scoop.itemId });
        return true;
      }
      case "bags_full":
        // The shard throttles it; the loot stays floating for when there's room.
        ctx.warn(REFUSALS.BAGS_FULL, "BAGS_FULL");
        return true;
      case "ship_state": {
        const event = d as ServerEvents["ship_state"];
        if (event.shipId === session?.ship.id && (!pendingState || event.context > pendingState.context ||
          event.context === pendingState.context && (event.at > pendingState.at ||
            event.at === pendingState.at && event.ack >= pendingState.ack))) {
          pendingState = event;
          if (cabinActive) session.state = event;
        }
        return active;
      }
      case "flight_tuning": {
        const tuning = d as ServerEvents["flight_tuning"];
        stats = tuning.stats;
        if (pilot) pilot.stats = stats;
        if (session) session.scoopReach = tuning.scoopReach;
        return true;
      }
      case "command_result": {
        const result = d as ServerEvents["command_result"], refused = result.status === "REJECTED";
        if (result.ack === warpStartSeq) {
          warpStartSeq = 0;
          if (refused) warnWarp(String(result.reason));
        }
        // An accepted leave holds until the scene is left: the cabin loads behind it.
        if (result.ack === leaveSeq && refused) {
          leaveSeq = 0;
          warnWarp(String(result.reason));
        }
        if (transportAsk && result.ack === transportAsk) {
          transportAsk = 0;
          const dock = ownDock(), list = result.navigation as ServerEvents["navigation"] | undefined, none = list ? nowhere(list) : null;
          if (dock && list) {
            if (none) ctx.warn(none);
            else if (!list.blocked && list.destinations.length === 1) {
              transporter.tiles.update(list);
              transporter.tiles.beam(text => ctx.warn(text));
            } else openTransporter(dock, list);
          }
        }
        cooldownAhead.delete(result.ack);
        if (volleyAhead?.seq === result.ack) endVolleyAhead();
        if (shotAhead?.seq === result.ack && refused) {
          lastGunAt = shotAhead.before;
          shotAhead = null;
        }
        const slot = pending.get(result.ack);
        if (result.ack === autoRequest?.seq) autoRequest = null;
        if (slot !== undefined) {
          pending.delete(result.ack);
          if (refused) deny(helmNotice(result.reason), slot, String(result.reason));
        }
        return false;
      }
      case "entity_enter": case "entity_update": case "entity_leave": case "entity_motion":
        if (!active) return false;
        replica.apply(op, d as never);
        if (target && (op === "entity_leave" && (d as ServerEvents["entity_leave"]).id === target || replica.entities.get(target)?.lingering)) retarget(null);
        return true;
      default:
        return false;
    }
  }

  // ---- actions ----
  function action(a: Action, down: boolean, repeat: boolean): boolean {
    if (!active || !a.startsWith("flight") && a !== "interact" && a !== "targetNext" && a !== "map") return false;
    if (down && ctx.inputBlocked() && !(ctx.offline() && (a === "targetNext" || a === "map" || flightActions.includes(a)))) return true;
    // Once the helm is being left the controls are the cabin's: nothing at the helm answers but the map.
    if (leaveSeq && a !== "map") return true;
    // A dead console answers the throttle and warp with why, once per press; steering stays free look.
    const dark = helmRefusal(derelict !== null);
    if (dark && !flightPath && down && !repeat
      && (a === "flightThrottleUp" || a === "flightThrottleDown" || (ctx.mouselook.engaged && (a === "flightPitchDown" || a === "flightPitchUp")))) {
      warnWarp(dark);
      return true;
    }
    const slot = FLIGHT_ABILITY_ACTIONS.indexOf(a as (typeof FLIGHT_ABILITY_ACTIONS)[number]);
    // On a ride or at a dead console an ability key still says why, once per press, as its tile does.
    if ((flightPath || derelict !== null) && slot >= 0) {
      if (down && !repeat) useAbility(slot + 1);
      return true;
    }
    if ((flightPath || derelict !== null) && a !== "map" && a !== "flightLeaveHelm") return true;
    if (a === "flightThrottleUp" || a === "flightThrottleDown" || (ctx.mouselook.engaged && (a === "flightPitchDown" || a === "flightPitchUp"))) devThrottle = null;
    if (!down || repeat) return true;
    if (slot >= 0) {
      useAbility(slot + 1);
      return true;
    }
    switch (a) {
      case "targetNext":
        cycleTarget();
        break;
      case "map":
        map.toggle();
        break;
      case "flightLeaveHelm":
        leaveSeq = ctx.send("helm_leave", {});
        if (leaveSeq) resetControls(false);
        break;
      case "flightQuickWarp": {
        // No target and no prompt: the region's own arrival, whatever the nose; a refusal is said at the press, not sent.
        if (warpStartSeq || !state || !stats) break;
        const refused = quickWarpRefusal({ flightPath: false, inCombat, system: SOL, state, stats });
        if (refused) { warnWarp(refused); break; }
        openTransporter(null);
        warpStartSeq = ctx.send("quickWarp", {});
        break;
      }
      case "interact": {
        // Warp outranks the beacon and the transporter; a refusal is said at the press, not sent.
        const candidate = warpOnNose();
        if (candidate && state && stats && warpAtMaxSpeed(state, stats)) {
          if (warpStartSeq) break;
          const region = courseRegion();
          const refused = warpFlightRefusal({ flightPath: false, inCombat, system: SOL, state, stats }, candidate.id, region);
          if (refused) { warnWarp(refused); break; }
          openTransporter(null);
          warpStartSeq = ctx.send("warpStart", region === null ? { anchorId: candidate.id } : { anchorId: candidate.id, courseRegion: region });
          break;
        }
        if (race.action(a)) break;
        const zone = ownDockZone();
        if (zone) {
          if (transporter.open) transporter.tiles.beam(text => ctx.warn(text));
          else if (ownDock() === zone) { if (!transportAsk) transportAsk = ctx.travel(null); }
          else ctx.warn(HELM_PRESS.SHIP_MOVING, "SHIP_MOVING");
        }
        break;
      }
    }
    return true;
  }

  function clearTarget(): boolean {
    if (!active || !target) return false;
    // Always send the stop: a preceding Guns-on command may still be awaiting its acknowledgement.
    setGuns(false);
    target = null;
    return true;
  }

  // ---- dev hooks for the shot tools and the flight sandbox: a page opened with ?dev or ?sandbox only, none in a release bundle
  const devHooks = (): SpaceDevHooks => ({
    camera(c) { override = c; },
    collisions(options) {
      if (options?.enabled === false) clearCollisionOverlay();
      else if (options?.enabled && active) collisionOverlay ??= new CollisionOverlay(ctx.canvas, world, SOL);
      if (options) collisionOverlay?.configure(options);
      return collisionOverlay ? { ...collisionOverlay.state } : {
        enabled: false, bounds: false, reach: 1200, drawn: 0, spheres: 0, boxes: 0, ellipsoids: 0,
        broad: 0, segments: 0, capped: false, at: 0,
      };
    },
    exterior() {
      if (!exteriorFrame.at) return null;
      let visible = 0;
      for (const instance of ctx.renderer.space.instances) if (instance.visible && instance.cover > 0) visible++;
      return {
        camera: { eye: [...exteriorFrame.eye], target: [...exteriorFrame.target], up: [...exteriorFrame.up], fovY: exteriorFrame.fovY, near: exteriorFrame.near },
        focus: [...exteriorFrame.focus], at: exteriorFrame.at, window: exteriorFrame.window,
        origin: [...ctx.renderer.space.originAt], residents: ctx.renderer.space.instances.size, visible,
      };
    },
    rings(seconds) { race.rings(seconds); },
    traffic(seconds) { trafficSeconds = seconds ?? null; },
    activity(options) {
      if (options?.traffic !== undefined) trafficEnabled = options.traffic;
      if (options?.landmarks !== undefined) {
        landmarksEnabled = options.landmarks;
        scenery?.landmarks(landmarksEnabled);
      }
      return { traffic: trafficEnabled, landmarks: landmarksEnabled, debris: scenery?.debris(options?.debris) ?? null, motion: scenery?.motion(options?.motion) ?? null, fields: scenery?.fields(options?.fields) ?? null, civilians: civilianCount, landmarkInstances: scenery?.landmarks() ?? null };
    },
    flight() {
      return state ? {
        position: [...state.position], velocity: [...state.velocity], mode: flightPath ? "FLIGHT_PATH" : "FLIGHT",
        eye: lastView ? [...lastView.eye] : null, rotation: lastView ? [...lastView.rotation] : null,
        at: ctx.now(), trafficEpochMs: trafficSchedule.epochMs,
      } : null;
    },
    travel() {
      if (!active || !travelState || !state || !stats) return null;
      const region = courseRegion(), candidate = warpTarget(SOL, state, region);
      return { state: cloneState(travelState), at: travelAt, authoritativeAt, flightPath, candidateId: candidate?.id ?? null,
        readiness: warpFlightRefusal({ flightPath: !!flightPath, inCombat, system: SOL, state, stats }, candidate?.id ?? null, region) ?? "READY",
        orbit: camera.orbit({ yaw: 0, pitch: 0 }) };
    },
    pose(p) {
      ctx.send("dev", { id: Date.now(), op: "system.teleport", args: p });
    },
    starMap(open) {
      map.toggle(open);
    },
    hud(on) {
      hudShown = on;
      hud.show(helmHudShown(on, active));
      combat.show(on && active ? "HELM" : on && cabinActive ? "ABOARD" : null);
      targetHud.show(helmTargetShown(on, active, derelict !== null));
      // Recording-only visibility includes the dev bar, menu buttons and chat.
      setCover("recording", !on);
    },
    course(target) {
      setCourse(target);
    },
    navigation() {
      return { target: course ? { ...course } : null, destination: destination ? { ...destination, position: [...destination.position] } : null };
    },
    markers() {
      return drawnMarkers.map(({ id, name, kind, position, selected, onScreen }) => ({ id, name, kind, position: [...position], selected: !!selected, onScreen }));
    },
    select(id) {
      retarget(id);
    },
    guns: setGuns,
    ability: slot => useAbility(slot),
    project(position) {
      if (!active || !lastView) return null;
      const point = project(position, lastView.eye, lastView.rotation, lastView.w, lastView.h, { ahead: false, x: 0, y: 0, dx: 0, dy: 0 });
      return point.ahead && point.x >= 0 && point.x <= lastView.w && point.y >= 0 && point.y <= lastView.h ? { x: point.x, y: point.y } : null;
    },
    throttle(value) {
      if (!pilot || !Number.isFinite(value)) return;
      devThrottle = Math.max(0, Math.min(1, value));
      samples.changed();
    },
    steer(yaw, pitch = 0) {
      const axis = (v: number) => Math.max(-1, Math.min(1, v));
      devStick = yaw === null ? null : { yaw: axis(yaw), pitch: axis(pitch) };
      samples.changed();
    },
    orbit(yaw, pitch, held = true) {
      camera.place(yaw, pitch);
      devOrbit = held && (yaw !== 0 || pitch !== 0);
    },
    freeze(on) {
      frozen = on;
    },
    watch(id, behind = false, from) {
      watched = id === null ? null : { id, behind, from };
    },
    trace(on) {
      if (on) helmTrace.clear();
      return on ? [] : helmTrace.recent();
    },
  });
  const params = new URLSearchParams(location.search);
  if ((typeof __FRONTIER_DEV__ === "undefined" || __FRONTIER_DEV__) && (params.has("dev") || params.has("sandbox"))) {
    // The dev panels' mountDev also creates window.frontierDev; whichever comes first, the hooks land on the same object.
    const host = window as unknown as { frontierDev?: { space?: SpaceDevHooks } };
    (host.frontierDev ??= {}).space = devHooks();
  }

  return {
    prepare() {
      if (!scenery) {
        scenery = createScenery(ctx);
        scenery.visible(false);
      }
      return scenery.ready;
    },
    received(stampedAt, serverNow) { replica.received(stampedAt, serverNow); },
    dispose() {
      clearCollisionOverlay();
      combat.exit();
      race.show(false);
      miningFx.clear();
      cabinActive = false;
      pilot = null;
      ships.dispose();
      scenery?.dispose();
      hud.dispose();
      map.dispose();
      stationDock.dispose();
      race.dispose();
      targetHud.dispose();
      speech.dispose();
      speechLayer.remove();
    },
    cabin(snapshot) {
      cabinActive = !!snapshot?.space;
      arcadeStage.frame(null, [0, 0, 0], 0);
      pilot = null;
      rollPilot = null;
      pendingState = null;
      correction.reset();
      bank.reset();
      chaseBoom.reset();
      peerShips.clear();
      replica.clear();
      bolts.length = 0;
      miningFx.clear();
      combat.show(null);
      race.show(false);
      if (!snapshot?.space) {
        ships.visible(false);
        scenery?.visible(false);
        session = null;
        state = null;
        flightPath = null;
        return;
      }
      session = snapshot.space;
      seed(session, snapshot.player.name ?? null, snapshot.player.level ?? character?.level);
      pilot = new Pilot(SOL, stats!, world, session.state.state, session.state.context, session.state.at);
      pilot.reconcile(session.state, session.state.at);
      state = pilot.state;
      flightPath = session.state.flightPath;
      rollPilot = rideRolling(session.state, session.state.at);
      derelict = session.state.derelict;
      authoritativeAt = session.state.at;
      predictedInput = session.state.input;
      combat.show(hudShown ? "ABOARD" : null);
      race.show(true);
      trafficSchedule = snapshot.space.traffic;
      scenery!.setBroken(broken);
      scenery!.visible(true);
      scenery!.light();
    },
    cabinPose(dt, serverNow) {
      if (!cabinActive || !session || !pilot || !state) return null;
      // Reconcile the preceding interval with authoritative controls, then refresh them after any rebase.
      followShipInput();
      const pose = advanceShip(pilot, dt, serverNow, followShipInput);
      cabinPresentation.position = pose.position; cabinPresentation.orientation = pose.orientation; cabinPresentation.velocity = state.velocity;
      return cabinPresentation;
    },
    drawCabin(ship, camera, dt, serverNow) {
      if (!cabinActive || !session) return;
      ownFrameShip.id = session.ship.id; ownFrameShip.hull = session.ship.hull;
      ownFrameShip.position = ship.position as Vec3; ownFrameShip.orientation = ship.orientation as Quat;
      combatShips[0] = ownFrameShip;
      placePeers(serverNow, dt);
      let count = 0, combatCount = 1;
      for (const peer of poses) {
        frameShips[count++] = peer;
        if (!peer.entity.lingering) combatShips[combatCount++] = peer;
      }
      combatShips.length = combatCount;
      combat.place(serverNow, combatShips);
      combat.frame(inDeepSpace(ship.position as Vec3));
      flyBolts(dt);
      count = placeCivilians(ship.position, serverNow, count);
      frameShips.length = count;
      ships.set(frameShips);
      ships.visible(true);
      rotate(ship.orientation, camera.eye, cabinEye);
      add(ship.position, cabinEye, cabinEye);
      sub(camera.target, camera.eye, cabinDirection);
      rotate(ship.orientation, cabinDirection, cabinDirection);
      rotate(ship.orientation, camera.up ?? [0, 1, 0], cabinUp);
      lookRotation(cabinDirection, cabinUp, cabinRotation);
      drawEnvironment(cabinEye, cabinRotation, camera.fovY, camera.near, ship.position, dt, serverNow, camera, () => {
        effectsView.position = ship.position as Vec3; effectsView.eye = cabinEye; effectsView.rotation = cabinRotation;
        const ride = session?.state.flightPath;
        effectsView.fovY = camera.fovY; effectsView.seconds = dt; effectsView.velocity = ship.velocity as Vec3; effectsView.warping = ride?.kind === "WARP" && flightPathJumped(ride, serverNow);
        drawWorldFx(effectsView, serverNow);
        race.frame({ view: effectsView, ship: ship.position as Vec3, now: serverNow, flying: false, hudShown: false, discovered, questRings: questRings(character, ship.position as Vec3, questCourses) });
      });
      effectsView.eye = drawnView.eye; effectsView.rotation = drawnView.rotation; effectsView.fovY = helmFov(css.w, css.h);
    },
    drawArcade(ship, show, dt, serverNow) {
      const view = arcadeStage.frame(cabinActive && session ? show : null, ship.position as Vec3, dt);
      if (!view) return false;
      drawEnvironment(view.eye, view.rotation, view.fovY, view.near, view.focus, dt, serverNow, null, () => arcadeStage.sprites(view, dt), view.radius);
      return true;
    },
    get flying() {
      return active && flightPath === null && derelict === null && !otherFlies && pilot !== null;
    },
    get view() {
      return lastView;
    },
    ownPosition(out) {
      if (!active || !lastView || !session) return false;
      const position = ownFrameShip.position;
      out[0] = position[0]; out[1] = position[1]; out[2] = position[2];
      return true;
    },
    project: (position, out) => projectToHud(position, out),
    floatAnchor(id, out) {
      if (!active || !lastView) return false;
      if (hud.plateTop(id, out)) return true;
      const entity = replica.entities.get(id);
      const position = id === selfId ? session ? ownFrameShip.position : null
        : !entity || entity.lingering ? null
        : combat.bodyAt(id)?.position ?? replica.motionAt(id, ctx.now())?.position ?? entity.motion.position;
      if (!position) return false;
      floatAt[0] = position[0]; floatAt[1] = position[1] + FLOAT_LIFT; floatAt[2] = position[2];
      return projectToHud(floatAt, out);
    },
    selectSelf() {
      if (session) retarget(session.ship.id);
    },
    get starMapOpen() {
      return map.open;
    },
    get helm() {
      return active && helmDrawn ? helmReadout : null;
    },
    setCharacter(characterId) { map.setCharacter(characterId); },
    resetMap() {
      discovered.clear();
      course = destination = null;
      map.reset();
      map.setCharacter(null);
    },
    groundStarMap(zoneId) {
      const station = SOL.stations.find(station => station.zone === zoneId);
      if (!station) return;
      discovered.add(station.id);
      map.update({ ship: [...station.position], hull: null, forward: [0, 0, -1], discovered, course, quests: [] });
      map.toggle(true);
    },
    cabinStarMap(open, ship, known) {
      for (const id of known) discovered.add(id);
      map.toggle(open);
      if (!map.open || !ship) return;
      const position = [...ship.position] as Vec3, quests: NavigationGuide[] = [];
      for (const guide of questGuides(character)) if (guide.marker) quests.push(guide.marker);
      map.update({
        ship: position, hull: stats, forward: forwardOf([...ship.orientation] as Quat), discovered,
        course, quests,
      });
    },
    enter(snapshot, continuing = false) {
      const ready = snapshot as SessionReady;
      const changedShip = session?.ship.id !== ready.space?.ship.id;
      session = ready.space ?? null;
      if (!session) return;
      destination = resolveNavigationTarget(SOL, course);
      if (!destination) course = null;
      seed(session, ready.player.name ?? null, ready.player.level ?? character?.level);
      trafficSchedule = session.traffic;
      trafficSeconds = null;
      pilot = new Pilot(SOL, stats!, world, session.state.state, session.state.context, session.state.at);
      pilot.reconcile(session.state, session.state.at);
      state = pilot.state;
      flightPath = session.state.flightPath;
      rollPilot = rideRolling(session.state, session.state.at);
      derelict = session.state.derelict;
      inCombat = session.state.inCombat;
      warpStartSeq = leaveSeq = 0;
      authoritativeAt = session.state.at;
      resetControls();
      correction.reset();
      if (!continuing || changedShip) {
        bank.reset();
        chaseBoom.reset();
      }
      peerShips.clear();
      pendingState = null;
      shakeTick = session.state.at;
      if (!continuing) effectSeconds = 0;
      drawnRotation = state.orientation;
      target = auto;
      pending.clear();
      cooldownAhead.clear();
      shotAhead = null;
      endVolleyAhead();
      autoRequest = null;
      selfId = ready.player.id;
      bolts.length = 0;
      watched = null;
      press = null;
      devStick = null;
      if (changedShip) {
        camera.reset();
        devOrbit = otherFlies = false;
        lastView = null;
        visibleMarkers.clear();
        rockPlates.rocks.clear();
      }
      frozen = false;
      replica.clear();
      replica.reset(ready.player);
      active = true;
      scenery!.visible(true);
      scenery!.landmarks(landmarksEnabled);
      scenery!.setBroken(broken);
      ships.visible(true);
      hud.show(helmHudShown(hudShown, true));
      race.show(true);
      combat.show(hudShown ? "HELM" : null);
      targetHud.show(hudShown);
      if (!continuing) {
        ctx.canvas.classList.add("game-cursor");
        ctx.canvas.style.setProperty("--game-cursor", GAME_CURSORS.default);
        cursor = "default";
        scenery!.light();
        ctx.renderer.cut();
        ctx.canvas.addEventListener("pointerdown", onPointerDown);
        ctx.canvas.addEventListener("pointermove", onPointerMove);
        ctx.canvas.addEventListener("pointerup", onPointerUp);
        ctx.canvas.addEventListener("longpress", onLongPress);
        ctx.canvas.addEventListener("lostpointercapture", onLostCapture);
        ctx.canvas.addEventListener("pointerleave", onPointerLeave);
        mouselookOff.push(ctx.mouselook.onLook(mouseLooked), ctx.mouselook.onChange(syncAim));
      }
    },
    exit() {
      clearCollisionOverlay();
      active = false;
      onPointerLeave();
      ctx.canvas.classList.remove("game-cursor");
      ctx.canvas.style.removeProperty("--game-cursor");
      objects.clear();
      pickObjects.length = 0;
      visibleMarkers.clear();
      rockPlates.rocks.clear();
      resetControls();
      pilot = null;
      rollPilot = null;
      warpStartSeq = leaveSeq = 0;
      pending.clear();
      cooldownAhead.clear();
      shotAhead = null;
      endVolleyAhead();
      autoRequest = null;
      inCombat = false;
      correction.reset();
      bank.reset();
      chaseBoom.reset();
      peerShips.clear();
      pendingState = null;
      hud.show(false);
      targetHud.show(false);
      map.toggle(false);
      ships.visible(false);
      scenery?.visible(false);
      ctx.canvas.removeEventListener("pointerdown", onPointerDown);
      ctx.canvas.removeEventListener("pointermove", onPointerMove);
      ctx.canvas.removeEventListener("pointerup", onPointerUp);
      ctx.canvas.removeEventListener("longpress", onLongPress);
      ctx.canvas.removeEventListener("lostpointercapture", onLostCapture);
      ctx.canvas.removeEventListener("pointerleave", onPointerLeave);
      for (const off of mouselookOff.splice(0)) off();
      syncAim();
      press = null;
      openTransporter(null);
      bolts.length = 0;
      miningFx.clear();
      combat.show(null);
      race.show(false);
      ctx.audio.flight(null);
      speech.clear();
    },
    message,
    frame,
    action,
    clearTarget,
    select: retarget,
  };
}
