import { z } from "zod";
import { get, insert, json, now, update } from "../../lib/db.ts";
import { newId } from "../../lib/util.ts";
import { getProfile, pf, entries, profileSkills, type ProfileDoc } from "../../lib/profile.ts";
import { classifyTitle } from "./taxonomy.ts";
import { normalizeLocationToken, tokenLabel } from "./locations.ts";
import { canonicalSkill, skillKey } from "./skills.ts";
import { DEFAULT_QUERY, MAX_AGE, PERSISTED, PartialQuery, normalizeQuery, hasRoles, type BoardQuery, type Rules } from "./query.ts";
import type { UserProfileCtx } from "./scoring.ts";

/** AutopilotSettings (spec 01 §4.1). */
export type Settings = {
  id: string; enabled: boolean; onboarding_step: string;
  roles: string[]; role_family_groups: string[]; role_groups: string[]; title_families: string[];
  profile_skills: string[]; use_profile_skills: boolean; seniority_levels: string[];
  locations: { raw?: string; value?: string; label?: string; token?: string }[];
  remote_ok: boolean; hybrid_ok: boolean; onsite_ok: boolean;
  salary_floor_minor: number | null; salary_currency: string;
  work_auth_countries: string[]; needs_sponsorship: boolean; hide_no_sponsorship: boolean;
  industries: string[]; company_blocklist: (string | { name?: string; raw?: string })[];
  max_job_age_days: number; min_score: number; alert_threshold: number; base_resume_id: string | null;
  digest_enabled: boolean; digest_available: boolean; digest_wave: string | null; last_filters: unknown;
  filters: Partial<BoardQuery>; derived_fields: string[]; user_overrides: string[];
  updated_at?: string;
};
export const READ_ONLY = ["id", "digest_available", "digest_wave", "last_filters", "min_score", "alert_threshold", "updated_at"] as const;
const DEFAULTS: Omit<Settings, "id"> = {
  enabled: true, onboarding_step: "preferences", roles: [], role_family_groups: [], role_groups: [], title_families: [],
  profile_skills: [], use_profile_skills: true, seniority_levels: [], locations: [], remote_ok: true, hybrid_ok: true, onsite_ok: true,
  salary_floor_minor: null, salary_currency: "USD", work_auth_countries: [], needs_sponsorship: false, hide_no_sponsorship: false,
  industries: [], company_blocklist: [], max_job_age_days: 14, min_score: 0, alert_threshold: 80, base_resume_id: null,
  digest_enabled: true, digest_available: true, digest_wave: null, last_filters: null, filters: {}, derived_fields: [], user_overrides: [],
};
const strs = (max = 200) => z.array(z.string().max(200)).max(max);
export const SettingsPatch = z.object({
  enabled: z.boolean(), onboarding_step: z.string().max(40),
  roles: strs(), role_family_groups: strs(), role_groups: strs(), title_families: strs(),
  profile_skills: strs(300), use_profile_skills: z.boolean(), seniority_levels: strs(8),
  locations: z.array(z.union([z.string().max(200), z.object({ raw: z.string().max(200).optional(), value: z.string().max(200).optional(), label: z.string().max(200).optional(), name: z.string().max(200).optional(), city: z.string().max(200).optional(), token: z.string().max(200).optional() })])).max(40),
  remote_ok: z.boolean(), hybrid_ok: z.boolean(), onsite_ok: z.boolean(),
  salary_floor_minor: z.number().int().min(0).nullable(), salary_currency: z.string().length(3),
  work_auth_countries: strs(50), needs_sponsorship: z.boolean(), hide_no_sponsorship: z.boolean(),
  industries: strs(60), company_blocklist: z.array(z.union([z.string().max(160), z.object({ name: z.string().max(160).optional(), raw: z.string().max(160).optional() })])).max(300),
  max_job_age_days: z.number().int(), base_resume_id: z.string().max(80).nullable(), digest_enabled: z.boolean(),
  filters: PartialQuery,
}).partial();

