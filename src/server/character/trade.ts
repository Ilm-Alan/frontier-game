// Face-to-face trades shared by ground and cabin shards. Offers are snapshots, never reservations: every command
// rechecks the authoritative characters. A commit plans both bags before one synchronous database transaction;
// live holdings and completion events change only after that transaction succeeds.
import type { Said } from "../../shared/copy";
import type { SqlDatabase } from "../persistence/types";
import { CONTENT } from "../../shared/content";
import { REFUSALS, TRADE } from "../../shared/refusals";
import { captainNameKey } from "../../shared/captain-name";
import { isTradeableItem, TRADE_STACK_CAP } from "../../shared/trade";
import type { PartyInvitation, ServerEvents } from "../../shared/protocol/entities";
import type { Stack, TradeSide, TradeView } from "../../shared/protocol/zone";
import { REACH } from "../../shared/reach";
import { distance } from "../../shared/rules";
import type { Player } from "../shard/base";
import type { Characters } from "./index";
import { addItems, type Character } from "./character";
import { packed, takeStack } from "../../shared/loadout";

const INVITE_MS = 30_000;
interface Invitation { invitation: PartyInvitation; toId: string }
interface Trade { id: string; sides: [TradeSide, TradeSide] }
interface TradeHost<P extends Player> {
  db: SqlDatabase;
  characters: Characters;
  players: Map<string, P>;
  character(p: P): Character;
  /** Plain player-facing reason when this player cannot trade in their current frame/state: one line, no final period. */
  unavailable(p: P): Said<"feedback"> | null;
  now(): number;
  send<K extends "trade_invite" | "trade_state" | "item_received" | "credits_received">(id: string, op: K, d: ServerEvents[K]): void;
  changed(p: P): void;
}

export class Trades<P extends Player> {
  private readonly invitations = new Map<string, Invitation>();
  private readonly active = new Map<string, Trade>();
  constructor(private readonly host: TradeHost<P>) {}

