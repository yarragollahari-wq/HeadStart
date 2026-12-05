/**
 * Public surface of the apply area (docs/ARCHITECTURE.md "Cross-area public modules"). Signatures are stable.
 * - startApply(userId, jobId): create an application for a job and start it (tailoring → browser run).
 *   Returns the trigger payload { application_id, application_status, tailor_task_id, tailoring } or a refusal
 *   { status:false, error_code: "already_applied" | "quota_exhausted", message, application_id? }.
 * - getApplicationForJob(userId, jobId): the user's latest application for that job (client shape) or null.
 */
import { get } from "../../lib/db.ts";
import { trigger, type TriggerResult } from "./pipeline.ts";
import { toClient } from "./routes.ts";
import type { AppRow } from "./machine.ts";

export async function startApply(userId: string, jobId: string): Promise<TriggerResult> {
  return trigger(userId, jobId, { source: "manual" });
}
export function getApplicationForJob(userId: string, jobId: string) {
  const a = get<AppRow>("SELECT * FROM apply_applications WHERE user_id=? AND job_id=? ORDER BY created_at DESC LIMIT 1", userId, jobId);
  return a ? toClient(a) : null;
}
