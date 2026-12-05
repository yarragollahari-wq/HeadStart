import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { all, get, insert, json, now, run, tx, update } from "../../lib/db.ts";
import { newId, pool, sha256 } from "../../lib/util.ts";
import { enrichRules, llmEnabled, llmFill, type RawPosting } from "./enrich.ts";
import { normTitle, GROUPS } from "./taxonomy.ts";
import { VENDORS, type FetchResult, type Source } from "./vendors.ts";
import { markIndexDirty } from "./store.ts";

/**
 * Ingestion (spec 01 §7). A cron runs every 5 minutes and fetches the sources that are due:
 * busy boards every 5 min, normal every 15 min, quiet ones every 3 h (adaptive). Conditional GETs (ETag /
 * Last-Modified), per-vendor concurrency limits and exponential backoff keep it polite.
 */
const MIN = 60_000;
export const TIER_MS: Record<string, number> = { busy: 5 * MIN, normal: 15 * MIN, hourly: 60 * MIN, quiet: 180 * MIN, daily: 24 * 60 * MIN };
/** Boards found by the crawler are many: they are read daily, and more often only while they keep changing. */
function discoveredTier(open: number, changedNow: boolean, lastChange: string | null, prev: string | null): string {
  const since = lastChange ? Date.now() - Date.parse(lastChange) : Infinity;
  if (changedNow && prev && Date.now() - Date.parse(prev) < 6 * 60 * MIN) return "hourly";
  if (open >= 300 && since < 24 * 60 * MIN) return "hourly";
  return since < 3 * 24 * 60 * MIN ? "quiet" : "daily";
}
const MAX_BACKOFF = 12 * 60 * MIN;
const SOURCES_PER_PASS = Number(process.env.JOBS_SOURCES_PER_PASS ?? 60);
const SOURCE_CONCURRENCY = Number(process.env.JOBS_SOURCE_CONCURRENCY ?? 6);

type SeedRow = { vendor: string; token: string; name: string; domain: string; industry: string };
export function seedSources(seeds?: SeedRow[]): number {
  const file = path.join(import.meta.dirname, "data/seed-sources.json");
  const list: SeedRow[] = seeds ?? (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : []);
  let n = 0; const t = Date.now();
  tx(() => {
    for (const s of list) {
      if (!VENDORS[s.vendor]) continue;
      if (get("SELECT 1 FROM job_sources WHERE vendor=? AND token=?", s.vendor, s.token)) continue;
      // Stagger first fetches over 15 minutes so a fresh install does not hit every board at once.
      const first = new Date(t + Math.floor(Math.random() * 15 * MIN)).toISOString();
      insert("job_sources", { id: newId("src"), vendor: s.vendor, token: s.token, company_name: s.name, company_domain: s.domain, industry: s.industry, tier: s.vendor === "workday" ? "quiet" : "normal", status: "active", origin: "seed", next_fetch_at: seeds ? now() : first, created_at: now() });
      n++;
    }
  });
  return n;
}

let passRunning = false;
export type PassStats = { sources: number; ok: number; notModified: number; failed: number; added: number; updated: number; closed: number; enriched: number };
/** One ingestion pass over due sources. */
export async function runIngestPass(opts: { limit?: number; sourceIds?: string[]; force?: boolean } = {}): Promise<PassStats> {
  const stats: PassStats = { sources: 0, ok: 0, notModified: 0, failed: 0, added: 0, updated: 0, closed: 0, enriched: 0 };
  if (passRunning && !opts.sourceIds) return stats;
  passRunning = true;
  try {
    const due: any[] = opts.sourceIds
      ? all(`SELECT * FROM job_sources WHERE id IN (${opts.sourceIds.map(() => "?").join(",")})`, ...opts.sourceIds)
      : all("SELECT * FROM job_sources WHERE status IN ('active','failing') AND (next_fetch_at<=? OR ?) ORDER BY next_fetch_at LIMIT ?", now(), !!opts.force, opts.limit ?? SOURCES_PER_PASS);
    stats.sources = due.length;
    const changed: string[] = [];
    await pool(due, SOURCE_CONCURRENCY, async (src) => {
      const known = new Set(all<{ external_id: string }>("SELECT s.external_id FROM job_sightings s JOIN job_postings p ON p.id=s.job_id WHERE s.source_id=? AND p.jd_text IS NOT NULL AND p.jd_text<>''", src.id).map((r) => r.external_id));
      let res: FetchResult;
      try { res = await VENDORS[src.vendor]!.fetch(src as Source, known); }
      catch (e: any) { res = { status: "error", postings: [], complete: false, httpStatus: 0, error: e?.message ?? String(e) }; }
      const r = applyFetch(src, res);
      stats.added += r.added; stats.updated += r.updated; stats.closed += r.closed; changed.push(...r.touched);
      if (res.status === "ok") stats.ok++; else if (res.status === "not_modified") stats.notModified++; else stats.failed++;
    });
    if (changed.length) stats.enriched = (await enrichInChunks(changed)).length;
    return stats;
  } finally { passRunning = false; }
}
/** Matching hook, set by matching.ts (kept indirect so ingest has no dependency on users). */
let afterIngest: (jobIds: string[]) => void = () => {};
export const onJobsIngested = (fn: (jobIds: string[]) => void) => { afterIngest = fn; };
export const notifyIngested = (jobIds: string[]) => afterIngest(jobIds);

