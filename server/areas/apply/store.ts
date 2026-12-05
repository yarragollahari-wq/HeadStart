/** Persistence helpers for the apply area: settings, saved answers, form fields, events, board password. */
import { all, get, insert, json, now, run, update } from "../../lib/db.ts";
import { decrypt, encrypt, newId } from "../../lib/util.ts";

// ---------- Settings (global pause, approval mode, daily budget, test mode) ----------
export type ApplySettings = { enabled: boolean; review_before_submit: boolean; daily_cap: number; test_mode: boolean; tailor: boolean };
export function getSettings(userId: string): ApplySettings {
  const r = get<any>("SELECT * FROM apply_settings WHERE user_id=?", userId);
  return { enabled: r ? !!r.enabled : true, review_before_submit: r ? !!r.review_before_submit : true, daily_cap: r?.daily_cap ?? 33, test_mode: r ? !!r.test_mode : false, tailor: r ? !!r.tailor : true };
}
export function saveSettings(userId: string, s: Partial<ApplySettings>): ApplySettings {
  const cur = { ...getSettings(userId), ...s };
  run(`INSERT INTO apply_settings (user_id, enabled, review_before_submit, daily_cap, test_mode, tailor, updated_at) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled, review_before_submit=excluded.review_before_submit, daily_cap=excluded.daily_cap, test_mode=excluded.test_mode, tailor=excluded.tailor, updated_at=excluded.updated_at`,
  userId, cur.enabled, cur.review_before_submit, cur.daily_cap, cur.test_mode, cur.tailor, now());
  return cur;
}

