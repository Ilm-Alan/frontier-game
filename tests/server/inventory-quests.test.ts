import { afterAll, afterEach, expect, test } from "bun:test";
import { CONTENT, type Objective, type Quest } from "../../src/shared/content";
import { addItems, slotsOf, type Character } from "../../src/server/character/character";
import { countItem, equip } from "../../src/shared/loadout";
import { stackLimit } from "../../src/shared/inventory";
import { accept, ready } from "../../src/server/character/quests";
import { available } from "../../src/shared/quests";
import type { ZoneShard } from "../../src/server/zone/shard";
import { LINGER_MS } from "../../src/shared/protocol/entities";
import { captain, startGame } from "../harness/game";
import type { Harness } from "../harness";
import { areaAt, npcAt, standAt } from "../harness/zone";

// One booted game per starting zone serves the file: each test brings its own character and disconnects it afterwards.
let h: Harness, visitors = 0;
const games = new Map<string, Harness>(), roster: { close(): void }[] = [];
const quests = CONTENT.quests as Record<string, Quest>;
const fixtures: string[] = [];
/** A second paint of the starter's model, a ship of its own. */
const NIGHT = "NIGHT_RUNNER_WAYFARER";
const FAILING_WRITES = ["refuse_quest_unlock"];
afterAll(() => { for (const game of games.values()) game.stop(); });
afterEach(() => {
  for (const client of roster.splice(0)) client.close();
  // A closed client's captain stays in the world a while with its quests; let it leave before their fixtures go.
  h?.jump(LINGER_MS + 1000);
  for (const trigger of FAILING_WRITES) h?.db.exec(`DROP TRIGGER IF EXISTS ${trigger}`);
  for (const id of fixtures) delete quests[id];
  fixtures.length = 0;
});

function fixture(objectives: Objective[], overrides: Partial<Quest> = {}): Quest {
  const id = `INVENTORY_QUEST_${fixtures.length}`;
  const quest: Quest = {
    id, name: "Inventory quest", level: 1, giver: "QUARTERMASTER", turnIn: "QUARTERMASTER", prerequisites: [],
    objectives, rewards: { xp: 0, credits: 0 }, text: { offer: "Recover the item.", complete: "Thank you." },
    ...overrides,
  };
  quests[id] = quest;
  fixtures.push(id);
  return quest;
}

function fill(c: Character) {
  const empty = slotsOf(c).filter(stack => !stack).length;
  if (empty) addItems(c, [{ item: "BAYWARD_PULSE_GUN", quantity: empty }]);
}

async function ground(start = "FARADAY_STATION") {
  h = games.get(start) ?? await startGame({ start });
  games.set(start, h);
  const client = await h.newPlayer(captain("Ada", visitors++)), zone = h.shard<ZoneShard>({ kind: "ZONE", id: start });
  roster.push(client);
  const player = zone.players.get(client.id)!;
  client.dev("zone.god", { on: true });
  return { client, zone, player, c: player.c };
}

test("guaranteed enemy recovery remains lootable when full and saves progress after explicit collection", async () => {
  const { client, zone, c } = await ground();
  const quest = fixture([{
    id: "RECOVER", kind: "GET", target: "ORDER_CHIP", count: 1, label: "Recover a chip",
    place: { kind: "GROUND", zone: "FARADAY_STATION", target: "MAINTENANCE_DRONE" },
    source: { kind: "DROP", enemies: ["MAINTENANCE_DRONE"] },
  }]);
  accept(c, quest.id);
  fill(c);
  standAt(h, client, [-2, 0, -25], Math.PI);
  const bot = zone.encounters.spawnDev(client.id, "MAINTENANCE_DRONE", CONTENT.enemies.MAINTENANCE_DRONE!.levels[1], [-2, 0, -27], 0, h.now());
  bot.entity.shields!.value = 1;
  expect(client.command("cast", { abilityId: "PUNCH", targetId: bot.entity.id }).status).toBe("APPLIED");
  expect(bot.entity.defeated).toBe(true);
  const loot = bot.loot.get(client.id)!, index = loot.findIndex(stack => stack?.itemId === "ORDER_CHIP"), item = loot[index];
  expect(index).toBeGreaterThanOrEqual(0);
  expect(client.command("loot_take", { sourceId: bot.entity.id, index })).toMatchObject({ status: "REJECTED", reason: "BAGS_FULL" });
  expect(loot[index]).toBe(item);
  expect(countItem(c, "ORDER_CHIP")).toBe(0);
  expect(c.quests.get(quest.id)).toEqual({});
  expect(client.command("item_destroy", { instanceId: slotsOf(c).find(Boolean)!.instanceId }).status).toBe("APPLIED");
  expect(client.command("loot_take", { sourceId: bot.entity.id, index }).status).toBe("APPLIED");
  expect(loot[index]).toBeNull();
  expect(countItem(c, "ORDER_CHIP")).toBe(1);
  expect(countItem(c, "BALLAST_CELL")).toBe(0);
  expect(ready(c, quest.id)).toBe(true);
  const saved = zone.characters.load(c.id);
  expect(saved.quests.get(quest.id)?.RECOVER).toBe(1);
  expect(countItem(saved, "ORDER_CHIP")).toBe(1);
  const spare = slotsOf(c).find(stack => stack?.itemId === "BAYWARD_PULSE_GUN")!;
  expect(client.command("item_destroy", { instanceId: spare.instanceId }).status).toBe("APPLIED");
  expect(countItem(c, "ORDER_CHIP")).toBe(1);
  expect(countItem(c, "BALLAST_CELL")).toBe(0);
  expect(ready(c, quest.id)).toBe(true);
  expect(client.command("loot_take", { sourceId: bot.entity.id, index })).toMatchObject({ status: "REJECTED", reason: "NO_LOOT" });
});

