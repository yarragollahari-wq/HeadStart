import { app, mock, signedIn } from "./helpers.ts";
import { test, describe, after } from "node:test";
import assert from "node:assert/strict";
import { parseDate, formatDate, normalizeDate } from "../server/areas/documents/shared/dates.ts";
import { normalizeResumeData, moveEntry, FORM_SECTIONS, defaultPosition } from "../server/areas/documents/shared/sections.ts";
import { renderResumeDocument, renderLetterDocument, cleanHtml } from "../server/areas/documents/shared/render.ts";
import { RESUME_TEMPLATES, TWO_COLUMN, COVER_TEMPLATES, RESIGNATION_TEMPLATES } from "../server/areas/documents/shared/templates.ts";
import { displayName } from "../server/areas/documents/shared/naming.ts";
import { normalizeCover } from "../server/areas/documents/shared/letters.ts";
import { closePdfBrowser } from "../server/areas/documents/pdf.ts";
import { sample } from "./documents-fixtures.ts";

after(async () => { await closePdfBrowser(); });

describe("data model", () => {
  test("date parser accepts every documented format", () => {
    const cases: [string, string | null][] = [
      ["2020", "2020"], ["2020-3", "2020-03-15"], ["2020/03", "2020-03-15"], ["3/2020", "2020-03-15"], ["03-2020", "2020-03-15"], ["3.2020", "2020-03-15"],
      ["2020-03-09", "2020-03-09"], ["2020/3/9", "2020-03-09"], ["25/12/2020", "2020-12-25"], ["12/25/2020", "2020-12-25"], ["5/6/2020", "2020-05-06"],
      ["25-12-2020", "2020-12-25"], ["25.12.2020", "2020-12-25"], ["Jan 2021", "2021-01-15"], ["January 2021", "2021-01-15"], ["Mar 5, 2021", "2021-03-05"],
      ["5 Mar 2021", "2021-03-05"], ["present", "present"], ["Current", "present"], ["now", "present"], ["ongoing", "present"], ["", ""], ["sometime", null],
    ];
    for (const [i, o] of cases) assert.equal(parseDate(i), o, i);
    assert.equal(normalizeDate("sometime"), "sometime");
    assert.equal(formatDate("2021-01-15", "year-and-month"), "Jan 2021");
    assert.equal(formatDate("2021-01-15", "year-and-full-month"), "January 2021");
    assert.equal(formatDate("2021-01-15", "year-only"), "2021");
    assert.equal(formatDate("present", "year-and-month", "German"), "Heute");
    assert.equal(formatDate("2019", "year-and-month"), "2019");
  });
  test("normalisation drops extra entries of single sections, splits skills, recounts and migrates link labels", () => {
    const d = normalizeResumeData({ resume: { "summary-profile_0": "<p>x</p>", "summary-profile_1": "drop", "skill-values_0": "A, B ,C", "work-experience-job-title_2": "X", "work-experience-from-date_2": "Jan 2020", "personal-information-website-url-display_0": "My site", "personal-information-website-url_0": "https://a.b" } as any });
    assert.equal(d.resume["summary-profile_1"], undefined);
    assert.deepEqual(d.resume["skill-values_0"], ["A", "B", "C"]);
    assert.equal(d.sectionsCount["work-experience"], 3);
    assert.equal(d.sectionsCount.summary, 1);
    assert.equal(d.resume["work-experience-from-date_2"], "2020-01-15");
    assert.equal(d.resume["personal-information-website-url-label_0"], "My site");
    assert.equal(d.resume["personal-information-website-url-display_0"], "");
    assert.equal(d.sectionsOrder[0]!.code, "personal-information");
    assert.ok(d.hiddenSections.some((h) => h.code === "reference"));
  });
  test("order reconciliation keeps names/positions, drops unknown codes, keeps custom sections", () => {
    const d = normalizeResumeData({ resume: { "custom-section-3-title_0": "Talks" }, sectionsOrder: [{ code: "skill", name: "Toolbox", position: "right" }, { code: "bogus", name: "x" }, { code: "personal-information", name: "Contact" }] as any, hiddenSections: [] });
    assert.equal(d.sectionsOrder[0]!.code, "personal-information");
    const skill = d.sectionsOrder.find((s) => s.code === "skill")!;
    assert.equal(skill.name, "Toolbox"); assert.equal(skill.position, "right");
    assert.ok(!d.sectionsOrder.some((s) => s.code === "bogus"));
    assert.ok(d.sectionsOrder.some((s) => s.code === "custom-section-3"));
    assert.ok([...d.sectionsOrder, ...d.hiddenSections].some((s) => s.code === "award"), "new form sections are appended");
    assert.equal(defaultPosition("custom-section-0"), "left"); assert.equal(defaultPosition("custom-section-1"), "right"); assert.equal(defaultPosition("summary"), "right");
  });
  test("moving an entry reindexes every key of the section", () => {
    const s = sample();
    const r = moveEntry(s.resume, "work-experience", 2, 1, 0);
    assert.equal(r["work-experience-company-name_0"], "Webly");
    assert.equal(r["work-experience-company-name_1"], "Tech Solutions Corp.");
    assert.equal(r["work-experience-to-date_1"], "present");
  });
  test("form schemas cover every section with rows of columns", () => {
    const codes = FORM_SECTIONS.map((s) => s.code);
    for (const c of ["personal-information", "summary", "work-experience", "education", "skill", "project", "certification", "award", "publication", "volunteering", "reference", "achievements"]) assert.ok(codes.includes(c), c);
    const we = FORM_SECTIONS.find((s) => s.code === "work-experience")!;
    assert.ok(we.groups[0]!.fields[0]!.flat().some((f) => f.code === "work-experience-description" && f.show_ai_writer));
    assert.ok(FORM_SECTIONS.find((s) => s.code === "personal-information")!.groups[0]!.extra_fields!.some((f) => f.code === "personal-information-dob"));
  });
  test("file naming follows the preference pattern", () => {
    assert.equal(displayName("untitled_resume", "resume", { first: "Jane", last: "Doe" }), "Jane_Doe_resume");
    assert.equal(displayName("My CV", "resume", { first: "Jane" }), "My CV");
    assert.equal(displayName(null, "resume", { first: "Jane", last: "Doe", pattern: "name-type" }), "Jane Doe Resume");
    assert.equal(displayName(null, "resume", { first: "Jane", last: "Doe", jobTitle: "Engineer", pattern: "name-type-jobtitle", nameCase: "kebab" }), "Jane-Doe-Resume-Engineer");
    assert.equal(displayName(null, "cover-letter", { first: "Jane", jobTitle: "Engineer" }), "Jane_Engineer");
  });
});

