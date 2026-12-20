// A character's game state beyond the core record (shard/store.ts `characters`: XP, credits, location): every
// item they hold and where, their quests, their flags (discoveries, transporters, ship unlocks), their timers, their
// race records (race-records.ts) and their arcade day (system/arcade.ts). Every shard that holds characters includes
// these statements in its module's schema.
export const CHARACTER_SCHEMA: readonly string[] = [
  // `place`: PACK (container 0 the backpack, 1… the bag slots, `slot` within it), BAG (`slot` the bag slot), EQUIPMENT
  // (`slot` the equipment socket's index), WEAPON (`slot` 0, the weapon in hand), BUYBACK (`slot` its order, newest highest; `price`).
  // Quest stacks use PACK too; four BAG slots are persisted.
  `CREATE TABLE IF NOT EXISTS character_items (
    character_id TEXT NOT NULL REFERENCES characters(id), instance_id TEXT NOT NULL, item_id TEXT NOT NULL,
    count INTEGER NOT NULL CHECK(count > 0), place TEXT NOT NULL CHECK(place IN ('PACK', 'BAG', 'EQUIPMENT', 'WEAPON', 'BUYBACK')),
    container INTEGER NOT NULL DEFAULT 0,
    slot INTEGER NOT NULL CHECK(place <> 'EQUIPMENT' OR slot BETWEEN 0 AND 15)
      CHECK(place <> 'BAG' OR slot BETWEEN 0 AND 3), price INTEGER,
    PRIMARY KEY(character_id, instance_id))`,
  // `progress`: objective id → count, JSON. `log_order` preserves active quests' acceptance order.
  `CREATE TABLE IF NOT EXISTS character_quests (
    character_id TEXT NOT NULL REFERENCES characters(id), quest_id TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0,
    progress TEXT NOT NULL DEFAULT '{}', log_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(character_id, quest_id))`,
  // DISCOVERY and PAD are local; ship unlocks and music are global.
  `CREATE TABLE IF NOT EXISTS character_flags (
    character_id TEXT NOT NULL REFERENCES characters(id), scope TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL,
    PRIMARY KEY(character_id, scope, kind, key))`,
  // Cooldowns and Tonics store epoch-ms deadlines, food and drink elapsed and remaining online milliseconds.
  `CREATE TABLE IF NOT EXISTS character_state (
    character_id TEXT PRIMARY KEY REFERENCES characters(id),
    timers TEXT NOT NULL DEFAULT '{"cooldowns":{},"buffs":[]}')`,
  // Best time/splits on a course and each medal's once-only credit bonus.
  `CREATE TABLE IF NOT EXISTS race_best (
    character_id TEXT NOT NULL REFERENCES characters(id), race_id TEXT NOT NULL, ms INTEGER NOT NULL, splits TEXT NOT NULL,
    bronze_paid INTEGER NOT NULL DEFAULT 0, silver_paid INTEGER NOT NULL DEFAULT 0, gold_paid INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(character_id, race_id))`,
  // The UTC day (whole days since the epoch) of each game's last try and the tries spent at it that day; at a game of
  // skill, the captain's best score ever and when (epoch ms) the prize run under way began, 0 with none.
  `CREATE TABLE IF NOT EXISTS arcade_days (
    character_id TEXT NOT NULL REFERENCES characters(id), game_id TEXT NOT NULL, day INTEGER NOT NULL,
    tries INTEGER NOT NULL CHECK(tries >= 0), best INTEGER NOT NULL DEFAULT 0, running INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(character_id, game_id))`,
  // Acquisition dates supplement facts, never replace them.
  `CREATE TABLE IF NOT EXISTS character_acquisitions (
    character_id TEXT NOT NULL REFERENCES characters(id), category TEXT NOT NULL, entry_id TEXT NOT NULL,
    earned_at INTEGER, PRIMARY KEY(character_id, category, entry_id))`,
];
