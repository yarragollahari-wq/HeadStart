/** Cover letter and resignation letter models (spec 03 §2.10, §2.11). Shared by server and web. */
import { stripHtml } from "./sections.ts";

export type LetterField = { code: string; label: string; type: "text" | "textarea" | "date" | "email" | "phone-number"; placeholder: string; ai?: boolean };
export type LetterSection = { code: string; name: string; fields: LetterField[]; signature?: boolean };
export type LetterSectionRef = { code: string; name: string };

const f = (code: string, label: string, type: LetterField["type"] = "text", placeholder = "", ai = false): LetterField => ({ code, label, type, placeholder, ai });

export const COVER_SECTIONS: LetterSection[] = [
  { code: "user-information", name: "User Information", fields: [
    f("user-information-name", "Full Name", "text", "John Doe"), f("user-information-job-title", "Job Title", "text", "Software Engineer"),
    f("user-information-email", "Email", "email", "john@example.com"), f("user-information-phone-number", "Phone", "phone-number", "+1 555 123 4567"),
    f("user-information-address", "Address", "text", "Boston, MA"), f("user-information-linkedin-url", "LinkedIn", "text", "linkedin.com/in/johndoe"),
  ] },
  { code: "date", name: "Date", fields: [f("date", "Date", "date", "July 26, 2024")] },
  { code: "hiring-manager-details", name: "Hiring Manager Details", fields: [
    f("hiring-manager-details-name", "Hiring Manager Name", "text", "Jane Smith"), f("hiring-manager-details-company", "Company", "text", "Acme Inc."),
    f("hiring-manager-details-email", "Email", "email", ""), f("hiring-manager-details-phone-number", "Phone", "phone-number", ""),
    f("hiring-manager-details-address", "Address", "text", ""),
  ] },
  { code: "subject", name: "Subject", fields: [f("subject", "Subject", "text", "Application for Software Engineer")] },
  { code: "greeting", name: "Greeting", fields: [f("greeting", "Greeting", "text", "Dear Hiring Manager,")] },
  { code: "opening-text", name: "Opening Text", fields: [f("opening-text", "Opening Text", "textarea", "", true)] },
  { code: "letter-main-content", name: "Letter Main Content", fields: [f("letter-main-content", "Letter Main Content", "textarea", "", true)] },
  { code: "closing-content", name: "Closing Content", fields: [f("closing-content", "Closing Content", "textarea", "", true)] },
  { code: "closing-salutation", name: "Closing Salutation", fields: [f("closing-salutation", "Closing Salutation", "text", "Sincerely,")] },
  { code: "signature", name: "Signature", signature: true, fields: [f("signature", "Signature", "text", "John Doe")] },
];
export const RESIGNATION_SECTIONS: LetterSection[] = [
  { code: "user-information-resignation", name: "User Information", fields: [
    f("user-information-resignation-name", "Full Name", "text", "John Doe"), f("user-information-resignation-job-title", "Job Title", "text", "Software Engineer"),
    f("user-information-resignation-company", "Company", "text", "Acme Inc."), f("user-information-resignation-department", "Department", "text", "Engineering"),
    f("user-information-resignation-email", "Email", "email", ""), f("user-information-resignation-phone-number", "Phone", "phone-number", ""),
    f("user-information-resignation-address", "Address", "text", ""),
  ] },
  { code: "resignation-date", name: "Resignation Date", fields: [f("resignation-date", "Resignation Date", "date", "July 26, 2024")] },
  { code: "hiring-manager-details-resignation", name: "Hiring Manager Details", fields: [
    f("hiring-manager-details-resignation-name", "Manager Name", "text", "Jane Smith"), f("hiring-manager-details-resignation-company", "Company", "text", ""),
    f("hiring-manager-details-resignation-department", "Department", "text", ""), f("hiring-manager-details-resignation-email", "Email", "email", ""),
    f("hiring-manager-details-resignation-phone-number", "Phone", "phone-number", ""), f("hiring-manager-details-resignation-address", "Address", "text", ""),
  ] },
  { code: "subject-resignation", name: "Subject", fields: [f("subject-resignation", "Subject", "text", "Resignation – John Doe")] },
  { code: "greeting-resignation", name: "Greeting", fields: [f("greeting-resignation", "Greeting", "text", "Dear Jane,")] },
  { code: "resignation-statement", name: "Resignation Statement", fields: [f("resignation-statement", "Resignation Statement", "textarea", "", true)] },
  { code: "thanks-for-opportunities", name: "Thanks for the Opportunities", fields: [f("thanks-for-opportunities", "Thanks for the Opportunities", "textarea", "", true)] },
  { code: "help-during-transition", name: "Offer the Help During Transition", fields: [f("help-during-transition", "Offer the Help During Transition", "textarea", "", true)] },
  { code: "closing-content-resignation", name: "Closing Content", fields: [f("closing-content-resignation", "Closing Content", "textarea", "", true)] },
  { code: "closing-salutation-resignation", name: "Closing Salutation", fields: [f("closing-salutation-resignation", "Closing Salutation", "text", "Sincerely,")] },
  { code: "signature-resignation", name: "Signature", signature: true, fields: [f("signature-resignation", "Signature", "text", "John Doe")] },
];
export const COVER_FIXED_FIRST = "user-information";
export const RESIGNATION_FIXED_FIRST = "user-information-resignation";

