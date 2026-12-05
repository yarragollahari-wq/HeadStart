CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  role TEXT NOT NULL DEFAULT 'user',            -- user | admin (agency admin)
  plan TEXT NOT NULL DEFAULT 'autopilot_max',   -- rebuild: everyone gets the top plan, no payment
  onboarding_step TEXT NOT NULL DEFAULT 'intro',
  onboarding_completed_at TEXT,
  prefs TEXT NOT NULL DEFAULT '{}',
  referral_code TEXT UNIQUE,
  referred_by TEXT,
  disabled_at TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT
);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  ip TEXT, user_agent TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE otp_codes (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE api_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                 -- mcp_link | mcp_oauth | extension
  name TEXT NOT NULL DEFAULT '',
  token_hash TEXT NOT NULL UNIQUE,
  token_hint TEXT,
  scopes TEXT NOT NULL DEFAULT '["*"]',
  last_used_at TEXT, revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  type TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued',
  step TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 1,
  run_at TEXT NOT NULL,
  locked_at TEXT,
  result TEXT, error TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX jobs_queue ON jobs(status, run_at);
CREATE TABLE usage_events (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  kind TEXT NOT NULL,
  model TEXT,
  input_tokens INTEGER, output_tokens INTEGER, cost REAL,
  ref TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX usage_user ON usage_events(user_id, created_at);
-- Plan counters (auto-applies, resumes...) per calendar month.
CREATE TABLE quota_usage (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  metric TEXT NOT NULL,
  period TEXT NOT NULL,               -- YYYY-MM or 'lifetime'
  used INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, metric, period)
);
CREATE TABLE files (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                 -- resume_upload | image | attachment | generated_pdf | screenshot
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  path TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX notifications_user ON notifications(user_id, created_at);
