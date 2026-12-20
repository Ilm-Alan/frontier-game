// ShardBase: what zone and system shards share: the player map, frames, interest and
// replication, client movement validated against each frame's collision, local chat, the dev-op table, and the save
// cadence. A subclass places arriving characters (`arrive`), answers its own ops (`onCommand`), and simulates (`onTick`).
import type { EmoteKind } from "../../shared/emotes";
import type { SeatSpot } from "../../shared/seating";
import type { CommandResult, Commands, Vec3 } from "../../shared/protocol/envelope";
import { commandReason, encodeMessage } from "../../shared/protocol/envelope";
import type { Arrival, ControlledMotion, Entity, EntityLeaveReason, Motion, MotionUpdate, ServerEvents } from "../../shared/protocol/entities";
import {
  cleanChat, COMBAT_LINGER_MS, LINGER_MS, localRange, LOGOUT_MS, motionAt, quatYaw, SHARD_COMMANDS, shardKey, walkMotion, yawQuat,
} from "../../shared/protocol/entities";
import type { EntityRef } from "../../shared/protocol/ids";
import { isPacked, packRow } from "../../shared/protocol/packed";
import { RUN_SPEED } from "../../shared/ground";
import { MOVING_SEND_MS } from "../../shared/rewind";
import type { CommandMeta, DevOpInfo, LeaveReason, Shard, ShardEnv } from "./api";
import { INTEREST, Interest, View, type Frame, type FrameSpec, type Viewer } from "./interest";
import { newGuard, SENT_AGE_MS, speedLimit, validateMove, type FrameCollision, type MovementGuard } from "./movement";
import { loadCharacter, saveEach, saveLocation, type CharacterRecord } from "./store";
import { devOps } from "./dev";
import { Emotes } from "./emotes";
import { BUILD } from "../build";

export type { Frame, FrameSpec };
/** A character this shard holds. Subclasses extend it with their own state (`createPlayer`). */
export interface Player extends Viewer {
  readonly id: string;
  entity: Entity;
  frame: Frame;
  view: View;
  record: CharacterRecord;
  /** The movement context: a placement or snapshot renews it, and a sample under an older one is stale. */
  contextId: string;
  guard: MovementGuard;
  lastMotionAt: number;
  /** When the client sent its latest accepted motion, on the server's clock (its own timeline); 0 before any. */
  motionSentAt: number;
  motionWindowAt: number;
  motionCount: number;
  /** Since when the player's body has been caught in its frame's solids (`free`), or null. */
  stuckSince: number | null;
  /**
   * Set while the client is gone and the character stays in the world (`detach`): when it went, whether it was in a
   * fight then, and whether it was on a committed Warp (it leaves on arrival). Present but uncontrolled: what was
   * running goes on, nothing new starts.
   */
  detached: { at: number; engaged: boolean; riding: boolean } | null;
  /** The log-out countdown: when it ends, and whether it has run out (the client is told to end its session). */
  logout: { endsAt: number; ready: boolean } | null;
}
/** Where a character stands in this shard. */
export interface Placement { frameId: string; position: Vec3; yaw: number }
/**
 * A `zone.<name>` / `system.<name>` dev op (`--dev` only); throw an Error to answer ok:false with its message. `inert`:
 * it only moves the captain or reads state, so analytics keep measuring them after it (analytics/events.ts `dev`).
 */
export interface DevOp<P> { args: string; inert?: boolean; run(player: P, args: Record<string, unknown>): unknown }
/** Options for `broadcast`. */
export interface BroadcastOptions {
  /** Only viewers within DETAIL_RANGE of one of these points (per-pulse detail nobody further off can see). */
  near?: readonly Vec3[];
  /** Public fields carried by this event; only its actual recipients advance their field baseline. */
  sync?: { id: string; fields: Record<string, unknown> };
}
/** How far per-pulse detail travels (`broadcast`'s `near`). */
export const DETAIL_RANGE = 60;
/**
 * Location saves for everyone held, besides every leave and shutdown. Progress saves as it changes
 * (`Characters.flush`), so a crashed shard costs at most this much position and ship drift.
 */
