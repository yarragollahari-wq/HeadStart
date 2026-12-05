/** Storage for resumes, cover letters and resignation letters (spec 03 §2, §3.8). */
import { all, get, insert, json, now, run, update } from "../../lib/db.ts";
import { conflict, notFound, badRequest } from "../../lib/http.ts";
import { newId } from "../../lib/util.ts";
import { normalizeResumeData, emptyResumeData, type ResumeData, fieldTypeOf, fullName } from "./shared/sections.ts";
import { normalizeCover, normalizeResignation, type CoverData, type ResignationData } from "./shared/letters.ts";
import { templateById, coverTemplate, resignationTemplate, DEFAULT_TEMPLATE_ID } from "./shared/templates.ts";
import { cleanHtml } from "./shared/render.ts";
import { DEFAULT_LANGUAGE, MERRIWEATHER, NAME_MAX, languageOf } from "./shared/constants.ts";
import { displayName, type DocType } from "./shared/naming.ts";

/* ---------------------------------------------------------------- preferences ---------------------------------------------------------------- */
export type DocPrefs = { templateId: number; font: string | null; dateFormat: string; namePattern: string; coverPattern: string; nameCase: string; measurable: boolean; language: string };
/** Preferences-tab date keys → the documents area's date formats. */
const DATE_KEYS: Record<string, string> = { "year-month": "year-and-month", "year-full-month": "year-and-full-month", "year-only": "year-only", "year-and-month": "year-and-month", "year-and-full-month": "year-and-full-month" };
/** Résumé defaults from the user's preferences (users.prefs, written by the account settings Preferences tab). */
export function docPrefs(userId: string): DocPrefs {
  const u = get<{ prefs: string }>("SELECT prefs FROM users WHERE id=?", userId);
  const p = json<Record<string, any>>(u?.prefs, {});
  const r = { ...p, ...(p.resume ?? {}), ...(p.documents ?? {}), ...(p.preferences ?? {}) };
  const pick = (...k: string[]) => k.map((x) => r[x]).find((v) => v !== undefined && v !== null && v !== "");
  const tpl = Number(pick("primary_template", "preferredTemplate", "template_id"));
  const m = pick("include_measurable_results", "includeMeasurableResults");
  const legacy = pick("primary_naming_pattern", "preferredNameFormat");
  const pattern = (...k: string[]) => pick(...k) ?? (typeof legacy === "object" ? legacy?.pattern : legacy) ?? "legacy";
  const lang = pick("primary_language", "preferredLanguage");
  return {
    templateId: templateById(tpl) ? tpl : DEFAULT_TEMPLATE_ID,
    font: pick("primary_font_family", "preferredFontFamily") ?? MERRIWEATHER,
    dateFormat: DATE_KEYS[String(pick("primary_date_format", "preferredDateFormat"))] ?? "year-and-month",
    namePattern: pattern("resume_naming_pattern"),
    coverPattern: pattern("cover_letter_naming_pattern"),
    nameCase: pick("naming_case", "name_case", "nameCase") ?? (typeof legacy === "object" ? legacy?.case : undefined) ?? "normal",
    measurable: m === undefined ? true : m === true || m === "true" || m === "yes",
    language: lang ? languageOf(lang).value : DEFAULT_LANGUAGE,
  };
}

