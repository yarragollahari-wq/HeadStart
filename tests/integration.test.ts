import { app, signedIn } from "./helpers.ts";
import { board, gh, jobIdOf } from "./jobs-helpers.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { get, run } from "../server/lib/db.ts";
import { sample, upload, RESUME_TEXT } from "./documents-fixtures.ts";
import { buildDocx } from "./profile-fixtures.ts";
import { buildTools, AREA_TOOLS, areaToolHandler, type Surface } from "../server/areas/tools/assistant.ts";
import { callTool } from "../server/areas/mcp/tools.ts";

/** Cross-area wiring (integration): jobs ↔ documents ↔ tracker ↔ apply, assistant tools, MCP, onboarding gate. */
void app;
const applyBuilt = existsSync(path.join(import.meta.dirname, "../server/areas/apply/public.ts"));
let shared: Awaited<ReturnType<typeof signedIn>> | null = null;
const user = async () => (shared ??= await signedIn());
let jobs: { a: string; b: string } | null = null;
async function postings() {
  if (jobs) return jobs;
  const { sourceId } = await board("integ", [
    gh(9101, "Senior React Engineer", "Remote", "<p>We build web apps in React and TypeScript. You will own our design system and work with product teams across the company.</p>", { postedDaysAgo: 1 }),
    gh(9102, "Staff Frontend Engineer", "Berlin, Germany", "<p>Lead the frontend platform: React, TypeScript, GraphQL and performance work for millions of users.</p>", { postedDaysAgo: 2 }),
  ], { name: "Integ Co" });
  jobs = { a: jobIdOf(sourceId, 9101)!, b: jobIdOf(sourceId, 9102)! };
  return jobs;
}
const match = (userId: string, jobId: string) => get<any>("SELECT * FROM job_matches WHERE user_id=? AND job_id=?", userId, jobId);
const tracked = (userId: string, id: string) => get<any>("SELECT * FROM tracker_jobs WHERE user_id=? AND id=?", userId, id);

