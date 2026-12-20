import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startHarness, type Harness } from "../harness";
import { shard as plain } from "../harness/plain-shard";

let h: Harness | undefined;
let directory = "";
afterEach(async () => { await h?.stop(); h = undefined; if (directory) rmSync(directory, { recursive: true, force: true }); directory = ""; });

test("mutes suppress every channel server-side without revealing the preference to the sender", async () => {
  h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo"), cy = await h.newPlayer("Cy");
  for (const peer of [bo, cy]) {
    ada.command("party_invite", { targetId: peer.id });
    peer.command("party_accept", { inviteId: peer.take("party_invite_received").inviteId });
  }
  for (const peer of [ada, bo, cy]) peer.drain();
  expect(bo.command("mute_add", { name: "aDA" }).status).toBe("APPLIED");
  expect(bo.take("mutes_sync").muted).toEqual([{ id: ada.id, name: "Ada" }]);
  expect(ada.has("mutes_sync")).toBe(false);
  for (const channel of ["LOCAL", "PARTY", "GLOBAL", "WHISPER"] as const) {
    h.advance(750);
    expect(ada.command("chat_send", { channel, message: `quiet ${channel}`, ...(channel === "WHISPER" ? { name: "Bo" } : {}) }).status).toBe("APPLIED");
    expect(ada.take("chat_broadcast").message).toBe(`quiet ${channel}`);
    expect(bo.has("chat_broadcast")).toBe(false);
    if (channel !== "WHISPER") expect(cy.take("chat_broadcast").message).toBe(`quiet ${channel}`);
  }
  expect(bo.command("chat_send", { channel: "WHISPER", message: "reply" }).reason).toBe("INVALID_TARGET");
  bo.command("travel", { to: { kind: "SYSTEM", id: "SOL", region: "EARTH" } });
  h.advance(750);
  ada.command("chat_send", { channel: "GLOBAL", message: "still muted across shards" });
  expect(bo.has("chat_broadcast")).toBe(false);
  expect(bo.command("mute_remove", { targetId: ada.id }).status).toBe("APPLIED");
  h.advance(750);
  ada.command("chat_send", { channel: "WHISPER", name: "Bo", message: "audible again" });
  expect(bo.take("chat_broadcast").message).toBe("audible again");
});

test("account mute preferences survive reconnect and a server restart; malformed or self targets refuse", async () => {
  directory = mkdtempSync(join(tmpdir(), "frontier-mutes-"));
  const database = `${directory}/game.sqlite`;
  h = await startHarness({ database, modules: { ZONE: plain, SYSTEM: plain } });
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  expect(bo.command("mute_add", { targetId: ada.id }).status).toBe("APPLIED");
  expect(bo.command("mute_add", { name: "Bo" }).reason).toBe("INVALID_TARGET");
  expect(bo.command("mute_add", { name: "Missing" }).reason).toBe("NO_SUCH_CAPTAIN");
  expect(bo.command("mute_add", { name: "Ada", targetId: ada.id }).reason).toBe("INVALID_INPUT");
  const boIdentity = (await h.login("player_bo")).identity;
  const reconnect = h.connect(boIdentity);
  expect(reconnect.take("mutes_sync").muted).toEqual([{ id: ada.id, name: "Ada" }]);
  await h.stop();
  h = await startHarness({ database, modules: { ZONE: plain, SYSTEM: plain } });
  const again = h.connect((await h.login("player_bo")).identity);
  const sender = h.connect((await h.login("player_ada")).identity);
  expect(again.take("mutes_sync").muted).toEqual([{ id: ada.id, name: "Ada" }]);
  sender.command("chat_send", { channel: "GLOBAL", message: "persisted mute" });
  expect(again.has("chat_broadcast")).toBe(false);
  expect(again.command("mute_remove", { name: "ADA" }).status).toBe("APPLIED");
  expect(again.all("mutes_sync").at(-1)!.muted).toEqual([]);
});
