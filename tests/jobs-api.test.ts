import { app, mock, client, signedIn } from "./helpers.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { board, boards, gh, jobIdOf, requests } from "./jobs-helpers.ts";
import { all, get, run } from "../server/lib/db.ts";
import { runIngestPass, runLlmEnrichPass } from "../server/areas/jobs/ingest.ts";
import { saveProfile } from "../server/lib/profile.ts";
import { runDigest, onJobEvent } from "../server/areas/jobs/matching.ts";
import { searchJobs, getUserJob, getJob, setMatchStatus } from "../server/areas/jobs/public.ts";
void app; void client;

const BACKEND = `<h3>About the role</h3><p>You will build APIs.</p><h3>Requirements</h3><ul><li>5+ years of experience with Python and PostgreSQL</li><li>Kubernetes and AWS</li><li>Bachelor's degree in Computer Science</li></ul><h3>Nice to have</h3><ul><li>Kafka</li></ul><p>Visa sponsorship is available. This role is hybrid, 3 days a week in office.</p><p>The base salary range is $150,000 - $190,000 per year.</p>`;
const NURSE = `<p>Registered Nurse for our ICU. Requirements: BLS and ACLS certification, 2+ years of experience in critical care. Associate's degree in nursing.</p>`;

test("ingest: upsert, enrich, posted_at vs first_seen_at, ETag 304, dedupe across pages, close after 2 misses, backoff", async () => {
  const { sourceId, stats } = await board("acme", [
    gh(1, "Senior Backend Engineer", "Berlin, Germany", BACKEND, { postedDaysAgo: 2 }),
    gh(2, "Registered Nurse - ICU", "Austin, TX", NURSE),
    gh(3, "Account Executive", "Remote - US", "<p>Sell SaaS to enterprises. 3+ years of B2B sales.</p>", { postedDaysAgo: 1, pay: [90000, 120000] }),
  ], { name: "Acme", domain: "acme.example", industry: "software" });
  assert.equal(stats.added, 3); assert.equal(stats.ok, 1);
  const be = get<any>("SELECT * FROM job_postings WHERE id=?", jobIdOf(sourceId, 1));
  assert.equal(be.enrich_status, "done"); assert.equal(be.enrich_source, "rules");
  assert.equal(be.role_id, "01-02-01"); assert.equal(be.seniority, "senior"); assert.equal(be.remote_mode, "hybrid");
  assert.equal(be.years_min, 5); assert.equal(be.education_level, "bachelor"); assert.equal(be.offers_sponsorship, 1);
  assert.equal(be.salary_min_minor, 15_000_000); assert.equal(be.salary_interval, "year"); assert.equal(be.salary_currency, "USD");
  assert.deepEqual(JSON.parse(be.skills_preferred), ["Kafka"]);
  assert.ok(JSON.parse(be.loc_tokens).includes("berlin-de"));
  assert.notEqual(be.posted_at, be.first_seen_at, "employer date kept apart from when we first saw it");
  const nurse = get<any>("SELECT * FROM job_postings WHERE id=?", jobIdOf(sourceId, 2));
  assert.equal(nurse.posted_at, null); assert.ok(nurse.first_seen_at);
  assert.equal(nurse.role_id, "11-01-01"); assert.equal(nurse.education_level, "associate");
  const ae = get<any>("SELECT * FROM job_postings WHERE id=?", jobIdOf(sourceId, 3));
  assert.equal(ae.salary_max_minor, 12_000_000, "Greenhouse pay ranges"); assert.equal(ae.remote_mode, "remote");
  // Polite headers: an unchanged board answers 304 and nothing is rewritten.
  const r2 = await runIngestPass({ sourceIds: [sourceId] });
  assert.equal(r2.notModified, 1); assert.equal(r2.added, 0);
  assert.ok(requests.every((u) => !u.includes("acme") || u.includes("content=true")));
  // The same posting on a second page (same company + title + location) is one record.
  const dup = await board("acme-eu", [gh(77, "Senior Backend Engineer", "Berlin, Germany", BACKEND)], { name: "Acme", domain: "acme.example" });
  assert.equal(dup.stats.added, 0);
  assert.equal(jobIdOf(dup.sourceId, 77), jobIdOf(sourceId, 1));
  assert.equal(get<any>("SELECT COUNT(*) n FROM job_sightings WHERE job_id=?", jobIdOf(sourceId, 1)).n, 2);
  // A posting gone from its page: still open after one miss, closed after two (when no other page lists it).
  boards.acme!.body.jobs = boards.acme!.body.jobs.filter((j: any) => j.id !== 2);
  await runIngestPass({ sourceIds: [sourceId] });
  assert.equal(get<any>("SELECT status FROM job_postings WHERE id=?", jobIdOf(sourceId, 2)).status, "open");
  boards.acme!.body = { jobs: [...boards.acme!.body.jobs] }; boards.acme!.etag = '"v3"';
  await runIngestPass({ sourceIds: [sourceId] });
  const closed = get<any>("SELECT status, closed_at FROM job_postings WHERE id=?", jobIdOf(sourceId, 2));
  assert.equal(closed.status, "closed"); assert.ok(closed.closed_at);
  // Errors back off and are retried later; the board keeps its jobs.
  boards.acme!.status = 503;
  await runIngestPass({ sourceIds: [sourceId] });
  const src = get<any>("SELECT * FROM job_sources WHERE id=?", sourceId);
  assert.equal(src.status, "failing"); assert.equal(src.fail_count, 1); assert.ok(Date.parse(src.next_fetch_at) > Date.now() + 5 * 60_000);
  boards.acme!.status = 200; boards.acme!.etag = '"v4"';
  await runIngestPass({ sourceIds: [sourceId] });
  assert.equal(get<any>("SELECT status, fail_count FROM job_sources WHERE id=?", sourceId).status, "active");
});

