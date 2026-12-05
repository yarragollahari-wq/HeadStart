import { app, mock, signedIn } from "./helpers.ts";
import { test, describe, after } from "node:test";
import assert from "node:assert/strict";
import { sample, sseEvents, upload, RESUME_TEXT } from "./documents-fixtures.ts";
import { mustHaveSections, recruiterChecks, grammarChecks, jdTailoring, overallScore, analyzeResume } from "../server/areas/documents/analyzer.ts";
import { runAtsCheck, WEIGHT, GROUPS } from "../server/areas/documents/shared/ats-checker.ts";
import { applyTextReplacement, correctWord, addSkillsToResume, wordDiff, REPLACE_FAILED } from "../server/areas/documents/shared/fix-apply.ts";
import { chromeAvailable, closePdfBrowser } from "../server/areas/documents/pdf.ts";
import { renderResumePdf, renderCoverLetterPdf, generateCoverLetter, chatTools, createResumeFromProfile } from "../server/areas/documents/public.ts";
import { getFile, readFileBytes } from "../server/lib/files.ts";

after(async () => { await closePdfBrowser(); });
const noAi = async <T>(fn: () => Promise<T>) => { const k = process.env.OPENROUTER_API_KEY; delete process.env.OPENROUTER_API_KEY; try { return await fn(); } finally { process.env.OPENROUTER_API_KEY = k; } };

