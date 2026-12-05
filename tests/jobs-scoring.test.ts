import { app, mock, client, signedIn } from "./helpers.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mk } from "./jobs-helpers.ts";
import { band, clampScore, scoreJob, WEIGHTS, type UserProfileCtx } from "../server/areas/jobs/scoring.ts";
import { compile, passes, exactHits, DEFAULT_QUERY, queryFromParams, queryDiff, activeFilterCount, normalizeQuery, type BoardQuery, type Rules } from "../server/areas/jobs/query.ts";
import { sortRows, type Scored } from "../server/areas/jobs/matching.ts";
import { settingsToQuery, type Settings } from "../server/areas/jobs/settings.ts";
import { skillKey } from "../server/areas/jobs/skills.ts";
void app; void mock; void client; void signedIn;

const R: Rules = { blocklist: new Set(), disabledStyles: new Set(), hideNoSponsorship: false };
const Q = (p: Partial<BoardQuery>) => normalizeQuery({ ...DEFAULT_QUERY, ...p } as BoardQuery);
const U = (p: Partial<UserProfileCtx> & { skills?: string[] } = {}): UserProfileCtx => {
  const skills = p.skills ?? [];
  return { skillKeys: new Set(skills.map(skillKey)), skillNames: new Map(), years: p.years ?? null, salaryFloor: p.salaryFloor ?? null, styles: p.styles ?? new Set() };
};

test("bands and clamping: 90/89 · 78/77 · 65/64 · 120 → 100", () => {
  assert.equal(band(90), "excellent"); assert.equal(band(89), "strong");
  assert.equal(band(78), "strong"); assert.equal(band(77), "good");
  assert.equal(band(65), "good"); assert.equal(band(64), "stretch");
  assert.equal(clampScore(120), 100); assert.equal(clampScore(-4), 0); assert.equal(clampScore(89.5), 90);
  assert.equal(Object.values(WEIGHTS).reduce((a, b) => a + b, 0), 105);
});

test("four components; perfect fit scores 100; related roles rank lower", () => {
  const q = Q({ role: ["01-02-01"], seniority: ["senior"], location: ["berlin-de"] });
  const c = compile(q, R);
  const u = U({ skills: ["python", "postgres", "k8s"], years: 6 });
  const perfect = scoreJob(mk({ role_id: "01-02-01", seniority: "senior", years_min: 5, skills: ["Python", "PostgreSQL", "Kubernetes"] }), c, u);
  assert.equal(perfect.score, 100);
  assert.equal(perfect.band, "excellent");
  assert.deepEqual(new Set(perfect.factors.map((f) => f.component)), new Set(["skills", "experience", "location", "preferences"]));
  const related = scoreJob(mk({ role_id: "01-02-02", seniority: "senior", years_min: 5, skills: ["Python", "PostgreSQL", "Kubernetes"] }), c, u);
  assert.ok(related.score! < perfect.score!, "same group, different role scores lower");
  assert.equal(related.factors.find((f) => f.key === "role")!.points, 14);
  const oneLevel = scoreJob(mk({ role_id: "01-02-01", seniority: "staff", years_min: 5, skills: ["Python", "PostgreSQL", "Kubernetes"] }), c, u);
  assert.equal(oneLevel.factors.find((f) => f.key === "experience")!.points, 12, "level one step (9) averaged with years (15)");
});

test("unstated factors score 0 when you set a preference; no preference means not counted", () => {
  const c = compile(Q({ role: ["01-02-01"], location: ["berlin-de"] }), R);
  const u = U({ skills: ["python"] });
  const stated = scoreJob(mk({ skills: ["Python"] }), c, u);
  const silent = scoreJob(mk({ skills: ["Python"], tokens: [], locations: [], remote_mode: "unknown" }), c, u);
  const loc = silent.factors.find((f) => f.key === "location")!;
  assert.equal(loc.status, "unstated"); assert.equal(loc.points, 0);
  assert.equal(silent.points_available, stated.points_available, "an unstated factor still counts in the denominator");
  assert.ok(silent.score! < stated.score!, "a posting that publishes the detail and matches ranks above one that says nothing");
  // No salary floor, no industries: those factors are left out of both earned and available.
  assert.equal(stated.factors.find((f) => f.key === "salary")!.status, "no_pref");
  assert.ok(!stated.points_available || stated.points_available === WEIGHTS.skills + WEIGHTS.role + WEIGHTS.location + WEIGHTS.freshness);
  // Freshness alone never makes a score.
  const none = scoreJob(mk({}), compile(Q({}), R), U());
  assert.equal(none.score, null); assert.equal(none.points_available, 0);
});

