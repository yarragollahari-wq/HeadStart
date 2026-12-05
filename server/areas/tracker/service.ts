import { all, get, insert, json, now, run, tx, update } from "../../lib/db.ts";
import { newId } from "../../lib/util.ts";
import { badRequest, notFound } from "../../lib/http.ts";
import { fileUrl, getFile } from "../../lib/files.ts";
import { CHECKLISTS, DEFAULT_STATUSES, type Column } from "./content.ts";
import { generateInitialOrder, placeJob } from "./order.ts";
import { areaFn, docName, rows } from "./deps.ts";

/* ---------- statuses (job_tracker_statuses preference) ---------- */
export function getStatuses(userId: string): Column[] {
  const r = get<{ statuses: string }>("SELECT statuses FROM tracker_settings WHERE user_id=?", userId);
  const list = json<Column[]>(r?.statuses, []);
  return list.length ? list : DEFAULT_STATUSES.map((s) => ({ ...s }));
}
export function saveStatuses(userId: string, cols: Column[]): Column[] {
  const seen = new Set<string>();
  const clean = cols.filter((c) => c.value && !seen.has(c.value) && seen.add(c.value)).map((c) => ({ name: c.name.trim().slice(0, 60), value: c.value, color: c.color, visible: c.visible !== false }));
  if (!clean.length) throw badRequest("Keep at least one status");
  run("INSERT INTO tracker_settings (user_id, statuses, updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET statuses=excluded.statuses, updated_at=excluded.updated_at", userId, JSON.stringify(clean), now());
  return clean;
}
const assertStatus = (userId: string, status: string) => {
  if (!getStatuses(userId).some((s) => s.value === status)) throw badRequest(`Unknown status "${status}"`, "unknown_status");
};

/* ---------- jobs ---------- */
export type JobInput = {
  job_title: string; company_name: string; job_location?: string; status: string; job_description?: string | null;
  employment_type?: string | null; application_deadline?: string | null; min_salary?: number | null; max_salary?: number | null;
  original_job_post_url?: string | null; notes?: string | null; excitement_level?: number; seq_no?: number | null;
  resume_id?: string | null; cover_letter_id?: string | null; external_documents?: string[]; job_id?: string | null; source?: string;
};
export type Filters = { status?: string; location?: string; min_saved_date?: string; max_saved_date?: string; stale_days?: number; search_text?: string };

const own = (userId: string, id: string) => {
  const j = get<any>("SELECT * FROM tracker_jobs WHERE id=? AND user_id=?", id, userId);
  if (!j) throw notFound("Job");
  return j;
};
export const getTrackerJob = (userId: string, id: string) => get<any>("SELECT * FROM tracker_jobs WHERE id=? AND user_id=?", id, userId);

