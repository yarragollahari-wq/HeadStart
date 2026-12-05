/**
 * Resume analyzer (spec 03 §1.11, §2.5, §5.1–5.5). Deterministic rules for structure, contact, dates, bullets,
 * pronouns, buzzwords, passive voice, readability and overused words; the LLM only adds what rules can't do well
 * (JD requirement analysis, spelling beyond the common-misspellings list). Works without an AI key.
 */
import { z } from "zod";
import { structured, MODELS, aiConfigured } from "../../lib/ai/openrouter.ts";
import { entriesOf, bulletsOf, stripHtml, resumeToText, visibleSections, entryTitle, type ResumeData } from "./shared/sections.ts";
import { HARD_SKILLS, SOFT_SKILLS, BUZZWORDS, MISSPELLINGS, ACTION_VERBS, WEAK_OPENERS } from "./shared/lexicon.ts";
import { countOf, skillsIn } from "./shared/ats-checker.ts";
import { dateKey } from "./shared/dates.ts";
import { isEnglish, scoreColor } from "./shared/constants.ts";
import { categorizeSkills } from "./ai.ts";

export type Block<T> = { heading_code: string; heading_name: string; percentage: number | null; color_code: string; number_of_issues: number; content: T };
const block = <T>(code: string, name: string, pct: number | null, issues: number, content: T): Block<T> => ({ heading_code: code, heading_name: name, percentage: pct == null ? null : Math.max(0, Math.min(100, Math.round(pct))), color_code: scoreColor(pct), number_of_issues: issues, content });
const color = (ok: boolean) => (ok ? "green" : "red");

const MUST = [["personal-information", "Contact Details"], ["summary", "Professional Summary"], ["education", "Education"], ["work-experience", "Work Experience"], ["skill", "Skills"]] as const;
const NICE = [["project", "Projects"], ["certification", "Certifications"], ["award", "Awards"], ["volunteering", "Volunteering"], ["achievements", "Achievements"], ["publication", "Publications"]] as const;
const MSG: Record<string, string> = {
  "personal-information": "Your contact details let recruiters reach you.", summary: "A snapshot of your experience and value.", education: "Your academic background.",
  "work-experience": "Showcases your work history.", skill: "The expertise you offer.", project: "Projects show applied skills.", certification: "Certifications validate your expertise.",
  award: "Awards highlight recognition.", volunteering: "Volunteering shows initiative and values.", achievements: "Key achievements stand out to recruiters.", publication: "Publications show thought leadership.",
};
export function mustHaveSections(d: ResumeData) {
  const vis = visibleSections(d).map((s) => s.code);
  const present = (c: string) => vis.includes(c) && entriesOf(d, c).length > 0;
  const name = (c: string, def: string) => d.sectionsOrder.find((s) => s.code === c)?.name ?? def;
  const missing = MUST.filter(([c]) => !present(c)).map(([c, n]) => ({ section_code: c, section_name: name(c, n), section_message: `${n} section is missing. ${MSG[c]}` }));
  const ok = MUST.filter(([c]) => present(c)).map(([c, n]) => ({ section_code: c, section_name: name(c, n), section_message: MSG[c]! }));
  const nice = NICE.filter(([c]) => !present(c)).map(([c, n]) => ({ section_code: c, section_name: name(c, n), section_message: MSG[c]! }));
  return block("must-have-sections", "Must-Have Sections", (ok.length / MUST.length) * 100, missing.length, [
    { subheading_code: "missing-sections", subheading_name: "Missing Sections", sections: missing },
    { subheading_code: "present-sections", subheading_name: "Present Sections", sections: ok },
    { subheading_code: "good-to-have-sections", subheading_name: "Good to Have Sections", sections: nice.slice(0, 4) },
  ]);
}