describe("templates", () => {
  test("all 24 resume templates render distinct HTML; two-column ones use columns", () => {
    assert.equal(RESUME_TEMPLATES.length, 24);
    const htmls = new Set<string>();
    for (const t of RESUME_TEMPLATES) {
      const html = renderResumeDocument(sample(), { template: t.code, mode: "print" });
      assert.ok(html.includes("Jessica Pearson"), t.code);
      assert.ok(html.includes("Tech Solutions Corp."), t.code);
      assert.equal(html.includes('class="cols"'), TWO_COLUMN.includes(t.code), `${t.code} columns`);
      htmls.add(html.replace(/tpl-[a-z-]+/g, ""));
    }
    assert.equal(htmls.size, 24, "every template produces a different document");
  });
  test("rich text is sanitised and colours/fonts apply", () => {
    assert.equal(cleanHtml('<p onclick="x">a<script>alert(1)</script><a href="javascript:x">b</a></p>'), "<p>a<a>b</a></p>");
    const html = renderResumeDocument(sample(), { template: "craft", color: { color: "#7851a9", fontColor: "white" }, font: "Georgia, serif", compact: "crunch" });
    assert.ok(html.includes("--accent:#7851a9")); assert.ok(html.includes("--font:Georgia, serif")); assert.ok(html.includes("--name:20px"));
  });
  test("letters render with every template", () => {
    const d = normalizeCover({ coverLetter: { "user-information-name_0": "Jane Doe", "opening-text_0": "Hello there.\nSecond line", subject_0: "Application" } });
    for (const t of COVER_TEMPLATES) assert.ok(renderLetterDocument("cover", { map: d.coverLetter, order: d.coverLetterSectionsOrder, hidden: d.coverLetterHiddenSections }, { template: t.code }).includes("Jane Doe"));
    assert.equal(RESIGNATION_TEMPLATES.length, 3);
    assert.ok(d.coverLetter["opening-text_0"].startsWith("<p>"));
  });
});

