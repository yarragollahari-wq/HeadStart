/**
 * The "user-profile" form schema (spec 06 §3.2, §3.6) and the completeness score (spec 04 §1.3, 06 §3.4).
 * Pure module: no Node or DOM imports. The web UI imports it too, so the editor, the onboarding wizard and the
 * server all agree on field codes, required marks and the score.
 */
export const P = "user-profile";

export type FieldType =
  | "text" | "link" | "email" | "phone-number" | "description" | "text-with-editable-options" | "date" | "full_date"
  | "profile-pic" | "choice_selector" | "multi_select_dropdown" | "country_multi_select" | "select";
export type Field = {
  /** Full code without the index, e.g. "user-profile-personal-information-first-name". */
  code: string; type: FieldType; label: string; placeholder?: string;
  /** ";"-separated options, as served by the original form API. */
  options?: string;
  /** Choice selectors that also accept a typed answer (notice period). */
  allow_other?: boolean;
  /** Option that means "declined" for EEO questions. */
  decline?: string;
  hint?: string; required?: boolean; full?: boolean; show_ai_writer?: boolean;
};
export type Group = { title?: string; note?: string; rows: Field[][] };
export type Section = {
  code: string; slug: string; name: string; is_default: boolean; is_multiple: boolean; add_more_text?: string;
  groups: Group[]; extra_fields?: Field[];
};

const f = (section: string, field: string, type: FieldType, label: string, o: Partial<Field> = {}): Field => ({ code: `${P}-${section}-${field}`, type, label, ...o });

const EXPERIENCE_LEVELS = "Internship;Entry Level;Junior;Mid Level;Senior;Lead;Manager;Director;Executive";
const CURRENCIES = "USD;EUR;GBP;INR;CAD;AUD;SGD;AED;JPY;CHF;SEK;NZD;ZAR;BRL;MXN";
export const DECLINE = "Decline to state";

const personal = "personal-information";
const work = "work-experience";
const edu = "education";
const emp = "employment-information";

