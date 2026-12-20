CREATE TABLE feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, account_id TEXT NOT NULL, character_id TEXT NOT NULL,
    character_name TEXT NOT NULL, text TEXT NOT NULL, diagnostics TEXT NOT NULL, screenshot BLOB);
CREATE INDEX feedback_by_account ON feedback(account_id, created_at);
