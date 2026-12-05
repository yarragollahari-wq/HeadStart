import sanitizeHtml from "sanitize-html";
import { z } from "zod";
import { classifyTitle, ROLES, CATALOG } from "./taxonomy.ts";
import { extractSkills, canonicalSkill } from "./skills.ts";
import { parseLocation, splitLocations, locationTokens, type JobLocation } from "./locations.ts";
import { MODELS, aiConfigured, structured } from "../../lib/ai/openrouter.ts";

/**
 * Enrichment (spec 01 §7): deterministic parsing first; the fast model only fills what the rules could not.
 * Every parser here is pure so it can be tested on fixtures.
 */
export const SENIORITY = ["intern", "entry", "mid", "senior", "staff", "principal", "director", "executive"] as const;
export const EMPLOYMENT = ["full_time", "part_time", "contract", "internship", "temporary"] as const;
export const EDUCATION = ["none", "high_school", "associate", "bachelor", "master", "doctorate"] as const;
export const REMOTE = ["remote", "hybrid", "onsite", "unknown"] as const;
export type Seniority = (typeof SENIORITY)[number];
export type Employment = (typeof EMPLOYMENT)[number];
export type Education = (typeof EDUCATION)[number];
export type RemoteMode = (typeof REMOTE)[number];
export type Interval = "year" | "month" | "week" | "day" | "hour";

// ---------- HTML ----------
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", bull: "•", middot: "·", copy: "©", reg: "®", trade: "™", euro: "€", pound: "£", yen: "¥", rupee: "₹", eacute: "é", egrave: "è", aacute: "á", oacute: "ó", uuml: "ü", ouml: "ö", auml: "ä", szlig: "ß", ccedil: "ç", ntilde: "ñ", iacute: "í", uacute: "ú" };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") { const n = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
    return NAMED[e.toLowerCase()] ?? m;
  });
}
/** Greenhouse escapes its HTML once more; decode until it looks like markup. */
export function unescapeHtml(s: string): string {
  let out = s;
  for (let i = 0; i < 2 && /&lt;\/?[a-z]/i.test(out); i++) out = decodeEntities(out);
  return out;
}
export function htmlToText(html: string): string {
  return decodeEntities(html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n").replace(/<li[^>]*>/gi, "\n- ").replace(/<\/(p|div|h[1-6]|li|ul|ol|tr|section|blockquote)>/gi, "\n").replace(/<h[1-6][^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, ""))
    .replace(/ /g, " ").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
export function sanitizeJd(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ["p", "br", "ul", "ol", "li", "strong", "b", "em", "i", "u", "h1", "h2", "h3", "h4", "h5", "h6", "a", "blockquote", "table", "thead", "tbody", "tr", "td", "th", "span", "div", "hr"],
    allowedAttributes: { a: ["href", "target", "rel"] },
    allowedSchemes: ["http", "https", "mailto"],
    transformTags: { a: sanitizeHtml.simpleTransform("a", { target: "_blank", rel: "noopener noreferrer nofollow" }), h1: "h3", h2: "h3" },
  }).trim();
}

