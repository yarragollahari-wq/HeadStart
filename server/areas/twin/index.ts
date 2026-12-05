import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Area } from "../../areas.ts";
import { all, get, insert, json, now, run, tx, update } from "../../lib/db.ts";
import { requireUser } from "../../lib/auth.ts";
import { ApiError, badRequest, body, notFound, rateLimit } from "../../lib/http.ts";
import { saveUpload } from "../../lib/files.ts";
import { enqueue, registerCron, registerJob } from "../../lib/jobs.ts";
import { structured, MODELS, assertAi } from "../../lib/ai/openrouter.ts";
import { onProfileSaved } from "../../lib/profile.ts";
import { newId, sha256 } from "../../lib/util.ts";
import {
  factOut, firstNameOf, getTwinRow, isBuilt, listFacts, loadProfile, normPersona, profileReady, profileSummary, publicSections, requireTwin,
  rulesUsed, RULES_BUDGET, stripContacts, touch, twinPayload, FACT_CATEGORIES, type TwinRow,
} from "./core.ts";
import { checkSlug, normalizeSlug } from "./slug.ts";
import { buildTwin, ensureTwin, isBuilding, publishTwin, refreshIntroduction } from "./build.ts";
import { ingestSource, listSources, sourceOut } from "./ingest.ts";
import { checkUrl, FetchError } from "./safeFetch.ts";
import { answer, turnsFrom, uiStream, type AnswerResult } from "./answer.ts";
import { answerQuestion, currentInterview, finishStory, skipQuestion, startStory, storiesOverview } from "./stories.ts";
import { flushInboxEmails, logVisitorQuestion, normQuestion } from "./inbox.ts";
import { rebuildTwinFromProfile, scheduleRebuild } from "./public.ts";

const r = new Hono();
const me = (c: Context) => requireUser(c);
const built = (userId: string): TwinRow => {
  const t = requireTwin(userId);
  if (!isBuilt(t)) throw new ApiError(409, "Build Twinny first.", { code: "not_built" });
  return t;
};
const out = (t: TwinRow) => ({ twin: twinPayload(getTwinRow(t.user_id) ?? t) });

// ---------- build ----------
r.get("/onboarding", (c) => {
  const u = me(c); const doc = loadProfile(u.id); const t = getTwinRow(u.id);
  return c.json({ onboarding: { profile_ready: profileReady(doc), profile: profileSummary(doc), step: t ? t.status : "start" } });
});
r.post("/build", async (c) => {
  const u = me(c);
  try {
    // A build already running for this user (e.g. after a profile save) is awaited, then this one only refreshes.
    const b = await buildTwin(u.id, { force: !isBuilding(u.id) });
    return c.json({ build: { status: b.status, facts: get<{ n: number }>("SELECT COUNT(*) n FROM twin_facts WHERE twin_id=? AND origin='source'", b.id)!.n }, ...out(b) });
  } catch (e: any) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(502, "Twinny couldn't be built just now. Please try again.", { code: "build_failed" });
  }
});
/** Profile page hook (spec 05 §2.9): builds after a save and publishes a twin that was never published. */
r.post("/profile-saved", (c) => {
  const u = me(c);
  if (!profileReady(loadProfile(u.id))) return c.json({ ok: true, queued: false, reason: "profile_not_ready" });
  scheduleRebuild(u.id, { publish: true });
  const t = getTwinRow(u.id);
  if (t) update("twins", { id: t.id }, { updating: 1 });
  return c.json({ ok: true, queued: true });
});

// ---------- twin ----------
r.get("/me", (c) => { const t = getTwinRow(me(c).id); return c.json({ twin: t ? twinPayload(t) : null }); });

