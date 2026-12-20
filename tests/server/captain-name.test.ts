import { afterEach, describe, expect, test } from "bun:test";
import { AuthError } from "../../src/server/gateway/accounts";
import { CAPTAIN_NAME, captainName, captainNameKey } from "../../src/shared/captain-name";
import { startHarness, type Harness } from "../harness";
import { shard as plain } from "../harness/plain-shard";

let h: Harness;
afterEach(() => h?.stop());

const validNames = ["Al", "Mara", "Élodie", "李明", "Мария", "عائشة", "अनन्या", "𐐀𐐩"];
const invalidNames: unknown[] = [
  null, undefined, 12, {}, "", " ", "A", "Mara O'Neill", "Anne-Marie", "O’Neill", "李 明", "'Ada", "Ada'", "-Ada", "Ada  Bo",
  "Ada1", "Ada_Bo", "Ada.Bo", 'Ada"Bo', "Ada\tBo", "Ada\nBo", "\nAda", "Ada\r", "Ada\u0000",
  "Ada\u0085", "Ada\u200d", "Ada\u202e", "Ada\u00a0Bo", "\u0301Ada", "Ada🚀", "A".repeat(CAPTAIN_NAME.max + 1),
];

describe("the shared captain naming rule", () => {
  test("accepts every script's letters as one word, trimmed NFC and Unicode code-point bounds", () => {
    for (const name of validNames) expect(captainName(name)).toBe(name);
    expect(captainName("  E\u0301lodie  ")).toBe("Élodie");
    expect(captainName("\u00a0李明\u00a0")).toBe("李明");
    expect(captainName("𐐀".repeat(CAPTAIN_NAME.max))).toBe("𐐀" + "𐐨".repeat(CAPTAIN_NAME.max - 1));
    expect(captainName("𐐀".repeat(CAPTAIN_NAME.max + 1))).toBeNull();
    expect(captainName("A".repeat(CAPTAIN_NAME.max))).toBe("A" + "a".repeat(CAPTAIN_NAME.max - 1));
    // Length is checked after NFC, not before: this is one letter, not two characters.
    expect(captainName("E\u0301")).toBeNull();
    for (const value of invalidNames) expect(captainName(value), JSON.stringify(value)).toBeNull();
  });

  test("keys use full default Unicode folding rather than lowercase or locale-specific casing", () => {
    for (const [a, b] of [
      [" Élodie ", "E\u0301LODIE"], ["Straße", "STRASSE"], ["ẞara", "ssara"], ["ΟΣ", "ος"],
      ["ᎠᎡ", "ꭰꭱ"], ["𐐀𐐁", "𐐨𐐩"], ["ﬃa", "FFIA"], ["İa", "i\u0307a"],
    ]) expect(captainNameKey(a!)).toBe(captainNameKey(b!));
    expect(captainNameKey("Ia")).not.toBe(captainNameKey("ıa"));
    expect(captainNameKey("Élodie")).not.toBe(captainNameKey("Elodie"));
  });
});

test("accounts preserve trimmed NFC display names and enforce canonical/full-fold uniqueness", async () => {
  h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
  const { identity } = await h.register("  E\u0301lodie  ", { username: "captain_first" });
  expect(identity.name).toBe("Élodie");
  expect(h.db.query("SELECT name, name_key FROM characters WHERE id = ?").get(identity.characterId))
    .toEqual({ name: "Élodie", name_key: captainNameKey("Élodie") });
  expect(await h.register("ÉLODIE", { username: "captain_second" }).catch(error => error)).toEqual(new AuthError("NAME_TAKEN", 409));
  await h.register("Straße", { username: "captain_third" });
  expect(await h.register("STRASSE", { username: "captain_fourth" }).catch(error => error)).toEqual(new AuthError("NAME_TAKEN", 409));
  expect(await h.register("\nAda", { username: "captain_invalid" }).catch(error => error)).toEqual(new AuthError("INVALID_NAME"));
  expect(h.db.query("SELECT COUNT(*) AS n FROM characters").get()).toEqual({ n: 2 });
});

test("friends, party and whispers resolve canonical/full-fold names", async () => {
  h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
  const ada = await h.newPlayer("Ada"), target = await h.newPlayer("Élostraße", { username: "captain_target" });
  const name = "  E\u0301LOSTRASSE  ";
  expect(ada.command("friend_request", { name }).status).toBe("APPLIED");
  expect(target.command("friend_accept", { targetId: ada.id }).status).toBe("APPLIED");
  expect(ada.all("friends_sync").at(-1)!.friends).toContainEqual(expect.objectContaining({ id: target.id, name: "Élostraße" }));
  expect(ada.command("party_invite", { name: "Nobody" }).reason).toBe("NO_SUCH_CAPTAIN");
  expect(ada.command("party_invite", { name }).status).toBe("APPLIED");
  const invite = target.take("party_invite_received");
  expect(target.command("party_accept", { inviteId: invite.inviteId }).status).toBe("APPLIED");
  expect(ada.command("chat_send", { channel: "WHISPER", name, message: "hello" }).status).toBe("APPLIED");
  expect(target.take("chat_broadcast")).toMatchObject({ fromId: ada.id, toId: target.id, toName: "Élostraße", message: "hello" });
});

