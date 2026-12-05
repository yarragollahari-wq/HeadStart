-- Documents area (spec 03): resumes, cover letters, resignation letters, uploads, shares, anonymous ATS scans.
CREATE TABLE resumes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'untitled_resume',
  template_id INTEGER NOT NULL DEFAULT 14,
  template_code TEXT NOT NULL DEFAULT 'craft',
  data_json TEXT NOT NULL DEFAULT '{}',
  job_description TEXT, job_title TEXT, company_name TEXT, skills TEXT, additional_info TEXT,
  industry_code TEXT, experience_code TEXT,
  language TEXT NOT NULL DEFAULT 'US English',
  created_from TEXT NOT NULL DEFAULT 'scratch',
  selected_color TEXT, selected_font_family TEXT,
  selected_date_format TEXT NOT NULL DEFAULT 'year-and-month',
  selected_size TEXT NOT NULL DEFAULT 'A4',
  compact_level TEXT,
  settings_json TEXT NOT NULL DEFAULT '{}',
  score TEXT, analysis_json TEXT, new_analysis_json TEXT,
  is_pdf_uploaded INTEGER NOT NULL DEFAULT 0,
  upload_id TEXT,
  download_count INTEGER NOT NULL DEFAULT 0,
  last_download_status TEXT, last_download_remarks TEXT,
  chat_id TEXT, edit_session_id TEXT,
  task_status TEXT, task_id TEXT,
  pending_task TEXT,                     -- generation to run when the builder opens (extract/tailor/profile/translate)
  job_id TEXT,
  created_at TEXT NOT NULL,
  last_updated_date TEXT NOT NULL
);
CREATE INDEX resumes_user ON resumes(user_id, last_updated_date);

CREATE TABLE cover_letters (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'untitled_cover_letter',
  template_id INTEGER NOT NULL DEFAULT 21,
  template_code TEXT NOT NULL DEFAULT 'standard-cover-letter',
  data_json TEXT NOT NULL DEFAULT '{}',
  job_description TEXT,
  language TEXT NOT NULL DEFAULT 'US English',
  selected_color TEXT, selected_font_family TEXT,
  compact_setting TEXT NOT NULL DEFAULT 'normal',
  selected_size TEXT NOT NULL DEFAULT 'Letter',
  score TEXT, analysis_json TEXT,
  resume_id TEXT,
  download_count INTEGER NOT NULL DEFAULT 0,
  last_download_status TEXT, last_download_remarks TEXT,
  chat_id TEXT, task_status TEXT, task_id TEXT, pending_task TEXT, job_id TEXT,
  created_at TEXT NOT NULL,
  last_updated_date TEXT NOT NULL
);
CREATE INDEX cover_letters_user ON cover_letters(user_id, last_updated_date);

CREATE TABLE resignation_letters (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'untitled_resignation_letter',
  template_id INTEGER NOT NULL DEFAULT 41,
  template_code TEXT NOT NULL DEFAULT 'standard-resignation-letter',
  data_json TEXT NOT NULL DEFAULT '{}',
  job_title TEXT, industry_code TEXT, leaving_reason TEXT, job_description TEXT,
  selected_color TEXT, selected_font_family TEXT,
  selected_size TEXT NOT NULL DEFAULT 'Letter',
  download_count INTEGER NOT NULL DEFAULT 0,
  last_download_status TEXT, last_download_remarks TEXT,
  created_at TEXT NOT NULL,
  last_updated_date TEXT NOT NULL
);
CREATE INDEX resignation_letters_user ON resignation_letters(user_id, last_updated_date);

-- An uploaded resume / letter file waiting to be extracted (upload_id of the original API).
CREATE TABLE document_uploads (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  file_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'processing',  -- processing | completed | failed
  remarks TEXT,
  text TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE resume_shares (
  slug TEXT PRIMARY KEY,
  resume_id TEXT NOT NULL UNIQUE REFERENCES resumes(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  views INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- Public ATS checker runs (no sign-in). Linked to a resume after sign-in.
CREATE TABLE anonymous_scans (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'completed',
  file_name TEXT,
  upload_id TEXT,
  job_description TEXT,
  text TEXT,
  result TEXT,
  user_id TEXT,
  resume_id TEXT,
  created_at TEXT NOT NULL
);
