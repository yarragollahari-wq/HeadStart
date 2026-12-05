/** Resume HTTP API (spec 03 §4.1–4.6). Paths keep the original names under /api/resume/*. */
import type { Hono, Context } from "hono";
import { z } from "zod";
import { requireUser } from "../../lib/auth.ts";
import { body, badRequest, notFound, ApiError, rateLimit } from "../../lib/http.ts";
import { sse } from "../../lib/sse.ts";
import { get, insert, now, run, json, update } from "../../lib/db.ts";
import { newId, randomToken, appUrl } from "../../lib/util.ts";
import { saveFile, fileUrl } from "../../lib/files.ts";
import { getProfile, profileToText } from "../../lib/profile.ts";
import { createResume, findResume, updateResume, deleteResume, duplicateResume, listResumeRows, toRecord, resumeDisplayName, docPrefs, getUpload } from "./repo.ts";
import { createUpload, uploadText, runTask, createTarget, assertProfileReady, resumePdfBytes, recordDownload, resumeHtml, linkToTracker, type Task } from "./service.ts";
import { extractJdSkills, profileCompleteness, writeDescription, fixWithAi, categorizeSkills } from "./ai.ts";
import { analyzeResume } from "./analyzer.ts";
import { resumeToDocx } from "./docx.ts";
import { runAtsCheck } from "./shared/ats-checker.ts";
import { FORM_SECTIONS, normalizeResumeData, resumeToText, emptyResumeData, type ResumeData } from "./shared/sections.ts";
import { RESUME_TEMPLATES, DOCX_TEMPLATES } from "./shared/templates.ts";
import { LANGUAGES, FONTS, SWATCHES, EXPERIENCES, INDUSTRIES, JD_MIN, DATE_FORMATS } from "./shared/constants.ts";
import { fileSafe } from "./shared/naming.ts";

const id = (c: Context, k = "resume_id") => { const v = c.req.query(k) ?? c.req.param("id"); if (!v) throw badRequest(`${k} is required`); return v; };
const any = z.record(z.string(), z.any());
const jdSchema = z.string().trim().min(JD_MIN, "* Please enter a valid job description (minimum 10 characters)");
/** List item: the record minus the heavy report. */
const listItem = (r: ReturnType<typeof toRecord>) => { const { new_analysis_json, analysis_json, ...rest } = r; return { ...rest, has_analysis: !!new_analysis_json, score: r.score ?? (new_analysis_json as any)?.score ?? null }; };
const disposition = (name: string, ext: string) => `attachment; filename="${encodeURIComponent(fileSafe(name))}.${ext}"; filename*=UTF-8''${encodeURIComponent(fileSafe(name))}.${ext}`;

