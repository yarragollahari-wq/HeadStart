import { groupOf, categoryOf, roleName } from "./taxonomy.ts";
import type { IJob } from "./store.ts";
import type { Compiled } from "./query.ts";

/**
 * Match score (spec 01 §6.13). Four components, as on the methodology page:
 *   Skills       40  the posting's must-haves against yours (synonym-aware via the skills dictionary)
 *   Experience   15  level (equal 15, one step 9) and years asked vs yours (≤ yours+1 full, ≤ +3 half), averaged
 *   Location     15  remote job you accept / your city or region 15, same country only 8
 *   Preferences  role 20 (exact or chosen group 20, same group 14, same category 8),
 *                salary 5 (≥ floor 5, within 10% 2), industry 5, freshness 5 (≤1d 5, ≤3d 4, ≤7d 3, ≤14d 2, else 1)
 * Rules:
 *   - A factor counts only when you set a preference for it. When you did and the posting is silent, it scores
 *     0/max ("unstated factors score 0"), so a job that publishes the detail and matches ranks above one that says nothing.
 *   - score = round(100 × earned / available). Freshness alone never makes a score: with no other factor, no score.
 *   - Skills coverage = (matched required + ½ matched preferred) / min(required + ½ preferred, 6): matching six of a
 *     long list is full marks, because dictionary extraction picks up every tool a posting names.
 * Bands: Excellent ≥ 90, Strong ≥ 78, Good ≥ 65, else Stretch. Scores clamp to 0..100.
 */
export const WEIGHTS = { skills: 40, role: 20, experience: 15, location: 15, salary: 5, industry: 5, freshness: 5 } as const;
export const SKILL_CAP = 6;
export const BANDS = [["excellent", 90], ["strong", 78], ["good", 65], ["stretch", 0]] as const;
export type Band = "excellent" | "strong" | "good" | "stretch";
export const clampScore = (x: number) => Math.min(100, Math.max(0, Math.round(x)));
export const band = (s: number): Band => (s >= 90 ? "excellent" : s >= 78 ? "strong" : s >= 65 ? "good" : "stretch");
export const BAND_FLOOR: Record<Band, number> = { excellent: 90, strong: 78, good: 65, stretch: 0 };
export const BAND_LABEL: Record<Band, string> = { excellent: "Excellent", strong: "Strong", good: "Good", stretch: "Stretch" };
const LEVELS = ["intern", "entry", "mid", "senior", "staff", "principal", "director", "executive"];

export type UserProfileCtx = {
  skillKeys: Set<string>; skillNames: Map<string, string>;
  years: number | null;
  /** Annual USD floor in minor units (settings or query). */
  salaryFloor: number | null;
  /** Work styles the user accepts; empty = any. */
  styles: Set<string>;
};
export type Factor = { key: string; component: "skills" | "experience" | "location" | "preferences"; label: string; points: number; max: number; status: "match" | "partial" | "miss" | "unstated" | "no_pref"; detail: string };
export type ScoreResult = { score: number | null; band: Band | null; points_available: number; points_earned: number; factors: Factor[]; matchedSkills: string[] };

