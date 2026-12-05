/**
 * Resume data model (spec 03 §2.2–2.4): the flat `{section}-{field}_{i}` map, section order/hidden/count,
 * and the form schemas we author ourselves (the original served them from /api/form).
 * Shared by server and web: no Node or DOM imports.
 */
import { normalizeDate, formatRange } from "./dates.ts";

export type FieldType = "text" | "link" | "email" | "phone-number" | "date" | "full_date" | "description" | "text-with-editable-options" | "profile-pic";
export type FormField = { code: string; name: string; label: string; show_label: boolean; type: FieldType; placeholder: string; value: string; row: number; column: number; is_complete_row: boolean; show_ai_writer: boolean; options: string | null };
export type FormGroup = { name: string; auto_hide: boolean; hide_text: string; show_text: string; fields: FormField[][][]; extra_fields?: (FormField & { row: number })[] };
export type FormSection = { code: string; name: string; icon_url: string; is_active: boolean; is_default: boolean; is_multiple: boolean; is_title_editable: boolean; sequence_number: number; add_more_text: string; groups: FormGroup[] };
export type SectionRef = { code: string; name: string; position?: "left" | "right"; icon_url?: string; is_active?: boolean; is_multiple?: boolean; is_title_editable?: boolean };
export type NotAnalyzed = { sections_added: string[]; sections_removed: string[]; sections_data_updates: string[]; fix_with_ai_changes: string[]; is_job_description_updated: boolean };
export type ResumeData = { resume: Record<string, any>; sectionsOrder: SectionRef[]; hiddenSections: SectionRef[]; sectionsCount: Record<string, number>; not_analyzed_changes: NotAnalyzed };

type F = [field: string, label: string, type?: FieldType, placeholder?: string, ai?: boolean];
type Def = { code: string; name: string; icon: string; multiple: boolean; isDefault: boolean; addMore?: string; rows: F[][]; extra?: F[] };

