// Ground merchants share resale values and recent non-salvage recovery, but retain their own stock.
import { afterAll, afterEach, expect, test } from "bun:test";
import { addItems, slotsOf } from "../../src/server/character/character";
import { accept, complete } from "../../src/server/character/quests";
import { countItem, equip } from "../../src/shared/loadout";
import type { ZoneShard } from "../../src/server/zone/shard";
import { starterInterior } from "../../src/shared/interior";
import { shipOf } from "../../src/server/system/ships";
import { sellPrice } from "../../src/shared/vendors";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import { isSalvage, stackLimit } from "../../src/shared/inventory";
import { captain, startGame } from "../harness/game";
import type { Harness } from "../harness";
import { npcAt, standAt } from "../harness/zone";

// One booted game per starting zone serves the file: each test brings its own character and disconnects it afterwards.
let h: Harness, visitors = 0;
const games = new Map<string, Harness>(), roster: { close(): void }[] = [];
afterAll(() => { for (const game of games.values()) game.stop(); });
afterEach(() => {
  for (const client of roster.splice(0)) client.close();
  h?.advance(100);
});

async function visit(start: string) {
  h = games.get(start) ?? await startGame({ start });
  games.set(start, h);
  const client = await h.newPlayer(captain("Ada", visitors++));
  roster.push(client);
  return client;
}

async function atQuartermaster() {
  const client = await visit("FARADAY_STATION"), zone = h.shard<ZoneShard>({ kind: "ZONE", id: "FARADAY_STATION" });
  const player = zone.players.get(client.id)!;
  client.dev("zone.god", { on: true });
  standAt(h, client, npcAt("FARADAY_STORES_KEEPER"));
  return { client, zone, c: player.c };
}

test("opening a merchant sells every packed salvage stack once, preserves other goods and publishes the saved credit receipt", async () => {
  const { client, zone, c } = await atQuartermaster();
  const [bag] = addItems(c, [{ item: "SURVEY_SATCHEL", quantity: 1 }]);
  equip(c, bag!.instanceId, "BAG_1");
  const oreCount = stackLimit("IRON_ORE") + 3;
  addItems(c, [
    { item: "IRON_ORE", quantity: oreCount }, { item: "FUSE_CLIP", quantity: 7 }, { item: "GOLDEN_PHONOGRAPH_DISC", quantity: 1 },
    { item: "SHIELD_JOLT", quantity: 3 }, { item: "CINDER_PISTOL", quantity: 1 }, { item: "ORDER_CHIP", quantity: 2 },
  ]);
  const oreSlot = slotsOf(c).findIndex(stack => stack?.itemId === "IRON_ORE");
  expect(client.command("item_move", { from: oreSlot, to: c.containers[0]!.length }).status).toBe("APPLIED");
  const remaining = structuredClone(c.containers.map(slots => slots.map(stack => stack && isSalvage(stack.itemId) ? null : stack)));
  const held = structuredClone({ bags: c.bags, weapon: c.weapon, equipment: c.equipment, buyback: c.buyback });
  const credits = c.credits + oreCount * sellPrice("IRON_ORE")! + 7 * sellPrice("FUSE_CLIP")! + sellPrice("GOLDEN_PHONOGRAPH_DISC")!;
  client.drain();
  expect(client.command("interact", { entityId: "npc-FARADAY_STORES_KEEPER" }).status).toBe("APPLIED");
  const opened = client.take("vendor_open");
  expect(opened).toMatchObject({ vendorId: "QUARTERMASTER", npcId: "FARADAY_STORES_KEEPER" });
  expect(c.credits).toBe(credits);
  expect(c.containers).toEqual(remaining);
  expect({ bags: c.bags, weapon: c.weapon, equipment: c.equipment, buyback: c.buyback }).toEqual(held);
  expect(client.take("character_update", update => update.credits !== undefined)).toMatchObject({ credits, slots: remaining.flat() });
  const saved = zone.characters.load(c.id);
  expect(saved.credits).toBe(credits);
  expect(saved.containers).toEqual(remaining);
  expect(saved.buyback).toEqual(held.buyback);
  const updates = client.all("character_update").length;
  expect(client.command("talk_end", {}).status).toBe("APPLIED");
  expect(client.command("interact", { entityId: "npc-FARADAY_STORES_KEEPER" }).status).toBe("APPLIED");
  expect(client.take("vendor_open").talk).not.toBe(opened.talk);
  expect(c.credits).toBe(credits);
  expect(c.containers).toEqual(remaining);
  expect(client.all("character_update").slice(updates).some(update => update.credits !== undefined)).toBe(false);
});

