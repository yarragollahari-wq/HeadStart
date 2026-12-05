import type { Hono } from "hono";
import type { Area } from "../../areas.ts";
import { registerCron } from "../../lib/jobs.ts";
import { onProfileSaved } from "../../lib/profile.ts";
import { routes } from "./routes.ts";
import { seedSources, runIngestPass, runLlmEnrichPass, onJobsIngested, drainPending } from "./ingest.ts";
import { matchNewJobs, runDigest } from "./matching.ts";
import { jobsEngine, runCrawlPass } from "./crawl.ts";
import { onProfileChange } from "./profile-sync.ts";

/** Area "jobs": job index + ingestion, enrichment, matching, preferences, lanes, board, agent (spec 01). */
export const area: Area = {
  name: "jobs",
  mount(app: Hono) {
    app.route("/api/job-autopilot", routes);
    onJobsIngested((ids) => { try { matchNewJobs(ids); } catch (e) { console.error("[jobs match]", e); } });
    onProfileSaved(onProfileChange);
  },
  start() {
    seedSources();
    // Catch up on postings a previous run saved but never enriched; also checked every 10 minutes.
    const drain = async () => { const n = await drainPending(); if (n) console.log(`[jobs] enriched ${n} pending postings`); };
    setTimeout(() => { drain().catch((e) => console.error("[jobs drain]", e)); }, 1000).unref();
    registerCron("jobs:drain", 10 * 60_000, drain);
    const on = process.env.JOBS_INGEST !== "0" && process.env.NODE_ENV !== "test";
    // Every 5 minutes: fetch the sources that are due (each source has its own interval and backoff).
    if (on) {
      // Scrapy reads the boards when the crawler is installed (it scales to tens of thousands); otherwise the built-in fetchers do.
      const engine = jobsEngine();
      const pass = async () => {
        if (engine === "builtin") { await runIngestPass(); return; }
        const r = await runCrawlPass();
        if (r.sources && !r.skipped) console.log(`[jobs crawl] ${r.sources} boards in ${r.seconds}s: ${r.ok} read, ${r.notModified} unchanged, ${r.failed} failed; +${r.added} jobs, ${r.updated} updated, ${r.closed} closed`);
      };
      console.log(`[jobs] reading boards with ${engine === "scrapy" ? "Scrapy" : "the built-in fetchers"}`);
      registerCron("jobs:ingest", 5 * 60_000, pass);
      setTimeout(() => { pass().catch((e) => console.error("[jobs ingest]", e)); }, 15_000).unref();
    }
    registerCron("jobs:enrich", 60_000, async () => { await runLlmEnrichPass(); });
    registerCron("jobs:digest", 15 * 60_000, async () => { await runDigest(); });
  },
};
