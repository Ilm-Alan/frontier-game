CREATE TABLE runs (
    id INTEGER PRIMARY KEY, started_at INTEGER NOT NULL, build TEXT, tuning TEXT, commit_id TEXT, dirty INTEGER, dev INTEGER NOT NULL);
CREATE TABLE sessions (
    id INTEGER PRIMARY KEY, run INTEGER NOT NULL REFERENCES runs(id), account_id TEXT NOT NULL, character_id TEXT NOT NULL,
    arrival TEXT NOT NULL, test INTEGER NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER);
CREATE INDEX sessions_by_character ON sessions(character_id, started_at);
CREATE TABLE events (
    id INTEGER PRIMARY KEY, at INTEGER NOT NULL, session INTEGER REFERENCES sessions(id), character_id TEXT NOT NULL,
    kind TEXT NOT NULL, level INTEGER, place TEXT NOT NULL, data TEXT NOT NULL);
CREATE INDEX events_by_kind ON events(kind, at);
CREATE INDEX events_by_character ON events(character_id, at);
