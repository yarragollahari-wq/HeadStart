import { all, get, insert, json, now, run, update } from "../../lib/db.ts";
import { newId, appUrl } from "../../lib/util.ts";
import { sendEmail } from "../../lib/email.ts";
import { openJobs, getIJob, type IJob } from "./store.ts";
import { compile, passes, exactHits, facetValue, MAX_AGE, type BoardQuery, type Compiled, type ExactDim, type Rules } from "./query.ts";
import { scoreJob, band, BAND_LABEL, type ScoreResult } from "./scoring.ts";
import { getSettings, settingsToQuery, rulesOf, userCtx, type Settings } from "./settings.ts";
import { roleName, GROUPS, INDUSTRIES } from "./taxonomy.ts";
import { VENDOR_LABEL } from "./vendors.ts";
import { logActivity } from "./activity.ts";
import { enabledLanes, laneQuery, laneRules } from "./lanes.ts";

export type MatchRow = { id: string; user_id: string; job_id: string; status: string | null; score: number | null; passed: number | null; tailored_at: string | null; tailored_resume_id: string | null; tracker_job_id: string | null; seen_at: string | null; created_at: string; alerted_at: string | null };
export const matchesOf = (userId: string) => new Map(all<MatchRow>("SELECT * FROM job_matches WHERE user_id=?", userId).map((m) => [m.job_id, m]));

export type Scored = { j: IJob; s: ScoreResult; exact: Record<ExactDim, boolean>; hits: number; m?: MatchRow };
const notScored = (j: IJob) => j.enrich_status === "pending" || j.enrich_status === "in_progress";

/** Everything the board needs for one user and one query: filter, score, overlay statuses, sort. */
export function evaluate(userId: string, q: BoardQuery, opts: { settings?: Settings; rules?: Rules } = {}): { rows: Scored[]; c: Compiled; matches: Map<string, MatchRow> } {
  const s = opts.settings ?? getSettings(userId);
  const rules = opts.rules ?? rulesOf(s);
  const c = compile(q, rules);
  const u = userCtx(userId, s, q);
  const matches = matchesOf(userId);
  const rows: Scored[] = [];
  for (const j of openJobs().values()) {
    const m = matches.get(j.id);
    if (q.status ? m?.status !== q.status : m?.status === "dismissed") continue;
    if (!passes(j, c, rules)) continue;
    const s1 = scoreJob(j, c, u);
    if (q.min_score != null && q.min_score > 0 && (notScored(j) || s1.score == null || s1.score < q.min_score)) continue;
    const exact = exactHits(j, c);
    rows.push({ j, s: notScored(j) ? { ...s1, score: null, band: null } : s1, exact, hits: Object.values(exact).filter(Boolean).length, m });
  }
  sortRows(rows, q.sort);
  return { rows, c, matches };
}
export function sortRows(rows: Scored[], sort: string) {
  const sc = (r: Scored) => r.s.score ?? -1;
  const cmp: Record<string, (a: Scored, b: Scored) => number> = {
    match: (a, b) => b.hits - a.hits || sc(b) - sc(a) || b.j.time_ms - a.j.time_ms,
    score: (a, b) => sc(b) - sc(a) || b.j.time_ms - a.j.time_ms,
    newest: (a, b) => b.j.time_ms - a.j.time_ms,
    salary: (a, b) => (b.j.annual_usd ?? -1) - (a.j.annual_usd ?? -1) || sc(b) - sc(a),
  };
  rows.sort(cmp[sort] ?? cmp.match!);
}
const DAY = 86_400_000;
/** List item (spec 01 §4.3). */
export function card(r: Scored) {
  const j = r.j; const m = r.m;
  const age = Math.floor((Date.now() - j.time_ms) / DAY);
  return {
    job_id: j.id, match_id: m?.id ?? null, match_status: m?.status ?? null,
    match_score: r.s.score, match_band: r.s.band, match_passed: true, match_exact: r.exact,
    title: j.title, company_name: j.company_name, company_domain: j.company_domain,
    locations: j.locations, remote_mode: j.remote_mode,
    salary_min_minor: j.salary_min_minor, salary_max_minor: j.salary_max_minor, salary_currency: j.salary_currency, salary_interval: j.salary_interval,
    posted_at: j.posted_at, posted_at_is_relative: j.posted_at_is_relative, first_seen_at: j.first_seen_at, age_days: age,
    seniority: j.seniority, years_min: j.years_min, years_max: j.years_max, employment_type: j.employment_type, employment_type_enriched: j.employment_type_enriched,
    education_level: j.education_level, industry: j.industry, offers_sponsorship: j.offers_sponsorship, requires_work_auth: j.requires_work_auth, requires_clearance: j.requires_clearance,
    role_id: j.role_id, skills: [...j.skills_required, ...j.skills_preferred].slice(0, 6),
    apply_url: j.apply_url, canonical_url: j.canonical_url, ats_vendor: j.ats_vendor, enrich_status: j.enrich_status,
    tailored_at: m?.tailored_at ?? null, tailored_resume_id: m?.tailored_resume_id ?? null, tracker_job_id: m?.tracker_job_id ?? null,
    is_new: Date.now() - Date.parse(j.first_seen_at) < DAY && !m?.status,
  };
}
export function feed(userId: string, q: BoardQuery, opts: { limit?: number; offset?: number; includeCounts?: boolean } = {}) {
  const { rows, matches } = evaluate(userId, q);
  const offset = opts.offset ?? 0; const limit = Math.min(100, Math.max(1, opts.limit ?? 30));
  const jobs = rows.slice(offset, offset + limit).map(card);
  const counts = opts.includeCounts === false ? { total: rows.length } : {
    total: rows.length, scored: rows.filter((r) => r.s.score != null).length,
    saved: rows.filter((r) => r.m?.status === "saved").length, unseen: rows.filter((r) => !r.m?.status && Date.now() - Date.parse(r.j.first_seen_at) < DAY).length,
    saved_total: [...matches.values()].filter((m) => m.status === "saved").length,
  };
  return { jobs, counts };
}
/** Facet counts: each dimension counted over jobs passing every other filter. */
export function facets(userId: string, q: BoardQuery, dims: string[]) {
  const s = getSettings(userId); const rules = rulesOf(s); const c = compile(q, rules);
  const matches = matchesOf(userId);
  const out: Record<string, { value: string; count: number; label?: string }[]> = { country: [], remote: [], seniority: [], family: [], employment_type: [], industry: [], education: [], company: [], source: [] };
  const counters = new Map(dims.map((d) => [d, new Map<string, number>()]));
  for (const j of openJobs().values()) {
    if (matches.get(j.id)?.status === "dismissed") continue;
    for (const d of dims) {
      if (!passes(j, c, rules, d)) continue;
      const m = counters.get(d)!;
      for (const v of facetValue(j, d)) m.set(v, (m.get(v) ?? 0) + 1);
    }
  }
  for (const [d, m] of counters) {
    out[d] = [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, d === "company" ? 300 : 100).map(([value, count]) => ({
      value, count, ...(d === "family" ? { label: GROUPS.get(value)?.group_name ?? value } : d === "industry" ? { label: INDUSTRIES[value] ?? value } : d === "source" ? { label: VENDOR_LABEL[value] ?? value } : {}),
    }));
  }
  return out;
}

