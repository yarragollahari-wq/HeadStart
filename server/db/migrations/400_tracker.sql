-- Job tracker, contacts, interviews, external documents (spec 04 §2). Owned by the tracker area.
CREATE TABLE tracker_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  statuses TEXT NOT NULL,             -- Column[] {name, value, color, visible}
  updated_at TEXT NOT NULL
);
CREATE TABLE tracker_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_title TEXT NOT NULL,
  company_name TEXT NOT NULL,
  job_location TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  job_description TEXT,
  employment_type TEXT,
  application_deadline TEXT,
  min_salary REAL, max_salary REAL,
  original_job_post_url TEXT,
  notes TEXT,
  excitement_level INTEGER NOT NULL DEFAULT 0,
  seq_no REAL,
  resume_id TEXT, cover_letter_id TEXT,
  job_id TEXT,                        -- jobs-area index id when added from a match
  source TEXT NOT NULL DEFAULT 'manual',
  status_changed_at TEXT NOT NULL,
  saved_date TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX tracker_jobs_user ON tracker_jobs(user_id, status, seq_no);
CREATE TABLE tracker_events (
  id TEXT PRIMARY KEY,
  tracker_job_id TEXT NOT NULL REFERENCES tracker_jobs(id) ON DELETE CASCADE,
  type TEXT NOT NULL,                 -- status value
  created_at TEXT NOT NULL
);
CREATE INDEX tracker_events_job ON tracker_events(tracker_job_id, created_at);
CREATE TABLE tracker_notes (
  id TEXT PRIMARY KEY,
  tracker_job_id TEXT NOT NULL REFERENCES tracker_jobs(id) ON DELETE CASCADE,
  note_text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE tracker_checklist_done (
  tracker_job_id TEXT NOT NULL REFERENCES tracker_jobs(id) ON DELETE CASCADE,
  checklist_id TEXT NOT NULL,
  is_completed INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tracker_job_id, checklist_id)
);
CREATE TABLE contacts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT, phone_number TEXT, position TEXT, description TEXT, linkedin_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX contacts_user ON contacts(user_id, name);
CREATE TABLE tracker_job_contacts (
  tracker_job_id TEXT NOT NULL REFERENCES tracker_jobs(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tracker_job_id, contact_id)
);
CREATE TABLE interviews (
  id TEXT PRIMARY KEY,
  tracker_job_id TEXT NOT NULL REFERENCES tracker_jobs(id) ON DELETE CASCADE,
  interview_date TEXT NOT NULL,
  format_code TEXT NOT NULL,
  type_code TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE interview_questions (
  id TEXT PRIMARY KEY,
  interview_id TEXT NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  answer TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE interview_interviewers (
  id TEXT PRIMARY KEY,
  interview_id TEXT NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  UNIQUE (interview_id, contact_id)
);
CREATE TABLE external_documents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_name TEXT NOT NULL,
  file_id TEXT NOT NULL,
  mime TEXT NOT NULL DEFAULT '',
  created_date TEXT NOT NULL
);
CREATE TABLE tracker_job_external_docs (
  tracker_job_id TEXT NOT NULL REFERENCES tracker_jobs(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES external_documents(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tracker_job_id, document_id)
);