export const PROFILE_SECTIONS: Section[] = [
  {
    code: `${P}-${personal}`, slug: personal, name: "Personal Information", is_default: true, is_multiple: false,
    groups: [{ rows: [
      [f(personal, "profile-picture", "profile-pic", "Profile Picture", { required: true, full: true })],
      [f(personal, "first-name", "text", "First Name", { placeholder: "Sreedhar", required: true }), f(personal, "last-name", "text", "Last Name", { placeholder: "Thappeta", required: true })],
      [f(personal, "job-title", "text", "Headline", { placeholder: "Full Stack Developer", required: true }), f(personal, "experience-level", "select", "Experience Level", { options: EXPERIENCE_LEVELS, required: true, placeholder: "Select experience level" })],
      [f(personal, "email", "email", "Email", { placeholder: "you@example.com", required: true }), f(personal, "phone-number", "phone-number", "Phone Number", { placeholder: "+91 98765 43210", required: true })],
      [f(personal, "city", "text", "City", { placeholder: "Hyderabad", required: true }), f(personal, "country", "text", "Country", { placeholder: "India", required: true })],
      [f(personal, "linkedin-url", "link", "LinkedIn", { placeholder: "https://linkedin.com/in/…", required: true }), f(personal, "website-url", "link", "Website", { placeholder: "https://" })],
      [f(personal, "summary", "description", "Professional Summary", { full: true, placeholder: "A few lines about you and what you do best", show_ai_writer: false })],
    ] }],
    extra_fields: [
      f(personal, "address", "text", "Address", { placeholder: "City, Country" }),
      f(personal, "nationality", "text", "Nationality", { placeholder: "Indian" }),
      f(personal, "street-address", "text", "Street Address", { placeholder: "12 MG Road" }),
      f(personal, "state", "text", "State or Province", { placeholder: "Telangana" }),
      f(personal, "postal-code", "text", "Postal Code", { placeholder: "500081" }),
      f(personal, "dob", "full_date", "Date of Birth"),
      f(personal, "extra-link", "link", "Extra Link", { placeholder: "https://" }),
      f(personal, "custom-field", "text", "Custom Field", { placeholder: "Custom Field Value" }),
    ],
  },
  {
    code: `${P}-${work}`, slug: work, name: "Work Experience", is_default: true, is_multiple: true, add_more_text: "Add Work Experience",
    groups: [{ rows: [
      [f(work, "job-title", "text", "Job Title", { placeholder: "Software Engineer", required: true }), f(work, "company-name", "text", "Company Name", { placeholder: "Acme Inc.", required: true })],
      [f(work, "company-link", "link", "Company Link", { placeholder: "https://company.com", full: true })],
      [f(work, "city", "text", "City", { placeholder: "Hyderabad", required: true }), f(work, "country", "text", "Country", { placeholder: "India", required: true })],
      [f(work, "from-date", "date", "From Date", { required: true }), f(work, "to-date", "date", "To Date", { required: true })],
      [f(work, "description", "description", "Description", { full: true, placeholder: "Led the migration to…", show_ai_writer: false })],
    ] }],
  },
  {
    code: `${P}-${edu}`, slug: edu, name: "Education", is_default: true, is_multiple: true, add_more_text: "Add Education",
    groups: [{ rows: [
      [f(edu, "institution-name", "text", "Institution Name", { placeholder: "University of Hyderabad", required: true }), f(edu, "degree", "text", "Degree", { placeholder: "B.Tech", required: true })],
      [f(edu, "field-of-study", "text", "Field of Study", { placeholder: "Computer Science", required: true }), f(edu, "grade", "text", "Grade", { placeholder: "8.6 CGPA" })],
      [f(edu, "city", "text", "City", { placeholder: "Hyderabad", required: true }), f(edu, "country", "text", "Country", { placeholder: "India", required: true })],
      [f(edu, "from-date", "date", "From Date"), f(edu, "to-date", "date", "To Date")],
      [f(edu, "description", "description", "Description", { full: true, placeholder: "Grade, honours, relevant coursework…" })],
    ] }],
  },
  {
    code: `${P}-skill`, slug: "skill", name: "Skills", is_default: true, is_multiple: true, add_more_text: "Add Category",
    groups: [{ rows: [
      [f("skill", "category", "text", "Category", { placeholder: "Category (Programming, Web etc)", required: true, full: true })],
      [f("skill", "values", "text-with-editable-options", "Skills", { placeholder: "Skill (Python, Java, etc.)", required: true, full: true })],
    ] }],
  },
  {
    code: `${P}-${emp}`, slug: emp, name: "Employment Information", is_default: true, is_multiple: false,
    groups: [
      { title: "Work authorization", rows: [
        [f(emp, "authorized-countries", "country_multi_select", "Which countries are you authorized to work in?", { full: true })],
        [f(emp, "requires-sponsorship", "choice_selector", "Will you now or in the future require sponsorship for an employment visa?", { options: "Yes;No", full: true })],
      ] },
      { title: "Self-identification", note: "Employers ask these for reporting only. “Decline to state” is always an answer.", rows: [
        [f(emp, "gender", "choice_selector", "Gender", { options: "Male;Female;Non-binary;Prefer not to say", decline: "Prefer not to say", full: true })],
        [f(emp, "ethnicity", "multi_select_dropdown", "Ethnicity", { options: `American Indian or Alaska Native;Asian;Black or African American;Hispanic or Latino;Native Hawaiian or Other Pacific Islander;White;Two or more races;${DECLINE}`, decline: DECLINE, full: true })],
        [f(emp, "veteran", "choice_selector", "Are you a veteran?", { options: `Yes;No;${DECLINE}`, decline: DECLINE, full: true })],
        [f(emp, "disability", "choice_selector", "Do you have a disability?", { options: `Yes;No;${DECLINE}`, decline: DECLINE, full: true })],
        [f(emp, "lgbtq", "choice_selector", "Do you identify as LGBTQ+?", { options: `Yes;No;${DECLINE}`, decline: DECLINE, full: true })],
      ] },
      { title: "What you are paid", note: "A number here means we never guess and never leave it blank. It is only ever used to answer a form that asks.", rows: [
        [f(emp, "expected-salary", "text", "Expected salary", { placeholder: "1800000" }), f(emp, "expected-salary-currency", "select", "Currency", { options: CURRENCIES, placeholder: "Currency" })],
        [f(emp, "expected-salary-period", "choice_selector", "Per", { options: "Per year;Per month", full: true })],
        [f(emp, "current-salary", "text", "Current salary", { placeholder: "1200000", hint: "Optional. Some forms ask for it as well as what you expect, and we never answer one with the other. Leave it empty if you are not working." }), f(emp, "current-salary-currency", "select", "Currency", { options: CURRENCIES, placeholder: "Currency" })],
      ] },
      { title: "When you could start", note: "How much notice your current job needs. Pick one, or type your own.", rows: [
        [f(emp, "notice-period", "choice_selector", "Notice period", { options: "Immediately;15 days;30 days;45 days;60 days;90 days", allow_other: true, placeholder: "Write it in days, weeks or months", hint: "Not working, or free to leave? Choose “Immediately”.", full: true })],
        [f(emp, "earliest-start-date", "full_date", "Earliest start date", { hint: "Optional. Only if you already know the day." })],
      ] },
      { title: "Moving for work", rows: [
        [f(emp, "willing-to-relocate", "choice_selector", "Would you relocate for the right role?", { options: "Yes;No", full: true })],
        [f(emp, "relocation-targets", "text", "Anywhere in particular?", { placeholder: "Bengaluru, Berlin", hint: "Optional. Leave empty for anywhere.", full: true })],
      ] },
    ],
  },
  {
    code: `${P}-project`, slug: "project", name: "Projects", is_default: false, is_multiple: true, add_more_text: "Add Project",
    groups: [{ rows: [
      [f("project", "title", "text", "Title", { placeholder: "Open-source CLI", required: false }), f("project", "role", "text", "Role or context", { placeholder: "Personal · Hackathon · Client" })],
      [f("project", "city", "text", "City"), f("project", "country", "text", "Country")],
      [f("project", "from-date", "date", "From Date"), f("project", "to-date", "date", "To Date")],
      [f("project", "project-url", "link", "Link", { placeholder: "https://", full: true })],
      [f("project", "description", "description", "What you built", { full: true })],
    ] }],
  },
  {
    code: `${P}-certification`, slug: "certification", name: "Certifications", is_default: false, is_multiple: true, add_more_text: "Add Certification",
    groups: [{ rows: [
      [f("certification", "title", "text", "Title", { placeholder: "AWS Certified Developer" }), f("certification", "issuer", "text", "Issuer", { placeholder: "Amazon Web Services" })],
      [f("certification", "date", "date", "Date"), f("certification", "certification-url", "link", "Link", { placeholder: "https://" })],
      [f("certification", "description", "description", "Notes", { full: true })],
    ] }],
  },
  {
    code: `${P}-award`, slug: "award", name: "Awards", is_default: false, is_multiple: true, add_more_text: "Add Award",
    groups: [{ rows: [
      [f("award", "title", "text", "Title", { placeholder: "Employee of the Year" }), f("award", "issuer", "text", "Issuer", { placeholder: "Acme Inc." })],
      [f("award", "date", "date", "Date"), f("award", "award-url", "link", "Link", { placeholder: "https://" })],
      [f("award", "description", "description", "Notes", { full: true })],
    ] }],
  },
  {
    code: `${P}-language`, slug: "language", name: "Languages", is_default: false, is_multiple: true, add_more_text: "Add Language",
    groups: [{ rows: [[f("language", "language", "text", "Language", { placeholder: "Hindi" }), f("language", "level", "select", "Level", { options: "Native;Fluent;Professional;Intermediate;Basic", placeholder: "Select level" })]] }],
  },
  {
    code: `${P}-volunteering`, slug: "volunteering", name: "Volunteering", is_default: false, is_multiple: true, add_more_text: "Add Volunteering",
    groups: [{ rows: [
      [f("volunteering", "role", "text", "Role", { placeholder: "Mentor" }), f("volunteering", "organization", "text", "Organization", { placeholder: "Code Club" })],
      [f("volunteering", "city", "text", "City"), f("volunteering", "country", "text", "Country")],
      [f("volunteering", "from-date", "date", "From Date"), f("volunteering", "to-date", "date", "To Date")],
      [f("volunteering", "description", "description", "Description", { full: true })],
    ] }],
  },
  {
    code: `${P}-publication`, slug: "publication", name: "Publications", is_default: false, is_multiple: true, add_more_text: "Add Publication",
    groups: [{ rows: [
      [f("publication", "title", "text", "Title"), f("publication", "publisher", "text", "Publisher")],
      [f("publication", "date", "date", "Date"), f("publication", "publication-url", "link", "Link", { placeholder: "https://" })],
      [f("publication", "description", "description", "Description", { full: true })],
    ] }],
  },
  {
    code: `${P}-reference`, slug: "reference", name: "References", is_default: false, is_multiple: true, add_more_text: "Add Reference",
    groups: [{ rows: [
      [f("reference", "name", "text", "Name"), f("reference", "job-title", "text", "Job Title")],
      [f("reference", "company-name", "text", "Company"), f("reference", "email", "email", "Email")],
      [f("reference", "phone-number", "phone-number", "Phone Number")],
    ] }],
  },
];

