import { captainName } from "../../shared/captain-name";
import { isRecord } from "../../shared/protocol/envelope";
import { isSuitColours } from "../../shared/suit";
import type { SqlDatabase } from "../persistence/types";
import { saveShape } from "../shard/store";
import { shipOf } from "../system/ships";
import { ZONE_SCHEMA } from "../zone/persist";

// No credentials, session tokens, social graph or other captains. Only these columns may cross
// the boundary, in this order. On import values are bound into a fresh local database, never run as SQL.
const tables = [
  ["characters", "id,name_key,name,xp,credits,colours,shard,frame,x,y,z,yaw", "id"],
  ["ships", "id,owner_id,hull,state,defense,left_from", "owner_id"],
  ["ship_assemblies", "ship_id,interior", "ship_id"],
  ["ship_wrecks", "ship_id,expires_wall,remains,pose,salvage,shares", "ship_id"],
  ["character_items", "character_id,instance_id,item_id,count,place,container,slot,price", "character_id"],
  ["character_quests", "character_id,quest_id,done,progress,log_order", "character_id"],
  ["character_flags", "character_id,scope,kind,key", "character_id"],
  ["character_state", "character_id,timers", "character_id"],
  ["race_best", "character_id,race_id,ms,splits,bronze_paid,silver_paid,gold_paid", "character_id"],
  ["arcade_days", "character_id,game_id,day,tries,best,running", "character_id"],
  ["character_acquisitions", "character_id,category,entry_id,earned_at", "character_id"],
  ["character_vitals", "character_id,shields,defeated,dropped", "character_id"],
  ["zone_bodies", "zone_id,body_id,owner_id,waiting,expires_wall,entity,items,shares", "owner_id"],
] as const;
export const localShape = saveShape(ZONE_SCHEMA);
const version = localShape.first + localShape.migrations.length;

export function exportCaptain(db: SqlDatabase, id: string) {
  const rows: Record<string, unknown[][]> = {};
  for (const [table, columns, key] of tables) {
    const filter = key === "ship_id" ? "ship_id IN (SELECT id FROM ships WHERE owner_id = ?)" : `${key} = ?`;
    rows[table] = db.query(`SELECT ${columns} FROM ${table} WHERE ${filter}`).values(id);
    // A party's salvage permissions include other players' ids. Only the owner comes along.
    if (table === "ship_wrecks" || table === "zone_bodies")
      for (const row of rows[table]) if (row.at(-1) !== null) row[row.length - 1] = JSON.stringify([id]);
  }
  if (rows.characters!.length !== 1) throw new Error("Missing captain");
  return { format: "Frontier", version, rows };
}

/** The local account has no password and no network identity. Called inside the creation transaction. */
export function importCaptain(db: SqlDatabase, save: unknown, accountId: string): string {
  if (!isRecord(save) || save.format !== "Frontier" || save.version !== version || !isRecord(save.rows))
    throw new Error("Incompatible save");
  for (const [table, fields] of tables) {
    const rows = save.rows[table];
    if (!Array.isArray(rows) || ((table === "characters" || table === "ships") && rows.length !== 1))
      throw new Error(`Invalid ${table}`);
    const count = fields.split(",").length;
    const columns = table === "characters" ? `${fields},account_id` : fields;
    const insert = db.query(`INSERT INTO ${table} (${columns}) VALUES (${columns.split(",").map(() => "?").join(",")})`);
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== count || row.some(v => v !== null && typeof v !== "string" && !Number.isFinite(v)))
        throw new Error(`Invalid ${table} record`);
      if (table === "characters") insert.run(...row, accountId);
      else insert.run(...row);
    }
  }
  const captain = db.query<{ id: string; name: string; colours: string }, []>("SELECT id,name,colours FROM characters").get()!;
  if (!captainName(captain.name) || !isSuitColours(JSON.parse(captain.colours)) || !shipOf(db, captain.id))
    throw new Error("Invalid captain");
  return captain.id;
}
