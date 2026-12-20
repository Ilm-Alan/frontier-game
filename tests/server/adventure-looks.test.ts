// An adventure's things, as the shard serves them: each shows what the captain knows as often as it is worked and
// offers nothing; the quest is taken from its giver alone, whose talk is still to come; none shows once it is done.
import { afterAll, afterEach, expect, test } from "bun:test";
import type { ZoneShard } from "../../src/server/zone/shard";
import { CONTENT } from "../../src/shared/content";
import { WORK_SECONDS } from "../../src/shared/rules";
import { captain as nameFor, startGame } from "../harness/game";
import type { Harness, ScriptedClient } from "../harness";
import { objectAt, standAt, talk } from "../harness/zone";

// An adventure with a thing that shows more once the quest is underway, and a thing to work that shows more after.
const quest = CONTENT.questList.find(candidate => candidate.tag === "ADVENTURE" && candidate.looks?.some(look => look.underway)
  && candidate.objectives.some(o => o.kind === "USE" && candidate.looks!.some(look => look.after === o.id)))!;
const underway = quest.looks!.find(look => look.underway)!, start = quest.looks!.find(look => look.before && look.target === underway.target)!;
const step = quest.objectives.find(o => o.kind === "USE" && quest.looks!.some(look => look.after === o.id))!;
const found = quest.looks!.find(look => look.after === step.id)!;

let h: Harness, visitors = 0;
const roster: ScriptedClient[] = [];
afterAll(() => h?.stop());
afterEach(() => { for (const client of roster.splice(0)) client.close(); });

async function captain() {
  h ??= await startGame({ start: "FARADAY_STATION" });
  const client = await h.newPlayer(nameFor("Ada", visitors++)), zone = h.shard<ZoneShard>({ kind: "ZONE", id: "FARADAY_STATION" });
  roster.push(client);
  client.dev("zone.god", { on: true });
  for (const id of quest.prerequisites) client.dev("zone.quest", { questId: id, state: "DONE" });
  return { client, c: zone.players.get(client.id)!.c };
}
/** Works thing `id` from where it can be reached: what it shows, or the refusal. */
function look(client: ScriptedClient, id: string) {
  standAt(h, client, objectAt(id));
  const started = client.command("interact", { entityId: `object-${id}` });
  if (started.status !== "APPLIED") return started.reason;
  h.jump(WORK_SECONDS * 1000 + 200);
  return client.take("look").id;
}

test("an adventure's thing shows what the captain knows, again and again, and offers nothing; underway and after its work it shows more; done, nothing", async () => {
  const { client, c } = await captain();
  expect(look(client, start.target)).toBe(start.id);
  expect(look(client, start.target)).toBe(start.id);
  expect(client.command("quest_accept", { questId: quest.id }).status).not.toBe("APPLIED");
  expect(talk(h, client, quest.giver!).status).toBe("APPLIED");
  expect(client.command("quest_accept", { questId: quest.id }).status).toBe("APPLIED");
  expect(look(client, underway.target)).toBe(underway.id);
  expect(look(client, underway.target)).toBe(underway.id);
  // Working the step shows its own line and counts it; the thing then shows what follows.
  expect(look(client, step.target)).toBe(step.id);
  expect(c.quests.get(quest.id)![step.id]).toBe(step.count);
  expect(look(client, found.target)).toBe(found.id);
  client.dev("zone.quest", { questId: quest.id, state: "DONE" });
  for (const thing of new Set(quest.looks!.map(({ target }) => target))) expect(look(client, thing)).toBe("QUEST_UNAVAILABLE");
});
