import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shard as plain } from "../harness/plain-shard";
import { startHarness, type Harness, type ScriptedClient } from "../harness";
import { FRIENDS_CAP } from "../../src/shared/protocol/entities";
import { friendOf } from "../../src/server/shard/store";

let h: Harness | undefined;
let directory = "";
afterEach(async () => { await h?.stop(); h = undefined; if (directory) rmSync(directory, { recursive: true, force: true }); directory = ""; });
const start = (database?: string) => startHarness({ database, modules: { ZONE: plain, SYSTEM: plain } });
const ZONE = { kind: "ZONE", id: "FARADAY_STATION" } as const, SOL = { kind: "SYSTEM", id: "SOL", region: "EARTH" } as const;
const latest = (client: ScriptedClient) => client.all("friends_sync").at(-1)!;

test("a request exposes no presence until the target accepts; repeated or already-granted requests refuse and never auto-accept", async () => {
  h = await start();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo"), cy = await h.newPlayer("Cy");
  const asked = ada.all("friends_sync").length;
  expect(ada.command("friend_request", { name: "bo" }).status).toBe("APPLIED");
  expect(ada.all("friends_sync")).toHaveLength(asked);
  expect(latest(bo)).toEqual({ friends: [], incoming: [{ id: ada.id, name: "Ada", expiresAt: h.clock + 60_000 }] });
  expect(ada.command("friend_request", { name: "Bo" }).reason).toBe("FRIEND_ALREADY_REQUESTED");
  expect(cy.command("friend_accept", { targetId: ada.id }).reason).toBe("INVALID_TARGET");
  expect(ada.command("friend_accept", { targetId: bo.id }).reason).toBe("INVALID_TARGET");
  expect(bo.command("friend_accept", { targetId: ada.id }).status).toBe("APPLIED");
  expect(latest(ada)).toEqual({ friends: [{ id: bo.id, name: "Bo", level: 1, online: true, shard: ZONE }], incoming: [] });
  expect(latest(bo).friends).toEqual([{ id: ada.id, name: "Ada", level: 1, online: true, shard: ZONE }]);
  expect(friendOf(h.db, ada.id, bo.id)).toBe(true);
  expect(ada.command("friend_request", { name: "Bo" }).reason).toBe("ALREADY_FRIENDS");
});

test("an unanswered request lapses after a minute and cannot be accepted", async () => {
  h = await start();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  ada.command("friend_request", { name: "Bo" });
  h.advance(59_000);
  expect(latest(bo).incoming).toHaveLength(1);
  h.advance(1_100);
  expect(latest(bo).incoming).toEqual([]);
  expect(bo.command("friend_accept", { targetId: ada.id }).reason).toBe("INVALID_TARGET");
  expect(friendOf(h.db, ada.id, bo.id)).toBe(false);
  // The captain may ask again once it has lapsed.
  expect(ada.command("friend_request", { name: "Bo" }).status).toBe("APPLIED");
  expect(latest(bo).incoming).toHaveLength(1);
});

test("two captains asking each other become friends without either accepting", async () => {
  h = await start();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  ada.command("friend_request", { name: "Bo" });
  expect(bo.command("friend_request", { name: "Ada" }).status).toBe("APPLIED");
  expect(friendOf(h.db, ada.id, bo.id)).toBe(true);
  expect(latest(ada)).toEqual({ friends: [{ id: bo.id, name: "Bo", level: 1, online: true, shard: ZONE }], incoming: [] });
  expect(latest(bo)).toEqual({ friends: [{ id: ada.id, name: "Ada", level: 1, online: true, shard: ZONE }], incoming: [] });
  expect(bo.command("friend_accept", { targetId: ada.id }).reason).toBe("INVALID_TARGET");
});

test("only the target can decline; declining creates no friendship or location access", async () => {
  h = await start();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo"), cy = await h.newPlayer("Cy");
  ada.command("friend_request", { name: "Bo" });
  expect(cy.command("friend_decline", { targetId: ada.id }).reason).toBe("INVALID_TARGET");
  expect(bo.command("friend_decline", { targetId: ada.id }).status).toBe("APPLIED");
  expect(latest(bo)).toEqual({ friends: [], incoming: [] });
  expect(friendOf(h.db, ada.id, bo.id)).toBe(false);
  expect(bo.command("friend_accept", { targetId: ada.id }).reason).toBe("INVALID_TARGET");
});

