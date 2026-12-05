/** Test helpers for the apply area. Import after ./helpers.ts. No network: fixtures are served from a local server. */
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { get, insert, run } from "../server/lib/db.ts";
import type { Client } from "./helpers.ts";

export const PROFILE = {
  "user-profile-personal-information-first-name_0": "Asha",
  "user-profile-personal-information-last-name_0": "Rao",
  "user-profile-personal-information-email_0": "asha.rao@example.com",
  "user-profile-personal-information-phone-number_0": "+91 98765 43210",
  "user-profile-personal-information-job-title_0": "Senior Software Engineer",
  "user-profile-personal-information-city_0": "Hyderabad",
  "user-profile-personal-information-state_0": "Telangana",
  "user-profile-personal-information-country_0": "India",
  "user-profile-personal-information-linkedin-url_0": "https://www.linkedin.com/in/asha-rao",
  "user-profile-work-experience-job-title_0": "Senior Software Engineer",
  "user-profile-work-experience-company-name_0": "Nimbus Logistics",
  "user-profile-work-experience-city_0": "Hyderabad",
  "user-profile-work-experience-country_0": "India",
  "user-profile-work-experience-from-date_0": "2019-04",
  "user-profile-work-experience-to-date_0": "Present",
  "user-profile-work-experience-description_0": "<ul><li>Built a streaming data pipeline on Kafka and Spark that processes 40 million shipment events a day</li><li>Led a team of five engineers</li></ul>",
  "user-profile-education-institution-name_0": "University of Hyderabad",
  "user-profile-education-degree_0": "B.Tech",
  "user-profile-education-field-of-study_0": "Computer Science",
  "user-profile-skill-category_0": "Languages",
  "user-profile-skill-values_0": ["TypeScript", "Python", "SQL"],
  "user-profile-employment-information-authorized-countries_0": ["IN", "GB"],
  "user-profile-employment-information-requires-sponsorship_0": "Yes",
  "user-profile-employment-information-gender_0": "Female",
  "user-profile-employment-information-ethnicity_0": ["Asian"],
  "user-profile-employment-information-veteran_0": "No",
  "user-profile-employment-information-disability_0": "Decline to state",
  "user-profile-employment-information-expected-salary_0": "1800000",
  "user-profile-employment-information-expected-salary-currency_0": "INR",
  "user-profile-employment-information-expected-salary-period_0": "Per year",
  "user-profile-employment-information-notice-period_0": "30 days",
  "user-profile-employment-information-willing-to-relocate_0": "Yes",
};
export async function setupProfile(c: Client, extra: Record<string, unknown> = {}) {
  await c.put("/api/profile", { data: { ...PROFILE, ...extra } });
}

let n = 0;
/** Insert a posting straight into the jobs index (fixture data). */
export function addJob(o: { vendor: string; url: string | null; title?: string; company?: string; country?: string | null; status?: string; jd?: string }): string {
  const t = new Date().toISOString();
  if (!get("SELECT 1 FROM job_sources WHERE id='src_apply_test'")) run("INSERT INTO job_sources (id, vendor, token, company_name, next_fetch_at, created_at) VALUES ('src_apply_test','greenhouse','apply-test','Test',?,?)", t, t);
  const id = `job_apply_${++n}_${Date.now() % 100000}`;
  insert("job_postings", {
    id, source_id: "src_apply_test", ats_vendor: o.vendor, external_id: id, dedupe_key: id, content_hash: "x", status: o.status ?? "open",
    title: o.title ?? "Senior Software Engineer", company_name: o.company ?? "Acme Robotics", company_domain: "acme.example",
    locations: JSON.stringify([{ raw: o.country === "GB" ? "London" : "Remote", country: o.country ?? "US" }]), first_seen_at: t, last_seen_at: t, posted_at: t, updated_at: t,
    apply_url: o.url, canonical_url: o.url, jd_text: o.jd ?? "We are hiring a senior engineer to own our TypeScript platform. You will build data pipelines and lead a small team.", jd_html: null,
  });
  return id;
}

export type Fixture = { url: string; submissions: { path: string; body: string }[]; close: () => Promise<void> };
/** Serve tests/fixtures/apply/*.html like the real boards' URL layout. */
export async function fixtureServer(): Promise<Fixture> {
  const dir = path.join(import.meta.dirname, "fixtures/apply");
  const submissions: { path: string; body: string }[] = [];
  const page = (f: string) => readFileSync(path.join(dir, f));
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    let body = ""; req.on("data", (d) => (body += d));
    req.on("end", () => {
      const html = (f: string) => { res.setHeader("content-type", "text/html; charset=utf-8"); res.end(page(f)); };
      if (req.method === "POST") {
        submissions.push({ path: u.pathname, body: body.slice(0, 5000) });
        if (u.pathname === "/lever/submit") { res.statusCode = 303; res.setHeader("location", "/lever/thanks"); return void res.end(); }
        res.setHeader("content-type", "application/json"); return void res.end("{}");
      }
      if (/^\/greenhouse\/jobs\/\d+(\/confirmation)?$/.test(u.pathname)) return html("greenhouse.html");
      if (/^\/lever\/[\w-]+\/apply$/.test(u.pathname)) return html("lever.html");
      if (u.pathname === "/lever/thanks") return html("lever-thanks.html");
      if (/^\/ashby\/[\w-]+\/application$/.test(u.pathname)) return html("ashby.html");
      if (u.pathname === "/generic/job") return html("generic.html");
      if (u.pathname === "/workday/initrode/job/apply") return html("workday.html");
      if (u.pathname === "/generic-form.html") return html("generic-form.html");
      res.statusCode = 404; res.end("Not found");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as any).port;
  return { url: `http://127.0.0.1:${port}`, submissions, close: () => new Promise((r) => server.close(() => r())) };
}

/** Poll an application until its status is one of `want` (or time runs out). */
export async function waitStatus(c: Client, id: string, want: string[], timeoutMs = 60_000): Promise<any> {
  const end = Date.now() + timeoutMs; let last: any = null;
  while (Date.now() < end) {
    last = await c.get(`/api/autopilot-apply/applications/${id}`);
    if (want.includes(last.application.status)) return last;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Application ${id} stayed ${last?.application?.status} (stage ${last?.application?.stage}, error ${last?.application?.error_code} ${last?.application?.error_message ?? ""}); wanted ${want.join("/")}`);
}
export const usedQuota = (userId: string) => get<{ used: number }>("SELECT used FROM quota_usage WHERE user_id=? AND metric='auto_apply' AND period=?", userId, new Date().toISOString().slice(0, 7))?.used ?? 0;

let ipSeq = 0;
/** Like helpers.signedIn, but each sign-up comes from its own address so the OTP rate limit never trips. */
export async function newUser(): Promise<{ c: Client; userId: string; email: string }> {
  const { client } = await import("./helpers.ts");
  const c = client();
  const e = `apply${++ipSeq}-${Date.now() % 100000}@example.com`;
  const h = { "x-forwarded-for": `10.80.${Math.floor(ipSeq / 250)}.${ipSeq % 250}` };
  const s = await c.req("POST", "/api/auth/send-otp", { email: e }, h);
  const r = await c.req("POST", "/api/auth/verify-otp", { email: e, code: s.data.dev_code }, h);
  if (r.status !== 200) throw new Error(`sign-in failed: ${JSON.stringify(r.data)}`);
  return { c, userId: r.data.user.id, email: e };
}
