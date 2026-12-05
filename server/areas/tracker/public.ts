/** Tracker functions other areas may call (docs/ARCHITECTURE.md "Cross-area public modules"). Keep signatures stable. */
import { badRequest } from "../../lib/http.ts";
import { get } from "../../lib/db.ts";
import { createJob, getStatuses, getTrackerJob, linkExternal, updateJob, listJobs, statusCount } from "./service.ts";

/** Add a job to the tracker (autopilot Save, auto-apply, chat). Re-adding the same jobs-area job returns the existing row. */
export async function addToTracker(userId: string, j: { title: string; company: string; url?: string | null; status: string; jobId?: string | null; description?: string | null; location?: string | null }): Promise<{ trackerJobId: string }> {
  if (j.jobId) {
    const existing = get<{ id: string; status: string }>("SELECT id, status FROM tracker_jobs WHERE user_id=? AND job_id=?", userId, j.jobId);
    if (existing) { if (existing.status !== j.status && validStatus(userId, j.status)) updateJob(userId, existing.id, { status: j.status }); return { trackerJobId: existing.id }; }
  }
  const status = validStatus(userId, j.status) ? j.status : "saved";
  const row = createJob(userId, { job_title: j.title || "Untitled role", company_name: j.company || "Unknown company", job_location: j.location ?? "", status, job_description: j.description ?? null, original_job_post_url: j.url ?? null, job_id: j.jobId ?? null, source: j.jobId ? "jobs" : "api" });
  return { trackerJobId: row.id };
}
export async function updateTrackerStatus(userId: string, trackerJobId: string, status: string): Promise<void> {
  if (!validStatus(userId, status)) throw badRequest(`Unknown status "${status}"`, "unknown_status");
  updateJob(userId, trackerJobId, { status });
}
/** Attach a resume, cover letter or external document to a tracked job. */
export async function linkDocument(userId: string, trackerJobId: string, doc: { kind: "resume" | "cover_letter" | "external"; id: string }): Promise<void> {
  if (!getTrackerJob(userId, trackerJobId)) throw badRequest("Job not found in tracker", "not_found");
  if (doc.kind === "resume") updateJob(userId, trackerJobId, { resume_id: doc.id });
  else if (doc.kind === "cover_letter") updateJob(userId, trackerJobId, { cover_letter_id: doc.id });
  else linkExternal(userId, trackerJobId, doc.id);
}
/** Read helpers (used by the assistant and MCP). */
export async function listTrackedJobs(userId: string, o: { status?: string; search?: string; limit?: number } = {}) {
  return listJobs(userId, { status: o.status, search_text: o.search, page: 1, page_size: o.limit ?? 50, sort: "recent" });
}
export async function trackerCounts(userId: string) { return statusCount(userId); }
export async function trackerStatuses(userId: string) { return getStatuses(userId); }
const validStatus = (userId: string, s: string) => getStatuses(userId).some((c) => c.value === s);
/** The tracker entry for a jobs-area posting (or by tracker id), or null. */
export async function findTrackedJob(userId: string, o: { jobId?: string; trackerJobId?: string }): Promise<{ id: string; status: string; job_id: string | null; resume_id: string | null; cover_letter_id: string | null } | null> {
  if (o.trackerJobId) return get("SELECT id, status, job_id, resume_id, cover_letter_id FROM tracker_jobs WHERE user_id=? AND id=?", userId, o.trackerJobId) ?? null;
  if (o.jobId) return get("SELECT id, status, job_id, resume_id, cover_letter_id FROM tracker_jobs WHERE user_id=? AND job_id=?", userId, o.jobId) ?? null;
  return null;
}

/* ------------------------------------------------------------------------------------------------------------------------------
 * Chat tools for the AI assistant (server/areas/tools/assistant.ts resolves `chatTools[name](userId, args, ctx)`).
 * ---------------------------------------------------------------------------------------------------------------------------- */
export const chatTools: Record<string, (userId: string, args: any, ctx?: unknown) => unknown> = {
  listTrackedJobs: async (userId, a: { status?: string; search?: string } = {}) => {
    const r = await listTrackedJobs(userId, { status: a.status, search: a.search, limit: 25 });
    return { counts: await trackerCounts(userId), total: r.total_count, jobs: r.jobs.map((j: any) => ({ id: j.id, title: j.job_title, company: j.company_name, location: j.job_location, status: j.status, deadline: j.application_deadline, url: `/job-details/${j.id}` })) };
  },
  addJobToTracker: async (userId, a: { title: string; company: string; location?: string; url?: string; status?: string; description?: string }) => {
    const r = await addToTracker(userId, { title: a.title, company: a.company, location: a.location, url: a.url, status: a.status ?? "saved", description: a.description });
    return { ok: true, tracker_job_id: r.trackerJobId, url: `/job-details/${r.trackerJobId}` };
  },
  updateTrackedJobStatus: async (userId, a: { trackerJobId: string; status: string }) => {
    if (!getTrackerJob(userId, a.trackerJobId)) throw badRequest("That job isn't in the tracker. Use listTrackedJobs to find its id.", "not_found");
    await updateTrackerStatus(userId, a.trackerJobId, a.status);
    return { ok: true };
  },
};
