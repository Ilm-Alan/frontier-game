import { afterEach, expect, test } from "bun:test";
import { addItems, newCharacter, slotsOf } from "../../src/server/character/character";
import { countItem, equip, unequip, WEAR_SLACK } from "../../src/shared/loadout";
import { grantShip } from "../../src/server/system/ships";
import { CONTENT, type Item } from "../../src/shared/content";
import { EQUIPMENT_SLOTS, MOD_SOCKETS } from "../../src/shared/gear";
import { CHARACTER_COMMANDS, type Equipment, type Stack } from "../../src/shared/protocol/zone";
import { DEFAULT_COLOURS } from "../../src/shared/suit";
import { startGame } from "../harness/game";
import { shardOf } from "../harness/zone";
import type { Harness } from "../harness";

let h: Harness | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
});

function character() {
  const stack = (itemId: string): Stack => ({ instanceId: crypto.randomUUID(), itemId, count: 1 });
  const equipment = Object.fromEntries(EQUIPMENT_SLOTS.map(socket => [socket, null])) as Equipment;
  equipment.MATRIX = stack("BRASS_BELL_MATRIX");
  equipment.PLATING = stack("BRASS_BELL_PLATING");
  equipment.DAMPENER = stack("BRASS_BELL_DAMPENER");
  equipment.CONDUIT = stack("BRASS_BELL_CONDUIT");
  equipment.STABILISER = stack("BRASS_BELL_STABILISER");
  const c = newCharacter("ada", "Ada", DEFAULT_COLOURS, stack("BAYWARD_PULSE_GUN"), equipment);
  // At the cap, so every authored piece fits; the level requirement has its own test.
  c.level = 20;
  return c;
}

test("a weapon, part or mod needs its item level, never raised by rarity; packs need none", () => {
  const c = character();
  const put = (itemId: string) => {
    const stack: Stack = { instanceId: crypto.randomUUID(), itemId, count: 1 };
    c.containers[0]![0] = stack;
    return stack;
  };
  for (const itemId of ["THE_OLD_PERSUADER", "COMET_PLATING", "ORBITAL_DIFFERENTIAL"]) {
    const definition = CONTENT.items[itemId]!;
    if (!("level" in definition)) throw new Error(`${itemId} needs an authored level`);
    c.level = definition.level - 1;
    const stack = put(itemId);
    expect(() => equip(c, stack.instanceId)).toThrow("LEVEL_TOO_LOW");
    expect(c.containers[0]![0]).toBe(stack);
    c.level = definition.level;
    equip(c, stack.instanceId);
    expect(c.containers[0]![0]?.instanceId).not.toBe(stack.instanceId);
  }
  c.level = 1;
  const pack = put("CARGO_DUFFEL");
  equip(c, pack.instanceId, "BAG_1");
  expect(c.bags[0]).toBe(pack);
  const relay = put("FIELD_RELAY");
  equip(c, relay.instanceId, undefined, { anyLevel: true });
  expect(c.equipment.RELAY).toBe(relay);
});

test("gear a shop sells is worn a level under its item level, and gear a quest gives two", () => {
  const c = character();
  for (const [itemId, slack] of [["BREAKWATER_ROCKET_LAUNCHER", WEAR_SLACK.SHOP], ["RATTLECANS_EYE", WEAR_SLACK.QUEST]] as const) {
    const definition = CONTENT.items[itemId]!;
    if (!("level" in definition)) throw new Error(`${itemId} needs an authored level`);
    const stack: Stack = { instanceId: crypto.randomUUID(), itemId, count: 1 };
    c.containers[0]![0] = stack;
    c.level = definition.level - slack - 1;
    expect(() => equip(c, stack.instanceId), itemId).toThrow("LEVEL_TOO_LOW");
    c.level = definition.level - slack;
    equip(c, stack.instanceId);
    expect(c.containers[0]![0]?.instanceId).not.toBe(stack.instanceId);
  }
});

