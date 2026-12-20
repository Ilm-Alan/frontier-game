// Universal quest events produced in space share the character's log; shipwright services require ground NPCs.
import { afterEach, describe, expect, test } from "bun:test";
import { EARTH, startSystem } from "../harness/system";
import { type Harness, type ScriptedClient } from "../harness";
import { beamAboard } from "../harness/boarding";
import { Helm } from "../harness/helm";
import type { SystemShard } from "../../src/server/system/shard";
import { addItems } from "../../src/server/character/character";
import { countItem } from "../../src/shared/loadout";
import { accept, ready } from "../../src/server/character/quests";
import { add, cross, normalize, scale, sub, type FlightInput } from "../../src/shared/flight";
import { CONTENT, type Objective } from "../../src/shared/content";
import { courseGates, raceGates, SOL_RACES, type Gate } from "../../src/shared/race";
import { SOL, stationById, type Station } from "../../src/shared/space";
import { spaceAnchor } from "../../src/shared/quests";
import { SOL_MINEABLES, type Mineable } from "../../src/shared/mining";
import { installQuestStarter, STARTER_ITEM, STARTER_SPACE_ENEMY } from "../quest-starter-fixture";
import { QUEST_LOG_LIMIT } from "../../src/shared/rules";

const LOOP = raceGates(SOL_RACES.get("FARADAY_LOOP")!);
const ELLIS_RINGS = courseGates("ELLIS_RINGS")!;
const FARADAY = stationById(SOL, "FARADAY")!, ELLIS = stationById(SOL, "ELLIS_YARD")!;
let h: Harness;
afterEach(() => h?.stop());
const shard = () => h.shard<SystemShard>(EARTH);
const character = (client: ScriptedClient) => h.shard<SystemShard>(client.session!.shard).players.get(client.id)!.character;
const objective = (client: ScriptedClient, questId: string, objectiveId: string) => character(client).quests.get(questId)?.[objectiveId] ?? 0;

/** A player with a ship, logged into its cabin at Faraday, with the quests in `completed` done. */
async function aboard(name: string, completed: readonly string[] = []): Promise<ScriptedClient> {
  const client = await h.newPlayer(name);
  client.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  client.take("shard_changed");
  for (const id of completed) character(client).completed.add(id);
  return client;
}
const helms = new WeakMap<ScriptedClient, Helm>();
/** The pilot's client: flying `ms` with the controls held. */
function fly(client: ScriptedClient, input: Partial<FlightInput>, ms: number) {
  if (!helms.has(client)) helms.set(client, new Helm(client, (step) => h.advance(step)));
  helms.get(client)!.fly(input, ms);
}
/** Flies through `gate` in either direction at top speed (placed 40 m before the crossing, by teleport). */
function through(client: ScriptedClient, gate: Gate, direction = 1) {
  const forward = scale(gate.normal, direction);
  client.dev("system.teleport", { position: sub(gate.position, scale(forward, 40)), forward, speed: 150 });
  fly(client, { throttleUp: true }, 600);
}
/** Parks (by teleport, on the orbital brake) in a station's docking zone, a tick there. */
function parkAt(client: ScriptedClient, station: Station) {
  fly(client, { throttleDown: true }, 1600);
  client.dev("system.teleport", { position: add(station.position, [0, station.dock / 2, 0]) });
  h.advance(200);
}

test.each([false, true])("found offers accept aboard (helm %s), respecting availability and log capacity", async helm => {
  const { quest, restore } = installQuestStarter();
  try {
    h = await startSystem();
    const ada = await aboard("Ada"), c = character(ada);
    if (helm) ada.dev("system.helm");
    expect(ada.command("quest_accept", { questId: quest.id }).reason).toBe("QUEST_UNAVAILABLE");
    addItems(c, [{ item: STARTER_ITEM, quantity: 1 }]);
    for (let n = 0; n < QUEST_LOG_LIMIT; n++) c.quests.set(`FULL_${n}`, {});
    expect(ada.command("quest_accept", { questId: quest.id }).reason).toBe("QUEST_LOG_FULL");
    expect(countItem(c, STARTER_ITEM)).toBe(1);
    c.quests.clear();
    expect(ada.command("quest_accept", { questId: quest.id }).status).toBe("APPLIED");
    expect(c.quests.has(quest.id)).toBe(true);
    expect(countItem(c, STARTER_ITEM)).toBe(0);
    expect(ada.command("quest_accept", { questId: quest.id }).reason).toBe("QUEST_UNAVAILABLE");
    c.quests.delete(quest.id);
    c.completed.add(quest.id);
    addItems(c, [{ item: STARTER_ITEM, quantity: 1 }]);
    expect(ada.command("quest_accept", { questId: quest.id }).reason).toBe("QUEST_UNAVAILABLE");
  } finally { restore(); }
});

