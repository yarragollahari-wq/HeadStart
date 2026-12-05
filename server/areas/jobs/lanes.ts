import { z } from "zod";
import { all, get, insert, json, now, run, update } from "../../lib/db.ts";
import { newId } from "../../lib/util.ts";
import { ApiError, notFound } from "../../lib/http.ts";
import { planOf, type PlanId } from "../../lib/plan.ts";
import { DEFAULT_QUERY, EMPLOYMENT, REMOTE, SENIORITY, compile, passes, normalizeQuery, type BoardQuery, type Rules } from "./query.ts";
import { scoreJob, band, BAND_FLOOR, type Band } from "./scoring.ts";
import { settingsToQuery, rulesOf, userCtx, getSettings, type Settings } from "./settings.ts";
import { openJobs } from "./store.ts";
import { logActivity } from "./activity.ts";
import { matchesOf } from "./matching.ts";

/**
 * Lanes = search profiles (spec 01 §3.11, §4.7). "A lane is one kind of role you want. Lanes change what gets
 * matched, not how much." Each lane is a saved filter set with its own minimum band.
 */
export const LaneData = z.object({
  roles: z.array(z.string().regex(/^\d{2}-\d{2}-\d{2}$/)).max(80).default([]),
  role_family_groups: z.array(z.string().regex(/^\d{2}(-\d{2})?$/)).max(80).default([]),
  locations: z.array(z.string().min(1).max(80)).max(20).default([]),
  salary_floor_minor: z.number().int().min(0).nullable().default(null),
  workplace: z.array(z.enum(REMOTE)).max(3).default([]),
  seniority: z.array(z.enum(SENIORITY)).max(8).default([]),
  employment_type: z.array(z.enum(EMPLOYMENT)).max(5).default([]),
  exclude_companies: z.array(z.string().min(1).max(120)).max(100).default([]),
  exclude_keywords: z.array(z.string().min(1).max(60)).max(50).default([]),
  require_sponsorship: z.boolean().default(false),
  auto_approve: z.object({ enabled: z.boolean().default(false), review_before_submit: z.boolean().default(true) }).default({ enabled: false, review_before_submit: true }),
});
export const LaneInput = z.object({
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean().default(true),
  min_band: z.enum(["excellent", "strong", "good", "stretch"]).default("strong"),
}).merge(LaneData);
export type Lane = { id: string; user_id: string; name: string; enabled: boolean; min_band: Band; min_score: number; paused_at: string | null; created_at: string; updated_at: string } & z.output<typeof LaneData>;

const toLane = (r: any): Lane => ({ ...LaneData.parse(json(r.data, {})), id: r.id, user_id: r.user_id, name: r.name, enabled: !!r.enabled, min_band: r.min_band, min_score: r.min_score, paused_at: r.paused_at, created_at: r.created_at, updated_at: r.updated_at });
export const listLanes = (userId: string) => all<any>("SELECT * FROM job_lanes WHERE user_id=? ORDER BY created_at", userId).map(toLane);
export const enabledLanes = (userId: string) => listLanes(userId).filter((l) => l.enabled);
export function getLane(userId: string, id: string): Lane {
  const r = get<any>("SELECT * FROM job_lanes WHERE id=? AND user_id=?", id, userId);
  if (!r) throw notFound("Lane");
  return toLane(r);
}
const split = (x: z.output<typeof LaneInput>) => { const { name, enabled, min_band, ...data } = x; return { name, enabled, min_band, data }; };
export function createLane(user: { id: string; plan: string }, input: z.output<typeof LaneInput>): Lane {
  const max = planOf(user as { plan: PlanId }).searchProfiles;
  const n = get<{ n: number }>("SELECT COUNT(*) n FROM job_lanes WHERE user_id=?", user.id)!.n;
  if (n >= max) throw new ApiError(409, `You can have up to ${max} lanes.`, { code: "lane_limit" });
  const { name, enabled, min_band, data } = split(input);
  const id = newId("lane"); const t = now();
  insert("job_lanes", { id, user_id: user.id, name, enabled: enabled ? 1 : 0, min_band, min_score: BAND_FLOOR[min_band], data, created_at: t, updated_at: t, paused_at: enabled ? null : t });
  logActivity(user.id, "lane_created", { name }, { laneId: id });
  return getLane(user.id, id);
}
export function updateLane(userId: string, id: string, patch: Partial<z.output<typeof LaneInput>>): Lane {
  const cur = getLane(userId, id);
  const merged = LaneInput.parse({ ...cur, ...patch });
  const { name, enabled, min_band, data } = split(merged);
  update("job_lanes", { id }, { name, enabled: enabled ? 1 : 0, min_band, min_score: BAND_FLOOR[min_band], data, updated_at: now(), paused_at: enabled ? null : cur.paused_at ?? now() });
  if (cur.enabled !== enabled) logActivity(userId, enabled ? "lane_resumed" : "lane_paused", { name }, { laneId: id });
  else logActivity(userId, "lane_updated", { name }, { laneId: id });
  return getLane(userId, id);
}
export function deleteLane(userId: string, id: string) {
  const l = getLane(userId, id);
  run("DELETE FROM job_lanes WHERE id=?", id);
  logActivity(userId, "lane_deleted", { name: l.name });
}

