/**
 * Structured mapping from the shared profile (server/lib/profile.ts) to common application-form questions.
 * Every value here is something the user wrote; derived values (years of experience, "authorized in X") say so.
 */
import { entries, pf, type ProfileDoc } from "../../lib/profile.ts";

export type Mapped = { value: string | string[] | boolean; provenance: "profile" | "derive" | "history" | "escape"; unconfirmed?: boolean; why?: string } | null;
export type FieldLike = { label: string; type: string; name?: string | null; autocomplete?: string | null; options: { label: string; value: string }[] };

const PI = "personal-information"; const EMP = "employment-information";
const str = (v: unknown) => (Array.isArray(v) ? v.join(", ") : v == null ? "" : String(v)).trim();
const strip = (h: unknown) => String(h ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
export const DECLINE_RE = /decline|prefer not|don'?t wish|do not wish|(do not|don'?t) want to (answer|say|disclose|self)|not (to )?(say|disclose|answer|self[- ]?identify)|choose not|rather not/i;

const COUNTRY_ALIASES: Record<string, string[]> = {
  US: ["united states", "united states of america", "usa", "u.s.", "u.s.a.", "us", "america"], CA: ["canada"], GB: ["united kingdom", "uk", "u.k.", "great britain", "britain", "england"],
  IN: ["india"], DE: ["germany"], FR: ["france"], NL: ["netherlands", "the netherlands", "holland"], IE: ["ireland"], AU: ["australia"], NZ: ["new zealand"], SG: ["singapore"],
  AE: ["united arab emirates", "uae"], ES: ["spain"], IT: ["italy"], SE: ["sweden"], CH: ["switzerland"], PL: ["poland"], PT: ["portugal"], BR: ["brazil"], MX: ["mexico"], JP: ["japan"], IL: ["israel"],
};
export function countryCodeIn(text: string): string | null {
  const t = ` ${text.toLowerCase().replace(/[^a-z. ]/g, " ")} `;
  for (const [code, names] of Object.entries(COUNTRY_ALIASES)) if (names.some((n) => t.includes(` ${n} `))) return code;
  return null;
}
const countryName = (code: string) => (COUNTRY_ALIASES[code]?.[0] ?? code).replace(/\b\w/g, (c) => c.toUpperCase());

