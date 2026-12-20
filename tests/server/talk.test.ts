// A quest contact's list stays open through accepts and turn-ins; a refusal changes nothing.
import { afterAll, afterEach, expect, test } from "bun:test";
import type { ZoneShard } from "../../src/server/zone/shard";
import { type Character } from "../../src/server/character/character";
import { captain as nameFor, startGame } from "../harness/game";
import type { Harness, ScriptedClient } from "../harness";
import { npcAt, standAt, talk } from "../harness/zone";
import { CONTENT } from "../../src/shared/content";
import { npcQuestEntries } from "../../src/shared/quests";

// One booted game per starting zone serves the file: each test brings its own character and disconnects it afterwards.
let h: Harness, visitors = 0;
const games = new Map<string, Harness>(), roster: { close(): void }[] = [];
afterAll(() => { for (const game of games.values()) game.stop(); });
afterEach(() => {
  for (const client of roster.splice(0)) client.close();
  h?.advance(100);
});

async function captain(completed: readonly string[], active: Record<string, Record<string, number>>, start = "FARADAY_STATION") {
  h = games.get(start) ?? await startGame({ start });
  games.set(start, h);
  const client = await h.newPlayer(nameFor("Ada", visitors++)), zone = h.shard<ZoneShard>({ kind: "ZONE", id: start });
  roster.push(client);
  client.dev("zone.god", { on: true });
  const c: Character = zone.players.get(client.id)!.c;
  for (const id of completed) c.completed.add(id);
  for (const [id, progress] of Object.entries(active)) c.quests.set(id, { ...progress });
  return { client, c, zone };
}
function panels(client: ScriptedClient): string[] {
  const out: string[] = [];
  for (;;) {
    if (client.has("dialog_open")) out.push(client.take("dialog_open").step.kind);
    else if (client.has("vendor_open")) out.push(`VENDOR:${client.take("vendor_open").vendorId}`);
    else return out;
  }
}
const TO_ROSA = ["PAPERWORK", "YOUR_SHIP", "YARD_SPARRING"];
const TO_TOBIAS = [...TO_ROSA, "REPORT_TO_ROSA", "STRAYS", "REPORT_TO_TOBIAS"];
const MAGPIE_DONE = { MAGPIE_DOWN: 1 };

test("Tobias keeps the same quest browser through completion and acceptance without taking another job", async () => {
  const { client, c, zone } = await captain(TO_TOBIAS, { MAGPIE: MAGPIE_DONE });
  expect(talk(h, client, "QUARTERMASTER").status).toBe("APPLIED");
  expect(panels(client)).toEqual(["CONVERSATION"]);
  const id = client.all("dialog_open").at(-1)!.talk;
  expect(npcQuestEntries("QUARTERMASTER", zone.characters.view(c))[0]).toEqual({ questId: "MAGPIE", kind: "TURN_IN" });
  expect(client.command("quest_complete", { questId: "MAGPIE", choice: 0 }).status).toBe("APPLIED");
  expect(panels(client)).toEqual(["CONVERSATION"]);
  expect(c.quests.has("LOCKOUT")).toBe(false);
  expect(client.command("quest_accept", { questId: "LOCKOUT" }).status).toBe("APPLIED");
  expect(panels(client)).toEqual(["CONVERSATION"]);
  expect(client.all("dialog_open").map(d => d.talk)).toEqual([id, id, id]);
  expect(c.quests.has("LOCKOUT")).toBe(true);
  expect(c.quests.has("SHORT_HAUL")).toBe(false);
  expect(client.has("vendor_open")).toBe(false);
  expect(talk(h, client, "QUARTERMASTER").status).toBe("APPLIED");
  expect(panels(client)).toEqual(["CONVERSATION"]);
  expect(client.all("dialog_open").at(-1)!.talk).not.toBe(id);
});

test("a turn-in is said once, with all it gave: the item chosen, the credits, the XP", async () => {
  const { client } = await captain(TO_TOBIAS, { MAGPIE: MAGPIE_DONE });
  standAt(h, client, npcAt("QUARTERMASTER"));
  const from = client.received.length, rewards = CONTENT.quests.MAGPIE!.rewards;
  expect(client.command("quest_complete", { questId: "MAGPIE", choice: 0 }).status).toBe("APPLIED");
  const said = client.received.slice(from).filter(({ op }) => ["quest_completed", "item_received", "credits_received", "unlock_earned"].includes(op));
  expect(said.map(({ op, d }): unknown[] => [op, d])).toEqual([
    ["quest_completed", { questId: "MAGPIE", unlocks: [], items: [{ itemId: rewards.choice![0], count: 1 }], credits: rewards.credits, xp: rewards.xp }],
  ]);
});

