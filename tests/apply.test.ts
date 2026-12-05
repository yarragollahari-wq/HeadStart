import { app, mock } from "./helpers.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { get, run } from "../server/lib/db.ts";
import { waitForJob } from "../server/lib/jobs.ts";
import { FAILURES, STAGES, STATUSES, bucketOf, isRetryable, statusDisplay, stageIndex, groupOf, failureTitle } from "../server/areas/apply/catalog.ts";
import { canTransition, chargeOnStart, getApp, transition } from "../server/areas/apply/machine.ts";
import { resolveAnswers, type FormField } from "../server/areas/apply/answers.ts";
import { answerKey, upsertSaved, findSaved, getSettings } from "../server/areas/apply/store.ts";
import { extractCode, setImapVerifier } from "../server/areas/apply/inbox.ts";
import { idle } from "../server/areas/apply/pipeline.ts";
import { runAutopilot } from "../server/areas/apply/scheduler.ts";
import { getProfile } from "../server/lib/profile.ts";
import { addJob, newUser, setupProfile, usedQuota } from "./apply-helpers.ts";

// No browser in this file: runs that reach the worker stop with worker_lost (and are refunded).
process.env.CHROME_PATH = "/nonexistent/chrome";
void app;

test("catalogue: 13 statuses, 15 stages, 20 error codes and the display rule", () => {
  assert.equal(STATUSES.length, 13);
  assert.equal(STAGES.length, 15);
  assert.equal(Object.keys(FAILURES).length, 20);
  assert.equal(failureTitle("nope"), "This application didn't go out.");
  assert.equal(statusDisplay("needs_input", { label: "Needs you", tone: "warn" }).tone, "you");
  assert.equal(statusDisplay(null).label, "In progress");
  assert.equal(bucketOf("test_completed"), "submitted");
  assert.equal(bucketOf("blocked"), "failed");
  assert.equal(bucketOf("failed", "already_applied"), "skipped");
  assert.equal(isRetryable("failed", "road_blocked"), true);
  assert.equal(isRetryable("failed", "submit_unconfirmed"), false);
  assert.equal(isRetryable("blocked", "captcha_challenged"), false);
  assert.equal(stageIndex("running", "filling_form"), 2);
  assert.equal(stageIndex("waiting_otp", null), 3);
  assert.equal(groupOf({ label: "Veteran Status" }), "Self-identification");
  assert.equal(groupOf({ label: "LinkedIn Profile" }), "Personal Information");
  assert.equal(groupOf({ label: "Resume", type: "file" }), "Documents");
});

