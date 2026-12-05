import { get, run } from "../../lib/db.ts";
import { getProfile, saveProfile, type ProfileDoc } from "../../lib/profile.ts";
import { completeness, DEFAULT_SECTION_CODES, entryCount, P, PROFILE_SECTIONS, withLegacyAuthorization } from "./schema.ts";

/** Keys the profile accepts: `user-profile-<section>-<field>_<n>` plus the skill "show category" flag. */
export const KEY_RE = /^user-profile-[a-z0-9-]+(?:_[a-z]+)*_\d+$|^user-profile-skill-show-category$/;
export const sectionOfKey = (k: string) => PROFILE_SECTIONS.find((s) => k.startsWith(`${s.code}-`))?.code ?? null;

/** Load the profile; a profile without sections gets the default sections (spec 06 §3.6 "Load"). */
export function loadProfile(userId: string): ProfileDoc {
  const doc = getProfile(userId);
  if (!doc.sections?.length) doc.sections = DEFAULT_SECTION_CODES.map((code) => ({ code }));
  return doc;
}
function counts(data: Record<string, any>, sections: { code: string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of sections) out[s.code] = Math.max(1, entryCount(data, s.code));
  return out;
}
/** Persist a whole data map. Sections present in the data are added to the section list automatically. */
export function writeProfile(userId: string, data: Record<string, any>, sectionCodes?: string[]): ProfileDoc {
  const clean: Record<string, any> = {};
  for (const [k, v] of Object.entries(withLegacyAuthorization(data))) if (KEY_RE.test(k) && sectionOfKey(k) && v !== undefined) clean[k] = v;
  const codes = new Set(sectionCodes ?? loadProfile(userId).sections.map((s: any) => s.code ?? s));
  for (const k of Object.keys(clean)) { const s = sectionOfKey(k); if (s) codes.add(s); }
  const order = PROFILE_SECTIONS.map((s) => s.code).filter((c) => codes.has(c));
  const sections = order.map((code) => ({ code }));
  const doc: ProfileDoc = { sections, sectionsCount: counts(clean, sections), data: clean };
  saveProfile(userId, doc);
  // Accounts without a display name take it from the profile (user lists, emails, the sidebar).
  const name = [clean[`${P}-personal-information-first-name_0`], clean[`${P}-personal-information-last-name_0`]].map((x) => String(x ?? "").trim()).filter(Boolean).join(" ");
  if (name) run("UPDATE users SET name=? WHERE id=? AND name=''", name.slice(0, 120), userId);
  return doc;
}
export function profileResponse(doc: ProfileDoc) {
  return { profile: doc, completeness: completeness(doc.data) };
}
/** Clearing keeps only employment-information answers (spec 06 §3.1). */
export function clearProfile(userId: string): ProfileDoc {
  const cur = loadProfile(userId);
  const kept = Object.fromEntries(Object.entries(cur.data).filter(([k]) => k.startsWith(`${P}-employment-information-`)));
  const doc: ProfileDoc = { sections: cur.sections, sectionsCount: {}, data: kept };
  saveProfile(userId, doc);
  return doc;
}
/** Merge an import: employment answers and the photo are preserved, everything else comes from the résumé. */
export function mergeImport(cur: Record<string, any>, imported: Record<string, any>): Record<string, any> {
  const keep = Object.fromEntries(Object.entries(cur).filter(([k]) => k.startsWith(`${P}-employment-information-`) || k.startsWith(`${P}-personal-information-profile-picture`)));
  return { ...imported, ...keep };
}
/** Chat-tool contract: POST /api/profile/update {updates:[{key,value}]} → {ok, applied}. */
export function applyUpdates(userId: string, updates: { key: string; value: unknown }[]): { applied: string[]; rejected: { key: string; reason: string }[]; doc: ProfileDoc } {
  const doc = loadProfile(userId);
  const data = { ...doc.data };
  const applied: string[] = []; const rejected: { key: string; reason: string }[] = [];
  for (const u of updates) {
    let key = u.key.trim();
    if (!/_\d+$/.test(key) && key !== `${P}-skill-show-category`) key = `${key}_0`;
    if (!KEY_RE.test(key) || !sectionOfKey(key)) { rejected.push({ key: u.key, reason: "unknown field" }); continue; }
    let v = u.value;
    if (key.includes("skill-values") && typeof v === "string") v = v.split(",").map((s) => s.trim()).filter(Boolean);
    if (v === null || v === undefined) delete data[key]; else data[key] = v;
    applied.push(key);
  }
  const saved = applied.length ? writeProfile(userId, data) : doc;
  return { applied, rejected, doc: saved };
}
/** Sidebar card: name, headline (job title), avatar (profile photo, else the account avatar). */
export function profileSummary(userId: string) {
  const doc = loadProfile(userId);
  const u = get<any>("SELECT name, email, avatar_url FROM users WHERE id=?", userId);
  const d = doc.data;
  const name = [d[`${P}-personal-information-first-name_0`], d[`${P}-personal-information-last-name_0`]].map((x) => String(x ?? "").trim()).filter(Boolean).join(" ");
  const pic = d[`${P}-personal-information-profile-picture_0`];
  return {
    name: name || u?.name || "", headline: String(d[`${P}-personal-information-job-title_0`] ?? "").trim(),
    avatarUrl: (pic && typeof pic === "object" && pic.profilepicurl) || u?.avatar_url || null,
    email: u?.email ?? "", completeness: completeness(d),
  };
}
