CREATE TABLE accounts (
    id TEXT PRIMARY KEY, username_key TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL);
CREATE TABLE sessions (
    secret_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), expires_at INTEGER NOT NULL);
CREATE TABLE characters (
    id TEXT PRIMARY KEY, account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id),
    name_key TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
    xp INTEGER NOT NULL DEFAULT 0 CHECK(xp >= 0),
    credits INTEGER NOT NULL DEFAULT 0 CHECK(credits >= 0),
    colours TEXT NOT NULL,
    shard TEXT, frame TEXT, x REAL, y REAL, z REAL, yaw REAL NOT NULL DEFAULT 0);
CREATE TABLE friends (
    character_id TEXT NOT NULL REFERENCES characters(id), friend_id TEXT NOT NULL REFERENCES characters(id),
    PRIMARY KEY(character_id, friend_id));
CREATE INDEX friends_by_friend ON friends(friend_id);
CREATE TABLE account_mutes (
    account_id TEXT NOT NULL REFERENCES accounts(id), muted_id TEXT NOT NULL REFERENCES characters(id),
    PRIMARY KEY(account_id, muted_id));
CREATE TABLE ships (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL UNIQUE REFERENCES characters(id),
    hull TEXT NOT NULL, state TEXT NOT NULL, defense TEXT, left_from TEXT NOT NULL DEFAULT 'HELM');
CREATE TABLE ship_assemblies (
    ship_id TEXT PRIMARY KEY REFERENCES ships(id), interior TEXT NOT NULL);
CREATE TABLE ship_wrecks (
    ship_id TEXT PRIMARY KEY REFERENCES ships(id), expires_wall REAL NOT NULL, remains TEXT NOT NULL,
    pose TEXT NOT NULL, salvage TEXT NOT NULL, shares TEXT);
CREATE TABLE character_items (
    character_id TEXT NOT NULL REFERENCES characters(id), instance_id TEXT NOT NULL, item_id TEXT NOT NULL,
    count INTEGER NOT NULL CHECK(count > 0), place TEXT NOT NULL CHECK(place IN ('PACK', 'BAG', 'EQUIPMENT', 'WEAPON', 'BUYBACK')),
    container INTEGER NOT NULL DEFAULT 0,
    slot INTEGER NOT NULL CHECK(place <> 'EQUIPMENT' OR slot BETWEEN 0 AND 15)
      CHECK(place <> 'BAG' OR slot BETWEEN 0 AND 3), price INTEGER,
    PRIMARY KEY(character_id, instance_id));
CREATE TABLE character_quests (
    character_id TEXT NOT NULL REFERENCES characters(id), quest_id TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0,
    progress TEXT NOT NULL DEFAULT '{}', log_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(character_id, quest_id));
CREATE TABLE character_flags (
    character_id TEXT NOT NULL REFERENCES characters(id), scope TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL,
    PRIMARY KEY(character_id, scope, kind, key));
CREATE TABLE character_state (
    character_id TEXT PRIMARY KEY REFERENCES characters(id),
    timers TEXT NOT NULL DEFAULT '{"cooldowns":{},"buffs":[]}');
CREATE TABLE race_best (
    character_id TEXT NOT NULL REFERENCES characters(id), race_id TEXT NOT NULL, ms INTEGER NOT NULL, splits TEXT NOT NULL,
    bronze_paid INTEGER NOT NULL DEFAULT 0, silver_paid INTEGER NOT NULL DEFAULT 0, gold_paid INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(character_id, race_id));
CREATE TABLE arcade_days (
    character_id TEXT NOT NULL REFERENCES characters(id), game_id TEXT NOT NULL, day INTEGER NOT NULL,
    tries INTEGER NOT NULL CHECK(tries >= 0), best INTEGER NOT NULL DEFAULT 0, running INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(character_id, game_id));
CREATE TABLE character_acquisitions (
    character_id TEXT NOT NULL REFERENCES characters(id), category TEXT NOT NULL, entry_id TEXT NOT NULL,
    earned_at INTEGER, PRIMARY KEY(character_id, category, entry_id));
CREATE TABLE character_vitals (
    character_id TEXT PRIMARY KEY REFERENCES characters(id),
    shields REAL NOT NULL CHECK(shields >= 0), defeated INTEGER NOT NULL CHECK(defeated IN (0, 1)), dropped TEXT);
CREATE TABLE zone_bodies (
    zone_id TEXT NOT NULL, body_id TEXT NOT NULL, owner_id TEXT NOT NULL REFERENCES characters(id),
    waiting INTEGER NOT NULL CHECK(waiting IN (0, 1)), expires_wall REAL NOT NULL,
    entity TEXT NOT NULL, items TEXT NOT NULL, shares TEXT NOT NULL,
    PRIMARY KEY(zone_id, body_id));