test("a signed-in user who hasn't finished onboarding can still use every area's API (the gate is client-side)", async () => {
  const { c } = await user();
  assert.equal((await c.get("/api/onboarding")).needsOnboarding, true);
  for (const p of ["/api/profile", "/api/resume/list", "/api/job-tracker/statuses", "/api/job-autopilot/settings", "/api/twin/me", "/api/mcp/connection", "/api/ai/chats?surface=app"]) {
    const r = await c.req("GET", p);
    assert.ok(r.status < 400, `${p} → ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
  }
});

test("jobs → Tailor my resume: tailored copy, match tailored + linked, tracker entry with the resume; re-tailor keeps 'applied'", async () => {
  const { c, userId } = await user();
  const { a } = await postings();
  const noResume = await c.req("POST", "/api/job-autopilot/tailor", { job_id: a });
  assert.equal(noResume.status, 400); assert.equal(noResume.data.code, "no_resume");
  const { resume_id: base } = await c.post("/api/resume/save", { name: "Base", data_json: sample(), template_id: 14 });

  const caps = await c.get("/api/job-autopilot/capabilities");
  assert.equal(caps.tailor, true); assert.equal(caps.tracker, true);
  const r = await c.post("/api/job-autopilot/tailor", { job_id: a });
  assert.ok(r.resume_id && r.resume_id !== base, "a new resume");
  assert.ok(r.tracker_job_id);
  const m = match(userId, a);
  assert.equal(m.status, "tailored"); assert.equal(m.tailored_resume_id, r.resume_id); assert.equal(m.tracker_job_id, r.tracker_job_id); assert.ok(m.tailored_at);
  const t = tracked(userId, r.tracker_job_id);
  assert.equal(t.job_id, a); assert.equal(t.status, "saved"); assert.equal(t.resume_id, r.resume_id);
  const copy = await c.get(`/api/resume/find?resume_id=${r.resume_id}`);
  assert.equal(copy.job_title, "Senior React Engineer"); assert.equal(copy.created_from, "job_tracker");
  const detail = await c.get(`/api/job-autopilot/job-detail?job_id=${a}`);
  assert.equal(detail.job.match_status, "tailored"); assert.equal(detail.job.tailored_resume_id, r.resume_id);

  // Applied on the company site, then tailored again: nothing moves backwards, no duplicate tracker row.
  await c.post("/api/job-autopilot/job-applied", { job_id: a });
  assert.equal(tracked(userId, r.tracker_job_id).status, "applied");
  const again = await c.post("/api/job-autopilot/tailor", { job_id: a, base_resume_id: base });
  assert.equal(again.tracker_job_id, r.tracker_job_id);
  assert.equal(match(userId, a).status, "applied"); assert.equal(match(userId, a).tailored_resume_id, again.resume_id);
  assert.equal(tracked(userId, r.tracker_job_id).status, "applied"); assert.equal(tracked(userId, r.tracker_job_id).resume_id, again.resume_id);
  assert.equal(get<any>("SELECT COUNT(*) n FROM tracker_jobs WHERE user_id=? AND job_id=?", userId, a).n, 1);
});

test("jobs → Apply: apply/public startApply when built, a clear 501 until then", async () => {
  const { c } = await user();
  const { b } = await postings();
  const r = await c.req("POST", "/api/job-autopilot/apply", { job_id: b });
  if (!applyBuilt) { assert.equal(r.status, 501); assert.equal(r.data.code, "not_available"); assert.match(r.data.recovery, /company site/); }
  else assert.notEqual(r.status, 501, JSON.stringify(r.data)); // apply is mid-build in parallel; its own tests own the behaviour
  assert.equal((await c.req("POST", "/api/job-autopilot/apply", { job_id: "job_nope" })).status, 404);
  assert.equal((await c.get(`/api/job-autopilot/capabilities`)).auto_apply, applyBuilt && r.status !== 501);
});

test("AI assistant: every area-owned tool resolves to a real handler; jobs and tracker tools run end to end", async () => {
  const surfaces: Surface[] = ["free-tools", "onboarding", "app", "resume-builder", "cover-letter"];
  const declared = new Set<string>();
  for (const s of surfaces) for (const t of buildTools(s, { userId: "", chatId: "", surface: s, context: {} })) { declared.add(t.name); assert.equal(typeof t.run, "function"); }
  const unresolved: string[] = [];
  for (const name of Object.keys(AREA_TOOLS)) {
    assert.ok(declared.has(name), `${name} is wired but not offered on any surface`);
    if (!(await areaToolHandler(name))) unresolved.push(name);
  }
  assert.deepEqual(unresolved, [], `tools without a handler: ${unresolved.join(", ")}`);

  const { userId } = await user();
  const { b } = await postings();
  const tools = Object.fromEntries(buildTools("app", { userId, chatId: "chat_x", surface: "app", context: {} }).map((t) => [t.name, t]));
  const found: any = await tools.findMatchingJobs!.run({ query: "frontend" });
  assert.equal(found.ok, true); assert.ok(found.jobs.some((j: any) => j.job_id === b), JSON.stringify(found).slice(0, 400));
  const saved: any = await tools.saveJob!.run({ job_id: b });
  assert.ok(saved.tracker_job_id); assert.equal(match(userId, b).status, "saved");
  const mine: any = await tools.listJobMatches!.run({ status: "saved" });
  assert.ok(mine.jobs.some((j: any) => j.job_id === b));
  const list: any = await tools.listTrackedJobs!.run({ status: "saved" });
  assert.ok(list.jobs.some((j: any) => j.id === saved.tracker_job_id));
  const added: any = await tools.addJobToTracker!.run({ title: "Platform Engineer", company: "Globex", status: "saved" });
  await tools.updateTrackedJobStatus!.run({ trackerJobId: added.tracker_job_id, status: "interviewing" });
  assert.equal(tracked(userId, added.tracker_job_id).status, "interviewing");
  await assert.rejects(Promise.resolve(tools.updateTrackedJobStatus!.run({ trackerJobId: "nope", status: "applied" })), /isn't in the tracker/);
  const tailored: any = await tools.tailorResumeForJob!.run({ job_id: b });
  assert.ok(tailored.resume_id); assert.equal(match(userId, b).tailored_resume_id, tailored.resume_id);
  assert.equal(tracked(userId, saved.tracker_job_id).resume_id, tailored.resume_id);
});

test("MCP update_resume_entry edits one entry through documents/public.ts updateResumeEntry", async () => {
  const { c, userId } = await user();
  const { resume_id } = await c.post("/api/resume/save", { name: "MCP", data_json: sample(), template_id: 14 });
  const call = async (args: unknown) => (await callTool("update_resume_entry", args, { userId }))!;
  const upd = await call({ resume_id, section_code: "work-experience", entry_index: 1, fields: { "job-title": "Senior Software Engineer II" } });
  assert.equal(upd.isError, false, upd.content[0]!.text);
  let r = await c.get(`/api/resume/find?resume_id=${resume_id}`);
  assert.equal(r.data_json.resume["work-experience-job-title_1"], "Senior Software Engineer II");
  assert.equal(r.data_json.resume["work-experience-company-name_1"], "Webly", "other fields untouched");
  const add = await call({ resume_id, section_code: "skill", fields: { category: "Cloud", values: ["AWS", "GCP"] } });
  assert.equal(add.isError, false, add.content[0]!.text); assert.equal((add.structuredContent as any).entry_index, 2);
  const proj = await call({ resume_id, section_code: "certification", fields: { title: "AWS Solutions Architect" } });
  assert.equal(proj.isError, false, proj.content[0]!.text);
  r = await c.get(`/api/resume/find?resume_id=${resume_id}`);
  assert.deepEqual(r.data_json.resume["skill-values_2"], ["AWS", "GCP"]);
  assert.equal(r.data_json.sectionsCount.skill, 3);
  assert.ok(r.data_json.sectionsOrder.some((s: any) => s.code === "certification") && !r.data_json.hiddenSections.some((s: any) => s.code === "certification"), "a hidden section with new data is shown");
  const summary = await call({ resume_id, section_code: "summary", fields: { profile: "<p>New summary</p>" } });
  assert.equal(summary.isError, false); assert.equal((summary.structuredContent as any).entry_index, 0);
  for (const [args, re] of [
    [{ resume_id, section_code: "work-experience", fields: { nope: "x" } }, /has no field "nope"/],
    [{ resume_id, section_code: "made-up", fields: { a: "x" } }, /Unknown section/],
    [{ resume_id, section_code: "education", entry_index: 7, fields: { degree: "MSc" } }, /doesn't exist/],
    [{ resume_id: "res_nope", section_code: "education", fields: { degree: "MSc" } }, /No resume with id/],
  ] as const) { const e = await call(args); assert.equal(e.isError, true); assert.match(e.content[0]!.text, re); }
});

test("documents created for a tracked job (?tracker_job_id=) are linked to it", async () => {
  const { c, userId } = await user();
  const { id: tj } = await c.post("/api/job-tracker/create", { job_title: "Data Engineer", company_name: "Initech", job_location: "Remote", status: "saved" });
  const { resume_id } = await c.post("/api/resume/save", { template_id: 14, job_title: "Data Engineer", skills: "SQL, Python", created_from: "job_tracker", job_id: tj });
  assert.equal(tracked(userId, tj).resume_id, resume_id);
  const { cover_letter_id } = await c.post("/api/cover-letter/create", { template_id: 21, job_id: tj });
  assert.equal(tracked(userId, tj).cover_letter_id, cover_letter_id);
  run("DELETE FROM tracker_jobs WHERE id=?", tj);
});

test("assistant upload card → openInBuilder: the chat's file id becomes a document upload the builder can read", async () => {
  const { c, userId } = await user();
  const docx = new File([(await buildDocx(RESUME_TEXT)) as Uint8Array<ArrayBuffer>], "cv.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  const up = await upload(app, c.cookie, "/api/ai/resume-upload", docx);
  assert.equal(up.status, 200, JSON.stringify(up.data)); assert.ok(up.data.upload_id);
  const tools = Object.fromEntries(buildTools("app", { userId, chatId: "chat_y", surface: "app", context: {} }).map((t) => [t.name, t]));
  const r: any = await tools.openInBuilder!.run({ intent: "ats_check", source: "uploaded_file", upload_id: up.data.upload_id });
  assert.equal(r.ok, true); assert.match(r.url, /^\/resume-builder\/.+mode=report/);
  const docUpload = get<any>("SELECT * FROM document_uploads WHERE user_id=? AND file_id=?", userId, up.data.upload_id);
  assert.ok(docUpload); assert.equal(docUpload.status, "completed"); assert.match(docUpload.text, /Jessica/);
  const again: any = await tools.openInBuilder!.run({ intent: "improve", source: "uploaded_file", upload_id: up.data.upload_id });
  assert.ok(again.resume_id);
  assert.equal(get<any>("SELECT COUNT(*) n FROM document_uploads WHERE user_id=? AND file_id=?", userId, up.data.upload_id).n, 1, "adopted once");
});
