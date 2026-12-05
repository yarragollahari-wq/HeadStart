/**
 * End-to-end walkthrough: `pnpm e2e`.
 *
 * Builds the web app, starts the API in this process on a temporary database with the mock OpenRouter
 * (scripts/mock-openrouter.ts), seeds the job index from in-memory fixture boards (no network), serves a local
 * Greenhouse-like application form, then drives ONE headless Chrome (playwright-core, CHROME_PATH) through the main
 * journeys. Every step asserts and saves a screenshot to tests/e2e/out/. All requests from the browser to anything
 * other than the local servers are blocked. Never opens a visible window.
 */
import { execSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { createServer as netServer } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "tests/e2e/out");
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const T0 = Date.now();
const log = (...a: unknown[]) => process.stdout.write(`${[`[e2e ${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a].join(" ")}\n`);

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = netServer(); s.unref(); s.on("error", reject);
  s.listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => resolve(p)); });
});

// ---------------------------------------------------------------------------------------------------------------------------
// 0. Build + environment (must be set before any server module loads)
// ---------------------------------------------------------------------------------------------------------------------------
if (!existsSync(CHROME)) { console.error(`Chrome not found at ${CHROME}. Set CHROME_PATH.`); process.exit(1); }
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
if (process.env.E2E_SKIP_BUILD !== "1") {
  log("building web app");
  try { execSync("pnpm -s build", { cwd: ROOT, stdio: "pipe" }); } catch (e: any) { console.error(String(e.stdout ?? ""), String(e.stderr ?? "")); process.exit(1); }
}
// Keep the output readable: the server logs every unsent email when RESEND_API_KEY isn't set.
const rawLog = console.log;
console.log = (...a: unknown[]) => { if (typeof a[0] === "string" && a[0].startsWith("[email not configured]")) return; rawLog(...a); };

const tmp = mkdtempSync(path.join(tmpdir(), "hs-e2e-"));
const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;
Object.assign(process.env, {
  DB_PATH: path.join(tmp, "e2e.db"), DATA_DIR: tmp, PORT: String(PORT), APP_URL: BASE, WEB_URL: BASE, PUBLIC_URL: BASE,
  OPENROUTER_API_KEY: "e2e-mock-key", JOBS_INGEST: "0", JOBS_LLM_ENRICH: "0", APPLY_AUTOPILOT: "0", ALLOW_PRIVATE_FETCH: "1",
  APPLY_FRAME_MS: "400", DISABLE_PROMPT_CACHE: "1", CHROME_PATH: CHROME, JOB_CONCURRENCY: "6",
});
delete process.env.APPLY_LIVE; delete process.env.RESEND_API_KEY; delete process.env.GOOGLE_CLIENT_ID; delete process.env.GOOGLE_CLIENT_SECRET;
delete process.env.NODE_ENV;
process.env.APPLY_ENGINE = "builtin"; // the mock model cannot drive a browser; browser-use has its own tests

const { startMock } = await import("../../scripts/mock-openrouter.ts");
const mock = await startMock();
process.env.OPENROUTER_BASE_URL = mock.url;

// Realistic answers for the résumé import (the default mock fills schema-valid placeholders everywhere else).
const schemaOf = (r: any): any => {
  const text = r.messages.map((m: any) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? ""))).join("\n");
  const m = text.match(/matches this JSON schema\. No prose and no code fences\.\n(\{[\s\S]*\})\s*$/);
  if (m) { try { return JSON.parse(m[1]!); } catch { /* */ } }
  return r.response_format?.json_schema?.schema ?? null;
};
const keysOf = (s: any) => Object.keys(s?.properties ?? {});
mock.handler = (r) => {
  const k = keysOf(schemaOf(r));
  const json = (o: unknown) => ({ content: JSON.stringify(o) });
  if (k.includes("first_name") && k.includes("linkedin_url")) return json({ first_name: "Asha", last_name: "Rao", headline: "Senior Software Engineer", email: "asha.rao@example.com", phone: "+91 98765 43210", city: "Hyderabad", country: "India", address: "", linkedin_url: "linkedin.com/in/asha-rao", website_url: "", summary: "Backend engineer who builds data pipelines and leads small teams." });
  if (k.length === 1 && k[0] === "roles") return json({ roles: [{ job_title: "Senior Software Engineer", company: "Nimbus Logistics", company_url: "", city: "Hyderabad", country: "India", from: "2019-04", to: "Present", bullets: ["Built a streaming data pipeline on Kafka and Spark that processes 40 million shipment events a day", "Led a team of five engineers"] }, { job_title: "Software Engineer", company: "Orbit Retail", company_url: "", city: "Pune", country: "India", from: "2016-07", to: "2019-03", bullets: ["Shipped the order service in TypeScript and PostgreSQL"] }] });
  if (k.length === 1 && k[0] === "schools") return json({ schools: [{ institution: "University of Hyderabad", degree: "B.Tech", field_of_study: "Computer Science", city: "Hyderabad", country: "India", from: "2012", to: "2016", grade: "", notes: "" }] });
  if (k.length === 1 && k[0] === "groups") return json({ groups: [{ category: "Languages", skills: ["TypeScript", "Python", "SQL"] }, { category: "Data", skills: ["Kafka", "Spark", "PostgreSQL"] }] });
  if (k.includes("certifications") && k.includes("projects")) return json({ certifications: [], projects: [], awards: [], languages: [{ language: "English", level: "Fluent" }] });
  return null;
};

// ---------------------------------------------------------------------------------------------------------------------------
// 1. Local fixture servers: a Greenhouse-like application form (never a real employer)
// ---------------------------------------------------------------------------------------------------------------------------
const formSubmissions: string[] = [];
const fixtureHtml = readFileSync(path.join(ROOT, "tests/fixtures/apply/greenhouse.html"));
const formServer: Server = createServer((req, res) => {
  const u = new URL(req.url ?? "/", "http://x");
  if (req.method === "POST") { formSubmissions.push(u.pathname); res.setHeader("content-type", "application/json"); return void res.end("{}"); }
  if (/^\/greenhouse\/jobs\/\d+(\/confirmation)?$/.test(u.pathname)) { res.setHeader("content-type", "text/html; charset=utf-8"); return void res.end(fixtureHtml); }
  res.statusCode = 404; res.end("Not found");
});
await new Promise<void>((r) => formServer.listen(0, "127.0.0.1", () => r()));
const FORM = `http://127.0.0.1:${(formServer.address() as any).port}`;

// ---------------------------------------------------------------------------------------------------------------------------
// 2. API server in this process (same code as server/index.ts, temp DB, ingestion off)
// ---------------------------------------------------------------------------------------------------------------------------
const { serve } = await import("@hono/node-server");
const { migrate, get, all, run } = await import("../../server/lib/db.ts");
const { buildApp } = await import("../../server/app.ts");
const { areas } = await import("../../server/areas.ts");
const { startJobs } = await import("../../server/lib/jobs.ts");
migrate();
const app = buildApp();
for (const a of areas) a.start?.();
startJobs();
const api = serve({ fetch: app.fetch, port: PORT, hostname: "127.0.0.1" });
await new Promise((r) => setTimeout(r, 100));
log(`API + web on ${BASE}, mock OpenRouter on ${mock.url}, fixture form on ${FORM}`);

// Seed the job index through the real ingestion path from an in-memory Greenhouse board (no network).
const { setHttp } = await import("../../server/areas/jobs/vendors.ts");
const { seedSources, runIngestPass } = await import("../../server/areas/jobs/ingest.ts");
const days = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const JD = (extra: string) => `<h3>About the role</h3><p>${extra}</p><h3>Requirements</h3><ul><li>5+ years of experience with TypeScript, Python and PostgreSQL</li><li>Experience with Kafka and Spark data pipelines</li><li>Bachelor's degree in Computer Science</li></ul><h3>Nice to have</h3><ul><li>Kubernetes</li></ul>`;
const ghJob = (id: number, title: string, location: string, html: string, url?: string) => ({ id, title, location: { name: location }, absolute_url: url ?? `https://job-boards.greenhouse.io/e2e/jobs/${id}`, content: html, first_published: days(1), departments: [{ name: "Engineering" }], metadata: [], pay_input_ranges: [{ min_cents: 15_000_000, max_cents: 19_000_000, currency_type: "USD" }] });
const APPLY_JOB_URL = `${FORM}/greenhouse/jobs/4012345`;
const BOARD = { jobs: [
  ghJob(9001, "Senior Software Engineer, Platform", "Remote", JD("You will own our streaming data platform."), APPLY_JOB_URL),
  ghJob(9002, "Senior Backend Engineer", "Remote", JD("You will build the APIs behind our logistics product.")),
  ghJob(9003, "Staff Software Engineer", "Remote", JD("You will lead the architecture of our order system.")),
  ghJob(9004, "Software Engineer II", "Remote", JD("You will ship features across the stack.")),
  ghJob(9005, "Senior Data Engineer", "Remote", JD("You will run our Spark and Kafka pipelines.")),
  ghJob(9006, "Backend Engineer, Payments", "Remote", JD("You will build our billing services.")),
] };
setHttp(async (url) => {
  const m = url.match(/boards-api\.greenhouse\.io\/v1\/boards\/([^/?]+)\/jobs(?:\/(\d+))?/);
  if (!m || m[1] !== "e2e-acme") return { status: 404, headers: new Headers(), body: null };
  if (m[2]) { const j = BOARD.jobs.find((x) => String(x.id) === m[2]); return { status: j ? 200 : 404, headers: new Headers(), body: j ?? null }; }
  return { status: 200, headers: new Headers({ etag: '"e2e"' }), body: BOARD };
});
seedSources([{ vendor: "greenhouse", token: "e2e-acme", name: "Acme Robotics", domain: "acme.example", industry: "software" }]);
const src = get<{ id: string }>("SELECT id FROM job_sources WHERE vendor='greenhouse' AND token='e2e-acme'")!;
const ingest = await runIngestPass({ sourceIds: [src.id] });
assert.equal(ingest.added, BOARD.jobs.length, `seeded ${BOARD.jobs.length} jobs`);
const jobIdByExt = (ext: number) => get<{ job_id: string }>("SELECT job_id FROM job_sightings WHERE source_id=? AND external_id=?", src.id, String(ext))!.job_id;
const APPLY_JOB = jobIdByExt(9001);
log(`seeded ${ingest.added} jobs`);

// A tiny résumé PDF, rendered by Chrome itself.
// ---------------------------------------------------------------------------------------------------------------------------
// 3. Browser
// ---------------------------------------------------------------------------------------------------------------------------
const { chromium } = await import("playwright-core");
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run", "--no-default-browser-check", "--disable-extensions"] });
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true, baseURL: BASE });
ctx.setDefaultTimeout(15_000);
// Only the local servers are reachable from the page.
await ctx.route((u) => !/^(http:\/\/127\.0\.0\.1|http:\/\/localhost|data:|blob:)/.test(u.toString()), (r) => r.abort());
const page = await ctx.newPage();
const pageErrors: string[] = [];
page.on("pageerror", (e) => pageErrors.push(String(e?.message ?? e)));
page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|ERR_FAILED|net::/.test(m.text())) pageErrors.push(`console: ${m.text().slice(0, 300)}`); });