/** Semantic key of a form field, from its label, name, autocomplete and type. */
export function classify(f: FieldLike): string | null {
  const l = `${f.label} ${f.name ?? ""}`.toLowerCase().replace(/[_\[\]-]+/g, " ");
  const label = f.label.toLowerCase();
  const ac = (f.autocomplete ?? "").toLowerCase();
  if (f.type === "file") return /cover|motivation/.test(l) ? "cover_letter_file" : /resume|résumé|\bcv\b|curriculum/.test(l) ? "resume_file" : null;
  if (f.type === "password") return "password";
  if (ac === "given-name" || /\bfirst\s*name\b|given name|forename/.test(l)) return /preferred/.test(l) ? "preferred_name" : "first_name";
  if (ac === "family-name" || /\blast\s*name\b|surname|family name/.test(l)) return "last_name";
  if (/preferred (first )?name/.test(l)) return "preferred_name";
  if (ac === "name" || /^(full |legal |your )?name\b|\bfull name\b|\blegal name\b/.test(label.trim()) || /^name$/.test((f.name ?? "").toLowerCase())) return "full_name";
  if (ac === "email" || f.type === "email" || /e-?mail/.test(l)) return /confirm|re-?enter|repeat/.test(l) ? "email" : "email";
  if (/country code|phone country|dial code/.test(l)) return "phone_country";
  if (ac.startsWith("tel") || f.type === "tel" || /\bphone\b|mobile|telephone|cell/.test(l)) return "phone";
  if (/linked ?in/.test(l)) return "linkedin";
  if (/github/.test(l)) return "github";
  if (/website|portfolio|personal (site|url|page)|\bblog\b/.test(l)) return "website";
  if (/cover letter/.test(l) && f.type === "textarea") return "cover_letter_text";
  if (/legally |authori[sz]ed to work|right to work|work authori[sz]ation|eligible to work|permitted to work|work permit/.test(l)) return "work_auth";
  if (/sponsor/.test(l)) return "sponsorship";
  if (/relocat/.test(l)) return "relocate";
  if (/notice period|\bnotice\b/.test(l)) return "notice";
  if (/start date|earliest (possible )?start|when (can|could) you start|available to start|availability to start/.test(l)) return "start_date";
  if (/current (salary|compensation|ctc|pay|base)/.test(l)) return "salary_current";
  if (/salary|compensation|pay expectation|expected (ctc|pay)|desired pay|rate expectation/.test(l)) return "salary_expected";
  if (/date of birth|birth ?date|\bdob\b/.test(l)) return "dob";
  if (/nationality|citizenship/.test(l) && !/\?/.test(label)) return "nationality";
  if (/hispanic|latin[oa]/.test(l)) return "hispanic";
  if (/\bgender\b|\bsex\b/.test(l)) return "gender";
  if (/\brace\b|ethnic/.test(l)) return "race";
  if (/veteran/.test(l)) return "veteran";
  if (/disabilit/.test(l)) return "disability";
  if (/lgbt|sexual orientation/.test(l)) return "lgbtq";
  if (/^(current )?(company|employer)$|current (company|employer)|most recent (company|employer)/.test(label.trim()) || /^org$/.test((f.name ?? "").toLowerCase())) return "current_company";
  if (/current (job )?title|current (role|position)|most recent (job )?title/.test(l)) return "current_title";
  if (/^(total )?years of (professional |work |relevant )?experience\??$|^how many years of (professional |work )?experience do you have\??$/.test(label.trim())) return "years_experience";
  if (/postal|zip/.test(l)) return "postal";
  if (/street|address line|^address( 1)?$|home address|mailing address/.test(label.trim()) || ac.startsWith("address-line") || ac === "street-address") return "street";
  if (/\bcity\b|town/.test(l) || ac === "address-level2") return "city";
  if (/\bstate\b|province|region|county/.test(l) && !/united states/.test(l) || ac === "address-level1") return "state";
  if (/\bcountry\b/.test(l) && !/which countr|countries/.test(l) || ac === "country" || ac === "country-name") return "country";
  if (/\blocation\b|where are you (based|located)|current location|where do you live/.test(l)) return "location";
  if (/school|university|college|institution/.test(l)) return "school";
  if (/field of study|\bmajor\b|discipline/.test(l)) return "discipline";
  if (/\bdegree\b|highest (level of )?education|education level/.test(l)) return "degree";
  if (f.type === "checkbox" && /\b(i )?(agree|consent|acknowledge|accept|confirm|certify)\b|privacy|terms/.test(l)) return "consent";
  return null;
}

const yesNo = (v: unknown): "Yes" | "No" | null => { const s = str(v).toLowerCase(); return s === "yes" || s === "true" ? "Yes" : s === "no" || s === "false" ? "No" : null; };
function currentJob(doc: ProfileDoc) {
  const ws = entries(doc, "work-experience");
  return ws.find((w) => !w["to-date"] || /present|current|now/i.test(str(w["to-date"]))) ?? ws[0];
}
function yearsOfExperience(doc: ProfileDoc): number | null {
  const ws = entries(doc, "work-experience"); if (!ws.length) return null;
  let months = 0;
  for (const w of ws) {
    const from = Date.parse(str(w["from-date"])); const to = /present|current|now/i.test(str(w["to-date"])) || !w["to-date"] ? Date.now() : Date.parse(str(w["to-date"]));
    if (Number.isFinite(from) && Number.isFinite(to) && to > from) months += (to - from) / (30.44 * 86_400_000);
  }
  return months ? Math.floor(months / 12) : null;
}
const fmtMoney = (amount: string, cur: string, per: string) => [amount, cur].filter(Boolean).join(" ") + (per ? ` ${per.toLowerCase()}` : "");

