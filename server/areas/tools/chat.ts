import type { Hono, Context } from "hono";
import { z } from "zod";
import { all, get, now, run, update } from "../../lib/db.ts";
import { newId } from "../../lib/util.ts";
import { body, conflict, notFound, query } from "../../lib/http.ts";
import { requireUser } from "../../lib/auth.ts";
import { createChat, deleteChat, getChat, renameChat, streamChatTurn, type Chat, type UIMessage, type UIPart } from "../../lib/chat.ts";
import { MODELS, chat as complete } from "../../lib/ai/openrouter.ts";
import { extractText, readFileBytes, saveUpload } from "../../lib/files.ts";
import { getProfile, saveProfile, pf } from "../../lib/profile.ts";
import { buildTools, systemPrompt, PROFILE_KEY, type Surface } from "./assistant.ts";
import { areaFn, docName, rows } from "./deps.ts";

/** Chat surfaces served by this engine (spec 04 §4). Other areas (job-search, twin) run their own on server/lib/chat.ts. */
export const SURFACES = ["free-tools", "onboarding", "app", "resume-builder", "cover-letter"] as const;
const uid = (c: Context) => requireUser(c).id;

type Meta = { chat_task: string | null; entity_type: string | null; title_auto: number; titled_at: string | null };
const meta = (chatId: string): Meta => get<Meta>("SELECT chat_task, entity_type, title_auto, titled_at FROM tool_chat_meta WHERE chat_id=?", chatId) ?? { chat_task: null, entity_type: null, title_auto: 1, titled_at: null };
const setMeta = (chatId: string, m: Partial<Meta>) => {
  const cur = meta(chatId); const v = { ...cur, ...m };
  run("INSERT INTO tool_chat_meta (chat_id, chat_task, entity_type, title_auto, titled_at) VALUES (?,?,?,?,?) ON CONFLICT(chat_id) DO UPDATE SET chat_task=excluded.chat_task, entity_type=excluded.entity_type, title_auto=excluded.title_auto, titled_at=excluded.titled_at", chatId, v.chat_task, v.entity_type, v.title_auto, v.titled_at);
};
const chatOut = (c: any) => { const m = meta(c.id); return { id: c.id, title: c.title, surface: c.surface, chat_task: m.chat_task, entity_type: m.entity_type, entity_id: c.ref_id, created_at: c.created_at, last_message_at: c.last_message_at }; };
const own = (userId: string, id: string): Chat => { const ch = getChat(userId, id); if (!ch) throw notFound("Chat"); return ch; };
const saveMessages = (id: string, messages: UIMessage[]) => update("chats", { id }, { messages, last_message_at: now() });

/** First assistant message for task chats on /assistant (spec 04 §4.5a), with the resume-source picker ready. */
const SEEDS: Record<string, { text: string; options: string[] }> = {
  build_a_new_resume: { text: "Let's build your resume. How would you like to start?", options: ["upload", "from_profile", "from_scratch"] },
  tailor_resume_for_job_posting: { text: "Let's tailor your resume to a job posting. Which resume should we start from?", options: ["upload", "existing", "from_profile"] },
  update_or_improve_resume: { text: "Let's improve your resume. Which one should we work on?", options: ["upload", "existing"] },
  check_ats_resume_score: { text: "Let's check how your resume scores with applicant tracking systems. Which resume should I check?", options: ["upload", "existing"] },
};
export function seedMessage(task: string): UIMessage | null {
  const s = SEEDS[task]; if (!s) return null;
  return { id: newId("msg"), role: "assistant", createdAt: now(), parts: [{ type: "text", text: s.text }, { type: "tool-chooseResumeSource", toolCallId: newId("seed"), input: { options: s.options }, output: { status: "shown" }, state: "output-available" }] };
}

const Part = z.union([
  z.object({ type: z.literal("text"), text: z.string().max(60_000) }),
  z.object({ type: z.literal("file"), filename: z.string().max(200), text: z.string().max(60_000), mediaType: z.string().max(120).optional(), fileId: z.string().max(60).optional() }),
]);
const ChatBody = z.object({
  chatId: z.string().nullable().optional(), surface: z.enum(SURFACES).default("app"),
  message: z.object({ id: z.string().max(80).optional(), role: z.literal("user").default("user"), parts: z.array(Part).min(1).max(12) }),
  context: z.record(z.string(), z.any()).default({}),
});

