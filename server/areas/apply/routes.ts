/** HTTP API of the apply area (spec 02 §5). Mounted under /api. */
import { Hono } from "hono";
import { z } from "zod";
import { all, get, json } from "../../lib/db.ts";
import { requireUser } from "../../lib/auth.ts";
import { ApiError, badRequest, body, notFound, query } from "../../lib/http.ts";
import { fileUrl, getFile, saveUpload } from "../../lib/files.ts";
import { sse } from "../../lib/sse.ts";
import { getJob as getTask } from "../../lib/jobs.ts";
import * as jobsApi from "../jobs/public.ts";
import { BUCKETS, TERMINAL, isRetryable, ENDED_OUTCOMES } from "./catalog.ts";
import { getApp, parseApp, quotaFor, startedToday, type AppRow } from "./machine.ts";
import { deleteBoardPassword, deleteSaved, getBoardPassword, getSettings, hasBoardPassword, listEvents, listFields, listSaved, saveSettings, setBoardPassword, updateSavedValue, upsertSaved } from "./store.ts";
import { applyPause, approve, cancel, isWaitingForCode, liveEnabled, retry, skipTailoring, startTailoring, submitAnswers, submitCode, trigger } from "./pipeline.ts";
import { summaryOf } from "./answers.ts";
import { isLive, latestFrame, onFrame } from "./browser/session.ts";
import { connectImap, disconnect, inboxState, oauthAvailable, oauthCallback, oauthUrl, settle } from "./inbox.ts";
import { runAutopilot, budgetUsed } from "./scheduler.ts";

export const routes = new Hono();

const own = (userId: string, id: string): AppRow => { const a = getApp(id); if (!a || a.user_id !== userId) throw notFound("Application"); return a; };
/** Client shape of an application (spec 02 §2.1). */
export function toClient(a: AppRow) {
  const p = parseApp(a);
  const s = getSettings(a.user_id);
  return {
    id: p.id, job_id: p.job_id, match_id: p.match_id, job_title: p.job_title, company_name: p.company_name, company_domain: p.company_domain,
    status: p.status, stage: p.stage, display: p.display, error_code: p.error_code, error_message: p.error_message, outcome: p.outcome, failed_step: p.failed_step,
    retryable: (p.status === "failed" || p.status === "blocked") ? isRetryable(p.status, p.error_code) && p.retryable !== 0 : undefined,
    resume_source: p.resume_source, resume_id: p.resume_id, resume_file_id: p.resume_file_id, resume_url: p.resume_file_id ? fileUrl(p.resume_file_id) : null,
    cover_letter_id: p.cover_letter_id, cover_file_id: p.cover_file_id, cover_url: p.cover_file_id ? fileUrl(p.cover_file_id) : null,
    queued_at: p.queued_at, started_at: p.started_at, finished_at: p.finished_at, submitted_at: p.submitted_at, created_at: p.created_at, approved_at: p.approved_at,
    posted_at: p.posted_at, first_seen_at: p.first_seen_at, cancelled_at: p.cancelled_at,
    start_requested: !!p.start_requested, paused: !s.enabled && !TERMINAL.includes(p.status), source: p.source, lane_id: p.lane_id, approval: p.approval,
    live_url: isLive(p.id) ? p.live_url : null, apply_url: p.apply_url, ats_vendor: p.ats_vendor, plan_summary: p.plan_summary, tailor_task_id: p.tailor_task_id,
    board_message: p.board_message, confirmation_url: p.confirmation_url, applied_using: p.applied_using, live_submit: !!p.live_submit,
    final_screenshot_url: p.final_screenshot_id ? fileUrl(p.final_screenshot_id) : null, run_after: p.run_after,
  };
}
const BUCKET_SQL = `CASE
  WHEN json_extract(outcome,'$.code') IN ('not_for_you','job_expired','already_applied') THEN 'skipped'
  WHEN status IN ('submitted','test_completed') THEN 'submitted'
  WHEN status IN ('ready','needs_input','waiting_otp') THEN 'needs_you'
  WHEN status IN ('failed','blocked') THEN 'failed'
  WHEN status='cancelled' THEN 'skipped'
  ELSE 'in_flight' END`;