test("state machine: allowed transitions, quota charged at start and refunded when nothing was sent", async () => {
  const { c, userId } = await newUser();
  await setupProfile(c);
  await c.put("/api/autopilot-apply/settings", { enabled: false, tailor: false });
  const jobId = addJob({ vendor: "greenhouse", url: "https://job-boards.greenhouse.io/acme/jobs/1" });
  const t = await c.post("/api/autopilot-apply/trigger", { job_id: jobId });
  assert.equal(t.application_status, "paused");
  assert.equal(t.tailoring, false);
  const again = await c.post("/api/autopilot-apply/trigger", { job_id: jobId });
  assert.equal(again.status, false); assert.equal(again.error_code, "already_applied"); assert.equal(again.application_id, t.application_id);

  assert.equal(canTransition("submitted", "queued"), false);
  assert.equal(canTransition("needs_input", "cancelled"), true);
  assert.throws(() => transition(t.application_id, "submitted"), /can't go from paused/);
  run("UPDATE apply_applications SET status='queued' WHERE id=?", t.application_id);
  transition(t.application_id, "planning");
  chargeOnStart(getApp(t.application_id)!);
  chargeOnStart(getApp(t.application_id)!); // same period: not charged twice
  assert.equal(usedQuota(userId), 1);
  transition(t.application_id, "running");
  transition(t.application_id, "failed", { error_code: "road_blocked" });
  assert.equal(usedQuota(userId), 0, "refunded: the final submit was never pressed");
  assert.equal(getApp(t.application_id)!.retryable, 1);

  // Pressed submit, then the board never answered: the unit stays spent and there is no retry.
  const j2 = addJob({ vendor: "lever", url: "https://jobs.lever.co/x/11111111-1111-1111-1111-111111111111" });
  const t2 = await c.post("/api/autopilot-apply/trigger", { job_id: j2 });
  run("UPDATE apply_applications SET status='queued' WHERE id=?", t2.application_id);
  transition(t2.application_id, "planning"); chargeOnStart(getApp(t2.application_id)!); transition(t2.application_id, "running");
  run("UPDATE apply_applications SET submit_pressed_at=? WHERE id=?", new Date().toISOString(), t2.application_id);
  transition(t2.application_id, "failed", { error_code: "submit_unconfirmed" });
  assert.equal(usedQuota(userId), 1);
  const d = await c.get(`/api/autopilot-apply/applications/${t2.application_id}`);
  assert.equal(d.application.retryable, false);
  const r = await c.post(`/api/autopilot-apply/applications/${t2.application_id}/retry`, {});
  assert.equal(r.status, false);

  // Monthly limit reached → a plain refusal, no upgrade.
  run("UPDATE quota_usage SET used=1000 WHERE user_id=? AND metric='auto_apply'", userId);
  const j3 = addJob({ vendor: "ashby", url: "https://jobs.ashbyhq.com/x/22222222-2222-2222-2222-222222222222" });
  const t3 = await c.post("/api/autopilot-apply/trigger", { job_id: j3 });
  assert.equal(t3.status, false); assert.equal(t3.error_code, "quota_exhausted");
  assert.match(t3.message, /allowance is used up/);
  const list = await c.get("/api/autopilot-apply/applications");
  assert.equal(list.quota.remaining, 0); assert.equal(list.quota.limit, 1000);
  run("UPDATE quota_usage SET used=1 WHERE user_id=? AND metric='auto_apply'", userId);
});

test("global pause parks queued applications; resuming starts them (and a run without a browser is refunded)", async () => {
  const { c, userId } = await newUser();
  await setupProfile(c);
  await c.put("/api/autopilot-apply/settings", { enabled: false, tailor: false });
  const t = await c.post("/api/autopilot-apply/trigger", { job_id: addJob({ vendor: "greenhouse", url: "https://job-boards.greenhouse.io/acme/jobs/2" }) });
  let d = await c.get(`/api/autopilot-apply/applications/${t.application_id}`);
  assert.equal(d.application.status, "paused"); assert.equal(d.application.paused, true);
  await c.put("/api/autopilot-apply/settings", { enabled: true });
  await idle();
  d = await c.get(`/api/autopilot-apply/applications/${t.application_id}`);
  assert.equal(d.application.status, "failed");
  assert.equal(d.application.error_code, "worker_lost");
  assert.equal(d.application.retryable, true);
  assert.equal(usedQuota(userId), 0);
  const counts = await c.get("/api/autopilot-apply/applications/count");
  assert.equal(counts.total, 1);
  const failed = await c.get("/api/autopilot-apply/applications?bucket=failed");
  assert.equal(failed.applications.length, 1); assert.equal(failed.counts.buckets.failed, 1);
  const none = await c.get("/api/autopilot-apply/applications?q=nomatch");
  assert.equal(none.applications.length, 0);
});

test("profile gaps: a run without name/email stops with profile_incomplete", async () => {
  const { c } = await newUser();
  await c.put("/api/autopilot-apply/settings", { tailor: false });
  const t = await c.post("/api/autopilot-apply/trigger", { job_id: addJob({ vendor: "greenhouse", url: "https://job-boards.greenhouse.io/acme/jobs/3" }) });
  await idle();
  const d = await c.get(`/api/autopilot-apply/applications/${t.application_id}`);
  assert.equal(d.application.status, "blocked"); assert.equal(d.application.error_code, "profile_incomplete");
  const closed = addJob({ vendor: "greenhouse", url: "https://job-boards.greenhouse.io/acme/jobs/4", status: "closed" });
  await setupProfile(c);
  const t2 = await c.post("/api/autopilot-apply/trigger", { job_id: closed });
  await idle();
  const d2 = await c.get(`/api/autopilot-apply/applications/${t2.application_id}`);
  assert.equal(d2.application.error_code, "job_gone"); assert.equal(d2.application.outcome.code, "job_expired");
});

const F = (field_id: string, label: string, type = "text", o: Partial<FormField> = {}): FormField => ({ field_id, label, type, required: true, options: [], ...o });
const yn = [{ label: "Yes", value: "1" }, { label: "No", value: "0" }];
test("answer resolution: saved answers → profile → model from the profile → gaps; AI questions always go to the user", async () => {
  const { c, userId } = await newUser();
  await setupProfile(c);
  upsertSaved(userId, { question: "How did you hear about this job?", value: "LinkedIn" });
  upsertSaved(userId, { question: "Did you use AI tools to write any part of this application?", value: "No" });
  assert.equal(answerKey("How did you hear about this job? *"), "how did you hear about this job");
  assert.ok(findSaved(userId, "how did you hear about this job", "any"));
  mock.handler = (r) => {
    const text = JSON.stringify(r.messages);
    if (!text.includes("form_answers") && !text.includes("Questions:")) return null;
    return { content: JSON.stringify({ answers: [
      { field_id: "pipeline", can_answer: true, value: "I built a streaming data pipeline on Kafka and Spark that processes 40 million shipment events a day.", evidence: "Built a streaming data pipeline on Kafka and Spark that processes 40 million shipment events a day", confidence: 0.9 },
      { field_id: "invented", can_answer: true, value: "Expert in Rust", evidence: "Ten years of Rust at Google", confidence: 0.95 },
      { field_id: "years_ts", can_answer: false, value: null, evidence: null, confidence: 0 },
    ] }) };
  };
  try {
    const form: FormField[] = [
      F("first_name", "First Name"), F("email", "Email", "email"), F("phone", "Phone", "tel", { required: false }),
      F("resume", "Resume/CV", "file"),
      F("auth_us", "Are you legally authorized to work in the United States?", "select", { options: yn }),
      F("auth_uk", "Are you legally authorized to work in the United Kingdom?", "select", { options: yn }),
      F("sponsor", "Will you now or in the future require sponsorship?", "select", { options: yn }),
      F("vet", "Veteran Status", "select", { required: false, options: [{ label: "I am not a protected veteran", value: "1" }, { label: "I identify as a protected veteran", value: "2" }, { label: "I don't wish to answer", value: "3" }] }),
      F("dis", "Disability Status", "select", { required: false, options: [{ label: "Yes, I have a disability", value: "1" }, { label: "No, I do not have a disability", value: "2" }, { label: "I do not want to answer", value: "3" }] }),
      F("gender", "Gender", "select", { required: false, options: [{ label: "Male", value: "m" }, { label: "Female", value: "f" }, { label: "Decline To Self Identify", value: "d" }] }),
      F("hear", "How did you hear about this job?"),
      F("ai", "Did you use AI tools to write any part of this application?", "select", { options: yn }),
      F("pipeline", "Tell us about a data pipeline you built.", "textarea"),
      F("invented", "Describe your Rust experience", "textarea"),
      F("years_ts", "How many years of TypeScript have you used?", "number"),
      F("why", "Why do you want to work here?", "textarea", { required: false }),
      F("salary", "What are your salary expectations?", "textarea"),
    ];
    const rows = await resolveAnswers(form, {
      profile: getProfile(userId), userId, job: { title: "Engineer", company: "Acme" }, saved: (q) => findSaved(userId, q, "job_x"), human: new Map(),
      resume: { fileId: "fil_resume", source: "tailored" }, coverLetter: async () => null, documentName: () => "Asha Rao - Resume.pdf",
    });
    const by = Object.fromEntries(rows.map((r) => [r.field_id, r]));
    assert.equal(by.first_name.value, "Asha"); assert.equal(by.first_name.provenance, "profile");
    assert.equal(by.email.value, "asha.rao@example.com");
    assert.equal(by.phone.value, "+91 98765 43210");
    assert.equal(by.resume.provenance, "resume"); assert.equal(by.resume.document_id, "fil_resume");
    assert.equal(by.auth_us.value, "No"); assert.equal(by.auth_us.provenance, "derive");
    assert.equal(by.auth_uk.value, "Yes");
    assert.equal(by.sponsor.value, "Yes");
    assert.equal(by.vet.value, "I am not a protected veteran"); assert.equal(by.vet.provenance, "option");
    assert.equal(by.dis.value, "I do not want to answer"); assert.equal(by.dis.provenance, "escape");
    assert.equal(by.gender.value, "Female");
    assert.equal(by.hear.value, "LinkedIn"); assert.equal(by.hear.provenance, "banked");
    assert.equal(by.ai.needs_human, true, "AI-use questions go to the user even with a saved answer"); assert.equal(by.ai.value, null);
    assert.match(String(by.pipeline.value), /Kafka/); assert.equal(by.pipeline.provenance, "history");
    assert.equal(by.invented.needs_human, true, "evidence not in the profile is discarded");
    assert.equal(by.years_ts.needs_human, true);
    assert.equal(by.why.needs_human, false); assert.equal(by.why.why, "Left blank");
    assert.equal(by.salary.value, "1800000 INR per year");
  } finally { mock.handler = null; }
});

test("needs_input: answers are saved for next time and the run is queued again", async () => {
  const { c, userId } = await newUser();
  await setupProfile(c);
  await c.put("/api/autopilot-apply/settings", { enabled: false, tailor: false });
  const t = await c.post("/api/autopilot-apply/trigger", { job_id: addJob({ vendor: "greenhouse", url: "https://job-boards.greenhouse.io/acme/jobs/5" }) });
  const id = t.application_id;
  run("UPDATE apply_applications SET status='needs_input' WHERE id=?", id);
  const { replaceFields } = await import("../server/areas/apply/store.ts");
  const row = (field_id: string, label: string, needs: boolean, value: unknown = null, provenance: string | null = null) => ({ field_id, label, display_label: label, type: "text", required: true, options: [], value, provenance, needs_human: needs, unconfirmed: false, why: null, document_id: null, page: 0 });
  replaceFields(id, [row("email", "Email", false, "asha.rao@example.com", "profile"), row("hear", "How did you hear about this job?", true), row("ai", "Did you use AI to write your answers?", true)]);
  let d = await c.get(`/api/autopilot-apply/applications/${id}`);
  assert.equal(d.needs_you.length, 2); assert.equal(d.summary.gaps, 2);
  const partial = await c.post(`/api/autopilot-apply/applications/${id}/answers`, { answers: [{ field_id: "hear", value: "A friend" }] });
  assert.match(partial.message, /1 required question left/);
  await c.post(`/api/autopilot-apply/applications/${id}/answers`, { answers: [{ field_id: "ai", value: "No" }] });
  d = await c.get(`/api/autopilot-apply/applications/${id}`);
  assert.equal(d.application.status, "paused", "requeued (paused globally)");
  assert.equal(d.answers.find((a: any) => a.field_id === "hear").provenance, "human");
  const saved = await c.get("/api/autoapply-saved-answers");
  const hear = saved.answers.find((a: any) => a.question === "How did you hear about this job?");
  assert.equal(hear.value, "A friend"); assert.equal(hear.only_for_one_job, false);
  assert.equal(saved.answers.find((a: any) => /AI/.test(a.question)).only_for_one_job, true);
  assert.equal(usedQuota(userId), 0);
});

test("saved answers, board password (encrypted at rest) and inbox (IMAP app password) endpoints", async () => {
  const { c, userId } = await newUser();
  upsertSaved(userId, { question: "notice period", value: "30 days", topic: "Availability" });
  let s = await c.get("/api/autoapply-saved-answers");
  assert.equal(s.answers.length, 1);
  const key = s.answers[0].answer_key;
  assert.equal((await c.put("/api/autoapply-saved-answers", { answer_key: key, value: "60 days" })).message, "Answer updated.");
  s = await c.get("/api/autoapply-saved-answers"); assert.equal(s.answers[0].value, "60 days");
  assert.equal((await c.del(`/api/autoapply-saved-answers?answer_key=${encodeURIComponent(key)}`)).message, "Forgotten.");
  assert.equal((await c.get("/api/autoapply-saved-answers")).answers.length, 0);

  assert.equal((await c.get("/api/autoapply-board-password")).saved, false);
  const short = await c.req("PUT", "/api/autoapply-board-password", { password: "short" });
  assert.equal(short.status, 400); assert.match(short.data.error, /at least 8 characters/);
  await c.put("/api/autoapply-board-password", { password: "Corr3ct-Horse-Battery" });
  assert.equal((await c.get("/api/autoapply-board-password")).saved, true);
  const raw = get<{ secret: string }>("SELECT secret FROM apply_board_passwords WHERE user_id=?", userId)!.secret;
  assert.ok(!raw.includes("Horse") && raw.startsWith("v1."));
  assert.equal((await c.post("/api/autoapply-board-password/reveal", {})).password, "Corr3ct-Horse-Battery");
  await c.del("/api/autoapply-board-password");
  assert.equal((await c.get("/api/autoapply-board-password")).saved, false);

  let inbox = await c.get("/api/autoapply-mail");
  assert.equal(inbox.connection_status, "absent"); assert.equal(inbox.available, true);
  assert.equal((await c.post("/api/autoapply-mail/connect", { provider: "imap", consented: false })).status, false);
  setImapVerifier(async (sec) => { if (sec.pass !== "abcdefghijklmnop") throw new Error("auth failed"); });
  const bad = await c.req("POST", "/api/autoapply-mail/connect", { provider: "imap", consented: true, address: "asha@gmail.com", password: "wrong" });
  assert.equal(bad.status, 400); assert.match(bad.data.error, /imap\.gmail\.com/);
  const ok = await c.post("/api/autoapply-mail/connect", { provider: "imap", consented: true, address: "asha@gmail.com", password: "abcd efgh ijkl mnop" });
  assert.equal(ok.connection_status, "active"); assert.equal(ok.provider, "gmail");
  const rawInbox = get<{ secret: string }>("SELECT secret FROM apply_inbox WHERE user_id=?", userId)!.secret;
  assert.ok(!rawInbox.includes("abcdefgh"));
  const g = await c.post("/api/autoapply-mail/connect", { provider: "gmail", consented: true, redirect_url: "/dashboard/auto-apply/x?inbox_return=1" });
  assert.equal(g.status, false, "Gmail OAuth needs GOOGLE_CLIENT_ID");
  await c.del("/api/autoapply-mail");
  inbox = await c.get("/api/autoapply-mail"); assert.equal(inbox.connection_status, "absent");
  setImapVerifier(null);
});

test("verification codes are read from the employer's email", () => {
  const since = new Date(Date.now() - 60_000);
  const msgs = [
    { from: "Newsletter <news@shop.example>", subject: "Your code 111111", date: new Date(), text: "Use code 111111 for 10% off" },
    { from: "Acme Robotics <no-reply@us.greenhouse-mail.io>", subject: "Security code for your application to Acme Robotics", date: new Date(), text: "Copy and paste this code into the security code field on your application: 7X2KQ9PL" },
  ];
  assert.equal(extractCode(msgs, { since, hints: ["Acme Robotics"] })?.code, "7X2KQ9PL");
  const digits = [{ from: "Workday <noreply@myworkday.com>", subject: "Verify your email", date: new Date(), text: "Your verification code is 482913. It expires in 2025 minutes." }];
  assert.equal(extractCode(digits, { since, hints: ["Initech"] })?.code, "482913");
  assert.equal(extractCode([{ ...digits[0]!, date: new Date(Date.now() - 3_600_000) }], { since, hints: [] }), null, "older mail is ignored");
});

test("tailoring task: steps are recorded and followed through /tailoring", async () => {
  const { c, userId } = await newUser();
  await setupProfile(c);
  await c.put("/api/autopilot-apply/settings", { enabled: false, tailor: true });
  const t = await c.post("/api/autopilot-apply/trigger", { job_id: addJob({ vendor: "lever", url: "https://jobs.lever.co/x/33333333-3333-3333-3333-333333333333" }) });
  assert.equal(t.tailoring, true); assert.ok(t.tailor_task_id);
  await waitForJob(t.tailor_task_id, 60_000);
  const tl = await c.get(`/api/autopilot-apply/applications/${t.application_id}/tailoring`);
  assert.ok(tl.data.length >= 1);
  assert.equal(tl.data[0].data_type, "tailor_step");
  assert.match(tl.data[0].message, /Analyzing the role at Acme Robotics/);
  const a = getApp(t.application_id)!;
  assert.equal(a.start_requested, 1);
  assert.ok(["tailored", "original"].includes(a.resume_source!));
  const tracked = get<any>("SELECT * FROM tracker_jobs WHERE user_id=?", userId);
  assert.ok(tracked, "added to the tracker"); assert.equal(a.tracker_job_id, tracked.id);
  const more = await c.get(`/api/autopilot-apply/applications/${t.application_id}/tailoring?last_data_id=${tl.data.at(-1).id}`);
  assert.equal(more.data.length, 0);
});

test("autopilot scheduler: lanes with auto-apply on, best matches first, inside the daily budget; approve in advance", async () => {
  const { c, userId } = await newUser();
  await setupProfile(c);
  await c.put("/api/autopilot-apply/settings", { enabled: true, tailor: false, daily_cap: 2 });
  const t = new Date().toISOString();
  run("INSERT INTO job_lanes (id, user_id, name, enabled, min_band, min_score, data, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)", `lane_a_${userId}`, userId, "Backend", 1, "strong", 78, JSON.stringify({ auto_approve: { enabled: true, review_before_submit: false } }), t, t);
  run("INSERT INTO job_lanes (id, user_id, name, enabled, min_band, min_score, data, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)", `lane_b_${userId}`, userId, "Off lane", 1, "strong", 78, JSON.stringify({ auto_approve: { enabled: false, review_before_submit: true } }), t, t);
  const jobs = [70, 95, 88].map((score) => ({ id: addJob({ vendor: "greenhouse", url: `https://job-boards.greenhouse.io/acme/jobs/${score}` }), score }));
  for (const j of jobs) run("INSERT INTO job_lane_matches (lane_id, job_id, user_id, score, band, cleared, matched_at) VALUES (?,?,?,?,?,?,?)", `lane_a_${userId}`, j.id, userId, j.score, "strong", 1, t);
  const off = addJob({ vendor: "greenhouse", url: "https://job-boards.greenhouse.io/acme/jobs/99" });
  run("INSERT INTO job_lane_matches (lane_id, job_id, user_id, score, band, cleared, matched_at) VALUES (?,?,?,?,?,?,?)", `lane_b_${userId}`, off, userId, 99, "excellent", 1, t);
  await c.put("/api/autopilot-apply/settings", { enabled: false });
  assert.equal((await runAutopilot(userId)).queued, 0, "paused: nothing is queued");
  await c.put("/api/autopilot-apply/settings", { enabled: true });
  const r = await runAutopilot(userId);
  await idle();
  assert.equal(r.queued, 2, "daily budget of 2");
  const rows = (await c.get("/api/autopilot-apply/applications")).applications;
  const scores = rows.map((a: any) => jobs.find((j) => j.id === a.job_id)?.score).sort();
  assert.deepEqual(scores, [88, 95], "best matches first");
  assert.ok(rows.every((a: any) => a.source === "autopilot" && a.approval === "advance" && a.approved_at), "approved in advance by the lane rule");
  assert.ok(!rows.some((a: any) => a.job_id === off), "lanes without auto-apply are ignored");
  assert.equal((await runAutopilot(userId)).queued, 0, "budget spent for today");
  assert.equal(getSettings(userId).daily_cap, 2);
});

test("daily cap: an autopilot run waits for tomorrow once today's budget is spent", async () => {
  const { c, userId } = await newUser();
  await setupProfile(c);
  await c.put("/api/autopilot-apply/settings", { enabled: false, tailor: false, daily_cap: 1 });
  const { trigger, dispatch } = await import("../server/areas/apply/pipeline.ts");
  const a1 = await trigger(userId, addJob({ vendor: "greenhouse", url: "https://job-boards.greenhouse.io/acme/jobs/7" }), { source: "manual" });
  const a2 = await trigger(userId, addJob({ vendor: "greenhouse", url: "https://job-boards.greenhouse.io/acme/jobs/8" }), { source: "autopilot", priority: 90 });
  assert.ok("application_id" in a1 && "application_id" in a2);
  run("UPDATE apply_applications SET started_at=?, status='failed' WHERE id=?", new Date().toISOString(), a1.application_id);
  run("UPDATE apply_applications SET status='queued' WHERE id=?", a2.application_id);
  run("UPDATE apply_settings SET enabled=1 WHERE user_id=?", userId);
  await dispatch();
  const d = await c.get(`/api/autopilot-apply/applications/${a2.application_id}`);
  assert.equal(d.application.status, "queued");
  assert.equal(d.application.error_code, "daily_cap");
  assert.equal(d.application.display.label, "That's today's applications used");
  assert.ok(d.application.run_after > new Date().toISOString());
});

test("cancel withdraws; approve needs a ready application; the receipt lists every answer with its source", async () => {
  const { c } = await newUser();
  await setupProfile(c);
  await c.put("/api/autopilot-apply/settings", { enabled: false, tailor: false });
  const t = await c.post("/api/autopilot-apply/trigger", { job_id: addJob({ vendor: "greenhouse", url: "https://job-boards.greenhouse.io/acme/jobs/9" }) });
  const notReady = await c.req("POST", `/api/autopilot-apply/applications/${t.application_id}/approve`, {});
  assert.equal(notReady.status, 400);
  const x = await c.post(`/api/autopilot-apply/applications/${t.application_id}/cancel`, {});
  assert.equal(x.message, "You withdrew this application.");
  const d = await c.get(`/api/autopilot-apply/applications/${t.application_id}`);
  assert.equal(d.application.status, "cancelled"); assert.ok(d.application.cancelled_at);
  const by = await c.get(`/api/autopilot-apply/applications/by-jobs?job_ids=${d.application.job_id}`);
  assert.equal(by.applications[d.application.job_id].application_status, "cancelled");
  // A cancelled application doesn't block a new one for the same job.
  const again = await c.post("/api/autopilot-apply/trigger", { job_id: d.application.job_id });
  assert.ok(again.application_id && again.application_id !== t.application_id);
});
