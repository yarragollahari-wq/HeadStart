import { z } from "zod";
import type { Tool } from "../../lib/ai/agent.ts";
import { CATALOG, GROUPS, ROLES, nameMatches, classifyTitle, groupOf, roleName, INDUSTRIES } from "./taxonomy.ts";
import { DEFAULT_QUERY, EDUCATION, EMPLOYMENT, MAX_AGE, REMOTE, REQUIRE_DIMS, SENIORITY, SORTS, hasRoles, normalizeQuery, queryDiff, type BoardQuery } from "./query.ts";
import { placeIndex, openJobs } from "./store.ts";
import { normalizeLocationToken } from "./locations.ts";
import { parseSalary, annualUsdMinor, FX_USD } from "./enrich.ts";
import { evaluate, card, jobDetail } from "./matching.ts";
import { getSettings, settingsToQuery, patchSettings } from "./settings.ts";

/** Job search agent (spec 01 §3.9): six tools that read the catalog and drive the board's BoardQuery. */
const CLEARABLE = ["role", "role_family_group", "q", "seniority", "location", "country", "remote", "employment_type", "max_age_days", "industry", "company", "exclude_company", "exclude_q", "education_max", "max_years", "sponsorship", "hide_clearance", "salary_min_minor", "require_stated"] as const;
export const ApplyFiltersSchema = z.object({
  clear: z.array(z.enum(CLEARABLE)).max(20).optional().describe('Dimensions to remove entirely ("any level" → ["seniority"], "drop the location" → ["location"], "sponsorship not needed" → ["sponsorship"]). The ONLY way to clear; empty values are ignored.'),
  role: z.array(z.string().regex(/^\d{2}-\d{2}-\d{2}$/)).max(80).optional().describe('Single role ids ("CC-GG-RR") from the catalog in your context. Together with role_family_group this REPLACES the role set. The floor: never leave the user with no role.'),
  role_family_group: z.array(z.string().regex(/^\d{2}-\d{2}$/)).max(80).optional().describe('Whole role-group ids ("CC-GG"), ORed with `role`. Prefer whole groups when the ask is broad. A category is all of its groups.'),
  exclude_role: z.array(z.string().regex(/^\d{2}-\d{2}-\d{2}$/)).max(80).optional().describe("Roles to LEAVE OUT of the groups you pass. A group with an excluded role is expanded to its other roles."),
  q: z.string().max(200).optional().describe('Keywords the title or description must mention, e.g. "react node". Use for tools, domains and titles the catalog does not know. "" clears.'),
  location: z.array(z.string().min(1).max(80)).max(20).optional().describe('Location tokens from resolveFilters (a city, state or country token). Not "remote" — that is `remote`.'),
  country: z.array(z.string().regex(/^[a-zA-Z]{2}$/)).max(20).optional().describe("ISO-2 country codes; rarely needed, prefer `location`."),
  remote: z.array(z.enum(REMOTE)).max(3).optional().describe("Work style. [] = any."),
  seniority: z.array(z.enum(SENIORITY)).max(8).optional().describe('"freshers" = ["entry","intern"].'),
  employment_type: z.array(z.enum(EMPLOYMENT)).max(5).optional(),
  industry: z.array(z.string().min(1).max(60)).max(30).optional().describe("Industry slugs from resolveFilters."),
  company: z.array(z.string().min(1).max(120)).max(50).optional().describe("ONLY these companies, exact names from resolveFilters."),
  exclude_company: z.array(z.string().min(1).max(120)).max(50).optional().describe("Hide these companies."),
  exclude_q: z.string().max(200).optional().describe('Words that must NOT appear (space-separated, any of them hides the job). "" clears.'),
  education_max: z.enum(EDUCATION).nullable().optional().describe("The HIGHEST degree the user holds: hides jobs requiring more. null clears."),
  max_years: z.number().int().min(0).max(50).nullable().optional().describe('Hide jobs asking for MORE than this many years. "freshers" / "no experience" → 0.'),
  sponsorship: z.boolean().optional().describe("true = only jobs that say they sponsor visas."),
  hide_clearance: z.boolean().optional(),
  salary_min_minor: z.number().int().min(0).nullable().optional().describe("Annual USD floor in MINOR units (cents) — take `annual_usd_minor` from resolveFilters."),
  max_age_days: z.number().int().min(1).max(90).optional().describe("Posted within N days (1-90). 90 = any time."),
  require_stated: z.array(z.enum(REQUIRE_DIMS)).optional().describe('Dimensions where jobs that do NOT state a value are HIDDEN. Default hides nothing. "only jobs that list pay" → ["salary"].'),
  sort: z.enum(SORTS).optional().describe('"match" (default) = exact filter hits first; "newest" when asked for the latest.'),
});
export const ResolveFiltersSchema = z.object({
  roles: z.array(z.string().max(120)).max(10).optional().describe("Role or title phrases from the ask, e.g. ['frontend developer','ml']"),
  places: z.array(z.string().max(80)).max(10).optional().describe("Cities, states, countries or regions"),
  companies: z.array(z.string().max(120)).max(10).optional(),
  industries: z.array(z.string().max(60)).max(10).optional(),
  pay: z.string().max(80).optional().describe('Pay floor as said, e.g. "120k", "$60/hr", "£50,000"'),
});