const DEFS: Def[] = [
  { code: "personal-information", name: "Contact", icon: "user", multiple: false, isDefault: true, rows: [
    [["first-name", "First Name", "text", "John"], ["last-name", "Last Name", "text", "Doe"]],
    [["headline", "Job Title", "text", "e.g. Senior Software Engineer"]],
    [["email", "Email", "email", "john.doe@example.com"], ["phone-number", "Phone", "phone-number", "+1 555 123 4567"]],
    [["linkedin-url", "LinkedIn", "link", "https://linkedin.com/in/johndoe"], ["website-url", "Website", "link", "https://johndoe.com"]],
    [["city", "City", "text", "Boston"], ["country", "Country", "text", "USA"]],
    [["profile-picture", "Profile Picture", "profile-pic", ""]],
  ], extra: [
    ["address", "Address", "text", "123 Main Street"], ["nationality", "Nationality", "text", "American"],
    ["extra-link", "Extra Link", "link", "https://github.com/johndoe"],
    ["dob", "Date of Birth", "full_date", ""], ["custom-field", "Custom Field", "text", "Custom Field Value"],
  ] },
  { code: "summary", name: "Summary", icon: "summary", multiple: false, isDefault: true, rows: [
    [["profile", "Professional Summary", "description", "Write 2-4 short sentences about your experience and strengths", true]],
  ] },
  { code: "work-experience", name: "Work Experience", icon: "briefcase", multiple: true, isDefault: true, rows: [
    [["job-title", "Job Title", "text", "e.g. Software Engineer"], ["company-name", "Company Name", "text", "e.g. Google"]],
    [["company-link", "Company Link", "text", "https://company.com"]],
    [["city", "City", "text", "Boston"], ["country", "Country", "text", "USA"]],
    [["from-date", "From Date", "date", "MM/yyyy"], ["to-date", "To Date", "date", "MM/yyyy"]],
    [["description", "Description", "description", "Describe what you did and the results you achieved", true]],
  ] },
  { code: "education", name: "Education", icon: "graduation", multiple: true, isDefault: true, rows: [
    [["institution-name", "Institution Name", "text", "e.g. MIT"], ["degree", "Degree", "text", "e.g. Bachelor of Science"]],
    [["field-of-study", "Field of Study", "text", "e.g. Computer Science"], ["grade", "Grade", "text", "e.g. 3.8 GPA"]],
    [["city", "City", "text", "Boston"], ["country", "Country", "text", "USA"]],
    [["from-date", "From Date", "date", "MM/yyyy"], ["to-date", "To Date", "date", "MM/yyyy"]],
    [["description", "Description", "description", "Relevant coursework, honours or activities", true]],
  ] },
  { code: "skill", name: "Skills", icon: "skill", multiple: true, isDefault: true, addMore: "Add Category", rows: [
    [["category", "Category", "text", "Category (Programming, Web etc)"]],
    [["values", "Skills", "text-with-editable-options", "Skill (Python, Java, etc.)"]],
  ] },
  { code: "project", name: "Projects", icon: "project", multiple: true, isDefault: true, rows: [
    [["title", "Project Title", "text", "e.g. E-commerce Platform"], ["role", "Role", "text", "e.g. Lead Developer"]],
    [["city", "City", "text", ""], ["country", "Country", "text", ""]],
    [["from-date", "From Date", "date", "MM/yyyy"], ["to-date", "To Date", "date", "MM/yyyy"]],
    [["description", "Description", "description", "What the project was and what you delivered", true]],
  ] },
  { code: "certification", name: "Certifications", icon: "certificate", multiple: true, isDefault: false, rows: [
    [["title", "Certification Name", "text", "e.g. AWS Certified Solutions Architect"], ["issuer", "Issuer", "text", "e.g. Amazon Web Services"]],
    [["date", "Date", "date", "MM/yyyy"], ["expiry-date", "Expiry Date", "date", "MM/yyyy"]],
    [["url", "Credential URL", "link", "https://"]],
    [["description", "Description", "description", "", false]],
  ] },
  { code: "award", name: "Awards", icon: "award", multiple: true, isDefault: false, rows: [
    [["title", "Award Title", "text", "e.g. Best Innovator"], ["issuer", "Issuer", "text", "e.g. Tech Solutions Corp."]],
    [["date", "Date", "date", "MM/yyyy"], ["url", "URL", "link", "https://"]],
    [["description", "Description", "description", "", true]],
  ] },
  { code: "publication", name: "Publications", icon: "book", multiple: true, isDefault: false, rows: [
    [["title", "Publication Title", "text", ""], ["publisher", "Publisher", "text", ""]],
    [["date", "Date", "date", "MM/yyyy"], ["url", "URL", "link", "https://"]],
    [["description", "Description", "description", "", true]],
  ] },
  { code: "volunteering", name: "Volunteering", icon: "heart", multiple: true, isDefault: false, rows: [
    [["role", "Role", "text", "e.g. Mentor"], ["institution-name", "Organization", "text", "e.g. Code for Good"]],
    [["city", "City", "text", ""], ["country", "Country", "text", ""]],
    [["from-date", "From Date", "date", "MM/yyyy"], ["to-date", "To Date", "date", "MM/yyyy"]],
    [["description", "Description", "description", "", true]],
  ] },
  { code: "reference", name: "References", icon: "users", multiple: true, isDefault: false, rows: [
    [["person-name", "Name", "text", "e.g. Samuel Johnson"], ["role", "Role", "text", "e.g. Engineering Manager"]],
    [["company", "Company", "text", ""], ["email", "Email", "email", ""]],
    [["phone-number", "Phone", "phone-number", ""]],
    [["description", "Description", "description", "", false]],
  ] },
  { code: "achievements", name: "Achievements", icon: "trophy", multiple: false, isDefault: false, rows: [
    [["description", "Achievements", "description", "List your key achievements", true]],
  ] },
];
const CUSTOM: Def = { code: "custom-section", name: "Section Title", icon: "strengths", multiple: true, isDefault: false, rows: [
  [["title", "Title", "text", ""], ["subtitle", "Subtitle", "text", ""]],
  [["from-date", "From Date", "date", "MM/yyyy"], ["to-date", "To Date", "date", "MM/yyyy"]],
  [["description", "Description", "description", "", true]],
] };