test("LLM fills only what the rules could not (MODELS.fast, structured)", async () => {
  process.env.JOBS_LLM_ENRICH = "1";
  mock.handler = (r) => r.messages.some((m: any) => typeof m.content === "string" && m.content.includes("You classify job postings"))
    ? { content: JSON.stringify({ role_id: "08-01-01", seniority: "mid", skills_required: ["Excel", "Not In Posting"], skills_preferred: [] }) } : null;
  const { sourceId } = await board("odd", [gh(5, "Wrangler of Things", "Paris, France", "<p>We need someone organised who knows Excel and spreadsheets and can run our office day to day. ".repeat(8) + "</p>")]);
  const id = jobIdOf(sourceId, 5)!;
  assert.equal(get<any>("SELECT enrich_status FROM job_postings WHERE id=?", id).enrich_status, "in_progress");
  const n = await runLlmEnrichPass();
  assert.ok(n >= 1);
  const j = get<any>("SELECT * FROM job_postings WHERE id=?", id);
  assert.equal(j.enrich_status, "done"); assert.equal(j.enrich_source, "rules+llm");
  assert.equal(j.role_id, "08-01-01"); assert.equal(j.seniority, "mid");
  assert.ok(!JSON.parse(j.skills_required).includes("Not In Posting"), "skills the posting never mentions are dropped");
  const call = mock.calls.find((c) => c.messages.some((m: any) => typeof m.content === "string" && m.content.includes("You classify job postings")))!;
  assert.equal(call.model, "anthropic/claude-haiku-5.5");
  mock.handler = null; process.env.JOBS_LLM_ENRICH = "0";
});

test("settings: derived from profile, wizard save, role floor, overrides", async () => {
  const { c, userId } = await signedIn();
  saveProfile(userId, { sections: [], sectionsCount: {}, data: { "user-profile-personal-information-job-title_0": "Senior Backend Engineer", "user-profile-personal-information-city_0": "Berlin", "user-profile-personal-information-country_0": "Germany", "user-profile-work-experience-job-title_0": "Backend Engineer", "user-profile-work-experience-from-date_0": "2019-01", "user-profile-work-experience-to-date_0": "Present", "user-profile-skill-values_0": ["Python", "PostgreSQL", "Kubernetes"] } });
  const g = await c.get("/api/job-autopilot/settings");
  assert.equal(g.onboarded, false);
  assert.deepEqual(g.settings.roles, ["01-02-01"]);
  assert.equal(g.settings.locations[0].value, "berlin-de");
  assert.ok(g.settings.derived_fields.includes("roles") && g.settings.derived_fields.includes("locations"));
  assert.ok(g.query.location.includes("berlin-de"));
  // Wizard save: settings diff + enabled + onboarding_step done + filters.
  const put = await c.put("/api/job-autopilot/settings", { enabled: true, onboarding_step: "done", profile_skills: ["aws", "AWS", "k8s"], filters: { role: ["01-02-01", "01-02-02"], seniority: ["senior"], remote: ["remote", "hybrid"], max_age_days: 30 } });
  assert.equal(put.settings.onboarding_step, "done");
  assert.deepEqual(put.settings.profile_skills, ["AWS", "Kubernetes"], "deduplicated case-insensitively, canonical names");
  assert.deepEqual(put.query.role, ["01-02-01", "01-02-02"]); assert.equal(put.query.max_age_days, 30);
  assert.ok(put.settings.user_overrides.includes("roles"), "editing a derived field makes it the user's");
  const floor = await c.put("/api/job-autopilot/settings", { roles: [], filters: { role: [], role_family_group: [] } });
  assert.equal(floor.status, false); assert.match(floor.message, /at least one role/);
  assert.deepEqual(floor.settings.filters.role, ["01-02-01", "01-02-02"]);
  const bad = await c.req("PUT", "/api/job-autopilot/settings", { seniority_levels: "senior" });
  assert.equal(bad.status, 400);
});

