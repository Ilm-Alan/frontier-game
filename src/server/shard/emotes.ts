// A captain's emote (shared/emotes.ts), held in their entity for everyone near to draw. The shard that owns the frame
// decides who may emote (`refusal`: not at the helm, not in a fight or incapacitated) and the same rule ends one
// already running. Moving, acting and a once emote's own end clear it; a start posts the third-person line to the
// speaker's local chat.
import { EMOTES, emoteLine, type EmoteKind } from "../../shared/emotes";
import { seatedEmote, seatKey, type SeatSpot } from "../../shared/seating";
import { EMOTE_COOLDOWN_MS, emoteMotionRefusal } from "../../shared/emote-rules";
import { localRange, type Entity, type Motion, type ServerEvents } from "../../shared/protocol/entities";
import type { Player } from "./base";

/** A once emote stays on the entity this long past its clip, so a slow link still draws all of it. */
const GRACE_MS = 400;
/** Moved further than this (m) between samples counts as moving; the same bar a cast or a channel breaks at. */
const MOVED = 0.005;
/** What an emote can be aimed at: a person or a contact, never scenery. */
const TARGETS: Readonly<Record<string, true>> = { PLAYER: true, NPC: true, ENEMY: true };

interface Host<P extends Player> {
  now(): number;
  players(): Iterable<P>;
  /** The entity's emote changed. */
  publish(entity: Entity): void;
  send<K extends keyof ServerEvents>(characterId: string, op: K, d: ServerEvents[K]): void;
  /** Why this captain may not emote now (a refusal reason), or null. Asked to start one and to keep one going. */
  refusal(player: P): string | null;
}

const apart = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

export class Emotes<P extends Player> {
  private readonly cooldown = new WeakMap<Entity, number>();
  /** When a once emote clears itself. */
  private readonly until = new WeakMap<Entity, number>();

  constructor(private readonly host: Host<P>) {}

  /**
   * Starts `kind` for `player` (throws a refusal reason), aimed at `targetId` when that is someone in the frame; posts
   * the chat line to those in local range. `seat`: the cushion a sit is taken on, the captain drawn there.
   */
  start(player: P, kind: EmoteKind, targetId: string | null, seat?: SeatSpot): void {
    const now = this.host.now(), entity = player.entity, motion = entity.motion;
    const refusal = this.host.refusal(player) ?? emoteMotionRefusal(motion, now, this.cooldown.get(entity) ?? 0);
    if (refusal) throw new Error(refusal);
    const emote = EMOTES[kind];
    // A loop or a held pose already under way is not announced again; a sit taken to another cushion, or off the deck, is.
    if (emote.mode !== "once" && entity.emote?.kind === kind && entity.emote.seat === (seat && seatKey(seat))) return;
    this.cooldown.set(entity, now + EMOTE_COOLDOWN_MS);
    const target = targetId && targetId !== player.id ? player.frame.entities.get(targetId) : undefined;
    // Aiming has no reach of its own: a listener too far away simply never receives the line.
    const aimed = target && Object.hasOwn(TARGETS, target.kind) ? target : undefined;
    entity.emote = seat ? seatedEmote(seat, now) : { kind, startAt: now, ...(aimed ? { targetId: aimed.id } : {}) };
    if (emote.mode === "once") this.until.set(entity, now + emote.seconds * 1000 + GRACE_MS);
    else this.until.delete(entity);
    this.host.publish(entity);
    const line: ServerEvents["chat_broadcast"] = {
      channel: "LOCAL", message: emoteLine(entity.name, kind, aimed?.name ?? null), fromId: player.id, fromName: entity.name, emote: true,
    };
    const range = localRange(player.frame.scene);
    for (const peer of this.host.players())
      if (peer.frame === player.frame && apart(peer.entity.motion.position, motion.position) <= range) this.host.send(peer.id, "chat_broadcast", line);
  }

  /** Ends the emote under way; whether there was one. */
  cancel(player: P): boolean {
    const entity = player.entity;
    if (!entity.emote) return false;
    entity.emote = null;
    this.until.delete(entity);
    this.host.publish(entity);
    return true;
  }

  /** An accepted motion sample: a captain who went anywhere stops emoting (turning in place does not). */
  moved(player: P, previous: Motion, next: Motion, path: readonly (readonly number[])[] | undefined): void {
    if (!player.entity.emote) return;
    if (apart(previous.position, next.position) > MOVED || path?.some(point => apart(previous.position, point) > MOVED)) this.cancel(player);
  }

  /** Once emotes that have run out end, and an emote the captain may no longer hold (a fight began) ends. */
  sweep(now: number): void {
    for (const player of this.host.players()) {
      const entity = player.entity;
      if (!entity.emote) continue;
      if (now >= (this.until.get(entity) ?? Infinity) || this.host.refusal(player)) this.cancel(player);
    }
  }
}