test.each([
  ["MAGPIE", "REPORT_TO_TOBIAS"],
])("%s cannot bypass the continuing-story followup %s", async (questId, prerequisite) => {
  const { client, c, zone } = await captain([], {});
  expect(talk(h, client, CONTENT.quests[questId]!.giver!).status).toBe("APPLIED");
  expect(npcQuestEntries(CONTENT.quests[questId]!.giver!, zone.characters.view(c)))
    .not.toContainEqual({ questId, kind: "OFFER" });
  expect(client.command("quest_accept", { questId })).toMatchObject({ status: "REJECTED", reason: "QUEST_UNAVAILABLE" });
  expect(c.quests.has(questId)).toBe(false);
  c.completed.add(prerequisite);
  expect(client.command("quest_accept", { questId }).status).toBe("APPLIED");
  expect(c.quests.has(questId)).toBe(true);
});

test("multiple ready quests remain independently actionable and a refusal does not refresh", async () => {
  const { client, c } = await captain(TO_TOBIAS, { MAGPIE: MAGPIE_DONE, LOCKOUT: { WEST: 1, EAST: 1 } });
  talk(h, client, "QUARTERMASTER");
  expect(panels(client)).toEqual(["CONVERSATION"]);
  const before = structuredClone({ containers: c.containers, credits: c.credits, xp: c.xp });
  expect(client.command("quest_complete", { questId: "MAGPIE", choice: null })).toMatchObject({ status: "REJECTED", reason: "CHOICE_REQUIRED" });
  expect(client.command("quest_complete", { questId: "MAGPIE", choice: 99 })).toMatchObject({ status: "REJECTED", reason: "INVALID" });
  expect({ containers: c.containers, credits: c.credits, xp: c.xp }).toEqual(before);
  expect(panels(client)).toEqual([]);
  // The player may select the second ready entry without first completing Magpie.
  expect(client.command("quest_complete", { questId: "LOCKOUT", choice: null }).status).toBe("APPLIED");
  expect(panels(client)).toEqual(["CONVERSATION"]);
  expect(c.completed.has("MAGPIE")).toBe(false);
  expect(client.command("quest_complete", { questId: "MAGPIE", choice: 0 }).status).toBe("APPLIED");
  expect(panels(client)).toEqual(["CONVERSATION"]);
  expect(c.quests.has("SHORT_HAUL")).toBe(false);
});

test("closing allows a valid in-flight completion but never reopens the window", async () => {
  const { client, c } = await captain(TO_ROSA, { REPORT_TO_ROSA: {} });
  talk(h, client, "ROSA_ELLIS");
  expect(panels(client)).toEqual(["CONVERSATION"]);
  expect(client.command("talk_end", {}).status).toBe("APPLIED");
  expect(client.command("quest_complete", { questId: "REPORT_TO_ROSA", choice: null }).status).toBe("APPLIED");
  expect(c.completed.has("REPORT_TO_ROSA")).toBe(true);
  expect(panels(client)).toEqual([]);
});

test("range, availability, readiness and combat checks cannot grant quest rewards", async () => {
  const { client, c, zone } = await captain(TO_TOBIAS, { MAGPIE: MAGPIE_DONE, LOCKOUT: {} });
  const before = structuredClone({ containers: c.containers, credits: c.credits, xp: c.xp });
  standAt(h, client, [0, 0, 0]);
  expect(client.command("quest_complete", { questId: "MAGPIE", choice: 0 })).toMatchObject({ status: "REJECTED", reason: "TOO_FAR" });
  standAt(h, client, npcAt("QUARTERMASTER"));
  expect(client.command("quest_accept", { questId: "SHORT_HAUL" })).toMatchObject({ status: "REJECTED", reason: "QUEST_UNAVAILABLE" });
  expect(client.command("quest_complete", { questId: "LOCKOUT", choice: null })).toMatchObject({ status: "REJECTED", reason: "OBJECTIVE_INCOMPLETE" });
  const combat = zone.players.get(client.id)!.combat;
  combat.inCombat = true;
  try {
    expect(client.command("quest_complete", { questId: "MAGPIE", choice: 0 })).toMatchObject({ status: "REJECTED", reason: "IN_COMBAT" });
  } finally { combat.inCombat = false; }
  expect({ containers: c.containers, credits: c.credits, xp: c.xp }).toEqual(before);
  expect(c.completed.has("MAGPIE")).toBe(false);
});
