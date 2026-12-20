import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { EARTH } from "../harness/system";
import { REACH } from "../../src/shared/reach";
import { fightShip } from "../harness/combat";
import { CONTENT as GAME_CONTENT, type Item } from "../../src/shared/content";
import { CHARACTER_COMMANDS } from "../../src/shared/protocol/zone";
import { TRADE_STACK_CAP } from "../../src/shared/trade";
import { addItems, slotsOf, type Character } from "../../src/server/character/character";
import { countItem, equip, takeStack } from "../../src/shared/loadout";
import { grantShip } from "../../src/server/system/ships";
import type { SystemShard } from "../../src/server/system/shard";
import { captain, startGame } from "../harness/game";
import type { Harness, ScriptedClient } from "../harness";
import { beamAboard } from "../harness/boarding";
import { shardOf } from "../harness/zone";

const CONTENT = { ...GAME_CONTENT, items: GAME_CONTENT.items as Record<string, Item> };

// One booted game serves the file: each test brings its own captains and disconnects them afterwards.
let h: Harness, visitors = 0;
const roster: ScriptedClient[] = [];
const modId = "SERVER_TRADE_TEST_MOD", previousMod = CONTENT.items[modId];
beforeEach(() => {
  CONTENT.items[modId] = { id: modId, name: "Test mod", icon: "", flavor: "", kind: "MOD",
    level: 1, rarity: "COMMON", stats: { siphon: 252 } };
});
afterAll(() => h?.stop());
afterEach(() => {
  for (const client of roster.splice(0)) client.close();
  h?.db.exec("DROP TRIGGER IF EXISTS refuse_trade");
  h?.advance(100);
  if (previousMod) CONTENT.items[modId] = previousMod;
  else delete CONTENT.items[modId];
});

const salvage = Object.values(CONTENT.items).find(i => i.kind === "SALVAGE")!.id;
const supply = Object.values(CONTENT.items).find(i => i.kind === "CONSUMABLE")!.id;
const otherSupply = Object.values(CONTENT.items).find(i => i.kind === "CONSUMABLE" && i.id !== supply)!.id;
const find = Object.values(CONTENT.items).find(i => i.kind === "BLUEPRINT")!.id;
const latest = (p: ScriptedClient) => p.all("trade_state").at(-1)!;

async function join(base: string) {
  h ??= await startGame();
  const client = await h.newPlayer(captain(base, visitors++));
  roster.push(client);
  return client;
}

async function ground() {
  const ada = await join("Ada"), bo = await join("Bo");
  const shard = shardOf(h), a = shard.players.get(ada.id)!.c, b = shard.players.get(bo.id)!.c;
  return { ada, bo, shard, a, b };
}
function open(ada: ScriptedClient, bo: ScriptedClient, byName = false) {
  expect(ada.command("trade_invite", byName ? { name: bo.name.toLowerCase() } : { targetId: bo.id }).status).toBe("APPLIED");
  const invitation = bo.all("trade_invite").at(-1)!.invitation!;
  expect(bo.command("trade_join", { inviteId: invitation.inviteId }).status).toBe("APPLIED");
  expect(latest(ada).trade!.yours.id).toBe(ada.id);
  expect(latest(bo).trade!.theirs.id).toBe(ada.id);
  return invitation;
}
function offer(p: ScriptedClient, items: string[] = [], credits = 0) {
  expect(p.command("trade_offer", { items, credits }).status).toBe("APPLIED");
}
function seed(c: Character, item: string, quantity = 1) {
  return addItems(c, [{ item, quantity }])[0]!;
}
function saved(c: Character) {
  return {
    credits: h.db.query<{ credits: number }, [string]>("SELECT credits FROM characters WHERE id = ?").get(c.id)!.credits,
    items: h.db.query("SELECT instance_id, item_id, count, place, container, slot FROM character_items WHERE character_id = ? ORDER BY instance_id").all(c.id),
  };
}

test("both accept atomically swap whole stacks and credits, including vacated slots in full bags", async () => {
  const { ada, bo, a, b, shard } = await ground();
  const gift = seed(a, supply, 3), other = seed(b, otherSupply, 2);
  seed(a, "BAYWARD_PULSE_GUN", 15);
  seed(b, "BAYWARD_PULSE_GUN", 15);
  a.credits = 100; b.credits = 50;
  a.dirty.add("credits"); b.dirty.add("credits");
  open(ada, bo, true);
  offer(ada, [gift.instanceId], 30); offer(bo, [other.instanceId], 7);
  expect(ada.command("trade_accept", {}).status).toBe("APPLIED");
  expect(countItem(a, supply)).toBe(3);
  expect(bo.command("trade_accept", {}).status).toBe("APPLIED");
  expect([a.credits, b.credits]).toEqual([77, 73]);
  expect([countItem(a, supply), countItem(b, supply), countItem(a, otherSupply), countItem(b, otherSupply)]).toEqual([0, 3, 2, 0]);
  expect(slotsOf(a).filter(Boolean)).toHaveLength(16);
  expect(slotsOf(b).filter(Boolean)).toHaveLength(16);
  for (const [player, other] of [[ada, bo], [bo, ada]] as const) {
    expect(latest(player)).toEqual({ trade: null, completedWith: other.name });
  }
  const reloadedA = shard.characters.load(a.id), reloadedB = shard.characters.load(b.id);
  expect([reloadedA.credits, reloadedB.credits, countItem(reloadedA, otherSupply), countItem(reloadedB, supply)]).toEqual([77, 73, 2, 3]);
});

