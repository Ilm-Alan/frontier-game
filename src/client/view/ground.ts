// The ground view (the zone view and the interior view): the people, enemies and their effects
// on foot, either in a zone (Faraday Station's resident rooms, its crew at work, the ships parked outside its windows)
// or aboard a ship (its cabin, with live space behind the windows). It draws the view the follow camera frames
// (scenes/follow-camera.ts, told what to frame by `framing`), lights the frame under the look where the eye stands
// (light-field.ts), and draws the DOM overlays (nameplates, bubbles, markers).
import type { Bake } from "../../engine/bake-format";
import { type Quat, type Vec3 } from "../../engine/math";
import type { Camera, Lighting } from "../../engine/lighting";
import { lightingOf } from "../../engine/look";
import type { SkyView, Vec3d } from "../../engine/space";
import { bodyCover, PERSON_NEAR, verticalFov, type CameraPose, type CameraSpace, type Framing } from "../../shared/camera";
import { CONTENT } from "../../shared/content";
import { CABIN_LOOK } from "../../shared/look";
import type { Emote } from "../../shared/emotes";
import type { ActionId, Cast, CharacterView, CombatHit, CombatLaunch, Entity, EventId, Motion, ServerEvents } from "../../shared/protocol";
import type { Telegraph } from "../../shared/protocol/zone";
/** The ships waiting outside a station's windows, as the zone tells them: which hull stands at each berth. */
type WaitingShips = ServerEvents["window_ships"]["ships"];
import { COMBAT } from "../../shared/rules";
import { interactableFocus, interactableNormal, WORLD_ID, zoneGeometry } from "../../shared/world";
import { CABIN_PROBE_SPACING, cabinShellBoxes, cabinCameraSpace, cabinOf, cabinProbeBoxes } from "../../shared/space";
import { trafficPose } from "../../shared/traffic";
import { DRESSING_RANGE, WINDOW_DRESSING, yawQuatDegrees } from "../../shared/window-dressing";
import type { ShipInterior } from "../../shared/interior";
import type { AudioFrame } from "../audio";
import { cabinLightField, stationLookAt } from "./light-field";
import { contactDrawnAt, type ObjectiveMarker } from "../hud/objectives";
import type { DecorShown, Ray } from "../hud/decorate";
import type { ShipModels, ShipPose } from "../space/ships";
import type { ActorStats, Actors } from "./actors";
import { cabinBaker } from "./cabin-light";
import { cabinKey, disposeCabinModel, loadCabinModel, type CabinModel } from "./cabin-model";
import { TRANSPORT } from "../beats";
import { consumable } from "../../shared/consumables";
import { LOOT_GONE_FADE, type AnchorName } from "./context";
import { createCrew } from "./crew";
import { createEffects, type EffectOptions, type EffectTrace } from "./effects";
import type { EffectId } from "./effect-ids";
import type { View } from "./index";
import { createLabels } from "./labels";
import type { BubbleLine } from "./speech";
import { createMarkers } from "./markers";
import { createChests } from "./chests";
import { createWorldChanges } from "./world-changes";
import { createDecor } from "./decor";
import { createBuildMarks } from "./build-marks";
import { createPets } from "./pet";
import { cabinSky, cabinSun, zoneSky } from "./sky";
import { createStation, Graphics, loadZoneLight, provideZoneGround, type Station } from "./station";
import { arrivalRooms } from "../../shared/room-residency";
import { createTelegraphs } from "./telegraphs";
import { createYardLife, type YardLife } from "./yard-life";
import { createStardust } from "./stardust";
import { createTrainingTargets, type TrainingTargets } from "./training";
import { zoneRelease } from "./zone-residency";
import { cpuTimer } from "../cpu-timing";
import { EyeSight, pickTraining, pickWork, trainingCapsule, type Capsule } from "./picking";
import { frustumPlanes, pointerRay, sphereInFrustum } from "./frustum";
import { BoxIndex } from "../../shared/collision";
import { RUN_SPEED, type GroundWorld } from "../../shared/ground";
import { createTracks, landingForce } from "./tracks";

/** Below this pace (m/s) a footfall is a walk's: it kicks up less. */
const PACED = RUN_SPEED * 0.6;
/**
 * A landing on open ground, by how hard it comes down (tracks.ts `landingForce`: none for a jump on the flat). Its thud
 * is `quietDb` down for that jump; the player's own captain's jolts the camera up to `kick` metres at the hardest, over `ms`.
 */
const LANDING = { quietDb: -9, kick: 0.12, ms: 180 } as const;

declare global {
  interface Window {
    /**
 * Dev only (`?dev`): the effects' recent plays, a hold on their clocks and the telegraphs' for stills (now, or once
 * the next `id` played is `seconds` old), any effect played at a point, and the furthest telegraph's progress.
 */
    frontierFx?: {
      trace(): readonly EffectTrace[]; hold(on: boolean): void; holdAt(id: EffectId, seconds: number): void;
      play(id: EffectId, at: Vec3, options?: EffectOptions): void; tells(): number;
    };
  }
}

const DEGREES = Math.PI / 180;
/** How far along the pointer's ray build mode looks for the piece it is on, m: past any cabin's far wall. */
const PIECE_REACH = 100;
const normalize = (v: Readonly<Vec3>): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Where the ground view is: in a zone, aboard a ship, or not drawn (HELM, the menu). */
export type GroundScene = "ZONE" | "INTERIOR" | null;

/** One frame's inputs: the player's drawn feet, the view the follow camera framed, and the clocks. */
interface GroundFrame {
  position: Vec3;
  /** The view (scenes/follow-camera.ts). */
  camera: CameraPose;
  dt: number;
  /** The rAF clock, ms. */
  time: number;
  /** The server clock, ms (the crew keep to it). */
  serverNow: number;
}

