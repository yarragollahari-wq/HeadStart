/**
 * The Auto-Apply pipeline: trigger → tailoring task → browser run (queue with a concurrency limit and priority) →
 * needs_input / waiting_otp / ready / submitted / test_completed / failed / blocked, plus the user actions that move
 * an application along (answers, codes, approve, retry, cancel, skip tailoring).
 *
 * Safety: the final submit is pressed only when the user approved (each, or in advance by lane rules) AND the
 * server runs with APPLY_LIVE=1 AND the user's test mode is off. Otherwise the worker stops before the final submit
 * and the application records test_completed (approved) or ready (waiting for approval). In tests a live submit is
 * additionally limited to localhost fixtures.
 */
import { get, all, insert, json, now, run, update } from "../../lib/db.ts";
import { ApiError, badRequest, notFound } from "../../lib/http.ts";
import { enqueue, registerJob, getJob as getTask } from "../../lib/jobs.ts";
import { getFile, readFileBytes, saveFile } from "../../lib/files.ts";
import { getProfile, pf } from "../../lib/profile.ts";
import { newId } from "../../lib/util.ts";
import * as jobsApi from "../jobs/public.ts";
import { postingListed } from "../jobs/vendors.ts";
import * as docs from "../documents/public.ts";
import * as tracker from "../tracker/public.ts";
import { notify } from "../profile/public.ts";
import { FAILURES, TERMINAL, failureOf, isRetryable, type Status } from "./catalog.ts";
import { chargeOnStart, getApp, hasQuota, startedToday, tomorrow, transition, type AppRow } from "./machine.ts";
import { answerField, answerKey, findSaved, getBoardPassword, getSettings, listFields, logEvent, replaceFields, saveFormMap, setBoardPassword, upsertSaved } from "./store.ts";
import { resolveAnswers, summaryOf, type FormField, type Resolved } from "./answers.ts";
import { AI_QUESTION_RE } from "./catalog.ts";
import { chromeAvailable, openAgentSession, openSession, sweepSessions } from "./browser/session.ts";
import { agentUnavailable, engine, runAgent } from "./browser/agent.ts";
import { guardScript } from "./browser/guard.ts";
import { accepts, isLocalUrl, runForm, type FilePayload, type RunInput, type RunMode } from "./browser/worker.ts";
import type { ScannedField } from "./browser/dom.ts";
import { waitForInboxCode } from "./inbox.ts";

const CONCURRENCY = () => Number(process.env.APPLY_CONCURRENCY ?? 2);
const OTP_TIMEOUT = () => Number(process.env.APPLY_OTP_TIMEOUT_MS ?? 15 * 60_000);
const INBOX_TIMEOUT = () => Number(process.env.APPLY_INBOX_TIMEOUT_MS ?? 120_000);
export const liveEnabled = () => process.env.APPLY_LIVE === "1";

const touch = (id: string, patch: Record<string, unknown>) => update("apply_applications", { id }, { ...patch, updated_at: now() });
const link = (id: string) => `/dashboard/auto-apply/${id}`;
const safe = async <T>(fn: () => Promise<T> | T, label: string): Promise<T | null> => { try { return await fn(); } catch (e) { if (process.env.NODE_ENV !== "test") console.error(`[apply ${label}]`, (e as Error).message); return null; } };

// ---------- Trigger ----------
export type TriggerResult =
  | { application_id: string; application_status: Status; tailor_task_id: string | null; tailoring: boolean }
  | { status: false; error_code: string; message: string; application_id?: string };
export type TriggerOpts = { source?: "manual" | "autopilot"; laneId?: string | null; priority?: number; approved?: boolean; matchId?: string | null };