/* ---------------------------------------------------------------- JD tailoring ---------------------------------------------------------------- */
const JdAnalysis = z.object({
  hard_skills: z.array(z.string()).default([]), soft_skills: z.array(z.string()).default([]),
  requirements: z.array(z.object({ category: z.string(), suggestion: z.string(), met: z.boolean() })).default([]),
});
export async function jdTailoring(userId: string, d: ResumeData, jd: string | null | undefined) {
  if (!jd || jd.trim().length < 10) return block("job-description-tailoring", "Job Description Tailoring", null, 0, null);
  const text = resumeToText(d);
  let hard = skillsIn(jd, HARD_SKILLS), soft = skillsIn(jd, SOFT_SKILLS);
  let requirements: { category: string; suggestion: string; color_code: string }[] = [];
  if (aiConfigured()) {
    try {
      const { data } = await structured({ model: MODELS.fast, userId, usageKind: "documents.analyze_jd", schema: JdAnalysis, schemaName: "jd_analysis", temperature: 0,
        messages: [{ role: "system", content: "Compare a resume with a job description. hard_skills: technical skills/tools/keywords the job asks for (max 15, short, as written in the JD). soft_skills: behavioural skills the job asks for, each a named skill of 1-3 words such as \"Mentoring\" or \"Stakeholder management\", never a duty or a phrase copied from the JD (max 8). requirements: check education, job title, years of work experience and certifications the JD requires; for each, met=true if the resume satisfies it and a one-sentence suggestion." },
          { role: "user", content: `JOB DESCRIPTION:\n${jd.slice(0, 12000)}\n\nRESUME:\n${text.slice(0, 15000)}` }] });
      const merge = (a: string[], b: string[]) => [...new Map([...a, ...b].map((x) => [x.toLowerCase().trim(), x.trim()])).values()].filter(Boolean);
      hard = merge(data.hard_skills, hard).slice(0, 20); soft = merge(data.soft_skills, soft).slice(0, 10);
      requirements = data.requirements.map((r) => ({ category: r.category, suggestion: r.suggestion, color_code: color(r.met) }));
    } catch (e: any) { console.warn("[documents] JD analysis fell back to rules:", e?.message); }
  }
  const row = (skill: string) => { const jc = Math.max(1, countOf(jd, skill)); const rc = countOf(text, skill); const ok = rc > 0; return { skill, job_description_count: jc, resume_count: rc, color_code: color(ok), show_add: !ok, show_fix_with_ai: !ok }; };
  const hs = hard.map(row), ss = soft.map(row);
  if (!requirements.length) {
    const title = jd.split(/\n/)[0]!.trim();
    const hasTitle = title.length < 70 && countOf(text, title) > 0;
    requirements = [{ category: "Job Title", suggestion: hasTitle ? "Your resume mentions the job title." : `Add the target job title "${title.slice(0, 60)}" to your headline if it matches your experience.`, color_code: color(hasTitle) }];
  }
  const pct = (xs: { color_code: string }[]) => (xs.length ? xs.filter((x) => x.color_code === "green").length / xs.length : 1);
  const p = (pct(hs) * 0.7 + pct(ss) * 0.15 + pct(requirements) * 0.15) * 100;
  const issues = [...hs, ...ss, ...requirements].filter((x) => x.color_code !== "green").length;
  return block("job-description-tailoring", "Job Description Tailoring", p, issues, { hard_skills: hs, soft_skills: ss, requirements_analysis: requirements });
}

