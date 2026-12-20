// Sundown's quests on the real shard: a cabinet standing on a zone's floor plays for whoever is beside it, a game's
// goal met counts for a SCORE objective, and unpaid drinks are collected by talking.
import { afterAll, afterEach, expect, test } from "bun:test";
import type { ZoneShard } from "../../src/server/zone/shard";
import type { Character } from "../../src/server/character/character";
import { accept, questView } from "../../src/server/character/quests";
import { captain as nameFor, startGame } from "../harness/game";
import type { Harness, ScriptedClient } from "../harness";
import { standAt } from "../harness/zone";
import { ARCADE } from "../../src/shared/arcade";
import { CONTENT, CONTENT_FILES } from "../../src/shared/content";
import { validateContent } from "../../src/shared/content/validate";
import { digSeed, KEY, newPayDirt, PD, recordKeys, stepPayDirt, boxesHome, digSalt, type PayDirtKeys } from "../../src/shared/paydirt";
import { arcadeDay } from "../../src/shared/arcade";
import type { Vec3 } from "../../src/shared/protocol/envelope";
import { npcTopics } from "../../src/shared/quests";
import { WORK_SECONDS } from "../../src/shared/rules";

const ZONE = CONTENT.zones.SUNDOWN!, CABINET = ZONE.cabinets![0]!;
const FRONT: Vec3 = [CABINET.position[0] + 1.3, 0, CABINET.position[2]];
const at = (npc: string): Vec3 => [...ZONE.npcs.find(placed => placed.npc === npc)!.position];
let h: Harness, visitors = 0;
const roster: { close(): void }[] = [];
afterAll(() => h?.stop());
afterEach(() => {
  for (const client of roster.splice(0)) client.close();
  h?.advance(100);
});

async function captain(): Promise<{ client: ScriptedClient; c: Character; zone: ZoneShard }> {
  h ??= await startGame({ start: "SUNDOWN" });
  const client = await h.newPlayer(nameFor("Ada", visitors++)), zone = h.shard<ZoneShard>({ kind: "ZONE", id: "SUNDOWN" });
  roster.push(client);
  return { client, c: zone.players.get(client.id)!.c, zone };
}
/** Talks to `npc` from beside them, a little toward the middle of the floor they stand on. */
function talk(client: ScriptedClient, npc: string) {
  const [x, y, z] = at(npc);
  standAt(h, client, [x + 1.2, y, z + 1]);
  return client.command("interact", { entityId: `npc-${npc}` });
}

test("a cabinet on a zone's floor plays for a captain beside it, on their own tries, and nowhere else", async () => {
  const { client } = await captain();
  // A beam down lands on the apron, a long walk from the machine.
  expect(client.command("arcade_open", { game: "PAY_DIRT" })).toMatchObject({ status: "REJECTED", reason: "OUT_OF_RANGE" });
  standAt(h, client, FRONT);
  expect(client.command("arcade_open", { game: "PAY_DIRT" })).toMatchObject({ status: "APPLIED", arcade: { game: "PAY_DIRT", triesLeft: ARCADE.triesPerDay } });
  // It is Pay Dirt's cabinet: no other game is played at it.
  expect(client.command("arcade_open", { game: "ROCK_CRACKER" })).toMatchObject({ status: "REJECTED", reason: "OUT_OF_RANGE" });
  expect(client.command("arcade_start", { game: "PAY_DIRT" })).toMatchObject({ status: "APPLIED", prize: true, arcade: { triesLeft: ARCADE.triesPerDay - 1 } });
  // Walking off ends nothing on the shard, but the run can only be ended from beside the machine.
  standAt(h, client, at("SUNDOWN_HOST"));
  const idle: PayDirtKeys = { ticks: 60, changes: [] };
  expect(client.command("arcade_finish", { game: "PAY_DIRT", seed: digSeed("PAY_DIRT", arcadeDay(h.wallNow())), keys: idle })).toMatchObject({ status: "REJECTED", reason: "OUT_OF_RANGE" });
});

