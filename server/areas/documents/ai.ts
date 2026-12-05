/**
 * AI flows of the documents area (spec 03 §3.2–3.7, §4.5, §5.6). Every flow works only from what the user wrote:
 * extraction copies, tailoring rewords and reorders, and a deterministic verifier reverts any rewrite that
 * introduces numbers or employers that were not in the source.
 */
import { z } from "zod";
import { structured, MODELS, assertAi } from "../../lib/ai/openrouter.ts";
import { getProfile, P, type ProfileDoc } from "../../lib/profile.ts";
import { pool } from "../../lib/util.ts";
import { normalizeDate } from "./shared/dates.ts";
import { emptyResumeData, normalizeResumeData, stripHtml, resumeToText, entriesOf, resumeSkills, bulletsOf, type ResumeData, type SectionRef, sectionLabel, fieldTypeOf, entryTitle, isCustom, STANDARD_CODES, recount, writeEntries } from "./shared/sections.ts";
import { addSkillsToResume } from "./shared/fix-apply.ts";
import { countOf, jobTitleOf, skillsIn } from "./shared/ats-checker.ts";
import { SOFT_SKILLS } from "./shared/lexicon.ts";
import { longDate, paragraphs } from "./shared/letters.ts";
import { dateKey } from "./shared/dates.ts";

export type Emit = (e: Record<string, unknown>) => Promise<void> | void;
const NO_INVENT = "Never invent experience, employers, job titles, dates, degrees, certifications, tools or numbers. Use only facts present in the source. If something is missing, leave it out. Keep the candidate's level of ownership: \"helped\", \"contributed to\" or \"was part of\" must not become sole credit (\"helped migrate\" is not \"migrated\"), and \"responsible for\" must not become \"led\" or \"designed\". Never describe the candidate with a domain, skill or depth of experience that only the job description mentions. Never state availability, work arrangement, relocation, notice period or salary wishes the candidate did not give.";
const sys = (s: string) => ({ role: "system" as const, content: s });
const usr = (s: string) => ({ role: "user" as const, content: s });

/* ------------------------------------------------------------- extraction ------------------------------------------------------------- */
const S = z.string().default("");
const Entry = z.object({ title: S, organization: S, city: S, country: S, from: S, to: S, bullets: z.array(z.string()).default([]), description: S });
const ExtractSchema = z.object({
  personal: z.object({ first_name: S, last_name: S, headline: S, email: S, phone: S, city: S, country: S, address: S, linkedin: S, website: S, other_link: S }),
  summary: S,
  experience: z.array(Entry).default([]),
  education: z.array(z.object({ institution: S, degree: S, field_of_study: S, grade: S, city: S, country: S, from: S, to: S, description: S })).default([]),
  skills: z.array(z.object({ category: S, values: z.array(z.string()).default([]) })).default([]),
  projects: z.array(Entry).default([]),
  certifications: z.array(z.object({ title: S, issuer: S, date: S, url: S })).default([]),
  awards: z.array(z.object({ title: S, issuer: S, date: S, description: S })).default([]),
  publications: z.array(z.object({ title: S, publisher: S, date: S, url: S, description: S })).default([]),
  volunteering: z.array(Entry).default([]),
  references: z.array(z.object({ name: S, role: S, company: S, email: S, phone: S })).default([]),
  achievements: z.array(z.string()).default([]),
  other_sections: z.array(z.object({ title: S, items: z.array(z.object({ title: S, subtitle: S, from: S, to: S, description: S })).default([]) })).default([]),
  date_style: z.enum(["year-and-month", "year-only"]).default("year-and-month"),
});
type Extracted = z.output<typeof ExtractSchema>;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const toHtml = (bullets: string[], desc = "") => {
  const b = bullets.map((x) => x.replace(/^[•\-*▪]\s*/, "").trim()).filter(Boolean);
  const p = desc.trim() ? paragraphs(esc(desc.trim()).replace(/&lt;(\/?(p|ul|li|strong|em|br))&gt;/g, "<$1>")) : "";
  return `${p}${b.length ? `<ul>${b.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}`;
};
/** Structured extraction → the flat resume map + order. */
export function extractedToResume(x: Extracted): ResumeData {
  const d = emptyResumeData(); const r = d.resume;
  const set = (k: string, v: unknown) => { if (v !== "" && v != null && !(Array.isArray(v) && !v.length)) r[k] = v; };
  const p = x.personal;
  set("personal-information-first-name_0", p.first_name); set("personal-information-last-name_0", p.last_name); set("personal-information-headline_0", p.headline);
  set("personal-information-email_0", p.email); set("personal-information-phone-number_0", p.phone); set("personal-information-city_0", p.city); set("personal-information-country_0", p.country);
  set("personal-information-address_0", p.address); set("personal-information-linkedin-url_0", p.linkedin.replace(/\?.*$/, "")); set("personal-information-website-url_0", p.website); set("personal-information-extra-link_0", p.other_link);
  if (x.summary.trim()) set("summary-profile_0", paragraphs(esc(x.summary.trim())));
  const entries = (code: string, list: any[], fn: (e: any, i: number) => Record<string, unknown>) => { list.forEach((e, i) => { for (const [f, v] of Object.entries(fn(e, i))) set(`${code}-${f}_${i}`, v); }); };
  entries("work-experience", x.experience, (e) => ({ "job-title": e.title, "company-name": e.organization, city: e.city, country: e.country, "from-date": normalizeDate(e.from), "to-date": normalizeDate(e.to), description: toHtml(e.bullets, e.description) }));
  entries("education", x.education, (e) => ({ "institution-name": e.institution, degree: e.degree, "field-of-study": e.field_of_study, grade: e.grade, city: e.city, country: e.country, "from-date": normalizeDate(e.from), "to-date": normalizeDate(e.to), description: e.description ? toHtml([], e.description) : "" }));
  entries("skill", x.skills.filter((s) => s.values.length), (e) => ({ category: e.category, values: e.values.map((v: string) => v.trim()).filter(Boolean) }));
  entries("project", x.projects, (e) => ({ title: e.title, role: e.organization, city: e.city, country: e.country, "from-date": normalizeDate(e.from), "to-date": normalizeDate(e.to), description: toHtml(e.bullets, e.description) }));
  entries("certification", x.certifications, (e) => ({ title: e.title, issuer: e.issuer, date: normalizeDate(e.date), url: e.url }));
  entries("award", x.awards, (e) => ({ title: e.title, issuer: e.issuer, date: normalizeDate(e.date), description: e.description ? toHtml([], e.description) : "" }));
  entries("publication", x.publications, (e) => ({ title: e.title, publisher: e.publisher, date: normalizeDate(e.date), url: e.url, description: e.description ? toHtml([], e.description) : "" }));
  entries("volunteering", x.volunteering, (e) => ({ role: e.title, "institution-name": e.organization, city: e.city, country: e.country, "from-date": normalizeDate(e.from), "to-date": normalizeDate(e.to), description: toHtml(e.bullets, e.description) }));
  entries("reference", x.references, (e) => ({ "person-name": e.name, role: e.role, company: e.company, email: e.email, "phone-number": e.phone }));
  if (x.achievements.length) set("achievements-description_0", toHtml(x.achievements));
  let custom = 0;
  for (const s of x.other_sections.filter((s) => s.title && s.items.length)) {
    const code = `custom-section-${custom++}`;
    entries(code, s.items, (e) => ({ title: e.title, subtitle: e.subtitle, "from-date": normalizeDate(e.from), "to-date": normalizeDate(e.to), description: e.description ? toHtml([], e.description) : "" }));
    d.sectionsOrder.push({ code, name: s.title, position: custom % 2 ? "left" : "right", is_multiple: true, is_title_editable: true });
  }
  // Show every standard section that got data; hide the default ones that stayed empty only if never used.
  const has = (code: string) => Object.keys(r).some((k) => k.startsWith(`${code}-`));
  for (const h of [...d.hiddenSections]) if (has(h.code)) { d.hiddenSections = d.hiddenSections.filter((x) => x.code !== h.code); d.sectionsOrder.push(h); }
  d.sectionsCount = recount(r);
  return normalizeResumeData(d);
}
export async function extractResumeFromText(text: string, o: { userId: string; language?: string | null; signal?: AbortSignal; source?: "resume" | "linkedin" }): Promise<{ data: ResumeData; dateFormat: string }> {
  assertAi();
  if (text.replace(/\s/g, "").length < 40) throw Object.assign(new Error("We couldn't find readable text in that file. Please upload a text-based PDF or DOCX."), { code: "unreadable" });
  const { data } = await structured({
    model: MODELS.chat, userId: o.userId, usageKind: "documents.extract", signal: o.signal, schema: ExtractSchema, schemaName: "resume_extract", temperature: 0,
    messages: [sys(`You convert ${o.source === "linkedin" ? "a LinkedIn profile export (PDF text or pasted profile text)" : "resume text"} into structured JSON. Copy text exactly as written (same language, same wording). Put each bullet point of a role in bullets. Dates as written (e.g. "Jan 2020", "2019", "Present"). Section titles that don't fit a standard field go to other_sections. ${NO_INVENT}`), usr(text.slice(0, 60000))],
  });
  return { data: extractedToResume(data), dateFormat: data.date_style };
}

