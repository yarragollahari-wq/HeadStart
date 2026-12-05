import { app, mock } from "./helpers.ts";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { get } from "../server/lib/db.ts";
import { chromeAvailable, closeApplyBrowser, frameCount } from "../server/areas/apply/browser/session.ts";
import { setInboxReader } from "../server/areas/apply/inbox.ts";
import { idle } from "../server/areas/apply/pipeline.ts";
import { addJob, fixtureServer, newUser, setupProfile, usedQuota, waitStatus, type Fixture } from "./apply-helpers.ts";

/**
 * Adapter tests against local fixture forms that replicate Greenhouse, Lever and Ashby markup (plus a two-page
 * company form). Everything runs in headless Chrome against 127.0.0.1 — never a real employer.
 */
void app;
const skip = !chromeAvailable() && "Chrome is not installed (set CHROME_PATH)";
let fx: Fixture;
before(async () => { fx = await fixtureServer(); process.env.APPLY_FRAME_MS = "250"; process.env.APPLY_INBOX_POLL_MS = "200"; });
after(async () => { await idle(); await closeApplyBrowser(); await fx?.close(); });
const posts = (p: string) => fx.submissions.filter((s) => s.path === p).length;
const field = (d: any, label: RegExp) => d.answers.find((a: any) => label.test(a.label ?? ""));

let shared: Awaited<ReturnType<typeof newUser>>;
test("Greenhouse: reads every field, asks only what it can't answer, holds for review, dry run stops before submit", { skip }, async () => {
  shared = await newUser();
  const { c, userId } = shared;
  await setupProfile(c);
  await c.put("/api/autopilot-apply/settings", { tailor: false });
  const jobId = addJob({ vendor: "greenhouse", url: `${fx.url}/greenhouse/jobs/4012345`, company: "Acme Robotics" });
  const frames0 = frameCount;
  const t = await c.post("/api/autopilot-apply/trigger", { job_id: jobId });
  let d = await waitStatus(c, t.application_id, ["needs_input", "failed", "blocked"]);
  assert.equal(d.application.status, "needs_input", JSON.stringify(d.application));
  assert.ok(frameCount > frames0, "live frames were captured while the browser ran");
  // Every field was read, including the file inputs, custom questions and EEO.
  const labels = d.answers.map((a: any) => a.label);
  for (const l of ["First Name", "Last Name", "Email", "Phone", "Resume/CV", "Cover Letter", "LinkedIn Profile", "Gender", "Are you Hispanic/Latino?", "Veteran Status", "Disability Status"]) assert.ok(labels.includes(l), `read ${l}`);
  assert.equal(field(d, /^First Name$/).value, "Asha"); assert.equal(field(d, /^First Name$/).provenance, "profile");
  assert.equal(field(d, /^Resume\/CV$/).type, "file"); assert.equal(field(d, /^Resume\/CV$/).provenance, "resume");
  assert.equal(field(d, /authorized to work in the United States/).value, "No");
  assert.equal(field(d, /sponsorship/).value, "Yes");
  assert.equal(field(d, /Hispanic/).value, "No");
  assert.equal(field(d, /Veteran/).value, "I am not a protected veteran");
  assert.equal(field(d, /Disability/).value, "I do not want to answer");
  assert.equal(field(d, /Cover Letter/).value, null, "optional cover letter left blank");
  assert.deepEqual(d.needs_you.map((g: any) => g.label).sort(), ["Did you use AI tools to write any part of this application?", "How did you hear about this job?"]);
  assert.deepEqual(d.needs_you.find((g: any) => /AI/.test(g.label)).options.map((o: any) => o.label), ["Yes", "No"]);
  assert.equal(usedQuota(userId), 1, "charged when the run started");

  const ai = d.needs_you.find((g: any) => /AI/.test(g.label)); const hear = d.needs_you.find((g: any) => /hear/.test(g.label));
  await c.post(`/api/autopilot-apply/applications/${t.application_id}/answers`, { answers: [{ field_id: ai.field_id, value: "No" }, { field_id: hear.field_id, value: "Company website" }] });
  d = await waitStatus(c, t.application_id, ["ready", "failed", "blocked"]);
  assert.equal(d.application.status, "ready", JSON.stringify(d.application));
  assert.equal(field(d, /hear about/).provenance, "human");
  assert.equal(d.application.applied_using, "asha.rao@example.com");
  assert.equal(posts("/submit/greenhouse"), 0, "nothing was sent while waiting for review");

  await c.post(`/api/autopilot-apply/applications/${t.application_id}/approve`, {});
  d = await waitStatus(c, t.application_id, ["test_completed", "submitted", "failed", "blocked"]);
  assert.equal(d.application.status, "test_completed", "APPLY_LIVE is off: the final submit is withheld");
  assert.equal(posts("/submit/greenhouse"), 0, "dry run never pressed submit");
  assert.equal(usedQuota(userId), 0, "a test run is refunded");
  assert.ok(d.application.approved_at && d.application.finished_at);
  assert.ok(d.application.final_screenshot_url, "final screenshot kept for the receipt");
  const shot = await c.req("GET", d.application.final_screenshot_url);
  assert.equal(shot.res.headers.get("content-type"), "image/jpeg");
  assert.ok(d.application.resume_url);
  assert.equal(d.summary.gaps, 2);
});