export async function trigger(userId: string, jobId: string, o: TriggerOpts = {}): Promise<TriggerResult> {
  const job = jobsApi.getUserJob(userId, jobId) ?? jobsApi.getJob(jobId);
  if (!job) throw notFound("Job");
  const existing = get<AppRow>("SELECT * FROM apply_applications WHERE user_id=? AND job_id=? AND status!='cancelled' ORDER BY created_at DESC LIMIT 1", userId, jobId);
  if (existing) return { status: false, error_code: "already_applied", message: "You've already applied to this job", application_id: existing.id };
  if (!hasQuota(userId)) return { status: false, error_code: "quota_exhausted", message: failureOf("quota_exhausted").detail };
  const s = getSettings(userId);
  const source = o.source ?? "manual";
  const approved = source === "autopilot" ? !!o.approved : !s.review_before_submit;
  const tailoring = s.tailor;
  const id = newId("app"); const t = now();
  insert("apply_applications", {
    id, user_id: userId, job_id: jobId, match_id: o.matchId ?? (job as any).match_id ?? null, source, lane_id: o.laneId ?? null, priority: o.priority ?? (source === "manual" ? 1000 : 50),
    status: s.enabled ? "queued" : "paused", stage: "apply_clicked", job_title: job.title, company_name: job.company_name, company_domain: job.company_domain ?? null,
    apply_url: job.apply_url || job.canonical_url || null, ats_vendor: job.ats_vendor ?? null, posted_at: job.posted_at ?? null, first_seen_at: job.first_seen_at ?? null,
    approval: approved ? "advance" : "each", approved_at: approved ? t : null, tailoring: tailoring ? 1 : 0, resume_source: null,
    start_requested: tailoring ? 0 : 1, queued_at: t, created_at: t, updated_at: t,
  });
  logEvent(id, userId, "stage", "Application started", { stage: "apply_clicked", source });
  const tr = await safe(() => tracker.addToTracker(userId, { title: job.title, company: job.company_name, url: job.canonical_url ?? job.apply_url, status: "saved", jobId, description: job.jd_text ?? "", location: job.locations?.[0]?.raw ?? "" }), "tracker");
  if (tr?.trackerJobId) touch(id, { tracker_job_id: tr.trackerJobId });
  let taskId: string | null = null;
  if (tailoring) taskId = startTailoring(id);
  else { touch(id, { stage: "tailoring_skipped", resume_source: "original" }); kick(); }
  return { application_id: id, application_status: getApp(id)!.status, tailor_task_id: taskId, tailoring };
}

// ---------- Tailoring task ----------
export function startTailoring(appId: string): string {
  const a = getApp(appId)!;
  if (a.tailor_task_id) { const t = getTask(a.tailor_task_id); if (t && t.status !== "failed") return a.tailor_task_id; }
  const taskId = enqueue("apply:tailor", { appId }, { userId: a.user_id });
  touch(appId, { tailor_task_id: taskId, stage: "tailoring_started" });
  return taskId;
}
const baseResumeId = (userId: string): string | null => jobsApi.getAutopilotPrefs(userId).base_resume_id;
const SECTION_RE = /description|bullet|highlight/i;
registerJob("apply:tailor", async ({ appId }: { appId: string }) => {
  const a = getApp(appId); if (!a || TERMINAL.includes(a.status)) return { skipped: true };
  const step = (label: string, kind: string, state: "running" | "completed") => logEvent(appId, a.user_id, "tailor_step", label, { label, kind, state });
  const job = jobsApi.getJob(a.job_id);
  step(`Analyzing the role at ${a.company_name ?? "this company"}`, "status", "running");
  try {
    if (getApp(appId)!.tailoring === 0) throw new Error("skipped");
    const r = await docs.tailorResumeToJob(a.user_id, { baseResumeId: baseResumeId(a.user_id), job: { title: a.job_title ?? job?.title ?? "", company: a.company_name ?? job?.company_name ?? "", description: job?.jd_text ?? "", url: job?.canonical_url ?? a.apply_url } });
    step("Read the job posting", "status", "completed");
    const sections = [...new Set(r.changes.map((c) => c.section).filter(Boolean))];
    for (const sec of sections) step(`Tailored ${sec}`, "section", "completed");
    const bullets = r.changes.filter((c) => SECTION_RE.test(c.key)).length;
    if (bullets) step(`Strengthened ${bullets} bullet${bullets === 1 ? "" : "s"}`, "refine", "completed");
    if (!r.changes.length) step("Your resume already fits this role — nothing needed rewording", "refine", "completed");
    if (getApp(appId)!.tailoring === 0) throw new Error("skipped");
    const file = await docs.renderResumePdf(a.user_id, r.resumeId);
    step("Saved the tailored resume as a PDF", "check", "completed");
    logEvent(appId, a.user_id, "tailored_resume", "Resume Tailored successfully", { resume_id: r.resumeId, file_id: file.id });
    touch(appId, { resume_source: "tailored", resume_id: r.resumeId, resume_file_id: file.id, stage: "tailoring_done" });
    await safe(() => jobsApi.markTailored(a.user_id, a.job_id, { resumeId: r.resumeId, trackerJobId: a.tracker_job_id }), "match status");
    if (a.tracker_job_id) await safe(() => tracker.linkDocument(a.user_id, a.tracker_job_id, { kind: "resume", id: r.resumeId }), "tracker link");
  } catch (e) {
    const msg = (e as Error).message === "skipped" ? "Tailoring was skipped" : (e as Error).message || "We could not tailor your resume for this job.";
    if (msg !== "Tailoring was skipped") logEvent(appId, a.user_id, "error", msg, {});
    touch(appId, { stage: "tailoring_skipped", resume_source: "original" });
  }
  const cur = getApp(appId)!;
  if (!TERMINAL.includes(cur.status)) { touch(appId, { start_requested: 1 }); kick(); }
  return { ok: true };
});

