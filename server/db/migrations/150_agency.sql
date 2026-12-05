-- Area "agency": white-label brand settings, email templates, impersonation ("view as user").
CREATE TABLE agency_settings (
  id TEXT PRIMARY KEY,                -- always 'default' (single workspace)
  data TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);
CREATE TABLE agency_email_templates (
  code TEXT PRIMARY KEY,              -- invite_user | welcome_email | reset_password | verify_email
  subject_line TEXT NOT NULL,
  body_html TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE agency_impersonations (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL UNIQUE,    -- the session the admin is using while viewing as the user
  admin_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  ended_at TEXT
);
