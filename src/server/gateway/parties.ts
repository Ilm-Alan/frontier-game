// Parties across shards: invitations, membership and leadership live in the gateway; shards learn each member's party
// (`ShardEnv.party`) from the `party` messages it sends them when membership changes.
import type { PartyInvitation, PartyMember, PartyState, ServerEvents } from "../../shared/protocol/entities";
import { partyInviteRefusal, partyMemberRefusal } from "../../shared/party-rules";

interface PartyIO {
  online(id: string): boolean;
  /** A member as the party frame shows them. */
  member(id: string): PartyMember;
  send<K extends keyof ServerEvents>(id: string, op: K, d: ServerEvents[K]): void;
  /** These characters' parties changed: tell their shards. */
  changed(ids: readonly string[]): void;
}
interface Party { id: string; members: string[] }
const INVITE_MS = 60_000;

export class Parties {
  private readonly groups = new Map<string, Party>();
  private readonly membership = new Map<string, string>();
  private readonly invitations = new Map<string, PartyInvitation & { targetId: string }>();
  constructor(private readonly io: PartyIO) {}
  /** The character's party, themselves included; just themselves when solo. */
  members(id: string): readonly string[] {
    return this.groups.get(this.membership.get(id) ?? "")?.members ?? [id];
  }
  inParty(id: string) {
    return this.membership.has(id);
  }
  state(id: string, now: number): PartyState {
    const party = this.groups.get(this.membership.get(id) ?? "");
    return {
      partyId: party?.id ?? null,
      leaderId: party?.members[0] ?? null,
      members: (party?.members ?? []).map((member) => this.io.member(member)),
      invitations: [...this.invitations.values()]
        .filter((i) => i.targetId === id && i.expiresAt > now)
        .map(({ targetId: _, ...invitation }) => invitation),
    };
  }
  /** Sends each online character its party state. */
  sync(ids: Iterable<string>, now: number) {
    for (const id of new Set(ids)) if (this.io.online(id)) this.io.send(id, "party_sync", this.state(id, now));
  }
  /** The character came, went, or changed shard: their party sees it. */
  presence(id: string, now: number) {
    if (this.membership.has(id)) this.sync(this.members(id), now);
  }
  invite(id: string, target: string, fromName: string, now: number) {
    const party = this.groups.get(this.membership.get(id) ?? "");
    const refusal = partyInviteRefusal(party?.members ?? [], id, target, this.io.online(target) && !this.membership.has(target));
    if (refusal) throw new Error(refusal);
    for (const i of this.invitations.values())
      if (i.fromId === id && i.targetId === target && i.expiresAt > now) throw new Error("ALREADY_INVITED");
    const invitation = { inviteId: crypto.randomUUID(), fromId: id, fromName, targetId: target, expiresAt: now + INVITE_MS };
    this.invitations.set(invitation.inviteId, invitation);
    const { targetId: _, ...received } = invitation;
    this.io.send(target, "party_invite_received", received);
    this.sync([target], now);
  }
  accept(id: string, inviteId: string, now: number) {
    const invitation = this.invitations.get(inviteId);
    if (!invitation || invitation.targetId !== id || invitation.expiresAt <= now || !this.io.online(invitation.fromId) ||
      this.membership.has(id)) throw new Error("INVITATION_EXPIRED");
    let party = this.groups.get(this.membership.get(invitation.fromId) ?? "");
    const refusal = partyInviteRefusal(party?.members ?? [], invitation.fromId, id, true);
    if (refusal) throw new Error(refusal);
    if (!party) {
      party = { id: crypto.randomUUID(), members: [invitation.fromId] };
      this.groups.set(party.id, party);
      this.membership.set(invitation.fromId, party.id);
    }
    party.members.push(id);
    this.membership.set(id, party.id);
    // Everyone now in the party is past every invitation to them, the joiner's own crossed invitation back included.
    for (const [key, i] of this.invitations) if (party.members.includes(i.targetId)) this.invitations.delete(key);
    this.io.changed(party.members);
    this.sync(party.members, now);
  }
  /** The invited says no: the invitation goes and its sender hears who declined. */
  decline(id: string, inviteId: string, name: string, now: number) {
    const invitation = this.invitations.get(inviteId);
    if (!invitation || invitation.targetId !== id) throw new Error("INVITATION_EXPIRED");
    this.invitations.delete(inviteId);
    if (this.io.online(invitation.fromId)) this.io.send(invitation.fromId, "party_declined", { name });
    this.sync([id], now);
  }
  /** The leader hands the lead to another member (leadership is the first place). */
  promote(id: string, target: string, now: number) {
    const party = this.judged("party_promote", id, target);
    party.members = [target, ...party.members.filter((member) => member !== target)];
    this.sync(party.members, now);
  }
  /** The party `id` is in, once shared/party-rules.ts allows `op` of them on `target` (it refuses a captain with no party). */
  private judged(op: "party_leave" | "party_disband" | "party_kick" | "party_promote", id: string, target: string | null): Party {
    const party = this.groups.get(this.membership.get(id) ?? "");
    const refusal = partyMemberRefusal(op, party?.members ?? [], id, target);
    if (refusal) throw new Error(refusal);
    return party!;
  }
  /** party_leave, party_kick (leader) and party_disband (leader). */
  remove(id: string, op: "party_leave" | "party_kick" | "party_disband", target: string | null, now: number) {
    const party = this.judged(op, id, target);
    const prior = [...party.members];
    const removed = op === "party_disband" ? prior : [op === "party_leave" ? id : target!];
    for (const member of removed) this.membership.delete(member);
    party.members = party.members.filter((member) => !removed.includes(member));
    // A party of one is no party.
    if (party.members.length === 1) {
      this.membership.delete(party.members[0]!);
      party.members = [];
    }
    if (!party.members.length) this.groups.delete(party.id);
    this.io.changed(prior);
    this.sync(prior, now);
  }
  tick(now: number) {
    for (const [key, i] of this.invitations)
      if (i.expiresAt <= now) {
        this.invitations.delete(key);
        this.sync([i.targetId], now);
      }
  }
}