test.each([false, true])("opening a merchant without salvage succeeds without changing empty or full ordinary bags (full=%s)", async full => {
  const { client, c } = await atQuartermaster();
  if (full) addItems(c, [{ item: "BAYWARD_PULSE_GUN", quantity: slotsOf(c).filter(stack => !stack).length }]);
  const before = structuredClone({ containers: c.containers, credits: c.credits, buyback: c.buyback });
  client.drain();
  const updates = client.all("character_update").length;
  expect(client.command("interact", { entityId: "npc-FARADAY_STORES_KEEPER" }).status).toBe("APPLIED");
  expect(client.take("vendor_open").vendorId).toBe("QUARTERMASTER");
  expect({ containers: c.containers, credits: c.credits, buyback: c.buyback }).toEqual(before);
  expect(client.all("character_update").slice(updates).some(update => update.credits !== undefined)).toBe(false);
});

test("unreachable merchants and non-merchants do not cash in salvage", async () => {
  const { client, c } = await atQuartermaster();
  addItems(c, [{ item: "IRON_ORE", quantity: 7 }]);
  const before = structuredClone({ containers: c.containers, credits: c.credits, buyback: c.buyback });
  standAt(h, client, npcAt("ROSA_ELLIS"));
  const opens = client.all("vendor_open").length;
  expect(client.command("interact", { entityId: "npc-FARADAY_STORES_KEEPER" }))
    .toMatchObject({ status: "REJECTED", reason: "TOO_FAR" });
  expect(client.command("interact", { entityId: "npc-ROSA_ELLIS" }).status).toBe("APPLIED");
  expect(client.all("vendor_open")).toHaveLength(opens);
  expect({ containers: c.containers, credits: c.credits, buyback: c.buyback }).toEqual(before);
});

test("recent sales expose every stack newest-first and any entry is recoverable at another merchant for its original payout", async () => {
  const { client, zone, c } = await atQuartermaster();
  const [jolt, pistol, bag] = addItems(c, [
    { item: "SHIELD_JOLT", quantity: 3 }, { item: "CINDER_PISTOL", quantity: 1 }, { item: "SURVEY_SATCHEL", quantity: 1 },
  ]);
  const credits = c.credits;
  for (const stack of [jolt!, pistol!, bag!])
    expect(client.command("vendor_sell", { vendorId: "QUARTERMASTER", instanceId: stack.instanceId }).status).toBe("APPLIED");
  expect(c.credits).toBe(credits + 3 * sellPrice("SHIELD_JOLT")! + sellPrice("CINDER_PISTOL")! + sellPrice("SURVEY_SATCHEL")!);
  expect(zone.characters.view(c).buyback).toEqual([bag!, pistol!, jolt!].map(stack => ({
    entryId: stack.instanceId, itemId: stack.itemId, count: stack.count, price: sellPrice(stack.itemId)! * stack.count,
  })));
  expect([countItem(c, "SHIELD_JOLT"), countItem(c, "CINDER_PISTOL"), countItem(c, "SURVEY_SATCHEL")]).toEqual([0, 0, 0]);
  standAt(h, client, npcAt("DOT_CALLOWAY"));
  const paid = c.credits;
  expect(client.command("vendor_buyback", { vendorId: "OUTFITTER", entryId: pistol!.instanceId }).status).toBe("APPLIED");
  expect(c.credits).toBe(paid - sellPrice("CINDER_PISTOL")!);
  expect(countItem(c, "CINDER_PISTOL")).toBe(1);
  expect(zone.characters.view(c).buyback.map(entry => entry.entryId)).toEqual([bag!.instanceId, jolt!.instanceId]);
  const before = structuredClone({ containers: c.containers, credits: c.credits, buyback: c.buyback });
  for (const entryId of [pistol!.instanceId, "unknown-sale"]) {
    expect(client.command("vendor_buyback", { vendorId: "OUTFITTER", entryId }))
      .toMatchObject({ status: "REJECTED", reason: "NOT_OWNED" });
    expect({ containers: c.containers, credits: c.credits, buyback: c.buyback }).toEqual(before);
  }
  for (const stack of [jolt!, bag!])
    expect(client.command("vendor_buyback", { vendorId: "OUTFITTER", entryId: stack.instanceId }).status).toBe("APPLIED");
  expect([countItem(c, "SHIELD_JOLT"), countItem(c, "SURVEY_SATCHEL")]).toEqual([3, 1]);
  expect(c.credits).toBe(credits);
  expect(zone.characters.view(c).buyback).toEqual([]);
});

