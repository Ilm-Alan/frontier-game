import { afterEach, expect, test } from "bun:test";
import { REMAINS } from "../../src/shared/remains";
import { stackLimit } from "../../src/shared/inventory";
import { addItems, slotsOf } from "../../src/server/character/character";
import { countItem } from "../../src/shared/loadout";
import { ZONE_COMMANDS } from "../../src/shared/protocol/zone";
import type { ZoneShard } from "../../src/server/zone/shard";
import { startGame } from "../harness/game";
import type { Harness, ScriptedClient } from "../harness";
import { areaAt, standAt } from "../harness/zone";

let h: Harness;
afterEach(async () => { await h?.stop(); });
async function players(...names: string[]) {
  h = await startGame({ start: "FARADAY_STATION" });
  const zone = h.shard<ZoneShard>({ kind: "ZONE", id: "FARADAY_STATION" });
  const clients: ScriptedClient[] = [];
  for (const name of names) {
    const client = await h.newPlayer(name);
    standAt(h, client, areaAt("ARRIVALS"));
    clients.push(client);
  }
  return { zone, clients, c: (client: ScriptedClient) => zone.players.get(client.id)!.c };
}

test("salvage stays on the body and nearby players can loot immediately; late arrivals never gain rights", async () => {
  const { zone, clients: [ada, bo], c } = await players("Ada", "Bo");
  addItems(c(ada!), [{ item: "IRON_ORE", quantity: 7 }, { item: "ORDER_CHIP", quantity: 2 }]);
  const at = [...zone.players.get(ada!.id)!.entity.motion.position] as [number, number, number];
  const diedAt = h.now();
  ada!.dev("zone.defeat");
  const body = [...zone.bodies.values()][0]!, id = body.entity.id;
  expect(body.entity).toMatchObject({ kind: "CORPSE", bodyOf: ada!.id, name: "Ada" });
  expect(body.entity.motion.position).toEqual(at);
  expect(countItem(c(ada!), "IRON_ORE")).toBe(0);
  expect(countItem(c(ada!), "ORDER_CHIP")).toBe(2);
  h.advance(200);
  expect(bo!.view.get(id)?.tag?.loot).toBe(true);
  const late = await h.newPlayer("Cy");
  standAt(h, late, at);
  h.advance(200);
  expect(late.view.get(id)?.tag?.loot).toBe(false);
  expect(late.command("loot_take", { sourceId: id })).toMatchObject({ status: "REJECTED", reason: "INVALID_TARGET" });
  expect(bo!.command("interact", { entityId: id }).status).toBe("APPLIED");
  expect(bo!.all("loot_window").at(-1)?.items.filter(Boolean).map(s => [s!.itemId, s!.count])).toEqual([["IRON_ORE", 7]]);
  expect(bo!.command("loot_take", { sourceId: id }).status).toBe("APPLIED");
  expect(countItem(c(bo!), "IRON_ORE")).toBe(7);
  expect(bo!.command("interact", { entityId: id })).toMatchObject({ status: "REJECTED", reason: "NO_LOOT" });
  expect(zone.players.get(ada!.id)!.entity.corpseExpiresAt).toBe(diedAt + 300_000);
  h.jump(60_100);
  expect(zone.bodies.has(id)).toBe(true);
  expect(zone.players.get(ada!.id)!.combat.defeated).toBe(true);
  h.jump(diedAt + 299_900 - h.now());
  expect(zone.bodies.has(id)).toBe(true);
  expect(zone.players.get(ada!.id)!.combat.defeated).toBe(true);
  h.advance(100);
  expect(zone.bodies.has(id)).toBe(false);
  expect(zone.players.get(ada!.id)!.combat.defeated).toBe(false);
});

test.each([true, false])("a player body gets five minutes before forced respawn with salvage=%s", async salvage => {
  const { zone, clients: [ada], c } = await players("Ada");
  if (salvage) addItems(c(ada!), [{ item: "IRON_ORE", quantity: 3 }]);
  ada!.dev("zone.defeat");
  const body = [...zone.bodies.values()][0]!;
  h.jump(REMAINS.ms - 100);
  expect(zone.bodies.has(body.entity.id)).toBe(true);
  expect(zone.players.get(ada!.id)!.combat.defeated).toBe(true);
  h.advance(100);
  expect(zone.bodies.has(body.entity.id)).toBe(false);
  expect(zone.players.get(ada!.id)!.combat.defeated).toBe(false);
});