/* ---------------------------------------------------------------- resumes ---------------------------------------------------------------- */
export type ResumeRow = Record<string, any> & { id: string; user_id: string; name: string; data_json: string };
export type ResumeRecord = Record<string, any> & {
  id: string; user_id: string; name: string; template_id: number; template_code: string; data_json: ResumeData; language: string; created_from: string;
  job_description: string | null; job_title: string | null; company_name: string | null; selected_color: { color: string; fontColor: "white" | "black" } | null;
  selected_font_family: string | null; selected_date_format: string; selected_size: string; compact_level: string | null; settings_json: { field_display: string; [k: string]: any };
  score: any; analysis_json: any; new_analysis_json: any; pending_task: any; is_pdf_uploaded: boolean; download_count: number; edit_session_id: string | null; task_status: string | null; last_updated_date: string;
};
export function toRecord(r: ResumeRow): ResumeRecord {
  const data = normalizeResumeData(json<Partial<ResumeData>>(r.data_json, {}));
  return {
    ...r, data_json: data,
    selected_color: json(r.selected_color, null), settings_json: { field_display: "icons", ...json<Record<string, any>>(r.settings_json, {}) },
    score: json(r.score, null), analysis_json: json(r.analysis_json, null), new_analysis_json: json(r.new_analysis_json, null),
    pending_task: json(r.pending_task, null), is_pdf_uploaded: !!r.is_pdf_uploaded,
    selected_font_family: r.selected_font_family === "Merriweather, serif" ? MERRIWEATHER : r.selected_font_family,
  } as ResumeRecord;
}
export function resumeRow(userId: string, id: string): ResumeRow {
  const r = get<ResumeRow>("SELECT * FROM resumes WHERE id=? AND user_id=?", id, userId);
  if (!r) throw notFound("Resume");
  return r;
}
export const findResume = (userId: string, id: string) => toRecord(resumeRow(userId, id));
export function listResumeRows(userId: string, page = 1, pageSize = 50) {
  const total = get<{ n: number }>("SELECT COUNT(*) n FROM resumes WHERE user_id=?", userId)!.n;
  const rows = all<ResumeRow>("SELECT * FROM resumes WHERE user_id=? ORDER BY last_updated_date DESC LIMIT ? OFFSET ?", userId, pageSize, (page - 1) * pageSize);
  return { rows, total };
}
/** Clean what the client sends: sanitise rich text, keep plain fields as strings. */
export function sanitizeResumeData(d: Partial<ResumeData> | null | undefined): ResumeData {
  const n = normalizeResumeData(d ?? {});
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(n.resume)) {
    if (k.length > 200) continue;
    const t = fieldTypeOf(k);
    if (typeof v === "string") out[k] = t === "description" ? cleanHtml(v).slice(0, 20000) : v.replace(/<[^>]*>/g, "").slice(0, 2000);
    else if (Array.isArray(v)) out[k] = v.slice(0, 200).map((x) => (typeof x === "string" ? x.replace(/<[^>]*>/g, "").slice(0, 200) : x));
    else if (v && typeof v === "object") out[k] = { profilepicname: String((v as any).profilepicname ?? "").slice(0, 200), profilepicurl: String((v as any).profilepicurl ?? "").slice(0, 2000) };
    else out[k] = v;
  }
  return { ...n, resume: out };
}
const COLS = ["name", "template_id", "job_description", "job_title", "company_name", "skills", "additional_info", "industry_code", "experience_code", "language", "created_from",
  "selected_color", "selected_font_family", "selected_date_format", "selected_size", "compact_level", "settings_json", "is_pdf_uploaded", "upload_id", "chat_id", "job_id", "pending_task", "task_status", "score", "new_analysis_json", "analysis_json"] as const;
export type ResumeInput = Partial<Record<(typeof COLS)[number], any>> & { data_json?: Partial<ResumeData> | null };

export function createResume(userId: string, input: ResumeInput): string {
  const prefs = docPrefs(userId);
  const tpl = templateById(input.template_id ?? prefs.templateId) ?? templateById(DEFAULT_TEMPLATE_ID)!;
  const id = newId("res"); const t = now();
  const row: Record<string, unknown> = {
    id, user_id: userId, name: String(input.name || "untitled_resume").slice(0, NAME_MAX), template_id: tpl.id, template_code: tpl.code,
    data_json: sanitizeResumeData(input.data_json ?? emptyResumeData()), language: input.language || prefs.language || DEFAULT_LANGUAGE,
    created_from: input.created_from || "scratch", selected_font_family: input.selected_font_family === undefined ? prefs.font : input.selected_font_family,
    selected_date_format: input.selected_date_format || prefs.dateFormat, selected_size: input.selected_size || "A4",
    created_at: t, last_updated_date: t,
  };
  for (const k of COLS) if (input[k] !== undefined && !(k in row && ["name", "template_id", "language", "created_from", "selected_font_family", "selected_date_format", "selected_size"].includes(k))) row[k] = input[k];
  if (row.is_pdf_uploaded !== undefined) row.is_pdf_uploaded = row.is_pdf_uploaded ? 1 : 0;
  insert("resumes", row);
  return id;
}
export type UpdateBody = ResumeInput & { edit_session_id?: string | null; new_edit_session_id?: string | null; download_count?: number; last_download_status?: string; last_download_remarks?: string; force?: boolean };
/** Save protocol (spec 03 §3.8) with the edit-session lock. Returns the updated record. */
export function updateResume(userId: string, id: string, b: UpdateBody) {
  const row = resumeRow(userId, id);
  const patch: Record<string, unknown> = {};
  if ("new_edit_session_id" in b) {
    const cur = row.edit_session_id as string | null; const mine = b.new_edit_session_id ?? null;
    const stale = Date.now() - Date.parse(row.last_updated_date) > 30 * 60_000;
    if (cur && mine && cur !== mine && b.edit_session_id !== cur && !stale) throw conflict("This resume is being edited in another browser or device.", "edit_conflict");
    if (mine || !cur || cur === b.edit_session_id) patch.edit_session_id = mine;
  }
  for (const k of COLS) if (b[k] !== undefined) patch[k] = b[k];
  if (b.template_id !== undefined) { const t = templateById(b.template_id); if (!t) throw badRequest("Unknown template"); patch.template_id = t.id; patch.template_code = t.code; }
  if (b.name !== undefined) patch.name = String(b.name).trim().slice(0, NAME_MAX) || "untitled_resume";
  if (b.data_json) patch.data_json = sanitizeResumeData(b.data_json);
  if (b.is_pdf_uploaded !== undefined) patch.is_pdf_uploaded = b.is_pdf_uploaded ? 1 : 0;
  for (const k of ["download_count", "last_download_status", "last_download_remarks"] as const) if (b[k] !== undefined) patch[k] = b[k];
  patch.last_updated_date = now();
  update("resumes", { id, user_id: userId }, patch);
  return findResume(userId, id);
}
export function deleteResume(userId: string, id: string) {
  const r = resumeRow(userId, id);
  if (r.chat_id) run("DELETE FROM chats WHERE id=? AND user_id=?", r.chat_id, userId);
  run("DELETE FROM resumes WHERE id=? AND user_id=?", id, userId);
}
/** Duplicate: every field except id, name, resume_data, chat_id, is_pdf_uploaded (spec 03 §1.2). */
export function duplicateResume(userId: string, id: string, name?: string): string {
  const src = findResume(userId, id);
  return createResume(userId, {
    ...pickCols(src), name: name || `${src.name} (copy)`, data_json: src.data_json, created_from: `duplicated_from_${id}`, chat_id: null, is_pdf_uploaded: false,
    new_analysis_json: src.new_analysis_json, score: src.score, pending_task: null, task_status: null,
  });
}
export const pickCols = (r: Record<string, any>): ResumeInput => Object.fromEntries(COLS.filter((k) => r[k] !== undefined && r[k] !== null).map((k) => [k, r[k]]));
export function resumeDisplayName(userId: string, rec: { name: string; data_json: ResumeData; job_title?: string | null; company_name?: string | null }, type: DocType = "resume") {
  const p = docPrefs(userId); const r = rec.data_json.resume;
  return displayName(rec.name, type, { first: r["personal-information-first-name_0"], last: r["personal-information-last-name_0"], jobTitle: rec.job_title ?? r["personal-information-headline_0"], company: rec.company_name ?? undefined, pattern: p.namePattern, nameCase: p.nameCase });
}
export const resumeFullName = (d: ResumeData) => fullName(d.resume);

