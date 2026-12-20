import { STARTER_HULL } from "../../src/shared/content";
import { REACH } from "../../src/shared/reach";
import { afterEach, expect, test } from "bun:test";
import { EARTH, startSystem } from "../harness/system";
import { add, cloneState, distance, IDLE_INPUT, lookRotation, scale, sub, type Vec3 } from "../../src/shared/flight";
import { discoveriesAt, SOL, unexploredRegions } from "../../src/shared/space";
import { type Harness } from "../harness";
import type { SystemShard } from "../../src/server/system/shard";
import { grantShip } from "../../src/server/system/ships";
import { waypointProximityRadius } from "../../src/shared/waypoint";

let h: Harness;
afterEach(() => h?.stop());

/** `forget`: starting discoveries this captain has not made, so the test can make them. */
async function captain(forget: readonly string[] = []) {
  h = await startSystem();
  const client = await h.newPlayer("Ada");
  const shipId = grantShip(h.db, client.id);
  for (const id of forget) h.db.query("DELETE FROM character_flags WHERE character_id = ? AND scope = 'SYSTEM:SOL' AND kind = 'DISCOVERY' AND key = ?").run(client.id, id);
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  client.dev("system.helm");
  const shard = h.shard<SystemShard>(EARTH);
  return { client, shard, ship: shard.ships.get(shipId)!, character: shard.players.get(client.id)!.character };
}

function raceApproach(id: string, radius: number): Vec3 {
  const waypoint = SOL.waypoints.get(id)!;
  const activity = waypoint.activities.find(activity => activity.kind === "RACE")!;
  const away = sub(activity.position, waypoint.position);
  const axis = Math.abs(away[0]) >= Math.abs(away[1]) && Math.abs(away[0]) >= Math.abs(away[2]) ? 0 : Math.abs(away[1]) >= Math.abs(away[2]) ? 1 : 2;
  const position: Vec3 = [...activity.position];
  position[axis] += Math.sign(away[axis]) * radius;
  return position;
}

test("arrival uses the whole flight segment, not its endpoints, and does not chart a near miss", () => {
  const waypoint = SOL.waypoints.get("KESTREL_TELESCOPE")!;
  const reach = waypointProximityRadius(waypoint);
  const from = add(waypoint.position, [-5000, reach / 2, 0]);
  const to = add(waypoint.position, [5000, reach / 2, 0]);
  expect(discoveriesAt(SOL, from).some(p => p.id === waypoint.id)).toBe(false);
  expect(discoveriesAt(SOL, to).some(p => p.id === waypoint.id)).toBe(false);
  expect(discoveriesAt(SOL, to, from).some(p => p.id === waypoint.id)).toBe(true);
  const miss = add(waypoint.position, [-5000, reach + 1, 0]);
  expect(discoveriesAt(SOL, add(miss, [10000, 0, 0]), miss).some(p => p.id === waypoint.id)).toBe(false);
  expect(discoveriesAt(SOL, waypoint.position).some(p => p.id === waypoint.id)).toBe(true);
});

test("discoverable waypoints have broad region hints cleared only by charting all their members", () => {
  for (const waypoint of SOL.waypoints.values())
    expect(SOL.exploration.some(region => region.places.includes(waypoint.id))).toBe(true);
  const region = SOL.exploration.find(region => region.id === "YARD_LIGHTS")!;
  const seen = new Set<string>();
  expect(unexploredRegions(SOL, seen).includes(region)).toBe(true);
  for (const id of region.places.slice(1)) seen.add(id);
  expect(unexploredRegions(SOL, seen).includes(region)).toBe(true);
  seen.add(region.places[0]!);
  expect(unexploredRegions(SOL, seen).includes(region)).toBe(false);
});

