// A character's race records (table `race_best`, CHARACTER_SCHEMA): their best on each course with its gate splits,
// and which of the course's once-only credit/XP medal milestones they have been paid. Character progress, like quests
// and flags: whichever shard holds the character reads and writes them, wherever the course lies.
import type { SqlDatabase } from "../persistence/types";

export interface RaceRecord { race_id: string; ms: number; splits: string; bronze_paid: number; silver_paid: number; gold_paid: number }
/** A once-only payment a record remembers. */
export type RacePayment = "bronze_paid" | "silver_paid" | "gold_paid";

const COLUMNS = "race_id, ms, splits, bronze_paid, silver_paid, gold_paid";

export function raceRecords(db: SqlDatabase, characterId: string): RaceRecord[] {
  return db.query<RaceRecord, [string]>(`SELECT ${COLUMNS} FROM race_best WHERE character_id = ?`).all(characterId);
}
export function raceRecord(db: SqlDatabase, characterId: string, raceId: string): RaceRecord | null {
  return db.query<RaceRecord, [string, string]>(`SELECT ${COLUMNS} FROM race_best WHERE character_id = ? AND race_id = ?`).get(characterId, raceId);
}
/** Records a new best (its payments kept); `splits` are ms at each gate, null before a dev op's later start gate. */
export function setRaceBest(db: SqlDatabase, characterId: string, raceId: string, ms: number, splits: readonly (number | null)[]) {
  db.transaction(() => {
    db.query(`INSERT OR IGNORE INTO character_acquisitions (character_id, category, entry_id, earned_at)
      SELECT ?1, 'races', ?2, CASE WHEN EXISTS (
        SELECT 1 FROM race_best WHERE character_id = ?1 AND race_id = ?2
      ) THEN NULL ELSE ?3 END`).run(characterId, raceId, Date.now());
    db.query(`INSERT INTO race_best (character_id, race_id, ms, splits) VALUES (?, ?, ?, ?)
      ON CONFLICT(character_id, race_id) DO UPDATE SET ms = excluded.ms, splits = excluded.splits`).run(characterId, raceId, ms, JSON.stringify(splits));
  })();
}
/** Forgets a course's record and every payment it remembered. */
export function clearRaceRecord(db: SqlDatabase, characterId: string, raceId: string) {
  db.query("DELETE FROM race_best WHERE character_id = ? AND race_id = ?").run(characterId, raceId);
}
export function markRacePaid(db: SqlDatabase, characterId: string, raceId: string, payment: RacePayment) {
  db.query(`UPDATE race_best SET ${payment} = 1 WHERE character_id = ? AND race_id = ?`).run(characterId, raceId);
}
