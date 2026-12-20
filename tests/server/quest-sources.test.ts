import { afterEach, beforeEach, expect, test } from "bun:test";
import { CONTENT, type Objective, type Quest, type ZoneContainer } from "../../src/shared/content";
import { WORK_SECONDS } from "../../src/shared/rules";
import { addItems, slotsOf } from "../../src/server/character/character";
import { countItem, takeItem } from "../../src/shared/loadout";
import { stackLimit } from "../../src/shared/inventory";
import { accept, ready } from "../../src/server/character/quests";
import type { ZoneShard } from "../../src/server/zone/shard";
import { startGame } from "../harness/game";
import type { Harness, ScriptedClient } from "../harness";
import { npcAt, standAt } from "../harness/zone";
import { installQuestWorld, QUEST_CONTAINER } from "../quest-world-fixture";
import { installQuestStarter, STARTER_GROUND_ENEMY, STARTER_ITEM } from "../quest-starter-fixture";

// Where quest items come from: chance-based drops and personal quest containers.
let h: Harness;
const quests = CONTENT.quests as Record<string, Quest>;
const fixtures: string[] = [];
let restoreWorld: () => void;
beforeEach(() => { restoreWorld = installQuestWorld(); });
afterEach(async () => {
  await h?.stop();
  restoreWorld();
  for (const id of fixtures) delete quests[id];
  fixtures.length = 0;
});

function fixture(objectives: Objective[]): Quest {
  const id = `SOURCE_QUEST_${fixtures.length}`;
  const quest: Quest = {
    id, name: "Source quest", level: 1, giver: "QUARTERMASTER", turnIn: "QUARTERMASTER", prerequisites: [],
    objectives, rewards: { xp: 0, credits: 0 }, text: { offer: "Find the item.", complete: "Thank you." },
  };
  quests[id] = quest;
  fixtures.push(id);
  return quest;
}

async function ground() {
  h = await startGame({ start: "FARADAY_STATION" });
  const client = await h.newPlayer("Ada"), zone = h.shard<ZoneShard>({ kind: "ZONE", id: "FARADAY_STATION" });
  const player = zone.players.get(client.id)!;
  client.dev("zone.god", { on: true });
  return { client, zone, c: player.c };
}
const work = (client: ScriptedClient, entityId: string) => {
  const started = client.command("interact", { entityId });
  if (started.status === "APPLIED") h.jump(WORK_SECONDS * 1000 + 200);
  return started;
};
/** Opens chest `entityId` (its own channel while shut for this captain) and takes everything its loot window shows them. */
const loot = (client: ScriptedClient, entityId: string) => {
  const opened = work(client, entityId);
  return opened.status === "APPLIED" ? client.command("loot_take", { sourceId: entityId }) : opened;
};

test("a chance-based quest drop comes only on a winning roll, for each captain still needing it", async () => {
  const { client, zone, c } = await ground();
  const quest = fixture([{
    id: "RECOVER", kind: "GET", target: "ORDER_CHIP", count: 2, label: "Recover two chips",
    place: { kind: "GROUND", zone: "FARADAY_STATION", target: "MAINTENANCE_DRONE" },
    source: { kind: "DROP", enemies: ["MAINTENANCE_DRONE"], percent: 60 },
  }]);
  accept(c, quest.id);
  standAt(h, client, [-2, 0, -25], Math.PI);
  const kill = (roll: number) => {
    zone.random = () => roll;
    const bot = zone.encounters.spawnDev(client.id, "MAINTENANCE_DRONE", CONTENT.enemies.MAINTENANCE_DRONE!.levels[1], [-2, 0, -27], 0, h.now());
    bot.entity.shields!.value = 1;
    expect(client.command("cast", { abilityId: "PUNCH", targetId: bot.entity.id }).status).toBe("APPLIED");
    expect(bot.entity.defeated).toBe(true);
    h.jump(1600);
    return bot.loot.get(client.id)?.some(stack => stack?.itemId === "ORDER_CHIP") ?? false;
  };
  expect(kill(0.6)).toBe(false);
  expect(kill(0.59)).toBe(true);
});

