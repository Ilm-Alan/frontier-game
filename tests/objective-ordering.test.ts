import { describe, expect, test } from "bun:test";
import { CONTENT, CONTENT_FILES, type Objective, type Quest } from "../src/shared/content";
import { validateContent } from "../src/shared/content/validate";
import type { QuestProgress } from "../src/shared/protocol";
import { objectiveOpen } from "../src/shared/quests";
import { objectiveProgressOpen, questDestination } from "../src/shared/quest-guidance";
import { objectiveMarkers } from "../src/client/hud/objectives";
import { questLines } from "../src/client/hud/quests";
import type { Character } from "../src/server/character/character";
import { counting } from "../src/server/character/quests";

const ZONE = "FARADAY_STATION";
const PUMPS = ["NORTH_WEST", "NORTH_EAST", "SOUTH_WEST", "SOUTH_EAST"];
const use = (id: string, target: string, count = 1): Objective => ({
  id, kind: "USE", target, place: { kind: "GROUND", zone: ZONE, target }, count, label: id, feedback: id,
});
const pumps = PUMPS.map((direction, index) => use(`PUMP_${index}`, `REACTOR_PUMP_${direction}`, index === 0 ? 2 : 1));
const boss: Objective = {
  id: "BOSS", kind: "DEFEAT", target: "OLD_HOIST", place: { kind: "GROUND", zone: ZONE, target: "OLD_HOIST" },
  count: 1, label: "BOSS", after: pumps.map(pump => pump.id),
};
const core: Objective = { ...use("CORE", "REACTOR_CORE"), after: "BOSS" };
const fixture: Quest = {
  id: "OBJECTIVE_ORDER_FIXTURE", name: "Objective order fixture", level: 5, giver: "HEDDA_LARK", turnIn: "HEDDA_LARK",
  prerequisites: [], objectives: [...pumps, boss, core], rewards: { xp: 0, credits: 0, items: [{ item: "SHIELD_JOLT", quantity: 1 }] },
  text: { offer: "Fixture", complete: "Fixture" },
};
const reported = (quest: Quest, counts: Record<string, number>): QuestProgress => ({
  questId: quest.id, ready: false,
  objectives: quest.objectives.map(objective => ({ id: objective.id, current: counts[objective.id] ?? 0, required: objective.count })),
});
function withQuest(quest: Quest, run: () => void) {
  const quests = CONTENT.quests as Record<string, Quest>;
  const previous = quests[quest.id];
  quests[quest.id] = quest;
  try { run(); }
  finally {
    if (previous) quests[quest.id] = previous;
    else delete quests[quest.id];
  }
}
function filesWithAfter(after: unknown) {
  return {
    ...CONTENT_FILES,
    "quests.ts": [...CONTENT_FILES["quests.ts"] as readonly Quest[], {
      ...fixture, objectives: fixture.objectives.map(objective => objective.id === boss.id ? { ...objective, after } : objective),
    }],
  };
}

describe("objective ALL-prerequisite ordering", () => {
  test("every partial pump combination keeps boss credit, markers, tracker and guidance closed", () => withQuest(fixture, () => {
    for (let mask = 0; mask < 16; mask++) {
      const counts = Object.fromEntries(pumps.map((pump, index) => [pump.id, mask & (1 << index) ? pump.count : 0]));
      const progress = reported(fixture, counts);
      const character = { quests: new Map([[fixture.id, counts]]) } as Character;
      const open = mask === 15;
      expect(objectiveOpen(fixture, boss, counts)).toBe(open);
      expect(objectiveProgressOpen(progress, boss)).toBe(open);
      expect(counting(character, { kind: "DEFEAT", target: boss.target }).some(entry => entry.objective.id === boss.id)).toBe(open);
      const markers = objectiveMarkers({ id: "quest-fixture", quests: [progress], completedQuestIds: [] }, ZONE);
      expect(markers.some(marker => marker.id === `${fixture.id}:${boss.id}`)).toBe(open);
      expect(questLines(progress).some(line => line.text === boss.label)).toBe(open);
      expect(questDestination(progress)?.objective?.id).toBe(open ? boss.id : pumps.find(pump => !counts[pump.id])!.id);
      // The pumps themselves can be worked in any order, regardless of which others are already complete.
      for (const pump of pumps) expect(objectiveOpen(fixture, pump, counts)).toBe(true);
      expect(objectiveOpen(fixture, core, counts)).toBe(false);
      expect(markers.some(marker => marker.id === `${fixture.id}:${core.id}`)).toBe(false);
    }
  }));

  test("prerequisite counts must be met, and a scalar gate still opens only after its one predecessor", () => withQuest(fixture, () => {
    const counts = Object.fromEntries(pumps.map(pump => [pump.id, pump.count]));
    counts[pumps[0]!.id] = pumps[0]!.count - 1;
    expect(objectiveOpen(fixture, boss, counts)).toBe(false);
    expect(objectiveProgressOpen(reported(fixture, counts), boss)).toBe(false);
    counts[pumps[0]!.id] = pumps[0]!.count;
    expect(objectiveOpen(fixture, boss, counts)).toBe(true);
    expect(objectiveOpen(fixture, core, counts)).toBe(false);
    counts.BOSS = 1;
    const progress = reported(fixture, counts);
    expect(objectiveOpen(fixture, core, counts)).toBe(true);
    expect(objectiveProgressOpen(progress, core)).toBe(true);
    expect(questDestination(progress)?.objective?.id).toBe(core.id);
    expect(questLines(progress)).toEqual([{ text: core.label, done: false }]);
    expect(objectiveMarkers({ id: "quest-fixture", quests: [progress], completedQuestIds: [] }, ZONE).some(marker => marker.id === `${fixture.id}:${core.id}`)).toBe(true);
  }));

  test("schema rejects malformed gates and unknown, self or later references", () => {
    const invalid: unknown[] = [
      [], [pumps[0]!.id, 42], [[pumps[0]!.id]], ["not_an_id"], null, 42, {}, "",
      "MISSING_STEP", "BOSS", "CORE", [pumps[0]!.id, "MISSING_STEP"], [pumps[0]!.id, "BOSS"], [pumps[0]!.id, "CORE"],
      [pumps[0]!.id, pumps[0]!.id],
    ];
    const schemaPath = `[${(CONTENT_FILES["quests.ts"] as readonly Quest[]).length}].objectives[${pumps.length}].after`;
    for (const after of invalid) {
      const issues = validateContent(filesWithAfter(after));
      expect(issues.some(issue => issue.file === "quests.ts"
        && (issue.path.startsWith(schemaPath) || issue.path === `${fixture.id}.${boss.id}`))).toBe(true);
    }
  });
});
