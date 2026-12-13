CREATE TABLE IF NOT EXISTS students (id INTEGER PRIMARY KEY AUTOINCREMENT, roll_no INTEGER NOT NULL UNIQUE, name TEXT NOT NULL, login_type TEXT NOT NULL, login_key TEXT NOT NULL UNIQUE, contact TEXT NOT NULL, pin_salt TEXT NOT NULL, pin_hash TEXT NOT NULL, pin_reset_until INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, student_id INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_sessions_student ON sessions(student_id);
CREATE TABLE IF NOT EXISTS results (id INTEGER PRIMARY KEY AUTOINCREMENT, client_id TEXT, student_id INTEGER NOT NULL, play_date TEXT NOT NULL, created_at TEXT NOT NULL, mode TEXT NOT NULL, chapter TEXT, difficulty TEXT, total INTEGER NOT NULL, correct INTEGER NOT NULL, score INTEGER NOT NULL, max_score INTEGER NOT NULL, accuracy REAL NOT NULL, duration_sec INTEGER NOT NULL, topics TEXT, UNIQUE (student_id, client_id));
CREATE INDEX IF NOT EXISTS idx_results_date ON results(play_date);
CREATE INDEX IF NOT EXISTS idx_results_student ON results(student_id, play_date);
CREATE TABLE IF NOT EXISTS lockouts (key TEXT PRIMARY KEY, failed INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS pin_requests (login_key TEXT PRIMARY KEY, requested_at INTEGER NOT NULL);