const PracticalZ = z.object({ value: z.string().max(200).default(""), share: z.boolean().nullable().default(null) });
const PersonaZ = z.object({
  tone: z.enum(["friendly", "professional", "neutral"]).default("friendly"),
  length: z.enum(["concise", "standard", "thorough"]).default("standard"),
  allow: z.record(z.string(), z.boolean()).default({}),
  practical: z.object({ pay: PracticalZ, notice: PracticalZ, work_permit: PracticalZ, relocation: PracticalZ }).partial().default({}),
  sections: z.array(z.object({ id: z.string().max(40).optional(), title: z.string().max(120).default(""), rules: z.array(z.string().max(2000)).max(200).default([]) })).max(50).default([]),
});
r.patch("/me/persona", async (c) => {
  const t = built(me(c).id);
  const p = await body(c, PersonaZ);
  const persona = normPersona({ ...p, sections: p.sections.map((s) => ({ ...s, rules: s.rules.filter((x) => x.trim()) })) });
  if (rulesUsed(persona.sections) > RULES_BUDGET) throw badRequest(`Rules can be up to ${RULES_BUDGET.toLocaleString("en-US")} characters in total.`, "rules_over_budget");
  persona.allow.salary = !!persona.practical.pay.share; persona.allow.availability = !!persona.practical.notice.share;
  update("twins", { id: t.id }, { persona, updated_at: now() });
  return c.json(out(t));
});

r.get("/me/slug", (c) => {
  const u = me(c); const t = getTwinRow(u.id);
  return c.json(checkSlug(c.req.query("slug") ?? "", t?.id));
});
r.patch("/me/slug", async (c) => {
  const t = built(me(c).id);
  const { slug } = await body(c, z.object({ slug: z.string().max(200) }));
  const chk = checkSlug(slug, t.id);
  if (!chk.available) throw new ApiError(chk.reason === "taken" ? 409 : 400, chk.reason === "taken" ? "Taken by someone else" : chk.reason === "reserved" ? "Reserved" : "3 to 48 letters, numbers or hyphens", { code: `slug_${chk.reason}` });
  try { update("twins", { id: t.id }, { slug: normalizeSlug(slug), updated_at: now() }); }
  catch { throw new ApiError(409, "Taken by someone else", { code: "slug_taken" }); }
  return c.json(out(t));
});
r.post("/me/publish", (c) => c.json(out(publishTwin(me(c).id))));
r.post("/me/unpublish", (c) => {
  const t = built(me(c).id);
  update("twins", { id: t.id }, { status: "ready", updated_at: now() });
  return c.json(out(t));
});

// ---------- facts ----------
r.get("/me/facts", (c) => { const t = getTwinRow(me(c).id); return c.json({ facts: t ? listFacts(t.id).map(factOut) : [] }); });
r.post("/me/facts", async (c) => {
  const u = me(c); const t = built(u.id);
  const b = await body(c, z.object({ statement: z.string().trim().min(1).max(2000), visibility: z.enum(["public", "private"]).default("public"), question: z.string().trim().max(1000).optional(), label: z.string().max(300).optional() }));
  const f = addOwnerFact(t, b.statement, b.visibility, b.question ?? null, b.label ?? "");
  if (b.question) run("UPDATE twin_visitor_questions SET status='answered' WHERE twin_id=? AND norm=? AND status='open'", t.id, normQuestion(b.question));
  return c.json({ fact: factOut(f) });
});
function addOwnerFact(t: TwinRow, statement: string, visibility: string, question: string | null, label: string) {
  const id = newId("tfc");
  const cat = question ? "answer" : "personal";
  insert("twin_facts", { id, twin_id: t.id, statement: stripContacts(statement), category: cat, origin: "owner", added: 1, label, question, visibility, created_at: now(), updated_at: now() });
  touch(t.id);
  return get<any>("SELECT * FROM twin_facts WHERE id=?", id);
}
const ownFact = (t: TwinRow, id: string) => { const f = get<any>("SELECT * FROM twin_facts WHERE id=? AND twin_id=?", id, t.id); if (!f) throw notFound("Fact"); return f; };
r.patch("/me/facts/:id", async (c) => {
  const u = me(c); const t = requireTwin(u.id); const f = ownFact(t, c.req.param("id"));
  const b = await body(c, z.object({ statement: z.string().trim().min(1).max(2000).optional(), visibility: z.enum(["public", "private"]).optional(), category: z.enum(FACT_CATEGORIES).optional() }));
  update("twin_facts", { id: f.id }, { statement: b.statement !== undefined ? stripContacts(b.statement) : undefined, visibility: b.visibility, category: b.category, updated_at: now() });
  const introduction_updated = b.statement !== undefined && b.statement !== f.statement ? await refreshIntroduction(u.id) : true;
  return c.json({ fact: factOut(get<any>("SELECT * FROM twin_facts WHERE id=?", f.id)), introduction_updated });
});
r.delete("/me/facts/:id", (c) => { const t = requireTwin(me(c).id); const f = ownFact(t, c.req.param("id")); run("DELETE FROM twin_facts WHERE id=?", f.id); touch(t.id); return c.json({ ok: true }); });