/* ------------------------------------------------------------- profile → resume ------------------------------------------------------------- */
/** Profile completeness (spec 06 §3.4): 4 groups × 25 points. */
export function profileCompleteness(doc: ProfileDoc): number {
  const filled = (v: unknown) => (Array.isArray(v) ? v.length > 0 : v && typeof v === "object" ? Object.values(v).some(Boolean) : typeof v === "string" ? v.trim() !== "" : v != null && v !== false);
  const group = (sec: string, fields: string[]) => {
    const keys = Object.keys(doc.data).filter((k) => k.startsWith(`${P}-${sec}-`));
    const idx = [...new Set(keys.map((k) => Number(k.match(/_(\d+)$/)?.[1] ?? 0)))];
    if (!idx.length) return 0;
    const per = 25 / idx.length;
    return idx.reduce((s, i) => s + per * (fields.filter((f) => filled(doc.data[`${P}-${sec}-${f}_${i}`] ?? (f === "values" ? undefined : undefined))).length / fields.length), 0);
  };
  const score = group("personal-information", ["first-name", "last-name", "phone-number", "email", "job-title", "experience-level", "linkedin-url", "city", "country"])
    + group("work-experience", ["job-title", "company-name", "from-date", "to-date", "description", "city"])
    + group("education", ["institution-name", "degree", "field-of-study", "from-date", "to-date"])
    + group("skill", ["category", "values"]);
  return Math.min(Math.round(score), 100);
}
export function profileToResume(doc: ProfileDoc): ResumeData {
  const d = emptyResumeData(); const r = d.resume;
  for (const [k, v] of Object.entries(doc.data)) {
    if (!k.startsWith(`${P}-`)) continue;
    const rest = k.slice(P.length + 1);
    const code = STANDARD_CODES.find((c) => rest.startsWith(`${c}-`));
    if (code && v !== "" && v != null) r[rest] = v;
  }
  if (!r["personal-information-headline_0"] && r["personal-information-job-title_0"]) r["personal-information-headline_0"] = r["personal-information-job-title_0"];
  // Languages → a custom section.
  const langs = Object.entries(doc.data).filter(([k]) => /^user-profile-language-/.test(k));
  if (langs.length) {
    const code = "custom-section-0";
    for (const [k, v] of langs) { const m = k.match(/^user-profile-language-([a-z-]+)_(\d+)$/); if (!m) continue; const f = m[1] === "language" || m[1] === "title" || m[1] === "name" ? "title" : m[1] === "level" || m[1] === "proficiency" ? "subtitle" : null; if (f && v) r[`${code}-${f}_${m[2]}`] = v; }
    d.sectionsOrder.push({ code, name: "Languages", position: "left", is_multiple: true, is_title_editable: true });
  }
  if (r["skill-show-category"] === undefined) r["skill-show-category"] = doc.data[`${P}-skill-show-category`] ?? true;
  for (const h of [...d.hiddenSections]) if (Object.keys(r).some((k) => k.startsWith(`${h.code}-`))) { d.hiddenSections = d.hiddenSections.filter((x) => x.code !== h.code); d.sectionsOrder.push(h); }
  d.sectionsCount = recount(r);
  return normalizeResumeData(d);
}