test("kill credit persists with full bags and freeing room does not deliver items", async () => {
  const { client, zone, player } = await ground();
  let c = player.c;
  const quest = fixture([
    { id: "KILL", kind: "DEFEAT", target: "MAINTENANCE_DRONE", count: 1, label: "Stop the drone",
      place: { kind: "GROUND", zone: "FARADAY_STATION", target: "MAINTENANCE_DRONE" } },
  ]);
  accept(c, quest.id);
  fill(c);
  standAt(h, client, [-2, 0, -25], Math.PI);
  const bot = zone.encounters.spawnDev(client.id, "MAINTENANCE_DRONE", 1, [-2, 0, -27], 0, h.now());
  bot.entity.shields!.value = 1;
  expect(client.command("cast", { abilityId: "PUNCH", targetId: bot.entity.id }).status).toBe("APPLIED");
  expect(bot.entity.defeated).toBe(true);
  expect(bot.loot.get(client.id)?.some(Boolean)).toBe(true);
  expect(c.quests.get(quest.id)).toEqual({ KILL: 1 });
  const loaded = zone.characters.load(c.id);
  expect(loaded.quests.get(quest.id)).toEqual({ KILL: 1 });
  player.c = loaded;
  c = loaded;
  const spare = slotsOf(c).find(Boolean)!;
  expect(client.command("item_destroy", { instanceId: spare.instanceId }).status).toBe("APPLIED");
  expect(c.quests.get(quest.id)).toEqual({ KILL: 1 });
  expect(countItem(c, "ORDER_CHIP")).toBe(0);
  zone.characters.event(c, { kind: "DEFEAT", target: "MAINTENANCE_DRONE" });
  expect(countItem(c, "ORDER_CHIP")).toBe(0);
});

test("quest cargo acceptance refuses atomically when full and succeeds on the same offer after freeing room", async () => {
  const { client, zone, c } = await ground();
  for (const id of CONTENT.quests.SHORT_HAUL!.prerequisites) c.completed.add(id);
  fill(c);
  standAt(h, client, npcAt("QUARTERMASTER"));
  expect(client.command("quest_accept", { questId: "SHORT_HAUL" })).toMatchObject({ status: "REJECTED", reason: "BAGS_FULL" });
  expect(c.quests.has("SHORT_HAUL")).toBe(false);
  expect(countItem(c, "SURVEY_OPTICS_CASES")).toBe(0);
  expect(client.command("item_destroy", { instanceId: slotsOf(c).find(Boolean)!.instanceId }).status).toBe("APPLIED");
  expect(client.command("quest_accept", { questId: "SHORT_HAUL" }).status).toBe("APPLIED");
  expect(c.quests.has("SHORT_HAUL")).toBe(true);
  expect(countItem(c, "SURVEY_OPTICS_CASES")).toBe(3);
  expect(zone.characters.load(c.id).quests.has("SHORT_HAUL")).toBe(true);
});

