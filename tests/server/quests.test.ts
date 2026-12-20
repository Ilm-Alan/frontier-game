import { expect, test } from "bun:test";
import { addItems, newCharacter } from "../../src/server/character/character";
import { countItem, takeItem } from "../../src/shared/loadout";
import { abandon, accept, derive, progress, ready } from "../../src/server/character/quests";
import { CONTENT } from "../../src/shared/content";
import { itemPrice } from "../../src/shared/vendors";
import { withQuestCompleted } from "../../src/client/hud/quests";
import type { Stack } from "../../src/shared/protocol/zone";
import { DEFAULT_COLOURS } from "../../src/shared/suit";
import { Characters } from "../../src/server/character";
import { startHarness } from "../harness";
import { shard as plain } from "../harness/plain-shard";

function character(questId: string) {
  const stack = (itemId: string): Stack => ({ instanceId: crypto.randomUUID(), itemId, count: 1 });
  const c = newCharacter("ada", "Ada", DEFAULT_COLOURS, stack("BAYWARD_PULSE_GUN"), {
    MATRIX: stack("BRASS_BELL_MATRIX"), PLATING: stack("BRASS_BELL_PLATING"), DAMPENER: stack("BRASS_BELL_DAMPENER"),
    CONDUIT: stack("BRASS_BELL_CONDUIT"), STABILISER: stack("BRASS_BELL_STABILISER"),
    RELAY: null, OPTICS: null, COOLANT: null, CAPACITOR: null, REACTOR: null, SERVOS: null, GYRO: null,
    MOD_1: null, MOD_2: null, MOD_3: null, MOD_4: null,
  });
  for (const prerequisite of CONTENT.quests[questId]!.prerequisites) c.completed.add(prerequisite);
  accept(c, questId);
  return c;
}

test("quest acceptance order survives progress, shard reloads and abandoning then accepting again", async () => {
  const h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
  try {
    const client = await h.newPlayer("Ada");
    const characters = new Characters({
      db: h.db, scope: "ZONE:FARADAY_STATION", now: () => h.now(), wallNow: () => h.wallNow(), send() {},
    });
    const ids = ["ROCK_HOUNDS", "PAPERWORK", "OPEN_THE_HOUSING"];
    let c = characters.load(client.id);
    for (const id of ids) {
      for (const prerequisite of CONTENT.quests[id]!.prerequisites) c.completed.add(prerequisite);
      accept(c, id);
    }
    characters.save(c);
    c = characters.load(client.id);
    expect([...c.quests.keys()]).toEqual(ids);
    progress(c, { kind: "USE", target: "HULL_REGISTRY" });
    characters.save(c);
    c = characters.load(client.id);
    expect(ready(c, "PAPERWORK")).toBe(true);
    expect([...c.quests.keys()]).toEqual(ids);
    abandon(c, "ROCK_HOUNDS");
    accept(c, "ROCK_HOUNDS");
    characters.save(c);
    expect([...characters.load(client.id).quests.keys()]).toEqual(["PAPERWORK", "OPEN_THE_HOUSING", "ROCK_HOUNDS"]);
  } finally {
    await h.stop();
  }
});

const SPRAYERS = CONTENT.quests.CLEAR_THE_GARDEN_LINES!.objectives.find(({ id }) => id === "SPRAYERS_DOWN")!.count;

test("the garden's valves close in any order, before or among its sprayer kills", () => {
  const questId = "CLEAR_THE_GARDEN_LINES", c = character(questId);
  for (const target of ["GARDEN_VALVE_SOUTH", "GARDEN_VALVE_EAST", "GARDEN_VALVE_EAST"]) progress(c, { kind: "USE", target });
  progress(c, { kind: "DEFEAT", target: "IRRIGATION_SPRAYER" }, SPRAYERS - 1);
  progress(c, { kind: "USE", target: "GARDEN_VALVE_WEST" });
  expect(c.quests.get(questId)).toEqual({ VALVE_SOUTH: 1, VALVE_EAST: 1, SPRAYERS_DOWN: SPRAYERS - 1, VALVE_WEST: 1 });
  expect(ready(c, questId)).toBe(false);
  progress(c, { kind: "DEFEAT", target: "IRRIGATION_SPRAYER" });
  expect(ready(c, questId)).toBe(true);
});

