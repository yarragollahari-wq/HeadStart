import { app, mock, client, signedIn } from "./helpers.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseGreenhouse, parseLever, parseAshby, parseWorkable, parseRecruitee, parseSmartRecruitersList, applySmartRecruitersDetail, parseWorkdayList, applyWorkdayDetail, workdayPostedOn, parseAtsUrl } from "../server/areas/jobs/vendors.ts";
import { enrichRules } from "../server/areas/jobs/enrich.ts";
void app; void mock; void client; void signedIn;

const fx = (f: string) => JSON.parse(readFileSync(path.join(import.meta.dirname, "fixtures/jobs", f), "utf8"));

test("greenhouse: board JSON → postings with escaped HTML decoded, pay, posted date", () => {
  const ps = parseGreenhouse(fx("greenhouse.json"), "figma");
  assert.equal(ps.length, 3);
  const p = ps[0]!;
  assert.equal(p.title, "Account Executive, Enterprise");
  assert.equal(p.external_id, "5426468004");
  assert.deepEqual(p.locations, ["San Francisco, CA • New York, NY • United States"]);
  assert.match(p.posted_at!, /^2025-01-28/);
  assert.equal(p.department, "Sales");
  const e = enrichRules(p);
  assert.ok(e.jd_html!.startsWith("<div") || e.jd_html!.startsWith("<p"), "HTML entities decoded before sanitising");
  assert.ok(!e.jd_html!.includes("&lt;div"));
  assert.equal(e.role_id, "05-01-01"); // Sales › Account Executives › Account Executive
  assert.equal(e.salary_currency, "USD");
  assert.equal(e.salary_interval, "year");
  assert.ok(e.loc_tokens.includes("san-francisco-us") && e.loc_tokens.includes("new-york-us") && e.loc_tokens.includes("us"));
});

test("lever: postings with lists, commitment, workplace type, createdAt", () => {
  const ps = parseLever(fx("lever.json"), "palantir");
  assert.equal(ps.length, 3);
  assert.equal(ps[0]!.employment_hint, "Full-time");
  assert.equal(ps[0]!.remote_hint, "hybrid");
  assert.deepEqual(ps[0]!.locations, ["Singapore, Singapore"]);
  assert.ok(ps[0]!.canonical_url!.startsWith("https://jobs.lever.co/palantir/"));
  assert.ok(ps[0]!.jd_html!.includes("<ul>"));
  const e = enrichRules(ps[0]!);
  assert.equal(e.employment_type, "full_time");
  assert.equal(e.remote_mode, "hybrid");
  assert.ok(e.loc_tokens.includes("sg"));
});

test("ashby: compensation components, secondary locations, workplace type", () => {
  const ps = parseAshby(fx("ashby.json"), "ramp");
  assert.equal(ps.length, 3);
  const p = ps[0]!;
  assert.deepEqual(p.salary, { min: 211400, max: 290600, currency: "USD", interval: "1 year" });
  assert.ok(p.locations.length > 1);
  const e = enrichRules(p);
  assert.equal(e.salary_min_minor, 21_140_000);
  assert.equal(e.salary_max_minor, 29_060_000);
  assert.equal(e.salary_interval, "year");
  assert.equal(e.remote_mode, "hybrid");
  assert.equal(e.employment_type, "full_time");
  assert.ok(e.skills_required.includes("AWS"));
});

test("smartrecruiters: list + detail sections", () => {
  const list = parseSmartRecruitersList(fx("smartrecruiters-list.json"));
  assert.ok(list.length >= 1);
  assert.equal(list[0]!.company_name, "Ubisoft");
  assert.equal(list[0]!.remote_hint, "hybrid");
  const p = applySmartRecruitersDetail(list[0]!, fx("smartrecruiters-detail.json"));
  assert.ok(p.jd_html!.includes("Job Description"));
  const e = enrichRules(p);
  assert.ok(e.loc_tokens.includes("montreal-ca"));
  assert.ok(e.loc_tokens.includes("ca-qc"));
});

test("workable widget and recruitee offers", () => {
  const w = parseWorkable(fx("workable.json"), "huggingface");
  assert.equal(w.length, 3);
  assert.equal(w[0]!.is_remote, true);
  assert.equal(enrichRules(w[0]!).remote_mode, "remote");
  const r = parseRecruitee(fx("recruitee.json"));
  assert.equal(r.length, 2);
  const e = enrichRules(r[0]!);
  assert.equal(e.salary_currency, "EUR");
  assert.equal(e.salary_min_minor, 10_000_000);
  assert.equal(e.education_level, "bachelor");
  assert.ok(e.loc_tokens.includes("nl"));
});

test("workday: list paths, relative posted dates, detail merge", () => {
  const list = parseWorkdayList(fx("workday-list.json"), "nvidia|wd5|NVIDIAExternalCareerSite");
  assert.ok(list.length >= 1);
  assert.equal(list[0]!.posted_at_is_relative, true);
  assert.ok(list[0]!.canonical_url!.startsWith("https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite/job/"));
  const p = applyWorkdayDetail(list[0]!, fx("workday-detail.json"));
  assert.equal(p.posted_at, "2026-11-25");
  assert.equal(p.posted_at_is_relative, false);
  assert.ok(p.locations.includes("Taiwan, Taipei"));
  const now = Date.parse("2026-11-25T10:00:00Z");
  assert.deepEqual(workdayPostedOn("Posted 3 Days Ago", now), { at: "2026-11-22", relative: true });
  assert.deepEqual(workdayPostedOn("Posted Yesterday", now), { at: "2026-11-24", relative: true });
  assert.deepEqual(workdayPostedOn("Posted 30+ Days Ago", now), { at: "2026-10-26", relative: true });
});

test("ATS URL recognition for add-a-link", () => {
  assert.deepEqual(parseAtsUrl("https://boards.greenhouse.io/figma/jobs/5426468004"), { vendor: "greenhouse", token: "figma", postingId: "5426468004" });
  assert.deepEqual(parseAtsUrl("https://job-boards.greenhouse.io/stripe/jobs/123?gh_src=x"), { vendor: "greenhouse", token: "stripe", postingId: "123" });
  assert.deepEqual(parseAtsUrl("https://boards.greenhouse.io/embed/job_app?for=acme&token=99"), { vendor: "greenhouse", token: "acme", postingId: "99" });
  assert.deepEqual(parseAtsUrl("https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply"), { vendor: "lever", token: "palantir", postingId: "6ed76ce8-4156-4b60-b120-403538bd66cd" });
  assert.deepEqual(parseAtsUrl("https://jobs.ashbyhq.com/ramp/34413f8d-26bf-4bbc-8ade-eb309a0e2245"), { vendor: "ashby", token: "ramp", postingId: "34413f8d-26bf-4bbc-8ade-eb309a0e2245" });
  assert.deepEqual(parseAtsUrl("https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/Taiwan-Taipei/Senior_JR1"), { vendor: "workday", token: "nvidia|wd5|NVIDIAExternalCareerSite", postingId: "/job/Taiwan-Taipei/Senior_JR1" });
  assert.deepEqual(parseAtsUrl("https://jobs.lever.co/palantir"), { vendor: "lever", token: "palantir", postingId: null });
  assert.equal(parseAtsUrl("https://www.linkedin.com/jobs/view/123"), null);
  assert.equal(parseAtsUrl("not a url"), null);
});
