// Gameplay tables and queries shared by hosted and browser worlds.
import type { Vec3 } from "../../shared/protocol/envelope";
import { CHARACTER_SCHEMA } from "../character/schema";
import type { SqlDatabase } from "../persistence/types";
import type { DatabaseShape } from "../save/database";
import { levelAt } from "../../shared/rules";

/** Accounts, sessions and the character core every shard reads. Modules add theirs through `ShardModule.schema`. */
const CORE_SCHEMA: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY, username_key TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (
    secret_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), expires_at INTEGER NOT NULL)`,
  // The character core: who they are, how far along, and where they are. `shard` is the shard key holding them;
  // `frame` and the position are null when the shard should place them by their arrival (a transfer, a new character).
  `CREATE TABLE IF NOT EXISTS characters (
    id TEXT PRIMARY KEY, account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id),
    name_key TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
    xp INTEGER NOT NULL DEFAULT 0 CHECK(xp >= 0),
    credits INTEGER NOT NULL DEFAULT 0 CHECK(credits >= 0),
    colours TEXT NOT NULL,
    shard TEXT, frame TEXT, x REAL, y REAL, z REAL, yaw REAL NOT NULL DEFAULT 0)`,
  // Accepted friendships have two reciprocal rows, committed together.
  `CREATE TABLE IF NOT EXISTS friends (
    character_id TEXT NOT NULL REFERENCES characters(id), friend_id TEXT NOT NULL REFERENCES characters(id),
    PRIMARY KEY(character_id, friend_id))`,
  "CREATE INDEX IF NOT EXISTS friends_by_friend ON friends(friend_id)",
  `CREATE TABLE IF NOT EXISTS account_mutes (
    account_id TEXT NOT NULL REFERENCES accounts(id), muted_id TEXT NOT NULL REFERENCES characters(id),
    PRIMARY KEY(account_id, muted_id))`,

  `CREATE TABLE IF NOT EXISTS ships (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL UNIQUE REFERENCES characters(id),
    hull TEXT NOT NULL, state TEXT NOT NULL, defense TEXT, left_from TEXT NOT NULL DEFAULT 'HELM')`,
  `CREATE TABLE IF NOT EXISTS ship_assemblies (
    ship_id TEXT PRIMARY KEY REFERENCES ships(id), interior TEXT NOT NULL)`,
  // A destroyed ship whose captain is still down for it: where its dark hull lies (`pose`, JSON), when it is towed home
  // (`expires_wall`, epoch ms), the pickups floating round it (`salvage`, item ids, JSON) and each pickup's loot rights (`shares`, JSON).
  `CREATE TABLE IF NOT EXISTS ship_wrecks (
    ship_id TEXT PRIMARY KEY REFERENCES ships(id), expires_wall REAL NOT NULL, remains TEXT NOT NULL,
    pose TEXT NOT NULL, salvage TEXT NOT NULL, shares TEXT)`,
];

export function saveShape(schemas: readonly string[] = []): DatabaseShape {
  return { statements: [...CORE_SCHEMA, ...CHARACTER_SCHEMA, ...schemas], first: 7, migrations: [], home: import.meta.path };
}
/** A character's core record as a shard loads it on join. */
export interface CharacterRecord {
  id: string;
  accountId: string;
  name: string;
  level: number;
  xp: number;
  credits: number;
  /** The shard key holding the character, and where in it; frame and position null when it is to place them. */
  location: { shard: string | null; frameId: string | null; position: Vec3 | null; yaw: number };
}
interface CharacterRow {
  id: string; account_id: string; name: string; xp: number;
  credits: number; shard: string | null; frame: string | null; x: number | null; y: number | null; z: number | null; yaw: number;
}
export function loadCharacter(db: SqlDatabase, id: string): CharacterRecord | null {
  const row = db.query<CharacterRow, [string]>("SELECT * FROM characters WHERE id = ?").get(id);
  if (!row) return null;
  const position: Vec3 | null = row.x === null || row.y === null || row.z === null ? null : [row.x, row.y, row.z];
  return {
    id: row.id, accountId: row.account_id, name: row.name,
    level: levelAt(row.xp), xp: row.xp, credits: row.credits,
    location: { shard: row.shard, frameId: row.frame, position: row.frame === null ? null : position, yaw: row.yaw },
  };
}
/**
 * Runs `save` for each item in one commit, taking the write lock up front (a busy database fails the round once, not
 * once per item), each in its own savepoint: an item whose save throws is logged and rolled back alone.
 */
export function saveEach<T>(db: SqlDatabase, items: Iterable<T>, save: (item: T) => void, label: (item: T) => string) {
  const all = [...items];
  if (!all.length) return;
  db.transaction(() => {
    for (const item of all) {
      try {
        db.transaction(() => save(item))();
      } catch (error) {
        console.error(`Could not save ${label(item)}:`, error);
      }
    }
  }).immediate();
}
/**
 * Where a shard holding the character has it now. A location the row already holds is not written again (an idle
 * player's periodic save costs no write); the row itself is compared, so the gateway's `assignShard` clearing it, or
 * another shard's save, can never make a changed location look saved.
 */
export function saveLocation(db: SqlDatabase, id: string, shard: string, frameId: string, position: Vec3, yaw: number) {
  db.query(`UPDATE characters SET shard = ?1, frame = ?2, x = ?3, y = ?4, z = ?5, yaw = ?6 WHERE id = ?7
    AND (shard IS NOT ?1 OR frame IS NOT ?2 OR x IS NOT ?3 OR y IS NOT ?4 OR z IS NOT ?5 OR yaw IS NOT ?6)`)
    .run(shard, frameId, position[0], position[1], position[2], yaw, id);
}
/** The character goes to `shard`, to be placed there by its arrival (the gateway, on a transfer). */
export function assignShard(db: SqlDatabase, id: string, shard: string) {
  db.query("UPDATE characters SET shard = ?, frame = NULL, x = NULL, y = NULL, z = NULL WHERE id = ?").run(shard, id);
}
/** Mutual friendship authorizes presence and boarding; a unilateral row never grants access. */
export function friendOf(db: SqlDatabase, ownerId: string, id: string): boolean {
  return !!db.query<{ one: number }, [string, string]>(`SELECT 1 AS one FROM friends f
    JOIN friends reciprocal ON reciprocal.character_id = f.friend_id AND reciprocal.friend_id = f.character_id
    WHERE f.character_id = ? AND f.friend_id = ?`).get(ownerId, id);
}