/** The profile's answer for a semantic key, or null when the profile does not hold it. */
export function profileAnswer(key: string, doc: ProfileDoc, f: FieldLike, ctx: { jobCountry?: string | null } = {}): Mapped {
  const p = (field: string) => str(pf(doc, PI, field));
  const e = (field: string) => pf(doc, EMP, field);
  const P = (v: string, prov: "profile" | "derive" | "history" = "profile", unconfirmed = false): Mapped => (v ? { value: v, provenance: prov, unconfirmed } : null);
  switch (key) {
    case "first_name": return P(p("first-name"));
    case "last_name": return P(p("last-name"));
    case "full_name": return P([p("first-name"), p("last-name")].filter(Boolean).join(" "));
    case "preferred_name": return P(p("first-name"), "derive", true);
    case "email": return P(p("email"));
    case "phone": return P(p("phone-number"));
    case "phone_country": { const m = p("phone-number").match(/^\+\d{1,3}/); return m ? P(m[0], "derive") : null; }
    case "linkedin": return P(p("linkedin-url"));
    case "github": { const w = p("website-url"); return /github\.com/i.test(w) ? P(w) : null; }
    case "website": return P(p("website-url"));
    case "city": return P(p("city"));
    case "state": return P(p("state"));
    case "postal": return P(p("postal-code"));
    case "country": return P(p("country"));
    case "street": return P(p("street-address"));
    case "location": return P([p("city"), p("state"), p("country")].filter(Boolean).join(", "));
    case "dob": return P(p("dob"));
    case "nationality": return P(p("nationality"));
    case "current_company": { const w = currentJob(doc); return w ? P(str(w["company-name"]), "history") : null; }
    case "current_title": { const w = currentJob(doc); return w ? P(str(w["job-title"]), "history") : null; }
    case "years_experience": { const y = yearsOfExperience(doc); return y == null ? null : { value: String(y), provenance: "derive", unconfirmed: true, why: "Added up from the dates in your work history." }; }
    case "school": { const ed = entries(doc, "education")[0]; return ed ? P(str(ed["institution-name"]), "history") : null; }
    case "degree": { const ed = entries(doc, "education")[0]; return ed ? P(str(ed.degree), "history") : null; }
    case "discipline": { const ed = entries(doc, "education")[0]; return ed ? P(str(ed["field-of-study"]), "history") : null; }
    case "salary_expected": { const a = str(e("expected-salary")); if (!a) return null; return f.type === "number" ? P(a.replace(/[^\d.]/g, "")) : P(fmtMoney(a, str(e("expected-salary-currency")), str(e("expected-salary-period")))); }
    case "salary_current": { const a = str(e("current-salary")); if (!a) return null; return f.type === "number" ? P(a.replace(/[^\d.]/g, "")) : P(fmtMoney(a, str(e("current-salary-currency")), "")); }
    case "notice": return P(str(e("notice-period")));
    case "start_date": {
      const d = str(e("earliest-start-date")); if (d) return P(d);
      if (f.type === "date") return null;
      const n = str(e("notice-period")); return n ? { value: /immediate/i.test(n) ? "Immediately" : `After my ${n} notice period`, provenance: "derive" } : null;
    }
    case "relocate": { const v = yesNo(e("willing-to-relocate")); if (!v) return null; const t = str(e("relocation-targets")); return f.type === "textarea" || (f.type === "text" && t) ? P(v === "Yes" && t ? `Yes — ${t}` : v) : P(v); }
    case "sponsorship": { const v = yesNo(e("requires-sponsorship")); return v ? P(v) : null; }
    case "work_auth": {
      const list = (Array.isArray(e("authorized-countries")) ? e("authorized-countries") : str(e("authorized-countries")).split(/[,;]/)).map((x: string) => String(x).trim().toUpperCase()).filter(Boolean);
      const code = countryCodeIn(f.label) ?? ctx.jobCountry ?? null;
      if (!list.length || !code) return null;
      return { value: list.includes(code) ? "Yes" : "No", provenance: "derive", why: `Your profile lists the countries you are authorized to work in; ${countryName(code)} is ${list.includes(code) ? "" : "not "}one of them.` };
    }
    case "gender": case "veteran": case "disability": case "lgbtq": {
      const v = str(e(key)); if (!v) return null;
      return DECLINE_RE.test(v) ? { value: v, provenance: "escape" } : P(v);
    }
    case "race": {
      const v = e("ethnicity"); const arr = (Array.isArray(v) ? v : str(v) ? [str(v)] : []).map(String);
      if (!arr.length) return null;
      if (arr.some((x) => DECLINE_RE.test(x))) return { value: "Decline to state", provenance: "escape" };
      const rest = arr.filter((x) => !/hispanic|latino/i.test(x));
      return P(f.type === "multiselect" ? (rest.length ? rest : arr).join(", ") : (rest.length > 1 ? "Two or more races" : rest[0] ?? arr[0]!));
    }
    case "hispanic": {
      const v = e("ethnicity"); const arr = (Array.isArray(v) ? v : str(v) ? [str(v)] : []).map(String);
      if (!arr.length) return null;
      if (arr.some((x) => DECLINE_RE.test(x))) return { value: "Decline to state", provenance: "escape" };
      return { value: arr.some((x) => /hispanic|latino/i.test(x)) ? "Yes" : "No", provenance: "derive" };
    }
    case "consent": return { value: true, provenance: "profile", unconfirmed: true, why: "The form requires this box to be ticked to apply." };
  }
  return null;
}