export type TurnState = { query: BoardQuery; userId: string };
const bucketOf = (n: number) => (n === 0 ? "none" : n <= 5 ? "few" : n <= 30 ? "some" : "many");

export function resolveFilters(args: z.output<typeof ResolveFiltersSchema>) {
  const roles = (args.roles ?? []).map((text) => {
    const groups = [...GROUPS.values()].filter((g) => nameMatches(g.group_name, text)).slice(0, 4).map((g) => ({ id: g.group_id, name: g.group_name }));
    const byName = [...ROLES.values()].filter((r) => nameMatches(r.role_name, text)).slice(0, 6).map((r) => ({ id: r.role_id, name: r.role_name }));
    const cls = classifyTitle(text);
    const rs = cls && !byName.some((r) => r.id === cls) ? [{ id: cls, name: roleName(cls) }, ...byName] : byName;
    const cats = CATALOG.filter((c) => nameMatches(c.category_name, text)).flatMap((c) => c.groups.map((g) => ({ id: g.group_id, name: g.group_name })));
    return { text, groups: [...groups, ...cats.filter((c) => !groups.some((g) => g.id === c.id))].slice(0, 8), roles: rs.slice(0, 6) };
  });
  const places = placeIndex();
  const locations = (args.places ?? []).map((text) => {
    const toks = new Set(normalizeLocationToken(text));
    const hits = places.filter((p) => toks.has(p.token) || nameMatches(p.label, text)).sort((a, b) => (toks.has(b.token) ? 1 : 0) - (toks.has(a.token) ? 1 : 0) || b.count - a.count).slice(0, 5);
    return { text, locations: hits.map((p) => ({ label: p.label, region: p.region ?? p.country, token: p.token })) };
  });
  const names = [...new Set([...openJobs().values()].map((j) => j.company_name))];
  const companies = (args.companies ?? []).map((text) => {
    const t = text.toLowerCase().trim();
    const exact = names.filter((n) => n.toLowerCase() === t);
    return { text, companies: (exact.length ? exact : names.filter((n) => n.toLowerCase().startsWith(t) || nameMatches(n, text))).slice(0, 5) };
  });
  const industries = (args.industries ?? []).map((text) => ({ text, industries: Object.entries(INDUSTRIES).filter(([slug, label]) => slug === text.toLowerCase() || nameMatches(label, text) || nameMatches(slug.replace(/-/g, " "), text)).map(([slug]) => slug).slice(0, 4) }));
  let salary: any = null;
  if (args.pay) {
    const raw = args.pay.trim();
    const withCur = /[$£€₹]|\b[A-Z]{3}\b/.test(raw) ? raw : `$${raw}`;
    const s = parseSalary(`salary ${withCur}`) ?? parseSalary(`salary $${raw.replace(/[^0-9.k]/gi, "")}`);
    if (s) {
      const amount = (s.min ?? s.max ?? 0) / 100;
      const supported = !!FX_USD[s.currency];
      salary = { amount, currency: s.currency, interval: s.interval, supported, annual_usd_minor: supported ? annualUsdMinor({ min: s.min, max: null, currency: s.currency, interval: s.interval }) : null };
    } else salary = { amount: null, currency: null, interval: null, supported: false, annual_usd_minor: null };
  }
  return { ok: true, roles, locations, companies, industries, salary };
}