test("board: jobs, counts, facets, detail + why, statuses, saved filter, dismissed hidden", async () => {
  const { c, userId } = await signedIn();
  await c.put("/api/job-autopilot/settings", { onboarding_step: "done", profile_skills: ["Python", "Postgres", "Kubernetes", "AWS"], locations: [{ raw: "Berlin, Germany", value: "berlin-de" }], filters: { role: ["01-02-01"], seniority: ["senior"], max_age_days: 90 } });
  const list = await c.get("/api/job-autopilot/jobs?role=01-02-01&seniority=senior&location=berlin-de&max_age_days=90&no_prefs=all&sort=match&limit=30&offset=0");
  assert.ok(list.counts.total >= 1);
  const top = list.jobs[0];
  assert.equal(top.title, "Senior Backend Engineer");
  assert.ok(top.match_score >= 90, `score ${top.match_score}`); assert.equal(top.match_band, "excellent");
  assert.equal(top.match_exact.role, true); assert.equal(top.match_exact.location, true);
  assert.ok(Array.isArray(top.skills) && top.skills.length <= 6);
  const nurseRole = await c.get("/api/job-autopilot/jobs?role=11-01-01&max_age_days=90");
  assert.ok(nurseRole.jobs.every((j: any) => j.title !== "Senior Backend Engineer"));
  const paged = await c.get("/api/job-autopilot/jobs?max_age_days=90&limit=1&offset=1&include_counts=false");
  assert.deepEqual(Object.keys(paged.counts), ["total"]);
  const f = await c.get("/api/job-autopilot/job-facets?max_age_days=90&dims=remote,seniority,employment_type,source");
  assert.ok(f.facets.remote.some((x: any) => x.value === "hybrid"));
  assert.ok(f.facets.source.some((x: any) => x.value === "greenhouse" && x.label === "Greenhouse"));
  const d = await c.get(`/api/job-autopilot/job-detail?job_id=${top.job_id}`);
  assert.equal(d.why.passed, true); assert.ok(d.why.breakdown.points_available > 0);
  assert.deepEqual(d.why.filters.map((x: any) => x.key), ["role", "level", "workplace", "salary", "age", "blocklist"]);
  assert.deepEqual(d.why.quality.map((x: any) => x.key), ["detail", "skill_overlap"]);
  assert.ok(d.job.jd_html.includes("<li>")); assert.deepEqual(d.job.skills_preferred, ["Kafka"]);
  assert.equal(d.job.ats_label, "Greenhouse");
  // Save → listed under status=saved; Pass → hidden from the feed.
  const s = await c.post("/api/job-autopilot/job-status", { job_id: top.job_id, status: "saved" });
  assert.ok(s.match_id); assert.ok(typeof s.match_score === "number");
  const saved = await c.get("/api/job-autopilot/jobs?status=saved&max_age_days=90");
  assert.deepEqual(saved.jobs.map((j: any) => j.job_id), [top.job_id]);
  await c.post("/api/job-autopilot/match-status", { match_id: s.match_id, status: "dismissed" });
  const after = await c.get("/api/job-autopilot/jobs?max_age_days=90");
  assert.ok(!after.jobs.some((j: any) => j.job_id === top.job_id));
  // Public module for other areas.
  assert.equal(getJob(top.job_id).title, "Senior Backend Engineer");
  assert.equal(getUserJob(userId, top.job_id).match_status, "dismissed");
  setMatchStatus(userId, top.job_id, "seen");
  assert.ok(searchJobs(userId, { q: "postgresql", max_age_days: 90 }).jobs.some((j) => j.job_id === top.job_id));
  // Keyword search and exclusions use the full-text index.
  assert.equal((await c.get("/api/job-autopilot/jobs?q=kubernetes%20kafka&max_age_days=90")).counts.total, 1);
  assert.ok(!(await c.get("/api/job-autopilot/jobs?exclude_q=kafka&max_age_days=90")).jobs.some((j: any) => j.job_id === top.job_id));
  // Catalogs.
  const roles = await c.get("/api/job-autopilot/roles");
  assert.ok(roles.categories.length >= 15 && roles.categories[0].groups[0].roles[0].role_id.match(/^\d{2}-\d{2}-\d{2}$/));
  const loc = await c.get("/api/job-autopilot/locations?limit=12&q=ber");
  assert.ok(loc.localities.some((l: any) => l.value === "berlin-de" && l.country === "DE"));
  const empty = await c.get("/api/job-autopilot/locations?limit=12");
  assert.ok(empty.countries.some((x: any) => x.value === "us"), "only places with live jobs");
  assert.equal((await c.req("GET", "/api/job-autopilot/job-detail?job_id=nope")).status, 404);
});

