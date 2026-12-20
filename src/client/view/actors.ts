// The actors on the engine: players as the person (person.pack on
// RIGS.PERSON) in their own suit colours, contacts in their own loadouts, machines
// as skinned models of machines.pack, weapons from weapons.pack in the person's right fist (out only while needed), each
// posed every frame by its animator (src/client/anim). The selection ring and the nozzle and plasma glows are sprites;
// the ring is painted once into an fx layer and laid over open ground as the telegraphs are (drape.ts).
import { showsOf } from "../../shared/combat/effects";
import { statusEntry } from "../../shared/combat/statuses";
import type { Sprite } from "../../engine/forward";
import { mat4, type Mat4, type Quat, type Vec3 } from "../../engine/math";
import { Model, Rig as Skeleton } from "../../engine/model";
import type { Pack } from "../../engine/pack";
import { type Instance, type MeshHandle } from "../../engine/world";
import { linearColor } from "../../shared/look";
import { contactRoot, crewRoot, heldRoot, HELD, type Loadout } from "../../shared/gear";
import { CONTENT, UNARMED_WEAPON, type WeaponType } from "../../shared/content";
import { suitColour, SUIT_SLOTS, type SuitChannel, type SuitColours } from "../../shared/suit";
import { PERSON_COLLIDERS, PERSON_FAR_ROOT, PERSON_PACK, PERSON_ROOT, personRestAt } from "../../shared/person";
import { PALETTE } from "../../shared/look";
import { MACHINE_STEPS } from "../../shared/audio-content";
import { PANNERS } from "../audio";
import type { ActionId, Entity, Motion } from "../../shared/protocol";
import { emoteAction, SEATED_HIPS, SEATS, type Emote, type Seat } from "../../shared/emotes";
import { EMOTE_STILL } from "../../shared/emote-rules";
import { RIGS, type RigKind } from "../../shared/rigs";
import { lineOfSight, type Sight } from "../../shared/rules";
import { SCAN, USE_ACTIONS, beamGold, scanLine } from "../beats";
import { PERSON_SET, enemySet } from "../anim";
import { Animator, type AnimatorInput } from "../anim/animator";
import { weaponRoot } from "../../shared/weapon-model";
import { curlFingertips } from "../anim/person/locomotion";
import type { Pose } from "../anim/pose";
import { OVERHEAD, type ActorAnchors, type AnchorName, type ViewContext } from "./context";
import { formCover, formGlow } from "./beam-form";
import { layOnGround, type Drapable } from "./drape";
import { frustumPlanes, pointerRay, sphereInFrustum } from "./frustum";
import { lampsAt, wreckRest, type MachineSkin, type WreckRest } from "./machine-death";
import { drawnRise, groundLean, leanTurn } from "./ground-lean";
import { surfaceHit } from "./surface-pick";
import type { GroundWorld } from "../../shared/ground";
import { bodySeen, capsuleHit, type Capsule } from "./picking";

/** The SMG's plasma under Overclock: gold, pulsing `hertz` times a second between `gain` × its colour (display terms). */
const PLASMA_HOT = { color: PALETTE.ochre[2], gain: [0.25, 0.45], hertz: 5 } as const;

const WEAPON_PAINT = ["#F0E6D2", PALETTE.terracotta[1], "#E0A54E"].flatMap(hex => [...linearColor(hex), 1]);
const ITEM_PAINTS: Readonly<Record<string, readonly number[]>> = Object.fromEntries(Object.values(CONTENT.items).flatMap(item =>
  (item.kind === "WEAPON" && item.colours ? [[item.id, item.colours.flatMap(hex => [...linearColor(hex), 1])]] : [])));
/** The paint a weapon item's model wears in hand. */
export const weaponPaint = (itemId: string | null): readonly number[] =>
  (itemId && Object.hasOwn(ITEM_PAINTS, itemId) ? ITEM_PAINTS[itemId]! : WEAPON_PAINT);
const PERSON_LOADOUTS: Readonly<Record<string, Loadout>> = Object.fromEntries([
  ...Object.values(CONTENT.npcs).map(({ id, loadout }) => [contactRoot(id), loadout]),
  ...Object.values(CONTENT.crew).map(({ id, loadout }) => [crewRoot(id), loadout]),
]);
/** A logical person subject's authored loadout; all people use the same skeleton and suit. */
export const personLoadout = (subject: string): Loadout | undefined => PERSON_LOADOUTS[subject];
/** Every suit mesh's tint: its channel's slot colour in `colours`, or the shade its channel derives from it. */
export function suitTints(colours: SuitColours, meshes: readonly MeshHandle[]): Map<MeshHandle, readonly number[]> {
  const tints = new Map<MeshHandle, readonly number[]>();
  for (const mesh of meshes) {
    const channel = mesh.name.slice(0, mesh.name.indexOf(":")) as SuitChannel;
    tints.set(mesh, [...linearColor(suitColour(channel, colours)), 1]);
  }
  return tints;
}
/**
 * A contact turns to face the player only while that player talks to it (its conversation or wares open, Actors.talk),
 * and eases back to its placement once they are closed; one passing by never turns it, and draws only its glance
 * (CONTACT_GLANCE). A seated one keeps its seat and turns only its head (AnimatorInput `headOnly`).
 * Presentation only; the server never sees it. Its stance's braced bones (the head bent to its work, a worker's whole
 * upper body) let go over `braceSeconds` while it talks or walks its rounds, so it meets the player standing easy and
 * walks with its arms free, and take up the work again as the talk closes or it stops at its next post.
 */
const CONTACT_ATTENTION = { turnRadiansPerSecond: 3, braceSeconds: 0.4 } as const;
/**
 * A contact's head (and only its head) follows this screen's captain while they stand within `range` m of it and within
 * `field` rad either side of its facing, as a person glances at someone who comes up beside them, and lets go as they
 * walk on. Within a neck's turn, so it never strains after one behind it.
 */
const CONTACT_GLANCE = { range: 6, field: 1.3 } as const;
/**
 * Machine casts: a windup lasts exactly its action's startAt/endAt interval and holds until action_end: one cleared from
 * `completedShare` of its windup on counts as completed (action_end trails the windup by the tick) and releases, a
 * cut-short one staggers. Out of combat a machine keeps to its own idle: it never watches a passing player.
 */
const MACHINE_CAST = { completedShare: 0.9 } as const;
/**
 * A standing body's hips and head joint over its feet, and a seated one's head joint over its seat's cushion (m): a
 * seated body's look and click volume are measured from them.
 */
const STANDING_HIPS = personRestAt("Hips")[1], HEAD = personRestAt("Head")[1], SEATED_HEAD = SEATED_HIPS + HEAD - STANDING_HIPS;
/** The seat a contact sits on (content `Zone.npcs[].seat`, carried as its held `sit` emote), or null for one standing. */
const seatOf = (entity: Entity): Seat | null => entity.kind === "NPC" ? entity.emote?.on ?? null : null;

const LEAN = { person: 0.35, rate: 8 } as const;

/**
 * A contact's facing `dt` seconds on from `facing`: toward `toward` (the heading to the player talking to it), else back
 * to its `placement`, at CONTACT_ATTENTION's rate.
 */
export function contactFacing(facing: number, placement: number, toward: number | null, dt: number): number {
  const turn = wrapAngle((toward ?? placement) - facing), limit = CONTACT_ATTENTION.turnRadiansPerSecond * dt;
  return facing + Math.max(-limit, Math.min(limit, turn));
}
/** The sprayer's nozzle glows cyan through the spray's windup: a soft additive disc at the muzzle, `radius` metres at its brightest (display terms). */
const NOZZLE_GLOW = { color: "#65C3D0", intensity: 0.5, radius: 0.22 } as const;

const WEAPON_OUT = { linger: 3, seconds: 0.3, color: PALETTE.cyan[2], glow: 0.4 } as const;

const GUARD_SECONDS = 3;
/**
 * The selected actor's ring, round its feet: `inner` to `outer` metres, its edges feathered over `soft` of `outer`.
 * Drawn as a flat ring it cut into the high side of a slope and floated off its low side.
 */
const SELECTION_RING = { inner: 0.62, outer: 0.7, soft: 0.03, color: "#C3E9E7", opacity: 0.65, lift: 0.025, layer: "selection-ring" } as const;

/** The selection ring's paint, white (its sprite's colour tints it) across a 512 px fx layer the quad's whole width. */
function paintRing(): HTMLCanvasElement {
  const size = 512, canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const paint = canvas.getContext("2d")!, middle = size / 2, { inner, outer, soft } = SELECTION_RING, hole = inner / outer;
  const ring = paint.createRadialGradient(middle, middle, 0, middle, middle, middle);
  ring.addColorStop(hole - soft / 2, "rgba(255,255,255,0)");
  ring.addColorStop(hole, "rgba(255,255,255,1)");
  ring.addColorStop(1 - soft / 2, "rgba(255,255,255,1)");
  ring.addColorStop(1, "rgba(255,255,255,0)");
  paint.fillStyle = ring;
  paint.fillRect(0, 0, size, size);
  return canvas;
}
/** Posing uses a widened frustum; geometry and diagnostics use the actual camera frustum. */
const POSING = { margin: 0.3, step: 0.5 } as const;

const PERSON_LOD = { far: 50, near: 46 } as const;
interface PersonDraw {
  /** The suit and its held tools, as drawn near. */
  meshes: readonly MeshHandle[];
  /** The suit's far version, drawn in their place past PERSON_LOD. */
  far: readonly MeshHandle[];
  tints: ReadonlyMap<MeshHandle, readonly number[]>; min: Vec3; max: Vec3; radius: number;
}
/**
 * The `palm` anchor in the person's right hand socket (Socket.Hand.R, whose +x the right palm faces and whose +z runs past
 * the knuckles): a little out of the open palm's face, so the suit's beam leaves the hand rather than the inside of it.
 */
const PALM = mat4.compose(mat4.create(), [0.045, 0, 0.015], [0, 0, 0, 1], [1, 1, 1]);
/** Bind-pose bounds are widened by this for posing's frustum test: moving tools stay inside the envelope. */
const POSE_REACH = 0.6;
const EMPTY_HELD: Loadout["held"] = [];
/** Each ability whose gesture marks its moment on its caster (`presentation.gesture`): [ability id, the person action]. */
const SELF_CAST_ENTRIES: readonly (readonly [string, string])[] = Object.values(CONTENT.abilities).flatMap(ability =>
  ability.presentation?.gesture ? [[ability.id, ability.presentation.gesture] as const] : []);
const UNIT_SCALE: Vec3 = [1, 1, 1];

const headingOf = (orientation: Motion["orientation"]) => 2 * Math.atan2(orientation[1], orientation[3]);
const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** A rigged model with no entity: no label, ring, weapon or pick; placed and posed by its caller. */
export interface Rigged {
  /** Where it stands and which way it faces (a heading about +Y). */
  place(at: Readonly<Vec3>, heading: number): void;
  /** Its pose on the root's rig. A machine death (`wreck`) keeps the authored orientation and fits its skin to the floor. */
  pose(pose: Pose, wreck?: "left" | "right"): void;
  /** Writes the placement and pose to the GPU: once a frame, after `place` and any `pose`. */
  update(): void;
  /** Where it stands, turned to its heading: its own space → world (as of the last `place`). */
  readonly root: Mat4;
  setVisible(visible: boolean): void;
  /** How much of it is drawn, 0–1 (engine world.ts Instance.cover; 1 at first): a fade, never a cut. */
  setCover(cover: number): void;
  dispose(): void;
}
/** A person with no entity (crew.ts): the person as a civilian, on RIGS.PERSON, holding a tool in its right fist. */
export interface Figure extends Rigged {
  /** Stable identity shared by the body and any independently placed held equipment. */
  readonly shadowOwner: object;
  /** The right fist's socket (Socket.Hand.R) in world space, as of the last `update`: a held tool's frame. */
  grip(out: Mat4): Mat4;
}

/**
 * A person's feet on the ground, as posed: a foot coming down (`left` or the right), both from the air at `speed` m/s,
 * and each frame it is off its feet (a jump's arc, or a slide down a face: whoever listens tells them apart).
 * `outdoors`: whether the zone walked is ground under the sky, its dust and what stands on it, rather than decks.
 */
