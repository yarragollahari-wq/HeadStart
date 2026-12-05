import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";
import { all, DATA_DIR, get, insert, now, tx } from "../../lib/db.ts";
import { newId } from "../../lib/util.ts";
import { applyFetch, enrichInChunks, type PassStats } from "./ingest.ts";
import { fromFeed, VENDORS, type FetchResult } from "./vendors.ts";

/**
 * The Scrapy crawler (crawler/, https://scrapy.org) does the network side of the job index at scale:
 *   discover  → candidate boards from the public Common Crawl index
 *   verify    → keeps the boards that are live with jobs, on the hiring system's own public feed
 *   boards    → reads the boards that are due (politely, in parallel, with conditional requests)
 * This module hands it work and takes its results; parsing, dedupe, closing and scheduling stay in ingest.ts.
 */
const ROOT = path.resolve(import.meta.dirname, "../../..");
const CRAWLER = path.join(ROOT, "crawler");
const SCRAPY = process.env.SCRAPY_BIN ?? path.join(CRAWLER, ".venv/bin/scrapy");
export const CRAWL_DIR = path.join(DATA_DIR, "crawl");
const FILES = { candidates: path.join(CRAWL_DIR, "candidates.jsonl"), verified: path.join(CRAWL_DIR, "verified.jsonl"), known: path.join(CRAWL_DIR, "known.tsv") };
const BATCH = Number(process.env.JOBS_CRAWL_BATCH ?? 1500);
const MIN_FREE_GB = Number(process.env.JOBS_MIN_FREE_GB ?? 4);
const DETAIL_VENDORS = new Set(["smartrecruiters", "workday"]);

export const crawlerInstalled = () => existsSync(SCRAPY);
/** scrapy (default when installed) | builtin (the Node fetchers; fine for a few hundred boards). */
export function jobsEngine(): "scrapy" | "builtin" {
  const want = (process.env.JOBS_ENGINE ?? "").toLowerCase();
  if (want === "builtin") return "builtin";
  if (crawlerInstalled()) return "scrapy";
  if (want === "scrapy") console.error("[jobs] JOBS_ENGINE=scrapy but the crawler is not installed. Run: pnpm crawl:setup");
  return "builtin";
}
export const freeDiskGb = () => { try { const s = statfsSync(DATA_DIR); return (Number(s.bavail) * Number(s.bsize)) / 1e9; } catch { return Infinity; } };

/** How many more postings fit on this disk, keeping the safety margin (a stored posting takes about 23 KB with its search index). */
export const diskBudgetJobs = () => Math.max(0, Math.floor(((freeDiskGb() - MIN_FREE_GB - 2) * 1e9) / 23_000));
export type SpiderRun = { code: number | null; seconds: number; log: string; stats: Record<string, number> };
/** Run one spider to completion. Its log goes to data/crawl/logs; Scrapy's closing stats are returned. */
export function runSpider(name: string, args: Record<string, string | number>, opts: { timeoutMs?: number; settings?: Record<string, string | number> } = {}): Promise<SpiderRun> {
  mkdirSync(path.join(CRAWL_DIR, "logs"), { recursive: true });
  const log = path.join(CRAWL_DIR, "logs", `${name}-${new Date().toISOString().replace(/[:.]/g, "-")}.log`);
  const argv = ["crawl", name, ...Object.entries(args).flatMap(([k, v]) => ["-a", `${k}=${v}`]), ...Object.entries(opts.settings ?? {}).flatMap(([k, v]) => ["-s", `${k}=${v}`])];
  const t = Date.now();
  return new Promise((resolve) => {
    const env: Record<string, string> = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", LANG: "en_US.UTF-8" };
    for (const k of ["CRAWL_USER_AGENT", "CRAWL_CONCURRENCY", "CRAWL_LOG_LEVEL", "HTTPS_PROXY", "HTTP_PROXY"]) if (process.env[k]) env[k] = process.env[k]!;
    const child = spawn(SCRAPY, argv, { cwd: CRAWLER, env, stdio: ["ignore", "pipe", "pipe"] });
    const out = createWriteStream(log);
    let tail = "";
    const take = (b: Buffer) => { out.write(b); tail = (tail + b.toString()).slice(-20_000); };
    child.stdout.on("data", take); child.stderr.on("data", take);
    const timer = opts.timeoutMs ? setTimeout(() => child.kill("SIGINT"), opts.timeoutMs) : null; // SIGINT lets Scrapy finish cleanly
    const hard = opts.timeoutMs ? setTimeout(() => child.kill("SIGKILL"), opts.timeoutMs + 60_000) : null;
    const stop = () => child.kill("SIGKILL");
    process.once("exit", stop);
    child.on("close", (code) => {
      if (timer) clearTimeout(timer); if (hard) clearTimeout(hard); process.removeListener("exit", stop); out.end();
      const stats: Record<string, number> = {};
      for (const m of tail.matchAll(/'([a-z_]+\/[A-Za-z0-9_\/]+|elapsed_time_seconds|item_scraped_count)': ([\d.]+)/g)) stats[m[1]!] = Number(m[2]);
      resolve({ code, seconds: Math.round((Date.now() - t) / 1000), log, stats });
    });
    child.on("error", () => resolve({ code: -1, seconds: 0, log, stats: {} }));
  });
}