  private side(p: P): TradeSide {
    return { id: p.id, name: this.host.character(p).name, items: [], credits: 0, accepted: false };
  }
  private view(trade: Trade, id: string): TradeView {
    const [a, b] = trade.sides;
    return { id: trade.id, yours: id === a.id ? a : b, theirs: id === a.id ? b : a };
  }
  private publish(trade: Trade) {
    for (const side of trade.sides) this.host.send(side.id, "trade_state", { trade: this.view(trade, side.id) });
  }
  snapshot(p: P) {
    const pending = [...this.invitations.values()].find(({ toId }) => toId === p.id);
    this.host.send(p.id, "trade_invite", { invitation: pending?.invitation ?? null });
    const trade = this.active.get(p.id);
    this.host.send(p.id, "trade_state", { trade: trade ? this.view(trade, p.id) : null });
  }
  private refuse(p: P, reason: Said<"feedback">, code = "INVALID") : never {
    const trade = this.active.get(p.id);
    this.host.send(p.id, "trade_state", { trade: trade ? this.view(trade, p.id) : null, reason });
    throw new Error(code);
  }
  /** Trading, or inviting or invited to a trade. */
  busy(id: string) {
    return this.active.has(id) || [...this.invitations.values()].some(({ invitation, toId }) => invitation.fromId === id || toId === id);
  }
  private pairReason(a: P, b: P): Said<"feedback"> | null {
    if (a.frame.id !== b.frame.id) return TRADE.WRONG_PLACE;
    const unavailable = this.host.unavailable(a) ?? this.host.unavailable(b);
    if (unavailable) return unavailable;
    if (distance(a.entity.motion.position, b.entity.motion.position) > REACH.trade.metres) return REFUSALS.OUT_OF_RANGE;
    return null;
  }
  private closeInvitation(id: string, reason?: Said<"feedback">) {
    const pending = this.invitations.get(id);
    if (!pending) return;
    this.invitations.delete(id);
    this.host.send(pending.toId, "trade_invite", { invitation: null });
    if (reason) for (const id of [pending.invitation.fromId, pending.toId]) this.host.send(id, "trade_state", { trade: null, reason });
  }
  /** Ends `id`'s invitations and trade, telling both captains `reason` (Feedback: one line, no final period). */
  cancel(id: string, reason: Said<"feedback"> = TRADE.CANCELLED) {
    for (const [key, pending] of this.invitations)
      if (pending.toId === id || pending.invitation.fromId === id) this.closeInvitation(key, reason);
    const trade = this.active.get(id);
    if (!trade) return;
    for (const side of trade.sides) {
      this.active.delete(side.id);
      this.host.send(side.id, "trade_state", { trade: null, reason });
    }
  }
  private offered(c: Character, ids: string[]): Stack[] {
    if (ids.length > TRADE_STACK_CAP || new Set(ids).size !== ids.length) throw new Error("INVALID");
    return ids.map(id => {
      const { stack } = packed(c, id);
      if (!isTradeableItem(CONTENT.items[stack.itemId])) throw new Error("NOT_TRADEABLE");
      return { ...stack };
    });
  }
  private holdingsReason(trade: Trade): Said<"feedback"> | null {
    for (const side of trade.sides) {
      const p = this.host.players.get(side.id);
      if (!p) return TRADE.CAPTAIN_LEFT;
      const c = this.host.character(p);
      if (c.credits < side.credits) return TRADE.CREDITS_UNAVAILABLE;
      try {
        const current = this.offered(c, side.items.map(s => s.instanceId));
        if (current.some((s, i) => s.itemId !== side.items[i]!.itemId || s.count !== side.items[i]!.count))
          return TRADE.STACK_CHANGED;
      } catch (error) {
        if (!(error instanceof Error) || !["NOT_OWNED", "NOT_TRADEABLE", "INVALID"].includes(error.message)) throw error;
        return TRADE.ITEM_UNAVAILABLE;
      }
    }
    return null;
  }
  /** Movement, combat, defeat, changed holdings and invitation expiry invalidate consent immediately. */
  sweep() {
    for (const [id, pending] of this.invitations) {
      const a = this.host.players.get(pending.invitation.fromId), b = this.host.players.get(pending.toId);
      const reason = !a || !b ? TRADE.CAPTAIN_LEFT : this.pairReason(a, b);
      if (reason || pending.invitation.expiresAt <= this.host.now()) this.closeInvitation(id, reason ?? TRADE.INVITATION_EXPIRED);
    }
    for (const trade of new Set(this.active.values())) {
      const a = this.host.players.get(trade.sides[0].id), b = this.host.players.get(trade.sides[1].id);
      const reason = !a || !b ? TRADE.CAPTAIN_LEFT : this.pairReason(a, b) ?? this.holdingsReason(trade);
      if (reason) this.cancel(trade.sides[0].id, reason);
    }
  }
  command(p: P, op: string, d: Record<string, unknown>) {
    this.sweep();
    if (op === "trade_cancel") return this.cancel(p.id);
    if (op === "trade_invite") {
      const target = typeof d.targetId === "string" ? this.host.players.get(d.targetId)
        : [...this.host.players.values()].find(other => captainNameKey(this.host.character(other).name) === captainNameKey(d.name as string));
      if (!target || target.id === p.id) return this.refuse(p, target ? TRADE.SELF : TRADE.CAPTAIN_UNAVAILABLE, "INVALID_TARGET");
      if (this.busy(p.id)) return this.refuse(p, TRADE.ALREADY_TRADING, "BUSY");
      if (this.busy(target.id)) return this.refuse(p, TRADE.CAPTAIN_TRADING, "BUSY");
      const reason = this.pairReason(p, target);
      if (reason) return this.refuse(p, reason, "BUSY");
      const invitation: PartyInvitation = { inviteId: crypto.randomUUID(), fromId: p.id, fromName: this.host.character(p).name, expiresAt: this.host.now() + INVITE_MS };
      this.invitations.set(invitation.inviteId, { invitation, toId: target.id });
      this.host.send(target.id, "trade_invite", { invitation });
      return;
    }
    if (op === "trade_join" || op === "trade_decline") {
      const pending = this.invitations.get(d.inviteId as string);
      if (!pending || pending.toId !== p.id) return this.refuse(p, TRADE.INVITATION_UNAVAILABLE);
      if (op === "trade_decline") return this.closeInvitation(pending.invitation.inviteId, TRADE.INVITATION_DECLINED);
      const other = this.host.players.get(pending.invitation.fromId)!;
      this.closeInvitation(pending.invitation.inviteId);
      const trade: Trade = { id: crypto.randomUUID(), sides: [this.side(other), this.side(p)] };
      this.active.set(p.id, trade);
      this.active.set(other.id, trade);
      this.publish(trade);
      return;
    }
    const trade = this.active.get(p.id);
    if (!trade) return this.refuse(p, TRADE.NONE_OPEN);
    const side = trade.sides.find(side => side.id === p.id)!, c = this.host.character(p);
    if (op === "trade_offer") {
      let items: Stack[];
      try { items = this.offered(c, d.items as string[]); }
      catch (error) {
        if (error instanceof Error && ["NOT_TRADEABLE", "NOT_OWNED", "INVALID"].includes(error.message))
          return this.refuse(p, error.message === "NOT_TRADEABLE" ? TRADE.ITEM_NOT_TRADEABLE
            : error.message === "NOT_OWNED" ? TRADE.ITEM_MISSING : TRADE.OFFER_INVALID);
        throw error;
      }
      const credits = d.credits as number;
      const validCredits = Number.isSafeInteger(credits) && credits >= 0;
      if (!validCredits || credits > c.credits) return this.refuse(p,
        validCredits ? REFUSALS.NOT_ENOUGH_CREDITS : TRADE.CREDITS_INVALID, "NOT_ENOUGH_CREDITS");
      if (side.credits !== credits || side.items.length !== items.length || items.some((s, i) => s.instanceId !== side.items[i]!.instanceId || s.count !== side.items[i]!.count)) {
        side.items = items;
        side.credits = credits;
        for (const side of trade.sides) side.accepted = false;
      }
      this.publish(trade);
      return;
    }
    if (op !== "trade_accept") return this.refuse(p, TRADE.ACTION_UNAVAILABLE);
    side.accepted = true;
    if (!trade.sides.every(s => s.accepted)) return this.publish(trade);
    let outgoing: Stack[][];
    try { outgoing = this.commit(trade); }
    catch (error) {
      const full = error instanceof Error && error.message === "BAGS_FULL";
      this.cancel(p.id, full ? TRADE.INVENTORY_FULL : TRADE.FAILED);
      throw error;
    }
    const players = trade.sides.map(s => this.host.players.get(s.id)!);
    trade.sides.forEach((s, i) => {
      this.active.delete(s.id);
      this.host.send(s.id, "trade_state", { trade: null, completedWith: this.host.character(players[1 - i]!).name });
      for (const stack of outgoing[1 - i]!) this.host.send(s.id, "item_received", { itemId: stack.itemId, count: stack.count, source: "TRADE" });
      const credits = trade.sides[1 - i]!.credits;
      if (credits > 0) this.host.send(s.id, "credits_received", { amount: credits });
    });
    for (const player of players) this.host.changed(player);
  }
  /** Exchanges both offers, returning what left each side (by side). */
  private commit(trade: Trade): Stack[][] {
    const players = trade.sides.map(s => this.host.players.get(s.id)!);
    const originals = players.map(p => this.host.character(p));
    // Staging isolates both failed capacity plans and a failed database write from live memory.
    const staged: Character[] = originals.map(c => ({
      ...c, containers: c.containers.map(bag => bag.map(s => s && { ...s })), dirty: new Set(["slots", "credits"] as const),
    }));
    const outgoing = trade.sides.map((side, i) => side.items.map(s => takeStack(staged[i]!, s.instanceId)));
    for (let i = 0; i < 2; i++) {
      const c = staged[i]!, other = 1 - i;
      addItems(c, outgoing[other]!.map(s => ({ item: s.itemId, quantity: s.count })));
      c.credits = c.credits - trade.sides[i]!.credits + trade.sides[other]!.credits;
      if (!Number.isSafeInteger(c.credits) || c.credits < 0) throw new Error("INVALID");
    }
    this.host.db.transaction(() => { for (const c of staged) this.host.characters.saveChanges(c); })();
    for (let i = 0; i < 2; i++) {
      const c = originals[i]!;
      c.containers = staged[i]!.containers;
      c.credits = staged[i]!.credits;
      c.dirty.add("slots");
      c.dirty.add("credits");
    }
    return outgoing;
  }
}