test("found offers drop privately only while wanted and accept consumes before adding identical cargo", async () => {
  const { quest, restore } = installQuestStarter();
  try {
    const { client, zone, c } = await ground();
    const other = await h.newPlayer("Other");
    zone.players.get(other.id)!.c.completed.add(quest.id);
    const kill = () => {
      standAt(h, client, [-2, 0, -25], Math.PI);
      standAt(h, other, [-3, 0, -25], Math.PI);
      const bot = zone.encounters.spawnDev(client.id, STARTER_GROUND_ENEMY, 1, [-2, 0, -27], 0, h.now());
      bot.entity.shields!.value = 1;
      zone.encounters.claim(bot, other.id, h.now(), 1);
      expect(client.command("cast", { abilityId: "PUNCH", targetId: bot.entity.id }).status).toBe("APPLIED");
      expect(bot.loot.get(other.id)?.some(stack => stack?.itemId === STARTER_ITEM) ?? false).toBe(false);
      h.jump(1600);
      return bot.loot.get(client.id)?.some(stack => stack?.itemId === STARTER_ITEM) ?? false;
    };
    expect(client.command("quest_accept", { questId: quest.id }).reason).toBe("QUEST_UNAVAILABLE");
    expect(kill()).toBe(true);
    addItems(c, [{ item: STARTER_ITEM, quantity: 1 }]);
    expect(kill()).toBe(false);
    quest.cargo = [{ item: STARTER_ITEM, quantity: 1 }];
    expect(client.command("quest_accept", { questId: quest.id }).status).toBe("APPLIED");
    expect(c.quests.has(quest.id)).toBe(true);
    expect(countItem(c, STARTER_ITEM)).toBe(1);
    expect(client.command("quest_accept", { questId: quest.id }).reason).toBe("QUEST_UNAVAILABLE");
    takeItem(c, STARTER_ITEM, 1);
    expect(kill()).toBe(false);
    c.quests.delete(quest.id);
    c.completed.add(quest.id);
    expect(client.command("quest_accept", { questId: quest.id }).reason).toBe("QUEST_UNAVAILABLE");
    expect(kill()).toBe(false);
  } finally { restore(); }
});

test("a quest container opens for each captain with their own channel, shows each only their own quest item, and stays", async () => {
  const { client, zone, c } = await ground();
  const bo = await h.newPlayer("Bo"), cb = zone.players.get(bo.id)!.c;
  bo.dev("zone.god", { on: true });
  const tin = CONTENT.zones.FARADAY_STATION!.containers.find(({ id }) => id === QUEST_CONTAINER)!, chest = `chest-${tin.id}`;
  const quest = fixture([{
    id: "TIN", kind: "GET", target: "ORDER_CHIP", count: 1, label: "Find it in the tin",
    place: { kind: "GROUND", zone: "FARADAY_STATION", target: tin.id }, source: { kind: "CONTAINER", container: tin.id },
  }]);
  standAt(h, client, [...tin.position], tin.yaw);
  standAt(h, bo, [tin.position[0], tin.position[1], tin.position[2] - 0.6], tin.yaw);
  // Nothing in it for a captain without the quest.
  expect(client.command("interact", { entityId: chest })).toMatchObject({ status: "REJECTED", reason: "CHEST_EMPTY" });
  accept(c, quest.id);
  accept(cb, quest.id);
  const before = slotsOf(c).filter(Boolean).length;
  expect(client.command("interact", { entityId: chest }).status).toBe("APPLIED");
  expect(bo.command("interact", { entityId: chest }).status).toBe("APPLIED");
  h.jump(WORK_SECONDS * 1000 + 200);
  // Open, it shows each their own item in their loot window; nothing is theirs until they take it.
  for (const [captain, each] of [[client, c], [bo, cb]] as const) {
    expect(captain.view.get(chest)?.opened).toBe(true);
    expect(captain.all("loot_window").at(-1)).toMatchObject({ sourceId: chest, name: tin.name, items: [{ itemId: "ORDER_CHIP", count: 1 }] });
    expect(countItem(each, "ORDER_CHIP")).toBe(0);
  }
  expect(client.command("loot_take", { sourceId: chest, index: 0 }).status).toBe("APPLIED");
  expect(client.all("loot_closed").at(-1)).toEqual({ sourceId: chest });
  // Bo's own chip is still in his window.
  expect(bo.all("loot_closed")).toEqual([]);
  expect(bo.command("loot_take", { sourceId: chest }).status).toBe("APPLIED");
  for (const each of [c, cb]) {
    expect(countItem(each, "ORDER_CHIP")).toBe(1);
    expect(ready(each, quest.id)).toBe(true);
  }
  expect(slotsOf(c).filter(Boolean).length).toBe(before + 1);
  // Taken, it has nothing more for them, and it never goes.
  expect(client.command("interact", { entityId: chest })).toMatchObject({ status: "REJECTED", reason: "CHEST_EMPTY" });
  h.jump(60 * 60_000 + 100);
  client.drain();
  expect(client.view.has(chest)).toBe(true);
});