function where(userId: string, f: Filters, withStatus = true) {
  const w = ["user_id=?"]; const p: any[] = [userId];
  if (withStatus && f.status && f.status !== "all") { w.push("status=?"); p.push(f.status); }
  if (f.location) { w.push("job_location LIKE ?"); p.push(`%${f.location}%`); }
  if (f.min_saved_date) { w.push("substr(saved_date,1,10)>=?"); p.push(f.min_saved_date.slice(0, 10)); }
  if (f.max_saved_date) { w.push("substr(saved_date,1,10)<=?"); p.push(f.max_saved_date.slice(0, 10)); }
  if (f.stale_days) { w.push("status_changed_at<=? AND updated_at<=?"); const cut = new Date(Date.now() - f.stale_days * 864e5).toISOString(); p.push(cut, cut); }
  const q = f.search_text?.trim();
  if (q) { w.push("(job_title LIKE ? OR company_name LIKE ? OR job_location LIKE ?)"); p.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  return { sql: w.join(" AND "), p };
}
export function listJobs(userId: string, f: Filters & { page?: number; page_size?: number; sort?: "order" | "recent" }) {
  const { sql, p } = where(userId, f);
  const size = Math.min(Math.max(f.page_size ?? 10, 1), 100); const page = Math.max(f.page ?? 1, 1);
  const order = f.sort === "recent" ? "updated_at DESC" : "seq_no IS NULL, seq_no ASC, updated_at DESC";
  const jobs = all<any>(`SELECT * FROM tracker_jobs WHERE ${sql} ORDER BY ${order} LIMIT ? OFFSET ?`, ...p, size, (page - 1) * size);
  const total = get<{ n: number }>(`SELECT COUNT(*) n FROM tracker_jobs WHERE ${sql}`, ...p)!.n;
  return { jobs, total_count: total };
}
export function statusCount(userId: string, f: Filters = {}) {
  const { sql, p } = where(userId, f, false);
  const out: Record<string, number> = { all: 0 };
  for (const s of getStatuses(userId)) out[s.value] = 0;
  for (const r of all<{ status: string; n: number }>(`SELECT status, COUNT(*) n FROM tracker_jobs WHERE ${sql} GROUP BY status`, ...p)) { out[r.status] = r.n; out.all += r.n; }
  return out;
}
const event = (jobId: string, type: string) => insert("tracker_events", { id: newId("tev"), tracker_job_id: jobId, type, created_at: now() });

export function createJob(userId: string, i: JobInput) {
  assertStatus(userId, i.status);
  const t = now(); const id = newId("tjb");
  const column = all<any>("SELECT id, seq_no, updated_at FROM tracker_jobs WHERE user_id=? AND status=?", userId, i.status);
  const deadline = i.application_deadline || new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  tx(() => {
    insert("tracker_jobs", {
      id, user_id: userId, job_title: i.job_title.trim(), company_name: i.company_name.trim(), job_location: (i.job_location ?? "").trim(), status: i.status,
      job_description: i.job_description || null, employment_type: i.employment_type || null, application_deadline: deadline,
      min_salary: i.min_salary ?? null, max_salary: i.max_salary ?? null, original_job_post_url: i.original_job_post_url || null, notes: i.notes || null,
      excitement_level: clampStars(i.excitement_level), seq_no: i.seq_no ?? generateInitialOrder(column), resume_id: i.resume_id || null, cover_letter_id: i.cover_letter_id || null,
      job_id: i.job_id || null, source: i.source ?? "manual", status_changed_at: t, saved_date: t, created_at: t, updated_at: t,
    });
    event(id, i.status);
    if (i.notes?.trim()) insert("tracker_notes", { id: newId("tnt"), tracker_job_id: id, note_text: i.notes.trim(), created_at: t, updated_at: t });
    for (const d of i.external_documents ?? []) linkExternal(userId, id, d);
  });
  return own(userId, id);
}
const clampStars = (n?: number | null) => Math.max(0, Math.min(5, Math.round(n ?? 0)));
const PATCHABLE = ["job_title", "company_name", "job_location", "status", "job_description", "employment_type", "application_deadline", "min_salary", "max_salary", "original_job_post_url", "excitement_level", "seq_no", "resume_id", "cover_letter_id"] as const;
export function updateJob(userId: string, id: string, patch: Partial<JobInput>) {
  const j = own(userId, id);
  const set: Record<string, unknown> = {};
  for (const k of PATCHABLE) if (k in patch && (patch as any)[k] !== undefined) set[k] = (patch as any)[k] === "" ? null : (patch as any)[k];
  if (set.job_title === null || set.company_name === null) throw badRequest("Job title and company are required");
  if (set.job_location === null) set.job_location = "";
  if ("excitement_level" in set) set.excitement_level = clampStars(set.excitement_level as number);
  const t = now();
  tx(() => {
    if (set.status && set.status !== j.status) {
      assertStatus(userId, set.status as string);
      set.status_changed_at = t;
      if (!("seq_no" in set)) set.seq_no = generateInitialOrder(all<any>("SELECT id, seq_no, updated_at FROM tracker_jobs WHERE user_id=? AND status=?", userId, set.status as string));
      event(id, set.status as string);
    }
    update("tracker_jobs", { id }, { ...set, updated_at: t });
  });
  return own(userId, id);
}
export function deleteJob(userId: string, id: string) { own(userId, id); run("DELETE FROM tracker_jobs WHERE id=?", id); }
export function bulkUpdate(userId: string, jobs: { id: string; seq_no: number }[]) {
  tx(() => { for (const j of jobs) run("UPDATE tracker_jobs SET seq_no=? WHERE id=? AND user_id=?", j.seq_no, j.id, userId); });
}
/** Drag and drop: put a job at `index` of `status` using the JobOrder algorithm (§2.4), rebalancing when needed. */
export function moveJob(userId: string, id: string, status: string, index: number) {
  const j = own(userId, id);
  assertStatus(userId, status);
  const column = all<any>("SELECT id, seq_no, updated_at FROM tracker_jobs WHERE user_id=? AND status=?", userId, status);
  const r = placeJob(column, id, index);
  const t = now();
  tx(() => {
    for (const c of r.changed) run("UPDATE tracker_jobs SET seq_no=? WHERE id=?", c.seq_no, c.id);
    if (status !== j.status) { event(id, status); run("UPDATE tracker_jobs SET status=?, status_changed_at=?, seq_no=?, updated_at=? WHERE id=?", status, t, r.seq_no, t, id); }
    else run("UPDATE tracker_jobs SET seq_no=?, updated_at=? WHERE id=?", r.seq_no, t, id);
  });
  return { job: own(userId, id), rebalanced: r.rebalanced, changed: r.changed };
}

export async function findJob(userId: string, id: string) {
  const j = own(userId, id);
  return { ...j, external_documents: jobExternalDocs(id), resume: await docInfo(userId, "resume", j.resume_id), cover_letter: await docInfo(userId, "cover_letter", j.cover_letter_id) };
}
export const events = (userId: string, id: string) => { own(userId, id); return all<any>("SELECT type, created_at FROM tracker_events WHERE tracker_job_id=? ORDER BY created_at", id); };

/* ---------- checklist ---------- */
export function checklist(userId: string, id: string, status: string) {
  own(userId, id);
  return {
    checklist: CHECKLISTS[status] ?? [],
    completed_status: all<any>("SELECT checklist_id, is_completed FROM tracker_checklist_done WHERE tracker_job_id=?", id).map((r) => ({ checklist_id: r.checklist_id, is_completed: !!r.is_completed })),
  };
}
export function setChecklist(userId: string, id: string, checklistId: string, done: boolean) {
  own(userId, id);
  if (!Object.values(CHECKLISTS).flat().some((c) => c.id === checklistId)) throw notFound("Checklist item");
  run("INSERT INTO tracker_checklist_done (tracker_job_id, checklist_id, is_completed, updated_at) VALUES (?,?,?,?) ON CONFLICT(tracker_job_id, checklist_id) DO UPDATE SET is_completed=excluded.is_completed, updated_at=excluded.updated_at", id, checklistId, done ? 1 : 0, now());
}

/* ---------- notes ---------- */
export const listNotes = (userId: string, id: string) => { own(userId, id); return all<any>("SELECT id, note_text, created_at, updated_at FROM tracker_notes WHERE tracker_job_id=? ORDER BY created_at DESC", id); };
export function addNote(userId: string, id: string, text: string) {
  own(userId, id); const t = now(); const nid = newId("tnt");
  insert("tracker_notes", { id: nid, tracker_job_id: id, note_text: text.trim(), created_at: t, updated_at: t });
  touch(id);
  return get<any>("SELECT id, note_text, created_at FROM tracker_notes WHERE id=?", nid);
}
export function editNote(userId: string, id: string, noteId: string, text: string) {
  own(userId, id);
  if (!run("UPDATE tracker_notes SET note_text=?, updated_at=? WHERE id=? AND tracker_job_id=?", text.trim(), now(), noteId, id)) throw notFound("Note");
}
export function deleteNote(userId: string, id: string, noteId: string) {
  own(userId, id);
  if (!run("DELETE FROM tracker_notes WHERE id=? AND tracker_job_id=?", noteId, id)) throw notFound("Note");
}
const touch = (id: string) => run("UPDATE tracker_jobs SET updated_at=? WHERE id=?", now(), id);

/* ---------- contacts ---------- */
export type ContactInput = { name: string; email?: string | null; phone_number?: string | null; position?: string | null; description?: string | null; linkedin_url?: string | null };
const ownContact = (userId: string, id: string) => { const c = get<any>("SELECT * FROM contacts WHERE id=? AND user_id=?", id, userId); if (!c) throw notFound("Contact"); return c; };
export function createContact(userId: string, i: ContactInput) {
  const id = newId("con"); const t = now();
  insert("contacts", { id, user_id: userId, ...cleanContact(i), created_at: t, updated_at: t });
  return ownContact(userId, id);
}
function cleanContact(i: ContactInput) {
  const name = i.name.trim();
  if (!name) throw badRequest("Contact name is required");
  return { name, email: i.email?.trim() || null, phone_number: i.phone_number?.trim() || null, position: i.position?.trim() || null, description: i.description?.trim() || null, linkedin_url: i.linkedin_url?.trim() || null };
}
export function updateContact(userId: string, id: string, i: ContactInput) { ownContact(userId, id); update("contacts", { id }, { ...cleanContact(i), updated_at: now() }); return ownContact(userId, id); }
export function deleteContact(userId: string, id: string) { ownContact(userId, id); run("DELETE FROM contacts WHERE id=?", id); }
export function listContacts(userId: string, o: { page?: number; page_size?: number; query?: string }) {
  const size = Math.min(Math.max(o.page_size ?? 12, 1), 100); const page = Math.max(o.page ?? 1, 1);
  const q = o.query?.trim(); const w = q ? "AND (name LIKE ? OR email LIKE ? OR position LIKE ? OR phone_number LIKE ?)" : ""; const p = q ? [`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`] : [];
  return {
    contacts: all<any>(`SELECT * FROM contacts WHERE user_id=? ${w} ORDER BY updated_at DESC LIMIT ? OFFSET ?`, userId, ...p, size, (page - 1) * size),
    total_count: get<{ n: number }>(`SELECT COUNT(*) n FROM contacts WHERE user_id=? ${w}`, userId, ...p)!.n,
  };
}
export const searchContacts = (userId: string, query: string) => listContacts(userId, { query, page_size: 25 }).contacts;
export function jobContacts(userId: string, jobId: string) {
  own(userId, jobId);
  const contacts = all<any>("SELECT c.* FROM tracker_job_contacts jc JOIN contacts c ON c.id=jc.contact_id WHERE jc.tracker_job_id=? ORDER BY jc.created_at DESC", jobId);
  return { contacts, total_count: contacts.length };
}
export function attachContact(userId: string, jobId: string, contactId: string) {
  own(userId, jobId); ownContact(userId, contactId);
  run("INSERT OR IGNORE INTO tracker_job_contacts (tracker_job_id, contact_id, created_at) VALUES (?,?,?)", jobId, contactId, now());
}
export function detachContact(userId: string, jobId: string, contactId: string) { own(userId, jobId); run("DELETE FROM tracker_job_contacts WHERE tracker_job_id=? AND contact_id=?", jobId, contactId); }

/* ---------- interviews ---------- */
export type InterviewInput = { interview_date: string; format_code: string; type_code: string; notes?: string };
const ownInterview = (userId: string, id: string) => {
  const i = get<any>("SELECT i.* FROM interviews i JOIN tracker_jobs j ON j.id=i.tracker_job_id WHERE i.id=? AND j.user_id=?", id, userId);
  if (!i) throw notFound("Interview");
  return i;
};
function interviewFull(i: any) {
  return {
    ...i,
    questions: all<any>("SELECT id, question, answer FROM interview_questions WHERE interview_id=? ORDER BY created_at", i.id),
    interviewers: all<any>("SELECT ii.id, ii.contact_id, c.name, c.email, c.phone_number, c.position FROM interview_interviewers ii JOIN contacts c ON c.id=ii.contact_id WHERE ii.interview_id=? ORDER BY ii.created_at", i.id),
  };
}
export const listInterviews = (userId: string, jobId: string) => { own(userId, jobId); return all<any>("SELECT * FROM interviews WHERE tracker_job_id=? ORDER BY interview_date DESC, created_at DESC", jobId).map(interviewFull); };
export const getInterview = (userId: string, id: string) => interviewFull(ownInterview(userId, id));
export function createInterview(userId: string, jobId: string, i: InterviewInput) {
  own(userId, jobId); const id = newId("ivw"); const t = now();
  insert("interviews", { id, tracker_job_id: jobId, interview_date: i.interview_date, format_code: i.format_code, type_code: i.type_code, notes: i.notes ?? "", created_at: t, updated_at: t });
  touch(jobId);
  return id;
}
export function updateInterview(userId: string, id: string, i: InterviewInput) { ownInterview(userId, id); update("interviews", { id }, { interview_date: i.interview_date, format_code: i.format_code, type_code: i.type_code, notes: i.notes ?? "", updated_at: now() }); }
export function deleteInterview(userId: string, id: string) { ownInterview(userId, id); run("DELETE FROM interviews WHERE id=?", id); }
export function addQuestion(userId: string, interviewId: string, question: string, answer = "") {
  ownInterview(userId, interviewId); const id = newId("ivq");
  insert("interview_questions", { id, interview_id: interviewId, question: question.trim(), answer: answer.trim(), created_at: now() });
  return id;
}
export function editQuestion(userId: string, interviewId: string, qid: string, question: string, answer = "") {
  ownInterview(userId, interviewId);
  if (!run("UPDATE interview_questions SET question=?, answer=? WHERE id=? AND interview_id=?", question.trim(), answer.trim(), qid, interviewId)) throw notFound("Question");
}
export function deleteQuestion(userId: string, interviewId: string, qid: string) { ownInterview(userId, interviewId); run("DELETE FROM interview_questions WHERE id=? AND interview_id=?", qid, interviewId); }
export function addInterviewer(userId: string, interviewId: string, contactId: string) {
  ownInterview(userId, interviewId); ownContact(userId, contactId);
  if (get("SELECT 1 FROM interview_interviewers WHERE interview_id=? AND contact_id=?", interviewId, contactId)) throw badRequest("This contact is already an interviewer");
  const id = newId("ivr");
  insert("interview_interviewers", { id, interview_id: interviewId, contact_id: contactId, created_at: now() });
  return id;
}
export function removeInterviewer(userId: string, interviewId: string, interviewerId: string) {
  ownInterview(userId, interviewId);
  if (!run("DELETE FROM interview_interviewers WHERE id=? AND interview_id=?", interviewerId, interviewId)) throw notFound("Interviewer");
}

/* ---------- external documents ---------- */
const extRow = (d: any) => ({ id: d.id, document_name: d.document_name, document_url: fileUrl(d.file_id), mime: d.mime, created_date: d.created_date });
export function createExternalDoc(userId: string, fileId: string, name: string) {
  const f = getFile(fileId);
  if (!f || f.user_id !== userId) throw notFound("File");
  const id = newId("ext");
  insert("external_documents", { id, user_id: userId, document_name: name.trim().slice(0, 200) || f.filename, file_id: f.id, mime: f.mime, created_date: now() });
  return extRow(get<any>("SELECT * FROM external_documents WHERE id=?", id));
}
export const listExternalDocs = (userId: string) => all<any>("SELECT * FROM external_documents WHERE user_id=? ORDER BY created_date DESC", userId).map(extRow);
export function renameExternalDoc(userId: string, id: string, name: string) {
  if (!name.trim()) throw badRequest("Enter a document name");
  if (!run("UPDATE external_documents SET document_name=? WHERE id=? AND user_id=?", name.trim().slice(0, 200), id, userId)) throw notFound("Document");
}
export function deleteExternalDoc(userId: string, id: string) { if (!run("DELETE FROM external_documents WHERE id=? AND user_id=?", id, userId)) throw notFound("Document"); }
export function linkExternal(userId: string, jobId: string, docId: string) {
  if (!get("SELECT 1 FROM external_documents WHERE id=? AND user_id=?", docId, userId)) throw notFound("Document");
  run("INSERT OR IGNORE INTO tracker_job_external_docs (tracker_job_id, document_id, created_at) VALUES (?,?,?)", jobId, docId, now());
}
export function unlinkExternal(userId: string, jobId: string, docId: string) { own(userId, jobId); run("DELETE FROM tracker_job_external_docs WHERE tracker_job_id=? AND document_id=?", jobId, docId); }
const jobExternalDocs = (jobId: string) => all<any>("SELECT d.* FROM tracker_job_external_docs l JOIN external_documents d ON d.id=l.document_id WHERE l.tracker_job_id=? ORDER BY l.created_at DESC", jobId).map(extRow);

/* ---------- documents area (resumes, cover letters) ---------- */
export type DocLite = { id: string; name: string; job_title?: string | null; job_description?: string | null; updated_at?: string | null; url: string };
const resumeUrl = (id: string) => `/resume-builder/${id}`;
const coverUrl = (id: string) => `/cover-letter-builder/${id}`;
export async function compactResumes(userId: string): Promise<{ available: boolean; resumes: DocLite[] }> {
  const f = await areaFn("documents", "listResumes");
  if (!f) return { available: false, resumes: [] };
  return { available: true, resumes: rows(await f(userId)).map((r: any) => ({ id: String(r.id), name: docName(r, "Untitled resume"), job_title: r.job_title ?? null, job_description: r.job_description ?? null, updated_at: r.updated_at ?? r.last_updated_date ?? r.created_at ?? null, url: resumeUrl(String(r.id)) })) };
}
export async function compactCoverLetters(userId: string): Promise<{ available: boolean; cover_letters: DocLite[] }> {
  const f = await areaFn("documents", "listCoverLetters");
  if (!f) return { available: false, cover_letters: [] };
  return { available: true, cover_letters: rows(await f(userId)).map((r: any) => ({ id: String(r.id), name: docName(r, "Untitled cover letter"), updated_at: r.updated_at ?? r.created_at ?? null, url: coverUrl(String(r.id)) })) };
}
async function docInfo(userId: string, kind: "resume" | "cover_letter", id: string | null) {
  if (!id) return null;
  const list = kind === "resume" ? (await compactResumes(userId)).resumes : (await compactCoverLetters(userId)).cover_letters;
  const d = list.find((x) => x.id === id);
  return { id, name: d?.name ?? (kind === "resume" ? "Resume" : "Cover letter"), url: kind === "resume" ? resumeUrl(id) : coverUrl(id) };
}

/* ---------- profile completeness (spec 04 §1.3, helper zr) ---------- */
const COMPLETENESS: Record<string, string[]> = {
  "personal-information": ["first-name", "last-name", "phone-number", "email", "job-title", "experience-level", "linkedin-url", "city", "country"],
  "work-experience": ["company-name", "job-title", "city", "country", "from-date", "to-date"],
  education: ["institution-name", "field-of-study", "degree", "city", "country"],
  skill: ["category", "values"],
};
const filled = (v: any) => {
  if (v == null) return false;
  if (Array.isArray(v)) return v.some((x) => String(x).trim());
  if (typeof v === "object") return Object.keys(v).length > 0;
  return String(v).split(",").some((x) => x.trim());
};
export function profileCompleteness(data: Record<string, any>, sectionsCount: Record<string, number> = {}): number {
  let score = 0;
  for (const [sec, fields] of Object.entries(COMPLETENESS)) {
    const n = Math.max(1, sectionsCount[`user-profile-${sec}`] ?? 1);
    for (let i = 0; i < n; i++) {
      const got = fields.filter((f) => filled(data[`user-profile-${sec}-${f}_${i}`])).length;
      score += (got / fields.length) * (25 / n);
    }
  }
  return Math.min(100, Math.round(score));
}

export { DEFAULT_STATUSES };