test("a request waits for a captain who logs in within the minute; mutual friendships survive reconnect and server restart", async () => {
  directory = mkdtempSync(join(tmpdir(), "frontier-friends-"));
  const database = `${directory}/game.sqlite`;
  h = await start(database);
  const ada = await h.newPlayer("Ada"), target = await h.register("Bo");
  ada.command("friend_request", { name: "Bo" });
  const bo = h.connect(target.identity);
  expect(latest(bo).incoming).toEqual([{ id: ada.id, name: "Ada", expiresAt: h.clock + 60_000 }]);
  expect(latest(bo).friends).toEqual([]);
  expect(bo.command("friend_accept", { targetId: ada.id }).status).toBe("APPLIED");
  expect(latest(bo).friends).toEqual([{ id: ada.id, name: "Ada", level: 1, online: true, shard: ZONE }]);
  bo.close();
  const again = h.connect(target.identity);
  expect(latest(again).friends[0]?.id).toBe(ada.id);
  await h.stop(); h = await start(database);
  const returned = h.connect((await h.login("player_ada")).identity);
  expect(latest(returned).friends).toEqual([{ id: target.identity.characterId, name: "Bo", level: 1, online: false, shard: null }]);
});

test("only mutual friends receive presence, and removing friendship removes it for both", async () => {
  h = await start();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  ada.command("friend_request", { name: "Bo" }); ada.drain();
  bo.command("travel", { to: SOL });
  expect(ada.has("friends_sync")).toBe(false);
  bo.command("friend_accept", { targetId: ada.id });
  expect(latest(ada).friends[0]).toMatchObject({ online: true, shard: SOL });
  bo.command("travel", { to: ZONE });
  expect(latest(ada).friends[0]).toMatchObject({ online: true, shard: ZONE });
  bo.close();
  expect(latest(ada).friends[0]).toMatchObject({ online: false, shard: null });
  const again = h.connect((await h.login("player_bo")).identity);
  expect(ada.command("friend_remove", { targetId: bo.id }).status).toBe("APPLIED");
  expect(latest(ada).friends).toEqual([]); expect(latest(again).friends).toEqual([]);
  ada.drain(); again.close(); expect(ada.has("friends_sync")).toBe(false);
  expect(ada.command("friend_remove", { targetId: bo.id }).status).toBe("APPLIED");
});

test("friendship acceptance rolls both writes back on failure and keeps the request", async () => {
  h = await start();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  ada.command("friend_request", { name: "Bo" });
  h.db.exec(`CREATE TRIGGER refuse_friend BEFORE INSERT ON friends WHEN NEW.character_id = '${ada.id}' BEGIN SELECT RAISE(ABORT, 'FRIEND_WRITE_FAILED'); END`);
  expect(bo.command("friend_accept", { targetId: ada.id }).status).toBe("REJECTED");
  expect(h.db.query("SELECT * FROM friends").all()).toEqual([]);
  expect(latest(bo).friends).toEqual([]);
  h.db.exec("DROP TRIGGER refuse_friend");
  expect(bo.command("friend_accept", { targetId: ada.id }).status).toBe("APPLIED");
});

test("unilateral rows never expose presence or authorize boarding", async () => {
  h = await start();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  h.db.query("INSERT INTO friends VALUES (?, ?)").run(ada.id, bo.id);
  expect(h.gateway.friends.list(ada.id)).toEqual([]);
  expect(friendOf(h.db, ada.id, bo.id)).toBe(false);
  expect(friendOf(h.db, bo.id, ada.id)).toBe(false);
  ada.drain(); bo.command("travel", { to: SOL }); expect(ada.has("friends_sync")).toBe(false);
});

test("unknown, self and malformed requests refuse; both sides' friend caps are checked at acceptance", async () => {
  h = await start();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  expect(ada.command("friend_request", { name: "Nobody" }).reason).toBe("NO_SUCH_CAPTAIN");
  expect(ada.command("friend_request", { name: "ada" }).reason).toBe("FRIEND_SELF");
  expect(ada.command("friend_request", { name: "B0" }).reason).toBe("INVALID_INPUT");
  ada.command("friend_request", { name: "Bo" });
  const letters = "abcdefghijklmnopqrstuvwxyz";
  const add = h.db.query("INSERT INTO friends VALUES (?, ?)");
  for (let i = 0; i < FRIENDS_CAP; i++) {
    const pal = await h.register(`Pal${letters[Math.floor(i / 26)]}${letters[i % 26]}`);
    add.run(bo.id, pal.identity.characterId); add.run(pal.identity.characterId, bo.id);
  }
  expect(bo.command("friend_accept", { targetId: ada.id }).reason).toBe("FRIENDS_FULL");
  expect(friendOf(h.db, ada.id, bo.id)).toBe(false);
  expect(latest(bo).incoming).toEqual([{ id: ada.id, name: "Ada", expiresAt: expect.any(Number) }]);
  expect(bo.command("friend_request", { name: "Ada" }).reason).toBe("FRIENDS_FULL");
});