test("Set Aside's pistol case is taken from the Recovery locker's loot window; the turn-in opens the case", async () => {
  const { client, c } = await ground();
  const locker = "chest-RECOVERY_LOCKER", at = CONTENT.zones.FARADAY_STATION!.containers.find(({ id }) => id === "RECOVERY_LOCKER")!;
  // In front of its doors.
  standAt(h, client, [at.position[0] + Math.sin(at.yaw) * 0.7, 0, at.position[2] + Math.cos(at.yaw) * 0.7], at.yaw + Math.PI);
  expect(client.command("interact", { entityId: locker })).toMatchObject({ status: "REJECTED", reason: "CHEST_EMPTY" });
  accept(c, "SET_ASIDE");
  expect(work(client, locker).status).toBe("APPLIED");
  expect(client.all("loot_window").at(-1)).toMatchObject({ sourceId: locker, items: [{ itemId: "LOCKED_PISTOL_CASE", count: 1 }] });
  expect(client.command("loot_take", { sourceId: locker }).status).toBe("APPLIED");
  expect([countItem(c, "LOCKED_PISTOL_CASE"), ready(c, "SET_ASIDE")]).toEqual([1, true]);
  expect(client.command("interact", { entityId: locker })).toMatchObject({ status: "REJECTED", reason: "CHEST_EMPTY" });
  standAt(h, client, npcAt("DRONE_TECH"));
  expect(client.command("quest_complete", { questId: "SET_ASIDE", choice: null }).status).toBe("APPLIED");
  expect([countItem(c, "LOCKED_PISTOL_CASE"), countItem(c, "FERRYLIGHT_PISTOL")]).toEqual([0, 1]);
});

test("GO arrival reaches the physical core from its far side, not empty floor away from it", async () => {
  const { client, c } = await ground();
  const quest = fixture([{
    id: "ARRIVE", kind: "GO", target: "REACTOR_CORE", count: 1, label: "Reach the launch core", feedback: "Core reached",
    place: { kind: "GROUND", zone: "FARADAY_STATION", target: "REACTOR_CORE" },
  }]);
  accept(c, quest.id);
  standAt(h, client, [0, 0, -102.2]);
  expect(ready(c, quest.id)).toBe(false);
  expect(c.quests.get(quest.id)?.ARRIVE ?? 0).toBe(0);
  standAt(h, client, [0, 0, -111.8]);
  expect(c.quests.get(quest.id)?.ARRIVE).toBe(1);
  expect(ready(c, quest.id)).toBe(true);
});

