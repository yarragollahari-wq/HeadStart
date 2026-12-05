/** Orchestration: generation streams (spec 03 §3.2), uploads, rendering to files. Routes and public.ts call these. */
import { get, insert, now, run, update, json } from "../../lib/db.ts";
import { ApiError, badRequest, notFound } from "../../lib/http.ts";
import { newId } from "../../lib/util.ts";
import { extractText, getFile, saveFile, saveUpload, type FileRow } from "../../lib/files.ts";
import { getProfile, saveProfile, P } from "../../lib/profile.ts";
import { findResume, updateResume, createResume, pickCols, resumeDisplayName, findCover, findResignation, getUpload, docPrefs, type UploadRow } from "./repo.ts";
import { extractResumeFromText, profileToResume, profileCompleteness, tailorResume, translateResume, type Emit, type Change } from "./ai.ts";
import { normalizeResumeData, resumeToText, emptyResumeData, type ResumeData, STANDARD_CODES } from "./shared/sections.ts";
import { renderResumeDocument, renderLetterDocument } from "./shared/render.ts";
import { htmlToPdf } from "./pdf.ts";
import { resumeToDocx } from "./docx.ts";
import { checkReadable, pdfText, type Readable } from "./readable.ts";
import { fileSafe, displayName } from "./shared/naming.ts";
import { UPLOAD_MAX } from "./shared/constants.ts";

/* ---------------------------------------------------------------- uploads ---------------------------------------------------------------- */
export function validateUpload(f: unknown, maxBytes = UPLOAD_MAX): File {
  if (!(f instanceof File)) throw badRequest("Please upload your file", "file_required");
  if (f.size === 0) throw badRequest("The selected file is empty. Please upload a valid file.", "file_empty");
  if (f.size > maxBytes) throw badRequest(`Please upload a file smaller than ${Math.round(maxBytes / 1024 / 1024)}MB.`, "file_too_large");
  if (!/\.(pdf|docx)$/i.test(f.name)) throw badRequest("Please upload .pdf or .docx file formats only.", "file_type");
  return f;
}
/** Store an uploaded resume/letter and extract its text right away (status is polled by the client). */
export async function createUpload(userId: string | null, f: unknown, kind = "resume_upload", maxBytes = UPLOAD_MAX): Promise<UploadRow & { pages?: number | null; producer?: string | null; size: number; mime: string }> {
  const file = validateUpload(f, maxBytes);
  const row: FileRow = userId ? await saveUpload(userId, kind, file, { maxBytes }) : saveFile(null, kind, file.name, file.type || "application/octet-stream", new Uint8Array(await file.arrayBuffer()), maxBytes);
  const id = newId("upl");
  insert("document_uploads", { id, user_id: userId, file_id: row.id, file_name: file.name, status: "processing", created_at: now() });
  let text = ""; let status = "completed"; let remarks: string | null = null; let pages: number | null = null; let producer: string | null = null;
  try {
    text = await extractText(row);
    const meta = await pdfMeta(row).catch(() => null); pages = meta?.pages ?? null; producer = meta?.producer ?? null;
  } catch (e: any) { status = "failed"; remarks = e?.message ?? "Could not read the file"; }
  update("document_uploads", { id }, { status, text, remarks });
  return { ...getUpload(userId, id)!, pages, producer, size: row.size, mime: row.mime };
}
async function pdfMeta(f: FileRow): Promise<{ pages: number | null; producer: string | null } | null> {
  if (!/\.pdf$/i.test(f.filename)) return null;
  const { readFileBytes } = await import("../../lib/files.ts");
  const { PDFParse } = (await import("pdf-parse")) as any;
  if (!PDFParse) return null;
  const p = new PDFParse({ data: new Uint8Array(readFileBytes(f)) });
  try { const info = await p.getInfo?.(); return { pages: info?.total ?? info?.numPages ?? null, producer: info?.info?.Producer ?? info?.info?.Creator ?? null }; } finally { await p.destroy?.(); }
}
export function uploadText(userId: string, uploadId: string): { text: string; row: UploadRow } {
  const u = getUpload(userId, uploadId);
  if (!u) throw notFound("Upload");
  if (u.status === "failed") throw new ApiError(422, "We couldn't process your file. Please try uploading a different file.", { code: "upload_failed" });
  return { text: u.text ?? "", row: u };
}

