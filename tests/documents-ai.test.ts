import { app, mock, signedIn } from "./helpers.ts";
import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { sample, sseEvents, upload, RESUME_TEXT } from "./documents-fixtures.ts";
import { saveProfile } from "../server/lib/profile.ts";
import { resumeToDocx } from "../server/areas/documents/docx.ts";
import { verifyRewrite, profileCompleteness, sortWorkExperience } from "../server/areas/documents/ai.ts";
import * as pub from "../server/areas/documents/public.ts";

const sysText = (r: any) => r.messages.filter((m: any) => m.role === "system").map((m: any) => m.content).join("\n");
const userText = (r: any) => r.messages.filter((m: any) => m.role === "user").map((m: any) => m.content).join("\n");
const EXTRACTED = {
  personal: { first_name: "Jessica", last_name: "Pearson", headline: "Senior Software Engineer", email: "jessica@example.com", phone: "+1 617 555 0100", city: "Boston", country: "USA", address: "", linkedin: "linkedin.com/in/jessicapearson?x=1", website: "", other_link: "" },
  summary: "Software engineer with 8 years of experience building web platforms.",
  experience: [{ title: "Senior Software Engineer", organization: "Tech Solutions Corp.", city: "Boston", country: "", from: "Mar 2019", to: "Present", bullets: ["Led a team of 6 engineers to rebuild the checkout, raising conversion by 12%.", "Built a React design system used by 4 product teams."], description: "" }],
  education: [{ institution: "MIT", degree: "BS", field_of_study: "Computer Science", grade: "", city: "", country: "", from: "2011", to: "2015", description: "" }],
  skills: [{ category: "", values: ["TypeScript", "React", "Node.js", "AWS"] }],
  projects: [], certifications: [], awards: [], publications: [], volunteering: [], references: [], achievements: [],
  other_sections: [{ title: "Languages", items: [{ title: "Spanish", subtitle: "Fluent", from: "", to: "", description: "" }] }], date_style: "year-and-month",
};
function handler(r: any) {
  const s = sysText(r);
  if (s.includes("into structured JSON")) return { content: JSON.stringify(EXTRACTED) };
  if (s.includes("You tailor a resume")) {
    const fields = JSON.parse(userText(r).split("FIELDS YOU MAY REWRITE (JSON):\n")[1]!);
    return { content: JSON.stringify({ role_title: "Staff Frontend Engineer", headline: "Senior React Software Engineer", skill_categories: [{ skill: "GraphQL", category: "APIs" }],
      fields: fields.map((f: any) => f.key === "work-experience-description_1"
        ? { key: f.key, html: "<ul><li>Grew revenue by 300% for 9 clients.</li></ul>" } // invented numbers → must be reverted
        : { key: f.key, html: f.html.replace("Built", "Architected") }) }) };
  }
  if (s.includes("Translate each value")) {
    const items = JSON.parse(userText(r)); return { content: JSON.stringify({ items: items.map((i: any) => ({ key: i.key, value: i.key === "__section" ? `ES ${i.value}` : `ES:${i.value}` })) }) };
  }
  if (s.includes("Extract the skills, tools")) return { content: JSON.stringify({ role_title: "Frontend Engineer", most_important: ["React", "GraphQL", "TypeScript"], secondary: ["Kubernetes"] }) };
  if (s.includes("Return 3 distinct options as HTML")) return { content: JSON.stringify({ options: ["<ul><li>Option A</li></ul>", "<ul><li>Option B</li></ul>", "Option C plain"] }) };
  if (s.includes("Write a tailored, specific cover letter")) return { content: JSON.stringify({ subject: "Application for Frontend Engineer", greeting: "", opening_text: "I am excited to apply.", main_content: "At Tech Solutions I led 6 engineers.\n\nI built a design system.", closing_content: "Thank you.", closing_salutation: "Best regards,", hiring_manager_name: "", company: "Acme", job_title: "Frontend Engineer" }) };
  if (s.includes("Split this cover letter")) return { content: JSON.stringify({ subject: "", greeting: "Dear Team,", opening_text: "Opening.", main_content: "Body.", closing_content: "Bye.", closing_salutation: "Regards,", hiring_manager_name: "", company: "", job_title: "", name: "Jane Doe", email: "", phone: "", address: "", linkedin: "", date: "", signature: "Jane" }) };
  if (s.includes("review a cover letter")) return { content: JSON.stringify({ score: 8.2, summary_statement: "Strong.", good_points: ["Specific"], improvement_areas: ["Shorter"], ats_keywords: ["React", "Cobol"] }) };
  if (s.includes("resignation letter")) return { content: JSON.stringify({ subject: "Resignation", greeting: "Dear Sam,", resignation_statement: "I resign.", thanks_for_opportunities: "Thanks.", help_during_transition: "Happy to help.", closing_content: "Best.", closing_salutation: "Sincerely," }) };
  if (s.includes("You improve a resume")) {
    const fields = JSON.parse(userText(r).split("FIELDS:\n")[1]!);
    return { content: JSON.stringify({ items: fields.slice(0, 1).map((f: any) => ({ section_code: f.section_code, field_code: f.field_code, section_index: f.section_index, existing_text: f.text, new_text: "<ul><li>Maintained the billing service, cutting incidents by [X%].</li></ul>" })) }) };
  }
  return null;
}
beforeEach(() => { mock.handler = handler; });
// The OTP endpoint is rate limited per IP: share one user where counts don't matter.
let shared: Awaited<ReturnType<typeof signedIn>> | null = null;
const user = async () => (shared ??= await signedIn());

