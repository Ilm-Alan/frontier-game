import { afterEach, expect, test } from "bun:test";
import { CONTENT } from "../../src/shared/content";
import { CREDIT_RADIUS, WORK_SECONDS } from "../../src/shared/rules";
import { REMAINS } from "../../src/shared/remains";
import { countItem } from "../../src/shared/loadout";
import { mainPad } from "../../src/shared/pads";
import { addItems, slotsOf } from "../../src/server/character/character";
import type { ZoneShard } from "../../src/server/zone/shard";
import { startGame } from "../harness/game";
import type { Harness, ScriptedClient } from "../harness";
import { standAt } from "../harness/zone";

// Loot windows: a treasure chest's one roll, free for all who open it with their own channel, first come, first
// served; a wreck's kill loot, a roll of its own for each of the tapper's party there.
let h: Harness;
afterEach(async () => {
  await h?.stop();
});

async function players(...names: string[]) {
  h = await startGame({ start: "FARADAY_STATION" });
  const zone = h.shard<ZoneShard>({ kind: "ZONE", id: "FARADAY_STATION" });
  const clients: ScriptedClient[] = [];
  for (const name of names) {
    const client = await h.newPlayer(name);
    client.dev("zone.god", { on: true });
    clients.push(client);
  }
  return { zone, clients, c: (client: ScriptedClient) => zone.players.get(client.id)!.c };
}
const windowOf = (client: ScriptedClient, sourceId: string) => client.all("loot_window").filter(w => w.sourceId === sourceId).at(-1);

test("two captains open one treasure chest with their own channels, see the same loot and take from it first come first served", async () => {
  const { zone, clients: [ada, bo, cy], c } = await players("Ada", "Bo", "Cy");
  const chest = CONTENT.zones.FARADAY_STATION!.chests.find(({ spots }) => spots.length > 1)!;
  // Every roll hits and draws its first pick, so the spawn holds more than one stack.
  zone.random = () => 0;
  zone.treasures.restand(chest.id, 0, h.now());
  h.advance(100);
  const treasure = zone.treasures.of(chest.id)!, id = treasure.entity.id, at = [...treasure.entity.motion.position] as [number, number, number];
  for (const client of [ada!, bo!, cy!]) standAt(h, client, at, chest.spots[treasure.spot]!.yaw);
  expect(treasure.items.filter(Boolean).length).toBeGreaterThan(1);
  zone.random = Math.random;
  // Unopened, it shows nobody its loot.
  expect(ada!.command("loot_take", { sourceId: id })).toMatchObject({ status: "REJECTED", reason: "INVALID_TARGET" });
  // Ada starts opening; Bo starts a second later. Neither touches the other's channel.
  expect(ada!.command("interact", { entityId: id }).status).toBe("APPLIED");
  h.advance(1000);
  expect(bo!.command("interact", { entityId: id }).status).toBe("APPLIED");
  h.advance(WORK_SECONDS * 1000 - 1000 + 100);
  expect(zone.players.get(ada!.id)!.entity.channel).toBeNull();
  expect(zone.players.get(bo!.id)!.entity.channel).not.toBeNull();
  const first = windowOf(ada!, id)!;
  expect(first.items).toEqual(treasure.items);
  expect(ada!.view.get(id)?.opened).toBe(true);
  expect(bo!.view.get(id)?.opened).toBeFalsy();
  h.advance(1000);
  expect(windowOf(bo!, id)!.items).toEqual(first.items);
  // Ada takes the first stack: Bo's window shows it gone at once; Ada's own window too.
  const index = first.items.findIndex(Boolean), taken = first.items[index]!;
  expect(ada!.command("loot_take", { sourceId: id, index }).status).toBe("APPLIED");
  expect(countItem(c(ada!), taken.itemId)).toBeGreaterThanOrEqual(taken.count);
  expect(windowOf(bo!, id)!.items[index]).toBeNull();
  expect(windowOf(ada!, id)!.items[index]).toBeNull();
  expect(bo!.command("loot_take", { sourceId: id, index })).toMatchObject({ status: "REJECTED", reason: "NO_LOOT" });
  // Cy starts opening; Bo empties it first: Cy's channel stops; the empty chest lingers without interactions.
  expect(cy!.command("interact", { entityId: id }).status).toBe("APPLIED");
  expect(bo!.command("loot_take", { sourceId: id }).status).toBe("APPLIED");
  expect(zone.treasures.of(chest.id)).toBe(treasure);
  expect(ada!.has("loot_closed", d => d.sourceId === id)).toBe(true);
  expect(cy!.has("action_end", d => d.sourceId === cy!.id && d.reason === "CHEST_EMPTY")).toBe(true);
  expect(cy!.command("interact", { entityId: id })).toMatchObject({ status: "REJECTED", reason: "CHEST_EMPTY" });
  h.jump(REMAINS.emptiedMs - 100);
  expect(ada!.view.has(id)).toBe(true);
  h.advance(100);
  expect(ada!.view.has(id)).toBe(false);
  // It stands again only after its respawn, at another of its spots, its loot rolled afresh and opened by nobody.
  h.jump(chest.respawn * 1000 - 100);
  expect(zone.treasures.of(chest.id)).toBeUndefined();
  h.advance(100);
  const again = zone.treasures.of(chest.id)!;
  expect(again.spot).not.toBe(treasure.spot);
  expect(again.entity.id).not.toBe(id);
  expect(again.entity.motion.position).toEqual([...chest.spots[again.spot]!.position]);
  expect(again.items.some(Boolean)).toBe(true);
  expect(again.opened.size).toBe(0);
});