test("a space kill scatters a personal found offer only for the eligible attacker, and scooping carries it", async () => {
  const { restore } = installQuestStarter();
  try {
    h = await startSystem();
    const ada = await aboard("Ada"), bo = await aboard("Bo");
    ada.dev("system.helm");
    bo.dev("system.helm");
    const at = add(FARADAY.position, [0, 3000, 0]);
    ada.dev("system.teleport", { position: at });
    bo.dev("system.teleport", { position: add(at, [100, 0, 0]) });
    addItems(character(bo), [{ item: STARTER_ITEM, quantity: 1 }]);
    const { id } = ada.dev("system.spawn", { enemyId: STARTER_SPACE_ENEMY, distance: 150 }) as { id: string };
    const enemy = shard().enemies.enemy(id)!;
    enemy.attackers.add(ada.id);
    enemy.attackers.add(bo.id);
    ada.dev("system.kill");
    const finds = [...shard().mining.fragments.values()].filter(fragment => fragment.itemId === STARTER_ITEM);
    expect(finds).toHaveLength(1);
    expect([...finds[0]!.shares!]).toEqual([ada.id]);
    ada.dev("system.teleport", { position: finds[0]!.entity.motion.position });
    h.advance(200);
    expect(countItem(character(ada), STARTER_ITEM)).toBe(1);
    expect(countItem(character(bo), STARTER_ITEM)).toBe(1);
  } finally { restore(); }
});

test("a kill's quest item drops only for attackers still flying when it dies, since only a pilot scoops", async () => {
  const { restore } = installQuestStarter();
  try {
    h = await startSystem();
    const ada = await aboard("Ada"), bo = await aboard("Bo");
    ada.dev("system.helm");
    bo.dev("system.helm");
    const at = add(FARADAY.position, [0, 3000, 0]);
    ada.dev("system.teleport", { position: at });
    bo.dev("system.teleport", { position: add(at, [100, 0, 0]) });
    const { id } = ada.dev("system.spawn", { enemyId: STARTER_SPACE_ENEMY, distance: 150 }) as { id: string };
    shard().enemies.enemy(id)!.attackers.add(bo.id);
    expect(bo.command("helm_leave", {}).status).toBe("APPLIED");
    ada.dev("system.kill");
    const finds = [...shard().mining.fragments.values()].filter(fragment => fragment.itemId === STARTER_ITEM);
    expect(finds.map(fragment => [...fragment.shares!])).toEqual([[ada.id]]);
  } finally { restore(); }
});

test("a space kill drops an open objective's item only for the attacker who wants it, and scooping counts it", async () => {
  h = await startSystem();
  const ada = await aboard("Ada", CONTENT.quests.PICKED_OVER!.prerequisites), bo = await aboard("Bo");
  ada.dev("system.helm");
  bo.dev("system.helm");
  const at = add(FARADAY.position, [0, 3000, 0]);
  ada.dev("system.teleport", { position: at });
  bo.dev("system.teleport", { position: add(at, [100, 0, 0]) });
  const crates = CONTENT.quests.PICKED_OVER!.objectives[0]!;
  if (crates.source?.kind !== "DROP") throw new Error("Picked Over's crates drop from skiffs");
  const item = crates.target, enemyId = crates.source.enemies[0]!;
  accept(character(ada), "PICKED_OVER");
  // The worst roll still drops it: the crates always drop.
  shard().random = () => 0.999;
  const { id } = ada.dev("system.spawn", { enemyId, distance: 150 }) as { id: string };
  const enemy = shard().enemies.enemy(id)!;
  enemy.attackers.add(ada.id);
  enemy.attackers.add(bo.id);
  ada.dev("system.kill");
  const finds = [...shard().mining.fragments.values()].filter(fragment => fragment.itemId === item);
  expect(finds).toHaveLength(1);
  expect([...finds[0]!.shares!]).toEqual([ada.id]);
  ada.dev("system.teleport", { position: finds[0]!.entity.motion.position });
  h.advance(200);
  expect([countItem(character(ada), item), objective(ada, "PICKED_OVER", crates.id), countItem(character(bo), item)]).toEqual([1, 1, 0]);
});