export interface ActorFeet {
  step(id: string, motion: Motion, heading: number, left: boolean): void;
  land(id: string, motion: Motion, heading: number, speed: number): void;
  air(id: string, motion: Motion, dt: number): void;
  outdoors(): boolean;
}
interface ActorsOptions {
  /** Effects' hit-stop: while true an actor's pose holds; its root still follows its motion. */
  hitStopped?: (id: string) => boolean;
  feet?: ActorFeet;
}

export interface ActorStats {
  readonly actors: number;
  readonly players: number;
  readonly visiblePlayers: number;
  readonly poseUpdates: number;
  /** Actual one-copy allocation, including actors still fading out. */
  readonly posedVertices: number;
}

export interface Actors {
  readonly stats: ActorStats;
  /**
   * The ground its actors stand on: a jump's take-off is timed to the arc its gravity gives, and its open ground's
   * slope leans them (LEAN).
   */
  setGround(ground: GroundWorld): void;
  /** For effects, labels and markers: where on an actor something happens, and its facing. */
  readonly anchors: ActorAnchors;
  /**
 * Adds the entity's actor, or refreshes it (entity, root placement); `local` marks the player's own. Players, NPCs,
 * enemies and wrecks have one; an OBJECT (an interactable, drawn by the room it stands in) has none.
 */
  create(entity: Entity, local: boolean): void;
  /**
 * Moves and poses an actor for `dt` seconds of its motion; `aiming` holds a weapon up (a hostile is selected), and
 * draws it (WEAPON_OUT). `pivot`: a standing turn pivots on the feet under the idle rather than stepping round them
 * (the local player's mouse, the creation screen's drag:).
 * `asOf`: the latest authoritative motion sample, used to identify local footfalls.
 */
  update(id: string, motion: Motion, dt: number, aiming?: boolean, pivot?: boolean, asOf?: number, serverNow?: number): void;
  /**
 * Takes the actor away: at once, or (`fade` seconds) dithering out as it stands, no longer an actor meanwhile (a wreck
 * that goes). `beaming`: it goes in the transporter's light instead, from the feet up (`form`).
   */
  remove(id: string, fade?: number, beaming?: boolean): void;
  /** Rings the selected actor (null: none). */
  select(id: string | null): void;
  /** The contact the local player is talking to (its conversation or wares open), which turns to face them; null: none. */
  talk(id: string | null): void;
  /**
 * The nearest non-local actor the ray from `eye` along unit `ray` picks that shows past `occluders`, and how far
 * along the ray: a standing body by its click volume (view/picking.ts), a wreck by its bounds where it lies.
 */
  pick(eye: Readonly<Vec3>, ray: Readonly<Vec3>, occluders: Sight): { id: string; distance: number } | null;
  /**
 * A standing actor's body as the pointer picks it, written into `out`: a captain the transporter is taking away
 * included. False for a wreck, which lies where it fell, and for an actor not drawn here.
 */
  body(id: string, out: Capsule): boolean;
  /** The suit mesh of a person under CSS pixel (x, y), raycast on the CPU against its posed triangles; null off it or for a machine. */
  surface(id: string, x: number, y: number): MeshHandle | null;
  /** Where an actor stands; false when it has no actor here. */
  feet(id: string, out: Vec3): boolean;
  /** An actor's bind-pose size (x, y, z metres, its own axes); false when it has no actor here. */
  size(id: string, out: Vec3): boolean;
  entity(id: string): Entity | undefined;
  /** Dev (masks): the actor a drawn instance belongs to (its body or a weapon it carries), or null. */
  owner(instance: Instance): string | null;
  /**
 * Lights an actor's model meshes from within (Instance.glow, display light): `light` gives each mesh's linear RGB,
 * null for none. The creation picker outlines the parts a colour slot paints with it.
 */
  glow(id: string, light: (mesh: MeshHandle) => readonly number[] | null): void;
  /**
 * Kicks an actor's weapon or tool back (a shot of `abilityId` at `targetId`, a strike's follow-through), drawing a
 * put-away weapon first; it looks at `targetId` (null: nobody) through the guard after.
 */
  recoil(id: string, targetId: string | null, abilityId?: string): void;
  /** Flinches an actor (a hit; from `sourceId`'s side when it is here) and flashes its surfaces, fading over a quarter second. */
  hit(id: string, sourceId?: string): void;
  /** A player arrives by the transporter: the person's beam-in plays under the column. */
  arrive(id: string): void;
  /**
 * A figure in the transporter's light (beam-form.ts): the scan line at `line` (a share of its height) with what lies
 * below it gone and the gold on what the line crosses, `aura` of it on the whole figure; all of it at `gain` (0–1).
 * Null puts the figure back as it was.
   */
  form(id: string, state: { line: number; aura: number; gain: number } | null): void;
  /**
   * How much of an actor's figure stands, 0–1, by its scan line (`form`): less while the transporter forms or takes it,
   * a captain it is taking away included; 1 out of its light.
   */
  presence(id: string): number;
  /** The captains the transporter is taking away (`remove`'s `beaming`), still drawn as they go: their entities. */
  departing(): readonly Entity[];
  /** Where on a captain the transporter is taking away something stands, as `anchors.anchor` for one still here. */
  departingAnchor(id: string, name: AnchorName, out: Vec3): boolean;
  /** The local player's emote as pressed, shown until the server's takes over; null ends it. */
  guessEmote(id: string, emote: Emote | null): void;
  /** A consumable: suit-tech control press or food sip over whatever the legs are doing. */
  use(id: string, effect: keyof typeof USE_ACTIONS): void;
  /** An untargeted utility's caster gesture, independent of any status applied to its targets. */
  selfCast(id: string, abilityId: string): void;
  /**
 * What a player works from where they stand through a CHEST or INTERACT channel (a chest's lock, an interactable's
 * focus), which they look and reach toward while it runs; null when it ends.
 */
  work(id: string, at: Readonly<Vec3> | null): void;
  /** Whether the actors are drawn at all: the composer shows them on foot (ZONE, INTERIOR) and hides them at the helm. */
  setVisible(on: boolean): void;
  /**
 * How much of the player's own body is drawn, 0–1 (its figure, pack and weapon dithered together, Instance.cover):
 * it fades out as the eye closes on it (index.ts render).
 */
  setLocalCover(cover: number): void;
  /** A station crew member in its loadout's colours and held tools (content/crew.ts), on its own bones. */
  figure(id: string): Figure;
  /**
 * Review: a rigged asset root or a logical person loadout subject (`person:contact:<ID>`, `person:crew:<id>`),
 * drawn as the game draws it and posed by a Pose on its rig.
 */
  rigged(packId: string, root: string): Promise<Rigged>;
  /** Steps the leaving actors' fades by `dt` seconds and queues this frame's sprites (rings, glows); call once a frame before the renderer draws. */
  frame(dt: number): void;
  clear(): void;
}

/** One bone's rest rotation in model space, and its inverse: poses are authored in model axes and conjugated by it. */
interface BoneFrames { rest: Quat[]; inverse: Quat[]; identity: boolean[] }

interface WeaponMount {
  /** Every material group of the held model, including emissive pieces. */
  instances: Instance[];
  /** The muzzle anchor and the breech (the bore line's back end, where a launcher vents), in the weapon's space. */
  muzzle: Mat4;
  breech: Mat4;
  plasmaCenter: Vec3 | null;
  plasmaRadius: number;
  shown: boolean;
}

/** Shared geometry and matrix scratch for fitting one machine model's authored death poses. */
interface MachineFloor extends MachineSkin { skinning: Float32Array; matrices: Float32Array[] }

interface ActorView {
  id: string;
  entity: Entity;
  /** An enemy, alive or down: a machine, or a person who fights (`machine` false). */
  bot: boolean;
  /** A machine's body: its own skinned model, lamps and wreck. A person who fights is drawn as every person is. */
  machine: boolean;
  skeleton: Skeleton;
  frames: BoneFrames;
  /** Each of the animator's rotation slots (RIGS order, then `root`): its bone in the skeleton. */
  slots: Int16Array;
  model: Model;
  elapsed: number;
  poseDirty: boolean;
  glowOverride: ((mesh: MeshHandle) => readonly number[] | null) | null;
  /** In the transporter's light (Actors.form), or null. */
  form: { line: number; aura: number; gain: number } | null;
  /** Every mesh the model holds: a person's model and held-tool meshes, or a machine's. */
  meshes: readonly MeshHandle[];
  /** A person's far suit among `meshes` (null for a machine), and whether it draws in place of the near one. */
  lod: ReadonlySet<MeshHandle> | null;
  far: boolean;
  animator: Animator;
  input: AnimatorInput;
  /** Retained outfit values detect in-place colour edits without allocating a key every pose. */
  drawnColours: { -readonly [Slot in keyof SuitColours]: SuitColours[Slot] } | null;
  drawnTools: string[];
  /** Where it stands: its motion's position. */
  ground: Vec3;
  /** The actor root: its motion's position and rotation. */
  position: Vec3;
  rotation: Quat;
  /** The model's own offset and turn under the root (the clips' `root`: weight shift, touchdown, a fall; a wreck's fall). */
  offset: Vec3;
  turn: Quat;
  /** A dead machine's rigid skin, set down on the floor under its authored fall (machine-death.ts wreckRest). */
  wreck: MachineFloor | null;
  /** Pending floor-fit share, or −1 once this pose has been fitted. */
  floorShare: number;
  /** The up it leans to on open ground (LEAN), eased; how far that lean's plane stands over the ground at its feet. */
  lean: Vec3;
  lift: number;
  /** Whether `lean` has been set: the first lean is taken whole. */
  leaned: boolean;
  /** The root's world matrix (position, rotation). */
  world: Mat4;
  box: { min: Vec3; max: Vec3 };
  sphere: { center: Vec3; radius: number };
  /** Head and muzzle: a bone, and a matrix in that bone's space (null: the bone's own origin). */
  head: { bone: number; local: Mat4 | null };
  /** How far over the head its bubble and plate stand (OVERHEAD). */
  overhead: number;
  muzzle: { bone: number; local: Mat4 } | null;
  /** A person's right fist: the bone a weapon or tool hangs from (the person's Socket.Hand.R); −1 for a machine. */
  grip: number;
  /** A person's right hand, open when it works something from afar (the person's Socket.Hand.R); −1 for a machine. */
  palm: number;
  /** What a player works from where they stand (Actors.work): the point they reach toward and look at; null at rest. */
  work: Vec3 | null;
  /** Reused actor-frame interaction point for the live hand solve. */
  workLocal: Vec3;
  /** A player's weapon models (weapons.pack roots), one shown in hand; null for anyone else. */
  weapons: Record<string, WeaponMount> | null;
  /** The weapon type a player holds (entity.weapon), null for anyone else; and its model's mount (null with no model). */
  weapon: WeaponType | null;
  held: string | null;
  /** The weapon item in hand, whose colours its model wears (`weaponPaint`). */
  paintedFor: string | null;
  /** A player's weapon is out (WEAPON_OUT); the seconds since it was last needed; its shimmer, 1 at a change fading to 0. */
  armed: boolean;
  unneeded: number;
  shimmer: number;
  /** Drawn by the scene, and (the local player) not given way to the eye. */
  inScene: boolean;
  drawn: boolean;
  ring: boolean;
  /** Seconds left at the ready after the last strike (GUARD_SECONDS). */
  guard: number;
  /** Whom its last shot or cast went at (null: nobody), looked at while the guard holds. */
  aimed: string | null;
  /** The food flask's visibility, from the sip action; a carried weapon hides while it is in the hand. */
  sip: number;
  aiming: boolean;
  /** A falling machine goes over toward its left (+x); its personality picks the side. */
  fallsLeft: boolean;
  facing: number;
  /** An enemy's cast in progress, on its own clock. */
  cast: { actionId: ActionId; abilityId: string; started: number; seconds: number } | null;
  /** A machine's move is dashing (Entity `dash`): its strike holds until the dash ends and it recovers. */
  dashing: boolean;
  emote: Emote | null;
  /** The emote the local player's press shows until the server's takes over; never set for anyone else. */
  guess: Emote | null;
  /** `emote` is the guess being played: the server's emote of the same kind then takes over without replaying. */
  guessed: boolean;
  /** Reused authoritative charge sample; no object is allocated while posing. */
  chargeInput: NonNullable<AnimatorInput["charge"]>;
  time: number;
  /** Where it looks this frame (the animator's aim input). */
  aimAt: { yaw: number; pitch: number };
  /** The self-cast statuses it already marked (SELF_CAST_ENTRIES). */
  selfCasts: Set<string>;
  /** The sprayer's nozzle glow, 0–1 (its pose's `glow` curve). */
  glow: number;
  hot: boolean;
  /** Seconds since a machine's killing blow (Infinity when first seen dead), and its lamps' brightness as last drawn (machine-death.ts lampsAt). */
  deadFor: number;
  lamps: number;
}

