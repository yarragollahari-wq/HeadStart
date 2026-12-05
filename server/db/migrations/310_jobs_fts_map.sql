-- job_fts cannot index job_id (FTS5), so finding a posting's row meant scanning the whole index. This maps it directly.
CREATE TABLE job_fts_map (job_id TEXT PRIMARY KEY, fts_rowid INTEGER NOT NULL) WITHOUT ROWID;
INSERT OR REPLACE INTO job_fts_map (job_id, fts_rowid) SELECT job_id, rowid FROM job_fts;
