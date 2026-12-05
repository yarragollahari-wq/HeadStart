import { z } from "zod";
import { all } from "../../lib/db.ts";
import { expandRoles, groupOf } from "./taxonomy.ts";
import { eduRank } from "./enrich.ts";
import { normalizeLocationToken } from "./locations.ts";
import type { IJob } from "./store.ts";

/** BoardQuery — the canonical filter state (spec 01 §4.2). */
export const SENIORITY = ["intern", "entry", "mid", "senior", "staff", "principal", "director", "executive"] as const;
export const REMOTE = ["remote", "hybrid", "onsite"] as const;
export const EMPLOYMENT = ["full_time", "part_time", "contract", "internship", "temporary"] as const;
export const EDUCATION = ["none", "high_school", "associate", "bachelor", "master", "doctorate"] as const;
export const REQUIRE_DIMS = ["workplace", "job_type", "level", "location", "industry", "salary", "education", "experience", "date"] as const;
export const SORTS = ["match", "score", "newest", "salary"] as const;
export const MATCH_STATUS = ["seen", "saved", "dismissed", "tailored", "applied"] as const;
export const MAX_AGE = 90;
export const AGE_OPTIONS = [1, 3, 7, 14, 30, 90];
export const PAGE_SIZE = 30;

export type BoardQuery = {
  q: string; exclude_q: string; country: string[]; location: string[]; remote: string[]; seniority: string[];
  family: string[]; role_group: string[]; role: string[]; role_family_group: string[]; employment_type: string[]; industry: string[];
  education_max: string | null; max_years: number | null; sponsorship: boolean; hide_clearance: boolean; require_stated: string[];
  company: string[]; exclude_company: string[]; salary_min_minor: number | null; max_age_days: number | null; max_age_hours: number | null;
  source: string[]; status: string | null; sort: string;
  /** Session-only: a lane's minimum band bar (score floor) while its chip is active. */
  min_score?: number | null;
};
export const DEFAULT_QUERY: BoardQuery = {
  q: "", exclude_q: "", country: [], location: [], remote: [], seniority: [], family: [], role_group: [], role: [], role_family_group: [],
  employment_type: [], industry: [], education_max: null, max_years: null, sponsorship: false, hide_clearance: false, require_stated: [],
  company: [], exclude_company: [], salary_min_minor: null, max_age_days: null, max_age_hours: null, source: [], status: null, sort: "match",
};
/** Keys saved to settings.filters (q, status, sort are session-only). */
export const PERSISTED = ["location", "exclude_q", "country", "remote", "seniority", "family", "role_group", "role", "role_family_group", "employment_type", "industry", "education_max", "max_years", "sponsorship", "hide_clearance", "require_stated", "company", "exclude_company", "salary_min_minor", "max_age_days", "source"] as const;
export const ROLE_KEYS = ["role", "role_family_group", "role_group", "family"] as const;
const ARRAY_KEYS = ["country", "location", "remote", "seniority", "family", "role_group", "role", "role_family_group", "employment_type", "industry", "company", "exclude_company", "require_stated", "source"] as const;

/** Partial-query schema used for settings.filters and API bodies. Unknown enum values are dropped, not fatal. */
const arr = (vals?: readonly string[]) => z.array(z.string().max(160)).max(100).transform((a) => [...new Set(a.map((x) => x.trim()).filter(Boolean))].filter((x) => !vals || vals.includes(x)));
export const PartialQuery = z.object({
  q: z.string().max(200), exclude_q: z.string().max(200),
  country: arr().transform((a) => a.map((x) => x.toLowerCase()).filter((x) => /^[a-z]{2}$/.test(x))), location: arr().transform((a) => a.map((x) => x.toLowerCase())),
  remote: arr(REMOTE), seniority: arr(SENIORITY), family: arr(), role_group: arr(),
  role: arr().transform((a) => a.filter((x) => /^\d{2}-\d{2}-\d{2}$/.test(x))), role_family_group: arr().transform((a) => a.filter((x) => /^\d{2}(-\d{2})?$/.test(x))),
  employment_type: arr(EMPLOYMENT), industry: arr().transform((a) => a.map((x) => x.toLowerCase())), company: arr(), exclude_company: arr(), require_stated: arr(REQUIRE_DIMS), source: arr(),
  education_max: z.enum(EDUCATION).nullable(), max_years: z.number().int().min(0).max(50).nullable(),
  sponsorship: z.boolean(), hide_clearance: z.boolean(), salary_min_minor: z.number().int().min(0).nullable(), min_score: z.number().int().min(0).max(100).nullable(),
  max_age_days: z.number().int().min(1).max(MAX_AGE).nullable(), max_age_hours: z.number().int().min(1).max(72).nullable(),
  status: z.enum(MATCH_STATUS).nullable(), sort: z.enum(SORTS),
}).partial();

