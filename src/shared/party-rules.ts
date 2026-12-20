// Who may do what to a party: one set of rules, asked by the gateway that decides and by the client that answers the
// press, so a refusal never differs between the two. A party is its members' ids in order, the leader first; a captain
// with no party has none (an empty list). The client passes what it knows of a target and says it is free when it cannot
// tell (whether a stranger is online or already partied is the gateway's to know). Reasons are the shared refusal words.
import { PARTY_CAP } from "./protocol/entities";

/** Whether `id` leads the party: the leader holds the first place. */
export function partyLeads(party: readonly string[], id: string): boolean {
  return party[0] === id;
}

/**
 * Why `id` may not invite `target` to their party, or null. `free`: the target is online and in no party (a target the
 * client has not resolved to an id is `null`). A captain with no party founds one by inviting; a party's invitations
 * are the leader's, and only while it has room.
 */
export function partyInviteRefusal(party: readonly string[], id: string, target: string | null, free: boolean): "INVALID_TARGET" | "PARTY_UNAVAILABLE" | null {
  if (target === id || !free) return "INVALID_TARGET";
  return party.length && (!partyLeads(party, id) || party.length >= PARTY_CAP) ? "PARTY_UNAVAILABLE" : null;
}

/**
 * Why `id` may not leave, disband, kick `target` from or hand the lead to `target` in their party, or null. Only
 * leaving is open to every member; kicking and promoting name another member.
 */
export function partyMemberRefusal(op: "party_leave" | "party_disband" | "party_kick" | "party_promote", party: readonly string[], id: string, target: string | null): "NOT_IN_PARTY" | "LEADER_ONLY" | "INVALID_TARGET" | null {
  if (!party.length) return "NOT_IN_PARTY";
  if (op !== "party_leave" && !partyLeads(party, id)) return "LEADER_ONLY";
  if ((op === "party_kick" || op === "party_promote") && (target === id || !target || !party.includes(target))) return "INVALID_TARGET";
  return null;
}
