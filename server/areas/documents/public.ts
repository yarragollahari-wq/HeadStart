/**
 * Documents area: functions other areas may call (signatures fixed by docs/ARCHITECTURE.md).
 * Used by the auto-apply pipeline and the AI assistant.
 */
import { getFile, extractText, type FileRow } from "../../lib/files.ts";
import { get, insert, now } from "../../lib/db.ts";
import { newId } from "../../lib/util.ts";
import { ApiError } from "../../lib/http.ts";
import { getProfile, saveProfile } from "../../lib/profile.ts";
import { getUpload, listResumeRows, toRecord, findResume, createResume, updateResume, docPrefs, listLetters, coverRecord, createCover, updateCover, findCover, pickCols, resumeDisplayName } from "./repo.ts";
import { profileToResume, profileCompleteness, tailorResume, generateCoverLetterMap, type Change } from "./ai.ts";
import { storeResumePdf, storeCoverPdf, storeResumeForUpload, storeResumeDocx } from "./service.ts";
import { letterText, paragraphs } from "./shared/letters.ts";
import { resumeToText, emptyResumeData, entriesOf, fieldTypeOf, recount, isCustom, SINGLE_SECTIONS, STANDARD_CODES, sectionLabel, formSection } from "./shared/sections.ts";
import { RESUME_TEMPLATES } from "./shared/templates.ts";
import { FONTS, fontColorFor } from "./shared/constants.ts";
import { analyzeResume } from "./analyzer.ts";

export type JobRef = { title: string; company: string; description: string; url?: string | null };

/** Resumes of a user, newest first (data included). */
export function listResumes(userId: string) {
  return listResumeRows(userId, 1, 500).rows.map(toRecord).map((r) => ({ ...r, text: resumeToText(r.data_json) }));
}
/** One resume record (spec 03 §2.1) or null. */
export function getResume(userId: string, id: string) {
  try { const r = findResume(userId, id); return { ...r, text: resumeToText(r.data_json) }; } catch { return null; }
}
/** Build a resume from the shared profile. Requires profile completeness ≥ 70 unless opts.force. */
export function createResumeFromProfile(userId: string, opts: { name?: string; templateId?: number; jobTitle?: string | null; jobDescription?: string | null; chatId?: string | null; force?: boolean } = {}): { resumeId: string } {
  const doc = getProfile(userId);
  const c = profileCompleteness(doc);
  if (c < 70 && !opts.force) throw new ApiError(400, "Complete your profile to start building your smart resume with AI!", { code: "profile_incomplete", extra: { completeness: c } });
  const prefs = docPrefs(userId);
  const jd = opts.jobDescription?.trim();
  // With a job description the builder tailors the profile-built resume when it opens (pending task).
  const resumeId = createResume(userId, { data_json: profileToResume(doc), created_from: "user_profile", template_id: opts.templateId ?? prefs.templateId, name: opts.name, job_title: opts.jobTitle ?? null, job_description: jd || null, chat_id: opts.chatId ?? null,
    ...(jd && jd.length >= 10 ? { pending_task: { intent: "profile", job_description: jd, include_measurable_results: prefs.measurable }, task_status: "pending" } : {}) });
  return { resumeId };
}
/**
 * Tailor a resume to a job without touching the original: copies the base resume (or the newest one, or one built
 * from the profile), rewrites only what the user wrote, and returns the new resume id plus the field-level changes.
 */