// ---------- inbox ----------
r.get("/me/questions", (c) => {
  const t = getTwinRow(me(c).id);
  return c.json({ questions: t ? all<any>("SELECT id, question, asked_count, last_asked_at FROM twin_visitor_questions WHERE twin_id=? AND status='open' ORDER BY last_asked_at DESC", t.id) : [] });
});
r.get("/me/questions/count", (c) => {
  const t = getTwinRow(me(c).id);
  if (!t) return c.json({ count: 0 });
  const n = get<{ n: number }>("SELECT (SELECT COUNT(*) FROM twin_visitor_questions WHERE twin_id=? AND status='open') + (SELECT COUNT(*) FROM twin_interview_questions WHERE twin_id=? AND status='skipped') n", t.id, t.id)!.n;
  return c.json({ count: n });
});
const AnswerZ = z.object({ text: z.string().trim().min(1).max(2000), visibility: z.enum(["public", "private"]).default("public") });
r.post("/me/questions/:id/answer", async (c) => {
  const t = built(me(c).id); const b = await body(c, AnswerZ);
  const q = get<any>("SELECT * FROM twin_visitor_questions WHERE id=? AND twin_id=?", c.req.param("id"), t.id);
  if (!q) throw notFound("Question");
  const f = tx(() => { const f = addOwnerFact(t, b.text, b.visibility, q.question, ""); update("twin_visitor_questions", { id: q.id }, { status: "answered" }); return f; });
  return c.json({ fact: factOut(f) });
});
r.post("/me/questions/:id/dismiss", (c) => {
  const t = requireTwin(me(c).id);
  if (!run("UPDATE twin_visitor_questions SET status='dismissed' WHERE id=? AND twin_id=?", c.req.param("id"), t.id)) throw notFound("Question");
  return c.json({ ok: true });
});
r.get("/me/interview-questions", (c) => {
  const t = getTwinRow(me(c).id);
  return c.json({ questions: t ? all<any>("SELECT id, question, anchor_label, example FROM twin_interview_questions WHERE twin_id=? AND status='skipped' ORDER BY created_at DESC", t.id).map((q) => ({ ...q, anchor_label: q.anchor_label ?? undefined, example: q.example ?? undefined })) : [] });
});
r.post("/me/interview-questions/:id/answer", async (c) => {
  const t = built(me(c).id); const b = await body(c, AnswerZ);
  const q = get<any>("SELECT q.*, i.target FROM twin_interview_questions q JOIN twin_interviews i ON i.id=q.interview_id WHERE q.id=? AND q.twin_id=?", c.req.param("id"), t.id);
  if (!q) throw notFound("Question");
  const f = tx(() => {
    const id = newId("tfc");
    insert("twin_facts", { id, twin_id: t.id, statement: stripContacts(b.text), category: q.topic === "next" ? "goal" : q.topic === "motivation" ? "motivation" : "answer", origin: "owner", added: 1, label: q.anchor_label ?? "", question: q.question, visibility: b.visibility, step: q.step, topic: q.topic, interview_id: q.interview_id, target: q.target, created_at: now(), updated_at: now() });
    update("twin_interview_questions", { id: q.id }, { status: "answered", answer_text: b.text, answered_at: now() });
    return get<any>("SELECT * FROM twin_facts WHERE id=?", id);
  });
  touch(t.id);
  return c.json({ fact: factOut(f) });
});
r.post("/me/interview-questions/:id/dismiss", (c) => {
  const t = requireTwin(me(c).id);
  if (!run("UPDATE twin_interview_questions SET status='dismissed' WHERE id=? AND twin_id=?", c.req.param("id"), t.id)) throw notFound("Question");
  return c.json({ ok: true });
});