test("recovery failures preserve credits, every bag stack and all recent sales before a successful retry", async () => {
  const { client, zone, c } = await atQuartermaster();
  const [tonic, gear] = addItems(c, [{ item: "QUICKWIRE_TONIC", quantity: 3 }, { item: "CINDER_PISTOL", quantity: 1 }]);
  for (const stack of [tonic!, gear!])
    expect(client.command("vendor_sell", { vendorId: "QUARTERMASTER", instanceId: stack.instanceId }).status).toBe("APPLIED");
  const price = 3 * sellPrice("QUICKWIRE_TONIC")!;
  c.credits = price - 1;
  const state = () => ({ containers: c.containers, credits: c.credits, buyback: c.buyback });
  const poor = structuredClone(state()), receipts = client.all("item_received").length;
  expect(client.command("vendor_buyback", { vendorId: "QUARTERMASTER", entryId: tonic!.instanceId }))
    .toMatchObject({ status: "REJECTED", reason: "NOT_ENOUGH_CREDITS" });
  expect(state()).toEqual(poor);
  expect(client.all("item_received")).toHaveLength(receipts);
  c.credits = 1_000;
  addItems(c, [{ item: "QUICKWIRE_TONIC", quantity: stackLimit("QUICKWIRE_TONIC") - 1 }]);
  addItems(c, [{ item: "BAYWARD_PULSE_GUN", quantity: slotsOf(c).filter(stack => !stack).length }]);
  const full = structuredClone(state());
  expect(client.command("vendor_buyback", { vendorId: "QUARTERMASTER", entryId: tonic!.instanceId }))
    .toMatchObject({ status: "REJECTED", reason: "BAGS_FULL" });
  expect(state()).toEqual(full);
  expect(client.all("item_received")).toHaveLength(receipts);
  const spare = slotsOf(c).find(stack => stack?.itemId === "BAYWARD_PULSE_GUN")!;
  expect(client.command("item_destroy", { instanceId: spare.instanceId }).status).toBe("APPLIED");
  expect(client.command("vendor_buyback", { vendorId: "QUARTERMASTER", entryId: tonic!.instanceId }).status).toBe("APPLIED");
  expect(c.credits).toBe(1_000 - price);
  expect(countItem(c, "QUICKWIRE_TONIC")).toBe(stackLimit("QUICKWIRE_TONIC") + 2);
  expect(zone.characters.view(c).buyback.map(entry => entry.entryId)).toEqual([gear!.instanceId]);
});

test("recovery still requires a real reachable merchant", async () => {
  const { client, c } = await atQuartermaster();
  const [gear] = addItems(c, [{ item: "CINDER_PISTOL", quantity: 1 }]);
  expect(client.command("vendor_sell", { vendorId: "QUARTERMASTER", instanceId: gear!.instanceId }).status).toBe("APPLIED");
  const before = structuredClone({ containers: c.containers, credits: c.credits, buyback: c.buyback });
  expect(client.command("vendor_buyback", { vendorId: "NOT_A_VENDOR", entryId: gear!.instanceId }))
    .toMatchObject({ status: "REJECTED", reason: "INVALID_TARGET" });
  standAt(h, client, npcAt("ROSA_ELLIS"));
  expect(client.command("vendor_buyback", { vendorId: "QUARTERMASTER", entryId: gear!.instanceId }))
    .toMatchObject({ status: "REJECTED", reason: "TOO_FAR" });
  expect({ containers: c.containers, credits: c.credits, buyback: c.buyback }).toEqual(before);
});