/* ---------------------------------------------------------------- grammar & readability ---------------------------------------------------------------- */
type Loc = { section_name: string; section_code: string; section_index: number; field_code: string; field_name: string };
function descFields(d: ResumeData): (Loc & { value: string })[] {
  const out: (Loc & { value: string })[] = [];
  for (const s of visibleSections(d)) for (const { index, e } of entriesOf(d, s.code)) {
    const label = s.code === "summary" || s.code === "achievements" ? s.name : `${s.name} - ${entryTitle(s.code, e, index, s.name)}`;
    if (typeof e.profile === "string") out.push({ section_name: label, section_code: s.code, section_index: index, field_code: "profile", field_name: "Summary", value: e.profile });
    if (typeof e.description === "string") out.push({ section_name: label, section_code: s.code, section_index: index, field_code: "description", field_name: "Description", value: e.description });
    if (s.code === "personal-information" && e.headline) out.push({ section_name: s.name, section_code: s.code, section_index: 0, field_code: "headline", field_name: "Headline", value: e.headline });
  }
  return out;
}
const sentencesOf = (html: string) => bulletsOf(html).flatMap((b) => b.split(/(?<=[.!?])\s+(?=[A-Z])/)).map((s) => s.trim()).filter((s) => s.length > 3);
const syllables = (w: string) => { const x = w.toLowerCase().replace(/[^a-z]/g, ""); if (x.length <= 3) return 1; return Math.max(1, (x.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "").match(/[aeiouy]{1,2}/g) ?? []).length); };
export function flesch(s: string) { const w = s.split(/\s+/).filter(Boolean); if (w.length < 4) return 100; return 206.835 - 1.015 * w.length - 84.6 * (w.reduce((a, x) => a + syllables(x), 0) / w.length); }
const PASSIVE = /\b(?:is|are|was|were|be|been|being)\s+(?:\w+ly\s+)?(?!(?:able|responsible|based|located|interested|excited|passionate|known|eager)\b)(\w{3,}(?:ed|en))\b/i;
const SpellSchema = z.object({ mistakes: z.array(z.object({ key: z.string(), incorrect_word: z.string(), correct_word: z.string(), sentence: z.string() })).default([]) });
export async function grammarChecks(userId: string, d: ResumeData, language?: string | null) {
  const fields = descFields(d);
  const spelling: any[] = [];
  const seen = new Set<string>();
  const addSpell = (f: Loc & { value: string }, wrong: string, right: string, sentence: string) => {
    const k = `${f.section_code}-${f.field_code}_${f.section_index}:${wrong.toLowerCase()}`; if (seen.has(k) || wrong.toLowerCase() === right.toLowerCase()) return; seen.add(k);
    spelling.push({ section_name: f.section_name, section_code: f.section_code, section_index: f.section_index, field_code: f.field_code, value: sentence, incorrect_sentence: sentence, incorrect_word: wrong, correct_word: right });
  };
  for (const f of fields) for (const s of sentencesOf(f.value)) for (const w of s.match(/[A-Za-z]+/g) ?? []) { const r = MISSPELLINGS[w.toLowerCase()]; if (r) addSpell(f, w, r, s); }
  if (aiConfigured() && isEnglish(language) && fields.length) {
    try {
      const { data } = await structured({ model: MODELS.fast, userId, usageKind: "documents.spelling", schema: SpellSchema, schemaName: "spelling", temperature: 0,
        messages: [{ role: "system", content: "Find genuine spelling mistakes only (not style, not brand names, not technical terms, not British vs American spelling). For each: the field key, the misspelled word exactly as written, the correction, and the sentence it is in. Return an empty list when there are none." },
          { role: "user", content: JSON.stringify(fields.map((f) => ({ key: `${f.section_code}-${f.field_code}_${f.section_index}`, text: stripHtml(f.value) }))) }] });
      for (const m of data.mistakes) { const f = fields.find((x) => `${x.section_code}-${x.field_code}_${x.section_index}` === m.key); if (f && new RegExp(`\\b${m.incorrect_word.replace(/[^\p{L}\p{N}]/gu, "")}\\b`, "iu").test(stripHtml(f.value))) addSpell(f, m.incorrect_word, m.correct_word, m.sentence); }
    } catch (e: any) { console.warn("[documents] spelling check fell back to rules:", e?.message); }
  }
  const bulletIssues: any[] = [];
  let totalBullets = 0;
  for (const { index, e } of entriesOf(d, "work-experience")) {
    const n = bulletsOf(e.description).length; totalBullets += n;
    const name = d.sectionsOrder.find((s) => s.code === "work-experience")?.name ?? "Work Experience";
    if (n < 3 || n > 8) bulletIssues.push({ section_name: `${name} - ${entryTitle("work-experience", e, index, name)}`, section_code: "work-experience", section_index: index, field_code: "description", field_name: "Description", value: e.description ?? "", issue_text: n === 0 ? "Add 3-6 bullet points describing what you did and the results you achieved." : n < 3 ? `Only ${n} bullet point${n === 1 ? "" : "s"}. Add more (3-6) to show the scope of your work.` : `${n} bullet points is a lot for one role. Keep the 6-8 strongest.` });
  }
  const passive: any[] = []; const readability: any[] = [];
  for (const f of fields) for (const s of sentencesOf(f.value)) {
    if (PASSIVE.test(s)) passive.push({ ...f, value: s, sentence: s });
    const words = s.split(/\s+/).length;
    if (words > 35 || (words > 12 && flesch(s) < 10)) readability.push({ ...f, value: s, sentence: s, issue_text: words > 35 ? `This sentence has ${words} words. Split it or cut it down.` : "This sentence is hard to read. Use shorter words and one idea per bullet." });
  }
  const workBullets = { total: totalBullets, ok: totalBullets === 0 || (totalBullets >= 12 && totalBullets <= 20) || entriesOf(d, "work-experience").length < 3 };
  const issues = spelling.length + bulletIssues.length + passive.length + readability.length;
  const pct = 100 - Math.min(100, spelling.length * 12 + bulletIssues.length * 8 + passive.length * 4 + readability.length * 5);
  return block("grammar-checks", "Spelling, Grammar & Readability", pct, issues, {
    spelling_mistakes: spelling, number_of_bullet_points: bulletIssues, passive_voice: passive.slice(0, 15), bullet_points_readability: readability.slice(0, 15), work_experience_bullet_points: workBullets,
  });
}

