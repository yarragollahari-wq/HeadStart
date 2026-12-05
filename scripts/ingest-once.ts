/**
 * `pnpm ingest` — run one ingestion pass against the public ATS boards and print what changed.
 * Options: --all (every active source, not only the due ones), --limit=N, --vendor=greenhouse, --source=<id>.
 */
import { migrate, all } from "../server/lib/db.ts";
import { seedSources, runIngestPass, runLlmEnrichPass, sourceSummary, onJobsIngested } from "../server/areas/jobs/ingest.ts";
import { matchNewJobs } from "../server/areas/jobs/matching.ts";

const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1];
migrate();
const seeded = seedSources();
onJobsIngested((ids) => { const r = matchNewJobs(ids); if (r.matches) console.log(`matched: ${r.matches} for ${r.users} users, ${r.alerts} alerts`); });
const vendor = arg("vendor"); const source = arg("source");
const ids = source ? [source] : vendor ? all<{ id: string }>("SELECT id FROM job_sources WHERE vendor=? AND status IN ('active','failing') ORDER BY next_fetch_at LIMIT ?", vendor, Number(arg("limit") ?? 20)).map((r) => r.id) : undefined;
const t = Date.now();
const stats = await runIngestPass({ limit: Number(arg("limit") ?? 60), sourceIds: ids, force: process.argv.includes("--all") });
const llm = await runLlmEnrichPass();
console.log(JSON.stringify({ seeded, ...stats, llm_enriched: llm, seconds: Math.round((Date.now() - t) / 1000) }, null, 1));
console.log(JSON.stringify(sourceSummary(), null, 1));
process.exit(0);