test("duplicate mods are refused without changing inventory, including occupied targets", () => {
  const [mod, spare] = Object.values(CONTENT.items).filter(item => item.kind === "MOD");
  const c = character();
  c.weapon = null;
  const [first, duplicate, other] = addItems(c, [
    { item: mod!.id, quantity: 2 }, { item: spare!.id, quantity: 1 },
  ]);
  equip(c, first!.instanceId, "MOD_4");
  equip(c, other!.instanceId, "MOD_2");
  c.dirty.clear();
  const before = structuredClone(c);
  for (const slot of [undefined, "MOD_1", "MOD_2", "MOD_3"]) {
    expect(() => equip(c, duplicate!.instanceId, slot)).toThrow("MOD_ALREADY_EQUIPPED");
    expect(c).toEqual(before);
  }
  // Exchanging instances in the same socket preserves uniqueness, even with full bags.
  addItems(c, [{ item: "BAYWARD_PULSE_GUN", quantity: slotsOf(c).filter(slot => !slot).length }]);
  equip(c, duplicate!.instanceId, "MOD_4");
  expect(c.equipment.MOD_4).toEqual(duplicate!);
  expect(slotsOf(c)).toContain(first!);
  expect(countItem(c, mod!.id)).toBe(1);
});

test("equip commands reject duplicate mods and preserve saved items", async () => {
  h = await startGame();
  const ada = await h.newPlayer("Ada"), shard = shardOf(h), c = shard.players.get(ada.id)!.c;
  const [first, duplicate] = addItems(c, [{ item: "COPPER_SHUNT", quantity: 2 }]);
  expect(ada.command("equip", { instanceId: first!.instanceId, slot: "MOD_3" }).status).toBe("APPLIED");
  expect(ada.command("equip", { instanceId: duplicate!.instanceId })).toMatchObject({
    status: "REJECTED", reason: "MOD_ALREADY_EQUIPPED",
  });
  const saved = shard.characters.load(ada.id);
  expect(saved.equipment.MOD_3).toEqual(first!);
  expect(saved.equipment.MOD_1).toBeNull();
  expect(slotsOf(saved)).toContainEqual(duplicate!);
});

test("unequipping with full bags fails atomically for parts and weapons", () => {
  const c = character(), part = c.equipment.PLATING, weapon = c.weapon;
  c.containers[0] = Array.from({ length: c.containers[0]!.length }, (_, index) => ({ instanceId: `bag-${index}`, itemId: "FUSE_CLIP", count: 1 }));
  expect(() => unequip(c, "PLATING")).toThrow("BAGS_FULL");
  expect(() => unequip(c, "WEAPON")).toThrow("BAGS_FULL");
  expect(c.equipment.PLATING).toBe(part);
  expect(c.weapon).toBe(weapon);
  expect(c.dirty.size).toBe(0);
  expect(() => unequip(c, "OPTICS")).toThrow("NOT_OWNED");
  expect(() => unequip(c, "BODY")).toThrow("WRONG_SLOT");
});

test("packs add slots; occupied packs refuse removal and smaller replacements atomically", () => {
  const c = character();
  const packs = Object.values(CONTENT.items).filter(item => item.kind === "BAG").sort((a, b) => a.slots - b.slots);
  const small = packs[0]!, large = packs.at(-1)!;
  const [pack] = addItems(c, [{ item: large.id, quantity: 1 }]);
  equip(c, pack!.instanceId, "BAG_1");
  const salvage: Stack = { instanceId: "pack-salvage", itemId: "IRON_ORE", count: 20 };
  c.containers[1]![0] = salvage;
  const [replacement] = addItems(c, [{ item: small.id, quantity: 1 }]);
  const before = structuredClone({ bags: c.bags, containers: c.containers });
  expect(() => unequip(c, "BAG_1")).toThrow("NOT_EMPTY");
  expect(() => equip(c, replacement!.instanceId, "BAG_1")).toThrow("NOT_EMPTY");
  expect({ bags: c.bags, containers: c.containers }).toEqual(before);
  expect(countItem(c, "IRON_ORE")).toBe(20);
});

