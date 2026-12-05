/**
 * Deterministic ATS resume checker (spec 03 §5.9): 42 checks in 7 groups, weights Critical 10 / Important 5 / Minor 2.
 * Score = Σ weight(passed) / Σ weight(applicable) × 100. JD checks only count when a JD is given.
 * Same input → same score. Runs on extracted plain text plus a few file facts. No LLM, no network.
 */
import { HARD_SKILLS, SOFT_SKILLS, STOCK_PHRASES, WEAK_OPENERS } from "./lexicon.ts";

export type Severity = "critical" | "important" | "minor";
export const WEIGHT: Record<Severity, number> = { critical: 10, important: 5, minor: 2 };
export type GroupId = "read" | "contact" | "sections" | "dates" | "bullets" | "length" | "match";
export const GROUPS: { id: GroupId; title: string }[] = [
  { id: "read", title: "Can it be read" }, { id: "contact", title: "Contact details" }, { id: "sections", title: "Sections" }, { id: "dates", title: "Dates" },
  { id: "bullets", title: "Bullet points" }, { id: "length", title: "Length" }, { id: "match", title: "Match to the job" },
];
export type Check = { id: string; group: GroupId; title: string; severity: Severity; passed: boolean; applicable: boolean; explanation: string; lines: string[]; action: string };
export type AtsInput = { text: string; fileName?: string | null; fileSize?: number | null; mime?: string | null; pages?: number | null; producer?: string | null; jobDescription?: string | null; maxBytes?: number };
export type AtsResult = {
  score: number; band: string; counts: { issues: number; critical: number; passed: number; total: number };
  top: Check[]; groups: { id: GroupId; title: string; score: number; issues: number }[]; checks: Check[];
  reads: { email: string | null; phone: string | null; location: string | null; linkedin: string | null; sections: string[]; jobsWithDates: number; bulletPoints: number; words: number; skills: string[]; text: string };
};

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE = /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?)?\d{2,5}[\s.-]?\d{3,5}[\s.-]?\d{3,5}/;
const LINKEDIN = /(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9_-]+\/?/i;
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const DATE_TOKEN = `(?:${MONTH}\\s+\\d{4}|\\d{1,2}\\/\\d{4}|\\d{1,2}\\/\\d{2}|\\d{1,2}-\\d{4}|${MONTH}\\s+'?\\d{2}|\\d{4})`;
const RANGE = new RegExp(`(${DATE_TOKEN})\\s*(?:-|–|—|to|until)\\s*(${DATE_TOKEN}|present|current|now|today|ongoing)`, "gi");
const RANGE1 = new RegExp(RANGE.source, "i");
const HEADINGS: Record<string, RegExp> = {
  experience: /^(work\s+|professional\s+|employment\s+|relevant\s+)?(experience|history|employment)(\s+history)?$|^career(\s+history)?$|^work$/i,
  education: /^(education|academic(s| background)?|qualifications|education\s*(&|and)\s*training)$/i,
  skills: /^((technical|core|key)\s+)?(skills|competencies|expertise|technologies|tech stack|tools)(\s*(&|and)\s*\w+)?$/i,
  summary: /^(professional\s+)?(summary|profile|objective|about( me)?|career objective|overview)$/i,
  projects: /^(projects|personal projects|key projects)$/i,
  certifications: /^(certifications?|licenses?( & certifications)?|courses)$/i,
};
const BULLET = /^\s*[•●▪◦‣∙·\-*–]\s+/;