test("skills coverage is synonym-aware and capped at six must-haves; nice-to-haves count half", () => {
  const c = compile(Q({ role: ["01-02-01"] }), R);
  const many = ["Python", "Go", "Rust", "Java", "SQL", "AWS", "Docker", "Kubernetes", "Terraform", "Kafka"];
  const r6 = scoreJob(mk({ skills: many }), c, U({ skills: ["python", "golang", "rust", "java", "sql", "amazon web services"] }));
  assert.equal(r6.factors.find((f) => f.key === "skills")!.points, 40);
  const half = scoreJob(mk({ skills: ["Python"], pref: ["Kafka"] }), c, U({ skills: ["kafka"] }));
  assert.equal(half.factors.find((f) => f.key === "skills")!.points, Math.round((40 * 0.5 / 1.5) * 10) / 10);
});

test("filters: OR within a dim, AND across; unstated passes unless required; remote qualifies anywhere", () => {
  const q = Q({ seniority: ["senior", "staff"], remote: ["remote", "hybrid"], location: ["berlin-de"] });
  const c = compile(q, R);
  assert.ok(passes(mk({ seniority: "staff", remote_mode: "hybrid" }), c, R));
  assert.ok(!passes(mk({ seniority: "mid", remote_mode: "hybrid" }), c, R), "AND across dims");
  assert.ok(passes(mk({ seniority: null, remote_mode: "hybrid" }), c, R), "no level stated passes by default");
  assert.ok(!passes(mk({ seniority: null, remote_mode: "hybrid" }), compile({ ...q, require_stated: ["level"] }, R), R));
  assert.ok(passes(mk({ seniority: "senior", remote_mode: "remote", tokens: ["us"] }), c, R), "remote roles qualify wherever they are based");
  assert.ok(!passes(mk({ seniority: "senior", remote_mode: "hybrid", tokens: ["fr", "paris-fr"] }), c, R));
  assert.ok(passes(mk({ seniority: "senior", remote_mode: "unknown", tokens: [], locations: [] }), c, R), "no location stated passes unless required");
  assert.ok(!passes(mk({ seniority: "senior", remote_mode: "unknown", tokens: [], locations: [] }), compile({ ...q, require_stated: ["location"] }, R), R));
});

test("filters: salary annualised, education, years, sponsorship, clearance, age, blocklist, work styles", () => {
  const pay = compile(Q({ salary_min_minor: 10_000_000 }), R);
  assert.ok(passes(mk({ annual_usd: 12_000_000 }), pay, R));
  assert.ok(!passes(mk({ annual_usd: 8_000_000 }), pay, R));
  assert.ok(passes(mk({ annual_usd: null }), pay, R), "no pay published still shown");
  assert.ok(!passes(mk({ annual_usd: null }), compile(Q({ salary_min_minor: 10_000_000, require_stated: ["salary"] }), R), R));
  const edu = compile(Q({ education_max: "bachelor" }), R);
  assert.ok(passes(mk({ education_level: "bachelor" }), edu, R)); assert.ok(!passes(mk({ education_level: "master" }), edu, R));
  const yrs = compile(Q({ max_years: 3 }), R);
  assert.ok(passes(mk({ years_min: 3 }), yrs, R)); assert.ok(!passes(mk({ years_min: 5 }), yrs, R));
  const sp = compile(Q({ sponsorship: true, hide_clearance: true }), R);
  assert.ok(passes(mk({ offers_sponsorship: true }), sp, R)); assert.ok(!passes(mk({ offers_sponsorship: null }), sp, R));
  assert.ok(!passes(mk({ offers_sponsorship: true, requires_clearance: true }), sp, R));
  const age = compile(Q({ max_age_days: 7 }), R);
  assert.ok(passes(mk({ time_ms: Date.now() - 2 * 86_400_000 }), age, R)); assert.ok(!passes(mk({ time_ms: Date.now() - 9 * 86_400_000 }), age, R));
  assert.ok(!passes(mk({ dated: false }), compile(Q({ require_stated: ["date"] }), R), R), "undated hidden when a posting date is required");
  const rules: Rules = { blocklist: new Set(["acme"]), disabledStyles: new Set(["onsite"]), hideNoSponsorship: true };
  const c = compile(Q({}), rules);
  assert.ok(!passes(mk({ company_name: "Acme" }), c, rules), "blocklist hides everywhere");
  assert.ok(!passes(mk({ company_name: "Globex", remote_mode: "onsite" }), c, rules), "a work style turned off removes those jobs");
  assert.ok(!passes(mk({ company_name: "Globex", remote_mode: "remote", offers_sponsorship: false }), c, rules));
  assert.ok(passes(mk({ company_name: "Globex", remote_mode: "remote" }), c, rules));
  const role = compile(Q({ role: ["01-02-01"] }), R);
  assert.ok(passes(mk({ role_id: "01-02-03" }), role, R), "related roles (same group) still appear");
  assert.ok(!passes(mk({ role_id: "05-01-01" }), role, R));
  assert.ok(!passes(mk({ role_id: null }), role, R), "a job we could not classify is excluded once you pick a role");
});