const readLines = async function* (file: string): AsyncGenerator<any> {
  if (!existsSync(file)) return;
  const input = file.endsWith(".gz") ? createReadStream(file).pipe(createGunzip()) : createReadStream(file);
  for await (const line of createInterface({ input, crlfDelay: Infinity })) { if (!line) continue; try { yield JSON.parse(line); } catch { /* a line cut short by a kill */ } }
};

/** Find candidate boards in the newest `crawls` Common Crawl indexes. Boards already known are skipped. */
export async function discover(crawls = 6, vendors = ""): Promise<SpiderRun & { candidates: number }> {
  mkdirSync(CRAWL_DIR, { recursive: true });
  const known = all<{ vendor: string; token: string }>("SELECT vendor, token FROM job_sources").map((r) => `${r.vendor}\t${r.token}`);
  for await (const r of readLines(FILES.candidates)) known.push(`${r.vendor}\t${r.token}`);
  writeFileSync(FILES.known, known.join("\n") + "\n");
  const run = await runSpider("discover", { out: FILES.candidates, crawls, known: FILES.known, ...(vendors ? { vendors } : {}) }, { timeoutMs: 3 * 3600_000 });
  let candidates = 0; for await (const _ of readLines(FILES.candidates)) candidates++;
  return { ...run, candidates };
}
/** Check candidates on the hiring systems' own feeds. Resumable: boards already checked are not asked again. */
export async function verify(limit = 0, vendors = ""): Promise<SpiderRun> {
  return runSpider("verify", { candidates: FILES.candidates, out: FILES.verified, limit, ...(vendors ? { vendors } : {}) }, { timeoutMs: 6 * 3600_000 });
}
/** Add verified boards to the index's sources. First reads are spread over `spreadHours` so they do not all land at once. */
export async function importVerified(opts: { limit?: number; spreadHours?: number; minJobs?: number; maxJobs?: number } = {}): Promise<{ added: number; live: number; expected_jobs: number; left_out: number }> {
  const rows: any[] = []; let live = 0; let budget = opts.maxJobs ?? diskBudgetJobs(); let expected = 0; let leftOut = 0;
  for await (const r of readLines(FILES.verified)) { if (!r.ok || !VENDORS[r.vendor]) continue; live++; if ((r.jobs ?? 0) >= (opts.minJobs ?? 1)) rows.push(r); }
  let added = 0; const t = Date.now(); const spread = (opts.spreadHours ?? 6) * 3600_000;
  tx(() => {
    for (const r of rows) {
      if (opts.limit && added >= opts.limit) break;
      if (get("SELECT 1 FROM job_sources WHERE vendor=? AND lower(token)=lower(?)", r.vendor, r.token)) continue;
      if ((r.jobs ?? 0) > budget) { leftOut++; continue; }       // would not fit on this disk
      budget -= r.jobs ?? 0; expected += r.jobs ?? 0;
      insert("job_sources", { id: newId("src"), vendor: r.vendor, token: r.token, company_name: String(r.name || r.token).slice(0, 120), company_domain: null, industry: null,
        tier: "daily", status: "active", origin: "discovered", open_count: 0, next_fetch_at: new Date(t + Math.floor(Math.random() * spread)).toISOString(), created_at: now() });
      added++;
    }
  });
  return { added, live, expected_jobs: expected, left_out: leftOut };
}

function toResult(rec: any, known: Set<string>): FetchResult {
  const ra = Number(rec.retry_after);
  if (rec.status === "not_modified") return { status: "not_modified", postings: [], complete: false, httpStatus: 304 };
  if (rec.status === "not_found") return { status: "not_found", postings: [], complete: false, httpStatus: rec.http ?? 404 };
  if (rec.status !== "ok") return { status: "error", postings: [], complete: false, httpStatus: rec.http ?? 0, error: rec.error ?? "crawl failed", retryAfterMs: Number.isFinite(ra) && ra > 0 ? ra * 1000 : undefined };
  try {
    return { status: "ok", postings: fromFeed(rec.vendor, rec.token, rec.pages ?? [], rec.details ?? {}, known), complete: !!rec.complete, httpStatus: rec.http ?? 200, etag: rec.etag ?? null, lastModified: rec.last_modified ?? null };
  } catch (e: any) { return { status: "error", postings: [], complete: false, httpStatus: rec.http ?? 200, error: `could not read the feed: ${e?.message ?? e}`.slice(0, 200) }; }
}
const knownIds = (sourceId: string) => all<{ external_id: string }>("SELECT s.external_id FROM job_sightings s JOIN job_postings p ON p.id=s.job_id WHERE s.source_id=? AND p.jd_text IS NOT NULL AND p.jd_text<>''", sourceId).map((r) => r.external_id);