test("a strongbox brought home at Pay Dirt counts for Pearl, on a prize run or a run for the score alone", async () => {
  const { client, c, zone } = await captain();
  c.completed.add("DEAD_BOARD");
  accept(c, "BRING_THEM_HOME");
  const wanted = CONTENT.quests.BRING_THEM_HOME!.objectives[0]!.count;
  // The game's own goal is its event: a run that brought two home counts two.
  zone.characters.transaction([c], ([staged], writer) => writer.event(staged!, { kind: "SCORE", target: "PAY_DIRT" }, 2));
  expect(c.quests.get("BRING_THEM_HOME")).toEqual({ BOXES: 2 });
  // Another game's goal is not Pearl's.
  zone.characters.transaction([c], ([staged], writer) => writer.event(staged!, { kind: "SCORE", target: "ROCK_CRACKER" }, 5));
  expect(c.quests.get("BRING_THEM_HOME")).toEqual({ BOXES: 2 });
  zone.characters.transaction([c], ([staged], writer) => writer.event(staged!, { kind: "SCORE", target: "PAY_DIRT" }, 4));
  expect(c.quests.get("BRING_THEM_HOME")).toEqual({ BOXES: wanted });
  // A played run with no box home counts nothing: the shard reads the run it played back, never a claim.
  standAt(h, client, FRONT);
  expect(client.command("arcade_start", { game: "PAY_DIRT" }).status).toBe("APPLIED");
  const seed = digSeed("PAY_DIRT", arcadeDay(h.wallNow())), game = newPayDirt(seed, digSalt(c.id)), record = recordKeys();
  for (let tick = 0; tick < PD.hz * 3; tick++) stepPayDirt(game, record.tick(KEY.down));
  expect(boxesHome(game)).toBe(0);
  h.jump(4000);
  expect(client.command("arcade_finish", { game: "PAY_DIRT", seed, keys: record.keys() }).status).toBe("APPLIED");
  expect(c.quests.get("BRING_THEM_HOME")).toEqual({ BOXES: wanted });
  // Pearl gives up the cabinet for it.
  expect(c.unlocks.DECOR.has("DECOR_PAY_DIRT_CABINET")).toBe(false);
  expect(talk(client, "SUNDOWN_ARCADE_KEEPER").status).toBe("APPLIED");
  expect(client.command("quest_complete", { questId: "BRING_THEM_HOME", choice: null }).status).toBe("APPLIED");
  expect(c.unlocks.DECOR.has("DECOR_PAY_DIRT_CABINET")).toBe(true);
});

test("unpaid drinks are collected by asking each of the three, Walter in the high room included, never by walking up", async () => {
  const { client, c } = await captain();
  accept(c, "ON_THE_SLATE");
  for (const [npc, objective] of [["SUNDOWN_RIGGER", "TAM"], ["SUNDOWN_PIANIST", "GIDEON"], ["SUNDOWN_COMMODORE", "COMMODORE"]] as const) {
    expect(talk(client, npc).status, npc).toBe("APPLIED");
    expect(c.quests.get("ON_THE_SLATE")?.[objective] ?? 0, npc).toBe(0);
    // Only in the conversation with that person: asked of someone else, it is refused.
    if (npc !== "SUNDOWN_RIGGER") expect(client.command("quest_talk", { questId: "ON_THE_SLATE", objectiveId: "TAM" }).status).toBe("REJECTED");
    expect(client.command("quest_talk", { questId: "ON_THE_SLATE", objectiveId: objective }).status, npc).toBe("APPLIED");
    expect(c.quests.get("ON_THE_SLATE")?.[objective], npc).toBe(1);
  }
  const credits = c.credits;
  expect(talk(client, "SUNDOWN_CASHIER").status).toBe("APPLIED");
  expect(client.command("quest_complete", { questId: "ON_THE_SLATE", choice: null }).status).toBe("APPLIED");
  expect(c.credits).toBe(credits + CONTENT.quests.ON_THE_SLATE!.rewards.credits);
});