/* ---------------------------------------------------------------- letters ---------------------------------------------------------------- */
export type LetterTable = "cover_letters" | "resignation_letters";
export type CoverRecord = Record<string, any> & { id: string; user_id: string; name: string; template_code: string; data_json: CoverData; selected_color: any; selected_font_family: string | null; compact_setting: string; selected_size: string; job_description: string | null; language: string; pending_task: any; analysis_json: any; score: any; job_id: string | null };
export type ResignationRecord = Record<string, any> & { id: string; user_id: string; name: string; template_code: string; data_json: ResignationData; selected_color: any; selected_font_family: string | null; selected_size: string; job_title: string | null; leaving_reason: string | null };
export function coverRecord(r: Record<string, any>): CoverRecord {
  return { ...r, data_json: normalizeCover(json<Partial<CoverData>>(r.data_json, {})), selected_color: json(r.selected_color, null), score: json(r.score, null), analysis_json: json(r.analysis_json, null), pending_task: json(r.pending_task, null) } as CoverRecord;
}
export function resignationRecord(r: Record<string, any>): ResignationRecord {
  return { ...r, data_json: normalizeResignation(json<Partial<ResignationData>>(r.data_json, {})), selected_color: json(r.selected_color, null) } as ResignationRecord;
}
export function letterRow(table: LetterTable, userId: string, id: string) {
  const r = get<Record<string, any>>(`SELECT * FROM ${table} WHERE id=? AND user_id=?`, id, userId);
  if (!r) throw notFound(table === "cover_letters" ? "Cover letter" : "Resignation letter");
  return r;
}
export const findCover = (userId: string, id: string) => coverRecord(letterRow("cover_letters", userId, id));
export const findResignation = (userId: string, id: string) => resignationRecord(letterRow("resignation_letters", userId, id));
const cleanLetterMap = (m: Record<string, any>) => Object.fromEntries(Object.entries(m ?? {}).filter(([k]) => k.length < 200).map(([k, v]) => [k, typeof v === "string" ? cleanHtml(v).slice(0, 20000) : typeof v === "boolean" ? v : v == null ? "" : String(v)]));
export function createCover(userId: string, b: Record<string, any>): string {
  const t = coverTemplate(b.template_id); const id = newId("cvl"); const ts = now();
  const data = normalizeCover(b.data_json ?? {}); data.coverLetter = cleanLetterMap(data.coverLetter);
  insert("cover_letters", {
    id, user_id: userId, name: String(b.name || "untitled_cover_letter").slice(0, NAME_MAX), template_id: t.id, template_code: t.code, data_json: data,
    job_description: b.job_description ?? null, language: b.language || DEFAULT_LANGUAGE, selected_color: b.selected_color ?? null,
    selected_font_family: b.selected_font_family === undefined ? MERRIWEATHER : b.selected_font_family, compact_setting: b.compact_setting || "normal", selected_size: b.selected_size || "Letter",
    resume_id: b.resume_id ?? null, job_id: b.job_id ?? null, pending_task: b.pending_task ?? null, created_at: ts, last_updated_date: ts,
  });
  return id;
}
export function updateCover(userId: string, id: string, b: Record<string, any>) {
  letterRow("cover_letters", userId, id);
  const patch: Record<string, unknown> = {};
  for (const k of ["job_description", "language", "selected_color", "selected_font_family", "compact_setting", "selected_size", "analysis_json", "score", "download_count", "last_download_status", "last_download_remarks", "resume_id", "job_id", "chat_id", "pending_task"]) if (b[k] !== undefined) patch[k] = b[k];
  if (b.template_id !== undefined) { const t = coverTemplate(b.template_id); patch.template_id = t.id; patch.template_code = t.code; }
  if (b.name !== undefined) patch.name = String(b.name).trim().slice(0, NAME_MAX) || "untitled_cover_letter";
  if (b.data_json) { const d = normalizeCover(b.data_json); d.coverLetter = cleanLetterMap(d.coverLetter); patch.data_json = d; }
  patch.last_updated_date = now();
  update("cover_letters", { id, user_id: userId }, patch);
  return findCover(userId, id);
}
export function createResignation(userId: string, b: Record<string, any>): string {
  const t = resignationTemplate(b.template_id); const id = newId("rsl"); const ts = now();
  const data = normalizeResignation(b.data_json ?? {}); data.resignationLetter = cleanLetterMap(data.resignationLetter);
  insert("resignation_letters", {
    id, user_id: userId, name: String(b.name || "untitled_resignation_letter").slice(0, NAME_MAX), template_id: t.id, template_code: t.code, data_json: data,
    job_title: b.job_title ?? null, industry_code: b.industry_code ?? null, leaving_reason: b.leaving_reason ?? null, job_description: b.job_description ?? null,
    selected_color: b.selected_color ?? null, selected_font_family: b.selected_font_family ?? MERRIWEATHER, selected_size: b.selected_size || "Letter", created_at: ts, last_updated_date: ts,
  });
  return id;
}
export function updateResignation(userId: string, id: string, b: Record<string, any>) {
  letterRow("resignation_letters", userId, id);
  const patch: Record<string, unknown> = {};
  for (const k of ["job_title", "industry_code", "leaving_reason", "job_description", "selected_color", "selected_font_family", "selected_size", "download_count", "last_download_status", "last_download_remarks"]) if (b[k] !== undefined) patch[k] = b[k];
  if (b.template_id !== undefined) { const t = resignationTemplate(b.template_id); patch.template_id = t.id; patch.template_code = t.code; }
  if (b.name !== undefined) patch.name = String(b.name).trim().slice(0, NAME_MAX) || "untitled_resignation_letter";
  if (b.data_json) { const d = normalizeResignation(b.data_json); d.resignationLetter = cleanLetterMap(d.resignationLetter); patch.data_json = d; }
  patch.last_updated_date = now();
  update("resignation_letters", { id, user_id: userId }, patch);
  return findResignation(userId, id);
}
export function listLetters(table: LetterTable, userId: string, page = 1, pageSize = 50) {
  const total = get<{ n: number }>(`SELECT COUNT(*) n FROM ${table} WHERE user_id=?`, userId)!.n;
  const rows = all<Record<string, any>>(`SELECT * FROM ${table} WHERE user_id=? ORDER BY last_updated_date DESC LIMIT ? OFFSET ?`, userId, pageSize, (page - 1) * pageSize);
  return { rows, total };
}
export function deleteLetter(table: LetterTable, userId: string, id: string) {
  const r = letterRow(table, userId, id);
  if (r.chat_id) run("DELETE FROM chats WHERE id=? AND user_id=?", r.chat_id, userId);
  run(`DELETE FROM ${table} WHERE id=? AND user_id=?`, id, userId);
}

/* ---------------------------------------------------------------- uploads ---------------------------------------------------------------- */
export type UploadRow = { id: string; user_id: string | null; file_id: string; file_name: string; status: string; remarks: string | null; text: string | null; created_at: string };
export const getUpload = (userId: string | null, id: string) => get<UploadRow>("SELECT * FROM document_uploads WHERE id=? AND (user_id IS ? OR user_id=?)", id, userId, userId);
