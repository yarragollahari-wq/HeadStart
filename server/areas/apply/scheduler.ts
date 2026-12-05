/**
 * Autopilot scheduler: takes new matches from lanes whose auto-apply is on and queues applications, best matches
 * first, inside the shared daily budget, the monthly quota and the global pause.
 *
 * Lanes belong to the jobs area and are read through jobs/public.ts listLanes (auto_approve =
 * { enabled, review_before_submit }). enabled → autopilot applies to this lane's matches; review_before_submit=false
 * → "approve in advance": the application is sent without waiting in `ready`.
 */
import { all, get } from "../../lib/db.ts";
import * as jobsApi from "../jobs/public.ts";
import { getSettings } from "./store.ts";
import { hasQuota, quotaFor, startedToday } from "./machine.ts";
import { trigger } from "./pipeline.ts";

/** Users with at least one enabled lane: the candidate set for the autopilot (job_lane_matches is the jobs area's match log). */
const laneUsers = (userId?: string) => userId ? [userId] : all<{ user_id: string }>("SELECT DISTINCT user_id FROM job_lane_matches WHERE cleared=1 AND matched_at>=?", new Date(Date.now() - 3 * 86_400_000).toISOString()).map((r) => r.user_id);
const autoLanes = (userId?: string) => laneUsers(userId).flatMap((uid) => jobsApi.listLanes(uid).filter((l) => l.enabled && l.auto_approve.enabled).map((l) => ({ ...l, user_id: uid, auto: l.auto_approve })));

/** Today's budget use: runs started today plus autopilot applications queued today that haven't started yet. */
export function budgetUsed(userId: string): number {
  const day = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
  const waiting = get<{ n: number }>("SELECT COUNT(*) n FROM apply_applications WHERE user_id=? AND source='autopilot' AND started_at IS NULL AND created_at>=? AND status IN ('queued','paused')", userId, day)!.n;
  return startedToday(userId) + waiting;
}

export async function runAutopilot(userId?: string): Promise<{ queued: number }> {
  const lanes = autoLanes(userId);
  const users = [...new Set(lanes.map((l) => l.user_id))];
  let queued = 0;
  for (const uid of users) {
    const s = getSettings(uid);
    if (!s.enabled) continue;
    if (!jobsApi.getAutopilotPrefs(uid).enabled) continue; // autopilot paused in the jobs area: no new matching, no new applications
    let budget = Math.max(0, s.daily_cap - budgetUsed(uid));
    budget = Math.min(budget, quotaFor(uid).remaining);
    if (budget <= 0) continue;
    const mine = lanes.filter((l) => l.user_id === uid);
    const since = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const cands = all<{ job_id: string; score: number; lane_id: string }>(
      `SELECT m.job_id, MAX(m.score) score, m.lane_id FROM job_lane_matches m JOIN job_postings p ON p.id=m.job_id
       LEFT JOIN job_matches jm ON jm.user_id=m.user_id AND jm.job_id=m.job_id
       WHERE m.user_id=? AND m.cleared=1 AND m.matched_at>=? AND p.status='open' AND m.lane_id IN (${mine.map(() => "?").join(",")})
         AND COALESCE(jm.status,'') NOT IN ('dismissed','applied')
         AND NOT EXISTS (SELECT 1 FROM apply_applications a WHERE a.user_id=m.user_id AND a.job_id=m.job_id)
       GROUP BY m.job_id ORDER BY score DESC LIMIT ?`, uid, since, ...mine.map((l) => l.id), budget);
    for (const c of cands) {
      if (!hasQuota(uid)) break;
      const lane = mine.find((l) => l.id === c.lane_id)!;
      const r = await trigger(uid, c.job_id, { source: "autopilot", laneId: lane.id, priority: c.score, approved: lane.auto.review_before_submit === false }).catch(() => null);
      if (r && "application_id" in r) queued++;
    }
  }
  return { queued };
}
