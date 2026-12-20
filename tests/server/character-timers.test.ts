import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONTENT, STARTER_HULL } from "../../src/shared/content";
import { consumable, CONSUMABLE_COOLDOWN_SECONDS } from "../../src/shared/consumables";
import type { SuitColours } from "../../src/shared/suit";
import { addItems, slotsOf } from "../../src/server/character/character";
import { equip, takeStack } from "../../src/shared/loadout";
import { startGame } from "../harness/game";
import { shardOf } from "../harness/zone";
import type { Harness, ScriptedClient } from "../harness";

let h: Harness | undefined;
let dir: string | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

async function diskGame() {
  dir = mkdtempSync(join(tmpdir(), "frontier-character-timers-"));
  const database = join(dir, "frontier.db");
  h = await startGame({ database, uptimeMs: 7_200_000, wallTimeMs: 1_800_000_000_000 });
  return database;
}
async function reboot(database: string, downtimeMs: number, uptimeMs: number) {
  const wallTimeMs = h!.wallNow() + downtimeMs;
  await h!.stop();
  h = undefined;
  h = await startGame({ database, uptimeMs, wallTimeMs });
  const client = h.connect((await h.login("player_ada")).identity);
  client.take("session_ready");
  return client;
}
function use(client: ScriptedClient, itemId: string) {
  const { instanceIds } = client.dev("zone.give", { itemId }) as { instanceIds: string[] };
  return client.command("item_use", { instanceId: instanceIds[0]! });
}

// These reopen the same on-disk save with genuinely independent server instances and unrelated uptimes.
test("a 20-second Tonic and 120-second cooldown retain only real remaining time across repeated restarts", async () => {
  const database = await diskGame();
  let ada = await h!.newPlayer("Ada");
  expect(use(ada, "QUICKWIRE_TONIC").status).toBe("APPLIED");
  h!.jump(4000);

  ada = await reboot(database, 6000, 19);
  let p = shardOf(h!).players.get(ada.id)!;
  expect(p.c.buffs.find(({ itemId }) => itemId === "QUICKWIRE_TONIC")).toMatchObject({
    startAt: h!.now() - 10_000, endsAt: h!.now() + 10_000,
  });
  expect(p.c.cooldowns.TONIC).toEqual({ startAt: h!.now() - 10_000, endsAt: h!.now() + 110_000 });
  expect(use(ada, "QUICKWIRE_TONIC")).toMatchObject({ status: "REJECTED", reason: "ON_COOLDOWN" });
  h!.jump(10_000);
  expect(p.combat.statuses.some(({ id }) => id === "TONIC")).toBe(false);

  ada = await reboot(database, 97_000, 93_000_000);
  p = shardOf(h!).players.get(ada.id)!;
  expect(p.c.buffs).toEqual([]);
  expect(p.c.cooldowns.TONIC!.endsAt - h!.now()).toBe(3000);
  expect(use(ada, "QUICKWIRE_TONIC")).toMatchObject({ status: "REJECTED", reason: "ON_COOLDOWN" });
  h!.advance(3000);
  expect(use(ada, "QUICKWIRE_TONIC").status).toBe("APPLIED");
  expect(p.c.cooldowns.TONIC!.endsAt - h!.now()).toBe(CONSUMABLE_COOLDOWN_SECONDS.TONIC * 1000);
});

test("offline-expired effects disappear while food preserves only its online elapsed and remaining duration", async () => {
  const database = await diskGame();
  let ada = await h!.newPlayer("Ada");
  const effect = consumable("TYCHO_PLUM")!.effect;
  if (effect.kind !== "FOOD") throw new Error("Tycho Plum must have food stats");
  const duration = effect.minutes * 60_000;
  expect(use(ada, "TYCHO_PLUM").status).toBe("APPLIED");
  expect(use(ada, "QUICKWIRE_TONIC").status).toBe("APPLIED");
  h!.advance(5000);

  ada = await reboot(database, 130_000, 11);
  let p = shardOf(h!).players.get(ada.id)!;
  expect(p.c.cooldowns).toEqual({});
  expect(p.c.buffs).toEqual([expect.objectContaining({
    itemId: "TYCHO_PLUM", startAt: h!.now() - 5000, endsAt: h!.now() + duration - 5000,
  })]);
  expect(p.combat.statuses).toContainEqual(expect.objectContaining({ id: "FOOD", abilityId: "TYCHO_PLUM" }));
  h!.advance(3000);

  ada = await reboot(database, 7 * 24 * 60 * 60_000, 4_000_000);
  p = shardOf(h!).players.get(ada.id)!;
  expect(p.c.buffs).toEqual([expect.objectContaining({
    itemId: "TYCHO_PLUM", startAt: h!.now() - 8000, endsAt: h!.now() + duration - 8000,
  })]);
});