export function applyFilters(st: TurnState, args: z.output<typeof ApplyFiltersSchema>) {
  const prev = st.query; const next: any = { ...prev };
  for (const k of args.clear ?? []) next[k] = k === "max_age_days" ? MAX_AGE : (DEFAULT_QUERY as any)[k];
  if (args.role || args.role_family_group) {
    const ex = new Set(args.exclude_role ?? []);
    let groups = [...(args.role_family_group ?? [])]; let roles = [...(args.role ?? [])];
    for (const g of [...groups]) if ([...ex].some((r) => groupOf(r) === g)) { groups = groups.filter((x) => x !== g); roles.push(...(GROUPS.get(g)?.roles ?? []).map((r) => r.role_id).filter((r) => !ex.has(r))); }
    next.role = [...new Set(roles.filter((r) => ROLES.has(r) && !ex.has(r)))]; next.role_family_group = [...new Set(groups.filter((g) => GROUPS.has(g)))];
  } else if (args.exclude_role?.length) next.role = prev.role.filter((r) => !args.exclude_role!.includes(r));
  const set = (k: string, v: unknown) => { if (v !== undefined) next[k] = v; };
  set("q", args.q); set("exclude_q", args.exclude_q);
  if (args.location?.length) next.location = args.location.flatMap(normalizeLocationToken);
  if (args.country?.length) next.country = args.country.map((c) => c.toLowerCase());
  for (const k of ["remote", "seniority", "employment_type", "industry", "company", "exclude_company", "require_stated"] as const) if (args[k] && (args[k] as unknown[]).length) next[k] = args[k];
  for (const k of ["education_max", "max_years", "salary_min_minor", "max_age_days", "sort", "sponsorship", "hide_clearance"] as const) set(k, args[k]);
  // An explicit empty array for work style means "any".
  if (args.remote && !args.remote.length) next.remote = [];
  let kept = false;
  if (!hasRoles(next) && hasRoles(prev)) { next.role = prev.role; next.role_family_group = prev.role_family_group; kept = true; }
  const query = normalizeQuery(next);
  const changes: { dim: string; from: unknown; to: unknown }[] = [];
  for (const k of [...CLEARABLE, "sort"] as const) {
    const a = (prev as any)[k], b = (query as any)[k];
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) changes.push({ dim: k, from: a ?? null, to: b ?? null });
  }
  st.query = query;
  const total = evaluate(st.userId, query).rows.length;
  return { ok: true, query, changes, bucket: bucketOf(total), total, ...(kept ? { kept_roles: true } : {}) };
}
export function showJobs(st: TurnState, args: { offset?: number; limit?: number }) {
  const rows = evaluate(st.userId, st.query).rows;
  const off = args.offset ?? 0; const lim = Math.min(5, args.limit ?? 3);
  return { ok: true, total: rows.length, jobs: rows.slice(off, off + lim).map(card) };
}
export function explainJob(st: TurnState, args: { job_id: string }) {
  const d = jobDetail(st.userId, args.job_id, st.query);
  if (!d) return { ok: false, message: "No such job" };
  const j = d.job;
  return { ok: true, job: { title: j.title, company: j.company_name, locations: j.locations.map((l: any) => l.raw), remote_mode: j.remote_mode, seniority: j.seniority, years_min: j.years_min, salary: j.salary_min_minor || j.salary_max_minor ? { min: j.salary_min_minor, max: j.salary_max_minor, currency: j.salary_currency, interval: j.salary_interval } : null, skills_required: j.skills_required, skills_preferred: j.skills_preferred, description: String(j.jd_text ?? "").slice(0, 3500) }, why: { passed: d.why.passed, score: d.why.score, band: d.why.band, factors: d.why.breakdown.factors.map((f: any) => ({ label: f.label, points: f.points, max: f.max, status: f.status, detail: f.detail })), filters: d.why.filters } };
}
export function roleAvailability(st: TurnState, args: { role_ids?: string[]; group_ids?: string[] }) {
  const groups = new Set<string>([...(args.group_ids ?? []), ...(args.role_ids ?? []).map(groupOf), ...st.query.role.map(groupOf), ...st.query.role_family_group.filter((g) => g.length === 5)]);
  const q = { ...st.query, role: [], role_family_group: [] };
  const counts = new Map<string, number>();
  for (const r of evaluate(st.userId, q).rows) if (r.j.role_id) counts.set(r.j.role_id, (counts.get(r.j.role_id) ?? 0) + 1);
  const sel = new Set([...st.query.role, ...st.query.role_family_group.flatMap((g) => (GROUPS.get(g)?.roles ?? []).map((r) => r.role_id))]);
  return { ok: true, groups: [...groups].filter((g) => GROUPS.has(g)).map((g) => ({ id: g, name: GROUPS.get(g)!.group_name, roles: GROUPS.get(g)!.roles.map((r) => ({ id: r.role_id, name: r.role_name, count: counts.get(r.role_id) ?? 0, selected: sel.has(r.role_id) })) })) };
}
export function savePreferences(st: TurnState) {
  const s = getSettings(st.userId);
  const diff = queryDiff(settingsToQuery(s), st.query);
  if (!diff) return { ok: false, message: "No search to save yet" };
  const r = patchSettings(st.userId, { filters: diff as any });
  return r.status === false ? { ok: false, message: r.message } : { ok: true, saved: Object.keys(diff) };
}

