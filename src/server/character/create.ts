import { captainNameKey } from "../../shared/captain-name";
import type { SqlDatabase } from "../persistence/types";
import { grantShip } from "../system/ships";
import { STARTING_DISCOVERIES } from "../../../content/discoveries";

/** Called in the account transaction, for both local and hosted captains. */
export function createCaptain(db: SqlDatabase, accountId: string, name: string, colours: unknown): string {
  const characterId = crypto.randomUUID();
  db.query(`INSERT INTO characters (id, account_id, name_key, name, colours)
    VALUES (?, ?, ?, ?, ?)`).run(characterId, accountId, captainNameKey(name), name, JSON.stringify(colours));
  grantShip(db, characterId);
  const known = db.query("INSERT INTO character_flags (character_id, scope, kind, key) VALUES (?, ?, 'DISCOVERY', ?)");
  for (const [scope, keys] of Object.entries(STARTING_DISCOVERIES)) for (const key of keys) known.run(characterId, scope, key);
  return characterId;
}