test("equipped weapons, parts, mods and bags cannot trade until unequipped", async () => {
  const { ada, bo, a, b } = await ground();
  const part = Object.values(CONTENT.items).find(item => item.kind === "PART")!;
  const bag = Object.values(CONTENT.items).find(item => item.kind === "BAG")!;
  const holdings = [
    { stack: seed(a, "BAYWARD_PULSE_GUN"), slot: "WEAPON" },
    { stack: seed(a, part.id), slot: part.socket },
    { stack: seed(a, modId), slot: "MOD_1" },
    { stack: seed(a, bag.id), slot: "BAG_1" },
  ];
  for (const { stack, slot } of holdings) equip(a, stack.instanceId, slot, { anyLevel: true });
  open(ada, bo);
  for (const { stack } of holdings) {
    expect(ada.command("trade_offer", { items: [stack.instanceId], credits: 0 }).status).toBe("REJECTED");
    expect(latest(ada).trade!.yours.items).toEqual([]);
  }
  for (const { slot } of holdings) expect(ada.command("unequip", { slot }).status).toBe("APPLIED");
  offer(ada, holdings.map(({ stack }) => stack.instanceId));
  expect(ada.command("trade_accept", {}).status).toBe("APPLIED");
  expect(bo.command("trade_accept", {}).status).toBe("APPLIED");
  for (const { stack } of holdings) expect([countItem(a, stack.itemId), countItem(b, stack.itemId)]).toEqual([0, 1]);
});

test("salvage and quest items cannot be offered and leave the trade open", async () => {
  const { ada, bo, a, b } = await ground();
  const quest = Object.values(CONTENT.items).find(item => item.kind === "QUEST")!.id;
  const stacks = [seed(a, salvage), seed(a, quest)];
  open(ada, bo);
  for (const stack of stacks) {
    expect(ada.command("trade_offer", { items: [stack.instanceId], credits: 0 }).status).toBe("REJECTED");
    expect(latest(ada).trade).not.toBeNull();
    expect(latest(ada).trade!.yours.items).toEqual([]);
    expect([countItem(a, stack.itemId), countItem(b, stack.itemId)]).toEqual([1, 0]);
  }
});

test("a full receiving bag refuses both item and credit transfers without changing either player", async () => {
  const { ada, bo, a, b } = await ground();
  const stack = seed(a, find);
  seed(b, "BAYWARD_PULSE_GUN", 16);
  a.credits = 20; a.dirty.add("credits");
  open(ada, bo); offer(ada, [stack.instanceId], 10);
  const before = [saved(a), saved(b)];
  ada.command("trade_accept", {});
  expect(bo.command("trade_accept", {})).toMatchObject({ status: "REJECTED", reason: "BAGS_FULL" });
  expect([saved(a), saved(b)]).toEqual(before);
  expect([a.credits, countItem(a, find), b.credits, countItem(b, find)]).toEqual([20, 1, 0, 0]);
  expect(latest(ada).trade).toBeNull();
});

test("changing either offer clears both accepts; unchanged offers do not manufacture consent", async () => {
  const { ada, bo, a, b } = await ground();
  const stack = seed(a, supply, 3);
  b.credits = 10; b.dirty.add("credits");
  open(ada, bo); offer(ada, [stack.instanceId]);
  ada.command("trade_accept", {});
  expect(latest(bo).trade!.theirs.accepted).toBe(true);
  offer(ada, [stack.instanceId]);
  expect([latest(ada).trade!.yours.accepted, latest(ada).trade!.theirs.accepted]).toEqual([true, false]);
  offer(bo, [], 1);
  expect([latest(bo).trade!.yours.accepted, latest(bo).trade!.theirs.accepted]).toEqual([false, false]);
  bo.command("trade_accept", {});
  offer(ada, [], 0);
  expect([latest(ada).trade!.yours.accepted, latest(ada).trade!.theirs.accepted]).toEqual([false, false]);
  ada.command("trade_accept", {});
  expect(latest(ada).trade).not.toBeNull();
  expect(countItem(a, supply)).toBe(3);
});

