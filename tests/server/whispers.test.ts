import { afterEach, expect, test } from "bun:test";
import { shard as plain } from "../harness/plain-shard";
import { startHarness, type Harness } from "../harness";

let h: Harness;
afterEach(() => h?.stop());

test("whispers match names without case and reach only the sender and recipient", async () => {
  h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
  const ada = await h.newPlayer("Ada");
  const bo = await h.newPlayer("Bo");
  const cy = await h.newPlayer("Cy");
  expect(ada.command("chat_send", { channel: "WHISPER", name: "bO", message: "  hello\u0007 " }).status).toBe("APPLIED");
  const line = bo.take("chat_broadcast");
  expect(line).toMatchObject({ channel: "WHISPER", message: "hello", fromId: ada.id, toId: bo.id, toName: "Bo" });
  expect(ada.take("chat_broadcast")).toEqual(line);
  expect(cy.has("chat_broadcast")).toBe(false);
  expect(ada.command("chat_send", { channel: "GLOBAL", message: "soon" }).reason).toBe("RATE_LIMITED");
  h.advance(750);
  expect(ada.command("chat_send", { channel: "LOCAL", message: "nearby" }).status).toBe("APPLIED");
  expect(ada.command("chat_send", { channel: "WHISPER", name: "Bo", message: "soon" }).reason).toBe("RATE_LIMITED");
});

test("reply follows the last incoming whisper across shard transfers, not an outgoing target", async () => {
  h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
  const ada = await h.newPlayer("Ada");
  const bo = await h.newPlayer("Bo");
  const cy = await h.newPlayer("Cy");
  bo.command("travel", { to: { kind: "SYSTEM", id: "SOL", region: "EARTH" } });
  expect(bo.session!.shard.kind).toBe("SYSTEM");
  expect(ada.command("chat_send", { channel: "WHISPER", name: "Bo", message: "ground to space" }).status).toBe("APPLIED");
  expect(bo.take("chat_broadcast").fromId).toBe(ada.id);
  bo.command("chat_send", { channel: "WHISPER", name: "Cy", message: "outgoing" });
  h.advance(750);
  expect(bo.command("chat_send", { channel: "WHISPER", message: "reply" }).status).toBe("APPLIED");
  expect(ada.all("chat_broadcast").at(-1)).toMatchObject({ fromId: bo.id, toId: ada.id, message: "reply" });
  expect(cy.all("chat_broadcast")).toHaveLength(1);
  ada.command("travel", { to: { kind: "SYSTEM", id: "SOL", region: "EARTH" } });
  expect(ada.command("chat_send", { channel: "WHISPER", message: "reply after transfer" }).status).toBe("APPLIED");
  expect(bo.all("chat_broadcast").at(-1)).toMatchObject({ fromId: ada.id, toId: bo.id });
  cy.command("chat_send", { channel: "WHISPER", name: "Ada", message: "latest" });
  h.advance(750);
  ada.command("chat_send", { channel: "WHISPER", message: "new reply" });
  expect(cy.all("chat_broadcast").at(-1)).toMatchObject({ fromId: ada.id, toId: cy.id });
});

test("unknown, offline and absent reply targets refuse without a line; whisper validation uses chat limits", async () => {
  h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
  const ada = await h.newPlayer("Ada");
  const bo = await h.newPlayer("Bo");
  expect(ada.command("chat_send", { channel: "WHISPER", message: "reply" }).reason).toBe("INVALID_TARGET");
  expect(ada.command("chat_send", { channel: "WHISPER", name: "Unknown", message: "hello" }).reason).toBe("INVALID_TARGET");
  expect(ada.command("chat_send", { channel: "WHISPER", name: "Bo", message: "x".repeat(281) }).reason).toBe("INVALID_INPUT");
  expect(ada.command("chat_send", { channel: "WHISPER", name: "Bo", message: "\u0007 " }).reason).toBe("INVALID_INPUT");
  expect(ada.command("chat_send", { channel: "WHISPER", name: "Bo", message: "hello", extra: true }).reason).toBe("INVALID_INPUT");
  expect(ada.has("chat_broadcast")).toBe(false);
  expect(bo.has("chat_broadcast")).toBe(false);
  bo.command("chat_send", { channel: "WHISPER", name: "Ada", message: "x".repeat(280) });
  expect(ada.take("chat_broadcast").message).toHaveLength(280);
  bo.close();
  expect(ada.command("chat_send", { channel: "WHISPER", name: "Bo", message: "offline" }).reason).toBe("INVALID_TARGET");
  expect(ada.command("chat_send", { channel: "WHISPER", message: "offline reply" }).reason).toBe("INVALID_TARGET");
  expect(ada.has("chat_broadcast")).toBe(false);
});