test("ship merchandise is bagged before use, consumes one once, and persists captain-wide without applying options", async () => {
  const { client, zone, c } = await atQuartermaster();
  standAt(h, client, npcAt("FARADAY_SHIPWRIGHT"));
  c.credits = 100_000;
  const vendorId = "FARADAY_SHIPWRIGHTS";
  expect(client.command("interact", { entityId: "npc-FARADAY_SHIPWRIGHT" }).status).toBe("APPLIED");
  for (const [itemId, kind, id] of [
    ["HULL_BRASS_TIDE_VOYAGER", "HULL", "BRASS_TIDE_VOYAGER"], ["BLUEPRINT_CRUISE_ENGINE", "UPGRADE", "CRUISE_ENGINE"],
    ["HULL_NIGHT_RUNNER_WAYFARER", "HULL", "NIGHT_RUNNER_WAYFARER"], ["DECOR_MOCHI", "DECOR", "DECOR_MOCHI"], ["MOOD_COOL", "MOOD", "COOL"],
  ] as const) {
    expect(client.command("vendor_buy", { vendorId, itemId, count: 2 }).status).toBe("APPLIED");
    expect(countItem(c, itemId)).toBe(2);
    expect(c.unlocks[kind].has(id)).toBe(false);
    const firstItem = slotsOf(c).find(stack => stack?.itemId === itemId)!;
    expect(client.command("item_use", { instanceId: firstItem.instanceId }).status).toBe("APPLIED");
    expect(countItem(c, itemId)).toBe(1);
    expect(c.unlocks[kind].has(id)).toBe(true);
    expect(client.all("unlock_earned").at(-1)).toEqual({ kind, id });
    const duplicate = slotsOf(c).find(stack => stack?.itemId === itemId)!;
    expect(client.command("item_use", { instanceId: duplicate.instanceId })).toMatchObject({ status: "REJECTED", reason: "ALREADY_UNLOCKED" });
    expect(countItem(c, itemId)).toBe(1);
    expect(zone.characters.load(c.id).unlocks[kind].has(id)).toBe(true);
    expect(client.command("vendor_sell", { vendorId, instanceId: duplicate.instanceId }).status).toBe("APPLIED");
    expect(client.command("vendor_buyback", { vendorId, entryId: duplicate.instanceId }).status).toBe("APPLIED");
    expect(countItem(c, itemId)).toBe(1);
  }
  // Another hull is another option for the one ship the captain already flies, never a switch or a second ship.
  const own = shipOf(h.db, c.id)!;
  expect(own.hull).toBe(STARTER_HULL);
  expect(own.upgrades).toEqual({ SPEED: "CRUISE_ENGINE" });
  expect(own.interior).toEqual(starterInterior());
  expect(zone.characters.load(c.id).unlocks.HULL.has("BRASS_TIDE_VOYAGER")).toBe(true);
  const [wayfarer] = addItems(c, [{ item: `HULL_${STARTER_HULL}`, quantity: 1 }]);
  expect(client.command("item_use", { instanceId: wayfarer!.instanceId })).toMatchObject({ status: "REJECTED", reason: "ALREADY_UNLOCKED" });
  expect(shipOf(h.db, c.id)).toEqual(own);
});

