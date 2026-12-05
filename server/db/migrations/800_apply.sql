-- Area "apply": Auto-Apply pipeline (spec 02). Applications are also the browser-worker queue.

CREATE TABLE apply_applications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL,
  match_id TEXT,
  source TEXT NOT NULL DEFAULT 'manual',        -- manual | autopilot
  lane_id TEXT,
  priority INTEGER NOT NULL DEFAULT 10,         -- higher runs first; manual 100, autopilot = match score
  status TEXT NOT NULL DEFAULT 'queued',        -- see catalog.ts STATUSES
  stage TEXT,
  display TEXT,                                 -- {label,tone,message} server override
  error_code TEXT, error_message TEXT,
  failed_step TEXT,                             -- {code}
  outcome TEXT,                                 -- {code, reason, failure_phase}
  retryable INTEGER NOT NULL DEFAULT 1,
  job_title TEXT, company_name TEXT, company_domain TEXT,
  apply_url TEXT, ats_vendor TEXT,
  posted_at TEXT, first_seen_at TEXT,
  resume_source TEXT,                           -- tailored | original | none
  resume_id TEXT, resume_file_id TEXT,
  cover_letter_id TEXT, cover_file_id TEXT,
  tailor_task_id TEXT,
  tailoring INTEGER NOT NULL DEFAULT 1,         -- 0 = skip tailoring for this one
  tracker_job_id TEXT,
  approval TEXT NOT NULL DEFAULT 'each',        -- each | advance
  approved_at TEXT,
  start_requested INTEGER NOT NULL DEFAULT 0,
  run_after TEXT,                               -- deferred start (daily cap → tomorrow)
  attempts INTEGER NOT NULL DEFAULT 0,
  worker_id TEXT, lease_at TEXT,
  charged_period TEXT,                          -- quota period charged for this run, null = not charged
  submit_pressed_at TEXT,                       -- the final submit was pressed on the employer's form
  live_submit INTEGER NOT NULL DEFAULT 0,       -- 1 when the run was allowed to really submit
  plan_summary TEXT,                            -- {fields, answered}
  board_message TEXT,
  confirmation_url TEXT,
  applied_using TEXT,
  final_screenshot_id TEXT,
  live_url TEXT,
  queued_at TEXT, started_at TEXT, finished_at TEXT, submitted_at TEXT, cancelled_at TEXT, otp_requested_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX apply_apps_user ON apply_applications(user_id, created_at);
CREATE INDEX apply_apps_job ON apply_applications(user_id, job_id);
CREATE INDEX apply_apps_queue ON apply_applications(status, start_requested, priority);

-- The form as read and decided: one row per field (SubmissionRecord rows); open gaps have needs_human=1 and no value.
CREATE TABLE apply_fields (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES apply_applications(id) ON DELETE CASCADE,
  field_id TEXT NOT NULL,
  label TEXT, display_label TEXT,
  type TEXT NOT NULL DEFAULT 'text',
  required INTEGER NOT NULL DEFAULT 0,
  options TEXT NOT NULL DEFAULT '[]',
  value TEXT,                                   -- JSON
  provenance TEXT,
  needs_human INTEGER NOT NULL DEFAULT 0,
  unconfirmed INTEGER NOT NULL DEFAULT 0,
  why TEXT,
  document_id TEXT,
  page INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE (application_id, field_id)
);

-- Timeline: tailoring steps, stage changes, worker notes.
CREATE TABLE apply_events (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES apply_applications(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,                           -- tailor_step | tailored_resume | error | stage | note
  message TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX apply_events_app ON apply_events(application_id, id);

CREATE TABLE apply_saved_answers (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  answer_key TEXT NOT NULL,
  question TEXT NOT NULL,
  value TEXT NOT NULL,                          -- JSON string | string[]
  topic TEXT,
  only_for_job_id TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, answer_key)
);

CREATE TABLE apply_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 1,           -- global auto-apply switch (off = queued runs wait)
  review_before_submit INTEGER NOT NULL DEFAULT 1,
  daily_cap INTEGER NOT NULL DEFAULT 33,
  test_mode INTEGER NOT NULL DEFAULT 0,         -- per-user dry run even when APPLY_LIVE=1
  tailor INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE apply_inbox (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,                       -- imap | gmail | outlook
  address TEXT,
  status TEXT NOT NULL,                         -- pending | active | unverified
  secret TEXT,                                  -- util.encrypt(JSON)
  oauth_state TEXT, redirect_url TEXT,
  last_checked_at TEXT, last_error TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE apply_board_passwords (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret TEXT NOT NULL,                         -- util.encrypt(password)
  updated_at TEXT NOT NULL
);

-- Per-employer form map: the last structure read from an application form.
CREATE TABLE apply_form_maps (
  url TEXT PRIMARY KEY,
  vendor TEXT,
  fields TEXT NOT NULL,
  scanned_at TEXT NOT NULL
);