test("each of the tapper's party near a kill gets a roll of its own; a partner too far and an outsider get none", async () => {
  const { zone, clients: [ada, bo, cy, dee], c } = await players("Ada", "Bo", "Cy", "Dee");
  for (const member of [bo!, dee!]) {
    expect(ada!.command("party_invite", { targetId: member.id }).status).toBe("APPLIED");
    expect(member.command("party_accept", { inviteId: member.take("party_invite_received").inviteId }).status).toBe("APPLIED");
  }
  for (const client of [ada!, bo!, cy!]) standAt(h, client, [-2, 0, -25], Math.PI);
  standAt(h, dee!, [-2, CREDIT_RADIUS + 1, -25]);
  // With every roll hitting and drawing its first pick, each roll carries the Prime's scrap.
  zone.random = () => 0;
  const bot = zone.encounters.spawnDev(ada!.id, "MAGPIE", CONTENT.enemies.MAGPIE!.levels[1], [-2, 0, -27], 0, h.now());
  bot.entity.shields!.value = 1;
  expect(ada!.command("cast", { abilityId: "PUNCH", targetId: bot.entity.id }).status).toBe("APPLIED");
  expect(bot.entity.defeated).toBe(true);
  h.advance(200);
  const id = bot.entity.id;
  expect([...bot.loot.keys()].sort()).toEqual([ada!.id, bo!.id].sort());
  const held = bot.loot.get(ada!.id)!.findIndex(stack => !!stack);
  expect(held).toBeGreaterThanOrEqual(0);
  // Both party members near it see loot on the wreck; the outsider has none.
  expect(ada!.view.get(id)?.tag?.loot).toBe(true);
  expect(bo!.view.get(id)?.tag?.loot).toBe(true);
  expect(cy!.view.get(id)?.tag?.loot).toBe(false);
  expect(ada!.command("interact", { entityId: id }).status).toBe("APPLIED");
  expect(bo!.command("interact", { entityId: id }).status).toBe("APPLIED");
  expect(cy!.command("interact", { entityId: id })).toMatchObject({ status: "REJECTED", reason: "NO_LOOT" });
  // The same loaded dice twice: each sees a full drop of their own.
  const [bos, adas] = [bo!, ada!].map(client => windowOf(client, id)!.items.map(stack => stack && [stack.itemId, stack.count]));
  expect(bos).toEqual(adas);
  // Bo takes his first stack: Ada's stays.
  const stack = bot.loot.get(bo!.id)![held]!;
  expect(bo!.command("loot_take", { sourceId: id, index: held }).status).toBe("APPLIED");
  expect(windowOf(bo!, id)!.items[held]).toBeNull();
  expect(windowOf(ada!, id)!.items[held]).toMatchObject({ itemId: stack.itemId });
  expect(countItem(c(bo!), stack.itemId)).toBe(stack.count);
  expect(countItem(c(ada!), stack.itemId)).toBe(0);
  // Ada takes all of hers: her window closes, Bo's stays open on what is his.
  expect(ada!.command("loot_take", { sourceId: id }).status).toBe("APPLIED");
  expect(countItem(c(ada!), stack.itemId)).toBe(stack.count);
  expect(ada!.has("loot_closed", d => d.sourceId === id)).toBe(true);
  expect(bo!.has("loot_closed", d => d.sourceId === id)).toBe(false);
  h.advance(200);
  expect(ada!.view.get(id)?.tag?.loot).toBe(false);
  expect(bo!.view.get(id)?.tag?.loot).toBe(true);
  // Dee, too far at the kill, comes to the wreck and finds nothing for her.
  standAt(h, dee!, [-2, 0, -25], Math.PI);
  expect(dee!.view.get(id)?.tag?.loot).toBe(false);
  expect(dee!.command("interact", { entityId: id })).toMatchObject({ status: "REJECTED", reason: "NO_LOOT" });
  // Bo empties his: the wreck is looted out and clears a minute later.
  expect(bo!.command("loot_take", { sourceId: id }).status).toBe("APPLIED");
  expect(bo!.has("loot_closed", d => d.sourceId === id)).toBe(true);
  h.advance(200);
  expect(bo!.view.get(id)?.tag?.loot).toBe(false);
  h.jump(59_700);
  expect(bo!.view.has(id)).toBe(true);
  h.advance(100);
  expect(bo!.view.has(id)).toBe(false);
});

