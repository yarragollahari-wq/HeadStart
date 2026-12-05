/** DOCX export (spec 03 §4.6): one clean ATS layout, used for the DOCX-capable templates. */
import { AlignmentType, BorderStyle, Document, ExternalHyperlink, Packer, Paragraph, TabStopPosition, TabStopType, TextRun } from "docx";
import { entriesOf, fullName, visibleSections, stripHtml, type ResumeData } from "./shared/sections.ts";
import { formatDate, formatRange } from "./shared/dates.ts";

const ACCENT = "235A8B";
type Run = TextRun | ExternalHyperlink;
/** HTML description → paragraphs (bullets for <li>, plain paragraphs otherwise), keeping bold/italic/underline. */
function htmlToParagraphs(html: string): Paragraph[] {
  const out: Paragraph[] = [];
  const blocks = String(html ?? "").replace(/\r?\n/g, " ").match(/<li[^>]*>[\s\S]*?<\/li>|<p[^>]*>[\s\S]*?<\/p>|[^<]+|<[^>]+>/gi) ?? [];
  let buf = "";
  const flush = (bullet: boolean, s: string) => { const runs = inline(s); if (runs.length) out.push(new Paragraph({ children: runs, bullet: bullet ? { level: 0 } : undefined, spacing: { after: 40 } })); };
  for (const b of blocks) {
    if (/^<li/i.test(b)) { if (buf.trim()) { flush(false, buf); buf = ""; } flush(true, b.replace(/^<li[^>]*>|<\/li>$/gi, "")); }
    else if (/^<p/i.test(b)) { if (buf.trim()) { flush(false, buf); buf = ""; } flush(false, b.replace(/^<p[^>]*>|<\/p>$/gi, "")); }
    else if (/^<\/?(ul|ol)/i.test(b)) { if (buf.trim()) { flush(false, buf); buf = ""; } }
    else buf += b;
  }
  if (buf.trim()) flush(false, buf);
  return out;
}
function inline(html: string): Run[] {
  const runs: Run[] = []; let bold = false, italic = false, underline = false;
  for (const tok of html.split(/(<[^>]+>)/)) {
    if (!tok) continue;
    const t = tok.toLowerCase();
    if (t.startsWith("<")) { if (/^<(strong|b)\b/.test(t)) bold = true; else if (/^<\/(strong|b)>/.test(t)) bold = false; else if (/^<(em|i)\b/.test(t)) italic = true; else if (/^<\/(em|i)>/.test(t)) italic = false; else if (/^<u\b/.test(t)) underline = true; else if (/^<\/u>/.test(t)) underline = false; else if (/^<br/.test(t)) runs.push(new TextRun({ break: 1 })); continue; }
    const text = stripHtml(tok); if (!text) continue;
    runs.push(new TextRun({ text, bold, italics: italic, underline: underline ? {} : undefined, size: 21 }));
  }
  return runs;
}
const heading = (t: string) => new Paragraph({ children: [new TextRun({ text: t.toUpperCase(), bold: true, color: ACCENT, size: 24 })], spacing: { before: 220, after: 80 }, border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: ACCENT, space: 2 } } });
const titleLine = (left: string, sub: string, right: string) => new Paragraph({
  tabStops: [{ type: TabStopType.RIGHT, position: TabStopPosition.MAX }], spacing: { before: 100, after: 20 },
  children: [new TextRun({ text: left, bold: true, size: 22 }), ...(sub ? [new TextRun({ text: `${left ? ", " : ""}${sub}`, size: 22 })] : []), ...(right ? [new TextRun({ text: `\t${right}`, size: 20, color: "555555" })] : [])],
});

export async function resumeToDocx(d: ResumeData, o: { dateFormat?: string | null; language?: string | null } = {}): Promise<Uint8Array> {
  const r = d.resume; const fmt = o.dateFormat ?? "year-and-month"; const lang = o.language;
  const g = (f: string) => String(r[`personal-information-${f}_0`] ?? "").trim();
  const kids: Paragraph[] = [];
  kids.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: fullName(r) || "Your Name", bold: true, size: 40, color: ACCENT })] }));
  if (g("headline")) kids.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: g("headline"), size: 24 })], spacing: { after: 60 } }));
  const contacts = [g("email"), g("phone-number"), [g("city"), g("country")].filter(Boolean).join(", "), g("linkedin-url"), g("website-url"), g("extra-link")].filter(Boolean);
  if (contacts.length) kids.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: contacts.join("  |  "), size: 19, color: "444444" })] }));
  for (const s of visibleSections(d)) {
    if (s.code === "personal-information") continue;
    const es = entriesOf(d, s.code); if (!es.length) continue;
    kids.push(heading(s.name));
    for (const { index, e } of es) {
      if (s.code === "summary") { kids.push(...htmlToParagraphs(e.profile ?? "")); continue; }
      if (s.code === "achievements") { kids.push(...htmlToParagraphs(e.description ?? "")); continue; }
      if (s.code === "skill") {
        const vals = (Array.isArray(e.values) ? e.values : []).join(", ");
        kids.push(new Paragraph({ children: [...(r["skill-show-category"] !== false && e.category ? [new TextRun({ text: `${e.category}: `, bold: true, size: 21 })] : []), new TextRun({ text: vals, size: 21 })], spacing: { after: 40 } }));
        continue;
      }
      const range = formatRange(e["from-date"], e["to-date"], fmt, lang) || formatDate(e.date, fmt, lang);
      const map: Record<string, [string, string]> = {
        "work-experience": [e["job-title"] ?? "", e["company-name"] ?? ""], education: [[e.degree, e["field-of-study"]].filter(Boolean).join(", "), e["institution-name"] ?? ""],
        project: [e.title ?? "", e.role ?? ""], volunteering: [e.role ?? "", e["institution-name"] ?? ""], certification: [e.title ?? "", e.issuer ?? ""], award: [e.title ?? "", e.issuer ?? ""],
        publication: [e.title ?? "", e.publisher ?? ""], reference: [e["person-name"] ?? "", [e.role, e.company, e.email, e["phone-number"]].filter(Boolean).join(", ")],
      };
      const [t, sub] = map[s.code] ?? [e.title ?? "", e.subtitle ?? ""];
      kids.push(titleLine(t, sub, range));
      const loc = [e.city, e.country].filter(Boolean).join(", ");
      if (loc || e.grade) kids.push(new Paragraph({ children: [new TextRun({ text: [loc, e.grade].filter(Boolean).join(" · "), size: 19, color: "555555", italics: true })] }));
      if (e.url && ["certification", "award", "publication"].includes(s.code)) kids.push(new Paragraph({ children: [new ExternalHyperlink({ link: /^https?:/.test(e.url) ? e.url : `https://${e.url}`, children: [new TextRun({ text: e["url-display"] || e.url, style: "Hyperlink", size: 19 })] })] }));
      if (e.description) kids.push(...htmlToParagraphs(e.description));
      void index;
    }
  }
  const doc = new Document({ styles: { default: { document: { run: { font: "Calibri", size: 21 } } } }, sections: [{ properties: { page: { margin: { top: 720, bottom: 720, left: 900, right: 900 } } }, children: kids }] });
  return new Uint8Array(await Packer.toBuffer(doc));
}
