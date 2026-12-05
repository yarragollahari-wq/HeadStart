/**
 * Jobs ↔ other areas (documents, tracker, apply). Shared by the HTTP routes, jobs/public.ts and the assistant's
 * chat tools so "Tailor my resume", "Save" and "Apply" behave the same everywhere.
 */
import { ApiError, notFound } from "../../lib/http.ts";
import { get } from "../../lib/db.ts";
import { fullJob, setStatus, upsertMatch } from "./matching.ts";
import { getSettings } from "./settings.ts";
import { logActivity } from "./activity.ts";
import { otherArea } from "./deps.ts";

const trackerInput = (j: any, status: string, jobId: string) => ({ title: j.title, company: j.company_name, url: j.canonical_url ?? j.apply_url, status, jobId, description: j.jd_text ?? "", location: j.locations?.[0]?.raw ?? "" });

/** Saving or applying puts the job in the tracker (and moves an existing entry to that status). */
export async function trackerSync(userId: string, jobId: string, status: string): Promise<string | null> {
  if (status !== "saved" && status !== "applied") return null;
  const t = await otherArea("tracker"); if (!t?.addToTracker) return null;
  const m = get<any>("SELECT * FROM job_matches WHERE user_id=? AND job_id=?", userId, jobId);
  try {
    if (m?.tracker_job_id && t.updateTrackerStatus) { await t.updateTrackerStatus(userId, m.tracker_job_id, status); return m.tracker_job_id; }
    const j = fullJob(jobId); if (!j) return null;
    const r = await t.addToTracker(userId, trackerInput(j, status, jobId));
    if (r?.trackerJobId) upsertMatch(userId, jobId, { tracker_job_id: r.trackerJobId });
    return r?.trackerJobId ?? null;
  } catch (e) { console.error("[jobs → tracker]", (e as Error).message); return null; }
}

/** Make sure the job has a tracker entry without moving an existing one backwards (e.g. applied → saved). */
async function ensureTracked(userId: string, jobId: string, j: any): Promise<string | null> {
  const t = await otherArea("tracker"); if (!t?.addToTracker) return null;
  try {
    const existing = (await t.findTrackedJob?.(userId, { jobId })) ?? null;
    const r = existing ? { trackerJobId: existing.id as string } : await t.addToTracker(userId, trackerInput(j, "saved", jobId));
    if (r?.trackerJobId) upsertMatch(userId, jobId, { tracker_job_id: r.trackerJobId });
    return r?.trackerJobId ?? null;
  } catch (e) { console.error("[jobs → tracker]", (e as Error).message); return null; }
}

/** Save (or un-save) a posting for a user; saving adds it to the tracker. */
export async function saveJob(userId: string, jobId: string, saved = true) {
  const j = fullJob(jobId); if (!j) throw notFound("Job");
  const r = setStatus(userId, jobId, saved ? "saved" : "seen");
  const trackerJobId = saved ? await trackerSync(userId, jobId, "saved") : null;
  return { ...r, job_id: jobId, status: saved ? "saved" : "seen", tracker_job_id: trackerJobId };
}

/**
 * "Tailor my resume" for a posting: a tailored copy via documents/public.ts tailorResumeToJob, linked to the job match
 * (tailored_resume_id, status "tailored") and to a tracker entry (created as "saved" if missing, linked resume).
 */
export async function tailorForJob(userId: string, jobId: string, baseResumeId?: string | null) {
  const j = fullJob(jobId); if (!j) throw notFound("Job");
  const docs = await otherArea("documents");
  if (!docs?.tailorResumeToJob) throw new ApiError(501, "Resume tailoring isn't available yet.", { code: "not_available", recovery: "Open the posting and apply on the company site for now." });
  const s = getSettings(userId);
  const r = await docs.tailorResumeToJob(userId, { baseResumeId: baseResumeId ?? s.base_resume_id ?? null, job: { title: j.title, company: j.company_name, description: j.jd_text ?? "", url: j.canonical_url ?? undefined } });
  const trackerJobId = await ensureTracked(userId, jobId, j);
  if (trackerJobId && r?.resumeId) { const t = await otherArea("tracker"); try { await t?.linkDocument?.(userId, trackerJobId, { kind: "resume", id: r.resumeId }); } catch (e) { console.error("[jobs → tracker link]", (e as Error).message); } }
  const applied = get<any>("SELECT status FROM job_matches WHERE user_id=? AND job_id=?", userId, jobId)?.status === "applied";
  if (!applied) setStatus(userId, jobId, "tailored"); // also scores the match the first time
  upsertMatch(userId, jobId, { tailored_at: new Date().toISOString(), tailored_resume_id: r?.resumeId ?? null, ...(trackerJobId ? { tracker_job_id: trackerJobId } : {}) });
  logActivity(userId, "resume_tailored", { title: j.title, company: j.company_name }, { jobId });
  return { resume_id: r?.resumeId ?? null, tracker_job_id: trackerJobId, changes: r?.changes ?? null };
}

/** Start Auto-Apply for a posting via apply/public.ts (phase 2). 501 with a clear message until it exists. */
export async function startApplyForJob(userId: string, jobId: string) {
  if (!fullJob(jobId)) throw notFound("Job");
  const ap = await otherArea("apply");
  if (!ap?.startApply) throw new ApiError(501, "Auto-Apply isn't available yet.", { code: "not_available", recovery: "Use “Apply on company site” to apply directly." });
  return ap.startApply(userId, jobId);
}
/** The user's Auto-Apply application for a posting, or null (also null while the apply area isn't built). */
export async function applicationForJob(userId: string, jobId: string) {
  const ap = await otherArea("apply");
  if (!ap?.getApplicationForJob) return null;
  try { return (await ap.getApplicationForJob(userId, jobId)) ?? null; } catch { return null; }
}
