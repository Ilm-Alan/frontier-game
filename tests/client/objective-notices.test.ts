import { expect, test } from "bun:test";
import { CONTENT } from "../../src/shared/content";
import type { QuestProgress } from "../../src/shared/protocol";
import { objectiveUpdates } from "../../src/client/hud/quests";

test("objective updates report live increases, not restored, unchanged, reversed or over-complete progress", () => {
  const quest = CONTENT.questList.find(quest => quest.objectives.some(objective => objective.count >= 3))!;
  const objective = quest.objectives.find(objective => objective.count >= 3)!;
  const progress = (current: number): QuestProgress => ({ questId: quest.id, ready: current >= objective.count,
    objectives: [{ id: objective.id, current, required: objective.count }] });
  for (const [before, after] of [[0, 0], [2, 1], [objective.count, objective.count + 1]])
    expect(objectiveUpdates([progress(before!)], [progress(after!)])).toEqual([]);
  expect(objectiveUpdates([], [progress(2)])).toEqual([]);
  expect(objectiveUpdates([progress(2)], [])).toEqual([]);
  const updates = objectiveUpdates([progress(0)], [progress(2)]);
  expect(updates.map(({ id, current, required }) => ({ id, current, required })))
    .toEqual([{ id: `${quest.id}:${objective.id}`, current: 2, required: objective.count }]);
  expect(objectiveUpdates([progress(2)], [progress(objective.count + 1)])[0]!.current).toBe(objective.count);
});

test("an adventure's discovery reports once as it is found, whether or not someone told of it first", () => {
  const quest = CONTENT.questList.find(quest => quest.tag === "ADVENTURE" && quest.objectives.some(objective => objective.hidden && objective.revealedBy))!;
  const found = quest.objectives.find(objective => objective.hidden && objective.revealedBy)!;
  const tellers = typeof found.revealedBy === "string" ? [found.revealedBy] : found.revealedBy!;
  const progress = (met: readonly string[]): QuestProgress => ({ questId: quest.id, ready: false,
    objectives: quest.objectives.map(objective => ({ id: objective.id, current: met.includes(objective.id) ? objective.count : 0, required: objective.count })) });
  for (const told of [[], tellers]) {
    const updates = objectiveUpdates([progress(told)], [progress([...told, found.id])]);
    expect(updates.map(({ id }) => id)).toEqual([`${quest.id}:${found.id}`]);
    expect(objectiveUpdates([progress([...told, found.id])], [progress([...told, found.id])])).toEqual([]);
  }
});
