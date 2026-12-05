import { all, get, json, now, update } from "../../lib/db.ts";
import { entries, getProfile, pf, profileSkills, type ProfileDoc } from "../../lib/profile.ts";
import { notFound } from "../../lib/http.ts";
import { appUrl, sha256 } from "../../lib/util.ts";

/** Product name for the twin feature (configurable, spec 05 brand note). */
export const TWIN_NAME = process.env.TWIN_NAME ?? "Twinny";
/** Public origin for /twinny/:slug links (the SPA's origin). */
export const publicOrigin = () => (process.env.PUBLIC_URL ?? process.env.WEB_URL ?? appUrl()).replace(/\/$/, "");
export const twinLink = (slug: string) => `${publicOrigin()}/twinny/${slug}`;

export type TwinStatus = "draft" | "interviewing" | "ready" | "published";
export type Share = boolean | null;
export type Persona = {
  tone: "friendly" | "professional" | "neutral";
  length: "concise" | "standard" | "thorough";
  allow: { salary: boolean; availability: boolean; profile_links: boolean; [k: string]: boolean };
  practical: Record<PracticalKey, { value: string; share: Share }>;
  sections: { id: string; title: string; rules: string[] }[];
};
export const PRACTICAL_KEYS = ["pay", "notice", "work_permit", "relocation"] as const;
export type PracticalKey = (typeof PRACTICAL_KEYS)[number];
export const PRACTICAL_LABEL: Record<PracticalKey, string> = { pay: "pay", notice: "notice period", work_permit: "work permit", relocation: "relocation" };
/** Legacy `allow` topic behind pay/notice (spec 05 §2.10). */
export const LEGACY_TOPIC: Partial<Record<PracticalKey, "salary" | "availability">> = { pay: "salary", notice: "availability" };

export const defaultPersona = (): Persona => ({
  tone: "friendly", length: "standard",
  allow: { salary: false, availability: false, profile_links: false },
  practical: { pay: { value: "", share: null }, notice: { value: "", share: null }, work_permit: { value: "", share: null }, relocation: { value: "", share: null } },
  sections: [],
});
export function normPersona(raw: any): Persona {
  const d = defaultPersona();
  const p = raw && typeof raw === "object" ? raw : {};
  const allow = { ...d.allow, ...(p.allow ?? {}) };
  const practical = { ...d.practical };
  for (const k of PRACTICAL_KEYS) {
    const v = p.practical?.[k];
    const topic = LEGACY_TOPIC[k];
    practical[k] = { value: String(v?.value ?? "").slice(0, 200), share: v?.share === true || v?.share === false ? v.share : (topic && allow[topic] ? true : null) };
  }
  return {
    tone: ["friendly", "professional", "neutral"].includes(p.tone) ? p.tone : d.tone,
    length: ["concise", "standard", "thorough"].includes(p.length) ? p.length : d.length,
    allow, practical,
    sections: Array.isArray(p.sections) ? p.sections.map((s: any) => ({ id: String(s?.id ?? "").slice(0, 40) || Math.random().toString(36).slice(2, 12), title: String(s?.title ?? "").slice(0, 120), rules: (Array.isArray(s?.rules) ? s.rules : []).map((r: any) => String(r ?? "").slice(0, 2000)) })) : [],
  };
}
export const RULES_BUDGET = 20_000;
export const rulesUsed = (sections: Persona["sections"]) => sections.reduce((n, s) => n + s.title.length + s.rules.reduce((m, r) => m + r.length, 0), 0);

export type TwinRow = {
  id: string; user_id: string; slug: string; status: TwinStatus; display_name: string; headline: string; introduction: string;
  topics: string; suggested_questions: string; persona: string; profile_hash: string | null; published_at: string | null; updating: number;
  notify_inbox: number; last_inbox_email_at: string | null; built_at: string | null; created_at: string; updated_at: string;
};
export const getTwinRow = (userId: string) => get<TwinRow>("SELECT * FROM twins WHERE user_id=?", userId);
export function requireTwin(userId: string): TwinRow {
  const t = getTwinRow(userId);
  if (!t) throw notFound("Twinny");
  return t;
}
export const isBuilt = (t: { status: string } | null | undefined) => !!t && (t.status === "ready" || t.status === "published");
export const touch = (twinId: string) => update("twins", { id: twinId }, { updated_at: now() });

/** ALL-CAPS names become Title Case (spec 05 §7.9). */
export function normalizeName(name: string): string {
  const n = name.trim().replace(/\s+/g, " ");
  if (!n || n !== n.toUpperCase()) return n;
  return n.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase());
}
export const firstNameOf = (name: string) => normalizeName(name).split(" ")[0] || "";

