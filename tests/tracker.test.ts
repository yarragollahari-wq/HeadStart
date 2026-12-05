import { app, signedIn } from "./helpers.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  INITIAL_GAP, MAX_SAFE_ORDER, MIN_GAP, calculateNewOrder, calculateOrderForPosition, generateInitialOrder, getJobOrder,
  needsRebalancing, placeJob, rebalanceJobs, sortColumn,
} from "../server/areas/tracker/order.ts";

void app;
// Sign-up is rate limited (8 per window), so tests that don't need a clean account share one.
let shared: Awaited<ReturnType<typeof signedIn>> | null = null;
const sharedUser = async () => (shared ??= await signedIn());
const job = (title: string, extra: Record<string, unknown> = {}) => ({ job_title: title, company_name: "Acme", job_location: "Remote", status: "saved", ...extra });

/* ---------- ordering algorithm (spec 04 §2.4) ---------- */
test("generateInitialOrder puts new jobs on top", () => {
  assert.equal(generateInitialOrder([]), Math.floor(INITIAL_GAP / 2));
  assert.equal(generateInitialOrder([{ id: "a", seq_no: 4000 }, { id: "b", seq_no: 9000 }]), 2000);
  // Missing seq_no counts as INITIAL_GAP for the min.
  assert.equal(generateInitialOrder([{ id: "a", seq_no: null }]), Math.floor(INITIAL_GAP / 2));
  // min of 1 → half is 0 → falls back to max + gap.
  assert.equal(generateInitialOrder([{ id: "a", seq_no: 1 }, { id: "b", seq_no: 5000 }]), 5000 + INITIAL_GAP);
  // ...unless that overflows: midpoint of min and max.
  assert.equal(generateInitialOrder([{ id: "a", seq_no: 1 }, { id: "b", seq_no: MAX_SAFE_ORDER }]), Math.floor(1 + (MAX_SAFE_ORDER - 1) / 2));
});
test("calculateNewOrder covers every neighbour case", () => {
  assert.equal(calculateNewOrder(undefined, undefined), INITIAL_GAP);
  assert.equal(calculateNewOrder(undefined, 10_000), 5000);
  assert.equal(calculateNewOrder(undefined, MIN_GAP), -1);
  assert.equal(calculateNewOrder(undefined, 1500), -1); // next - half < MIN_GAP
  assert.equal(calculateNewOrder(5000, undefined), 5000 + INITIAL_GAP);
  assert.equal(calculateNewOrder(MAX_SAFE_ORDER, undefined), -1);
  assert.equal(calculateNewOrder(1000, 9000), 5000);
  assert.equal(calculateNewOrder(1000, 2500), -1);
  assert.equal(calculateNewOrder(1000.5, 1001), -1);
});
test("position helpers, sorting and rebalancing", () => {
  const sorted = [{ id: "a", seq_no: 10 }, { id: "b", seq_no: 20 }, { id: "c", seq_no: 30 }];
  assert.deepEqual(calculateOrderForPosition(sorted, 0), { next: 10 });
  assert.deepEqual(calculateOrderForPosition(sorted, 1), { prev: 10, next: 20 });
  assert.deepEqual(calculateOrderForPosition(sorted, 3), { prev: 30 });
  assert.equal(getJobOrder({ id: "x", updated_at: "2026-01-01T00:00:00.000Z" }), Date.parse("2026-01-01T00:00:00.000Z"));
  const col = sortColumn([{ id: "n1", seq_no: null, updated_at: "2026-01-01" }, { id: "s2", seq_no: 2 }, { id: "n2", seq_no: null, updated_at: "2026-02-01" }, { id: "s1", seq_no: 1 }]);
  assert.deepEqual(col.map((j) => j.id), ["s1", "s2", "n2", "n1"]);
  assert.equal(needsRebalancing(sorted), true);
  assert.equal(needsRebalancing([{ id: "a", seq_no: 1e6 }, { id: "b", seq_no: 3e6 }]), false);
  assert.equal(needsRebalancing([{ id: "a", seq_no: MAX_SAFE_ORDER + 10 }]), true);
  assert.deepEqual(rebalanceJobs([{ id: "b", seq_no: 5 }, { id: "a", seq_no: 1 }]).map((j) => [j.id, j.seq_no]), [["a", INITIAL_GAP], ["b", 2 * INITIAL_GAP]]);
});
test("placeJob rebalances a crowded column and keeps the drop position", () => {
  const column = [{ id: "a", seq_no: 1000 }, { id: "b", seq_no: 1500 }, { id: "c", seq_no: 2000 }];
  const r = placeJob(column, "z", 1);
  assert.equal(r.rebalanced, true);
  const final = sortColumn([...column.map((j) => ({ ...j, seq_no: r.changed.find((c) => c.id === j.id)?.seq_no ?? j.seq_no })), { id: "z", seq_no: r.seq_no }]);
  assert.deepEqual(final.map((j) => j.id), ["a", "z", "b", "c"]);
  const easy = placeJob([{ id: "a", seq_no: INITIAL_GAP }, { id: "b", seq_no: 2 * INITIAL_GAP }], "z", 2);
  assert.equal(easy.rebalanced, false);
  assert.equal(easy.seq_no, 3 * INITIAL_GAP);
});