export function scoreJob(j: IJob, c: Compiled, u: UserProfileCtx, nowMs = Date.now()): ScoreResult {
  const f: Factor[] = [];
  const add = (x: Factor) => f.push(x);
  // Skills
  const matched: string[] = [];
  if (!u.skillKeys.size) add({ key: "skills", component: "skills", label: "Skills", points: 0, max: WEIGHTS.skills, status: "no_pref", detail: "Add skills to your preferences or profile" });
  else if (!j.reqKeys.length && !j.prefKeys.length) add({ key: "skills", component: "skills", label: "Skills", points: 0, max: WEIGHTS.skills, status: "unstated", detail: "The posting lists no skills we recognise" });
  else {
    let m = 0;
    j.reqKeys.forEach((k, i) => { if (u.skillKeys.has(k)) { m += 1; matched.push(j.skills_required[i] ?? k); } });
    j.prefKeys.forEach((k, i) => { if (u.skillKeys.has(k)) { m += 0.5; matched.push(j.skills_preferred[i] ?? k); } });
    const total = j.reqKeys.length + 0.5 * j.prefKeys.length;
    const cov = Math.min(1, m / Math.min(total, SKILL_CAP));
    const pts = Math.round(WEIGHTS.skills * cov * 10) / 10;
    add({ key: "skills", component: "skills", label: "Skills", points: pts, max: WEIGHTS.skills, status: cov >= 0.99 ? "match" : cov > 0 ? "partial" : "miss", detail: matched.length ? `You have ${matched.slice(0, 5).join(", ")}${matched.length > 5 ? ` +${matched.length - 5}` : ""}` : "None of the posting's skills are in yours" });
  }
  // Role
  if (!c.roleSet.size) add({ key: "role", component: "preferences", label: "Role", points: 0, max: WEIGHTS.role, status: "no_pref", detail: "" });
  else if (!j.role_id) add({ key: "role", component: "preferences", label: "Role", points: 0, max: WEIGHTS.role, status: "unstated", detail: "We could not classify this role" });
  else {
    const exact = c.roleSet.has(j.role_id);
    const sameGroup = c.roleGroups.has(groupOf(j.role_id));
    const sameCat = [...c.roleGroups].some((g) => categoryOf(g) === categoryOf(j.role_id!));
    const pts = exact ? WEIGHTS.role : sameGroup ? 14 : sameCat ? 8 : 0;
    add({ key: "role", component: "preferences", label: "Role", points: pts, max: WEIGHTS.role, status: exact ? "match" : pts ? "partial" : "miss", detail: exact ? roleName(j.role_id) : sameGroup ? `${roleName(j.role_id)} — related to your roles` : roleName(j.role_id) });
  }
  // Experience: level and years
  const levels = c.q.seniority;
  if (!levels.length && u.years == null) add({ key: "experience", component: "experience", label: "Experience", points: 0, max: WEIGHTS.experience, status: "no_pref", detail: "" });
  else {
    const parts: number[] = []; const notes: string[] = [];
    if (levels.length && j.seniority) {
      const ji = LEVELS.indexOf(j.seniority);
      const d = Math.min(...levels.map((l) => Math.abs(LEVELS.indexOf(l) - ji)));
      parts.push(d === 0 ? 15 : d === 1 ? 9 : 0); notes.push(d === 0 ? `${cap(j.seniority)} level` : d === 1 ? `${cap(j.seniority)} — one level from yours` : `${cap(j.seniority)} level`);
    }
    if (u.years != null && j.years_min != null) {
      parts.push(j.years_min <= u.years + 1 ? 15 : j.years_min <= u.years + 3 ? 7.5 : 0);
      notes.push(`Asks ${j.years_min}${j.years_max ? `–${j.years_max}` : "+"} yrs, you have ${u.years}`);
    }
    if (!parts.length) add({ key: "experience", component: "experience", label: "Experience", points: 0, max: WEIGHTS.experience, status: "unstated", detail: "The posting states no level or years" });
    else {
      const pts = Math.round((parts.reduce((a, b) => a + b, 0) / parts.length) * 10) / 10;
      add({ key: "experience", component: "experience", label: "Experience", points: pts, max: WEIGHTS.experience, status: pts >= 15 ? "match" : pts > 0 ? "partial" : "miss", detail: notes.join(" · ") });
    }
  }
  // Location and work style
  const wantLoc = c.loc.size > 0; const wantStyle = u.styles.size > 0 && u.styles.size < 3;
  if (!wantLoc && !wantStyle) add({ key: "location", component: "location", label: "Location", points: 0, max: WEIGHTS.location, status: "no_pref", detail: "" });
  else if (j.remote_mode === "remote" && (!u.styles.size || u.styles.has("remote"))) add({ key: "location", component: "location", label: "Location", points: WEIGHTS.location, max: WEIGHTS.location, status: "match", detail: "Remote" });
  else if (!j.loc.size && j.remote_mode === "unknown") add({ key: "location", component: "location", label: "Location", points: 0, max: WEIGHTS.location, status: "unstated", detail: "No location stated" });
  else if (wantLoc) {
    const hit = [...c.loc].some((t) => j.loc.has(t));
    const userCountries = new Set([...c.loc].map((t) => (/^[a-z]{2}$/.test(t) ? t : t.match(/-([a-z]{2})$/)?.[1] ?? "")).filter(Boolean));
    const sameCountry = !hit && [...j.loc].some((t) => /^[a-z]{2}$/.test(t) && userCountries.has(t));
    const styleOk = !wantStyle || j.remote_mode === "unknown" || u.styles.has(j.remote_mode);
    const pts = hit && styleOk ? WEIGHTS.location : sameCountry && styleOk ? 8 : 0;
    add({ key: "location", component: "location", label: "Location", points: pts, max: WEIGHTS.location, status: pts === WEIGHTS.location ? "match" : pts ? "partial" : "miss", detail: j.locations.find((l) => !l.is_count)?.raw ?? "" });
  } else {
    const ok = j.remote_mode !== "unknown" && u.styles.has(j.remote_mode);
    add({ key: "location", component: "location", label: "Work style", points: ok ? WEIGHTS.location : 0, max: WEIGHTS.location, status: j.remote_mode === "unknown" ? "unstated" : ok ? "match" : "miss", detail: cap(j.remote_mode === "onsite" ? "on-site" : j.remote_mode) });
  }
  // Salary floor
  if (u.salaryFloor == null) add({ key: "salary", component: "preferences", label: "Salary", points: 0, max: WEIGHTS.salary, status: "no_pref", detail: "" });
  else if (j.annual_usd == null) add({ key: "salary", component: "preferences", label: "Salary", points: 0, max: WEIGHTS.salary, status: "unstated", detail: "No pay published" });
  else { const pts = j.annual_usd >= u.salaryFloor ? 5 : j.annual_usd >= u.salaryFloor * 0.9 ? 2 : 0; add({ key: "salary", component: "preferences", label: "Salary", points: pts, max: WEIGHTS.salary, status: pts === 5 ? "match" : pts ? "partial" : "miss", detail: pts === 5 ? "Meets your floor" : "Below your floor" }); }
  // Industry
  if (!c.industries.size) add({ key: "industry", component: "preferences", label: "Industry", points: 0, max: WEIGHTS.industry, status: "no_pref", detail: "" });
  else if (!j.industry) add({ key: "industry", component: "preferences", label: "Industry", points: 0, max: WEIGHTS.industry, status: "unstated", detail: "" });
  else { const ok = c.industries.has(j.industry); add({ key: "industry", component: "preferences", label: "Industry", points: ok ? 5 : 0, max: WEIGHTS.industry, status: ok ? "match" : "miss", detail: j.industry }); }
  // Freshness (always counted, never on its own)
  const days = (nowMs - j.time_ms) / 86_400_000;
  const fp = days <= 1 ? 5 : days <= 3 ? 4 : days <= 7 ? 3 : days <= 14 ? 2 : 1;
  add({ key: "freshness", component: "preferences", label: "Freshness", points: fp, max: WEIGHTS.freshness, status: fp >= 4 ? "match" : "partial", detail: days < 1 ? "New today" : `${Math.floor(days)} days old` });

  const counted = f.filter((x) => x.status !== "no_pref");
  const available = counted.reduce((a, x) => a + x.max, 0);
  const earned = counted.reduce((a, x) => a + x.points, 0);
  const meaningful = counted.some((x) => x.key !== "freshness");
  const score = meaningful && available > 0 ? clampScore((100 * earned) / available) : null;
  return { score, band: score == null ? null : band(score), points_available: meaningful ? available : 0, points_earned: Math.round(earned * 10) / 10, factors: f, matchedSkills: matched };
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
