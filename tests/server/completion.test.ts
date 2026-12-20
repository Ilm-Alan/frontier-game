import { afterAll, expect, test } from "bun:test";
import { EARTH } from "../harness/system";
import { CONTENT } from "../../src/shared/content";
import { SOL, zoneReached } from "../../src/shared/space";
import { SOL_RACES } from "../../src/shared/race";
import { WORLD_MUSIC_TRACKS } from "../../src/shared/music";
import { MUSIC_TRACKS } from "../../src/shared/audio-content";
import { completionSummary } from "../../src/server/character/completion";
import { grantShip } from "../../src/server/system/ships";
import type { SystemShard } from "../../src/server/system/shard";
import { captain, startGame } from "../harness/game";
import type { Harness, ScriptedClient } from "../harness";
import { shardOf } from "../harness/zone";

// One booted game serves the file: each test registers its own character and reads only that character's saved facts.
let h: Harness, visitors = 0;
afterAll(() => h?.stop());
async function visit(base = "Ada") {
  h ??= await startGame();
  return h.newPlayer(captain(base, visitors++));
}

function open(client: ScriptedClient) {
  expect(client.command("completion_open", {}).status).toBe("APPLIED");
  return client.take("completion");
}

test("completion counts every saved authored quest by giver zone", async () => {
  const client = await visit();
  const c = shardOf(h).players.get(client.id)!.c;
  for (const quest of CONTENT.questList) c.completed.add(quest.id);
  c.dirty.add("completedQuestIds");
  const summary = open(client);
  const eligible = CONTENT.questList;
  expect(summary.quests.done).toBe(eligible.length);
  expect(summary.quests.total).toBe(eligible.length);
  for (const group of summary.quests.groups) {
    const quests = eligible.filter(q => CONTENT.npcs[q.giver ?? q.turnIn]!.zone === group.id);
    expect(group).toEqual({ id: group.id, name: CONTENT.zones[group.id]!.name, done: quests.length, total: quests.length,
      entries: quests.map(q => ({ id: q.id, name: q.name, earned: true, earnedAt: expect.any(Number), source: expect.any(String) })) });
  }
  expect(h.db.query<{ done: number }, [string]>("SELECT COUNT(*) AS done FROM character_quests WHERE character_id = ? AND done = 1").get(client.id)!.done).toBe(CONTENT.questList.length);
});

test("completion counts saved places across scopes but excludes bodies and mismatched local ids", async () => {
  const client = await visit();
  // Progress counts the places of zones a captain can reach from the system: a zone with no beam point yet has none.
  const zones = Object.values(CONTENT.zones).filter(zone => zoneReached(SOL, zone.id));
  const insert = h.db.query("INSERT OR IGNORE INTO character_flags (character_id, scope, kind, key) VALUES (?, ?, 'DISCOVERY', ?)");
  for (const zone of zones) for (const area of zone.areas) {
    if (zone.id === "FARADAY_STATION") {
      const c = shardOf(h).players.get(client.id)!.c;
      c.discoveries.add(area.id);
      c.dirty.add("discoveries");
    } else insert.run(client.id, `ZONE:${zone.id}`, area.id);
  }
  const waypoints = [...SOL.waypoints.values()];
  for (const waypoint of waypoints) insert.run(client.id, `SYSTEM:${SOL.id}`, waypoint.id);
  insert.run(client.id, `SYSTEM:${SOL.id}`, "NOT_AUTHORED");
  insert.run(client.id, "ZONE:ELLIS_YARD", waypoints[0]!.id);
  const summary = open(client);
  const total = zones.reduce((n, zone) => n + zone.areas.length, 0) + waypoints.length;
  expect(summary.places.done).toBe(total);
  expect(summary.places.total).toBe(total);
  const systemEntries = summary.places.groups.find(group => group.id === SOL.id)!.entries;
  expect(systemEntries).toHaveLength(waypoints.length);
  expect(summary.places.groups.find(group => group.id === "FARADAY_STATION")!.entries.map(entry => entry.name)).toEqual(CONTENT.zones.FARADAY_STATION!.areas.map(area => area.name));
  h.db.query("DELETE FROM character_flags WHERE character_id = ? AND scope = ? AND key = ?")
    .run(client.id, `SYSTEM:${SOL.id}`, waypoints[0]!.id);
  const fewer = open(client).places;
  expect(fewer.done).toBe(total - 1);
  // Every place has a row; only what is discovered is named.
  expect(fewer.groups.find(group => group.id === SOL.id)!.entries.map(entry => entry.name)).toEqual([null, ...waypoints.slice(1).map(waypoint => waypoint.name)]);
});

