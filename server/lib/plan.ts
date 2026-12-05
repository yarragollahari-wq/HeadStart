import { get, run } from "./db.ts";
import { ApiError } from "./http.ts";

/**
 * Plans as published on the original pricing page. The rebuild charges nothing:
 * every account is on autopilot_max, but counters are kept so the UI can show usage.
 */
export const PLANS = {
  free: { label: "Free", autoApplies: 10, autoAppliesPeriod: "lifetime", searchProfiles: 1, resumes: 1, coverLetters: 1, premiumTemplates: false, approveInAdvance: false, queuePriority: 0 },
  pro: { label: "Pro", autoApplies: 100, autoAppliesPeriod: "month", searchProfiles: 1, resumes: Infinity, coverLetters: Infinity, premiumTemplates: true, approveInAdvance: false, queuePriority: 1 },
  autopilot: { label: "Autopilot", autoApplies: 300, autoAppliesPeriod: "month", searchProfiles: 3, resumes: Infinity, coverLetters: Infinity, premiumTemplates: true, approveInAdvance: true, queuePriority: 2 },
  autopilot_max: { label: "Autopilot Max", autoApplies: 1000, autoAppliesPeriod: "month", searchProfiles: 10, resumes: Infinity, coverLetters: Infinity, premiumTemplates: true, approveInAdvance: true, queuePriority: 3 },
} as const;
export type PlanId = keyof typeof PLANS;
export const planOf = (u: { plan: string }) => PLANS[(u.plan in PLANS ? u.plan : "autopilot_max") as PlanId];

const period = (kind: string) => (kind === "lifetime" ? "lifetime" : new Date().toISOString().slice(0, 7));

export function usage(userId: string, metric: string, kind = "month"): number {
  return get<{ used: number }>("SELECT used FROM quota_usage WHERE user_id=? AND metric=? AND period=?", userId, metric, period(kind))?.used ?? 0;
}
export function quota(u: { id: string; plan: string }) {
  const p = planOf(u);
  const used = usage(u.id, "auto_apply", p.autoAppliesPeriod);
  return { plan: u.plan, label: p.label, autoApplies: { limit: p.autoApplies, used, remaining: Math.max(0, p.autoApplies - used), period: p.autoAppliesPeriod }, searchProfiles: p.searchProfiles };
}
/** Charge one unit; throws 402 quota_exceeded when the plan limit is reached. */
export function consume(u: { id: string; plan: string }, metric: "auto_apply", n = 1): void {
  const q = quota(u);
  if (q.autoApplies.remaining < n) throw new ApiError(402, `You've used all ${q.autoApplies.limit} auto-applies for this ${q.autoApplies.period === "month" ? "month" : "plan"}.`, { code: "quota_exceeded" });
  run("INSERT INTO quota_usage (user_id, metric, period, used) VALUES (?,?,?,?) ON CONFLICT(user_id, metric, period) DO UPDATE SET used=used+excluded.used", u.id, metric, period(q.autoApplies.period), n);
}
/** Give back a unit (e.g. an application that failed before anything was sent). */
export function refund(u: { id: string; plan: string }, metric: "auto_apply", n = 1): void {
  run("UPDATE quota_usage SET used=MAX(0, used-?) WHERE user_id=? AND metric=? AND period=?", n, u.id, metric, period(planOf(u).autoAppliesPeriod));
}
