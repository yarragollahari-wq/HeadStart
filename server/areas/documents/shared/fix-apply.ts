/** Client-side report actions (spec 03 §5.3, §5.4, §5.6): apply AI text, correct a word, add skills. Pure functions. */
import type { ResumeData } from "./sections.ts";

export type FixItem = { section_code: string; field_code: string; section_index: number; existing_text?: string | null; new_text: string; section_name?: string; field_name?: string };
export type ApplyResult = { ok: true; value: any; changed: boolean } | { ok: false; error: string };
export const REPLACE_FAILED = "Text replacement failed. Please edit manually using the provided text.";
export const WHOLE_FIELD_ISSUES = ["measurable_results", "headline", "summary", "number_of_bullet_points", "Measurable Results", "Headline", "Summary", "Number of Bullet Points"];

const stripAttrs = (h: string) => h.replace(/<([a-z0-9]+)\s[^>]*>/gi, "<$1>");
const dropEmpty = (h: string) => h.replace(/<(p|li|span|strong|em|u)>\s*(<br\s*\/?>)?\s*<\/\1>/gi, "");
const trimParas = (h: string) => h.replace(/^(\s*<p>\s*(<br\s*\/?>)?\s*<\/p>)+/i, "").replace(/(<p>\s*(<br\s*\/?>)?\s*<\/p>\s*)+$/i, "");
const unwrapP = (h: string) => { const m = h.trim().match(/^<p>([\s\S]*)<\/p>$/i); return m && !/<p>/i.test(m[1]!) ? m[1]! : h; };
const unList = (h: string) => h.replace(/^\s*<(ul|ol)>([\s\S]*)<\/\1>\s*$/i, "$2");
export function cleanFragment(h: string, forBullets = false): string {
  let s = trimParas(dropEmpty(stripAttrs(String(h ?? "")))).trim();
  s = unwrapP(s);
  if (forBullets) s = unList(s);
  return s;
}
const decode = (s: string) => s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const normChar = (ch: string) => (/[‘’]/.test(ch) ? "'" : /[“”]/.test(ch) ? '"' : /[–—−]/.test(ch) ? "-" : /[•●▪]/.test(ch) ? "*" : /\s/.test(ch) ? " " : ch);