test("turn-in capacity includes handed-in quest slots and leaves hand-ins, progress and money untouched until all rewards fit", async () => {
  const { client, zone, c } = await ground();
  const rewardOnly = fixture([], { rewards: { xp: 10, credits: 5, items: [{ item: "BAYWARD_PULSE_GUN", quantity: 1 }] } });
  accept(c, rewardOnly.id);
  // Both turn-ins at hand at once: a reward-only quest alongside one with a hand-in.
  const handIn = fixture([{
    id: "CHIPS", kind: "GET", target: "ORDER_CHIP", count: 5, label: "Recover chips",
    place: { kind: "GROUND", zone: "FARADAY_STATION", target: "MAINTENANCE_DRONE" },
    source: { kind: "DROP", enemies: ["MAINTENANCE_DRONE"], percent: 75 },
  }], { rewards: { xp: 150, credits: 0, items: [{ item: "YARDSTRIPE_REACTOR", quantity: 1 }] } });
  c.quests.set(handIn.id, {});
  zone.characters.give(c, [{ item: "ORDER_CHIP", quantity: 5 }], "LOOT");
  fill(c);
  // The reward-only quest frees no slots, so its pistol has no room: nothing moves.
  standAt(h, client, npcAt("QUARTERMASTER"));
  const before = structuredClone({ containers: c.containers, xp: c.xp, credits: c.credits, state: c.quests.get(rewardOnly.id) });
  expect(client.command("quest_complete", { questId: rewardOnly.id, choice: null })).toMatchObject({ status: "REJECTED", reason: "BAGS_FULL" });
  expect({ containers: c.containers, xp: c.xp, credits: c.credits, state: c.quests.get(rewardOnly.id) }).toEqual(before);
  expect(c.completed.has(rewardOnly.id)).toBe(false);
  // The chips' slot frees as they are handed in, and the reactor takes it.
  standAt(h, client, npcAt("QUARTERMASTER"));
  expect(client.command("quest_complete", { questId: handIn.id, choice: null }).status).toBe("APPLIED");
  expect(countItem(c, "ORDER_CHIP")).toBe(0);
  expect(countItem(c, "YARDSTRIPE_REACTOR")).toBe(1);
  expect(slotsOf(c).filter(Boolean)).toHaveLength(16);
  expect(c.completed.has(handIn.id)).toBe(true);
  const spare = slotsOf(c).find(stack => stack?.itemId === "BAYWARD_PULSE_GUN")!;
  expect(client.command("item_destroy", { instanceId: spare.instanceId }).status).toBe("APPLIED");
  expect(c.completed.has(rewardOnly.id)).toBe(false);
  expect(c.quests.has(rewardOnly.id)).toBe(true);
  expect(c.xp).toBe(before.xp + handIn.rewards.xp);
  expect(slotsOf(c).filter(Boolean)).toHaveLength(15);
  expect(client.command("quest_complete", { questId: rewardOnly.id, choice: null }).status).toBe("APPLIED");
  expect(c.completed.has(rewardOnly.id)).toBe(true);
  expect(slotsOf(c).filter(Boolean)).toHaveLength(16);
});

test("a turn-in never takes up its follow-up: the giver offers it, and its cargo comes with the explicit accept", async () => {
  const { client, c } = await ground();
  const first = fixture([], { rewards: { xp: 0, credits: 0, items: [{ item: "FIELD_REACTOR", quantity: 1 }] } });
  const next = fixture([], { prerequisites: [first.id], cargo: [{ item: "FARADAY_REPORT", quantity: 1 }] });
  accept(c, first.id);
  standAt(h, client, npcAt("QUARTERMASTER"));
  expect(client.command("quest_complete", { questId: first.id, choice: null }).status).toBe("APPLIED");
  expect(c.completed.has(first.id)).toBe(true);
  expect(countItem(c, "FIELD_REACTOR")).toBe(1);
  expect(c.quests.has(next.id)).toBe(false);
  expect(countItem(c, "FARADAY_REPORT")).toBe(0);
  expect(available(next.id, c.completed, new Set(c.quests.keys()))).toBe(true);
  expect(client.command("quest_accept", { questId: next.id }).status).toBe("APPLIED");
  expect(c.quests.has(next.id)).toBe(true);
  expect(countItem(c, "FARADAY_REPORT")).toBe(1);
});