// ---------- Resume and cover letter files ----------
async function ensureResume(a: AppRow): Promise<AppRow> {
  if (a.resume_file_id && getFile(a.resume_file_id)) return a;
  const uid = a.user_id;
  let resumeId: string | null = a.resume_source === "tailored" ? a.resume_id : null;
  if (!resumeId) resumeId = (await safe(() => docs.listResumes(uid)[0]?.id ?? null, "resumes")) ?? null;
  if (!resumeId && Object.keys(getProfile(uid).data).length) resumeId = (await safe(() => docs.createResumeFromProfile(uid, { force: true, name: "Resume" }).resumeId, "resume from profile")) ?? null;
  if (!resumeId) { touch(a.id, { resume_source: "none" }); return getApp(a.id)!; }
  // The file is read back the way an employer's system reads it before it is allowed onto a form.
  const made = await safe(() => docs.renderResumeForUpload(uid, resumeId!), "resume pdf");
  const f = made?.file ?? null;
  if (made?.fallback) logEvent(a.id, uid, "note", "Your resume's design did not read back cleanly as text, so this application uses the plain layout of the same resume.");
  if (made && !made.check.ok) logEvent(a.id, uid, "note", `Resume file check: ${made.check.problems.slice(0, 3).join(" ")}`);
  touch(a.id, { resume_id: resumeId, resume_file_id: f?.id ?? null, resume_source: f ? (a.resume_source === "tailored" ? "tailored" : "original") : "none" });
  return getApp(a.id)!;
}
function payload(fileId: string, niceName?: string): FilePayload | null {
  const f = getFile(fileId); if (!f) return null;
  const ext = f.filename.match(/\.[a-z0-9]+$/i)?.[0] ?? ".pdf";
  return { name: niceName ? `${niceName}${ext}` : f.filename, mimeType: f.mime, buffer: readFileBytes(f) };
}
const personName = (userId: string) => { const d = getProfile(userId); return [pf(d, "personal-information", "first-name"), pf(d, "personal-information", "last-name")].filter(Boolean).join(" ").trim(); };

// ---------- Verification codes ----------
const codeWaiters = new Map<string, (code: string) => void>();
export const isWaitingForCode = (appId: string) => codeWaiters.has(appId);

