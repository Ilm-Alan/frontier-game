// Discovery on foot: a captain finds a place (a room, with the connectors it holds) only by walking into it; the
// server remembers it for that captain alone, the zone map draws it from then on and Progress counts it.
import { afterEach, expect, test } from "bun:test";
import type { Motion, Vec3 } from "../../src/shared/protocol";
import { LINGER_MS } from "../../src/shared/protocol/entities";
import type { ScriptedClient, Harness } from "../harness";
import { startGame } from "../harness/game";
import { shardOf, standAt } from "../harness/zone";

let h: Harness;
afterEach(() => h?.stop());

/** Walks from where the player stands to `to` in 0.5 m steps, one every 100 ms (5 m/s), each accepted. */
function walkTo(client: ScriptedClient, to: Vec3, each?: (at: Vec3) => void) {
  for (;;) {
    const from = client.self!.motion.position, dx = to[0] - from[0], dz = to[2] - from[2], left = Math.hypot(dx, dz);
    if (left < 1e-6) return;
    const step = Math.min(0.5, left);
    const position: Vec3 = [from[0] + dx / left * step, from[1], from[2] + dz / left * step];
    const motion: Motion = { ...client.self!.motion, position, velocity: [0, 0, 0] };
    h.advance(100);
    client.sendMotion(motion);
    expect(client.take("motion_ack").corrected).toBe(false);
    client.self!.motion = motion;
    h.advance(1);
    each?.(position);
  }
}
const SCOPE = "ZONE:FARADAY_STATION";
const saved = (id: string) => h.db.query<{ key: string }, [string, string]>(
  "SELECT key FROM character_flags WHERE character_id = ? AND scope = ? AND kind = 'DISCOVERY'").all(id, SCOPE).map(row => row.key);

test("a room is found the moment the captain walks into it, never from its doorway, and kept for them alone", async () => {
  h = await startGame();
  const ada = await h.newPlayer("Ada"), bo = await h.newPlayer("Bo");
  const shard = shardOf(h), found = () => shard.players.get(ada.id)!.c.discoveries;
  h.advance(100);
  // Arriving on Arrivals' pad finds Arrivals, and nothing else.
  expect([...found()]).toEqual(["ARRIVALS"]);
  standAt(h, ada, [0, 0, -8]);
  // North through the doorway into the Transfer Passage (Arrivals' north edge is z −12).
  walkTo(ada, [0, 0, -14], at => expect(found().has("TRANSFER_PASSAGE")).toBe(at[2] < -12.25));
  expect(found().has("TRANSFER_PASSAGE")).toBe(true);
  expect(ada.all("character_update").some(update => update.discoveries?.includes("TRANSFER_PASSAGE"))).toBe(true);
  expect(saved(ada.id)).toContain("TRANSFER_PASSAGE");
  expect(shard.players.get(bo.id)!.c.discoveries.has("TRANSFER_PASSAGE")).toBe(false);
  expect(saved(bo.id)).not.toContain("TRANSFER_PASSAGE");
});

test("a connector is part of its room's place: walking into it finds that place, and Progress counts it", async () => {
  h = await startGame();
  const ada = await h.newPlayer("Ada");
  const shard = shardOf(h), found = () => shard.players.get(ada.id)!.c.discoveries;
  h.advance(100);
  const places = () => {
    expect(ada.command("completion_open", {}).status).toBe("APPLIED");
    return ada.take("completion").places.groups.find(group => group.id === "FARADAY_STATION")!.done;
  };
  expect(places()).toBe(1);
  standAt(h, ada, [-9, 0, 0]);
  // West out of Arrivals (x −12) into the Arrival Court, the Fabrication Court's own way in.
  walkTo(ada, [-14, 0, 0]);
  expect(found().has("FABRICATION_COURT")).toBe(true);
  expect(saved(ada.id)).toContain("FABRICATION_COURT");
  expect(places()).toBe(2);
});

test("a connector found on its own before it joined a place is let go when the captain comes back", async () => {
  h = await startGame();
  const ada = await h.newPlayer("Ada");
  h.advance(100);
  ada.close();
  // Gone from the world, past the stay a dropped connection keeps it there.
  h.advance(LINGER_MS + 1000);
  h.db.query("INSERT INTO character_flags (character_id, scope, kind, key) VALUES (?, ?, 'DISCOVERY', 'arrival-court')").run(ada.id, SCOPE);
  const back = h.connect((await h.login("player_ada")).identity);
  expect(back.take("session_ready").zone!.character.discoveries).not.toContain("arrival-court");
  expect(saved(ada.id)).not.toContain("arrival-court");
  expect(saved(ada.id)).toContain("ARRIVALS");
});

test("what a captain has found is there when they come back", async () => {
  h = await startGame();
  const ada = await h.newPlayer("Ada");
  h.advance(100);
  standAt(h, ada, [0, 0, -8]);
  walkTo(ada, [0, 0, -14]);
  ada.close();
  h.advance(100);
  const back = h.connect((await h.login("player_ada")).identity);
  expect(back.take("session_ready").zone!.character.discoveries).toEqual(expect.arrayContaining(["ARRIVALS", "TRANSFER_PASSAGE"]));
});