/* ------------------------------------------------------------- JD skills ------------------------------------------------------------- */
const JdSchema = z.object({ role_title: S, most_important: z.array(z.string()).default([]), secondary: z.array(z.string()).default([]) });
export type JdSkills = { role_title: string; most_important: { skill: string; matched: boolean; matched_evidence: string | null }[]; secondary: { skill: string; matched: boolean; matched_evidence: string | null }[] };
const evidence = (text: string, skill: string) => {
  if (!countOf(text, skill)) return null;
  const line = text.split(/\n/).find((l) => countOf(l, skill) > 0);
  return line ? line.trim().slice(0, 160) : skill;
};
export async function extractJdSkills(userId: string, jd: string, sourceText: string): Promise<JdSkills> {
  let parsed: z.output<typeof JdSchema>;
  try {
    assertAi();
    parsed = (await structured({ model: MODELS.fast, userId, usageKind: "documents.jd_skills", schema: JdSchema, schemaName: "jd_skills", temperature: 0,
      messages: [sys("Extract the skills, tools and qualifications a job description asks for. most_important: core requirements (max 12). secondary: nice-to-haves (max 12). Short names (1-4 words), as written in the job description. Only things a resume can show and a recruiter would search for: technologies, tools, methods, practices, kinds of work, domains, certifications, languages. Leave out years of experience, company values, perks, personality traits and figures of speech. role_title: the job title."), usr(jd.slice(0, 20000))] })).data;
  } catch (e: any) {
    if (e?.code !== "ai_not_configured") console.warn("[documents] jd skills fell back to the lexicon:", e?.message);
    const hard = skillsIn(jd); const soft = skillsIn(jd, SOFT_SKILLS);
    parsed = { role_title: jobTitleOf(jd) ?? "", most_important: hard.slice(0, 12), secondary: [...hard.slice(12), ...soft].slice(0, 12) };
  }
  const uniq = (xs: string[]) => [...new Map(xs.map((x) => x.trim()).filter(Boolean).map((x) => [x.toLowerCase(), x])).values()];
  const map = (xs: string[]) => uniq(xs).map((skill) => { const ev = evidence(sourceText, skill); return { skill, matched: !!ev, matched_evidence: ev }; }).sort((a, b) => Number(b.matched) - Number(a.matched));
  const most = map(parsed.most_important); const sec = map(parsed.secondary).filter((s) => !most.some((m) => m.skill.toLowerCase() === s.skill.toLowerCase()));
  return { role_title: parsed.role_title || jobTitleOf(jd) || "", most_important: most, secondary: sec };
}