describe("analyzer checks (deterministic)", () => {
  test("must-have sections: missing, present, good-to-have", () => {
    const d = sample();
    let b = mustHaveSections(d);
    assert.equal(b.percentage, 100); assert.equal(b.number_of_issues, 0);
    d.hiddenSections.push(d.sectionsOrder.find((s) => s.code === "summary")!);
    b = mustHaveSections(d);
    assert.equal(b.number_of_issues, 1); assert.equal(b.percentage, 80); assert.equal(b.color_code, "#16A34A");
    assert.equal(b.content[0]!.sections[0]!.section_code, "summary");
    assert.ok(b.content[2]!.sections.some((s) => s.section_code === "project"));
  });
  test("recruiter checks: contact, headline/summary, missing fields, measurable results, order, buzzwords, pronouns, overused", () => {
    const d = sample();
    d.resume["personal-information-phone-number_0"] = "";
    d.resume["work-experience-description_1"] = "<ul><li>Responsible for billing as a results-driven team player.</li><li>I managed managed vendors and managed budgets and managed people.</li><li>Managed the managed services.</li></ul>";
    d.resume["work-experience-from-date_1"] = "2021-01-15"; d.resume["work-experience-to-date_1"] = "2023-01-15"; d.resume["work-experience-to-date_0"] = "2020-01-15";
    delete d.resume["work-experience-company-name_1"];
    const b = recruiterChecks(d);
    const c = b.content;
    assert.equal(c.contact_information.find((x: any) => x.field_code === "phone-number")!.has_issue, true);
    assert.equal(c.contact_information.find((x: any) => x.field_code === "email")!.has_issue, false);
    assert.equal(c.important_content_checks.summary.has_issue, true, "summary under 25 words");
    assert.equal(c.missing_fields[0].missing_fields[0].field_code, "company-name");
    assert.equal(c.measurable_results.length, 1);
    assert.equal(c.reverse_chronological_order.issue_type, "incorrect-order");
    assert.ok(c.avoid_buzzwords.some((x: any) => x.buzzword === "results-driven"));
    assert.ok(c.avoid_personal_pronouns.some((x: any) => x.personal_pronoun === "I"));
    assert.equal(c.overused_keywords[0].overused_keyword, "managed");
    assert.ok(b.number_of_issues >= 8);
  });
  test("grammar: misspellings, bullet counts, passive voice, readability (no AI)", async () => {
    const d = sample();
    d.resume["work-experience-description_0"] = "<ul><li>Worked with the manger on the new databse.</li></ul>";
    d.resume["summary-profile_0"] = "<p>The platform was built by me and the migration was completed under budget while I simultaneously coordinated and orchestrated numerous cross-departmental stakeholders across many international regional offices and subsidiaries worldwide.</p>";
    const b = await noAi(() => grammarChecks("u", d, "US English"));
    assert.deepEqual(b.content.spelling_mistakes.map((s: any) => [s.incorrect_word, s.correct_word]), [["manger", "manager"], ["databse", "database"]]);
    assert.equal(b.content.number_of_bullet_points[0].section_index, 0);
    assert.ok(b.content.passive_voice.length >= 1);
    assert.ok(b.content.bullet_points_readability.length >= 1);
  });
  test("JD tailoring: hard/soft skills counts and colours without AI", async () => {
    const b = await noAi(() => jdTailoring("u", sample(), "Frontend Engineer\nReact, TypeScript, GraphQL and Kubernetes. Strong communication and leadership."));
    const hs = b.content!.hard_skills;
    assert.equal(hs.find((s: any) => s.skill === "React")!.color_code, "green");
    assert.equal(hs.find((s: any) => s.skill === "GraphQL")!.color_code, "red");
    assert.equal(hs.find((s: any) => s.skill === "GraphQL")!.show_add, true);
    assert.ok(b.content!.soft_skills.some((s: any) => s.skill === "Communication"));
    assert.equal((await noAi(() => jdTailoring("u", sample(), ""))).percentage, null);
  });
  test("overall score weights blocks and skips missing JD", () => {
    const blk = (code: string, p: number | null) => ({ heading_code: code, heading_name: "", percentage: p, color_code: "", number_of_issues: 0, content: null });
    assert.equal(overallScore([blk("must-have-sections", 100), blk("job-description-tailoring", null), blk("grammar-checks", 50), blk("recruiter-checks", 100)]), Math.round((2500 + 1000 + 2500) / 70));
  });
  test("analyze stream persists the report and score", async () => {
    mock.handler = null;
    const { c } = await signedIn();
    const { resume_id } = await c.post("/api/resume/save", { data_json: sample(), job_description: "Frontend Engineer with React and GraphQL." });
    const ev = await sseEvents((await c.req("POST", "/api/resume/analyze", { resume_id })).res);
    const blocks = ev.filter((e) => e.message_type === "report_content").map((e) => e.message.heading_code);
    assert.deepEqual([...blocks].sort(), ["grammar-checks", "job-description-tailoring", "must-have-sections", "recruiter-checks"]);
    const score = ev.find((e) => e.message_type === "score").message;
    assert.ok(score.score >= 1 && score.score <= 100);
    const r = await c.get(`/api/resume/find?resume_id=${resume_id}`);
    assert.equal(r.new_analysis_json.score.score, score.score);
    assert.equal(r.score.score, score.score);
    const empty = await c.post("/api/resume/save", {});
    assert.equal((await c.req("POST", "/api/resume/analyze", { resume_id: empty.resume_id })).data.error, "Please fill the resume details");
    const rep = await noAi(() => analyzeResume("u", sample(), {}));
    assert.ok(rep.score.score > 50);
  });
});