/** Find `needle` in `hay` ignoring whitespace runs, quote/dash/bullet variants and zero-width chars; maps back to original offsets. */
function fuzzyIndex(hay: string, needle: string): [number, number] | null {
  const starts: number[] = [], ends: number[] = []; let norm = "";
  const ENT: Record<string, string> = { "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&rsquo;": "'", "&lsquo;": "'", "&ldquo;": '"', "&rdquo;": '"', "&ndash;": "-", "&mdash;": "-" };
  for (let i = 0; i < hay.length; i++) {
    let ch = hay[i]!; let end = i + 1;
    if (ch === "&") { const m = hay.slice(i, i + 8).match(/^&[a-z#0-9]+;/i); if (m && ENT[m[0].toLowerCase()]) { ch = ENT[m[0].toLowerCase()]!; end = i + m[0].length; } }
    if (/[\u200B-\u200D\uFEFF]/.test(ch)) continue;
    const n = normChar(ch);
    if (n === " " && norm.endsWith(" ")) { ends[ends.length - 1] = end; i = end - 1; continue; }
    norm += n; starts.push(i); ends.push(end); i = end - 1;
  }
  const nd = decode(needle).split("").filter((c) => !/[\u200B-\u200D\uFEFF]/.test(c)).map(normChar).join("").replace(/ +/g, " ").trim();
  if (!nd) return null;
  const at = norm.toLowerCase().indexOf(nd.toLowerCase());
  if (at < 0) return null;
  return [starts[at]!, ends[at + nd.length - 1]!];
}
function replaceIn(value: string, existing: string, next: string): string | null {
  const tries = [existing, existing.replace(/&/g, "&amp;"), existing.replace(/&amp;/g, "&")];
  for (const t of tries) { const i = value.indexOf(t); if (t && i >= 0) return value.slice(0, i) + next + value.slice(i + t.length); }
  for (const t of tries) { const r = fuzzyIndex(value, t); if (r) return value.slice(0, r[0]) + next + value.slice(r[1]); }
  const plain = decode(existing.replace(/<[^>]+>/g, ""));
  const variants = [plain, plain.replace(/\s+/g, " "), plain.replace(/[.,;:!?]+$/g, ""), plain + ".", plain + ","];
  for (const v of variants) { const r = fuzzyIndex(value, v); if (r) return value.slice(0, r[0]) + next + value.slice(r[1]); }
  return null;
}
/** Append new text to an HTML field: into the last list as <li>, else as a new paragraph. */
export function appendHtml(value: string, add: string): string {
  const frag = cleanFragment(add, true);
  const asLi = /^<li>/i.test(frag) ? frag : `<li>${frag.replace(/^<p>|<\/p>$/gi, "")}</li>`;
  const li = value.lastIndexOf("</ul>") >= 0 ? value.lastIndexOf("</ul>") : value.lastIndexOf("</ol>");
  if (li >= 0) return value.slice(0, li) + asLi + value.slice(li);
  const p = value.lastIndexOf("</p>");
  if (p >= 0) return value.slice(0, p + 4) + (/^<(p|ul|ol)>/i.test(frag) ? frag : `<p>${frag}</p>`) + value.slice(p + 4);
  return value ? `${value} ${frag}` : frag;
}

/** applyTextReplacement(item, newText, currentValue, issueType) — spec 03 §5.6. */
export function applyTextReplacement(item: FixItem, newText: string, current: any, issueType: string): ApplyResult {
  if (Array.isArray(current)) {
    const ex = item.existing_text ?? "";
    const i = current.findIndex((x) => String(x).toLowerCase() === ex.toLowerCase());
    const arr = [...current];
    if (i >= 0) arr[i] = newText; else if (!arr.includes(newText)) arr.push(newText); else return { ok: true, value: current, changed: false };
    return { ok: true, value: arr, changed: true };
  }
  const cur = String(current ?? "");
  const existing = item.existing_text ?? "";
  if (!existing) {
    if (cur.includes(cleanFragment(newText, true))) return { ok: true, value: cur, changed: false };
    return { ok: true, value: appendHtml(cur, newText), changed: true };
  }
  if (WHOLE_FIELD_ISSUES.includes(issueType) || existing.trim() === cur.trim()) return { ok: true, value: newText, changed: newText !== cur };
  const cleanNew = cleanFragment(newText, /<li>/i.test(cur));
  if (cleanNew.length >= 12 && cur.includes(cleanNew) && !cur.includes(cleanFragment(existing))) return { ok: true, value: cur, changed: false };
  const r = replaceIn(cur, cleanFragment(existing, /<li>/i.test(cur)), cleanNew) ?? replaceIn(cur, existing, cleanNew);
  return r == null ? { ok: false, error: REPLACE_FAILED } : { ok: true, value: r, changed: r !== cur };
}

/** "Correct" a spelling mistake: replace a whole word (Unicode boundaries, case-insensitive, NFC). */
export function correctWord(value: any, wrong: string, right: string): any {
  const esc = wrong.normalize("NFC").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?<![\\p{L}\\p{N}_#$%-])${esc}(?![\\p{L}\\p{N}_#$%-])`, "giu");
  const fix = (s: string) => s.normalize("NFC").replace(re, (m) => (m[0] === m[0]!.toUpperCase() && m[0] !== m[0]!.toLowerCase() ? right.charAt(0).toUpperCase() + right.slice(1) : right));
  return Array.isArray(value) ? value.map((v) => (typeof v === "string" ? fix(v) : v)) : typeof value === "string" ? fix(value) : value;
}

/** Add JD skills to the Skills section (spec 03 §5.3). Returns the new data and changed keys. */
export function addSkillsToResume(data: ResumeData, skills: { skill: string; type?: "Hard Skills" | "Soft Skills" }[], suggestions: { skill: string; category: string }[] = []): { data: ResumeData; keys: string[] } {
  const resume = { ...data.resume }; const counts = { ...data.sectionsCount };
  let hidden = data.hiddenSections; let order = data.sectionsOrder;
  const h = hidden.find((s) => s.code === "skill");
  if (h) { hidden = hidden.filter((s) => s.code !== "skill"); order = [...order, h]; }
  const keys = new Set<string>();
  const catIdx = () => { const m = new Map<string, number>(); for (let i = 0; i < (counts.skill ?? 1); i++) { const c = String(resume[`skill-category_${i}`] ?? "").trim().toLowerCase(); if (c && !m.has(c)) m.set(c, i); } return m; };
  for (const { skill, type } of skills) {
    const category = suggestions.find((s) => s.skill.toLowerCase() === skill.toLowerCase())?.category || type || "Hard Skills";
    const m = catIdx(); let idx = m.get(category.toLowerCase());
    if (idx == null) {
      const last = (counts.skill ?? 1) - 1;
      const lastEmpty = !String(resume[`skill-category_${last}`] ?? "").trim() && !(resume[`skill-values_${last}`] ?? []).length;
      idx = lastEmpty ? last : (counts.skill ?? 1);
      if (!lastEmpty) counts.skill = idx + 1;
      resume[`skill-category_${idx}`] = category; keys.add(`skill-category_${idx}`);
    }
    const vals: string[] = Array.isArray(resume[`skill-values_${idx}`]) ? [...resume[`skill-values_${idx}`]] : [];
    if (!vals.some((v) => v.toLowerCase() === skill.toLowerCase())) vals.push(skill);
    resume[`skill-values_${idx}`] = vals; keys.add(`skill-values_${idx}`);
  }
  const nac = { ...data.not_analyzed_changes, sections_data_updates: [...new Set([...data.not_analyzed_changes.sections_data_updates, ...keys])], sections_added: h ? [...data.not_analyzed_changes.sections_added, "skill"] : data.not_analyzed_changes.sections_added };
  return { data: { ...data, resume, sectionsCount: counts, hiddenSections: hidden, sectionsOrder: order, not_analyzed_changes: nac }, keys: [...keys] };
}
/** Word-level diff (for "After Correction" highlighting): returns tokens with added=true for new words. */
export function wordDiff(before: string, after: string): { text: string; added: boolean }[] {
  const a = before.split(/(\s+)/), b = after.split(/(\s+)/);
  const n = a.length, m = b.length;
  if (n * m > 400000) return [{ text: after, added: false }];
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: { text: string; added: boolean }[] = []; let i = 0, j = 0;
  while (j < m) { if (i < n && a[i] === b[j]) { out.push({ text: b[j]!, added: false }); i++; j++; } else if (i < n && dp[i + 1]![j]! >= dp[i]![j + 1]!) i++; else { out.push({ text: b[j]!, added: !/^\s+$/.test(b[j]!) }); j++; } }
  return out;
}