/** Set the fixture's distinct quest items before creating the authoritative zone. */
function questContainer(items: ZoneContainer["items"]) {
  const container = CONTENT.zones.FARADAY_STATION!.containers.find(({ id }) => id === QUEST_CONTAINER)!;
  container.items = items;
  return container;
}

function collectObjective(id: string, target: string, count: number, container: ZoneContainer): Objective {
  return { id, kind: "GET", target, count, label: `Collect ${target}`,
    place: { kind: "GROUND", zone: "FARADAY_STATION", target: "OBSERVATION" },
    source: { kind: "CONTAINER", container: container.id } };
}

test("multi-quantity personal finds persist through reload, reconnect and transfers without repeat grants", async () => {
  const tin = questContainer([{ item: "ORDER_CHIP", quantity: 4 }]);
  const { client, zone, c } = await ground();
  const bo = await h.newPlayer("Bo"), other = zone.players.get(bo.id)!.c;
  bo.dev("zone.god", { on: true });
  const quest = fixture([collectObjective("GET", "ORDER_CHIP", 4, tin)]);
  for (const [captain, character] of [[client, c], [bo, other]] as const) {
    accept(character, quest.id);
    standAt(h, captain, [...tin.position]);
  }
  expect(loot(client, `chest-${tin.id}`).status).toBe("APPLIED");
  expect(countItem(c, "ORDER_CHIP")).toBe(4);
  expect(loot(client, `chest-${tin.id}`)).toMatchObject({ status: "REJECTED", reason: "CHEST_EMPTY" });
  const inventory = structuredClone(c.containers);
  expect(zone.characters.load(c.id).containers).toEqual(inventory);
  client.close();
  const again = h.connect((await h.login("player_ada")).identity);
  again.take("session_ready");
  expect(zone.players.get(again.id)!.c.containers).toEqual(inventory);
  again.dev("dev.goto", { address: { kind: "ZONE", id: "ELLIS_YARD" }, arrival: { kind: "NEW" } });
  const transferred = h.shard<ZoneShard>({ kind: "ZONE", id: "ELLIS_YARD" }).players.get(again.id)!.c;
  expect(transferred.containers).toEqual(inventory);
  again.dev("dev.goto", { address: { kind: "ZONE", id: "FARADAY_STATION" }, arrival: { kind: "NEW" } });
  again.dev("zone.god", { on: true });
  standAt(h, again, [...tin.position]);
  expect(loot(again, `chest-${tin.id}`)).toMatchObject({ status: "REJECTED", reason: "CHEST_EMPTY" });
  expect(loot(bo, `chest-${tin.id}`).status).toBe("APPLIED");
  expect(countItem(other, "ORDER_CHIP")).toBe(4);
  expect(ready(other, quest.id)).toBe(true);
});

test("a quest container gives what the bags hold: short of bag space, its window keeps the rest and says why", async () => {
  const tin = questContainer([{ item: "ORDER_CHIP", quantity: 3 }, { item: "BALLAST_CELL", quantity: 2 }]);
  const { client, zone, c } = await ground();
  const quest = fixture([
    collectObjective("COUPLERS", "ORDER_CHIP", 3, tin),
    collectObjective("BALLAST", "BALLAST_CELL", 2, tin),
  ]);
  accept(c, quest.id);
  addItems(c, [{ item: "BAYWARD_PULSE_GUN", quantity: slotsOf(c).filter(stack => !stack).length - 1 }]);
  standAt(h, client, [...tin.position]);
  expect(loot(client, `chest-${tin.id}`).status).toBe("APPLIED");
  expect([countItem(c, "ORDER_CHIP"), countItem(c, "BALLAST_CELL")]).toEqual([3, 0]);
  const left = client.all("loot_window").at(-1)!;
  expect(left.refused).toBe("BAGS_FULL");
  expect(left.items).toMatchObject([{ itemId: "BALLAST_CELL", count: 2 }]);
  const before = structuredClone(c.containers), received = client.all("item_received").length;
  expect(client.command("loot_take", { sourceId: `chest-${tin.id}` })).toMatchObject({ status: "REJECTED", reason: "BAGS_FULL" });
  expect(c.containers).toEqual(before);
  expect(client.all("item_received").length).toBe(received);
  const spare = slotsOf(c).find(stack => stack?.itemId === "BAYWARD_PULSE_GUN")!;
  expect(client.command("item_destroy", { instanceId: spare.instanceId }).status).toBe("APPLIED");
  // Opened already, it shows its window again at once.
  expect(loot(client, `chest-${tin.id}`).status).toBe("APPLIED");
  expect([countItem(c, "ORDER_CHIP"), countItem(c, "BALLAST_CELL")]).toEqual([3, 2]);
  expect(zone.characters.load(c.id).containers).toEqual(c.containers);
  expect(loot(client, `chest-${tin.id}`)).toMatchObject({ status: "REJECTED", reason: "CHEST_EMPTY" });
});