export function dedupeKey(domain: string | null, company: string, title: string, locations: string[]): string {
  const loc = locations.map((l) => l.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()).sort().join("|");
  return sha256(`${(domain || company).toLowerCase()}|${normTitle(title).join(" ")}|${loc}`).slice(0, 32);
}
const contentHash = (p: RawPosting) => sha256(JSON.stringify([p.title, p.locations, p.jd_html ?? p.jd_text ?? "", p.salary ?? null, p.salary_text ?? null, p.employment_hint ?? null, p.remote_hint ?? null, p.apply_url ?? null])).slice(0, 32);

/** Write one fetch into the index: upsert, dedupe across pages, close what disappeared, reschedule. */
export function applyFetch(src: any, res: FetchResult): { added: number; updated: number; closed: number; touched: string[] } {
  const t = now(); const out = { added: 0, updated: 0, closed: 0, touched: [] as string[] };
  const schedule = (ms: number, patch: Record<string, unknown> = {}) => update("job_sources", { id: src.id }, { last_fetch_at: t, last_status: res.httpStatus, next_fetch_at: new Date(Date.now() + ms * (0.9 + Math.random() * 0.2)).toISOString(), ...patch });
  if (res.status === "not_modified") {
    // An unchanged board is a second complete reading: postings already missing once are still missing.
    tx(() => { out.closed += closeMissing(src.id, null, t, out.touched, false, true); });
    schedule(TIER_MS[src.tier] ?? TIER_MS.normal!, { last_success_at: t, fail_count: 0, status: "active", last_error: null, ...(out.closed ? { last_change_at: t } : {}) });
    return out;
  }
  if (res.status === "error" || res.status === "not_found") {
    const fails = src.fail_count + 1;
    // No answer at all is usually our own network (sleep, wifi): try again soon instead of backing off for hours.
    const backoff = res.retryAfterMs ?? (res.httpStatus === 0 ? Math.min(30 * MIN, 5 * MIN * Math.min(fails, 6)) : Math.min(MAX_BACKOFF, 5 * MIN * 2 ** Math.min(fails, 8)));
    const gone = res.status === "not_found" && fails >= 3;
    schedule(gone ? 24 * 60 * MIN : backoff, { fail_count: fails, status: gone ? "not_found" : "failing", last_error: res.error ?? `HTTP ${res.httpStatus}` });
    // A board that has been gone for two checks has no open postings left.
    if (res.status === "not_found" && fails >= 2) out.closed += closeMissing(src.id, null, t, out.touched, true);
    return out;
  }
  let waiting = 0;
  tx(() => {
    for (const p of res.postings) {
      if (!p.external_id || !p.title) continue;
      const deferred = (p as any).__defer;
      const sight = get<any>("SELECT * FROM job_sightings WHERE source_id=? AND external_id=?", src.id, p.external_id);
      if (sight) {
        run("UPDATE job_sightings SET last_seen_at=?, missing_count=0 WHERE source_id=? AND external_id=?", t, src.id, p.external_id);
        const job = get<any>("SELECT id, content_hash, status, jd_text FROM job_postings WHERE id=?", sight.job_id);
        if (!job) continue;
        const listOnly = !p.jd_html && !p.jd_text && job.jd_text;
        const h = contentHash(p);
        if (job.status === "closed") { update("job_postings", { id: job.id }, { status: "open", closed_at: null, last_seen_at: t, updated_at: t }); out.touched.push(job.id); out.updated++; }
        if (!listOnly && h !== job.content_hash) { writePosting(job.id, src, p, h, t, false); out.updated++; out.touched.push(job.id); }
        else run("UPDATE job_postings SET last_seen_at=? WHERE id=?", t, job.id);
        continue;
      }
      if (deferred) { waiting++; continue; } // details come on a later pass
      const key = dedupeKey(src.company_domain, src.company_name, p.title, p.locations);
      const dup = get<any>("SELECT id FROM job_postings WHERE dedupe_key=? AND status='open' LIMIT 1", key);
      if (dup) {
        insert("job_sightings", { source_id: src.id, external_id: p.external_id, job_id: dup.id, last_seen_at: t, missing_count: 0 });
        run("UPDATE job_postings SET last_seen_at=? WHERE id=?", t, dup.id);
        continue;
      }
      const id = newId("jp");
      writePosting(id, src, p, contentHash(p), t, true, key);
      insert("job_sightings", { source_id: src.id, external_id: p.external_id, job_id: id, last_seen_at: t, missing_count: 0 });
      out.added++; out.touched.push(id);
    }
    if (res.complete) out.closed += closeMissing(src.id, t, t, out.touched, false);
    const open = get<{ n: number }>("SELECT COUNT(DISTINCT job_id) n FROM job_sightings WHERE source_id=? AND missing_count<2", src.id)!.n;
    const changedNow = out.added + out.updated + out.closed > 0;
    // Adaptive tier: big or frequently changing boards are busy, untouched-for-a-day boards go quiet.
    const lastChange = changedNow ? t : src.last_change_at;
    const tier = src.origin === "discovered" ? discoveredTier(open, changedNow, lastChange, src.last_change_at)
      : src.vendor === "workday" ? (changedNow ? "normal" : "quiet")
      : open >= 150 || (changedNow && src.last_change_at && Date.now() - Date.parse(src.last_change_at) < 30 * MIN) ? "busy"
      : lastChange && Date.now() - Date.parse(lastChange) > 24 * 60 * MIN ? "quiet" : "normal";
    // Postings still waiting for their details: come back soon instead of a tier later.
    schedule(waiting ? Math.min(TIER_MS[tier]!, 30 * MIN) : TIER_MS[tier]!, { tier, etag: res.etag ?? null, last_modified: res.lastModified ?? null, last_success_at: t, fail_count: 0, status: "active", last_error: null, open_count: open, last_change_at: lastChange });
  });
  return out;
}
/** A posting missing from 2 consecutive complete fetches of every page it was seen on is closed. */
function closeMissing(sourceId: string, cutoff: string | null, t: string, touched: string[], all_: boolean, missingOnly = false): number {
  if (missingOnly) { if (!run("UPDATE job_sightings SET missing_count=missing_count+1 WHERE source_id=? AND missing_count>=1", sourceId)) return 0; }
  else if (all_) run("UPDATE job_sightings SET missing_count=missing_count+1 WHERE source_id=?", sourceId);
  else run("UPDATE job_sightings SET missing_count=missing_count+1 WHERE source_id=? AND last_seen_at<?", sourceId, cutoff);
  const cands = all<{ job_id: string }>("SELECT DISTINCT s.job_id FROM job_sightings s JOIN job_postings p ON p.id=s.job_id WHERE s.source_id=? AND s.missing_count>=2 AND p.status='open'", sourceId);
  let n = 0;
  for (const { job_id } of cands) {
    const alive = get("SELECT 1 FROM job_sightings WHERE job_id=? AND missing_count<2", job_id);
    if (alive) continue;
    run("UPDATE job_postings SET status='closed', closed_at=?, updated_at=? WHERE id=?", t, t, job_id);
    touched.push(job_id); n++;
  }
  return n;
}
function writePosting(id: string, src: any, p: RawPosting, hash: string, t: string, isNew: boolean, key?: string) {
  const row: Record<string, unknown> = {
    title: p.title.slice(0, 300), company_name: p.company_name && src.origin !== "seed" ? p.company_name : src.company_name, company_domain: src.company_domain,
    content_hash: hash, status: "open", posted_at: normDate(p.posted_at), posted_at_is_relative: p.posted_at_is_relative ? 1 : 0,
    apply_url: p.apply_url ?? p.canonical_url ?? null, canonical_url: p.canonical_url ?? null, department: p.department ?? null, industry: src.industry ?? null,
    raw_meta: { p: { ...p, jd_html: undefined, jd_text: undefined } , jd_html: p.jd_html ?? null, jd_text: p.jd_text ?? null },
    locations: p.locations.map((raw) => ({ raw, city: null, region: null, country: null })),
    enrich_status: "pending", last_seen_at: t, updated_at: t, closed_at: null,
  };
  if (isNew) insert("job_postings", { id, source_id: src.id, ats_vendor: src.vendor, external_id: p.external_id, dedupe_key: key, first_seen_at: t, ...row });
  else update("job_postings", { id }, row);
}
function normDate(s: string | null | undefined): string | null {
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = Date.parse(s); if (!Number.isFinite(d)) return null;
  return new Date(Math.min(d, Date.now())).toISOString();
}