/* ------------------------------------------------------------- tailoring ------------------------------------------------------------- */
const TailorSchema = z.object({
  role_title: S,
  headline: S,
  fields: z.array(z.object({ key: z.string(), html: z.string() })).default([]),
  term_evidence: z.array(z.object({ term: z.string(), quote: z.string() })).default([]),
  skill_categories: z.array(z.object({ skill: z.string(), category: z.string() })).default([]),
});
export type Change = { key: string; section: string; section_code: string; label: string; before: string; after: string };
const numbersIn = (s: string) => new Set((stripHtml(s).match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(",", ".")));
/** Rewrite-able fields: headline, summary and descriptions of visible sections. */
function editableFields(d: ResumeData): { key: string; value: string; section: SectionRef; label: string }[] {
  const out: { key: string; value: string; section: SectionRef; label: string }[] = [];
  const vis = d.sectionsOrder.filter((s) => !d.hiddenSections.some((h) => h.code === s.code));
  for (const s of vis) {
    for (const { index, e } of entriesOf(d, s.code)) {
      if (s.code === "summary" && e.profile) out.push({ key: "summary-profile_0", value: e.profile, section: s, label: s.name });
      else if (e.description && (["work-experience", "project", "volunteering", "achievements"].includes(s.code) || isCustom(s.code))) out.push({ key: `${s.code}-description_${index}`, value: e.description, section: s, label: entryTitle(s.code, e, index, s.name) });
    }
  }
  return out;
}
/** Deterministic guard: a rewrite may not introduce numbers that aren't in the original resume. */
export function verifyRewrite(before: string, after: string, resumeText: string): string | null {
  const allowed = new Set([...numbersIn(before), ...numbersIn(resumeText)]);
  const bad = [...numbersIn(after)].filter((n) => !allowed.has(n));
  if (bad.length) return `introduced numbers not in your resume (${bad.slice(0, 3).join(", ")})`;
  if (stripHtml(after).length < Math.min(20, stripHtml(before).length * 0.3)) return "dropped most of the original content";
  return null;
}
const flat = (x: string) => stripHtml(x).toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, " ").trim();
const PRACTICE = /\b(systems?|management|design|development|testing|analysis|architecture|reviews?|engineering|modell?ing|planning|strategy|research|operations|applications?|migrations?|automation|integration|optimi[sz]ation|reporting|support|marketing|sales|leadership|communication|collaboration|delivery|mentoring|documentation|monitoring|deployment|infrastructure|services|pipelines?|platforms?|frameworks?|tooling|standards|practices|processes)$/i;
/** A product, language, tool or certification (Figma, AWS, C++, PMP), as opposed to a kind of work (“design systems”, “code review”). */
export const namedThing = (term: string) => { const t = term.trim(); return /[A-Z]{2,}|[a-z][A-Z]|[0-9+#]|\w\.\w/.test(t) || (skillsIn(t).length > 0 && !(t.includes(" ") && PRACTICE.test(t))); };
/**
 * The posting's own terms may replace the candidate's wording only where the resume already shows the same thing.
 * A term that is new to the resume needs a word-for-word quote from the resume behind it; a named technology or
 * tool can never arrive this way (you either listed it or you did not). Returns the first term that fails.
 */
export function unsupportedTerm(before: string, after: string, resumeText: string, terms: string[], evidence: { term: string; quote: string }[]): string | null {
  const resume = flat(resumeText);
  for (const term of terms) {
    if (!countOf(stripHtml(after), term) || countOf(stripHtml(before), term) || countOf(resumeText, term)) continue;
    if (namedThing(term)) return term;
    const q = evidence.filter((e) => e.term.trim().toLowerCase() === term.toLowerCase()).map((e) => flat(e.quote)).find((x) => x.split(" ").length >= 2 && x.length >= 8 && resume.includes(x));
    if (!q) return term;
  }
  return null;
}
/** Skills the posting asks for go first, in each group and among the groups. Nothing is added or removed. */
export function leadWithJobSkills(d: ResumeData, terms: string[]): { data: ResumeData; changed: boolean } {
  const wanted = (v: unknown) => terms.some((t) => t.toLowerCase() === String(v).trim().toLowerCase() || countOf(String(v), t) > 0 || countOf(t, String(v).trim()) > 0);
  const rows = entriesOf(d, "skill").map(({ e }) => e);
  if (!rows.length) return { data: d, changed: false };
  const sorted = rows.map((e) => { const vals: unknown[] = Array.isArray(e.values) ? e.values : []; return { ...e, values: [...vals.filter(wanted), ...vals.filter((v) => !wanted(v))], hits: vals.filter(wanted).length }; });
  const order = sorted.map((e, i) => ({ e, i })).sort((a, b) => b.e.hits - a.e.hits || a.i - b.i).map(({ e }) => { const { hits: _h, ...rest } = e; return rest; });
  if (JSON.stringify(order) === JSON.stringify(rows)) return { data: d, changed: false };
  return { data: { ...d, resume: writeEntries(d.resume, "skill", order) }, changed: true };
}
export async function tailorResume(userId: string, src: ResumeData, o: { jobDescription: string; selectedSkills?: string[]; measurable?: boolean; language?: string | null; emit?: Emit; signal?: AbortSignal }): Promise<{ data: ResumeData; changes: Change[]; warnings: string[]; roleTitle: string }> {
  assertAi();
  const emit = o.emit ?? (() => {});
  const roleGuess = jobTitleOf(o.jobDescription) ?? "";
  await emit({ type: "jd-analysis", role_title: roleGuess || undefined });
  const fields = editableFields(src);
  const text = resumeToText(src);
  await emit({ type: "evidence-map" });
  const selected = (o.selectedSkills ?? []).map((s) => s.trim()).filter(Boolean);
  // What the posting asks for, in its own words: these are what an employer's system and a recruiter search on.
  const asked = await extractJdSkills(userId, o.jobDescription, text).catch(() => null);
  const terms = asked ? [...asked.most_important, ...asked.secondary].map((x) => x.skill) : [];
  const absent = asked ? [...asked.most_important, ...asked.secondary].filter((x) => !x.matched).map((x) => x.skill) : [];
  const { data: t } = await structured({
    model: MODELS.writer, userId, usageKind: "documents.tailor", signal: o.signal, schema: TailorSchema, schemaName: "tailor", temperature: 0.3,
    messages: [
      sys(`You tailor a resume to a job description. Reword and reorder what the candidate already wrote so the relevant experience and the job's keywords stand out. Keep each field's HTML structure (<p>, <ul><li>). Lead bullets with strong action verbs. ${o.measurable ? "Surface and keep every number, percentage and metric the candidate already wrote, moving them to the front of bullets. " : ""}${NO_INVENT} Never add a skill to a bullet unless the bullet already shows it. Put the bullets that matter most for this job first in each entry. USE THE POSTING'S WORDS: where the candidate's own words describe the same work as one of the posting's terms listed below, say it with the posting's term (a "component library" shared by several teams is a "design system"; "moved legacy services to AWS" is a "migration"). For every posting term you bring into the resume this way, add {term, quote} to term_evidence, where quote is copied word for word from the resume and shows the candidate did exactly that. No quote, no term. Named technologies, tools, languages and certifications are never brought in this way: if the resume does not name it, neither do you. Skills the candidate confirmed: ${selected.join(", ") || "none"} — list them as skills only; do not claim experience, depth or results with one unless the resume text already shows it. Write in ${o.language || "the resume's language"}. Return only fields you changed, using the exact keys given. headline: a job-title style headline for this candidate aimed at the role, built from titles they actually held (empty to keep the current one). skill_categories: a category name for each confirmed skill.`),
      usr(`JOB DESCRIPTION:\n${o.jobDescription.slice(0, 15000)}\n\nPOSTING TERMS NOT YET IN THE RESUME: ${absent.join("; ") || "none"}\nPOSTING TERMS ALREADY IN THE RESUME (keep them, and keep them prominent): ${terms.filter((x) => !absent.includes(x)).join("; ") || "none"}\n\nCURRENT HEADLINE: ${src.resume["personal-information-headline_0"] ?? ""}\n\nRESUME (for context):\n${text.slice(0, 20000)}\n\nFIELDS YOU MAY REWRITE (JSON):\n${JSON.stringify(fields.map((f) => ({ key: f.key, section: f.label, html: f.value })))}`),
    ],
  });
  const resume = { ...src.resume }; const changes: Change[] = []; const warnings: string[] = [];
  const bySection = new Map<string, Change[]>();
  let reverted = 0;
  for (const f of t.fields) {
    const orig = fields.find((x) => x.key === f.key); if (!orig || !f.html.trim()) continue;
    const bad = verifyRewrite(orig.value, f.html, text);
    if (bad) { reverted++; warnings.push(`Kept your original "${orig.label}" because the rewrite ${bad}.`); continue; }
    const loose = unsupportedTerm(orig.value, f.html, text, terms, t.term_evidence);
    if (loose) { reverted++; warnings.push(`Kept your original "${orig.label}" because the rewrite used “${loose}” from the posting without anything in your resume to back it.`); continue; }
    if (stripHtml(f.html) === stripHtml(orig.value)) continue;
    resume[f.key] = f.html;
    const ch = { key: f.key, section: orig.section.name, section_code: orig.section.code, label: orig.label, before: orig.value, after: f.html };
    changes.push(ch); bySection.set(orig.section.code, [...(bySection.get(orig.section.code) ?? []), ch]);
  }
  const heldTitles = entriesOf(src, "work-experience").map(({ e }) => String(e["job-title"] ?? "").toLowerCase());
  const hl = t.headline.trim();
  if (hl && hl !== src.resume["personal-information-headline_0"]) {
    // A headline must echo a title the candidate held (or their current headline); otherwise keep theirs.
    const words = hl.toLowerCase().split(/[^a-z0-9+#]+/).filter((w) => w.length > 2);
    const pool = [...heldTitles, String(src.resume["personal-information-headline_0"] ?? "").toLowerCase()].join(" ");
    // ...and every word must come from the resume, so the job's own domain never becomes a claim ("Ledger Platforms").
    const own = `${pool} ${text.toLowerCase()}`;
    if (words.length && words.filter((w) => pool.includes(w)).length / words.length >= 0.5 && words.every((w) => own.includes(w.replace(/s$/, "")))) {
      changes.push({ key: "personal-information-headline_0", section: "Contact", section_code: "personal-information", label: "Headline", before: src.resume["personal-information-headline_0"] ?? "", after: hl });
      resume["personal-information-headline_0"] = hl;
    } else warnings.push("Kept your headline because the suggested one didn't match what your resume says.");
  }
  let data: ResumeData = { ...src, resume };
  for (const [code, chs] of bySection) { await emit({ type: "section", state: "extracted", action: "tailored", name: sectionLabel(code) === code ? code : chs[0]!.section }); await emit({ type: "partial", data_json: data }); }
  const led = leadWithJobSkills(data, terms);
  if (led.changed) { const before = resumeSkills(data).join(", "); data = led.data; changes.push({ key: "skill", section: "Skills", section_code: "skill", label: "Skills (order)", before, after: resumeSkills(data).join(", ") }); }
  const missingSelected = selected.filter((s) => !resumeSkills(data).some((x) => x.toLowerCase() === s.toLowerCase()));
  if (missingSelected.length) {
    const before = resumeSkills(data).join(", ");
    data = addSkillsToResume(data, missingSelected.map((skill) => ({ skill })), t.skill_categories).data;
    changes.push({ key: "skill", section: "Skills", section_code: "skill", label: "Skills", before, after: resumeSkills(data).join(", ") });
  }
  await emit({ type: "score" });
  await emit({ type: "review" });
  await emit({ type: "verifying" });
  if (reverted) await emit({ type: "repair_round" });
  data.not_analyzed_changes = { ...data.not_analyzed_changes, sections_data_updates: [...new Set([...data.not_analyzed_changes.sections_data_updates, ...changes.map((c) => c.key)])] };
  return { data: normalizeResumeData(data), changes, warnings, roleTitle: t.role_title || roleGuess };
}

/* ------------------------------------------------------------- translation ------------------------------------------------------------- */
const TrSchema = z.object({ items: z.array(z.object({ key: z.string(), value: z.string() })).default([]) });
const NO_TRANSLATE = /(email|phone-number|url|link|-date|dob|profile-picture|show-category|bullet-points|show-links|-display|label)_?\d*$/;
export async function translateResume(userId: string, src: ResumeData, target: string, o: { emit?: Emit; signal?: AbortSignal } = {}): Promise<ResumeData> {
  assertAi();
  const emit = o.emit ?? (() => {});
  const resume = { ...src.resume };
  const sections = [...src.sectionsOrder];
  const groups = sections.map((s) => ({ s, items: Object.entries(resume).filter(([k, v]) => (k.startsWith(`${s.code}-`) && !NO_TRANSLATE.test(k.replace(/_\d+$/, "")) && (typeof v === "string" ? stripHtml(v).trim() : Array.isArray(v) && v.length))).map(([k, v]) => ({ key: k, value: Array.isArray(v) ? v.join(" | ") : String(v) })) }));
  await pool(groups, 4, async ({ s, items }) => {
    const all = [{ key: `__section`, value: s.name }, ...items.filter((i) => !/^personal-information-(first|last)-name/.test(i.key))];
    const { data } = await structured({ model: MODELS.chat, userId, usageKind: "documents.translate", signal: o.signal, schema: TrSchema, schemaName: "translate", temperature: 0,
      messages: [sys(`Translate each value into ${target}. Keep HTML tags exactly, keep names of companies, schools, products and technologies as they are, keep " | " separators. Return every key with its translated value. Translate only; do not add or remove content.`), usr(JSON.stringify(all))] });
    for (const it of data.items) {
      if (it.key === "__section") { const i = sections.findIndex((x) => x.code === s.code); if (i >= 0 && it.value.trim()) sections[i] = { ...sections[i]!, name: it.value.trim() }; continue; }
      if (!(it.key in resume)) continue;
      resume[it.key] = Array.isArray(resume[it.key]) ? it.value.split("|").map((x) => x.trim()).filter(Boolean) : it.value;
    }
    await emit({ type: "section", state: "extracted", action: "translated", name: s.name });
  });
  const hidden = src.hiddenSections.map((h) => ({ ...h, name: sections.find((s) => s.code === h.code)?.name ?? h.name }));
  return normalizeResumeData({ ...src, resume, sectionsOrder: sections, hiddenSections: hidden });
}

/* ------------------------------------------------------------- AI writer ------------------------------------------------------------- */
const WriterSchema = z.object({ options: z.array(z.string()).min(1).max(4) });
export async function writeDescription(userId: string, b: { resume: ResumeData; field_key: string; section_name?: string; instructions?: string; language?: string; measurable?: boolean; job_description?: string | null; job_title?: string | null }): Promise<string[]> {
  assertAi();
  const m = b.field_key.match(/^(.*)-(description|profile)_(\d+)$/);
  if (!m) throw Object.assign(new Error("AI Writer works on description fields"), { status: 400 });
  const code = m[1]!, i = Number(m[3]);
  const entry = Object.fromEntries(Object.entries(b.resume.resume).filter(([k]) => k.startsWith(`${code}-`) && k.endsWith(`_${i}`)).map(([k, v]) => [k.slice(code.length + 1).replace(/_\d+$/, ""), typeof v === "string" ? stripHtml(v) : v]));
  const skills = resumeSkills(b.resume);
  const isSummary = code === "summary";
  const { data } = await structured({ model: MODELS.writer, userId, usageKind: "documents.ai_writer", schema: WriterSchema, schemaName: "ai_writer", temperature: 0.7,
    messages: [sys(`You write ${isSummary ? "a professional resume summary (2-4 sentences, as <p>)" : `the description for one ${b.section_name ?? sectionLabel(code)} entry as 3-6 concise bullets (<ul><li>)`}. Return 3 distinct options as HTML. Lead with strong action verbs, no personal pronouns, no buzzwords. ${b.measurable ? "Where the candidate's text has numbers or results, put them up front; if there are none, you may add a clearly bracketed placeholder such as [X%] for the candidate to fill in. " : ""}${NO_INVENT} Write in ${b.language || "US English"}.${b.instructions ? ` Follow these instructions from the candidate: ${b.instructions}` : ""}`),
      usr(`${b.job_description ? `TARGET JOB DESCRIPTION:\n${b.job_description.slice(0, 6000)}\n\n` : ""}${b.job_title ? `TARGET TITLE: ${b.job_title}\n` : ""}SKILLS: ${skills.join(", ")}\n\n${isSummary ? `RESUME:\n${resumeToText(b.resume).slice(0, 12000)}` : `ENTRY:\n${JSON.stringify(entry)}\n\nRESUME CONTEXT:\n${resumeToText(b.resume).slice(0, 6000)}`}`)] });
  return data.options.map((x) => (/<[a-z]/i.test(x) ? x : paragraphs(x)));
}

/* ------------------------------------------------------------- fix with AI ------------------------------------------------------------- */
const FixSchema = z.object({ items: z.array(z.object({ section_code: z.string(), field_code: z.string(), section_index: z.number().int(), existing_text: z.string(), new_text: z.string() })).default([]) });
export type FixOut = { section_name: string; field_name: string; section_code: string; field_code: string; section_index: number; existing_text: string; new_text: string };
/** Reverse-chronological fix is deterministic: sort work experience by start/end date, newest first. */
export function sortWorkExperience(d: ResumeData): ResumeData {
  const n = d.sectionsCount["work-experience"] ?? 1;
  const es = Array.from({ length: n }, (_, i) => Object.fromEntries(Object.entries(d.resume).filter(([k]) => k.startsWith("work-experience-") && new RegExp(`_${i}$`).test(k)).map(([k, v]) => [k.replace(/_\d+$/, ""), v])));
  const key = (e: Record<string, any>) => (dateKey(e["work-experience-to-date"]) ?? 0) * 1e6 + (dateKey(e["work-experience-from-date"]) ?? 0);
  const sorted = [...es].sort((a, b) => key(b) - key(a));
  const resume = Object.fromEntries(Object.entries(d.resume).filter(([k]) => !k.startsWith("work-experience-")));
  sorted.forEach((e, i) => { for (const [k, v] of Object.entries(e)) resume[`${k}_${i}`] = v; });
  return { ...d, resume };
}
export async function fixWithAi(userId: string, b: { subheading: string; data: any; resume: ResumeData; language?: string | null }): Promise<FixOut[] | { resume: ResumeData }> {
  if (b.subheading === "reverse_chronological_order") return { resume: sortWorkExperience(b.resume) };
  assertAi();
  const d = b.resume; const text = resumeToText(d);
  const sec = (code: string) => d.sectionsOrder.find((s) => s.code === code)?.name ?? sectionLabel(code);
  let task: string; let candidates: { section_code: string; field_code: string; section_index: number; text: string }[] = [];
  const fieldOf = (key: string) => { const m = key.match(/^(.*?)-(description|profile|headline)_(\d+)$/); return m ? { section_code: m[1]!, field_code: m[2]!, section_index: Number(m[3]) } : null; };
  const allDesc = Object.entries(d.resume).filter(([k, v]) => /-(description|profile)_\d+$/.test(k) && typeof v === "string" && stripHtml(v).trim()).map(([k, v]) => ({ ...fieldOf(k)!, text: String(v) })).filter((x) => !d.hiddenSections.some((h) => h.code === x.section_code));
  const one = (x: any) => { const sc = x?.section_code, fc = x?.field_code, si = Number(x?.section_index ?? 0); const key = `${sc}-${fc}_${si}`; return sc && fc && typeof d.resume[key] === "string" ? [{ section_code: sc, field_code: fc, section_index: si, text: String(d.resume[key]) }] : []; };
  switch (b.subheading) {
    case "hard_skills": case "soft_skills":
      task = `Weave the keyword "${b.data?.skill}" into 1-3 existing sentences or bullets where the candidate's text already shows that skill. If no sentence genuinely supports it, return no items.`; candidates = allDesc.filter((x) => x.section_code !== "summary" || true); break;
    case "number_of_bullet_points": task = `Restructure this field into 3-6 concise bullets (<ul><li>) using only the content already there. Issue: ${b.data?.current_suggestion ?? ""}`; candidates = one(b.data); break;
    case "measurable_results": task = `Rewrite to lead with strong action verbs and make the outcome clear. Keep every existing number. If there is no number, do not invent one: add a bracketed placeholder such as [X%] or [N] for the candidate to fill in. Issue: ${b.data?.current_suggestion ?? ""}`; candidates = one(b.data); break;
    case "summary": task = `Rewrite the professional summary (2-4 sentences in <p>) so it communicates the candidate's value using facts from the resume. Suggestion: ${b.data?.current_suggestion ?? ""}`; candidates = [{ section_code: "summary", field_code: "profile", section_index: 0, text: String(d.resume["summary-profile_0"] ?? "") }]; break;
    case "headline": task = `Write a concise headline (plain text, max 10 words) based on titles the candidate held. Suggestion: ${b.data?.current_suggestion ?? ""}`; candidates = [{ section_code: "personal-information", field_code: "headline", section_index: 0, text: String(d.resume["personal-information-headline_0"] ?? "") }]; break;
    case "avoid_buzzwords": task = `Rewrite the sentence to replace the buzzword "${b.data?.buzzword}" with concrete wording from the candidate's own content. Sentence: "${b.data?.sentence}"`; candidates = allDesc.filter((x) => stripHtml(x.text).includes(String(b.data?.sentence ?? "").slice(0, 40))); break;
    case "avoid_personal_pronouns": task = `Rewrite the sentence without the personal pronoun "${b.data?.personal_pronoun}". Sentence: "${b.data?.sentence}"`; candidates = allDesc.filter((x) => stripHtml(x.text).includes(String(b.data?.sentence ?? "").slice(0, 40))); break;
    case "avoid_overused_keywords": task = `Rewrite the sentence to vary the overused word "${b.data?.overused_keyword}" with a precise synonym. Sentence: "${b.data?.sentence}"`; candidates = allDesc.filter((x) => stripHtml(x.text).includes(String(b.data?.sentence ?? "").slice(0, 40))); break;
    case "bullet_points_readability": case "passive_voice": task = `Rewrite the sentence to be clear, concise and in active voice. Sentence: "${b.data?.sentence ?? b.data?.value}"`; candidates = allDesc.filter((x) => stripHtml(x.text).includes(String(b.data?.sentence ?? b.data?.value ?? "").slice(0, 40))); break;
    default: throw Object.assign(new Error("Unknown fix type"), { status: 400 });
  }
  if (!candidates.length && b.data?.sentence) candidates = allDesc;
  if (!candidates.length) return [];
  const whole = ["number_of_bullet_points", "measurable_results", "summary", "headline"].includes(b.subheading);
  const { data } = await structured({ model: MODELS.writer, userId, usageKind: "documents.fix", schema: FixSchema, schemaName: "fix", temperature: 0.3,
    messages: [sys(`You improve a resume. ${task} ${NO_INVENT} Write in ${b.language || "the resume's language"}. For each change return section_code, field_code, section_index exactly as given, existing_text = ${whole ? "the whole current field value" : "the exact sentence/bullet text you are replacing, copied verbatim (plain text, no HTML)"}, new_text = ${whole ? "the new field value (HTML for descriptions, plain text for headline)" : "the replacement text (plain text)"}.`),
      usr(`RESUME:\n${text.slice(0, 12000)}\n\nFIELDS:\n${JSON.stringify(candidates.slice(0, 30))}`)] });
  const out: FixOut[] = [];
  for (const it of data.items) {
    const key = `${it.section_code}-${it.field_code}_${it.section_index}`;
    if (!(key in d.resume) || !it.new_text.trim()) continue;
    const bad = verifyRewrite(it.existing_text || String(d.resume[key]), it.new_text.replace(/\[[^\]]*\]/g, ""), text);
    if (bad) continue;
    out.push({ ...it, section_name: sec(it.section_code), field_name: it.field_code === "profile" ? "Summary" : it.field_code === "headline" ? "Headline" : "Description", existing_text: whole ? String(d.resume[key]) : it.existing_text });
  }
  return out;
}

/* ------------------------------------------------------------- skill categories ------------------------------------------------------------- */
const CatSchema = z.object({ items: z.array(z.object({ skill: z.string(), category: z.string() })).default([]) });
export async function categorizeSkills(userId: string, current: Record<string, any>, skills: string[]): Promise<{ skill: string; category: string }[]> {
  if (!skills.length) return [];
  const cats = Object.entries(current).filter(([k]) => /^skill-category_\d+$/.test(k)).map(([, v]) => String(v)).filter(Boolean);
  const fallback = () => skills.map((skill) => ({ skill, category: SOFT_SKILLS.some((s) => s.toLowerCase() === skill.toLowerCase()) ? "Soft Skills" : cats[0] ?? "Hard Skills" }));
  try {
    assertAi();
    const { data } = await structured({ model: MODELS.fast, userId, usageKind: "documents.skill_category", schema: CatSchema, schemaName: "skill_category", temperature: 0,
      messages: [sys("Assign each new skill to the best existing category name (copy it exactly), or a short new category if none fits."), usr(JSON.stringify({ existing_categories: cats, new_skills: skills }))] });
    const got = new Map(data.items.map((i) => [i.skill.toLowerCase(), i.category]));
    return skills.map((skill) => ({ skill, category: got.get(skill.toLowerCase()) || fallback().find((f) => f.skill === skill)!.category }));
  } catch { return fallback(); }
}

/* ------------------------------------------------------------- cover letters ------------------------------------------------------------- */
const CoverSchema = z.object({ subject: S, greeting: S, opening_text: S, main_content: S, closing_content: S, closing_salutation: S, hiring_manager_name: S, company: S, job_title: S });
const CoverExtractSchema = CoverSchema.extend({ name: S, email: S, phone: S, address: S, linkedin: S, date: S, signature: S });
function coverMapFrom(x: Partial<z.output<typeof CoverExtractSchema>>, user: { name?: string; email?: string; phone?: string; address?: string; linkedin?: string; jobTitle?: string }): Record<string, any> {
  const m: Record<string, any> = {
    "user-information-name_0": x.name || user.name || "", "user-information-email_0": x.email || user.email || "", "user-information-phone-number_0": x.phone || user.phone || "",
    "user-information-address_0": x.address || user.address || "", "user-information-linkedin-url_0": x.linkedin || user.linkedin || "", "user-information-job-title_0": user.jobTitle || "",
    date_0: x.date || longDate(), "hiring-manager-details-name_0": x.hiring_manager_name ?? "", "hiring-manager-details-company_0": x.company ?? "",
    subject_0: x.subject ?? "", greeting_0: x.greeting ?? "", "opening-text_0": paragraphs(x.opening_text ?? ""), "letter-main-content_0": paragraphs(x.main_content ?? ""),
    "closing-content_0": paragraphs(x.closing_content ?? ""), "closing-salutation_0": x.closing_salutation ?? "", signature_0: x.signature || x.name || user.name || "",
  };
  return Object.fromEntries(Object.entries(m).filter(([, v]) => v !== ""));
}
export function resumeContact(d: ResumeData) {
  const r = d.resume; const g = (f: string) => r[`personal-information-${f}_0`] ?? "";
  return { name: [g("first-name"), g("last-name")].filter(Boolean).join(" "), email: g("email"), phone: g("phone-number"), address: [g("city"), g("country")].filter(Boolean).join(", "), linkedin: g("linkedin-url"), jobTitle: g("headline") };
}
export async function generateCoverLetterMap(userId: string, o: { resume?: ResumeData | null; resumeText?: string | null; jobDescription: string; language?: string | null; signal?: AbortSignal }): Promise<Record<string, any>> {
  assertAi();
  const text = o.resume ? resumeToText(o.resume) : (o.resumeText ?? "");
  if (!text.trim()) throw Object.assign(new Error("Resume is missing!"), { status: 400 });
  const { data } = await structured({ model: MODELS.writer, userId, usageKind: "documents.cover_letter", signal: o.signal, schema: CoverSchema, schemaName: "cover_letter", temperature: 0.6,
    messages: [sys(`Write a tailored, specific cover letter (about 250-350 words) for this candidate and job. opening_text: 1 paragraph. main_content: 1-2 paragraphs separated by a blank line, linking the candidate's real experience to the job's needs. closing_content: 1 short paragraph. Plain text. company/hiring_manager_name/job_title: from the job description when stated, else empty. ${NO_INVENT} Write in ${o.language || "US English"}.`),
      usr(`JOB DESCRIPTION:\n${o.jobDescription.slice(0, 12000)}\n\nCANDIDATE RESUME:\n${text.slice(0, 15000)}`)] });
  const contact = o.resume ? resumeContact(o.resume) : {};
  const m = coverMapFrom(data, contact);
  if (!m.greeting_0) m.greeting_0 = data.hiring_manager_name ? `Dear ${data.hiring_manager_name},` : "Dear Hiring Manager,";
  return m;
}
export async function extractCoverLetterMap(userId: string, text: string): Promise<Record<string, any>> {
  assertAi();
  if (text.replace(/\s/g, "").length < 40) throw Object.assign(new Error("We couldn't find readable text in that file."), { status: 400 });
  const { data } = await structured({ model: MODELS.chat, userId, usageKind: "documents.cover_extract", schema: CoverExtractSchema, schemaName: "cover_extract", temperature: 0,
    messages: [sys("Split this cover letter into its parts. Copy the text exactly; do not rewrite. main_content holds the body paragraphs between the opening and the closing, separated by blank lines."), usr(text.slice(0, 20000))] });
  return coverMapFrom(data, {});
}
const CoverAnalysisSchema = z.object({ score: z.number().min(0).max(10), summary_statement: S, good_points: z.array(z.string()).default([]), improvement_areas: z.array(z.string()).default([]), ats_keywords: z.array(z.string()).default([]) });
export async function analyzeCoverLetter(userId: string, letter: string, jd: string) {
  assertAi();
  const { data } = await structured({ model: MODELS.judge, userId, usageKind: "documents.cover_analyze", schema: CoverAnalysisSchema, schemaName: "cover_analysis", temperature: 0,
    messages: [sys("You review a cover letter against a job description like an experienced recruiter. score: 0-10 (10 = outstanding fit, specific, well structured). summary_statement: 1-2 sentences. good_points and improvement_areas: 2-5 short items each. ats_keywords: job-description keywords that appear in the letter."), usr(`JOB DESCRIPTION:\n${jd.slice(0, 12000)}\n\nCOVER LETTER:\n${letter.slice(0, 12000)}`)] });
  // Keywords must actually be in the letter.
  data.ats_keywords = [...new Set([...data.ats_keywords.filter((k) => countOf(letter, k) > 0), ...skillsIn(jd).filter((s) => countOf(letter, s) > 0)])].slice(0, 20);
  return data;
}

/* ------------------------------------------------------------- resignation letters ------------------------------------------------------------- */
const ResignSchema = z.object({ subject: S, greeting: S, resignation_statement: S, thanks_for_opportunities: S, help_during_transition: S, closing_content: S, closing_salutation: S });
export async function generateResignationMap(userId: string, o: { industry: string; jobTitle: string; reason: string; profile?: ProfileDoc | null }): Promise<Record<string, any>> {
  assertAi();
  const doc = o.profile ?? getProfile(userId);
  const g = (f: string) => doc.data[`${P}-personal-information-${f}_0`] ?? "";
  const name = [g("first-name"), g("last-name")].filter(Boolean).join(" ");
  const company = doc.data[`${P}-work-experience-company-name_0`] ?? "";
  const { data } = await structured({ model: MODELS.writer, userId, usageKind: "documents.resignation", schema: ResignSchema, schemaName: "resignation", temperature: 0.5,
    messages: [sys("Write a professional, warm, concise resignation letter. Each part is 1 short paragraph of plain text. Say the last day will be [Last Working Day]; never assume a notice period, because it depends on the contract. Do not invent names, dates, company details, projects, or what the work or team was like; use placeholders like [Manager's Name] when needed."),
      usr(`Industry: ${o.industry}\nJob title: ${o.jobTitle}\nReason for leaving: ${o.reason}\n${name ? `Employee name: ${name}\n` : ""}${company ? `Company: ${company}\n` : ""}`)] });
  const m: Record<string, any> = {
    "user-information-resignation-name_0": name, "user-information-resignation-job-title_0": o.jobTitle, "user-information-resignation-company_0": company,
    "user-information-resignation-email_0": g("email"), "user-information-resignation-phone-number_0": g("phone-number"), "user-information-resignation-address_0": [g("city"), g("country")].filter(Boolean).join(", "),
    "resignation-date_0": longDate(), "hiring-manager-details-resignation-company_0": company,
    "subject-resignation_0": data.subject || `Resignation – ${name || o.jobTitle}`, "greeting-resignation_0": data.greeting || "Dear [Manager's Name],",
    "resignation-statement_0": paragraphs(data.resignation_statement), "thanks-for-opportunities_0": paragraphs(data.thanks_for_opportunities), "help-during-transition_0": paragraphs(data.help_during_transition),
    "closing-content-resignation_0": paragraphs(data.closing_content), "closing-salutation-resignation_0": data.closing_salutation || "Sincerely,", "signature-resignation_0": name,
  };
  return Object.fromEntries(Object.entries(m).filter(([, v]) => v !== ""));
}
/** Plain text from resume data (for analyzers / prompts), re-exported for routes. */
export { resumeToText, bulletsOf, fieldTypeOf };
