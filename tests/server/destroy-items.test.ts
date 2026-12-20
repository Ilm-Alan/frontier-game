// Destroying from the bags on foot: any item, quest items included. Cargo a giver handed
// over abandons its quest, which the giver offers again with the cargo; every quest item found in the world (a drop, a
// quest container) can be found again through its normal pickup.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { CONTENT, type Objective, type Quest } from "../../src/shared/content";
import { WORK_SECONDS } from "../../src/shared/rules";
import { addItems, slotsOf, type Character } from "../../src/server/character/character";
import { countItem } from "../../src/shared/loadout";
import { accept, ready } from "../../src/server/character/quests";
import type { ZoneShard } from "../../src/server/zone/shard";
import { objectiveMarkers } from "../../src/client/hud/objectives";
import { npcQuestEntries } from "../../src/shared/quests";
import { startGame } from "../harness/game";
import type { Harness, ScriptedClient } from "../harness";
import { npcAt, standAt, talk } from "../harness/zone";
import { installQuestWorld, QUEST_CONTAINER } from "../quest-world-fixture";

let h: Harness;
const fixtures: string[] = [], quests = CONTENT.quests as Record<string, Quest>;
let restoreWorld: () => void;
beforeEach(() => { restoreWorld = installQuestWorld(); });
afterEach(async () => {
  await h?.stop();
  restoreWorld();
  for (const id of fixtures) delete quests[id];
  fixtures.length = 0;
});

function fixture(objective: Objective) {
  const id = `DESTROY_SOURCE_${fixtures.length}`;
  quests[id] = {
    id, name: "Recovery fixture", level: 1, giver: "QUARTERMASTER", turnIn: "QUARTERMASTER", prerequisites: [],
    objectives: [objective], rewards: { xp: 0, credits: 0 },
    text: { offer: "Recover chips.", complete: "Thank you." },
  };
  fixtures.push(id);
  return id;
}

async function ground() {
  h = await startGame({ start: "FARADAY_STATION" });
  const client = await h.newPlayer("Ada"), zone = h.shard<ZoneShard>({ kind: "ZONE", id: "FARADAY_STATION" });
  client.dev("zone.god", { on: true });
  return { client, zone, c: zone.players.get(client.id)!.c };
}
/** Takes quest `questId` straight from the log (its prerequisites done), as its offer's Accept would. */
function taken(c: Character, questId: string) {
  for (const id of CONTENT.quests[questId]!.prerequisites) c.completed.add(id);
  accept(c, questId);
}
/** Destroys every stack of `itemId` in the bags through the command. */
function destroyAll(client: ScriptedClient, c: Character, itemId: string) {
  for (const stack of slotsOf(c).filter(stack => stack?.itemId === itemId))
    expect(client.command("item_destroy", { instanceId: stack!.instanceId }).status).toBe("APPLIED");
  expect(countItem(c, itemId)).toBe(0);
}
/** The contact browser's offers, derived from authoritative character state without skipping other jobs. */
function offers(client: ScriptedClient, npc: string): string[] {
  client.drain();
  expect(talk(h, client, npc).status).toBe("APPLIED");
  expect(client.take("dialog_open").step).toEqual({ kind: "CONVERSATION" });
  const zone = h.shard<ZoneShard>({ kind: "ZONE", id: "FARADAY_STATION" });
  return npcQuestEntries(npc, zone.characters.view(zone.players.get(client.id)!.c))
    .filter(entry => entry.kind === "OFFER").map(entry => entry.questId);
}
/** Opens chest `entityId` (its own channel while shut for this captain) and takes everything its loot window shows them. */
const loot = (client: ScriptedClient, entityId: string) => {
  const opened = client.command("interact", { entityId });
  if (opened.status !== "APPLIED") return opened;
  h.advance(WORK_SECONDS * 1000 + 200);
  return client.command("loot_take", { sourceId: entityId });
};

test("on foot an ordinary item and a quest item are destroyed", async () => {
  const { client, zone, c } = await ground();
  const [ore] = addItems(c, [{ item: "IRON_ORE", quantity: 4 }]);
  const [chip] = addItems(c, [{ item: "ORDER_CHIP", quantity: 2 }]);
  expect(client.command("item_destroy", { instanceId: ore!.instanceId }).status).toBe("APPLIED");
  expect(client.command("item_destroy", { instanceId: chip!.instanceId }).status).toBe("APPLIED");
  const saved = zone.characters.load(c.id);
  expect([countItem(saved, "IRON_ORE"), countItem(saved, "ORDER_CHIP")]).toEqual([0, 0]);
});