export const sectionByCode = (code: string) => PROFILE_SECTIONS.find((s) => s.code === code || s.slug === code);
export const sectionFields = (s: Section): Field[] => s.groups.flatMap((g) => g.rows.flat());
export const allFields = (s: Section): Field[] => [...sectionFields(s), ...(s.extra_fields ?? [])];
export const DEFAULT_SECTION_CODES = PROFILE_SECTIONS.filter((s) => s.is_default).map((s) => s.code);
/** Sections kept by a resume import (spec 06 §3.6). */
export const IMPORT_SECTIONS = ["personal-information", "work-experience", "education", "skill", "employment-information", "certification", "award", "project"];

export type ProfileData = Record<string, any>;
export const key = (fieldCode: string, i = 0) => `${fieldCode}_${i}`;

/** Empty rules of the editor table (spec 06 §3.2 / §3.4). */
export function isFilled(fieldCode: string, v: unknown): boolean {
  if (v == null) return false;
  if (fieldCode.endsWith("profile-picture")) return typeof v === "object" && !!v && Object.keys(v as object).length > 0 && !!((v as any).profilepicurl || (v as any).profilepicname);
  if (fieldCode.endsWith("skill-values")) return Array.isArray(v) ? v.some((x) => String(x).trim()) : String(v).split(",").some((t) => t.trim());
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "object") return Object.keys(v as object).length > 0;
  if (typeof v === "boolean") return true;
  return String(v).replace(/<[^>]+>/g, "").trim().length > 0;
}

