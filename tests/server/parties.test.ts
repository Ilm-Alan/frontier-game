import { afterEach, expect, test } from "bun:test";
import { shard as plain, type PlainShard } from "../harness/plain-shard";
import { startHarness, type Harness, type ScriptedClient } from "../harness";

let h: Harness;
afterEach(() => h?.stop());
const ZONE = "ZONE:FARADAY_STATION";

/** Captains in one party, the first its leader, in the order given. */
async function party(...names: string[]) {
  h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
  const clients: ScriptedClient[] = [];
  for (const name of names) clients.push(await h.newPlayer(name));
  for (const member of clients.slice(1)) {
    expect(clients[0]!.command("party_invite", { targetId: member.id }).status).toBe("APPLIED");
    expect(member.command("party_accept", { inviteId: member.take("party_invite_received").inviteId }).status).toBe("APPLIED");
  }
  const state = (client: ScriptedClient) => client.all("party_sync").at(-1)!;
  const knows = (client: ScriptedClient) => h.shard<PlainShard>(ZONE).env.party(client.id);
  return { clients, state, knows };
}

test("the leader disbands the party for everyone; nobody else can, and a captain outside one has nothing to disband", async () => {
  const { clients: [ada, bo, cy, di], state, knows } = await party("Ada", "Bo", "Cy", "Di");
  expect(bo!.command("party_disband", {})).toMatchObject({ status: "REJECTED", reason: "LEADER_ONLY" });
  expect(state(ada!).members).toHaveLength(4);
  expect(ada!.command("party_disband", {}).status).toBe("APPLIED");
  for (const client of [ada!, bo!, cy!, di!]) {
    expect(state(client)).toMatchObject({ partyId: null, leaderId: null, members: [] });
    expect(knows(client)).toEqual([client.id]);
  }
  expect(ada!.command("party_disband", {})).toMatchObject({ status: "REJECTED", reason: "NOT_IN_PARTY" });
  // Free to form new parties, with new leaders.
  expect(bo!.command("party_invite", { targetId: ada!.id }).status).toBe("APPLIED");
  expect(ada!.command("party_accept", { inviteId: ada!.take("party_invite_received").inviteId }).status).toBe("APPLIED");
  expect(state(ada!).leaderId).toBe(bo!.id);
});

test("when the leader leaves, the lead passes to the next captain in; the rest keep their party", async () => {
  const { clients: [ada, bo, cy, di], state, knows } = await party("Ada", "Bo", "Cy", "Di");
  expect(ada!.command("party_leave", {}).status).toBe("APPLIED");
  expect(state(ada!).partyId).toBeNull();
  expect(knows(ada!)).toEqual([ada!.id]);
  for (const client of [bo!, cy!, di!]) {
    expect(state(client)).toMatchObject({ leaderId: bo!.id });
    expect(state(client).members.map(member => member.id)).toEqual([bo!.id, cy!.id, di!.id]);
    expect(knows(client)).toEqual([bo!.id, cy!.id, di!.id]);
  }
  // The new leader leads: Ada, out of it, cannot invite into it, and Bo can.
  expect(cy!.command("party_kick", { targetId: di!.id })).toMatchObject({ status: "REJECTED", reason: "LEADER_ONLY" });
  expect(bo!.command("party_invite", { targetId: ada!.id }).status).toBe("APPLIED");
});

test.each([
  ["the follower leaves", (ada: ScriptedClient, bo: ScriptedClient) => bo.command("party_leave", {})],
  ["the leader leaves", (ada: ScriptedClient) => ada.command("party_leave", {})],
  ["the leader kicks them", (ada: ScriptedClient, bo: ScriptedClient) => ada.command("party_kick", { targetId: bo.id })],
])("a party of one is no party: when %s, both are free", async (_, leave) => {
  const { clients: [ada, bo], state, knows } = await party("Ada", "Bo");
  expect(leave(ada!, bo!).status).toBe("APPLIED");
  for (const client of [ada!, bo!]) {
    expect(state(client)).toMatchObject({ partyId: null, members: [] });
    expect(knows(client)).toEqual([client.id]);
  }
  expect(ada!.command("party_invite", { targetId: bo!.id }).status).toBe("APPLIED");
});

test("an invitation dies with its sender's lead: a promoted-away leader's invitee cannot join", async () => {
  const { clients: [ada, bo], state } = await party("Ada", "Bo");
  const cy = await h.newPlayer("Cy");
  expect(ada!.command("party_invite", { targetId: cy.id }).status).toBe("APPLIED");
  const invite = cy.take("party_invite_received");
  expect(ada!.command("party_promote", { targetId: bo!.id }).status).toBe("APPLIED");
  expect(state(bo!).leaderId).toBe(bo!.id);
  expect(cy.command("party_accept", { inviteId: invite.inviteId })).toMatchObject({ status: "REJECTED", reason: "PARTY_UNAVAILABLE" });
  expect(state(cy).partyId).toBeNull();
  expect(state(ada!).members.map(member => member.id)).toEqual([bo!.id, ada!.id]);
});

test("crossed invitations: accepting one clears the other from both captains", async () => {
  h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  expect(ada.command("party_invite", { targetId: bo.id }).status).toBe("APPLIED");
  expect(bo.command("party_invite", { targetId: ada.id }).status).toBe("APPLIED");
  const crossed = ada.take("party_invite_received");
  expect(bo.command("party_accept", { inviteId: bo.take("party_invite_received").inviteId }).status).toBe("APPLIED");
  for (const client of [ada, bo]) expect(client.all("party_sync").at(-1)!).toMatchObject({ leaderId: ada.id, invitations: [] });
  expect(ada.command("party_accept", { inviteId: crossed.inviteId })).toMatchObject({ status: "REJECTED", reason: "INVITATION_EXPIRED" });
});
