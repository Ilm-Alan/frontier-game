import { afterEach, expect, test } from "bun:test";
import { EARTH, startSystem } from "../harness/system";
import { type Harness, type ScriptedClient } from "../harness";
import { beamAboard } from "../harness/boarding";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip, shipOf } from "../../src/server/system/ships";
import { placementWorld } from "../../src/shared/interior";
import { cabinMusic } from "../../src/shared/jukebox";
import { cabinWalkable } from "../../src/shared/cabin-walk";
import { cabinOf } from "../../src/shared/space";
import { REACH } from "../../src/shared/reach";

let h: Harness;
afterEach(() => h?.stop());
const shard = () => h.shard<SystemShard>(EARTH);

async function aboard(name: string) {
  const client = await h.newPlayer(name);
  const shipId = grantShip(h.db, client.id);
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  client.take("shard_changed");
  return { client, shipId, c: shard().players.get(client.id)!.character };
}
/** Stands `client` on the clear deck nearest the jukebox in `shipId`'s cabin, inside the client's reach of it. */
function standAtJukebox(client: ScriptedClient, shipId: string) {
  const interior = shard().ships.get(shipId)!.interior, cabin = cabinOf(interior);
  const at = placementWorld(interior, interior.placements.find(p => p.id === "jukebox")!)!.position;
  let best: [number, number] | null = null, nearest = REACH.jukebox.metres - REACH.jukebox.slack;
  for (let dx = -2; dx <= 2; dx += 0.1) for (let dz = -2; dz <= 2; dz += 0.1) {
    const x = at[0] + dx, z = at[2] + dz, d = Math.hypot(dx, dz, cabin.floor - at[1]);
    if (d < nearest && cabinWalkable(cabin, x, z)) [best, nearest] = [[x, z], d];
  }
  expect(best).not.toBeNull();
  client.dev("system.stand", { at: best!, yaw: 0 });
}
const choose = (client: ScriptedClient, trackId: string | null) => client.command("interior_music", { trackId });

test("the owner at their jukebox plays a collected track to everyone aboard; an uncollected one, or a guest's choice, is refused", async () => {
  h = await startSystem();
  const ada = await aboard("Ada"), bo = await aboard("Bo");
  for (const [from, to] of [[ada, bo], [bo, ada]] as const) h.db.query("INSERT INTO friends (character_id, friend_id) VALUES (?, ?)").run(from.client.id, to.client.id);
  ada.c.music.unlocked.add("music_station_piano");
  bo.c.music.unlocked.add("music_helm_drift");

  // No jukebox aboard: nothing to choose at.
  expect(choose(ada.client, "music_station_piano")).toMatchObject({ status: "REJECTED" });
  // The jukebox is bought, not given: placed where the cabinet stood.
  const cabinet = shard().ships.get(ada.shipId)!.interior.placements.find(p => p.id === "arcade")!;
  // A half-deep piece stands half a cell nearer the wall's grid line, its back to the wall.
  const spot = { ...cabinet, id: "jukebox", item: "DECOR_JUKEBOX", at: [cabinet.at[0] + 0.25, cabinet.at[1]] as const };
  expect(ada.client.command("interior_place", { placement: spot })).toMatchObject({ status: "REJECTED", reason: "NOT_UNLOCKED" });
  ada.c.unlocks.DECOR.add("DECOR_JUKEBOX");
  expect(ada.client.command("interior_remove", { id: "arcade" }).status).toBe("APPLIED");
  expect(ada.client.command("interior_place", { placement: spot }).status).toBe("APPLIED");
  expect(beamAboard(h, bo.client, ada.client).status).toBe("APPLIED");
  h.advance(100);

  standAtJukebox(ada.client, ada.shipId);
  // Only what the owner has collected.
  expect(choose(ada.client, "music_helm_drift")).toMatchObject({ status: "REJECTED", reason: "NOT_UNLOCKED" });
  expect(choose(ada.client, "music_station_piano").status).toBe("APPLIED");
  expect(shipOf(h.db, ada.client.id)!.interior.music).toBe("music_station_piano");
  // Everyone aboard hears it: the guest's refit carries the ship's track.
  expect(cabinMusic(bo.client.all("ship_refit").at(-1)!.interior)).toBe("music_station_piano");
  expect(cabinMusic(ada.client.all("ship_refit").at(-1)!.interior)).toBe("music_station_piano");

  // A guest at the host's jukebox sees what plays but can't change it, even to a track of their own.
  standAtJukebox(bo.client, ada.shipId);
  expect(choose(bo.client, "music_helm_drift")).toMatchObject({ status: "REJECTED" });
  expect(choose(bo.client, null)).toMatchObject({ status: "REJECTED" });
  expect(shipOf(h.db, ada.client.id)!.interior.music).toBe("music_station_piano");

  // Back to the area's music.
  expect(choose(ada.client, null).status).toBe("APPLIED");
  expect(shipOf(h.db, ada.client.id)!.interior.music).toBeUndefined();
  expect(cabinMusic(bo.client.all("ship_refit").at(-1)!.interior)).toBeNull();
});