test("full bags refuse merchandise purchases atomically and merchandise remains sellable with buyback", async () => {
  const { client, zone, c } = await atQuartermaster();
  standAt(h, client, npcAt("FARADAY_SHIPWRIGHT"));
  c.credits = 30_000;
  const vendorId = "FARADAY_SHIPWRIGHTS";
  addItems(c, [{ item: "BAYWARD_PULSE_GUN", quantity: slotsOf(c).filter(stack => !stack).length }]);
  const before = structuredClone({ containers: c.containers, credits: c.credits, unlocks: c.unlocks });
  expect(client.command("vendor_buy", { vendorId, itemId: "HULL_NIGHT_RUNNER_WAYFARER", count: 1 }))
    .toMatchObject({ status: "REJECTED", reason: "BAGS_FULL" });
  expect({ containers: c.containers, credits: c.credits, unlocks: c.unlocks }).toEqual(before);
  const spare = slotsOf(c).find(Boolean)!;
  expect(client.command("item_destroy", { instanceId: spare.instanceId }).status).toBe("APPLIED");
  expect(client.command("vendor_buy", { vendorId, itemId: "HULL_NIGHT_RUNNER_WAYFARER", count: 1 }).status).toBe("APPLIED");
  const scheme = slotsOf(c).find(stack => stack?.itemId === "HULL_NIGHT_RUNNER_WAYFARER")!;
  expect(client.command("vendor_sell", { vendorId, instanceId: scheme.instanceId }).status).toBe("APPLIED");
  expect(zone.characters.view(c).buyback[0]?.itemId).toBe("HULL_NIGHT_RUNNER_WAYFARER");
  expect(client.command("vendor_buyback", { vendorId, entryId: scheme.instanceId }).status).toBe("APPLIED");
  expect(countItem(c, "HULL_NIGHT_RUNNER_WAYFARER")).toBe(1);
});

test("a quest's shelf item shows and sells only while the quest wants it, never sells back, and is handed over at turn-in", async () => {
  const client = await visit("TYCHO"), c = h.shard<ZoneShard>({ kind: "ZONE", id: "TYCHO" }).players.get(client.id)!.c;
  client.dev("zone.god", { on: true });
  standAt(h, client, [...CONTENT.zones.TYCHO!.npcs.find(({ npc }) => npc === "TYCHO_STOREKEEPER")!.position]);
  c.credits = 100;
  const shelf = () => {
    expect(client.command("talk_end", {}).status).toBe("APPLIED");
    expect(client.command("interact", { entityId: "npc-TYCHO_STOREKEEPER" }).status).toBe("APPLIED");
    return client.take("vendor_open").stock.map(({ itemId }) => itemId);
  };
  const buy = () => client.command("vendor_buy", { vendorId: "TYCHO_STORES", itemId: "TYCHO_PLUM_JAR", count: 1 });
  expect(shelf()).not.toContain("TYCHO_PLUM_JAR");
  expect(buy()).toMatchObject({ status: "REJECTED", reason: "CARRY_LIMIT" });
  accept(c, "A_TASTE_OF_HOME");
  expect(shelf()).toContain("TYCHO_PLUM_JAR");
  expect(buy().status).toBe("APPLIED");
  expect(c.quests.get("A_TASTE_OF_HOME")).toEqual({ PLUM: 1 });
  // One is all Osamu asked for, and the shelf won't buy it back.
  expect(buy()).toMatchObject({ status: "REJECTED", reason: "CARRY_LIMIT" });
  expect(shelf()).not.toContain("TYCHO_PLUM_JAR");
  const jar = slotsOf(c).find(stack => stack?.itemId === "TYCHO_PLUM_JAR")!;
  expect(client.command("vendor_sell", { vendorId: "TYCHO_STORES", instanceId: jar.instanceId })).toMatchObject({ status: "REJECTED", reason: "NOT_SOLD_HERE" });
  // Thrown away, it is wanted again: the objective falls back and the shelf offers another.
  expect(client.command("item_destroy", { instanceId: jar.instanceId }).status).toBe("APPLIED");
  expect(c.quests.get("A_TASTE_OF_HOME")).toEqual({ PLUM: 0 });
  expect(() => complete(c, "A_TASTE_OF_HOME", null)).toThrow("OBJECTIVE_INCOMPLETE");
  expect(shelf()).toContain("TYCHO_PLUM_JAR");
  expect(buy().status).toBe("APPLIED");
  complete(c, "A_TASTE_OF_HOME", null);
  expect(countItem(c, "TYCHO_PLUM_JAR")).toBe(0);
  expect(c.completed.has("A_TASTE_OF_HOME")).toBe(true);
});
