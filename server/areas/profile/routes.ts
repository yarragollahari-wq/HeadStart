import type { Hono } from "hono";
import { z } from "zod";
import { get, now, run } from "../../lib/db.ts";
import { badRequest, body, notFound } from "../../lib/http.ts";
import { requireUser } from "../../lib/auth.ts";
import { extractText, fileUrl, getFile, saveUpload } from "../../lib/files.ts";
import { sse } from "../../lib/sse.ts";
import { assertAi } from "../../lib/ai/openrouter.ts";
import { completeness, PROFILE_SECTIONS } from "./schema.ts";
import { extractProfile } from "./importer.ts";
import { applyUpdates, clearProfile, loadProfile, mergeImport, profileResponse, profileSummary, writeProfile } from "./service.ts";

const MAX_RESUME = 2 * 1024 * 1024;
const MAX_DOC = 1_000_000;
const IMPORT_TIMEOUT_MS = 6 * 60_000;
const value = z.union([z.string().max(50_000), z.number(), z.boolean(), z.null(), z.array(z.string().max(500)).max(300), z.record(z.string(), z.any())]);

/** Résumé file checks from the original (spec 06 §2.4): .pdf/.docx only, not empty, at most 2 MB. */
export function checkResumeFile(f: unknown): File {
  if (!(f instanceof File)) throw badRequest("Attach a file", "file_required");
  if (!/\.(pdf|docx)$/i.test(f.name)) throw badRequest("Please upload .pdf or .docx file formats only.", "file_type");
  if (f.size === 0) throw badRequest("The selected file is empty. Please upload a valid file.", "file_empty");
  if (f.size > MAX_RESUME) throw badRequest("Please upload a file smaller than 2MB.", "file_too_large");
  return f;
}