test("quest credit the flown ship earns goes to everyone aboard, guest or owner; a quest item drops only for the pilot", async () => {
  h = await startSystem();
  const ada = await aboard("Ada"), bo = await aboard("Bo");
  ada.command("party_invite", { name: "bo" });
  bo.command("party_accept", { inviteId: bo.take("party_invite_received").inviteId });
  expect(beamAboard(h, bo, ada).status).toBe("APPLIED");
  h.advance(100);
  const ship = shard().ships.get(shard().players.get(ada.id)!.shipId!)!;
  expect(ship.crew.has(shard().players.get(bo.id)!)).toBe(true);
  for (const client of [ada, bo]) for (const quest of ["YOUR_SHIP", "KESTREL_SIGNAL"]) character(client).quests.set(quest, {});
  ada.dev("system.helm");
  through(ada, ELLIS_RINGS[0]!);
  expect([objective(ada, "YOUR_SHIP", "RINGS"), objective(bo, "YOUR_SHIP", "RINGS")]).toEqual([1, 1]);
  const relay = CONTENT.spaceEnemies[CONTENT.quests.KESTREL_SIGNAL!.objectives[0]!.target]!;
  const kill = (enemyId: string) => {
    const { id } = ada.dev("system.spawn", { enemyId, distance: 150 }) as { id: string };
    shard().enemies.enemy(id)!.attackers.add(ada.id);
    ada.dev("system.kill");
  };
  kill(relay.id);
  expect([objective(ada, "KESTREL_SIGNAL", "COURIERS"), objective(bo, "KESTREL_SIGNAL", "COURIERS")]).toEqual([1, 1]);
  // A drone of the same hull met elsewhere is not the wreck's: it counts nothing.
  kill(Object.values(CONTENT.spaceEnemies).find(enemy => enemy.model === relay.model && enemy.id !== relay.id)!.id);
  expect(objective(ada, "KESTREL_SIGNAL", "COURIERS")).toBe(1);
  // Bo is aboard, not piloting: nothing of either kill floats for Bo, neither loot nor quest items, since only the pilot scoops.
  expect([...shard().mining.fragments.values()].some(fragment => fragment.shares?.has(bo.id))).toBe(false);
  expect([...shard().mining.fragments.values()].some(fragment => fragment.shares?.has(ada.id))).toBe(true);
});

describe("space objectives count on their own event, and not on a wrong one", () => {
  test("an iron rock at Gantry Rocks gives a core sample only to the pilot who wants it, a cobalt rock none, and none past the four", async () => {
    h = await startSystem();
    const ada = await aboard("Ada", CONTENT.quests.ROCK_HOUNDS!.prerequisites), bo = await aboard("Bo");
    ada.command("party_invite", { name: "bo" });
    bo.command("party_accept", { inviteId: bo.take("party_invite_received").inviteId });
    accept(character(ada), "ROCK_HOUNDS");
    const samples = CONTENT.quests.ROCK_HOUNDS!.objectives.find(o => o.id === "SAMPLES")!;
    const rocks = (ore: string) => [...SOL_MINEABLES.values()].filter(rock => rock.sourceId === "GANTRY_ROCKS" && rock.ore === ore);
    const found = () => [...shard().mining.fragments.values()].filter(fragment => fragment.itemId === samples.target);
    for (const client of [ada, bo]) client.dev("system.helm");
    // Both pilots beside the rock, so the break is shared: its ore is theirs, a sample only Ada's.
    const broken = (rock: Mineable) => {
      for (const [i, client] of [ada, bo].entries()) client.dev("system.teleport", { position: add(rock.rock.position, [i * 60, rock.rock.radius + 60, 0]) });
      ada.dev("system.break", { rockId: rock.rock.id });
    };
    broken(rocks("COBALT_ORE")[0]!);
    expect(found()).toEqual([]);
    const [iron, next] = rocks("IRON_ORE");
    broken(iron!);
    expect(found().map(fragment => [...fragment.shares!])).toEqual([[ada.id]]);
    ada.dev("system.teleport", { position: found()[0]!.entity.motion.position });
    h.advance(200);
    expect([countItem(character(ada), samples.target), objective(ada, "ROCK_HOUNDS", samples.id), countItem(character(bo), samples.target)]).toEqual([1, 1, 0]);
    addItems(character(ada), [{ item: samples.target, quantity: samples.count - 1 }]);
    broken(next!);
    expect(found()).toEqual([]);
  });
});