/* ---------- jobs CRUD, status counts, filters ---------- */
test("job CRUD, defaults, events and status counts", async () => {
  const { c } = await signedIn();
  const { statuses } = await c.get("/api/job-tracker/statuses");
  assert.deepEqual(statuses.map((s: any) => s.value), ["saved", "applied", "interviewing", "negotiating", "offer-accepted", "offer-declined", "rejected", "archived"]);
  const bad = await c.req("POST", "/api/job-tracker/create", { job_title: "", company_name: "X", status: "saved" });
  assert.equal(bad.status, 400);
  const a = await c.post("/api/job-tracker/create", job("Engineer", { notes: "First note", min_salary: "100000", max_salary: 150000 }));
  assert.ok(a.id);
  const found = await c.get(`/api/job-tracker/find?job_id=${a.id}`);
  assert.equal(found.job_title, "Engineer");
  assert.equal(found.min_salary, 100000);
  assert.equal(found.seq_no, INITIAL_GAP / 2);
  // Deadline defaults to today + 7.
  assert.equal(found.application_deadline, new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10));
  const b = await c.post("/api/job-tracker/create", job("Designer"));
  assert.ok((await c.get(`/api/job-tracker/find?job_id=${b.id}`)).seq_no < found.seq_no, "newer job goes on top");
  await c.post(`/api/job-tracker/update?job_id=${a.id}`, { status: "applied", excitement_level: 4 });
  const counts = await c.get("/api/job-tracker/status-count");
  assert.equal(counts.all, 2); assert.equal(counts.saved, 1); assert.equal(counts.applied, 1); assert.equal(counts.interviewing, 0);
  const ev = await c.get(`/api/job-tracker/events?job_id=${a.id}`);
  assert.deepEqual(ev.events.map((e: any) => e.type), ["saved", "applied"]);
  const notes = await c.get(`/api/job-tracker/notes/get?job_id=${a.id}`);
  assert.equal(notes.notes_list[0].note_text, "First note");
  const search = await c.get("/api/job-tracker/dashboard/search?search_text=design&page=1&page_size=10");
  assert.deepEqual(search.jobs.map((j: any) => j.job_title), ["Designer"]);
  const applied = await c.get("/api/job-tracker/dashboard?status=applied");
  assert.equal(applied.total_count, 1);
  assert.equal((await c.get("/api/job-tracker/dashboard?status=applied&stale_days=14")).total_count, 0, "not stale yet");
  assert.equal((await c.req("POST", `/api/job-tracker/update?job_id=${a.id}`, { status: "nope" })).status, 400);
  await c.post(`/api/job-tracker/delete?job_id=${b.id}`);
  assert.equal((await c.get("/api/job-tracker/status-count")).all, 1);
  // Another user cannot see it.
  const other = await signedIn();
  assert.equal((await other.c.req("GET", `/api/job-tracker/find?job_id=${a.id}`)).status, 404);
});