// ---------- Salary ----------
const CUR: [RegExp, string][] = [
  [/US\$|USD/i, "USD"], [/CA\$|C\$|CAD/i, "CAD"], [/A\$|AU\$|AUD/i, "AUD"], [/NZ\$|NZD/i, "NZD"], [/S\$|SGD/i, "SGD"], [/HK\$|HKD/i, "HKD"], [/R\$|BRL/i, "BRL"], [/MX\$|MXN/i, "MXN"],
  [/£|GBP/i, "GBP"], [/€|EUR/i, "EUR"], [/₹|INR|Rs\.?/i, "INR"], [/CHF/i, "CHF"], [/SEK/i, "SEK"], [/NOK/i, "NOK"], [/DKK/i, "DKK"], [/PLN|zł/i, "PLN"], [/¥|JPY/i, "JPY"], [/₪|ILS/i, "ILS"], [/ZAR/i, "ZAR"], [/AED/i, "AED"], [/CZK/i, "CZK"], [/\$/, "USD"],
];
/** Approximate USD value of one unit (used only to compare against a USD pay floor). */
export const FX_USD: Record<string, number> = { USD: 1, EUR: 1.08, GBP: 1.27, CAD: 0.73, AUD: 0.66, NZD: 0.6, SGD: 0.74, HKD: 0.128, INR: 0.012, CHF: 1.13, SEK: 0.095, NOK: 0.093, DKK: 0.145, PLN: 0.25, JPY: 0.0067, BRL: 0.18, MXN: 0.055, ILS: 0.27, ZAR: 0.055, AED: 0.27, CZK: 0.043 };
export const HOURS_PER_YEAR = 2080;
const PER_YEAR: Record<Interval, number> = { hour: HOURS_PER_YEAR, day: 260, week: 52, month: 12, year: 1 };
export type Salary = { min: number | null; max: number | null; currency: string; interval: Interval }; // minor units

const CUR_TOKEN = String.raw`(?:US\$|CA\$|C\$|A\$|AU\$|NZ\$|S\$|HK\$|R\$|MX\$|\$|£|€|₹|¥|₪|Rs\.?|USD|CAD|AUD|NZD|SGD|HKD|BRL|MXN|GBP|EUR|INR|CHF|SEK|NOK|DKK|PLN|JPY|ILS|ZAR|AED|CZK)`;
const NUM = String.raw`\d{1,3}(?:[,.\s]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d+)?`;
const RANGE_RE = new RegExp(String.raw`(${CUR_TOKEN})?\s?(${NUM})\s?([kKmM])?\s?(${CUR_TOKEN})?\s*(?:-|–|—|to|and)\s*(${CUR_TOKEN})?\s?(${NUM})\s?([kKmM])?\s?(${CUR_TOKEN})?`, "g");
const SINGLE_RE = new RegExp(String.raw`(${CUR_TOKEN})\s?(${NUM})\s?([kKmM])?\+?`, "g");
const LPA_RE = /(\d+(?:\.\d+)?)\s*(?:-|–|to)?\s*(\d+(?:\.\d+)?)?\s*(?:lpa|lakhs?(?: per annum)?)/i;

function num(s: string, mult?: string): number {
  let t = s.replace(/\s/g, "");
  // "120.000" / "120,000" thousands; "120.5" / "120,5" decimals.
  if (/^\d{1,3}([.,]\d{3})+([.,]\d{1,2})?$/.test(t)) { const dec = t.match(/[.,](\d{1,2})$/); t = (dec ? t.slice(0, -dec[0].length) : t).replace(/[.,]/g, "") + (dec ? `.${dec[1]}` : ""); }
  else t = t.replace(",", ".");
  let n = parseFloat(t);
  if (mult && /k/i.test(mult)) n *= 1_000; else if (mult && /m/i.test(mult)) n *= 1_000_000;
  return n;
}
function intervalIn(s: string): Interval | null {
  if (/(per|an|\/|a)\s?(hour|hr)\b|hourly|\/h\b|p\/h/i.test(s)) return "hour";
  if (/(per|a|\/)\s?(day)\b|daily|day rate/i.test(s)) return "day";
  if (/(per|a|\/)\s?(week|wk)\b|weekly/i.test(s)) return "week";
  if (/(per|a|\/)\s?(month|mo)\b|monthly|p\.?m\.?\b/i.test(s)) return "month";
  if (/(per|a|\/)\s?(year|yr|annum)\b|annual|annually|yearly|p\.?a\.?\b|\bOTE\b|base salary/i.test(s)) return "year";
  return null;
}
const guessInterval = (n: number): Interval => (n < 300 ? "hour" : n < 2_000 ? "day" : n < 15_000 ? "month" : "year");
const curOf = (s: string | undefined) => { if (!s) return null; for (const [re, c] of CUR) if (re.test(s)) return c; return null; };