// ---------- sources ----------
r.get("/me/sources", (c) => { const t = getTwinRow(me(c).id); return c.json({ sources: t ? listSources(t.id) : [] }); });
const UPLOAD_ACCEPT = /\.(pdf|doc|docx|ppt|pptx|txt|md|csv|png|jpe?g|webp)$/i;
function addSource(t: TwinRow, row: Record<string, unknown>) {
  const id = newId("tsr");
  insert("twin_sources", { id, twin_id: t.id, status: "pending", visibility: "public", created_at: now(), updated_at: now(), ...row });
  enqueue("twin.ingest", { sourceId: id }, { userId: t.user_id, maxAttempts: 2 });
  return sourceOut(get<any>("SELECT * FROM twin_sources WHERE id=?", id));
}
r.post("/me/sources/upload", async (c) => {
  const u = me(c); const t = built(u.id);
  const form = await c.req.formData().catch(() => { throw badRequest("Attach a file", "file_required"); });
  const file = form.get("file");
  if (file instanceof File && file.size > 10 * 1024 * 1024) throw new ApiError(413, "That file is too large.", { code: "file_too_large" });
  if (file instanceof File && !UPLOAD_ACCEPT.test(file.name)) throw badRequest("PDF, Word, PowerPoint, text or images only.", "file_type");
  const f = await saveUpload(u.id, "twin_source", file, { maxBytes: 10 * 1024 * 1024, accept: UPLOAD_ACCEPT });
  const visibility = form.get("visibility") === "private" ? "private" : "public";
  return c.json({ source: addSource(t, { kind: "document", title: f.filename.replace(/\.[a-z0-9]+$/i, ""), file_name: f.filename, file_id: f.id, visibility }) });
});
r.post("/me/sources/text", async (c) => {
  const t = built(me(c).id);
  const b = await body(c, z.object({ title: z.string().trim().max(200).default(""), text: z.string().trim().min(1, "Write something first").max(200_000), visibility: z.enum(["public", "private"]).default("public") }));
  return c.json({ source: addSource(t, { kind: "text", title: b.title || null, body: b.text, visibility: b.visibility }) });
});
r.post("/me/sources/url", async (c) => {
  const t = built(me(c).id);
  const b = await body(c, z.object({ url: z.string().trim().min(1).max(2000), whole_site: z.boolean().default(false), visibility: z.enum(["public", "private"]).default("public") }));
  let url: string;
  try { url = checkUrl(/^[a-z][a-z0-9+.-]*:/i.test(b.url) ? b.url : `https://${b.url}`).toString(); } catch (e) { throw badRequest(e instanceof FetchError ? e.message : "That link couldn't be added.", "invalid_url"); }
  return c.json({ source: addSource(t, { kind: "website", mode: b.whole_site ? "site" : "page", url, visibility: b.visibility }) });
});
const ownSource = (t: TwinRow, id: string) => { const s = get<any>("SELECT * FROM twin_sources WHERE id=? AND twin_id=?", id, t.id); if (!s) throw notFound("Source"); return s; };
r.post("/me/sources/:id/refresh", (c) => {
  const t = requireTwin(me(c).id); const s = ownSource(t, c.req.param("id"));
  update("twin_sources", { id: s.id }, { status: "pending", error: null, updated_at: now() });
  enqueue("twin.ingest", { sourceId: s.id }, { userId: t.user_id, maxAttempts: 2 });
  return c.json({ source: sourceOut(get<any>("SELECT * FROM twin_sources WHERE id=?", s.id)) });
});
r.delete("/me/sources/:id", (c) => { const t = requireTwin(me(c).id); const s = ownSource(t, c.req.param("id")); run("DELETE FROM twin_sources WHERE id=?", s.id); touch(t.id); return c.json({ ok: true }); });

