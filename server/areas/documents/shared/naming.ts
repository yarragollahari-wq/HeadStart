/** File naming (spec 03 §2.8). */
export type NamePattern = "legacy" | "name-type" | "name-jobtitle" | "name-company" | "name-type-jobtitle" | "name-type-company";
export type NameCase = "normal" | "snake" | "camel" | "kebab";
export type DocType = "resume" | "cover-letter" | "resignation-letter";
const UNTITLED: Record<DocType, string> = { resume: "untitled_resume", "cover-letter": "untitled_cover_letter", "resignation-letter": "untitled_resignation_letter" };
const TYPE_WORD: Record<DocType, string> = { resume: "Resume", "cover-letter": "Cover Letter", "resignation-letter": "Resignation Letter" };

export function applyCase(words: string[], c: NameCase): string {
  const w = words.flatMap((x) => String(x).split(/\s+/)).map((x) => x.replace(/[\\/:*?"<>|]/g, "").trim()).filter(Boolean);
  if (c === "snake") return w.join("_");
  if (c === "kebab") return w.join("-");
  if (c === "camel") return w.map((x, i) => (i === 0 ? x.charAt(0).toLowerCase() + x.slice(1) : x.charAt(0).toUpperCase() + x.slice(1))).join("");
  return w.join(" ");
}
export function displayName(name: string | null | undefined, type: DocType, p: { first?: string; last?: string; jobTitle?: string; company?: string; pattern?: NamePattern | string; nameCase?: NameCase | string } = {}): string {
  if (name && name.trim() && name !== UNTITLED[type]) return name.trim();
  const person = [p.first, p.last].filter(Boolean).join(" ").trim();
  const pattern = (p.pattern ?? "legacy") as NamePattern;
  const c = (p.nameCase ?? "normal") as NameCase;
  if (pattern === "legacy" || !person) {
    if (type === "cover-letter") return p.first ? [p.first, p.jobTitle].filter(Boolean).join("_").replace(/\s+/g, "_") : UNTITLED[type];
    return p.first || p.last ? `${[p.first, p.last].filter(Boolean).join("_")}_${type === "resume" ? "resume" : "resignation_letter"}`.replace(/\s+/g, "_") : UNTITLED[type];
  }
  const parts: Record<NamePattern, (string | undefined)[]> = {
    legacy: [], "name-type": [person, TYPE_WORD[type]], "name-jobtitle": [person, p.jobTitle], "name-company": [person, p.company],
    "name-type-jobtitle": [person, TYPE_WORD[type], p.jobTitle], "name-type-company": [person, TYPE_WORD[type], p.company],
  };
  return applyCase((parts[pattern] ?? parts["name-type"]).filter(Boolean) as string[], c) || UNTITLED[type];
}
/** Safe file name for Content-Disposition. */
export const fileSafe = (s: string) => (s.replace(/[\\/:*?"<>|\r\n]+/g, "_").trim().slice(0, 150) || "document");