/** Match a value to one of the form's options. Returns the option and whether the wording differs. */
export function matchOption(value: string, options: { label: string; value: string }[]): { option: { label: string; value: string }; exact: boolean } | null {
  const v = value.trim().toLowerCase(); if (!v || !options.length) return null;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9+ ]/g, " ").replace(/\s+/g, " ").trim();
  const exact = options.find((o) => o.label.trim().toLowerCase() === v || o.value.trim().toLowerCase() === v);
  if (exact) return { option: exact, exact: true };
  const nv = norm(v);
  const n = options.find((o) => norm(o.label) === nv);
  if (n) return { option: n, exact: true };
  if (DECLINE_RE.test(v)) { const d = options.find((o) => DECLINE_RE.test(o.label)); if (d) return { option: d, exact: false }; }
  const yn = /^(yes|no)$/.test(nv) ? nv : null;
  if (yn) {
    const o = options.find((o) => new RegExp(`^${yn}\\b`).test(norm(o.label))); if (o) return { option: o, exact: false };
    // "I am not a protected veteran" / "I identify as …": one option on each side of the question, plus a decline.
    const neg = /\b(not|no|don'?t|do not|never)\b/;
    const side = options.filter((o) => !DECLINE_RE.test(o.label) && (yn === "no" ? neg.test(o.label.toLowerCase()) : !neg.test(o.label.toLowerCase())));
    if (side.length === 1) return { option: side[0]!, exact: false };
  }
  const syn: Record<string, string[]> = { male: ["man", "male"], female: ["woman", "female"], "non binary": ["non binary", "nonbinary", "non-binary"] };
  for (const [k, alts] of Object.entries(syn)) if (nv === k || alts.includes(nv)) { const o = options.find((o) => alts.some((a) => norm(o.label) === a || norm(o.label).startsWith(`${a} `))); if (o) return { option: o, exact: false }; }
  const cc = countryCodeIn(v); if (cc) { const o = options.find((o) => countryCodeIn(o.label) === cc || o.value.toUpperCase() === cc); if (o) return { option: o, exact: false }; }
  const starts = options.filter((o) => norm(o.label).startsWith(nv) || nv.startsWith(norm(o.label)));
  if (starts.length === 1) return { option: starts[0]!, exact: false };
  const contains = options.filter((o) => norm(o.label).includes(nv) && nv.length >= 4);
  if (contains.length === 1) return { option: contains[0]!, exact: false };
  return null;
}

/** Plain profile text the model may reason from (and nothing else). */
export function groundingText(doc: ProfileDoc, base: string): string {
  const extra: string[] = [];
  const e = (k: string) => str(pf(doc, EMP, k));
  for (const [k, l] of [["authorized-countries", "Authorized to work in"], ["requires-sponsorship", "Requires visa sponsorship"], ["willing-to-relocate", "Willing to relocate"], ["relocation-targets", "Relocation targets"], ["notice-period", "Notice period"], ["earliest-start-date", "Earliest start date"]] as const) if (e(k)) extra.push(`${l}: ${e(k)}`);
  const summary = strip(pf(doc, PI, "summary"));
  return [base, summary && `Summary: ${summary}`, ...extra].filter(Boolean).join("\n");
}