export function agentTools(st: TurnState): Tool[] {
  return [
    { name: "resolveFilters", description: "Turn free text from the ask into catalog role/group ids, location tokens (only places with live jobs), exact company names, industry slugs and a pay floor. Call this before applyFilters for anything the user named.", schema: ResolveFiltersSchema, run: (a) => resolveFilters(a) },
    { name: "applyFilters", description: "Set board filters. Only the dimensions you pass change; use `clear` to remove one. Returns the new query, the changes and a match bucket (none/few/some/many).", schema: ApplyFiltersSchema, run: (a) => applyFilters(st, a) },
    { name: "showJobs", description: "Show the leading jobs for the current board query (best match first, 3 at a time; pass offset for the next 3).", schema: z.object({ offset: z.number().int().min(0).max(200).optional(), limit: z.number().int().min(1).max(5).optional() }), run: (a) => showJobs(st, a) },
    { name: "explainJob", description: "Read one posting and its match breakdown so you can explain why it fits or not.", schema: z.object({ job_id: z.string().min(3).max(60) }), run: (a) => explainJob(st, a) },
    { name: "roleAvailability", description: "Check which related roles (same groups as the current or given roles) have live jobs, to suggest widening the role set.", schema: z.object({ role_ids: z.array(z.string()).max(20).optional(), group_ids: z.array(z.string()).max(20).optional() }), run: (a) => roleAvailability(st, a) },
    { name: "savePreferences", description: "Save the current board filters as the user's Job preferences. ONLY when the user explicitly asks to save.", schema: z.object({}), run: () => savePreferences(st) },
  ];
}

