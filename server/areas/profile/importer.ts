import { z } from "zod";
import { structured, MODELS } from "../../lib/ai/openrouter.ts";
import { P } from "./schema.ts";

/**
 * Résumé → profile import (spec 06 §2.4 "Reading", §3.3). The text is read section by section in parallel so the
 * client can show "Extracted {section}" / "Found {n}" as each part lands. Only what the résumé says is kept:
 * the model is told to leave anything missing empty, never to guess.
 */
const S = z.string().default("");
const DATE = z.string().default("").describe("YYYY-MM, YYYY or empty. Use \"Present\" for a current role.");

const personalSchema = z.object({
  first_name: S, last_name: S, headline: S.describe("Professional headline or current job title as written"), email: S, phone: S,
  city: S, country: S, address: S.describe("Postal address as written, if any"), linkedin_url: S, website_url: S,
  summary: S.describe("Professional summary or objective paragraph, verbatim"),
});
const workSchema = z.object({ roles: z.array(z.object({ job_title: S, company: S, company_url: S, city: S, country: S, from: DATE, to: DATE, bullets: z.array(z.string()).default([]) })).default([]) });
const educationSchema = z.object({ schools: z.array(z.object({ institution: S, degree: S, field_of_study: S, city: S, country: S, from: DATE, to: DATE, grade: S, notes: S })).default([]) });
const skillsSchema = z.object({ groups: z.array(z.object({ category: S.describe("Group heading as written, or empty"), skills: z.array(z.string()).default([]) })).default([]) });
const extrasSchema = z.object({
  certifications: z.array(z.object({ title: S, issuer: S, date: DATE, url: S, notes: S })).default([]),
  projects: z.array(z.object({ title: S, role: S, description: S, from: DATE, to: DATE, url: S })).default([]),
  awards: z.array(z.object({ title: S, issuer: S, date: DATE, url: S, notes: S })).default([]),
  languages: z.array(z.object({ language: S, level: S })).default([]),
});

type Part = { name: string; label: string; schema: z.ZodTypeAny; ask: string; map: (d: any) => Record<string, any> };