export const SINGLE_SECTIONS = ["personal-information", "summary", "achievements"];
export const STANDARD_CODES = DEFS.map((d) => d.code);
export const isCustom = (code: string) => /^custom-section-\d+$/.test(code);
export const sectionLabel = (code: string) => (isCustom(code) ? CUSTOM.name : DEFS.find((d) => d.code === code)?.name ?? code);
const defOf = (code: string) => (isCustom(code) ? { ...CUSTOM, code } : DEFS.find((d) => d.code === code));

function toField(sec: string, f: F, row: number, column: number, rowLen: number): FormField {
  const [code, label, type = "text", placeholder = "", ai = false] = f;
  return { code: `${sec}-${code}`, name: label, label, show_label: true, type, placeholder, value: "", row, column, is_complete_row: rowLen === 1, show_ai_writer: !!ai, options: null };
}
export function formSection(code: string, seq = 0): FormSection | null {
  const d = defOf(code); if (!d) return null;
  return {
    code, name: d.name, icon_url: d.icon, is_active: true, is_default: d.isDefault, is_multiple: d.multiple, is_title_editable: true,
    sequence_number: seq, add_more_text: d.addMore ?? "+ Add More",
    groups: [{ name: d.name, auto_hide: false, hide_text: "Hide fields", show_text: "Show fields",
      fields: [d.rows.map((r, ri) => r.map((f, ci) => toField(code, f, ri, ci, r.length)))],
      ...(d.extra ? { extra_fields: d.extra.map((f, i) => ({ ...toField(code, f, d.rows.length + i, 0, 1), row: d.rows.length + i })) } : {}) }],
  };
}
/** GET /api/form equivalent: all standard sections in default order. */
export const FORM_SECTIONS: FormSection[] = DEFS.map((d, i) => formSection(d.code, i + 1)!);
export const customFormSection = (code: string) => formSection(code)!;
/** Field type for a key like "work-experience-from-date_2". */
export function fieldTypeOf(key: string): FieldType | null {
  const m = key.match(/^(.*)_(\d+)$/); if (!m) return null;
  const base = m[1]!;
  for (const d of [...DEFS, CUSTOM]) {
    const prefix = d === CUSTOM ? base.match(/^custom-section-\d+/)?.[0] : d.code;
    if (!prefix || !base.startsWith(prefix + "-")) continue;
    const fc = base.slice(prefix.length + 1);
    const f = [...d.rows.flat(), ...(d.extra ?? [])].find((x) => x[0] === fc);
    if (f) return f[2] ?? "text";
  }
  return null;
}

/** Default column per section for two-column templates (spec 03 §1.10). */
export function defaultPosition(code: string): "left" | "right" {
  const m = code.match(/^custom-section-(\d+)$/);
  if (m) return Number(m[1]) % 2 === 0 ? "left" : "right";
  return ({ "personal-information": "left", education: "left", skill: "left", award: "left", certification: "left" } as Record<string, "left">)[code] ?? "right";
}
const ref = (code: string, name?: string, position?: "left" | "right"): SectionRef => {
  const d = defOf(code);
  return { code, name: name ?? d?.name ?? code, position: position ?? defaultPosition(code), icon_url: d?.icon, is_active: true, is_multiple: d?.multiple ?? true, is_title_editable: true };
};
export const emptyNotAnalyzed = (): NotAnalyzed => ({ sections_added: [], sections_removed: [], sections_data_updates: [], fix_with_ai_changes: [], is_job_description_updated: false });
export function emptyResumeData(): ResumeData {
  return {
    resume: { "skill-show-category": true },
    sectionsOrder: DEFS.filter((d) => d.isDefault).map((d) => ref(d.code)),
    hiddenSections: DEFS.filter((d) => !d.isDefault).map((d) => ref(d.code)),
    sectionsCount: Object.fromEntries(DEFS.map((d) => [d.code, 1])),
    not_analyzed_changes: emptyNotAnalyzed(),
  };
}