test("the discovery-only greenhouse charts once at its proximity boundary across revisits, granting no XP", async () => {
  const { client, character } = await captain();
  const xp = character.xp;
  const waypoint = SOL.waypoints.get("ELLIS_GREENHOUSE")!;
  const reach = waypointProximityRadius(waypoint);
  const outside = add(waypoint.position, [0, reach + 1, 0]);
  const boundary = add(waypoint.position, [0, reach, 0]);
  expect(waypoint.activities).toEqual([]);
  expect(discoveriesAt(SOL, outside)).not.toContain(waypoint);
  expect(discoveriesAt(SOL, boundary)).toContain(waypoint);
  client.dev("system.teleport", { position: outside, speed: 0 });
  h.advance(100);
  expect(character.discoveries.has(waypoint.id)).toBe(false);
  for (const position of [boundary, outside, boundary]) {
    client.dev("system.teleport", { position, speed: 0 });
    h.advance(100);
  }
  expect(character.discoveries.has(waypoint.id)).toBe(true);
  const found = client.all("discovered").filter(event => event.placeId === waypoint.id);
  expect(found).toHaveLength(1);
  expect(character.xp).toBe(xp);
  expect(client.all("xp_gain").filter(event => event.sourceId === waypoint.id)).toHaveLength(0);
  expect(h.db.query("SELECT key FROM character_flags WHERE character_id = ? AND scope = 'SYSTEM:SOL' AND kind = 'DISCOVERY' AND key = ?").all(client.id, waypoint.id)).toHaveLength(1);
  expect(client.all("race_armed")).toHaveLength(0);
});

test.each([false, true])("a normal-flight fly-through persists once for its character, never for another captain (same party: %s)", async sameParty => {
  const { client: ada, shard, ship } = await captain();
  const bo = await h.newPlayer("Bo");
  grantShip(h.db, bo.id);
  bo.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  if (sameParty) {
    expect(ada.command("party_invite", { name: "bo" }).status).toBe("APPLIED");
    expect(bo.command("party_accept", { inviteId: bo.take("party_invite_received").inviteId }).status).toBe("APPLIED");
  }
  const waypoint = SOL.waypoints.get("KESTREL_TELESCOPE")!;
  const half = ship.stats.maxSpeed * 0.05;
  const from = add(waypoint.position, [-half, Math.sqrt(waypointProximityRadius(waypoint) ** 2 - (half / 2) ** 2), 0]);
  ada.dev("system.teleport", { position: from, forward: [1, 0, 0], speed: 0 });
  ship.state = { ...ship.state, throttle: 1, orientation: lookRotation([1, 0, 0]), velocity: [ship.stats.maxSpeed, 0, 0] };
  const next = cloneState(ship.state);
  next.position = add(from, scale(next.velocity, 0.1));
  expect(discoveriesAt(SOL, from).some(p => p.id === waypoint.id)).toBe(false);
  expect(discoveriesAt(SOL, next.position).some(p => p.id === waypoint.id)).toBe(false);
  ada.send("flight_update", { seq: ship.seq + 1, context: ship.context, input: IDLE_INPUT, state: next, impact: 0 });
  h.advance(100);
  expect(distance(ship.state.position, next.position)).toBeLessThan(0.00001);
  expect(shard.players.get(ada.id)!.character.discoveries.has(waypoint.id)).toBe(true);
  expect(shard.players.get(bo.id)!.character.discoveries.has(waypoint.id)).toBe(false);
  expect(ada.all("discovered").filter(found => found.placeId === waypoint.id)).toHaveLength(1);
  expect(h.db.query("SELECT key FROM character_flags WHERE character_id = ? AND scope = 'SYSTEM:SOL' AND kind = 'DISCOVERY' AND key = ?").all(ada.id, waypoint.id)).toHaveLength(1);
  h.advance(100);
  expect(ada.all("discovered").filter(found => found.placeId === waypoint.id)).toHaveLength(1);
});

