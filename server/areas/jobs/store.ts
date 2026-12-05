import { all, json } from "../../lib/db.ts";
import { skillKey } from "./skills.ts";
import { tokenLabel } from "./locations.ts";

/**
 * In-memory view of the open index, refreshed incrementally from `updated_at`. Filtering and scoring run
 * over these compact records, so a board request scores thousands of postings in a few milliseconds.
 * Descriptions stay in SQLite (keyword search uses the FTS table).
 */
export type IJob = {
  id: string; title: string; titleLower: string; company_name: string; companyLower: string; company_domain: string | null;
  locations: { raw: string; city: string | null; region: string | null; country: string | null; is_count?: boolean; remote?: boolean }[];
  loc: Set<string>; remote_mode: string;
  salary_min_minor: number | null; salary_max_minor: number | null; salary_currency: string | null; salary_interval: string | null; annual_usd: number | null;
  posted_at: string | null; posted_at_is_relative: boolean; first_seen_at: string; time_ms: number; dated: boolean;
  seniority: string | null; years_min: number | null; years_max: number | null;
  employment_type: string | null; employment_type_enriched: string | null; education_level: string | null; industry: string | null;
  offers_sponsorship: boolean | null; requires_work_auth: boolean; requires_clearance: boolean;
  role_id: string | null; skills_required: string[]; skills_preferred: string[]; reqKeys: string[]; prefKeys: string[];
  ats_vendor: string; apply_url: string | null; canonical_url: string | null; enrich_status: string; jd_len: number;
};
const jobs = new Map<string, IJob>();
let loadedAt = "";
let dirty = true;
let lastCheck = 0;
export const markIndexDirty = () => { dirty = true; };

function toI(r: any): IJob {
  const req = json<string[]>(r.skills_required, []), pref = json<string[]>(r.skills_preferred, []);
  const t = r.posted_at ?? r.first_seen_at;
  return {
    id: r.id, title: r.title, titleLower: r.title.toLowerCase(), company_name: r.company_name, companyLower: r.company_name.toLowerCase(), company_domain: r.company_domain,
    locations: json(r.locations, []), loc: new Set(json<string[]>(r.loc_tokens, [])), remote_mode: r.remote_mode ?? "unknown",
    salary_min_minor: r.salary_min_minor, salary_max_minor: r.salary_max_minor, salary_currency: r.salary_currency, salary_interval: r.salary_interval, annual_usd: r.salary_annual_usd_minor,
    posted_at: r.posted_at, posted_at_is_relative: !!r.posted_at_is_relative, first_seen_at: r.first_seen_at, time_ms: Date.parse(t.length === 10 ? `${t}T12:00:00Z` : t), dated: !!r.posted_at,
    seniority: r.seniority, years_min: r.years_min, years_max: r.years_max,
    employment_type: r.employment_type, employment_type_enriched: r.employment_type_enriched, education_level: r.education_level, industry: r.industry,
    offers_sponsorship: r.offers_sponsorship == null ? null : !!r.offers_sponsorship, requires_work_auth: !!r.requires_work_auth, requires_clearance: !!r.requires_clearance,
    role_id: r.role_id, skills_required: req, skills_preferred: pref, reqKeys: [...new Set(req.map(skillKey))], prefKeys: [...new Set(pref.map(skillKey))],
    ats_vendor: r.ats_vendor, apply_url: r.apply_url, canonical_url: r.canonical_url, enrich_status: r.enrich_status, jd_len: r.jd_len ?? 0,
  };
}
const COLS = "id,title,company_name,company_domain,locations,loc_tokens,remote_mode,salary_min_minor,salary_max_minor,salary_currency,salary_interval,salary_annual_usd_minor,posted_at,posted_at_is_relative,first_seen_at,seniority,years_min,years_max,employment_type,employment_type_enriched,education_level,industry,offers_sponsorship,requires_work_auth,requires_clearance,role_id,skills_required,skills_preferred,ats_vendor,apply_url,canonical_url,enrich_status,status,updated_at,LENGTH(jd_text) jd_len";

/** Current open postings (refreshes changed rows at most once a second, or right after ingest). */
export function openJobs(): Map<string, IJob> {
  if (!dirty && Date.now() - lastCheck < 1000) return jobs;
  lastCheck = Date.now();
  const rows = loadedAt
    ? all<any>(`SELECT ${COLS} FROM job_postings WHERE updated_at>=?`, loadedAt)
    : all<any>(`SELECT ${COLS} FROM job_postings WHERE status='open'`);
  for (const r of rows) {
    if (r.updated_at > loadedAt) loadedAt = r.updated_at;
    if (r.status !== "open") jobs.delete(r.id); else jobs.set(r.id, toI(r));
  }
  dirty = false;
  return jobs;
}
export function getIJob(id: string): IJob | undefined { return openJobs().get(id); }
/** Drop everything (tests reset the database between cases). */
export function resetIndex() { jobs.clear(); loadedAt = ""; dirty = true; }

/** Places that have at least one open job, with counts (spec 01 §3.3 location search). */
export function placeIndex(): { token: string; label: string; region: string | null; country: string | null; kind: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const j of openJobs().values()) for (const t of j.loc) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts.entries()].map(([token, count]) => ({ token, count, ...tokenLabel(token) }));
}
