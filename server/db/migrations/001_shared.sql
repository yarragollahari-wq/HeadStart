-- Profile document: flat "<field-code>_<index>" map, same shape as the original (spec 06 §3.6).
CREATE TABLE profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data_json TEXT NOT NULL DEFAULT '{"sections":[],"sectionsCount":{},"data":{}}',
  updated_at TEXT NOT NULL
);
-- Chat threads shared by every assistant surface (dashboard, builder, tools, job search, twin preview).
CREATE TABLE chats (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  surface TEXT NOT NULL,
  ref_id TEXT,
  title TEXT NOT NULL DEFAULT 'New chat',
  messages TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  last_message_at TEXT NOT NULL
);
CREATE INDEX chats_user ON chats(user_id, surface, last_message_at);
