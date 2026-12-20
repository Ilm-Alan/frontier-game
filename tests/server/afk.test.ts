import { afterEach, expect, test } from "bun:test";
import { shard as plain } from "../harness/plain-shard";
import { startHarness, type Harness, type ScriptedClient } from "../harness";
import { startGame } from "../harness/game";
import { shardOf } from "../harness/zone";
import { DEFAULT_AWAY_REPLY, IDLE_LOGOUT_RETRY_MS } from "../../src/server/gateway/away";
import { AWAY_AFTER_MS, IDLE_LOGOUT_AFTER_MS, type Motion } from "../../src/shared/protocol/entities";
import { CONTENT } from "../../src/shared/content";

let h: Harness;
afterEach(() => h?.stop());
const start = () => startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
const SOL = { kind: "SYSTEM", id: "SOL", region: "EARTH" } as const;
const stand = (ada: ScriptedClient) => ada.sendMotion(ada.self!.motion);
const step = (motion: Motion, dx: number): Motion => ({ ...motion, position: [motion.position[0] + dx, motion.position[1], motion.position[2]], velocity: [dx, 0, 0] });
const afkOf = (viewer: ScriptedClient, id: string) => viewer.view.get(id)?.afk;
const states = (client: ScriptedClient) => client.all("afk_state");

test("movement and actions clear away, upkeep and an idle heartbeat do not", async () => {
  h = await start();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  const away = async () => {
    if (!states(ada).at(-1)?.afk) ada.command("afk", {});
    expect(afkOf(bo, ada.id)).toBe(true);
  };
  const cleared = () => {
    expect(states(ada).at(-1)?.afk).toBe(false);
    expect(afkOf(bo, ada.id)).toBe(false);
  };
  h.advance(200);
  stand(ada);
  await away();
  // The first sample after a placement, repeats of the last pose, the connection's own upkeep and the HUD's pad asks say nothing.
  stand(ada); stand(ada);
  ada.send("ping", { clientTime: 1 });
  ada.send("state_request", {});
  ada.send("navigation", {});
  h.advance(1000);
  expect(afkOf(bo, ada.id)).toBe(true);
  // Walking.
  ada.sendMotion(step(ada.self!.motion, 1));
  cleared();
  await away();
  // Turning on the spot.
  ada.sendMotion({ ...ada.self!.motion, orientation: [0, 0.38, 0, 0.92] });
  cleared();
  await away();
  // Input in the UI alone.
  expect(ada.command("present", {}).status).toBe("APPLIED");
  cleared();
  await away();
  // Any other action, a chat line or a command a shard answers.
  ada.command("chat_send", { channel: "LOCAL", message: "back" });
  cleared();
  await away();
  ada.command("travel", { to: SOL });
  expect(states(ada).at(-1)?.afk).toBe(false);
});

test("five quiet minutes put a captain away, and a heartbeat does not restart the quiet", async () => {
  h = await start();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  h.jump(AWAY_AFTER_MS - 2000);
  stand(ada);
  expect(states(ada)).toEqual([]);
  expect(afkOf(bo, ada.id)).toBeUndefined();
  h.advance(1000);
  expect(states(ada)).toEqual([]);
  h.advance(1000);
  expect(states(ada)).toEqual([{ afk: true, message: "" }]);
  expect(afkOf(bo, ada.id)).toBe(true);
  // Moving again ends it, and the quiet starts over from there.
  ada.sendMotion(step(ada.self!.motion, 1));
  expect(states(ada).at(-1)).toEqual({ afk: false, message: "" });
  h.jump(AWAY_AFTER_MS - 2000);
  expect(states(ada)).toHaveLength(2);
  h.advance(2000);
  expect(states(ada)).toHaveLength(3);
});