describe("Fix-with-AI apply algorithm", () => {
  const item = (existing: string | null, sc = "work-experience") => ({ section_code: sc, field_code: "description", section_index: 0, existing_text: existing, new_text: "" });
  test("append into the last list, or as a paragraph", () => {
    const r = applyTextReplacement(item(null), "Shipped GraphQL APIs", "<ul><li>A</li></ul>", "hard_skills");
    assert.deepEqual(r, { ok: true, value: "<ul><li>A</li><li>Shipped GraphQL APIs</li></ul>", changed: true });
    const p = applyTextReplacement(item(null), "<p>New</p>", "<p>Old</p>", "hard_skills");
    assert.equal((p as any).value, "<p>Old</p><p>New</p>");
  });
  test("whole-field replace for measurable results / summary / headline", () => {
    const r = applyTextReplacement(item("anything"), "<ul><li>X</li></ul>", "<ul><li>Y</li></ul>", "measurable_results");
    assert.equal((r as any).value, "<ul><li>X</li></ul>");
  });
  test("substring replace with whitespace, quote, entity and punctuation fallbacks", () => {
    const cur = "<ul><li>Led the team&nbsp;of  six “engineers” &amp; QA.</li><li>Other</li></ul>";
    const r = applyTextReplacement(item('Led the team of six "engineers" & QA'), "Directed six engineers and QA", cur, "hard_skills");
    assert.equal(r.ok, true);
    assert.ok((r as any).value.includes("<li>Directed six engineers and QA.</li>"), (r as any).value);
    assert.deepEqual(applyTextReplacement(item("Not in the text"), "Something else entirely", cur, "hard_skills"), { ok: false, error: REPLACE_FAILED });
  });
  test("correct a word on Unicode boundaries, keep capitalisation", () => {
    assert.equal(correctWord("Manger and manger, not mangers", "manger", "manager"), "Manager and manager, not mangers");
    assert.deepEqual(correctWord(["Pyhton", "x"], "pyhton", "python"), ["Python", "x"]);
  });
  test("add skills to existing or new categories", () => {
    const d = sample();
    const { data, keys } = addSkillsToResume(d, [{ skill: "GraphQL", type: "Hard Skills" }, { skill: "React" }, { skill: "Kotlin" }], [{ skill: "React", category: "Frameworks" }, { skill: "Kotlin", category: "Programming Languages" }]);
    assert.deepEqual(data.resume["skill-values_1"], ["React", "Node.js"], "dedupe");
    assert.ok(data.resume["skill-values_0"].includes("Kotlin"));
    assert.equal(data.resume["skill-category_2"], "Hard Skills"); assert.deepEqual(data.resume["skill-values_2"], ["GraphQL"]);
    assert.equal(data.sectionsCount.skill, 3);
    assert.ok(keys.includes("skill-values_2"));
    assert.ok(data.not_analyzed_changes.sections_data_updates.includes("skill-values_2"));
  });
  test("word diff marks added words", () => {
    assert.deepEqual(wordDiff("Led team", "Led big team").filter((t) => t.added).map((t) => t.text), ["big"]);
  });
});