const SAVE_EVERY_MS = 60_000;
/** Ops a captain can send without acting: looking things up never cancels a log-out. */
const PASSIVE_OPS: Readonly<Record<string, true>> = { state_request: true, chat_send: true, logout_start: true, logout_cancel: true,
  navigation: true, completion_open: true, arcade_open: true, music_heard: true, talk_end: true };
/** A player whose samples stop this long has stopped: their extrapolation ends, and a jump or fall plays out without them. */
const MOTION_STALE_MS = 250;
/** The step (s) a silent body's jump or fall is played out in, as a client's frame steps it; at most `max` s at once. */
const SETTLE_STEP = { seconds: 1 / 60, max: 10 } as const;
/** How long a body stays caught in its frame's solids before the shard frees it (`free`): a moment, not a rescue. */
export const STUCK_MS = 500;

export abstract class ShardBase<P extends Player = Player> implements Shard {
  readonly players = new Map<string, P>();
  readonly frames = new Map<string, Frame>();
  protected readonly interest: Interest;
  /** This shard's dev ops, by name without the `zone.` / `system.` prefix. */
  protected devTable: Record<string, DevOp<P>> | undefined;
  private readonly entityFrames = new Map<string, Frame>();
  /** The ref of each entity in a frame here, given as it first goes on the wire. Refs never repeat in a shard's life (ids.ts). */
  private readonly refs = new Map<string, EntityRef>();
  private lastRef = 0;
  /** The last combat row packed, so a broadcast packs its one event once: its row, and the refs it names. */
  private lastRow: { op: string; d: unknown; row: unknown[]; named: [EntityRef, string][] } | null = null;
  /** Each captain's running emote (shared/emotes.ts). */
  protected readonly emotes = new Emotes<P>({
    now: () => this.env.now(), players: () => this.players.values(), publish: entity => this.publish(entity),
    send: (characterId, op, d) => this.send(characterId, op, d), refusal: player => this.emoteRefusal(player),
  });
  /** Characters the gateway called away before their join reached this shard. */
  private readonly pendingAway = new Set<string>();
  private nextSaveAt = 0;
  private readonly key: string;

  constructor(readonly env: ShardEnv, private readonly commands: Commands) {
    this.key = shardKey(env.address);
    if (env.dev) this.devTable = devOps({
      frames: this.frames, players: this.players,
      place: (player, placement) => this.place(player, placement, "TELEPORT"),
    });
    this.interest = new Interest({
      viewers: () => this.players.values(),
      send: (viewer, op, d) => this.send(viewer.entity.id, op, d),
      seenBy: (entity, viewerId) => this.seenBy(entity, viewerId),
      sees: (entity, viewerId) => this.sees(entity, viewerId),
      ref: (id) => this.ref(id),
    });
  }

  // ------------------------------------------------------------------------------------------------ subclass hooks