// ---------- instructions ----------
const knowledgeBrief = (t: TwinRow) => all<any>("SELECT statement FROM twin_facts WHERE twin_id=? ORDER BY origin='source' DESC, created_at DESC LIMIT 40", t.id).map((f) => `- ${f.statement}`).join("\n");
r.post("/me/instructions/suggest", async (c) => {
  const u = me(c); const t = built(u.id); assertAi();
  const b = await body(c, z.object({ title: z.string().max(120).default(""), rules: z.array(z.string().max(2000)).max(100).default([]) }));
  const { data } = await structured({
    model: MODELS.fast, userId: u.id, usageKind: "twin:rules_suggest", schema: z.object({ rules: z.array(z.string()) }), schemaName: "rules",
    messages: [
      { role: "system", content: "You suggest rules for an AI career twin that answers recruiters about a candidate. Rules can only make the twin more careful (what to avoid, how to phrase, when to pass a question on), never let it claim more than it was told. Return only NEW rules for the given section (0–4), each one short sentence. Return an empty list when nothing useful is missing." },
      { role: "user", content: `Section: ${b.title || "(untitled)"}\nExisting rules:\n${b.rules.filter((x) => x.trim()).map((x) => `- ${x}`).join("\n") || "(none)"}\n\nWhat the twin knows:\n${knowledgeBrief(t)}` },
    ],
  });
  const have = new Set(b.rules.map((x) => x.trim().toLowerCase()));
  return c.json({ rules: data.rules.map((x) => x.trim().slice(0, 2000)).filter((x) => x && !have.has(x.toLowerCase())).slice(0, 6) });
});
r.post("/me/instructions/generate", async (c) => {
  const u = me(c); const t = built(u.id); assertAi();
  const b = await body(c, z.object({ prompt: z.string().max(1000).default(""), sections: z.array(z.object({ id: z.string().optional(), title: z.string().max(120), rules: z.array(z.string().max(2000)) })).max(50).default([]) }));
  const { data } = await structured({
    model: MODELS.writer, userId: u.id, usageKind: "twin:rules_generate", schema: z.object({ sections: z.array(z.object({ title: z.string(), rules: z.array(z.string()) })) }), schemaName: "rule_sections",
    messages: [
      { role: "system", content: `Draft rule sections for an AI career twin that answers recruiters in the candidate's voice. Group rules by topic with titles like "When asked about salary" or "Tone with recruiters". 3–6 sections, 2–5 short rules each. Rules can only make it more careful, never less. Keep the existing sections' intent. Total under ${RULES_BUDGET} characters.` },
      { role: "user", content: `${b.prompt ? `Steer: ${b.prompt}\n\n` : ""}Current sections:\n${b.sections.map((s) => `${s.title}\n${s.rules.map((x) => `- ${x}`).join("\n")}`).join("\n\n") || "(none)"}\n\nWhat the twin knows:\n${knowledgeBrief(t)}` },
    ],
  });
  const sections: { id: string; title: string; rules: string[] }[] = [];
  let used = 0;
  for (const s of data.sections) {
    const rules: string[] = [];
    for (const x of s.rules.map((x) => x.trim()).filter(Boolean)) { if (used + x.length + s.title.length > RULES_BUDGET) break; rules.push(x.slice(0, 2000)); used += x.length; }
    if (rules.length) { sections.push({ id: Math.random().toString(36).slice(2, 12), title: s.title.trim().slice(0, 120), rules }); used += s.title.length; }
  }
  return c.json({ sections });
});

// ---------- notifications ----------
r.get("/me/notifications", (c) => { const t = getTwinRow(me(c).id); return c.json({ notifications: { inbox: t ? !!t.notify_inbox : true } }); });
r.patch("/me/notifications", async (c) => {
  const u = me(c); const { inbox } = await body(c, z.object({ inbox: z.boolean() }));
  const t = ensureTwin(u.id);
  update("twins", { id: t.id }, { notify_inbox: inbox ? 1 : 0 });
  return c.json({ notifications: { inbox } });
});