export function counts(twinId: string) {
  const visitor = get<{ n: number }>("SELECT COUNT(*) n FROM twin_visitor_questions WHERE twin_id=? AND status='open'", twinId)!.n;
  const skipped = get<{ n: number }>("SELECT COUNT(*) n FROM twin_interview_questions WHERE twin_id=? AND status='skipped'", twinId)!.n;
  const conv = get<{ n: number }>("SELECT COUNT(*) n FROM twin_conversations WHERE twin_id=?", twinId)!.n;
  const f = get<{ pub: number; priv: number }>("SELECT SUM(visibility='public') pub, SUM(visibility='private') priv FROM twin_facts WHERE twin_id=?", twinId)!;
  return { open_questions: visitor + skipped, visitor_questions: visitor, interview_questions: skipped, conversations: conv, public_facts: f.pub ?? 0, private_facts: f.priv ?? 0 };
}

export function twinPayload(t: TwinRow) {
  return {
    id: t.id, slug: t.slug, status: t.status, display_name: normalizeName(t.display_name), first_name: firstNameOf(t.display_name),
    headline: t.headline, introduction: t.introduction, topics: json<string[]>(t.topics, []), suggested_questions: json<string[]>(t.suggested_questions, []),
    published_at: t.published_at, updating: !!t.updating, counts: counts(t.id), persona: normPersona(json(t.persona, {})), link: twinLink(t.slug),
    notifications: { inbox: !!t.notify_inbox }, created_at: t.created_at, updated_at: t.updated_at,
  };
}
export type TwinPayload = ReturnType<typeof twinPayload>;

// ---------- Profile → twin material ----------