/** URL params (repeated keys for arrays, spec 01 §6.1) → BoardQuery. Tolerant: bad values are ignored. */
export function queryFromParams(qs: Record<string, string[]>): BoardQuery {
  const q: any = { ...DEFAULT_QUERY };
  const one = (k: string) => qs[k]?.[qs[k]!.length - 1];
  const raw: any = {};
  for (const k of ARRAY_KEYS) if (qs[k]) raw[k] = qs[k]!.flatMap((v) => (k === "company" || k === "exclude_company" ? [v] : v.split(","))).filter(Boolean);
  for (const k of ["q", "exclude_q"]) if (one(k) != null) raw[k] = one(k)!.slice(0, 200);
  for (const k of ["education_max", "status", "sort"]) if (one(k)) raw[k] = one(k);
  for (const k of ["max_years", "salary_min_minor", "max_age_days", "max_age_hours", "min_score"]) if (one(k) != null && one(k) !== "") raw[k] = Number(one(k));
  for (const k of ["sponsorship", "hide_clearance"]) if (one(k)) raw[k] = one(k) === "true" || one(k) === "1";
  for (const [k, v] of Object.entries(raw)) {
    const r = (PartialQuery.shape as any)[k].safeParse(v);
    if (r.success) q[k] = r.data;
  }
  return normalizeQuery(q);
}
export function normalizeQuery(q: BoardQuery): BoardQuery {
  const out = { ...DEFAULT_QUERY, ...q };
  out.location = [...new Set(out.location.flatMap(normalizeLocationToken))];
  if (out.max_age_days != null) out.max_age_days = Math.min(MAX_AGE, Math.max(1, Math.round(out.max_age_days)));
  // Legacy role_group values that are group ids are treated as role_family_group.
  const legacy = out.role_group.filter((g) => /^\d{2}-\d{2}$/.test(g));
  if (legacy.length) out.role_family_group = [...new Set([...out.role_family_group, ...legacy])];
  return out;
}
export const hasRoles = (q: Partial<BoardQuery>) => ROLE_KEYS.some((k) => (q[k] as string[] | undefined)?.length);
/** Settings "targeted" (spec 01 §6.9). */
export const isTargeted = (q: BoardQuery) => [q.role, q.role_family_group, q.family, q.role_group, q.location, q.country, q.seniority].some((a) => a.length > 0);

/** Diff of persisted keys between two queries (spec 01 §6.3 P8); null when nothing changed. */
export function queryDiff(base: BoardQuery, next: BoardQuery): Partial<BoardQuery> | null {
  const out: any = {};
  const normArr = (k: string, a: string[]) => [...a].map((x) => (k === "location" || k === "role_group" || k === "family" ? x.toLowerCase() : x)).sort();
  for (const k of PERSISTED) {
    const a: any = base[k], b: any = next[k];
    if (Array.isArray(a) || Array.isArray(b)) { if (JSON.stringify(normArr(k, a ?? [])) !== JSON.stringify(normArr(k, b ?? []))) out[k] = b; }
    else if (typeof a === "string" || typeof b === "string") { if ((a ?? "").trim() !== (b ?? "").trim()) out[k] = b; }
    else if (k === "max_age_days") { if ((a ?? MAX_AGE) !== (b ?? MAX_AGE)) out[k] = b; }
    else if (a !== b) out[k] = b;
  }
  return Object.keys(out).length ? out : null;
}
/** Active filter count (spec 01 §6.4): persisted keys except roles. */
export function activeFilterCount(q: BoardQuery): number {
  let n = 0;
  for (const k of PERSISTED) {
    if ((ROLE_KEYS as readonly string[]).includes(k)) continue;
    const v: any = q[k];
    if (Array.isArray(v)) n += v.length;
    else if (k === "max_age_days") n += v != null && v < MAX_AGE ? 1 : 0;
    else if (typeof v === "string") n += v.trim() ? 1 : 0;
    else if (typeof v === "boolean") n += v ? 1 : 0;
    else if (v != null) n += 1;
  }
  return n;
}