function lines(text: string) { return text.split(/\n/).map((l) => l.replace(/\s+$/g, "")); }
function sectionsOf(ls: string[]): Record<string, { start: number; end: number }> {
  const marks: { key: string; i: number }[] = [];
  ls.forEach((l, i) => {
    const t = l.trim().replace(/[:：]$/, "");
    if (!t || t.length > 40 || t.split(/\s+/).length > 5) return;
    for (const [k, re] of Object.entries(HEADINGS)) if (re.test(t)) { marks.push({ key: k, i }); break; }
    if (!marks.length || marks[marks.length - 1]!.i !== i) if (/^[A-Z][A-Z &/]{3,30}$/.test(t)) marks.push({ key: `other:${t.toLowerCase()}`, i });
  });
  const out: Record<string, { start: number; end: number }> = {};
  marks.forEach((m, j) => { if (!(m.key in out)) out[m.key] = { start: m.i + 1, end: marks[j + 1]?.i ?? ls.length }; });
  return out;
}
const words = (s: string) => s.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w));
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function skillsIn(text: string, list = HARD_SKILLS): string[] {
  const found = new Map<string, string>();
  for (const s of list) {
    const re = new RegExp(`(?<![A-Za-z0-9+#.])${esc(s)}(?![A-Za-z0-9+#])`, s.length <= 2 ? "" : "i");
    if (re.test(text)) found.set(s.toLowerCase().replace(/\.js$/, ""), s);
  }
  return [...found.values()];
}
export function countOf(text: string, term: string): number {
  // "design systems" in a posting and "design system" in a resume are the same term: singular and plural both count.
  const plural = term.length > 4 && /[a-z]{2}$/.test(term) && !/ss$/.test(term);
  const stem = plural ? term.replace(/e?s$/, "") : term;
  const re = new RegExp(`(?<![A-Za-z0-9+#.])${esc(plural ? stem : term)}${plural ? "(?:e?s)?" : ""}(?![A-Za-z0-9+#])`, term.length <= 2 ? "g" : "gi");
  return (text.match(re) ?? []).length;
}
function monthsOf(tok: string): number | null {
  const t = tok.toLowerCase().trim();
  if (/present|current|now|today|ongoing/.test(t)) return 3000 * 12;
  let m = t.match(/^(\d{1,2})\/(\d{4})$/); if (m) return +m[2]! * 12 + +m[1]!;
  m = t.match(/^(\d{1,2})-(\d{4})$/); if (m) return +m[2]! * 12 + +m[1]!;
  m = t.match(/^([a-z]+)\.?\s+(\d{4})$/); if (m) { const i = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(m[1]!.slice(0, 3)); return i >= 0 ? +m[2]! * 12 + i + 1 : null; }
  m = t.match(/^(\d{4})$/); if (m) return +m[1]! * 12 + 6;
  return null;
}
const fmtKind = (tok: string) => (/^\d{1,2}\/\d{4}$/.test(tok) ? "MM/YYYY" : /^\d{1,2}-\d{4}$/.test(tok) ? "MM-YYYY" : /^[a-z]{3}\.?\s/i.test(tok) && tok.split(/\s+/)[0]!.replace(".", "").length > 3 ? "Month YYYY" : /^[a-z]/i.test(tok) ? "Mon YYYY" : /^\d{4}$/.test(tok) ? "YYYY" : "other");

