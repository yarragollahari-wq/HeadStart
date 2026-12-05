import "./helpers.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { all, insert, get, now, run, tx } from "../server/lib/db.ts";
import { drainPending, enrichPending, onJobsIngested } from "../server/areas/jobs/ingest.ts";

test("postings left pending are enriched even past SQLite's 32,766-variable limit", async () => {
  const t = now(); const N = 33_000; const ids: string[] = [];
  insert("job_sources", { id: "src_bulk", vendor: "greenhouse", token: "bulk", company_name: "Bulk", next_fetch_at: t, created_at: t });
  tx(() => {
    for (let i = 0; i < N; i++) {
      const id = `job_bulk_${i}`; ids.push(id);
      insert("job_postings", { id, source_id: "src_bulk", ats_vendor: "greenhouse", external_id: id, dedupe_key: id, content_hash: "x", status: "open", title: "Software Engineer", company_name: "Bulk", locations: "[]", enrich_status: i < 600 ? "pending" : "done", raw_meta: { p: { locations: ["Berlin, Germany"] }, jd_text: "Python and Postgres." }, first_seen_at: t, last_seen_at: t, posted_at: t, updated_at: t });
    }
  });
  assert.equal(enrichPending(ids.slice(300)), 300, "only the pending ones, without too many SQL variables");
  let notified: string[] = [];
  onJobsIngested((x) => { notified = x; });
  assert.equal(await drainPending(), 300);
  assert.equal(notified.length, 300, "matching hears about the caught-up postings");
  assert.equal(get<any>("SELECT COUNT(*) n FROM job_postings WHERE enrich_status='pending'").n, 0);
});

test("re-enriching a changed posting replaces its search entry", () => {
  const id = "job_bulk_1"; const hits = (w: string) => all<any>("SELECT job_id FROM job_fts WHERE job_fts MATCH ?", w).filter((r) => r.job_id === id).length;
  assert.equal(hits("postgres"), 1);
  run("UPDATE job_postings SET enrich_status='pending', raw_meta=? WHERE id=?", JSON.stringify({ p: { locations: ["Berlin"] }, jd_text: "Now it is Haskell only." }), id);
  enrichPending([id]);
  assert.equal(hits("haskell"), 1); assert.equal(hits("postgres"), 0, "the old text is gone");
  assert.equal(get<any>("SELECT COUNT(*) n FROM job_fts WHERE job_id=?", id).n, 1);
});