test("Lever: saved answers carry over, work authorization from the job's country, approved in advance → dry run", { skip }, async () => {
  const { c } = shared;
  await c.put("/api/autopilot-apply/settings", { review_before_submit: false });
  const jobId = addJob({ vendor: "lever", url: `${fx.url}/lever/globex/apply`, company: "Globex", title: "Product Designer", country: "GB" });
  const t = await c.post("/api/autopilot-apply/trigger", { job_id: jobId });
  const d = await waitStatus(c, t.application_id, ["test_completed", "needs_input", "ready", "failed", "blocked"]);
  assert.equal(d.application.status, "test_completed", JSON.stringify({ a: d.application, gaps: d.needs_you }));
  assert.equal(field(d, /^Full name$/).value, "Asha Rao");
  assert.equal(field(d, /^Current company$/).value, "Nimbus Logistics"); assert.equal(field(d, /^Current company$/).provenance, "history");
  assert.equal(field(d, /authorized to work in the country/).value, "Yes");
  assert.equal(field(d, /authorized to work in the country/).type, "radio");
  assert.equal(field(d, /salary expectations/).value, "1800000 INR per year");
  assert.equal(field(d, /hear about this job/).provenance, "banked", "the answer given on the Greenhouse form was remembered");
  assert.equal(field(d, /hear about this job/).value, "Company website");
  assert.equal(field(d, /^Veteran status$/).value, "I am not a veteran");
  assert.equal(field(d, /design tools/).type, "multiselect");
  assert.equal(posts("/lever/submit"), 0);
});

test("Ashby: yes/no buttons, location typeahead, uploader, model answer grounded in the profile → ready", { skip }, async () => {
  const { c, userId } = await newUser();
  await setupProfile(c);
  await c.put("/api/autopilot-apply/settings", { tailor: false });
  mock.handler = (r) => {
    const m = r.messages.find((x: any) => typeof x.content === "string" && x.content.includes("Questions:\n"));
    if (!m) return null;
    const q = JSON.parse(m.content.split("Questions:\n")[1]);
    const f = q.find((x: any) => /data pipeline/.test(x.question));
    return { content: JSON.stringify({ answers: f ? [{ field_id: f.field_id, can_answer: true, value: "At Nimbus Logistics I built a streaming data pipeline on Kafka and Spark that processes 40 million shipment events a day.", evidence: "Built a streaming data pipeline on Kafka and Spark that processes 40 million shipment events a day", confidence: 0.9 }] : [] }) };
  };
  try {
    const jobId = addJob({ vendor: "ashby", url: `${fx.url}/ashby/initech/application`, company: "Initech", title: "Data Engineer" });
    const t = await c.post("/api/autopilot-apply/trigger", { job_id: jobId });
    const d = await waitStatus(c, t.application_id, ["ready", "needs_input", "failed", "blocked"]);
    assert.equal(d.application.status, "ready", JSON.stringify({ a: d.application, gaps: d.needs_you, answers: d.answers.map((x: any) => [x.label, x.value]) }));
    assert.equal(field(d, /^Name$/).value, "Asha Rao");
    assert.equal(field(d, /^Resume$/).type, "file");
    assert.equal(field(d, /^Location$/).type, "combobox"); assert.equal(field(d, /^Location$/).value, "Hyderabad, Telangana, India");
    const sp = field(d, /visa sponsorship/); assert.equal(sp.type, "yes_no"); assert.equal(sp.value, "Yes");
    const p = field(d, /data pipeline/); assert.match(p.value, /Kafka/); assert.equal(p.provenance, "history");
    assert.equal(posts("/submit/ashby"), 0);
    assert.equal(usedQuota(userId), 1, "held for review: still charged until it ends");
  } finally { mock.handler = null; }
});