test("move and bulk update use the ordering algorithm", async () => {
  const { c } = await signedIn();
  const ids: string[] = [];
  for (const t of ["A", "B", "C"]) ids.unshift((await c.post("/api/job-tracker/create", job(t))).id); // C, B, A top to bottom
  const col = async (s: string) => (await c.get(`/api/job-tracker/dashboard?status=${s}&page_size=50`)).jobs.map((j: any) => j.job_title);
  assert.deepEqual(await col("saved"), ["C", "B", "A"]);
  const aId = ids[2]!;
  await c.post("/api/job-tracker/move", { job_id: aId, status: "saved", index: 0 });
  assert.deepEqual(await col("saved"), ["A", "C", "B"]);
  await c.post("/api/job-tracker/move", { job_id: aId, status: "interviewing", index: 0 });
  assert.deepEqual(await col("interviewing"), ["A"]);
  const counts = await c.get("/api/job-tracker/status-count");
  assert.equal(counts.saved, 2); assert.equal(counts.interviewing, 1);
  // Crowd the saved column so the next move must rebalance.
  const saved = (await c.get("/api/job-tracker/dashboard?status=saved")).jobs;
  await c.post("/api/job-tracker/bulk-update", { jobs: saved.map((j: any, i: number) => ({ id: j.id, seq_no: 1000 + i * 10 })) });
  const r = await c.post("/api/job-tracker/move", { job_id: aId, status: "saved", index: 1 });
  assert.equal(r.rebalanced, true);
  assert.deepEqual(await col("saved"), ["C", "A", "B"]);
});

test("custom statuses persist and validate", async () => {
  const { c } = await signedIn();
  const { statuses } = await c.get("/api/job-tracker/statuses");
  const next = [...statuses.map((s: any) => (s.value === "archived" ? { ...s, visible: false } : s)), { name: "Phone Screen", value: "phone-screen", color: "#EC4899", visible: true }];
  await c.put("/api/job-tracker/statuses", { statuses: next });
  const got = (await c.get("/api/job-tracker/statuses")).statuses;
  assert.equal(got.at(-1).value, "phone-screen");
  assert.equal(got.find((s: any) => s.value === "archived").visible, false);
  const j = await c.post("/api/job-tracker/create", job("PM", { status: "phone-screen" }));
  assert.equal((await c.get("/api/job-tracker/status-count"))["phone-screen"], 1);
  assert.ok(j.id);
});

/* ---------- checklist, notes, contacts, interviews, email templates, external docs ---------- */
test("checklist and notes", async () => {
  const { c } = await sharedUser();
  const { id } = await c.post("/api/job-tracker/create", job("Analyst"));
  const cl = await c.get(`/api/job-tracker/checklist?job_id=${id}&status=saved`);
  assert.ok(cl.checklist.length >= 3);
  await c.post(`/api/job-tracker/checklist-update?job_id=${id}`, { checklist_id: cl.checklist[0].id, is_completed: true });
  const after = await c.get(`/api/job-tracker/checklist?job_id=${id}&status=saved`);
  assert.deepEqual(after.completed_status, [{ checklist_id: cl.checklist[0].id, is_completed: true }]);
  const { note } = await c.post("/api/job-tracker/notes/create", { job_id: id, note_text: "Call recruiter" });
  await c.put(`/api/job-tracker/notes/update?job_id=${id}&note_id=${note.id}`, { note_text: "Called recruiter" });
  assert.equal((await c.get(`/api/job-tracker/notes/get?job_id=${id}`)).notes_list[0].note_text, "Called recruiter");
  await c.del(`/api/job-tracker/notes/delete?job_id=${id}&note_id=${note.id}`);
  assert.equal((await c.get(`/api/job-tracker/notes/get?job_id=${id}`)).notes_list.length, 0);
});