test("a larger pack swaps atomically with a full grid and preserves its contents and item identities", () => {
  const c = character();
  const packs = Object.values(CONTENT.items).filter(item => item.kind === "BAG").sort((a, b) => a.slots - b.slots);
  const small = packs[0]!, large = packs.at(-1)!;
  const [pack] = addItems(c, [{ item: small.id, quantity: 1 }]);
  equip(c, pack!.instanceId, "BAG_1");
  const [replacement] = addItems(c, [{ item: large.id, quantity: 1 }]);
  addItems(c, [{ item: "BAYWARD_PULSE_GUN", quantity: slotsOf(c).filter(stack => !stack).length }]);
  const contents = [...c.containers[1]!];
  equip(c, replacement!.instanceId, "BAG_1");
  expect(c.bags[0]).toEqual(replacement!);
  expect(c.containers[1]!.slice(0, small.slots)).toEqual(contents);
  expect(c.containers[1]!.length).toBe(large.slots);
  expect(c.containers[0]![0]).toBe(pack!);
});

test("removing an empty pack cannot store the pack inside its own disappearing slots", () => {
  const c = character(), [pack] = addItems(c, [{ item: "SURVEY_SATCHEL", quantity: 1 }]);
  equip(c, pack!.instanceId, "BAG_1");
  addItems(c, [{ item: "BAYWARD_PULSE_GUN", quantity: 16 }]);
  const before = structuredClone({ bags: c.bags, containers: c.containers });
  expect(() => unequip(c, "BAG_1")).toThrow("BAGS_FULL");
  expect({ bags: c.bags, containers: c.containers }).toEqual(before);
});

test("a dragged pack refuses its own slots, a filled pack and a slot whose occupant can't take its socket", () => {
  const c = character(), [pack, other] = addItems(c, [{ item: "SURVEY_SATCHEL", quantity: 1 }, { item: "CARGO_DUFFEL", quantity: 1 }]);
  equip(c, pack!.instanceId, "BAG_1");
  const ore: Stack = { instanceId: "kitbag-ore", itemId: "IRON_ORE", count: 3 };
  c.containers[0]![7] = ore;
  const before = structuredClone({ bags: c.bags, containers: c.containers });
  expect(() => unequip(c, "BAG_1", 16)).toThrow("WRONG_SLOT");
  expect(() => unequip(c, "BAG_1", 7)).toThrow("WRONG_SLOT");
  expect(() => unequip(c, "BAG_1", 16 + c.containers[1]!.length)).toThrow("INVALID");
  c.containers[1]![0] = { instanceId: "pack-ore", itemId: "IRON_ORE", count: 1 };
  expect(() => unequip(c, "BAG_1", 3)).toThrow("NOT_EMPTY");
  c.containers[1]![0] = null;
  expect({ bags: c.bags, containers: c.containers }).toEqual(before);
  // Onto another pack: the two swap, the dropped-on pack taking the socket.
  const at = c.containers[0]!.indexOf(other!);
  unequip(c, "BAG_1", at);
  expect(c.bags[0]).toBe(other!);
  expect(c.containers[0]![at]).toBe(pack!);
  expect(c.containers[1]!.length).toBe((CONTENT.items.CARGO_DUFFEL as Extract<Item, { kind: "BAG" }>).slots);
});

test("the unequip command carries a pack's drop slot through the zone, refusing a filled pack", async () => {
  expect(CHARACTER_COMMANDS.unequip!({ slot: "BAG_1", to: 3 })).toBe(true);
  for (const d of [{ slot: "WEAPON", to: 3 }, { slot: "PLATING", to: 3 }, { slot: "BAG_1", to: -1 }, { slot: "BAG_1", to: "3" }])
    expect(CHARACTER_COMMANDS.unequip!(d)).toBe(false);
  h = await startGame();
  const ada = await h.newPlayer("Ada"), p = shardOf(h).players.get(ada.id)!;
  const [pack] = addItems(p.c, [{ item: "SURVEY_SATCHEL", quantity: 1 }]);
  equip(p.c, pack!.instanceId, "BAG_1");
  p.c.containers[1]![0] = { instanceId: "pack-ore", itemId: "IRON_ORE", count: 1 };
  const free = p.c.containers[0]!.lastIndexOf(null);
  expect(ada.command("unequip", { slot: "BAG_1", to: free })).toMatchObject({ status: "REJECTED", reason: "NOT_EMPTY" });
  p.c.containers[1]![0] = null;
  expect(ada.command("unequip", { slot: "BAG_1", to: free }).status).toBe("APPLIED");
  expect(p.c.containers[0]![free]).toEqual(pack!);
  expect(p.c.bags[0]).toBeNull();
});

