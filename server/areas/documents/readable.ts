/**
 * Does a resume file read back the way an applicant tracking system would read it?
 *
 * Employers' systems do not look at the page: they pull the text out of the file and look for a name, contact
 * details, section headings and the entries under them. So the check here does the same: extract the text from the
 * finished PDF and compare it with what the resume holds. A file that fails is not sent as it is (see
 * service.ts storeResumeForUpload).
 */
import { entriesOf, fullName, resumeToText, visibleSections, entryTitle, type ResumeData } from "./shared/sections.ts";

export type Readable = { ok: boolean; coverage: number; problems: string[]; chars: number };

const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[‐-―]/g, "-").replace(/[^\p{L}\p{N}@.+#/-]+/gu, " ").replace(/\s+/g, " ").trim();
const words = (s: string) => norm(s.replace(/https?:\/\/(www\.)?/gi, " ")).split(" ").map((w) => w.replace(/^[.\-/]+|[.\-/]+$/g, "")).filter((w) => w.length > 1 && /[\p{L}\p{N}]/u.test(w));

export async function pdfText(bytes: Uint8Array): Promise<string> {
  const { PDFParse } = (await import("pdf-parse")) as any;
  const p = new PDFParse({ data: new Uint8Array(bytes) });
  try { return String((await p.getText()).text ?? ""); } finally { await p.destroy?.(); }
}

/** Compare extracted text with the resume. `coverage` is the share of the resume's words found as whole words. */
export function checkReadable(extracted: string, data: ResumeData): Readable {
  const problems: string[] = [];
  extracted = extracted.replace(/([\p{L}\p{N}])-\n(?=\p{Ll})/gu, "$1-"); // a hyphenated word wrapped at the hyphen is still one word
  const text = ` ${norm(extracted)} `;
  const lines = extracted.split(/\n+/).map(norm).filter(Boolean);
  const has = (s: string) => { const n = norm(s); return !n || text.includes(` ${n} `) || text.includes(n); };
  if (text.length < 200) problems.push("The file has almost no readable text.");

  const info = entriesOf(data, "personal-information")[0]?.e ?? {};
  const who = fullName(data.resume);
  if (who && !text.includes(` ${norm(who)} `)) problems.push("The name does not read back as written.");
  const email = String(info.email ?? "").trim();
  if (email && !extracted.replace(/\s+/g, "").toLowerCase().includes(email.toLowerCase())) problems.push("The email address does not read back.");
  const digits = String(info["phone-number"] ?? "").replace(/\D/g, "");
  if (digits.length >= 7 && !extracted.replace(/\D/g, "").includes(digits)) problems.push("The phone number does not read back.");

  // Headings must stand on their own line, spelled as words: that is how a parser tells sections apart.
  for (const s of visibleSections(data)) {
    if (s.code === "personal-information" || !entriesOf(data, s.code).length) continue;
    const h = norm(s.name);
    if (!lines.some((l) => l === h)) problems.push(`The “${s.name}” heading does not read as a heading.`);
    else {
      const at = text.indexOf(` ${h} `);
      const first = entriesOf(data, s.code)[0]!.e;
      const title = s.code === "skill" || s.code === "summary" ? "" : entryTitle(s.code, first, 0, "");
      if (title && has(title) && text.indexOf(norm(title)) >= 0 && !text.includes(norm(title), Math.max(0, at))) problems.push(`“${title}” reads before its “${s.name}” heading.`);
    }
  }
  for (const code of ["work-experience", "education"]) for (const { e } of entriesOf(data, code)) {
    for (const v of [e["job-title"] ?? e.degree, e["company-name"] ?? e["institution-name"]]) if (v && !has(String(v))) problems.push(`“${String(v).slice(0, 60)}” does not read back.`);
  }

  // Every word of the resume should come back whole. Glued or split words show up here.
  const got = new Set(words(extracted));
  const want = words(resumeToText(data).replace(/^## .*$/gm, " "));
  const found = want.filter((w) => got.has(w)).length;
  const coverage = want.length ? found / want.length : 1;
  if (coverage < 0.97) problems.push(`Only ${Math.round(coverage * 100)}% of the words read back whole.`);
  return { ok: problems.length === 0, coverage: Math.round(coverage * 1000) / 1000, problems, chars: extracted.length };
}