test("contacts: CRUD, search, attach to job, interviewers", async () => {
  const { c } = await signedIn();
  const created = await c.post("/api/contacts/create", { name: "Jane Recruiter", email: "jane@acme.com", phone_number: "+1-5551234", position: "HR Manager" });
  assert.equal(created.message, "Contact with name Jane Recruiter saved successfully");
  await c.post("/api/contacts/create", { name: "Bob Engineer", position: "Software Engineer" });
  assert.equal((await c.req("POST", "/api/contacts/create", { name: " " })).status, 400);
  assert.equal((await c.get("/api/contacts/search?query=jane")).contacts.length, 1);
  assert.equal((await c.get("/api/contacts/dashboard?page=1&page_size=10")).total_count, 2);
  await c.post(`/api/contacts/update?contact_id=${created.id}`, { name: "Jane R.", email: "jane@acme.com", linkedin_url: "https://linkedin.com/in/jane" });
  const { id: jobId } = await c.post("/api/job-tracker/create", job("Engineer"));
  await c.post(`/api/contacts/add-contact-to-job?job_id=${jobId}&contact_id=${created.id}`);
  const jc = await c.get(`/api/contacts/list-by-job?job_id=${jobId}`);
  assert.equal(jc.total_count, 1); assert.equal(jc.contacts[0].linkedin_url, "https://linkedin.com/in/jane");

  // Interviews with questions and interviewers.
  assert.equal((await c.req("POST", `/api/interviews/create?job_id=${jobId}`, { interview_date: "", format_code: "video", type_code: "technical" })).status, 400);
  const { interview_id } = await c.post(`/api/interviews/create?job_id=${jobId}`, { interview_date: "2026-12-01", format_code: "video", type_code: "technical", notes: "System design" });
  const { question_id } = await c.post(`/api/interviews/questions/add?interview_id=${interview_id}`, { question: "Design a URL shortener", answer: "Hash + KV store" });
  await c.post(`/api/interviews/questions/edit?interview_id=${interview_id}&question_id=${question_id}`, { question: "Design a URL shortener", answer: "Base62 ids in a KV store" });
  const { interviewer_id } = await c.post(`/api/interviews/interviewers/add?interview_id=${interview_id}`, { contact_id: created.id });
  assert.equal((await c.req("POST", `/api/interviews/interviewers/add?interview_id=${interview_id}`, { contact_id: created.id })).status, 400);
  let list = (await c.get(`/api/interviews/list-by-job?job_id=${jobId}`)).interviews;
  assert.equal(list.length, 1);
  assert.equal(list[0].questions[0].answer, "Base62 ids in a KV store");
  assert.equal(list[0].interviewers[0].name, "Jane R.");
  await c.post(`/api/interviews/update?interview_id=${interview_id}`, { interview_date: "2026-12-02", format_code: "panel", type_code: "final-interview", notes: "" });
  await c.post(`/api/interviews/interviewers/delete?interview_id=${interview_id}&interviewer_id=${interviewer_id}`);
  list = (await c.get(`/api/interviews/list-by-job?job_id=${jobId}`)).interviews;
  assert.equal(list[0].format_code, "panel"); assert.equal(list[0].interviewers.length, 0);
  await c.post(`/api/interviews/delete?interview_id=${interview_id}`);
  assert.equal((await c.get(`/api/interviews/list-by-job?job_id=${jobId}`)).interviews.length, 0);

  await c.post(`/api/contacts/delete?contact_id=${created.id}`);
  assert.equal((await c.get(`/api/contacts/list-by-job?job_id=${jobId}`)).total_count, 0);
});

test("email templates are filled from the job", async () => {
  const { c } = await sharedUser();
  const { id } = await c.post("/api/job-tracker/create", job("Data Scientist", { company_name: "Globex", status: "interviewing" }));
  const ctx = (await c.get("/api/emails/templates-context?state=interviewing")).email_contexts;
  assert.ok(ctx.length >= 1);
  const t = await c.get(`/api/emails/list?state=interviewing&context=${ctx[0].code}&job_id=${id}`);
  assert.ok(t.total_count >= 1);
  assert.match(t.email_templates[0].template_content, /Globex/);
  assert.match(t.email_templates[0].template_content, /Data Scientist/);
  // Custom statuses fall back to a library.
  assert.ok((await c.get("/api/emails/templates-context?state=my-custom")).email_contexts.length >= 1);
});

