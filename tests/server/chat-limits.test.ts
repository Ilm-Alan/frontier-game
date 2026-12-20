import { afterEach, expect, test } from "bun:test";
import { startHarness, type Harness } from "../harness";
import { shard as plain } from "../harness/plain-shard";

let h: Harness;
afterEach(() => h?.stop());
const start = () => startHarness({ modules: { ZONE: plain, SYSTEM: plain } });

test("chat shares a 300 ms cooldown across channels; refusals do not extend it", async () => {
  h = await start();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  expect(ada.command("chat_send", { channel: "LOCAL", message: "first" }).status).toBe("APPLIED");
  h.advance(299);
  expect(ada.command("chat_send", { channel: "GLOBAL", message: "early" }).reason).toBe("RATE_LIMITED");
  h.advance(1);
  expect(ada.command("chat_send", { channel: "WHISPER", name: "Bo", message: "ready" }).status).toBe("APPLIED");
  expect(bo.all("chat_broadcast").map(line => line.message)).toEqual(["first", "ready"]);
});

test("61st message times out all chat for 60 seconds across transfers and reconnects", async () => {
  h = await start();
  const account = await h.register("Ada");
  let ada = h.connect(account.identity);
  const bo = await h.newPlayer("Bo");
  ada.command("party_invite", { targetId: bo.id });
  bo.command("party_accept", { inviteId: bo.take("party_invite_received").inviteId });
  h.advance(50_000); // Fill the rolling window across a wall-minute boundary.
  const channels = ["LOCAL", "GLOBAL", "PARTY", "WHISPER"] as const;
  for (let i = 0; i < 60; i++) {
    const channel = channels[i % channels.length]!;
    expect(ada.command("chat_send", { channel, message: `line ${i}`, ...(channel === "WHISPER" ? { name: "Bo" } : {}) }).status).toBe("APPLIED");
    h.advance(300);
  }
  // Replacing a live connection must not reset the rolling count.
  ada = h.connect(account.identity);
  expect(ada.command("chat_send", { channel: "GLOBAL", message: "over limit" }).reason).toBe("CHAT_TIMEOUT");
  expect(bo.all("chat_broadcast").at(-1)!.message).toBe("line 59");
  expect(bo.command("chat_send", { channel: "WHISPER", name: "Ada", message: "still receiving" }).status).toBe("APPLIED");
  expect(ada.take("chat_broadcast").message).toBe("still receiving");
  expect(ada.command("travel", { to: { kind: "SYSTEM", id: "SOL", region: "EARTH" } }).status).toBe("APPLIED");
  for (const channel of channels)
    expect(ada.command("chat_send", { channel, message: "blocked", ...(channel === "WHISPER" ? { name: "Bo" } : {}) }).reason).toBe("CHAT_TIMEOUT");
  ada.close();
  ada = h.connect(account.identity);
  h.advance(59_999);
  expect(ada.command("chat_send", { channel: "GLOBAL", message: "not yet" }).reason).toBe("CHAT_TIMEOUT");
  h.advance(1);
  expect(ada.command("chat_send", { channel: "GLOBAL", message: "back" }).status).toBe("APPLIED");
  expect(bo.all("chat_broadcast").at(-1)!.message).toBe("back");
});

test("rolling minute expires each message at its exact boundary", async () => {
  h = await start();
  const ada = await h.newPlayer("Ada");
  const startAt = h.now();
  for (let i = 0; i < 60; i++) {
    expect(ada.command("chat_send", { channel: "GLOBAL", message: `line ${i}` }).status).toBe("APPLIED");
    h.advance(300);
  }
  h.advance(startAt + 60_000 - h.now());
  expect(ada.command("chat_send", { channel: "GLOBAL", message: "oldest expired" }).status).toBe("APPLIED");
  h.advance(300);
  expect(ada.command("chat_send", { channel: "GLOBAL", message: "next expired" }).status).toBe("APPLIED");
});

test("invalid targets, missing parties and rapid refusals do not consume the minute budget", async () => {
  h = await start();
  const ada = await h.newPlayer("Ada");
  for (let i = 0; i < 60; i++) {
    expect(ada.command("chat_send", { channel: "WHISPER", name: "Unknown", message: "no target" }).reason).toBe("INVALID_TARGET");
    expect(ada.command("chat_send", { channel: "PARTY", message: "no party" }).reason).toBe("NOT_IN_PARTY");
    expect(ada.command("chat_send", { channel: "LOCAL", message: `line ${i}` }).status).toBe("APPLIED");
    expect(ada.command("chat_send", { channel: "GLOBAL", message: "too soon" }).reason).toBe("RATE_LIMITED");
    h.advance(300);
  }
  expect(ada.command("chat_send", { channel: "GLOBAL", message: "over limit" }).reason).toBe("CHAT_TIMEOUT");
});