/** "2021-3" / "2021-03" / "2021" → "2021-03-01" (stored as YYYY-MM-DD); "present" → "Present". */
export function normDate(v: unknown): string {
  const s = String(v ?? "").trim();
  if (!s) return "";
  if (/^(present|current|now|ongoing|till date|to date)$/i.test(s)) return "Present";
  let m = s.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/);
  if (m) return `${m[1]}-${m[2]!.padStart(2, "0")}-${(m[3] ?? "1").padStart(2, "0")}`;
  m = s.match(/^(\d{4})$/);
  if (m) return `${m[1]}-01-01`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? "" : `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const bulletsToHtml = (lines: string[]) => {
  const ls = lines.map((l) => l.replace(/^[\s•\-*·▪●]+/, "").trim()).filter(Boolean);
  return ls.length ? `<ul>${ls.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : "";
};
const k = (sec: string, field: string, i = 0) => `${P}-${sec}-${field}_${i}`;
const url = (s: string) => { const t = s.trim(); return !t ? "" : /^https?:\/\//i.test(t) ? t : `https://${t}`; };

export const PARTS: Part[] = [
  { name: "personal-information", label: "Personal Information", schema: personalSchema, ask: "the person's contact and personal details",
    map: (d) => {
      const o: Record<string, any> = {
        [k("personal-information", "first-name")]: d.first_name, [k("personal-information", "last-name")]: d.last_name,
        [k("personal-information", "job-title")]: d.headline, [k("personal-information", "email")]: d.email.toLowerCase(),
        [k("personal-information", "phone-number")]: d.phone, [k("personal-information", "city")]: d.city, [k("personal-information", "country")]: d.country,
        [k("personal-information", "linkedin-url")]: url(d.linkedin_url), [k("personal-information", "website-url")]: url(d.website_url),
        [k("personal-information", "summary")]: d.summary ? `<p>${esc(d.summary)}</p>` : "",
      };
      if (d.address) o[k("personal-information", "address")] = d.address;
      return o;
    } },
  { name: "work-experience", label: "Work Experience", schema: workSchema, ask: "every job / role in the work experience, newest first, with its bullet points verbatim",
    map: (d) => Object.assign({}, ...d.roles.filter((r: any) => r.job_title || r.company).map((r: any, i: number) => ({
      [k("work-experience", "job-title", i)]: r.job_title, [k("work-experience", "company-name", i)]: r.company, [k("work-experience", "company-link", i)]: url(r.company_url),
      [k("work-experience", "city", i)]: r.city, [k("work-experience", "country", i)]: r.country,
      [k("work-experience", "from-date", i)]: normDate(r.from), [k("work-experience", "to-date", i)]: normDate(r.to),
      [k("work-experience", "description", i)]: bulletsToHtml(r.bullets),
    }))) },
  { name: "education", label: "Education", schema: educationSchema, ask: "every education entry (degrees, schools), newest first",
    map: (d) => Object.assign({}, ...d.schools.filter((s: any) => s.institution || s.degree).map((s: any, i: number) => ({
      [k("education", "institution-name", i)]: s.institution, [k("education", "degree", i)]: s.degree, [k("education", "field-of-study", i)]: s.field_of_study,
      [k("education", "city", i)]: s.city, [k("education", "country", i)]: s.country, [k("education", "from-date", i)]: normDate(s.from), [k("education", "to-date", i)]: normDate(s.to),
      [k("education", "grade", i)]: s.grade, [k("education", "description", i)]: s.notes ? `<p>${esc(s.notes)}</p>` : "",
    }))) },
  { name: "skill", label: "Skills", schema: skillsSchema, ask: "the skills, grouped the way the résumé groups them (one group with an empty category if ungrouped)",
    map: (d) => {
      const groups = d.groups.map((g: any) => ({ ...g, skills: [...new Set<string>(g.skills.flatMap((s: string) => s.split(",")).map((s: string) => s.trim()).filter(Boolean))] })).filter((g: any) => g.skills.length);
      const o: Record<string, any> = Object.assign({}, ...groups.map((g: any, i: number) => ({ [k("skill", "category", i)]: g.category || (groups.length === 1 ? "Skills" : ""), [k("skill", "values", i)]: g.skills })));
      if (groups.length) o[`${P}-skill-show-category`] = true;
      return o;
    } },
  { name: "extras", label: "Certifications, Projects & Awards", schema: extrasSchema, ask: "certifications/licences, projects, awards/honours and spoken languages",
    map: (d) => {
      const o: Record<string, any> = {};
      d.certifications.filter((x: any) => x.title).forEach((x: any, i: number) => Object.assign(o, { [k("certification", "title", i)]: x.title, [k("certification", "issuer", i)]: x.issuer, [k("certification", "date", i)]: normDate(x.date), [k("certification", "certification-url", i)]: url(x.url), [k("certification", "description", i)]: x.notes ? `<p>${esc(x.notes)}</p>` : "" }));
      d.projects.filter((x: any) => x.title).forEach((x: any, i: number) => Object.assign(o, { [k("project", "title", i)]: x.title, [k("project", "role", i)]: x.role, [k("project", "from-date", i)]: normDate(x.from), [k("project", "to-date", i)]: normDate(x.to), [k("project", "project-url", i)]: url(x.url), [k("project", "description", i)]: x.description ? bulletsToHtml(x.description.split(/\n+/)) : "" }));
      d.awards.filter((x: any) => x.title).forEach((x: any, i: number) => Object.assign(o, { [k("award", "title", i)]: x.title, [k("award", "issuer", i)]: x.issuer, [k("award", "date", i)]: normDate(x.date), [k("award", "award-url", i)]: url(x.url), [k("award", "description", i)]: x.notes ? `<p>${esc(x.notes)}</p>` : "" }));
      d.languages.filter((x: any) => x.language).forEach((x: any, i: number) => Object.assign(o, { [k("language", "language", i)]: x.language, [k("language", "level", i)]: x.level }));
      return o;
    } },
];

/**
 * Post-processing from the original (spec 06 §2.4): an `*address*` string is split on commas into city/country
 * when those are empty; `*skill-values*` strings become arrays; empty strings are dropped.
 */
export function postProcess(data: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [key, v] of Object.entries(data)) {
    if (v === "" || v == null || (Array.isArray(v) && !v.length)) continue;
    out[key] = key.includes("skill-values") && typeof v === "string" ? v.split(",").map((s) => s.trim()).filter(Boolean) : v;
  }
  for (const [key, v] of Object.entries(out)) {
    if (!key.includes("address") || typeof v !== "string") continue;
    const parts = v.split(",").map((s) => s.trim()).filter(Boolean);
    const city = key.replace(/address/, "city"); const country = key.replace(/address/, "country");
    if (parts.length >= 2) { if (!out[city]) out[city] = parts[parts.length - 2]; if (!out[country]) out[country] = parts[parts.length - 1]; }
  }
  return out;
}

const SYSTEM = "You read résumés and copy facts out of them into JSON. Copy text exactly as written. If something is not in the résumé, leave the field empty or the list empty — never guess, infer or invent anything. Dates: YYYY-MM when a month is given, otherwise YYYY; \"Present\" for an ongoing role.";

export type ImportEvent = { type: "status"; message: string } | { type: "section"; state: "extracted"; name: string; label: string; found: number; data: Record<string, any> } | { type: "section"; state: "failed"; name: string; label: string; message: string };

/** Run every part in parallel; emit one event per finished part. Returns the merged flat map. */
export async function extractProfile(text: string, opts: { userId: string; signal?: AbortSignal; emit: (e: ImportEvent) => Promise<void> | void }): Promise<{ data: Record<string, any>; failed: string[] }> {
  const resume = text.slice(0, 40_000);
  const merged: Record<string, any> = {}; const failed: string[] = [];
  await Promise.all(PARTS.map(async (p) => {
    try {
      const { data } = await structured({
        model: MODELS.fast, schema: p.schema, schemaName: `profile_${p.name}`, userId: opts.userId, usageKind: "profile_import", signal: opts.signal, temperature: 0,
        messages: [{ role: "system", content: SYSTEM }, { role: "user", content: `Extract ${p.ask} from this résumé.\n\n<resume>\n${resume}\n</resume>` }],
      });
      const flat = postProcess(p.map(data));
      Object.assign(merged, flat);
      await opts.emit({ type: "section", state: "extracted", name: p.name, label: p.label, found: Object.keys(flat).length, data: flat });
    } catch (e: any) {
      if (opts.signal?.aborted) throw e;
      failed.push(p.name);
      await opts.emit({ type: "section", state: "failed", name: p.name, label: p.label, message: e?.message ?? "failed" });
    }
  }));
  if (failed.length === PARTS.length) throw new Error("Something went wrong while extracting profile");
  return { data: merged, failed };
}
