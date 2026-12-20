import { expect, test } from "bun:test";
import { CONTENT, CONTENT_FILES, type Quest } from "../src/shared/content";
import { validateContent } from "../src/shared/content/validate";
import { availableQuests, npcQuestEntries, questStartedBy, starterWanted } from "../src/shared/quests";
import { installQuestStarter, STARTER_ITEM, STARTER_SPACE_ENEMY } from "./quest-starter-fixture";

test("starter helpers expose found offers but never NPC offers", () => {
  const { quest, restore } = installQuestStarter();
  try {
    expect(questStartedBy(STARTER_ITEM)).toBe(quest);
    expect(starterWanted(quest.id, new Set(), new Set(), 0)).toBe(true);
    expect(starterWanted(quest.id, new Set(), new Set(), 1)).toBe(false);
    expect(starterWanted(quest.id, new Set([quest.id]), new Set(), 0)).toBe(false);
    expect(starterWanted(quest.id, new Set(), new Set([quest.id]), 0)).toBe(false);
    expect(availableQuests(new Set(), new Set())).not.toContain(quest.id);
    expect(npcQuestEntries(quest.turnIn, { quests: [], completedQuestIds: [] }).some(entry => entry.questId === quest.id)).toBe(false);
  } finally { restore(); }
});

test("validation requires exactly one quest source and a QUEST starter item", () => {
  const base = CONTENT.questList.find(({ giver }) => giver !== undefined)!;
  const questItem = Object.values(CONTENT.items).find(({ kind }) => kind === "QUEST")!.id, plainItem = Object.values(CONTENT.items).find(({ kind }) => kind !== "QUEST")!.id;
  const check = (changes: Partial<Quest>) => {
    const candidate = { ...base, id: "STARTER_VALIDATION", prerequisites: [], ...changes };
    if (candidate.giver === undefined) delete candidate.giver;
    return validateContent({ ...CONTENT_FILES, "quests.ts": [...CONTENT_FILES["quests.ts"] as readonly Quest[], candidate] });
  };
  expect(check({ giver: undefined }).some(issue => issue.message.includes("exactly one"))).toBe(true);
  expect(check({ starter: { item: questItem, enemies: [STARTER_SPACE_ENEMY] } }).some(issue => issue.message.includes("exactly one"))).toBe(true);
  expect(check({ giver: undefined, starter: { item: plainItem, enemies: [STARTER_SPACE_ENEMY] } }).some(issue => issue.message.includes("QUEST item"))).toBe(true);
});
