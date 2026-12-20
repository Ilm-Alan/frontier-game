// A character's quests as a state machine over Content's quest logic (shared/quests.ts): accept (with any cargo the
// quest carries), progress by events, the objectives derived from carried items (GET), turn-in with a choose-one
// reward, abandon, and an item destroyed (its giver's quest abandoned, a world find found again).
import { CONTENT, type Objective, type Quest, type ZoneContainer } from "../../shared/content";
import { abandonedByDestroying, available, objectiveCounts, objectiveOpen, questComplete, refound, takenByAbandoning, turnInOf, type QuestEvent } from "../../shared/quests";
import type { UnlockKind } from "../../shared/content";
import type { CharacterView } from "../../shared/protocol";
import { QUEST_LOG_LIMIT } from "../../shared/rules";
import { countItem, takeItem, takeStack } from "../../shared/loadout";
import type { Addition } from "../../shared/inventory";
import { addItems, type Character } from "./character";

export interface MetObjective { questId: string; objective: Objective }

function questOf(questId: string): Quest {
  const quest = CONTENT.quests[questId];
  if (!quest) throw new Error("QUEST_UNAVAILABLE");
  return quest;
}

/** Takes a quest, with empty progress: a breadcrumb has no work before its turn-in. */
export function accept(c: Character, questId: string) {
  const quest = questOf(questId);
  if (!available(questId, c.completed, new Set(c.quests.keys()))) throw new Error("QUEST_UNAVAILABLE");
  if (c.quests.size >= QUEST_LOG_LIMIT) throw new Error("QUEST_LOG_FULL");
  if (quest.cargo) addItems(c, quest.cargo);
  c.quests.set(questId, {});
  c.dirty.add("quests");
}

/** Consumes a found offer before adding cargo; callers stage this atomically. */
export function acceptStarter(c: Character, questId: string) {
  const quest = questOf(questId);
  if (!quest.starter || !available(questId, c.completed, new Set(c.quests.keys())) || countItem(c, quest.starter.item) < 1) throw new Error("QUEST_UNAVAILABLE");
  if (c.quests.size >= QUEST_LOG_LIMIT) throw new Error("QUEST_LOG_FULL");
  takeItem(c, quest.starter.item, 1);
  accept(c, questId);
}

/** The open objectives an event counts for, across the active quests. */
export function counting(c: Character, event: QuestEvent): MetObjective[] {
  const found: MetObjective[] = [];
  for (const [questId, progress] of c.quests) {
    const quest = CONTENT.quests[questId]!;
    for (const objective of quest.objectives) {
      const done = progress[objective.id] ?? 0;
      if (done < objective.count && objectiveOpen(quest, objective, progress) && objectiveCounts(objective, event, done))
        found.push({ questId, objective });
    }
  }
  return found;
}

/** An event counts `amount` for every open objective it matches. Returns the objectives it met. */
export function progress(c: Character, event: QuestEvent, amount = 1): MetObjective[] {
  const met: MetObjective[] = [];
  for (const entry of counting(c, event)) {
    const state = c.quests.get(entry.questId)!, now = (state[entry.objective.id] ?? 0) + amount;
    const done = now >= entry.objective.count;
    state[entry.objective.id] = Math.min(entry.objective.count, now);
    c.dirty.add("quests");
    if (done) met.push(entry);
  }
  return [...met, ...(met.length ? derive(c) : [])];
}

/**
 * The ordered GO courses whose next gate is due: the system shard tests each piloted ship's segment against these.
 */
export function ringsDue(c: Character): { raceId: string; gate: number }[] {
  const due: { raceId: string; gate: number }[] = [];
  for (const [questId, state] of c.quests) {
    const quest = CONTENT.quests[questId]!;
    for (const objective of quest.objectives) {
      const done = state[objective.id] ?? 0;
      if (objective.kind === "GO" && objective.place.kind === "SPACE" && objective.sequence
        && done < objective.count && objectiveOpen(quest, objective, state)) due.push({ raceId: objective.place.target, gate: done });
    }
  }
  return due;
}

/** GET objectives recognize items already carried. */
export function derive(c: Character): MetObjective[] {
  const met: MetObjective[] = [];
  for (let changed = true; changed;) {
    changed = false;
    for (const [questId, state] of c.quests) {
      const quest = CONTENT.quests[questId]!;
      for (const objective of quest.objectives) {
        if (objective.kind !== "GET" || !objectiveOpen(quest, objective, state)) continue;
        const before = state[objective.id] ?? 0;
        const value = Math.max(before, Math.min(objective.count, countItem(c, objective.target)));
        if (value === before) continue;
        state[objective.id] = value;
        c.dirty.add("quests");
        changed = true;
        if (value >= objective.count) met.push({ questId, objective });
      }
    }
  }
  return met;
}

/**
 * Says TALK step `objectiveId` of quest `questId` to its person: it counts once, while the step is open; said again it
 * changes nothing. The caller holds the conversation with that person.
 */
export function talked(c: Character, questId: string, objectiveId: string): MetObjective[] {
  const quest = CONTENT.quests[questId], state = c.quests.get(questId);
  const objective = quest?.objectives.find(({ id }) => id === objectiveId);
  if (!quest || !state || objective?.kind !== "TALK" || !objectiveOpen(quest, objective, state)) throw new Error("QUEST_UNAVAILABLE");
  if ((state[objectiveId] ?? 0) >= objective.count) return [];
  state[objectiveId] = objective.count;
  c.dirty.add("quests");
  return [{ questId, objective }, ...derive(c)];
}