const resumePdf = path.join(tmp, "asha-rao-resume.pdf");
{
  const p = await ctx.newPage();
  await p.setContent(`<html><body style="font-family:Helvetica;padding:40px"><h1>Asha Rao</h1><p>Senior Software Engineer · Hyderabad, India · asha.rao@example.com · +91 98765 43210 · linkedin.com/in/asha-rao</p>
    <h2>Experience</h2><p><b>Senior Software Engineer, Nimbus Logistics</b> (Apr 2019 – Present)</p><ul><li>Built a streaming data pipeline on Kafka and Spark that processes 40 million shipment events a day</li><li>Led a team of five engineers</li></ul>
    <p><b>Software Engineer, Orbit Retail</b> (Jul 2016 – Mar 2019)</p><ul><li>Shipped the order service in TypeScript and PostgreSQL</li></ul>
    <h2>Education</h2><p>B.Tech Computer Science, University of Hyderabad, 2016</p><h2>Skills</h2><p>TypeScript, Python, SQL, Kafka, Spark, PostgreSQL</p></body></html>`);
  writeFileSync(resumePdf, await p.pdf({ format: "A4" }));
  await p.close();
}

// ---------------------------------------------------------------------------------------------------------------------------
// Step runner
// ---------------------------------------------------------------------------------------------------------------------------
type Result = { n: number; name: string; ok: boolean; ms: number; error?: string };
const results: Result[] = [];
let n = 0;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
async function step(name: string, fn: () => Promise<void>) {
  const i = ++n; const t = Date.now(); const errsBefore = pageErrors.length;
  log(`▶ ${i}. ${name}`);
  try {
    await fn();
    const fresh = pageErrors.slice(errsBefore).filter((e) => !/ResizeObserver|Download the React DevTools/.test(e));
    if (fresh.length) throw new Error(`page errors: ${fresh.join(" | ")}`);
    await page.screenshot({ path: path.join(OUT, `${String(i).padStart(2, "0")}-${slug(name)}.png`) }).catch(() => {});
    results.push({ n: i, name, ok: true, ms: Date.now() - t });
  } catch (e) {
    await page.screenshot({ path: path.join(OUT, `${String(i).padStart(2, "0")}-${slug(name)}-FAILED.png`), fullPage: true }).catch(() => {});
    results.push({ n: i, name, ok: false, ms: Date.now() - t, error: (e as Error).stack ?? String(e) });
    throw e;
  }
}
const text = (s: string | RegExp) => page.getByText(s).first();
const button = (s: string | RegExp) => page.getByRole("button", { name: s }).first();
const see = async (s: string | RegExp, timeout = 15_000) => { await text(s).waitFor({ state: "visible", timeout }); };
const apiGet = async (p: string) => page.evaluate(async (u) => { const r = await fetch(u, { credentials: "include" }); return { status: r.status, body: await r.json().catch(() => null) }; }, p);
const apiSend = async (method: string, p: string, body?: unknown) => page.evaluate(async ([m, u, b]) => { const r = await fetch(u as string, { method: m as string, credentials: "include", headers: b === undefined ? {} : { "content-type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => null) }; }, [method, p, body] as const);
const until = async <T>(fn: () => Promise<T | null | undefined | false>, what: string, timeout = 30_000, every = 300): Promise<T> => {
  const end = Date.now() + timeout; let last: unknown;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; last = v; } catch (e) { last = e; } await new Promise((r) => setTimeout(r, every)); }
  throw new Error(`Timed out waiting for ${what} (last: ${last instanceof Error ? last.message : JSON.stringify(last)})`);
};

const EMAIL = "asha.rao@example.com";
const ctxState: Record<string, any> = {};

// ---------------------------------------------------------------------------------------------------------------------------
// Journeys
// ---------------------------------------------------------------------------------------------------------------------------
async function journeys() {
  await step("Sign up with an email code", async () => {
    await page.goto("/signin");
    await page.getByRole("tab", { name: "Register" }).click();
    await page.locator("#email-signup").fill(EMAIL);
    await page.locator("#password-signup").fill("correct-horse-42");
    await page.locator('input[name="terms_accepted"]').check();
    await button("Register").click();
    await see("Verify your Email");
    const code = (await page.locator("span.font-mono").first().textContent())?.trim();
    assert.match(code ?? "", /^\d{6}$/, "dev code shown when email isn't configured");
    await page.getByPlaceholder("code").fill(code!);
    await button("Verify").click();
    await page.waitForURL(/\/onboarding/, { timeout: 15_000 });
    const me = await apiGet("/api/auth/me");
    assert.equal(me.body?.user?.email, EMAIL);
    ctxState.userId = me.body.user.id;
  });

  await step("Onboarding: upload a résumé PDF and read it", async () => {
    await see("Let's set you up.");
    await button("Get started").click();
    await see("Start with your résumé.");
    // A file the computer can't open (cloud-only, phone mount) must end in a clear message, not an endless spinner.
    await page.evaluate(() => { const w = window as any; w.__ab = File.prototype.arrayBuffer; File.prototype.arrayBuffer = () => new Promise(() => {}); });
    await page.locator('input[type="file"]').setInputFiles(resumePdf);
    await button("Continue").click();
    await see("Uploading your file");
    await see("We couldn't read that file.", 25_000);
    await see("taking too long to open");
    await page.evaluate(() => { File.prototype.arrayBuffer = (window as any).__ab; });
    await button("Try another file").click();
    await page.locator('input[type="file"]').setInputFiles(resumePdf);
    await see("asha-rao-resume.pdf");
    await button("Continue").click();
    await see("Done reading your résumé.", 30_000);
    await button("Start reviewing").click();
    await see("Is this you?");
    await see("Asha");
  });

  await step("Onboarding: review profile, employment answers, application details, preferences", async () => {
    await button("Continue").click();
    await see("Your work experience.");
    await see("Senior Software Engineer · Nimbus Logistics");
    await button("Continue").click();
    await see("And your education.");
    await button("Continue").click();
    await see("Your skills.");
    await see("Kafka");
    await button("Continue").click();
    await see(/A few more things we read|Anything else worth mentioning/);
    await page.getByRole("button", { name: /^(Looks right|Continue)$/ }).click();
    await see("A few questions applications ask.");
    const q = (question: string) => page.locator("div.space-y-2", { has: page.getByText(question) }).last();
    await page.getByLabel("Search countries").fill("India"); await page.getByLabel("Search countries").press("Enter");
    await q("Will you now or in the future require sponsorship for an employment visa?").getByRole("button", { name: "No", exact: true }).click();
    await q("Gender").getByRole("button", { name: "Female", exact: true }).click();
    await q("Ethnicity").getByRole("button", { name: "Asian", exact: true }).click();
    for (const k of ["Are you a veteran?", "Do you have a disability?", "Do you identify as LGBTQ+?"]) await q(k).getByRole("button", { name: "Decline to state", exact: true }).click();
    await button(/^Continue$/).click();
    // Apply details (apply area step, reports its answers back through the wizard's onChange).
    await see("A few things every application asks.");
    await page.getByPlaceholder("Telangana").fill("Telangana");
    await page.getByPlaceholder("500081").fill("500032");
    await page.getByLabel("Amount").fill("3200000");
    await page.getByRole("button", { name: "30 days", exact: true }).click();
    await page.locator("label", { hasText: "Would you relocate for the right role?" }).getByRole("button", { name: "No", exact: true }).click();
    await button(/^Continue$/).click();
    // Job preferences (jobs area step).
    await see("What are you looking for?");
    await button("Save & skip the rest").click();
    // Inbox (apply area step) → finish.
    await button(/Skip and finish|Finish setup/).click();
    await see(/Welcome, Asha\.|You're all set\./, 20_000);
    const prof = await apiGet("/api/profile");
    const data = prof.body?.profile?.data ?? prof.body?.data ?? {};
    assert.equal(data["user-profile-personal-information-postal-code_0"], "500032", "apply-details answers survived finishing the wizard");
    assert.equal(data["user-profile-employment-information-notice-period_0"], "30 days");
    assert.deepEqual(data["user-profile-employment-information-authorized-countries_0"], ["IN"]);
  });

  await step("Profile: edit the headline", async () => {
    await page.goto("/dashboard/profile");
    await button("Edit profile").click();
    const dlg = page.getByRole("dialog", { name: "Edit Personal Information" });
    await dlg.locator("#user-profile-personal-information-job-title_0").fill("Senior Software Engineer, Data Platforms");
    await dlg.getByRole("button", { name: "Update" }).click();
    await dlg.waitFor({ state: "hidden" });
    await see("Senior Software Engineer, Data Platforms");
    const prof = await apiGet("/api/profile");
    assert.equal((prof.body?.profile?.data ?? prof.body?.data)["user-profile-personal-information-job-title_0"], "Senior Software Engineer, Data Platforms");
  });

  await step("Job preferences wizard and a new lane", async () => {
    await page.goto("/dashboard/jobs?prefs=1");
    await see("Roles & level");
    for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Continue", exact: true }).last().click();
    await button("Save preferences").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    const s = await apiGet("/api/job-autopilot/settings");
    assert.equal(s.status, 200);
    assert.ok((s.body?.settings?.roles?.length ?? 0) + (s.body?.settings?.role_family_groups?.length ?? 0) > 0, "roles derived from the profile");
    await page.goto("/dashboard/autopilot/setup");
    await see("Set up a lane");
    await page.getByPlaceholder("e.g. Senior Frontend — Remote US").fill("Senior backend — remote");
    await page.getByRole("button", { name: "Remote", exact: true }).click();
    await button("Turn this lane on").click();
    const confirm = page.getByRole("button", { name: "Turn it on anyway" });
    if (await confirm.isVisible().catch(() => false)) await confirm.click();
    await page.waitForURL(/\/dashboard\/jobs/);
    const lanes = await apiGet("/api/job-autopilot/lanes");
    const list = lanes.body?.lanes ?? lanes.body ?? [];
    assert.ok(list.some((l: any) => l.name === "Senior backend — remote"), "lane saved");
  });

  await step("Jobs board shows the seeded postings", async () => {
    await page.goto("/dashboard/jobs");
    await see("Senior Software Engineer, Platform");
    await see("Senior Backend Engineer");
    await until(async () => (await page.locator("article").count()) >= 3, "at least 3 job cards");
  });

  await step("Job detail sheet", async () => {
    await page.locator("article", { hasText: "Senior Software Engineer, Platform" }).locator("h3").click();
    await page.waitForURL(/job=/);
    await see("Job description");
    await see("You will own our streaming data platform.");
    await see(/Tailor my resume/);
  });

  await step("Tailor my resume for the posting", async () => {
    await button("Tailor my resume").click();
    await see("Your tailored resume is ready", 30_000);
    await see("Resume tailored");
    const d = await apiGet(`/api/job-autopilot/job-detail?job_id=${APPLY_JOB}`);
    ctxState.resumeId = d.body?.job?.tailored_resume_id;
    assert.ok(ctxState.resumeId, "tailored resume linked to the match");
    assert.equal(d.body.job.match_status, "tailored");
    assert.ok(d.body.job.tracker_job_id, "and to a tracker entry");
    ctxState.trackerJobId = d.body.job.tracker_job_id;
  });

  await step("Tracker kanban: drag the job from Saved to Applied", async () => {
    await page.goto("/dashboard/jobs?tab=tracker");
    const card = page.getByRole("button", { name: /^Job: Senior Software Engineer, Platform at Acme Robotics/ });
    await card.waitFor();
    const saved = page.locator("section[aria-label='Saved']"); const applied = page.locator("section[aria-label='Applied']");
    assert.equal(await saved.getByRole("button", { name: /^Job: Senior Software Engineer, Platform/ }).count(), 1, "starts in Saved");
    const from = (await card.boundingBox())!; const to = (await applied.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + 20);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 10, from.y + 30, { steps: 4 });
    await page.mouse.move(to.x + to.width / 2, to.y + 80, { steps: 12 });
    await page.mouse.up();
    await until(async () => (await applied.getByRole("button", { name: /^Job: Senior Software Engineer, Platform/ }).count()) === 1, "card in Applied column");
    const j = await until(async () => { const r = await apiGet(`/api/job-tracker/find?job_id=${ctxState.trackerJobId}`); const s = r.body?.job?.status ?? r.body?.status; return s === "applied" ? r.body : null; }, "tracker status applied on the server");
    assert.ok(j);
  });

  await step("Resume builder: edit, change template, download the PDF", async () => {
    await page.goto(`/resume-builder/${ctxState.resumeId}`);
    const first = page.getByPlaceholder("John").first();
    await first.waitFor();
    await first.fill("Asha K.");
    await until(async () => { const r = await apiGet(`/api/resume/find?resume_id=${ctxState.resumeId}`); const d = r.body?.resume?.data_json ?? r.body?.data_json ?? r.body?.data; return JSON.stringify(d ?? r.body).includes("Asha K.") ? r.body : null; }, "autosaved edit");
    const before = await apiGet(`/api/resume/find?resume_id=${ctxState.resumeId}`);
    const tplBefore = before.body?.resume?.template_id ?? before.body?.template_id ?? before.body?.resume?.template_code ?? before.body?.template_code;
    await button("Edit Template").click();
    await page.getByText("Change Template", { exact: true }).click();
    const modal = page.getByRole("dialog", { name: "Choose template" });
    await modal.waitFor();
    await modal.getByRole("button", { name: "Select" }).nth(3).click();
    await modal.getByRole("button", { name: "Confirm" }).click();
    await modal.waitFor({ state: "hidden" });
    await until(async () => { const r = await apiGet(`/api/resume/find?resume_id=${ctxState.resumeId}`); const t = r.body?.resume?.template_id ?? r.body?.template_id ?? r.body?.resume?.template_code ?? r.body?.template_code; return t !== tplBefore ? t : null; }, "template changed");
    await page.getByRole("button", { name: "Download", exact: true }).first().click();
    await page.getByRole("menuitem", { name: "Download" }).click();
    const dl = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByRole("button", { name: "Download Now" }).click();
    const file = await dl;
    const out = path.join(OUT, "resume.pdf"); await file.saveAs(out);
    const head = readFileSync(out).subarray(0, 5).toString();
    assert.equal(head, "%PDF-", "a real PDF was downloaded");
    ctxState.pdfBytes = readFileSync(out).length;
  });

  await step("Cover letter generated from the tailored resume", async () => {
    await page.goto("/dashboard/cover-letters");
    await page.getByRole("button", { name: /New Cover Letter|Build a new cover letter/ }).first().click();
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("button", { name: "Use Template" }).first().click();
    await dlg.getByText("How do you want to create?").waitFor();
    await dlg.locator("button", { hasText: "Select" }).filter({ has: page.locator("iframe, div") }).first().click();
    await dlg.getByRole("button", { name: "Proceed" }).click();
    const jd = dlg.getByPlaceholder("Paste the job description here to help AI generate a personalized cover letter...");
    if (!(await jd.inputValue())) await jd.fill("Senior Software Engineer, Platform at Acme Robotics. TypeScript, Kafka, Spark, PostgreSQL.");
    await dlg.getByRole("button", { name: "Generate Cover Letter" }).click();
    await page.waitForURL(/\/cover-letter-builder\//);
    const id = page.url().split("/cover-letter-builder/")[1]!.split(/[?#]/)[0]!;
    const cl = await until(async () => { const r = await apiGet(`/api/cover-letter/find?cover_letter_id=${id}`); const s = JSON.stringify(r.body ?? ""); return r.status === 200 && /mock|Dear|Acme/i.test(s) && !/"status":"generating"/.test(s) ? r.body : null; }, "generated cover letter", 45_000);
    assert.ok(cl);
    ctxState.coverLetterId = id;
  });

  await step("ATS check of the uploaded résumé", async () => {
    await page.goto("/dashboard/resumes");
    await button("Check ATS Score").click();
    const dlg = page.getByRole("dialog", { name: "Upload Your Resume to Check Score" });
    await dlg.locator('input[type="file"]').setInputFiles(resumePdf);
    await dlg.getByPlaceholder("Paste the targeting job description here to get started").fill("Senior Software Engineer, Platform. TypeScript, Python, Kafka, Spark, PostgreSQL, Kubernetes.");
    await dlg.getByRole("button", { name: "Check ATS Score" }).click();
    await dlg.getByRole("button", { name: "Fix it in the Resume Builder" }).waitFor({ timeout: 45_000 });
    await dlg.getByText(/score/i).first().waitFor();
  });

  await step("Auto-apply (dry run) against the local Greenhouse-like form: answer, approve, receipt", async () => {
    await page.goto(`/dashboard/jobs?job=${APPLY_JOB}`);
    await see("Job description");
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await page.waitForURL(/\/dashboard\/auto-apply\/app_/);
    const appId = page.url().split("/dashboard/auto-apply/")[1]!.split(/[/?#]/)[0]!;
    ctxState.appId = appId;
    const status = async () => (await apiGet(`/api/autopilot-apply/applications/${appId}`)).body?.application?.status as string;
    const s1 = await until(async () => { const s = await status(); return ["needs_input", "ready", "failed", "blocked"].includes(s) ? s : null; }, "the run to reach the form's questions", 90_000, 500);
    assert.equal(s1, "needs_input", "two questions only the user can answer");
    // The Jobs hub's Auto Apply pill and the sidebar say it is waiting for the user (spec 04 §1.5, spec 02 §3.5).
    await page.goto("/dashboard/jobs?tab=auto-apply");
    await page.getByTestId("apply-waiting").filter({ hasText: "1 waiting for you" }).waitFor();
    await page.getByRole("button", { name: /Jobs.*1 waiting for you/ }).waitFor();
    await page.goto(`/dashboard/auto-apply/${appId}`);
    await page.getByLabel(/How did you hear about this job\?/).fill("Company website", { timeout: 30_000 });
    await page.locator("li", { has: page.getByText("Did you use AI tools to write any part of this application?") }).getByRole("button", { name: "No", exact: true }).click();
    await button(/Submit application/).click();
    await until(async () => (await status()) === "ready" ? true : null, "ready to send (held for review)", 90_000, 500);
    await button("Send application").click({ timeout: 30_000 });
    await until(async () => { const s = await status(); return ["test_completed", "submitted", "failed", "blocked"].includes(s) ? s : null; }, "dry run to finish", 90_000, 500).then((s) => assert.equal(s, "test_completed", "APPLY_LIVE is off: final submit withheld"));
    assert.equal(formSubmissions.length, 0, "nothing was ever posted to the employer form");
    await see(/Test run|test mode/i, 20_000);
    await page.goto(`/dashboard/auto-apply/${appId}/receipt`);
    await see("Application receipt");
    await see("How did you hear about this job?");
    await see("Company website");
  });

  await step("Twinny: set up, publish, chat on the public page", async () => {
    await page.goto("/dashboard/twinny");
    const build = page.getByRole("button", { name: /Build my Twinny/ });
    const publish = page.getByRole("button", { name: /^Publish$/ }).first();
    const unpublish = page.getByRole("button", { name: "Unpublish" });
    const state = await until(async () => (await build.isVisible()) ? "setup" : (await unpublish.isVisible()) ? "live" : (await publish.isVisible()) ? "draft" : null, "Twinny page");
    if (state === "setup") { await build.click(); await page.getByRole("button", { name: /^(Publish|Unpublish)$/ }).first().waitFor({ timeout: 45_000 }); }
    // The profile auto-publishes Twinny (spec 05 §2.9); take it offline first so the publish flow itself is exercised.
    if (await unpublish.isVisible()) { await unpublish.click(); await see("Twinny is offline"); }
    await publish.click();
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("button", { name: /Publish Twinny/ }).click();
    await page.waitForURL(/\/twinny\/[a-z0-9-]+$/, { timeout: 20_000 });
    const slug = page.url().split("/twinny/")[1]!;
    const me = await apiGet("/api/twin/me");
    assert.equal(me.body?.twin?.status ?? me.body?.status, "published");
    // A visitor (no cookies) opens the public page and asks a question.
    const visitor = await browser.newContext({ viewport: { width: 1200, height: 860 }, baseURL: BASE });
    await visitor.route((u) => !/^(http:\/\/127\.0\.0\.1|data:|blob:)/.test(u.toString()), (r) => r.abort());
    try {
      const v = await visitor.newPage();
      await v.goto(`/twinny/${slug}`);
      const ask = v.locator("input[placeholder*='Twinny anything']");
      await ask.fill("Has Asha worked with Kafka?");
      await v.getByRole("button", { name: "Ask", exact: true }).click();
      await v.getByText("Has Asha worked with Kafka?").first().waitFor();
      await until(async () => { const t = await v.locator("body").innerText(); const after = t.slice(t.lastIndexOf("Has Asha worked with Kafka?") + 27).trim(); return (await v.locator(".twin-dots").count()) === 0 && after.length > 20 ? after : null; }, "Twinny's answer", 30_000);
      await v.screenshot({ path: path.join(OUT, `${String(n).padStart(2, "0")}b-twinny-public-chat.png`) });
    } finally { await visitor.close(); }
    const convs = await apiGet("/api/twin/me/conversations");
    assert.ok(JSON.stringify(convs.body).includes("Kafka"), "the owner sees the visitor's conversation");
  });

  await step("MCP: create a private link, then initialize + tools/list + a tool call over HTTP", async () => {
    await page.goto("/dashboard/settings?tab=mcp-server");
    await page.getByRole("tab", { name: "Access Link" }).click();
    await button("Create link").click();
    await see("Your private link");
    const conn = (await apiGet("/api/mcp/connection")).body;
    assert.ok(conn?.capability_url && conn?.api_key, "link created");
    const rpc = async (url: string, id: number, method: string, params: unknown = {}, headers: Record<string, string> = {}) => {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) });
      const t = await r.text();
      const body = t.trim().startsWith("{") ? JSON.parse(t) : JSON.parse(t.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5)).pop()!);
      return { status: r.status, body };
    };
    const init = await rpc(conn.capability_url, 1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } });
    assert.equal(init.status, 200); assert.ok(init.body.result?.serverInfo?.name, "initialize answered");
    const list = await rpc(conn.capability_url, 2, "tools/list");
    const names: string[] = list.body.result.tools.map((t: any) => t.name);
    assert.ok(names.includes("list_resumes"), `tools/list includes list_resumes (${names.join(", ")})`);
    const call = await rpc(conn.capability_url, 3, "tools/call", { name: "list_resumes", arguments: {} });
    assert.ok(JSON.stringify(call.body.result).includes(ctxState.resumeId), "list_resumes returns the user's resumes");
    // The same key works as a bearer token on /mcp; without it the endpoint asks for OAuth.
    const bearer = await rpc(`${BASE}/mcp`, 4, "tools/list", {}, { authorization: `Bearer ${conn.api_key}` });
    assert.equal(bearer.status, 200);
    const anon = await fetch(`${BASE}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 5, method: "tools/list" }) });
    assert.equal(anon.status, 401); assert.match(anon.headers.get("www-authenticate") ?? "", /resource_metadata/);
    ctxState.mcpTools = names.length;
  });

  await step("AI Assistant: send a message and get a streamed reply", async () => {
    await page.goto("/assistant");
    await page.getByLabel("Message input").fill("What should I highlight for a senior platform role?");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await page.waitForURL(/\/assistant\/[^/]+$/, { timeout: 20_000 });
    await see("What should I highlight for a senior platform role?");
    await see("This is a mock model response.", 30_000);
    const chatId = page.url().split("/assistant/")[1]!;
    assert.ok(chatId.length > 4, "the chat was saved");
  });

  await step("Mock interview: create, answer a question, finish with a report", async () => {
    await page.goto("/dashboard/mock-interview");
    await page.getByRole("button", { name: /New Mock Interview/ }).first().click();
    await page.getByRole("button", { name: /My profile/ }).click();
    await button("Proceed").click();
    await page.getByPlaceholder("e.g. Senior Software Engineer").fill("Senior Software Engineer, Platform");
    await page.getByPlaceholder("Paste the job description here to help AI ask more targeted interview questions...").fill("Own our streaming data platform: Kafka, Spark, PostgreSQL, TypeScript.");
    await button("Start Interview").click();
    await page.waitForURL(/\/dashboard\/mock-interview\/[^/]+$/, { timeout: 20_000 });
    const answer = page.getByLabel("Your answer");
    await answer.waitFor({ timeout: 30_000 });
    await answer.fill("I led the move of our shipment pipeline to Kafka and Spark, which now handles 40 million events a day.");
    await button("Submit answer").click();
    const finish = page.getByRole("button", { name: /Finish early|Finish interview|Finish & see report/ }).first();
    await finish.waitFor({ timeout: 30_000 });
    await finish.click();
    const confirm = page.getByRole("dialog").getByRole("button", { name: /Finish|Yes/ }).first();
    if (await confirm.isVisible().catch(() => false)) await confirm.click();
    await until(async () => { const t = await page.locator("body").innerText(); return /report|score|overall/i.test(t) && !/Generating report/.test(t) ? true : null; }, "interview report", 45_000);
  });

  await step("Agency admin: add a user, view the app as them, exit", async () => {
    // The first account in a workspace is its agency admin.
    assert.equal((await apiGet("/api/auth/me")).body.user.role, "admin");
    await page.goto("/dashboard/enterprise?tab=users");
    await see("User Management");
    await button("Add New User").click();
    const dlg = page.getByRole("dialog", { name: "Add New User" });
    await dlg.getByPlaceholder("Jessica", { exact: true }).fill("Ravi Kumar");
    await dlg.getByPlaceholder("jessica@email.com").fill("ravi.kumar@example.com");
    await dlg.locator("select").selectOption("user");
    await dlg.getByRole("button", { name: "Add User" }).click();
    await dlg.waitFor({ state: "hidden" });
    await see("ravi.kumar@example.com");
    await page.getByRole("button", { name: "Actions for ravi.kumar@example.com" }).click();
    await page.getByRole("menuitem", { name: "View as user" }).click();
    await page.getByRole("status").filter({ hasText: "Viewing as" }).waitFor({ timeout: 20_000 });
    const me = await apiGet("/api/auth/me");
    assert.equal(me.body.user.email, "ravi.kumar@example.com", "the session is now the target user's");
    await page.screenshot({ path: path.join(OUT, `${String(n).padStart(2, "0")}b-viewing-as-user.png`) });
    await page.getByRole("button", { name: "Exit view" }).click();
    await page.waitForURL(/\/dashboard\/agency/);
    await until(async () => (await apiGet("/api/auth/me")).body?.user?.email === EMAIL ? true : null, "back to the admin's own session");
  });
}

let failed = false;
try { await journeys(); }
catch (e) { failed = true; console.error(`\n✗ ${(e as Error).stack ?? e}\n`); }
finally {
  await browser.close().catch(() => {});
  try { const { closeApplyBrowser } = await import("../../server/areas/apply/browser/session.ts"); await closeApplyBrowser(); } catch { /* */ }
  try { const pdf = await import("../../server/areas/documents/pdf.ts") as any; await (pdf.closeBrowser ?? pdf.closePdfBrowser)?.(); } catch { /* */ }
  api.close(); formServer.close(); await mock.close();
  rmSync(tmp, { recursive: true, force: true });
}
const ok = results.filter((r) => r.ok).length;
console.log(`\n${results.map((r) => `${r.ok ? "✓" : "✗"} ${String(r.n).padStart(2)}. ${r.name} (${(r.ms / 1000).toFixed(1)}s)`).join("\n")}`);
console.log(`\n${failed ? "FAILED" : "PASSED"}: ${ok}/${results.length} steps in ${((Date.now() - T0) / 1000).toFixed(1)}s. Screenshots: ${path.relative(process.cwd(), OUT)}/`);
process.exit(failed ? 1 : 0);