const ENRICH_CHUNK = 50;
const yieldLoop = () => new Promise<void>((r) => setImmediate(r));
/** Enrich many postings a chunk at a time, letting requests run in between, then refresh the index and matching. */
export async function enrichInChunks(ids: string[]): Promise<string[]> {
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += ENRICH_CHUNK) { enrichPending(unique.slice(i, i + ENRICH_CHUNK)); await yieldLoop(); }
  markIndexDirty(); afterIngest(unique);
  return unique;
}
let drainRunning = false;
/** Enrich every posting left pending (a pass that died half-way, or a restart in the middle of one). */
export async function drainPending(): Promise<number> {
  if (drainRunning || passRunning) return 0;
  drainRunning = true;
  try {
    const ids = all<{ id: string }>("SELECT id FROM job_postings WHERE enrich_status='pending'").map((r) => r.id);
    return ids.length ? (await enrichInChunks(ids)).length : 0;
  } finally { drainRunning = false; }
}

/** Rules enrichment for the given (or up to 2,000 pending) postings. Gaps the rules leave go to the LLM queue. */
export function enrichPending(ids?: string[]): number {
  // SQLite allows 32,766 variables per statement, and a full pass can touch more postings than that.
  if (ids && ids.length > ENRICH_CHUNK) { let n = 0; for (let i = 0; i < ids.length; i += ENRICH_CHUNK) n += enrichPending(ids.slice(i, i + ENRICH_CHUNK)); return n; }
  // The + keeps SQLite on the primary key: the enrich_status index would read every pending posting for each chunk.
  const rows = ids?.length
    ? all<any>(`SELECT * FROM job_postings WHERE +enrich_status='pending' AND id IN (${ids.map(() => "?").join(",")})`, ...ids)
    : all<any>("SELECT * FROM job_postings WHERE enrich_status='pending' ORDER BY first_seen_at DESC LIMIT 2000");
  const useLlm = llmEnabled();
  tx(() => {
    for (const r of rows) {
      const meta = json<any>(r.raw_meta, {});
      const p: RawPosting = { ...(meta.p ?? {}), title: r.title, external_id: r.external_id, jd_html: meta.jd_html, jd_text: meta.jd_text, locations: meta.p?.locations ?? [] };
      let e: ReturnType<typeof enrichRules>;
      try { e = enrichRules(p); }
      catch (err) { console.error("[jobs enrich]", r.id, err); update("job_postings", { id: r.id }, { enrich_status: "done", enrich_source: "failed", updated_at: now() }); continue; }
      const llm = useLlm && e.gaps.length > 0 && Date.now() - Date.parse(r.first_seen_at) < 3 * 86_400_000;
      update("job_postings", { id: r.id }, {
        locations: e.locations, loc_tokens: e.loc_tokens, remote_mode: e.remote_mode,
        salary_min_minor: e.salary_min_minor, salary_max_minor: e.salary_max_minor, salary_currency: e.salary_currency, salary_interval: e.salary_interval, salary_annual_usd_minor: e.salary_annual_usd_minor,
        seniority: e.seniority, years_min: e.years_min, years_max: e.years_max, employment_type: e.employment_type, employment_type_enriched: e.employment_type_enriched,
        education_level: e.education_level, offers_sponsorship: e.offers_sponsorship == null ? null : e.offers_sponsorship ? 1 : 0,
        requires_work_auth: e.requires_work_auth ? 1 : 0, requires_clearance: e.requires_clearance ? 1 : 0,
        role_id: e.role_id, skills_required: e.skills_required, skills_preferred: e.skills_preferred,
        jd_html: e.jd_html, jd_text: e.jd_text, extras: e.extras,
        enrich_status: llm ? "in_progress" : "done", enrich_source: "rules", enriched_at: now(), updated_at: now(),
        raw_meta: { p: meta.p ?? {}, gaps: e.gaps }, // the raw description is not kept once parsed
      });
      const old = get<{ fts_rowid: number }>("SELECT fts_rowid FROM job_fts_map WHERE job_id=?", r.id);
      if (old) run("DELETE FROM job_fts WHERE rowid=?", old.fts_rowid);
      run("INSERT INTO job_fts (job_id, title, company, body) VALUES (?,?,?,?)", r.id, r.title, r.company_name, e.jd_text.slice(0, 20_000));
      run("INSERT OR REPLACE INTO job_fts_map (job_id, fts_rowid) VALUES (?, last_insert_rowid())", r.id);
    }
  });
  return rows.length;
}