/** The content NPC an NPC entity is (entity.npcId, else its id); other NPCs are none. */
const contactOf = (entity: Entity): string | undefined => {
  const id = entity.kind === "NPC" ? entity.npcId ?? entity.id : undefined;
  return id !== undefined && Object.hasOwn(CONTENT.npcs, id) ? id : undefined;
};
/** Every human wears the suit on the person's skeleton in their own colours, with any authored hand-held tools. */
function outfitOf(entity: Entity): Loadout {
  const contact = contactOf(entity);
  if (contact) return CONTENT.npcs[contact]!.loadout;
  if (entity.kind !== "PLAYER" && !entity.bodyOf) throw new Error(`${entity.id}: an NPC that is no contact has no figure`);
  if (!entity.colours) throw new Error(`${entity.id}: a player without colours`);
  return { colours: entity.colours, held: [] };
}
/** The weapon type a player holds, or a person who fights carries; null for empty hands, bare fists and other actors. */
function weaponOf(entity: Entity): WeaponType | null {
  const typeId = entity.kind === "PLAYER" ? entity.weapon?.typeId
    : entity.enemyId !== undefined ? CONTENT.enemies[entity.enemyId]?.person?.weapon : undefined;
  if (typeId === undefined || (entity.kind !== "PLAYER" && typeId === UNARMED_WEAPON.id)) return null;
  const type = CONTENT.weaponTypes[typeId];
  if (!type) throw new Error(`${entity.id}: unknown weapon type ${typeId}`);
  return type;
}
/** The ability whose gesture a person who fights plays for its verb `verb` (content Enemy `person.gestures`), or none. */
const gestureOf = (entity: Entity, verb: string): string | undefined =>
  entity.enemyId === undefined ? undefined : CONTENT.enemies[entity.enemyId]?.person?.gestures[verb];
const outfitKey = ({ colours, held }: Loadout) =>
  `${SUIT_SLOTS.map(slot => colours[slot]).join(",")}|${held.join(",")}`;
/** A generated machine's root in machines.pack. */
const machineRoot = (enemyId: string) => `machine:${enemyId}`;

// ---- in-place quaternion and matrix steps (the pose runs for every bone of every actor, every frame) -----------------

