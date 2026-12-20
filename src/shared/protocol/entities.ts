// Session, shards and transfers, entity replication, motion, chat and parties. zone.ts and
// space.ts extend the shared shapes by module augmentation:
// declare module "./entities" {
// interface Entity { combat?: CombatState } // public entity fields
// interface SessionExtensions { zone?: ZoneSession } // their part of session_ready
// interface ServerEvents { combat_hit: CombatHit } // their server → client ops
// interface ClientCommands { combat_cast: { abilityId: string; targetId?: string } }
// }
import { captainName } from "../captain-name";
import { EMOTE_KINDS, type Emote, type EmoteKind } from "../emotes";
import { maskProfanity } from "../profanity";
import type { CommandResult, Commands, Quat, Vec3 } from "./envelope";
import { count, finite, id, isRecord, oneOf, optional, shape, text, vector } from "./envelope";
import type { EntityRef } from "./ids";

// ---------------------------------------------------------------------------------------------------- shards

type ShardKind = "ZONE" | "SYSTEM";
/**
 * A zone (`ZONE:FARADAY_STATION`) or one warp region of a star system (`SYSTEM:SOL:EARTH`, the region its body names:
 * shared/deep-space.ts `regionOf`): one shard, one process. Warp is the only way between regions.
 */
export interface ShardAddress { kind: ShardKind; id: string; region?: string }
export const shardKey = (address: ShardAddress) => `${address.kind}:${address.id}${address.region ? `:${address.region}` : ""}`;
/** How a character comes to a shard. */
export type Arrival =
  | { kind: "LOGIN" } // resume the saved location
  | { kind: "NEW" } // a brand-new character
  | { kind: "BEAM"; padId: string } // beamed down from orbit onto a transporter pad
  // Aboard a ship: your own takes you back where you left it by transporter, the helm or the cabin's pad (a ship not out
  // yet is where it was left; beamed up from `zoneId`, one left outside that zone's station comes out there);
  // another's (a visit) puts you on its interior pad.
  | { kind: "RECALL"; shipId: string; zoneId: string | null }
  // The same live ship crossing a region boundary: preserve who flies and where everyone stands aboard.
  | { kind: "REGION"; shipId: string; helm: boolean; position: Vec3; yaw: number }
  | { kind: "RESPAWN" };
/** A zone has no region; a system shard always names one. */
export function validShardAddress(value: unknown): value is ShardAddress {
  if (!isRecord(value) || !oneOf(value.kind, ["ZONE", "SYSTEM"] as const) || typeof value.id !== "string" || !/^[A-Z0-9_]{1,48}$/.test(value.id)) return false;
  return value.kind === "ZONE" ? shape(value, ["kind", "id"])
    : shape(value, ["kind", "id", "region"]) && typeof value.region === "string" && /^[A-Z0-9_]{1,48}$/.test(value.region);
}
export function validArrival(value: unknown): value is Arrival {
  if (!isRecord(value)) return false;
  switch (value.kind) {
    case "LOGIN": case "NEW": case "RESPAWN": return shape(value, ["kind"]);
    case "BEAM": return shape(value, ["kind", "padId"]) && id(value.padId);
    case "RECALL": return shape(value, ["kind", "shipId", "zoneId"]) && id(value.shipId) && (value.zoneId === null || id(value.zoneId));
    case "REGION": return shape(value, ["kind", "shipId", "helm", "position", "yaw"]) && id(value.shipId) &&
      typeof value.helm === "boolean" && vector(value.position, 3) && finite(value.yaw);
    default: return false;
  }
}
/** The client scene a frame is drawn as: on foot in a zone, on foot aboard a ship, or flying. */
export type Scene = "ZONE" | "INTERIOR" | "HELM";

// ---------------------------------------------------------------------------------------------------- motion

export interface Motion {
  position: Vec3;
  velocity: Vec3;
  orientation: Quat;
  acceleration: Vec3;
  angularVelocity: Vec3;
  locomotion: "GROUNDED" | "AIRBORNE";
  /**
   * Committed on-foot x/z velocity, independent of collision-resolved `velocity`. Ground solvers retain it throughout
   * an arc (including [0, 0] before the one walking-speed start) and clear it on landing. Controlled JSON preserves it;
   * compact observer motion deliberately omits it because observers never simulate movement input.
   */
  airborneVelocity?: [number, number];
}
/**
 * A walking body as its owner reports it: on foot the facing is a yaw alone and acceleration and spin are always zero,
 * so neither crosses the wire (`walkSample`, `walkMotion`).
 */