async function getCode(a: AppRow, where: "pre" | "post", signal: AbortSignal): Promise<string | null> {
  const since = new Date(a.started_at ?? a.created_at);
  transition(a.id, "waiting_otp", { otp_requested_at: now(), stage: "navigating" });
  logEvent(a.id, a.user_id, "stage", "Waiting for a verification code", { where });
  const host = (() => { try { return new URL(a.apply_url ?? "").hostname.replace(/^www\./, ""); } catch { return ""; } })();
  const hints = [a.company_name ?? "", host, a.company_domain ?? ""].filter(Boolean);
  const user = new Promise<string | null>((resolve) => {
    const timer = setTimeout(() => { codeWaiters.delete(a.id); resolve(null); }, OTP_TIMEOUT());
    timer.unref?.();
    codeWaiters.set(a.id, (c) => { clearTimeout(timer); codeWaiters.delete(a.id); resolve(c); });
    signal.addEventListener("abort", () => { clearTimeout(timer); codeWaiters.delete(a.id); resolve(null); });
  });
  const inbox = waitForInboxCode(a.user_id, { since, hints, timeoutMs: INBOX_TIMEOUT(), signal }).then((r) => {
    if (r?.code) { logEvent(a.id, a.user_id, "note", "Read the verification code from your inbox", {}); return r.code; }
    notify(a.user_id, { kind: "apply_code", title: `Enter the code ${a.company_name ?? "this employer"} emailed you`, body: "They sent a verification code to finish this application. Paste it here and we will carry on.", link: link(a.id) });
    return new Promise<string | null>(() => {}); // never settles: the user's code (or the timeout) decides
  });
  const code = await Promise.race([user, inbox]);
  codeWaiters.get(a.id)?.("");
  codeWaiters.delete(a.id);
  if (code) transition(a.id, "running", { stage: "submitting" });
  return code || null;
}
export function submitCode(userId: string, appId: string, code: string): { message: string } {
  const a = getApp(appId); if (!a || a.user_id !== userId) throw notFound("Application");
  if (a.status !== "waiting_otp") throw badRequest("This application isn't waiting for a code.", "not_waiting");
  const w = codeWaiters.get(appId);
  if (!w) { transition(appId, "failed", { error_code: "verify_timeout", error_message: "The verification session expired before the code arrived." }); throw new ApiError(409, "We couldn't send that code.", { code: "verify_timeout" }); }
  w(code.trim());
  return { message: "Thanks — carrying on with your application." };
}

// ---------- The queue ----------
const runningNow = new Map<string, AbortController>();
let scheduled = false;
export function kick() { if (scheduled) return; scheduled = true; setImmediate(() => { scheduled = false; void dispatch(); }); }
export async function dispatch(): Promise<void> {
  while (runningNow.size < CONCURRENCY()) {
    const a = get<AppRow>(`SELECT a.* FROM apply_applications a LEFT JOIN apply_settings s ON s.user_id=a.user_id
      WHERE a.status='queued' AND a.start_requested=1 AND (a.run_after IS NULL OR a.run_after<=?) AND COALESCE(s.enabled,1)=1
      ORDER BY a.priority DESC, a.queued_at LIMIT 1`, now());
    if (!a) return;
    // Shared daily budget: autopilot runs wait for tomorrow once today's budget is spent.
    const s = getSettings(a.user_id);
    if (a.source === "autopilot" && startedToday(a.user_id) >= s.daily_cap) {
      touch(a.id, { run_after: tomorrow(), error_code: "daily_cap", display: { label: FAILURES.daily_cap!.title, tone: "pause", message: FAILURES.daily_cap!.detail } });
      continue;
    }
    const worker = newId("wrk");
    const claimed = run("UPDATE apply_applications SET status='planning', worker_id=?, lease_at=?, updated_at=? WHERE id=? AND status='queued'", worker, now(), now(), a.id);
    if (!claimed) continue;
    const ctl = new AbortController();
    runningNow.set(a.id, ctl);
    void runApp(a.id, ctl.signal).catch((e) => {
      console.error("[apply run]", e);
      const cur = getApp(a.id);
      if (cur && !TERMINAL.includes(cur.status)) safeTransition(a.id, "failed", { error_code: "internal", error_message: String((e as Error)?.message ?? e).slice(0, 300) });
    }).finally(() => { runningNow.delete(a.id); kick(); });
  }
}
function safeTransition(id: string, to: Status, patch: Record<string, unknown>) { try { return transition(id, to, patch); } catch { return null; } }
export const runningCount = () => runningNow.size;
/** Wait until no run is in flight (tests). */
export async function idle(timeoutMs = 60_000) { const end = Date.now() + timeoutMs; while ((runningNow.size || scheduled) && Date.now() < end) await new Promise((r) => setTimeout(r, 50)); }

function stopWith(a: AppRow, code: string, message: string, phase: string, extra: Record<string, unknown> = {}) {
  const f = failureOf(code);
  const to: Status = f.status === "queued" ? "failed" : f.status;
  const outcome = code === "job_gone" ? { code: "job_expired", failure_phase: phase } : code === "already_applied" ? { code: "already_applied", failure_phase: phase } : { failure_phase: phase };
  const cur = getApp(a.id)!;
  const r = safeTransition(a.id, to, { error_code: code, error_message: message || null, failed_step: { code: cur.stage ?? "browser_started" }, outcome, stage: "failed", ...extra });
  logEvent(a.id, a.user_id, "error", message || f.title, { code, phase });
  if (!["job_gone", "already_applied", "daily_cap"].includes(code)) notify(a.user_id, { kind: "apply_failed", title: `${a.company_name ?? "Application"}: ${f.title}`, body: f.detail, link: link(a.id) });
  return r;
}