test.each([0, 5])("Ballast's crane requires five collected cells, independent of %s loader kills", (kills) => {
  const questId = "BALLAST", c = character(questId);
  if (kills) progress(c, { kind: "DEFEAT", target: "HEAVY_LOADER" }, kills);
  progress(c, { kind: "USE", target: "LIFT_CRANE_CONSOLE" });
  expect(c.quests.get(questId)).toEqual({});
  addItems(c, [{ item: "BALLAST_CELL", quantity: 4 }]);
  derive(c);
  progress(c, { kind: "USE", target: "LIFT_CRANE_CONSOLE" });
  expect(c.quests.get(questId)).toEqual({ CELLS: 4 });
  addItems(c, [{ item: "BALLAST_CELL", quantity: 1 }]);
  derive(c);
  expect(ready(c, questId)).toBe(false);
  progress(c, { kind: "USE", target: "LIFT_CRANE_CONSOLE" });
  expect(c.quests.get(questId)).toEqual({ CELLS: 5, CONSOLE: 1 });
  expect(ready(c, questId)).toBe(true);
});

test.each([
  { pumps: ["REACTOR_PUMP_SOUTH_EAST", "REACTOR_PUMP_NORTH_WEST", "REACTOR_PUMP_SOUTH_WEST", "REACTOR_PUMP_NORTH_EAST"] },
  { pumps: ["REACTOR_PUMP_NORTH_EAST", "REACTOR_PUMP_SOUTH_WEST", "REACTOR_PUMP_NORTH_WEST", "REACTOR_PUMP_SOUTH_EAST"] },
])("the reactor's pumps drain in order %j while Old Hoist stands, and the core waits for every pump", ({ pumps }) => {
  const questId = "HEART_OF_THE_STATION", c = character(questId);
  progress(c, { kind: "USE", target: "REACTOR_CORE" });
  expect(c.quests.get(questId)).toEqual({});
  for (const pump of pumps.slice(0, -1)) {
    progress(c, { kind: "USE", target: pump });
    progress(c, { kind: "USE", target: pump });
    progress(c, { kind: "USE", target: "REACTOR_CORE" });
    expect(c.quests.get(questId)?.CORE).toBeUndefined();
  }
  progress(c, { kind: "USE", target: pumps.at(-1)! });
  progress(c, { kind: "USE", target: "REACTOR_CORE" });
  expect(c.quests.get(questId)?.CORE).toBe(1);
  expect(ready(c, questId)).toBe(false);
  progress(c, { kind: "DEFEAT", target: "OLD_HOIST" });
  expect(ready(c, questId)).toBe(true);
});

test("Magpie needs only its named robot, not another maintenance drone quota", () => {
  const questId = "MAGPIE", c = character(questId);
  progress(c, { kind: "DEFEAT", target: "MAINTENANCE_DRONE" }, 4);
  expect(ready(c, questId)).toBe(false);
  progress(c, { kind: "DEFEAT", target: "MAGPIE" });
  expect(ready(c, questId)).toBe(true);
  const fresh = character(questId);
  progress(fresh, { kind: "DEFEAT", target: "MAGPIE" });
  expect(ready(fresh, questId)).toBe(true);
});

test.each([false, true])("Highport handover guarantees its unlock, and one already owned pays nothing extra: %s", async (owned) => {
  const h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
  try {
    const client = await h.newPlayer("Ada");
    const sent: { op: string; data: unknown }[] = [];
    const service = (scope: string) => new Characters({
      db: h.db, scope, now: () => h.now(), wallNow: () => h.wallNow(),
      send(_id, op, data) { sent.push({ op, data }); },
    });
    const ground = service("ZONE:FARADAY_STATION"), space = service("SYSTEM:SOL"), highport = service("ZONE:LUNAR_HIGHPORT");
    const c = ground.load(client.id);
    c.completed.add("HOME_PORT");
    const reward = CONTENT.quests.BEYOND_THE_BOW!.rewards.unlocks![0]!;
    if (owned) c.unlocks[reward.kind].add(reward.id);
    accept(c, "BEYOND_THE_BOW");
    ground.save(c);
    const flying = space.load(client.id);
    expect(flying.quests.get("BEYOND_THE_BOW")).toEqual({});
    space.save(flying);
    const ashore = highport.load(client.id), before = ashore.credits;
    expect(ready(ashore, "BEYOND_THE_BOW")).toBe(true);
    highport.complete(ashore, "BEYOND_THE_BOW", null);
    highport.save(ashore);
    const { credits, items = [], xp } = CONTENT.quests.BEYOND_THE_BOW!.rewards;
    expect(ashore.credits).toBe(before + credits);
    expect(ashore.unlocks[reward.kind].has(reward.id)).toBe(true);
    const reloaded = space.load(client.id);
    expect(reloaded.quests.has("BEYOND_THE_BOW")).toBe(false);
    expect(reloaded.completed.has("BEYOND_THE_BOW")).toBe(true);
    expect(reloaded.unlocks[reward.kind].has(reward.id)).toBe(true);
    expect(reloaded.credits).toBe(ashore.credits);
    expect(sent).toContainEqual({ op: "quest_completed", data: {
      questId: "BEYOND_THE_BOW", unlocks: owned ? [] : [reward],
      items: items.map(({ item, quantity }) => ({ itemId: item, count: quantity })), credits, xp,
    } });
  } finally {
    await h.stop();
  }
});