  /** Where an arriving character stands: `record.location` (frame and position null when unplaced) on LOGIN. */
  protected abstract arrive(record: CharacterRecord, arrival: Arrival): Placement;
  /** Extends the base player with the subclass's own state. */
  protected createPlayer(base: Player): P {
    return base as P;
  }
  /** After placing, before anyone sees the player: load module state, decorate `player.entity`. */
  protected onJoin(_player: P, _arrival: Arrival): void {}
  /** Before the player is persisted and removed. */
  protected onLeave(_player: P, _reason: LeaveReason): void {}
  /**
 * A validated op of the subclass's table. Return nothing for APPLIED, fields to add to the APPLIED result, or false
 * when the handler answers itself (a queued action). Throw `Error(REASON)` to reject.
 */
  protected onCommand(_player: P, _op: string, _d: Record<string, unknown>, _seq: number, _meta: CommandMeta):
    Partial<CommandResult> | false | void {
    throw new Error("INVALID_INPUT");
  }
  protected onTick(_now: number, _dt: number): void {}
  protected onFeed(_topic: string, _d: unknown): void {}
  /** The subclass's part of `session_ready` (`{ zone: … }`, `{ space: … }`). */
  protected sessionExtras(_player: P): Record<string, unknown> {
    return {};
  }
  /** Metres a second the player may walk now. */
  protected moveSpeed(_player: P, _now: number): number {
    return RUN_SPEED;
  }
  /** Whether the player may move at all (not when defeated). */
  protected canMove(_player: P): boolean {
    return true;
  }
  /** After an accepted motion sample. */
  protected onMoved(_player: P, _previous: Motion, _path: Vec3[] | undefined): void {}
  /** The entity as this viewer is shown it. */
  protected seenBy(entity: Entity, _viewerId: string): Entity {
    return entity;
  }
  /** Whether the viewer may know of the entity at all (loot not theirs yet is never sent). */
  protected sees(_entity: Entity, _viewerId: string): boolean {
    return true;
  }
  /** Whether the player is in a fight: logging out is refused, and a dropped connection stays until it ends. */
  protected engaged(_player: P): boolean {
    return false;
  }
  /** Why the player may not emote (or keep emoting) now, as a refusal reason, or null: not in a fight by default. */
  protected emoteRefusal(player: P): string | null {
    return this.engaged(player) ? "IN_COMBAT" : null;
  }
  /** The cushion of placed seat `id` the player may sit on (throws a refusal reason): only a cabin has seats to place. */
  protected seatFor(_player: P, _id: string): SeatSpot {
    throw new Error("INVALID_TARGET");
  }
  /** A log-out begins: windows and offers that need the captain close. */
  protected onLogoutStart(_player: P): void {}
  /** Whether this op, with this payload, is the captain acting (and so cancels a log-out under way). */
  protected cancelsLogout(op: string, _d: Record<string, unknown>): boolean {
    return !PASSIVE_OPS[op];
  }
  /** The client is gone and the character stays: what needs the captain ends. */
  protected onDetach(_player: P, _now: number): void {}
  /** The client is back: the character it left is its own again. */
  protected onReattach(_player: P): void {}
  /** Whether the character is on a committed Warp: one whose client is gone stays until it arrives, then leaves. */
  protected lingerHeld(_player: P, _now: number): boolean {
    return false;
  }
  /** After the player left the shard, whatever the reason. */
  protected afterLeave(_player: P, _reason: LeaveReason): void {}
  /** The player's entity as it arrives (subclasses add public fields in `onJoin`). */
  protected playerEntity(record: CharacterRecord, placement: Placement): Entity {
    return {
      id: record.id, kind: "PLAYER", name: record.name, motion: motionAt(placement.position, yawQuat(placement.yaw)),
      asOf: this.env.now(), level: record.level,
    };
  }
  /** Saves what the shard holds of the player; subclasses save their own state too and call this. */
  protected persist(player: P): void {
    saveLocation(this.env.db, player.id, this.key, player.frame.id, player.entity.motion.position,
      quatYaw(player.entity.motion.orientation));
  }

  // ------------------------------------------------------------------------------------------------ frames, entities