const CATALOG_TEXT = CATALOG.map((c) => `${c.category_id} ${c.category_name}\n${c.groups.map((g) => `  ${g.group_id} ${g.group_name}: ${g.roles.map((r) => `${r.role_id} ${r.role_name}`).join("; ")}`).join("\n")}`).join("\n");
export function systemPrompt(st: TurnState): string {
  const s = getSettings(st.userId);
  const pref = settingsToQuery(s);
  return `You are the job search agent on a job board. You set every filter on the board from what the user says: role, place, level, pay, work style, how recent. Today is ${new Date().toISOString().slice(0, 10)}.
How to work:
1. Call resolveFilters for every role, place, company, industry or pay the user names (one call, all at once).
2. Call applyFilters with ids/tokens from that result. Only pass dimensions the user asked to change. Never leave the user with no role — the board always keeps at least one.
   Skills ("using Go", "React") are not a filter: the match score already ranks by them, so don't put them in q. Use q only when the user asks for a literal word or phrase. Remote jobs pass any location; for a place the user must be near, also set remote to the work styles they accept.
3. Call showJobs to show the top 3.
4. If applyFilters returns bucket "none", widen ONE filter at a time (date range first, then level, then work style, then related roles via roleAvailability) and say exactly what you widened. Never widen silently.
5. Only call savePreferences when the user explicitly asks to save these as their preferences.
6. Reply in 1-3 short sentences. Do not list jobs in text — the cards show them. Never invent jobs, companies or facts.

Role catalog (category, group: roles):
${CATALOG_TEXT}

Current board query: ${JSON.stringify(compact(st.query))}
Saved job preferences: ${JSON.stringify(compact(pref))}; profile skills: ${s.profile_skills.slice(0, 15).join(", ") || "none"}.`;
}
const compact = (q: BoardQuery) => Object.fromEntries(Object.entries(q).filter(([, v]) => (Array.isArray(v) ? v.length : v !== null && v !== "" && v !== false)));
/** First-message placeholder and three suggestions (spec 01 §6.14). */
export function suggestions(userId: string) {
  const s = getSettings(userId); const q = settingsToQuery(s);
  const names = [...q.role, ...q.role_family_group].slice(0, 6).map(roleName).sort((a, b) => a.length - b.length);
  const role = names[0]?.replace(/ Engineer$/, " engineer"); const role2 = names[1];
  const loc = s.locations[0]?.label ?? null;
  const place = loc && loc.length === 2 ? loc.toUpperCase() : loc;
  const lvl = q.seniority[0]; const level = lvl === "entry" ? "Entry-level" : lvl ? lvl.charAt(0).toUpperCase() + lvl.slice(1) : null;
  const sk = s.profile_skills.slice(0, 2).map((x) => (x.length <= 3 ? x.toUpperCase() : x.charAt(0).toUpperCase() + x.slice(1)));
  const out: string[] = [];
  if (role) { out.push(place ? `${role} roles in ${place} posted this week` : `Remote ${role} roles posted this week`); out.push(`${level ?? "Senior"} ${role2 ?? role} jobs that list the pay`); }
  else { out.push(place ? `Jobs in ${place} posted this week` : "Remote jobs posted this week"); out.push("Entry-level jobs that list the pay"); }
  out.push(sk.length === 2 ? `Remote roles using ${sk[0]} and ${sk[1]}` : sk.length === 1 ? `Remote roles using ${sk[0]}` : role && place ? `Hybrid ${role} roles near ${place}` : "Full-time only, hybrid or on-site, no contract roles");
  return { personalised: !!(role || place || sk.length), suggestions: out, placeholder: role ? `e.g. ${role} roles in ${place ?? "London"}` : `e.g. junior developer roles in ${place ?? "Toronto"}` };
}