async function runApp(id: string, signal: AbortSignal) {
  let a = getApp(id)!;
  try { chargeOnStart(a); }
  catch { stopWith(a, "quota_exhausted", "", "setup"); return; }
  touch(id, { started_at: a.started_at ?? now(), attempts: a.attempts + 1, stage: "browser_started", error_code: null, error_message: null, display: null, run_after: null });
  a = getApp(id)!;
  const job = jobsApi.getJob(a.job_id);
  if (!job || job.status === "closed") { stopWith(a, "job_gone", "", "open_posting"); return; }
  const url = a.apply_url || job.apply_url || job.canonical_url;
  if (!url) { stopWith(a, "no_apply_url", "", "open_posting"); return; }
  // The index can be hours behind: ask the employer's system itself before spending a tailored resume and a browser run.
  if (process.env.APPLY_RECHECK !== "0" && (process.env.NODE_ENV !== "test" || process.env.APPLY_RECHECK === "1")) {
    const listed = await postingListed(job.canonical_url || url).catch(() => null);
    if (listed === false) { jobsApi.markClosed?.(a.job_id); stopWith(a, "job_gone", "", "open_posting"); return; }
  }
  const profile = getProfile(a.user_id);
  const email = String(pf(profile, "personal-information", "email") ?? "").trim() || null;
  if (!pf(profile, "personal-information", "first-name") || !email) { stopWith(a, "profile_incomplete", "", "setup"); return; }
  a = await ensureResume(a);
  if (!chromeAvailable()) { stopWith(a, "worker_lost", "No browser is installed on this server (set CHROME_PATH).", "setup"); return; }
  const useAgent = engine() === "browser_use";
  const missing = useAgent ? agentUnavailable() : null;
  if (missing) { stopWith(a, "worker_lost", missing, "setup"); return; }
  const settings = getSettings(a.user_id);
  const mode: RunMode = !a.approved_at ? "review" : liveEnabled() && !settings.test_mode && (process.env.NODE_ENV !== "test" || isLocalUrl(url)) ? "submit" : "dry_run";
  touch(id, { live_url: `/api/autopilot-apply/applications/${id}/live`, live_submit: mode === "submit" ? 1 : 0 });

  // Answers the user already gave on this application.
  const human = new Map<string, { value: unknown; document_id: string | null }>();
  for (const f of listFields(id)) if (f.provenance === "human") human.set(f.field_id, { value: f.value, document_id: f.document_id });
  let cover: { text: string; fileId: string | null } | null | undefined;
  const coverLetter = async () => {
    if (cover !== undefined) return cover;
    const cur = getApp(id)!;
    if (cur.cover_letter_id) { const l = docs.listCoverLetters(a.user_id).find((x) => x.id === cur.cover_letter_id); if (l) return (cover = { text: l.text, fileId: cur.cover_file_id }); }
    const r = await safe(() => docs.generateCoverLetter(a.user_id, { resumeId: cur.resume_id, job: { title: a.job_title ?? "", company: a.company_name ?? "", description: job.jd_text ?? "", url } }), "cover letter");
    if (!r) return (cover = null);
    const f = await safe(() => docs.renderCoverLetterPdf(a.user_id, r.coverLetterId), "cover pdf");
    touch(id, { cover_letter_id: r.coverLetterId, cover_file_id: f?.id ?? null });
    if (a.tracker_job_id) await safe(() => tracker.linkDocument(a.user_id, a.tracker_job_id, { kind: "cover_letter", id: r.coverLetterId }), "tracker link");
    return (cover = { text: r.text, fileId: f?.id ?? null });
  };
  const name = personName(a.user_id);
  const country = (job.locations ?? []).map((l: any) => l?.country).find(Boolean) ?? null;
  const resolve = async (fields: ScannedField[], pageNo: number): Promise<Resolved[]> => {
    const cur = getApp(id)!;
    const form: FormField[] = fields.map((f) => ({ ...f, page: pageNo }));
    saveFormMap(url, cur.ats_vendor ?? "generic", form.map(({ field_id, label, type, required, options }) => ({ field_id, label, type, required, options })));
    return resolveAnswers(form, {
      profile, userId: a.user_id, job: { title: a.job_title ?? "", company: a.company_name ?? "", country: country ? String(country).toUpperCase() : null },
      saved: (q) => findSaved(a.user_id, q, a.job_id), human, resume: { fileId: cur.resume_file_id, source: cur.resume_source }, coverLetter,
      documentName: (fid) => { const f = getFile(fid); if (!f) return null; const ext = f.filename.match(/\.[a-z0-9]+$/i)?.[0] ?? ".pdf"; return name && fid === cur.resume_file_id ? `${name} - Resume${ext}` : name && fid === cur.cover_file_id ? `${name} - Cover Letter${ext}` : f.filename; },
    });
  };
  let word: { id: string } | null | undefined;
  let session;
  try { session = useAgent ? await openAgentSession(id, { initScript: guardScript }) : await openSession(id); }
  catch (e) { stopWith(a, "worker_lost", (e as Error).message.split("\n")[0]!, "setup"); return; }
  let result;
  try {
    const runInput: RunInput = {
      url, vendor: a.ats_vendor, email, boardPassword: getBoardPassword(a.user_id), mode, resolve, signal,
      file: async (ref, want) => {
        const cur = getApp(id)!;
        if (ref === "resume") {
          if (!cur.resume_file_id) return null;
          // A field that takes Word files only, or a site that just refused the PDF, gets the Word version of the same resume.
          if (cur.resume_id && (want?.format === "docx" || (want?.format !== "pdf" && !accepts(want?.accept, "pdf") && accepts(want?.accept, "docx")))) {
            word ??= await safe(() => docs.renderResumeDocx(a.user_id, cur.resume_id), "resume docx");
            if (word) return payload(word.id, name ? `${name} - Resume` : undefined);
          }
          return payload(cur.resume_file_id, name ? `${name} - Resume` : undefined);
        }
        if (ref === "cover_letter") return cur.cover_file_id ? payload(cur.cover_file_id, name ? `${name} - Cover Letter` : undefined) : null;
        return payload(ref);
      },
      stage: (stage, status) => { const cur = getApp(id)!; if (cur.status === "cancelled" || signal.aborted) throw new Error("cancelled"); if (status === "running" && cur.status === "planning") transition(id, "running", { stage }); else touch(id, { stage }); },
      otp: (where) => getCode(getApp(id)!, where, signal),
      onSubmitPressed: (pressed) => touch(id, { submit_pressed_at: pressed ? now() : null }),
      note: (m) => logEvent(id, a.user_id, "note", m),
    };
    result = useAgent ? await runAgent(session, { ...runInput, job: { title: a.job_title ?? job.title ?? "", company: a.company_name ?? job.company_name ?? "" }, userId: a.user_id, ref: id }) : await runForm(session, runInput);
  } finally { await session.close(); }
  a = getApp(id)!;
  if (a.status === "cancelled") return;
  const shot = "screenshot" in result && result.screenshot ? saveFile(a.user_id, "apply_screenshot", `${(a.company_name ?? "application").replace(/[^\w -]+/g, "")} - final.jpg`, "image/jpeg", result.screenshot) : null;
  if (shot) touch(id, { final_screenshot_id: shot.id });
  const rows = result.rows;
  const appliedUsing = (rows.find((r) => (r.type === "email" || /email/i.test(`${r.field_id} ${r.label}`)) && String(r.value ?? "").includes("@"))?.value as string | undefined) ?? null;
  const store = (extra: Resolved[] = []) => { const all = [...rows, ...extra]; replaceFields(id, all.map(({ key: _k, fill: _f, ...r }) => r)); return summaryOf(all); };
  switch (result.kind) {
    case "gaps": {
      const sum = store();
      transition(id, "needs_input", { stage: "needs_user", plan_summary: { fields: sum.fields, answered: sum.answered }, applied_using: appliedUsing });
      const n = sum.gaps;
      notify(a.user_id, { kind: "apply_needs_input", title: `${a.company_name ?? "An application"} needs ${n === 1 ? "1 answer" : `${n} answers`} from you`, body: "Only you can answer these — nothing we hold covers them. Answer them and this application carries on by itself.", link: link(id) });
      return;
    }
    case "ready": {
      const sum = store();
      transition(id, "ready", { stage: "submitting", plan_summary: { fields: sum.fields, answered: sum.answered }, applied_using: appliedUsing });
      notify(a.user_id, { kind: "apply_ready", title: `Ready to send: ${a.job_title ?? "application"} at ${a.company_name ?? "this company"}`, body: "Everything is answered. Review it and send when you are ready.", link: link(id) });
      return;
    }
    case "test_completed": {
      const sum = store();
      transition(id, "test_completed", { stage: "submitting", plan_summary: { fields: sum.fields, answered: sum.answered }, applied_using: appliedUsing });
      logEvent(id, a.user_id, "stage", "Filled end to end in test mode — the final submit was withheld", {});
      return;
    }
    case "submitted": {
      const sum = store();
      transition(id, "submitted", { stage: "submitted", board_message: result.boardMessage.slice(0, 1000), confirmation_url: result.confirmationUrl, plan_summary: { fields: sum.fields, answered: sum.answered }, applied_using: appliedUsing });
      logEvent(id, a.user_id, "stage", "Submitted — the job site confirmed it", { board_message: result.boardMessage });
      await safe(() => jobsApi.setMatchStatus(a.user_id, a.job_id, "applied"), "match status");
      if (a.tracker_job_id) await safe(() => tracker.updateTrackerStatus(a.user_id, a.tracker_job_id, "applied"), "tracker status");
      notify(a.user_id, { kind: "apply_submitted", title: `Applied: ${a.job_title ?? "application"} at ${a.company_name ?? "this company"}`, body: "The job site confirmed it.", link: link(id) });
      return;
    }
    case "error": {
      if (result.code === "needs_password") {
        const sum = store([{ field_id: "__board_password", label: "Job-site password", display_label: "Job-site password", type: "password", required: true, options: [], value: null, provenance: "refuse", needs_human: true, unconfirmed: false, why: "This job site asks you to sign in before you can apply. We sign in with your email and this password, and create an account with it where you don't have one yet.", document_id: null, page: 0, key: "password" }]);
        transition(id, "needs_input", { stage: "needs_user", plan_summary: { fields: sum.fields, answered: sum.answered } });
        return;
      }
      if (rows.length) store();
      stopWith(a, result.code in FAILURES ? result.code : "internal", result.message, result.phase, { applied_using: appliedUsing });
      return;
    }
  }
}