const sectionOfKey = (key: string): string | null => {
  const c = key.match(/^(custom-section-\d+)-/)?.[1]; if (c) return c;
  return STANDARD_CODES.find((s) => key.startsWith(s + "-")) ?? null;
};
const DATE_FIELD = /-(from-date|to-date|date|expiry-date)_\d+$/;

/** Builder load normalisation (spec 03 §3.1 step 3–4). Pure: returns a new object. */
export function normalizeResumeData(input: Partial<ResumeData> | null | undefined): ResumeData {
  const base = emptyResumeData();
  const src: Record<string, any> = { ...(input?.resume ?? {}) };
  const out: Record<string, any> = {};
  for (const [k, v0] of Object.entries(src)) {
    let v = v0;
    const sec = sectionOfKey(k);
    const idx = Number(k.match(/_(\d+)$/)?.[1] ?? 0);
    if (sec && SINGLE_SECTIONS.includes(sec) && idx > 0) continue;
    if (DATE_FIELD.test(k) && (typeof v === "string" || typeof v === "number")) v = normalizeDate(v);
    if (/^skill-values_\d+$/.test(k)) v = Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : String(v ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    out[k] = v;
  }
  if (out["skill-show-category"] === undefined) out["skill-show-category"] = true;
  // Link display migration: a display text without a label moves into the label.
  for (const f of ["website-url", "linkedin-url", "extra-link"]) {
    const d = out[`personal-information-${f}-display_0`], l = out[`personal-information-${f}-label_0`];
    if (d && !l) { out[`personal-information-${f}-label_0`] = d; out[`personal-information-${f}-display_0`] = ""; }
  }
  const counts = recount(out, input?.sectionsCount ?? {});
  // Order reconciliation: keep saved names/positions, drop unknown codes (custom sections stay), append new sections.
  const known = (c: string) => STANDARD_CODES.includes(c) || isCustom(c);
  const seen = new Set<string>();
  const fix = (r: SectionRef): SectionRef | null => {
    if (!r?.code || !known(r.code) || seen.has(r.code)) return null;
    seen.add(r.code);
    const d = ref(r.code, r.name || undefined, r.position);
    return { ...d, ...r, name: r.name || d.name, position: r.position ?? d.position };
  };
  let order: SectionRef[], hidden: SectionRef[];
  if (input?.sectionsOrder?.length) {
    order = input.sectionsOrder.map(fix).filter(Boolean) as SectionRef[];
    hidden = (input.hiddenSections ?? []).map(fix).filter(Boolean) as SectionRef[];
    for (const d of DEFS) if (!seen.has(d.code)) { seen.add(d.code); (d.isDefault ? order : hidden).push(ref(d.code)); }
  } else {
    order = base.sectionsOrder; hidden = base.hiddenSections;
    for (const r of [...order, ...hidden]) seen.add(r.code);
  }
  // Custom sections that have data but no order entry are appended.
  for (const k of Object.keys(out)) { const s = sectionOfKey(k); if (s && isCustom(s) && !seen.has(s)) { seen.add(s); order.push(ref(s)); } }
  // personal-information is always first.
  const pi = order.findIndex((r) => r.code === "personal-information");
  if (pi > 0) order.unshift(...order.splice(pi, 1));
  if (pi < 0) { hidden = hidden.filter((r) => r.code !== "personal-information"); order.unshift(ref("personal-information")); }
  return { resume: out, sectionsOrder: order, hiddenSections: hidden, sectionsCount: counts, not_analyzed_changes: { ...emptyNotAnalyzed(), ...(input?.not_analyzed_changes ?? {}) } };
}
/** sectionsCount = max index + 1 per section (single sections forced to 1). */
export function recount(resume: Record<string, any>, prev: Record<string, number> = {}): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of DEFS) out[d.code] = 1;
  for (const [k, v] of Object.entries(prev)) if (typeof v === "number" && v > 0) out[k] = v;
  const max: Record<string, number> = {};
  for (const k of Object.keys(resume)) {
    const s = sectionOfKey(k); const m = k.match(/_(\d+)$/);
    if (s && m) max[s] = Math.max(max[s] ?? 0, Number(m[1]) + 1);
  }
  for (const [s, n] of Object.entries(max)) out[s] = Math.max(n, 1);
  for (const s of SINGLE_SECTIONS) out[s] = 1;
  return out;
}