export interface GroundView {
  /** Loads the station and lighting, and prepares this position's arrival rooms even when the zone is already resident. */
  loadZone(zoneId: string, position?: Readonly<Vec3>): Promise<void>;
  /** Uploads prepared zone lighting behind the veil, releasing its CPU upload bytes. */
  lightZone(zoneId: string): void;
  /** Throws if the current cabin's required lighting failed; renderer.settling owns pending GPU work. */
  checkReady(): void;
  /** Starts deferred room loading after the first visible frame. */
  streamZone(): void;
  /** Whether a zone's station is loaded (`loadZone`) and not since left (`leaveZones`). */
  hasZone(zoneId: string): boolean;
  /**
 * Takes out every zone's station but `zoneId`'s (none: all, once nothing draws a zone), giving their packs and the
 * renderer's bake back: a zone left for another goes, behind the transfer's black, before the next one loads; the
 * helm and the cabin keep none. A scene showing a zone taken out shows nothing until it is set again.
 */
  leaveZones(zoneId: string | null): void;
  /** Shows the zone's rooms or the cabin (or neither) and places the light probes for it. */
  setScene(scene: GroundScene, zoneId?: string): void;
  /** Aboard: where the ship is in its system and whose it is (the sky through the windows, the cabin's signs). */
  setShip(ship: { position: Vec3d; orientation: Quat; name: string | null } | null): void;
  /**
   * The ground walked now, a zone's or a cabin's: jumps are animated to its gravity's arc. `dust`: it is a world's
   * dust (a zone on a body's surface), which feet mark where it is open ground.
   */
  setGround(ground: GroundWorld, dust: boolean): void;
  /** The sky the last frame was lit by: the station's, or the cabin's. */
  sky(): SkyView;
  /**
   * Aboard: the interior whose cabin is drawn (null: none), its modular rooms, lighting and placed pieces.
   * A cabin not yet loaded is drawn (and its probes placed) once its reusable packs are in.
   */
  setCabin(interior: ShipInterior | null): void;
  /** Aboard, decorating: the pieces drawn instead of the interior's (what was sent laid over it) and the ghosts; null: the interior's own. */
  decorate(shown: DecorShown | null): void;
  /** Build mode's open shelf: its pieces' models fetched ahead. */
  prefetchDecor(items: readonly string[]): void;
  /** Aboard: the helm console is being taken now, so its screens show their working surge. */
  helmWorking(on: boolean): void;
  /** Loads the cabin, its placed pieces and pet models before revealing it. */
  loadCabin(interior: ShipInterior | null): Promise<void>;
  /** Whether cabin, piece and pet models are resident; required lighting still gates the first frame. */
  hasCabin(interior: ShipInterior | null): boolean;
  /** In a zone: the ships waiting at its station, your own first (`window_ships`), for its windows' berths. */
  windowShips(ships: WaitingShips): void;
  setActor(entity: Entity, local?: boolean): void;
  /**
   * Takes an entity's actor away; `despawned` (it went from the world, not from view): a wreck or chest fades out over
   * LOOT_GONE_FADE. `beamed`: a captain taken by the transporter goes in its light instead (Actors.remove).
   */
  removeActor(id: string, despawned?: boolean, beamed?: boolean): void;
  updateActor(id: string, motion: Motion, dt: number, aiming?: boolean, pivot?: boolean, asOf?: number, serverNow?: number): void;
  select(id: string | null): void;
  /** The contact the player is talking to (Actors.talk), which turns to face them; null: none. */
  talk(id: string | null): void;
  /** What the pointer at a CSS pixel picks (view/picking.ts): the nearest along its ray of the actors and training targets by their click volumes and the work things by their focus balls; or null. */
  pick(x: number, y: number): string | null;
  /** Where the pointer at a CSS pixel meets the floor plane at `height` (the placing captain's feet); null looking at or above the horizon. */
  groundAt(x: number, y: number, height: number): Vec3 | null;
  /** The ray from the eye through a CSS pixel, in the frame drawn (the cabin's aboard); null when the camera has none. */
  ray(x: number, y: number): Ray | null;
  /**
   * Aboard, the placed piece `ray` is visibly on, by placement id (build mode's as it shows them): the first drawn
   * surface along it, by the very triangles drawn, unless a pet's body stands before it; null on a room's own surfaces or nothing.
   */
  pieceOn(ray: Ray): string | null;
  /** The ground an ability is being placed on, drawn as it will lie (null ends it). */
  reticle(shape: Telegraph | null): void;
  project(position: Vec3, out: { x: number; y: number }): boolean;
  /** Writes rendered actor feet, or a stationary training target's base; false leaves `out` unchanged. */
  feet(id: string, out: Vec3): boolean;
  /** Where combat text over `id` stands, viewport CSS px: atop its nameplate, or where one would stand; false off screen. */
  floatAnchor(id: string, out: { x: number; y: number }): boolean;
  /**
   * Where the game marks thing `id`: an actor's or training target's plate (its `overhead`, as the nameplates stand),
   * an interactable's surface focus; false when it is not here.
   */
  top(id: string, out: Vec3): boolean;
  bubble(actorId: string, line: BubbleLine): void;
  impact(hit: CombatHit): void;
  attack(sourceId: string, cast: Cast): void;
  /** A player's shot struck at once (no launch): a blow, a zap. */
  shot(sourceId: string, targetId: string, abilityId: string, seed: ActionId | EventId): void;
  /** A projectile leaving (`combat_launch`). */
  launch(launch: CombatLaunch): void;
  charging(id: string, seconds: number | null, channel?: boolean): void;
  utility(sourceId: string, action: Cast, on: "START" | "END"): void;
  phaseShift(sourceId: string, from: Vec3, to: Vec3): void;
  telegraph(id: string, cast: Cast | null, serverNow: number): void;
  levelUp(id: string): void;
  respawned(position: Vec3, seed: string): void;
  /** `id` leaving or arriving where they stand by the transporter: its look round them. */
  beamed(id: string, leaving: boolean): void;
  /** `id`'s beam out, begun on a press, was refused: the figure stands whole again and the beam's sound is dropped. */
  beamUndone(id: string): void;
  /** The local player's emote as pressed, shown until the server's takes over; null ends it. */
  guessEmote(id: string, emote: Emote | null): void;
  /**
 * `id` working a chest or an interactable (a CHEST or INTERACT channel's `objectId`) from where they
 * stand, for `seconds`: they look and reach toward its lock or authored focus (view/chests.ts), and the suit's beam
 * runs from their palm to it; null ends both at once.
 */
  working(id: string, work: { kind: "CHEST" | "INTERACT"; objectId: string; seconds: number } | null): void;
  /** A player's body arriving under that transporter: the person's beam-in (actors.arrive). */
  arrive(id: string): void;
  /** A consumable used: its upper-body suit press or flask sip, and a Jolt's or Tonic's swirl as the palm lands. */
  use(id: string, itemId: string): void;
  setObjectives(markers: readonly ObjectiveMarker[]): void;
  setEligibleObjectives(markers: readonly ObjectiveMarker[]): void;
  /** The interactables whose quest work this captain has done (`doneObjects`): their screens record it, the registry signed. */
  setWorkDone(objectIds: ReadonlySet<string>): void;
  /** This captain's quests: the world changes their stories made show for them alone (view/world-changes.ts). */
  setQuests(character: Pick<CharacterView, "quests" | "completedQuestIds">): void;
  setPings(pings: readonly ServerEvents["map_ping"][]): void;
  /** Poses scenery before supplying its exact obstruction geometry and recoil for the follow camera. */
  framing(dt: number, serverNow: number): Framing;
  /** Dev stills: a fixed camera instead of the boom; null returns control. */
  devCamera(pose: { eye: Vec3; target: Vec3 } | null): void;
  /** Dev stills: the passers-by outside the windows held at this server time (ms); null resumes the live clock. */
  devTraffic(serverMs: number | null): void;
  /** What the actors cost to draw (the `crowd` scenario's readout). */
  actorStats(): ActorStats;
  /** Where each drawn actor's plate (overhead) and feet anchors stand as this frame posed them (the overlay-sync scenarios). */
  actorAnchors(): ActorAnchorProbe[];
  /** Draws the frame; the eye it was drawn from. */
  render(frame: GroundFrame): Readonly<Vec3>;
  /** Every actor and effect goes (a new frame of reference). */
  clear(): void;
}
/** One drawn actor's plate (overhead) and feet anchors in world metres. */
export interface ActorAnchorProbe { id: string; name: string; kind: string; overhead: Vec3; feet: Vec3 }