export function mountProfile(app: Hono) {
  app.get("/api/profile", (c) => c.json(profileResponse(loadProfile(requireUser(c).id))));
  /** The form schema (the original serves it from /api/form?template_code=user-profile). */
  app.get("/api/profile/form", (c) => c.json({ data: { sections: PROFILE_SECTIONS } }));
  app.get("/api/profile/summary", (c) => c.json(profileSummary(requireUser(c).id)));
  app.get("/api/profile/completeness", (c) => c.json({ score: completeness(loadProfile(requireUser(c).id).data) }));

  app.put("/api/profile", async (c) => {
    const u = requireUser(c);
    const b = await body(c, z.object({ data: z.record(z.string(), value), sections: z.array(z.string()).max(40).optional() }));
    if (JSON.stringify(b.data).length > MAX_DOC) throw badRequest("Your profile is too large to save", "profile_too_large");
    const known = new Set(PROFILE_SECTIONS.map((s) => s.code));
    const sections = b.sections?.filter((s) => known.has(s));
    return c.json(profileResponse(writeProfile(u.id, b.data, sections)));
  });
  /** Chat tool "updateUserProfile" (spec 04 §3): {updates:[{key,value}]} → {ok, applied}. */
  app.post("/api/profile/update", async (c) => {
    const u = requireUser(c);
    const b = await body(c, z.object({ updates: z.array(z.object({ key: z.string().min(1).max(200), value: value.optional(), label: z.string().optional() })).min(1).max(200) }));
    try {
      const r = applyUpdates(u.id, b.updates.map((x) => ({ key: x.key, value: x.value ?? null })));
      return c.json({ ok: r.applied.length > 0, applied: r.applied, rejected: r.rejected, ...(r.applied.length ? {} : { error: "None of those fields exist in the profile" }), completeness: completeness(r.doc.data) });
    } catch (e: any) { return c.json({ ok: false, applied: [], error: e?.message ?? "Failed to save profile" }); }
  });
  app.post("/api/profile/clear", (c) => c.json(profileResponse(clearProfile(requireUser(c).id))));

  /** Profile photo (spec 06 §3.2 `profile-pic`): stored as {profilepicname, profilepicurl}. */
  app.post("/api/profile/picture", async (c) => {
    const u = requireUser(c);
    const f = await saveUpload(u.id, "public_avatar", (await c.req.formData()).get("file"), { maxBytes: 5 * 1024 * 1024, accept: /\.(png|jpe?g|webp|gif)$|^image\// });
    return c.json({ success: true, url: fileUrl(f.id), value: { profilepicname: f.filename, profilepicurl: fileUrl(f.id) } });
  });

  /** Step 1 of an import: store the résumé file. */
  app.post("/api/profile/upload", async (c) => {
    const u = requireUser(c);
    const file = checkResumeFile((await c.req.formData()).get("file"));
    const f = await saveUpload(u.id, "resume_upload", file, { maxBytes: MAX_RESUME });
    return c.json({ success: true, data: { upload_id: f.id, file_name: f.filename, size: f.size } });
  });
  /**
   * Step 2: read it into the profile, streamed (spec 06 §2.4 / §3.3). Events: status, section (one per part,
   * with that part's fields), done {data, profile?}, error. save:false (the onboarding wizard) only returns the
   * data so the user can review it; save:true (profile page modal) writes it, keeping employment answers.
   */
  app.post("/api/profile/import/stream", async (c) => {
    const u = requireUser(c);
    const b = await body(c, z.object({ upload_id: z.string().min(1), save: z.boolean().default(true) }));
    const f = getFile(b.upload_id);
    if (!f || f.user_id !== u.id || f.kind !== "resume_upload") throw notFound("Upload");
    assertAi();
    return sse(c, async (send, signal) => {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(new Error("Request timed out. Please try again.")), IMPORT_TIMEOUT_MS);
      signal.addEventListener("abort", () => ctl.abort(signal.reason));
      try {
        await send({ type: "status", message: "Reading your resume..." });
        let text = "";
        try { text = await extractText(f); } catch { /* handled below */ }
        if (text.replace(/\s+/g, "").length < 40) { await send({ type: "error", code: "unreadable", message: "We couldn't read that file. It may be a scanned image — try a PDF with selectable text, or a Word file." }); return; }
        await send({ type: "status", message: "Extracting your details..." });
        let found = 0;
        const { data, failed } = await extractProfile(text, { userId: u.id, signal: ctl.signal, emit: async (e) => { if (e.type === "section" && e.state === "extracted") found += e.found; await send({ ...e, total_found: found }); } });
        if (ctl.signal.aborted) throw ctl.signal.reason;
        await send({ type: "status", message: "Profile extracted successfully" });
        const merged = mergeImport(loadProfile(u.id).data, data);
        if (b.save) {
          await send({ type: "status", message: "Updating your profile..." });
          const doc = writeProfile(u.id, merged);
          await send({ type: "done", data: merged, profile: doc, completeness: completeness(doc.data), failed, found });
        } else await send({ type: "done", data: merged, failed, found, completeness: completeness(merged) });
      } catch (e: any) {
        await send({ type: "error", code: e?.code, message: ctl.signal.aborted ? "Request timed out. Please try again." : e?.message ?? "Something went wrong while extracting profile" });
      } finally { clearTimeout(t); }
    });
  });

  // ---- onboarding wizard state (users.onboarding_step; "done" once finished) ----
  app.get("/api/onboarding", (c) => {
    const u = requireUser(c);
    return c.json({ step: u.onboarding_step, completed: u.onboarding_step === "done", completedAt: u.onboarding_completed_at, needsOnboarding: u.onboarding_step !== "done" });
  });
  app.put("/api/onboarding", async (c) => {
    const u = requireUser(c);
    const b = await body(c, z.object({ step: z.string().regex(/^[a-z-]{2,30}$/) }));
    if (b.step === "done") throw badRequest("Use POST /api/onboarding/complete to finish", "use_complete");
    if (u.onboarding_step !== "done") run("UPDATE users SET onboarding_step=? WHERE id=?", b.step, u.id);
    return c.json({ ok: true, step: u.onboarding_step === "done" ? "done" : b.step });
  });
  app.post("/api/onboarding/complete", async (c) => {
    const u = requireUser(c);
    const b = await body(c, z.object({ data: z.record(z.string(), value).optional() }));
    if (b.data) {
      if (JSON.stringify(b.data).length > MAX_DOC) throw badRequest("Your profile is too large to save", "profile_too_large");
      writeProfile(u.id, b.data);
    }
    run("UPDATE users SET onboarding_step='done', onboarding_completed_at=COALESCE(onboarding_completed_at, ?) WHERE id=?", now(), u.id);
    const doc = loadProfile(u.id);
    return c.json({ ok: true, completeness: completeness(doc.data), user: get<any>("SELECT onboarding_step, onboarding_completed_at FROM users WHERE id=?", u.id) });
  });
}
