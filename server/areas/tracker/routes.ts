import type { Hono, Context } from "hono";
import { z } from "zod";
import { requireUser } from "../../lib/auth.ts";
import { badRequest, body, notFound, query } from "../../lib/http.ts";
import { extractText, saveUpload } from "../../lib/files.ts";
import { getProfile, saveProfile } from "../../lib/profile.ts";
import { MODELS, structured } from "../../lib/ai/openrouter.ts";
import { get } from "../../lib/db.ts";
import * as S from "./service.ts";
import { emailContexts, emailTemplates, fillTemplate, INTERVIEW_FORMATS, INTERVIEW_TYPES, STATUS_PALETTE } from "./content.ts";
import { requireAreaFn } from "./deps.ts";

const uid = (c: Context) => requireUser(c).id;
const q = (c: Context, k: string) => { const v = c.req.query(k); if (!v) throw badRequest(`${k} is required`); return v; };
const opt = <T extends z.ZodTypeAny>(s: T) => s.optional().nullable();
const num = z.union([z.number(), z.string().transform((s, ctx) => { if (s.trim() === "") return null; const n = Number(s); if (!Number.isFinite(n)) { ctx.addIssue({ code: "custom", message: "must be a number" }); return z.NEVER; } return n; })]);

const JobBody = z.object({
  job_title: z.string().trim().min(1, "Enter all required details*").max(300), company_name: z.string().trim().min(1, "Enter all required details*").max(300),
  job_location: z.string().trim().max(300).default(""), status: z.string().min(1), job_description: opt(z.string().max(60_000)),
  employment_type: opt(z.string().max(100)), application_deadline: opt(z.string().max(40)), min_salary: opt(num), max_salary: opt(num),
  original_job_post_url: opt(z.string().max(2000)), notes: opt(z.string().max(20_000)), excitement_level: z.number().int().min(0).max(5).default(0),
  seq_no: opt(z.number()), resume_id: opt(z.string()), cover_letter_id: opt(z.string()), external_documents: z.array(z.string()).default([]), job_id: opt(z.string()),
});
const JobPatch = z.object({
  job_title: z.string().trim().min(1).max(300).optional(), company_name: z.string().trim().min(1).max(300).optional(), job_location: z.string().trim().max(300).optional(),
  status: z.string().min(1).optional(), job_description: opt(z.string().max(60_000)), employment_type: opt(z.string().max(100)), application_deadline: opt(z.string().max(40)),
  min_salary: opt(num), max_salary: opt(num), original_job_post_url: opt(z.string().max(2000)), excitement_level: z.number().int().min(0).max(5).optional(),
  seq_no: opt(z.number()), resume_id: opt(z.string()), cover_letter_id: opt(z.string()),
});
const Filters = z.object({
  page: z.coerce.number().int().min(1).default(1), page_size: z.coerce.number().int().min(1).max(100).default(10), status: z.string().optional(),
  location: z.string().optional(), min_saved_date: z.string().optional(), max_saved_date: z.string().optional(), stale_days: z.coerce.number().int().min(1).max(365).optional(),
  search_text: z.string().optional(), sort: z.enum(["order", "recent"]).optional(),
});
const Column = z.object({ name: z.string().trim().min(1).max(60), value: z.string().min(1).max(80), color: z.string().regex(/^#[0-9a-fA-F]{3,8}$/), visible: z.boolean().default(true) });
const Contact = z.object({ name: z.string().trim().min(1, "Contact name is required").max(200), email: opt(z.string().max(300)), phone_number: opt(z.string().max(40)), position: opt(z.string().max(200)), description: opt(z.string().max(5000)), linkedin_url: opt(z.string().max(500)) });
const Interview = z.object({ interview_date: z.string().min(8, "Please fill all required fields"), format_code: z.string().min(1, "Please fill all required fields"), type_code: z.string().min(1, "Please fill all required fields"), notes: z.string().max(20_000).default("") });
const QA = z.object({ question: z.string().trim().min(1, "Enter a question").max(5000), answer: z.string().max(20_000).default("") });

export function mountTracker(app: Hono) {
  /* statuses */
  app.get("/api/job-tracker/statuses", (c) => c.json({ statuses: S.getStatuses(uid(c)), palette: STATUS_PALETTE }));
  app.put("/api/job-tracker/statuses", async (c) => { const b = await body(c, z.object({ statuses: z.array(Column).min(1) })); return c.json({ statuses: S.saveStatuses(uid(c), b.statuses) }); });

  /* jobs */
  app.get("/api/job-tracker/dashboard", (c) => c.json(S.listJobs(uid(c), query(c, Filters))));
  app.get("/api/job-tracker/dashboard/search", (c) => c.json(S.listJobs(uid(c), query(c, Filters))));
  app.get("/api/job-tracker/status-count", (c) => c.json(S.statusCount(uid(c), query(c, Filters.partial()))));
  app.post("/api/job-tracker/create", async (c) => { const u = uid(c); const j = S.createJob(u, await body(c, JobBody)); return c.json({ message: "Job added successfully", id: j.id, job: j }); });
  app.post("/api/job-tracker/update", async (c) => { const j = S.updateJob(uid(c), q(c, "job_id"), await body(c, JobPatch)); return c.json({ message: "Job updated successfully", job: j }); });
  app.post("/api/job-tracker/delete", (c) => { S.deleteJob(uid(c), q(c, "job_id")); return c.json({ message: "Job deleted successfully" }); });
  app.post("/api/job-tracker/bulk-update", async (c) => { const b = await body(c, z.object({ jobs: z.array(z.object({ id: z.string(), seq_no: z.number() })).max(5000) })); S.bulkUpdate(uid(c), b.jobs); return c.json({ message: "Updated" }); });
  app.post("/api/job-tracker/move", async (c) => { const b = await body(c, z.object({ job_id: z.string(), status: z.string(), index: z.number().int().min(0) })); return c.json(S.moveJob(uid(c), b.job_id, b.status, b.index)); });
  app.get("/api/job-tracker/find", async (c) => c.json(await S.findJob(uid(c), q(c, "job_id"))));
  app.get("/api/job-tracker/events", (c) => c.json({ events: S.events(uid(c), q(c, "job_id")) }));
  app.get("/api/job-tracker/checklist", (c) => { const u = uid(c); const id = q(c, "job_id"); return c.json(S.checklist(u, id, c.req.query("status") || S.getTrackerJob(u, id)?.status || "saved")); });
  app.post("/api/job-tracker/checklist-update", async (c) => { const b = await body(c, z.object({ checklist_id: z.string(), is_completed: z.boolean() })); S.setChecklist(uid(c), q(c, "job_id"), b.checklist_id, b.is_completed); return c.json({ message: "Checklist updated successfully" }); });
  app.get("/api/job-tracker/documents", async (c) => { const u = uid(c); const [r, cl] = await Promise.all([S.compactResumes(u), S.compactCoverLetters(u)]); return c.json({ resumes: r.resumes, cover_letters: cl.cover_letters, external_documents: S.listExternalDocs(u), available: { resumes: r.available, cover_letters: cl.available } }); });
  app.get("/api/job-tracker/meta", (c) => c.json({ interview_types: INTERVIEW_TYPES, interview_formats: INTERVIEW_FORMATS, palette: STATUS_PALETTE }));

  /* notes */
  app.get("/api/job-tracker/notes/get", (c) => c.json({ notes_list: S.listNotes(uid(c), q(c, "job_id")) }));
  app.post("/api/job-tracker/notes/create", async (c) => { const b = await body(c, z.object({ job_id: z.string(), note_text: z.string().trim().min(1, "Write a note first").max(20_000) })); return c.json({ message: "Note added successfully", note: S.addNote(uid(c), b.job_id, b.note_text) }); });
  app.put("/api/job-tracker/notes/update", async (c) => { const b = await body(c, z.object({ note_text: z.string().trim().min(1).max(20_000) })); S.editNote(uid(c), q(c, "job_id"), q(c, "note_id"), b.note_text); return c.json({ message: "Note updated successfully" }); });
  app.delete("/api/job-tracker/notes/delete", (c) => { S.deleteNote(uid(c), q(c, "job_id"), q(c, "note_id")); return c.json({ message: "Note deleted successfully" }); });

  /* external documents */
  app.post("/api/external_document/upload", async (c) => {
    const u = uid(c); const form = await c.req.formData();
    const f = await saveUpload(u, "tracker_external_document", form.get("file"), { maxBytes: 2 * 1024 * 1024, accept: /\.(pdf|docx?)$|application\/pdf|msword|wordprocessingml/i });
    return c.json({ message: "Document uploaded successfully", document: S.createExternalDoc(u, f.id, String(form.get("document_name") || f.filename)) });
  });
  app.get("/api/external_document/get", (c) => c.json({ documents: S.listExternalDocs(uid(c)) }));
  app.put("/api/external_document/update", async (c) => { const b = await body(c, z.object({ document_name: z.string().max(200) })); S.renameExternalDoc(uid(c), q(c, "document_id"), b.document_name); return c.json({ message: "Document renamed successfully" }); });
  app.delete("/api/external_document/delete", (c) => { S.deleteExternalDoc(uid(c), q(c, "document_id")); return c.json({ message: "Document deleted successfully" }); });
  app.post("/api/job-tracker/link-external-document", async (c) => {
    const u = uid(c); const id = q(c, "job_id"); const b = await body(c, z.object({ external_documents: z.array(z.string()).max(50) }));
    if (!S.getTrackerJob(u, id)) throw notFound("Job"); for (const d of b.external_documents) S.linkExternal(u, id, d);
    return c.json({ message: "Documents linked successfully" });
  });
  app.post("/api/job-tracker/unlink-external-document", (c) => { S.unlinkExternal(uid(c), q(c, "job_id"), q(c, "document_id")); return c.json({ message: "External document unlinked successfully" }); });

  /* email templates */
  app.get("/api/emails/templates-context", (c) => c.json({ email_contexts: emailContexts(c.req.query("state") || "saved") }));
  app.get("/api/emails/list", (c) => {
    const u = requireUser(c); const state = c.req.query("state") || "saved";
    const jobId = c.req.query("job_id"); const job = jobId ? S.getTrackerJob(u.id, jobId) : null;
    const contact = jobId ? get<any>("SELECT c.name FROM tracker_job_contacts jc JOIN contacts c ON c.id=jc.contact_id WHERE jc.tracker_job_id=? ORDER BY jc.created_at LIMIT 1", jobId) : null;
    const iv = jobId ? get<any>("SELECT interview_date FROM interviews WHERE tracker_job_id=? ORDER BY interview_date DESC LIMIT 1", jobId) : null;
    const prof = getProfile(u.id).data;
    const name = [prof["user-profile-personal-information-first-name_0"], prof["user-profile-personal-information-last-name_0"]].filter(Boolean).join(" ") || u.name;
    const vars = { your_name: name, company: job?.company_name, job_title: job?.job_title, contact_name: contact?.name?.split(" ")[0], interview_date: iv?.interview_date ? new Date(iv.interview_date).toDateString() : null };
    const list = emailTemplates(state, c.req.query("context") || "").map((t) => ({ ...t, template_subject: fillTemplate(t.template_subject, vars), template_content: fillTemplate(t.template_content, vars) }));
    return c.json({ email_templates: list, total_count: list.length });
  });

  /* contacts */
  app.get("/api/contacts/dashboard", (c) => c.json(S.listContacts(uid(c), query(c, z.object({ page: z.coerce.number().int().min(1).default(1), page_size: z.coerce.number().int().min(1).max(100).default(12), query: z.string().optional() })))));
  app.get("/api/contacts/search", (c) => c.json({ contacts: S.searchContacts(uid(c), c.req.query("query") ?? "") }));
  app.post("/api/contacts/create", async (c) => { const ct = S.createContact(uid(c), await body(c, Contact)); return c.json({ message: `Contact with name ${ct.name} saved successfully`, id: ct.id, name: ct.name, contact: ct }); });
  app.post("/api/contacts/update", async (c) => { const ct = S.updateContact(uid(c), q(c, "contact_id"), await body(c, Contact)); return c.json({ message: "Contact updated successfully", contact: ct }); });
  app.post("/api/contacts/delete", (c) => { S.deleteContact(uid(c), q(c, "contact_id")); return c.json({ message: "Contact deleted successfully" }); });
  app.get("/api/contacts/list-by-job", (c) => c.json(S.jobContacts(uid(c), q(c, "job_id"))));
  app.post("/api/contacts/add-contact-to-job", (c) => { S.attachContact(uid(c), q(c, "job_id"), q(c, "contact_id")); return c.json({ message: "Contact attached successfully" }); });
  app.post("/api/contacts/remove-contact-from-job", (c) => { S.detachContact(uid(c), q(c, "job_id"), q(c, "contact_id")); return c.json({ message: "Contact removed successfully" }); });

  /* interviews */
  app.get("/api/interviews/list-by-job", (c) => c.json({ interviews: S.listInterviews(uid(c), q(c, "job_id")) }));
  app.get("/api/interviews/get", (c) => c.json({ interview: S.getInterview(uid(c), q(c, "interview_id")) }));
  app.post("/api/interviews/create", async (c) => { const id = S.createInterview(uid(c), q(c, "job_id"), await body(c, Interview)); return c.json({ message: "Interview saved successfully", interview_id: id }); });
  app.post("/api/interviews/update", async (c) => { const id = q(c, "interview_id"); S.updateInterview(uid(c), id, await body(c, Interview)); return c.json({ message: "Interview updated successfully", interview_id: id }); });
  app.post("/api/interviews/delete", (c) => { S.deleteInterview(uid(c), q(c, "interview_id")); return c.json({ message: "Interview deleted successfully" }); });
  app.post("/api/interviews/questions/add", async (c) => { const b = await body(c, QA); return c.json({ message: "Question saved successfully", question_id: S.addQuestion(uid(c), q(c, "interview_id"), b.question, b.answer) }); });
  app.post("/api/interviews/questions/edit", async (c) => { const b = await body(c, QA); S.editQuestion(uid(c), q(c, "interview_id"), q(c, "question_id"), b.question, b.answer); return c.json({ message: "Question updated successfully" }); });
  app.post("/api/interviews/questions/delete", (c) => { S.deleteQuestion(uid(c), q(c, "interview_id"), q(c, "question_id")); return c.json({ message: "Question deleted successfully" }); });
  app.post("/api/interviews/interviewers/add", async (c) => { const b = await body(c, z.object({ contact_id: z.string() })); return c.json({ message: "Interviewer added successfully", interviewer_id: S.addInterviewer(uid(c), q(c, "interview_id"), b.contact_id) }); });
  app.post("/api/interviews/interviewers/delete", (c) => { S.removeInterviewer(uid(c), q(c, "interview_id"), q(c, "interviewer_id")); return c.json({ message: "Interviewer removed successfully" }); });

  /* dashboard home */
  app.get("/api/tracker/home", async (c) => {
    const u = requireUser(c); const p = getProfile(u.id);
    const r = await S.compactResumes(u.id);
    return c.json({ completeness: S.profileCompleteness(p.data, p.sectionsCount), resumes: r.resumes.slice(0, 10), total_count: r.resumes.length, documents_available: r.available, counts: S.statusCount(u.id) });
  });
  /** DashboardWelcomeModal: upload a resume and auto-fill the empty parts of the profile with what it says. */
  app.post("/api/tracker/home/import-resume", async (c) => {
    const u = requireUser(c); const form = await c.req.formData();
    const f = await saveUpload(u.id, "resume_upload", form.get("file"), { maxBytes: 2 * 1024 * 1024, accept: /\.(pdf|docx)$|application\/pdf|wordprocessingml/i });
    const text = (await extractText(f).catch(() => "")).slice(0, 30_000);
    if (!text.trim()) throw badRequest("We couldn't read text from this file. Please upload a text-based PDF or DOCX.", "no_text");
    const s = z.string().max(500).nullable();
    const { data } = await structured({
      model: MODELS.fast, userId: u.id, usageKind: "profile_import", schemaName: "resume_profile",
      schema: z.object({
        personal: z.object({ first_name: s, last_name: s, email: s, phone: s, job_title: s, city: s, country: s, linkedin_url: s }),
        experience: z.array(z.object({ company: s, title: s, city: s, country: s, from: s, to: s, description: z.string().max(4000).nullable() })).max(15),
        education: z.array(z.object({ institution: s, degree: s, field: s, city: s, country: s, from: s, to: s })).max(8),
        skills: z.array(z.string().max(80)).max(60),
      }),
      messages: [{ role: "system", content: "Extract the candidate's details from this resume. Copy only what the resume states; use null when something is absent. Dates as YYYY-MM when known. Never invent anything." }, { role: "user", content: text }],
    });
    const doc = getProfile(u.id); const d = doc.data; let filled = 0;
    const put = (k: string, v: unknown) => { if (v == null || v === "" || (Array.isArray(v) && !v.length)) return; const cur = d[k]; if (cur != null && cur !== "" && !(Array.isArray(cur) && !cur.length)) return; d[k] = v; filled++; };
    const P = "user-profile";
    const pi = data.personal;
    put(`${P}-personal-information-first-name_0`, pi.first_name); put(`${P}-personal-information-last-name_0`, pi.last_name); put(`${P}-personal-information-email_0`, pi.email);
    put(`${P}-personal-information-phone-number_0`, pi.phone); put(`${P}-personal-information-job-title_0`, pi.job_title); put(`${P}-personal-information-city_0`, pi.city);
    put(`${P}-personal-information-country_0`, pi.country); put(`${P}-personal-information-linkedin-url_0`, pi.linkedin_url);
    const hasAny = (sec: string) => Object.keys(d).some((k) => k.startsWith(`${P}-${sec}-`) && d[k] != null && d[k] !== "");
    if (!hasAny("work-experience")) data.experience.forEach((e, i) => { put(`${P}-work-experience-company-name_${i}`, e.company); put(`${P}-work-experience-job-title_${i}`, e.title); put(`${P}-work-experience-city_${i}`, e.city); put(`${P}-work-experience-country_${i}`, e.country); put(`${P}-work-experience-from-date_${i}`, e.from); put(`${P}-work-experience-to-date_${i}`, e.to); put(`${P}-work-experience-description_${i}`, e.description); });
    if (!hasAny("education")) data.education.forEach((e, i) => { put(`${P}-education-institution-name_${i}`, e.institution); put(`${P}-education-degree_${i}`, e.degree); put(`${P}-education-field-of-study_${i}`, e.field); put(`${P}-education-city_${i}`, e.city); put(`${P}-education-country_${i}`, e.country); put(`${P}-education-from-date_${i}`, e.from); put(`${P}-education-to-date_${i}`, e.to); });
    if (!hasAny("skill") && data.skills.length) { put(`${P}-skill-category_0`, "Skills"); put(`${P}-skill-values_0`, data.skills); }
    saveProfile(u.id, doc);
    return c.json({ ok: true, filled, completeness: S.profileCompleteness(doc.data, doc.sectionsCount), upload_id: f.id });
  });
  app.post("/api/tracker/home/build-from-profile", async (c) => {
    const u = requireUser(c); const p = getProfile(u.id);
    if (S.profileCompleteness(p.data, p.sectionsCount) < 70) throw badRequest("Complete your profile to start building your smart resume with AI!", "profile_incomplete");
    const f = await requireAreaFn<(u: string, o?: any) => Promise<{ resumeId: string }>>("documents", "createResumeFromProfile", "Building a resume from your profile");
    const r = await f(u.id, {});
    return c.json({ resume_id: r.resumeId, url: `/resume-builder/${r.resumeId}` });
  });
  app.post("/api/tracker/home/tailor", async (c) => {
    const u = requireUser(c);
    const b = await body(c, z.object({ resume_id: z.string().nullable().optional(), job_description: z.string().trim().min(10, "Please enter a valid job description (minimum 10 characters)").max(60_000), job_title: z.string().max(300).optional(), company_name: z.string().max(300).optional(), tracker_job_id: z.string().optional() }));
    const f = await requireAreaFn<(u: string, o: any) => Promise<{ resumeId: string }>>("documents", "tailorResumeToJob", "Tailoring a resume");
    const r = await f(u.id, { baseResumeId: b.resume_id ?? null, job: { title: b.job_title ?? "", company: b.company_name ?? "", description: b.job_description } });
    if (b.tracker_job_id && S.getTrackerJob(u.id, b.tracker_job_id)) S.updateJob(u.id, b.tracker_job_id, { resume_id: r.resumeId });
    return c.json({ resume_id: r.resumeId, url: `/resume-builder/${r.resumeId}` });
  });
  app.post("/api/tracker/home/cover-letter", async (c) => {
    const u = requireUser(c); const b = await body(c, z.object({ tracker_job_id: z.string() }));
    const job = S.getTrackerJob(u.id, b.tracker_job_id); if (!job) throw notFound("Job");
    if (!job.job_description?.trim()) throw badRequest("Add a job description to this job first.");
    const f = await requireAreaFn<(u: string, o: any) => Promise<{ coverLetterId: string }>>("documents", "generateCoverLetter", "Building a cover letter");
    const r = await f(u.id, { resumeId: job.resume_id ?? undefined, job: { title: job.job_title, company: job.company_name, description: job.job_description, url: job.original_job_post_url ?? undefined } });
    S.updateJob(u.id, job.id, { cover_letter_id: r.coverLetterId });
    return c.json({ cover_letter_id: r.coverLetterId, url: `/cover-letter-builder/${r.coverLetterId}?source=job-tracker&job_id=${job.id}` });
  });
}
