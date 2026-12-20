import type { SqlDatabase } from "../persistence/types";
import type { ServerEvents } from "../../shared/protocol/entities";
import type { QuestShare, QuestShareResult } from "../../shared/protocol/zone";
import { shareable, shareRefusal } from "../../shared/quests";
import type { Player } from "../shard/base";
import type { Characters } from "./index";
import type { Character } from "./character";
import { accept } from "./quests";

const SHARE_MS = 60_000;
interface QuestShareHost<P extends Player> {
  db: SqlDatabase;
  characters: Characters;
  players: Map<string, P>;
  character(p: P): Character;
  /** The captain's party, themselves included (ShardEnv `party`). */
  party(id: string): readonly string[];
  /** Whether `b` is within `a`'s presence range here. */
  near(a: P, b: P): boolean;
  /** Occupied in a way this shard knows (trading, a conversation open): an offer would interrupt them. */
  busy(p: P): boolean;
  inCombat(p: P): boolean;
  now(): number;
  send<K extends "quest_shared" | "quest_share_result">(id: string, op: K, d: ServerEvents[K]): void;
  /** The captain's quests and holdings changed: re-derive and send them. */
  changed(p: P): void;
}

export class QuestShares<P extends Player> {
  /** Each captain's one waiting offer, by receiver. */
  private readonly pending = new Map<string, QuestShare>();
  constructor(private readonly host: QuestShareHost<P>) {}

  snapshot(p: P) {
    this.host.send(p.id, "quest_shared", { share: this.pending.get(p.id) ?? null });
  }
  /** The captain left this shard: their offer goes with them. */
  leave(id: string) {
    this.drop(id);
  }
  /** Lapsed offers are withdrawn; their senders are not told. */
  sweep() {
    const now = this.host.now();
    for (const [id, share] of this.pending) if (share.expiresAt <= now) this.drop(id);
  }
  command(p: P, op: string, d: Record<string, unknown>) {
    this.sweep();
    if (op === "quest_share") return this.share(p, d.questId as string);
    if (op === "quest_share_accept") return this.accept(p, d.shareId as string);
    if (op === "quest_share_decline") return this.decline(p, d.shareId as string);
    throw new Error("INVALID_INPUT");
  }

  private drop(id: string) {
    if (!this.pending.delete(id)) return;
    this.host.send(id, "quest_shared", { share: null });
  }
  private name(id: string): string {
    const p = this.host.players.get(id);
    return p ? this.host.character(p).name
      : this.host.db.query<{ name: string }, [string]>("SELECT name FROM characters WHERE id = ?").get(id)?.name ?? "?";
  }
  private answer(share: QuestShare, from: P, result: QuestShareResult) {
    if (this.host.players.has(share.fromId))
      this.host.send(share.fromId, "quest_share_result", { name: this.host.character(from).name, questId: share.questId, result });
  }
  private share(p: P, questId: string) {
    const c = this.host.character(p);
    if (!c.quests.has(questId) || !shareable(questId)) throw new Error("QUEST_UNAVAILABLE");
    const others = this.host.party(p.id).filter(id => id !== p.id);
    if (!others.length) throw new Error("NOT_IN_PARTY");
    for (const id of others)
      this.host.send(p.id, "quest_share_result", { name: this.name(id), questId, result: this.offer(p, c, id, questId) });
  }
  /** What offering `questId` to party member `id` comes to, offering it when it can be. */
  private offer(from: P, c: Character, id: string, questId: string): QuestShareResult {
    const to = this.host.players.get(id);
    if (!to || to.detached || !this.host.near(from, to)) return "TOO_FAR";
    const theirs = this.host.character(to);
    const refusal = shareRefusal(questId, theirs.completed, new Set(theirs.quests.keys()));
    if (refusal) return refusal;
    if (this.pending.has(id) || this.host.inCombat(to) || this.host.busy(to)) return "BUSY";
    const share: QuestShare = { shareId: crypto.randomUUID(), questId, fromId: from.id, fromName: c.name, expiresAt: this.host.now() + SHARE_MS };
    this.pending.set(id, share);
    this.host.send(id, "quest_shared", { share });
    return "SHARING";
  }
  /** A refused Accept (in combat, a log filled meanwhile) leaves the offer waiting until it lapses. */
  private accept(p: P, shareId: string) {
    const share = this.pending.get(p.id);
    if (share?.shareId !== shareId) throw new Error("QUEST_UNAVAILABLE");
    if (this.host.inCombat(p)) throw new Error("IN_COMBAT");
    this.host.characters.transaction([this.host.character(p)], ([c], writer) => {
      accept(c!, share.questId);
      writer.record(c!, "quest", { quest: share.questId, op: "ACCEPT" });
      writer.derive(c!);
    });
    this.host.changed(p);
    this.drop(p.id);
    this.answer(share, p, "ACCEPTED");
  }
  /** Declining an offer already gone is no error: the offer window says so whenever it closes. */
  private decline(p: P, shareId: string) {
    const share = this.pending.get(p.id);
    if (share?.shareId !== shareId) return;
    this.drop(p.id);
    this.answer(share, p, "DECLINED");
  }
}
