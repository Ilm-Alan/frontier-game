// Client-local watch choices. New work is watched unless this captain explicitly hides it.
import type { CharacterView, QuestProgress } from "../../shared/protocol";

type Captain = Pick<CharacterView, "id" | "quests">;
const hiddenByCaptain = new Map<string, Set<string>>();
const key = (characterId: string) => `frontier.quest-watch.${characterId}`;

function storeHidden(storageKey: string, hidden: ReadonlySet<string>): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify([...hidden]));
  } catch { /* Watch still works this session when the browser refuses the write. */ }
}

function hiddenQuests(characterId: string): Set<string> {
  const storageKey = key(characterId);
  let hidden = hiddenByCaptain.get(storageKey);
  if (!hidden) {
    hidden = new Set();
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      if (Array.isArray(stored)) for (const id of stored) if (typeof id === "string") hidden.add(id);
    } catch { /* Missing or unavailable storage leaves all work watched. */ }
    hiddenByCaptain.set(storageKey, hidden);
  }
  return hidden;
}

export function isQuestWatched(characterId: string, questId: string): boolean {
  return !hiddenQuests(characterId).has(questId);
}

/** Bumps on every watch change, so anything derived from the watch set knows when to recompute. */
export let watchVersion = 0;

export function setQuestWatched(characterId: string, questId: string, watched: boolean): void {
  const hidden = hiddenQuests(characterId);
  if (watched) hidden.delete(questId); else hidden.add(questId);
  watchVersion++;
  storeHidden(key(characterId), hidden);
}

/** Every watched quest in acceptance order; display limits and sorting never assign guidance priority. */
export function watchedQuests(character: Captain): QuestProgress[] {
  return character.quests.filter(progress => isQuestWatched(character.id, progress.questId));
}