const strip = (h: unknown) => String(h ?? "").replace(/<li>/g, "\n- ").replace(/<\/(p|div|li)>/g, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
const range = (e: Record<string, any>) => [e["from-date"], e["to-date"]].filter(Boolean).map((d: string) => String(d).slice(0, 4).match(/^\d{4}$/) ? String(d).slice(0, 4) : String(d)).join("–");

export type Section = "work-experience" | "project" | "education";
export type ProfileEntry = { section: Section; target: string; label: string; title: string; text: string };

export function displayNameFrom(doc: ProfileDoc, fallback: string): string {
  const n = [pf(doc, "personal-information", "first-name"), pf(doc, "personal-information", "last-name")].filter(Boolean).join(" ").trim();
  return normalizeName(n || fallback);
}

/** Story targets and resume passages derived from the profile. Never includes contact details or self-ID answers. */
export function profileEntries(doc: ProfileDoc): ProfileEntry[] {
  const out: ProfileEntry[] = [];
  const add = (section: Section, parts: string[], title: string, text: string) => {
    const label = parts.filter(Boolean).join(" · ");
    if (!label) return;
    out.push({ section, label, title, text: stripContacts(text), target: `${section === "work-experience" ? "we" : section === "project" ? "pj" : "ed"}-${sha256(`${section}|${label}`).slice(0, 10)}` });
  };
  for (const e of entries(doc, "work-experience")) {
    const title = e["job-title"] ?? ""; const company = e["company-name"] ?? "";
    add("work-experience", [title, company, range(e)], [title, company].filter(Boolean).join(" at "),
      `${title}${company ? ` at ${company}` : ""}${range(e) ? ` (${e["from-date"] ?? "?"} to ${e["to-date"] || "Present"})` : ""}${e.city ? `, ${e.city}` : ""}\n${strip(e.description)}`);
  }
  for (const e of entries(doc, "project")) {
    add("project", [e.title ?? "", e.role ?? "", range(e)], e.title ?? "", `Project: ${e.title ?? ""}${e.role ? ` (${e.role})` : ""}${range(e) ? ` ${range(e)}` : ""}\n${strip(e.description)}`);
  }
  for (const e of entries(doc, "education")) {
    const deg = [e.degree, e["field-of-study"]].filter(Boolean).join(", ");
    add("education", [deg || e["institution-name"] || "", deg ? e["institution-name"] ?? "" : "", range(e)], deg || e["institution-name"] || "",
      `Education: ${deg}${e["institution-name"] ? ` at ${e["institution-name"]}` : ""}${range(e) ? ` (${range(e)})` : ""}${e.grade ? `, grade ${e.grade}` : ""}\n${strip(e.description)}`);
  }
  return out;
}

export function profileSummary(doc: ProfileDoc) {
  const es = profileEntries(doc);
  const role = pf(doc, "personal-information", "job-title") || es.find((e) => e.section === "work-experience")?.title || undefined;
  return {
    role: role ? String(role) : undefined,
    roles: es.filter((e) => e.section === "work-experience").length,
    projects: es.filter((e) => e.section === "project").length,
    schools: es.filter((e) => e.section === "education").length,
    skills: profileSkills(doc).length,
  };
}
/** "Add a role, project or school" (spec 05 §2.9). */
export const profileReady = (doc: ProfileDoc) => profileEntries(doc).length > 0;

/** Resume passages for retrieval: headline, one per entry, skills, certifications, awards, languages. */
export function resumePassages(doc: ProfileDoc, opts: { links: boolean }): { label: string; text: string }[] {
  const L: { label: string; text: string }[] = [];
  const headline = [pf(doc, "personal-information", "job-title"), pf(doc, "personal-information", "experience-level"), [pf(doc, "personal-information", "city"), pf(doc, "personal-information", "country")].filter(Boolean).join(", ")].filter(Boolean).join(" · ");
  if (headline) L.push({ label: "Resume", text: `Headline: ${headline}` });
  for (const e of profileEntries(doc)) L.push({ label: "Resume", text: e.text });
  const skills = profileSkills(doc);
  if (skills.length) L.push({ label: "Resume", text: `Skills: ${skills.join(", ")}` });
  const list = (title: string, s: string, fmt: (e: Record<string, any>) => string) => { const es = entries(doc, s).map(fmt).filter(Boolean); if (es.length) L.push({ label: "Resume", text: `${title}: ${es.join("; ")}` }); };
  list("Certifications", "certification", (e) => [e.title, e.issuer, e.date].filter(Boolean).join(", "));
  list("Awards", "award", (e) => [e.title, e.issuer].filter(Boolean).join(", "));
  list("Languages", "language", (e) => [e.language ?? e.title, e.level].filter(Boolean).join(" "));
  if (opts.links) {
    const links = [["LinkedIn", pf(doc, "personal-information", "linkedin-url")], ["Website", pf(doc, "personal-information", "website-url")]].filter(([, v]) => v);
    if (links.length) L.push({ label: "Profile links", text: `Where to find me: ${links.map(([k, v]) => `${k}: ${v}`).join(", ")}` });
  }
  return L.map((p) => ({ ...p, text: stripContacts(p.text) }));
}

/** Public profile sections for /twinny/:slug (no contact details). */
export function publicSections(doc: ProfileDoc) {
  const ongoing = (e: Record<string, any>) => !e["to-date"] || /present|current|now/i.test(String(e["to-date"]));
  return {
    experience: entries(doc, "work-experience").map((e) => ({ title: e["job-title"] ?? "", org: e["company-name"] ?? "", from: e["from-date"] ?? "", to: e["to-date"] ?? "", ongoing: ongoing(e), description: stripContacts(strip(e.description)) })),
    projects: entries(doc, "project").map((e) => ({ title: e.title ?? "", org: e.role ?? "", from: e["from-date"] ?? "", to: e["to-date"] ?? "", ongoing: !!e["from-date"] && ongoing(e), description: stripContacts(strip(e.description)) })),
    education: entries(doc, "education").map((e) => ({ title: [e.degree, e["field-of-study"]].filter(Boolean).join(", "), org: e["institution-name"] ?? "", from: e["from-date"] ?? "", to: e["to-date"] ?? "", ongoing: !!e["from-date"] && ongoing(e), description: "" })),
    certifications: entries(doc, "certification").map((e) => ({ title: e.title ?? "", org: e.issuer ?? "", from: e.date ?? "", to: "", ongoing: false, description: "" })),
    awards: entries(doc, "award").map((e) => ({ title: e.title ?? "", org: e.issuer ?? "", from: e.date ?? "", to: "", ongoing: false, description: "" })),
    skills: profileSkills(doc),
  };
}

export const loadProfile = (userId: string) => getProfile(userId);

// ---------- PII ----------
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RES = [/\+\d[\d\s().-]{7,}\d/g, /\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g, /\b\d{5}[\s-]?\d{5,6}\b/g];
/** "Email addresses and phone numbers are left out." Applied at ingest and to every answer. */
export function stripContacts(s: string): string {
  let out = s.replace(EMAIL_RE, "[email removed]");
  for (const re of PHONE_RES) out = out.replace(re, (m) => (m.replace(/\D/g, "").length >= 9 ? "[phone removed]" : m));
  return out;
}

export const listFacts = (twinId: string) => all<any>("SELECT * FROM twin_facts WHERE twin_id=? ORDER BY created_at", twinId);
export const factOut = (f: any) => ({ id: f.id, statement: f.statement, category: f.category, origin: f.origin, added: !!f.added, label: f.label, question: f.question ?? undefined, visibility: f.visibility, step: f.step ?? undefined, topic: f.topic ?? undefined, target: f.target ?? undefined, interview_id: f.interview_id ?? undefined, created_at: f.created_at });
export const FACT_CATEGORIES = ["decision", "impact", "motivation", "working_style", "skill_evidence", "project", "education", "goal", "compensation", "availability", "personal", "answer"] as const;