test("Marisol's aces are in the long coat from the moment she asks, and once found they go straight back to her", async () => {
  const { client, c } = await captain();
  const coat = ZONE.containers[0]!, chest = `chest-${coat.id}`;
  const witnesses = ["SUNDOWN_HOST", "SUNDOWN_DOORMAN", "SUNDOWN_COMMODORE", "SUNDOWN_BARKEEP", "SUNDOWN_RIGGER", "SUNDOWN_WATCHER"];
  const asks = (npc: string) => npcTopics(npc, questView(c)).some(topic => topic.questId === "A_SHORT_DECK");
  standAt(h, client, [...coat.position], coat.yaw);
  expect(client.command("interact", { entityId: chest })).toMatchObject({ status: "REJECTED", reason: "CHEST_EMPTY" });
  expect(talk(client, "SUNDOWN_DEALER").status).toBe("APPLIED");
  expect(client.command("quest_accept", { questId: "A_SHORT_DECK" }).status).toBe("APPLIED");
  for (const npc of witnesses) expect(asks(npc), npc).toBe(true);
  // No witness asked: the captain who spots the coat on the deck finds the aces.
  standAt(h, client, [...coat.position], coat.yaw);
  expect(client.command("interact", { entityId: chest, takeAll: true }).status).toBe("APPLIED");
  h.jump(WORK_SECONDS * 1000 + 200);
  expect(c.quests.get("A_SHORT_DECK")?.ACES).toBe(1);
  expect(questView(c).quests.find(quest => quest.questId === "A_SHORT_DECK")?.ready).toBe(true);
  for (const npc of witnesses) expect(asks(npc), npc).toBe(false);
  const credits = c.credits;
  expect(talk(client, "SUNDOWN_DEALER").status).toBe("APPLIED");
  expect(client.command("quest_complete", { questId: "A_SHORT_DECK", choice: null }).status).toBe("APPLIED");
  expect(c.credits).toBe(credits + CONTENT.quests.A_SHORT_DECK!.rewards.credits);
  expect(c.completed.has("A_SHORT_DECK")).toBe(true);
});

test("validation holds a bought item to its shelf, a scored game to a game of skill, and a zone's cabinet to one it can draw", () => {
  type Quests = { id: string; objectives: { kind: string; target: string; source?: { kind: string; vendor: string }; place: { target: string } }[] }[];
  const broken = (change: (quests: Quests) => void) => {
    const quests = structuredClone(CONTENT_FILES["quests.ts"]) as Quests;
    change(quests);
    return validateContent({ ...CONTENT_FILES, "quests.ts": quests }).map(issue => issue.message);
  };
  const objective = (quests: Quests, id: string) => quests.find(quest => quest.id === id)!.objectives[0]!;
  expect(validateContent(CONTENT_FILES)).toEqual([]);
  // Sundown's bar sells no jars of plums, and the objective must point at the merchant who does.
  expect(broken(quests => { objective(quests, "A_TASTE_OF_HOME").source!.vendor = "SUNDOWN_BAR"; }).some(message => /does not stock TYCHO_PLUM_JAR/.test(message))).toBe(true);
  expect(broken(quests => { objective(quests, "A_TASTE_OF_HOME").place.target = "SUNDOWN_HOST"; }).some(message => /place is the merchant who sells it/.test(message))).toBe(true);
  // A quest asks for its own quest item, never shelf goods or salvage.
  expect(broken(quests => { objective(quests, "SOMETHING_OF_HER").target = "SCRAP_PLATE"; }).some(message => /SCRAP_PLATE is no quest item/.test(message))).toBe(true);
  // Rock Cracker is a wheel: it has no goal to meet, and no screen of its own for a zone's floor.
  expect(broken(quests => { objective(quests, "BRING_THEM_HOME").target = "ROCK_CRACKER"; }).some(message => /no arcade game of skill/.test(message))).toBe(true);
  const zone = structuredClone(CONTENT_FILES["zones/sundown.ts"]) as { cabinets: { game: string }[] };
  zone.cabinets[0]!.game = "ROCK_CRACKER";
  expect(validateContent({ ...CONTENT_FILES, "zones/sundown.ts": zone }).some(issue => /played on a wheel in space/.test(issue.message))).toBe(true);
});