test("completion opens on the system shard walking aboard and at the helm with pending saved facts", async () => {
  const client = await visit();
  const before = open(client);
  grantShip(h.db, client.id);
  const system = h.shard<SystemShard>(EARTH);
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  client.take("shard_changed");
  expect(open(client).places).toEqual(before.places);
  const c = system.players.get(client.id)!.character;
  c.discoveries.add("GANTRY_ROCKS");
  c.dirty.add("discoveries");
  const aboard = open(client);
  expect(aboard.places.done).toBe(before.places.done + 1);
  expect(h.db.query("SELECT key FROM character_flags WHERE character_id = ? AND scope = 'SYSTEM:SOL' AND key = ?")
    .get(client.id, "GANTRY_ROCKS")).not.toBeNull();
  client.dev("system.helm");
  expect(client.take("player_placed").scene).toBe("HELM");
  expect(open(client)).toEqual(aboard);
});

test("all saved fact categories retain first acquisition dates and recent is newest-first", async () => {
  const client = await visit();
  const characters = shardOf(h).characters;
  const c = shardOf(h).players.get(client.id)!.c;
  for (const quest of CONTENT.questList) c.completed.add(quest.id);
  for (const id of Object.keys(CONTENT.ships)) c.unlocks.HULL.add(id);
  for (const id of Object.keys(CONTENT.upgrades)) c.unlocks.UPGRADE.add(id);
  for (const id of Object.keys(CONTENT.rooms)) c.unlocks.ROOM.add(id);
  for (const item of Object.values(CONTENT.items)) {
    if (item.kind === "DECOR") c.unlocks.DECOR.add(item.id);
  }
  for (const area of CONTENT.zones.FARADAY_STATION!.areas) c.discoveries.add(area.id);
  for (const id of WORLD_MUSIC_TRACKS) c.music.unlocked.add(id);
  characters.save(c);
  const first = completionSummary(h.db, c.id);
  for (const category of ["ships", "interiors", "pets", "upgrades", "quests", "places", "music"] as const)
    expect(first.recent.some(item => item.category === category)).toBe(true);
  characters.save(characters.load(c.id));
  expect(completionSummary(h.db, c.id)).toEqual(first);
  // Known persisted dates, not content order, drive recency.
  const newest = first.music.entries[0]!;
  h.db.query("UPDATE character_acquisitions SET earned_at = ? WHERE character_id = ? AND category = 'music' AND entry_id = ?")
    .run(9_000_000_000_000, c.id, newest.id);
  expect(completionSummary(h.db, c.id).recent[0]).toEqual({
    category: "music", entry: { ...newest, earnedAt: 9_000_000_000_000 },
  });
});

test("a new captain's book lists every goal, but no missing place, quest, race or track's name or id crosses the wire", async () => {
  const client = await visit();
  client.command("completion_open", {});
  const wire = JSON.stringify(client.take("completion"));
  const summary = JSON.parse(wire) as ReturnType<typeof open>;
  expect(summary.quests.total).toBe(CONTENT.questList.length);
  // Zones, the system and the options a book names (a pet may share a quest's name) are always shown.
  const shown = new Set([...Object.values(CONTENT.zones).map(zone => zone.name), SOL.name,
    ...Object.values(CONTENT.items).flatMap(item => item.kind === "DECOR" && item.pet ? [item.name, item.pet.name] : [item.name])]);
  const hidden = [
    ...CONTENT.questList.flatMap(quest => [`"${quest.name}"`, `"${quest.id}"`]),
    ...Object.values(CONTENT.zones).flatMap(zone => zone.areas.flatMap(area => [`"${area.name}"`, `"${area.id}"`])),
    ...[...SOL.waypoints.values()].flatMap(waypoint => [`"${waypoint.name}"`, `${SOL.id}:${waypoint.id}"`]),
    ...[...SOL_RACES.values()].flatMap(race => [`"${race.name}"`, `"${race.id}"`]),
    ...WORLD_MUSIC_TRACKS.flatMap(id => [`"${MUSIC_TRACKS[id]}"`, `"${id}"`]),
  ].filter(text => !shown.has(JSON.parse(text.startsWith('"') ? text : `"${text}`)));
  // The new captain is given its first discoveries; those are rightly named.
  const known = new Set(summary.places.groups.flatMap(group => group.entries.filter(entry => entry.earned).flatMap(entry => [`"${entry.name}"`, `"${entry.id.split(":").pop()}"`, `${entry.id.split(":").slice(1).join(":")}"`])));
  for (const text of hidden) if (!known.has(text)) expect(wire, text).not.toContain(text);
});