test("unarmed captains persist, reconnect and transfer with the built-in fists kit", async () => {
  h = await startGame();
  const ada = await h.newPlayer("Ada"), shard = shardOf(h), p = shard.players.get(ada.id)!;
  // Level 2, the Bayward's, so the real equip later is allowed.
  ada.dev("zone.level", { level: 2 });
  ada.dev("zone.equip", { itemId: "BAYWARD_PULSE_GUN" });
  const weapon = p.c.weapon!;
  for (const socket of EQUIPMENT_SLOTS) if (p.c.equipment[socket])
    expect(ada.command("unequip", { slot: socket }).status).toBe("APPLIED");
  expect(ada.command("unequip", { slot: "WEAPON" }).status).toBe("APPLIED");
  expect(p.kit?.item).toBeNull();
  expect(p.combat.bar).toEqual(["PUNCH"]);
  expect(p.combat.auto).toBeNull();
  expect(p.combat.meters.FOCUS).toBeUndefined();
  expect(p.combat.meters.SURGE).toBeUndefined();
  expect(p.entity.weapon).toBeNull();
  expect(ada.command("cast", { abilityId: "PULSE_ROUNDS", targetId: null })).toMatchObject({ status: "REJECTED", reason: "NOT_IN_KIT" });
  expect(ada.command("auto", { on: true, targetId: null })).toMatchObject({ status: "REJECTED", reason: "NOT_IN_KIT" });
  h.advance(200);
  const saved = shard.characters.load(ada.id);
  expect(saved.weapon).toBeNull();
  expect(Object.values(saved.equipment).every(value => value === null)).toBe(true);
  const { identity } = await h.login("player_ada");
  ada.close();
  const reconnected = h.connect(identity), ready = reconnected.take("session_ready");
  expect(ready.zone!.character.weapon).toBeNull();
  expect(ready.zone!.combat.bar).toEqual(["PUNCH"]);
  grantShip(h.db, ada.id);
  reconnected.dev("dev.goto", { address: { kind: "SYSTEM", id: "SOL", region: "EARTH" }, arrival: { kind: "LOGIN" } });
  reconnected.take("shard_changed");
  reconnected.take("session_ready");
  expect(reconnected.take("character").weapon).toBeNull();
  expect(reconnected.command("equip", { instanceId: weapon.instanceId, slot: "WEAPON" }).status).toBe("APPLIED");
  reconnected.dev("dev.goto", { address: { kind: "ZONE", id: "FARADAY_STATION" }, arrival: { kind: "LOGIN" } });
  const armed = reconnected.take("session_ready");
  expect(armed.zone!.character.weapon?.instanceId).toBe(weapon.instanceId);
  expect(armed.zone!.combat.bar).toEqual(["PULSE_ROUNDS", "POWER_BURST"]);
  expect(armed.player.weapon?.itemId).toBe(weapon.itemId);
});

test("all equipment sockets round-trip through storage, including MOD_4, and empty sockets stay empty", async () => {
  h = await startGame();
  const ada = await h.newPlayer("Ada"), shard = shardOf(h), c = shard.players.get(ada.id)!.c;
  const mod = Object.values(CONTENT.items).find(item => item.kind === "MOD")!;
  for (const socket of MOD_SOCKETS) c.equipment[socket] = { instanceId: `mod-${socket}`, itemId: mod.id, count: 1 };
  shard.characters.save(c);
  const loaded = shard.characters.load(c.id);
  expect(loaded.equipment).toEqual(c.equipment);
  expect(loaded.weapon).toEqual(c.weapon);
  for (const socket of EQUIPMENT_SLOTS) loaded.equipment[socket] = null;
  loaded.weapon = null;
  shard.characters.save(loaded);
  const empty = shard.characters.load(c.id);
  expect(Object.keys(empty.equipment)).toEqual([...EQUIPMENT_SLOTS]);
  expect(Object.values(empty.equipment).every(value => value === null)).toBe(true);
  expect(empty.weapon).toBeNull();
  expect(h.db.query("SELECT COUNT(*) AS n FROM character_items WHERE character_id = ? AND place IN ('EQUIPMENT', 'WEAPON')").get(c.id))
    .toEqual({ n: 0 });
});