test("a whisper to an away captain is answered with their message once per sender and time away", async () => {
  h = await start();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo"), cy = await h.newPlayer("Cy");
  const whisper = (from: ScriptedClient, message: string) => {
    h.advance(750);
    expect(from.command("chat_send", { channel: "WHISPER", name: "Ada", message }).status).toBe("APPLIED");
  };
  const replies = (client: ScriptedClient) => client.all("chat_broadcast").filter((chat) => chat.fromId === ada.id);
  whisper(bo, "hello");
  expect(replies(bo)).toEqual([]);
  ada.command("afk", { message: "feeding the cat" });
  whisper(bo, "are you there");
  expect(replies(bo)).toEqual([{ channel: "WHISPER", message: "feeding the cat", fromId: ada.id, fromName: "Ada", toId: bo.id, toName: "Bo" }]);
  whisper(bo, "hello?");
  expect(replies(bo)).toHaveLength(1);
  // The whisper itself still reaches the captain, and nobody else hears the reply.
  expect(ada.all("chat_broadcast").filter((chat) => chat.fromId === bo.id).map((chat) => chat.message)).toEqual(["hello", "are you there", "hello?"]);
  expect(replies(cy)).toEqual([]);
  whisper(cy, "me too");
  expect(replies(cy)).toHaveLength(1);
  // /r from the sender now answers the captain.
  h.advance(750);
  expect(bo.command("chat_send", { channel: "WHISPER", message: "reply" }).status).toBe("APPLIED");
  expect(ada.all("chat_broadcast").at(-1)).toMatchObject({ fromId: bo.id, message: "reply" });
  // A new time away answers everyone again, with the default when no message was given.
  ada.command("afk", {});
  ada.command("afk", {});
  whisper(bo, "back yet?");
  expect(replies(bo).at(-1)!.message).toBe(DEFAULT_AWAY_REPLY);
  expect(replies(bo)).toHaveLength(2);
});

test("an idle captain is logged out after half an hour away, never in combat", async () => {
  h = await startGame();
  const zone = shardOf(h);
  const ada = await h.newPlayer("Ada");
  ada.command("afk", {});
  h.jump(IDLE_LOGOUT_AFTER_MS - 2000);
  expect(ada.has("logout")).toBe(false);
  // The half hour is reached in a fight: the shard refuses, and the captain stays.
  const enemy = zone.encounters.spawnDev("afk-fight", "WELDING_DRONE", CONTENT.enemies.WELDING_DRONE!.levels[0], [0, 0, -30], 0, h.now());
  zone.encounters.engage(enemy, ada.id, h.now());
  h.clock += 2000;
  h.gateway.tick(h.now(), () => new Set());
  h.clock += IDLE_LOGOUT_RETRY_MS * 2;
  h.gateway.tick(h.now(), () => new Set());
  expect(ada.has("logout")).toBe(false);
  expect(ada.has("logout_ready")).toBe(false);
  expect(ada.closed).toBeNull();
  // Once the fight is over the next ask begins the normal countdown, which runs out into the ordinary logout.
  zone.encounters.clearDev("afk-fight");
  h.advance(IDLE_LOGOUT_RETRY_MS);
  const countdown = ada.take("logout");
  expect(countdown.endsAt).not.toBeNull();
  expect(ada.has("logout_ready")).toBe(false);
  h.advance(countdown.endsAt! - h.now());
  expect(ada.has("logout_ready")).toBe(true);
});

test("coming back during the countdown stops the idle logout", async () => {
  h = await start();
  const ada = await h.newPlayer("Ada");
  ada.command("afk", {});
  h.jump(IDLE_LOGOUT_AFTER_MS);
  h.advance(IDLE_LOGOUT_RETRY_MS);
  expect(ada.take("logout").endsAt).not.toBeNull();
  expect(ada.command("chat_send", { channel: "GLOBAL", message: "still here" }).status).toBe("APPLIED");
  expect(ada.all("logout").at(-1)).toEqual({ endsAt: null });
  h.advance(60_000);
  expect(ada.has("logout_ready")).toBe(false);
  expect(states(ada).at(-1)?.afk).toBe(false);
});