/** Number of entries a section has: max index among `<section>-*_N` keys + 1. */
export function entryCount(data: ProfileData, sectionCode: string): number {
  let n = 0;
  const prefix = `${sectionCode}-`;
  for (const k of Object.keys(data)) {
    if (!k.startsWith(prefix)) continue;
    const m = k.match(/_(\d+)$/);
    if (m) n = Math.max(n, Number(m[1]) + 1);
  }
  return n;
}

const COMPLETENESS: Record<string, string[]> = {
  "personal-information": ["first-name", "last-name", "phone-number", "email", "job-title", "experience-level", "linkedin-url", "city", "country"],
  "work-experience": ["company-name", "job-title", "city", "country", "from-date", "to-date"],
  education: ["institution-name", "field-of-study", "degree", "city", "country"],
  skill: ["category", "values"],
};
/** Spec 04 §1.3: 4 groups × 25 points; multi-entry groups split their 25 evenly across entries. */
export function completeness(data: ProfileData): number {
  let sum = 0;
  for (const [sec, fields] of Object.entries(COMPLETENESS)) {
    const code = `${P}-${sec}`;
    const filled = (i: number) => fields.filter((fl) => isFilled(`${code}-${fl}`, data[`${code}-${fl}_${i}`])).length / fields.length;
    const n = sec === "personal-information" ? 1 : entryCount(data, code);
    if (n <= 1) sum += filled(0) * 25;
    else for (let i = 0; i < n; i++) sum += (25 / n) * filled(i);
  }
  return Math.min(Math.round(sum), 100);
}
export const BUILD_RESUME_THRESHOLD = 70;