test("crossing the interact reach cancels active trade and pending invitations", async () => {
  const { ada, bo, shard } = await ground();
  open(ada, bo);
  const p = shard.players.get(bo.id)!, at = shard.players.get(ada.id)!.entity.motion.position;
  p.entity.motion.position = [at[0] + REACH.trade.metres + 0.01, at[1], at[2]];
  h.advance(100);
  expect(latest(ada).trade).toBeNull();
  expect(ada.command("trade_invite", { targetId: bo.id }).status).toBe("REJECTED");
  p.entity.motion.position = [...at];
  ada.command("trade_invite", { targetId: bo.id });
  const invitation = bo.all("trade_invite").at(-1)!.invitation!;
  p.entity.motion.position = [at[0] + REACH.trade.metres + 1, at[1], at[2]];
  h.advance(100);
  expect(bo.all("trade_invite").at(-1)).toEqual({ invitation: null });
  expect(bo.command("trade_join", { inviteId: invitation.inviteId }).status).toBe("REJECTED");
});

for (const mutation of ["ownership", "count", "credits", "equipment"] as const) {
  test(`stale ${mutation} cannot commit an old offer`, async () => {
    const { ada, bo, a, b } = await ground();
    const stack = seed(a, mutation === "equipment" ? "BAYWARD_PULSE_GUN" : supply, mutation === "equipment" ? 1 : 3);
    a.credits = 10; a.dirty.add("credits");
    open(ada, bo); offer(ada, [stack.instanceId], 10); ada.command("trade_accept", {});
    if (mutation === "ownership") takeStack(a, stack.instanceId);
    else if (mutation === "count") stack.count--;
    else if (mutation === "equipment") equip(a, stack.instanceId, "WEAPON", { anyLevel: true });
    else { a.credits = 9; a.dirty.add("credits"); }
    expect(bo.command("trade_accept", {}).status).toBe("REJECTED");
    expect([b.credits, countItem(b, stack.itemId)]).toEqual([0, 0]);
    expect(latest(ada).trade).toBeNull();
  });
}

test("a second-player persistence failure rolls back the first player's writes and leaves live holdings untouched", async () => {
  const { ada, bo, a, b } = await ground();
  const stack = seed(a, find);
  a.credits = 10; a.dirty.add("credits");
  open(ada, bo); offer(ada, [stack.instanceId], 10);
  const before = [saved(a), saved(b)];
  h.db.exec(`CREATE TRIGGER refuse_trade BEFORE UPDATE OF credits ON characters WHEN NEW.id = '${b.id}' AND NEW.credits <> OLD.credits BEGIN SELECT RAISE(ABORT, 'TRADE_WRITE_FAILED'); END`);
  ada.command("trade_accept", {});
  expect(bo.command("trade_accept", {}).status).toBe("REJECTED");
  expect([saved(a), saved(b)]).toEqual(before);
  expect([a.credits, b.credits, countItem(a, find), countItem(b, find)]).toEqual([10, 0, 1, 0]);
  for (const player of [ada, bo]) {
    expect(latest(player).trade).toBeNull();
  }
});

test("busy players, unauthorized joins, declines, expiry and explicit cancellation are authoritative", async () => {
  const { ada, bo, shard } = await ground();
  const cy = await join("Cy"), p = shard.players.get(ada.id)!;
  p.combat.inCombat = true;
  expect(ada.command("trade_invite", { name: bo.name.toLowerCase() }).status).toBe("REJECTED");
  p.combat.inCombat = false;
  ada.command("trade_invite", { targetId: bo.id });
  const invitation = bo.take("trade_invite", d => !!d.invitation).invitation!;
  expect(cy.command("trade_join", { inviteId: invitation.inviteId }).status).toBe("REJECTED");
  expect(cy.command("trade_invite", { targetId: bo.id }).status).toBe("REJECTED");
  expect(bo.command("trade_decline", { inviteId: invitation.inviteId }).status).toBe("APPLIED");
  expect(latest(ada).trade).toBeNull();
  expect(bo.all("trade_invite").at(-1)).toEqual({ invitation: null });
  ada.command("trade_invite", { targetId: bo.id });
  h.jump(30_100);
  expect(bo.all("trade_invite").at(-1)).toEqual({ invitation: null });
  open(ada, bo);
  expect(ada.command("trade_cancel", {}).status).toBe("APPLIED");
  for (const player of [ada, bo]) {
    expect(latest(player).trade).toBeNull();
  }
});