  protected addFrame(spec: FrameSpec): Frame {
    if (this.frames.has(spec.id)) throw new Error(`frame ${spec.id} exists`);
    const frame: Frame = {
      id: spec.id, scene: spec.scene, collision: spec.collision, sight: spec.sight, range: spec.range ?? INTEREST.range,
      entities: new Map(),
    };
    this.frames.set(frame.id, frame);
    return frame;
  }
  /** Drops an empty frame (a cabin nobody is aboard). */
  protected removeFrame(id: string) {
    const frame = this.frames.get(id);
    if (!frame) return;
    if ([...frame.entities.keys()].some((entityId) => this.players.has(entityId))) throw new Error(`frame ${id} holds players`);
    for (const entityId of [...frame.entities.keys()]) this.despawn(entityId, "EXPIRED");
    this.frames.delete(id);
  }
  /** Puts a non-player entity into a frame and into the interest of whoever it is relevant to. */
  protected spawn(entity: Entity, frameId: string) {
    const frame = this.frames.get(frameId);
    if (!frame) throw new Error(`no frame ${frameId}`);
    const previous = this.entityFrames.get(entity.id);
    if (previous && previous !== frame) {
      previous.entities.delete(entity.id);
      this.interest.remove(entity.id, "FRAME_CHANGE");
    }
    frame.entities.set(entity.id, entity);
    this.entityFrames.set(entity.id, frame);
    this.interest.publish(entity, frame, this.env.now(), true);
  }
  protected despawn(id: string, reason: EntityLeaveReason) {
    const frame = this.entityFrames.get(id);
    if (!frame) return;
    frame.entities.delete(id);
    this.entityFrames.delete(id);
    this.interest.remove(id, reason);
    this.refs.delete(id);
  }
  /**
 * The entity's public fields changed: viewers get what they have not seen of what each is shown. Its motion travels
 * in the 10 Hz pass; `placed` (a teleport, a respawn) sends a changed motion now, as a placement.
 */
  protected publish(entity: Entity, placed = false) {
    const frame = this.entityFrames.get(entity.id);
    if (frame) this.interest.publish(entity, frame, this.env.now(), placed);
  }
  protected frameOf(entityId: string): Frame | undefined {
    return this.entityFrames.get(entityId);
  }
  /**
   * The ref entity `id` goes by on the wire: its own while it is in a frame here, else a new one for this one mention
   * (a row naming an entity that has gone, such as a shot landing after its shooter's wreck expired).
   */
  protected ref(id: string): EntityRef {
    let ref = this.refs.get(id);
    if (ref === undefined) {
      ref = ++this.lastRef as EntityRef;
      if (this.entityFrames.has(id)) this.refs.set(id, ref);
    }
    return ref;
  }

  // ------------------------------------------------------------------------------------------------ sending