test("external documents: upload, link, rename, unlink", async () => {
  const { c } = await sharedUser();
  const { id } = await c.post("/api/job-tracker/create", job("Writer"));
  const form = new FormData();
  form.append("file", new File([new TextEncoder().encode("%PDF-1.4 test")], "portfolio.pdf", { type: "application/pdf" }));
  const up = await app.request("/api/external_document/upload", { method: "POST", headers: { cookie: c.cookie }, body: form });
  assert.equal(up.status, 200);
  const { document } = await up.json() as any;
  assert.match(document.document_url, /^\/uploads\//);
  const bad = new FormData(); bad.append("file", new File(["x"], "evil.exe"));
  assert.equal((await app.request("/api/external_document/upload", { method: "POST", headers: { cookie: c.cookie }, body: bad })).status, 400);
  await c.post(`/api/job-tracker/link-external-document?job_id=${id}`, { external_documents: [document.id] });
  assert.equal((await c.get(`/api/job-tracker/find?job_id=${id}`)).external_documents.length, 1);
  await c.put(`/api/external_document/update?document_id=${document.id}`, { document_name: "Portfolio 2026" });
  assert.equal((await c.get("/api/external_document/get")).documents[0].document_name, "Portfolio 2026");
  await c.post(`/api/job-tracker/unlink-external-document?job_id=${id}&document_id=${document.id}`);
  assert.equal((await c.get(`/api/job-tracker/find?job_id=${id}`)).external_documents.length, 0);
  // Document linking at create time.
  const j2 = await c.post("/api/job-tracker/create", job("Editor", { external_documents: [document.id] }));
  assert.equal((await c.get(`/api/job-tracker/find?job_id=${j2.id}`)).external_documents.length, 1);
});

test("public.ts: addToTracker, updateTrackerStatus, linkDocument", async () => {
  const { userId, c } = await sharedUser();
  const pub = await import("../server/areas/tracker/public.ts");
  const { trackerJobId } = await pub.addToTracker(userId, { title: "SRE", company: "Initech", url: "https://initech.example/jobs/1", status: "saved", jobId: "job_1" });
  const again = await pub.addToTracker(userId, { title: "SRE", company: "Initech", url: null, status: "applied", jobId: "job_1" });
  assert.equal(again.trackerJobId, trackerJobId);
  assert.equal((await c.get(`/api/job-tracker/find?job_id=${trackerJobId}`)).status, "applied");
  await pub.updateTrackerStatus(userId, trackerJobId, "interviewing");
  await pub.linkDocument(userId, trackerJobId, { kind: "resume", id: "res_1" });
  const j = await c.get(`/api/job-tracker/find?job_id=${trackerJobId}`);
  assert.equal(j.status, "interviewing"); assert.equal(j.resume_id, "res_1");
  await assert.rejects(pub.updateTrackerStatus(userId, trackerJobId, "bogus"));
});

test("dashboard home reports profile completeness", async () => {
  const { c, userId } = await signedIn();
  const { saveProfile } = await import("../server/lib/profile.ts");
  const home = await c.get("/api/tracker/home");
  assert.equal(home.completeness, 0);
  const d: Record<string, any> = {};
  for (const f of ["first-name", "last-name", "phone-number", "email", "job-title", "experience-level", "linkedin-url", "city", "country"]) d[`user-profile-personal-information-${f}_0`] = "x";
  for (const f of ["category"]) d[`user-profile-skill-${f}_0`] = "Tech";
  d["user-profile-skill-values_0"] = ["SQL"];
  saveProfile(userId, { sections: [], sectionsCount: {}, data: d });
  assert.equal((await c.get("/api/tracker/home")).completeness, 50);
  const r = await c.req("POST", "/api/tracker/home/build-from-profile", {});
  assert.equal(r.status, 400);
  assert.equal(r.data.code, "profile_incomplete");
});