for (const { questId, item } of [{ questId: "SHORT_HAUL", item: "SURVEY_OPTICS_CASES" }]) {
  test(`destroying ${item}, the cargo its giver handed over, abandons ${questId}; the giver offers it again with the cargo`, async () => {
    const { client, zone, c } = await ground();
    const quest = CONTENT.quests[questId]!, quantity = quest.cargo!.find(cargo => cargo.item === item)!.quantity;
    for (const id of quest.prerequisites) c.completed.add(id);
    expect(offers(client, quest.giver!)).toContain(questId);
    standAt(h, client, npcAt(quest.giver!));
    expect(client.command("quest_accept", { questId }).status).toBe("APPLIED");
    expect(countItem(c, item)).toBe(quantity);
    expect(offers(client, quest.giver!)).not.toContain(questId);
    const stack = slotsOf(c).find(held => held?.itemId === item)!;
    expect(client.command("item_destroy", { instanceId: stack.instanceId }).status).toBe("APPLIED");
    expect(c.quests.has(questId)).toBe(false);
    expect(countItem(c, item)).toBe(0);
    expect(zone.characters.load(c.id).quests.has(questId)).toBe(false);
    expect(offers(client, quest.giver!)).toContain(questId);
    standAt(h, client, npcAt(quest.giver!));
    expect(client.command("quest_accept", { questId }).status).toBe("APPLIED");
    expect(c.quests.has(questId)).toBe(true);
    expect(countItem(c, item)).toBe(quantity);
  });
}

test("abandoning a quest still takes its cargo", async () => {
  const { client, c } = await ground();
  taken(c, "SHORT_HAUL");
  expect(countItem(c, "SURVEY_OPTICS_CASES")).toBe(3);
  expect(client.command("quest_abandon", { questId: "SHORT_HAUL" }).status).toBe("APPLIED");
  expect(countItem(c, "SURVEY_OPTICS_CASES")).toBe(0);
});

for (const { questId, item, enemy } of [
  { questId: "CROSSED_WIRES", item: "ORDER_CHIP", enemy: "MAINTENANCE_DRONE" },
]) {
  test(`${item} destroyed drops again from a ${enemy} for ${questId}, its step back to what is carried`, async () => {
    const { client, zone, c } = await ground();
    const objective = CONTENT.quests[questId]!.objectives.find(o => o.kind === "GET" && o.target === item)!;
    taken(c, questId);
    zone.characters.give(c, [{ item, quantity: objective.count }], "LOOT");
    zone.characters.derive(c);
    expect(c.quests.get(questId)![objective.id]).toBe(objective.count);
    destroyAll(client, c, item);
    expect(c.quests.has(questId)).toBe(true);
    expect(c.quests.get(questId)![objective.id]).toBe(0);
    expect(ready(c, questId)).toBe(false);
    // The quest log asks for it again, so its marker shows the enemies again.
    expect(objectiveMarkers(zone.characters.view(c), "FARADAY_STATION").some(marker => marker.id === `${questId}:${objective.id}`)).toBe(true);
    zone.random = () => 0;
    standAt(h, client, [-2, 0, -25], Math.PI);
    const bot = zone.encounters.spawnDev(client.id, enemy, CONTENT.enemies[enemy]!.levels[0], [-2, 0, -27], Math.PI, h.now());
    bot.entity.shields!.value = 1;
    expect(client.command("cast", { abilityId: "PUNCH", targetId: bot.entity.id }).status).toBe("APPLIED");
    expect(bot.entity.defeated).toBe(true);
    const index = bot.loot.get(client.id)?.findIndex(stack => stack?.itemId === item) ?? -1;
    expect(index).toBeGreaterThanOrEqual(0);
    expect(client.command("loot_take", { sourceId: bot.entity.id, index }).status).toBe("APPLIED");
    expect(countItem(c, item)).toBe(1);
    expect(c.quests.get(questId)![objective.id]).toBe(1);
  });
}

test("destroying a container quest item makes it available in that container again", async () => {
  const { client, zone, c } = await ground();
  const tin = CONTENT.zones.FARADAY_STATION!.containers.find(({ id }) => id === QUEST_CONTAINER)!;
  const questId = fixture({
    id: "RECOVER", kind: "GET", target: "ORDER_CHIP", count: 1, label: "Recover the chip",
    place: { kind: "GROUND", zone: "FARADAY_STATION", target: tin.id },
    source: { kind: "CONTAINER", container: tin.id },
  });
  taken(c, questId);
  standAt(h, client, [...tin.position], tin.yaw);
  expect(loot(client, `chest-${tin.id}`).status).toBe("APPLIED");
  expect(ready(c, questId)).toBe(true);
  expect(client.command("interact", { entityId: `chest-${tin.id}` })).toMatchObject({ status: "REJECTED", reason: "CHEST_EMPTY" });
  destroyAll(client, c, "ORDER_CHIP");
  expect(ready(c, questId)).toBe(false);
  expect(objectiveMarkers(zone.characters.view(c), "FARADAY_STATION").some(marker => marker.targetIds.includes(tin.id))).toBe(true);
  expect(loot(client, `chest-${tin.id}`).status).toBe("APPLIED");
  expect(countItem(c, "ORDER_CHIP")).toBe(1);
  expect(ready(c, questId)).toBe(true);
});