export interface WalkSample {
  position: Vec3;
  velocity: Vec3;
  yaw: number;
  locomotion: Motion["locomotion"];
  airborneVelocity?: [number, number];
}
export interface MotionUpdate {
  /** The `movement.contextId` this sample belongs to; a stale one is answered STALE_CONTEXT. */
  contextId: string;
  motion: WalkSample;
  /** Positions along the actual route since the preceding sample, in order. Omit when the straight sweep is the route. */
  path?: Vec3[];
}
/** The motion the client itself controls, under a context that a placement or snapshot renews. */
export interface ControlledMotion {
  contextId: string;
  entityId: string;
  frameId: string;
  motion: Motion;
  asOf: number;
}
export interface MotionAck {
  contextId: string;
  asOf: number;
  ack: number;
  corrected: boolean;
  /** Omitted only when the authority accepted the submitted motion unchanged. */
  motion?: Motion;
  reason?: "SPEED" | "COLLISION" | "AIR_STATE" | "STALE_CONTEXT" | "NOT_ALLOWED";
}
export function motionAt(position: Vec3, orientation: Quat = [0, 0, 0, 1]): Motion {
  return {
    position: [...position], velocity: [0, 0, 0], orientation: [...orientation], acceleration: [0, 0, 0],
    angularVelocity: [0, 0, 0], locomotion: "GROUNDED",
  };
}
export const yawQuat = (yaw: number): Quat => [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
/** The heading about +y of an orientation (0 faces +z). */
export const quatYaw = (q: Quat) => 2 * Math.atan2(q[1], q[3]);
/** What a walking body's owner sends of its motion. */
export function walkSample(motion: Motion): WalkSample {
  const sample: WalkSample = { position: motion.position, velocity: motion.velocity, yaw: quatYaw(motion.orientation), locomotion: motion.locomotion };
  if (motion.airborneVelocity) sample.airborneVelocity = motion.airborneVelocity;
  return sample;
}
/** The motion a walk sample stands for. */
export function walkMotion(sample: WalkSample): Motion {
  const motion = motionAt(sample.position, yawQuat(sample.yaw));
  motion.velocity = [...sample.velocity];
  motion.locomotion = sample.locomotion;
  if (sample.airborneVelocity) motion.airborneVelocity = [...sample.airborneVelocity];
  return motion;
}

export function validMotionPath(value: unknown): value is Vec3[] | undefined {
  return value === undefined || (Array.isArray(value) && value.length <= 32 && value.every((point) => vector(point, 3)));
}
/** A walk sample: finite, bounded, a yaw within a turn either way, grounded or airborne. */
function validWalkSample(value: unknown): value is WalkSample {
  return isRecord(value) && shape(value, ["position", "velocity", "yaw", "locomotion"], ["airborneVelocity"]) &&
    vector(value.position, 3) && vector(value.velocity, 3) && finite(value.yaw, 2 * Math.PI + 1e-3) &&
    (value.locomotion === "GROUNDED" || value.locomotion === "AIRBORNE") &&
    (!Object.hasOwn(value, "airborneVelocity") || (value.locomotion === "AIRBORNE" && vector(value.airborneVelocity, 2)));
}

/** One shard's tick period, the cadence of every relay to viewers: 10 Hz everywhere. */
export const TICK_MS = 100;
/**
 * Remote motion on the wire: for each entity that moved, a record `ref, mask, [x, y, z], [yaw], [qx, qy, qz, qw],
 * [vx, vy, vz], asOf − at` in `m`, flat. Group values are integer differences from the viewer's last quantized
 * baseline; a group left out is unchanged. The mask also says whether the entity is airborne. Positions use
 * centimetres (±21,000 km), yaw milliradians, full orientation (only when tilted: ships) ten-thousandths, velocity
 * centimetres a second, and `asOf` whole ms from `at`. Acceleration and angular velocity arrive as zero.
 * An identical pose already emitted in this batch uses `ref, MOTION_SHARED, sourceRef, asOf − at`.
 * This shares bytes, not entity identity or lifetime; later independent records use the copied baseline.
 */
export interface MotionBatch { at: number; m: number[] }
const WIRE_POSITION = 100, WIRE_YAW = 1000, WIRE_VELOCITY = 100, WIRE_QUAT = 10_000;
const MOTION_POSITION = 1, MOTION_YAW = 2, MOTION_VELOCITY = 4, MOTION_AIRBORNE = 8, MOTION_ROTATION = 16;
const MOTION_SHARED = 32;
/** A motion in its wire units: x, y, z, yaw, vx, vy, vz, airborne (0 or 1), then qx, qy, qz, qw when tilted (else 0). */
export function quantizeMotion(motion: Motion, out: Int32Array = new Int32Array(12)): Int32Array {
  const [x, y, z] = motion.position, [vx, vy, vz] = motion.velocity, q = motion.orientation;
  // Enter/place JSON uses six decimals here. Quantize that same canonical input on both peers, including ties.
  const qx = Math.round(q[0] * 1_000_000) / 1_000_000, qy = Math.round(q[1] * 1_000_000) / 1_000_000;
  const qz = Math.round(q[2] * 1_000_000) / 1_000_000, qw = Math.round(q[3] * 1_000_000) / 1_000_000;
  const turn = 2 * Math.atan2(qy, qw);
  out[0] = Math.round(Math.round(x * 1_000_000) / 1_000_000 * WIRE_POSITION);
  out[1] = Math.round(Math.round(y * 1_000_000) / 1_000_000 * WIRE_POSITION);
  out[2] = Math.round(Math.round(z * 1_000_000) / 1_000_000 * WIRE_POSITION);
  out[3] = Math.round(Math.atan2(Math.sin(turn), Math.cos(turn)) * WIRE_YAW);
  out[4] = Math.round(vx * WIRE_VELOCITY);
  out[5] = Math.round(vy * WIRE_VELOCITY);
  out[6] = Math.round(vz * WIRE_VELOCITY);
  out[7] = motion.locomotion === "AIRBORNE" ? 1 : 0;
  const norm = Math.hypot(qx, qy, qz, qw) || 1;
  const tilted = Math.round(qx / norm * WIRE_QUAT) !== 0 || Math.round(qz / norm * WIRE_QUAT) !== 0;
  out[8] = tilted ? Math.round(qx / norm * WIRE_QUAT) : 0;
  out[9] = tilted ? Math.round(qy / norm * WIRE_QUAT) : 0;
  out[10] = tilted ? Math.round(qz / norm * WIRE_QUAT) : 0;
  out[11] = tilted ? Math.round(qw / norm * WIRE_QUAT) : 0;
  return out;
}
/**
 * Appends `next`'s integer deltas if it differs from `last`, then updates the replicated groups in `last`.
 * Unsent yaw stays at its previous baseline while tilted; an upright yaw also clears the quaternion sentinel.
 */
export function packMotion(out: number[], ref: number, last: Int32Array, next: Int32Array, asOf: number, at: number): boolean {
  const position = next[0] !== last[0] || next[1] !== last[1] || next[2] !== last[2];
  const velocity = next[4] !== last[4] || next[5] !== last[5] || next[6] !== last[6];
  const tilted = next[8] !== 0 || next[9] !== 0 || next[10] !== 0 || next[11] !== 0;
  const turned = next[8] !== last[8] || next[9] !== last[9] || next[10] !== last[10] || next[11] !== last[11];
  const rotation = tilted && turned;
  // Upright again after a tilt: the yaw goes out even if it reads the same, so the receiver drops the old tilt.
  const yaw = !tilted && (next[3] !== last[3] || turned);
  if (!position && !yaw && !rotation && !velocity && next[7] === last[7]) return false;
  out.push(ref, (position ? MOTION_POSITION : 0) | (yaw ? MOTION_YAW : 0) | (velocity ? MOTION_VELOCITY : 0) |
    (next[7] ? MOTION_AIRBORNE : 0) | (rotation ? MOTION_ROTATION : 0));
  if (position) {
    for (let i = 0; i < 3; i++) { out.push(next[i]! - last[i]!); last[i] = next[i]!; }
  }
  if (yaw) {
    out.push(next[3]! - last[3]!);
    last[3] = next[3]!;
    last.fill(0, 8, 12);
  }
  if (rotation) {
    for (let i = 8; i < 12; i++) { out.push(next[i]! - last[i]!); last[i] = next[i]!; }
  }
  if (velocity) {
    for (let i = 4; i < 7; i++) { out.push(next[i]! - last[i]!); last[i] = next[i]!; }
  }
  out.push(Math.round(asOf - at));
  last[7] = next[7]!;
  return true;
}
/** Shares the complete quantized baseline of a preceding record in the same batch. */
export function packSharedMotion(out: number[], ref: number, sourceRef: number, asOf: number, at: number): void {
  out.push(ref, MOTION_SHARED, sourceRef, Math.round(asOf - at));
}

/** The receiving end of `entity_motion`: which entity each ref names, and the motion each last held. */
export class MotionDecoder {
  private readonly byRef = new Map<number, { id: string; motion: Motion; baseline: Int32Array; batch: number }>();
  private readonly refs = new Map<string, number>();
  private batch = 0;
  enter(ref: EntityRef, entity: { id: string; motion: Motion }) {
    this.leave(entity.id);
    const previous = this.byRef.get(ref);
    if (previous) this.refs.delete(previous.id);
    this.byRef.set(ref, { id: entity.id, motion: entity.motion, baseline: quantizeMotion(entity.motion), batch: 0 });
    this.refs.set(entity.id, ref);
  }
  /** An `entity_update` put the entity somewhere: later records build on that. */
  place(id: string, motion: Motion) {
    const ref = this.refs.get(id);
    if (ref === undefined) return;
    const held = this.byRef.get(ref)!;
    held.motion = motion;
    quantizeMotion(motion, held.baseline);
  }
  leave(id: string) {
    const ref = this.refs.get(id);
    if (ref === undefined) return;
    this.refs.delete(id);
    this.byRef.delete(ref);
  }
  clear() {
    this.byRef.clear();
    this.refs.clear();
  }
  /** Each record as a fresh Motion sample, in the batch's order. */
  decode({ at, m }: MotionBatch): { id: string; motion: Motion; asOf: number }[] {
    const samples: { id: string; motion: Motion; asOf: number }[] = [];
    const batch = ++this.batch;
    for (let i = 0; i < m.length;) {
      const held = this.byRef.get(m[i++]!), mask = m[i++]!;
      if (mask === MOTION_SHARED) {
        const source = this.byRef.get(m[i++]!), asOf = at + m[i++]!;
        if (!held || !source || source.batch !== batch) continue;
        held.baseline.set(source.baseline);
        held.motion = source.motion;
        held.batch = batch;
        samples.push({ id: held.id, motion: held.motion, asOf });
        continue;
      }
      // Unknown refs still consume all groups, without borrowing or changing a known entity's baseline.
      if (!held) {
        i += (mask & MOTION_POSITION ? 3 : 0) + (mask & MOTION_YAW ? 1 : 0) +
          (mask & MOTION_ROTATION ? 4 : 0) + (mask & MOTION_VELOCITY ? 3 : 0) + 1;
        continue;
      }
      const before = held.motion, baseline = held.baseline;
      let position = before.position, orientation = before.orientation, velocity = before.velocity;
      if (mask & MOTION_POSITION) {
        for (let j = 0; j < 3; j++) baseline[j] = baseline[j]! + m[i++]!;
        position = [baseline[0]! / WIRE_POSITION, baseline[1]! / WIRE_POSITION, baseline[2]! / WIRE_POSITION];
      }
      if (mask & MOTION_YAW) {
        baseline[3] = baseline[3]! + m[i++]!;
        baseline.fill(0, 8, 12);
        orientation = yawQuat(baseline[3]! / WIRE_YAW);
      }
      if (mask & MOTION_ROTATION) {
        for (let j = 8; j < 12; j++) baseline[j] = baseline[j]! + m[i++]!;
        const q: Quat = [baseline[8]! / WIRE_QUAT, baseline[9]! / WIRE_QUAT, baseline[10]! / WIRE_QUAT, baseline[11]! / WIRE_QUAT];
        const norm = Math.hypot(...q) || 1;
        orientation = [q[0] / norm, q[1] / norm, q[2] / norm, q[3] / norm];
      }
      if (mask & MOTION_VELOCITY) {
        for (let j = 4; j < 7; j++) baseline[j] = baseline[j]! + m[i++]!;
        velocity = [baseline[4]! / WIRE_VELOCITY, baseline[5]! / WIRE_VELOCITY, baseline[6]! / WIRE_VELOCITY];
      }
      baseline[7] = mask & MOTION_AIRBORNE ? 1 : 0;
      const asOf = at + m[i++]!;
      held.motion = {
        position: position!, velocity: velocity!, orientation: orientation!,
        acceleration: [0, 0, 0], angularVelocity: [0, 0, 0],
        locomotion: mask & MOTION_AIRBORNE ? "AIRBORNE" : "GROUNDED",
      };
      held.batch = batch;
      samples.push({ id: held.id, motion: held.motion, asOf });
    }
    return samples;
  }
}

// ---------------------------------------------------------------------------------------------------- entities

/**
 * Anything replicated to viewers in a frame: players, and whatever a shard spawns (zone: NPC, ENEMY, CORPSE; space:
 * SHIP). Positions are frame-local; everything a viewer receives is in its own frame. Modules add public fields by
 * augmentation; every field but `id`, `motion` and `asOf` is diffed per viewer into `entity_update`.
 */
export interface Entity {
  id: string;
  kind: string;
  name: string;
  motion: Motion;
  /** Server ms the motion was sampled. */
  asOf: number;
  /** Players: character level. */
  level?: number;
  /** Enemies, ground and space: a Prime's, an elite's or a boss's rank (omitted for a Normal, content/types.ts EnemyRank). */
  rank?: "PRIME" | "ELITE" | "BOSS";
  /** Players: away from the keyboard (set and cleared by the gateway's feed, `ShardBase.feed`). */
  afk?: boolean;
  /** Players: the emote under way (shared/emotes.ts), null when none; the shard clears it on a move, an act or a fight. */
  emote?: Emote | null;
}
/** A zone NPC's entity id: one per placed NPC (content id `npcId`), so the client finds a contact's actor by it. */
export const npcEntityId = (npcId: string) => `npc-${npcId}`;
/** An entity's changed public fields. A `motion` here (always with its `asOf`) is a placement, not a move. */
type EntityUpdate = { id: string } & Partial<Omit<Entity, "id">>;
export type EntityLeaveReason = "DISCONNECTED" | "TRANSFERRED" | "EXPIRED" | "FRAME_CHANGE" | "OUT_OF_RANGE" | "DEFEATED";

// ---------------------------------------------------------------------------------------------------- session

/** Each module's part of `session_ready` (zone.ts adds `zone`, space.ts adds `space`). */
export interface SessionExtensions {}
interface SessionCore {
  build: string;
  serverTime: number;
  shard: ShardAddress;
  scene: Scene;
  frameId: string;
  player: Entity;
  movement: ControlledMotion;
  /** The server runs with `--dev`: the `dev` op answers. */
  dev: boolean;
}
/**
 * Everything a client holds of its own character in a shard: sent on join, on `state_request`, and after a reconnect.
 * The gateway follows every one with a `party_sync` and a `friends_sync`.
 */
export type SessionReady = SessionCore & SessionExtensions;

// ---------------------------------------------------------------------------------------------------- chat, party, friends

export type ChatChannel = "LOCAL" | "PARTY" | "GLOBAL";
/**
 * The two presence ranges, one per setting. On foot (a zone or a cabin): nameplates, LOCAL chat, emote lines, speech
 * bubbles and the always-sent interest radius, past the longest weapon reach. At the helm: every marker for enemies and
 * player ships (and so what can be hovered, clicked or Tab-targeted), beaming between ships and LOCAL chat. Beyond its range
 * a listener simply receives nothing.
 */
export const LOCAL_RANGE = { ground: 50, space: 1500 } as const;
export const localRange = (scene: Scene): number => scene === "HELM" ? LOCAL_RANGE.space : LOCAL_RANGE.ground;
/** An `emote` line ("Rook waves.") is the whole sentence, drawn as an emote line rather than speech, with no bubble. */
export type Chat = { message: string; fromId: string; fromName: string; emote?: true } & (
  { channel: ChatChannel } | { channel: "WHISPER"; toId: string; toName: string }
);
/** Relayed player chat has controls removed, whitespace trimmed and blocked language masked. */
export const cleanChat = (message: string) => maskProfanity(message.replace(/[\x00-\x1f\x7f]/g, "").trim());
/** The longest away message (`afk`), kept short enough to read as a whisper reply. */
export const AFK_MESSAGE_MAX = 80;
/** Quiet this long and a captain is away (any movement or action ends it). */
export const AWAY_AFTER_MS = 5 * 60_000;
/** Away this long and the captain is logged out (never in combat: the shard refuses, and it is asked again). */
export const IDLE_LOGOUT_AFTER_MS = 30 * 60_000;
/** How long a log-out countdown takes, everywhere: one rule, the same stay as a dropped connection's out of combat. */
export const LOGOUT_MS = 10_000;
/** How long a character whose client dropped out of combat stays in the world. */
export const LINGER_MS = 10_000;
/** The most a character whose client dropped stays while a fight lasts. */
export const COMBAT_LINGER_MS = 60_000;
/** Transient ground-map markers: no replay on join, reconnect or party changes. */
export const MAP_PING_DURATION_MS = 5000;
export const MAP_PING_COOLDOWN_MS = 750;
export interface MapPing {
  id: string;
  fromId: string;
  fromName: string;
  zoneId: string;
  position: Vec3;
  /** Lifetime from receipt when a client has not synchronized its server clock. */
  durationMs: number;
  /** Server clock milliseconds; synchronized clients drop the marker at this deadline. */
  expiresAt: number;
}
export interface PartyInvitation { inviteId: string; fromId: string; fromName: string; expiresAt: number }
/** Accepted consent is server state, independent of a guest's saved cabin location or connection. */
export interface ShipVisit { ownerId: string; shipId: string }
/** Gateway → shard consent for one character; never taken from a client's payload. */
export interface ShipVisitState { visit: ShipVisit | null }
/** `quests`: the quests an online member has underway (the quest log's party count); none while offline. */
export interface PartyMember { id: string; name: string; level: number; online: boolean; shard: ShardAddress | null; afk?: true; quests: string[] }
export interface PartyState {
  partyId: string | null;
  leaderId: string | null;
  members: PartyMember[];
  invitations: PartyInvitation[];
}
export const PARTY_CAP = 5;
/** A player on a character's friends list, as the Friends panel shows them. */
export interface Friend { id: string; name: string; level: number; online: boolean; shard: ShardAddress | null; afk?: true }
/** A captain asking to be friends: a card until `expiresAt` (server clock, ms), never stored. */
export interface FriendRequest { id: string; name: string; expiresAt: number }
export interface FriendsState { friends: Friend[]; incoming: FriendRequest[] }
export const FRIENDS_CAP = 50;
export interface MutedCaptain { id: string; name: string }

// ---------------------------------------------------------------------------------------------------- ops

export type DisconnectReason = "SESSION_EXPIRED" | "REPLACED" | "SHUTDOWN" | "PROTOCOL_ERROR" | "SHARD_UNAVAILABLE";
export interface ServerEvents {
  session_ready: SessionReady;
  /** The character is moving to another shard; that shard's `session_ready` follows. Drop the old shard's world. */
  shard_changed: { from: ShardAddress | null; to: ShardAddress; arrival: Arrival };
  /** The server put the player somewhere in this shard (another frame, a respawn, a teleport): a new movement context. */
  player_placed: { scene: Scene; frameId: string; entity: Entity; movement: ControlledMotion; reason: string };
  /** A discontinuous in-scene ability movement, without rebuilding the scene. */
  phase_shift: { sourceId: string; movement: ControlledMotion; reason: "TELEPORT" | "CONTROL" };
  /** An entity comes into this viewer's interest, whole, with the `ref` its motion and combat rows name it by. */
  entity_enter: { ref: EntityRef; entity: Entity };
  /** The entity a combat row's `ref` names, before the first row naming it to a viewer that never had it enter (packed.ts). */
  entity_ref: { ref: EntityRef; id: string };
  entity_update: EntityUpdate;
  entity_leave: { id: string; reason: EntityLeaveReason };
  entity_motion: MotionBatch;
  motion_ack: MotionAck;
  command_result: CommandResult;
  chat_broadcast: Chat;
  /** Same-zone party only, including the sender (also when solo). */
  map_ping: MapPing;
  party_sync: PartyState;
  party_invite_received: PartyInvitation;
  /** Someone said no to this player's invitation. */
  party_declined: { name: string };
  /** A party member's vitals as their shard reports them (zone: shields, defeated). */
  party_vitals: { id: string; vitals: Record<string, number | boolean> };
  /** A party member looted a Rare or better item (`id` them, never sent to them). */
  party_loot: { id: string; name: string; itemId: string; count: number };
  /** Accepted friends (sorted by name) and the requests waiting on this captain's answer; requests contain no presence. */
  friends_sync: FriendsState;
  /** Private, persisted account preferences; never announced to the muted captain. */
  mutes_sync: { muted: MutedCaptain[] };
  pong: { clientTime: number; serverTime: number; probeId: string };
  /** The captain's own away state changed (manually, by `afk`, or by going quiet or acting); `message` is what whispers are answered with. */
  afk_state: { afk: boolean; message: string };
  /** The log-out countdown the player began (`logout_start`) ends at `endsAt` (server ms); null once it was cancelled by moving, acting, combat or the player. */
  logout: { endsAt: number | null };
  /** The countdown ran out: the character may leave the world now, and the client ends its session. */
  logout_ready: Record<string, never>;
  disconnect: { reason: DisconnectReason; detail?: "RATE_LIMIT" | "PARSE" | "ENVELOPE" };
  /** The navigation panel's list (V), sent for a `navigation` request and after a refusal. */
  navigation: { destinations: Destination[]; blocked: NavigationBlock | null };
  dev_result: { id: number; ok: boolean; result?: unknown; error?: string };
}
/**
 * A place the transporter lists, in its numbered order: from a pad, your own ship (SHIP) first, then every group
 * member's and friend's ship docked at this zone; docked, each pad of the zone below you hold (PAD), the one chosen
 * last first, then, from your own ship, the ships of friends and group members within local range. Ships carry their
 * hull for the banner painting and an owner label; no subtitle.
 */
export type Destination =
  | { kind: "SHIP"; id: string; name: string; hull: string }
  | { kind: "PAD"; id: string; zoneId: string; name: string };
/** Why nothing listed can be taken from here: off a pad on the ground, undocked in space, or in a fight. */
export type NavigationBlock = "NOT_ON_PAD" | "NOT_DOCKED" | "IN_COMBAT";
export interface ClientCommands {
  ping: { clientTime: number };
  clock_ack: { probeId: string; queuedMs: number };
  state_request: Record<string, never>;
  motion_update: MotionUpdate;
  chat_send: { channel: ChatChannel; message: string } | { channel: "WHISPER"; message: string; name?: string };
  /** Begins the log-out countdown (refused `IN_COMBAT` in a fight). */
  logout_start: Record<string, never>;
  logout_cancel: Record<string, never>;
  /**
   * Starts emote `kind` on foot, aimed at the selected `targetId` (null: none); refused at the helm, in a fight, or while
   * moving. A `sit` with `seat` sits on that placed piece of the cabin (shared/seating.ts), in reach and on a free cushion.
   */
  emote: { kind: EmoteKind; targetId: string | null; seat?: string };
  map_ping: { zoneId: string; position: Vec3 };
  party_invite: { targetId: string } | { name: string };
  party_accept: { inviteId: string };
  party_decline: { inviteId: string };
  ship_send_home: { targetId: string };
  party_promote: { targetId: string };
  party_leave: Record<string, never>;
  party_kick: { targetId: string };
  party_disband: Record<string, never>;
  friend_request: { name: string };
  friend_accept: { targetId: string };
  friend_decline: { targetId: string };
  friend_remove: { targetId: string };
  mute_add: { name: string } | { targetId: string };
  mute_remove: { name: string } | { targetId: string };
  /** Toggles away from keyboard, with an optional message for whispers; any movement or action ends it too. */
  afk: { message?: string };
  /** Input in the UI alone (windows, dialogue, the editor, the camera): the captain is at the keyboard. Counts as activity. */
  present: Record<string, never>;
  /** `--dev` only: `dev.*` at the gateway, `zone.*` / `system.*` at the caller's shard. */
  dev: { id: number; op: string; args: Record<string, unknown> };
}

const validChat = (d: Record<string, unknown>) =>
  (d.channel === "WHISPER"
    ? shape(d, ["channel", "message"], ["name"]) &&
      optional(d, "name", (name) => captainName(name) !== null)
    : shape(d, ["channel", "message"]) && oneOf(d.channel, ["LOCAL", "PARTY", "GLOBAL"] as const)) &&
  typeof d.message === "string" && d.message.length <= 280 && cleanChat(d.message).length > 0;
/** Ops the gateway answers itself. */
export const GATEWAY_COMMANDS: Commands = {
  ping: (d) => shape(d, ["clientTime"]) && finite(d.clientTime),
  clock_ack: (d) => shape(d, ["probeId", "queuedMs"]) && text(d.probeId, 64) && finite(d.queuedMs) && d.queuedMs >= 0,
  chat_send: validChat,
  map_ping: (d) => shape(d, ["zoneId", "position"]) && id(d.zoneId) && vector(d.position, 3),
  party_invite: (d) => (shape(d, ["targetId"]) && id(d.targetId)) ||
    (shape(d, ["name"]) && captainName(d.name) !== null),
  party_accept: (d) => shape(d, ["inviteId"]) && id(d.inviteId),
  party_decline: (d) => shape(d, ["inviteId"]) && id(d.inviteId),
  ship_send_home: (d) => shape(d, ["targetId"]) && id(d.targetId),
  party_promote: (d) => shape(d, ["targetId"]) && id(d.targetId),
  party_leave: (d) => shape(d, []),
  party_kick: (d) => shape(d, ["targetId"]) && id(d.targetId),
  party_disband: (d) => shape(d, []),
  friend_request: (d) => shape(d, ["name"]) && captainName(d.name) !== null,
  friend_accept: (d) => shape(d, ["targetId"]) && id(d.targetId),
  friend_decline: (d) => shape(d, ["targetId"]) && id(d.targetId),
  friend_remove: (d) => shape(d, ["targetId"]) && id(d.targetId),
  afk: (d) => shape(d, [], ["message"]) && optional(d, "message", (message) => typeof message === "string" && message.length <= AFK_MESSAGE_MAX),
  present: (d) => shape(d, []),
  mute_add: (d) => (shape(d, ["name"]) && captainName(d.name) !== null) || (shape(d, ["targetId"]) && id(d.targetId)),
  mute_remove: (d) => (shape(d, ["name"]) && captainName(d.name) !== null) || (shape(d, ["targetId"]) && id(d.targetId)),
  dev: (d) => shape(d, ["id", "op", "args"]) && count(d.id, Number.MAX_SAFE_INTEGER) &&
    typeof d.op === "string" && /^(dev|zone|system)\.[A-Za-z0-9_]{1,48}(\.[A-Za-z0-9_]{1,48})?$/.test(d.op) && isRecord(d.args),
};
/** Ops every shard answers (ShardBase). LOCAL chat is relayed to the shard by the gateway. */
export const SHARD_COMMANDS: Commands = {
  state_request: (d) => shape(d, []),
  motion_update: (d) => shape(d, ["contextId", "motion"], ["path"]) && text(d.contextId, 64) && validWalkSample(d.motion) &&
    optional(d, "path", validMotionPath),
  chat_send: (d) => validChat(d) && d.channel === "LOCAL",
  logout_start: (d) => shape(d, []),
  logout_cancel: (d) => shape(d, []),
  emote: (d) => shape(d, ["kind", "targetId"], ["seat"]) && oneOf(d.kind, EMOTE_KINDS) && (d.targetId === null || id(d.targetId))
    && (d.seat === undefined || d.kind === "sit" && id(d.seat)),
};
