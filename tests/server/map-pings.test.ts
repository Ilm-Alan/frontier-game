import { afterEach, expect, test } from "bun:test";
import { GATEWAY_COMMANDS, MAP_PING_COOLDOWN_MS, MAP_PING_DURATION_MS, type ClientCommands } from "../../src/shared/protocol/entities";
import { WORLD_ID } from "../../src/shared/world";
import { startHarness, type Harness, type ScriptedClient } from "../harness";
import { shard as plain } from "../harness/plain-shard";

const YARD_ID = "ELLIS_YARD";

let h: Harness;
afterEach(() => h?.stop());
const request: ClientCommands["map_ping"] = { zoneId: WORLD_ID, position: [1, 0, 2] };
async function start() {
  h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain }, shards: [
    { kind: "ZONE", id: WORLD_ID }, { kind: "ZONE", id: YARD_ID }, { kind: "SYSTEM", id: "SOL", region: "EARTH" },
  ] });
}
function invite(leader: ScriptedClient, member: ScriptedClient) {
  expect(leader.command("party_invite", { targetId: member.id }).status).toBe("APPLIED");
  expect(member.command("party_accept", { inviteId: member.take("party_invite_received").inviteId }).status).toBe("APPLIED");
}

test("map-ping protocol accepts only an exact zone and finite bounded Vec3 request", () => {
  const valid = GATEWAY_COMMANDS.map_ping!;
  expect(valid(request)).toBe(true);
  for (const invalid of [
    {}, { zoneId: WORLD_ID }, { position: [0, 0, 0] },
    { ...request, zoneId: "" }, { ...request, zoneId: "not a zone" }, { ...request, zoneId: 1 },
    { ...request, position: [0, 0] }, { ...request, position: [0, 0, 0, 0] },
    { ...request, position: [NaN, 0, 0] }, { ...request, position: [0, Infinity, 0] },
    { ...request, position: [0, 0, -Infinity] }, { ...request, position: [100_000, 0, 0] },
    { ...request, position: [0, -100_000, 0] }, { ...request, position: ["1", 0, 0] },
    { ...request, position: { 0: 0, 1: 0, 2: 0, length: 3 } },
    { ...request, fromId: "spoofed" },
  ]) expect(valid(invalid)).toBe(false);
});

test("solo map pings echo authoritative identity and a five-second deadline only to the sender", async () => {
  await start();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  expect(ada.command("map_ping", request).status).toBe("APPLIED");
  const ping = ada.take("map_ping");
  expect(ping).toEqual({
    id: expect.any(String), fromId: ada.id, fromName: "Ada", zoneId: WORLD_ID, position: request.position,
    durationMs: MAP_PING_DURATION_MS, expiresAt: h.now() + MAP_PING_DURATION_MS,
  });
  expect(bo.has("map_ping")).toBe(false);
  h.advance(MAP_PING_DURATION_MS);
  invite(ada, bo);
  expect(bo.has("map_ping")).toBe(false);
  ada.send("state_request", {});
  expect(ada.has("map_ping")).toBe(false);
});

test("map pings reach current same-zone party members but never outsiders, other zones or space", async () => {
  await start();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo"), cy = await h.newPlayer("Cy"), di = await h.newPlayer("Di");
  invite(ada, bo);
  invite(ada, cy);
  cy.command("travel", { to: { kind: "ZONE", id: YARD_ID } });
  expect(ada.command("map_ping", request).status).toBe("APPLIED");
  expect(bo.take("map_ping")).toEqual(ada.take("map_ping"));
  expect(cy.has("map_ping")).toBe(false);
  expect(di.has("map_ping")).toBe(false);
  bo.command("travel", { to: { kind: "SYSTEM", id: "SOL", region: "EARTH" } });
  h.advance(MAP_PING_COOLDOWN_MS);
  expect(ada.command("map_ping", request).status).toBe("APPLIED");
  ada.take("map_ping");
  expect(bo.has("map_ping")).toBe(false);
  cy.command("travel", { to: { kind: "ZONE", id: WORLD_ID } });
  expect(cy.has("map_ping")).toBe(false);
  h.advance(MAP_PING_COOLDOWN_MS);
  ada.command("map_ping", request);
  expect(cy.take("map_ping")).toEqual(ada.take("map_ping"));
  cy.command("party_leave", {});
  h.advance(MAP_PING_COOLDOWN_MS);
  ada.command("map_ping", request);
  expect(cy.has("map_ping")).toBe(false);
});

test("map pings reject forged zones and non-ground senders without broadcasting, and accept points off every floor", async () => {
  await start();
  const ada = await h.newPlayer("Ada");
  for (const invalid of [
    { ...request, zoneId: YARD_ID }, { ...request, zoneId: "UNKNOWN" },
    { ...request, position: [null, 0, 0] }, { ...request, fromId: "spoofed" },
  ]) expect(ada.command("map_ping", invalid).status).toBe("REJECTED");
  expect(ada.has("map_ping")).toBe(false);
  // The map's background, outside every room and doorway, is a valid place to point.
  expect(ada.command("map_ping", { zoneId: WORLD_ID, position: [999, 0, 999] }).status).toBe("APPLIED");
  expect(ada.take("map_ping").position).toEqual([999, 0, 999]);
  ada.command("travel", { to: { kind: "SYSTEM", id: "SOL", region: "EARTH" } });
  expect(ada.command("map_ping", request).reason).toBe("WRONG_SCENE");
  expect(ada.has("map_ping")).toBe(false);
});

test("map ping cooldown is independent of chat, exact at its boundary and retained through connection replacement", async () => {
  await start();
  const account = await h.register("Ada");
  const ada = h.connect(account.identity);
  expect(ada.command("map_ping", request).status).toBe("APPLIED");
  const first = ada.take("map_ping");
  expect(ada.command("chat_send", { channel: "GLOBAL", message: "Look here" }).status).toBe("APPLIED");
  expect(ada.command("map_ping", request).reason).toBe("RATE_LIMITED");
  const replacement = h.connect(account.identity);
  expect(replacement.has("map_ping")).toBe(false);
  expect(replacement.command("map_ping", request).reason).toBe("RATE_LIMITED");
  h.advance(MAP_PING_COOLDOWN_MS - 1);
  expect(replacement.command("map_ping", request).reason).toBe("RATE_LIMITED");
  h.advance(1);
  expect(replacement.command("map_ping", request).status).toBe("APPLIED");
  expect(replacement.take("map_ping").id).not.toBe(first.id);
  expect(replacement.has("map_ping")).toBe(false);
});

test("transferring senders cannot ping and transferring party recipients receive no marker", async () => {
  await start();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  invite(ada, bo);
  h.silence(`ZONE:${WORLD_ID}`);
  h.gateway.transfer(bo.id, { kind: "ZONE", id: YARD_ID }, { kind: "BEAM", padId: "PAD" });
  expect(ada.command("map_ping", request).status).toBe("APPLIED");
  expect(bo.has("map_ping")).toBe(false);
  expect(bo.command("map_ping", request).reason).toBe("TRANSFERRING");
});
