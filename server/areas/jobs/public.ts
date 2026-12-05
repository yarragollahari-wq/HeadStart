/**
 * Public surface of the jobs area for other areas (ARCHITECTURE.md "Cross-area public modules").
 * Signatures are stable: getJob, getUserJob, setMatchStatus, searchJobs, onJobEvent, upsertJobFromUrl.
 */
import { fullJob, jobDetail, setStatus, feed, onJobEvent as on } from "./matching.ts";
import { get, now, run } from "../../lib/db.ts";
import { markIndexDirty } from "./store.ts";
import { DEFAULT_QUERY, normalizeQuery, PartialQuery, MATCH_STATUS, hasRoles, type BoardQuery } from "./query.ts";
import { GROUPS, roleName } from "./taxonomy.ts";
import { getSettings, getSettingsRow, settingsToQuery } from "./settings.ts";
import { addJobLink } from "./links.ts";
import { saveJob as save, tailorForJob, startApplyForJob, applicationForJob } from "./crossarea.ts";
import { logActivity as log, ACTIVITY_KINDS } from "./activity.ts";
import { upsertMatch } from "./matching.ts";
import { listLanes as lanes } from "./lanes.ts";

export type MatchStatus = (typeof MATCH_STATUS)[number];
/** The posting record (spec 01 §4.3), open or closed; null if unknown. */
export function getJob(jobId: string) { return fullJob(jobId); }
/** Posting + this user's match fields (score, band, status, tailoring links) and the "why" breakdown. */
export function getUserJob(userId: string, jobId: string) {
  const d = jobDetail(userId, jobId);
  return d ? { ...d.job, why: d.why } : null;
}
export function setMatchStatus(userId: string, jobId: string, status: MatchStatus) {
  if (!MATCH_STATUS.includes(status)) throw new Error(`Unknown match status ${status}`);
  return setStatus(userId, jobId, status);
}
/**
 * Search the index for a user. `query` is a partial BoardQuery (spec 01 §4.2) applied on top of the user's
 * saved job preferences, plus `limit`/`offset`. Example: searchJobs(uid, { q: "react", remote: ["remote"], limit: 5 }).
 */
export function searchJobs(userId: string, query: Partial<BoardQuery> & { limit?: number; offset?: number; usePreferences?: boolean } = {}) {
  const { limit, offset, usePreferences = true, ...rest } = query;
  const parsed = PartialQuery.safeParse(rest);
  const base = usePreferences ? settingsToQuery(getSettings(userId)) : DEFAULT_QUERY;
  const q = normalizeQuery({ ...base, ...(parsed.success ? parsed.data : {}) } as BoardQuery);
  return feed(userId, q, { limit: limit ?? 10, offset: offset ?? 0 });
}
/** Fires `{type:"new_match", userId, jobId, score, band, laneId}` when a new posting clears a user's bar. */
export const onJobEvent = on;
/** Index one posting from an ATS URL (Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, Recruitee). */
export async function upsertJobFromUrl(url: string, userId?: string) {
  if (!userId) throw new Error("upsertJobFromUrl needs the requesting userId");
  return addJobLink(userId, url);
}
/** Save a posting (adds it to the tracker). */
export function saveJob(userId: string, jobId: string) { return save(userId, jobId, true); }
/** Tailored resume copy for a posting via the documents area; links it to the match and a tracker entry. */
export function tailorResumeForJob(userId: string, jobId: string, baseResumeId?: string | null) { return tailorForJob(userId, jobId, baseResumeId); }
/** Start Auto-Apply for a posting (apply area, phase 2). */
export function startAutoApply(userId: string, jobId: string) { return startApplyForJob(userId, jobId); }
export { applicationForJob };

export type ActivityKind = (typeof ACTIVITY_KINDS)[number];
/** Add an event to the user's activity feed (spec 01 §3.11), e.g. logActivity(uid, "application_opened", { title, company }, { jobId }). */
export function logActivity(userId: string, kind: ActivityKind, payload: Record<string, unknown> = {}, o: { laneId?: string | null; jobId?: string | null } = {}) {
  if (!ACTIVITY_KINDS.includes(kind)) throw new Error(`Unknown activity kind ${kind}`);
  log(userId, kind, payload, o);
}
/**
 * Record that a tailored resume exists for a posting (made outside the jobs area, e.g. by Auto-Apply): sets the
 * match status to "tailored" (unless already applied), links the resume and the tracker entry, logs the activity.
 */