test("with its tapper gone from the zone, each of their party near the kill still gets a roll of its own", async () => {
  const { zone, clients: [ada, bo] } = await players("Ada", "Bo");
  expect(ada!.command("party_invite", { targetId: bo!.id }).status).toBe("APPLIED");
  expect(bo!.command("party_accept", { inviteId: bo!.take("party_invite_received").inviteId }).status).toBe("APPLIED");
  standAt(h, ada!, [...mainPad(zone.zone).position]);
  expect(ada!.command("beam_up", { shipId: null }).status).toBe("APPLIED");
  h.advance(100);
  expect(zone.players.has(ada!.id)).toBe(false);
  standAt(h, bo!, [-2, 0, -25], Math.PI);
  const bot = zone.encounters.spawnDev(bo!.id, "MAGPIE", CONTENT.enemies.MAGPIE!.levels[1], [-2, 0, -27], 0, h.now());
  // Ada tapped it before she beamed up; Bo, of her party, fights on and lands the blow.
  bot.owner = ada!.id;
  bot.entity.shields!.value = 1;
  expect(bo!.command("cast", { abilityId: "PUNCH", targetId: bot.entity.id }).status).toBe("APPLIED");
  expect(bot.entity.defeated).toBe(true);
  expect([...bot.loot.keys()]).toEqual([bo!.id]);
  expect(bot.loot.get(bo!.id)!.some(Boolean)).toBe(true);
  h.advance(200);
  expect(bo!.view.get(bot.entity.id)?.tag?.loot).toBe(true);
});

test("a party hears of each other's Rare or better loot; the looter and outsiders don't, nor of lesser finds", async () => {
  const { zone, clients: [ada, bo, cy] } = await players("Ada", "Bo", "Cy");
  expect(ada!.command("party_invite", { targetId: bo!.id }).status).toBe("APPLIED");
  expect(bo!.command("party_accept", { inviteId: bo!.take("party_invite_received").inviteId }).status).toBe("APPLIED");
  for (const client of [ada!, bo!, cy!]) standAt(h, client, [-2, 0, -25], Math.PI);
  const bot = zone.encounters.spawnDev(ada!.id, "MAGPIE", CONTENT.enemies.MAGPIE!.levels[1], [-2, 0, -27], 0, h.now());
  bot.entity.shields!.value = 1;
  expect(ada!.command("cast", { abilityId: "PUNCH", targetId: bot.entity.id }).status).toBe("APPLIED");
  h.advance(200);
  const rare = "THE_FIREFLY", uncommon = "VANGUARD_DAMPENER";
  expect([CONTENT.items[rare], CONTENT.items[uncommon]].map(item => item && "rarity" in item && item.rarity)).toEqual(["RARE", "UNCOMMON"]);
  bot.loot.set(bo!.id, [rare, uncommon].map(itemId => ({ instanceId: crypto.randomUUID(), itemId, count: 1 })));
  expect(bo!.command("interact", { entityId: bot.entity.id }).status).toBe("APPLIED");
  expect(bo!.command("loot_take", { sourceId: bot.entity.id }).status).toBe("APPLIED");
  h.advance(100);
  expect(ada!.all("party_loot")).toEqual([{ id: bo!.id, name: "Bo", itemId: rare, count: 1 }]);
  expect(bo!.all("party_loot")).toEqual([]);
  expect(cy!.all("party_loot")).toEqual([]);
});

test("a chest opened with takeAll gives everything as it opens; with full bags its window opens saying why, and stays for the others", async () => {
  const { zone, clients: [ada, bo], c } = await players("Ada", "Bo");
  const chest = CONTENT.zones.FARADAY_STATION!.chests.find(({ spots }) => spots.length > 1)!;
  zone.random = () => 0;
  zone.treasures.restand(chest.id, 0, h.now());
  h.advance(100);
  const treasure = zone.treasures.of(chest.id)!, id = treasure.entity.id, at = [...treasure.entity.motion.position] as [number, number, number];
  for (const client of [ada!, bo!]) standAt(h, client, at, chest.spots[treasure.spot]!.yaw);
  zone.random = Math.random;
  const held = treasure.items.filter(Boolean).map(stack => ({ itemId: stack!.itemId, count: stack!.count }));
  addItems(c(bo!), [{ item: "BAYWARD_PULSE_GUN", quantity: slotsOf(c(bo!)).filter(stack => !stack).length }]);
  expect(bo!.command("interact", { entityId: id, takeAll: true }).status).toBe("APPLIED");
  h.advance(WORK_SECONDS * 1000 + 100);
  expect(windowOf(bo!, id)).toMatchObject({ refused: "BAGS_FULL" });
  expect(windowOf(bo!, id)!.items).toEqual(treasure.items);
  expect(ada!.command("interact", { entityId: id, takeAll: true }).status).toBe("APPLIED");
  h.advance(WORK_SECONDS * 1000 + 100);
  for (const { itemId, count } of held) expect(countItem(c(ada!), itemId)).toBeGreaterThanOrEqual(count);
  expect(windowOf(ada!, id)).toBeUndefined();
  expect(bo!.has("loot_closed", d => d.sourceId === id)).toBe(true);
});