describe("AI flows (mock model)", () => {
  test("upload → extract stream with the §3.2 event vocabulary", async () => {
    const { c } = await user();
    const docx = await resumeToDocx(sample());
    const up = await upload(app, c.cookie, "/api/resume/upload-file", new File([new Uint8Array(docx)], "Jessica Pearson.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));
    assert.equal(up.status, 200); assert.equal(up.data.status, "completed");
    assert.equal((await c.get(`/api/resume/upload-status?upload_id=${up.data.upload_id}`)).content.status, "completed");
    const { resume_id } = await c.post("/api/resume/save", { upload_id: up.data.upload_id, created_from: "upload_resume" });
    const rec = await c.get(`/api/resume/find?resume_id=${resume_id}`);
    assert.equal(rec.pending_task.intent, "extract");
    const res = await c.req("POST", "/api/resume/generate/stream", { resume_id });
    const ev = await sseEvents(res.res);
    const types = ev.map((e) => e.type);
    assert.equal(ev[0].message, "Reading your resume...");
    for (const t of ["status", "date-format", "section", "partial", "done"]) assert.ok(types.includes(t), t);
    const done = ev.find((e) => e.type === "done");
    assert.equal(done.data_json.resume["work-experience-from-date_0"], "2019-03-15");
    assert.equal(done.data_json.resume["work-experience-to-date_0"], "present");
    assert.equal(done.data_json.resume["personal-information-linkedin-url_0"], "linkedin.com/in/jessicapearson");
    assert.ok(done.data_json.sectionsOrder.some((s: any) => s.name === "Languages"));
    const after = await c.get(`/api/resume/find?resume_id=${resume_id}`);
    assert.equal(after.task_status, "completed"); assert.equal(after.pending_task, null);
  });
  test("upload validation messages", async () => {
    const { c } = await user();
    assert.equal((await upload(app, c.cookie, "/api/resume/upload-file", new File([""], "a.pdf"))).data.error, "The selected file is empty. Please upload a valid file.");
    assert.equal((await upload(app, c.cookie, "/api/resume/upload-file", new File(["x"], "a.png"))).data.error, "Please upload .pdf or .docx file formats only.");
    assert.equal((await upload(app, c.cookie, "/api/resume/upload-file", new File([new Uint8Array(2.1 * 1024 * 1024)], "a.pdf"))).data.error, "Please upload a file smaller than 2MB.");
  });
  test("tailor to JD rewords, adds confirmed skills, reverts invented numbers, never touches the source", async () => {
    const { c } = await user();
    const { resume_id: src } = await c.post("/api/resume/save", { data_json: sample(), template_id: 9 });
    const jd = "Staff Frontend Engineer\nWe need React, TypeScript and GraphQL experience.";
    const skills = await c.post("/api/resume/extract-jd-skills", { job_description: jd, resume_id: src });
    assert.equal(skills.role_title, "Frontend Engineer");
    assert.deepEqual(skills.most_important.map((s: any) => [s.skill, s.matched]), [["React", true], ["TypeScript", true], ["GraphQL", false]]);
    const { resume_id: target } = await c.post("/api/resume/tailor", { source_resume_id: src, job_description: jd, user_selected_skills: ["GraphQL"], include_measurable_results: true });
    const ev = await sseEvents((await c.req("POST", "/api/resume/generate/stream", { resume_id: target })).res);
    for (const t of ["jd-analysis", "evidence-map", "section", "score", "review", "verifying", "repair_round", "done"]) assert.ok(ev.some((e) => e.type === t), t);
    const done = ev.find((e) => e.type === "done");
    assert.ok(done.qualityWarnings.some((w: string) => w.includes("introduced numbers")));
    const t = await c.get(`/api/resume/find?resume_id=${target}`);
    assert.ok(t.data_json.resume["work-experience-description_0"].includes("Architected"));
    assert.equal(t.data_json.resume["work-experience-description_1"], sample().resume["work-experience-description_1"], "invented numbers reverted");
    assert.ok(Object.entries(t.data_json.resume).some(([k, v]) => k.startsWith("skill-values_") && (v as string[]).includes("GraphQL")));
    assert.equal(t.data_json.resume["personal-information-headline_0"], "Senior React Software Engineer");
    assert.equal(t.template_code, "executive", "style copied from source");
    const s = await c.get(`/api/resume/find?resume_id=${src}`);
    assert.deepEqual(s.data_json.resume, sample().resume, "original untouched");
    assert.ok(done.changes.length >= 2);
  });
  test("verifier flags invented numbers only", () => {
    assert.equal(verifyRewrite("<li>Led 6 engineers</li>", "<li>Directed 6 engineers</li>", ""), null);
    assert.match(verifyRewrite("<li>Led engineers</li>", "<li>Led 12 engineers</li>", "")!, /introduced numbers/);
  });
  test("translate creates a copy and translates values and section titles", async () => {
    const { c } = await user();
    const { resume_id: src } = await c.post("/api/resume/save", { data_json: sample(), name: "Jess" });
    const { resume_id } = await c.post("/api/resume/translate", { resume_id: src, language: "Spanish" });
    const ev = await sseEvents((await c.req("POST", "/api/resume/generate/stream", { resume_id })).res);
    assert.ok(ev.some((e) => e.type === "section" && e.action === "translated"));
    const t = await c.get(`/api/resume/find?resume_id=${resume_id}`);
    assert.equal(t.language, "Spanish"); assert.equal(t.name, "Jess_Spanish");
    assert.equal(t.data_json.resume["personal-information-first-name_0"], "Jessica");
    assert.ok(t.data_json.resume["work-experience-job-title_0"].startsWith("ES:"));
    assert.equal(t.data_json.resume["personal-information-email_0"], "jessica@example.com");
    assert.ok(t.data_json.sectionsOrder.find((s: any) => s.code === "education").name.startsWith("ES "));
  });
  test("build from profile requires completeness ≥ 70", async () => {
    const { c, userId } = await signedIn();
    assert.equal((await c.req("POST", "/api/resume/tailor", { from_profile: true })).data.code, "profile_incomplete");
    const P = "user-profile";
    const data: Record<string, any> = {};
    for (const [f, v] of Object.entries({ "first-name": "Ana", "last-name": "Diaz", "phone-number": "+34 600", email: "ana@x.com", "job-title": "Designer", "experience-level": "Senior", "linkedin-url": "https://linkedin.com/in/ana", city: "Madrid", country: "Spain" })) data[`${P}-personal-information-${f}_0`] = v;
    for (const [f, v] of Object.entries({ "job-title": "Designer", "company-name": "Studio", "from-date": "2020-01-15", "to-date": "present", description: "<ul><li>Designed apps</li></ul>", city: "Madrid" })) data[`${P}-work-experience-${f}_0`] = v;
    for (const [f, v] of Object.entries({ "institution-name": "UCM", degree: "BA", "field-of-study": "Design", "from-date": "2015", "to-date": "2019" })) data[`${P}-education-${f}_0`] = v;
    data[`${P}-skill-category_0`] = "Design"; data[`${P}-skill-values_0`] = ["Figma"];
    saveProfile(userId, { sections: [], sectionsCount: {}, data });
    assert.equal(profileCompleteness({ sections: [], sectionsCount: {}, data }), 100);
    const { resume_id } = await c.post("/api/resume/tailor", { from_profile: true });
    const ev = await sseEvents((await c.req("POST", "/api/resume/generate/stream", { resume_id })).res);
    const done = ev.find((e) => e.type === "done");
    assert.equal(done.data_json.resume["personal-information-headline_0"], "Designer");
    assert.equal(done.data_json.resume["work-experience-company-name_0"], "Studio");
    const r = pub.createResumeFromProfile(userId);
    assert.ok(pub.getResume(userId, r.resumeId)!.text.includes("Studio"));
  });
  test("LinkedIn import from pasted profile text", async () => {
    const { c } = await user();
    assert.equal((await c.req("POST", "/api/resume/linkedin-import", { text: "short" })).status, 400);
    const { resume_id } = await c.post("/api/resume/linkedin-import", { text: RESUME_TEXT });
    const ev = await sseEvents((await c.req("POST", "/api/resume/generate/stream", { resume_id })).res);
    assert.ok(ev.some((e) => e.type === "done"));
    const r = await c.get(`/api/resume/find?resume_id=${resume_id}`);
    assert.equal(r.created_from, "linkedin_profile");
    assert.ok(mock.calls.at(-1)!.messages.some((m: any) => String(m.content).includes("LinkedIn profile export")));
  });
  test("AI writer returns options and enforces the skills guard", async () => {
    const { c } = await user();
    const d = sample();
    const { resume_id } = await c.post("/api/resume/save", { data_json: d });
    const r = await c.post("/api/resume/write-description", { resume_id, field_key: "work-experience-description_0", user_given_instructions: "Focus on leadership" });
    assert.equal(r.options.length, 3); assert.equal(r.options[2], "<p>Option C plain</p>");
    assert.ok(userText(mock.calls.at(-1)).includes("Tech Solutions Corp."));
    const empty = { ...d, resume: Object.fromEntries(Object.entries(d.resume).filter(([k]) => !k.startsWith("skill-"))) };
    const g = await c.req("POST", "/api/resume/write-description", { data_json: empty, field_key: "summary-profile_0" });
    assert.equal(g.data.error, "Fill in Skills to generate summary.");
  });
  test("fix with AI: rewrite items and deterministic reverse-chronological fix", async () => {
    const { c } = await user();
    const d = sample();
    const r = await c.post("/api/resume/fix-with-ai", { subheading: "measurable_results", data: { section_code: "work-experience", field_code: "description", section_index: 1, current_suggestion: "Add numbers" }, resume_data_json: d });
    assert.equal(r.data[0].section_index, 1); assert.ok(r.data[0].new_text.includes("[X%]"));
    const swapped = { ...d, resume: { ...d.resume, "work-experience-from-date_0": "2015-06-15", "work-experience-to-date_0": "2019-02-15", "work-experience-from-date_1": "2019-03-15", "work-experience-to-date_1": "present" } };
    const fixed = await c.post("/api/resume/fix-with-ai", { subheading: "reverse_chronological_order", data: {}, resume_data_json: swapped });
    assert.equal(fixed.data.resume.resume["work-experience-to-date_0"], "present");
    assert.equal(sortWorkExperience(swapped as any).resume["work-experience-company-name_0"], "Webly");
  });
  test("cover letter: create from resume + JD, generate, extract, analyze, AI write", async () => {
    const { c } = await signedIn();
    const { resume_id } = await c.post("/api/resume/save", { data_json: sample() });
    const { cover_letter_id } = await c.post("/api/cover-letter/create", { template_id: 21, resume_id, job_description: "Frontend Engineer at Acme. React and TypeScript." });
    const ev = await sseEvents((await c.req("POST", "/api/cover-letter/generate/stream", { cover_letter_id })).res);
    const done = ev.find((e) => e.type === "done");
    assert.equal(done.message, "Cover letter generated successfully");
    assert.equal(done.data_json.coverLetter["user-information-name_0"], "Jessica Pearson");
    assert.equal(done.data_json.coverLetter["letter-main-content_0"], "<p>At Tech Solutions I led 6 engineers.</p><p>I built a design system.</p>");
    assert.equal(done.data_json.coverLetter.greeting_0, "Dear Hiring Manager,");
    const a = await c.post("/api/cover-letter/analyze", { cover_letter_id });
    assert.equal(a.display_score, 82);
    assert.ok(!a.ats_keywords.includes("Cobol"), "keywords must appear in the letter");
    const w = await c.post("/api/cover-letter/write", { cover_letter_id, field: "opening-text_0" });
    assert.ok(w.options.length >= 1);
    // extraction from an uploaded cover letter
    const docx = await resumeToDocx({ ...sample(), resume: { "summary-profile_0": "<p>Dear Team, I would love to join your company as an engineer. I bring years of experience.</p>" } } as any);
    const up = await upload(app, c.cookie, "/api/resume/upload-file", new File([new Uint8Array(docx)], "letter.docx"));
    const { cover_letter_id: cl2 } = await c.post("/api/cover-letter/create", { template_id: 21, upload_id: up.data.upload_id, job_description: "x".repeat(20) });
    const ev2 = await sseEvents((await c.req("POST", "/api/cover-letter/generate/stream", { cover_letter_id: cl2 })).res);
    assert.equal(ev2.find((e) => e.type === "done").message, "Cover letter extracted successfully");
    const list = await c.get("/api/cover-letter/list");
    assert.equal(list.total_count, 2);
    const { cover_letter_id: dup } = await c.post(`/api/cover-letter/duplicate?cover_letter_id=${cover_letter_id}`, { name: "Dup" });
    assert.equal((await c.get(`/api/cover-letter/find?cover_letter_id=${dup}`)).name, "Dup");
    await c.post(`/api/cover-letter/delete?cover_letter_id=${dup}`);
  });
  test("resignation letter generation and CRUD", async () => {
    const { c } = await user();
    assert.equal((await c.req("POST", "/api/resignation-letter/extract-resignation-letter", { industry_code: "", job_title: "Nurse", leaving_reason: "Retirement" })).status, 400);
    const { data } = await c.post("/api/resignation-letter/extract-resignation-letter", { industry_code: "Healthcare", job_title: "Nurse", leaving_reason: "Retirement" });
    assert.equal(data["resignation-statement_0"], "<p>I resign.</p>");
    const { resignation_letter_id } = await c.post("/api/resignation-letter/create", { template_id: 42, job_title: "Nurse", industry_code: "Healthcare", leaving_reason: "Retirement", data_json: { resignationLetter: data } });
    const r = await c.get(`/api/resignation-letter/find?resignation_letter_id=${resignation_letter_id}`);
    assert.equal(r.template_code, "classic-resignation-letter");
    assert.equal(r.data_json.resignationLetterSectionsOrder.length, 11);
    await c.post(`/api/resignation-letter/update?resignation_letter_id=${resignation_letter_id}`, { name: "Leaving" });
    assert.equal((await c.get("/api/resignation-letter/list")).resignation_letters[0].name, "Leaving");
  });
  test("public.ts: tailorResumeToJob, generateCoverLetter, listings", async () => {
    const { c, userId } = await signedIn();
    const { resume_id } = await c.post("/api/resume/save", { data_json: sample() });
    const t = await pub.tailorResumeToJob(userId, { baseResumeId: resume_id, job: { title: "Frontend Engineer", company: "Acme", description: "React, TypeScript, GraphQL." } });
    assert.ok(t.resumeId !== resume_id); assert.ok(t.changes.length > 0);
    assert.equal(pub.getResume(userId, t.resumeId)!.company_name, "Acme");
    assert.equal(pub.listResumes(userId).length, 2);
    const again = await pub.tailorResumeToJob(userId, { job: { title: "Frontend Engineer", company: "Globex", description: "React, TypeScript." } });
    assert.ok(!pub.getResume(userId, again.resumeId)!.name.includes("Acme"), "the next job starts from the original, not from Acme's copy");
    assert.equal(pub.getResume(userId, "nope"), null);
    const cl = await pub.generateCoverLetter(userId, { resumeId: resume_id, job: { title: "Frontend Engineer", company: "Acme", description: "React role" } });
    assert.ok(cl.text.includes("I am excited to apply."));
    assert.equal(pub.listCoverLetters(userId).length, 1);
    assert.throws(() => pub.createResumeFromProfile(userId), /Complete your profile/);
  });
});