function counts(userId: string) {
  const rows = all<{ b: string; n: number }>(`SELECT ${BUCKET_SQL} b, COUNT(*) n FROM apply_applications WHERE user_id=? GROUP BY b`, userId);
  const buckets: Record<string, number> = { all: 0, submitted: 0, in_flight: 0, needs_you: 0, failed: 0, skipped: 0 };
  for (const r of rows) { buckets[r.b] = r.n; buckets.all! += r.n; }
  return { total: buckets.all!, buckets };
}

// ---------- Trigger / tailoring ----------
routes.post("/autopilot-apply/trigger", async (c) => {
  const u = requireUser(c);
  const b = await body(c, z.object({ job_id: z.string().min(1).max(80), match_id: z.string().max(80).nullish() }));
  return c.json(await trigger(u.id, b.job_id, { source: "manual", matchId: b.match_id ?? null }));
});
routes.post("/autopilot-apply/tailor", async (c) => {
  const u = requireUser(c);
  const b = await body(c, z.object({ application_id: z.string(), job_id: z.string().optional() }));
  const a = own(u.id, b.application_id);
  if (a.resume_source === "tailored") return c.json({ success: true, tailor_task_id: a.tailor_task_id });
  return c.json({ success: true, tailor_task_id: startTailoring(a.id) });
});