  send<K extends keyof ServerEvents>(characterId: string, op: K, d: ServerEvents[K]) {
    const player = this.players.get(characterId);
    // A character whose client is gone hears nothing.
    if (player?.detached) return;
    if (!isPacked(op)) return this.env.send(characterId, op, d);
    // A combat row names entities by ref: the viewer is told each it does not know before the row that names it.
    if (!player) return;
    if (this.lastRow?.op !== op || this.lastRow.d !== d) {
      const named: [EntityRef, string][] = [];
      const row = packRow(op, d, id => {
        const ref = this.ref(id);
        named.push([ref, id]);
        return ref;
      });
      this.lastRow = { op, d, row, named };
    }
    for (const [ref, id] of this.lastRow.named) {
      if (player.view.named.has(ref)) continue;
      player.view.named.add(ref);
      this.env.send(characterId, "entity_ref", { ref, id } satisfies ServerEvents["entity_ref"]);
    }
    this.env.send(characterId, op, this.lastRow.row);
  }
  /** To the players in a frame, filtered by `options`. */
  broadcast<K extends keyof ServerEvents>(frameId: string, op: K, d: ServerEvents[K], options: BroadcastOptions = {}) {
    const frame = this.frames.get(frameId);
    if (!frame) return;
    const encoded = options.sync && Object.entries(options.sync.fields).map(([field, value]) => [field, encodeMessage(value)] as const);
    for (const player of this.players.values()) {
      if (player.frame !== frame) continue;
      const at = player.entity.motion.position;
      if (options.near && !options.near.some((p) => Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]) <= DETAIL_RANGE)) continue;
      this.send(player.id, op, d);
      if (encoded && options.sync)
        for (const [field, value] of encoded) this.interest.received(player, options.sync.id, field, value);
    }
  }
  result(characterId: string, seq: number, extra: Partial<CommandResult> = {}) {
    this.send(characterId, "command_result", { ...extra, ack: seq, status: extra.status ?? "APPLIED" });
  }
  reject(characterId: string, seq: number, reason: string) {
    this.send(characterId, "command_result", { ack: seq, status: "REJECTED", reason });
  }
  protected controlled(player: P): ControlledMotion {
    return { contextId: player.contextId, entityId: player.id, frameId: player.frame.id, motion: player.entity.motion, asOf: player.entity.asOf };
  }
  /** Sends the player everything it holds of itself here, and starts its view afresh. */
  protected snapshot(player: P) {
    player.contextId = crypto.randomUUID();
    player.guard = { ...newGuard(this.env.now()), takeoffAt: player.guard.takeoffAt,
      takeoffY: player.guard.takeoffY, launchSpeed: player.guard.launchSpeed };
    this.interest.reset(player);
    this.send(player.id, "session_ready", {
      build: BUILD, serverTime: this.env.now(), shard: this.env.address, scene: player.frame.scene,
      frameId: player.frame.id, player: player.entity, movement: this.controlled(player), dev: this.env.dev,
      ...this.sessionExtras(player),
    });
    this.interest.admit(player, this.env.now());
    if (player.logout && !player.logout.ready) this.send(player.id, "logout", { endsAt: player.logout.endsAt });
  }
  /** Moves the player within this shard (another frame, a respawn, a teleport): a new context and a fresh view. */
  protected place(player: P, placement: Placement, reason: string) {
    const frame = this.frames.get(placement.frameId);
    if (!frame) throw new Error(`no frame ${placement.frameId}`);
    const now = this.env.now();
    this.emotes.cancel(player);
    if (frame !== player.frame) {
      player.frame.entities.delete(player.id);
      this.interest.remove(player.id, "FRAME_CHANGE");
      player.frame = frame;
      frame.entities.set(player.id, player.entity);
      this.entityFrames.set(player.id, frame);
    }
    player.entity.motion = motionAt(placement.position, yawQuat(placement.yaw));
    player.entity.asOf = now;
    player.contextId = crypto.randomUUID();
    player.guard = newGuard(now);
    player.lastMotionAt = now;
    this.interest.reset(player);
    this.send(player.id, "player_placed", {
      scene: frame.scene, frameId: frame.id, entity: player.entity, movement: this.controlled(player), reason,
    });
    this.interest.admit(player, now);
    this.interest.publish(player.entity, frame, now, true);
    this.persist(player);
  }
  /**
 * The safety net: a body caught in its frame's solids STUCK_MS on end (a spot saved before the solids changed, a
 * shut door, a bug to come) is put on the nearest spot where it stands free, so nobody stays stuck.
 */
  private free(player: P, ground: FrameCollision, now: number) {
    const at = player.entity.motion.position;
    if (!ground.stuck(at)) {
      player.stuckSince = null;
      return;
    }
    player.stuckSince ??= now;
    if (now - player.stuckSince < STUCK_MS) return;
    player.stuckSince = null;
    const spot = ground.freeSpot(at);
    if (spot) this.place(player, { frameId: player.frame.id, position: spot, yaw: quatYaw(player.entity.motion.orientation) }, "UNSTUCK");
  }

  // ------------------------------------------------------------------------------------------------ Shard

  join(characterId: string, arrival: Arrival) {
    const held = this.players.get(characterId);
    if (held?.detached) return this.reattach(held);
    if (held) throw new Error(`${characterId} is already in ${this.key}`);
    const record = loadCharacter(this.env.db, characterId);
    if (!record) throw new Error(`no character ${characterId}`);
    const placement = this.arrive(record, arrival);
    const frame = this.frames.get(placement.frameId);
    if (!frame) throw new Error(`no frame ${placement.frameId}`);
    const now = this.env.now();
    const player = this.createPlayer({
      id: characterId, entity: this.playerEntity(record, placement), frame, view: new View(), record,
      contextId: crypto.randomUUID(), guard: newGuard(now), lastMotionAt: now, motionSentAt: 0, motionWindowAt: now, motionCount: 0, stuckSince: null,
      detached: null, logout: null,
    });
    if (this.pendingAway.delete(characterId)) player.entity.afk = true;
    this.onJoin(player, arrival);
    this.players.set(characterId, player);
    frame.entities.set(characterId, player.entity);
    this.entityFrames.set(characterId, frame);
    try {
      this.persist(player);
      this.snapshot(player);
      this.interest.publish(player.entity, frame, now, true);
    } catch (error) {
      // The host answers a failed join with `left`: nothing of the player may stay behind.
      this.release(player, "DISCONNECTED");
      throw error;
    }
  }
  /** A client for a character still in the world after its last one dropped: the same character, in place. */
  private reattach(player: P) {
    player.detached = null;
    this.onReattach(player);
    this.snapshot(player);
    this.interest.publish(player.entity, player.frame, this.env.now(), true);
  }
  leave(characterId: string, reason: LeaveReason) {
    const player = this.players.get(characterId);
    if (!player) return;
    this.depart(player, reason);
  }
  /**
   * The client dropped: the character stays in the world unless it had already logged out, or rides its committed
   * Warp to arrival after a log-out ran out. Whether it stays.
   */
  private detach(player: P): boolean {
    const now = this.env.now(), riding = this.lingerHeld(player, now);
    if (player.logout?.ready && !riding) return false;
    player.logout = null;
    player.detached = { at: now, engaged: this.engaged(player), riding };
    this.onDetach(player, now);
    this.persist(player);
    return true;
  }
  /** The character goes: saved, then out of the world. */
  private depart(player: P, reason: LeaveReason) {
    // The gateway hears `left` whatever happens here, so the player goes even when a save throws: a character still
    // held after that is held twice, and this shard would save its stale state over the next one's.
    try {
      try {
        this.onLeave(player, reason);
      } finally {
        try {
          this.persist(player);
        } finally {
          this.release(player, reason === "TRANSFER" ? "TRANSFERRED" : "DISCONNECTED");
        }
      }
    } finally {
      this.afterLeave(player, reason);
    }
  }
  /** Lets the player go from everything that holds it. */
  private release(player: P, reason: EntityLeaveReason) {
    this.players.delete(player.id);
    player.frame.entities.delete(player.id);
    this.entityFrames.delete(player.id);
    player.view.known.clear();
    this.interest.remove(player.id, reason);
    this.refs.delete(player.id);
  }
  command(characterId: string, op: string, d: Record<string, unknown>, seq: number, meta: CommandMeta) {
    const player = this.players.get(characterId);
    if (!player) return;
    if (player.detached) {
      if (op === "state_request" && SHARD_COMMANDS.state_request!(d)) this.reattach(player);
      return;
    }
    if (op === "dev") return this.dev(player, d);
    const core = SHARD_COMMANDS[op];
    if (core) {
      if (!core(d)) return this.reject(characterId, seq, "INVALID_INPUT");
      if (op === "state_request") return this.snapshot(player);
      if (op === "motion_update") return this.motion(player, d as unknown as MotionUpdate, seq, meta);
      if (op === "logout_start" || op === "logout_cancel") {
        try {
          if (op === "logout_start") this.startLogout(player);
          else this.cancelLogout(player);
          return this.result(characterId, seq);
        } catch (error) {
          return this.reject(characterId, seq, commandReason(error));
        }
      }
      if (op === "emote") {
        try {
          this.emotes.start(player, d.kind as EmoteKind, d.targetId as string | null, typeof d.seat === "string" ? this.seatFor(player, d.seat) : undefined);
          return this.result(characterId, seq);
        } catch (error) {
          return this.reject(characterId, seq, commandReason(error));
        }
      }
      return this.chat(player, d.message as string, seq);
    }
    if (player.logout && this.cancelsLogout(op, d)) this.cancelLogout(player);
    const valid = this.commands[op];
    if (!valid || !valid(d)) return this.reject(characterId, seq, "INVALID_INPUT");
    if (player.entity.emote && !Object.hasOwn(PASSIVE_OPS, op)) this.emotes.cancel(player);
    try {
      const answer = this.onCommand(player, op, d, seq, meta);
      if (answer !== false) this.result(characterId, seq, answer ?? {});
    } catch (error) {
      if (!(error instanceof Error) || !/^[A-Z][A-Z0-9_]*$/.test(error.message)) console.error(error);
      this.reject(characterId, seq, commandReason(error));
    }
  }
  tick(now: number, dt: number) {
    this.onTick(now, dt);
    this.emotes.sweep(now);
    let over: P[] | null = null;
    for (const player of this.players.values()) if (this.watch(player, now)) (over ??= []).push(player);
    for (const player of this.players.values()) {
      const ground = player.frame.collision;
      if (!ground) continue;
      this.free(player, ground, now);
      const motion = player.entity.motion;
      if (now - player.lastMotionAt <= MOTION_STALE_MS) continue;
      if (motion.velocity[0] === 0 && motion.velocity[2] === 0 && motion.locomotion === "GROUNDED") continue;

      if (ground.groundHeight(motion.position) === -Infinity) continue;
      const input = { x: 0, z: 0, jump: false, yaw: quatYaw(motion.orientation) };
      let next = motion;
      for (let left = Math.min(SETTLE_STEP.max, (now - player.entity.asOf) / 1000); left > 1e-6; left -= SETTLE_STEP.seconds) {
        next = ground.stepMovement(next, input, Math.min(SETTLE_STEP.seconds, left));
      }
      if (next.locomotion === "GROUNDED") {
        next = { ...next, velocity: [0, 0, 0], airborneVelocity: undefined };
        player.guard.takeoffAt = null;
      }
      player.entity.motion = next;
      player.entity.asOf = now;
    }
    // A captain whose stay ended goes after the sweeps: guests sent home from their ship are still in its frames until their own leave lands.
    for (const player of over ?? []) {
      try { this.depart(player, "DISCONNECT"); }
      finally { this.env.publish("connection_departed", { id: player.id }); }
    }
    this.interest.pass(now);
    if (now >= this.nextSaveAt) {
      this.nextSaveAt = now + SAVE_EVERY_MS;
      this.persistAll();
    }
  }
  feed(topic: string, d: unknown) {
    if (topic === "connection_lost") {
      if (!d || typeof d !== "object" || !("id" in d) || typeof d.id !== "string") return;
      const player = this.players.get(d.id);
      if (!player || player.detached) return;
      if (!this.detach(player)) {
        try { this.depart(player, "DISCONNECT"); }
        finally { this.env.publish("connection_departed", { id: player.id }); }
      }
      return;
    }
    if (topic === "afk") return this.setAway(d as { id: string; afk: boolean });
    this.onFeed(topic, d);
  }
  /** The gateway's word that a character is away or back: shown on their entity, or kept for the join that follows. */
  private setAway({ id, afk }: { id: string; afk: boolean }) {
    const player = this.players.get(id);
    if (!player) {
      if (afk) this.pendingAway.add(id);
      else this.pendingAway.delete(id);
      return;
    }
    if (!!player.entity.afk === afk) return;
    player.entity.afk = afk;
    this.publish(player.entity);
  }
  shutdown() {
    this.persistAll();
  }
  /** Saves everyone held in one commit; one player's failing save loses only theirs. */
  private persistAll() {
    saveEach(this.env.db, this.players.values(), (player) => this.persist(player), (player) => `${this.key} ${player.id}`);
  }
  devOps(): DevOpInfo[] {
    const prefix = this.env.address.kind === "ZONE" ? "zone" : "system";
    return this.env.dev && this.devTable
      ? Object.entries(this.devTable).map(([name, op]) => ({ name: `${prefix}.${name}`, args: op.args, inert: !!op.inert }))
      : [];
  }

  // ------------------------------------------------------------------------------------------------ logging out, lingering

  /** Begins the player's log-out (again while one runs: nothing changes, so a repeated request is harmless). */
  protected startLogout(player: P) {
    if (player.logout) {
      if (player.logout.ready) this.send(player.id, "logout_ready", {});
      return;
    }
    if (this.engaged(player)) throw new Error("IN_COMBAT");
    this.onLogoutStart(player);
    const now = this.env.now();
    player.logout = { endsAt: now + LOGOUT_MS, ready: false };
    this.send(player.id, "logout", { endsAt: player.logout.endsAt });
  }
  protected cancelLogout(player: P) {
    if (!player.logout) return;
    const ready = player.logout.ready;
    player.logout = null;
    if (!ready) this.send(player.id, "logout", { endsAt: null });
  }
  /** One tick of a player's log-out, or of the stay of a character whose client dropped: whether that stay is over. */
  private watch(player: P, now: number): boolean {
    const gone = player.detached;
    if (gone) {
      // A committed Warp finishes first, and its arrival ends the stay: no wait after it.
      if (gone.riding) return !this.lingerHeld(player, now);
      const stayed = now - gone.at;
      // Out of combat the stay is LINGER_MS, and a fight that starts in it keeps the character until the fight ends;
      // dropped in a fight, the character goes when it ends. Either way no longer than COMBAT_LINGER_MS.
      return stayed >= COMBAT_LINGER_MS || (gone.engaged || stayed >= LINGER_MS) && !this.engaged(player);
    }
    const logout = player.logout;
    if (!logout) return false;
    // A fight begun under a countdown, or after it ran out, ends the log-out.
    if (this.engaged(player)) this.cancelLogout(player);
    else if (!logout.ready && now >= logout.endsAt) {
      logout.ready = true;
      this.send(player.id, "logout_ready", {});
    }
    return false;
  }

  // ------------------------------------------------------------------------------------------------ core ops

  private motion(player: P, d: MotionUpdate, seq: number, meta: CommandMeta) {
    const now = this.env.now();
    if (d.contextId !== player.contextId)
      return this.send(player.id, "motion_ack", { contextId: player.contextId, asOf: player.entity.asOf,
        motion: player.entity.motion, ack: seq, corrected: true, reason: "STALE_CONTEXT" });
    const ground = player.frame.collision;
    if (!ground) return this.reject(player.id, seq, "WRONG_SCENE");
    if (now - player.motionWindowAt >= 1000) {
      player.motionWindowAt = now;
      player.motionCount = 0;
    }
    if (++player.motionCount > 20) return this.reject(player.id, seq, "RATE_LIMITED");
    const previous = player.entity.motion, next = walkMotion(d.motion);
    const p = previous.position, q = next.position;
    const limit = speedLimit(player.guard.hold, this.moveSpeed(player, now), now, meta, MOVING_SEND_MS);
    const reason = !this.canMove(player)
      ? Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) > 0.005 ||
        next.locomotion !== previous.locomotion || next.velocity.some((v, i) => v !== previous.velocity[i]) ||
        next.airborneVelocity?.[0] !== previous.airborneVelocity?.[0] ||
        next.airborneVelocity?.[1] !== previous.airborneVelocity?.[1] ? "NOT_ALLOWED" as const : undefined
      : validateMove(ground, previous, next, player.guard, now, d.path, limit);
    if (!reason) {
      // Walking away (or any motion at all) is the captain acting; a heartbeat standing still is not.
      if (player.logout && (Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) > 0.005 || next.velocity.some(v => v !== 0)))
        this.cancelLogout(player);
      player.entity.motion = next;
      player.entity.asOf = now;
      player.lastMotionAt = now;
      // Client time informs aim history and a speed drop's grace (speedLimit), never the movement budget's clock.
      player.motionSentAt = Math.max(now - SENT_AGE_MS, Math.min(now, meta.sentAt));
      this.onMoved(player, previous, d.path);
      this.emotes.moved(player, previous, next, d.path);
    }
    this.send(player.id, "motion_ack", { contextId: player.contextId, asOf: player.entity.asOf, ack: seq, corrected: !!reason,
      ...(reason || player.entity.motion !== next ? { motion: player.entity.motion } : {}), ...(reason ? { reason } : {}) });
  }
  private chat(player: P, message: string, seq: number) {
    this.result(player.id, seq);
    const chat = { channel: "LOCAL" as const, message: cleanChat(message), fromId: player.id, fromName: player.entity.name };
    const at = player.entity.motion.position, range = localRange(player.frame.scene);
    for (const peer of this.players.values()) {
      const there = peer.entity.motion.position;
      if (peer.frame === player.frame && Math.hypot(there[0] - at[0], there[1] - at[1], there[2] - at[2]) <= range)
        this.send(peer.id, "chat_broadcast", chat);
    }
  }
  private dev(player: P, d: Record<string, unknown>) {
    const request = d as { id: number; op: string; args: Record<string, unknown> };
    const [prefix, name] = request.op.split(/\.(.*)/s) as [string, string];
    const op = this.env.dev && prefix === (this.env.address.kind === "ZONE" ? "zone" : "system")
      ? this.devTable?.[name]
      : undefined;
    if (!op) return this.send(player.id, "dev_result", { id: request.id, ok: false, error: `no dev op ${request.op} in ${this.key}` });
    try {
      this.send(player.id, "dev_result", { id: request.id, ok: true, result: op.run(player, request.args) ?? null });
    } catch (error) {
      this.send(player.id, "dev_result", { id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
}