export function questView(c: Character): Pick<CharacterView, "quests" | "completedQuestIds"> {
  return {
    quests: [...c.quests].map(([questId, state]) => {
      const objectives = CONTENT.quests[questId]!.objectives.map(({ id, count }) => ({ id, current: state[id] ?? 0, required: count }));
      return { questId, objectives, ready: objectives.every(({ current, required }) => current >= required) };
    }),
    completedQuestIds: [...c.completed],
  };
}

export const ready = (c: Character, questId: string) => c.quests.has(questId) && questComplete(questId, c.quests.get(questId)!);

/**
 * Turns a ready quest in: takes its quest-only GET items and cargo, gives its fixed rewards and the chosen option (by
 * index), and marks it done; a follow-up is only offered, never taken up here.
 * Physical rewards go into the bags; permanent options, XP and credits are the caller's.
 */
export function complete(c: Character, questId: string, choice: number | null): {
  credits: number;
  unlocks: readonly { kind: UnlockKind; id: string }[];
  refunded: readonly { kind: UnlockKind; id: string; credits: number }[];
} {
  const quest = questOf(questId);
  if (!c.quests.has(questId)) throw new Error("QUEST_UNAVAILABLE");
  if (!ready(c, questId)) throw new Error("OBJECTIVE_INCOMPLETE");
  const { collected, items, credits, unlocks, refunded } = turnInOf(questId, choice, c.unlocks);
  if (collected.some(({ target, count }) => countItem(c, target) < count)) throw new Error("OBJECTIVE_INCOMPLETE");
  // Plan hand-ins and rewards together: the handed-in stacks free their slots before reward capacity is checked.
  const staged: Character = {
    ...c, containers: c.containers.map(container => container.map(stack => stack && { ...stack })), dirty: new Set(),
  };
  for (const { target, count } of collected) takeItem(staged, target, count);
  for (const { item, quantity } of quest.cargo ?? []) takeItem(staged, item, Math.min(quantity, countItem(staged, item)));
  addItems(staged, items);
  c.containers = staged.containers;
  c.dirty.add("slots");
  c.quests.delete(questId);
  c.completed.add(questId);
  c.dirty.add("quests").add("completedQuestIds");
  return { credits, unlocks, refunded };
}

/** Drops an active quest, the cargo it carried and the quest items only it asked for (shared `takenByAbandoning`). */
export function abandon(c: Character, questId: string) {
  questOf(questId);
  if (!c.quests.delete(questId)) throw new Error("QUEST_UNAVAILABLE");
  for (const { item, quantity } of takenByAbandoning(questId, c.quests.keys()))
    takeItem(c, item, Math.min(quantity ?? Infinity, countItem(c, item)));
  c.dirty.add("quests");
}
/**
 * Destroys bag stack `instanceId`, any item. Cargo a giver handed over abandons its quest,
 * which takes the rest of its items. A quest item from the world is found again: its GET objectives fall back to what
 * is still carried. Containers offer any missing items directly from inventory.
 */
export function destroy(c: Character, instanceId: string) {
  const { itemId } = takeStack(c, instanceId);
  if (CONTENT.items[itemId]?.kind !== "QUEST") return;
  for (const questId of abandonedByDestroying(itemId, c.quests.keys())) abandon(c, questId);
  const carried = countItem(c, itemId);
  for (const [questId, state] of c.quests)
    for (const { id, count } of refound(questId, itemId, objective => state[objective] ?? 0, carried)) {
      state[id] = count;
      c.dirty.add("quests");
    }
}

/** How many more of `itemId` a quest underway still wants: the most an open GET objective asks beyond those carried. */
export function wanted(c: Character, itemId: string): number {
  let need = 0;
  for (const [questId, state] of c.quests) {
    const quest = CONTENT.quests[questId]!;
    for (const objective of quest.objectives)
      if (objective.kind === "GET" && objective.target === itemId && objectiveOpen(quest, objective, state))
        need = Math.max(need, objective.count - countItem(c, itemId));
  }
  return need;
}
/**
 * Grant each relevant item once, bounded by its authored quantity and the largest eligible requirement; one place of a
 * scattered find (`others`) gives one of each.
 */
export function containerFinds(c: Character, container: ZoneContainer): Addition[] {
  const items: Addition[] = [];
  for (const { item, quantity: authored } of container.items) {
    const carried = countItem(c, item);
    if (carried >= authored) continue;
    let required = 0;
    for (const [questId, state] of c.quests) {
      const quest = CONTENT.quests[questId]!;
      for (const o of quest.objectives) {
        if (o.kind !== "GET" || o.target !== item || o.source?.kind !== "CONTAINER" || o.source.container !== container.id ||
          o.place.kind !== "GROUND" || !CONTENT.zones[o.place.zone]?.containers.includes(container) ||
          !objectiveOpen(quest, o, state)) continue;
        required = Math.max(required, o.count);
      }
    }
    const owed = Math.min(authored, required) - carried, quantity = container.others ? Math.min(1, owed) : owed;
    if (quantity > 0) items.push({ item, quantity });
  }
  return items;
}