export function markTailored(userId: string, jobId: string, o: { resumeId?: string | null; trackerJobId?: string | null } = {}) {
  const j = fullJob(jobId); if (!j) return null;
  const cur = get<{ status: string }>("SELECT status FROM job_matches WHERE user_id=? AND job_id=?", userId, jobId);
  if (cur?.status !== "applied") setStatus(userId, jobId, "tailored");
  const m = upsertMatch(userId, jobId, { tailored_at: new Date().toISOString(), ...(o.resumeId ? { tailored_resume_id: o.resumeId } : {}), ...(o.trackerJobId ? { tracker_job_id: o.trackerJobId } : {}) });
  log(userId, "resume_tailored", { title: j.title, company: j.company_name }, { jobId });
  return { match_id: m.id, status: cur?.status === "applied" ? "applied" : "tailored" };
}
/** The user's lanes (search profiles) incl. `auto_approve: { enabled, review_before_submit }`, oldest first. */
export function listLanes(userId: string) {
  return lanes(userId).map((l) => ({ id: l.id, name: l.name, enabled: l.enabled, min_band: l.min_band, min_score: l.min_score, auto_approve: l.auto_approve }));
}
/** Whether the user's autopilot (matching) is on, and the resume they picked as the base for tailoring. */
export function getAutopilotPrefs(userId: string): { enabled: boolean; base_resume_id: string | null } {
  // Read without creating the settings row (getSettings would derive defaults from a possibly empty profile).
  const r = getSettingsRow(userId); const s = r ? (JSON.parse(r.data || "{}") as any) : {};
  return { enabled: s.enabled !== false, base_resume_id: s.base_resume_id ?? null };
}

/* ------------------------------------------------------------------------------------------------------------------------------
 * Chat tools for the AI assistant (server/areas/tools/assistant.ts resolves `chatTools[name](userId, args, ctx)`).
 * ---------------------------------------------------------------------------------------------------------------------------- */
const brief = (j: any) => ({
  job_id: j.job_id ?? j.id, title: j.title, company_name: j.company_name, company_domain: j.company_domain ?? null, locations: (j.locations ?? []).map((l: any) => l?.raw ?? l).filter(Boolean),
  remote_mode: j.remote_mode ?? null, salary_min_minor: j.salary_min_minor ?? null, salary_max_minor: j.salary_max_minor ?? null, salary_currency: j.salary_currency ?? null, salary_interval: j.salary_interval ?? null,
  skills: (j.skills ?? []).slice(0, 3), posted_at: j.posted_at ?? null, match_score: j.match_score ?? null, match_status: j.match_status ?? null, url: `/dashboard/jobs?job=${j.job_id ?? j.id}`,
});
export const chatTools: Record<string, (userId: string, args: any, ctx?: unknown) => unknown> = {
  /** Open jobs matching the user's preferences, optionally narrowed by keywords (result shape: spec 01 §3.12 JobMatchesToolUI). */
  findMatchingJobs: (userId, a: { query?: string; limit?: number } = {}) => {
    const q = a.query?.trim() ?? "";
    const limit = Math.min(10, Math.max(1, a.limit ?? 6));
    const prefs = settingsToQuery(getSettings(userId));
    const roles = [...prefs.role.map((r) => roleName(r)), ...prefs.role_family_group.map((g) => GROUPS.get(g)?.group_name ?? g)].filter(Boolean) as string[];
    const basis = { source: "preferences" as const, roles, keywords: q ? [q] : [], seniority: prefs.seniority, locations: prefs.location, work_style: prefs.remote, employment_type: prefs.employment_type, posted_within_days: prefs.max_age_days ?? 14 };
    if (!q && !hasRoles(prefs)) return { ok: true, jobs: [], reason: "no_roles", basis };
    let r = searchJobs(userId, { ...(q ? { q } : {}), sort: "match", limit });
    // Keywords on top of every saved preference can be too narrow: retry on the keywords alone.
    if (q && !r.jobs.length) r = searchJobs(userId, { q, sort: "match", limit, usePreferences: false });
    return { ok: true, basis, total: r.counts.total, jobs: r.jobs.map(brief), ...(r.jobs.length ? {} : { reason: q ? "no_keyword_matches" : "no_matches" }) };
  },
  /** The user's matches on the Jobs board: all (best first) or only saved ones. */
  listJobMatches: (userId, a: { status?: "saved" | "tailored" | "applied"; limit?: number } = {}) => {
    const r = searchJobs(userId, { sort: "match", status: a.status ?? null, limit: Math.min(20, Math.max(1, a.limit ?? 8)) });
    return { total: r.counts.total, jobs: r.jobs.map(brief) };
  },
  /** Save a posting from findMatchingJobs / listJobMatches (also adds it to the tracker). */
  saveJob: async (userId, a: { job_id: string }) => {
    const r = await save(userId, a.job_id, true);
    return { ok: true, job_id: a.job_id, tracker_job_id: r.tracker_job_id, url: r.tracker_job_id ? `/job-details/${r.tracker_job_id}` : `/dashboard/jobs?job=${a.job_id}` };
  },
  /** Tailored copy of a resume for a posting (the original stays untouched). */
  tailorResumeForJob: async (userId, a: { job_id: string; resume_id?: string | null }) => {
    const r = await tailorForJob(userId, a.job_id, a.resume_id ?? null);
    return { ok: true, resume_id: r.resume_id, tracker_job_id: r.tracker_job_id, changes: r.changes, url: r.resume_id ? `/resume-builder/${r.resume_id}` : null };
  },
};

/** A posting the employer's own system no longer lists (found out while applying). */
export function markClosed(jobId: string): void {
  const t = now();
  if (run("UPDATE job_postings SET status='closed', closed_at=?, updated_at=? WHERE id=? AND status='open'", t, t, jobId)) markIndexDirty();
}
