import { expect, test } from "bun:test";
import { worldTip } from "../../src/client/hud/interaction";
import type { ObjectiveMarker } from "../../src/client/hud/objectives";
import { motionAt, type Entity } from "../../src/shared/protocol/entities";

const valves: ObjectiveMarker = {
  id: "STOLEN_VALVES:VALVES", label: "Recover Pump Valves", position: [0, 0, 0], kind: "OBJECTIVE", targetIds: [], tracked: true,
};
const quests = [{ questId: "STOLEN_VALVES", ready: false, objectives: [{ id: "VALVES", current: 3, required: 4 }] }];
const scrapper = (patch: Partial<Entity>): Entity => ({
  id: "bot-1", kind: "ENEMY", name: "Stray Scrapper", motion: motionAt([0, 0, 0]), asOf: 0, level: 5, enemyId: "STRAY_SCRAPPER", hostile: true, ...patch,
});
const shown = (entity: Entity) => {
  const tip = worldTip(entity, [valves], quests);
  return { tone: tip.tone, lines: tip.lines.map(line => [line.text, line.right ?? null, line.tone]) };
};

test("a wreck's tooltip reads as the living enemy's, with Defeated and the drops it may still hold", () => {
  const alive = shown(scrapper({}));
  expect(alive).toEqual({ tone: "hostile", lines: [["Level 5", null, "muted"], ["Recover Pump Valves", "3/4", "quest"]] });
  const wreck = scrapper({ kind: "CORPSE", defeated: true, hostile: false, tag: { loot: true, xp: true, quest: false } });
  expect(shown(wreck)).toEqual({ tone: "hostile", lines: [["Level 5", null, "muted"], ["Defeated", null, "muted"], ["Recover Pump Valves", "3/4", "quest"]] });
  // Looted bare: nothing left for the quest.
  expect(shown({ ...wreck, tag: { loot: false, xp: true, quest: false } }).lines).toEqual([["Level 5", null, "muted"], ["Defeated", null, "muted"]]);
});

test("a captain's body keeps their name's plain colour and level", () => {
  const body: Entity = { id: "body-1", kind: "CORPSE", name: "Ada", motion: motionAt([0, 0, 0]), asOf: 0, level: 7, bodyOf: "ada", defeated: true };
  expect(shown(body)).toEqual({ tone: "common", lines: [["Level 7", null, "muted"], ["Defeated", null, "muted"]] });
});