export async function tailorResumeToJob(userId: string, o: { baseResumeId?: string | null; job: JobRef }): Promise<{ resumeId: string; changes: Change[] }> {
  let base = o.baseResumeId ? findResume(userId, o.baseResumeId) : null;
  if (!base) {
    // Start from the candidate's own resume, never from a copy already tailored to another employer (rewrites would pile up).
    const rows = listResumeRows(userId, 1, 100).rows;
    const own = rows.find((r) => r.created_from !== "job_tracker" && r.created_from !== "tailor_resume") ?? rows[0];
    base = own ? toRecord(own) : null;
  }
  const src = base?.data_json ?? (() => { const doc = getProfile(userId); if (!Object.keys(doc.data).length) throw new ApiError(400, "Add a resume or fill your profile first", { code: "no_resume" }); return profileToResume(doc); })();
  const jd = [o.job.title && `Job title: ${o.job.title}`, o.job.company && `Company: ${o.job.company}`, o.job.description].filter(Boolean).join("\n");
  const t = await tailorResume(userId, src, { jobDescription: jd, measurable: docPrefs(userId).measurable, language: base?.language });
  const name = `${base ? resumeDisplayName(userId, base) : "Resume"} - ${o.job.company || o.job.title}`.slice(0, 200);
  const resumeId = createResume(userId, { ...(base ? pickCols(base) : {}), name, data_json: t.data, created_from: "job_tracker", job_description: o.job.description, job_title: o.job.title, company_name: o.job.company, new_analysis_json: null, score: null, pending_task: null, task_status: "completed", chat_id: null });
  return { resumeId, changes: t.changes };
}
/**
 * Add or update one entry of a resume section (MCP `update_resume_entry`). `fields` maps a field code of that section
 * ("job-title", "description", "values"…) to its value; only those fields change. Without entryIndex a new entry is added
 * (single sections such as summary always use entry 0). A hidden section with new data is shown.
 */
export function updateResumeEntry(userId: string, o: { resumeId: string; sectionCode: string; entryIndex?: number | null; fields: Record<string, string | string[] | boolean> }) {
  const rec = findResume(userId, o.resumeId);
  const code = o.sectionCode;
  if (!STANDARD_CODES.includes(code) && !isCustom(code)) throw new ApiError(400, `Unknown section "${code}". Use one of: ${STANDARD_CODES.join(", ")}.`, { code: "unknown_section" });
  const names = Object.keys(o.fields ?? {});
  if (!names.length) throw new ApiError(400, "Pass at least one field to change.", { code: "no_fields" });
  const bad = names.filter((f) => !fieldTypeOf(`${code}-${f}_0`));
  if (bad.length) {
    const f = formSection(code); const allowed = f ? [...f.groups.flatMap((g) => [...g.fields.flat(2), ...(g.extra_fields ?? [])])].map((x) => x.code.slice(code.length + 1)) : [];
    throw new ApiError(400, `${sectionLabel(code)} has no field ${bad.map((b) => `"${b}"`).join(", ")}.${allowed.length ? ` Its fields: ${allowed.join(", ")}.` : ""}`, { code: "unknown_field" });
  }
  const d = structuredClone(rec.data_json);
  const existing = entriesOf(d, code).map((e) => e.index);
  const single = SINGLE_SECTIONS.includes(code);
  if (o.entryIndex != null && !single && !existing.includes(o.entryIndex)) throw new ApiError(400, `Entry ${o.entryIndex} doesn't exist in ${code}. Leave entry_index out to add a new entry.`, { code: "unknown_entry" });
  const idx = single ? 0 : o.entryIndex ?? (existing.length ? Math.max(...existing) + 1 : 0);
  const keys: string[] = [];
  for (const [f, v] of Object.entries(o.fields)) {
    const key = `${code}-${f}_${idx}`;
    d.resume[key] = fieldTypeOf(key) === "text-with-editable-options" ? (Array.isArray(v) ? v : String(v).split(",")).map((x) => String(x).trim()).filter(Boolean) : v;
    keys.push(key);
  }
  d.sectionsCount = recount(d.resume, d.sectionsCount);
  const hidden = d.hiddenSections.find((h) => h.code === code);
  if (hidden) { d.hiddenSections = d.hiddenSections.filter((h) => h.code !== code); d.sectionsOrder = [...d.sectionsOrder, hidden]; }
  else if (!d.sectionsOrder.some((r) => r.code === code)) d.sectionsOrder = [...d.sectionsOrder, { code, name: sectionLabel(code), position: "right", is_active: true, is_multiple: !single, is_title_editable: true }];
  d.not_analyzed_changes = { ...d.not_analyzed_changes, sections_data_updates: [...new Set([...(d.not_analyzed_changes?.sections_data_updates ?? []), ...keys])] };
  updateResume(userId, rec.id, { data_json: d });
  return { resume_id: rec.id, section_code: code, entry_index: idx, added: o.entryIndex == null && !single && !existing.includes(idx), updated_fields: names };
}
/** Render the resume with its template to PDF via headless Chrome and store it as a file. */
export async function renderResumePdf(userId: string, resumeId: string): Promise<FileRow> { return storeResumePdf(userId, resumeId); }
/** The file an application form gets: checked for readability, with a plain-template fallback (service.ts). */
export async function renderResumeForUpload(userId: string, resumeId: string) { return storeResumeForUpload(userId, resumeId); }
/** Word version of the same resume, for forms that do not take a PDF. */
export async function renderResumeDocx(userId: string, resumeId: string): Promise<FileRow> { return storeResumeDocx(userId, resumeId); }
/** Generate a cover letter from a resume (given or newest) and a job. */
export async function generateCoverLetter(userId: string, o: { resumeId?: string | null; job: JobRef }): Promise<{ coverLetterId: string; text: string }> {
  const rid = o.resumeId ?? listResumeRows(userId, 1, 1).rows[0]?.id ?? null;
  const resume = rid ? findResume(userId, rid) : null;
  const jd = [o.job.title && `Job title: ${o.job.title}`, o.job.company && `Company: ${o.job.company}`, o.job.description].filter(Boolean).join("\n");
  const map = await generateCoverLetterMap(userId, { resume: resume?.data_json ?? profileToResume(getProfile(userId)), jobDescription: jd, language: resume?.language });
  if (o.job.company && !map["hiring-manager-details-company_0"]) map["hiring-manager-details-company_0"] = o.job.company;
  const id = createCover(userId, { job_description: o.job.description, resume_id: rid, language: resume?.language, selected_color: resume?.selected_color ?? null, name: `${map["user-information-name_0"] ?? "Cover Letter"} - ${o.job.company || o.job.title}`.slice(0, 200), data_json: { coverLetter: map } });
  const rec = updateCover(userId, id, { task_status: "completed" });
  return { coverLetterId: id, text: letterText(rec.data_json.coverLetter, rec.data_json.coverLetterSectionsOrder.filter((s) => !rec.data_json.coverLetterHiddenSections.some((h) => h.code === s.code))) };
}
export async function renderCoverLetterPdf(userId: string, id: string): Promise<FileRow> { findCover(userId, id); return storeCoverPdf(userId, id); }
export function listCoverLetters(userId: string) {
  return listLetters("cover_letters", userId, 1, 500).rows.map(coverRecord).map((r) => ({ ...r, text: letterText(r.data_json.coverLetter) }));
}

