import { all, insert, json, now } from "../../lib/db.ts";
import { newId } from "../../lib/util.ts";

/** Activity feed (spec 01 §3.11, §4.7 ActivityEvent). Newest first; each row carries its reason in `payload`. */
export const ACTIVITY_KINDS = ["new_matches", "new_match", "near_misses", "below_bar", "lane_created", "lane_updated", "lane_paused", "lane_resumed", "lane_deleted", "autopilot_paused", "autopilot_resumed", "resume_tailored", "application_opened"] as const;
export function logActivity(userId: string, kind: (typeof ACTIVITY_KINDS)[number], payload: Record<string, unknown> = {}, o: { laneId?: string | null; jobId?: string | null } = {}) {
  insert("job_activity", { id: newId("act"), user_id: userId, lane_id: o.laneId ?? null, job_id: o.jobId ?? null, kind, payload, created_at: now() });
}
const FILTER: Record<string, string[]> = {
  matched: ["new_matches", "new_match"],
  skipped: ["near_misses", "below_bar"],
  open: ["resume_tailored", "application_opened"],
};
export function listActivity(userId: string, o: { filter?: string; cursor?: string | null; limit?: number; laneId?: string | null }) {
  const kinds = FILTER[o.filter ?? "all"];
  const limit = Math.min(100, o.limit ?? 30);
  const where = ["user_id=?"]; const params: any[] = [userId];
  if (kinds) { where.push(`kind IN (${kinds.map(() => "?").join(",")})`); params.push(...kinds); }
  if (o.cursor) { where.push("id<?"); params.push(o.cursor); }
  if (o.laneId) { where.push("lane_id=?"); params.push(o.laneId); }
  const rows = all<any>(`SELECT a.*, l.name lane_name FROM job_activity a LEFT JOIN job_lanes l ON l.id=a.lane_id WHERE ${where.map((w) => `a.${w}`).join(" AND ")} ORDER BY a.id DESC LIMIT ?`, ...params, limit + 1);
  const events = rows.slice(0, limit).map((r) => ({ id: r.id, kind: r.kind, lane_id: r.lane_id, lane_name: r.lane_name ?? null, job_id: r.job_id, payload: json(r.payload, {}), created_at: r.created_at }));
  return { events, next_cursor: rows.length > limit ? events[events.length - 1]!.id : null };
}