test("matching pipeline: instant alerts ≥ threshold, activity, lanes, near misses, events", async () => {
  const { c, userId } = await signedIn();
  await c.put("/api/job-autopilot/settings", { onboarding_step: "done", profile_skills: ["Python", "PostgreSQL", "Kubernetes", "AWS"], locations: [{ raw: "Berlin", value: "berlin-de" }], filters: { role: ["01-02-01"], seniority: ["senior"] } });
  const lane = (await c.post("/api/job-autopilot/lanes", { name: "Backend — Berlin", min_band: "good", roles: ["01-02-01"], locations: ["berlin-de"] })).lane;
  assert.equal(lane.min_score, 65);
  const events: any[] = []; onJobEvent((e) => { if (e.userId === userId) events.push(e); });
  await board("globex", [gh(10, "Senior Backend Engineer, Payments", "Berlin, Germany", BACKEND, { postedDaysAgo: 0 })], { name: "Globex", domain: "globex.example" });
  const n = all<any>("SELECT * FROM notifications WHERE user_id=? AND kind='job_match'", userId);
  assert.equal(n.length, 1); assert.match(n[0].title, /^New match · Globex$/); assert.match(n[0].link, /^\/dashboard\/jobs\?job=jp_/);
  assert.ok(events.some((e) => e.type === "new_match" && e.laneId === null) && events.some((e) => e.laneId === lane.id));
  const act = await c.get("/api/job-autopilot/activity?filter=matched");
  assert.ok(act.events.some((e: any) => e.kind === "new_match" && e.payload.company === "Globex"));
  assert.ok(act.events.some((e: any) => e.lane_id === lane.id));
  const lm = all<any>("SELECT * FROM job_lane_matches WHERE lane_id=?", lane.id);
  assert.equal(lm.length, 1); assert.equal(lm[0].cleared, 1);
  // Re-ingesting the same posting never alerts twice.
  boards.globex!.etag = '"again"';
  await runIngestPass({ sourceIds: [get<any>("SELECT id FROM job_sources WHERE token='globex'").id] });
  assert.equal(all<any>("SELECT * FROM notifications WHERE user_id=? AND kind='job_match'", userId).length, 1);
  // Status strip, pause/resume.
  const st = await c.get("/api/job-autopilot/status");
  assert.equal(st.state, "running"); assert.ok(st.matched_today >= 1); assert.equal(st.lanes_active, 1);
  await c.post("/api/job-autopilot/pause"); assert.equal((await c.get("/api/job-autopilot/status")).state, "paused");
  await board("initech", [gh(11, "Senior Backend Engineer", "Berlin, Germany", BACKEND, { postedDaysAgo: 0 })], { name: "Initech", domain: "initech.example" });
  assert.equal(all<any>("SELECT * FROM notifications WHERE user_id=? AND kind='job_match'", userId).length, 1, "paused: no new matching");
  await c.post("/api/job-autopilot/resume");
  const all2 = await c.get("/api/job-autopilot/activity");
  assert.ok(all2.events.some((e: any) => e.kind === "autopilot_paused") && all2.events.some((e: any) => e.kind === "autopilot_resumed") && all2.events.some((e: any) => e.kind === "lane_created"));
  // Daily digest (email is logged when no provider is configured).
  assert.equal(await runDigest({ force: true, userId }), 1);
  assert.ok(get<any>("SELECT digest_last_sent_on FROM job_settings WHERE user_id=?", userId).digest_last_sent_on);
});

