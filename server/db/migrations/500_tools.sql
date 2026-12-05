-- Free Tools chat metadata, mock interviews, interview prep, anonymous tool runs (spec 04 §3–4). Owned by the tools area.
-- Extra per-chat fields the shared chats table doesn't carry (chat_task, entity type, whether the title was set by the user).
CREATE TABLE tool_chat_meta (
  chat_id TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
  chat_task TEXT,
  entity_type TEXT,
  title_auto INTEGER NOT NULL DEFAULT 1,
  titled_at TEXT
);
CREATE TABLE mock_interviews (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT,
  job_title TEXT NOT NULL,
  job_description TEXT NOT NULL DEFAULT '',
  resume_text TEXT NOT NULL DEFAULT '',
  interview_type TEXT NOT NULL,       -- behavioral | technical | behavioral and technical | hr_screening | system_design
  status TEXT NOT NULL DEFAULT 'in_progress',   -- in_progress | paused | completed
  duration INTEGER NOT NULL DEFAULT 0,          -- seconds
  questions TEXT NOT NULL DEFAULT '[]',         -- [{question, focus}]
  answers TEXT NOT NULL DEFAULT '[]',           -- [{index, question, answer, skipped, scores{content,structure,communication}, feedback, improvedAnswer}]
  current_index INTEGER NOT NULL DEFAULT 0,
  report TEXT,                                  -- {overallScore, summary, strengths[], improvements[], questions[]}
  tracker_job_id TEXT,
  created_date TEXT NOT NULL,
  last_updated_date TEXT NOT NULL
);
CREATE INDEX mock_interviews_user ON mock_interviews(user_id, last_updated_date);
CREATE TABLE interview_preps (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company TEXT NOT NULL,
  role TEXT NOT NULL,
  job_description TEXT NOT NULL DEFAULT '',
  result TEXT NOT NULL,
  citations TEXT NOT NULL DEFAULT '[]',
  tracker_job_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX interview_preps_user ON interview_preps(user_id, created_at);
CREATE TABLE anonymous_tool_runs (
  id TEXT PRIMARY KEY,
  anon_id TEXT NOT NULL,
  tool_slug TEXT NOT NULL,
  input TEXT NOT NULL,
  result TEXT NOT NULL DEFAULT '{}',  -- {options[], keywords{score, matched[], missing[]}, questions?}
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  chat_id TEXT,
  claimed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX anonymous_tool_runs_anon ON anonymous_tool_runs(anon_id);
