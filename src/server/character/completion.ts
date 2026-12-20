import type { SqlDatabase } from "../persistence/types";
import { UNLOCK_KINDS } from "../../shared/content";
import { levelAt } from "../../shared/rules";
import { buildCompletionSummary } from "../../shared/completion";
import type { CompletionSummary } from "../../shared/protocol/completion";
import { raceRecords } from "./race-records";

/** The saved facts of one character, built into the Progress book the client's own guess is built from (shared/completion.ts). */
export function completionSummary(db: SqlDatabase, characterId: string): CompletionSummary {
  const quests = db.query<{ quest_id: string; done: number }, [string]>(
    "SELECT quest_id, done FROM character_quests WHERE character_id = ?").all(characterId);
  const xp = db.query<{ xp: number }, [string]>("SELECT xp FROM characters WHERE id = ?").get(characterId)!.xp;
  const flags = db.query<{ scope: string; kind: string; key: string }, [string]>(
    "SELECT scope, kind, key FROM character_flags WHERE character_id = ?").all(characterId);
  const held = (kind: string) => new Set(flags.filter(row => row.scope === "" && row.kind === kind).map(row => row.key));
  return buildCompletionSummary({
    level: levelAt(xp),
    completedQuests: new Set(quests.filter(row => row.done).map(row => row.quest_id)),
    activeQuests: new Set(quests.filter(row => !row.done).map(row => row.quest_id)),
    discoveries: new Set(flags.filter(row => row.kind === "DISCOVERY").map(row => `${row.scope}:${row.key}`)),
    unlocks: Object.fromEntries(UNLOCK_KINDS.map(kind => [kind, held(kind)])) as Record<(typeof UNLOCK_KINDS)[number], Set<string>>,
    music: held("MUSIC"),
    records: new Map(raceRecords(db, characterId).map(row => [row.race_id, row.ms])),
    earnedAt: new Map(db.query<{ category: string; entry_id: string; earned_at: number | null }, [string]>(
      "SELECT category, entry_id, earned_at FROM character_acquisitions WHERE character_id = ?").all(characterId)
      .map(row => [`${row.category}:${row.entry_id}`, row.earned_at])),
  });
}