// ---------- Lists ----------
routes.get("/autopilot-apply/applications", (c) => {
  const u = requireUser(c);
  const q = query(c, z.object({ limit: z.coerce.number().int().min(1).max(100).default(25), offset: z.coerce.number().int().min(0).default(0), bucket: z.enum(BUCKETS).optional(), q: z.string().max(100).optional() }));
  const where = ["user_id=?"]; const params: any[] = [u.id];
  if (q.bucket && q.bucket !== "all") { where.push(`${BUCKET_SQL}=?`); params.push(q.bucket); }
  if (q.q?.trim()) { where.push("(company_name LIKE ? OR job_title LIKE ?)"); params.push(`%${q.q.trim()}%`, `%${q.q.trim()}%`); }
  const rows = all<AppRow>(`SELECT * FROM apply_applications WHERE ${where.join(" AND ")} ORDER BY COALESCE(finished_at, started_at, queued_at, created_at) DESC, id DESC LIMIT ? OFFSET ?`, ...params, q.limit, q.offset);
  const total = get<{ n: number }>(`SELECT COUNT(*) n FROM apply_applications WHERE ${where.join(" AND ")}`, ...params)!.n;
  return c.json({ applications: rows.map(toClient), counts: counts(u.id), filtered_total: total, quota: quotaFor(u.id), paused: !getSettings(u.id).enabled });
});
routes.get("/autopilot-apply/applications/count", (c) => { const u = requireUser(c); const k = counts(u.id); return c.json({ total: k.total, needs_you: k.buckets.needs_you }); });
routes.get("/autopilot-apply/applications/by-jobs", (c) => {
  const u = requireUser(c);
  const ids = (c.req.query("job_ids") ?? "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 200);
  const out: Record<string, { application_id: string; application_status: string }> = {};
  if (ids.length) for (const r of all<any>(`SELECT id, job_id, status FROM apply_applications WHERE user_id=? AND job_id IN (${ids.map(() => "?").join(",")}) ORDER BY created_at`, u.id, ...ids)) out[r.job_id] = { application_id: r.id, application_status: r.status };
  return c.json({ applications: out });
});

// ---------- One application ----------
function detail(a: AppRow) {
  const fields = listFields(a.id);
  const answers = fields.map((f) => ({ field_id: f.field_id, label: f.label, display_label: f.display_label, type: f.type, required: f.required, options: f.options, value: f.value, provenance: f.provenance, needs_human: f.needs_human, unconfirmed: f.unconfirmed, why: f.why, document_id: f.document_id, document_url: f.document_id ? fileUrl(f.document_id) : null }));
  const needs_you = a.status === "needs_input" ? fields.filter((f) => f.needs_human && f.value == null).map((f) => ({ field_id: f.field_id, label: f.label, display_label: f.display_label, type: f.type, options: f.options.filter((o) => o.value !== "" || o.label), required: f.required, why: f.why })) : [];
  const job = jobsApi.getJob(a.job_id);
  return {
    application: toClient(a), answers, needs_you, summary: summaryOf(fields), filled: { board_message: a.board_message ?? undefined },
    job: job ? { job_id: job.job_id, title: job.title, company_name: job.company_name, company_domain: job.company_domain, jd_html: job.jd_html, jd_text: job.jd_text, apply_url: job.apply_url, canonical_url: job.canonical_url, locations: job.locations, remote_mode: job.remote_mode, ats_vendor: job.ats_vendor, ats_label: job.ats_label, posted_at: job.posted_at, first_seen_at: job.first_seen_at, status: job.status } : null,
    waiting_for_code: isWaitingForCode(a.id), live_enabled: liveEnabled(), test_mode: getSettings(a.user_id).test_mode,
    events: listEvents(a.id).slice(-40),
  };
}
routes.get("/autopilot-apply/applications/:id", (c) => { const u = requireUser(c); return c.json(detail(own(u.id, c.req.param("id")))); });
routes.get("/autopilot-apply/applications/:id/status", (c) => {
  const u = requireUser(c); const a = toClient(own(u.id, c.req.param("id")));
  return c.json({ application: { id: a.id, status: a.status, stage: a.stage, error_code: a.error_code, live_url: a.live_url, display: a.display, plan_summary: a.plan_summary, paused: a.paused, start_requested: a.start_requested, resume_source: a.resume_source } });
});
/** Tailoring progress (replaces the original's /api/resume/get-data?task_id=… follow, spec 02 §4.12). */
routes.get("/autopilot-apply/applications/:id/tailoring", (c) => {
  const u = requireUser(c); const a = own(u.id, c.req.param("id"));
  const t = a.tailor_task_id ? getTask(a.tailor_task_id) : null;
  const items = listEvents(a.id, c.req.query("last_data_id") || null, ["tailor_step", "tailored_resume", "error"]).map((e) => ({ id: e.id, data_type: e.kind, message: e.message, data_json: e.data }));
  const failed = a.stage === "tailoring_skipped" && listEvents(a.id, null, ["error"]).length > 0 && a.resume_source !== "tailored";
  const status = !t ? (a.resume_source ? "completed" : "pending") : t.status === "queued" ? "pending" : t.status === "running" ? "running" : failed ? "failed" : t.status === "failed" ? "failed" : "completed";
  return c.json({ success: true, status, error_message: failed ? listEvents(a.id, null, ["error"]).at(-1)?.message ?? null : null, resume_id: a.resume_source === "tailored" ? a.resume_id : null, resume_source: a.resume_source, data: items });
});
routes.post("/autopilot-apply/applications/:id/answers", async (c) => {
  const u = requireUser(c);
  const b = await body(c, z.object({ answers: z.array(z.object({ field_id: z.string().max(300), value: z.string().max(5000).optional(), document_id: z.string().max(80).optional() })).min(1).max(100) }));
  return c.json(submitAnswers(u.id, c.req.param("id"), b.answers));
});
routes.post("/autopilot-apply/applications/:id/verification", async (c) => {
  const u = requireUser(c);
  const b = await body(c, z.object({ code: z.string().trim().min(3).max(12) }));
  return c.json(submitCode(u.id, c.req.param("id"), b.code));
});
routes.post("/autopilot-apply/applications/:id/retry", (c) => c.json(retry(requireUser(c).id, c.req.param("id"))));
routes.post("/autopilot-apply/applications/:id/approve", (c) => c.json(approve(requireUser(c).id, c.req.param("id"))));
routes.post("/autopilot-apply/applications/:id/cancel", (c) => c.json(cancel(requireUser(c).id, c.req.param("id"))));
routes.post("/autopilot-apply/applications/:id/skip-tailoring", (c) => c.json(skipTailoring(requireUser(c).id, c.req.param("id"))));

// ---------- Watch it live ----------
routes.get("/autopilot-apply/applications/:id/live.jpg", (c) => {
  const u = requireUser(c); own(u.id, c.req.param("id"));
  const f = latestFrame(c.req.param("id"));
  if (!f) return c.json({ error: "No live view right now", code: "not_live" }, 404);
  return new Response(new Uint8Array(f.jpeg), { headers: { "content-type": "image/jpeg", "cache-control": "no-store", "x-frame-at": f.at } });
});
routes.get("/autopilot-apply/applications/:id/live", (c) => {
  const u = requireUser(c); const id = c.req.param("id"); own(u.id, id);
  return sse(c, async (send, signal) => {
    const f = latestFrame(id);
    if (f) await send({ type: "frame", at: f.at, url: f.url, data: f.jpeg.toString("base64") });
    if (!isLive(id)) { await send({ type: "end" }); return; }
    await new Promise<void>((resolve) => {
      const off = onFrame(id, (fr) => { if (!fr) { off(); void send({ type: "end" }).finally(resolve); return; } void send({ type: "frame", at: fr.at, url: fr.url, data: fr.jpeg.toString("base64") }); });
      signal.addEventListener("abort", () => { off(); resolve(); });
      setTimeout(() => { off(); resolve(); }, 10 * 60_000).unref?.();
    });
  });
});

// ---------- Documents ----------
routes.get("/autopilot-apply/documents/resume", (c) => {
  const u = requireUser(c); const a = own(u.id, c.req.query("application_id") ?? "");
  const f = a.resume_file_id ? getFile(a.resume_file_id) : null;
  return c.json({ resume_id: a.resume_id, url: f ? fileUrl(f.id) : null, download_url: f ? fileUrl(f.id) : null, document_name: f?.filename ?? null, content_type: f?.mime ?? null, pinned: !!f && !!a.started_at, profile: !a.resume_id, has_document: !!f, resume_source: a.resume_source });
});
routes.post("/autopilot-apply/documents", async (c) => {
  const u = requireUser(c);
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (file instanceof File && !/^(application\/pdf|application\/msword|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document)$/.test(file.type) && !/\.(pdf|docx?)$/i.test(file.name)) throw badRequest("Boards accept a PDF or a Word document.", "file_type");
  const f = await saveUpload(u.id, "apply_document", file, { maxBytes: 10 * 1024 * 1024 }).catch((e) => { throw e instanceof ApiError && e.code === "file_too_large" ? badRequest("That file is over 10 MB — boards reject it at that size.", "file_too_large") : e; });
  return c.json({ document_id: f.id, document_name: f.filename, url: fileUrl(f.id) });
});

// ---------- Settings / autopilot ----------
const SettingsIn = z.object({ enabled: z.boolean(), review_before_submit: z.boolean(), daily_cap: z.number().int().min(1).max(200), test_mode: z.boolean(), tailor: z.boolean() }).partial();
const settingsOut = (userId: string) => ({ settings: getSettings(userId), live_enabled: liveEnabled(), quota: quotaFor(userId), today: { started: startedToday(userId), used: budgetUsed(userId) } });
routes.get("/autopilot-apply/settings", (c) => c.json(settingsOut(requireUser(c).id)));
routes.put("/autopilot-apply/settings", async (c) => {
  const u = requireUser(c); const b = await body(c, SettingsIn);
  const before = getSettings(u.id);
  const s = saveSettings(u.id, b);
  if (before.enabled !== s.enabled) applyPause(u.id, s.enabled);
  return c.json(settingsOut(u.id));
});
routes.post("/autopilot-apply/autopilot/run", async (c) => { const u = requireUser(c); return c.json(await runAutopilot(u.id)); });
routes.get("/autopilot-apply/activity", (c) => {
  const u = requireUser(c);
  const rows = all<any>(`SELECT e.*, a.job_title, a.company_name, a.job_id FROM apply_events e JOIN apply_applications a ON a.id=e.application_id WHERE e.user_id=? AND e.kind IN ('stage','error','tailored_resume') ORDER BY e.id DESC LIMIT ?`, u.id, Math.min(100, Number(c.req.query("limit") ?? 30)));
  return c.json({ events: rows.map((r) => ({ id: r.id, kind: r.kind, message: r.message, data: json(r.data, {}), application_id: r.application_id, job_id: r.job_id, job_title: r.job_title, company_name: r.company_name, created_at: r.created_at })) });
});

// ---------- Saved answers ----------
routes.get("/autoapply-saved-answers", (c) => c.json({ answers: listSaved(requireUser(c).id).map(({ only_for_job_id: _j, ...a }) => a) }));
routes.put("/autoapply-saved-answers", async (c) => {
  const u = requireUser(c);
  const b = await body(c, z.object({ answer_key: z.string().max(300).optional(), question: z.string().max(500).optional(), value: z.union([z.string().max(2000), z.array(z.string().max(500)).max(50)]), topic: z.string().max(60).nullish() }));
  const v = Array.isArray(b.value) ? b.value.map((x) => x.trim()).filter(Boolean) : b.value.trim();
  if (!v.length) throw badRequest("Could not save the answer.", "empty");
  if (b.answer_key && updateSavedValue(u.id, b.answer_key, v)) return c.json({ status: true, message: "Answer updated." });
  if (!b.question) throw notFound("Saved answer");
  upsertSaved(u.id, { question: b.question, value: v, topic: b.topic ?? null });
  return c.json({ status: true, message: "Answer saved." });
});
routes.delete("/autoapply-saved-answers", (c) => {
  const u = requireUser(c); const k = c.req.query("answer_key") ?? "";
  if (!deleteSaved(u.id, k)) throw notFound("Saved answer");
  return c.json({ status: true, message: "Forgotten." });
});

// ---------- Inbox ----------
routes.get("/autoapply-mail", (c) => c.json({ ...inboxState(requireUser(c).id), oauth: oauthAvailable() }));
routes.post("/autoapply-mail/connect", async (c) => {
  const u = requireUser(c);
  const b = await body(c, z.object({ provider: z.enum(["gmail", "outlook", "imap"]), redirect_url: z.string().max(2000).optional(), consented: z.boolean(), address: z.string().email().max(200).optional(), password: z.string().min(4).max(200).optional(), host: z.string().max(200).nullish(), port: z.number().int().min(1).max(65535).nullish() }));
  if (!b.consented) return c.json({ status: false, message: "Tick the box above to continue." });
  if (b.provider === "imap") {
    if (!b.address || !b.password) throw badRequest("Enter your email address and an app password.", "imap_fields");
    return c.json({ status: true, connected: true, ...(await connectImap(u.id, { address: b.address, password: b.password, host: b.host ?? null, port: b.port ?? null })) });
  }
  if (!oauthAvailable()[b.provider]) return c.json({ status: false, message: `${b.provider === "gmail" ? "Gmail" : "Outlook"} sign-in isn't set up on this server yet. Connect with an app password instead.` });
  const back = b.redirect_url && /^(https?:\/\/[^/]+)?\//.test(b.redirect_url) ? b.redirect_url : "/dashboard/jobs?tab=auto-apply&inbox_return=1";
  return c.json({ status: true, url: oauthUrl(u.id, b.provider, back) });
});
routes.get("/autoapply-mail/oauth/:provider/callback", async (c) => {
  const p = c.req.param("provider"); if (p !== "gmail" && p !== "outlook") throw notFound("Provider");
  const code = c.req.query("code"); const state = c.req.query("state");
  if (!code || !state) return c.redirect("/dashboard/jobs?tab=auto-apply&inbox_return=1");
  const to = await oauthCallback(p, code, state).catch(() => "/dashboard/jobs?tab=auto-apply&inbox_return=1");
  return c.redirect(to);
});
routes.post("/autoapply-mail/settle", async (c) => c.json(await settle(requireUser(c).id)));
routes.delete("/autoapply-mail", async (c) => { await disconnect(requireUser(c).id); return c.json({ status: true }); });

// ---------- Board (job-site) password ----------
routes.get("/autoapply-board-password", (c) => c.json({ saved: hasBoardPassword(requireUser(c).id) }));
routes.put("/autoapply-board-password", async (c) => {
  const u = requireUser(c);
  const b = await body(c, z.object({ password: z.string().max(128) }));
  if (b.password.length < 8) throw badRequest("Use at least 8 characters: most job sites refuse shorter passwords.", "password_short");
  setBoardPassword(u.id, b.password);
  return c.json({ status: true, message: "Saved." });
});
routes.post("/autoapply-board-password/reveal", (c) => {
  const u = requireUser(c); const pw = getBoardPassword(u.id);
  if (!pw) return c.json({ status: false, message: "Could not show the password." });
  return c.json({ password: pw });
});
routes.delete("/autoapply-board-password", (c) => { deleteBoardPassword(requireUser(c).id); return c.json({ status: true }); });

export { ENDED_OUTCOMES };