// ---------- User actions ----------
const own = (userId: string, id: string) => { const a = getApp(id); if (!a || a.user_id !== userId) throw notFound("Application"); return a; };
function requeue(a: AppRow, patch: Record<string, unknown> = {}) {
  const s = getSettings(a.user_id);
  transition(a.id, s.enabled ? "queued" : "paused", { start_requested: 1, stage: "queued", queued_at: now(), error_code: null, error_message: null, display: null, failed_step: null, outcome: null, ...patch });
  kick();
}
export type AnswerIn = { field_id: string; value?: string; document_id?: string };
export function submitAnswers(userId: string, id: string, answers: AnswerIn[]): { message: string } {
  const a = own(userId, id);
  if (a.status !== "needs_input") throw badRequest("We couldn't save those answers.", "not_waiting");
  const fields = new Map(listFields(id).map((f) => [f.field_id, f]));
  let n = 0;
  for (const x of answers) {
    const f = fields.get(x.field_id); if (!f) continue;
    if (x.field_id === "__board_password") {
      const pw = String(x.value ?? ""); if (pw.length < 8 || pw.length > 128) throw badRequest("Use at least 8 characters: most job sites refuse shorter passwords.", "password_short");
      setBoardPassword(userId, pw); answerField(id, x.field_id, "••••••••"); n++; continue;
    }
    if (x.document_id) {
      const file = getFile(x.document_id); if (!file || file.user_id !== userId) throw badRequest("We could not save that document.", "bad_document");
      answerField(id, x.field_id, file.filename, file.id);
      if (f.label) upsertSaved(userId, { question: f.label, value: file.id, topic: "Document" });
      n++; continue;
    }
    const v = String(x.value ?? "").trim(); if (!v) continue;
    answerField(id, x.field_id, v);
    // Remember it for the next form asking the same thing (AI-use answers stay with this job only).
    if (f.label && f.type !== "password") upsertSaved(userId, { question: f.label, value: v, topic: topicOf(f.label), onlyForJobId: AI_QUESTION_RE.test(f.label) ? a.job_id : null });
    n++;
  }
  if (!n) throw badRequest("We couldn't save those answers.", "no_answers");
  const open = listFields(id).filter((f) => f.needs_human && f.required && f.value == null);
  if (!open.length) { requeue(getApp(id)!); return { message: "Thanks — your application is carrying on." }; }
  return { message: `Saved. ${open.length === 1 ? "1 required question left." : `${open.length} required questions left.`}` };
}
const topicOf = (q: string) => /salary|compensation|pay|ctc/i.test(q) ? "Pay" : /visa|sponsor|authori[sz]|citizen|right to work/i.test(q) ? "Work authorization" : /relocat|location|onsite|remote|hybrid|office/i.test(q) ? "Location" : /notice|start/i.test(q) ? "Availability" : /gender|race|ethnic|veteran|disab|lgbt/i.test(q) ? "Self-identification" : /hear about|referr|source/i.test(q) ? "Referral" : null;