// ---------- Profile-derived defaults ----------
export function profileYears(doc: ProfileDoc): number | null {
  let months = 0; let any = false;
  for (const e of entries(doc, "work-experience")) {
    const from = parseMonth(e["from-date"]); if (from == null) continue;
    const to = /present|current|now/i.test(String(e["to-date"] ?? "")) || !e["to-date"] ? monthsNow() : parseMonth(e["to-date"]);
    if (to == null || to < from) continue;
    months += to - from; any = true;
  }
  return any ? Math.round(months / 12) : null;
}
const monthsNow = () => { const d = new Date(); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
function parseMonth(v: unknown): number | null {
  const s = String(v ?? "").trim(); if (!s) return null;
  const iso = s.match(/^(\d{4})(?:-(\d{1,2}))?/); if (iso) return Number(iso[1]) * 12 + (iso[2] ? Number(iso[2]) - 1 : 0);
  const d = Date.parse(`1 ${s}`); if (Number.isFinite(d)) { const x = new Date(d); return x.getUTCFullYear() * 12 + x.getUTCMonth(); }
  const y = s.match(/(\d{4})/); return y ? Number(y[1]) * 12 : null;
}
const LEVEL_WORDS: [RegExp, string][] = [[/intern|student/i, "intern"], [/entry|junior|fresher|graduate|0-2/i, "entry"], [/mid|intermediate|3-5|2-5/i, "mid"], [/senior|5-10|6-10|lead/i, "senior"], [/staff/i, "staff"], [/principal/i, "principal"], [/director|head/i, "director"], [/executive|vp|chief|c-level/i, "executive"]];
export function deriveFromProfile(doc: ProfileDoc): Partial<Settings> {
  const out: Partial<Settings> = {};
  const titles = [pf(doc, "personal-information", "job-title"), ...entries(doc, "work-experience").slice(0, 2).map((e) => e["job-title"])].filter(Boolean).map(String);
  const roles = [...new Set(titles.map((t) => classifyTitle(t)).filter(Boolean) as string[])];
  if (roles.length) out.roles = roles.slice(0, 3);
  const lvl = String(pf(doc, "personal-information", "experience-level") ?? "");
  const fromField = LEVEL_WORDS.find(([re]) => re.test(lvl))?.[1];
  const y = profileYears(doc);
  // A level word in the current title ("Senior Software Engineer") says more than a year count does.
  const fromTitle = titles.length ? LEVEL_WORDS.find(([re]) => re.test(titles[0]!.replace(/\b(team|tech) lead\b/i, "")))?.[1] : undefined;
  const level = fromField ?? fromTitle ?? (y == null ? null : y <= 1 ? "entry" : y <= 4 ? "mid" : y <= 8 ? "senior" : "staff");
  if (level) out.seniority_levels = [level];
  const city = pf(doc, "personal-information", "city"); const country = pf(doc, "personal-information", "country");
  const raw = [city, country].filter(Boolean).join(", ");
  if (raw) {
    const tok = normalizeLocationToken(city ? String(city) : String(country))[0];
    if (tok) out.locations = [{ raw, value: tok, label: tokenLabel(tok).label }];
  }
  return out;
}

// ---------- Read / write ----------
function rowToSettings(r: any): Settings { return { ...DEFAULTS, ...json(r.data, {}), id: r.id, updated_at: r.updated_at }; }
export function getSettingsRow(userId: string) { return get<any>("SELECT * FROM job_settings WHERE user_id=?", userId); }
/** Settings for a user, created on first read with defaults derived from the profile. */
export function getSettings(userId: string): Settings {
  const r = getSettingsRow(userId);
  if (r) return rowToSettings(r);
  const derived = deriveFromProfile(getProfile(userId));
  const data = { ...DEFAULTS, ...derived, derived_fields: Object.keys(derived) };
  const id = newId("aps"); const t = now();
  try { insert("job_settings", { id, user_id: userId, data, created_at: t, updated_at: t }); } catch { /* raced */ }
  return rowToSettings(getSettingsRow(userId));
}
export function saveSettings(userId: string, s: Settings): Settings {
  const { id: _id, updated_at: _u, ...data } = s;
  update("job_settings", { user_id: userId }, { data, updated_at: now() });
  return getSettings(userId);
}
/** PUT semantics: merge fields, merge the filters diff, track user overrides of derived fields, keep the role floor. */
export function patchSettings(userId: string, patch: z.output<typeof SettingsPatch>): { status?: false; message?: string; settings: Settings } {
  const cur = getSettings(userId);
  const next: Settings = { ...cur };
  for (const [k, v] of Object.entries(patch)) {
    if (k === "filters" || (READ_ONLY as readonly string[]).includes(k) || v === undefined) continue;
    (next as any)[k] = k === "locations" ? normLocations(v as any[]) : k === "profile_skills" ? dedupeCI((v as string[]).map(canonicalSkill)) : k === "industries" ? dedupeCI(v as string[]).map((x) => x.toLowerCase()) : k === "max_job_age_days" ? Math.min(MAX_AGE, Math.max(1, v as number)) : v;
    if (cur.derived_fields.includes(k) && !next.user_overrides.includes(k)) next.user_overrides = [...next.user_overrides, k];
  }
  if (patch.filters) {
    const f: any = { ...cur.filters };
    for (const [k, v] of Object.entries(patch.filters)) if ((PERSISTED as readonly string[]).includes(k)) f[k] = v;
    next.filters = f;
    for (const k of ["role", "role_family_group", "location", "seniority", "remote"]) if (k in patch.filters) {
      const field = k === "role" ? "roles" : k === "role_family_group" ? "role_family_groups" : k === "location" ? "locations" : k === "seniority" ? "seniority_levels" : "remote_ok";
      if (cur.derived_fields.includes(field) && !next.user_overrides.includes(field)) next.user_overrides = [...next.user_overrides, field];
    }
  }
  // Role floor (spec 01 §6.6): never accept a state with zero roles once roles exist.
  const q = settingsToQuery(next);
  if (!hasRoles(q) && hasRoles(settingsToQuery(cur))) return { status: false, message: "Keep at least one role — your matches are built around it", settings: cur };
  if (patch.onboarding_step === "done" && !hasRoles(q)) return { status: false, message: "Pick at least one role — your matches are built around it", settings: cur };
  return { settings: saveSettings(userId, next) };
}
const dedupeCI = (a: string[]) => { const m = new Map<string, string>(); for (const x of a) { const t = x.trim(); if (t && !m.has(t.toLowerCase())) m.set(t.toLowerCase(), t); } return [...m.values()]; };
function normLocations(v: any[]): Settings["locations"] {
  return v.map((x) => (typeof x === "string" ? { raw: x } : x)).map((x) => {
    const base = x.token ?? x.value ?? x.raw ?? x.name ?? x.label ?? "";
    const tok = normalizeLocationToken(String(base).split(",")[0]!)[0];
    return { raw: x.raw ?? x.label ?? base, value: x.value ?? tok, label: x.label ?? (tok ? tokenLabel(tok).label : base) };
  }).filter((x) => x.raw || x.value);
}

/** Settings → BoardQuery (spec 01 §6.3 vb). */
export function settingsToQuery(s: Settings): BoardQuery {
  const q: any = { ...DEFAULT_QUERY };
  q.role = [...s.roles]; q.role_family_group = [...s.role_family_groups];
  q.seniority = [...s.seniority_levels];
  q.location = [...new Set(s.locations.flatMap((l) => (l.value ? [l.value] : String(l.raw ?? "").split(","))).map((x) => x.trim().toLowerCase()).filter(Boolean))];
  const styles = [s.remote_ok !== false && "remote", s.hybrid_ok !== false && "hybrid", s.onsite_ok !== false && "onsite"].filter(Boolean) as string[];
  q.remote = styles.length === 3 || styles.length === 0 ? [] : styles;
  q.max_age_days = Math.min(MAX_AGE, Math.max(1, s.max_job_age_days ?? 14));
  q.industry = [...new Set(s.industries.map((x) => x.toLowerCase()))];
  q.exclude_company = [...new Set(s.company_blocklist.map((c) => (typeof c === "string" ? c : c.name ?? c.raw ?? "")).map((x) => x.trim()).filter(Boolean))];
  q.salary_min_minor = s.salary_floor_minor;
  const f: any = s.filters ?? {};
  for (const k of PERSISTED) if (f[k] !== undefined) {
    const r = (PartialQuery.shape as any)[k].safeParse(f[k]);
    if (r.success) q[k] = r.data;
  }
  q.role_group = []; q.family = []; q.status = null; q.sort = "match";
  if (!Array.isArray(f.require_stated)) q.require_stated = q.location.length ? ["location"] : [];
  return normalizeQuery(q);
}
export function rulesOf(s: Settings): Rules {
  const disabled = new Set<string>();
  if (s.remote_ok === false) disabled.add("remote"); if (s.hybrid_ok === false) disabled.add("hybrid"); if (s.onsite_ok === false) disabled.add("onsite");
  if (disabled.size === 3) disabled.clear();
  return {
    // The board's "Hide companies" is the same blocklist: it hides these companies everywhere, including matching.
    blocklist: new Set([...s.company_blocklist.map((c) => (typeof c === "string" ? c : c.name ?? c.raw ?? "")), ...(Array.isArray(s.filters?.exclude_company) ? s.filters.exclude_company : [])].map((x) => String(x).trim().toLowerCase()).filter(Boolean)),
    disabledStyles: disabled, hideNoSponsorship: s.hide_no_sponsorship || s.needs_sponsorship,
  };
}

// ---------- Per-user scoring context (cached briefly) ----------
const ctxCache = new Map<string, { key: string; at: number; ctx: UserProfileCtx & { profileSkills: string[] } }>();
export function userCtx(userId: string, s: Settings, q?: BoardQuery): UserProfileCtx & { profileSkills: string[] } {
  const prof = get<{ updated_at: string }>("SELECT updated_at FROM profiles WHERE user_id=?", userId);
  const key = `${s.updated_at}|${prof?.updated_at ?? ""}`;
  const hit = ctxCache.get(userId);
  let base = hit && hit.key === key && Date.now() - hit.at < 60_000 ? hit.ctx : null;
  if (!base) {
    const doc = getProfile(userId);
    const fromProfile = s.use_profile_skills ? profileSkills(doc) : [];
    const names = new Map<string, string>();
    for (const x of [...s.profile_skills, ...fromProfile]) { const k = skillKey(x); if (k && !names.has(k)) names.set(k, canonicalSkill(x)); }
    const styles = new Set([s.remote_ok !== false && "remote", s.hybrid_ok !== false && "hybrid", s.onsite_ok !== false && "onsite"].filter(Boolean) as string[]);
    base = { skillKeys: new Set(names.keys()), skillNames: names, years: profileYears(doc), salaryFloor: s.salary_floor_minor, styles: styles.size === 3 ? new Set<string>() : styles, profileSkills: fromProfile };
    ctxCache.set(userId, { key, at: Date.now(), ctx: base });
  }
  if (!q) return base;
  // The board query is the live expression of the user's preferences: its work styles and pay floor win.
  return { ...base, salaryFloor: q.salary_min_minor, styles: q.remote.length && q.remote.length < 3 ? new Set(q.remote) : base.styles };
}
export const clearCtx = (userId: string) => ctxCache.delete(userId);