/* ---------------------------------------------------------------- generation ---------------------------------------------------------------- */
export type Task =
  | { intent: "extract" | "linkedin"; upload_id?: string; text?: string; job_id?: string | null }
  | { intent: "tailor"; source_resume_id: string; job_description: string; user_selected_skills?: string[]; include_measurable_results?: boolean; language?: string | null; job_id?: string | null }
  | { intent: "tailor-upload"; upload_id: string; job_description: string; user_selected_skills?: string[]; include_measurable_results?: boolean; language?: string | null; job_id?: string | null }
  | { intent: "profile"; job_description?: string | null; user_selected_skills?: string[]; include_measurable_results?: boolean; language?: string | null; job_id?: string | null }
  | { intent: "translate"; source_resume_id: string; target_language: string };
const SUCCESS: Record<string, string> = { extract: "Resume extracted successfully", linkedin: "Resume extracted successfully", tailor: "Resume Tailored successfully", "tailor-upload": "Resume Tailored successfully", profile: "Resume Tailored successfully", translate: "Resume translated successfully" };
const FAIL: Record<string, string> = { extract: "Something went wrong while extracting resume", linkedin: "Something went wrong while extracting resume", tailor: "Something went wrong while tailoring resume", "tailor-upload": "Something went wrong while tailoring resume", profile: "Something went wrong while tailoring resume", translate: "Something went wrong while translating resume" };