interface GroundOptions {
  /** The ships outside the windows (Space's createShipModels in WORLD mode). */
  ships: ShipModels;
  /** The local player's Surge, for the Discharge's size. */
  surge(): number;
  /** Before local cabin submission: draws the shared system exterior from this cabin eye and server clock. */
  exterior(camera: Camera, dt: number, serverNow: number): void;
  /** Aboard, before the cabin: draws the cabin arcade's stage instead of the cabin while a game is played (true). */
  stage(dt: number, serverNow: number): boolean;

  zoneId: string;
  arrivalPosition?: Readonly<Vec3>;
  bake: Promise<Bake | null>;
}

/** Loads the zone's rooms, the cabin and the parts, then builds the ground view. */
export async function createGround(view: View, { bake: initialBake, ...options }: GroundOptions): Promise<GroundView> {
  const { ctx, renderer } = view;
  const world = renderer.world;
  const actors: Actors = await view.actors;
  let localId: string | null = null;
  /** The drawn zone's training targets and the one entity `id` is, if it is one: actors draw none of them. */
  const training = (id: string) => {
    const trainingId = entities.get(id)?.trainingId, targets = trainingId ? stations.get(zone ?? "")?.training : undefined;
    return targets ? { targets, trainingId: trainingId! } : null;
  };
  // Effects aim at a training target's struck point as at an actor's chest, and its flinch is the bag's rock.
  const fx = createEffects(ctx, {
    anchor: (id, name, out) => {
      if (actors.anchors.anchor(id, name, out)) return true;
      const target = training(id);
      return !!target && target.targets.anchor(target.trainingId, out);
    },
    yaw: actors.anchors.yaw,
    size: (id, out) => {
      if (actors.size(id, out)) return true;
      const target = training(id);
      return !!target && target.targets.size(target.trainingId, out);
    },
    entity: (id) => actors.entity(id) ?? (training(id) ? entities.get(id) : undefined),
    form: (id, state) => actors.form(id, state),
  }, {
    localId: () => localId, surge: options.surge, recoil: (id, targetId, abilityId) => actors.recoil(id, targetId, abilityId),
    hit: (id, sourceId) => {
      const target = training(id);
      if (target) target.targets.struck(target.trainingId, (sourceId && entities.get(sourceId)?.motion.position) || null);
      else actors.hit(id, sourceId);
    },
  });
  view.hooks.hitStopped = (id) => fx.hitStopped(id);
  // What feet leave on the dust walked now (tracks.ts): dust, a landing's burst and its jolt for the player's own
  // captain, a slide's plume, bootprints. A slide is the air's state with the feet on a face too steep to stand on.
  // The marks are the open ground's alone; the sound and the jolt are the same on a stone's top or a pond's glass.
  // Only a body's ground is dust: open ground built as a deck (Sundown's) kicked the Moon's dust too, when every
  // zone with a height grid counted as dust.
  let walked: GroundWorld | null = null, rolled = 1;
  const roll = (): number => (rolled = (Math.imul(rolled, 1664525) + 1013904223) >>> 0);
  const tracks = createTracks(ctx, () => walked);
  view.hooks.feet = {
    step: (_id, motion, heading, left) => tracks.step(motion.position, heading, left, Math.hypot(motion.velocity[0], motion.velocity[2]) < PACED, roll()),
    land(id, motion, heading, speed) {
      if (!walked?.terrain) return;
      const seed = roll(), hard = landingForce(speed);
      tracks.land(motion.position, heading, speed, seed);
      // The thud is felt through the boots: the player's own in the head, another captain's where they came down.
      const own = id === localId, gainDb = LANDING.quietDb * (1 - hard);
      ctx.audio.cue("land_dust", own ? { seed: `${id}:${seed}`, gainDb, why: "landing" }
        : { at: [motion.position[0], motion.position[1], motion.position[2]], seed: `${id}:${seed}`, gainDb, rolloff: "world", why: "landing" });
      if (own && hard > 0) fx.cameraKick(LANDING.kick * hard, LANDING.ms);
    },
    air(id, motion, dt) {
      if (walked && Math.abs(motion.position[1] - walked.groundHeight(motion.position)) < 0.05 && walked.steep(motion.position)) tracks.slide(id, motion.position, motion.velocity, dt);
    },
    outdoors: () => !!walked?.terrain,
  };
  /** Each zone's station and bake (none for open ground without rooms) as loaded (`loadZone`), until it is left (`leaveZones`): every one hidden but the one drawn. */
  const stations = new Map<string, { station: Station; bake: Bake | null; life: YardLife | null; training: TrainingTargets }>();
  const zoneLoads = new Map<string, Promise<void>>();
  function loadZone(zoneId: string, bake?: Promise<Bake | null>, position?: Readonly<Vec3>): Promise<void> {
    let loading = zoneLoads.get(zoneId);
    if (loading) return loading.then(() => loadZone(zoneId, undefined, position));
    if (!loading) {
      loading = (async () => {
        const dressing = WINDOW_DRESSING[zoneId];
        const ships = dressing && (dressing.berths.length || dressing.traffic?.vehicles.size)
          ? options.ships.prepare(dressing.traffic ? [...dressing.traffic.vehicles.values()].some(vehicle => vehicle.cargo !== null) : false)
          : null;
        const known = stations.get(zoneId);
        if (known) {
          // A visible resident station keeps its uploaded lighting; only the destination's missing rooms are needed.
          if (known.bake && (zone !== zoneId || scene !== "ZONE"))
            Object.assign(known.bake, await loadZoneLight(zoneId, "now", [...new Set([...known.station.residentRooms(), ...arrivalRooms(zoneId, position)])]));
          await Promise.all([known.station.prepare(position), ships]);
          return;
        }
        // Open ground's grid is in before anything asks the zone's geometry (the station's camera space among it).
        await provideZoneGround(zoneId);
        const [station, baked] = await Promise.all([createStation(ctx, zoneId, position), bake ?? loadZoneLight(zoneId, "now", arrivalRooms(zoneId, position)), ships]);
        const roamer = CONTENT.zones[zoneId]?.roamer, life = roamer ? await createYardLife(actors, roamer) : null;
        life?.setVisible(false);
        stations.set(zoneId, { station, bake: baked, life, training: createTrainingTargets(station, zoneId) });
      })();
      zoneLoads.set(zoneId, loading);
      void loading.then(() => zoneLoads.delete(zoneId), () => zoneLoads.delete(zoneId));
    }
    return loading;
  }
  await loadZone(options.zoneId, initialBake, options.arrivalPosition);
  /** The zone's station drawn now (the one last shown). */
  let station = stations.get(options.zoneId)!.station;
  const crew = createCrew(ctx, actors, fx);
  // The telegraphs lie on the open ground walked now, as the tracks do; a deck keeps them flat.
  const telegraphs = createTelegraphs(ctx, { anchor: actors.anchors.anchor, yaw: actors.anchors.yaw, entity: actors.entity }, () => walked);
  if (new URLSearchParams(location.search).has("dev"))
    window.frontierFx = {
      trace: () => fx.trace(), holdAt: (id, seconds) => fx.holdAt(id, seconds), play: (id, at, options) => fx.play(id, at, options),
      tells: () => telegraphs.progress(),
      hold(on) {
        fx.hold(on);
        telegraphs.hold(on);
        stardust.hold(on);
      },
    };
  const markerLayer = document.getElementById("world-markers")!;
  // A training target is no actor: its plate stands over its click volume. A captain the transporter is taking keeps
  // theirs over the going figure.
  function plateAnchor(id: string, name: AnchorName, out: Vec3): boolean {
    if (actors.anchors.anchor(id, name, out) || actors.departingAnchor(id, name, out)) return true;
    const entity = entities.get(id);
    if (name !== "overhead" || entity?.kind !== "TRAINING" || scene !== "ZONE") return false;
    const capsule = trainingCapsule(entity, CONTENT.zones[zone ?? ""]);
    out[0] = capsule.base[0]; out[1] = capsule.base[1] + capsule.height; out[2] = capsule.base[2];
    return true;
  }
  /** The body its plate and bubble are seen by: the actor's, or a training target's click volume. */
  function plateBody(id: string, out: Capsule): boolean {
    if (actors.body(id, out)) return true;
    const entity = entities.get(id);
    if (entity?.kind !== "TRAINING" || scene !== "ZONE") return false;
    const { base, height, radius } = trainingCapsule(entity, CONTENT.zones[zone ?? ""]);
    out.base[0] = base[0]; out.base[1] = base[1]; out.base[2] = base[2];
    out.height = height;
    out.radius = radius;
    return true;
  }
  const labels = createLabels(ctx, {
    anchor: plateAnchor,
    yaw: (id) => actors.anchors.yaw(id),
    presence: (id) => actors.presence(id),
    body: plateBody,
  }, markerLayer);
  const markers = createMarkers(markerLayer);

  // ---- the modular cabin in the ship's frame, with its screens' painted pictures ----
  /** Each cabin once its packs are in, by cabinKey. */
  const cabins = new Map<string, CabinModel>();
  const cabinLoads = new Map<string, Promise<void>>();
  /** The cabin aboard (setCabin): its interior and its key. */
  let aboard: { interior: ShipInterior; key: string } | null = null;
  /**
   * A refit under way: the cabin the aboard one replaced, still drawn and lit until the aboard one's packs are in, so the
   * rooms change in one frame and never stand empty between.
   */
  let held: { interior: ShipInterior; key: string } | null = null;
  /** The cabin drawn now: the aboard one once it is in, till then the one it replaced. */
  const standing = () => aboard && !cabins.has(aboard.key) && held ? held : aboard;
  /** The cabin the last loadCabin or setCabin asked for: it stays as it comes in, beside the one aboard. */
  let asked: string | null = null;
  /** The renderer lighting a cabin from its rooms' bakes; compatibility cabins are lit live instead. */
  const baker = cabinBaker(renderer);
  /**
 * Loads a cabin once; the aboard one is drawn, labelled and lit as it comes in. Only the cabin aboard and the one last
 * asked for stay: any other goes as it comes in, and the rest go as the aboard one does.
 */
  function loadModel(interior: ShipInterior): Promise<void> {
    const key = cabinKey(interior);
    let loading = cabinLoads.get(key);
    if (!loading) {
      loading = loadCabinModel(ctx, interior, !!baker).then(model => {
        cabins.set(key, model);
        if (key !== aboard?.key) {
          leaveCabins(aboard?.key ?? null, asked);
          return showCabin();
        }
        held = null;
        leaveCabins(key, asked);
        showCabin();
        drawCabinGraphics();
        if (scene === "INTERIOR") lightCabin();
      });
      cabinLoads.set(key, loading);
      loading.catch(() => cabinLoads.delete(key));
    }
    return loading;
  }
  /** Takes out every loaded cabin but those of the keys kept and the one a refit still draws. */
  function leaveCabins(...kept: (string | null)[]) {
    for (const [key, model] of cabins) {
      if (kept.includes(key) || key === held?.key) continue;
      disposeCabinModel(ctx, model);
      cabins.delete(key);
      cabinLoads.delete(key);
    }
  }
  /** Shows the standing cabin while the scene is the interior, and no other (the cabins share the ship's frame). */
  function showCabin() {
    // A room shown at a doorway shows through it: that doorway's seal steps aside.
    const seal = buildMarks.hiddenSeal(), shown = standing()?.key;
    for (const [key, { spaces }] of cabins)
      for (const { id, instances } of spaces) for (const instance of instances) world.setVisible(instance, scene === "INTERIOR" && key === shown && id !== seal);
  }
  const cabinGraphics = new Graphics(renderer, "cabin-graphics");
  function drawCabinGraphics() {
    cabinGraphics.clear();
    const drawn = standing(), model = drawn && cabins.get(drawn.key), pieces = decor.screens();
    // The rooms' own painted screens, and those of the pieces placed in them (a console's, a viewscreen's).
    for (const [anchors, pictures] of [[model?.anchors ?? [], model?.pictures], [pieces.anchors, pieces.pictures]] as const)
      for (const row of anchors) {
        const kind = row.extras.anchor, picture = row.extras.picture;
        if (kind !== "screen") continue;
        // A painted screen shows its painting.
        cabinGraphics.add(row.extras as unknown as Parameters<Graphics["add"]>[0], new Float32Array(row.matrix), null,
          typeof picture === "string" ? pictures?.get(picture) ?? null : null);
      }
    cabinGraphics.upload();
  }
  let cabinLightingError: { error: unknown } | null = null;
  /**
   * Aboard: the standing cabin under its light field (space outside its rooms lit as from the helm), its rooms fencing its
   * lamps. Lit from its rooms' bakes (engine/cabin-light.ts) once its packs are in, its decor lit live: a piece placed
   * shows lit from its first frame.
   */
  function lightCabin() {
    cabinLightingError = null;
    const drawn = standing();
    if (!drawn) return;
    const cabin = cabinOf(drawn.interior), boxes = cabinProbeBoxes(cabin), field = cabinLightField(cabin);
    if (!baker) return renderer.placeProbes(boxes, CABIN_PROBE_SPACING, field);
    const model = cabins.get(drawn.key);
    // Still loading: probes until it is in.
    if (!model) return renderer.placeProbes(boxes, CABIN_PROBE_SPACING, field);
    try {
      baker.placeCabin({ boxes, spacing: CABIN_PROBE_SPACING, field, lighting: drawn.interior.lighting, rooms: model.rooms, pieces: decor.pieces() });
    } catch (error) {
      cabinLightingError = { error };
      console.error("Cabin lighting failed", error);
    }
  }
  // The cabin's pet (view/pet.ts), watching whoever is aboard.
  const pets = createPets(ctx, {
    people() {
      if (peopleStale) {
        players.length = 0;
        for (const entity of entities.values()) if (entity.kind === "PLAYER") players.push(entity.id);
        peopleStale = false;
      }
      return players;
    },
    feet: (id, out) => actors.feet(id, out),
    bedHeight: position => decor.bedHeight(position),
  });
  // The cabin's light takes its placed pieces as they change.
  const decor = createDecor(ctx, baker ? () => { if (scene === "INTERIOR") lightCabin(); } : undefined, () => drawCabinGraphics());
  const buildMarks = createBuildMarks(ctx);
  /** Aboard, decorating: what the cabin draws instead of its interior's pieces (DecorShown). */
  let decorated: DecorShown | null = null;
  // The zone's chests, shut or open for this player, from their entities (view/chests.ts).
  const chests = await createChests(ctx);
  // What this captain's stories have changed in the zone, for them alone (view/world-changes.ts).
  const worldChanges = createWorldChanges(ctx);
  // The stardust round what holds something for this player (view/stardust.ts).
  const stardust = createStardust(ctx, (id, out) => actors.size(id, out), (id, out) => actors.anchors.anchor(id, "chest", out), chests.gather);

  // ---- the scene and its light ----
  let scene: GroundScene = null;
  /** The zone drawn (none aboard), whose interactables a worker's beam lands on. */
  let zone: string | null = null;
  /** The sky the last frame was lit by: its station's, or the cabin's. */
  let frameSky: SkyView = zoneSky(WORLD_ID);
  let shipPose: { position: Vec3d; orientation: Quat } | null = null;
  const cabinLook = lightingOf(CABIN_LOOK);
  /** The cabin's sun this frame: lifted off the deck, and what is left of its light near level (view/sky.ts `cabinSun`). */
  const cabinToSun: Vec3 = [0, 1, 0], cabinSunColor: Vec3 = [0, 0, 0];
  function lighting(focus: Vec3): Lighting {
    // In the station the frame's look (its exposure, bloom and fog, the sky's light) is the look where the player's
    // pivot stands (what the frame is about: a third-person camera often stands in the last room), eased across
    // doorways and along links (light-field.ts); every surface is lit under the look where it stands. The sky is the
    // station's own, as it flies (view/sky.ts `zoneSky`), the sun-tracking parts outside turned to its sun; aboard, the
    // sky is wherever the ship has it, and its sun lights the cabin from no flatter than the cabin's least angle.
    const inStation = scene !== "INTERIOR";
    const look = inStation ? stationLookAt(focus[0], focus[2], zone ?? WORLD_ID) : cabinLook;
    const sky = inStation ? zoneSky(zone ?? WORLD_ID) : shipPose ? cabinSky(shipPose.position, shipPose.orientation) : frameSky;
    frameSky = sky;
    if (scene === "ZONE") station.face(sky.sunDirection);
    const staged = scene === "INTERIOR" || scene === "ZONE";
    if (inStation) return { ...look, sunDirection: sky.sunDirection, shadowCenter: focus, sky, figureDimming: staged, figureLight: staged };
    const share = cabinSun(sky.sunDirection, cabinToSun);
    for (let k = 0; k < 3; k++) cabinSunColor[k] = look.sunColor[k]! * share;
    return { ...look, sunDirection: cabinToSun, sunColor: cabinSunColor, shadowCenter: focus, sky, figureDimming: staged, figureLight: staged };
  }

  // ---- outside the windows: the waiting ships at their berths, the passers-by on the server clock ----
  let waiting: WaitingShips = [];
  /** The berths' poses for `waiting` in the zone they were stood for. */
  let berthed: { zone: string; ships: WaitingShips; poses: ShipPose[] } | null = null;
  const shipPoses: ShipPose[] = [];
  const windowPlanes = new Float32Array(20);
  /** Dev stills: the passers-by held at this server time (ms); null keeps the live clock. */
  let heldTraffic: number | null = null;
  function placeWindowShips(serverNow: number) {
    const dressing = scene === "ZONE" && zone ? WINDOW_DRESSING[zone] : undefined;
    if (!dressing) {
      options.ships.set([]);
      return;
    }
    if (berthed?.zone !== zone || berthed.ships !== waiting) berthed = {
      zone: zone!, ships: waiting, poses: waiting.slice(0, dressing.berths.length).map((ship, i): ShipPose => ({
        id: ship.shipId, hull: ship.hull, cargo: null,
        position: dressing.berths[i]!.at, orientation: yawQuatDegrees(dressing.berths[i]!.yaw), outside: true,
      })),
    };
    shipPoses.length = 0;
    shipPoses.push(...berthed.poses);
    // The passers-by are a shared-clock schedule: every client sees them alike.
    const traffic = dressing.traffic;
    if (traffic) for (const vehicle of traffic.vehicles.values()) {
      const pose = trafficPose(traffic, vehicle, heldTraffic ?? serverNow);
      if (Math.hypot(pose.position[0], pose.position[1], pose.position[2]) > DRESSING_RANGE) continue;
      shipPoses.push({ id: vehicle.id, hull: vehicle.hull, cargo: vehicle.cargo, position: pose.position, orientation: pose.orientation, outside: true });
    }
    frustumPlanes(ctx.camera().viewProj, windowPlanes);
    let visible = 0;
    for (const pose of shipPoses) {
      if (sphereInFrustum(windowPlanes, pose.position[0]!, pose.position[1]!, pose.position[2]!, 64)) shipPoses[visible++] = pose;
    }
    shipPoses.length = visible;
    options.ships.set(shipPoses);
  }

  // ---- the camera ----
  /** What the follow camera keeps its eye out of: the cabin aboard, else the station. */
  function cameraSpace(): CameraSpace {
    const space = scene === "INTERIOR" && aboard ? cabinCameraSpace(cabinOf(aboard.interior)) : station.camera;
    return { ...space, obstruction: world.cameraObstruction };
  }
  let reviewPose: { eye: Vec3; target: Vec3 } | null = null;
  let selectedId: string | null = null;
  const entities = new Map<string, Entity>();
  /** The players among `entities`, in its order: rebuilt when an entity comes or goes, so the pets' watch walks a list, not the map. */
  const players: string[] = [];
  let peopleStale = true;
  const pickRay: Vec3 = [0, 0, 0];
  const pickSight = new EyeSight();
  /** The cabin's walls indexed, for the cabin aboard. */
  let cabinOccluders: { key: string; index: BoxIndex } | null = null;
  /** What hides an actor, its plate or its bubble from the eye, or keeps the pointer from it: the zone's walls, or aboard the cabin's, never the props or furniture inside. */
  function occluders(): BoxIndex {
    if (scene === "INTERIOR" && aboard) {
      if (cabinOccluders?.key !== aboard.key)
        cabinOccluders = { key: aboard.key, index: new BoxIndex(cabinShellBoxes(cabinOf(aboard.interior))) };
      return cabinOccluders.index;
    }
    return zoneGeometry(zone ?? WORLD_ID).sightIndex;
  }
  const listener = { position: [0, 0, 0] as Vec3, forward: [0, 0, -1] as Vec3, up: [0, 1, 0] as Vec3 };
  const audioFrame: AudioFrame = { listener, scene: "ZONE", room: null };
  /** The HUD's eligible work: what sparkles. */
  let eligibleObjectives: readonly ObjectiveMarker[] = [];
  /** What each worker is working (an INTERACT channel's objectId), so its screens answer and its work part moves until that worker stops. */
  const workedNow = new Map<string, string>();
  /** The cabin's helm console being taken: its screens show the same working surge. */
  let helmWorked = false;
  const isWorked = (objectId: string) => {
    for (const worked of workedNow.values()) if (worked === objectId) return true;
    return false;
  };
  let workDone: ReadonlySet<string> = new Set();
  let seconds = 0;
  function setActor(entity: Entity, local = false) {
    if (entity.kind === "PET") return pets.set(entity);
    if (local) localId = entity.id;
    entities.set(entity.id, entity);
    peopleStale = true;
    if (scene === "ZONE" && entity.kind === "CHEST") chests.sync(entities.values());
    actors.create(entity, local);
  }

  function render(frame: GroundFrame): Readonly<Vec3> {
    const { position, camera: framed, dt, serverNow } = frame;
    seconds += dt;
    view.menu.hide();
    const aspect = innerWidth / innerHeight;
    const fovY = verticalFov(aspect) * DEGREES;
    const eye: Vec3 = [...(reviewPose ?? framed).eye], target: Vec3 = [...(reviewPose ?? framed).target];
    // The player's body gives way only to the eye actually drawing it, including a dev still. Keeping the previous
    // boom's cover would leave a relocated captain ghosted after the review camera took over.
    actors.setLocalCover(bodyCover(eye, position));
    const camera = { eye, target, fovY, near: PERSON_NEAR };
    view.setCamera(camera);
    // A cabinet played fullscreen draws its own stage, and the cabin waits behind it.
    const staged = scene === "INTERIOR" && options.stage(dt, serverNow);
    if (scene === "INTERIOR" && !staged) options.exterior(camera, dt, serverNow);

    // The listener sits at the local player's head, facing the camera's way.
    listener.position[0] = position[0]; listener.position[1] = position[1] + COMBAT.playerEye; listener.position[2] = position[2];
    const forward = normalize([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]);
    listener.forward.splice(0, 3, ...forward);
    listener.up.splice(0, 3, ...cross(normalize(cross(forward, [0, 1, 0])), forward));
    audioFrame.scene = scene ?? "ZONE";
    audioFrame.room = scene === "ZONE" && zone ? zoneGeometry(zone).roomAt(position[0], position[2]) : null;
    view.audio.frame(audioFrame);
    if (staged) return eye;

    // The parts step and queue their sprites: the crew, the actors' rings and glows, the effects on the posed anchors,
    // the telegraphs, the ships outside, the station's doors and signs or the cabin's.
    if (scene === "ZONE") {
      if (zone) stardust.update(entities, eligibleObjectives, zone, dt);
    }
    actors.frame(dt);
    pets.frame(dt, serverNow);
    fx.update(dt);
    tracks.update(dt, position);
    telegraphs.update(performance.now(), scene !== null);
    placeWindowShips(serverNow);
    if (scene === "ZONE") station.frame(seconds, serverNow, isWorked, workDone);
    if (scene === "INTERIOR") {
      // A cabin's screens live on the same cadence; the helm's console answers the helm being taken.
      const eye = ctx.camera().eye;
      cabinGraphics.update(seconds, serverNow, eye, () => true, () => helmWorked);
      cabinGraphics.draw(ctx.camera(), seconds, () => true);
      buildMarks.frame();
    }

    const { width, height, scale } = view.size();
    cpuTimer.set("recordSubmit");
    const frameLight = lighting(position);
    frameLight.skyTime = serverNow;
    renderer.render(camera, frameLight, width, height, scale);
    cpuTimer.set("hud");

    // The DOM overlays match the frame just drawn.
    const nameplateContacts = labels.sync(entities.values(), { position, visible: scene !== null, localId, localLevel: entities.get(localId ?? "")?.level ?? 1,
      selectedId, now: performance.now(), serverNow, occluders: occluders(), departing: actors.departing() });
    markers.update(position, ctx.camera(), scene !== null, nameplateContacts, selectedId);
    cpuTimer.set("animationScene");
    return eye;
  }

  function removeActor(id: string, despawned = false, beamed = false) {
    const kind = entities.get(id)?.kind;
    const fade = despawned && (kind === "CORPSE" || kind === "CHEST") ? LOOT_GONE_FADE : 0;
    // A captain the transporter takes keeps their plate while the figure goes (labels sweep it once gone).
    if (!beamed) labels.remove(id);
    pets.remove(id);
    if (beamed) actors.remove(id, TRANSPORT.seconds, true);
    else actors.remove(id, fade);
    entities.delete(id);
    workedNow.delete(id);
    peopleStale = true;
    if (scene === "ZONE") chests.sync(entities.values(), fade);
  }

  const groundView: GroundView = {
    loadZone: (zoneId, position) => loadZone(zoneId, undefined, position),
    lightZone(zoneId) {
      const shown = stations.get(zoneId);
      if (!shown) throw new Error(`zone ${zoneId} is not loaded`);
      shown.station.light(shown.bake);
    },
    checkReady() {
      if (scene === "INTERIOR" && cabinLightingError) throw cabinLightingError.error;
    },
    streamZone() { station.stream(); },
    hasZone: (zoneId) => stations.has(zoneId),
    leaveZones(zoneId) {
      const { leave, bake } = zoneRelease(stations.keys(), zoneId);
      for (const id of leave) {
        const { station: gone, life } = stations.get(id)!;
        if (zone === id) groundView.setScene(null);
        life?.dispose();
        gone.dispose();
        stations.delete(id);
        zoneLoads.delete(id);
      }
      if (bake) renderer.releaseBaked();
    },
    setScene(next, zoneId = WORLD_ID) {
      scene = next;
      const shown = stations.get(zoneId);
      const drawn = next;
      if (next === "ZONE" && !shown) throw new Error(`zone ${zoneId} is not loaded`);
      for (const [id, each] of stations) {
        const on = drawn === "ZONE" && id === zoneId;
        each.station.setVisible(on);
        each.life?.setVisible(on);
      }
      if (shown) station = shown.station;
      // The crew keep Faraday's rooms.
      crew.setVisible(drawn === "ZONE" && zoneId === WORLD_ID);
      actors.setVisible(drawn !== null);
      pets.setVisible(drawn === "INTERIOR");
      showCabin();
      decor.setVisible(drawn === "INTERIOR");
      buildMarks.setVisible(drawn === "INTERIOR" && !!decorated);
      zone = drawn === "ZONE" ? zoneId : null;
      chests.setZone(zone);
      worldChanges.setZone(zone);
      if (zone) chests.sync(entities.values());
      // Hidden ground keeps its lighting resident; the helm draws with independent exterior lighting.
      if (drawn === "ZONE") station.light(shown!.bake);
      else if (drawn === "INTERIOR") lightCabin();
      if (drawn !== "ZONE") options.ships.set([]);
      eligibleObjectives = [];
      markers.set([]);
      labels.setObjectives([]);
      markers.pings([]);
      renderer.cut();
    },
    sky: () => frameSky,
    setShip(next) {
      shipPose = next && { position: next.position, orientation: next.orientation };
    },
    setGround(next, dust) {
      const dusty = dust ? next : null;
      if (dusty !== walked) tracks.clear();
      walked = dusty;
      actors.setGround(next);
    },
    helmWorking(on) {
      helmWorked = on;
    },
    setCabin(interior) {
      const key = interior && cabinKey(interior), changed = key !== (aboard?.key ?? null), was = standing();
      asked = key;
      aboard = interior && key ? { interior, key } : null;
      if (changed) {
        // Rooms joined, turned or taken out: the cabin that stood keeps standing while the new one's packs come in.
        held = aboard && was && cabins.has(was.key) && !cabins.has(aboard.key) ? was : null;
        // The new cabin's packs held first, so those it shares with the one left stay.
        if (interior) void loadModel(interior);
        leaveCabins(key);
        showCabin();
        drawCabinGraphics();
        if (scene === "INTERIOR") lightCabin();
      }
      decor.set(interior && (decorated?.interior ?? interior));
    },
    decorate(shown) {
      decorated = shown;
      decor.set(shown?.interior ?? aboard?.interior ?? null);
      decor.ghosts(shown?.ghosts ?? []);
      pets.ghosts(shown?.ghosts ?? []);
      decor.outline(!!shown, shown?.lit ?? [], shown?.blocked ?? []);
      pets.outline(!!shown, shown ? shown.interior.placements.flatMap(placement => shown.lit.includes(placement.id) ? [placement.item] : []) : []);
      buildMarks.set(shown?.doorways ?? [], shown?.room ?? null, shown?.ghosts ?? [], shown?.door ?? null);
      buildMarks.setVisible(!!shown && scene === "INTERIOR");
      showCabin();
    },
    prefetchDecor: items => decor.prefetch(items),
    async loadCabin(interior) {
      if (interior) asked = cabinKey(interior);
      await Promise.all([interior ? loadModel(interior) : null, decor.load(interior), pets.prepare(interior)]);
    },
    hasCabin: interior => !!interior && cabins.has(cabinKey(interior)) && decor.ready(interior) && pets.ready(interior),
    windowShips(ships) {
      waiting = ships;
    },
    setActor,
    removeActor,
    updateActor(id, motion, dt, aiming, pivot, asOf, serverNow) {
      if (pets.move(id, motion)) return;
      fx.statuses(id);
      actors.update(id, motion, dt, aiming, pivot, asOf, serverNow);
      contactDrawnAt(id, motion.position);
    },
    select(id) {
      selectedId = id;
      actors.select(id);
    },
    talk(id) {
      actors.talk(id);
    },
    framing(dt, serverNow) {
      if (scene === "ZONE") {
        if (zone === WORLD_ID) crew.update(serverNow, dt);
        stations.get(zone ?? "")?.life?.update(serverNow);
        stations.get(zone ?? "")?.training.update(dt);
        chests.update(dt);
        station.pose(dt, serverNow);
      }
      return { aspect: innerWidth / innerHeight, kick: fx.kick(), ...cameraSpace() };
    },
    pick(x, y) {
      const plate = labels.pick(x, y);
      if (plate !== null) return plate;
      const camera = ctx.camera();
      if (!pointerRay(camera.viewProj, camera.eye, x, y, pickRay)) return null;
      const walls = pickSight.aim(occluders(), camera.eye), places = CONTENT.zones[zone ?? ""];
      let nearest = actors.pick(camera.eye, pickRay, walls);
      if (scene !== "ZONE") return nearest?.id ?? null;
      for (const found of [pickTraining(entities.values(), places, camera.eye, pickRay, walls),
        pickWork(entities.values(), places, camera.eye, pickRay, walls, x, y, ctx.project, chests.hit)])
        if (found && (!nearest || found.distance < nearest.distance)) nearest = found;
      return nearest?.id ?? null;
    },
    project: (position, out) => ctx.project(position, out),
    floatAnchor: (id, out) => labels.floatAnchor(id, out),
    feet(id, out) {
      if (actors.anchors.anchor(id, "feet", out)) return true;
      const entity = entities.get(id);
      if (scene !== "ZONE" || entity?.kind !== "TRAINING") return false;
      const position = entity.motion.position;
      out[0] = position[0]; out[1] = position[1]; out[2] = position[2];
      return true;
    },
    top(id, out) {
      if (plateAnchor(id, "overhead", out)) return true;
      const objectId = entities.get(id)?.objectId, object = objectId ? CONTENT.zones[zone ?? ""]?.interactables.find(({ id }) => id === objectId) : undefined;
      if (!object) return false;
      out.splice(0, 3, ...interactableFocus(zone ?? "", object));
      return true;
    },
    bubble: (actorId, line) => labels.bubble(actorId, line),
    impact: (hit) => fx.impact(hit),
    attack: (sourceId, cast) => fx.attack(sourceId, cast),
    shot: (sourceId, targetId, abilityId, seed) => fx.shot(sourceId, targetId, abilityId, seed, 0),
    launch: (launch) => fx.launch(launch),
    charging: (id, seconds, channel) => fx.charging(id, seconds, channel),
    utility(sourceId, action, on) {
      // A cast taking hold tells its gesture; one letting go (a charged release) fires its clip.
      if (on === "END") actors.recoil(sourceId, action.targetId ?? null, action.abilityId);
      else actors.selfCast(sourceId, action.abilityId);
      fx.utility(sourceId, action, on);
    },
    phaseShift: (sourceId, from, to) => fx.phaseShift(sourceId, from, to),
    telegraph: (id, cast, serverNow) => telegraphs.telegraph(id, cast, serverNow),
    reticle: shape => telegraphs.reticle(shape),
    ray(x, y) {
      const camera = ctx.camera(), direction: Vec3 = [0, 0, 0];
      return pointerRay(camera.viewProj, camera.eye, x, y, direction) ? { origin: [...camera.eye] as Vec3, direction } : null;
    },
    pieceOn({ origin, direction }) {
      const interior = decorated?.interior ?? aboard?.interior;
      if (!interior || scene !== "INTERIOR") return null;
      const to: Vec3 = [origin[0] + direction[0] * PIECE_REACH, origin[1] + direction[1] * PIECE_REACH, origin[2] + direction[2] * PIECE_REACH];
      const surface = decor.pick(origin, to), pet = pets.pick(origin, direction);
      const petPiece = pet && (!surface || pet.distance < surface.along * PIECE_REACH) ? interior.placements.find(placement => placement.item === pet.item) : undefined;
      return petPiece?.id ?? surface?.id ?? null;
    },
    groundAt(x, y, height) {
      const camera = ctx.camera();
      if (!pointerRay(camera.viewProj, camera.eye, x, y, pickRay) || pickRay[1] >= -1e-6) return null;
      const along = (height - camera.eye[1]) / pickRay[1];
      return along > 0 ? [camera.eye[0] + pickRay[0] * along, height, camera.eye[2] + pickRay[2] * along] : null;
    },
    levelUp: (id) => fx.levelUp(id),
    respawned: (position, seed) => fx.respawned(position, seed),
    beamed: (id, leaving) => fx.beamed(id, leaving),
    beamUndone: (id) => fx.beamUndone(id),
    guessEmote: (id, emote) => actors.guessEmote(id, emote),
    working(id, work) {
      // What they work: a chest's lock as seen from where they stand, or an interactable's focus and the face it stands off.
      const feet: Vec3 = [0, 0, 0], at: Vec3 = [0, 0, 0];
      let found = false, face: Vec3 | null = null;
      if (work?.kind === "CHEST") found = actors.feet(id, feet) && chests.lock(work.objectId, feet, at);
      else if (work) {
        const object = CONTENT.zones[zone ?? ""]?.interactables.find(({ id: object }) => object === work.objectId);
        if (object) {
          at.splice(0, 3, ...interactableFocus(zone ?? "", object));
          face = interactableNormal(zone ?? "", object);
        }
        found = !!object;
      }
      actors.work(id, found ? at : null);
      fx.working(id, found && work ? { to: at, seconds: work.seconds, face } : null);
      // A screen the work touches takes it: it brightens and shows its working readout until the channel goes; a work
      // part moves. Another worker's channel ending leaves this one's working.
      if (work?.kind === "INTERACT" && found) workedNow.set(id, work.objectId);
      else workedNow.delete(id);
    },
    arrive: (id) => actors.arrive(id),
    use(id, itemId) {
      const effect = consumable(itemId)?.effect;
      if (!effect) return;
      actors.use(id, effect.kind);
      fx.used(id, effect);
    },
    setObjectives(next) {
      markers.set(scene !== null ? [...next] : []);
      labels.setObjectives(scene !== null ? next : []);
    },
    setEligibleObjectives(next) {
      eligibleObjectives = next;
    },
    setWorkDone(next) {
      workDone = next;
    },
    setQuests(character) {
      worldChanges.setQuests(character);
    },
    setPings(pings) {
      markers.pings(pings);
    },
    devCamera(next) {
      reviewPose = next && { eye: [...next.eye], target: [...next.target] };
      renderer.cut();
    },
    devTraffic(serverMs) {
      heldTraffic = serverMs;
    },
    actorStats: () => ({ ...actors.stats }),
    actorAnchors() {
      const found: ActorAnchorProbe[] = [];
      for (const entity of entities.values()) {
        const overhead: Vec3 = [0, 0, 0], feet: Vec3 = [0, 0, 0];
        if (actors.anchors.anchor(entity.id, "overhead", overhead) && actors.anchors.anchor(entity.id, "feet", feet))
          found.push({ id: entity.id, name: entity.name, kind: entity.kind, overhead, feet });
      }
      return found;
    },
    render,
    clear() {
      telegraphs.clear();
      for (const id of [...entities.keys()]) removeActor(id);
      actors.clear();
      pets.clear();
      fx.clear();
      stardust.clear();
      selectedId = null;
      localId = null;
    },
  };
  return groundView;
}