test("combat, defeat and leaving cancel without exchanging anything", async () => {
  const { ada, bo, shard } = await ground();
  open(ada, bo);
  shard.players.get(ada.id)!.combat.inCombat = true;
  expect(bo.command("trade_accept", {}).status).toBe("REJECTED");
  expect(latest(ada).trade).toBeNull();
  shard.players.get(ada.id)!.combat.inCombat = false;
  open(ada, bo);
  shard.devDefeat(shard.players.get(ada.id)!);
  expect(latest(bo).trade).toBeNull();
  ada.command("respawn", {});
  // Respawn can move to a pad; place Bo alongside before opening another trade.
  shard.players.get(bo.id)!.entity.motion.position = [...shard.players.get(ada.id)!.entity.motion.position];
  open(ada, bo);
  bo.close();
  expect(latest(ada).trade).toBeNull();
});

async function cabinPair() {
  const { ada, bo } = await ground();
  for (const p of [ada, bo]) {
    grantShip(h.db, p.id);
    p.dev("dev.goto", { address: EARTH, arrival: { kind: "LOGIN" } });
  }
  const system = h.shard<SystemShard>(EARTH);
  return { ada, bo, system };
}
function visit(ada: ScriptedClient, bo: ScriptedClient) {
  ada.command("party_invite", { targetId: bo.id });
  bo.command("party_accept", { inviteId: bo.take("party_invite_received").inviteId });
  expect(beamAboard(h, bo, ada).status).toBe("APPLIED");
  h.advance(100);
}

test("host and guest trade in the same cabin; different cabins and helm cannot trade", async () => {
  const { ada, bo, system } = await cabinPair();
  expect(ada.command("trade_invite", { targetId: bo.id }).status).toBe("REJECTED");
  visit(ada, bo);
  const a = system.players.get(ada.id)!.character, b = system.players.get(bo.id)!.character;
  const stack = seed(a, find);
  a.credits = 10; a.dirty.add("credits");
  open(ada, bo); offer(ada, [stack.instanceId], 5);
  ada.command("trade_accept", {}); bo.command("trade_accept", {});
  expect([countItem(a, find), countItem(b, find), a.credits, b.credits]).toEqual([0, 1, 5, 5]);
  expect(saved(b).credits).toBe(5);
  open(ada, bo);
  ada.dev("system.helm");
  expect(latest(bo).trade).toBeNull();
  expect(ada.command("trade_invite", { targetId: bo.id }).status).toBe("REJECTED");
});

test("cabin guest departure cancels the host's trade", async () => {
  const { ada, bo } = await cabinPair();
  visit(ada, bo); open(ada, bo);
  expect(bo.command("ship_leave", {}).status).toBe("APPLIED");
  h.advance(100);
  expect(latest(ada).trade).toBeNull();
});

test("cabin trades cancel on local distance and the host ship entering combat", async () => {
  const { ada, bo, system } = await cabinPair();
  visit(ada, bo); open(ada, bo);
  const a = system.players.get(ada.id)!, b = system.players.get(bo.id)!;
  const at = [...b.entity.motion.position] as [number, number, number];
  b.entity.motion.position = [a.entity.motion.position[0] + REACH.trade.metres + 1, a.entity.motion.position[1], a.entity.motion.position[2]];
  expect(ada.command("trade_accept", {}).status).toBe("REJECTED");
  expect(latest(bo).trade).toBeNull();
  b.entity.motion.position = at;
  open(ada, bo);
  fightShip(system, system.ships.get(a.shipId!)!);
  expect(bo.command("trade_accept", {}).status).toBe("REJECTED");
  expect(latest(ada).trade).toBeNull();
});

test("trade command validators reject partial, duplicate, oversized and invalid credit offers", () => {
  const commands = CHARACTER_COMMANDS;
  expect(commands.trade_invite!({ targetId: "player" })).toBe(true);
  expect(commands.trade_invite!({ name: "Ada" })).toBe(true);
  expect(commands.trade_invite!({ targetId: "player", name: "Ada" })).toBe(false);
  expect(commands.trade_offer!({ items: [], credits: 0 })).toBe(true);
  expect(commands.trade_offer!({ items: Array.from({ length: TRADE_STACK_CAP }, (_, i) => `id${i}`), credits: 0 })).toBe(true);
  for (const d of [
    { items: ["a", "a"], credits: 0 }, { items: Array.from({ length: TRADE_STACK_CAP + 1 }, (_, i) => `id${i}`), credits: 0 },
    { items: [], credits: -1 }, { items: [], credits: 0.5 }, { items: [], credits: Number.MAX_SAFE_INTEGER + 1 },
    { items: ["a"], credits: 0, count: 1 }, { items: "a", credits: 0 },
  ]) expect(commands.trade_offer!(d)).toBe(false);
  expect(commands.trade_accept!({ items: [] })).toBe(false);
});