// ---------- conversations ----------
const msgOut = (m: any) => ({ id: m.id, role: m.role, text: m.text, answered: m.answered == null ? undefined : !!m.answered, sources: json(m.sources, []), created_at: m.created_at });
r.get("/me/conversations", (c) => {
  const t = getTwinRow(me(c).id);
  return c.json({ conversations: t ? all<any>("SELECT id, preview, message_count, last_message_at FROM twin_conversations WHERE twin_id=? AND message_count>0 ORDER BY last_message_at DESC LIMIT 500", t.id) : [] });
});
r.get("/me/conversations/:id", (c) => {
  const t = requireTwin(me(c).id);
  const conv = get<any>("SELECT * FROM twin_conversations WHERE id=? AND twin_id=?", c.req.param("id"), t.id);
  if (!conv) throw notFound("Conversation");
  return c.json({ conversation: { id: conv.id, created_at: conv.created_at, messages: all<any>("SELECT * FROM twin_messages WHERE conversation_id=? ORDER BY created_at, rowid", conv.id).map(msgOut) } });
});

// ---------- stories ----------
r.get("/me/stories", (c) => c.json({ stories: storiesOverview(built(me(c).id)) }));
r.post("/story/start", async (c) => {
  const t = built(me(c).id);
  const b = await body(c, z.object({ target: z.string().max(80).nullish() }));
  return c.json({ interview: await startStory(t, b.target ?? null) });
});
r.get("/interview/current", (c) => c.json({ interview: currentInterview(built(me(c).id)) }));
r.post("/interview/:id/answer", async (c) => {
  const t = built(me(c).id);
  const b = await body(c, z.object({ question_id: z.string(), text: z.string().trim().min(1).max(6000) }));
  return c.json({ interview: await answerQuestion(t, c.req.param("id"), b.question_id, stripContacts(b.text)) });
});
r.post("/interview/:id/skip", async (c) => {
  const t = built(me(c).id);
  const b = await body(c, z.object({ question_id: z.string() }));
  return c.json({ interview: skipQuestion(t, c.req.param("id"), b.question_id) });
});
r.post("/interview/:id/finish", (c) => c.json(finishStory(built(me(c).id), c.req.param("id"))));

// ---------- chat ----------
const ChatZ = z.object({ id: z.string().optional(), messages: z.array(z.any()).max(200).default([]), conversation_id: z.string().max(60).nullish() }).passthrough();
async function chatBody(c: Context) {
  const b = await body(c, ChatZ);
  const turns = turnsFrom(b.messages);
  const last = turns[turns.length - 1];
  if (!last || last.role !== "user") throw badRequest("Ask a question first.", "no_question");
  if (last.text.length > 4000) throw badRequest("That message is too long. Keep it under 4,000 characters.", "too_long");
  return { b, question: last.text, history: turns.slice(0, -1) };
}
async function finishTurn(w: { write: (e: unknown) => Promise<void> }, res: AnswerResult, mode: "public" | "preview") {
  if (res.sources.length) await w.write({ type: "data-twin-sources", data: { sources: res.sources } });
  await w.write({ type: "data-twin-check", data: { answered: res.answered, failed: res.failed, question: res.question, ...(mode === "public" ? { logged: res.logQuestion } : {}) } });
  await w.write({ type: "finish" });
}
r.post("/me/preview/chat", async (c) => {
  const u = me(c); const t = built(u.id);
  const { question, history } = await chatBody(c);
  return uiStream(c, async (w, signal) => {
    await w.write({ type: "start", messageId: newId("msg") });
    const res = await answer(w, signal, { twin: t, mode: "preview", history, question, userId: u.id });
    await finishTurn(w, res, "preview");
  });
});