test("Live submit (APPLY_LIVE=1, approved): Greenhouse security code typed by the user → submitted and confirmed", { skip }, async () => {
  const { c, userId } = await newUser();
  await setupProfile(c);
  await c.put("/api/autopilot-apply/settings", { tailor: false, review_before_submit: false });
  const { upsertSaved } = await import("../server/areas/apply/store.ts");
  upsertSaved(userId, { question: "How did you hear about this job?", value: "LinkedIn" });
  const jobId = addJob({ vendor: "greenhouse", url: `${fx.url}/greenhouse/jobs/5550001?otp=1`, company: "Acme Robotics" });
  process.env.APPLY_LIVE = "1";
  try {
    const t = await c.post("/api/autopilot-apply/trigger", { job_id: jobId });
    let d = await waitStatus(c, t.application_id, ["needs_input", "failed", "blocked"]);
    const ai = d.needs_you.find((g: any) => /AI/.test(g.label));
    assert.ok(ai, "the AI-use question still went to the user");
    await c.post(`/api/autopilot-apply/applications/${t.application_id}/answers`, { answers: [{ field_id: ai.field_id, value: "No" }] });
    d = await waitStatus(c, t.application_id, ["waiting_otp", "submitted", "failed", "blocked"]);
    assert.equal(d.application.status, "waiting_otp", JSON.stringify(d.application));
    assert.equal(d.waiting_for_code, true);
    const bad = await c.req("POST", `/api/autopilot-apply/applications/${t.application_id}/verification`, { code: "1" });
    assert.equal(bad.status, 400);
    await c.post(`/api/autopilot-apply/applications/${t.application_id}/verification`, { code: "7X2KQ9PL" });
    d = await waitStatus(c, t.application_id, ["submitted", "failed", "blocked"]);
    assert.equal(d.application.status, "submitted", JSON.stringify(d.application));
    assert.match(d.application.board_message, /Thank you for applying/);
    assert.match(d.application.confirmation_url, /confirmation$/);
    assert.equal(posts("/submit/greenhouse-code"), 1);
    assert.equal(usedQuota(userId), 1, "a sent application keeps its charge");
    assert.equal(get<any>("SELECT status FROM job_matches WHERE user_id=? AND job_id=?", userId, jobId)?.status, "applied");
    assert.equal(get<any>("SELECT status FROM tracker_jobs WHERE user_id=? AND job_id=?", userId, jobId)?.status, "applied");
    assert.ok(d.application.submitted_at && d.application.posted_at);
  } finally { delete process.env.APPLY_LIVE; }
});

test("Live submit: the code is read from the connected inbox; Lever's redirect confirmation is detected", { skip }, async () => {
  const { c, userId } = await newUser();
  await setupProfile(c);
  await c.put("/api/autopilot-apply/settings", { tailor: false, review_before_submit: false });
  const { upsertSaved } = await import("../server/areas/apply/store.ts");
  upsertSaved(userId, { question: "How did you hear about this job?", value: "LinkedIn" });
  upsertSaved(userId, { question: "Did you use AI tools to write any part of this application?", value: "No", onlyForJobId: "x" });
  setInboxReader(async (uid) => uid === userId ? [{ from: "Acme Robotics <no-reply@us.greenhouse-mail.io>", subject: "Security code for your application", date: new Date(), text: "Copy and paste this code into the security code field on your application: 7X2KQ9PL" }] : []);
  process.env.APPLY_LIVE = "1";
  try {
    const gh = addJob({ vendor: "greenhouse", url: `${fx.url}/greenhouse/jobs/5550002?otp=1`, company: "Acme Robotics" });
    const t = await c.post("/api/autopilot-apply/trigger", { job_id: gh });
    let d = await waitStatus(c, t.application_id, ["needs_input", "submitted", "failed", "blocked"]);
    if (d.application.status === "needs_input") { await c.post(`/api/autopilot-apply/applications/${t.application_id}/answers`, { answers: d.needs_you.map((g: any) => ({ field_id: g.field_id, value: "No" })) }); d = await waitStatus(c, t.application_id, ["submitted", "failed", "blocked"]); }
    assert.equal(d.application.status, "submitted", JSON.stringify(d.application));
    assert.ok(d.events.some((e: any) => /from your inbox/.test(e.message)));

    const lv = addJob({ vendor: "lever", url: `${fx.url}/lever/globex/apply`, company: "Globex", country: "GB" });
    const t2 = await c.post("/api/autopilot-apply/trigger", { job_id: lv });
    d = await waitStatus(c, t2.application_id, ["submitted", "needs_input", "failed", "blocked"]);
    assert.equal(d.application.status, "submitted", JSON.stringify({ a: d.application, gaps: d.needs_you }));
    assert.match(d.application.board_message, /Application submitted|Thanks for applying/);
    assert.ok(posts("/lever/submit") >= 1);
  } finally { delete process.env.APPLY_LIVE; setInboxReader(null); }
});