test("all four packs and quest items past one stack survive persistence, each stack its own identity", async () => {
  const { zone, c } = await ground();
  for (let index = 1; index <= 4; index++) {
    const [pack] = addItems(c, [{ item: "SURVEY_SATCHEL", quantity: 1 }]);
    equip(c, pack!.instanceId, `BAG_${index}`);
  }
  const limit = stackLimit("ORDER_CHIP");
  const quest = addItems(c, [{ item: "ORDER_CHIP", quantity: 2 * limit + 2 }]);
  expect(quest.map(stack => stack.count)).toEqual([limit, limit, 2]);
  zone.characters.save(c);
  const loaded = zone.characters.load(c.id);
  expect(loaded.bags.map(stack => stack?.instanceId)).toEqual(c.bags.map(stack => stack?.instanceId));
  expect(loaded.containers.map(container => container.length)).toEqual([16, 4, 4, 4, 4]);
  expect(slotsOf(loaded).filter(stack => stack?.itemId === "ORDER_CHIP")).toEqual(quest);
  expect(countItem(loaded, "ORDER_CHIP")).toBe(2 * limit + 2);
  expect(h.db.query("SELECT place, count FROM character_items WHERE character_id = ? AND instance_id = ?").get(c.id, quest[0]!.instanceId))
    .toEqual({ place: "PACK", count: limit });
});

test("quest grid items cannot be sold and stay with the captain on death, where salvage drops", async () => {
  const { client, c } = await ground();
  const [quest] = addItems(c, [{ item: "ORDER_CHIP", quantity: 3 }]);
  addItems(c, [{ item: "IRON_ORE", quantity: 7 }]);
  standAt(h, client, npcAt("FARADAY_STORES_KEEPER"));
  expect(client.command("vendor_sell", { vendorId: "QUARTERMASTER", instanceId: quest!.instanceId }))
    .toMatchObject({ status: "REJECTED", reason: "NOT_SOLD_HERE" });
  standAt(h, client, areaAt("ARRIVALS"));
  client.dev("zone.defeat");
  expect(countItem(c, "ORDER_CHIP")).toBe(3);
  expect(countItem(c, "IRON_ORE")).toBe(0);
  expect(client.all("salvage_dropped").at(-1)?.items).toEqual({ IRON_ORE: 7 });
});

test("another merchant cashes the ore but keeps the core samples, which Rosa takes at turn-in", async () => {
  const { client, zone, c } = await ground();
  for (const id of CONTENT.quests.ROCK_HOUNDS!.prerequisites) c.completed.add(id);
  accept(c, "ROCK_HOUNDS");
  addItems(c, [{ item: "IRON_CORE_SAMPLE", quantity: 4 }, { item: "IRON_ORE", quantity: 6 }]);
  zone.characters.derive(c);
  standAt(h, client, npcAt("FARADAY_STORES_KEEPER"));
  expect(client.command("interact", { entityId: "npc-FARADAY_STORES_KEEPER" }).status).toBe("APPLIED");
  expect([countItem(c, "IRON_CORE_SAMPLE"), countItem(c, "IRON_ORE"), ready(c, "ROCK_HOUNDS")]).toEqual([4, 0, true]);
  standAt(h, client, npcAt("ROSA_ELLIS"));
  expect(client.command("quest_complete", { questId: "ROCK_HOUNDS", choice: null }).status).toBe("APPLIED");
  expect([countItem(c, "IRON_CORE_SAMPLE"), c.completed.has("ROCK_HOUNDS")]).toEqual([0, true]);
});

test("fixed decor and ship unlocks ignore full bags and persist without placing or applying them", async () => {
  const { client, zone, c } = await ground();
  const quest = fixture([], { rewards: { xp: 25, credits: 5,
    unlocks: [{ kind: "DECOR", id: "DECOR_MARSHMALLOW" }, { kind: "HULL", id: NIGHT }] } });
  accept(c, quest.id);
  fill(c);
  standAt(h, client, npcAt("QUARTERMASTER"));
  const containers = structuredClone(c.containers), xp = c.xp, credits = c.credits;
  expect(client.command("quest_complete", { questId: quest.id, choice: null }).status).toBe("APPLIED");
  expect(c.containers).toEqual(containers);
  expect(c.xp).toBe(xp + 25);
  expect(c.credits).toBe(credits + 5);
  expect(c.unlocks.DECOR.has("DECOR_MARSHMALLOW")).toBe(true);
  expect(c.unlocks.HULL.has(NIGHT)).toBe(true);
  const saved = zone.characters.load(c.id);
  expect(saved.unlocks.DECOR.has("DECOR_MARSHMALLOW")).toBe(true);
  expect(saved.unlocks.HULL.has(NIGHT)).toBe(true);
  expect(countItem(saved, "DECOR_MARSHMALLOW")).toBe(0);
  expect(countItem(saved, `HULL_${NIGHT}`)).toBe(0);
  expect(client.command("quest_complete", { questId: quest.id, choice: null })).toMatchObject({ status: "REJECTED", reason: "QUEST_UNAVAILABLE" });
  expect(c.xp).toBe(xp + 25);
  expect(c.credits).toBe(credits + 5);
});

