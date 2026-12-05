-- Area "jobs": job index (spec 01 §4.3, §7), user settings, matches, lanes, activity.

-- Company registry: one row per career site / ATS board we read.
CREATE TABLE job_sources (
  id TEXT PRIMARY KEY,
  vendor TEXT NOT NULL,                       -- greenhouse | lever | ashby | smartrecruiters | workable | recruitee | workday
  token TEXT NOT NULL,                        -- board token (workday: tenant|wdN|site)
  company_name TEXT NOT NULL,
  company_domain TEXT,
  industry TEXT,
  tier TEXT NOT NULL DEFAULT 'normal',        -- busy (5 min) | normal (15 min) | quiet (3 h)
  status TEXT NOT NULL DEFAULT 'active',      -- active | failing | not_found | disabled | pending_review
  origin TEXT NOT NULL DEFAULT 'seed',        -- seed | user | link
  added_by TEXT,
  etag TEXT, last_modified TEXT,
  next_fetch_at TEXT NOT NULL,
  last_fetch_at TEXT, last_success_at TEXT, last_change_at TEXT,
  last_status INTEGER, last_error TEXT,
  fail_count INTEGER NOT NULL DEFAULT 0,
  open_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (vendor, token)
);
CREATE INDEX job_sources_due ON job_sources(status, next_fetch_at);

-- The index: one record per posting, deduplicated across pages (dedupe_key).
CREATE TABLE job_postings (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES job_sources(id) ON DELETE CASCADE,
  ats_vendor TEXT NOT NULL,
  external_id TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',        -- open | closed
  title TEXT NOT NULL,
  company_name TEXT NOT NULL,
  company_domain TEXT,
  locations TEXT NOT NULL DEFAULT '[]',       -- [{raw, city, region, country, is_count}]
  loc_tokens TEXT NOT NULL DEFAULT '[]',
  remote_mode TEXT NOT NULL DEFAULT 'unknown',
  salary_min_minor INTEGER, salary_max_minor INTEGER, salary_currency TEXT, salary_interval TEXT,
  salary_annual_usd_minor INTEGER,
  posted_at TEXT, posted_at_is_relative INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, closed_at TEXT,
  seniority TEXT, years_min INTEGER, years_max INTEGER,
  employment_type TEXT, employment_type_enriched TEXT,
  education_level TEXT, industry TEXT,
  offers_sponsorship INTEGER, requires_work_auth INTEGER NOT NULL DEFAULT 0, requires_clearance INTEGER NOT NULL DEFAULT 0,
  role_id TEXT,
  skills_required TEXT NOT NULL DEFAULT '[]', skills_preferred TEXT NOT NULL DEFAULT '[]',
  department TEXT,
  jd_html TEXT, jd_text TEXT, extras TEXT NOT NULL DEFAULT '{}',
  apply_url TEXT, canonical_url TEXT,
  raw_meta TEXT NOT NULL DEFAULT '{}',        -- vendor hints used by enrichment (employment type, workplace, salary text…)
  enrich_status TEXT NOT NULL DEFAULT 'pending', -- pending | in_progress | done | failed
  enrich_source TEXT,                          -- rules | rules+llm
  enriched_at TEXT,
  matched_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (source_id, external_id)
);
CREATE INDEX job_postings_status ON job_postings(status, updated_at);
CREATE INDEX job_postings_updated ON job_postings(updated_at);
CREATE INDEX job_postings_dedupe ON job_postings(dedupe_key, status);
CREATE INDEX job_postings_enrich ON job_postings(enrich_status, first_seen_at);

-- Every page a posting was seen on. A posting missing from 2 consecutive complete fetches of every page closes.
CREATE TABLE job_sightings (
  source_id TEXT NOT NULL REFERENCES job_sources(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  job_id TEXT NOT NULL REFERENCES job_postings(id) ON DELETE CASCADE,
  last_seen_at TEXT NOT NULL,
  missing_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (source_id, external_id)
);
CREATE INDEX job_sightings_job ON job_sightings(job_id);

-- Autopilot settings (spec 01 §4.1). JSON columns hold arrays; `filters` is the persisted BoardQuery diff.
CREATE TABLE job_settings (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  data TEXT NOT NULL DEFAULT '{}',
  digest_last_sent_on TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Per user × job state: statuses, scores captured when matched, tailoring / tracker links.
CREATE TABLE job_matches (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES job_postings(id) ON DELETE CASCADE,
  status TEXT,                                -- seen | saved | dismissed | tailored | applied
  score INTEGER, passed INTEGER,
  scored_at TEXT, alerted_at TEXT, seen_at TEXT, saved_at TEXT, dismissed_at TEXT, applied_at TEXT,
  tailored_at TEXT, tailored_resume_id TEXT, tracker_job_id TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (user_id, job_id)
);
CREATE INDEX job_matches_user ON job_matches(user_id, status);

-- Lanes = search profiles (spec 01 §4.7).
CREATE TABLE job_lanes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  min_band TEXT NOT NULL DEFAULT 'strong',
  min_score INTEGER NOT NULL DEFAULT 78,
  data TEXT NOT NULL DEFAULT '{}',            -- roles, role_family_groups, locations, salary_floor_minor, workplace, seniority, employment_type, exclude_companies, exclude_keywords, require_sponsorship, auto_approve
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, paused_at TEXT
);
CREATE INDEX job_lanes_user ON job_lanes(user_id);
CREATE TABLE job_lane_matches (
  lane_id TEXT NOT NULL REFERENCES job_lanes(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES job_postings(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  score INTEGER NOT NULL, band TEXT NOT NULL, cleared INTEGER NOT NULL,
  matched_at TEXT NOT NULL,
  PRIMARY KEY (lane_id, job_id)
);
CREATE INDEX job_lane_matches_user ON job_lane_matches(user_id, matched_at);

CREATE TABLE job_activity (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lane_id TEXT, job_id TEXT,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX job_activity_user ON job_activity(user_id, created_at);

-- "Add a link" / "add a careers page" submissions (spec 01 §3.6).
CREATE TABLE job_link_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                         -- posting | careers_page
  url TEXT NOT NULL,
  vendor TEXT, token TEXT,
  status TEXT NOT NULL,                       -- queued | indexed | unsupported | pending_review | approved | rejected | failed
  job_id TEXT, source_id TEXT, message TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX job_link_requests_user ON job_link_requests(user_id, created_at);

-- Keyword search over title + company + description ("q" and "exclude_q").
CREATE VIRTUAL TABLE job_fts USING fts5(job_id UNINDEXED, title, company, body, tokenize = 'unicode61 remove_diacritics 2');
