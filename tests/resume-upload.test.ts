import { app } from "./helpers.ts";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { chromeAvailable, chromePath, closePdfBrowser, htmlToPdf } from "../server/areas/documents/pdf.ts";
import { checkReadable, pdfText } from "../server/areas/documents/readable.ts";
import { renderResumeDocument } from "../server/areas/documents/shared/render.ts";
import { sampleResume } from "../server/areas/documents/shared/sample.ts";
import { RESUME_TEMPLATES } from "../server/areas/documents/shared/templates.ts";
import { accepts, attachDocument, attachFile, type FilePayload } from "../server/areas/apply/browser/worker.ts";

/**
 * The resume file itself, and getting it onto a form. Headless Chrome, pages built here: nothing leaves this machine.
 */
void app;
const skip = !chromeAvailable() && "Chrome is not installed (set CHROME_PATH)";
let browser: any;
const page = async (html: string) => {
  const { chromium } = await import("playwright-core");
  browser ??= await chromium.launch({ executablePath: chromePath(), headless: true });
  const p = await browser.newPage(); await p.setContent(html); return p;
};
after(async () => { await browser?.close(); await closePdfBrowser(); });
const pdf: FilePayload = { name: "Asha Rao - Resume.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 test") };
const docx: FilePayload = { name: "Asha Rao - Resume.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("PK test") };

test("resume PDFs: real embedded fonts, tagged, titled, and every template reads back whole (Ledger is known not to)", { skip }, async () => {
  const d = sampleResume();
  const failed: string[] = [];
  for (const t of RESUME_TEMPLATES) {
    const bytes = await htmlToPdf(renderResumeDocument(d, { template: t.code, mode: "print" }), "A4");
    const raw = Buffer.from(bytes).toString("latin1");
    assert.ok(!/\/Subtype\s*\/Type3/.test(raw), `${t.code}: no Type 3 fonts`);
    if (t.code === "craft") {
      assert.match(raw, /\/StructTreeRoot/, "tagged PDF");
      assert.match(raw, /\/Title/, "document title is set");
      assert.match(raw, /\/Subtype\s*\/(CIDFontType2|TrueType)/, "fonts are embedded as TrueType");
    }
    const c = checkReadable(await pdfText(bytes), d);
    assert.ok(c.coverage >= 0.97, `${t.code}: ${c.coverage} of the words read back`);
    if (!c.ok) failed.push(t.code);
  }
  // Ledger sets headings beside the text, so they do not read as headings: uploads fall back to the plain layout.
  assert.deepEqual(failed, ["ledger"]);
});

test("readability check: glued words, a missing heading and a lost email are all caught", () => {
  const d = sampleResume();
  const good = "Jessica Pearson\nSenior Software Engineer\njessica.pearson@email.com +1 (617) 555-0142\nSUMMARY\nx";
  assert.ok(checkReadable(good, d).problems.every((p) => !/name|email|phone/.test(p)));
  const glued = checkReadable(good.replace("Jessica Pearson", "JessicaPearson"), d);
  assert.ok(glued.problems.some((p) => /name/.test(p)));
  assert.ok(checkReadable("S U M M A R Y\nJessica Pearson", d).problems.some((p) => /Summary/.test(p)));
  assert.ok(checkReadable(good.replace("jessica.pearson@email.com", ""), d).problems.some((p) => /email/.test(p)));
  assert.equal(checkReadable("", d).ok, false);
});

test("accept lists: which file kinds a field takes", () => {
  assert.ok(accepts(null, "pdf")); assert.ok(accepts("", "docx")); assert.ok(accepts("*/*", "pdf"));
  assert.ok(accepts(".pdf,.doc,.docx", "pdf")); assert.ok(accepts("application/pdf", "pdf"));
  assert.ok(!accepts(".doc,.docx", "pdf")); assert.ok(accepts(".doc, .DOCX", "docx")); assert.ok(!accepts(".pdf", "docx"));
});

test("upload: a plain input that keeps the file is confirmed; a standing size hint is not taken for a refusal", { skip }, async () => {
  const p = await page(`<form><label>Resume/CV <input type="file" id="r"></label><p class="hint">Maximum file size: 5 MB. Only PDF or Word files are accepted.</p></form>`);
  const r = await attachFile(p, "#r", pdf, 6_000);
  assert.deepEqual(r, { ok: true, name: pdf.name, confirmed: true });
  await p.close();
});

test("upload: a widget that sends the file, empties the input and shows the name is confirmed only once it has finished", { skip }, async () => {
  const p = await page(`<div class="field"><span>Resume</span><input type="file" id="r"><div id="s"></div></div><script>
    r.onchange = () => { const n = r.files[0].name; r.value = ""; s.innerHTML = '<span role="progressbar">Uploading…</span>'; setTimeout(() => { s.textContent = n + " ✓"; }, 1800); };</script>`);
  const began = Date.now(); const r = await attachFile(p, "#r", pdf, 10_000);
  assert.equal(r.ok, true); assert.ok(Date.now() - began >= 1_700, "waited for the upload to finish");
  await p.close();
});

test("upload: a site that refuses the PDF is reported, and the Word version is tried once", { skip }, async () => {
  const html = `<div class="field"><span>Resume</span><input type="file" id="r" accept=".pdf,.doc,.docx"><div id="s"></div></div><script>
    r.onchange = () => { const n = r.files[0].name; r.value = ""; setTimeout(() => { if (/pdf$/.test(n)) s.innerHTML = '<p role="alert">Upload failed: we could not read this file.</p>'; else s.textContent = n; }, 600); };</script>`;
  let p = await page(html);
  const refused = await attachFile(p, "#r", pdf, 8_000);
  assert.equal(refused.ok, false); assert.equal((refused as any).refused, true); assert.match((refused as any).reason, /Upload failed/);
  await p.close();
  p = await page(html);
  const notes: string[] = []; const asked: (string | undefined)[] = [];
  const got = await attachDocument(p, "#r", { file: async (_ref, want) => { asked.push(want?.format); return want?.format === "docx" ? docx : pdf; }, note: (m) => notes.push(m) }, "resume", ".pdf,.doc,.docx", "Resume");
  assert.deepEqual(got, { ok: true, name: docx.name, confirmed: true });
  assert.deepEqual(asked, [undefined, "docx"]); assert.match(notes[0]!, /refused the PDF/);
  await p.close();
});

test("upload: a site that silently drops the file is not counted as attached", { skip }, async () => {
  const p = await page(`<div><span>Resume</span><input type="file" id="r"></div><script>r.onchange = () => { r.value = ""; };</script>`);
  const r = await attachFile(p, "#r", pdf, 10_000);
  assert.equal(r.ok, false); assert.equal((r as any).refused, false);
  await p.close();
});

test("tailoring guard: a posting's term needs a real quote behind it, and a named tool can never be brought in", async () => {
  const { unsupportedTerm, leadWithJobSkills } = await import("../server/areas/documents/ai.ts");
  const { resumeToText } = await import("../server/areas/documents/shared/sections.ts");
  const d = sampleResume(); const text = resumeToText(d);
  const before = "<ul><li>Designed a component library adopted by 4 product teams.</li></ul>";
  const after = "<ul><li>Designed a design system adopted by 4 product teams.</li></ul>";
  const terms = ["design systems", "Figma", "React"];
  assert.equal(unsupportedTerm(before, after, text, terms, [{ term: "design systems", quote: "component library adopted by 4 product teams" }]), null, "backed by the resume's own words");
  assert.equal(unsupportedTerm(before, after, text, terms, []), "design systems", "no quote, no term");
  assert.equal(unsupportedTerm(before, after, text, terms, [{ term: "design systems", quote: "built a design system used company-wide" }]), "design systems", "a quote that is not in the resume does not count");
  assert.equal(unsupportedTerm(before, before.replace("library", "library in Figma"), text, terms, [{ term: "Figma", quote: "component library adopted by 4 product teams" }]), "Figma", "a tool the resume never names stays out, quote or not");
  assert.equal(unsupportedTerm(before, before.replace("library", "React library"), text, terms, []), null, "a skill the resume already lists may be used");

  const led = leadWithJobSkills(d, ["AWS", "React", "TypeScript"]);
  assert.equal(led.changed, true);
  const r = led.data.resume;
  const groups = [0, 1, 2, 3].map((i) => r[`skill-values_${i}`] as string[]);
  assert.deepEqual(groups.flat().sort(), [0, 1, 2, 3].flatMap((i) => d.resume[`skill-values_${i}`]).sort(), "nothing added, nothing dropped");
  assert.ok(groups.slice(0, 3).every((g) => ["AWS", "React", "TypeScript"].includes(g[0]!)), "asked-for skills lead their groups, and those groups come first");
  assert.equal(leadWithJobSkills(d, ["Cobol"]).changed, false);
});