/* ------------------------------------------------------------------------------------------------------------------------------
 * Chat tools for the AI assistant's builder surfaces (server/areas/tools/assistant.ts looks for `chatTools[name](userId, args, ctx)`).
 * ctx.context.resumeId / coverLetterId identify the document open in the builder.
 * ---------------------------------------------------------------------------------------------------------------------------- */
type ChatCtx = { context?: Record<string, any>; chatId?: string };
const builderResume = (userId: string, ctx: ChatCtx, id?: string) => {
  const rid = id ?? ctx.context?.resumeId; if (!rid) throw new Error("No resume is open in the builder.");
  return findResume(userId, rid);
};
/**
 * The assistant's upload card stores files through /api/ai/resume-upload (a plain file id). The builder's pending tasks
 * read document uploads, so a plain file id is adopted as a document upload (text extracted once).
 */
export async function adoptUpload(userId: string, id: string): Promise<string> {
  if (getUpload(userId, id)) return id;
  const f = getFile(id);
  if (!f || f.user_id !== userId) throw new Error("That upload wasn't found. Ask the user to upload their resume again.");
  const prior = get<{ id: string }>("SELECT id FROM document_uploads WHERE user_id=? AND file_id=?", userId, id);
  if (prior) return prior.id;
  let text = ""; let status = "completed"; let remarks: string | null = null;
  try { text = await extractText(f); } catch (e: any) { status = "failed"; remarks = e?.message ?? "Could not read the file"; }
  const uid = newId("upl");
  insert("document_uploads", { id: uid, user_id: userId, file_id: f.id, file_name: f.filename, status, text, remarks, created_at: now() });
  return uid;
}
export const chatTools: Record<string, (userId: string, args: any, ctx: ChatCtx) => unknown> = {
  /** operations: JSON strings {"op":"set","key":"summary-profile_0","value":"<p>…</p>"} | {"op":"remove","key":…} | {"op":"rename_section","code":…,"name":…} */
  applyResumeOperations: (userId, a, ctx) => {
    const rec = builderResume(userId, ctx);
    const d = { ...rec.data_json, resume: { ...rec.data_json.resume } };
    const applied: string[] = []; const skipped: string[] = [];
    for (const o of a.operations ?? []) {
      let op: any; try { op = typeof o.operation === "string" ? JSON.parse(o.operation) : o.operation; } catch { skipped.push(String(o.operation).slice(0, 80)); continue; }
      if (op?.op === "set" && typeof op.key === "string" && /^[a-z0-9-]+_\d+$|^skill-show-category$/.test(op.key)) { d.resume[op.key] = op.value; applied.push(op.key); }
      else if (op?.op === "remove" && typeof op.key === "string") { delete d.resume[op.key]; applied.push(op.key); }
      else if (op?.op === "rename_section" && op.code) { d.sectionsOrder = d.sectionsOrder.map((s) => (s.code === op.code ? { ...s, name: String(op.name) } : s)); applied.push(op.code); }
      else skipped.push(JSON.stringify(op)?.slice(0, 80) ?? "");
    }
    if (!applied.length) throw new Error(`Nothing was changed. Each operation must be {"op":"set","key":"summary-profile_0","value":"<p>…</p>"}, {"op":"remove","key":"…"} or {"op":"rename_section","code":"…","name":"…"}, with keys exactly as readResume returns them.`);
    d.not_analyzed_changes = { ...d.not_analyzed_changes, sections_data_updates: [...new Set([...d.not_analyzed_changes.sections_data_updates, ...applied])] };
    updateResume(userId, rec.id, { data_json: d });
    return { ok: true, applied, ...(skipped.length ? { skipped } : {}), messages: (a.operations ?? []).map((o: any) => o.system_message).filter(Boolean) };
  },
  listResumeTemplates: (_u, a) => RESUME_TEMPLATES.filter((t) => !a?.tag || t.tags.join(" ").toLowerCase().includes(String(a.tag).toLowerCase())).map((t) => ({ id: t.id, name: t.name, tags: t.tags, two_column: t.two_column })),
  applyResumeTemplate: (userId, a, ctx) => { const rec = builderResume(userId, ctx); const r = updateResume(userId, rec.id, { template_id: a.template_id }); return { ok: true, template: r.template_code }; },
  customizeResumeAppearance: (userId, a, ctx) => {
    const rec = builderResume(userId, ctx);
    const levels = ["spacious", "relaxed", "normal", "compact", "crunch"];
    const patch: Record<string, unknown> = {};
    if (a.selected_font_family) patch.selected_font_family = FONTS.find((f) => f.name.toLowerCase() === String(a.selected_font_family).toLowerCase())?.value ?? a.selected_font_family;
    if (a.selected_color && /^#[0-9a-f]{3,6}$/i.test(a.selected_color)) patch.selected_color = { color: a.selected_color, fontColor: fontColorFor(a.selected_color) };
    if (a.selected_date_format) patch.selected_date_format = a.selected_date_format;
    if (a.selected_size) patch.selected_size = /letter/i.test(a.selected_size) ? "Letter" : "A4";
    if (a.compact_level != null) patch.compact_level = levels[Math.min(4, Math.max(0, Number(a.compact_level)))];
    updateResume(userId, rec.id, patch);
    return { ok: true, changed: Object.keys(patch) };
  },
  runAtsCheck: async (userId, _a, ctx) => {
    const rec = builderResume(userId, ctx);
    const report = await analyzeResume(userId, rec.data_json, { jobDescription: rec.job_description, language: rec.language });
    updateResume(userId, rec.id, { new_analysis_json: report, score: report.score });
    return { ok: true, score: report.score };
  },
  getAtsReport: (userId, _a, ctx) => { const rec = builderResume(userId, ctx); return rec.new_analysis_json ?? { status: "not_analyzed" }; },
  updateProfileFromResume: (userId, a, ctx) => {
    const rec = builderResume(userId, ctx, a?.resumeId);
    const doc = getProfile(userId); const data = { ...doc.data };
    for (const [k, v] of Object.entries(rec.data_json.resume)) if (/^(personal-information|work-experience|education|skill|project|certification|award)-/.test(k)) data[`user-profile-${k}`] = v;
    saveProfile(userId, { ...doc, data });
    return { ok: true };
  },
  createResume: (userId, a, ctx) => {
    const na = (v: unknown) => (typeof v === "string" && v.trim() && v.trim() !== "N/A" ? v.trim() : "");
    const d = emptyResumeData();
    Object.assign(d.resume, Object.fromEntries(Object.entries({ "personal-information-first-name_0": na(a.first_name), "personal-information-last-name_0": na(a.last_name), "personal-information-headline_0": na(a.job_title), "personal-information-email_0": na(a.email), "personal-information-phone-number_0": na(a.phone), "personal-information-linkedin-url_0": na(a.linkedin_url) }).filter(([, v]) => v)));
    const skills = na(a.skills).split(",").map((s: string) => s.trim()).filter(Boolean);
    if (skills.length) { d.resume["skill-category_0"] = "Skills"; d.resume["skill-values_0"] = skills; }
    const id = createResume(userId, { data_json: d, created_from: "assistant", job_title: na(a.job_title) || null, job_description: na(a.job_description) || null, chat_id: ctx.chatId ?? null });
    return { resumeId: id };
  },
  /** Uploaded file (upload_id from /api/resume/upload-file) → resume, extracted or tailored when the builder opens. */
  openInBuilder: async (userId, a, ctx) => {
    if (!a.upload_id) throw new Error("Ask the user to upload their resume first.");
    a = { ...a, upload_id: await adoptUpload(userId, a.upload_id) };
    const tailor = a.intent === "tailor" && a.jobDescription;
    const id = createResume(userId, { created_from: "assistant", is_pdf_uploaded: true, upload_id: a.upload_id, chat_id: ctx.chatId ?? null, job_description: a.jobDescription ?? null,
      pending_task: tailor ? { intent: "tailor-upload", upload_id: a.upload_id, job_description: a.jobDescription } : { intent: "extract", upload_id: a.upload_id }, task_status: "pending" });
    return { resume_id: id, url: `/resume-builder/${id}${a.intent === "ats_check" ? "?mode=report&gpt_intent=ats_check" : ""}` };
  },
  readCoverLetter: (userId, _a, ctx) => { const id = ctx.context?.coverLetterId; if (!id) throw new Error("No cover letter is open."); const r = findCover(userId, id); return { cover_letter: r.data_json.coverLetter, job_description: r.job_description }; },
  updateCoverLetter: (userId, a, ctx) => {
    const id = ctx.context?.coverLetterId; if (!id) throw new Error("No cover letter is open.");
    const r = findCover(userId, id); const m = { ...r.data_json.coverLetter };
    if (a.opening) m["opening-text_0"] = paragraphs(a.opening); if (a.body) m["letter-main-content_0"] = paragraphs(a.body); if (a.closing) m["closing-content_0"] = paragraphs(a.closing);
    updateCover(userId, id, { data_json: { ...r.data_json, coverLetter: m } });
    return { ok: true };
  },
};

/* ------------------------------------------------------------------------------------------------------------------------------
 * MCP edit helpers (spec 05 §3.4: remove_resume_entry, reorder_entries, reorder_sections). Ownership is checked by findResume.
 * ---------------------------------------------------------------------------------------------------------------------------- */
const knownSection = (code: string) => {
  if (!STANDARD_CODES.includes(code) && !isCustom(code)) throw new ApiError(400, `Unknown section "${code}". Use one of: ${STANDARD_CODES.join(", ")}.`, { code: "unknown_section" });
};
/** Every `{code}-{field}_{i}` key of a section, grouped by entry index. */
function sectionRows(resume: Record<string, any>, code: string): Map<number, Record<string, any>> {
  const out = new Map<number, Record<string, any>>(); const p = `${code}-`;
  for (const [k, v] of Object.entries(resume)) {
    if (!k.startsWith(p)) continue;
    const m = k.slice(p.length).match(/^(.+)_(\d+)$/); if (!m) continue;
    const e = out.get(Number(m[2])) ?? {}; e[m[1]!] = v; out.set(Number(m[2]), e);
  }
  return out;
}
/** Replace a section's entries with `list` (reindexed 0..n-1); other keys stay. */
function writeSection(resume: Record<string, any>, code: string, list: Record<string, any>[]): Record<string, any> {
  const p = `${code}-`; const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(resume)) if (!(k.startsWith(p) && /^.+_\d+$/.test(k.slice(p.length)))) out[k] = v;
  list.forEach((e, i) => { for (const [f, v] of Object.entries(e)) out[`${code}-${f}_${i}`] = v; });
  return out;
}
/** Remove one entry of a section; later entries move up one index. */
export function removeResumeEntry(userId: string, o: { resumeId: string; sectionCode: string; entryIndex: number }) {
  const rec = findResume(userId, o.resumeId); const code = o.sectionCode; knownSection(code);
  const d = structuredClone(rec.data_json);
  const existing = entriesOf(d, code).map((e) => e.index);
  if (!existing.includes(o.entryIndex)) throw new ApiError(400, existing.length ? `Entry ${o.entryIndex} doesn't exist in ${code}. Its entries: ${existing.join(", ")}.` : `${sectionLabel(code)} has no entries.`, { code: "unknown_entry" });
  const rows = sectionRows(d.resume, code);
  const n = Math.max(d.sectionsCount[code] ?? 1, ...[...rows.keys()].map((i) => i + 1));
  const removed = Object.keys(rows.get(o.entryIndex) ?? {});
  const list = Array.from({ length: n }, (_, i) => rows.get(i) ?? {}); list.splice(o.entryIndex, 1);
  d.resume = writeSection(d.resume, code, list);
  d.sectionsCount = { ...d.sectionsCount, [code]: Math.max(1, list.length) };
  d.not_analyzed_changes = { ...d.not_analyzed_changes, sections_data_updates: [...new Set([...(d.not_analyzed_changes?.sections_data_updates ?? []), ...removed.map((f) => `${code}-${f}_${o.entryIndex}`)])] };
  updateResume(userId, rec.id, { data_json: d });
  return { resume_id: rec.id, section_code: code, entry_index: o.entryIndex, removed_fields: removed, remaining: entriesOf(d, code).length };
}
/** Resequence a section's entries. `order` lists every current entry index (as get_resume_section shows them) in the new order. */
export function reorderResumeEntries(userId: string, o: { resumeId: string; sectionCode: string; order: number[] }) {
  const rec = findResume(userId, o.resumeId); const code = o.sectionCode; knownSection(code);
  if (SINGLE_SECTIONS.includes(code)) throw new ApiError(400, `${sectionLabel(code)} has a single entry, so there's nothing to reorder.`, { code: "single_section" });
  const d = structuredClone(rec.data_json);
  const existing = entriesOf(d, code).map((e) => e.index);
  const want = [...o.order];
  if (new Set(want).size !== want.length || want.length !== existing.length || want.some((i) => !existing.includes(i)))
    throw new ApiError(400, `Pass every entry of ${code} exactly once. Its entries: ${existing.join(", ") || "none"}.`, { code: "bad_order" });
  const rows = sectionRows(d.resume, code);
  d.resume = writeSection(d.resume, code, want.map((i) => rows.get(i) ?? {}));
  d.sectionsCount = { ...d.sectionsCount, [code]: Math.max(1, want.length) };
  d.not_analyzed_changes = { ...d.not_analyzed_changes, sections_data_updates: [...new Set([...(d.not_analyzed_changes?.sections_data_updates ?? []), code])] };
  updateResume(userId, rec.id, { data_json: d });
  return { resume_id: rec.id, section_code: code, order: want, moved: want.some((v, i) => v !== existing[i]) };
}
/** Move whole sections. `order` lists section codes in the new order; sections left out keep their relative order after them. Contact stays first. */
export function reorderResumeSections(userId: string, o: { resumeId: string; order: string[] }) {
  const rec = findResume(userId, o.resumeId);
  const d = structuredClone(rec.data_json);
  const codes = d.sectionsOrder.map((s) => s.code);
  const unknown = o.order.filter((c) => !codes.includes(c));
  if (unknown.length) throw new ApiError(400, `This resume has no section ${unknown.map((c) => `"${c}"`).join(", ")}. Its sections: ${codes.join(", ")}.`, { code: "unknown_section" });
  if (new Set(o.order).size !== o.order.length) throw new ApiError(400, "List each section only once.", { code: "bad_order" });
  const byCode = new Map(d.sectionsOrder.map((s) => [s.code, s]));
  d.sectionsOrder = [...o.order.map((c) => byCode.get(c)!), ...d.sectionsOrder.filter((s) => !o.order.includes(s.code))];
  const saved = updateResume(userId, rec.id, { data_json: d }).data_json; // contact details (personal-information) always stay first
  const hidden = new Set(saved.hiddenSections.map((h) => h.code));
  return { resume_id: rec.id, sections_order: saved.sectionsOrder.filter((s) => !hidden.has(s.code)).map((s) => s.code) };
}