// ---------- Evaluation ----------
export type ExactDim = "location" | "workplace" | "level" | "role" | "job_type" | "industry" | "experience" | "education" | "sponsorship" | "clearance" | "salary";
/** Always-on rules from settings (spec 01 §6.2): blocklist, disabled work styles, explicit no-sponsorship. */
export type Rules = { blocklist: Set<string>; disabledStyles: Set<string>; hideNoSponsorship: boolean };
export type Compiled = {
  q: BoardQuery; roleSet: Set<string>; roleGroups: Set<string>; loc: Set<string>; companies: Set<string>; excluded: Set<string>;
  qIds: Set<string> | null; excludeIds: Set<string> | null; minTime: number | null; req: Set<string>; eduMax: number | null; industries: Set<string>;
};
function ftsIds(text: string, mode: "all" | "any"): Set<string> | null {
  const words = text.toLowerCase().split(/[\s,]+/).map((w) => w.replace(/["*^():]/g, "").trim()).filter((w) => w.length >= 1).slice(0, 12);
  if (!words.length) return null;
  const expr = words.map((w) => `"${w.replace(/"/g, "")}"`).join(mode === "all" ? " AND " : " OR ");
  try { return new Set(all<{ job_id: string }>("SELECT job_id FROM job_fts WHERE job_fts MATCH ?", expr).map((r) => r.job_id)); }
  catch { return new Set(); }
}
export function compile(q: BoardQuery, rules: Rules, nowMs = Date.now()): Compiled {
  const roleSet = expandRoles(q.role, q.role_family_group);
  const ageMs = q.max_age_hours ? q.max_age_hours * 3_600_000 : q.max_age_days && q.max_age_days < MAX_AGE ? q.max_age_days * 86_400_000 : null;
  return {
    q, roleSet, roleGroups: new Set([...roleSet].map(groupOf)), loc: new Set(q.location.concat(q.country)),
    companies: new Set(q.company.map((c) => c.toLowerCase())), excluded: new Set([...q.exclude_company.map((c) => c.toLowerCase()), ...rules.blocklist]),
    qIds: q.q.trim() ? ftsIds(q.q, "all") : null, excludeIds: q.exclude_q.trim() ? ftsIds(q.exclude_q, "any") : null,
    minTime: ageMs ? nowMs - ageMs : null, req: new Set(q.require_stated), eduMax: q.education_max ? eduRank(q.education_max) : null,
    industries: new Set(q.industry),
  };
}
export const effectiveType = (j: IJob) => j.employment_type ?? j.employment_type_enriched;

/** Does the job pass every filter? `skip` leaves one dimension out (facet counts). */
export function passes(j: IJob, c: Compiled, rules: Rules, skip?: string): boolean {
  const q = c.q; const req = c.req;
  if (c.excluded.has(j.companyLower)) return false;
  if (rules.disabledStyles.size && rules.disabledStyles.has(j.remote_mode)) return false;
  if (rules.hideNoSponsorship && j.offers_sponsorship === false) return false;
  if (skip !== "company" && c.companies.size && !c.companies.has(j.companyLower)) return false;
  if (c.qIds && !c.qIds.has(j.id)) return false;
  if (c.excludeIds && c.excludeIds.has(j.id)) return false;
  if (skip !== "family" && c.roleSet.size) { if (!j.role_id || !(c.roleSet.has(j.role_id) || c.roleGroups.has(groupOf(j.role_id)))) return false; }
  if (skip !== "seniority" && q.seniority.length) { if (j.seniority ? !q.seniority.includes(j.seniority) : req.has("level")) return false; }
  if (skip !== "remote" && q.remote.length) { if (j.remote_mode !== "unknown" ? !q.remote.includes(j.remote_mode) : req.has("workplace")) return false; }
  else if (req.has("workplace") && j.remote_mode === "unknown") return false;
  if (skip !== "country" && (c.loc.size)) {
    if (j.loc.size === 0 && j.remote_mode !== "remote") { if (req.has("location")) return false; }
    else if (j.remote_mode !== "remote" && ![...c.loc].some((t) => j.loc.has(t))) return false;
  } else if (req.has("location") && j.loc.size === 0 && j.remote_mode !== "remote") return false;
  const et = effectiveType(j);
  if (skip !== "employment_type" && q.employment_type.length) { if (et ? !q.employment_type.includes(et) : req.has("job_type")) return false; }
  if (skip !== "industry" && c.industries.size) { if (j.industry ? !c.industries.has(j.industry) : req.has("industry")) return false; }
  if (skip !== "education" && c.eduMax != null) { if (j.education_level ? eduRank(j.education_level) > c.eduMax : req.has("education")) return false; }
  if (q.max_years != null) { if (j.years_min != null ? j.years_min > q.max_years : req.has("experience")) return false; }
  if (q.sponsorship && j.offers_sponsorship !== true) return false;
  if (q.hide_clearance && j.requires_clearance) return false;
  if (q.salary_min_minor != null) { if (j.annual_usd != null ? j.annual_usd < q.salary_min_minor : req.has("salary")) return false; }
  else if (req.has("salary") && j.annual_usd == null) return false;
  if (req.has("date") && !j.dated) return false;
  if (c.minTime != null && j.time_ms < c.minTime) return false;
  if (skip !== "source" && q.source.length && !q.source.includes(j.ats_vendor)) return false;
  return true;
}

/** Which set filters the job meets with a stated value (spec 01 §4.3 match_exact; sort "match"). */
export function exactHits(j: IJob, c: Compiled): Record<ExactDim, boolean> {
  const q = c.q; const et = effectiveType(j);
  return {
    location: c.loc.size > 0 && [...c.loc].some((t) => j.loc.has(t)),
    workplace: q.remote.length > 0 && q.remote.includes(j.remote_mode),
    level: q.seniority.length > 0 && !!j.seniority && q.seniority.includes(j.seniority),
    role: c.roleSet.size > 0 && !!j.role_id && c.roleSet.has(j.role_id),
    job_type: q.employment_type.length > 0 && !!et && q.employment_type.includes(et),
    industry: c.industries.size > 0 && !!j.industry && c.industries.has(j.industry),
    experience: q.max_years != null && j.years_min != null && j.years_min <= q.max_years,
    education: c.eduMax != null && !!j.education_level && eduRank(j.education_level) <= c.eduMax,
    sponsorship: q.sponsorship && j.offers_sponsorship === true,
    clearance: q.hide_clearance && !j.requires_clearance,
    salary: q.salary_min_minor != null && j.annual_usd != null && j.annual_usd >= q.salary_min_minor,
  };
}
export const FACET_DIMS = ["remote", "seniority", "employment_type", "industry", "company", "country", "family", "education", "source"] as const;
export function facetValue(j: IJob, dim: string): string[] {
  switch (dim) {
    case "remote": return j.remote_mode !== "unknown" ? [j.remote_mode] : [];
    case "seniority": return j.seniority ? [j.seniority] : [];
    case "employment_type": { const t = effectiveType(j); return t ? [t] : []; }
    case "industry": return j.industry ? [j.industry] : [];
    case "company": return [j.company_name];
    case "country": return [...j.loc].filter((t) => /^[a-z]{2}$/.test(t));
    case "family": return j.role_id ? [groupOf(j.role_id)] : [];
    case "education": return j.education_level ? [j.education_level] : [];
    case "source": return [j.ats_vendor];
  }
  return [];
}
