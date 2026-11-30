CREATE TABLE finance_monitors (
 id TEXT PRIMARY KEY NOT NULL,
 symbol TEXT NOT NULL,
 subtype INTEGER NOT NULL CHECK(subtype IN (1,2)),
 points TEXT NOT NULL CHECK(json_valid(points)),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