/** Pay text → minor units + interval. Requires a currency marker, so "5-7 years" is never pay. */
export function parseSalary(text: string): Salary | null {
  if (!text) return null;
  const lpa = text.match(LPA_RE);
  if (lpa && /₹|inr|lpa|lakh/i.test(text)) {
    const a = parseFloat(lpa[1]!) * 100_000, b = lpa[2] ? parseFloat(lpa[2]) * 100_000 : null;
    return { min: Math.round(a * 100), max: b ? Math.round(b * 100) : null, currency: "INR", interval: "year" };
  }
  for (const m of text.matchAll(RANGE_RE)) {
    const cur = curOf(m[1]) ?? curOf(m[4]) ?? curOf(m[5]) ?? curOf(m[8]);
    if (!cur) continue;
    const kShared = m[3] ?? m[7];
    let a = num(m[2]!, m[3] ?? (m[7] && !m[3] && num(m[2]!) < 1000 ? m[7] : undefined)), b = num(m[6]!, m[7] ?? kShared);
    if (!(a > 0 && b > 0) || b < a || b > a * 6) continue;
    const after = text.slice(m.index! + m[0].length, m.index! + m[0].length + 40);
    const before = text.slice(Math.max(0, m.index! - 40), m.index!);
    if (/^\s*\+?\s*(years?|yrs)\b|^\s*%|^\s*hours? (a|per) week/i.test(after)) continue;
    const interval = intervalIn(after) ?? intervalIn(before) ?? guessInterval(b);
    if (interval === "year" && b < 1000) continue;
    return { min: Math.round(a * 100), max: Math.round(b * 100), currency: cur, interval };
  }
  for (const m of text.matchAll(SINGLE_RE)) {
    const cur = curOf(m[1]); if (!cur) continue;
    const a = num(m[2]!, m[3]);
    if (!(a > 0)) continue;
    const after = text.slice(m.index! + m[0].length, m.index! + m[0].length + 40);
    const before = text.slice(Math.max(0, m.index! - 60), m.index!);
    // A lone figure only counts in a pay context ("salary", "pay", "/hr"...), not "$5M in funding".
    if (!/salary|pay|compensation|wage|rate|hour|annual|base|ote|per|starting/i.test(before + after)) continue;
    if (/million|billion|funding|raised|revenue|arr\b|valuation|budget/i.test(after.slice(0, 25) + before.slice(-25))) continue;
    const interval = intervalIn(after) ?? intervalIn(before) ?? guessInterval(a);
    if (interval === "year" && a < 1000) continue;
    return { min: Math.round(a * 100), max: null, currency: cur, interval };
  }
  return null;
}
/** Annualised USD (minor units) of the top of the range, or the bottom when that is all there is. */
export function annualUsdMinor(s: { min: number | null; max: number | null; currency: string | null; interval: string | null }): number | null {
  const v = s.max ?? s.min; if (v == null || !s.currency) return null;
  const fx = FX_USD[s.currency.toUpperCase()]; if (!fx) return null;
  return Math.round(v * (PER_YEAR[(s.interval ?? "year") as Interval] ?? 1) * fx);
}
const INTERVAL_WORDS: Record<string, Interval> = { hour: "hour", hourly: "hour", "1 hour": "hour", day: "day", daily: "day", week: "week", weekly: "week", month: "month", monthly: "month", "1 month": "month", year: "year", yearly: "year", annual: "year", "1 year": "year", "per-year-salary": "year", "per-month-salary": "month", "per-hour-wage": "hour", "per-week-salary": "week", "per-day-wage": "day" };
export const intervalFrom = (s: string | null | undefined): Interval | null => (s ? INTERVAL_WORDS[s.toLowerCase().replace(/^per[- ]/, "").trim()] ?? INTERVAL_WORDS[s.toLowerCase()] ?? intervalIn(s) : null);