const blank = (v: unknown) => v == null || v === "" || v === false || (Array.isArray(v) && !v.length) || (typeof v === "string" && !stripHtml(v).trim()) || (typeof v === "object" && !Array.isArray(v) && !Object.values(v as object).some(Boolean));
/** Entry i of a section as { field: value }. */
export function entryOf(resume: Record<string, any>, code: string, i: number): Record<string, any> {
  const e: Record<string, any> = {};
  const p = `${code}-`;
  for (const [k, v] of Object.entries(resume)) {
    if (!k.startsWith(p)) continue;
    const m = k.slice(p.length).match(/^(.+)_(\d+)$/);
    if (m && Number(m[2]) === i) e[m[1]!] = v;
  }
  return e;
}
export const entryHasData = (e: Record<string, any>) => Object.entries(e).some(([k, v]) => !/-(label|display|show-links|bullet-points)$|^bullet-points$|^show-links$/.test(k) && !blank(v));
export function entriesOf(data: Pick<ResumeData, "resume" | "sectionsCount">, code: string): { index: number; e: Record<string, any> }[] {
  const n = data.sectionsCount[code] ?? 1;
  const out: { index: number; e: Record<string, any> }[] = [];
  for (let i = 0; i < n; i++) { const e = entryOf(data.resume, code, i); if (entryHasData(e)) out.push({ index: i, e }); }
  return out;
}
export const sectionHasData = (data: Pick<ResumeData, "resume" | "sectionsCount">, code: string) => entriesOf(data, code).length > 0;
export const visibleSections = (data: ResumeData) => data.sectionsOrder.filter((r) => !data.hiddenSections.some((h) => h.code === r.code));

/** Move entry `from` to position `to`, reindexing every `{code}-*_{i}` key. */
export function moveEntry(resume: Record<string, any>, code: string, count: number, from: number, to: number): Record<string, any> {
  const entries = Array.from({ length: count }, (_, i) => entryOf(resume, code, i));
  const [m] = entries.splice(from, 1); entries.splice(to, 0, m!);
  return writeEntries(resume, code, entries);
}
export function removeEntry(resume: Record<string, any>, code: string, count: number, at: number): Record<string, any> {
  const entries = Array.from({ length: count }, (_, i) => entryOf(resume, code, i)); entries.splice(at, 1);
  return writeEntries(resume, code, entries);
}
export function writeEntries(resume: Record<string, any>, code: string, entries: Record<string, any>[]): Record<string, any> {
  const out: Record<string, any> = {};
  const p = `${code}-`;
  for (const [k, v] of Object.entries(resume)) if (!(k.startsWith(p) && /_\d+$/.test(k))) out[k] = v;
  entries.forEach((e, i) => { for (const [f, v] of Object.entries(e)) out[`${code}-${f}_${i}`] = v; });
  return out;
}