/** A lane's filters as a BoardQuery. Empty roles accept any role that clears the bar. */
export function laneQuery(l: z.output<typeof LaneData>, s: Settings): BoardQuery {
  const base = settingsToQuery(s);
  return normalizeQuery({
    ...DEFAULT_QUERY,
    role: l.roles, role_family_group: l.role_family_groups, location: l.locations, remote: l.workplace, seniority: l.seniority, employment_type: l.employment_type,
    salary_min_minor: l.salary_floor_minor, exclude_company: l.exclude_companies, exclude_q: l.exclude_keywords.join(" "), sponsorship: l.require_sponsorship,
    require_stated: l.locations.length ? ["location"] : [], max_age_days: base.max_age_days,
  });
}
/** The settings' always-on rules still apply inside a lane (blocklist "hides these companies everywhere"). */
export const laneRules = (_l: unknown, s: Settings): Rules => rulesOf(s);

/** Live preview: recent scored jobs this lane would include, plus the per-day estimate (spec 01 §3.11). */
export function previewLane(userId: string, draft: z.output<typeof LaneInput> | Lane) {
  const s = getSettings(userId);
  const q = { ...laneQuery(draft, s), max_age_days: 14 };
  const rules = laneRules(draft, s); const c = compile(q, rules); const u = userCtx(userId, s, q);
  const floor = BAND_FLOOR[draft.min_band];
  const matches = matchesOf(userId);
  const rows: { job: any; score: number; band: Band; cleared: boolean }[] = [];
  for (const j of openJobs().values()) {
    if (matches.get(j.id)?.status === "dismissed") continue;
    if (!passes(j, c, rules)) continue;
    const r = scoreJob(j, c, u); if (r.score == null) continue;
    rows.push({ job: { job_id: j.id, title: j.title, company_name: j.company_name, company_domain: j.company_domain, locations: j.locations, remote_mode: j.remote_mode, posted_at: j.posted_at, first_seen_at: j.first_seen_at, posted_at_is_relative: j.posted_at_is_relative, ats_vendor: j.ats_vendor, salary_min_minor: j.salary_min_minor, salary_max_minor: j.salary_max_minor, salary_currency: j.salary_currency, salary_interval: j.salary_interval }, score: r.score, band: band(r.score), cleared: r.score >= floor });
  }
  rows.sort((a, b) => b.score - a.score);
  const would = rows.filter((r) => r.cleared).length;
  const perDay = would / 14;
  return { jobs: rows.slice(0, 40), would_match: would, below_bar: rows.length - would, per_day: { low: Math.floor(perDay * 0.7), high: Math.max(Math.ceil(perDay * 1.3), would ? 1 : 0) } };
}
/** Status strip (spec 01 §5 /status). */
export function autopilotStatus(userId: string) {
  const s = getSettings(userId);
  const lanes = listLanes(userId);
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const today = get<{ n: number }>("SELECT COUNT(*) n FROM job_matches WHERE user_id=? AND scored_at>=? AND score>=?", userId, since, s.alert_threshold)!.n
    + get<{ n: number }>("SELECT COUNT(*) n FROM job_lane_matches WHERE user_id=? AND matched_at>=? AND cleared=1", userId, since)!.n;
  const last = get<{ t: string | null }>("SELECT MAX(scored_at) t FROM job_matches WHERE user_id=?", userId)?.t ?? null;
  return { state: !s.enabled ? "paused" : s.onboarding_step !== "done" ? "off" : "running", matched_today: today, last_matched_at: last, lanes_active: lanes.filter((l) => l.enabled).length, lanes_total: lanes.length, alert_threshold: s.alert_threshold };
}