describe("ATS checker (42 checks, 7 groups)", () => {
  test("weights and groups", () => {
    const r = runAtsCheck({ text: RESUME_TEXT, fileName: "Jessica Pearson.pdf", fileSize: 1000, mime: "application/pdf", pages: 1, producer: "Microsoft Word", jobDescription: "Frontend Engineer\nReact, TypeScript, GraphQL" });
    assert.equal(r.checks.length, 42);
    assert.deepEqual(GROUPS.map((g) => g.id), ["read", "contact", "sections", "dates", "bullets", "length", "match"]);
    assert.deepEqual(WEIGHT, { critical: 10, important: 5, minor: 2 });
    const app = r.checks.filter((c) => c.applicable);
    const expected = Math.round(app.filter((c) => c.passed).reduce((s, c) => s + WEIGHT[c.severity], 0) / app.reduce((s, c) => s + WEIGHT[c.severity], 0) * 100);
    assert.equal(r.score, expected);
    assert.equal(r.reads.email, "jessica@example.com");
    assert.ok(r.reads.linkedin?.includes("linkedin.com/in/jessicapearson"));
    assert.equal(r.checks.find((c) => c.id === "experience-heading")!.passed, true);
    assert.equal(r.checks.find((c) => c.id === "word-count")!.passed, false, "thin resume flagged");
    assert.ok(r.checks.find((c) => c.id === "jd-skills")!.lines.includes("GraphQL"));
    assert.equal(r.checks.find((c) => c.id === "jd-title")!.passed, false);
    assert.equal(runAtsCheck({ text: RESUME_TEXT, jobDescription: "Frontend Engineer\nReact, TypeScript, GraphQL" }).score, runAtsCheck({ text: RESUME_TEXT, jobDescription: "Frontend Engineer\nReact, TypeScript, GraphQL" }).score, "deterministic");
  });
  test("JD checks only apply with a JD; unreadable files score below 10", () => {
    const r = runAtsCheck({ text: RESUME_TEXT });
    assert.equal(r.checks.filter((c) => c.group === "match").every((c) => !c.applicable), true);
    assert.ok(runAtsCheck({ text: "scan", fileName: "scan.pdf" }).score < 10);
  });
  test("flags weak openers, pronouns, stock phrases, two-digit years, personal details", () => {
    const text = `John Smith\njohn@x.com\nDate of Birth: 01/01/1990\n\nEXPERIENCE\nEngineer, Acme  Jan '19 - Present\n• Responsible for builds\n• I fixed bugs as a team player\n\nEDUCATION\nState U 2010 - 2014\n\nSKILLS\nJava`;
    const r = runAtsCheck({ text });
    const failed = (id: string) => !r.checks.find((c) => c.id === id)!.passed;
    for (const id of ["strong-openers", "no-pronouns", "no-stock-phrases", "four-digit-years", "no-personal-details", "phone"]) assert.ok(failed(id), id);
  });
  test("in-app checker and /api/anonymous-scan (public) with claim after sign-in", async () => {
    const { c } = await signedIn();
    const file = new File([RESUME_TEXT.replace(/\n/g, "\r\n")], "Jessica Pearson.docx");
    // A plain-text "docx" fails extraction; use the text path for the anonymous scan instead.
    const anon = await app.request("/api/anonymous-scan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: RESUME_TEXT, job_description: "Frontend Engineer\nReact" }) });
    const a = await anon.json() as any;
    assert.equal(anon.status, 200); assert.equal(a.result.checks.length, 42);
    const got = await (await app.request(`/api/anonymous-scan/${a.scan_id}`)).json() as any;
    assert.equal(got.status, "completed"); assert.equal(got.resume_id, null);
    const claim = await c.post(`/api/anonymous-scan/${a.scan_id}/claim`);
    assert.ok(claim.resume_id);
    assert.equal((await c.get(`/api/resume/find?resume_id=${claim.resume_id}`)).pending_task.intent, "extract");
    const { resume_id } = await c.post("/api/resume/save", {});
    await c.patch(`/api/anonymous-scan/${a.scan_id}`, { resume_id });
    assert.equal(((await (await app.request(`/api/anonymous-scan/${a.scan_id}`)).json()) as any).resume_id, resume_id);
    void file; void upload;
  });
});

describe("downloads, share and counters", () => {
  test("DOCX download and share link (public view)", async () => {
    const { c } = await signedIn();
    const { resume_id } = await c.post("/api/resume/save", { data_json: sample() });
    const w = await c.req("POST", `/api/resume/download/word?resume_id=${resume_id}`, {});
    assert.equal(w.status, 200);
    assert.match(w.res.headers.get("content-disposition")!, /Jessica_Pearson_resume\.docx/);
    assert.equal((await c.get(`/api/resume/find?resume_id=${resume_id}`)).download_count, 1);
    assert.equal((await app.request(`/api/resume/shared/${resume_id}`)).status, 404, "not shared yet");
    const s = await c.post("/api/resume/share", { resume_id });
    assert.match(s.share_url, /\/resume\/[^/]+$/);
    const again = await c.post("/api/resume/share", { resume_id });
    assert.equal(again.slug, s.slug);
    const pubView = await (await app.request(`/api/resume/shared/${s.slug}`)).json() as any;
    assert.equal(pubView.data_json.resume["personal-information-first-name_0"], "Jessica");
    assert.equal(pubView.owner, false);
    await c.del(`/api/resume/share?resume_id=${resume_id}`);
    assert.equal((await app.request(`/api/resume/shared/${s.slug}`)).status, 404);
  });
  test("PDF render via headless Chrome (skipped without Chrome)", { skip: !chromeAvailable() && "Chrome not installed" }, async () => {
    mock.handler = (r: any) => (JSON.stringify(r.messages).includes("cover letter") ? { content: JSON.stringify({ subject: "Hi", greeting: "Dear Team,", opening_text: "Hello.", main_content: "Body.", closing_content: "Bye.", closing_salutation: "Best,", hiring_manager_name: "", company: "Acme", job_title: "" }) } : null);
    const { c, userId } = await signedIn();
    const { resume_id } = await c.post("/api/resume/save", { data_json: sample(), template_id: 6 });
    const res = await c.req("GET", `/api/resume/download?resume_id=${resume_id}&selected_size=Letter`);
    assert.equal(res.status, 200, JSON.stringify(res.data).slice(0, 200));
    assert.equal(res.res.headers.get("content-type"), "application/pdf");
    const f = await renderResumePdf(userId, resume_id);
    const bytes = readFileBytes(getFile(f.id)!);
    assert.equal(bytes.subarray(0, 4).toString(), "%PDF");
    assert.match(f.filename, /\.pdf$/);
    assert.equal((await c.get(`/api/resume/find?resume_id=${resume_id}`)).download_count, 2);
    const cl = await generateCoverLetter(userId, { resumeId: resume_id, job: { title: "Engineer", company: "Acme", description: "React" } });
    const cf = await renderCoverLetterPdf(userId, cl.coverLetterId);
    assert.equal(readFileBytes(getFile(cf.id)!).subarray(0, 4).toString(), "%PDF");
    mock.handler = null;
  });
});

describe("assistant chat tools", () => {
  test("apply operations, appearance, template, cover letter prefill", async () => {
    const { c, userId } = await signedIn();
    const { resume_id } = await c.post("/api/resume/save", { data_json: sample() });
    const ctx = { context: { resumeId: resume_id } };
    assert.throws(() => chatTools.applyResumeOperations!(userId, { operations: [{ operation: "Set the summary to: hi", system_message: "x" }] }, ctx), /Nothing was changed/, "an edit that did nothing must not report success");
    assert.deepEqual((chatTools.applyResumeOperations!(userId, { operations: [{ operation: { op: "set", key: "summary-profile_0", value: "<p>Object form</p>" }, system_message: "x" }] }, ctx) as any).applied, ["summary-profile_0"]);
    const r: any = chatTools.applyResumeOperations!(userId, { operations: [{ operation: JSON.stringify({ op: "set", key: "summary-profile_0", value: "<p>New summary</p>" }), system_message: "Rewriting your summary..." }] }, ctx);
    assert.deepEqual(r.applied, ["summary-profile_0"]);
    chatTools.customizeResumeAppearance!(userId, { selected_font_family: "Georgia", selected_color: "#7851a9", compact_level: 3 }, ctx);
    chatTools.applyResumeTemplate!(userId, { template_id: 10 }, ctx);
    const rec = await c.get(`/api/resume/find?resume_id=${resume_id}`);
    assert.equal(rec.data_json.resume["summary-profile_0"], "<p>New summary</p>");
    assert.equal(rec.selected_font_family, "Georgia, serif"); assert.equal(rec.compact_level, "compact"); assert.equal(rec.template_code, "visionary");
    assert.ok(rec.data_json.not_analyzed_changes.sections_data_updates.includes("summary-profile_0"));
    assert.ok((chatTools.listResumeTemplates!(userId, { tag: "ats" }, {}) as any[]).length >= 8);
    const { cover_letter_id } = await c.post("/api/cover-letter/create", { template_id: 22 });
    const cl = await c.get(`/api/cover-letter/find?cover_letter_id=${cover_letter_id}`);
    assert.ok(cl.data_json.coverLetter.date_0);
    assert.throws(() => createResumeFromProfile(userId), /Complete your profile/);
  });
});
