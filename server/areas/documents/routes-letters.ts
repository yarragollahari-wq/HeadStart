/** Cover letter and resignation letter HTTP API (spec 03 §4.7, §4.8). */
import type { Hono, Context } from "hono";
import { z } from "zod";
import { structured, MODELS, assertAi } from "../../lib/ai/openrouter.ts";
import { requireUser } from "../../lib/auth.ts";
import { body, badRequest } from "../../lib/http.ts";
import { sse } from "../../lib/sse.ts";
import { update } from "../../lib/db.ts";
import { createCover, findCover, updateCover, listLetters, deleteLetter, coverRecord, createResignation, findResignation, updateResignation, resignationRecord, findResume } from "./repo.ts";
import { uploadText, recordDownload, coverHtml, resignationHtml, coverName, resignationName, linkToTracker } from "./service.ts";
import { generateCoverLetterMap, extractCoverLetterMap, analyzeCoverLetter, generateResignationMap } from "./ai.ts";
import { htmlToPdf } from "./pdf.ts";
import { COVER_TEMPLATES, RESIGNATION_TEMPLATES } from "./shared/templates.ts";
import { letterText, coverScoreMessage, paragraphs, longDate } from "./shared/letters.ts";
import { getProfile, P } from "../../lib/profile.ts";
import { LEAVING_REASONS, INDUSTRIES, RESIGNATION_JOB_TITLES, JD_MIN, clampScore, scoreColor } from "./shared/constants.ts";
import { fileSafe } from "./shared/naming.ts";
import { stripHtml } from "./shared/sections.ts";

const any = z.record(z.string(), z.any());
const q = (c: Context, k: string) => { const v = c.req.query(k); if (!v) throw badRequest(`${k} is required`); return v; };
const disposition = (name: string) => `attachment; filename="${encodeURIComponent(fileSafe(name))}.pdf"; filename*=UTF-8''${encodeURIComponent(fileSafe(name))}.pdf`;

const LetterWrite = z.object({ options: z.array(z.string()).min(1).max(4) });
async function writeLetterField(userId: string, o: { kind: "cover" | "resignation"; field: string; letter: string; jd?: string | null; instructions?: string; language?: string | null }) {
  assertAi();
  const { data } = await structured({ model: MODELS.writer, userId, usageKind: "documents.letter_write", schema: LetterWrite, schemaName: "letter_write", temperature: 0.7,
    messages: [{ role: "system", content: `Write the "${o.field.replace(/_0$/, "").replace(/-/g, " ")}" part of a ${o.kind === "cover" ? "cover letter" : "resignation letter"}. Return 3 distinct options, each 1-2 short paragraphs of plain text. Stay consistent with the rest of the letter. Never invent experience, employers, numbers or dates. Write in ${o.language || "US English"}.${o.instructions ? ` Follow these instructions: ${o.instructions}` : ""}` },
      { role: "user", content: `${o.jd ? `JOB DESCRIPTION:\n${o.jd.slice(0, 8000)}\n\n` : ""}CURRENT LETTER:\n${o.letter.slice(0, 10000)}` }] });
  return data.options.map((x) => paragraphs(x));
}