export function approve(userId: string, id: string): { message: string } {
  const a = own(userId, id);
  if (a.status !== "ready" && a.status !== "test_completed") throw badRequest("This application isn't waiting for your approval.", "not_ready");
  if (a.status === "test_completed" && !liveEnabled()) throw new ApiError(409, "Real submissions are switched off on this server, so this can only run in test mode.", { code: "live_disabled" });
  if (!hasQuota(userId) && !a.charged_period) throw new ApiError(402, failureOf("quota_exhausted").detail, { code: "quota_exhausted" });
  requeue(a, { approved_at: now(), approval: "each" });
  return { message: "Sending your application." };
}
export function retry(userId: string, id: string): { status?: false; message: string; error_code?: string } {
  const a = own(userId, id);
  if (!isRetryable(a.status, a.error_code) || a.retryable === 0) return { status: false, message: "We could not retry this application." };
  if (!hasQuota(userId)) return { status: false, message: failureOf("quota_exhausted").detail, error_code: "quota_exhausted" };
  if (a.resume_source !== "tailored" && a.tailoring && !a.resume_file_id) { requeue(a, { start_requested: 0 }); startTailoring(id); }
  else requeue(a);
  return { message: "Starting again." };
}
export function cancel(userId: string, id: string): { message: string } {
  const a = own(userId, id);
  if (TERMINAL.includes(a.status)) throw badRequest("This application has already finished.", "finished");
  runningNow.get(id)?.abort();
  codeWaiters.get(id)?.("");
  transition(id, "cancelled", { stage: null });
  return { message: "You withdrew this application." };
}
export function skipTailoring(userId: string, id: string): { message: string } {
  const a = own(userId, id);
  if (a.resume_source === "tailored") throw badRequest("Your resume was already tailored for this role.", "already_tailored");
  touch(id, { tailoring: 0, stage: "tailoring_skipped", resume_source: "original" });
  if (!TERMINAL.includes(a.status)) { touch(id, { start_requested: 1 }); kick(); }
  return { message: "Tailoring was skipped. This application will go out with the resume already on your profile." };
}
/** Global pause: queued runs park as `paused`; resuming puts them back in the queue. */
export function applyPause(userId: string, enabled: boolean) {
  if (!enabled) run("UPDATE apply_applications SET status='paused', updated_at=? WHERE user_id=? AND status='queued'", now(), userId);
  else { run("UPDATE apply_applications SET status='queued', updated_at=? WHERE user_id=? AND status='paused'", now(), userId); kick(); }
}

/** After a restart: runs that were in a browser can't be resumed mid-form. */
export function recover() {
  sweepSessions();
  for (const a of all<AppRow>("SELECT * FROM apply_applications WHERE status IN ('planning','running','waiting_otp')")) {
    if (runningNow.has(a.id)) continue;
    if (a.status === "waiting_otp") { safeTransition(a.id, "failed", { error_code: "verify_timeout", error_message: "The server restarted while waiting for the code." }); continue; }
    if (a.submit_pressed_at) { safeTransition(a.id, "failed", { error_code: "submit_unconfirmed" }); continue; }
    if (a.attempts >= 3) { safeTransition(a.id, "failed", { error_code: "worker_lost" }); continue; }
    run("UPDATE apply_applications SET status='queued', worker_id=NULL, lease_at=NULL, start_requested=1 WHERE id=?", a.id);
  }
  kick();
}
export { answerKey };
