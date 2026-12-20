import { afterEach, expect, test } from "bun:test";
import type { Harness } from "../harness";
import { startGame } from "../harness/game";
import { CONTENT, type UnlockKind } from "../../src/shared/content";

let game: Harness | null = null;
afterEach(async () => { await game?.stop(); game = null; });

const held = (h: Harness, id: string, kind: UnlockKind) => new Set(h.db.query<{ key: string }, [string, string]>(
  "SELECT key FROM character_flags WHERE character_id = ? AND scope = '' AND kind = ?").all(id, kind).map(row => row.key));

test("unlocks.all refuses a captain held by another shard", async () => {
  game = await startGame();
  const h = game, ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  bo.dev("dev.goto", { address: { kind: "SYSTEM", id: "SOL", region: "EARTH" } });
  expect(() => ada.dev("zone.unlocks.all", { captain: "Bo" })).toThrow("run it from that shard");
  expect(held(h, bo.id, "HULL").size).toBeLessThan(Object.keys(CONTENT.ships).length);
});

test("unlocks.all given an account's name says which captain that account plays", async () => {
  game = await startGame();
  const ada = await game.newPlayer("Ada");
  await game.newPlayer("Bo");
  expect(() => ada.dev("zone.unlocks.all", { captain: "player_bo" })).toThrow("its captain is Bo");
});