function multiplyInto(out: Quat, a: Readonly<Quat>, b: Readonly<Quat>): Quat {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
  out[0] = aw * bx + ax * bw + ay * bz - az * by;
  out[1] = aw * by - ax * bz + ay * bw + az * bx;
  out[2] = aw * bz + ax * by - ay * bx + az * bw;
  out[3] = aw * bw - ax * bx - ay * by - az * bz;
  return out;
}
function rotateInto(out: Vec3, q: Readonly<Quat>, x: number, y: number, z: number): Vec3 {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + qy * tz - qz * ty;
  out[1] = y + qw * ty + qz * tx - qx * tz;
  out[2] = z + qw * tz + qx * ty - qy * tx;
  return out;
}
/** The translation of `m` × `local` (a point `local`'s origin lands on), into `out`. */
function originInto(out: Vec3, m: Readonly<Mat4>, local: Readonly<Mat4> | null): Vec3 {
  const x = local ? local[12]! : 0, y = local ? local[13]! : 0, z = local ? local[14]! : 0;
  out[0] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
  out[1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
  out[2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
  return out;
}

/** Each bone's model-space rest rotation: a pose's model-axis Euler δ becomes rotations[i] = W⁻¹ δ W. */
function boneFrames(skeleton: Skeleton): BoneFrames {
  const rest: Quat[] = [];
  for (const bone of skeleton.bones)
    rest.push(multiplyInto([0, 0, 0, 1], bone.parent < 0 ? [0, 0, 0, 1] : rest[bone.parent]!, bone.restRotation));
  return {
    rest,
    inverse: rest.map(([x, y, z, w]) => [-x, -y, -z, w]),
    identity: rest.map(([x, y, z]) => Math.abs(x) + Math.abs(y) + Math.abs(z) < 1e-6),
  };
}
/** Each animation slot of `rig` (its bones in RIGS order, then `root`): the skeleton's bone of that name; −1 for `root`. */
const slotsOf = (skeleton: Skeleton, rig: RigKind) => Int16Array.from([...RIGS[rig].bones.map(({ name }) => skeleton.byName.get(name)!.index), -1]);

export async function createActors(ctx: ViewContext, options: ActorsOptions = {}): Promise<Actors> {
  const [person, machines, weaponry] = await Promise.all([ctx.pack(PERSON_PACK), ctx.pack("machines"), ctx.pack("weapons")]);
  const world = ctx.renderer.world;
  const rootOf = (pack: Pack, name: string) => pack.json.roots.find(candidate => candidate.name === name)!;
  const meshesOf = (handle: { roots: ReadonlyMap<string, readonly MeshHandle[]> }, name: string) => handle.roots.get(name)!;

  // person.pack (shared/person.ts): every player, one root on RIGS.PERSON, in its fixed paints. Its body
  // occludes the room's light about it (engine capsules.ts) with twelve of its colliders: the first on each of the
  // hips, the chest, the arms, the legs and the feet.
  const personCapsules = PERSON_COLLIDERS.filter(({ bone }, i, all) =>
    /^(Hips|Chest|UpperArm|Forearm|Thigh|Shin|Foot)(\.|$)/.test(bone) && all.findIndex(other => other.bone === bone) === i);
  const personSkeleton = new Skeleton(person.pack, PERSON_ROOT, personCapsules);
  const personFrames = boneFrames(personSkeleton), personSlots = slotsOf(personSkeleton, "PERSON");
  const personBone = (name: string) => personSkeleton.byName.get(name)!.index;
  /** The person's sockets: the crown (labels) and the right hand (a weapon, or the open palm working a thing). */
  const personSockets = { crown: personBone("Socket.Head"), hand: personBone("Socket.Hand.R") };

  // The suit (build/person/catalog.ts): the person root's meshes, and each held tool's.
  const suitMeshes = meshesOf(person.handle, PERSON_ROOT), farMeshes = meshesOf(person.handle, PERSON_FAR_ROOT);
  const heldMeshes = Object.fromEntries(HELD.map(id => [id, meshesOf(person.handle, heldRoot(id))]));
  const flaskMeshes = new Set(heldMeshes.FLASK!);
  /** Every figure shares the suit, tinted in its colours; held tools keep their own paint. */
  const draws = new Map<string, PersonDraw>();
  function personDraw(outfit: Loadout, withFlask = false): PersonDraw {
    const key = `${outfitKey(outfit)}:${withFlask}`, { colours, held } = outfit;
    let draw = draws.get(key);
    if (!draw) {
      const tools = [...held.flatMap(id => heldMeshes[id]!), ...(withFlask ? heldMeshes.FLASK! : [])];
      const meshes = [...suitMeshes, ...tools], tints = suitTints(colours, [...suitMeshes, ...farMeshes]);
      const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
      for (const { boundsMin, boundsMax } of meshes) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k]!, boundsMin[k]!); max[k] = Math.max(max[k]!, boundsMax[k]!); }
      draws.set(key, draw = { meshes, far: farMeshes, tints,
        min, max, radius: Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2 });
    }
    return draw;
  }
  // machines.pack: one skinned mesh per machine (`machine:<enemyId>`, on its content rig), its muzzle and head anchors on bones.
  // Live enemies and the dev sandbox's (held out of the registry's enumeration, content/dev/), which wear live models. A
  // person who fights wears the suit instead.
  const machinePrefabs = new Map([...Object.values(CONTENT.enemies), ...CONTENT.dev.enemies.map(id => CONTENT.enemies[id]!)].filter(({ rig }) => rig !== "PERSON").map(({ id: enemyId, rig, model }) => {
    const name = machineRoot(model ?? enemyId), root = rootOf(machines.pack, name);
    const skeleton = new Skeleton(machines.pack, name);
    const anchor = (kind: string) => {
      const found = root.anchors.find(candidate => candidate.extras.anchor === kind)!;
      return { bone: skeleton.byName.get(found.bone!)!.index, local: new Float32Array(found.local!) };
    };
    const meshes = meshesOf(machines.handle, name);
    // Bind-pose bounds in the root's space, and the sphere round the skin's own vertices.
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const mesh of meshes) for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k]!, mesh.boundsMin[k]!);
      max[k] = Math.max(max[k]!, mesh.boundsMax[k]!);
    }
    const center: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    let radius = 0;
    const positions = machines.pack.positions;
    for (const mesh of meshes) for (let v = mesh.source.vertexOffset; v < mesh.source.vertexOffset + mesh.source.vertexCount; v++)
      radius = Math.max(radius, Math.hypot(positions[v * 3]! - center[0], positions[v * 3 + 1]! - center[1], positions[v * 3 + 2]! - center[2]));
    return [enemyId, {
      skeleton, frames: boneFrames(skeleton), slots: slotsOf(skeleton, rig as RigKind), meshes,
      muzzle: anchor("muzzle"), head: anchor("head"), min, max, center, radius,
    }];
  }));
  /** Machine bind-space vertices and their rigid bone owners, shared by all instances of the model. */
  function machineBody(pack: Pack, meshes: readonly MeshHandle[], bones: number): MachineFloor {
    const count = meshes.reduce((sum, mesh) => sum + mesh.source.vertexCount, 0);
    const points = new Float32Array(count * 3), owners = new Uint8Array(count);
    const skin = new Uint8Array(pack.skin.buffer, pack.skin.byteOffset, pack.skin.byteLength);
    let base = 0;
    for (const { source: { vertexOffset, vertexCount, skinOffset = 0 } } of meshes) {
      points.set(pack.positions.subarray(vertexOffset * 3, (vertexOffset + vertexCount) * 3), base * 3);
      // Each vertex's bone: its heaviest joint (a machine's parts are rigid, every vertex wholly on one).
      for (let v = 0; v < vertexCount; v++) {
        const s = (skinOffset + v) * 8;
        let joint = 0;
        for (let k = 1; k < 4; k++) if (skin[s + 4 + k]! > skin[s + 4 + joint]!) joint = k;
        owners[base + v] = skin[s + joint]!;
      }
      base += vertexCount;
    }
    const skinning = new Float32Array(bones * 16);
    return { points, bones: owners, skinning, matrices: Array.from({ length: bones }, (_, i) => skinning.subarray(i * 16, i * 16 + 16)) };
  }
  const floorMatrices = new WeakMap<Model, {
    bones: readonly Mat4[]; skin: Float32Array; ground: number; rest: WreckRest;
  }>();

  // weapons.pack: every model a weapon type holds (its body and its emissive part), hung from the right fist's socket
  // as authored (the grip at the socket's origin, the barrel along its +z, out past the knuckles).
  const models = [...new Set(Object.values(CONTENT.weaponTypes).map(type => weaponRoot(type.id)))];
  const weaponPrefabs = models.map(name => {
    const meshes = meshesOf(weaponry.handle, name);
    const muzzle = rootOf(weaponry.pack, name).anchors.find(anchor => anchor.extras.anchor === "muzzle")!;
    const plasma = meshes.filter(mesh => mesh.paint.family === "emissive");
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const mesh of plasma) for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k]!, mesh.boundsMin[k]!);
      max[k] = Math.max(max[k]!, mesh.boundsMax[k]!);
    }
    const plasmaCenter: Vec3 | null = plasma.length ? [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2] : null;
    const plasmaRadius = plasma.length ? Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2 : 0;
    // The breech: the muzzle's bore line run back to the model's rearmost face.
    const breech = new Float32Array(muzzle.matrix);
    breech[14] = Math.min(...meshes.map(mesh => mesh.boundsMin[2]!));
    return { name, meshes, plasmaCenter, plasmaRadius, muzzle: new Float32Array(muzzle.matrix), breech };
  });
  const weaponsByName = new Map(weaponPrefabs.map(prefab => [prefab.name, prefab]));

  const actors = new Map<string, ActorView>();
  /** Actors whose landing on open ground was marked and sounded whole, until the footfall counted with it has passed. */
  const settled = new WeakSet<ActorView>();
  let gravity: number | undefined, ground: GroundWorld | null = null;
  const stats = { actors: 0, players: 0, visiblePlayers: 0, poseUpdates: 0, posedVertices: 0 };
  let poseUpdates = 0;
  const billboardRight: Vec3 = [0, 0, 0], billboardUp: Vec3 = [0, 0, 0];
  let localId: string | null = null;
  let selectedId: string | null = null;
  /** The contact the local player is talking to (Actors.talk). */
  let talkingId: string | null = null;
  let visible = true;
  let localCover = 1;
  const planes = new Float32Array(20);
  const planesMatrix = new Float32Array(16).fill(NaN);
  function cameraWithPlanes() {
    const camera = ctx.camera(), matrix = camera.viewProj;
    for (let k = 0; k < 16; k++) {
      if (planesMatrix[k] === matrix[k]) continue;
      planesMatrix.set(matrix);
      frustumPlanes(matrix, planes);
      break;
    }
    return camera;
  }
  const scratch = { m: mat4.create(), n: mat4.create(), q: [0, 0, 0, 1] as Quat, v: [0, 0, 0] as Vec3, w: [0, 0, 0] as Vec3 };
  const delta: Quat = [0, 0, 0, 1];

  /** What applyPose writes: a model, its rig's slots and frames, and its offset and turn under the root. */
  type Posed = Pick<ActorView, "slots" | "frames" | "model" | "offset" | "turn" | "wreck" | "floorShare">;
  /** Writes the authored rotations (a person's fingertips curled with its fingers first) and root pose; geometry fitting follows the skeleton update. */
  function applyPose(view: Posed, pose: Pose) {
    curlFingertips(pose);
    const { slots, frames, model, offset, turn } = view;
    for (let slot = 0; slot < slots.length - 1; slot++) {
      const bone = slots[slot]!, out = model.rotations[bone]!, o = slot * 4;
      delta[0] = pose.rot[o]!; delta[1] = pose.rot[o + 1]!; delta[2] = pose.rot[o + 2]!; delta[3] = pose.rot[o + 3]!;
      if (frames.identity[bone]) { out[0] = delta[0]; out[1] = delta[1]; out[2] = delta[2]; out[3] = delta[3]; }
      else multiplyInto(out, multiplyInto(scratch.q, frames.inverse[bone]!, delta), frames.rest[bone]!);
    }
    const r = pose.root * 4;
    turn[0] = pose.rot[r]!; turn[1] = pose.rot[r + 1]!; turn[2] = pose.rot[r + 2]!; turn[3] = pose.rot[r + 3]!;
    offset[0] = pose.move[0]!; offset[1] = pose.move[1]!; offset[2] = pose.move[2]!;
    view.floorShare = view.wreck ? pose.curveOf("ground") : -1;
  }

  /** Sets the current skin down on the floor, after model.update. No extra skeleton update or simulation is needed. */
  function fitFloor(view: Posed): boolean {
    if (!view.wreck || view.floorShare < 0) return false;
    const { model, wreck, offset, turn } = view;
    let cached = floorMatrices.get(model);
    if (!cached) {
      cached = {
        bones: model.rig.bones.map(({ index }) => model.boneMatrices.subarray(index * 16, index * 16 + 16)),
        skin: new Float32Array(wreck.skinning.length), ground: -1, rest: { turn: [0, 0, 0, 1], shift: [0, 0, 0] },
      };
      floorMatrices.set(model, cached);
    }
    mat4.compose(scratch.m, offset, turn, UNIT_SCALE);
    for (const { index } of model.rig.bones) {
      mat4.multiply(wreck.matrices[index]!, scratch.m,
        mat4.multiply(scratch.n, cached.bones[index]!, model.rig.bindMatrices[index]!));
    }
    let changed = cached.ground !== view.floorShare;
    for (let i = 0; !changed && i < wreck.skinning.length; i++) changed = cached.skin[i] !== wreck.skinning[i];
    if (changed) {
      cached.skin.set(wreck.skinning);
      cached.ground = view.floorShare;
      wreckRest(wreck, wreck.skinning, view.floorShare, cached.rest);
    }
    // The root's offset and turn, set down: every point p of the body goes to turn·p + shift.
    const { turn: rest, shift } = cached.rest;
    const moved = rotateInto(scratch.v, rest, offset[0], offset[1], offset[2]);
    for (let k = 0; k < 3; k++) offset[k] = moved[k]! + shift[k]!;
    multiplyInto(turn, rest, turn);
    view.floorShare = -1;
    return true;
  }

  /** The root's world matrix, and the model's (the root × the model's offset and turn). */
  function place(view: ActorView) {
    mat4.compose(view.world, view.position, view.rotation, UNIT_SCALE);
    mat4.compose(scratch.m, view.offset, view.turn, UNIT_SCALE);
    mat4.multiply(view.model.transform, view.world, scratch.m);
  }

  /** A bone's world matrix as of the last model update. */
  const boneWorld = (view: ActorView, bone: number, out: Mat4) =>
    view.model.boneWorld(view.skeleton.bones[bone]!.name, out);

  /** Shows or hides an actor's model and weapon, posing it afresh when it comes back. */
  function setDrawn(view: ActorView) {
    const drawn = view.inScene && !(view.entity.kind === "PLAYER" && view.entity.defeated) && (view.id !== localId || localCover > 0);
    if (drawn === view.drawn) return;
    view.drawn = drawn;
    showMeshes(view);
    if (drawn) view.model.update();
    showWeapons(view);
  }
  /** Sets a machine's lamps (its emissive parts) to `level` of their own light, 0 dark (machine-death.ts lampsAt). */
  function dimLamps(view: ActorView, level: number) {
    if (level === view.lamps) return;
    view.lamps = level;
    for (const [mesh, instance] of view.model.instances) {
      if (mesh.paint.family !== "emissive") continue;
      instance.paint.fill(level, 0, 3);
      world.touch(instance);
    }
  }
  /**
   * Shows an actor's meshes as it is drawn: the player's own at its cover (setLocalCover), a figure in the transporter's
   * light by its scan line; a person far off in its far suit, its tools put away.
   */
  function showMeshes(view: ActorView) {
    if (view.machine) for (const mesh of view.meshes) view.model.show(mesh, view.drawn);
    else {
      const { form, box } = view, feet = box.min[1]!, height = Math.max(0.01, box.max[1]! - feet);
      for (const mesh of view.meshes)
        view.model.fade(mesh, (view.drawn ? (view.id === localId ? localCover : 1) * (flaskMeshes.has(mesh) ? view.sip : 1) : 0)
          * (form ? formCover(form.line, (mesh.boundsMin[1] - feet) / height, (mesh.boundsMax[1] - feet) / height) : 1)
          * (view.lod && view.lod.has(mesh) !== view.far ? 0 : 1));
    }
  }
  function posedVertices(view: ActorView): number {
    let vertices = 0;
    for (const [mesh, instance] of view.model.instances)
      if (instance.visible && instance.cover > 0) vertices += mesh.vertexCount;
    return vertices;
  }
  /** Shows the weapon in a player's hand while it is drawn and out, or still going (WEAPON_OUT); hides the rest. */
  function showWeapons(view: ActorView) {
    if (!view.weapons) return;
    for (const name in view.weapons) {
      const mount = view.weapons[name]!;
      const shown = view.drawn && view.sip <= 0.01 && name === view.held && (view.armed || view.shimmer > 0);
      if (shown === mount.shown) continue;
      mount.shown = shown;
      for (const instance of mount.instances) world.setVisible(instance, shown);
      // Shown between commits (a shot from empty hands): in the fist on this frame.
      if (shown) placeWeapon(view, mount);
    }
  }
  /** Puts a player's weapon out or away (WEAPON_OUT): out resets its linger; a change starts the shimmer. */
  function arm(view: ActorView, out: boolean) {
    if (out) view.unneeded = 0;
    if (out === view.armed) return;
    view.armed = out;
    view.shimmer = 1;
    showWeapons(view);
    shine(view);
  }
  /**
   * An ability's poise (GUARD_SECONDS) toward `aimed` (null: nobody): at the ready, and from empty hands the weapon and
   * its stance come out on this very frame, so the gesture plays over them.
   */
  function poise(view: ActorView, aimed: string | null) {
    view.guard = GUARD_SECONDS;
    view.aimed = aimed;
    if (view.entity.defeated) return;
    if (view.weapons && view.weapon) {
      arm(view, true);
      view.input.stance = view.weapon.id;
    } else if (!view.machine && !view.weapon) view.input.stance = UNARMED_WEAPON.id;
  }
  const shimmerGlow = linearColor(WEAPON_OUT.color).map(c => c * WEAPON_OUT.glow);
  /**
 * Lights the weapon in hand with its shimmer (WEAPON_OUT), the square of what is left of it; going away, its cover
 * dithers out with the shimmer.
 */
  function shine(view: ActorView) {
    const mount = view.held ? view.weapons?.[view.held] : undefined;
    if (!mount) return;
    const shimmer = view.shimmer * view.shimmer, form = view.form;
    // Carried at the hip: the scan line takes it with the part of the figure it hangs by.
    const cover = (view.armed ? 1 : view.shimmer) * (view.id === localId ? localCover : 1) * (form ? formCover(form.line, HIP[0], HIP[1]) : 1);
    const gold = form ? form.gain * formGlow(form.line, HIP[0], HIP[1], form.aura) : 0;
    for (const instance of mount.instances) {
      for (let k = 0; k < 3; k++) instance.glow[k] = Math.max(shimmerGlow[k]! * shimmer, formLight[k]! * gold);
      world.touch(instance);
      world.setCover(instance, cover);
    }
  }
  /** The transporter's gold on the suit at full (display light), and the band of the figure's height a held weapon hangs in. */
  const formLight = linearColor("#FFC851").map(c => c * 1.25);
  const HIP = [0.4, 0.65] as const;
  /**
 * Gives each part of a person the gold the scan line leaves it (beam-form.ts formGlow); a figure out of the
 * transporter's light goes back to what it was (the picker's outline, or none).
 */
  function lightForm(view: ActorView) {
    const { form, box } = view, feet = box.min[1]!, height = Math.max(0.01, box.max[1]! - feet);
    for (const [mesh, instance] of view.model.instances) {
      const gold = form ? form.gain * formGlow(form.line, (mesh.boundsMin[1] - feet) / height, (mesh.boundsMax[1] - feet) / height, form.aura) : 0;
      const own = form ? null : view.glowOverride?.(mesh);
      for (let k = 0; k < 3; k++) instance.glow[k] = form ? formLight[k]! * gold : own?.[k] ?? 0;
      world.touch(instance);
    }
  }
  /** Replaces an outfit while keeping the actor's rig, pose and appearance live. */
  function restyle(view: ActorView, draw: PersonDraw) {
    const old = view.model;
    old.dispose();
    const meshes = [...draw.meshes, ...draw.far];
    const model = new Model(world, view.skeleton, meshes, { tints: draw.tints, shadowOwner: old.shadowOwner });
    for (let i = 0; i < old.rotations.length; i++) {
      for (let k = 0; k < 4; k++) model.rotations[i]![k] = old.rotations[i]![k]!;
      for (let k = 0; k < 3; k++) model.scales[i]![k] = old.scales[i]![k]!;
    }
    model.transform.set(old.transform);
    view.model = model;
    view.meshes = meshes;
    view.lod = new Set(draw.far);
    for (const [mesh, instance] of model.instances) {
      // Preserve per-part appearance as well as the separately cached outfit tints.
      for (const [previous, state] of old.instances) if (previous.name === mesh.name) {
        instance.paint.set(state.paint);
        instance.glow.set(state.glow);
        break;
      }
      if (view.glowOverride) {
        const rgb = view.glowOverride(mesh);
        for (let k = 0; k < 3; k++) instance.glow[k] = rgb?.[k] ?? 0;
      }
    }
    showMeshes(view);
    model.update();
    for (let k = 0; k < 3; k++) {
      view.box.min[k] = draw.min[k]!;
      view.box.max[k] = draw.max[k]!;
      view.sphere.center[k] = (draw.min[k]! + draw.max[k]!) / 2;
    }
    view.sphere.radius = draw.radius;
  }
  /** The held weapon's world matrix, into `out`: the fist's socket's own frame (the weapon is authored on it). */
  const weaponWorld = (view: ActorView, out: Mat4) => boneWorld(view, view.grip, out);

  /** Steps a contact's heading toward the local player while they talk to it, or back to its placement heading. */
  function attend(view: ActorView, motion: Motion, dt: number): number {
    const listener = talkingId === view.id && localId ? actors.get(localId) : undefined;
    const toward = listener?.inScene
      ? Math.atan2(listener.position[0] - motion.position[0], listener.position[2] - motion.position[2]) : null;
    return contactFacing(view.facing, headingOf(motion.orientation), toward, dt);
  }

  /** `point` in the actor's frame (its root rotation undone), into scratch.w. */
  function inFrame(view: ActorView, x: number, y: number, z: number): Vec3 {
    const qx = view.rotation[0], qy = view.rotation[1], qz = view.rotation[2], qw = view.rotation[3];
    scratch.q[0] = -qx; scratch.q[1] = -qy; scratch.q[2] = -qz; scratch.q[3] = qw;
    return rotateInto(scratch.w, scratch.q, x - view.position[0], y - view.position[1], z - view.position[2]);
  }
  /** Where world point (x, y, z) stands off `view`'s facing: yaw (+ toward its left) and pitch (+ up) from its own chest, into `out`. */
  function aimAt(view: ActorView, x: number, y: number, z: number, out: { yaw: number; pitch: number }): { yaw: number; pitch: number } {
    const local = inFrame(view, x, y, z);
    out.yaw = Math.atan2(local[0], local[2]);
    out.pitch = Math.atan2(local[1] - 1.2, Math.hypot(local[0], local[2]));
    return out;
  }

  const machineFloors = new Map<string, MachineFloor>();
  function floorOf(enemyId: string): MachineFloor {
    let skin = machineFloors.get(enemyId);
    if (!skin) {
      const machine = machinePrefabs.get(enemyId)!;
      machineFloors.set(enemyId, skin = machineBody(machines.pack, machine.meshes, machine.skeleton.bones.length));
    }
    return skin;
  }

  const leanUp: Vec3 = [0, 1, 0], leanQ: Quat = [0, 0, 0, 1];
  /**
   * Stands an actor's root on open ground's slope (LEAN), after its upright rotation is set: a machine square on the
   * plane under its footprint and raised or lowered onto it, a person a share of the way. Upright in the air, in a seat,
   * and off open ground; `dt` 0 keeps the lean as it is.
   */
  function leanOn(view: ActorView, motion: Motion, dt: number) {
    const { entity } = view, seated = entity.kind === "NPC" && !!entity.emote?.on;
    const yaw = entity.kind === "NPC" ? view.facing : headingOf(motion.orientation);
    const lift = groundLean(motion.locomotion === "AIRBORNE" || seated ? null : ground, view.ground, yaw, view.box.min, view.box.max, leanUp);
    const k = view.leaned ? 1 - Math.exp(-dt * LEAN.rate) : 1, lean = view.lean;
    view.leaned = true;
    for (let i = 0; i < 3; i++) lean[i] = lean[i]! + (leanUp[i]! - lean[i]!) * k;
    const length = Math.hypot(lean[0], lean[1], lean[2]);
    for (let i = 0; i < 3; i++) lean[i] = lean[i]! / length;
    view.lift += ((lift ?? 0) - view.lift) * k;
    // The fallen lie on the slope whole: a body tilted a person's share sank its head or feet a quarter metre.
    const whole = view.machine || entity.kind === "CORPSE" || !!entity.defeated;
    multiplyInto(view.rotation, leanTurn(lean, whole ? 1 : LEAN.person, leanQ), view.rotation);
    // A person's feet go on the drawn ground under them, in the air too: it runs on unbroken under a jump.
    view.position[1] += whole ? view.lift : drawnRise(seated ? null : ground, view.ground);
  }

  /** Places and poses an actor: `dt` null keeps its pose and moves only its root (culled or hit-stopped). */
  function poseActor(view: ActorView, motion: Motion, dt: number | null, hitStopped: boolean, rootDt = dt ?? 0, serverNow = view.entity.asOf) {
    const { entity, animator, input } = view;
    const defeated = entity.kind === "CORPSE" || !!entity.defeated;
    view.wreck = view.machine && defeated ? floorOf(entity.enemyId!) : null;
    // Root motion remains full-rate even when the pose is culled.
    for (let k = 0; k < 3; k++) {
      view.ground[k] = motion.position[k]!;
      view.position[k] = motion.position[k]!;
    }
    // A seated contact's root is its seat's cushion: its ground (the selection ring, the feet) is the floor under it.
    const seat = seatOf(entity);
    if (seat) view.ground[1] -= SEATS[seat];
    const facing = view.facing;
    if (entity.kind === "NPC") {
      // A seated contact keeps its seat, and only its head turns to whoever talks to it (`input.aim` below).
      view.facing = seat ? headingOf(motion.orientation) : attend(view, motion, rootDt);
      view.rotation[0] = view.rotation[2] = 0;
      view.rotation[1] = Math.sin(view.facing / 2);
      view.rotation[3] = Math.cos(view.facing / 2);
      const step = rootDt / CONTACT_ATTENTION.braceSeconds;
      // Talking or walking, it stands easy; stopped at its post, it works.
      const easy = talkingId === view.id || Math.hypot(motion.velocity[0], motion.velocity[2]) > 0.2;
      input.brace += Math.max(-step, Math.min(step, (easy ? 0 : 1) - input.brace));
    } else for (let k = 0; k < 4; k++) view.rotation[k] = motion.orientation[k]!;
    // A captain on a cabin's placed seat stands beside it and is drawn on its cushion, facing as it faces (Emote.at).
    const cushion = view.emote?.at;
    if (cushion) {
      view.position[0] = view.ground[0] = cushion[0];
      view.position[1] = cushion[1];
      view.position[2] = view.ground[2] = cushion[2];
      const yaw = view.emote!.yaw ?? 0;
      view.rotation[0] = view.rotation[2] = 0;
      view.rotation[1] = Math.sin(yaw / 2);
      view.rotation[3] = Math.cos(yaw / 2);
    }
    leanOn(view, motion, rootDt);
    if (dt === null || hitStopped) {
      // A defeat that falls out of view (or befalls an actor out of it) is lying still when next seen: only a watched fall plays.
      if (defeated && !hitStopped) {
        animator.kill(true, view.fallsLeft);
        animator.settle();
        view.deadFor = Infinity;
      }
      place(view);
      return;
    }
    const step = Math.max(0, Math.min(dt, POSING.step));
    view.poseDirty = true;
    view.time += step;
    if (!view.bot) {
      const contact = contactOf(entity), loadout = contact ? CONTENT.npcs[contact]!.loadout : null;
      const colours = loadout?.colours ?? entity.colours, held = loadout?.held ?? EMPTY_HELD;
      if (!colours) throw new Error(`${entity.id}: a player without colours`);
      let changed = held.length !== view.drawnTools.length;
      for (let i = 0; i < SUIT_SLOTS.length; i++) {
        const slot = SUIT_SLOTS[i]!;
        if (colours[slot] !== view.drawnColours![slot]) changed = true;
      }
      for (let i = 0; i < held.length; i++) if (held[i] !== view.drawnTools[i]) changed = true;
      if (changed) {
        restyle(view, personDraw({ colours, held }, entity.kind === "PLAYER"));
        for (let i = 0; i < SUIT_SLOTS.length; i++) {
          const slot = SUIT_SLOTS[i]!;
          view.drawnColours![slot] = colours[slot];
        }
        view.drawnTools.length = held.length;
        for (let i = 0; i < held.length; i++) view.drawnTools[i] = held[i]!;
      }
    }
    view.guard = Math.max(0, view.guard - step);
    if (defeated && !animator.dead) {
      animator.kill(false, view.fallsLeft);
      view.deadFor = 0;
    } else if (!defeated && animator.dead) {
      // A player only gets up at a respawn point (zone/shard.ts respawn): the beam-in cuts over the get-up.
      animator.revive();
      if (!view.bot) animator.play("respawn");
    }
    if (view.machine) {
      if (defeated) view.deadFor += step;
      dimLamps(view, defeated ? lampsAt(view.deadFor) : 1);
    }

    // Flight follows the committed course, not the sideways displacement a wall slide leaves behind.
    const heading = entity.kind === "NPC" ? view.facing : headingOf(motion.orientation);
    if (entity.kind !== "NPC") view.facing = heading;
    const course = motion.locomotion === "AIRBORNE" ? motion.airborneVelocity : undefined;
    const c = Math.cos(heading), s = Math.sin(heading), vx = course?.[0] ?? motion.velocity[0], vz = course?.[1] ?? motion.velocity[2];
    const velocity = input.velocity as [number, number];
    velocity[0] = vx * c - vz * s;
    velocity[1] = vx * s + vz * c;
    input.turn = wrapAngle(heading - facing) / Math.max(step, 0.001);
    input.grounded = motion.locomotion !== "AIRBORNE";
    input.rise = motion.velocity[1];
    input.gravity = gravity;
    input.at = motion.position;
    input.heading = heading;
    const weapon = weaponOf(entity), armed = defeated ? null : weapon;
    const cast = defeated ? null : entity.cast ?? null;
    // A cast is an ability's poise: the guard holds through it and GUARD_SECONDS after it ends, toward its target.
    if (cast) {
      view.guard = GUARD_SECONDS;
      view.aimed = cast.targetId ?? null;
    }
    const inCombat = !!entity.inCombat;
    // Moving releases the gesture at once (predicted motion, without waiting for the authoritative cancellation) and
    // for good: a press's guess is not shown again when the captain stops before its result.
    const still = !(view.bot || defeated || inCombat || cast || entity.channel || motion.locomotion === "AIRBORNE" ||
      Math.hypot(motion.velocity[0], motion.velocity[2]) > EMOTE_STILL);
    if (!still) view.guess = null;
    const emote = still ? view.guess ?? entity.emote ?? null : null;
    // Interaction channels put the weapon away for the hands' work.
    const channel = view.bot || defeated ? null : entity.channel?.kind ?? null;
    // An armed player raises the weapon to aim at a selected hostile; anyone stays at the ready through a fight, a cast
    // and an ability's guard, but for a player's hands in a channel or an emote.
    input.ready = view.bot ? entity.state === "ACTIVE" || inCombat || !!cast
      : !channel && !emote && ((armed !== null && view.aiming) || inCombat || !!cast || view.guard > 0);
    // A charge, or a channel (Upkeep's launcher hold), sampled from the server's cast progress. A person who fights
    // holds its verb's gesture the same way through the wind-up.
    input.charge = !view.machine && cast && cast.endAt > cast.startAt ? view.chargeInput : null;
    if (input.charge && cast) {
      input.charge.abilityId = view.bot ? gestureOf(entity, cast.abilityId) ?? cast.abilityId : cast.abilityId;
      input.charge.progress = Math.max(0, Math.min(1, (serverNow - cast.startAt) / (cast.endAt - cast.startAt)));
    }
    // A player's weapon is out while they are at the ready, and goes `linger` seconds after (WEAPON_OUT), or at once
    // for a channel's hands.
    if (view.weapons) {
      const needed = armed !== null && input.ready;
      view.unneeded += step;
      if (needed || channel || emote || view.unneeded >= WEAPON_OUT.linger) arm(view, needed);
      if (view.shimmer > 0) {
        view.shimmer = Math.max(0, view.shimmer - step / WEAPON_OUT.seconds);
        shine(view);
        if (view.shimmer === 0) showWeapons(view);
      }
    }
    // An unequipped captain guards only at the ready, as a person who fights bare-handed does. A holstered gun, NPC or
    // body down keeps its normal idle.
    const contact = contactOf(entity);
    input.stance = emote ? "none" : contact && PERSON_SET.stances[contact] ? contact
      : armed && (view.armed || !view.weapons) ? armed.id
      : !view.machine && (view.bot || entity.kind === "PLAYER") && !weapon && !defeated && !channel ? UNARMED_WEAPON.id : "none";
    // A worker looks at what it works; a shooter at whom its shot or cast went at, through the guard after it, but for
    // an emote's gesture.
    const work = channel === "CHEST" || channel === "INTERACT" ? view.work : null;
    const target = !work && !emote && view.guard > 0 && view.aimed ? actors.get(view.aimed) : undefined;
    // A contact turns its head, and only its head (AnimatorInput `headOnly`), to whoever talks to it and to this
    // screen's captain near in front of it (CONTACT_GLANCE). aimAt measures from 1.2 m over the root, so the
    // listener's head is lifted by what that misses of the contact's own head (a seated one's over its cushion).
    const captain = entity.kind === "NPC" && localId ? actors.get(localId) : undefined;
    const dx = captain ? captain.position[0] - view.position[0] : 0, dz = captain ? captain.position[2] - view.position[2] : 0;
    const listener = captain?.inScene && (talkingId === view.id ||
      (Math.hypot(dx, dz) <= CONTACT_GLANCE.range && Math.abs(wrapAngle(Math.atan2(dx, dz) - view.facing)) <= CONTACT_GLANCE.field))
      ? captain : undefined;
    input.headOnly = entity.kind === "NPC";
    input.aim = work ? aimAt(view, work[0], work[1], work[2], view.aimAt)
      : target ? aimAt(view, target.position[0], target.position[1] + 1.2, target.position[2], view.aimAt)
      : listener ? aimAt(view, listener.position[0], listener.position[1] + HEAD + 1.2 - (seat ? SEATED_HEAD : HEAD), listener.position[2], view.aimAt) : null;
    if (work) {
      const local = inFrame(view, work[0], work[1], work[2]);
      for (let k = 0; k < 3; k++) view.workLocal[k] = local[k]!;
    }
    input.interact = work ? view.workLocal : null;

    if (view.machine) {
      // The windup is the server's cast: it runs on this rig's clock from when the cast arrived. A move that lands into
      // its dash holds its strike through it and recovers when the dash ends.
      const dash = !defeated && !!entity.dash;
      if (cast && view.cast?.actionId !== cast.actionId) {
        const seconds = Math.max(0.001, (cast.endAt - cast.startAt) / 1000);
        view.cast = { actionId: cast.actionId, abilityId: cast.abilityId, started: view.time, seconds };
        animator.windUp(cast.abilityId, seconds);
      } else if (!cast && view.cast) {
        if ((view.time - view.cast.started) / view.cast.seconds < MACHINE_CAST.completedShare || defeated) animator.interrupt();
        else if (dash) animator.dash(Math.max(0.001, (entity.dash!.endAt - entity.dash!.startAt) / 1000));
        else animator.release();
        view.cast = null;
      } else if (view.dashing && !dash && !defeated) animator.release();
      view.dashing = dash;
    } else if (view.bot) {
      // A person's windup is its stance's charge (`input.charge` above). Its strike is the verb's gesture, played as the
      // cast ends, or as the rush it lands into does; one cut short staggers instead.
      if (cast && view.cast?.actionId !== cast.actionId)
        view.cast = { actionId: cast.actionId, abilityId: cast.abilityId, started: view.time, seconds: Math.max(0.001, (cast.endAt - cast.startAt) / 1000) };
      else if (!cast && view.cast) {
        const cut = defeated || (view.time - view.cast.started) / view.cast.seconds < MACHINE_CAST.completedShare;
        if (cut || !entity.dash) {
          const gesture = gestureOf(entity, view.cast.abilityId);
          if (cut) { if (!defeated) animator.play("stagger"); }
          else if (gesture) animator.fire(input.stance, gesture);
          view.cast = null;
        }
      }
    } else {
      // Self-cast buffs mark their moment once, as they land.
      const statuses = entity.statuses;
      for (let i = 0; i < SELF_CAST_ENTRIES.length; i++) {
        const entry = SELF_CAST_ENTRIES[i]!, abilityId = entry[0], action = entry[1];
        if (showsOf(CONTENT.abilities[abilityId] ?? { effects: [] }).some(shows => shows !== "STATUS")) continue;
        let on = false;
        if (statuses) for (let k = 0; k < statuses.length; k++)
          if (statuses[k]!.abilityId === abilityId && statuses[k]!.sourceId === entity.id) { on = true; break; }
        if (on && !view.selfCasts.has(abilityId)) {
          poise(view, null);
          animator.play(action);
        }
        if (on) view.selfCasts.add(abilityId);
        else view.selfCasts.delete(abilityId);
      }
      animator.loop("interact", channel === "CHEST" || channel === "INTERACT");
      // A channel's legs brace under the weapon's hold (`recharge`, the weapon model's gesture).
      animator.loop("recharge", !!cast?.channel);
      const handedOver = !!view.emote && !!emote && view.guessed && emote !== view.guess && view.emote.kind === emote.kind;
      if (!handedOver && (view.emote?.kind !== emote?.kind || view.emote?.startAt !== emote?.startAt)) {
        if (view.emote) animator.loop(emoteAction(view.emote), false);
        if (emote) animator.play(emoteAction(emote));
      }
      view.emote = emote;
      view.guessed = !!emote && emote === view.guess;
    }
    const pose = animator.update(step, input);
    applyPose(view, pose);
    view.glow = pose.curveOf("glow");
    const sip = defeated ? 0 : Math.max(0, Math.min(1, pose.curveOf("sip")));
    if (sip !== view.sip) {
      view.sip = sip;
      showMeshes(view);
      showWeapons(view);
    }
    if (view.weapons) {
      const root = weapon ? weaponRoot(weapon.id) : null, held = root && weaponsByName.has(root) ? root : null;
      const item = entity.weapon?.itemId ?? null;
      if (held !== view.held || weapon !== view.weapon || item !== view.paintedFor) {
        for (const [name, mount] of Object.entries(view.weapons)) {
          for (const instance of mount.instances) world.removeInstance(instance);
          delete view.weapons[name];
        }
        if (held) {
          const prefab = weaponsByName.get(held)!;
          const tint = weaponPaint(item);
          const instances = prefab.meshes.map(mesh => {
            const instance = world.addInstance(mesh, mat4.create(), mesh.paint.family === "emissive"
              ? { dynamic: true, castsShadow: false }
              : { dynamic: true, shadowOwner: view.model.shadowOwner, tint });
            world.setVisible(instance, false);
            return instance;
          });
          view.weapons[held] = { instances, muzzle: prefab.muzzle, breech: prefab.breech, plasmaCenter: prefab.plasmaCenter, plasmaRadius: prefab.plasmaRadius, shown: false };
        }
        view.held = held;
        view.weapon = weapon;
        view.paintedFor = item;
        showWeapons(view);
        shine(view);
      }
      view.hot = false;
      if (held && weapon?.plasma && entity.statuses) for (let i = 0; i < entity.statuses.length; i++)
        if (statusEntry(entity.statuses[i]!.id)?.heatsPlasma) { view.hot = true; break; }
    }
    if (defeated) view.ring = false;
    place(view);
  }

  /** The held weapon on its fist, to the GPU. */
  function placeWeapon(view: ActorView, mount: WeaponMount) {
    const transform = mount.instances[0]!.world;
    weaponWorld(view, transform);
    for (let i = 0; i < mount.instances.length; i++) {
      const instance = mount.instances[i]!;
      if (i) instance.world.set(transform);
      world.touch(instance);
    }
  }
  /** Writes a drawn actor's pose and its weapon in hand, while it shows, to the GPU. */
  function commit(view: ActorView) {
    if (!view.drawn) return;
    if (view.poseDirty) {
      view.model.update();
      if (fitFloor(view)) {
        place(view);
        view.model.updateRoot();
      }
      view.poseDirty = false;
      poseUpdates++;
    } else view.model.updateRoot();
    const mount = view.held ? view.weapons?.[view.held] : undefined;
    if (mount?.shown) placeWeapon(view, mount);
  }

  function create(entity: Entity, local: boolean) {
    const bot = entity.kind === "ENEMY" || (entity.kind === "CORPSE" && !entity.bodyOf);
    if (!bot && entity.kind !== "PLAYER" && entity.kind !== "NPC" && !entity.bodyOf) return;
    if (local) localId = entity.id;
    const existing = actors.get(entity.id);
    if (existing) {
      existing.entity = entity;
      existing.ground.splice(0, 3, ...entity.motion.position);
      existing.position.splice(0, 3, ...entity.motion.position);
      existing.rotation.splice(0, 4, ...entity.motion.orientation);
      leanOn(existing, entity.motion, 0);
      place(existing);
      existing.inScene = visible;
      setDrawn(existing);
      return;
    }
    const enemy = bot && entity.enemyId !== undefined ? CONTENT.enemies[entity.enemyId] : undefined;
    if (bot && !enemy) throw new Error(`${entity.id}: unknown enemy ${entity.enemyId}`);
    const machine = enemy && enemy.rig !== "PERSON" ? machinePrefabs.get(enemy.id)! : undefined;
    const outfit = machine ? null : enemy?.person?.loadout ?? outfitOf(entity);
    // Every human is the person: a player in its armour, a contact in its outfit, a person who fights in its own, on one skeleton.
    const draw = outfit ? personDraw(outfit, entity.kind === "PLAYER" || !!entity.bodyOf) : null;
    const skeleton = machine ? machine.skeleton : personSkeleton;
    const meshes = machine ? machine.meshes : [...draw!.meshes, ...draw!.far];
    const model = new Model(world, skeleton, meshes, { tints: draw?.tints });
    let seed = 2166136261;
    const identity = entity.bodyOf ?? entity.id;
    for (let i = 0; i < identity.length; i++) seed = Math.imul(seed ^ identity.charCodeAt(i), 16777619);
    // Each actor keeps its own pace and moment in its idle, so a room never breathes in step. It comes from the
    // entity id every client already has, so everyone in the room sees the same person breathe the same way.
    const personality = (seed >>> 0) / 4294967296;
    const facing = headingOf(entity.motion.orientation);
    const min: Vec3 = machine ? [...machine.min] : [...draw!.min], max: Vec3 = machine ? [...machine.max] : [...draw!.max];
    const set = enemy ? enemySet(enemy)! : PERSON_SET;
    // A machine's fall side is its own; people fall the one way their clip plays.
    const animator = new Animator(set, { cadence: 0.83 + personality * 0.31, offset: personality * 14, heading: facing });
    const fallsLeft = personality < 0.5;
    const view: ActorView = {
      id: entity.id, entity, bot, machine: !!machine,
      skeleton,
      frames: machine ? machine.frames : personFrames, slots: machine ? machine.slots : personSlots,
      model, meshes, lod: draw ? new Set(draw.far) : null, far: false, elapsed: 0, poseDirty: false, glowOverride: null, form: null,
      animator,
      input: {
        velocity: [0, 0], turn: 0, grounded: true, rise: 0, stance: "none", ready: false, charge: null, aim: null, brace: 1,
        at: entity.motion.position, heading: facing,
      },
      drawnColours: outfit ? { ...outfit.colours } : null, drawnTools: outfit ? [...outfit.held] : [],
      ground: [...entity.motion.position], position: [...entity.motion.position], rotation: [...entity.motion.orientation],
      offset: [0, 0, 0], turn: [0, 0, 0, 1], wreck: null, floorShare: -1, lean: [0, 1, 0], lift: 0, leaned: false, world: mat4.create(),
      box: { min, max },
      sphere: machine
        ? { center: [...machine.center], radius: machine.radius }
        : { center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2], radius: draw!.radius },
      // Labels over the person's crown; the weapon in its right fist's socket; the suit's beam from its open right palm.
      head: machine ? machine.head : { bone: personSockets.crown, local: null },
      overhead: machine ? OVERHEAD.head : OVERHEAD.crown,
      muzzle: machine ? machine.muzzle : null,
      grip: machine ? -1 : personSockets.hand,
      palm: machine ? -1 : personSockets.hand, work: null, workLocal: [0, 0, 0],
      weapons: null, weapon: null, held: null, paintedFor: null, armed: false, unneeded: WEAPON_OUT.linger, shimmer: 0,
      inScene: false, drawn: true, ring: false,
      guard: 0, aimed: null, sip: 0, aiming: false,
      emote: null, guess: null, guessed: false,
      fallsLeft, facing, cast: null, dashing: false, chargeInput: { abilityId: "", progress: 0 }, time: 0, aimAt: { yaw: 0, pitch: 0 }, selfCasts: new Set(), glow: 0, hot: false, deadFor: 0, lamps: 1,
    };
    // A body replacing a player seen alive falls now; one first encountered is already down.
    if (entity.kind === "CORPSE" || entity.defeated) {
      const settled = !entity.bodyOf || !actors.has(entity.bodyOf);
      animator.kill(settled, fallsLeft);
      view.deadFor = settled ? Infinity : 0;
    }
    // Only the current weapon occupies instances; other weapon prefabs remain cached geometry.
    if (entity.kind === "PLAYER" || (bot && !machine)) view.weapons = {};
    actors.set(entity.id, view);
    // Instances start shown; synchronize them with scene visibility and held-tool cover.
    showMeshes(view);
    view.inScene = visible;
    setDrawn(view);
    poseActor(view, entity.motion, 0, false);
    commit(view);
  }

  /** Actors taken away that still fade out where they stood, with their seconds left of `seconds`. */
  const leaving: { view: ActorView; left: number; seconds: number; beaming: boolean }[] = [];
  function dispose(view: ActorView) {
    view.model.dispose();
    for (const mount of Object.values(view.weapons ?? {})) {
      for (const instance of mount.instances) world.removeInstance(instance);
    }
  }
  function remove(id: string, fade = 0, beaming = false) {
    const view = actors.get(id);
    if (!view) return;
    if (fade > 0 && view.drawn) leaving.push({ view, left: fade, seconds: fade, beaming: beaming && !view.bot });
    else dispose(view);
    actors.delete(id);
    if (selectedId === id) selectedId = null;
    if (localId === id) localId = null;
  }
  function stepLeaving(dt: number) {
    for (let i = leaving.length - 1; i >= 0; i--) {
      const going = leaving[i]!;
      going.left -= dt;
      if (going.left <= 0) {
        dispose(going.view);
        leaving.splice(i, 1);
        continue;
      }
      if (going.beaming) {
        // Taken by the transporter: from the feet up on its own scan line, in its gold, as the column beside it shows.
        const age = going.seconds - going.left;
        going.view.form = { line: scanLine(true, age), ...beamGold(true, age) };
        showMeshes(going.view);
        shine(going.view);
        lightForm(going.view);
        continue;
      }
      for (const mesh of going.view.meshes) going.view.model.fade(mesh, going.left / going.seconds * (flaskMeshes.has(mesh) ? going.view.sip : 1));
    }
  }
  function dropLeaving() {
    for (const { view } of leaving) dispose(view);
    leaving.length = 0;
  }

  function anchor(id: string, name: AnchorName, out: Vec3): boolean {
    const view = actors.get(id);
    return !!view?.inScene && anchorOf(view, name, out);
  }
  function beamingAway(id: string): ActorView | undefined {
    for (const going of leaving) if (going.beaming && going.view.id === id) return going.view;
    return undefined;
  }
  const departed: Entity[] = [];
  function anchorOf(view: ActorView, name: AnchorName, out: Vec3): boolean {
    const m = scratch.n;
    if (name === "feet") out.splice(0, 3, ...view.ground);
    else if (name === "head" || name === "overhead") {
      originInto(out, boneWorld(view, view.head.bone, m), view.head.local);
      if (name === "overhead") out[1] += view.overhead;
    } else if ((name === "muzzle" || name === "grip") && view.muzzle) originInto(out, boneWorld(view, view.muzzle.bone, m), view.muzzle.local);
    else if (name === "muzzle" && view.held && view.weapons) originInto(out, weaponWorld(view, m), view.weapons[view.held]!.muzzle);
    else if (name === "breech" && view.held && view.weapons) originInto(out, weaponWorld(view, m), view.weapons[view.held]!.breech);
    else if (name === "grip" && view.grip >= 0) originInto(out, boneWorld(view, view.grip, m), null);
    else if (name === "palm" && view.palm >= 0) originInto(out, boneWorld(view, view.palm, m), PALM);
    else {
      // The chest: the bind-pose box's centre, carried by the model (dropped with a fall, tipped with a wreck).
      const { min, max } = view.box;
      out.splice(0, 3, ...mat4.transformPoint(view.model.transform, [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]));
    }
    return true;
  }
  const pickBody: Capsule = { base: [0, 0, 0], height: 0, radius: 0 };
  /**
   * An actor's click volume round its bind-pose box's axis, from its foot to its top in the world; false for a wreck.
   * A seated contact's runs from the floor under its seat to its seated head.
   */
  function bodyOf(view: ActorView, out: Capsule): boolean {
    if (view.entity.kind === "CORPSE") return false;
    const { min, max } = view.box, transform = view.model.transform;
    const cx = (min[0] + max[0]) / 2, cz = (min[2] + max[2]) / 2;
    const foot = mat4.transformPoint(transform, [cx, min[1], cz]), top = mat4.transformPoint(transform, [cx, max[1], cz]);
    const seat = seatOf(view.entity), drop = seat ? SEATS[seat] : 0;
    out.base[0] = foot[0]; out.base[1] = foot[1] - drop; out.base[2] = foot[2];
    out.height = top[1] - foot[1] - (seat ? STANDING_HIPS - SEATED_HIPS - drop : 0);
    out.radius = Math.max(max[0] - min[0], max[2] - min[2]) * Math.hypot(transform[0]!, transform[1]!, transform[2]!) / 2;
    return true;
  }

  /**
 * A model placed and posed by its caller (`figure`, `rigged`): its root turned to a heading, the pose on its rig. A
 * machine's (`enemyId`) lays its wreck down when posed in its death.
 */
  function rig(model: Model, frames: BoneFrames, slots: Int16Array, meshes: readonly MeshHandle[], enemyId?: string): Rigged {
    const posed: Posed = { slots, frames, model, offset: [0, 0, 0], turn: [0, 0, 0, 1], wreck: null, floorShare: -1 };
    const root = mat4.create(), offset = mat4.create();
    let shown = true, cover = 1;
    const draw = () => {
      for (const mesh of meshes) model.fade(mesh, shown ? cover : 0);
    };
    return {
      root,
      place(at, heading) {
        mat4.compose(root, at, [0, Math.sin(heading / 2), 0, Math.cos(heading / 2)], [1, 1, 1]);
      },
      pose(pose, wreck) {
        posed.wreck = enemyId && wreck ? floorOf(enemyId) : null;
        applyPose(posed, pose);
        mat4.compose(offset, posed.offset, posed.turn, [1, 1, 1]);
      },
      update() {
        mat4.multiply(model.transform, root, offset);
        model.update();
        if (fitFloor(posed)) {
          mat4.compose(offset, posed.offset, posed.turn, UNIT_SCALE);
          mat4.multiply(model.transform, root, offset);
          model.updateRoot();
        }
      },
      setVisible(visible) {
        shown = visible;
        draw();
      },
      setCover(next) {
        if (next === cover) return;
        cover = next;
        draw();
      },
      dispose: () => model.dispose(),
    };
  }

  // ---- sprites --------------------------------------------------------------------------------------------------
  const glowColor = linearColor(NOZZLE_GLOW.color), hotColor = linearColor(PLASMA_HOT.color);
  const ringSprite: Sprite & Drapable = {
    center: [0, 0, 0], right: [SELECTION_RING.outer, 0, 0], up: [0, 0, SELECTION_RING.outer],
    color: [...linearColor(SELECTION_RING.color), SELECTION_RING.opacity], shape: "texture", blend: "alpha",
    texture: SELECTION_RING.layer, uv: [0, 0, 1, 1], drape: { positions: new Float32Array(0), vertices: 0 },
  };
  /** The ring's layer is painted the first time it is drawn. */
  let ringPainted = false;
  /** The selection ring round the feet at `feet`, on the floor or laid over open ground. */
  function selectionRing(feet: Readonly<Vec3>) {
    if (!ringPainted) {
      ctx.renderer.fx.upload(SELECTION_RING.layer, paintRing());
      void ctx.renderer.fx.ready();
      ringPainted = true;
    }
    ringSprite.center[0] = feet[0]; ringSprite.center[1] = feet[1] + SELECTION_RING.lift; ringSprite.center[2] = feet[2];
    layOnGround(ringSprite, ground, feet, SELECTION_RING.lift);
    ctx.renderer.forward.add(ringSprite);
  }
  /** A soft glow facing the camera. */
  function glowSprite(center: Vec3, radius: number, color: readonly [number, number, number], intensity: number, right: Vec3, up: Vec3) {
    const sprite: Sprite = {
      center, right: [right[0] * radius, right[1] * radius, right[2] * radius], up: [up[0] * radius, up[1] * radius, up[2] * radius],
      color: [color[0] * intensity, color[1] * intensity, color[2] * intensity, 1], shape: "disc", blend: "add", softness: 0.8,
    };
    ctx.renderer.forward.add(sprite);
  }

  const pickEye: Vec3 = [0, 0, 0], pickRay: Vec3 = [0, 0, 0];

  return {
    stats,
    setGround(next) {
      gravity = next.gravity;
      ground = next;
    },
    anchors: {
      anchor,
      yaw: id => actors.get(id)?.facing ?? null,
    },
    create,
    remove,
    update(id, motion, dt, aiming, pivot = false, asOf, serverNow) {
      const view = actors.get(id);
      if (!view) return;
      if (aiming !== undefined) view.aiming = aiming;
      view.input.pivot = pivot;
      // Posing is culled against the last frame's camera (index.ts updateActor).
      const camera = cameraWithPlanes();
      const center = rotateInto(scratch.v, motion.orientation, view.sphere.center[0], view.sphere.center[1], view.sphere.center[2]);
      const x = center[0] + motion.position[0], y = center[1] + motion.position[1], z = center[2] + motion.position[2];
      const distance = Math.hypot(x - camera.eye[0], y - camera.eye[1], z - camera.eye[2]);
      const inView = view.drawn && sphereInFrustum(planes, x, y, z, view.sphere.radius + POSE_REACH + distance * POSING.margin);
      // A legged machine within earshot is posed though out of view: its footfalls come from its stride.
      const tread = view.bot && !view.entity.defeated ? MACHINE_STEPS[view.animator.set.rig] : undefined;
      const forced = id === localId || id === selectedId || id === talkingId || (!!tread && distance <= PANNERS.world.audibleM);
      // Past PERSON_LOD a person draws its far suit; the player and a figure selected or talking keep the near one.
      if (view.lod) {
        const far = !forced && distance > (view.far ? PERSON_LOD.near : PERSON_LOD.far);
        if (far !== view.far) { view.far = far; showMeshes(view); }
      }
      const stopped = options.hitStopped?.(id) ?? false;
      const steps = view.animator.footsteps, landings = view.animator.landings;
      if (!stopped) view.elapsed += Math.max(0, dt);
      const poseDt = (inView || forced) && !stopped ? view.elapsed : null;
      poseActor(view, motion, poseDt, stopped, dt, serverNow);
      if (poseDt !== null || stopped) view.elapsed = 0;
      commit(view);
      // What a person's feet leave where they come down (tracks.ts); a machine's tread leaves none yet. A landing under
      // the sky is sounded whole there: the footfall its clip or its stride counts with it is part of it.
      const landed = view.animator.landings !== landings, stepped = view.animator.footsteps !== steps;
      if (!view.bot && options.feet) {
        if (landed) {
          options.feet.land(id, motion, view.facing, view.animator.landingSpeed);
          if (options.feet.outdoors()) settled.add(view);
        } else if (stepped && !settled.has(view)) options.feet.step(id, motion, view.facing, view.animator.footLeft);
        if (motion.locomotion === "AIRBORNE" && dt > 0) options.feet.air(id, motion, dt);
      }
      if (!stepped || settled.delete(view)) return;
      if (id === localId) ctx.audio.footstep(`${id}:${asOf ?? view.entity.asOf}`, options.feet?.outdoors() ?? false);
      else if (tread) ctx.audio.cue("machine_step", {
        at: [motion.position[0], motion.position[1], motion.position[2]], seed: `${id}:${view.animator.footsteps}`,
        rate: tread.rate, gainDb: tread.gainDb, rolloff: "world", why: "machine footfall",
      });
    },
    select(id) {
      selectedId = id;
      for (const view of actors.values()) view.ring = view.id === id;
    },
    talk(id) {
      // Opening a conversation or a shop lowers the captain's guard: nobody talks to a contact with their fists up.
      const local = id && id !== talkingId && localId ? actors.get(localId) : undefined;
      if (local) local.guard = 0;
      talkingId = id;
    },
    pick(eye, ray, occluders) {
      let best: { id: string; distance: number } | null = null;
      const inverse = scratch.m, axis = scratch.v, capsule = pickBody;
      for (const view of actors.values()) {
        if (!view.drawn || view.id === localId) continue;
        const { min, max } = view.box, transform = view.model.transform;
        if (bodyOf(view, capsule)) {
          const distance = capsuleHit(eye, ray, capsule, axis);
          if (distance !== null) {
            if ((!best || distance < best.distance) && bodySeen(eye, capsule, occluders)) best = { id: view.id, distance };
            continue;
          }
        }
        // The model-space box covers extremities outside the rounded caps, and follows a wreck where it lies.
        mat4.invert(inverse, transform);
        const origin = mat4.transformPoint(inverse, [eye[0], eye[1], eye[2]]);
        const direction: Vec3 = [
          inverse[0]! * ray[0] + inverse[4]! * ray[1] + inverse[8]! * ray[2],
          inverse[1]! * ray[0] + inverse[5]! * ray[1] + inverse[9]! * ray[2],
          inverse[2]! * ray[0] + inverse[6]! * ray[1] + inverse[10]! * ray[2],
        ];
        let near = 0, far = Infinity;
        for (let k = 0; k < 3 && near <= far; k++) {
          const d = direction[k]!, o = origin[k]!, lo = min[k]!, hi = max[k]!;
          if (Math.abs(d) < 1e-9) {
            if (o < lo || o > hi) far = -1;
            continue;
          }
          const a = (lo - o) / d, b = (hi - o) / d;
          near = Math.max(near, Math.min(a, b));
          far = Math.min(far, Math.max(a, b));
        }
        if (near > far || (best && near >= best.distance)) continue;
        const point: Vec3 = [eye[0] + ray[0] * near, eye[1] + ray[1] * near, eye[2] + ray[2] * near];
        if (lineOfSight([eye[0], eye[1], eye[2]], point, occluders)) best = { id: view.id, distance: near };
      }
      return best;
    },
    body(id, out) {
      const view = actors.get(id) ?? beamingAway(id);
      return !!view?.inScene && bodyOf(view, out);
    },
    surface(id, x, y) {
      const view = actors.get(id);
      if (!view || view.bot || !view.drawn) return null;
      const camera = ctx.camera();
      pickEye.splice(0, 3, ...camera.eye);
      if (!pointerRay(camera.viewProj, pickEye, x, y, pickRay)) return null;
      // Each bone's skinning into the world: the model's transform × its pose × its inverse bind.
      const { boneMatrices, transform, rig: { bones, inverseBinds } } = view.model, joints = new Float32Array(bones.length * 16);
      for (const { index } of bones) {
        const at = index * 16;
        mat4.multiply(joints.subarray(at, at + 16), transform, mat4.multiply(scratch.n, boneMatrices.subarray(at, at + 16), inverseBinds.subarray(at, at + 16)));
      }
      return surfaceHit(person.pack, suitMeshes, joints, pickEye, pickRay);
    },
    feet(id, out) {
      const view = actors.get(id);
      if (!view) return false;
      out.splice(0, 3, ...view.ground);
      return true;
    },
    size(id, out) {
      const view = actors.get(id);
      if (!view) return false;
      out.splice(0, 3, view.box.max[0] - view.box.min[0], view.box.max[1] - view.box.min[1], view.box.max[2] - view.box.min[2]);
      return true;
    },
    entity: id => actors.get(id)?.entity,
    owner(instance) {
      for (const view of actors.values()) {
        if (view.model.instances.get(instance.mesh) === instance) return view.id;
        for (const mount of Object.values(view.weapons ?? {})) if (mount.instances.includes(instance)) return view.id;
      }
      return null;
    },
    glow(id, light) {
      const view = actors.get(id);
      if (!view) return;
      view.glowOverride = light;
      for (const [mesh, instance] of view.model.instances) {
        const rgb = light(mesh);
        for (let k = 0; k < 3; k++) instance.glow[k] = rgb?.[k] ?? 0;
        world.touch(instance);
      }
    },
    recoil(id, targetId, abilityId) {
      const view = actors.get(id);
      if (!view) return;
      poise(view, targetId);
      // A person who fights swings its auto's gesture; its telegraphed strike plays as its cast ends (poseActor).
      if (view.bot && !view.machine) {
        const gesture = abilityId === undefined ? undefined : gestureOf(view.entity, abilityId);
        if (gesture) view.animator.fire(view.input.stance, gesture);
      } else view.animator.fire(view.input.stance, abilityId);
    },
    hit(id, sourceId) {
      const view = actors.get(id);
      if (!view) return;
      const source = sourceId === undefined || sourceId === id ? undefined : actors.get(sourceId);
      if (!source) return view.animator.hit();
      // Where the blow came from, in the actor's own frame (x toward its left, z ahead), as the animator reads velocity.
      const dx = source.position[0]! - view.position[0]!, dz = source.position[2]! - view.position[2]!;
      const c = Math.cos(view.facing), s = Math.sin(view.facing);
      view.animator.hit([dx * c - dz * s, dx * s + dz * c]);
    },
    guessEmote(id, emote) {
      const view = actors.get(id);
      if (view && !view.bot) view.guess = emote;
    },
    form(id, state) {
      const view = actors.get(id);
      if (!view || view.bot) return;
      view.form = state && { ...state };
      showMeshes(view);
      lightForm(view);
      shine(view);
    },
    presence(id) {
      const form = (actors.get(id) ?? beamingAway(id))?.form;
      return form ? Math.min(1, Math.max(0, (form.line - SCAN.top) / (SCAN.bottom - SCAN.top))) : 1;
    },
    departing() {
      departed.length = 0;
      for (const going of leaving) if (going.beaming) departed.push(going.view.entity);
      return departed;
    },
    departingAnchor(id, name, out) {
      const view = beamingAway(id);
      return !!view?.inScene && anchorOf(view, name, out);
    },
    arrive(id) {
      const view = actors.get(id);
      if (view?.entity.kind === "PLAYER") view.animator.play("respawn");
    },
    use(id, effect) {
      const view = actors.get(id);
      if (view?.entity.kind === "PLAYER" && !view.entity.defeated) view.animator.play(USE_ACTIONS[effect]);
    },
    selfCast(id, abilityId) {
      const view = actors.get(id);
      const action = CONTENT.abilities[abilityId]?.presentation?.gesture;
      if (view?.entity.kind !== "PLAYER" || view.entity.defeated || !action) return;
      poise(view, null);
      view.animator.play(action);
    },
    work(id, at) {
      const view = actors.get(id);
      if (view) view.work = at && [at[0], at[1], at[2]];
    },
    setVisible(on) {
      if (!on) dropLeaving();
      visible = on;
      for (const view of actors.values()) {
        view.inScene = on;
        setDrawn(view);
      }
    },
    setLocalCover(cover) {
      if (cover === localCover) return;
      localCover = cover;
      const view = localId ? actors.get(localId) : undefined;
      if (!view) return;
      setDrawn(view);
      showMeshes(view);
      shine(view);
    },
    figure(id) {
      const draw = personDraw(CONTENT.crew[id]!.loadout);
      const model = new Model(world, personSkeleton, draw.meshes, { tints: draw.tints });
      return {
        ...rig(model, personFrames, personSlots, draw.meshes),
        shadowOwner: model.shadowOwner,
        grip: out => mat4.multiply(out, model.transform, model.boneMatrices.subarray(personSockets.hand * 16, personSockets.hand * 16 + 16)),
      };
    },
    async rigged(packId, root) {
      const loadout = packId === PERSON_PACK ? personLoadout(root) : undefined;
      if (loadout) {
        const draw = personDraw(loadout);
        const model = new Model(world, personSkeleton, draw.meshes, { tints: draw.tints });
        return rig(model, personFrames, personSlots, draw.meshes);
      }
      const { handle } = await ctx.pack(packId);
      const enemy = packId === "machines" ? Object.values(CONTENT.enemies).find(({ id, model }) => machineRoot(model ?? id) === root) : undefined;
      const prefab = enemy ? machinePrefabs.get(enemy.id)! : undefined;
      const skeleton = prefab?.skeleton ?? personSkeleton, meshes = meshesOf(handle, root);
      const model = new Model(world, skeleton, meshes);
      return rig(model, prefab?.frames ?? personFrames, prefab?.slots ?? personSlots, meshes, enemy?.id);
    },
    frame(dt) {
      stepLeaving(dt);
      const camera = cameraWithPlanes();
      stats.actors = actors.size;
      stats.players = stats.visiblePlayers = 0;
      stats.posedVertices = 0;
      for (const { view } of leaving) stats.posedVertices += posedVertices(view);
      for (const view of actors.values()) {
        const center = rotateInto(scratch.v, view.rotation, view.sphere.center[0], view.sphere.center[1], view.sphere.center[2]);
        const x = center[0] + view.position[0], y = center[1] + view.position[1], z = center[2] + view.position[2];
        const inView = view.drawn && sphereInFrustum(planes, x, y, z, view.sphere.radius);
        stats.posedVertices += posedVertices(view);
        if (view.entity.kind === "PLAYER") {
          stats.players++;
          if (inView) stats.visiblePlayers++;
        }
      }
      stats.poseUpdates = poseUpdates;
      poseUpdates = 0;
      const fx = camera.target[0] - camera.eye[0], fy = camera.target[1] - camera.eye[1], fz = camera.target[2] - camera.eye[2];
      // The billboard's axes: right = forward × up, up = right × forward.
      let rx = -fz, rz = fx;
      const rl = Math.hypot(rx, rz) || 1;
      rx /= rl; rz /= rl;
      const right = billboardRight;
      right[0] = rx; right[1] = 0; right[2] = rz;
      const fl = Math.hypot(fx, fy, fz) || 1;
      const up = billboardUp;
      up[0] = (-rz * fy) / fl; up[1] = (rz * fx - rx * fz) / fl; up[2] = (rx * fy) / fl;
      const beat = 0.5 + 0.5 * Math.sin(performance.now() / 1000 * PLASMA_HOT.hertz * 2 * Math.PI);
      const low = PLASMA_HOT.gain[0], high = PLASMA_HOT.gain[1];
      for (const view of actors.values()) {
        if (!view.drawn) continue;
        if (view.ring && view.id === selectedId) selectionRing(view.ground);
        // The sprayer's nozzle glow through its windup and release.
        if (view.glow > 0.01 && view.muzzle) {
          const at = originInto([0, 0, 0], boneWorld(view, view.muzzle.bone, scratch.n), view.muzzle.local);
          glowSprite(at, NOZZLE_GLOW.radius * (0.35 + 0.65 * view.glow), glowColor, NOZZLE_GLOW.intensity * (0.35 + 0.6 * view.glow), right, up);
        }
        // Overclock: a plasma weapon's emissive part runs white-gold, pulsing, while it is out.
        const mount = view.hot && view.held ? view.weapons?.[view.held] : undefined;
        if (mount?.shown && mount.plasmaCenter) {
          const at = mat4.transformPoint(mount.instances[0]!.world, mount.plasmaCenter);
          glowSprite(at, mount.plasmaRadius * 1.6, hotColor, low + (high - low) * beat, right, up);
        }
      }
    },
    clear() {
      dropLeaving();
      for (const id of [...actors.keys()]) remove(id);
      selectedId = null;
      localId = null;
    },
  };
}