// ---------- Detail + "why this matched" ----------
const MATCH_COLS = "id,title,company_name,company_domain,locations,remote_mode,salary_min_minor,salary_max_minor,salary_currency,salary_interval,posted_at,posted_at_is_relative,first_seen_at,closed_at,status,seniority,years_min,years_max,employment_type,employment_type_enriched,education_level,industry,offers_sponsorship,requires_work_auth,requires_clearance,role_id,skills_required,skills_preferred,jd_html,jd_text,extras,apply_url,canonical_url,ats_vendor,enrich_status,department";
export function fullJob(jobId: string): any | null {
  const r = get<any>(`SELECT ${MATCH_COLS} FROM job_postings WHERE id=?`, jobId);
  if (!r) return null;
  return {
    ...r, job_id: r.id, locations: json(r.locations, []), skills_required: json(r.skills_required, []), skills_preferred: json(r.skills_preferred, []), extras: json(r.extras, {}),
    posted_at_is_relative: !!r.posted_at_is_relative, offers_sponsorship: r.offers_sponsorship == null ? null : !!r.offers_sponsorship, requires_work_auth: !!r.requires_work_auth, requires_clearance: !!r.requires_clearance,
    skills: [...json<string[]>(r.skills_required, []), ...json<string[]>(r.skills_preferred, [])].slice(0, 6),
    role_name: r.role_id ? roleName(r.role_id) : null, ats_label: VENDOR_LABEL[r.ats_vendor] ?? r.ats_vendor,
  };
}
export function jobDetail(userId: string, jobId: string, q?: BoardQuery) {
  const job = fullJob(jobId);
  if (!job) return null;
  const s = getSettings(userId); const rules = rulesOf(s);
  const query = q ?? settingsToQuery(s);
  const c = compile(query, rules); const u = userCtx(userId, s, query);
  const m = get<MatchRow>("SELECT * FROM job_matches WHERE user_id=? AND job_id=?", userId, jobId);
  const ij = getIJob(jobId);
  const merged = { ...job, match_id: m?.id ?? null, match_status: m?.status ?? null, tailored_at: m?.tailored_at ?? null, tailored_resume_id: m?.tailored_resume_id ?? null, tracker_job_id: m?.tracker_job_id ?? null };
  if (!ij) return { job: { ...merged, match_score: null, match_passed: false }, why: { passed: false, score: 0 as number | null, band: null, enriching: false, rules_hit: false, closed: job.status === "closed", breakdown: { points_available: 0, points_earned: 0, factors: [] as any[] }, filters: [] as any[], quality: [] as any[], matched_skills: [] as string[] } };
  const passed = passes(ij, c, rules);
  const sr = scoreJob(ij, c, u);
  const enriching = notScored(ij);
  const score = enriching ? null : sr.score;
  return { job: { ...merged, match_score: passed ? score : null, match_band: passed && score != null ? band(score) : null, match_passed: passed, match_exact: exactHits(ij, c) }, why: whyOf(ij, c, rules, sr, passed, enriching) };
}
function whyOf(j: IJob, c: Compiled, rules: Rules, sr: ScoreResult, passed: boolean, enriching: boolean) {
  const q = c.q;
  const names = (ids: string[]) => ids.slice(0, 2).map(roleName).join(", ") + (ids.length > 2 ? ` +${ids.length - 2}` : "");
  const salaryLabel = (v: number) => `$${Math.round(v / 100_000)}k+ a year`;
  const filters = [
    { key: "role", label: "Role type", set: c.roleSet.size > 0, passed: !c.roleSet.size || (!!j.role_id && (c.roleSet.has(j.role_id) || c.roleGroups.has(j.role_id.slice(0, 5)))), value: c.roleSet.size ? names([...q.role, ...q.role_family_group]) : "Not set — any role" },
    { key: "level", label: "Level", set: q.seniority.length > 0, passed: !q.seniority.length || !j.seniority || q.seniority.includes(j.seniority), value: q.seniority.length ? q.seniority.map(cap).join(", ") : "Not set — any level" },
    { key: "workplace", label: "Workplace", set: q.remote.length > 0, passed: !q.remote.length || j.remote_mode === "unknown" || q.remote.includes(j.remote_mode), value: q.remote.length ? q.remote.map(cap).join(", ") : "Not set — any workplace" },
    { key: "salary", label: "Minimum salary", set: q.salary_min_minor != null, passed: q.salary_min_minor == null || j.annual_usd == null || j.annual_usd >= q.salary_min_minor, value: q.salary_min_minor != null ? salaryLabel(q.salary_min_minor) : "Not set — any salary" },
    { key: "age", label: "Posting age", set: c.minTime != null, passed: c.minTime == null || j.time_ms >= c.minTime, value: c.minTime != null ? `Past ${q.max_age_days ?? MAX_AGE} days` : "Not set — any age" },
    { key: "blocklist", label: "Blocked companies", set: c.excluded.size > 0, passed: !c.excluded.has(j.companyLower), value: c.excluded.size ? `${c.excluded.size} blocked` : "Not set — no companies blocked" },
  ];
  const quality = [
    { key: "detail", label: "Enough detail in posting", passed: j.jd_len >= 400 && j.reqKeys.length + j.prefKeys.length >= 3 },
    { key: "skill_overlap", label: "Skill overlap", passed: sr.factors.find((f) => f.key === "skills")?.status === "no_pref" ? null : sr.matchedSkills.length > 0 },
  ];
  return {
    passed, score: enriching ? null : sr.score ?? 0, band: enriching ? null : sr.band, enriching, rules_hit: !passed,
    breakdown: { points_available: enriching ? 0 : sr.points_available, points_earned: sr.points_earned, factors: sr.factors },
    filters, quality, matched_skills: sr.matchedSkills,
  };
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- Statuses ----------
export function upsertMatch(userId: string, jobId: string, patch: Record<string, unknown>): MatchRow {
  const t = now();
  const cur = get<MatchRow>("SELECT * FROM job_matches WHERE user_id=? AND job_id=?", userId, jobId);
  if (cur) { update("job_matches", { id: cur.id }, { ...patch, updated_at: t }); return get<MatchRow>("SELECT * FROM job_matches WHERE id=?", cur.id)!; }
  const id = newId("jm");
  insert("job_matches", { id, user_id: userId, job_id: jobId, created_at: t, updated_at: t, ...patch });
  return get<MatchRow>("SELECT * FROM job_matches WHERE id=?", id)!;
}
export function setStatus(userId: string, jobId: string, status: string): { match_id: string; match_score: number | null } {
  const t = now();
  const stamp: Record<string, unknown> = { status };
  if (status === "seen") stamp.seen_at = t; if (status === "saved") stamp.saved_at = t; if (status === "dismissed") stamp.dismissed_at = t; if (status === "applied") stamp.applied_at = t;
  const ij = getIJob(jobId);
  if (ij && get<any>("SELECT score FROM job_matches WHERE user_id=? AND job_id=? AND score IS NOT NULL", userId, jobId) == null) {
    const s = getSettings(userId); const q = settingsToQuery(s); const rules = rulesOf(s); const c = compile(q, rules);
    const r = scoreJob(ij, c, userCtx(userId, s, q));
    stamp.score = r.score; stamp.passed = passes(ij, c, rules) ? 1 : 0; stamp.scored_at = t;
  }
  const m = upsertMatch(userId, jobId, stamp);
  return { match_id: m.id, match_score: m.score };
}

// ---------- New-posting pipeline: score against every active user and lane ----------
type JobEvent = { type: "new_match"; userId: string; jobId: string; score: number; band: string; laneId: string | null };
const listeners: ((e: JobEvent) => void)[] = [];
export const onJobEvent = (fn: (e: JobEvent) => void) => { listeners.push(fn); };
const emit = (e: JobEvent) => { for (const l of listeners) { try { l(e); } catch (err) { console.error("[jobs event]", err); } } };
const NEAR_MISS = 8;

export function matchNewJobs(jobIds: string[]): { users: number; matches: number; alerts: number } {
  const stats = { users: 0, matches: 0, alerts: 0 };
  const fresh = jobIds.map((id) => getIJob(id)).filter((j): j is IJob => !!j && !notScored(j) && Date.now() - Date.parse(j.first_seen_at) < 3 * DAY);
  if (!fresh.length) return stats;
  const users = all<{ user_id: string }>("SELECT user_id FROM job_settings");
  for (const { user_id: userId } of users) {
    const s = getSettings(userId);
    if (!s.enabled || s.onboarding_step !== "done") continue;
    stats.users++;
    const q = settingsToQuery(s); const rules = rulesOf(s); const c = compile(q, rules); const u = userCtx(userId, s, q);
    const cleared: { j: IJob; score: number }[] = []; let near = 0;
    for (const j of fresh) {
      if (!passes(j, c, rules)) continue;
      const r = scoreJob(j, c, u);
      if (r.score == null || r.score < s.min_score) continue;
      const cur = get<MatchRow>("SELECT * FROM job_matches WHERE user_id=? AND job_id=?", userId, j.id);
      if (!cur) upsertMatch(userId, j.id, { score: r.score, passed: 1, scored_at: now() });
      stats.matches++;
      if (r.score >= s.alert_threshold) {
        if (!cur?.alerted_at) { alert(userId, j, r.score); stats.alerts++; cleared.push({ j, score: r.score }); }
      } else if (r.score >= s.alert_threshold - NEAR_MISS && !cur) near++;
    }
    if (cleared.length) activityForMatches(userId, null, cleared);
    if (near) logActivity(userId, "near_misses", { count: near });
    for (const lane of enabledLanes(userId)) {
      const lq = laneQuery(lane, s); const lr = laneRules(lane, s); const lc = compile(lq, lr); const lu = userCtx(userId, s, lq);
      const lcleared: { j: IJob; score: number }[] = []; let lnear = 0;
      for (const j of fresh) {
        if (!passes(j, lc, lr)) continue;
        const r = scoreJob(j, lc, lu); if (r.score == null) continue;
        const ok = r.score >= lane.min_score;
        const ins = run("INSERT OR IGNORE INTO job_lane_matches (lane_id, job_id, user_id, score, band, cleared, matched_at) VALUES (?,?,?,?,?,?,?)", lane.id, j.id, userId, r.score, band(r.score), ok ? 1 : 0, now());
        if (!ins) continue;
        if (ok) { lcleared.push({ j, score: r.score }); emit({ type: "new_match", userId, jobId: j.id, score: r.score, band: band(r.score), laneId: lane.id }); }
        else if (r.score >= lane.min_score - NEAR_MISS) lnear++;
      }
      if (lcleared.length) activityForMatches(userId, lane.id, lcleared);
      if (lnear) logActivity(userId, "near_misses", { count: lnear, lane_name: lane.name }, { laneId: lane.id });
    }
  }
  for (const j of fresh) run("UPDATE job_postings SET matched_at=? WHERE id=?", now(), j.id);
  return stats;
}
function activityForMatches(userId: string, laneId: string | null, list: { j: IJob; score: number }[]) {
  list.sort((a, b) => b.score - a.score);
  if (list.length === 1) { const { j, score } = list[0]!; logActivity(userId, "new_match", { company: j.company_name, title: j.title, score, band: band(score) }, { laneId, jobId: j.id }); return; }
  logActivity(userId, "new_matches", { count: list.length, examples: list.slice(0, 3).map(({ j, score }) => ({ job_id: j.id, title: j.title, company: j.company_name, score, band: band(score) })) }, { laneId });
}
/** Instant alert: a notification row (shown by the profile area's notifications) for matches ≥ alert_threshold. */
function alert(userId: string, j: IJob, score: number) {
  const b = band(score);
  insert("notifications", { id: newId("ntf"), user_id: userId, kind: "job_match", title: `New match · ${j.company_name}`, body: `${j.title} — ${BAND_LABEL[b]} · ${score}`, link: `/dashboard/jobs?job=${j.id}`, created_at: now() });
  upsertMatch(userId, j.id, { alerted_at: now() });
  emit({ type: "new_match", userId, jobId: j.id, score, band: b, laneId: null });
}

// ---------- Daily digest: top 10, once a day in the user's local morning ----------
const DIGEST_HOUR = Number(process.env.JOBS_DIGEST_HOUR ?? 8);
function localParts(tz: string, d = new Date()) {
  try {
    const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(d);
    const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
    return { date: `${g("year")}-${g("month")}-${g("day")}`, hour: Number(g("hour")) };
  } catch { return localParts("UTC", d); }
}
export async function runDigest(opts: { force?: boolean; userId?: string } = {}): Promise<number> {
  let sent = 0;
  const rows = opts.userId ? all<any>("SELECT s.*, u.email, u.name, u.prefs FROM job_settings s JOIN users u ON u.id=s.user_id WHERE s.user_id=?", opts.userId) : all<any>("SELECT s.*, u.email, u.name, u.prefs FROM job_settings s JOIN users u ON u.id=s.user_id WHERE u.disabled_at IS NULL");
  for (const r of rows) {
    const s = getSettings(r.user_id);
    if (!s.digest_enabled || s.onboarding_step !== "done" || !s.enabled) continue;
    const tz = json<any>(r.prefs, {}).timezone ?? json<any>(r.prefs, {}).timeZone ?? "UTC";
    const lp = localParts(tz);
    if (!opts.force && (lp.hour !== DIGEST_HOUR || r.digest_last_sent_on === lp.date)) continue;
    const q = { ...settingsToQuery(s), max_age_days: 2, sort: "score" };
    const top = evaluate(r.user_id, q).rows.filter((x) => x.s.score != null && x.m?.status !== "dismissed").slice(0, 10);
    run("UPDATE job_settings SET digest_last_sent_on=? WHERE user_id=?", lp.date, r.user_id);
    if (!top.length) continue;
    const lines = top.map((x, i) => `${i + 1}. ${x.j.title} — ${x.j.company_name} (${BAND_LABEL[x.s.band!]} · ${x.s.score})\n   ${appUrl()}/dashboard/jobs?job=${x.j.id}`);
    const html = `<p>Your ${top.length} best matches today:</p><ol>${top.map((x) => `<li><a href="${appUrl()}/dashboard/jobs?job=${x.j.id}">${esc(x.j.title)}</a> — ${esc(x.j.company_name)} <span style="color:#555">(${BAND_LABEL[x.s.band!]} · ${x.s.score})</span></li>`).join("")}</ol><p style="color:#777;font-size:12px">You get this because "Email me my top matches every morning" is on in your Job preferences. Turn it off there to unsubscribe.</p>`;
    try { await sendEmail({ to: r.email, subject: `Your top ${top.length} job matches today`, text: `Your ${top.length} best matches today:\n\n${lines.join("\n")}\n\nTurn this email off in Job preferences.`, html }); sent++; }
    catch (e) { console.error("[jobs digest]", (e as Error).message); }
  }
  return sent;
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