// ---------- public ----------
const pub = new Hono();
const publishedTwin = (slug: string) => {
  const t = get<TwinRow>("SELECT * FROM twins WHERE slug=? AND status='published'", normalizeSlug(slug));
  if (!t) throw notFound("Twinny");
  return t;
};
const visitorKey = (c: Context) => {
  const k = c.req.header("x-visitor-key") ?? "";
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(k)) throw badRequest("Missing visitor key. Reload the page and try again.", "visitor_key");
  return k;
};
const ipOf = (c: Context) => (c.req.header("x-forwarded-for") ?? "").split(",")[0]!.trim() || c.req.header("x-real-ip") || "local";
pub.get("/:slug", (c) => {
  const t = publishedTwin(c.req.param("slug"));
  const p = twinPayload(t); const doc = loadProfile(t.user_id);
  const links = p.persona.allow.profile_links ? { linkedin: doc.data["user-profile-personal-information-linkedin-url_0"] || null, website: doc.data["user-profile-personal-information-website-url_0"] || null } : null;
  return c.json({ twin: { slug: p.slug, display_name: p.display_name, first_name: p.first_name, headline: p.headline, introduction: p.introduction, topics: p.topics, suggested_questions: p.suggested_questions, sections: publicSections(doc), links } });
});
pub.get("/:slug/conversations/:id", (c) => {
  const t = publishedTwin(c.req.param("slug")); const key = visitorKey(c);
  const conv = get<any>("SELECT * FROM twin_conversations WHERE id=? AND twin_id=? AND visitor_key_hash=?", c.req.param("id"), t.id, sha256(key));
  if (!conv) throw notFound("Conversation");
  const msgs = all<any>("SELECT * FROM twin_messages WHERE conversation_id=? ORDER BY created_at, rowid", conv.id).map(msgOut);
  return c.json({ conversation: { id: conv.id, messages: msgs } });
});
pub.post("/:slug/chat",
  rateLimit({ limit: Number(process.env.TWIN_CHAT_LIMIT ?? 30), windowMs: 10 * 60_000, key: (c) => `vk:${c.req.header("x-visitor-key") ?? "none"}` }),
  rateLimit({ limit: Number(process.env.TWIN_CHAT_IP_LIMIT ?? 60), windowMs: 10 * 60_000, key: (c) => `ip:${ipOf(c)}` }),
  async (c) => {
    const t = publishedTwin(c.req.param("slug")); const key = visitorKey(c);
    const { b, question } = await chatBody(c);
    let conv = b.conversation_id ? get<any>("SELECT * FROM twin_conversations WHERE id=? AND twin_id=? AND visitor_key_hash=?", b.conversation_id, t.id, sha256(key)) : undefined;
    if (!conv) {
      const id = newId("tcv");
      insert("twin_conversations", { id, twin_id: t.id, visitor_key_hash: sha256(key), preview: question.slice(0, 140), message_count: 0, created_at: now(), last_message_at: now() });
      conv = get<any>("SELECT * FROM twin_conversations WHERE id=?", id);
    }
    // History comes from the server copy, so a visitor can't put words in Twinny's mouth.
    const history = all<any>("SELECT role, text FROM twin_messages WHERE conversation_id=? ORDER BY created_at, rowid", conv.id).slice(-12).map((m) => ({ role: m.role === "twin" ? "assistant" as const : "user" as const, text: m.text }));
    insert("twin_messages", { id: newId("tms"), conversation_id: conv.id, role: "visitor", text: question, sources: [], created_at: now() });
    const convId = conv.id;
    return uiStream(c, async (w, signal) => {
      await w.write({ type: "start", messageId: newId("msg") });
      await w.write({ type: "data-twin-conversation", data: { id: convId } });
      let res: AnswerResult;
      try { res = await answer(w, signal, { twin: t, mode: "public", history, question, userId: null }); }
      finally { run("UPDATE twin_conversations SET message_count=(SELECT COUNT(*) FROM twin_messages WHERE conversation_id=?), last_message_at=? WHERE id=?", convId, now(), convId); }
      insert("twin_messages", { id: newId("tms"), conversation_id: convId, role: "twin", text: res.text, answered: res.answered ? 1 : 0, sources: res.sources, created_at: now() });
      run("UPDATE twin_conversations SET message_count=message_count+1, last_message_at=? WHERE id=?", now(), convId);
      if (res.logQuestion) logVisitorQuestion(t, question);
      await finishTurn(w, res, "public");
    });
  });

export const area: Area = {
  name: "twin",
  mount(app: Hono) {
    registerJob("twin.ingest", async (p: { sourceId: string }) => { await ingestSource(p.sourceId); });
    registerJob("twin.rebuild", async (p: { userId: string; publish?: boolean }) => { await rebuildTwinFromProfile(p.userId, { publish: !!p.publish }); });
    registerCron("twin.inbox-email", 60 * 60_000, flushInboxEmails);
    onProfileSaved((userId) => scheduleRebuild(userId, { publish: false }));
    app.route("/api/twin/public", pub);
    app.route("/api/twin", r);
  },
};
export { firstNameOf };
