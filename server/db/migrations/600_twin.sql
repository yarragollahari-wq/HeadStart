-- Twinny (spec 05 §5.8). One twin per user; everything else hangs off twin_id.
CREATE TABLE twins (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'draft',          -- draft | interviewing | ready | published
  display_name TEXT NOT NULL DEFAULT '',
  headline TEXT NOT NULL DEFAULT '',
  introduction TEXT NOT NULL DEFAULT '',
  topics TEXT NOT NULL DEFAULT '[]',
  suggested_questions TEXT NOT NULL DEFAULT '[]',
  persona TEXT NOT NULL DEFAULT '{}',
  profile_hash TEXT,
  published_at TEXT,
  updating INTEGER NOT NULL DEFAULT 0,
  notify_inbox INTEGER NOT NULL DEFAULT 1,
  last_inbox_email_at TEXT,
  built_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE twin_sources (
  id TEXT PRIMARY KEY,
  twin_id TEXT NOT NULL REFERENCES twins(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                            -- document | text | website
  mode TEXT,                                     -- page | site (website only)
  title TEXT, file_name TEXT, file_id TEXT, url TEXT,
  body TEXT,                                     -- note text
  status TEXT NOT NULL DEFAULT 'pending',        -- pending | processing | ready | failed
  passages INTEGER NOT NULL DEFAULT 0,
  pages INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  visibility TEXT NOT NULL DEFAULT 'public',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX twin_sources_twin ON twin_sources(twin_id, created_at);
CREATE TABLE twin_passages (
  id TEXT PRIMARY KEY,
  twin_id TEXT NOT NULL REFERENCES twins(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES twin_sources(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  url TEXT,
  text TEXT NOT NULL
);
CREATE INDEX twin_passages_twin ON twin_passages(twin_id);
CREATE INDEX twin_passages_source ON twin_passages(source_id);
CREATE TABLE twin_facts (
  id TEXT PRIMARY KEY,
  twin_id TEXT NOT NULL REFERENCES twins(id) ON DELETE CASCADE,
  statement TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'project',
  origin TEXT NOT NULL,                          -- source (resume) | interview (story) | owner
  added INTEGER NOT NULL DEFAULT 0,
  label TEXT NOT NULL DEFAULT '',
  question TEXT,
  visibility TEXT NOT NULL DEFAULT 'public',
  step INTEGER, topic TEXT,
  interview_id TEXT, target TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX twin_facts_twin ON twin_facts(twin_id, origin);
CREATE TABLE twin_interviews (
  id TEXT PRIMARY KEY,
  twin_id TEXT NOT NULL REFERENCES twins(id) ON DELETE CASCADE,
  target TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  section TEXT NOT NULL DEFAULT 'work-experience',
  status TEXT NOT NULL DEFAULT 'in_progress',    -- in_progress | finished
  target_count INTEGER NOT NULL DEFAULT 3,
  created_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX twin_interviews_twin ON twin_interviews(twin_id, target, status);
CREATE TABLE twin_interview_questions (
  id TEXT PRIMARY KEY,
  interview_id TEXT NOT NULL REFERENCES twin_interviews(id) ON DELETE CASCADE,
  twin_id TEXT NOT NULL REFERENCES twins(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  question TEXT NOT NULL,
  example TEXT,
  topic TEXT,
  step INTEGER NOT NULL DEFAULT 0,
  is_follow_up INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',        -- pending | asked | answered | skipped | dismissed
  answer_text TEXT,
  anchor_label TEXT,
  created_at TEXT NOT NULL,
  answered_at TEXT
);
CREATE INDEX twin_iq_interview ON twin_interview_questions(interview_id, ord);
CREATE TABLE twin_visitor_questions (
  id TEXT PRIMARY KEY,
  twin_id TEXT NOT NULL REFERENCES twins(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  norm TEXT NOT NULL,
  asked_count INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open',           -- open | answered | dismissed
  first_asked_at TEXT NOT NULL,
  last_asked_at TEXT NOT NULL,
  notified_at TEXT
);
CREATE UNIQUE INDEX twin_vq_norm ON twin_visitor_questions(twin_id, norm);
CREATE TABLE twin_conversations (
  id TEXT PRIMARY KEY,
  twin_id TEXT NOT NULL REFERENCES twins(id) ON DELETE CASCADE,
  visitor_key_hash TEXT NOT NULL,
  preview TEXT NOT NULL DEFAULT '',
  message_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_message_at TEXT NOT NULL
);
CREATE INDEX twin_conv_twin ON twin_conversations(twin_id, last_message_at);
CREATE TABLE twin_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES twin_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL,                            -- visitor | twin
  text TEXT NOT NULL,
  answered INTEGER,
  sources TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX twin_messages_conv ON twin_messages(conversation_id, created_at);