test("docked ships cannot accept or turn in NPC quests, but may abandon their character's quests", async () => {
  h = await startSystem();
  const ada = await aboard("Ada", ["STRAYS"]);
  const c = character(ada);
  c.quests.set("MAGPIE", {});
  ada.dev("system.helm");
  parkAt(ada, FARADAY);
  expect(ada.command("quest_accept", { questId: "MAGPIE" }).status).toBe("REJECTED");
  expect(ada.command("quest_complete", { questId: "MAGPIE", choice: 0 }).status).toBe("REJECTED");
  expect(c.completed.has("MAGPIE")).toBe(false);
  expect(ada.command("quest_abandon", { questId: "MAGPIE" }).status).toBe("APPLIED");
  expect(c.quests.has("MAGPIE")).toBe(false);
});

describe("Ellis Yard's First Flight objectives", () => {
  test.each([-1])("First Flight counts ordered rings in direction %i, never wrong, missed or already credited rings", async direction => {
    h = await startSystem();
    const ada = await aboard("Ada");
    const c = character(ada);
    ada.dev("system.helm");
    c.quests.set("YOUR_SHIP", {});
    parkAt(ada, ELLIS);
    // Parking on the next ring is not a swept crossing.
    ada.dev("system.teleport", { position: ELLIS_RINGS[0]!.position, speed: 0 });
    h.advance(200);
    expect(objective(ada, "YOUR_SHIP", "RINGS")).toBe(0);
    // Faraday's race rings are not the yard's markers; the yard's second ring cannot count first.
    through(ada, LOOP[0]!, direction);
    through(ada, ELLIS_RINGS[1]!, direction);
    expect(objective(ada, "YOUR_SHIP", "RINGS")).toBe(0);
    for (let index = 0; index < ELLIS_RINGS.length; index++) {
      const gate = ELLIS_RINGS[index]!, side = normalize(cross(gate.normal, [0, 1, 0]));
      through(ada, { ...gate, position: add(gate.position, scale(side, gate.radius + 40)) }, direction);
      expect(objective(ada, "YOUR_SHIP", "RINGS")).toBe(index);
      through(ada, gate, direction);
      expect(objective(ada, "YOUR_SHIP", "RINGS")).toBe(index + 1);
      through(ada, gate, -direction);
      expect(objective(ada, "YOUR_SHIP", "RINGS")).toBe(index + 1);
    }
    expect(objective(ada, "YOUR_SHIP", "RINGS")).toBe(ELLIS_RINGS.length);
    expect(ready(c, "YOUR_SHIP")).toBe(true);
  });
});

test("space quest anchors use canonical place ids without scenery, dock aliases or nearest ore fallback", () => {
  const dock: Objective = { id: "DOCK", kind: "GO", target: "FARADAY:DOCK",
    place: { kind: "SPACE", target: "FARADAY" }, count: 1, label: "Dock at Faraday", feedback: "Docked at Faraday" };
  expect(spaceAnchor(dock)).toEqual(FARADAY.position);
  expect(spaceAnchor({ ...dock, place: { kind: "SPACE", target: "FARADAY:DOCK" } })).toBeNull();
  expect(spaceAnchor({ ...dock, place: { kind: "SPACE", target: "ELLIS_GREENHOUSE" } })).toEqual(SOL.waypoints.get("ELLIS_GREENHOUSE")!.position);
  const ore: Objective = { id: "ORE", kind: "GET", target: "IRON_ORE",
    place: { kind: "SPACE", target: "GANTRY_ROCKS" }, count: 1, label: "Gather ore" };
  expect(spaceAnchor(ore)).toEqual(SOL.waypoints.get("GANTRY_ROCKS")!.position);
  expect(spaceAnchor({ ...ore, place: { kind: "SPACE", target: "NOWHERE" } })).toBeNull();
  const lap: Objective = { ...dock, target: "FARADAY_LOOP", activity: "RACE", place: { kind: "SPACE", target: "FARADAY_LOOP" } };
  expect(spaceAnchor(lap)).toEqual(SOL.waypoints.get("FARADAY")!.activities.find(activity => activity.kind === "RACE")!.position);
  const rings: Objective = { ...dock, target: "ELLIS_RINGS", place: { kind: "SPACE", target: "ELLIS_RINGS" },
    sequence: ELLIS_RINGS.map((_, index) => `ELLIS_RINGS:${index}`), count: ELLIS_RINGS.length };
  expect(spaceAnchor(rings, 3)).toEqual(ELLIS_RINGS[3]!.position);
});
