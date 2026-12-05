/**
 * `pnpm crawl <command>` — the Scrapy side of the job index.
 *   discover [--crawls=6] [--vendors=a,b]   find candidate boards in the public Common Crawl index
 *   verify   [--limit=N] [--vendors=a,b]    check candidates on the hiring systems' own feeds (resumable)
 *   import   [--limit=N] [--min-jobs=1] [--max-jobs=N]   add verified boards to the index (default: as many as the disk can hold)
 *   pass     [--limit=N] [--all]            read the boards that are due now
 *   status                                  where things stand
 */
import { migrate } from "../server/lib/db.ts";
import { onJobsIngested } from "../server/areas/jobs/ingest.ts";
import { matchNewJobs } from "../server/areas/jobs/matching.ts";
import { crawlerInstalled, crawlSummary, discover, importVerified, runCrawlPass, verify } from "../server/areas/jobs/crawl.ts";

const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1];
const cmd = process.argv[2] ?? "status";
migrate();
if (cmd !== "status" && cmd !== "import" && !crawlerInstalled()) { console.error("The crawler is not installed. Run: pnpm crawl:setup"); process.exit(1); }
onJobsIngested((ids) => { try { matchNewJobs(ids); } catch (e) { console.error("[match]", e); } });
const show = (o: unknown) => console.log(JSON.stringify(o, null, 1));
if (cmd === "discover") show(await discover(Number(arg("crawls") ?? 6), arg("vendors") ?? ""));
else if (cmd === "verify") show(await verify(Number(arg("limit") ?? 0), arg("vendors") ?? ""));
else if (cmd === "import") show(await importVerified({ limit: Number(arg("limit") ?? 0), minJobs: Number(arg("min-jobs") ?? 1), maxJobs: arg("max-jobs") ? Number(arg("max-jobs")) : undefined, spreadHours: Number(arg("spread-hours") ?? 6) }));
else if (cmd === "pass") show(await runCrawlPass({ limit: arg("limit") ? Number(arg("limit")) : undefined, force: process.argv.includes("--all") }));
else if (cmd !== "status") { console.error(`Unknown command: ${cmd}`); process.exit(1); }
show(crawlSummary());
process.exit(0);
