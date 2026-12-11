-- English in Action: D1 database schema
-- Apply with:  npx wrangler d1 execute english-in-action --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS students (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  roll        TEXT NOT NULL,
  name_key    TEXT NOT NULL,
  roll_key    TEXT NOT NULL,
  pin_salt    TEXT NOT NULL,
  pin_hash    TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  UNIQUE (name_key, roll_key)
);

CREATE TABLE IF NOT EXISTS sessions (
  token       TEXT PRIMARY KEY,
  student_id  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_student ON sessions(student_id);

-- One row for each finished quiz.
CREATE TABLE IF NOT EXISTS results (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id     TEXT,
  student_id    INTEGER NOT NULL,
  play_date     TEXT NOT NULL,       -- YYYY-MM-DD in India time (IST)
  created_at    TEXT NOT NULL,       -- ISO time (UTC)
  mode          TEXT NOT NULL,       -- chapter, practice, revision, mistakes, diagnostic, daily
  chapter       TEXT,                -- ch01 … ch15, or 'mixed'
  difficulty    TEXT,                -- easy, medium, hard, mixed
  total         INTEGER NOT NULL,
  correct       INTEGER NOT NULL,
  score         INTEGER NOT NULL,
  max_score     INTEGER NOT NULL,
  accuracy      REAL NOT NULL,
  duration_sec  INTEGER NOT NULL,
  topics        TEXT,                -- JSON: {"topic-id": [correct, total], …}
  UNIQUE (student_id, client_id)
);
CREATE INDEX IF NOT EXISTS idx_results_date ON results(play_date);
CREATE INDEX IF NOT EXISTS idx_results_student ON results(student_id, play_date);

-- Failed PIN attempts, for lock-out.
CREATE TABLE IF NOT EXISTS lockouts (
  key           TEXT PRIMARY KEY,
  failed        INTEGER NOT NULL DEFAULT 0,
  locked_until  INTEGER NOT NULL DEFAULT 0
);