test("Captcha → blocked (captcha_challenged), nothing sent, refunded; a removed posting → job_gone", { skip }, async () => {
  const { c, userId } = await newUser();
  await setupProfile(c);
  await c.put("/api/autopilot-apply/settings", { tailor: false, review_before_submit: false });
  const before = posts("/submit/greenhouse");
  const t = await c.post("/api/autopilot-apply/trigger", { job_id: addJob({ vendor: "greenhouse", url: `${fx.url}/greenhouse/jobs/777?captcha=1` }) });
  let d = await waitStatus(c, t.application_id, ["blocked", "failed", "needs_input", "test_completed"]);
  assert.equal(d.application.status, "blocked"); assert.equal(d.application.error_code, "captcha_challenged");
  assert.equal(d.application.retryable, false);
  assert.equal(posts("/submit/greenhouse"), before);
  assert.equal(usedQuota(userId), 0);
  const t2 = await c.post("/api/autopilot-apply/trigger", { job_id: addJob({ vendor: "lever", url: `${fx.url}/lever/gone/nothing-here` }) });
  d = await waitStatus(c, t2.application_id, ["blocked", "failed"]);
  assert.equal(d.application.error_code, "job_gone");
});

test("Generic company form: follows “Apply now”, fills two pages, ticks the required consent, holds for review", { skip }, async () => {
  const { c } = await newUser();
  await setupProfile(c);
  await c.put("/api/autopilot-apply/settings", { tailor: false });
  const t = await c.post("/api/autopilot-apply/trigger", { job_id: addJob({ vendor: "custom", url: `${fx.url}/generic/job`, company: "Hooli", title: "Support Engineer" }) });
  const d = await waitStatus(c, t.application_id, ["ready", "needs_input", "failed", "blocked"]);
  assert.equal(d.application.status, "ready", JSON.stringify({ a: d.application, gaps: d.needs_you, answers: d.answers.map((x: any) => [x.label, x.value]) }));
  assert.equal(field(d, /^First name$/).value, "Asha");
  assert.equal(field(d, /^Country$/).value, "India");
  assert.equal(field(d, /notice period/).value, "30 days");
  assert.equal(field(d, /relocate/).value, "Yes");
  assert.equal(field(d, /Upload your CV/).type, "file");
  const terms = field(d, /privacy policy/); assert.equal(terms.value, true); assert.equal(terms.unconfirmed, true);
  assert.equal(posts("/submit/generic"), 0);
});

test("Workday-style board: asks for a job-site password once, stores it encrypted, signs in and fills the form", { skip }, async () => {
  const { c, userId } = await newUser();
  await setupProfile(c);
  await c.put("/api/autopilot-apply/settings", { tailor: false });
  const t = await c.post("/api/autopilot-apply/trigger", { job_id: addJob({ vendor: "workday", url: `${fx.url}/workday/initrode/job/apply`, company: "Initrode" }) });
  let d = await waitStatus(c, t.application_id, ["needs_input", "ready", "failed", "blocked"]);
  assert.equal(d.application.status, "needs_input", JSON.stringify(d.application));
  const gap = d.needs_you.find((g: any) => g.field_id === "__board_password");
  assert.ok(gap && gap.type === "password");
  await c.post(`/api/autopilot-apply/applications/${t.application_id}/answers`, { answers: [{ field_id: "__board_password", value: "Corr3ct-Horse-Battery" }] });
  assert.equal((await c.get("/api/autoapply-board-password")).saved, true);
  assert.ok(!get<any>("SELECT secret FROM apply_board_passwords WHERE user_id=?", userId).secret.includes("Horse"));
  d = await waitStatus(c, t.application_id, ["ready", "needs_input", "failed", "blocked"]);
  assert.equal(d.application.status, "ready", JSON.stringify({ a: d.application, gaps: d.needs_you }));
  assert.equal(field(d, /Given Name/).value, "Asha");
  assert.equal(field(d, /Family Name/).value, "Rao");
  assert.ok(!d.answers.some((a: any) => a.field_id === "__board_password"), "the password never appears on the receipt");
  // A wrong saved password: the board refuses the sign-in.
  await c.put("/api/autoapply-board-password", { password: "wrong-password-1" });
  const t2 = await c.post("/api/autopilot-apply/trigger", { job_id: addJob({ vendor: "workday", url: `${fx.url}/workday/initrode/job/apply`, company: "Initrode" }) });
  d = await waitStatus(c, t2.application_id, ["blocked", "failed", "ready", "needs_input"]);
  assert.equal(d.application.error_code, "account_locked");
});