test("a mixed item/unlock choice checks capacity only for the chosen physical reward", async () => {
  const { client, zone, c } = await ground();
  const quest = fixture([], { rewards: { xp: 25, credits: 5, choice: ["SHIELD_JOLT"],
    choiceUnlocks: [{ kind: "HULL", id: NIGHT }] } });
  accept(c, quest.id);
  fill(c);
  standAt(h, client, npcAt("QUARTERMASTER"));
  const before = structuredClone({ containers: c.containers, xp: c.xp, credits: c.credits });
  expect(client.command("quest_complete", { questId: quest.id, choice: 0 })).toMatchObject({ status: "REJECTED", reason: "BAGS_FULL" });
  expect({ containers: c.containers, xp: c.xp, credits: c.credits }).toEqual(before);
  expect(c.completed.has(quest.id)).toBe(false);
  expect(client.command("quest_complete", { questId: quest.id, choice: 1 }).status).toBe("APPLIED");
  expect(c.containers).toEqual(before.containers);
  expect(c.unlocks.HULL.has(NIGHT)).toBe(true);
  expect(zone.characters.load(c.id).completed.has(quest.id)).toBe(true);
  expect(client.all("item_received")).toEqual([]);
});

test("mixed physical and permanent rewards refuse atomically until their physical items fit", async () => {
  const { client, zone, c } = await ground();
  const quest = fixture([], { rewards: { xp: 25, credits: 5, items: [{ item: "SHIELD_JOLT", quantity: 1 }],
    unlocks: [{ kind: "HULL", id: NIGHT }, { kind: "DECOR", id: "DECOR_MARSHMALLOW" }] } });
  accept(c, quest.id);
  fill(c);
  standAt(h, client, npcAt("QUARTERMASTER"));
  const before = structuredClone({ containers: c.containers, credits: c.credits, xp: c.xp, unlocks: c.unlocks });
  expect(client.command("quest_complete", { questId: quest.id, choice: null })).toMatchObject({ status: "REJECTED", reason: "BAGS_FULL" });
  expect({ containers: c.containers, credits: c.credits, xp: c.xp, unlocks: c.unlocks }).toEqual(before);
  expect(c.completed.has(quest.id)).toBe(false);
  expect(ready(c, quest.id)).toBe(true);
  expect(client.all("unlock_earned")).toEqual([]);
  expect(client.command("item_destroy", { instanceId: slotsOf(c).find(Boolean)!.instanceId }).status).toBe("APPLIED");
  expect(client.command("quest_complete", { questId: quest.id, choice: null }).status).toBe("APPLIED");
  expect(countItem(c, "SHIELD_JOLT")).toBe(1);
  expect(c.unlocks.HULL.has(NIGHT)).toBe(true);
  expect(c.unlocks.DECOR.has("DECOR_MARSHMALLOW")).toBe(true);
  expect(zone.characters.load(c.id).completed.has(quest.id)).toBe(true);
});

test("failed quest persistence rolls back permanent rewards and announcements together", async () => {
  const { client, zone, c } = await ground();
  const quest = fixture([], { rewards: { xp: 25, credits: 5, unlocks: [{ kind: "DECOR", id: "DECOR_MARSHMALLOW" }] } });
  accept(c, quest.id);
  zone.characters.save(c);
  const before = structuredClone(c), announcements = client.all("unlock_earned").length;
  h.db.exec(`CREATE TRIGGER refuse_quest_unlock BEFORE INSERT ON character_flags
    WHEN NEW.kind = 'DECOR' BEGIN SELECT RAISE(ABORT, 'quest unlock write failed'); END`);
  expect(() => zone.characters.complete(c, quest.id, null)).toThrow("quest unlock write failed");
  expect(c).toEqual(before);
  expect(zone.characters.load(c.id).completed.has(quest.id)).toBe(false);
  expect(client.all("unlock_earned")).toHaveLength(announcements);
  expect(client.all("quest_completed")).toEqual([]);
});