test("overlapping objectives and quests grant only the largest requirement and replace exactly the partial loss", async () => {
  // The largest requirement runs three past one stack, so losing the short stack is a partial loss.
  const most = stackLimit("ORDER_CHIP") + 3;
  const tin = questContainer([{ item: "ORDER_CHIP", quantity: most + 2 }]);
  const { client, zone, c } = await ground();
  const quest = fixture([collectObjective("FIRST", "ORDER_CHIP", 4, tin), collectObjective("SECOND", "ORDER_CHIP", most - 1, tin)]);
  const second = fixture([collectObjective("OTHER", "ORDER_CHIP", most, tin)]);
  accept(c, quest.id); accept(c, second.id);
  standAt(h, client, [...tin.position]);
  expect(loot(client, `chest-${tin.id}`).status).toBe("APPLIED");
  expect(countItem(c, "ORDER_CHIP")).toBe(most);
  expect(ready(c, quest.id)).toBe(true);
  expect(ready(c, second.id)).toBe(true);
  expect(loot(client, `chest-${tin.id}`)).toMatchObject({ status: "REJECTED", reason: "CHEST_EMPTY" });
  const lost = slotsOf(c).find(stack => stack?.itemId === "ORDER_CHIP" && stack.count === 3)!;
  expect(client.command("item_destroy", { instanceId: lost.instanceId }).status).toBe("APPLIED");
  expect(countItem(c, "ORDER_CHIP")).toBe(most - 3);
  expect(ready(c, quest.id)).toBe(false);
  expect(ready(c, second.id)).toBe(false);
  expect(countItem(zone.characters.load(c.id), "ORDER_CHIP")).toBe(most - 3);
  expect(client.view.get(`chest-${tin.id}`)?.opened).toBe(true);
  expect(loot(client, `chest-${tin.id}`).status).toBe("APPLIED");
  expect(countItem(c, "ORDER_CHIP")).toBe(most);
  expect(ready(c, quest.id)).toBe(true);
  expect(ready(c, second.id)).toBe(true);
});

