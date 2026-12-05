import { all, get, insert, now, update } from "../../lib/db.ts";
import { newId } from "../../lib/util.ts";
import { notFound } from "../../lib/http.ts";
import { parseAtsUrl, fetchOnePosting, VENDOR_LABEL, type ParsedUrl } from "./vendors.ts";
import { applyFetch, enrichPending, notifyIngested } from "./ingest.ts";
import { markIndexDirty } from "./store.ts";

/**
 * "Missing a job?" (spec 01 §3.6): users paste a posting URL (indexed and scored right away) or a careers
 * page (queued for a person to verify, then monitored for everyone — methodology §3).
 */
const titleCase = (s: string) => s.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
function ensureSource(p: ParsedUrl, status: string, origin: string, userId: string, companyName?: string | null): any {
  const cur = get<any>("SELECT * FROM job_sources WHERE vendor=? AND token=?", p.vendor, p.token);
  if (cur) return cur;
  const id = newId("src");
  const name = companyName ?? titleCase(p.vendor === "workday" ? p.token.split("|")[0]! : p.token);
  insert("job_sources", { id, vendor: p.vendor, token: p.token, company_name: name, company_domain: null, industry: null, tier: "normal", status, origin, added_by: userId, next_fetch_at: now(), created_at: now() });
  return get<any>("SELECT * FROM job_sources WHERE id=?", id);
}
export async function addJobLink(userId: string, url: string): Promise<{ job_id: string | null; status: "indexed" | "queued" | "unsupported"; message?: string }> {
  const p = parseAtsUrl(url);
  const log = (status: string, extra: Record<string, unknown> = {}) => insert("job_link_requests", { id: newId("jlr"), user_id: userId, kind: "posting", url, vendor: p?.vendor ?? null, token: p?.token ?? null, status, created_at: now(), updated_at: now(), ...extra });
  if (!p) { log("unsupported"); return { job_id: null, status: "unsupported", message: "Paste a Workday, Greenhouse, Lever or Ashby posting URL (SmartRecruiters, Workable and Recruitee work too)." }; }
  if (!p.postingId) { log("unsupported"); return { job_id: null, status: "unsupported", message: "That looks like a careers page, not one posting. Add it as a careers page instead." }; }
  const src = ensureSource(p, "link_only", "link", userId);
  const known = get<any>("SELECT job_id FROM job_sightings WHERE source_id=? AND external_id=?", src.id, p.vendor === "workday" ? p.postingId.split("/").pop() : p.postingId);
  if (known) { log("indexed", { job_id: known.job_id, source_id: src.id }); return { job_id: known.job_id, status: "indexed" }; }
  let raw;
  try { raw = await fetchOnePosting(p, src); } catch { raw = null; }
  if (!raw) { log("failed", { source_id: src.id, message: "not found" }); return { job_id: null, status: "unsupported", message: `We could not read that posting from ${VENDOR_LABEL[p.vendor]}. It may have closed.` }; }
  if (src.origin === "link" && raw.company_name && src.company_name !== raw.company_name) { update("job_sources", { id: src.id }, { company_name: raw.company_name }); src.company_name = raw.company_name; }
  const r = applyFetch(src, { status: "ok", postings: [raw], complete: false, httpStatus: 200 });
  // A link-only source keeps its status: it is not on the 5-minute cycle until a careers page is approved.
  update("job_sources", { id: src.id }, { status: src.status === "link_only" ? "link_only" : src.status });
  const sight = get<any>("SELECT job_id FROM job_sightings WHERE source_id=? AND external_id=?", src.id, raw.external_id);
  if (r.touched.length) { enrichPending(r.touched); markIndexDirty(); notifyIngested(r.touched); }
  log("indexed", { job_id: sight?.job_id ?? null, source_id: src.id });
  return { job_id: sight?.job_id ?? null, status: "indexed" };
}
export function addCareerPage(userId: string, url: string): { id: string; status: string; message: string } {
  const p = parseAtsUrl(url);
  const id = newId("jlr");
  let status = "pending_review"; let message = "Thanks — a person will check this page. You'll hear back either way.";
  let sourceId: string | null = null;
  if (p) {
    const cur = get<any>("SELECT * FROM job_sources WHERE vendor=? AND token=?", p.vendor, p.token);
    if (cur && cur.status === "active") { status = "approved"; message = "We already watch this careers page — its jobs are in your matches."; sourceId = cur.id; }
    else sourceId = (cur ?? ensureSource(p, "pending_review", "user", userId)).id;
    if (cur && cur.status === "link_only") update("job_sources", { id: cur.id }, { status: "pending_review", origin: "user" });
  }
  insert("job_link_requests", { id, user_id: userId, kind: "careers_page", url, vendor: p?.vendor ?? null, token: p?.token ?? null, status, source_id: sourceId, message, created_at: now(), updated_at: now() });
  return { id, status, message };
}
export const listLinkRequests = (userId: string) => all<any>("SELECT id, kind, url, vendor, status, job_id, message, created_at FROM job_link_requests WHERE user_id=? ORDER BY created_at DESC LIMIT 50", userId);
export const pendingCareerPages = () => all<any>("SELECT r.*, u.email FROM job_link_requests r JOIN users u ON u.id=r.user_id WHERE r.kind='careers_page' AND r.status='pending_review' ORDER BY r.created_at");
/** A person approves or rejects a careers page; the submitter is told either way. */
export function reviewCareerPage(id: string, action: "approve" | "reject", note?: string) {
  const r = get<any>("SELECT * FROM job_link_requests WHERE id=? AND kind='careers_page'", id);
  if (!r) throw notFound("Request");
  const ok = action === "approve" && !!r.source_id;
  if (r.source_id) update("job_sources", { id: r.source_id }, ok ? { status: "active", next_fetch_at: now() } : { status: "disabled" });
  const message = note ?? (ok ? "Approved — this careers page is now checked every 5 minutes, for you and for everyone." : "Not added — it is a job board, a recruiter's site or a page we already watch.");
  update("job_link_requests", { id }, { status: ok ? "approved" : "rejected", message, updated_at: now() });
  insert("notifications", { id: newId("ntf"), user_id: r.user_id, kind: "careers_page", title: ok ? "Careers page added" : "Careers page not added", body: `${r.url} — ${message}`, link: "/dashboard/jobs", created_at: now() });
  return { id, status: ok ? "approved" : "rejected" };
}