/** Profile completeness gate for "Build Resume from Profile" (spec 03 §5.10). */
export function assertProfileReady(userId: string) {
  const c = profileCompleteness(getProfile(userId));
  if (c < 70) throw new ApiError(400, "Complete your profile to start building your smart resume with AI!", { code: "profile_incomplete", extra: { completeness: c } });
  return c;
}
/** Run a generation task into the target resume, emitting §3.2 events. Returns the final data. */
export async function runTask(userId: string, targetId: string, task: Task, emit: Emit, signal?: AbortSignal): Promise<{ data: ResumeData; changes: Change[]; warnings: string[] }> {
  const target = findResume(userId, targetId);
  update("resumes", { id: targetId, user_id: userId }, { task_status: "in_progress", pending_task: null, task_id: newId("tsk"), last_updated_date: now() });
  try {
    await emit({ type: "status", message: "Reading your resume..." });
    let data: ResumeData; let changes: Change[] = []; let warnings: string[] = []; let language: string | undefined; let dateFormat: string | undefined;
    const sectionsEvents = async (d: ResumeData, action: "extracted") => {
      for (const s of d.sectionsOrder) if (Object.keys(d.resume).some((k) => k.startsWith(`${s.code}-`))) {
        await emit({ type: "section", state: "extracted", action, name: s.name });
        await emit({ type: "partial", data_json: { ...d, resume: Object.fromEntries(Object.entries(d.resume).filter(([k]) => d.sectionsOrder.slice(0, d.sectionsOrder.indexOf(s) + 1).some((x) => k.startsWith(`${x.code}-`)) || k === "skill-show-category")) } });
      }
    };
    switch (task.intent) {
      case "extract": case "linkedin": {
        const text = task.text ?? (task.upload_id ? uploadText(userId, task.upload_id).text : "");
        await emit({ type: "status", message: "Extracting your details", milestone: true });
        const x = await extractResumeFromText(text, { userId, signal, source: task.intent === "linkedin" ? "linkedin" : "resume" });
        data = x.data; dateFormat = x.dateFormat;
        await emit({ type: "date-format", dateFormat });
        await sectionsEvents(data, "extracted");
        maybeFillProfile(userId, data);
        break;
      }
      case "tailor": case "tailor-upload": {
        let src: ResumeData;
        if (task.intent === "tailor") src = findResume(userId, task.source_resume_id).data_json;
        else { const x = await extractResumeFromText(uploadText(userId, task.upload_id).text, { userId, signal }); src = x.data; dateFormat = x.dateFormat; await emit({ type: "status", message: "Extracted your resume", milestone: true }); }
        const t = await tailorResume(userId, src, { jobDescription: task.job_description, selectedSkills: task.user_selected_skills, measurable: task.include_measurable_results, language: task.language ?? target.language, emit, signal });
        data = t.data; changes = t.changes; warnings = t.warnings;
        if (t.roleTitle) update("resumes", { id: targetId, user_id: userId }, { job_title: t.roleTitle });
        break;
      }
      case "profile": {
        const doc = getProfile(userId);
        if (profileCompleteness(doc) < 70) throw new ApiError(400, "Your profile is not complete, please fill your profile", { code: "profile_incomplete" });
        const base = profileToResume(doc);
        await sectionsEvents(base, "extracted");
        if (task.job_description && task.job_description.trim().length >= 10) {
          const t = await tailorResume(userId, base, { jobDescription: task.job_description, selectedSkills: task.user_selected_skills, measurable: task.include_measurable_results, language: task.language ?? target.language, emit, signal });
          data = t.data; changes = t.changes; warnings = t.warnings;
        } else data = base;
        break;
      }
      case "translate": {
        const src = findResume(userId, task.source_resume_id);
        data = await translateResume(userId, src.data_json, task.target_language, { emit, signal });
        language = task.target_language;
        break;
      }
      default: throw badRequest("Unknown task");
    }
    data = normalizeResumeData(data);
    const patch: Record<string, unknown> = { data_json: data, task_status: "completed", ...(language ? { language } : {}), ...(dateFormat ? { selected_date_format: dateFormat } : {}) };
    updateResume(userId, targetId, patch as any);
    await linkToTracker(userId, (task as any).job_id, "resume", targetId);
    await emit({ type: "done", data_json: { resume: data.resume, sectionsOrder: data.sectionsOrder, hiddenSections: data.hiddenSections, sectionsCount: data.sectionsCount }, language, dateFormat, qualityWarnings: warnings, changes, message: SUCCESS[task.intent] });
    return { data, changes, warnings };
  } catch (e: any) {
    update("resumes", { id: targetId, user_id: userId }, { task_status: "failed", last_updated_date: now() });
    await emit({ type: "error", message: e?.status && e.status < 500 || e?.code ? e.message : FAIL[task.intent] ?? e?.message, code: e?.code, detail: e?.message });
    throw e;
  }
}
/** Extraction fills an empty profile from the resume (never overwrites what the user already has). */
function maybeFillProfile(userId: string, d: ResumeData) {
  try {
    const doc = getProfile(userId);
    if (Object.keys(doc.data).filter((k) => !k.includes("employment-information")).length > 3) return;
    const data: Record<string, any> = { ...doc.data };
    for (const [k, v] of Object.entries(d.resume)) { const code = STANDARD_CODES.find((c) => k.startsWith(`${c}-`)); if (code && ["personal-information", "work-experience", "education", "skill", "project", "certification", "award"].includes(code)) data[`${P}-${k}`] = v; }
    if (d.resume["personal-information-headline_0"]) data[`${P}-personal-information-job-title_0`] = d.resume["personal-information-headline_0"];
    saveProfile(userId, { ...doc, data });
  } catch (e) { console.warn("[documents] profile fill skipped:", e); }
}
export async function linkToTracker(userId: string, jobId: string | null | undefined, kind: "resume" | "cover_letter", id: string) {
  if (!jobId) return;
  try {
    const path = "../tracker/public.ts"; // built by the tracker area; tolerate its absence
    const mod: any = await import(path).catch(() => null);
    if (mod?.linkDocument) await mod.linkDocument(userId, jobId, { kind, id });
  } catch (e) { console.warn("[documents] tracker link failed:", e); }
}