export function mountLetterRoutes(app: Hono) {
  /* ------------------------------------------------ cover letters ------------------------------------------------ */
  app.get("/api/cover-letter/templates", (c) => c.json({ templates: COVER_TEMPLATES }));
  app.get("/api/cover-letter/list", (c) => {
    const u = requireUser(c); const page = Math.max(1, Number(c.req.query("page") ?? 1)); const size = Math.min(100, Number(c.req.query("page_size") ?? 24));
    const { rows, total } = listLetters("cover_letters", u.id, page, size);
    return c.json({ cover_letters: rows.map(coverRecord), total_count: total });
  });
  app.get("/api/cover-letter/cover-letters-compact", (c) => {
    const u = requireUser(c); const { rows } = listLetters("cover_letters", u.id, 1, 200);
    return c.json({ cover_letters: rows.map((r) => ({ id: r.id, name: r.name, template_code: r.template_code, last_updated_date: r.last_updated_date })) });
  });
  app.post("/api/cover-letter/create", async (c) => {
    const u = requireUser(c); const b = await body(c, any);
    let pending = b.pending_task ?? null;
    if (!pending && (b.resume_id || b.resume_text) && b.job_description) pending = { intent: "generate", resume_id: b.resume_id ?? null, resume_text: b.resume_text ?? null, job_description: b.job_description, language: b.language ?? null, job_id: b.job_id ?? null };
    if (!pending && b.upload_id) { uploadText(u.id, b.upload_id); pending = { intent: "extract", upload_id: b.upload_id }; }
    if (b.resume_id && !b.selected_color) { try { const r = findResume(u.id, b.resume_id); b.selected_color ??= r.selected_color; b.selected_font_family ??= r.selected_font_family; b.language ??= r.language; } catch { /* resume gone */ } }
    // "Build from scratch": start with the user's contact details from their profile.
    if (!pending && !b.data_json?.coverLetter) {
      const doc = getProfile(u.id); const g = (f: string) => doc.data[`${P}-personal-information-${f}_0`] ?? "";
      const name = [g("first-name"), g("last-name")].filter(Boolean).join(" ");
      b.data_json = { coverLetter: Object.fromEntries(Object.entries({ "user-information-name_0": name, "user-information-email_0": g("email"), "user-information-phone-number_0": g("phone-number"), "user-information-job-title_0": g("job-title"), "user-information-linkedin-url_0": g("linkedin-url"), "user-information-address_0": [g("city"), g("country")].filter(Boolean).join(", "), date_0: longDate(), signature_0: name, "closing-salutation_0": "Sincerely," }).filter(([, v]) => v)) };
    }
    const id = createCover(u.id, { ...b, pending_task: pending });
    if (b.job_id && !pending?.job_id) await linkToTracker(u.id, b.job_id, "cover_letter", id);
    return c.json({ cover_letter_id: id });
  });
  app.get("/api/cover-letter/find", (c) => c.json(findCover(requireUser(c).id, q(c, "cover_letter_id"))));
  app.post("/api/cover-letter/update", async (c) => { const u = requireUser(c); return c.json(updateCover(u.id, q(c, "cover_letter_id"), await body(c, any))); });
  app.post("/api/cover-letter/delete", (c) => { deleteLetter("cover_letters", requireUser(c).id, q(c, "cover_letter_id")); return c.json({ message: "Cover letter deleted successfully" }); });
  app.post("/api/cover-letter/duplicate", async (c) => {
    const u = requireUser(c); const b = await body(c, z.object({ name: z.string().max(512).optional() }));
    const src = findCover(u.id, q(c, "cover_letter_id"));
    const { id: _i, user_id: _u, name, chat_id: _c, created_at: _a, last_updated_date: _l, pending_task: _p, ...rest } = src as any;
    return c.json({ cover_letter_id: createCover(u.id, { ...rest, name: b.name || `${name} (copy)` }) });
  });
  /** Runs the pending generation/extraction of a letter (set at create) and streams status + the result. */
  app.post("/api/cover-letter/generate/stream", async (c) => {
    const u = requireUser(c); const b = await body(c, z.object({ cover_letter_id: z.string(), resume_id: z.string().optional().nullable(), resume_text: z.string().optional().nullable(), job_description: z.string().optional().nullable(), language: z.string().optional().nullable() }));
    const rec = findCover(u.id, b.cover_letter_id);
    const task: any = rec.pending_task ?? { intent: "generate", resume_id: b.resume_id, resume_text: b.resume_text, job_description: b.job_description ?? rec.job_description, language: b.language ?? rec.language };
    return sse(c, async (send, signal) => {
      update("cover_letters", { id: rec.id, user_id: u.id }, { task_status: "in_progress", pending_task: null });
      try {
        let map: Record<string, any>;
        if (task.intent === "extract") {
          await send({ type: "status", message: "Reading your cover letter..." });
          map = await extractCoverLetterMap(u.id, uploadText(u.id, task.upload_id).text);
        } else {
          const jd = String(task.job_description ?? "").trim();
          if (jd.length < JD_MIN) throw badRequest("Job description is missing!", "jd_required");
          await send({ type: "status", message: "Reading your resume..." });
          const resume = task.resume_id ? findResume(u.id, task.resume_id).data_json : null;
          if (!resume && !task.resume_text) throw badRequest("Resume is missing!", "resume_required");
          await send({ type: "status", message: "Analyzing the job description..." });
          map = await generateCoverLetterMap(u.id, { resume, resumeText: task.resume_text, jobDescription: jd, language: task.language, signal });
          await send({ type: "status", message: "Writing your cover letter", milestone: true });
        }
        const merged = { ...rec.data_json.coverLetter, ...map };
        const saved = updateCover(u.id, rec.id, { data_json: { ...rec.data_json, coverLetter: merged }, task_status: "completed", ...(task.job_description ? { job_description: task.job_description } : {}), ...(task.resume_id ? { resume_id: task.resume_id } : {}) } as any);
        update("cover_letters", { id: rec.id, user_id: u.id }, { task_status: "completed" });
        await linkToTracker(u.id, task.job_id ?? rec.job_id, "cover_letter", rec.id);
        await send({ type: "done", data_json: saved.data_json, message: task.intent === "extract" ? "Cover letter extracted successfully" : "Cover letter generated successfully" });
      } catch (e: any) {
        update("cover_letters", { id: rec.id, user_id: u.id }, { task_status: "failed" });
        await send({ type: "error", message: e?.status && e.status < 500 ? e.message : task.intent === "extract" ? "Something went wrong while extracting cover letter" : "Something went wrong while generating cover letter", detail: e?.message });
      }
    });
  });
  app.post("/api/cover-letter/analyze", async (c) => {
    const u = requireUser(c); const b = await body(c, z.object({ cover_letter_id: z.string(), job_description: z.string().optional().nullable() }));
    const rec = findCover(u.id, b.cover_letter_id);
    const jd = (b.job_description ?? rec.job_description ?? "").trim();
    if (!jd) throw badRequest("Please add a job description to analyze your cover letter", "jd_required");
    const text = letterText(rec.data_json.coverLetter, rec.data_json.coverLetterSectionsOrder.filter((s) => !rec.data_json.coverLetterHiddenSections.some((h) => h.code === s.code)));
    if (!text.trim()) throw badRequest("Your cover letter is empty", "empty_letter");
    const a = await analyzeCoverLetter(u.id, text, jd);
    const score = clampScore(a.score * 10)!;
    const analysis = { ...a, display_score: score, message: coverScoreMessage(score) };
    updateCover(u.id, rec.id, { analysis_json: analysis, score: { score, message: coverScoreMessage(score), color_code: scoreColor(score) }, job_description: jd });
    return c.json(analysis);
  });
  app.post("/api/cover-letter/write", async (c) => {
    const u = requireUser(c); const b = await body(c, z.object({ cover_letter_id: z.string(), field: z.string(), instructions: z.string().max(2000).optional(), language: z.string().optional() }));
    const rec = findCover(u.id, b.cover_letter_id);
    return c.json({ options: await writeLetterField(u.id, { kind: "cover", field: b.field, letter: letterText(rec.data_json.coverLetter), jd: rec.job_description, instructions: b.instructions, language: b.language ?? rec.language }) });
  });
  app.get("/api/cover-letter/download", async (c) => {
    const u = requireUser(c); const id = q(c, "cover_letter_id"); const rec = findCover(u.id, id);
    const size = c.req.query("selected_size") || rec.selected_size;
    try {
      const bytes = await htmlToPdf(coverHtml({ ...rec, selected_size: size }), size);
      recordDownload("cover_letters", u.id, id, true);
      return new Response(Buffer.from(bytes), { headers: { "content-type": "application/pdf", "content-disposition": disposition(c.req.query("cover_letter_name") || coverName(u.id, rec)) } });
    } catch (e: any) { recordDownload("cover_letters", u.id, id, false, e?.message); throw e; }
  });
  app.get("/api/cover-letter/html", (c) => c.html(coverHtml(findCover(requireUser(c).id, q(c, "cover_letter_id")), "preview")));

  /* ------------------------------------------------ resignation letters ------------------------------------------------ */
  app.get("/api/resignation-letter/templates", (c) => c.json({ templates: RESIGNATION_TEMPLATES }));
  app.get("/api/resignation-letter/options", (c) => c.json({ industries: INDUSTRIES, job_titles: RESIGNATION_JOB_TITLES, leaving_reasons: LEAVING_REASONS }));
  app.get("/api/resignation-letter/list", (c) => {
    const u = requireUser(c); const page = Math.max(1, Number(c.req.query("page") ?? 1)); const size = Math.min(100, Number(c.req.query("page_size") ?? 24));
    const { rows, total } = listLetters("resignation_letters", u.id, page, size);
    return c.json({ resignation_letters: rows.map(resignationRecord), total_count: total });
  });
  app.post("/api/resignation-letter/extract-resignation-letter", async (c) => {
    const u = requireUser(c);
    const b = await body(c, z.object({ industry_code: z.string().trim().min(1, "All above fields are required"), job_title: z.string().trim().min(1, "All above fields are required").max(512), leaving_reason: z.string().trim().min(1, "All above fields are required") }));
    return c.json({ data: await generateResignationMap(u.id, { industry: b.industry_code, jobTitle: b.job_title, reason: b.leaving_reason }) });
  });
  app.post("/api/resignation-letter/create", async (c) => { const u = requireUser(c); return c.json({ resignation_letter_id: createResignation(u.id, await body(c, any)) }); });
  app.get("/api/resignation-letter/find", (c) => c.json(findResignation(requireUser(c).id, q(c, "resignation_letter_id"))));
  app.post("/api/resignation-letter/update", async (c) => { const u = requireUser(c); return c.json(updateResignation(u.id, q(c, "resignation_letter_id"), await body(c, any))); });
  app.post("/api/resignation-letter/delete", (c) => { deleteLetter("resignation_letters", requireUser(c).id, q(c, "resignation_letter_id")); return c.json({ message: "Resignation letter deleted successfully" }); });
  app.post("/api/resignation-letter/duplicate", async (c) => {
    const u = requireUser(c); const b = await body(c, z.object({ name: z.string().max(512).optional() }));
    const src = findResignation(u.id, q(c, "resignation_letter_id"));
    const { id: _i, user_id: _u, name, created_at: _a, last_updated_date: _l, ...rest } = src as any;
    return c.json({ resignation_letter_id: createResignation(u.id, { ...rest, name: b.name || `${name} (copy)` }) });
  });
  app.post("/api/resignation-letter/write", async (c) => {
    const u = requireUser(c); const b = await body(c, z.object({ resignation_letter_id: z.string(), field: z.string(), instructions: z.string().max(2000).optional() }));
    const rec = findResignation(u.id, b.resignation_letter_id);
    return c.json({ options: await writeLetterField(u.id, { kind: "resignation", field: b.field, letter: `${letterText(rec.data_json.resignationLetter)}\n\nReason for leaving: ${rec.leaving_reason ?? ""}`, instructions: b.instructions }) });
  });
  app.get("/api/resignation-letter/download", async (c) => {
    const u = requireUser(c); const id = q(c, "resignation_letter_id"); const rec = findResignation(u.id, id);
    try {
      const bytes = await htmlToPdf(resignationHtml(rec), rec.selected_size);
      recordDownload("resignation_letters", u.id, id, true);
      return new Response(Buffer.from(bytes), { headers: { "content-type": "application/pdf", "content-disposition": disposition(c.req.query("resignation_letter_name") || resignationName(u.id, rec)) } });
    } catch (e: any) { recordDownload("resignation_letters", u.id, id, false, e?.message); throw e; }
  });
  void stripHtml;
}
