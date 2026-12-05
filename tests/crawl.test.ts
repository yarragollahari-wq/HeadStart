import "./helpers.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { get } from "../server/lib/db.ts";
import { runIngestPass, applyFetch } from "../server/areas/jobs/ingest.ts";
import { fromFeed, postingListed } from "../server/areas/jobs/vendors.ts";
import { markClosed } from "../server/areas/jobs/public.ts";
import { board, boards, gh, jobIdOf } from "./jobs-helpers.ts";

const status = (id: string) => get<{ status: string }>("SELECT status FROM job_postings WHERE id=?", id)!.status;

test("a job that left the board closes on the next reading even when the board answers 'unchanged'", async () => {
  const { sourceId } = await board("closer", [gh(1, "Backend Engineer", "Remote", "<p>Go</p>"), gh(2, "Data Engineer", "Remote", "<p>SQL</p>")]);
  const gone = jobIdOf(sourceId, 2)!;
  boards.closer = { body: { jobs: [gh(1, "Backend Engineer", "Remote", "<p>Go</p>")] } };
  await runIngestPass({ sourceIds: [sourceId] });               // missing once: still open
  assert.equal(status(gone), "open");
  const r = await runIngestPass({ sourceIds: [sourceId] });     // same ETag → 304 → second miss
  assert.equal(r.notModified, 1);
  assert.equal(status(gone), "closed");
  assert.equal(status(jobIdOf(sourceId, 1)!), "open");
});

test("no answer from the network is retried within half an hour, not backed off for hours", async () => {
  const { sourceId } = await board("flaky", [gh(1, "Engineer", "Remote", "<p>x</p>")]);
  const src = () => get<any>("SELECT * FROM job_sources WHERE id=?", sourceId);
  for (let i = 0; i < 7; i++) applyFetch(src(), { status: "error", postings: [], complete: false, httpStatus: 0, error: "fetch failed" });
  assert.ok(Date.parse(src().next_fetch_at) - Date.now() <= 34 * 60_000);
  applyFetch(src(), { status: "error", postings: [], complete: false, httpStatus: 503, error: "HTTP 503" });
  assert.ok(Date.parse(src().next_fetch_at) - Date.now() > 60 * 60_000); // a server that keeps failing still backs off
});

test("crawler feeds: list-then-detail systems defer postings whose details were not fetched yet", () => {
  const page = { totalFound: 3, content: [1, 2, 3].map((i) => ({ id: String(i), name: `Role ${i}`, company: { identifier: "Acme", name: "Acme" }, location: { city: "Pune", country: "in" } })) };
  const out = fromFeed("smartrecruiters", "Acme", [page], { "1": { jobAd: { sections: { jobDescription: { title: "About", text: "<p>Build things</p>" } } } } }, new Set(["2"]));
  assert.equal(out.length, 3);
  assert.match(out[0]!.jd_html ?? "", /Build things/);
  assert.equal((out[1] as any).__defer, undefined);            // already stored: only seen again
  assert.equal((out[2] as any).__defer, true);                 // new and without details: next visit
  assert.equal(fromFeed("lever", "eu:acme", [[{ id: "a", text: "Dev", categories: {} }]], {}, new Set())[0]!.canonical_url, "https://jobs.lever.co/acme/a");
});

test("before applying, the employer's own system says whether the posting is still listed", async () => {
  const { sourceId } = await board("recheck", [gh(7, "Designer", "Remote", "<p>x</p>")]);
  assert.equal(await postingListed("https://job-boards.greenhouse.io/recheck/jobs/7"), true);
  assert.equal(await postingListed("https://job-boards.greenhouse.io/recheck/jobs/8"), false);
  assert.equal(await postingListed("https://careers.example.com/jobs/7"), null);       // unknown system: cannot tell, so do not block
  const id = jobIdOf(sourceId, 7)!; markClosed(id);
  assert.equal(status(id), "closed");
});

const py = path.resolve(import.meta.dirname, "../crawler/.venv/bin/python");
test("crawler: board addresses become tokens, and look-alikes are ignored", { skip: !existsSync(py) && "crawler not installed" }, () => {
  const code = `
import json
from hs_crawler.vendors import VENDORS as V
t = lambda v, s: sorted(V[v].tokens(s))
print(json.dumps({
 "gh": t("greenhouse", 'https://boards.greenhouse.io/acme/jobs/1 https://job-boards.greenhouse.io/Beta-Co https://boards.greenhouse.io/embed/job_board?for=gamma&x=1 https://boards.greenhouse.io/embed/'),
 "lever": t("lever", 'https://jobs.lever.co/acme/123 https://jobs.eu.lever.co/beta'),
 "wd": t("workday", 'https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/x https://beta.wd1.myworkdayjobs.com/External https://acme.wd5.myworkdayjobs.com/wday/cxs'),
 "sr": t("smartrecruiters", 'https://jobs.smartrecruiters.com/AcmeCorp/744 https://careers.smartrecruiters.com/BetaInc'),
 "rec": t("recruitee", 'https://acme.recruitee.com/o/dev https://www.recruitee.com/pricing'),
 "check": [V["greenhouse"].check("x", {"jobs": []}), V["greenhouse"].check("acme-labs", {"jobs": [{"company_name": ""}]}), V["smartrecruiters"].check("x", {"totalFound": 0, "content": []})],
}))`;
  const r = spawnSync(py, ["-c", code], { cwd: path.resolve(import.meta.dirname, "../crawler"), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout);
  assert.deepEqual(o.gh, ["acme", "beta-co", "gamma"]);
  assert.deepEqual(o.lever, ["acme", "eu:beta"]);
  assert.deepEqual(o.wd, ["acme|wd5|Careers", "beta|wd1|External"]);
  assert.deepEqual(o.sr, ["AcmeCorp", "BetaInc"]);
  assert.deepEqual(o.rec, ["acme"]);
  assert.deepEqual(o.check, [null, { name: "Acme Labs", jobs: 1 }, null]);
});