export function stripHtml(h: unknown): string {
  return String(h ?? "").replace(/<li[^>]*>/gi, "\n• ").replace(/<\/(p|div|li|h\d)>/gi, "\n").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
}
/** Bullet/sentence units of an HTML description (li items, else sentences of paragraphs). */
export function bulletsOf(html: unknown): string[] {
  const s = String(html ?? "");
  const lis = [...s.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => stripHtml(m[1]).trim()).filter(Boolean);
  if (lis.length) return lis;
  return stripHtml(s).split(/\n+/).map((x) => x.replace(/^[•\-*]\s*/, "").trim()).filter(Boolean);
}
const name = (r: Record<string, any>) => [r["personal-information-first-name_0"], r["personal-information-last-name_0"]].filter(Boolean).join(" ");
export const fullName = name;

/** Plain-text rendering of the visible resume for prompts and checks. Only what the user wrote. */
export function resumeToText(data: ResumeData, opts: { includeHidden?: boolean } = {}): string {
  const r = data.resume; const L: string[] = [];
  const sections = opts.includeHidden ? [...data.sectionsOrder, ...data.hiddenSections] : visibleSections(data);
  for (const s of sections) {
    const es = entriesOf(data, s.code); if (!es.length) continue;
    if (s.code === "personal-information") {
      const e = es[0]!.e;
      if (name(r)) L.push(name(r));
      if (e.headline) L.push(e.headline);
      L.push(["email", "phone-number", "city", "country", "address", "linkedin-url", "website-url", "extra-link"].map((f) => e[f]).filter(Boolean).join(" | "));
      continue;
    }
    L.push(`\n## ${s.name}`);
    for (const { e } of es) {
      if (s.code === "skill") { L.push(`${e.category ? e.category + ": " : ""}${(Array.isArray(e.values) ? e.values : []).join(", ")}`); continue; }
      const title = [e["job-title"] ?? e.title ?? e.degree ?? e.role ?? e["person-name"], e["company-name"] ?? e["institution-name"] ?? e.issuer ?? e.publisher ?? e.company ?? e.subtitle].filter(Boolean).join(" — ");
      const extra = [e["field-of-study"], e.grade].filter(Boolean).join(", ");
      const when = formatRange(e["from-date"] ?? e.date, e["to-date"] ?? e["expiry-date"], "year-and-month");
      const where = [e.city, e.country].filter(Boolean).join(", ");
      const head = [title, extra, where, when].filter(Boolean).join(" | ");
      if (head) L.push(head);
      const desc = e.description ?? e.profile;
      if (desc) L.push(stripHtml(desc));
    }
  }
  return L.join("\n").trim();
}
/** All skills in the resume, flattened. */
export function resumeSkills(data: Pick<ResumeData, "resume" | "sectionsCount">): string[] {
  const out = new Map<string, string>();
  for (const { e } of entriesOf(data, "skill")) for (const v of Array.isArray(e.values) ? e.values : []) { const t = String(v).trim(); if (t) out.set(t.toLowerCase(), t); }
  return [...out.values()];
}
/** Section codes that hold content, including custom sections. */
export const SECTION_TITLE_KEYS: Record<string, string[]> = {
  "work-experience": ["job-title", "company-name"], education: ["degree", "institution-name"], project: ["title", "role"], certification: ["title", "issuer"],
  award: ["title", "issuer"], publication: ["title", "publisher"], volunteering: ["role", "institution-name"], reference: ["person-name", "company"], skill: ["category"],
};
export function entryTitle(code: string, e: Record<string, any>, i: number, sectionName: string): string {
  const keys = isCustom(code) ? ["title", "subtitle"] : SECTION_TITLE_KEYS[code] ?? [];
  const t = keys.map((k) => e[k]).filter((v) => typeof v === "string" && v.trim()).join(" — ");
  return t || `${sectionName} ${i + 1}`;
}
