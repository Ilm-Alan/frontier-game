// What a zone shard keeps across a captain's absence and a restart: a captain's Shields and whether they are down
// (`character_vitals`), and the bodies lying in the zone (`zone_bodies`: salvage, loot rights and expiry).
import type { SqlDatabase } from "../persistence/types";
import type { Entity } from "../../shared/protocol/entities";
import type { Stack } from "../../shared/protocol/zone";

export const ZONE_SCHEMA: readonly string[] = [
  // Shields as they stood when the captain was last held, and a captain still down (`dropped`: the salvage their fall cost, as counts, JSON).
  `CREATE TABLE IF NOT EXISTS character_vitals (
    character_id TEXT PRIMARY KEY REFERENCES characters(id),
    shields REAL NOT NULL CHECK(shields >= 0), defeated INTEGER NOT NULL CHECK(defeated IN (0, 1)), dropped TEXT)`,
  // A fallen captain's body: `expires_wall` epoch ms; `waiting` whether its captain is still down for it; `entity`, `items` (stacks
  // and gaps) and `shares` (who may take from it) JSON.
  `CREATE TABLE IF NOT EXISTS zone_bodies (
    zone_id TEXT NOT NULL, body_id TEXT NOT NULL, owner_id TEXT NOT NULL REFERENCES characters(id),
    waiting INTEGER NOT NULL CHECK(waiting IN (0, 1)), expires_wall REAL NOT NULL,
    entity TEXT NOT NULL, items TEXT NOT NULL, shares TEXT NOT NULL,
    PRIMARY KEY(zone_id, body_id))`,
];

export interface Vitals { shields: number; defeated: boolean; dropped: Record<string, number> | null }

export function saveVitals(db: SqlDatabase, id: string, vitals: Vitals) {
  db.query("INSERT OR REPLACE INTO character_vitals (character_id, shields, defeated, dropped) VALUES (?, ?, ?, ?)")
    .run(id, Math.max(0, vitals.shields), vitals.defeated ? 1 : 0, vitals.dropped && JSON.stringify(vitals.dropped));
}
export function loadVitals(db: SqlDatabase, id: string): Vitals | null {
  const row = db.query<{ shields: number; defeated: number; dropped: string | null }, [string]>(
    "SELECT shields, defeated, dropped FROM character_vitals WHERE character_id = ?").get(id);
  return row && { shields: row.shields, defeated: row.defeated === 1, dropped: row.dropped && JSON.parse(row.dropped) };
}

/** A body as saved: its entity without the clock-bound fields, and when it expires in epoch ms. */
export interface SavedBody {
  id: string; owner: string; waiting: boolean; expiresWall: number;
  entity: Omit<Entity, "asOf" | "corpseExpiresAt">; items: (Stack | null)[]; shares: string[];
}

export function saveBody(db: SqlDatabase, zoneId: string, body: SavedBody) {
  db.query(`INSERT OR REPLACE INTO zone_bodies (zone_id, body_id, owner_id, waiting, expires_wall, entity, items, shares)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(zoneId, body.id, body.owner, body.waiting ? 1 : 0, body.expiresWall,
    JSON.stringify(body.entity), JSON.stringify(body.items), JSON.stringify(body.shares));
}
export function deleteBody(db: SqlDatabase, zoneId: string, id: string) {
  db.query("DELETE FROM zone_bodies WHERE zone_id = ? AND body_id = ?").run(zoneId, id);
}
export function loadBodies(db: SqlDatabase, zoneId: string): SavedBody[] {
  return db.query<{ body_id: string; owner_id: string; waiting: number; expires_wall: number; entity: string; items: string; shares: string }, [string]>(
    "SELECT body_id, owner_id, waiting, expires_wall, entity, items, shares FROM zone_bodies WHERE zone_id = ?").all(zoneId)
    .map(row => ({ id: row.body_id, owner: row.owner_id, waiting: row.waiting === 1, expiresWall: row.expires_wall,
      entity: JSON.parse(row.entity), items: JSON.parse(row.items), shares: JSON.parse(row.shares) }));
}