/* ---------------------------------------------------------------- recruiter checks ---------------------------------------------------------------- */
const REQUIRED: Record<string, [string, string][]> = {
  "work-experience": [["job-title", "Job Title"], ["company-name", "Company Name"], ["from-date", "From Date"], ["to-date", "To Date"], ["description", "Description"]],
  education: [["institution-name", "Institution Name"], ["degree", "Degree"], ["from-date", "From Date"], ["to-date", "To Date"]],
  project: [["title", "Project Title"], ["description", "Description"]],
  certification: [["title", "Certification Name"], ["issuer", "Issuer"]],
};
const STOP = new Set("a an the and or of to in on for with at by from as is are was were be been this that these those it its into over under across via per my our your their our using use used within while more most".split(" "));
export function recruiterChecks(d: ResumeData) {
  const r = d.resume; const g = (f: string) => String(r[`personal-information-${f}_0`] ?? "").trim();
  const contact = [
    { field_name: "Email", field_code: "email", has_issue: !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(g("email")), issue_text: g("email") ? "Your email address doesn't look valid." : "Add an email address so recruiters can reach you." },
    { field_name: "Phone", field_code: "phone-number", has_issue: g("phone-number").replace(/\D/g, "").length < 7, issue_text: "Add a phone number with country code." },
    { field_name: "LinkedIn", field_code: "linkedin-url", has_issue: !/linkedin\.com\/in\//i.test(g("linkedin-url")), issue_text: g("linkedin-url") ? "Use your full LinkedIn profile URL (linkedin.com/in/...)." : "Add your LinkedIn profile URL." },
    { field_name: "Location", field_code: "city", has_issue: !g("city") && !g("country") && !g("address"), issue_text: "Add your city and country. Many searches filter by location." },
  ].map((x) => ({ ...x, section_code: "personal-information", section_index: 0, issue_text: x.has_issue ? x.issue_text : "" }));
  const headline = g("headline"); const summary = stripHtml(r["summary-profile_0"] ?? "");
  const sw = summary.split(/\s+/).filter(Boolean).length;
  const important = {
    headline: { has_issue: !headline || headline.split(/\s+/).length > 12, value: headline, suggestion_text: !headline ? "**Add a headline.** A clear headline (e.g. *Senior Product Designer*) tells recruiters in one glance what you do." : headline.split(/\s+/).length > 12 ? "**Shorten your headline.** Keep it to a job title and at most one specialty." : "" },
    summary: { has_issue: sw < 25 || sw > 120 || /\b(I|my|me)\b/.test(summary), value: summary, suggestion_text: !summary ? "**Add a professional summary.** 2-4 sentences on your experience, strengths and what you're aiming for." : sw < 25 ? "**Expand your summary.** Say how many years of experience you have, your strongest skills and one key result." : sw > 120 ? "**Tighten your summary.** Recruiters skim; keep it under 100 words." : /\b(I|my|me)\b/.test(summary) ? "**Drop personal pronouns** from your summary for a more professional tone." : "" },
  };
  const missing: any[] = [];
  for (const [code, req] of Object.entries(REQUIRED)) {
    if (!visibleSections(d).some((s) => s.code === code)) continue;
    const name = d.sectionsOrder.find((s) => s.code === code)?.name ?? code;
    for (const { index, e } of entriesOf(d, code)) {
      const miss = req.filter(([f]) => !(typeof e[f] === "string" ? stripHtml(e[f]).trim() : e[f])).map(([f, n]) => ({ field_code: f, field_name: n, issue_text: `${n} field is missing, please add it.` }));
      if (miss.length) missing.push({ section_name: `${name} - ${entryTitle(code, e, index, name)}`, section_code: code, section_index: index, missing_fields: miss });
    }
  }
  const measurable: any[] = [];
  for (const code of ["work-experience", "project"]) for (const { index, e } of entriesOf(d, code)) {
    const bl = bulletsOf(e.description); if (!bl.length) continue;
    const withNum = bl.filter((b) => /\d/.test(b)).length;
    const weak = bl.filter((b) => WEAK_OPENERS.some((w) => b.toLowerCase().startsWith(w)) || !ACTION_VERBS.includes(b.split(/\s+/)[0]!.toLowerCase().replace(/[^a-z]/g, ""))).length;
    if (withNum / bl.length < 0.3 || weak / bl.length > 0.5) {
      const name = d.sectionsOrder.find((s) => s.code === code)?.name ?? code;
      measurable.push({ section_name: `${name} - ${entryTitle(code, e, index, name)}`, section_code: code, section_index: index, field_code: "description", field_name: "Description", value: e.description,
        issue_text: withNum / bl.length < 0.3 ? `Only ${withNum} of ${bl.length} bullet points show a measurable result. Add numbers, percentages or outcomes.` : "Start your bullet points with strong action verbs (Led, Built, Increased...)." });
    }
  }
  const jobs = entriesOf(d, "work-experience");
  const keys = jobs.map(({ e }) => ({ to: dateKey(e["to-date"]), from: dateKey(e["from-date"]) }));
  const undated = keys.some((k) => k.from == null && k.to == null);
  let incorrect = false;
  for (let i = 1; i < keys.length; i++) { const a = keys[i - 1]!, b = keys[i]!; if ((a.to ?? a.from ?? 0) < (b.to ?? b.from ?? 0)) incorrect = true; }
  const rco = incorrect ? { has_issues: true, issue_type: "incorrect-order", message: "Your work experience should be listed in reverse chronological order (most recent first)." }
    : undated && jobs.length ? { has_issues: true, issue_type: "missing-dates", message: "Add dates to every role so recruiters can see your timeline." } : { has_issues: false, issue_type: "", message: "" };
  const fields = descFields(d);
  const sentences = fields.flatMap((f) => sentencesOf(f.value).map((s) => ({ section_code: f.section_code, sentence: s })));
  const groupBy = (hits: { term: string; section_code: string; sentence: string }[], key: string) => {
    const m = new Map<string, Map<string, string[]>>();
    for (const h of hits) { const t = m.get(h.term) ?? new Map(); t.set(h.section_code, [...(t.get(h.section_code) ?? []), h.sentence]); m.set(h.term, t); }
    return [...m].map(([term, secs]) => ({ [key]: term, data: [...secs].map(([section_code, ss]) => ({ section_code, sentences: [...new Set(ss)] })) }));
  };
  const buzz = groupBy(sentences.flatMap((s) => BUZZWORDS.filter((b) => new RegExp(`\\b${b.replace(/-/g, "[- ]")}\\b`, "i").test(s.sentence)).map((term) => ({ term, ...s }))), "buzzword");
  const pron = groupBy(sentences.flatMap((s) => (s.sentence.match(/\b(I|me|my|mine|myself)\b/g) ?? []).slice(0, 1).map((term) => ({ term, ...s }))), "personal_pronoun");
  const freq = new Map<string, { term: string; section_code: string; sentence: string }[]>();
  for (const s of sentences) for (const w of s.sentence.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? []) { if (STOP.has(w)) continue; freq.set(w, [...(freq.get(w) ?? []), { term: w, ...s }]); }
  const overused = [...freq].filter(([, hits]) => hits.length >= 4).sort((a, b) => b[1].length - a[1].length).slice(0, 5)
    .map(([w, hits]) => ({ overused_keyword: w, count: hits.length, data: groupBy(hits, "overused_keyword")[0]!.data }));
  const issues = contact.filter((c) => c.has_issue).length + (important.headline.has_issue ? 1 : 0) + (important.summary.has_issue ? 1 : 0) + missing.length + measurable.length + (rco.has_issues ? 1 : 0) + buzz.length + pron.length + overused.length;
  const pct = 100 - Math.min(100, contact.filter((c) => c.has_issue).length * 8 + (important.headline.has_issue ? 8 : 0) + (important.summary.has_issue ? 10 : 0) + missing.length * 5 + measurable.length * 7 + (rco.has_issues ? 10 : 0) + buzz.length * 3 + pron.length * 3 + overused.length * 2);
  return block("recruiter-checks", "Recruiter Checks", pct, issues, { contact_information: contact, important_content_checks: important, missing_fields: missing, measurable_results: measurable, reverse_chronological_order: rco, avoid_buzzwords: buzz, avoid_personal_pronouns: pron, overused_keywords: overused });
}

export const scoreMessage = (s: number) => (s >= 85 ? "Excellent! Your resume is in great shape." : s >= 75 ? "Great work! A few tweaks will make your resume even stronger." : s >= 50 ? "Your resume has a good base but needs improvements to stand out." : "Your resume needs significant improvements to pass ATS and recruiter checks.");
export function overallScore(blocks: Block<any>[]): number {
  const w: Record<string, number> = { "must-have-sections": 25, "job-description-tailoring": 30, "grammar-checks": 20, "recruiter-checks": 25 };
  let s = 0, t = 0;
  for (const b of blocks) if (b.percentage != null) { s += b.percentage * (w[b.heading_code] ?? 0); t += w[b.heading_code] ?? 0; }
  return t ? Math.max(1, Math.min(100, Math.round(s / t))) : 1;
}
export type Report = Record<string, any> & { score: { score: number; message: string; color_code: string } };
/** Run every block, calling onBlock as each completes (stream order = arrival order). */
export async function analyzeResume(userId: string, d: ResumeData, o: { jobDescription?: string | null; language?: string | null; onBlock?: (b: Block<any>) => Promise<void> | void; onStatus?: (m: string) => Promise<void> | void }): Promise<Report> {
  const report: Record<string, any> = {};
  const done = async (b: Block<any>) => { report[b.heading_code] = b; await o.onBlock?.(b); };
  await done(mustHaveSections(d));
  await done(recruiterChecks(d));
  await Promise.all([jdTailoring(userId, d, o.jobDescription).then(done), grammarChecks(userId, d, o.language).then(done)]);
  const jd = report["job-description-tailoring"];
  if (jd?.content) {
    const red = [...jd.content.hard_skills, ...jd.content.soft_skills].filter((s: any) => s.color_code !== "green").map((s: any) => s.skill);
    report.skill_category_suggestions = await categorizeSkills(userId, d.resume, red);
  }
  const score = overallScore(Object.values(report).filter((b: any) => b?.heading_code) as Block<any>[]);
  report.score = { score, message: scoreMessage(score), color_code: scoreColor(score) };
  await o.onStatus?.("Analysis completed");
  return report as Report;
}
