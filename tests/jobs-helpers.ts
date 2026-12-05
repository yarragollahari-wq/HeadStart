/** Test helpers for the jobs area. Import after ./helpers.ts. No network: boards are served from memory. */
import { setHttp } from "../server/areas/jobs/vendors.ts";
import { seedSources, runIngestPass } from "../server/areas/jobs/ingest.ts";
import { get } from "../server/lib/db.ts";
import type { IJob } from "../server/areas/jobs/store.ts";
import { skillKey } from "../server/areas/jobs/skills.ts";

process.env.JOBS_LLM_ENRICH = "0";
export const boards: Record<string, { status?: number; etag?: string; body?: any }> = {};
export const requests: string[] = [];
setHttp(async (url, init = {}) => {
  requests.push(url);
  const m = url.match(/boards-api\.greenhouse\.io\/v1\/boards\/([^/?]+)\/jobs(?:\/(\d+))?/);
  const b = m ? boards[m[1]!] : undefined;
  if (!b) return { status: 404, headers: new Headers(), body: null };
  if (m![2]) { const j = b.body?.jobs?.find((x: any) => String(x.id) === m![2]); return j ? { status: 200, headers: new Headers(), body: j } : { status: 404, headers: new Headers(), body: null }; }
  if (b.status && b.status !== 200) return { status: b.status, headers: new Headers(), body: null };
  const etag = b.etag ?? `"${JSON.stringify(b.body).length}"`;
  if (init.headers?.["if-none-match"] === etag) return { status: 304, headers: new Headers({ etag }), body: null };
  return { status: 200, headers: new Headers({ etag }), body: b.body };
});
const days = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
export function gh(id: number, title: string, location: string, html: string, o: { postedDaysAgo?: number; pay?: [number, number]; dept?: string } = {}) {
  return {
    id, title, location: { name: location }, absolute_url: `https://job-boards.greenhouse.io/x/jobs/${id}`, content: html, first_published: o.postedDaysAgo == null ? null : days(o.postedDaysAgo),
    departments: o.dept ? [{ name: o.dept }] : [], metadata: [], ...(o.pay ? { pay_input_ranges: [{ min_cents: o.pay[0] * 100, max_cents: o.pay[1] * 100, currency_type: "USD" }] } : {}),
  };
}
let n = 0;
/** Register a fake Greenhouse board and ingest it once. Returns the source id. */
export async function board(token: string, jobs: any[], o: { name?: string; domain?: string; industry?: string } = {}) {
  boards[token] = { body: { jobs } };
  seedSources([{ vendor: "greenhouse", token, name: o.name ?? `Co ${token}`, domain: o.domain ?? `${token}.example`, industry: o.industry ?? "software" }]);
  const src = get<{ id: string }>("SELECT id FROM job_sources WHERE vendor='greenhouse' AND token=?", token)!;
  const stats = await runIngestPass({ sourceIds: [src.id] });
  n++;
  return { sourceId: src.id, stats };
}
export const jobIdOf = (sourceId: string, externalId: number | string) => get<{ job_id: string }>("SELECT job_id FROM job_sightings WHERE source_id=? AND external_id=?", sourceId, String(externalId))?.job_id;

/** A compact in-memory job for pure scoring/filter tests. */
export function mk(p: Partial<IJob> & { skills?: string[]; pref?: string[]; tokens?: string[] } = {}): IJob {
  const req = p.skills ?? []; const pref = p.pref ?? [];
  const t = p.time_ms ?? Date.now() - 3_600_000;
  return {
    id: p.id ?? `j${Math.random().toString(36).slice(2)}`, title: p.title ?? "Engineer", titleLower: (p.title ?? "Engineer").toLowerCase(), company_name: p.company_name ?? "Acme", companyLower: (p.company_name ?? "Acme").toLowerCase(), company_domain: "acme.example",
    locations: p.locations ?? [{ raw: "Berlin, Germany", city: "Berlin", region: null, country: "de" }], loc: new Set(p.tokens ?? ["de", "europe", "emea", "berlin-de"]), remote_mode: p.remote_mode ?? "onsite",
    salary_min_minor: null, salary_max_minor: null, salary_currency: null, salary_interval: null, annual_usd: p.annual_usd ?? null,
    posted_at: new Date(t).toISOString(), posted_at_is_relative: false, first_seen_at: new Date(t).toISOString(), time_ms: t, dated: p.dated ?? true,
    seniority: p.seniority ?? null, years_min: p.years_min ?? null, years_max: null, employment_type: p.employment_type ?? null, employment_type_enriched: null,
    education_level: p.education_level ?? null, industry: p.industry ?? null, offers_sponsorship: p.offers_sponsorship ?? null, requires_work_auth: false, requires_clearance: p.requires_clearance ?? false,
    role_id: p.role_id === undefined ? "01-02-01" : p.role_id, skills_required: req, skills_preferred: pref, reqKeys: req.map(skillKey), prefKeys: pref.map(skillKey),
    ats_vendor: p.ats_vendor ?? "greenhouse", apply_url: null, canonical_url: null, enrich_status: p.enrich_status ?? "done", jd_len: 2000,
  };
}