test("PvE death rights include the 80 m boundary, exclude beyond it, and do not expand when someone moves closer", async () => {
  const { zone, clients: [ada, bo, cy], c } = await players("Ada", "Bo", "Cy");
  const at = zone.players.get(ada!.id)!.entity.motion.position;
  standAt(h, bo!, [at[0], at[1] + 80, at[2]]);
  standAt(h, cy!, [at[0], at[1] + 80.1, at[2]]);
  addItems(c(ada!), [{ item: "IRON_ORE", quantity: 1 }]);
  ada!.dev("zone.defeat");
  const body = [...zone.bodies.values()][0]!;
  expect(body.shares.has(bo!.id)).toBe(true);
  expect(body.shares.has(cy!.id)).toBe(false);
  standAt(h, cy!, body.entity.motion.position);
  expect(cy!.command("loot_take", { sourceId: body.entity.id })).toMatchObject({ status: "REJECTED", reason: "INVALID_TARGET" });
});

test("an interact that carries takeAll opens a body and empties it in one command; full bags take only what tops up their stacks", async () => {
  expect(ZONE_COMMANDS.interact!({ entityId: "wreck", takeAll: true })).toBe(true);
  expect(ZONE_COMMANDS.interact!({ entityId: "wreck", takeAll: "yes" })).toBe(false);
  const { zone, clients: [ada, bo], c } = await players("Ada", "Bo");
  addItems(c(ada!), [{ item: "IRON_ORE", quantity: 7 }]);
  ada!.dev("zone.defeat");
  const id = [...zone.bodies.values()][0]!.entity.id;
  h.advance(200);
  addItems(c(bo!), [{ item: "BAYWARD_PULSE_GUN", quantity: slotsOf(c(bo!)).filter(stack => !stack).length }]);
  bo!.drain();
  expect(bo!.command("interact", { entityId: id, takeAll: true })).toMatchObject({ status: "REJECTED", reason: "BAGS_FULL" });
  expect(bo!.all("loot_window").at(-1)?.items.filter(Boolean).map(s => [s!.itemId, s!.count])).toEqual([["IRON_ORE", 7]]);
  expect(countItem(c(bo!), "IRON_ORE")).toBe(0);
  // One slot holds ore two short of full: those two go, the window stays with the rest and says why.
  expect(bo!.command("item_destroy", { instanceId: slotsOf(c(bo!)).find(Boolean)!.instanceId }).status).toBe("APPLIED");
  addItems(c(bo!), [{ item: "IRON_ORE", quantity: stackLimit("IRON_ORE") - 2 }]);
  bo!.drain();
  expect(bo!.command("interact", { entityId: id, takeAll: true }).status).toBe("APPLIED");
  expect(countItem(c(bo!), "IRON_ORE")).toBe(stackLimit("IRON_ORE"));
  expect(bo!.all("item_received").map(d => [d.itemId, d.count])).toEqual([["IRON_ORE", 2]]);
  expect(bo!.all("loot_window").at(-1)).toMatchObject({ refused: "BAGS_FULL", items: [{ itemId: "IRON_ORE", count: 5 }] });
  expect(bo!.command("loot_take", { sourceId: id })).toMatchObject({ status: "REJECTED", reason: "BAGS_FULL" });
  expect(bo!.command("item_destroy", { instanceId: slotsOf(c(bo!)).find(stack => stack?.itemId === "BAYWARD_PULSE_GUN")!.instanceId }).status).toBe("APPLIED");
  bo!.drain();
  expect(bo!.command("interact", { entityId: id, takeAll: true }).status).toBe("APPLIED");
  expect(countItem(c(bo!), "IRON_ORE")).toBe(stackLimit("IRON_ORE") + 5);
  expect(bo!.has("loot_closed", d => d.sourceId === id)).toBe(true);
});