// ---------- Work style, level, type, years, education, signals ----------
export function detectRemote(o: { hint?: string | null; isRemote?: boolean | null; title: string; locations: string[]; text: string }): RemoteMode {
  const h = (o.hint ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (h === "remote") return "remote"; if (h === "hybrid") return "hybrid"; if (h === "onsite" || h === "inoffice" || h === "office") return "onsite";
  const head = `${o.title} ${o.locations.join(" ")}`;
  if (/\bhybrid\b/i.test(head)) return "hybrid";
  if (/\bremote\b|\banywhere\b|work from home/i.test(head)) return "remote";
  if (o.isRemote) return "remote";
  const t = o.text.slice(0, 20_000);
  if (/\b(this|the) (role|position|job) is (a )?hybrid|\bhybrid (role|position|work|schedule|model|working|arrangement)|\b\d (days?|x) (a|per) week in (the )?office|\bin[- ]office \d (days|x)/i.test(t)) return "hybrid";
  if (/\b(fully|100%|completely|entirely) remote|\bremote[- ]first\b|\bwork from anywhere\b|\b(this|the) (role|position|job) is (fully )?remote|\bremote (role|position|opportunity)\b/i.test(t)) return "remote";
  if (/\b(this|the) (role|position|job) is (an )?(on-?site|in[- ]office|in[- ]person)|\b(on-?site|in[- ]office|in[- ]person) (role|position|work)|\b5 days (a|per) week in (the )?office|\bmust (be able to )?(work|commute) (on-?site|in[- ]office|to the office)/i.test(t)) return "onsite";
  return "unknown";
}
const HINT_SENIORITY: Record<string, Seniority> = { internship: "intern", student_college: "intern", intern: "intern", entry_level: "entry", entry: "entry", associate: "entry", junior: "entry", graduate: "entry", mid_level: "mid", mid: "mid", experienced: "mid", mid_senior_level: "senior", senior: "senior", manager: "senior", senior_manager: "director", director: "director", executive: "executive" };
export function detectSeniority(title: string, opts: { hint?: string | null; yearsMin?: number | null } = {}): Seniority | null {
  const t = ` ${title.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  if (/ (intern|internship|co op|coop|trainee|apprentice|apprenticeship|working student|werkstudent) /.test(t)) return "intern";
  if (/ (chief|ceo|cto|cfo|coo|cmo|cpo|cro|ciso|cio|vp|svp|evp|vice president|president|partner) /.test(t) && !/ (partner manager|partner marketing|partnerships|business partner|partner success|channel partner|partner engineer|partner solutions)/.test(t)) return "executive";
  if (/ (director|head of|head) /.test(t) && !/ (assistant director|associate director)/.test(t)) return "director";
  if (/ (principal|distinguished|fellow) /.test(t) && !/ (school principal|assistant principal|principal s office)/.test(t)) return "principal";
  if (/ staff (software|engineer|scientist|designer|developer|product|data|ml|machine|research|security|analyst|infrastructure|backend|frontend|platform|site|applied|technical)/.test(t)) return "staff";
  if (/ (senior|sr|lead|iii|iv|level 3|l5|l6|expert|associate director|assistant director) /.test(t)) return "senior";
  if (/ (ii|mid|intermediate|level 2|l4) /.test(t)) return "mid";
  if (/ (junior|jr|entry|graduate|grad|new grad|early career|i|level 1|l3|associate|trainee) /.test(t)) return "entry";
  const h = opts.hint ? HINT_SENIORITY[opts.hint.toLowerCase().replace(/[\s-]+/g, "_")] : undefined;
  if (h) return h;
  const y = opts.yearsMin;
  if (y != null) return y <= 1 ? "entry" : y <= 4 ? "mid" : y <= 7 ? "senior" : y <= 11 ? "staff" : "principal";
  return null;
}
const HINT_EMPLOYMENT: [RegExp, Employment][] = [[/intern/i, "internship"], [/part[\s_-]?time/i, "part_time"], [/contract|freelance|contractor|consultant/i, "contract"], [/temp|seasonal|fixed[\s_-]?term/i, "temporary"], [/full[\s_-]?time|permanent|regular|fulltime/i, "full_time"]];
export function employmentFromHint(h: string | null | undefined): Employment | null {
  if (!h) return null;
  for (const [re, v] of HINT_EMPLOYMENT) if (re.test(h)) return v;
  return null;
}
export function detectEmployment(title: string, text: string): Employment | null {
  const t = title.toLowerCase();
  if (/\bintern(ship)?\b|\bco-?op\b/.test(t)) return "internship";
  if (/\bpart[- ]time\b/.test(t)) return "part_time";
  if (/\b(contract|contractor|freelance|1099)\b/.test(t)) return "contract";
  if (/\b(temporary|temp|seasonal|fixed[- ]term)\b/.test(t)) return "temporary";
  const s = text.slice(0, 6000).toLowerCase();
  if (/\b(this is a|this|the) (part[- ]time) (role|position|job)\b|\bpart[- ]time (role|position|opportunity)\b/.test(s)) return "part_time";
  if (/\b(this is a|the) (\d+[- ]month )?(contract|fixed[- ]term|temporary) (role|position|assignment)\b|\bcontract (role|position) for \d/.test(s)) return /temporary|fixed/.test(s) ? "temporary" : "contract";
  if (/\bfull[- ]time\b/.test(s)) return "full_time";
  return null;
}
const WORDNUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20 };
export function parseYears(text: string): { min: number | null; max: number | null } {
  const t = text.toLowerCase().replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)\b/g, (w) => String(WORDNUM[w]));
  let min: number | null = null, max: number | null = null;
  const re = /(?:(?:at least|minimum(?: of)?|min\.?|over|more than)\s+)?(\d{1,2})\s*(\+|plus)?\s*(?:(?:-|–|to)\s*(\d{1,2})\s*\+?\s*)?(?:years?|yrs?)(?:\s*\(?\s*\+\s*\)?)?(?:\s+of)?[^.\n]{0,80}?\b(experience|exp\b|background|working|work|in|building|developing|managing|leading|as\b)/g;
  for (const m of t.matchAll(re)) {
    const a = Number(m[1]); const b = m[3] ? Number(m[3]) : null;
    if (a > 25 || (b != null && (b > 30 || b < a))) continue;
    const before = t.slice(Math.max(0, m.index! - 30), m.index!);
    if (/(founded|over the (past|last)|for the (past|last)|in business|company|we've been|anniversary)/.test(before)) continue;
    if (min == null || a < min) { min = a; max = b; }
  }
  return { min, max };
}
const EDU_RANK: Record<Education, number> = { none: 0, high_school: 1, associate: 2, bachelor: 3, master: 4, doctorate: 5 };
export const eduRank = (e: string | null | undefined) => (e ? EDU_RANK[e as Education] ?? 0 : 0);
export function detectEducation(text: string): Education | null {
  const t = text.toLowerCase();
  if (/\bno (college |university )?degree (is )?(required|necessary|needed)\b|\bdegree not required\b/.test(t)) return "none";
  const found: Education[] = [];
  if (/\b(high school|ged\b|secondary school|high-school)/.test(t)) found.push("high_school");
  if (/\bassociate'?s? degree\b|\bassociate of (arts|science)\b/.test(t)) found.push("associate");
  if (/\b(bachelor'?s?|b\.?s\.?c?\.? (degree|in)|b\.?a\.? (degree|in)|bs\/ba|ba\/bs|bs\/ms|bs or ms|bs degree|undergraduate degree|4-year degree|four-year degree|college degree|university degree|bachelor|bsn\b|b\.tech|b\.e\.)/.test(t)) found.push("bachelor");
  if (/\b(master'?s?|m\.?s\.? (degree|in)|msc\b|m\.sc|mba\b|ms degree|m\.tech|msn\b)/.test(t)) found.push("master");
  if (/\b(ph\.?d|doctorate|doctoral|md degree|juris doctor|j\.d\.|\bpharmd\b)/.test(t)) found.push("doctorate");
  if (!found.length) return null;
  return found.sort((a, b) => EDU_RANK[a] - EDU_RANK[b])[0]!;
}
export function detectSponsorship(text: string): boolean | null {
  const t = text.toLowerCase();
  if (/\b(unable|not able|cannot|can ?not|will not|won'?t|do(es)? not|don'?t|are not able to|is not able to|not in a position to)\s+(to\s+)?(currently\s+)?(offer|provide|support|sponsor)\w*\s*(visa|employment visa|work visa|immigration|h-?1b)?\s*(sponsorship|sponsor)?|\bno (visa )?sponsorship\b|\bsponsorship (is )?not (available|offered|provided)|\bwithout (the )?(need for )?(current or future )?(visa )?sponsorship|\bnot eligible for (visa )?sponsorship|\bnot (be )?(able to )?sponsor\b/.test(t)) return false;
  if (/\b(visa sponsorship|sponsorship) (is )?(available|offered|provided|possible)|\b(we|will|can|able to|happy to|do) (offer|provide|support)\s+(visa|immigration|h-?1b)?\s*sponsorship|\bwill sponsor\b|\bwe sponsor\b|\bsponsorship (can be|will be) (provided|offered)|\brelocation and visa support|\bvisa support\b/.test(t)) return true;
  return null;
}
export const detectWorkAuth = (text: string) => /\b(must|should|need to) (be )?(legally )?(authori[sz]ed|eligible|permitted) to work\b|\bwork authori[sz]ation (is )?required\b|\bright to work in\b|\beligib(le|ility) to work in\b|\bauthori[sz]ed to work in\b/i.test(text);
export const detectClearance = (text: string) => /\b(security clearance|secret clearance|top secret|ts\/sci|ts-sci|ts sci|active clearance|clearance (is )?required|dod clearance|public trust (clearance|position)|\bsc clearance|\bdv clearance|polygraph|clearable|obtain (and maintain )?(a )?(u\.s\. )?(government )?(security )?clearance)\b/i.test(text);

// ---------- Sections, skills, extras ----------
const PREF_HEAD = /(nice[- ]to[- ]haves?|preferred|bonus|pluses|a plus|desired|good to have|would be great|extra credit|ideally|it'?s a plus|even better|stand out|preferred qualifications|we'd love)/i;
const REQ_HEAD = /(requirements|qualifications|what you('ll)? (need|bring)|you have|must[- ]haves?|required|minimum|basic qualifications|about you|skills|what we('re| are)? looking for|who you are|you'll bring|your experience|you bring|you should have|experience)/i;
const BENEFIT_HEAD = /^(benefits|perks|what we offer|we offer|our benefits|benefits (&|and) perks|perks (&|and) benefits|why join us|what you('ll)? get)\b/i;
const isHeading = (l: string) => l.length > 2 && l.length < 90 && !/^- /.test(l) && (/:$/.test(l) || (!/[.!?]$/.test(l) && l.split(" ").length <= 9));
export function sections(text: string) {
  const req: string[] = [], pref: string[] = [], other: string[] = [], benefits: string[] = [];
  let mode: "req" | "pref" | "other" | "benefits" = "other";
  for (const raw of text.split("\n")) {
    const l = raw.trim(); if (!l) continue;
    if (isHeading(l)) {
      if (BENEFIT_HEAD.test(l.replace(/:$/, ""))) { mode = "benefits"; continue; }
      if (PREF_HEAD.test(l)) { mode = "pref"; continue; }
      if (REQ_HEAD.test(l)) { mode = "req"; continue; }
      if (mode !== "other" && l.split(" ").length <= 6) mode = "other";
    }
    if (mode === "benefits") { if (/^- /.test(l)) benefits.push(l.slice(2).trim()); else if (benefits.length) mode = "other"; continue; }
    // A bullet that says "... is a plus" is a nice-to-have wherever it sits.
    if (/\b(a plus|is a bonus|nice to have|preferred|is desirable|bonus points)\b/i.test(l) && mode !== "pref") { pref.push(l); continue; }
    (mode === "req" ? req : mode === "pref" ? pref : other).push(l);
  }
  return { req: req.join("\n"), pref: pref.join("\n"), other: other.join("\n"), benefits };
}
export function skillsFrom(title: string, text: string): { required: string[]; preferred: string[] } {
  const s = sections(text);
  const reqText = s.req || s.other;
  const required = extractSkills(`${title}\n${reqText}${s.req ? `\n${s.other}` : ""}`);
  const preferred = extractSkills(s.pref).filter((k) => !required.includes(k));
  return { required: required.slice(0, 30), preferred: preferred.slice(0, 20) };
}

// ---------- Whole posting ----------
export type RawPosting = {
  external_id: string; title: string; company_name?: string | null;
  locations: string[]; remote_hint?: string | null; is_remote?: boolean | null;
  employment_hint?: string | null; seniority_hint?: string | null; education_hint?: string | null; department?: string | null;
  salary?: { min: number | null; max: number | null; currency: string | null; interval: string | null } | null; // major units
  salary_text?: string | null;
  posted_at?: string | null; posted_at_is_relative?: boolean;
  jd_html?: string | null; jd_text?: string | null;
  apply_url?: string | null; canonical_url?: string | null;
  extras?: Record<string, string | string[]>;
};
export type Enriched = {
  locations: JobLocation[]; loc_tokens: string[]; remote_mode: RemoteMode;
  salary_min_minor: number | null; salary_max_minor: number | null; salary_currency: string | null; salary_interval: Interval | null; salary_annual_usd_minor: number | null;
  seniority: Seniority | null; years_min: number | null; years_max: number | null;
  employment_type: Employment | null; employment_type_enriched: Employment | null; education_level: Education | null;
  offers_sponsorship: boolean | null; requires_work_auth: boolean; requires_clearance: boolean;
  role_id: string | null; skills_required: string[]; skills_preferred: string[];
  jd_html: string | null; jd_text: string; extras: Record<string, string | string[]>;
  /** Fields the rules could not fill; the fast model may fill them. */
  gaps: ("role_id" | "seniority" | "skills")[];
};
export function enrichRules(p: RawPosting): Enriched {
  const html = p.jd_html ? sanitizeJd(unescapeHtml(p.jd_html)) : null;
  const text = p.jd_text ? decodeEntities(p.jd_text).replace(/\r/g, "").trim() : html ? htmlToText(html) : "";
  const locs = p.locations.flatMap(splitLocations).map(parseLocation);
  const remote = detectRemote({ hint: p.remote_hint, isRemote: p.is_remote, title: p.title, locations: p.locations, text });
  if (remote === "remote") for (const l of locs) l.remote = true;
  const years = parseYears(s(text));
  const vendorSalary = p.salary && (p.salary.min || p.salary.max) && p.salary.currency
    ? { min: p.salary.min != null ? Math.round(p.salary.min * 100) : null, max: p.salary.max != null ? Math.round(p.salary.max * 100) : null, currency: p.salary.currency.toUpperCase(), interval: intervalFrom(p.salary.interval) ?? guessInterval(p.salary.max ?? p.salary.min ?? 0) }
    : null;
  const salary = vendorSalary ?? parseSalary(p.salary_text ?? "") ?? parseSalary(text);
  const { required, preferred } = skillsFrom(p.title, text);
  const sec = sections(text);
  const eduText = sec.req || sec.other || text;
  const edu = (p.education_hint ? eduFromHint(p.education_hint) : null) ?? detectEducation(eduText);
  const employment = employmentFromHint(p.employment_hint);
  const inferred = detectEmployment(p.title, text);
  const role = classifyTitle(p.title, p.department);
  const seniority = detectSeniority(p.title, { hint: p.seniority_hint, yearsMin: years.min });
  const extras: Record<string, string | string[]> = { ...(p.extras ?? {}) };
  if (sec.benefits.length) extras.benefits = sec.benefits.slice(0, 15);
  const gaps: Enriched["gaps"] = [];
  if (!role) gaps.push("role_id");
  if (!seniority) gaps.push("seniority");
  if (required.length + preferred.length < 3 && text.length > 400) gaps.push("skills");
  return {
    locations: locs, loc_tokens: locationTokens(locs), remote_mode: remote,
    salary_min_minor: salary?.min ?? null, salary_max_minor: salary?.max ?? null, salary_currency: salary?.currency ?? null, salary_interval: salary?.interval ?? null,
    salary_annual_usd_minor: salary ? annualUsdMinor(salary) : null,
    seniority, years_min: years.min, years_max: years.max,
    employment_type: employment, employment_type_enriched: employment ?? inferred, education_level: edu,
    offers_sponsorship: detectSponsorship(text), requires_work_auth: detectWorkAuth(text), requires_clearance: detectClearance(`${p.title}\n${text}`),
    role_id: role, skills_required: required, skills_preferred: preferred,
    jd_html: html, jd_text: text, extras, gaps,
  };
}
const s = (x: string) => x.slice(0, 30_000);
function eduFromHint(h: string): Education | null {
  const t = h.toLowerCase();
  if (/doctor|phd/.test(t)) return "doctorate"; if (/master/.test(t)) return "master"; if (/bachelor/.test(t)) return "bachelor";
  if (/associate/.test(t)) return "associate"; if (/high_school|high school|secondary/.test(t)) return "high_school";
  return null;
}

// ---------- LLM fill (MODELS.fast) ----------
const ROLE_LIST = CATALOG.flatMap((c) => c.groups.flatMap((g) => g.roles.map((r) => `${r.role_id} ${c.category_name} › ${g.group_name} › ${r.role_name}`))).join("\n");
export const llmEnabled = () => aiConfigured() && process.env.JOBS_LLM_ENRICH !== "0";
const LlmOut = z.object({
  role_id: z.string().nullable().describe("A role id from the catalog (CC-GG-RR), or null when none fits"),
  seniority: z.enum(SENIORITY).nullable(),
  skills_required: z.array(z.string()).max(25),
  skills_preferred: z.array(z.string()).max(15),
});
export async function llmFill(job: { id: string; title: string; company_name: string; jd_text: string }, gaps: string[]): Promise<Partial<{ role_id: string; seniority: Seniority; skills_required: string[]; skills_preferred: string[] }>> {
  const { data } = await structured({
    model: MODELS.fast, schema: LlmOut, schemaName: "job_enrichment", usageKind: "jobs:enrich", ref: job.id, temperature: 0, maxTokens: 1200,
    messages: [
      { role: "system", content: `You classify job postings. Only use what the posting says. Role catalog (id name):\n${ROLE_LIST}` },
      { role: "user", content: `Fill: ${gaps.join(", ")}.\nTitle: ${job.title}\nCompany: ${job.company_name}\n\nPosting:\n${job.jd_text.slice(0, 7000)}` },
    ],
  });
  const out: Partial<{ role_id: string; seniority: Seniority; skills_required: string[]; skills_preferred: string[] }> = {};
  if (gaps.includes("role_id") && data.role_id && ROLES.has(data.role_id)) out.role_id = data.role_id;
  if (gaps.includes("seniority") && data.seniority) out.seniority = data.seniority;
  if (gaps.includes("skills")) {
    // Keep only skills that literally appear in the posting, normalised through the dictionary.
    const hay = `${job.title}\n${job.jd_text}`.toLowerCase();
    const keep = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter((x) => x && x.length <= 40 && hay.includes(x.toLowerCase())).map(canonicalSkill))];
    out.skills_required = keep(data.skills_required);
    out.skills_preferred = keep(data.skills_preferred).filter((x) => !out.skills_required!.includes(x));
  }
  return out;
}