export function runAtsCheck(inp: AtsInput): AtsResult {
  const text = (inp.text ?? "").replace(/\r/g, "");
  const ls = lines(text); const nonEmpty = ls.filter((l) => l.trim());
  const W = words(text);
  const jd = (inp.jobDescription ?? "").trim();
  const hasJd = jd.length >= 10;
  const secs = sectionsOf(ls);
  const slice = (k: string) => (secs[k] ? ls.slice(secs[k]!.start, secs[k]!.end) : []);
  const exp = slice("experience");
  const checks: Check[] = [];
  const add = (id: string, group: GroupId, title: string, severity: Severity, passed: boolean, explanation: string, action: string, linesOut: string[] = [], applicable = true) =>
    checks.push({ id, group, title, severity, passed: applicable ? passed : true, applicable, explanation, lines: linesOut.slice(0, 5), action });
  const readable = W.length >= 60 && text.replace(/\s/g, "").length >= 300;

  // 1. Can it be read
  add("readable-text", "read", "Real text, not a scan or image", "critical", readable, readable ? "A parser can read the text in your file." : "We could barely find any text. A scanned or image-only resume is unreadable to most hiring systems.", "Export a text-based PDF or DOCX");
  const gapLines = nonEmpty.filter((l) => /\S(\s{4,}|\t+)\S/.test(l));
  add("one-column", "read", "One column", "important", gapLines.length / Math.max(1, nonEmpty.length) < 0.15, "Text from multiple columns can be read across the columns and come out jumbled.", "Use a single-column layout", gapLines);
  const tableLines = nonEmpty.filter((l) => (l.match(/\t|\s{3,}|\|/g) ?? []).length >= 2 && new RegExp(DATE_TOKEN, "i").test(l));
  add("no-tables", "read", "No tables holding jobs or dates", "important", tableLines.length < 2, "Jobs and dates placed in table cells are often read out of order.", "Move jobs and dates out of tables", tableLines);
  const tiny = nonEmpty.filter((l) => words(l).length <= 2 && !BULLET.test(l)).length;
  add("no-text-boxes", "read", "No text boxes", "minor", nonEmpty.length < 10 || tiny / nonEmpty.length < 0.55, "Lots of short text fragments usually come from text boxes, which parsers often skip.", "Put text in the main body");
  const firstEmail = ls.findIndex((l) => EMAIL.test(l));
  const repeated = (inp.pages ?? 1) > 1 ? [...new Set(nonEmpty.filter((l, i) => l.trim().length > 6 && nonEmpty.indexOf(l) !== i))].filter((l) => EMAIL.test(l) || PHONE.test(l) || /page \d/i.test(l)) : [];
  add("header-footer", "read", "Nothing important in the header or footer", "important", repeated.length === 0 && !(firstEmail >= 0 && firstEmail > ls.length - 4 && ls.length > 20), "Many hiring systems ignore page headers and footers, so contact details there can be lost.", "Move contact details into the body", repeated);
  const bars = nonEmpty.filter((l) => /[●○◉◯★☆■□▰▱]{3,}/.test(l));
  add("no-skill-bars", "read", "No images, icons or skill bars replacing words", "minor", bars.length === 0, "Dots, stars and bars to rate skills mean nothing to a parser.", "Write skills as words", bars);
  const junk = nonEmpty.filter((l) => /[-�]/.test(l));
  add("no-icon-junk", "read", "No icon-font junk characters", "important", junk.length === 0, "Icon fonts turn into unreadable characters when the file is parsed.", "Replace icons with plain text labels", junk);
  const spaced = nonEmpty.filter((l) => /(?:\b[A-Za-z] ){4,}[A-Za-z]\b/.test(l));
  add("no-letter-spacing", "read", "No letter-spaced words", "minor", spaced.length === 0, "Words typed with spaces between letters (like N A M E) are read as separate letters.", "Remove the extra spaces", spaced);
  const max = inp.maxBytes ?? 8 * 1024 * 1024;
  add("file-size", "read", "Acceptable file size", "minor", inp.fileSize == null || (inp.fileSize > 0 && inp.fileSize <= max), "Very large files can be rejected by upload forms.", "Compress images or export again", [], inp.fileSize != null);
  const design = /canva|figma|photoshop|illustrator|indesign|affinity|sketch/i.test(inp.producer ?? "");
  add("design-tool", "read", "Not made in a design tool such as Canva", "minor", !design, "Design tools often export text as shapes or in a reading order parsers can't follow.", "Rebuild it in a resume builder", design ? [inp.producer!] : [], inp.producer != null);
  const fname = (inp.fileName ?? "").replace(/\.[a-z0-9]+$/i, "");
  const genericName = /^(resume|cv|my[\s_-]?resume|document|untitled|file|download|scan)[\s_\-()\d]*$/i.test(fname);
  add("file-name", "read", "Distinguishable file name", "minor", !genericName, "A file called \"resume.pdf\" gets lost among hundreds of others.", "Rename it to include your name", genericName ? [inp.fileName!] : [], !!inp.fileName);
  const okType = !inp.fileName || /\.(pdf|docx?)$/i.test(inp.fileName) || /pdf|word/.test(inp.mime ?? "");
  add("file-type", "read", "PDF or Word", "critical", okType, "Hiring systems read PDF and Word files most reliably.", "Save as PDF or DOCX", [], !!(inp.fileName || inp.mime));

  // 2. Contact details
  const top = nonEmpty.slice(0, 8);
  const first = nonEmpty[0]?.trim() ?? "";
  const nameOk = /^[\p{L}][\p{L}.'’-]*(\s+[\p{L}][\p{L}.'’-]*){1,3}$/u.test(first) && !EMAIL.test(first);
  add("name-first", "contact", "Name on the first line", "important", nameOk, "Parsers take the first line as your name.", "Put your name on the first line", nameOk ? [] : [first]);
  const email = text.match(EMAIL)?.[0] ?? null;
  add("email", "contact", "A readable email", "critical", !!email, "Without an email address a recruiter can't reply.", "Add a readable email");
  const phoneLine = nonEmpty.find((l) => { const m = l.match(PHONE); return m && m[0].replace(/\D/g, "").length >= 7 && !new RegExp(`^${DATE_TOKEN}`, "i").test(m[0].trim()); });
  const phone = phoneLine?.match(PHONE)?.[0]?.trim() ?? null;
  add("phone", "contact", "A phone number", "important", !!phone, "Recruiters often call before they email.", "Add a phone number");
  const locLine = top.find((l) => /\b[A-Z][a-zA-Z .'-]+,\s*([A-Z]{2}\b|[A-Z][a-zA-Z]+)/.test(l.replace(EMAIL, "")));
  const location = locLine?.replace(EMAIL, "").match(/\b[A-Z][a-zA-Z .'-]+,\s*([A-Z]{2}\b|[A-Z][a-zA-Z]+)/)?.[0] ?? null;
  add("location", "contact", "City and state", "minor", !!location, "Many searches filter by location.", "Add your city and state");
  const linkedin = text.match(LINKEDIN)?.[0] ?? null;
  const linkedinWord = /linkedin/i.test(text);
  add("linkedin", "contact", "LinkedIn URL written in full", "minor", !!linkedin, linkedinWord && !linkedin ? "\"LinkedIn\" as a word or icon isn't a link a parser can use." : "A full LinkedIn URL lets recruiters see more of your work.", "Write your LinkedIn URL in full");
  add("contact-top", "contact", "Contact details in the first lines", "important", firstEmail < 0 || firstEmail < Math.max(8, ls.length * 0.15), "Contact details far down the page or in a sidebar are often missed.", "Move contact details to the top", [], !!email);
  const personal = nonEmpty.filter((l) => /\b(date of birth|d\.?o\.?b\.?|born on|marital status|married|single|religion|gender|sex:|nationality|passport no|age:\s*\d)/i.test(l));
  add("no-personal-details", "contact", "No date of birth, marital status or other personal details", "important", personal.length === 0, "Personal details invite bias and are not needed in most countries.", "Remove personal details", personal);

  // 3. Sections
  add("experience-heading", "sections", "A recognizable Experience heading", "critical", !!secs.experience, "Parsers look for a heading such as \"Experience\" or \"Work Experience\" to find your jobs.", "Add an Experience heading");
  add("education-heading", "sections", "An Education heading", "important", !!secs.education, "Most hiring systems have an education field they try to fill.", "Add an Education heading");
  add("skills-heading", "sections", "A Skills heading", "important", !!secs.skills, "A Skills section is where systems look for keywords first.", "Add a Skills heading");
  const sumWords = words(slice("summary").join(" ")).length;
  add("summary-length", "sections", "Summary short enough", "minor", sumWords <= 100, `Your summary is ${sumWords} words. Recruiters skim; keep it under 100.`, "Shorten the summary", [], !!secs.summary);
  const refLine = nonEmpty.filter((l) => /references (are )?available (up)?on request/i.test(l));
  add("no-references-line", "sections", "No \"references available upon request\"", "minor", refLine.length === 0, "Everyone knows references are available. The line wastes space.", "Remove the line", refLine);

  // 4. Dates
  const expText = (exp.length ? exp : ls).join("\n");
  const ranges = [...expText.matchAll(RANGE)].map((m) => ({ a: m[1]!, b: m[2]!, line: m[0] }));
  const jobsWithDates = ranges.length;
  add("job-dates", "dates", "A date range on each job", "important", !secs.experience || jobsWithDates > 0, "Every job needs a start and end date so systems can work out your experience.", "Add dates to every job", [], !!secs.experience);
  const allTokens = [...text.matchAll(new RegExp(`(?<![\\w/])(${DATE_TOKEN})(?![\\w/])`, "gi"))].map((m) => m[1]!).filter((t) => !/^\d{4}$/.test(t) || ranges.length === 0);
  const kinds = new Set(ranges.flatMap((r) => [r.a, r.b]).filter((t) => !/present|current|now|today|ongoing/i.test(t)).map(fmtKind));
  add("one-date-format", "dates", "One date format", "important", kinds.size <= 1, `You use ${kinds.size} date formats (${[...kinds].join(", ")}).`, "Make the dates consistent", [], ranges.length > 0);
  const twoDigit = [...text.matchAll(new RegExp(`(?:${MONTH}\\s+'\\d{2}\\b|\\b\\d{1,2}\\/\\d{2}\\b(?!\\/))`, "gi"))].map((m) => m[0]);
  add("four-digit-years", "dates", "Four-digit years", "important", twoDigit.length === 0, "Two-digit years like '19 are ambiguous to a parser.", "Write years with four digits", twoDigit);
  const yearOnly = ranges.filter((r) => /^\d{4}$/.test(r.a.trim()));
  add("months", "dates", "Months as well as years", "minor", yearOnly.length === 0, "Years alone hide how long you held each role.", "Add months to the dates", yearOnly.map((r) => r.line), ranges.length > 0);
  const backwards = ranges.filter((r) => { const a = monthsOf(r.a), b = monthsOf(r.b); return a != null && b != null && a > b; });
  add("no-backwards-range", "dates", "No backwards date range", "important", backwards.length === 0, "An end date before the start date looks like a typo.", "Fix the dates", backwards.map((r) => r.line), ranges.length > 0);
  const starts = ranges.map((r) => monthsOf(r.a)).filter((x): x is number => x != null);
  const newestFirst = starts.every((s, i) => i === 0 || s <= starts[i - 1]! + 1);
  add("newest-first", "dates", "Newest first", "important", newestFirst, "Recruiters and parsers expect your most recent job first.", "Reorder jobs newest first", [], starts.length > 1);
  const spans = ranges.map((r) => [monthsOf(r.a), Math.min(monthsOf(r.b) ?? 0, new Date().getFullYear() * 12 + new Date().getMonth() + 1)] as const).filter((x) => x[0] != null) as [number, number][];
  const sorted = [...spans].sort((a, b) => b[0] - a[0]);
  const gaps: string[] = [];
  for (let i = 1; i < sorted.length; i++) { const gap = sorted[i - 1]![0] - sorted[i]![1]; if (gap > 6) gaps.push(`${gap} months between jobs`); }
  add("gaps", "dates", "No gaps longer than 6 months", "minor", gaps.length === 0, "Unexplained gaps raise questions. A one-line note helps.", "Explain the gaps", gaps, sorted.length > 1);
  void allTokens;

  // 5. Bullet points
  const expLines = (exp.length ? exp : []).filter((l) => l.trim());
  const bullets = expLines.filter((l) => BULLET.test(l)).map((l) => l.replace(BULLET, "").trim());
  const paras = expLines.filter((l) => !BULLET.test(l) && words(l).length > 40);
  const units = bullets.length ? bullets : expLines.filter((l) => words(l).length >= 6 && !RANGE1.test(l));
  add("bullets-not-paragraphs", "bullets", "Bullets, not paragraphs", "important", paras.length === 0 && (bullets.length > 0 || expLines.length === 0), "Dense paragraphs are skipped; bullets get read.", "Break paragraphs into bullets", paras.map((p) => p.slice(0, 140)), !!secs.experience);
  const weak = units.filter((u) => WEAK_OPENERS.some((w) => u.toLowerCase().startsWith(w)));
  add("strong-openers", "bullets", "Open with what you did", "important", weak.length === 0, "\"Responsible for\" says what the job was, not what you achieved.", "Start bullets with action verbs", weak);
  const withNums = units.filter((u) => /\d/.test(u));
  const numRatio = units.length ? withNums.length / units.length : 1;
  add("numbers", "bullets", "Numbers in your bullets", "important", numRatio >= 0.3, `${Math.round(numRatio * 100)}% of your bullets have numbers.`, "Add numbers to these bullets", units.filter((u) => !/\d/.test(u)).slice(0, 5), units.length > 0);
  const long = units.filter((u) => u.length > 220);
  add("short-bullets", "bullets", "Bullets of two lines or less", "minor", long.length === 0, "Long bullets get skimmed past.", "Shorten these bullets", long.map((l) => l.slice(0, 140) + "…"), units.length > 0);
  const openers = new Map<string, number>();
  for (const u of units) { const w = u.split(/\s+/)[0]?.toLowerCase().replace(/[^a-z]/g, ""); if (w && w.length > 2) openers.set(w, (openers.get(w) ?? 0) + 1); }
  const rep = [...openers].filter(([, n]) => n >= 3).map(([w, n]) => `"${w}" ×${n}`);
  add("varied-verbs", "bullets", "Same opening verb repeated", "minor", rep.length === 0, "Starting many bullets with the same verb reads as repetitive.", "Vary the verbs", rep, units.length > 0);
  const pron = units.filter((u) => /\b(I|my|me|myself)\b/.test(u));
  add("no-pronouns", "bullets", "No \"I\" or \"my\"", "minor", pron.length === 0, "Resumes are written without personal pronouns.", "Remove \"I\" and \"my\"", pron);
  const stock = STOCK_PHRASES.filter((p) => new RegExp(`\\b${esc(p)}\\b`, "i").test(text));
  add("no-stock-phrases", "bullets", "No stock phrases", "minor", stock.length === 0, "Phrases like \"team player\" are on every resume and prove nothing.", "Replace the stock phrases", stock);

  // 6. Length
  add("word-count", "length", "Word count", "important", W.length >= 250 && W.length <= 1200, W.length < 250 ? `Only ${W.length} words. The resume looks thin.` : W.length > 1200 ? `${W.length} words. Long resumes get skimmed.` : `${W.length} words.`, W.length < 250 ? "Add more detail" : "Trim to the essentials");
  const pages = inp.pages ?? Math.max(1, Math.ceil(W.length / 550));
  add("page-count", "length", "Page count", "minor", pages <= 2, `${pages} pages.`, "Keep it to two pages", [], true);

  // 7. Match to the job description
  const jdSkills = hasJd ? [...skillsIn(jd), ...skillsIn(jd, SOFT_SKILLS)] : [];
  const missing = jdSkills.filter((s) => countOf(text, s) === 0);
  const matchPct = jdSkills.length ? Math.round(((jdSkills.length - missing.length) / jdSkills.length) * 100) : 100;
  add("jd-skills", "match", "Skills and tools the job names", "important", matchPct >= 60, jdSkills.length ? `${matchPct}% of the skills the job names are on your resume.${missing.length ? ` Missing: ${missing.slice(0, 8).join(", ")}.` : ""}` : "The job description names no skills we recognise.", "Tailor my resume to this job", missing, hasJd);
  const title = hasJd ? jobTitleOf(jd) : null;
  const titleOk = !title || new RegExp(esc(title).replace(/\s+/g, "\\s+"), "i").test(text) || title.split(/\s+/).filter((w) => w.length > 3).every((w) => new RegExp(`\\b${esc(w)}`, "i").test(text.slice(0, 600)));
  add("jd-title", "match", "The job's title on the resume", "important", titleOk, title ? `The job is "${title}". Put that title near the top (for example as your headline).` : "", "Tailor my resume to this job", [], hasJd && !!title);

  const applicable = checks.filter((c) => c.applicable);
  const total = applicable.reduce((s, c) => s + WEIGHT[c.severity], 0);
  const got = applicable.filter((c) => c.passed).reduce((s, c) => s + WEIGHT[c.severity], 0);
  let score = total ? Math.round((got / total) * 100) : 0;
  if (!readable) score = Math.min(score, 9);
  const failed = applicable.filter((c) => !c.passed);
  const order: Severity[] = ["critical", "important", "minor"];
  const top3 = [...failed].sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity)).slice(0, 3);
  const groups = GROUPS.map((g) => {
    const cs = applicable.filter((c) => c.group === g.id); const t = cs.reduce((s, c) => s + WEIGHT[c.severity], 0);
    return { ...g, score: t ? Math.round((cs.filter((c) => c.passed).reduce((s, c) => s + WEIGHT[c.severity], 0) / t) * 100) : 100, issues: cs.filter((c) => !c.passed).length };
  });
  return {
    score, band: bandOf(score),
    counts: { issues: failed.length, critical: failed.filter((c) => c.severity === "critical").length, passed: applicable.length - failed.length, total: checks.length },
    top: top3, groups, checks,
    reads: { email, phone, location, linkedin, sections: Object.keys(secs).map((k) => (k.startsWith("other:") ? k.slice(6) : k)), jobsWithDates, bulletPoints: bullets.length, words: W.length, skills: skillsIn(text), text: text.slice(0, 20000) },
  };
}
export const bandOf = (s: number) => (s >= 85 ? "Ready to send" : s >= 70 ? "Almost there" : s >= 50 ? "Needs work" : "Needs a rewrite");
/** Best guess at the job title in a JD: an explicit "Job title:" line, else the first short line. */
export function jobTitleOf(jd: string): string | null {
  const ex = jd.match(/(?:job title|position|role)\s*[:\-–]\s*([^\n]{3,60})/i)?.[1];
  if (ex) return ex.trim().replace(/[.,;]+$/, "");
  const first = jd.split(/\n/).map((l) => l.trim()).find((l) => l.length >= 3);
  if (first && first.length <= 60 && first.split(/\s+/).length <= 7 && !/[.!?]$/.test(first) && /[A-Za-z]/.test(first)) return first.replace(/\s*[-–|(].*$/, "").trim() || null;
  return null;
}