test("GET from vendors and loot persists after the items leave the bags", async () => {
  const h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
  try {
    const client = await h.newPlayer("Ada");
    const received: unknown[] = [];
    const characters = new Characters({
      db: h.db, scope: "ZONE:FARADAY_STATION", now: () => h.now(), wallNow: () => h.wallNow(),
      send(_id, op, data) { if (op === "item_received") received.push(data); },
    });
    const c = characters.load(client.id);
    for (const id of CONTENT.quests.ROCK_HOUNDS!.prerequisites) c.completed.add(id);
    accept(c, "ROCK_HOUNDS");
    const samples = CONTENT.quests.ROCK_HOUNDS!.objectives.find(o => o.id === "SAMPLES")!.count;
    for (const source of ["VENDOR", "LOOT"] as const) {
      characters.give(c, [{ item: "IRON_CORE_SAMPLE", quantity: samples / 2 }], source);
      expect(takeItem(c, "IRON_CORE_SAMPLE", samples / 2)).toBe(true);
      characters.derive(c);
    }
    expect(c.quests.get("ROCK_HOUNDS")?.SAMPLES).toBe(samples);
    expect(countItem(c, "IRON_CORE_SAMPLE")).toBe(0);
    characters.save(c);
    expect(characters.load(client.id).quests.get("ROCK_HOUNDS")?.SAMPLES).toBe(samples);
    expect(received).toHaveLength(2);
  } finally {
    await h.stop();
  }
});

test.each([false, true])("Lane Pirates unlocks Missile Rack when unowned, and refunds its shelf price in credits when already unlocked: %s", async (owned) => {
  const h = await startHarness({ modules: { ZONE: plain, SYSTEM: plain } });
  try {
    const client = await h.newPlayer("Ada");
    const sent: { op: string; data: unknown }[] = [];
    const characters = new Characters({
      db: h.db, scope: "ZONE:LUNAR_HIGHPORT", now: () => h.now(), wallNow: () => h.wallNow(),
      send(_id, op, data) { sent.push({ op, data }); },
    });
    const c = characters.load(client.id);
    for (const prerequisite of CONTENT.quests.LANE_PIRATES!.prerequisites) c.completed.add(prerequisite);
    if (owned) c.unlocks.UPGRADE.add("MISSILE_RACK");
    accept(c, "LANE_PIRATES");
    progress(c, { kind: "DEFEAT", target: "BLOCKADE_CUTTER" }, 3);
    expect(ready(c, "LANE_PIRATES")).toBe(true);
    const { credits, xp } = CONTENT.quests.LANE_PIRATES!.rewards;
    const refund = owned ? itemPrice("BLUEPRINT_MISSILE_RACK")! : 0;
    const before = c.credits;
    const predicted = withQuestCompleted(characters.view(c), "LANE_PIRATES", null);
    expect(typeof predicted).toBe("object");
    if (typeof predicted !== "string") expect(predicted.credits).toBe(before + credits + refund);
    characters.complete(c, "LANE_PIRATES", null);
    characters.save(c);
    expect(c.credits).toBe(before + credits + refund);
    expect(c.unlocks.UPGRADE.has("MISSILE_RACK")).toBe(true);
    expect(sent).toContainEqual({ op: "quest_completed", data: {
      questId: "LANE_PIRATES",
      unlocks: owned ? [] : [{ kind: "UPGRADE", id: "MISSILE_RACK" }],
      items: [],
      credits,
      xp,
      ...(owned ? { refunded: [{ kind: "UPGRADE", id: "MISSILE_RACK", credits: refund }] } : {}),
    } });
  } finally {
    await h.stop();
  }
});
