import { afterEach, expect, test, vi } from "bun:test";
import { countItem } from "../../src/shared/loadout";
import { vendorStock } from "../../src/shared/vendors";
import { walkSample } from "../../src/shared/protocol/entities";
import { shard as plain, type PlainShard } from "../harness/plain-shard";
import { startGame } from "../harness/game";
import { startHarness, type Harness, type ScriptedClient } from "../harness";
import { npcAt, shardOf, standAt } from "../harness/zone";

let h: Harness;
afterEach(() => h?.stop());

const MESSAGES_PER_SECOND = 60, MESSAGE_BURST = 300;
const pings = (client: ScriptedClient, count: number) => { for (let i = 0; i < count; i++) client.send("ping", { clientTime: 0 }); };

test("a link stalled for five seconds hands over its paced sends at once and the connection stays, then goes on at its pace", async () => {
  h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
  const ada = await h.newPlayer("Ada");
  // The client paces forty a second after a burst of four.
  pings(ada, 5 * 40 + 4);
  for (let second = 0; second < 5; second++) {
    h.advance(1000);
    pings(ada, 40);
  }
  expect(ada.closed).toBeNull();
});

test("a connection that spends its banked allowance and then sends more than sixty messages a second is dropped; others are untouched", async () => {
  h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  // A full allowance, whatever signing in spent.
  h.advance(MESSAGE_BURST / MESSAGES_PER_SECOND * 1000);
  pings(ada, MESSAGE_BURST);
  expect(ada.closed).toBeNull();
  h.advance(1000);
  pings(ada, MESSAGES_PER_SECOND);
  expect(ada.closed).toBeNull();
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    pings(ada, 1);
    // The line it logs says what it counted since the allowance was full, and how long those took to handle and to send.
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/reason=RATE_LIMIT messages=361 handledMs=1000 sentMs=\d+ ops=ping:360$/));
  } finally { log.mockRestore(); }
  expect(ada.closed?.reason).toBe("PROTOCOL_ERROR");
  expect(h.gateway.who().filter(client => client.online).map(client => client.name)).toEqual(["Bo"]);
  expect(bo.closed).toBeNull();
  // Dropping the connection does not ban the captain: they come back.
  const { identity } = await h.login("player_ada");
  expect(h.connect(identity).take("session_ready").player.id).toBe(ada.id);
});

test("a sent message cannot be replayed: its seq, or any older one, is refused and does nothing", async () => {
  h = await startGame();
  const ada = await h.newPlayer("Ada"), c = shardOf(h).players.get(ada.id)!.c;
  standAt(h, ada, npcAt("FARADAY_STORES_KEEPER"));
  c.credits = 1000;
  const itemId = vendorStock("QUARTERMASTER").find(item => item !== "SHIELD_JOLT")!, d = { vendorId: "QUARTERMASTER", itemId, count: 1 };
  const buy = ada.send("vendor_buy", d);
  expect(ada.take("command_result", result => result.ack === buy).status).toBe("APPLIED");
  const credits = c.credits, owned = countItem(c, itemId);
  expect(credits).toBeLessThan(1000);
  const resend = (seq: number) => {
    ada.transport.send(JSON.stringify({ op: "vendor_buy", seq, t: h.now(), d }));
    return ada.take("command_result", result => result.ack === seq);
  };
  expect(resend(buy)).toMatchObject({ status: "REJECTED", reason: "INVALID_INPUT" });
  expect(resend(buy - 1)).toMatchObject({ status: "REJECTED", reason: "INVALID_INPUT" });
  expect([c.credits, countItem(c, itemId)]).toEqual([credits, owned]);
  // A forward jump is fine and moves the floor with it.
  expect(resend(buy + 5).status).toBe("APPLIED");
  expect(countItem(c, itemId)).toBe(owned + 1);
  expect(resend(buy + 3)).toMatchObject({ status: "REJECTED", reason: "INVALID_INPUT" });
  expect(countItem(c, itemId)).toBe(owned + 1);
});

test.each([
  ["PARSE", "{"],
  ["ENVELOPE", "{}"],
] as const)("protocol disconnect logs and delivers %s", async (detail, wire) => {
  h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
  const ada = await h.newPlayer("Ada"), log = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    ada.transport.send(wire);
    expect(ada.take("disconnect")).toMatchObject({ reason: "PROTOCOL_ERROR", detail });
    expect(log).toHaveBeenCalledWith(expect.stringContaining(`reason=${detail}`));
  } finally { log.mockRestore(); }
});

test("clock acknowledgements subtract their validated queue delay and ground history bounds action time", async () => {
  h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
  const { identity } = await h.register("Ada");
  const client = h.gateway.open({ send() {}, close() {} }, identity, true);
  let seq = 0;
  const send = (op: string, d: unknown, t: number) => h.gateway.message(client, JSON.stringify({ op, d, t, seq: ++seq }));
  send("ping", { clientTime: 500 }, 500);
  const probeId = client.probeId;
  h.advance(240);
  send("clock_ack", { probeId, queuedMs: 200 }, 520);
  expect(client.clockOffset).toBe(500);
  expect(client.latency).toBe(20);
  send("ping", { clientTime: 740 }, 740);
  h.advance(20);
  send("clock_ack", { probeId: client.probeId, queuedMs: 21 }, 750);
  expect(client.clockOffset).toBe(500);
  send("clock_ack", { probeId: client.probeId, queuedMs: -1 }, 750);
  expect(client.clockOffset).toBe(500);
  const player = h.shard<PlainShard>("ZONE:FARADAY_STATION").players.get(identity.characterId)!;
  const motion = walkSample(player.entity.motion);
  send("motion_update", { contextId: player.contextId, motion }, 1_000_000);
  expect(player.motionSentAt).toBe(h.now());
  send("motion_update", { contextId: player.contextId, motion }, -1_000_000);
  expect(player.motionSentAt).toBe(h.now() - 250);
});