export function mountChat(app: Hono) {
  app.get("/api/ai/chats", (c) => {
    const u = uid(c);
    const p = query(c, z.object({ page: z.coerce.number().int().min(0).default(0), page_size: z.coerce.number().int().min(1).max(100).default(20), surface: z.string().optional() }));
    const surfaces = (p.surface ?? SURFACES.join(",")).split(",").map((s) => s.trim()).filter(Boolean);
    const list = all<any>(`SELECT id, title, surface, ref_id, created_at, last_message_at FROM chats WHERE user_id=? AND surface IN (${surfaces.map(() => "?").join(",")}) ORDER BY last_message_at DESC LIMIT ? OFFSET ?`, u, ...surfaces, p.page_size, p.page * p.page_size);
    return c.json({ chats: list.map(chatOut) });
  });
  app.post("/api/ai/chats", async (c) => {
    const u = uid(c);
    const b = await body(c, z.object({ surface: z.enum(SURFACES), chatTask: z.string().max(80).nullable().optional(), entityId: z.string().max(80).nullable().optional(), entityType: z.enum(["resume", "cover_letter"]).nullable().optional(), title: z.string().max(512).optional(), seedFirstMessage: z.boolean().optional() }));
    const ch = createChat(u, b.surface, b.entityId ?? null, b.title?.trim() || "New chat");
    setMeta(ch.id, { chat_task: b.chatTask ?? null, entity_type: b.entityType ?? null, title_auto: b.title ? 0 : 1 });
    if (b.seedFirstMessage && b.chatTask) { const s = seedMessage(b.chatTask); if (s) saveMessages(ch.id, [s]); }
    return c.json({ chat: chatOut(own(u, ch.id)) });
  });
  app.patch("/api/ai/chats/:id", async (c) => {
    const u = uid(c); const id = c.req.param("id"); own(u, id);
    const b = await body(c, z.object({ title: z.string().trim().min(1).max(512), auto: z.boolean().optional() }));
    renameChat(u, id, b.title); setMeta(id, { title_auto: b.auto ? 1 : 0 });
    return c.json({ title: own(u, id).title });
  });
  app.delete("/api/ai/chats/:id", (c) => { const u = uid(c); const id = c.req.param("id"); own(u, id); deleteChat(u, id); return c.json({ message: "Chat deleted" }); });
  app.get("/api/ai/chats/:id/messages", (c) => { const u = uid(c); const ch = own(u, c.req.param("id")); return c.json({ chat: chatOut(ch), messages: ch.messages }); });
  app.post("/api/ai/chats/:id/title", async (c) => {
    const u = uid(c); const ch = own(u, c.req.param("id")); const m = meta(ch.id);
    const b = await body(c, z.object({ regenerate: z.boolean().optional(), context: z.record(z.string(), z.any()).optional() }));
    if (!m.title_auto || (m.titled_at && !b.regenerate) || !ch.messages.length) return c.json({ title: ch.title });
    const transcript = ch.messages.slice(0, 6).map((x) => `${x.role}: ${x.parts.map((p) => (p.type === "text" ? p.text : p.type.startsWith("tool-") ? `[${p.type.slice(5)}]` : "")).join(" ")}`).join("\n").slice(0, 3000);
    const r = await complete({ model: MODELS.fast, userId: u, usageKind: "chat:title", maxTokens: 40, temperature: 0.3, messages: [{ role: "system", content: "Write a short title (2 to 6 words) for this chat. Plain text, no quotes, no trailing period." }, { role: "user", content: transcript }] });
    const title = r.text.replace(/["'`*#]/g, "").split("\n")[0]!.trim().slice(0, 80) || ch.title;
    renameChat(u, ch.id, title); setMeta(ch.id, { titled_at: now() });
    return c.json({ title });
  });
  /** A card's single interaction report (copied, refine, opened...). Stored on the tool part so buttons stay disabled. */
  app.post("/api/ai/chats/:id/tool-result", async (c) => {
    const u = uid(c); const ch = own(u, c.req.param("id"));
    const b = await body(c, z.object({ toolCallId: z.string().max(120), result: z.record(z.string(), z.any()) }));
    let found = false;
    const messages = ch.messages.map((m) => ({ ...m, parts: m.parts.map((p) => {
      if (p.toolCallId !== b.toolCallId) return p;
      found = true;
      if (p.output?.interaction) throw conflict("This card was already used", "already_interacted");
      return { ...p, output: { ...(p.output ?? {}), interaction: b.result } };
    }) }));
    if (!found) throw notFound("Tool call");
    saveMessages(ch.id, messages);
    return c.json({ ok: true });
  });
  /** Drop a message and everything after it (Regenerate resends the last user message). */
  app.post("/api/ai/chats/:id/truncate", async (c) => {
    const u = uid(c); const ch = own(u, c.req.param("id"));
    const b = await body(c, z.object({ fromMessageId: z.string() }));
    const i = ch.messages.findIndex((m) => m.id === b.fromMessageId);
    if (i < 0) throw notFound("Message");
    const messages = ch.messages.slice(0, i); saveMessages(ch.id, messages);
    return c.json({ messages });
  });

  app.post("/api/ai/chat", async (c) => {
    const user = requireUser(c);
    const b = await body(c, ChatBody);
    const ctx = b.context;
    let chat: Chat;
    if (b.chatId) chat = own(user.id, b.chatId);
    else {
      chat = createChat(user.id, b.surface, ctx.entityId ?? ctx.resumeId ?? null, "New chat");
      setMeta(chat.id, { chat_task: ctx.toolSlug ?? ctx.chatTask ?? null, entity_type: ctx.entityType ?? null });
    }
    const m = meta(chat.id);
    const surface = chat.surface as Surface;
    const toolSlug = ctx.toolSlug ?? (surface === "free-tools" ? m.chat_task : null);
    if (toolSlug && toolSlug !== m.chat_task && surface === "free-tools") setMeta(chat.id, { chat_task: toolSlug });
    const userMessage: UIMessage = { id: b.message.id && !b.message.id.startsWith("local_") ? b.message.id : newId("msg"), role: "user", parts: b.message.parts as UIPart[] };
    const latestInput = userMessage.parts.map((p) => (p.type === "text" ? p.text : `\n[Attached file ${p.filename}]\n${p.text}`)).join("\n");
    const doc = getProfile(user.id);
    const userName = [pf(doc, "personal-information", "first-name"), pf(doc, "personal-information", "last-name")].filter(Boolean).join(" ") || user.name || undefined;
    const system = systemPrompt(surface, { toolSlug, chatTask: m.chat_task, latestInput, context: ctx, userName });
    return streamChatTurn(c, { userId: user.id, chat, userMessage, system, tools: buildTools(surface, { userId: user.id, chatId: chat.id, surface, context: ctx }) });
  });

  /** Attachments: PDF/DOCX/TXT → text (spec 04 §4.3 attachments adapter). */
  app.post("/api/ai/extract-text", async (c) => {
    const u = uid(c); const form = await c.req.formData();
    const surface = String(form.get("surface") ?? "");
    const max = surface === "free-tools" ? 2 : 5;
    const f = await saveUpload(u, "chat_attachment", form.get("file"), { maxBytes: max * 1024 * 1024, accept: /\.(pdf|docx|txt|md|csv|json)$|application\/pdf|wordprocessingml|text\//i });
    const isPdf = f.mime === "application/pdf" || f.filename.toLowerCase().endsWith(".pdf");
    const pages = isPdf ? pdfPages(readFileBytes(f)) : null;
    if (surface === "free-tools" && pages && pages > 5) return c.json({ ok: false, message: `This PDF has ${pages} pages — please upload one with 5 pages or fewer.` });
    const text = await extractText(f).catch(() => "");
    if (!text.trim()) return c.json({ ok: false, file_id: f.id, message: isPdf ? `Attachment "${f.filename}" has no selectable text — it looks like a scanned/image-based PDF.` : "Could not read text from this file." });
    const LIMIT = 40_000;
    return c.json({ ok: true, file_id: f.id, file_name: f.filename, text: text.slice(0, LIMIT), truncated: text.length > LIMIT, pages });
  });

  /** updateUserProfile confirm card → write to the shared profile. */
  app.post("/api/ai/profile-update", async (c) => {
    const u = uid(c);
    const b = await body(c, z.object({ updates: z.array(z.object({ key: z.string().regex(PROFILE_KEY), value: z.union([z.string().max(20_000), z.array(z.string().max(200)).max(100), z.null()]) })).min(1).max(40) }));
    const doc = getProfile(u);
    const applied: string[] = [];
    for (const x of b.updates) {
      const v = x.value === null || x.value === "(cleared)" ? "" : x.value;
      doc.data[x.key] = v; applied.push(x.key);
    }
    saveProfile(u, doc);
    return c.json({ ok: true, applied });
  });

  /** Resume pickers inside chat (selectExistingResume, chooseResumeSource). */
  app.get("/api/ai/resumes", async (c) => {
    const u = uid(c);
    const f = await areaFn("documents", "listResumes");
    if (!f) return c.json({ available: false, resumes: [] });
    const list = rows(await f(u)).map((r: any) => ({ id: String(r.id), name: docName(r, "Untitled resume"), job_title: r.job_title ?? null, has_job_description: !!r.job_description, job_description: r.job_description ?? null, updated_at: r.updated_at ?? r.created_at ?? null }));
    return c.json({ available: true, resumes: list });
  });
  app.post("/api/ai/resume-upload", async (c) => {
    const u = uid(c); const form = await c.req.formData();
    const f = await saveUpload(u, "resume_upload", form.get("file"), { maxBytes: 2 * 1024 * 1024, accept: /\.(pdf|docx)$|application\/pdf|wordprocessingml/i });
    const text = await extractText(f).catch(() => "");
    const LIMIT = 30_000;
    return c.json({ ok: true, upload_id: f.id, file_name: f.filename, ...(text.trim() ? { resume_text: text.slice(0, LIMIT), truncated: text.length > LIMIT } : { resume_text_error: "We couldn't read text from this file." }) });
  });
}

/** Page count of a PDF without rendering it (counts /Type /Page objects). */
export function pdfPages(buf: Buffer): number {
  const s = buf.toString("latin1");
  const m = s.match(/\/Type\s*\/Page(?![a-z])/g);
  return m ? m.length : 0;
}