export function mountResumeRoutes(app: Hono) {
  /* ------------------------------------------------ catalog ------------------------------------------------ */
  app.get("/api/resume/templates", (c) => c.json({ templates: RESUME_TEMPLATES }));
  app.get("/api/resume/form", (c) => c.json({ sections: FORM_SECTIONS }));
  app.get("/api/resume/configs", (c) => c.json({ industries: INDUSTRIES.map((name, i) => ({ id: i + 1, code: name, name })), experiences: EXPERIENCES, languages: LANGUAGES, fonts: FONTS, swatches: SWATCHES, date_formats: DATE_FORMATS, docx_templates: DOCX_TEMPLATES }));
  app.get("/api/resume/preferences", (c) => c.json(docPrefs(requireUser(c).id)));

  /* ------------------------------------------------ CRUD ------------------------------------------------ */
  app.get("/api/resume/list", (c) => {
    const u = requireUser(c);
    const page = Math.max(1, Number(c.req.query("page") ?? 1)); const size = Math.min(100, Math.max(1, Number(c.req.query("page_size") ?? 24)));
    const { rows, total } = listResumeRows(u.id, page, size);
    return c.json({ resumes: rows.map((r) => listItem(toRecord(r))), total_count: total, page, page_size: size });
  });
  app.get("/api/resume/list-compact", (c) => {
    const u = requireUser(c);
    const { rows } = listResumeRows(u.id, 1, 200);
    return c.json({ resumes: rows.map((r) => ({ id: r.id, name: r.name, template_code: r.template_code, last_updated_date: r.last_updated_date, score: json(r.score, null) })) });
  });
  app.post("/api/resume/save", async (c) => {
    const u = requireUser(c);
    const b = await body(c, any);
    let data = b.data_json as Partial<ResumeData> | null | undefined;
    if (!data?.resume && (b.job_title || b.skills)) {
      data = emptyResumeData();
      if (b.job_title) data.resume!["personal-information-headline_0"] = b.job_title;
      if (b.skills) { data.resume!["skill-values_0"] = String(b.skills).split(",").map((s: string) => s.trim()).filter(Boolean); data.resume!["skill-category_0"] = "Skills"; data.resume!["skill-show-category"] = true; }
    }
    const pending = b.pending_task ?? (b.upload_id && !data?.resume ? { intent: "extract", upload_id: b.upload_id, job_id: b.job_id ?? null } : undefined);
    if (b.upload_id) uploadText(u.id, b.upload_id);
    const resumeId = createResume(u.id, { ...b, data_json: data ?? undefined, pending_task: pending, task_status: pending ? "pending" : undefined, is_pdf_uploaded: b.is_pdf_uploaded ?? !!b.upload_id });
    // Built for a tracked job (?tracker_job_id=): link it now; pending tasks link when they finish.
    if (b.job_id && !pending) await linkToTracker(u.id, b.job_id, "resume", resumeId);
    return c.json({ resume_id: resumeId });
  });
  app.get("/api/resume/find", (c) => c.json(findResume(requireUser(c).id, id(c))));
  app.post("/api/resume/update", async (c) => {
    const u = requireUser(c);
    const b = await body(c, any);
    return c.json(updateResume(u.id, id(c), b));
  });
  // sendBeacon on unload sends text/plain: release the edit lock.
  app.post("/api/resume/release", async (c) => {
    const u = requireUser(c); let b: any = {};
    try { b = JSON.parse(await c.req.text()); } catch { /* empty */ }
    const r = get<any>("SELECT edit_session_id FROM resumes WHERE id=? AND user_id=?", id(c), u.id);
    if (r && b.edit_session_id && r.edit_session_id === b.edit_session_id) run("UPDATE resumes SET edit_session_id=NULL WHERE id=?", id(c));
    return c.json({ ok: true });
  });
  app.post("/api/resume/delete", (c) => { deleteResume(requireUser(c).id, id(c)); return c.json({ message: "Resume deleted successfully" }); });
  app.post("/api/resume/duplicate", async (c) => {
    const u = requireUser(c); const b = await body(c, z.object({ name: z.string().max(512).optional() }));
    return c.json({ resume_id: duplicateResume(u.id, id(c), b.name) });
  });
  app.get("/api/resume/get-language", (c) => c.json({ language: findResume(requireUser(c).id, id(c)).language }));
  app.post("/api/resume/save-analysis", async (c) => {
    const u = requireUser(c); const b = await body(c, z.object({ new_analysis_json: any.nullable(), language: z.string().optional() }));
    findResume(u.id, id(c));
    update("resumes", { id: id(c), user_id: u.id }, { new_analysis_json: b.new_analysis_json, score: b.new_analysis_json?.score ?? null, ...(b.language ? { language: b.language } : {}) });
    return c.json({ ok: true });
  });

  /* ------------------------------------------------ uploads ------------------------------------------------ */
  app.post("/api/resume/upload-file", async (c) => {
    const u = requireUser(c); const form = await c.req.parseBody();
    const up = await createUpload(u.id, form.file);
    return c.json({ upload_id: up.id, status: up.status, file_name: up.file_name, remarks: up.remarks });
  });
  app.get("/api/resume/upload-status", (c) => {
    const u = requireUser(c); const up = getUpload(u.id, id(c, "upload_id"));
    if (!up) throw notFound("Upload");
    return c.json({ content: { status: up.status, remarks: up.remarks, file_name: up.file_name } });
  });
  app.post("/api/resume/upload-text", async (c) => {
    const u = requireUser(c); const form = await c.req.parseBody();
    const up = await createUpload(u.id, form.file);
    if (up.status !== "completed" || !up.text?.trim()) throw new ApiError(422, "We couldn't process your file. Please try uploading a different file.", { code: "upload_failed" });
    return c.json({ text: up.text, upload_id: up.id });
  });
  app.post("/api/resume/image-upload", async (c) => {
    const u = requireUser(c);
    const b = await body(c, z.object({ base64Image: z.string(), fileName: z.string().default("photo.png"), fileType: z.string().default("image/png") }));
    const m = b.base64Image.match(/^data:(image\/(png|jpe?g|webp));base64,(.+)$/);
    if (!m) throw badRequest("Upload a PNG, JPG or WEBP image");
    const f = saveFile(u.id, "public_resume_image", b.fileName, m[1]!, new Uint8Array(Buffer.from(m[3]!, "base64")), 3 * 1024 * 1024);
    return c.json({ success: true, url: fileUrl(f.id) });
  });

  /* ------------------------------------------------ generation ------------------------------------------------ */
  const stream = (c: Context, userId: string, targetId: string, task: Task) => sse(c, async (send, signal) => { await runTask(userId, targetId, task, send, signal).catch(() => {}); });
  const genBody = z.object({ job_description: z.string().optional().nullable(), user_selected_skills: z.array(z.string()).optional(), include_measurable_results: z.boolean().optional(), language: z.string().optional().nullable(), job_id: z.string().optional().nullable() });
  app.post("/api/resume/generate/stream", async (c) => {
    const u = requireUser(c); const b = await body(c, z.object({ resume_id: z.string() }));
    const r = findResume(u.id, b.resume_id);
    if (!r.pending_task) throw badRequest("Nothing to generate for this resume", "no_task");
    return stream(c, u.id, r.id, r.pending_task as Task);
  });
  app.post("/api/resume/extract", async (c) => {
    const u = requireUser(c); const b = await body(c, z.object({ upload_id: z.string(), resume_id: z.string() }));
    return stream(c, u.id, b.resume_id, { intent: "extract", upload_id: b.upload_id });
  });
  app.post("/api/resume/extract/abandon", async (c) => {
    const u = requireUser(c); const b = await body(c, z.object({ resume_id: z.string() }));
    update("resumes", { id: b.resume_id, user_id: u.id }, { task_status: "failed" });
    return c.json({ ok: true });
  });
  app.post("/api/resume/build/tailor-to-jd/stream", async (c) => {
    const u = requireUser(c); const b = await body(c, genBody.extend({ source_resume_id: z.string(), target_resume_id: z.string(), job_description: jdSchema }));
    findResume(u.id, b.source_resume_id);
    return stream(c, u.id, b.target_resume_id, { intent: "tailor", ...b });
  });
  app.post("/api/resume/tailor-to-jd/pdf/stream", async (c) => {
    const u = requireUser(c); const b = await body(c, genBody.extend({ upload_id: z.string(), target_resume_id: z.string(), job_description: jdSchema }));
    return stream(c, u.id, b.target_resume_id, { intent: "tailor-upload", ...b });
  });
  app.post("/api/resume/build/from-profile/stream", async (c) => {
    const u = requireUser(c); const b = await body(c, genBody.extend({ target_resume_id: z.string() }));
    assertProfileReady(u.id);
    return stream(c, u.id, b.target_resume_id, { intent: "profile", ...b });
  });
  app.post("/api/resume/translate/stream", async (c) => {
    const u = requireUser(c); const b = await body(c, z.object({ source_resume_id: z.string(), target_resume_id: z.string(), target_language: z.string() }));
    return stream(c, u.id, b.target_resume_id, { intent: "translate", ...b });
  });
  /** Create the target resume for a task; the builder then opens it and runs /generate/stream. */
  app.post("/api/resume/tailor", async (c) => {
    const u = requireUser(c);
    const b = await body(c, genBody.extend({ source_resume_id: z.string().optional().nullable(), upload_id: z.string().optional().nullable(), from_profile: z.boolean().optional(), job_description: z.string().optional().nullable(), created_from: z.string().optional(), chat_id: z.string().optional().nullable(), job_title: z.string().optional().nullable(), company_name: z.string().optional().nullable(), name: z.string().optional() }));
    const jd = (b.job_description ?? "").trim();
    let task: Task;
    if (b.from_profile) { assertProfileReady(u.id); task = { intent: "profile", job_description: jd || null, user_selected_skills: b.user_selected_skills, include_measurable_results: b.include_measurable_results, language: b.language, job_id: b.job_id }; }
    else {
      if (jd.length < JD_MIN) throw badRequest(jd ? "* Please enter a valid job description (minimum 10 characters)" : "* Job description is required", "jd_required");
      if (b.source_resume_id) { findResume(u.id, b.source_resume_id); task = { intent: "tailor", source_resume_id: b.source_resume_id, job_description: jd, user_selected_skills: b.user_selected_skills, include_measurable_results: b.include_measurable_results, language: b.language, job_id: b.job_id }; }
      else if (b.upload_id) { uploadText(u.id, b.upload_id); task = { intent: "tailor-upload", upload_id: b.upload_id, job_description: jd, user_selected_skills: b.user_selected_skills, include_measurable_results: b.include_measurable_results, language: b.language, job_id: b.job_id }; }
      else throw badRequest("Please select a resume or upload a resume", "resume_required");
    }
    const resumeId = createTarget(u.id, { sourceId: task.intent === "tailor" ? task.source_resume_id : null, created_from: b.created_from ?? (b.from_profile ? "user_profile" : "tailor_resume"), job_description: jd || null, job_title: b.job_title, company_name: b.company_name, language: b.language, task, chat_id: b.chat_id, job_id: b.job_id, name: b.name });
    if (task.intent !== "tailor") { const prefs = docPrefs(u.id); updateResume(u.id, resumeId, { template_id: prefs.templateId, selected_font_family: prefs.font }); }
    return c.json({ resume_id: resumeId });
  });
  app.post("/api/resume/translate", async (c) => {
    const u = requireUser(c); const b = await body(c, z.object({ resume_id: z.string(), language: z.string() }));
    const src = findResume(u.id, b.resume_id);
    if (src.language === b.language) throw badRequest("The resume is already in that language");
    const resumeId = createTarget(u.id, { sourceId: src.id, created_from: src.created_from, language: b.language, task: { intent: "translate", source_resume_id: src.id, target_language: b.language } });
    return c.json({ resume_id: resumeId });
  });
  app.post("/api/resume/linkedin-import", async (c) => {
    const u = requireUser(c);
    let task: Task;
    if ((c.req.header("content-type") ?? "").includes("multipart")) { const form = await c.req.parseBody(); const up = await createUpload(u.id, form.file); task = { intent: "linkedin", upload_id: up.id }; }
    else { const b = await body(c, z.object({ text: z.string().trim().min(80, "Paste your full LinkedIn profile text (at least a few lines).") })); task = { intent: "linkedin", text: b.text.slice(0, 60000) }; }
    const resumeId = createResume(u.id, { created_from: "linkedin_profile", pending_task: task, task_status: "pending" });
    return c.json({ resume_id: resumeId });
  });
  app.get("/api/resume/profile-completeness", (c) => c.json({ completeness: profileCompleteness(getProfile(requireUser(c).id)) }));
  app.post("/api/resume/extract-jd-skills", async (c) => {
    const u = requireUser(c);
    const b = await body(c, z.object({ job_description: jdSchema, resume_id: z.string().optional().nullable(), upload_id: z.string().optional().nullable() }));
    let source: string;
    if (b.resume_id) source = resumeToText(findResume(u.id, b.resume_id).data_json, { includeHidden: true });
    else if (b.upload_id) source = uploadText(u.id, b.upload_id).text;
    else { const doc = getProfile(u.id); if (!Object.keys(doc.data).length) throw new ApiError(404, "Your profile is not complete, please fill your profile", { code: "profile_incomplete" }); source = profileToText(doc); }
    return c.json(await extractJdSkills(u.id, b.job_description, source));
  });

  /* ------------------------------------------------ AI writer / fix ------------------------------------------------ */
  app.post("/api/resume/write-description", async (c) => {
    const u = requireUser(c);
    const b = await body(c, z.object({ resume_id: z.string().optional(), data_json: any.optional(), field_key: z.string(), section_name: z.string().optional(), user_given_instructions: z.string().max(2000).optional(), target_language: z.string().optional(), include_measurable_results: z.boolean().optional() }));
    const rec = b.resume_id ? findResume(u.id, b.resume_id) : null;
    const data = normalizeResumeData((b.data_json as any) ?? rec?.data_json ?? {});
    const isSummary = /^summary-/.test(b.field_key);
    const hasSkills = Object.entries(data.resume).some(([k, v]) => /^skill-(values|category)_\d+$/.test(k) && (Array.isArray(v) ? v.length : String(v ?? "").trim()));
    if ((isSummary || /^work-experience-/.test(b.field_key)) && !hasSkills) throw badRequest(isSummary ? "Fill in Skills to generate summary." : "Fill in Skills to generate description.", "skills_required");
    try {
      const options = await writeDescription(u.id, { resume: data, field_key: b.field_key, section_name: b.section_name, instructions: b.user_given_instructions, language: b.target_language ?? rec?.language, measurable: b.include_measurable_results ?? docPrefs(u.id).measurable, job_description: rec?.job_description, job_title: rec?.job_title });
      return c.json({ options });
    } catch (e: any) { if (e?.status === 400) throw badRequest(e.message); throw e; }
  });
  app.post("/api/resume/fix-with-ai", async (c) => {
    const u = requireUser(c);
    const b = await body(c, z.object({ subheading: z.string(), data: z.any(), resume_data_json: any, language: z.string().optional().nullable() }));
    try { return c.json({ data: await fixWithAi(u.id, { subheading: b.subheading, data: b.data, resume: normalizeResumeData(b.resume_data_json as any), language: b.language }) }); }
    catch (e: any) { if (e?.status === 400) throw badRequest(e.message); throw e; }
  });
  app.post("/api/resume/analyze/skill-category", async (c) => {
    const u = requireUser(c); const b = await body(c, z.object({ current_skills: any, new_skills: z.array(z.string()) }));
    return c.json({ data: await categorizeSkills(u.id, b.current_skills, b.new_skills) });
  });
  app.post("/api/resume/analyze", async (c) => {
    const u = requireUser(c);
    const b = await body(c, z.object({ resume_id: z.string(), resume_data_json: any.optional(), job_description: z.string().optional().nullable(), resume_language: z.string().optional().nullable() }));
    const rec = findResume(u.id, b.resume_id);
    const data = normalizeResumeData((b.resume_data_json as any) ?? rec.data_json);
    if (!resumeToText(data).trim()) throw badRequest("Please fill the resume details", "empty_resume");
    const jd = b.job_description !== undefined ? b.job_description : rec.job_description;
    const language = b.resume_language ?? rec.language;
    return sse(c, async (send) => {
      await send({ message_type: "status_update", message: "Analyzing your resume..." });
      const report = await analyzeResume(u.id, data, { jobDescription: jd, language, onBlock: (blk) => send({ message_type: "report_content", message: blk }) });
      update("resumes", { id: rec.id, user_id: u.id }, { new_analysis_json: report, score: report.score, data_json: { ...data, not_analyzed_changes: { sections_added: [], sections_removed: [], sections_data_updates: [], fix_with_ai_changes: [], is_job_description_updated: false } }, ...(b.resume_language ? { language: b.resume_language } : {}) });
      await send({ message_type: "score", message: report.score });
      if (report.skill_category_suggestions) await send({ message_type: "skill_category_suggestions", message: report.skill_category_suggestions });
      await send({ message_type: "status_update", message: "Analysis completed" });
    });
  });
  /** In-app ATS checker (42 checks): upload + optional JD → deterministic report. */
  app.post("/api/resume/ats-check", async (c) => {
    const u = requireUser(c); const form = await c.req.parseBody();
    const up = await createUpload(u.id, form.file);
    const jd = typeof form.job_description === "string" ? form.job_description : "";
    const result = runAtsCheck({ text: up.text ?? "", fileName: up.file_name, fileSize: up.size, mime: up.mime, pages: up.pages, producer: up.producer, jobDescription: jd, maxBytes: 2 * 1024 * 1024 });
    return c.json({ upload_id: up.id, result });
  });

  /* ------------------------------------------------ download & share ------------------------------------------------ */
  app.get("/api/resume/download", async (c) => {
    const u = requireUser(c); const rid = id(c);
    try {
      const { bytes, name } = await resumePdfBytes(u.id, rid, c.req.query("selected_size"));
      recordDownload("resumes", u.id, rid, true);
      return new Response(Buffer.from(bytes), { headers: { "content-type": "application/pdf", "content-disposition": disposition(c.req.query("resume_name") || name, "pdf") } });
    } catch (e: any) { recordDownload("resumes", u.id, rid, false, e?.message); throw e; }
  });
  app.post("/api/resume/download/word", async (c) => {
    const u = requireUser(c); const rid = id(c); const rec = findResume(u.id, rid);
    const b = await body(c, z.object({ json_string: any.optional() }));
    const data = b.json_string ? normalizeResumeData(b.json_string as any) : rec.data_json;
    const bytes = await resumeToDocx(data, { dateFormat: c.req.query("date_format") ?? rec.selected_date_format, language: c.req.query("resume_language") ?? rec.language });
    recordDownload("resumes", u.id, rid, true, "docx");
    return new Response(Buffer.from(bytes), { headers: { "content-type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "content-disposition": disposition(c.req.query("resume_name") || resumeDisplayName(u.id, rec), "docx") } });
  });
  app.get("/api/resume/html", (c) => c.html(resumeHtml(findResume(requireUser(c).id, id(c)), "preview")));
  const shareUrl = (slug: string) => `${appUrl()}/resume/${slug}`;
  app.post("/api/resume/share", async (c) => {
    const u = requireUser(c); const b = await body(c, z.object({ resume_id: z.string() }));
    findResume(u.id, b.resume_id);
    let s = get<{ slug: string }>("SELECT slug FROM resume_shares WHERE resume_id=?", b.resume_id);
    if (!s) { s = { slug: randomToken(9) }; insert("resume_shares", { slug: s.slug, resume_id: b.resume_id, user_id: u.id, created_at: now() }); }
    return c.json({ share_url: shareUrl(s.slug), slug: s.slug });
  });
  app.get("/api/resume/share", (c) => {
    const u = requireUser(c); const s = get<{ slug: string }>("SELECT slug FROM resume_shares WHERE resume_id=? AND user_id=?", id(c), u.id);
    return c.json({ share_url: s ? shareUrl(s.slug) : null, slug: s?.slug ?? null });
  });
  app.delete("/api/resume/share", (c) => { const u = requireUser(c); run("DELETE FROM resume_shares WHERE resume_id=? AND user_id=?", id(c), u.id); return c.json({ ok: true }); });
  /** Public share view: the rendered data of a shared resume (or your own resume by id). */
  app.get("/api/resume/shared/:slug", (c) => {
    const slug = c.req.param("slug");
    const s = get<{ resume_id: string; user_id: string }>("SELECT resume_id, user_id FROM resume_shares WHERE slug=?", slug);
    const me = c.get("auth")?.user;
    let rec;
    if (s) { rec = findResume(s.user_id, s.resume_id); run("UPDATE resume_shares SET views=views+1 WHERE slug=?", slug); }
    else if (me) rec = findResume(me.id, slug);
    else throw notFound("Resume");
    return c.json({ id: rec.id, name: resumeDisplayName(rec.user_id, rec), template_code: rec.template_code, data_json: rec.data_json, selected_color: rec.selected_color, selected_font_family: rec.selected_font_family, compact_level: rec.compact_level, selected_date_format: rec.selected_date_format, selected_size: rec.selected_size, settings_json: rec.settings_json, language: rec.language, owner: !!me && me.id === rec.user_id });
  });
  app.get("/api/resume/shared/:slug/pdf", async (c) => {
    const s = get<{ resume_id: string; user_id: string }>("SELECT resume_id, user_id FROM resume_shares WHERE slug=?", c.req.param("slug"));
    if (!s) throw notFound("Resume");
    const { bytes, name } = await resumePdfBytes(s.user_id, s.resume_id);
    return new Response(Buffer.from(bytes), { headers: { "content-type": "application/pdf", "content-disposition": disposition(name, "pdf") } });
  });

  /* ------------------------------------------------ anonymous ATS scan ------------------------------------------------ */
  const anonLimit = rateLimit({ limit: 20, windowMs: 60 * 60_000, key: (c) => c.req.header("x-forwarded-for") ?? "local" });
  app.post("/api/anonymous-scan", anonLimit, async (c) => {
    let text = "", fileName: string | null = null, size: number | null = null, mime: string | null = null, pages: number | null = null, producer: string | null = null, uploadId: string | null = null, jd = "";
    if ((c.req.header("content-type") ?? "").includes("multipart")) {
      const form = await c.req.parseBody();
      jd = typeof form.job_description === "string" ? form.job_description : "";
      if (form.file instanceof File) { const up = await createUpload(null, form.file, "anon_resume_upload", 8 * 1024 * 1024); text = up.text ?? ""; fileName = up.file_name; size = up.size; mime = up.mime; pages = up.pages ?? null; producer = up.producer ?? null; uploadId = up.id; }
      else if (typeof form.text === "string") text = form.text;
    } else { const b = await body(c, z.object({ text: z.string().min(1), job_description: z.string().optional() })); text = b.text; jd = b.job_description ?? ""; }
    if (!text.trim() && !fileName) throw badRequest("Upload a resume or paste its text");
    const result = runAtsCheck({ text, fileName, fileSize: size, mime, pages, producer, jobDescription: jd, maxBytes: 8 * 1024 * 1024 });
    const scanId = newId("scn");
    insert("anonymous_scans", { id: scanId, status: "completed", file_name: fileName, upload_id: uploadId, job_description: jd || null, text: text.slice(0, 60000), result, created_at: now() });
    return c.json({ scan_id: scanId, result });
  });
  app.get("/api/anonymous-scan/:id", (c) => {
    const s = get<any>("SELECT * FROM anonymous_scans WHERE id=?", c.req.param("id"));
    if (!s) throw notFound("Scan");
    return c.json({ status: s.status, resume_id: s.resume_id, upload_id: s.upload_id, file_name: s.file_name, job_description: s.job_description, result: json(s.result, null) });
  });
  app.patch("/api/anonymous-scan/:id", async (c) => {
    const u = requireUser(c); const b = await body(c, z.object({ resume_id: z.string() }));
    const s = get<any>("SELECT * FROM anonymous_scans WHERE id=?", c.req.param("id"));
    if (!s) throw notFound("Scan");
    if (s.user_id && s.user_id !== u.id) throw notFound("Scan");
    findResume(u.id, b.resume_id);
    update("anonymous_scans", { id: s.id }, { resume_id: b.resume_id, user_id: u.id });
    return c.json({ ok: true });
  });
  /** After sign-in: turn an anonymous scan into a resume (extracted from the scanned file/text) and link it. */
  app.post("/api/anonymous-scan/:id/claim", async (c) => {
    const u = requireUser(c);
    const s = get<any>("SELECT * FROM anonymous_scans WHERE id=?", c.req.param("id"));
    if (!s || (s.user_id && s.user_id !== u.id)) throw notFound("Scan");
    if (s.resume_id && get("SELECT 1 FROM resumes WHERE id=? AND user_id=?", s.resume_id, u.id)) return c.json({ resume_id: s.resume_id });
    if (s.upload_id) run("UPDATE document_uploads SET user_id=? WHERE id=? AND user_id IS NULL", u.id, s.upload_id);
    const resumeId = createResume(u.id, { created_from: "upload_resume", is_pdf_uploaded: true, job_description: s.job_description, upload_id: s.upload_id, pending_task: s.upload_id ? { intent: "extract", upload_id: s.upload_id } : { intent: "extract", text: s.text }, task_status: "pending" });
    update("anonymous_scans", { id: s.id }, { resume_id: resumeId, user_id: u.id });
    return c.json({ resume_id: resumeId });
  });
}