test("container eligibility ignores appearance but respects prerequisites and already carried requirements", async () => {
  const tin = questContainer([{ item: "ORDER_CHIP", quantity: 2 }, { item: "BALLAST_CELL", quantity: 1 }]);
  const { client, zone, c } = await ground();
  const ballast = collectObjective("BALLAST", "BALLAST_CELL", 1, tin);
  ballast.after = "GATE";
  const quest = fixture([
    collectObjective("COUPLERS", "ORDER_CHIP", 2, tin),
    { id: "GATE", kind: "USE", target: "FABRICATOR_HOUSING", count: 1, label: "Open", feedback: "Housing opened",
      place: { kind: "GROUND", zone: "FARADAY_STATION", target: "FABRICATOR_HOUSING" } },
    ballast,
  ]);
  accept(c, quest.id);
  standAt(h, client, [...tin.position]);
  expect(loot(client, `chest-${tin.id}`).status).toBe("APPLIED");
  expect(countItem(c, "BALLAST_CELL")).toBe(0);
  expect(loot(client, `chest-${tin.id}`)).toMatchObject({ status: "REJECTED", reason: "CHEST_EMPTY" });
  zone.characters.event(c, { kind: "USE", target: "FABRICATOR_HOUSING" });
  expect(loot(client, `chest-${tin.id}`).status).toBe("APPLIED");
  expect([countItem(c, "ORDER_CHIP"), countItem(c, "BALLAST_CELL")]).toEqual([2, 1]);
  const extra = fixture([collectObjective("GET", "ORDER_CHIP", 2, tin)]);
  accept(c, extra.id);
  expect(loot(client, `chest-${tin.id}`)).toMatchObject({ status: "REJECTED", reason: "CHEST_EMPTY" });
});

test.each(["quest_complete", "quest_abandon"] as const)("%s removes container eligibility until a quest needs the item again", async op => {
  const tin = questContainer([{ item: "ORDER_CHIP", quantity: 2 }]);
  const { client, zone, c } = await ground();
  const quest = fixture([collectObjective("GET", "ORDER_CHIP", 2, tin)]);
  accept(c, quest.id);
  standAt(h, client, [...tin.position]);
  expect(loot(client, `chest-${tin.id}`).status).toBe("APPLIED");
  standAt(h, client, npcAt("QUARTERMASTER"));
  expect((op === "quest_complete" ? client.command(op, { questId: quest.id, choice: null }) :
    client.command(op, { questId: quest.id })).status).toBe("APPLIED");
  expect(c.quests.has(quest.id)).toBe(false);
  expect(zone.characters.load(c.id).quests.has(quest.id)).toBe(false);
  expect(countItem(c, "ORDER_CHIP")).toBe(0);
  standAt(h, client, [...tin.position]);
  expect(loot(client, `chest-${tin.id}`)).toMatchObject({ status: "REJECTED", reason: "CHEST_EMPTY" });
  if (op === "quest_abandon") {
    accept(c, quest.id);
    expect(loot(client, `chest-${tin.id}`).status).toBe("APPLIED");
    expect(countItem(c, "ORDER_CHIP")).toBe(2);
  }
});

test("a scattered find gives one of its item at each place, and a place taken from is empty while its captain carries any", async () => {
  const tin = questContainer([{ item: "ORDER_CHIP", quantity: 3 }]) as { -readonly [K in keyof ZoneContainer]: ZoneContainer[K] };
  tin.others = [{ position: [0, 0, -25], yaw: 0 }, { position: [2, 0, -25], yaw: 0 }];
  const { client, c } = await ground();
  const quest = fixture([collectObjective("GET", "ORDER_CHIP", 3, tin)]);
  accept(c, quest.id);
  const places = [tin, ...tin.others].map((place, k) => ({ at: [...place.position] as [number, number, number], chest: `chest-${tin.id}${k ? `:${k}` : ""}` }));
  for (const [k, { at, chest }] of places.entries()) {
    standAt(h, client, at);
    expect(loot(client, chest).status).toBe("APPLIED");
    expect(countItem(c, "ORDER_CHIP")).toBe(k + 1);
    // One each: the place it came from has no more, however many the quest still wants.
    expect(client.command("interact", { entityId: chest })).toMatchObject({ status: "REJECTED", reason: "CHEST_EMPTY" });
  }
  expect(ready(c, quest.id)).toBe(true);
  // Carrying none again, each place gives as it first did.
  takeItem(c, "ORDER_CHIP", 3);
  standAt(h, client, places[0]!.at);
  expect(loot(client, places[0]!.chest).status).toBe("APPLIED");
  expect(countItem(c, "ORDER_CHIP")).toBe(1);
});