describe("resume CRUD and save protocol", () => {
  test("create, find, list, rename, duplicate, delete", async () => {
    const { c } = await signedIn();
    const { resume_id } = await c.post("/api/resume/save", { template_id: 2, job_title: "Data Analyst", skills: "SQL, Excel", created_from: "scratch" });
    const r = await c.get(`/api/resume/find?resume_id=${resume_id}`);
    assert.equal(r.template_code, "simple");
    assert.equal(r.data_json.resume["personal-information-headline_0"], "Data Analyst");
    assert.deepEqual(r.data_json.resume["skill-values_0"], ["SQL", "Excel"]);
    await c.post(`/api/resume/update?resume_id=${resume_id}`, { name: "Analyst CV" });
    const { resume_id: copy } = await c.post(`/api/resume/duplicate?resume_id=${resume_id}`, { name: "Copy" });
    const list = await c.get("/api/resume/list");
    assert.equal(list.total_count, 2);
    const dup = list.resumes.find((x: any) => x.id === copy);
    assert.equal(dup.created_from, `duplicated_from_${resume_id}`);
    assert.equal(dup.name, "Copy");
    await c.post(`/api/resume/delete?resume_id=${copy}`);
    assert.equal((await c.get("/api/resume/list")).total_count, 1);
    const other = await signedIn();
    assert.equal((await other.c.req("GET", `/api/resume/find?resume_id=${resume_id}`)).status, 404);
  });
  test("edit session lock: conflict, take control, release", async () => {
    const { c } = await signedIn();
    const { resume_id } = await c.post("/api/resume/save", {});
    const data = sample();
    await c.post(`/api/resume/update?resume_id=${resume_id}`, { data_json: data, new_edit_session_id: "A", edit_session_id: null });
    const clash = await c.req("POST", `/api/resume/update?resume_id=${resume_id}`, { data_json: data, new_edit_session_id: "B", edit_session_id: null });
    assert.equal(clash.status, 409); assert.equal(clash.data.code, "edit_conflict");
    const take = await c.post(`/api/resume/update?resume_id=${resume_id}`, { new_edit_session_id: "B", edit_session_id: "A" });
    assert.equal(take.edit_session_id, "B");
    const rel = await c.post(`/api/resume/update?resume_id=${resume_id}`, { new_edit_session_id: null, edit_session_id: "B" });
    assert.equal(rel.edit_session_id, null);
    const saved = await c.post(`/api/resume/update?resume_id=${resume_id}`, { data_json: { ...data, resume: { ...data.resume, "summary-profile_0": "<p>Hi<script>x</script></p>" } }, selected_color: { color: "#335776", fontColor: "white" }, compact_level: "compact", settings_json: { field_display: "labels" } });
    assert.equal(saved.data_json.resume["summary-profile_0"], "<p>Hi</p>");
    assert.deepEqual(saved.selected_color, { color: "#335776", fontColor: "white" });
    assert.equal(saved.settings_json.field_display, "labels");
  });
  test("saved account preferences reach new documents (date format, naming, case, language, template)", async () => {
    const { c } = await signedIn();
    const before = await c.get("/api/resume/preferences");
    assert.equal(before.dateFormat, "year-and-month"); assert.equal(before.language, "US English");
    await c.put("/api/user/preferences", { primary_date_format: "year-full-month", primary_language: "uk-english", resume_naming_pattern: "name-type", cover_letter_naming_pattern: "name-company", naming_case: "snake", primary_template: 30, include_measurable_results: false });
    const p = await c.get("/api/resume/preferences");
    assert.equal(p.dateFormat, "year-and-full-month");
    assert.equal(p.language, "UK English");
    assert.equal(p.namePattern, "name-type");
    assert.equal(p.coverPattern, "name-company");
    assert.equal(p.nameCase, "snake");
    assert.equal(p.templateId, 30);
    assert.equal(p.measurable, false);
    const { resume_id } = await c.post("/api/resume/save", { data_json: sample() });
    const r = await c.get(`/api/resume/find?resume_id=${resume_id}`);
    assert.equal(r.selected_date_format, "year-and-full-month");
    assert.equal(r.language, "UK English");
    assert.equal(r.template_code, "atelier");
    const w = await c.req("POST", `/api/resume/download/word?resume_id=${resume_id}`, {});
    assert.match(w.res.headers.get("content-disposition")!, /Jessica_Pearson_Resume\.docx/, "name-type pattern in snake case");
    await c.put("/api/user/preferences", { primary_date_format: "year-only" });
    assert.equal((await c.get("/api/resume/preferences")).dateFormat, "year-only");
  });
  test("templates, form and configs endpoints", async () => {
    const { c } = await signedIn();
    assert.equal((await c.get("/api/resume/templates")).templates.length, 24);
    assert.ok((await c.get("/api/resume/form")).sections.length >= 12);
    assert.equal((await c.get("/api/resume/configs")).languages.length, 18);
  });
});

void mock;
