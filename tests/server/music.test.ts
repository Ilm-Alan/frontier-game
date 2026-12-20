import { afterEach, expect, test } from "bun:test";
import { EARTH } from "../harness/system";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PLAYLISTS } from "../../src/shared/audio-content";
import { grantShip } from "../../src/server/system/ships";
import { startGame } from "../harness/game";
import { shardOf } from "../harness/zone";
import type { Harness } from "../harness";

let h: Harness | undefined;
let dir: string | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});
async function aboard(name: string) {
  const client = await h!.newPlayer(name);
  const shipId = grantShip(h!.db, client.id);
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  return { client, shipId };
}

test("only a reported track belonging to the captain's current world location unlocks", async () => {
  h = await startGame();
  const ada = await h.newPlayer("Ada");
  const c = shardOf(h).players.get(ada.id)!.c;
  expect(c.music.unlocked.size).toBe(0);
  expect(ada.command("music_heard", { trackId: "music_helm_journey" })).toMatchObject({ status: "REJECTED", reason: "INVALID" });
  expect(ada.command("music_heard", { trackId: "music_menu_anthem" })).toMatchObject({ status: "REJECTED", reason: "INVALID" });
  const trackId = PLAYLISTS.FARADAY[0]!;
  expect(ada.command("music_heard", { trackId }).status).toBe("APPLIED");
  expect(ada.take("character_update", update => !!update.music).music).toEqual({ unlocked: [trackId] });
  ada.drain();
  expect(ada.command("music_heard", { trackId }).status).toBe("APPLIED");
  expect(ada.has("character_update", update => !!update.music)).toBe(false);
  expect([...c.music.unlocked]).toEqual([trackId]);
  const bo = await h.newPlayer("Bo");
  expect(shardOf(h).players.get(bo.id)!.c.music.unlocked.size).toBe(0);
});

test("heard collection survives shard transfers and disk restarts without a server-selected track", async () => {
  dir = mkdtempSync(join(tmpdir(), "frontier-music-"));
  const database = join(dir, "frontier.db");
  h = await startGame({ database });
  const { client: ada } = await aboard("Ada");
  const trackId = PLAYLISTS.FARADAY[0]!;
  expect(ada.command("music_heard", { trackId }).status).toBe("APPLIED");
  ada.dev("dev.goto", { address: { kind: "ZONE", id: "FARADAY_STATION" }, arrival: { kind: "LOGIN" } });
  expect(shardOf(h).characters.view(shardOf(h).players.get(ada.id)!.c).music).toEqual({ unlocked: [trackId] });
  await h.stop();
  h = await startGame({ database });
  const rejoined = h.connect((await h.login("player_ada")).identity);
  expect(rejoined.take("session_ready").zone!.character.music).toEqual({ unlocked: [trackId] });
  rejoined.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  expect(rejoined.take("character").music).toEqual({ unlocked: [trackId] });
});