let running = false;
export const crawlRunning = () => running;
export type CrawlStats = PassStats & { engine: "scrapy"; seconds: number; skipped?: string; unanswered: number };
/** One pass: hand the due boards to Scrapy, then write what it read into the index. */
export async function runCrawlPass(opts: { limit?: number; sourceIds?: string[]; force?: boolean } = {}): Promise<CrawlStats> {
  const stats: CrawlStats = { engine: "scrapy", sources: 0, ok: 0, notModified: 0, failed: 0, added: 0, updated: 0, closed: 0, enriched: 0, seconds: 0, unanswered: 0 };
  if (running) return { ...stats, skipped: "a pass is already running" };
  const free = freeDiskGb();
  if (free < MIN_FREE_GB) { console.error(`[jobs crawl] skipped: ${free.toFixed(1)} GB of disk left (needs ${MIN_FREE_GB}). Free space or lower JOBS_MIN_FREE_GB.`); return { ...stats, skipped: "disk is nearly full" }; }
  running = true; const t = Date.now();
  mkdirSync(path.join(CRAWL_DIR, "spool"), { recursive: true });
  const stamp = `${Date.now()}-${process.pid}`;
  const dueFile = path.join(CRAWL_DIR, "spool", `due-${stamp}.jsonl`); const outFile = path.join(CRAWL_DIR, "spool", `read-${stamp}.jsonl.gz`);
  try {
    const due: any[] = opts.sourceIds
      ? all(`SELECT * FROM job_sources WHERE id IN (${opts.sourceIds.map(() => "?").join(",")})`, ...opts.sourceIds)
      : all("SELECT * FROM job_sources WHERE status IN ('active','failing') AND (next_fetch_at<=? OR ?) ORDER BY next_fetch_at LIMIT ?", now(), !!opts.force, opts.limit ?? BATCH);
    stats.sources = due.length;
    if (!due.length) return stats;
    const byId = new Map(due.map((s) => [s.id, s]));
    writeFileSync(dueFile, due.map((s) => JSON.stringify({ id: s.id, vendor: s.vendor, token: s.token, etag: s.etag, last_modified: s.last_modified, ...(DETAIL_VENDORS.has(s.vendor) ? { known: knownIds(s.id) } : {}) })).join("\n") + "\n");
    const run = await runSpider("boards", { due: dueFile, out: outFile }, { timeoutMs: Math.max(10 * 60_000, due.length * 4_000) });
    if (run.code !== 0 && !existsSync(outFile)) { console.error(`[jobs crawl] the crawler stopped (${run.code}). Log: ${run.log}`); stats.failed = due.length; stats.unanswered = due.length; return stats; }
    let touched: string[] = [];
    for await (const rec of readLines(outFile)) {
      const src = byId.get(rec.id); if (!src) continue;
      byId.delete(rec.id);
      const res = toResult(rec, DETAIL_VENDORS.has(src.vendor) ? new Set(knownIds(src.id)) : new Set());
      const r = applyFetch(src, res);
      stats.added += r.added; stats.updated += r.updated; stats.closed += r.closed; touched.push(...r.touched);
      if (res.status === "ok") stats.ok++; else if (res.status === "not_modified") stats.notModified++; else stats.failed++;
      if (touched.length >= 2_000) { stats.enriched += (await enrichInChunks(touched)).length; touched = []; }
    }
    if (touched.length) stats.enriched += (await enrichInChunks(touched)).length;
    stats.unanswered = byId.size; // the crawler was stopped before reaching these: they stay due
    return stats;
  } finally {
    rmSync(dueFile, { force: true }); rmSync(outFile, { force: true });
    stats.seconds = Math.round((Date.now() - t) / 1000); running = false;
  }
}

/** Where the index stands, for `pnpm crawl status` and the admin view. */
export function crawlSummary() {
  const count = (f: string, ok?: boolean) => { if (!existsSync(f)) return 0; let n = 0; for (const l of readFileSync(f, "utf8").split("\n")) if (l && (ok === undefined || l.includes('"ok":true') === ok)) n++; return n; };
  return {
    engine: jobsEngine(), installed: crawlerInstalled(), free_disk_gb: Math.round(freeDiskGb() * 10) / 10,
    candidates: count(FILES.candidates), checked: count(FILES.verified), live: count(FILES.verified, true),
    sources: all<any>("SELECT origin, status, COUNT(*) n, SUM(open_count) open FROM job_sources GROUP BY origin, status"),
    by_vendor: all<any>("SELECT vendor, COUNT(*) boards, SUM(open_count) open FROM job_sources WHERE status IN ('active','failing') GROUP BY vendor ORDER BY boards DESC"),
    due_now: get<{ n: number }>("SELECT COUNT(*) n FROM job_sources WHERE status IN ('active','failing') AND next_fetch_at<=?", now())!.n,
    read_last_24h: get<{ n: number }>("SELECT COUNT(*) n FROM job_sources WHERE last_success_at>?", new Date(Date.now() - 86_400_000).toISOString())!.n,
    jobs: get<any>("SELECT SUM(status='open') open, SUM(status='closed') closed, SUM(first_seen_at>?) new_24h FROM job_postings", new Date(Date.now() - 86_400_000).toISOString()),
  };
}