export type CoverData = { coverLetter: Record<string, any>; coverLetterSectionsOrder: LetterSectionRef[]; coverLetterHiddenSections: LetterSectionRef[]; coverLetterSectionsCount: Record<string, number> };
export type ResignationData = { resignationLetter: Record<string, any>; resignationLetterSectionsOrder: LetterSectionRef[]; resignationLetterHiddenSections: LetterSectionRef[] };

const refs = (s: LetterSection[]) => s.map((x) => ({ code: x.code, name: x.name }));
function reconcile(order: LetterSectionRef[] | undefined, hidden: LetterSectionRef[] | undefined, all: LetterSection[], defHidden: string[]) {
  const known = new Set(all.map((s) => s.code)); const seen = new Set<string>();
  const fix = (r: LetterSectionRef) => (r?.code && known.has(r.code) && !seen.has(r.code) ? (seen.add(r.code), { code: r.code, name: r.name || all.find((s) => s.code === r.code)!.name }) : null);
  let o = (order ?? []).map(fix).filter(Boolean) as LetterSectionRef[];
  let h = (hidden ?? []).map(fix).filter(Boolean) as LetterSectionRef[];
  if (!o.length) { o = refs(all).filter((r) => !defHidden.includes(r.code)); h = refs(all).filter((r) => defHidden.includes(r.code)); }
  else for (const r of refs(all)) if (!seen.has(r.code)) (defHidden.includes(r.code) ? h : o).push(r);
  const first = all[0]!.code; const i = o.findIndex((r) => r.code === first);
  if (i > 0) o.unshift(...o.splice(i, 1)); if (i < 0) { h = h.filter((r) => r.code !== first); o.unshift({ code: first, name: all[0]!.name }); }
  return { o, h };
}
/** Multi-line plain text in letter bodies becomes paragraphs (as the original's generator output). */
export const paragraphs = (s: string) => (/<[a-z][\s\S]*>/i.test(s) ? s : s.split(/\n{2,}|\n/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${p.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>`).join(""));
const RICH = new Set(["opening-text_0", "letter-main-content_0", "closing-content_0", "resignation-statement_0", "thanks-for-opportunities_0", "help-during-transition_0", "closing-content-resignation_0"]);
function normMap(m: Record<string, any>) {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(m ?? {})) out[k] = RICH.has(k) && typeof v === "string" ? paragraphs(v) : v;
  return out;
}
export function normalizeCover(d: Partial<CoverData> | null | undefined): CoverData {
  const { o, h } = reconcile(d?.coverLetterSectionsOrder, d?.coverLetterHiddenSections, COVER_SECTIONS, ["signature"]);
  return { coverLetter: normMap(d?.coverLetter ?? {}), coverLetterSectionsOrder: o, coverLetterHiddenSections: h, coverLetterSectionsCount: Object.fromEntries(COVER_SECTIONS.map((s) => [s.code, 1])) };
}
export function normalizeResignation(d: Partial<ResignationData> | null | undefined): ResignationData {
  const { o, h } = reconcile(d?.resignationLetterSectionsOrder, d?.resignationLetterHiddenSections, RESIGNATION_SECTIONS, []);
  return { resignationLetter: normMap(d?.resignationLetter ?? {}), resignationLetterSectionsOrder: o, resignationLetterHiddenSections: h };
}
/** All non-empty string values joined (the cover-letter analyzer's input, spec 03 §4.7). */
export function letterText(map: Record<string, any>, order?: LetterSectionRef[]): string {
  const keys = order ? order.flatMap((s) => Object.keys(map).filter((k) => k === `${s.code}_0` || k.startsWith(`${s.code}-`))) : Object.keys(map);
  return [...new Set(keys)].filter((k) => !k.endsWith("-style_0")).map((k) => map[k]).filter((v) => typeof v === "string" && v.trim()).map((v) => stripHtml(v)).join("\n\n");
}
export const coverScoreMessage = (s: number) =>
  s >= 90 ? "Excellent! Your cover letter is highly effective and well-crafted." : s >= 80 ? "Great job! Your cover letter shows strong potential and good structure."
  : s >= 75 ? "Good work! Your cover letter is solid with room for minor improvements." : s >= 65 ? "Your cover letter has potential but needs some key improvements to stand out."
  : s >= 50 ? "Your cover letter needs significant improvements to be competitive." : "Your cover letter requires major revisions to meet professional standards.";
export const longDate = (d = new Date()) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
