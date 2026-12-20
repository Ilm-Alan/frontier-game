// Every authored goal, earned or not; a missing place's, quest's, race's or track's name (and id) never crosses the wire.
import type { Commands } from "./envelope";
import { shape } from "./envelope";

export interface CompletionCount { done: number; total: number }
export interface CompletionEntry {
  /** Its content id; a hidden row's is only its place in the list. */
  id: string;
  /** Null while hidden: a place not yet discovered, a quest not yet accepted, a race not yet flown, a track not yet heard. */
  name: string | null;
  earned: boolean;
  /** First persisted acquisition, epoch milliseconds; null while its date is not known here yet. */
  earnedAt: number | null;
  bestMs?: number;
  /** Where it comes from (never how to get it); `level`, the level it fits, only while missing. */
  source?: string;
  level?: number;
}
export type CompletionCategory = "ships" | "interiors" | "pets" | "upgrades" | "races" | "quests" | "places" | "music";
/** Every goal in content order, earned or not. */
export interface CompletionList extends CompletionCount { entries: CompletionEntry[] }
export interface CompletionGroup extends CompletionList { id: string; name: string }
export interface CompletionSummary {
  quests: CompletionCount & { groups: CompletionGroup[] };
  places: CompletionCount & { groups: CompletionGroup[] };
  ships: CompletionCount & { groups: CompletionGroup[] };
  interiors: CompletionCount & { groups: CompletionGroup[] };
  pets: CompletionList;
  upgrades: CompletionList;
  races: CompletionList;
  music: CompletionList;
  /** Currently held authored goals with known dates, newest first. */
  recent: { category: CompletionCategory; entry: CompletionEntry }[];
}

export const COMPLETION_COMMANDS: Commands = {
  completion_open: (d) => shape(d, []),
};

declare module "./entities" {
  interface ClientCommands {
    completion_open: Record<string, never>;
  }
  interface ServerEvents {
    completion: CompletionSummary;
  }
}