test("lanes: CRUD, live preview, 10-lane limit", async () => {
  const { c } = await signedIn();
  await c.put("/api/job-autopilot/settings", { onboarding_step: "done", profile_skills: ["Python"], filters: { role: ["01-02-01"] } });
  const pre = await c.post("/api/job-autopilot/lanes/preview", { name: "x", min_band: "stretch", roles: ["01-02-01"] });
  assert.ok(pre.would_match >= 1 && pre.jobs[0].cleared === true && typeof pre.per_day.low === "number");
  const strict = await c.post("/api/job-autopilot/lanes/preview", { name: "x", min_band: "excellent", roles: ["01-02-01"], salary_floor_minor: 99_000_000_00 });
  assert.equal(strict.would_match, 0);
  const l = (await c.post("/api/job-autopilot/lanes", { name: "Remote backend", workplace: ["remote"], roles: ["01-02-01"] })).lane;
  assert.equal(l.min_band, "strong");
  const p = (await c.patch(`/api/job-autopilot/lanes/${l.id}`, { enabled: false })).lane;
  assert.equal(p.enabled, false); assert.ok(p.paused_at);
  assert.ok((await c.get(`/api/job-autopilot/lanes/${l.id}/preview`)).jobs);
  for (let i = 0; i < 9; i++) await c.post("/api/job-autopilot/lanes", { name: `Lane ${i}` });
  const over = await c.req("POST", "/api/job-autopilot/lanes", { name: "Eleventh" });
  assert.equal(over.status, 409);
  await c.del(`/api/job-autopilot/lanes/${l.id}`);
  assert.equal((await c.get("/api/job-autopilot/lanes")).lanes.length, 9);
  assert.equal((await c.req("GET", `/api/job-autopilot/lanes/${l.id}`)).status, 404);
});

test("add a link (posting) and a careers page (reviewed by a person)", async () => {
  const { c, userId } = await signedIn();
  boards.linkco = { body: { jobs: [{ ...gh(777, "Data Analyst", "London, United Kingdom", "<p>SQL, Tableau and Python. 2+ years of experience.</p>"), company_name: "LinkCo" }] } };
  const r = await c.post("/api/job-autopilot/job-links", { url: "https://boards.greenhouse.io/linkco/jobs/777" });
  assert.equal(r.status, "indexed"); assert.ok(r.job_id);
  const j = get<any>("SELECT * FROM job_postings WHERE id=?", r.job_id);
  assert.equal(j.company_name, "LinkCo"); assert.equal(j.role_id, "02-04-01"); assert.equal(j.enrich_status, "done");
  assert.equal(get<any>("SELECT status FROM job_sources WHERE id=?", j.source_id).status, "link_only", "not on the 5-minute cycle until reviewed");
  assert.equal((await c.post("/api/job-autopilot/job-links", { url: "https://boards.greenhouse.io/linkco/jobs/777" })).job_id, r.job_id, "idempotent");
  assert.equal((await c.post("/api/job-autopilot/job-links", { url: "https://www.indeed.com/viewjob?jk=1" })).status, "unsupported");
  const cp = await c.post("/api/job-autopilot/career-pages", { url: "https://jobs.lever.co/newco" });
  assert.equal(cp.status, "pending_review");
  assert.equal((await c.req("GET", "/api/job-autopilot/admin/career-pages")).status, 403);
  run("UPDATE users SET role='admin' WHERE id=?", userId);
  const pending = await c.get("/api/job-autopilot/admin/career-pages");
  assert.ok(pending.requests.some((x: any) => x.id === cp.id));
  await c.post(`/api/job-autopilot/admin/career-pages/${cp.id}`, { action: "approve" });
  assert.equal(get<any>("SELECT status FROM job_sources WHERE vendor='lever' AND token='newco'").status, "active");
  assert.ok(get<any>("SELECT * FROM notifications WHERE user_id=? AND kind='careers_page'", userId), "the submitter is told");
});

test("tailor / apply degrade clearly until those areas exist", async () => {
  const { c } = await signedIn();
  const jobId = get<any>("SELECT id FROM job_postings WHERE status='open' LIMIT 1").id;
  const caps = await c.get("/api/job-autopilot/capabilities");
  assert.equal(typeof caps.tailor, "boolean");
  if (!existsSync(path.join(import.meta.dirname, "../server/areas/documents/public.ts"))) {
    const r = await c.req("POST", "/api/job-autopilot/tailor", { job_id: jobId });
    assert.equal(r.status, 501); assert.equal(r.data.code, "not_available");
  }
  if (!existsSync(path.join(import.meta.dirname, "../server/areas/apply/public.ts"))) assert.equal((await c.req("POST", "/api/job-autopilot/apply", { job_id: jobId })).status, 501);
  const applied = await c.post("/api/job-autopilot/job-applied", { job_id: jobId });
  assert.equal(applied.ok, true);
  assert.equal((await c.get(`/api/job-autopilot/job-detail?job_id=${jobId}`)).job.match_status, "applied");
});