/** Create the target resume for a tailor/translate/profile task, copying template and style from the source. */
export function createTarget(userId: string, o: { sourceId?: string | null; name?: string; created_from: string; job_description?: string | null; job_title?: string | null; company_name?: string | null; language?: string | null; task: Task; chat_id?: string | null; job_id?: string | null }): string {
  const src = o.sourceId ? findResume(userId, o.sourceId) : null;
  const base = src ? pickCols(src) : {};
  return createResume(userId, {
    ...base, name: o.name ?? (src ? `${resumeDisplayName(userId, src)}${o.task.intent === "translate" ? `_${(o.task as any).target_language}` : "_tailored"}` : undefined),
    data_json: src?.data_json ?? emptyResumeData(), created_from: o.created_from, job_description: o.job_description ?? (src?.job_description ?? null),
    job_title: o.job_title ?? null, company_name: o.company_name ?? null, language: o.language ?? src?.language, pending_task: o.task, chat_id: o.chat_id ?? null, job_id: o.job_id ?? null,
    new_analysis_json: null, score: null, task_status: "pending",
  });
}

/* ---------------------------------------------------------------- rendering to files ---------------------------------------------------------------- */
export function resumeHtml(rec: ReturnType<typeof findResume>, mode: "print" | "preview" = "print") {
  return renderResumeDocument(rec.data_json, { template: rec.template_code, color: rec.selected_color as any, font: rec.selected_font_family, compact: rec.compact_level, dateFormat: rec.selected_date_format, size: rec.selected_size, settings: rec.settings_json, language: rec.language, mode });
}
export async function resumePdfBytes(userId: string, id: string, size?: string | null) {
  const rec = findResume(userId, id);
  const bytes = await htmlToPdf(resumeHtml(size ? { ...rec, selected_size: size } : rec), size || rec.selected_size);
  return { bytes, rec, name: resumeDisplayName(userId, rec) };
}
export function recordDownload(table: "resumes" | "cover_letters" | "resignation_letters", userId: string, id: string, ok: boolean, remarks?: string) {
  run(`UPDATE ${table} SET download_count=download_count+?, last_download_status=?, last_download_remarks=? WHERE id=? AND user_id=?`, ok ? 1 : 0, ok ? "success" : "error", remarks ?? null, id, userId);
}
export function coverHtml(rec: ReturnType<typeof findCover>, mode: "print" | "preview" = "print") {
  return renderLetterDocument("cover", { map: rec.data_json.coverLetter, order: rec.data_json.coverLetterSectionsOrder, hidden: rec.data_json.coverLetterHiddenSections }, { template: rec.template_code, color: rec.selected_color as any, font: rec.selected_font_family, compact: rec.compact_setting, size: rec.selected_size, mode });
}
export function resignationHtml(rec: ReturnType<typeof findResignation>, mode: "print" | "preview" = "print") {
  return renderLetterDocument("resignation", { map: rec.data_json.resignationLetter, order: rec.data_json.resignationLetterSectionsOrder, hidden: rec.data_json.resignationLetterHiddenSections }, { template: rec.template_code, color: rec.selected_color as any, font: rec.selected_font_family, size: rec.selected_size, mode });
}
export function coverName(userId: string, rec: ReturnType<typeof findCover>) {
  const p = docPrefs(userId); const m = rec.data_json.coverLetter;
  const [first, ...rest] = String(m["user-information-name_0"] ?? "").split(/\s+/);
  return displayName(rec.name, "cover-letter", { first, last: rest.join(" "), jobTitle: m["user-information-job-title_0"], company: m["hiring-manager-details-company_0"], pattern: p.coverPattern, nameCase: p.nameCase });
}
export function resignationName(userId: string, rec: ReturnType<typeof findResignation>) {
  const p = docPrefs(userId); const m = rec.data_json.resignationLetter;
  const [first, ...rest] = String(m["user-information-resignation-name_0"] ?? "").split(/\s+/);
  return displayName(rec.name, "resignation-letter", { first, last: rest.join(" "), jobTitle: rec.job_title ?? undefined, pattern: p.namePattern, nameCase: p.nameCase });
}
/** Render and store a PDF as a file row (public.ts: auto-apply attachments). */
export async function storeResumePdf(userId: string, id: string): Promise<FileRow> {
  try {
    const { bytes, name } = await resumePdfBytes(userId, id);
    recordDownload("resumes", userId, id, true, "generated");
    return saveFile(userId, "generated_pdf", `${fileSafe(name)}.pdf`, "application/pdf", bytes, 20 * 1024 * 1024);
  } catch (e: any) { recordDownload("resumes", userId, id, false, e?.message); throw e; }
}
/** The single-column template every applicant system reads cleanly; used when the chosen design does not read back. */
const SAFE_TEMPLATE = "craft";
/**
 * The resume file for an application form. The PDF is read back the way an employer's system reads it; if the
 * chosen template does not come back whole, the same content is rendered in the plain template instead, and if
 * even that fails the caller is told (check.ok false) so nothing unreadable is sent silently.
 */