// ---------- Saved answers ----------
/** Normalised question key: lowercase, no required marks, punctuation or filler, collapsed spaces. */
export function answerKey(question: string): string {
  return question.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/\(required\)|\boptional\b/g, " ").replace(/[*✱:?!.,;"'’“”()[\]{}]/g, " ")
    .replace(/\b(please|kindly)\b/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
}
export type SavedAnswer = { answer_key: string; question: string; value: string | string[]; topic: string | null; only_for_one_job: boolean; only_for_job_id: string | null; updated_at: string };
const toSaved = (r: any): SavedAnswer => ({ answer_key: r.answer_key, question: r.question, value: json(r.value, ""), topic: r.topic, only_for_one_job: !!r.only_for_job_id, only_for_job_id: r.only_for_job_id, updated_at: r.updated_at });
export const listSaved = (userId: string) => all<any>("SELECT * FROM apply_saved_answers WHERE user_id=? ORDER BY updated_at DESC", userId).map(toSaved);
export function findSaved(userId: string, question: string, jobId: string): SavedAnswer | null {
  const r = get<any>("SELECT * FROM apply_saved_answers WHERE user_id=? AND answer_key=?", userId, answerKey(question));
  if (!r) return null;
  if (r.only_for_job_id && r.only_for_job_id !== jobId) return null;
  return toSaved(r);
}
export function upsertSaved(userId: string, a: { question: string; value: string | string[]; topic?: string | null; onlyForJobId?: string | null }): SavedAnswer {
  const key = answerKey(a.question); const t = now();
  run(`INSERT INTO apply_saved_answers (user_id, answer_key, question, value, topic, only_for_job_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(user_id, answer_key) DO UPDATE SET question=excluded.question, value=excluded.value, topic=COALESCE(excluded.topic, topic), only_for_job_id=excluded.only_for_job_id, updated_at=excluded.updated_at`,
  userId, key, a.question.trim().slice(0, 500), JSON.stringify(a.value), a.topic ?? null, a.onlyForJobId ?? null, t, t);
  return toSaved(get<any>("SELECT * FROM apply_saved_answers WHERE user_id=? AND answer_key=?", userId, key));
}
export function updateSavedValue(userId: string, key: string, value: string | string[]): boolean {
  return run("UPDATE apply_saved_answers SET value=?, updated_at=? WHERE user_id=? AND answer_key=?", JSON.stringify(value), now(), userId, key) > 0;
}
export const deleteSaved = (userId: string, key: string) => run("DELETE FROM apply_saved_answers WHERE user_id=? AND answer_key=?", userId, key) > 0;

// ---------- Form fields (answers + gaps) ----------
export type FieldRow = {
  field_id: string; label: string | null; display_label: string | null; type: string; required: boolean; options: { label: string; value: string }[];
  value: unknown; provenance: string | null; needs_human: boolean; unconfirmed: boolean; why: string | null; document_id: string | null; page: number; sort: number;
};
const toField = (r: any): FieldRow => ({ field_id: r.field_id, label: r.label, display_label: r.display_label, type: r.type, required: !!r.required, options: json(r.options, []), value: r.value == null ? null : json(r.value, null), provenance: r.provenance, needs_human: !!r.needs_human, unconfirmed: !!r.unconfirmed, why: r.why, document_id: r.document_id, page: r.page, sort: r.sort });
export const listFields = (appId: string) => all<any>("SELECT * FROM apply_fields WHERE application_id=? ORDER BY page, sort", appId).map(toField);
export function replaceFields(appId: string, rows: Omit<FieldRow, "sort">[]): void {
  run("DELETE FROM apply_fields WHERE application_id=?", appId);
  rows.forEach((f, i) => insert("apply_fields", {
    id: newId("af"), application_id: appId, field_id: f.field_id, label: f.label, display_label: f.display_label, type: f.type, required: f.required ? 1 : 0, options: f.options,
    value: f.value == null ? null : JSON.stringify(f.value), provenance: f.provenance, needs_human: f.needs_human ? 1 : 0, unconfirmed: f.unconfirmed ? 1 : 0, why: f.why, document_id: f.document_id, page: f.page, sort: i, updated_at: now(),
  }));
}
export function answerField(appId: string, fieldId: string, value: unknown, documentId: string | null = null): boolean {
  return update("apply_fields", { application_id: appId, field_id: fieldId }, { value: JSON.stringify(value), provenance: "human", needs_human: 0, unconfirmed: 0, document_id: documentId, updated_at: now() }) > 0;
}

// ---------- Events ----------
export function logEvent(appId: string, userId: string, kind: string, message: string, data: Record<string, unknown> = {}): string {
  const id = newId("aev");
  insert("apply_events", { id, application_id: appId, user_id: userId, kind, message: message.slice(0, 500), data, created_at: now() });
  return id;
}
export const listEvents = (appId: string, after?: string | null, kinds?: string[]) => all<any>(
  `SELECT * FROM apply_events WHERE application_id=?${after ? " AND id>?" : ""}${kinds?.length ? ` AND kind IN (${kinds.map(() => "?").join(",")})` : ""} ORDER BY id`,
  appId, ...(after ? [after] : []), ...(kinds ?? []),
).map((r) => ({ id: r.id, kind: r.kind, message: r.message, data: json(r.data, {}), created_at: r.created_at }));

// ---------- Board password (job-site account password, encrypted at rest) ----------
export const hasBoardPassword = (userId: string) => !!get("SELECT 1 FROM apply_board_passwords WHERE user_id=?", userId);
export function setBoardPassword(userId: string, pw: string) {
  run("INSERT INTO apply_board_passwords (user_id, secret, updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET secret=excluded.secret, updated_at=excluded.updated_at", userId, encrypt(pw), now());
}
export function getBoardPassword(userId: string): string | null {
  const r = get<{ secret: string }>("SELECT secret FROM apply_board_passwords WHERE user_id=?", userId);
  if (!r) return null;
  try { return decrypt(r.secret); } catch { return null; }
}
export const deleteBoardPassword = (userId: string) => run("DELETE FROM apply_board_passwords WHERE user_id=?", userId);

// ---------- Form maps (per-employer structure cache) ----------
export function saveFormMap(url: string, vendor: string, fields: unknown) {
  run("INSERT INTO apply_form_maps (url, vendor, fields, scanned_at) VALUES (?,?,?,?) ON CONFLICT(url) DO UPDATE SET vendor=excluded.vendor, fields=excluded.fields, scanned_at=excluded.scanned_at", url.split("#")[0]!.slice(0, 1000), vendor, JSON.stringify(fields), now());
}