/** Required fields left empty in a section (the editor shows the count). */
export function sectionErrors(data: ProfileData, s: Section): number {
  const req = sectionFields(s).filter((x) => x.required);
  const n = s.is_multiple ? Math.max(1, entryCount(data, s.code)) : 1;
  let errs = 0;
  for (let i = 0; i < n; i++) {
    // An entry that has nothing at all is not counted against the user.
    if (s.is_multiple && !allFields(s).some((x) => isFilled(x.code, data[key(x.code, i)]))) continue;
    for (const x of req) if (!isFilled(x.code, data[key(x.code, i)])) errs++;
  }
  return errs;
}

/** Remove entry i of a multi-entry section and shift the higher indices down (spec 06 §3.2). */
export function removeEntry(data: ProfileData, sectionCode: string, i: number): ProfileData {
  const out: ProfileData = {};
  const prefix = `${sectionCode}-`;
  for (const [k, v] of Object.entries(data)) {
    const m = k.startsWith(prefix) ? k.match(/^(.*)_(\d+)$/) : null;
    if (!m) { out[k] = v; continue; }
    const n = Number(m[2]);
    if (n === i) continue;
    out[n > i ? `${m[1]}_${n - 1}` : k] = v;
  }
  return out;
}
/** Move entry `from` to position `to`, rotating the entries between them. */
export function moveEntry(data: ProfileData, sectionCode: string, from: number, to: number): ProfileData {
  if (from === to) return data;
  const prefix = `${sectionCode}-`;
  const n = entryCount(data, sectionCode);
  const order = Array.from({ length: n }, (_, i) => i);
  const [x] = order.splice(from, 1); order.splice(to, 0, x!);
  const map = new Map(order.map((old, nw) => [old, nw]));
  const out: ProfileData = {};
  for (const [k, v] of Object.entries(data)) {
    const m = k.startsWith(prefix) ? k.match(/^(.*)_(\d+)$/) : null;
    if (!m) { out[k] = v; continue; }
    out[`${m[1]}_${map.get(Number(m[2])) ?? Number(m[2])}`] = v;
  }
  return out;
}
/** Legacy work-authorization fields derived from the country picker (spec 06 §2.4). */
export function withLegacyAuthorization(data: ProfileData): ProfileData {
  const k = `${P}-${emp}-authorized-countries_0`;
  if (!(k in data)) return data;
  const codes = [...new Set((Array.isArray(data[k]) ? data[k] : []).map((c: string) => String(c).toUpperCase()))];
  return {
    ...data, [k]: codes,
    [`${P}-${emp}-authorized_us_0`]: codes.includes("US") ? "Yes" : "No",
    [`${P}-${emp}-authorized_canada_0`]: codes.includes("CA") ? "Yes" : "No",
    [`${P}-${emp}-authorized_uk_0`]: codes.includes("GB") ? "Yes" : "No",
  };
}
/** Employment & self-ID answers required by the onboarding Employment step (spec 06 §2.4). */
export function employmentMissing(data: ProfileData): string[] {
  const g = (fl: string) => data[`${P}-${emp}-${fl}_0`];
  const miss: string[] = [];
  if (!Array.isArray(g("authorized-countries")) || !g("authorized-countries").length) miss.push("authorized-countries");
  for (const fl of ["requires-sponsorship", "gender", "veteran", "disability", "lgbtq"]) if (!String(g(fl) ?? "").trim()) miss.push(fl);
  if (!Array.isArray(g("ethnicity")) || !g("ethnicity").length) miss.push("ethnicity");
  return miss;
}
/** "2021-03-01" → "Mar 2021"; "Present" stays. */
export function fmtMonth(v: unknown): string {
  const s = String(v ?? "").trim();
  if (!s) return "";
  if (/^present$/i.test(s)) return "Present";
  const m = s.match(/^(\d{4})(?:-(\d{1,2}))?/);
  if (!m) return s;
  const mon = m[2] ? ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1] : "";
  return mon ? `${mon} ${m[1]}` : m[1]!;
}
