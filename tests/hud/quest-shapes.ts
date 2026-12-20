import { CONTENT, type Quest } from "../../src/shared/content";

/** Quests picked by the shape the marks tests exercise, not by name, so a new quest never edits the tests. */
const main = CONTENT.questList.filter(quest => !quest.optional);
const find = (what: string, pick: (quest: Quest) => boolean): Quest => {
  const found = main.find(pick);
  if (!found) throw new Error(`no main-route quest is ${what}`);
  return found;
};
export const QUEST_SHAPES = {
  /** One ground step, given and handed in by the same contact. */
  single: find("a single ground step given and handed in by one contact", ({ giver, turnIn, objectives }) =>
    giver === turnIn && objectives.length === 1 && objectives[0]!.place.kind === "GROUND" && objectives[0]!.count === 1),
  /** Ground steps whose last waits on the ones before it, given and handed in by one contact who offers nothing else then. */
  chain: find("a line of ground objectives ending in a gated step", ({ id, giver, turnIn, objectives }) => giver === turnIn && objectives.length > 1
    && objectives.every(({ place }) => place.kind === "GROUND") && !!objectives.at(-1)!.after
    && !CONTENT.questList.some(other => other.id !== id && other.giver === giver && other.prerequisites.every(need => completedBefore(id).includes(need))
      && !completedBefore(id).includes(other.id))),
  /** One counted space step. */
  counted: find("one counted space step", ({ objectives }) => objectives.length === 1 && objectives[0]!.place.kind === "SPACE" && objectives[0]!.count > 1),
  /** Nothing to do but report: given by one contact, handed in to another. */
  report: find("a bare report", ({ giver, turnIn, objectives }) => giver !== undefined && giver !== turnIn && objectives.length === 0),
} as const;

/** Every quest a captain has finished to reach `questId`. */
export function completedBefore(questId: string): string[] {
  const done = new Set<string>();
  const visit = (id: string) => { for (const need of CONTENT.quests[id]!.prerequisites) if (!done.has(need)) { done.add(need); visit(need); } };
  visit(questId);
  return [...done];
}
/** Progress with every objective of `quest` met except the last `short` ones. */
export const progressOf = (quest: Quest, short = 0): Record<string, number> =>
  Object.fromEntries(quest.objectives.slice(0, quest.objectives.length - short).map(({ id, count }) => [id, count]));