test("match_exact and sort 'match': exact filter hits first, then score, then newest", () => {
  const q = Q({ role: ["01-02-01"], remote: ["remote"], seniority: ["senior"] });
  const c = compile(q, R); const u = U();
  const a = mk({ id: "a", role_id: "01-02-01", remote_mode: "remote", seniority: "senior" });
  const b = mk({ id: "b", role_id: "01-02-01", remote_mode: "unknown", seniority: "senior" });
  const cc = mk({ id: "c", role_id: "01-02-02", remote_mode: "unknown", seniority: null, time_ms: Date.now() });
  assert.deepEqual(exactHits(a, c), { location: false, workplace: true, level: true, role: true, job_type: false, industry: false, experience: false, education: false, sponsorship: false, clearance: false, salary: false });
  const rows: Scored[] = [cc, b, a].map((j) => { const s = scoreJob(j, c, u); const exact = exactHits(j, c); return { j, s, exact, hits: Object.values(exact).filter(Boolean).length }; });
  sortRows(rows, "match"); assert.deepEqual(rows.map((r) => r.j.id), ["a", "b", "c"]);
  sortRows(rows, "newest"); assert.equal(rows[0]!.j.id, "c");
});

test("query params, diff, active count, settings → query", () => {
  const q = queryFromParams({ role: ["01-02-01", "01-02-02"], remote: ["remote", "bogus"], location: ["Berlin"], max_age_days: ["7"], sponsorship: ["true"], q: ["react  node"], company: ["Acme, Inc."] });
  assert.deepEqual(q.role, ["01-02-01", "01-02-02"]); assert.deepEqual(q.remote, ["remote"]); assert.deepEqual(q.location, ["berlin-de"]);
  assert.equal(q.max_age_days, 7); assert.equal(q.sponsorship, true); assert.deepEqual(q.company, ["Acme, Inc."]);
  assert.deepEqual(queryDiff(q, { ...q, location: ["BERLIN-DE"] }), null, "arrays compare case-insensitively for location");
  assert.deepEqual(queryDiff(q, { ...q, seniority: ["senior"] }), { seniority: ["senior"] });
  assert.equal(activeFilterCount({ ...q }), 1 /*remote*/ + 1 /*location*/ + 1 /*age<90*/ + 1 /*sponsorship*/ + 1 /*company*/);
  const s = { roles: ["01-02-01"], role_family_groups: [], seniority_levels: ["senior"], locations: [{ raw: "Berlin, Germany" }], remote_ok: true, hybrid_ok: true, onsite_ok: false, max_job_age_days: 200, industries: ["AI"], company_blocklist: ["Globex", { name: "Initech" }], salary_floor_minor: null, filters: { seniority: ["staff"] } } as unknown as Settings;
  const sq = settingsToQuery(s);
  assert.deepEqual(sq.remote, ["remote", "hybrid"]); assert.equal(sq.max_age_days, 90); assert.deepEqual(sq.seniority, ["staff"], "filters override fields");
  assert.deepEqual(sq.exclude_company, ["Globex", "Initech"]); assert.deepEqual(sq.industry, ["ai"]);
  assert.ok(sq.location.includes("berlin-de")); assert.deepEqual(sq.require_stated, ["location"], "having a location requires it by default");
});

test("fast enough: filter + score 20,000 postings", () => {
  const jobs = Array.from({ length: 20_000 }, (_, i) => mk({ role_id: i % 3 ? "01-02-01" : "05-01-01", seniority: ["mid", "senior", "staff"][i % 3]!, skills: ["Python", "SQL", "AWS", "Docker"].slice(0, (i % 4) + 1), remote_mode: i % 2 ? "remote" : "hybrid" }));
  const c = compile(Q({ role: ["01-02-01"], seniority: ["senior"], location: ["berlin-de"] }), R); const u = U({ skills: ["python", "aws"], years: 5 });
  const t = performance.now(); let n = 0;
  for (const j of jobs) if (passes(j, c, R)) { scoreJob(j, c, u); n++; }
  const ms = performance.now() - t;
  assert.ok(n > 0);
  assert.ok(ms < 1500, `took ${ms.toFixed(0)} ms`);
});