test("packed, equipped and sold gear survive long downtime across unrelated server uptimes", async () => {
  const database = await diskGame();
  let ada = await h!.newPlayer("Ada");
  const c = shardOf(h!).players.get(ada.id)!.c;
  const part = Object.values(CONTENT.items).find(item => item.kind === "PART")!;
  const [packed, weapon, worn, sold] = ["BAYWARD_PULSE_GUN", "BAYWARD_PULSE_GUN", part.id, "BAYWARD_PULSE_GUN"].map(item =>
    addItems(c, [{ item, quantity: 1 }])[0]!);
  equip(c, weapon!.instanceId, undefined, { anyLevel: true });
  equip(c, worn!.instanceId, undefined, { anyLevel: true });
  c.buyback.push({ stack: takeStack(c, sold!.instanceId), price: 1 });
  c.dirty.add("buyback");
  shardOf(h!).characters.saveChanges(c);
  const before = structuredClone([...slotsOf(c), c.weapon, ...Object.values(c.equipment),
    ...c.buyback.map(({ stack }) => stack)].filter(stack => stack !== null));

  for (const uptime of [17, 50_000_000, 3]) {
    ada = await reboot(database, 24 * 60 * 60_000, uptime);
    const loaded = shardOf(h!).players.get(ada.id)!.c;
    expect([...slotsOf(loaded), loaded.weapon, ...Object.values(loaded.equipment),
      ...loaded.buyback.map(({ stack }) => stack)].filter(stack => stack !== null)).toEqual(before);
    expect(slotsOf(loaded).find(stack => stack?.instanceId === packed!.instanceId)).toEqual(packed);
    expect(loaded.weapon).toEqual(weapon!);
    expect(Object.values(loaded.equipment)).toContainEqual(worn!);
    expect(loaded.buyback).toEqual([{ stack: sold!, price: 1 }]);
  }
});

function rejectCharacterLoad(id: string) {
  const tables = ["characters", "character_items", "character_quests", "character_flags", "character_state"];
  const before = tables.map(table => h!.db.query(`SELECT * FROM ${table}`).all());
  const count = h!.db.query("SELECT total_changes() AS changes").get();
  expect(() => shardOf(h!).characters.load(id)).toThrow();
  expect(tables.map(table => h!.db.query(`SELECT * FROM ${table}`).all())).toEqual(before);
  expect(h!.db.query("SELECT total_changes() AS changes").get()).toEqual(count);
}

test("malformed saved suit colours, quest progress and timers fail the load without writes", async () => {
  h = await startGame();
  const ada = await h.newPlayer("Ada");
  const colours = JSON.parse(h.db.query<{ colours: string }, [string]>("SELECT colours FROM characters WHERE id = ?").get(ada.id)!.colours) as SuitColours;
  const first = Object.keys(colours)[0]!;
  for (const raw of ["{", "[]", JSON.stringify({ ...colours, [first]: "blue" })]) {
    h.db.query("UPDATE characters SET colours = ? WHERE id = ?").run(raw, ada.id);
    rejectCharacterLoad(ada.id);
  }
  h.db.query("UPDATE characters SET colours = ? WHERE id = ?").run(JSON.stringify(colours), ada.id);

  const quest = CONTENT.questList.find(quest => quest.objectives.length > 0)!;
  const objective = quest.objectives[0]!.id;
  const putQuest = h.db.query("INSERT OR REPLACE INTO character_quests (character_id, quest_id, done, progress) VALUES (?, ?, 0, ?)");
  for (const raw of ["{", "[]", JSON.stringify({ [objective]: -1 }), `{"${objective}":1e400}`]) {
    putQuest.run(ada.id, quest.id, raw);
    rejectCharacterLoad(ada.id);
  }
  h.db.query("DELETE FROM character_quests WHERE character_id = ?").run(ada.id);

  // With the starter room unlock still owed, a failed load must not write it.
  h.db.query("INSERT OR IGNORE INTO character_flags (character_id, scope, kind, key) VALUES (?, '', 'HULL', ?)").run(ada.id, STARTER_HULL);
  h.db.query("DELETE FROM character_flags WHERE character_id = ? AND kind = 'ROOM'").run(ada.id);
  const put = h.db.query("INSERT OR REPLACE INTO character_state (character_id, timers) VALUES (?, ?)");
  const deadline = { startedWallMs: h.wallNow(), expiresWallMs: h.wallNow() + 1000 };
  for (const raw of ["{", "[]", JSON.stringify({ cooldowns: { TONIC: { ...deadline, startedWallMs: "0" } }, buffs: [] }),
    JSON.stringify({ cooldowns: {}, buffs: [{ itemId: "QUICKWIRE_TONIC", kind: "TONIC", ...deadline, expiresWallMs: "soon" }] })]) {
    put.run(ada.id, raw);
    rejectCharacterLoad(ada.id);
  }
});