test("station discovery persists, grants no XP and never repeats on later visits or nearby race approaches", async () => {
  const { client, shard } = await captain(["FARADAY"]);
  const waypoint = SOL.waypoints.get("FARADAY")!;
  const xp = shard.players.get(client.id)!.character.xp;
  const main = add(waypoint.position, [0, waypointProximityRadius(waypoint), 0]);
  const beacon = raceApproach(waypoint.id, REACH.race.metres - 1);
  for (const position of [main, beacon, main]) {
    client.dev("system.teleport", { position, speed: 0 });
    h.advance(100);
  }
  const found = client.all("discovered").filter(event => event.placeId === waypoint.id);
  expect(found).toHaveLength(1);
  expect(client.all("xp_gain").filter(event => event.sourceId === waypoint.id)).toHaveLength(0);
  expect(client.all("race_armed")).toHaveLength(0);
  client.dev("dev.goto", { address: { kind: "ZONE", id: "FARADAY_STATION" }, arrival: { kind: "LOGIN" } });
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  client.dev("system.helm");
  client.dev("system.teleport", { position: beacon, speed: 0 });
  h.advance(100);
  expect(shard.players.get(client.id)!.character.xp).toBe(xp);
  expect(client.all("discovered").filter(event => event.placeId === waypoint.id)).toHaveLength(1);
  expect(client.all("xp_gain").filter(event => event.sourceId === waypoint.id)).toHaveLength(0);
});

test("system loading prunes stale discoveries but saved quest guidance grants no discovery or XP", async () => {
  h = await startSystem();
  const client = await h.newPlayer("Ada");
  grantShip(h.db, client.id);
  const insert = h.db.query("INSERT OR IGNORE INTO character_flags (character_id, scope, kind, key) VALUES (?, ?, ?, ?)");
  for (const id of ["FARADAY", "ELLIS_GREENHOUSE", "NOT_AUTHORED"]) insert.run(client.id, "SYSTEM:SOL", "DISCOVERY", id);
  insert.run(client.id, "ZONE:ELLIS_YARD", "DISCOVERY", "ELLIS_GREENHOUSE");
  insert.run(client.id, "ZONE:ELLIS_YARD", "PAD", "YARD_PAD");
  insert.run(client.id, "", "HULL", STARTER_HULL);
  h.db.query("UPDATE characters SET xp = 321 WHERE id = ?").run(client.id);
  h.db.query("INSERT INTO race_best (character_id, race_id, ms, splits) VALUES (?, 'FARADAY_LOOP', 50000, '[]')").run(client.id);
  const expectedXp = 321;
  h.db.query("INSERT INTO character_quests (character_id, quest_id, progress) VALUES (?, 'YOUR_SHIP', '{\"RINGS\":3}')").run(client.id);
  const flags = h.db.query("SELECT scope, kind, key FROM character_flags WHERE character_id = ? ORDER BY scope, kind, key");
  const before = flags.all(client.id);
  const quests = h.db.query("SELECT * FROM character_quests WHERE character_id = ?").all(client.id);
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  const character = h.shard<SystemShard>(EARTH).players.get(client.id)!.character;
  expect([...character.discoveries].sort()).toEqual(["ELLIS_GREENHOUSE", "ELLIS_YARD", "FARADAY"]);
  expect(character.xp).toBe(expectedXp);
  expect(flags.all(client.id)).toEqual(before.filter(row => {
    const flag = row as { scope: string; kind: string; key: string };
    return flag.scope !== "SYSTEM:SOL" || flag.kind !== "DISCOVERY" || ["FARADAY", "ELLIS_GREENHOUSE", "ELLIS_YARD"].includes(flag.key);
  }));
  expect(h.db.query("SELECT * FROM character_quests WHERE character_id = ?").all(client.id)).toEqual(quests);
  expect(h.db.query<{ ms: number }, [string]>("SELECT ms FROM race_best WHERE character_id = ? AND race_id = 'FARADAY_LOOP'").get(client.id)!.ms).toBe(50000);
  client.dev("system.helm");
  client.dev("system.teleport", { position: raceApproach("FARADAY", REACH.race.metres - 1), speed: 0 });
  h.advance(100);
  expect(client.all("discovered").filter(event => event.placeId === "FARADAY")).toHaveLength(0);
  expect(client.all("xp_gain").filter(event => event.sourceId === "FARADAY")).toHaveLength(0);
  expect(character.xp).toBe(expectedXp);
});