let llmRunning = false;
const LLM_PER_PASS = Number(process.env.JOBS_LLM_PER_PASS ?? 20);
/** Fill rule gaps with the fast model, a few postings per pass. Anything left too long is marked done on rules. */
export async function runLlmEnrichPass(limit = LLM_PER_PASS): Promise<number> {
  if (llmRunning) return 0;
  llmRunning = true;
  try {
    run("UPDATE job_postings SET enrich_status='done' WHERE enrich_status='in_progress' AND enriched_at<?", new Date(Date.now() - 60 * MIN).toISOString());
    if (!llmEnabled()) { run("UPDATE job_postings SET enrich_status='done' WHERE enrich_status='in_progress'"); return 0; }
    const rows = all<any>("SELECT id, title, company_name, jd_text, raw_meta, skills_required, skills_preferred FROM job_postings WHERE enrich_status='in_progress' AND status='open' ORDER BY first_seen_at DESC LIMIT ?", limit);
    const done: string[] = [];
    await pool(rows, 3, async (r) => {
      const gaps = json<string[]>(json<any>(r.raw_meta, {}).gaps, []);
      try {
        const f = await llmFill({ id: r.id, title: r.title, company_name: r.company_name, jd_text: r.jd_text ?? "" }, gaps);
        update("job_postings", { id: r.id }, {
          ...(f.role_id ? { role_id: f.role_id } : {}), ...(f.seniority ? { seniority: f.seniority } : {}),
          ...(f.skills_required?.length ? { skills_required: [...new Set([...json<string[]>(r.skills_required, []), ...f.skills_required])] } : {}),
          ...(f.skills_preferred?.length ? { skills_preferred: f.skills_preferred } : {}),
          enrich_status: "done", enrich_source: "rules+llm", updated_at: now(),
        });
      } catch { update("job_postings", { id: r.id }, { enrich_status: "done", updated_at: now() }); }
      done.push(r.id);
    });
    if (done.length) { markIndexDirty(); afterIngest(done); }
    return done.length;
  } finally { llmRunning = false; }
}

/** Source status for the admin view and `pnpm ingest`. */
export function sourceSummary() {
  return {
    sources: all<any>("SELECT vendor, status, COUNT(*) n FROM job_sources GROUP BY vendor, status"),
    jobs: get<any>("SELECT SUM(status='open') open, SUM(status='closed') closed, SUM(enrich_status IN ('pending','in_progress')) enriching FROM job_postings"),
    groups: GROUPS.size,
  };
}
