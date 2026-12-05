import { get, json, now, run } from "./db.ts";

/** Profile document as stored by the original: sections + per-section entry counts + a flat map. */
export type ProfileDoc = { sections: any[]; sectionsCount: Record<string, number>; data: Record<string, any> };
export const P = "user-profile";
const EMPTY: ProfileDoc = { sections: [], sectionsCount: {}, data: {} };

export function getProfile(userId: string): ProfileDoc {
  const r = get<{ data_json: string }>("SELECT data_json FROM profiles WHERE user_id=?", userId);
  return { ...EMPTY, ...json<ProfileDoc>(r?.data_json, EMPTY) };
}
export function saveProfile(userId: string, doc: ProfileDoc): void {
  doc.sectionsCount = recount(doc);
  run("INSERT INTO profiles (user_id, data_json, updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET data_json=excluded.data_json, updated_at=excluded.updated_at", userId, JSON.stringify(doc), now());
  for (const fn of listeners) { try { fn(userId, doc); } catch (e) { console.error("[profile listener]", e); } }
}
/** Areas subscribe to re-derive things when the profile changes (autopilot settings, twin rebuild...). */
const listeners: ((userId: string, doc: ProfileDoc) => void)[] = [];
export const onProfileSaved = (fn: (userId: string, doc: ProfileDoc) => void) => { listeners.push(fn); };

/** sectionsCount = max index found among keys `<section>-*_N` + 1 (min 1). */
export function recount(doc: ProfileDoc): Record<string, number> {
  const out: Record<string, number> = { ...doc.sectionsCount };
  for (const k of Object.keys(doc.data)) {
    const m = k.match(/^(user-profile-[a-z-]+?)-[a-z0-9-]+_(\d+)$/);
    if (!m) continue;
    const sec = sectionOf(k);
    if (sec) out[sec] = Math.max(out[sec] ?? 1, Number(m[2]) + 1);
  }
  return out;
}
export const SECTIONS = ["personal-information", "work-experience", "education", "skill", "project", "certification", "award", "employment-information", "language", "volunteering", "publication", "reference"] as const;
function sectionOf(key: string): string | null {
  const s = SECTIONS.find((s) => key.startsWith(`${P}-${s}-`));
  return s ? `${P}-${s}` : null;
}
/** Read one field: pf(doc, "personal-information", "first-name") or with an entry index. */
export const pf = (doc: ProfileDoc, section: string, field: string, i = 0): any => doc.data[`${P}-${section}-${field}_${i}`];
export function entries(doc: ProfileDoc, section: string): Record<string, any>[] {
  const n = doc.sectionsCount[`${P}-${section}`] ?? 0;
  const prefix = `${P}-${section}-`;
  const out: Record<string, any>[] = [];
  for (let i = 0; i < Math.max(n, 1); i++) {
    const e: Record<string, any> = {};
    for (const [k, v] of Object.entries(doc.data)) if (k.startsWith(prefix) && k.endsWith(`_${i}`)) e[k.slice(prefix.length, -`_${i}`.length)] = v;
    if (Object.values(e).some((v) => v !== "" && v != null && !(Array.isArray(v) && !v.length))) out.push(e);
  }
  return out;
}
const strip = (h: unknown) => String(h ?? "").replace(/<li>/g, "\n- ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ").trim();
/** Plain-text rendering for prompts (matching, tailoring, form answers, twin). Only what the user wrote. */
export function profileToText(doc: ProfileDoc): string {
  const L: string[] = [];
  const name = [pf(doc, "personal-information", "first-name"), pf(doc, "personal-information", "last-name")].filter(Boolean).join(" ");
  if (name) L.push(`Name: ${name}`);
  for (const f of ["job-title", "experience-level", "email", "phone-number", "city", "country", "linkedin-url", "website-url"]) { const v = pf(doc, "personal-information", f); if (v) L.push(`${f}: ${v}`); }
  const sec = (title: string, s: string, fmt: (e: Record<string, any>) => string) => { const es = entries(doc, s); if (es.length) { L.push(`\n## ${title}`); for (const e of es) L.push(fmt(e)); } };
  sec("Work experience", "work-experience", (e) => `- ${e["job-title"] ?? ""} at ${e["company-name"] ?? ""} (${e["from-date"] ?? "?"} to ${e["to-date"] ?? "?"}${e.city ? `, ${e.city}` : ""})\n${strip(e.description)}`);
  sec("Education", "education", (e) => `- ${e.degree ?? ""} ${e["field-of-study"] ?? ""}, ${e["institution-name"] ?? ""} (${e["from-date"] ?? ""} to ${e["to-date"] ?? ""})`);
  sec("Skills", "skill", (e) => `- ${e.category ? `${e.category}: ` : ""}${Array.isArray(e.values) ? e.values.join(", ") : e.values ?? ""}`);
  sec("Projects", "project", (e) => `- ${e.title ?? ""}${e.role ? ` (${e.role})` : ""}: ${strip(e.description)}`);
  sec("Certifications", "certification", (e) => `- ${e.title ?? ""}${e.issuer ? `, ${e.issuer}` : ""}${e.date ? ` (${e.date})` : ""}`);
  sec("Awards", "award", (e) => `- ${e.title ?? ""}${e.issuer ? `, ${e.issuer}` : ""}`);
  sec("Languages", "language", (e) => `- ${e.language ?? e.title ?? ""}${e.level ? ` (${e.level})` : ""}`);
  return L.join("\n").trim();
}
/** All skills in the profile, flattened and deduplicated. */
export function profileSkills(doc: ProfileDoc): string[] {
  const s = new Map<string, string>();
  for (const e of entries(doc, "skill")) for (const v of (Array.isArray(e.values) ? e.values : String(e.values ?? "").split(","))) { const t = String(v).trim(); if (t) s.set(t.toLowerCase(), t); }
  return [...s.values()];
}
