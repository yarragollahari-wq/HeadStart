/**
 * The server application state machine (spec 02 §4.1) and the quota rule.
 *
 * Quota rule (1,000 auto-applies a month on every account, server/lib/plan.ts):
 *  - Availability is checked when an application is triggered (quota_exhausted refusal).
 *  - One unit is consumed when a run *starts* (queued → planning) unless this application already holds a charge
 *    for the current period (re-runs after answers, approval or a code don't charge again).
 *  - The unit is refunded when the application ends without anything having been sent: failed, blocked, cancelled
 *    or test_completed while the final submit was never pressed. Once submit was pressed (submitted, or
 *    submit_unconfirmed) the unit stays spent. A refunded application that is retried is charged again at its next start.
 */
import { get, json, now, run, update } from "../../lib/db.ts";
import { ApiError } from "../../lib/http.ts";
import { consume, quota, refund } from "../../lib/plan.ts";
import { TERMINAL, failureOf, isRetryable, type Status } from "./catalog.ts";

/** Allowed transitions. Any non-terminal → cancelled is allowed too (the user withdraws). */
export const TRANSITIONS: Record<Status, readonly Status[]> = {
  queued: ["planning", "paused", "blocked", "failed", "cancelled"],
  paused: ["queued", "cancelled"],
  planning: ["running", "needs_input", "waiting_otp", "ready", "test_completed", "queued", "failed", "blocked", "cancelled"],
  running: ["ready", "needs_input", "waiting_otp", "team_applying", "submitted", "test_completed", "failed", "blocked", "queued", "cancelled"],
  needs_input: ["queued", "paused", "cancelled", "failed"],
  waiting_otp: ["running", "submitted", "test_completed", "ready", "failed", "blocked", "cancelled"],
  ready: ["queued", "paused", "cancelled"],
  team_applying: ["submitted", "failed", "blocked", "cancelled"],
  test_completed: ["queued", "paused"],                // "Submit" after a test run re-runs it for real
  failed: ["queued", "paused"],                        // Try again (retryable only)
  submitted: [],
  blocked: [],
  cancelled: [],
};
export const canTransition = (from: string, to: string) => from === to || (TRANSITIONS[from as Status]?.includes(to as Status) ?? false) || (to === "cancelled" && !TERMINAL.includes(from));

export type AppRow = Record<string, any> & { id: string; user_id: string; job_id: string; status: Status };
export const getApp = (id: string) => get<AppRow>("SELECT * FROM apply_applications WHERE id=?", id);
const userOf = (id: string) => get<{ id: string; plan: string }>("SELECT id, plan FROM users WHERE id=?", id);
const period = () => new Date().toISOString().slice(0, 7);

/**
 * Move an application to a new status, enforcing the table above. Patch fields are written in the same statement.
 * Terminal statuses stamp finished_at and settle the quota (refund when nothing was sent).
 */
export function transition(id: string, to: Status, patch: Record<string, unknown> = {}): AppRow {
  const a = getApp(id);
  if (!a) throw new ApiError(404, "Application not found", { code: "not_found" });
  if (!canTransition(a.status, to)) throw new ApiError(409, `This application can't go from ${a.status} to ${to}.`, { code: "invalid_transition" });
  const t = now();
  const p: Record<string, unknown> = { ...patch, status: to, updated_at: t };
  if (TERMINAL.includes(to) && patch.finished_at === undefined) p.finished_at = t;
  if (to === "submitted") p.submitted_at = patch.submitted_at ?? t;
  if (to === "cancelled") p.cancelled_at = t;
  if (to === "queued") { p.finished_at = null; p.worker_id = null; p.lease_at = null; }
  if (TERMINAL.includes(to) || to === "needs_input" || to === "ready" || to === "paused") { p.worker_id = null; p.lease_at = null; }
  if (to === "failed" || to === "blocked") p.retryable = isRetryable(to, (patch.error_code as string) ?? a.error_code) ? 1 : 0;
  update("apply_applications", { id }, p);
  const next = getApp(id)!;
  if (TERMINAL.includes(to)) settleQuota(next);
  return next;
}

/** Charge one unit when a run starts. Throws quota_exhausted (402) when nothing is left. */
export function chargeOnStart(a: AppRow): void {
  if (a.charged_period === period()) return;
  const u = userOf(a.user_id); if (!u) return;
  try { consume(u, "auto_apply"); }
  catch { throw new ApiError(402, failureOf("quota_exhausted").detail, { code: "quota_exhausted" }); }
  run("UPDATE apply_applications SET charged_period=? WHERE id=?", period(), a.id);
}
/** Refund when the application ended without the final submit having been pressed. */
export function settleQuota(a: AppRow): void {
  if (!a.charged_period || a.submit_pressed_at) return;
  if (a.status === "submitted") return;
  const u = userOf(a.user_id); if (!u) return;
  if (a.charged_period === period()) refund(u, "auto_apply");
  run("UPDATE apply_applications SET charged_period=NULL WHERE id=?", a.id);
}
export function quotaFor(userId: string) {
  const u = userOf(userId)!;
  const q = quota(u);
  return { remaining: q.autoApplies.remaining, limit: q.autoApplies.limit, used: q.autoApplies.used, purchased_remaining: 0, free: false, plan_name: q.label };
}
export const hasQuota = (userId: string) => quotaFor(userId).remaining > 0;

/** Runs started today (UTC) — the shared daily budget. */
export function startedToday(userId: string): number {
  const day = new Date().toISOString().slice(0, 10);
  return get<{ n: number }>("SELECT COUNT(*) n FROM apply_applications WHERE user_id=? AND started_at>=?", userId, `${day}T00:00:00.000Z`)!.n;
}
export const tomorrow = () => { const d = new Date(); d.setUTCHours(24, 0, 30, 0); return d.toISOString(); };

export const parseApp = (a: AppRow): Record<string, any> => ({ ...a, display: json(a.display, null), outcome: json(a.outcome, null), failed_step: json(a.failed_step, null), plan_summary: json(a.plan_summary, null) });