export async function storeResumeForUpload(userId: string, id: string): Promise<{ file: FileRow; check: Readable; template: string; fallback: boolean }> {
  const rec = findResume(userId, id); const name = resumeDisplayName(userId, rec);
  const attempt = async (template: string) => {
    const bytes = await htmlToPdf(resumeHtml({ ...rec, template_code: template, ...(template === rec.template_code ? {} : { selected_font_family: null, selected_color: null }) }), rec.selected_size);
    const check = await pdfText(bytes).then((t) => checkReadable(t, rec.data_json), (e): Readable => ({ ok: false, coverage: 0, problems: [`The file could not be read back (${String(e?.message ?? e).slice(0, 80)}).`], chars: 0 }));
    return { bytes, check, template };
  };
  let r = await attempt(rec.template_code); let fallback = false;
  if (!r.check.ok && rec.template_code !== SAFE_TEMPLATE) { const safe = await attempt(SAFE_TEMPLATE); if (safe.check.ok || safe.check.coverage > r.check.coverage) { r = safe; fallback = true; } }
  recordDownload("resumes", userId, id, true, fallback ? "generated (plain template: the chosen one did not read back)" : "generated");
  return { file: saveFile(userId, "generated_pdf", `${fileSafe(name)}.pdf`, "application/pdf", r.bytes, 20 * 1024 * 1024), check: r.check, template: r.template, fallback };
}
/** The same resume as a Word file, for the forms that refuse a PDF. */
export async function storeResumeDocx(userId: string, id: string): Promise<FileRow> {
  const rec = findResume(userId, id);
  const bytes = await resumeToDocx(rec.data_json, { dateFormat: rec.selected_date_format, language: rec.language });
  return saveFile(userId, "generated_docx", `${fileSafe(resumeDisplayName(userId, rec))}.docx`, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", bytes, 20 * 1024 * 1024);
}
export async function storeCoverPdf(userId: string, id: string): Promise<FileRow> {
  const rec = findCover(userId, id);
  const bytes = await htmlToPdf(coverHtml(rec), rec.selected_size);
  recordDownload("cover_letters", userId, id, true, "generated");
  return saveFile(userId, "generated_pdf", `${fileSafe(coverName(userId, rec))}.pdf`, "application/pdf", bytes, 20 * 1024 * 1024);
}
export { resumeToText, getFile, json, get };
