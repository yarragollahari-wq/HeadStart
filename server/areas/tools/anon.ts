import type { Hono, Context } from "hono";
import { z } from "zod";
import { all, get, insert, json, now, run } from "../../lib/db.ts";
import { newId } from "../../lib/util.ts";
import { body, forbidden, notFound, rateLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/auth.ts";
import { createChat } from "../../lib/chat.ts";
import { update } from "../../lib/db.ts";
import { MODELS, structured } from "../../lib/ai/openrouter.ts";
import { FREE_TOOLS, buildPrompt, toolBySlug, OPTION_KIND_LABELS } from "./catalog.ts";

/**
 * Anonymous tool runs (spec 04 §3.3): a signed-out visitor runs a free tool on a public page, then signs in and the
 * run is claimed into their Free Tools history as a chat they can continue.
 */
type RunResult = { options?: { text: string; label?: string }[]; keywords?: { score?: number; matched?: string[]; missing?: { keyword: string }[] }; groups?: { level: string; questions: string[] }[]; text?: string };

export async function runAnonymousTool(slug: string, input: string): Promise<RunResult> {
  const tool = toolBySlug(slug)!;
  const prompt = buildPrompt(slug, input)!;
  const system = { role: "system" as const, content: "You are a career writing assistant. Follow the user's instructions exactly and return only the requested JSON." };
  if (tool.card === "showOptions") {
    const { data } = await structured({ model: MODELS.fast, usageKind: "anon_tool", schemaName: "options", messages: [system, { role: "user", content: `${prompt}\n\nReturn each item (bullet, headline, synonym, skills group...) as one option with an optional short label.` }], schema: z.object({ options: z.array(z.object({ text: z.string().min(1).max(4000), label: z.string().max(80).optional() })).min(1).max(12) }) });
    return { options: data.options };
  }
  if (tool.card === "showInterviewPrep") {
    const { data } = await structured({ model: MODELS.fast, usageKind: "anon_tool", schemaName: "questions", messages: [system, { role: "user", content: prompt }], schema: z.object({ groups: z.array(z.object({ level: z.enum(["basic", "medium", "hard"]), questions: z.array(z.string().max(600)).min(1).max(10) })).min(1).max(3) }) });
    return { groups: data.groups, options: data.groups.flatMap((g) => g.questions.map((q) => ({ text: q, label: g.level }))) };
  }
  if (slug === "resume-keyword-scanner") {
    const { data } = await structured({ model: MODELS.fast, usageKind: "anon_tool", schemaName: "keywords", messages: [system, { role: "user", content: `${prompt}\n\nReturn the match score, the keywords found in both, and the keywords missing from the resume.` }], schema: z.object({ score: z.number().min(0).max(100), matched: z.array(z.string().max(80)).max(60), missing: z.array(z.string().max(80)).max(60) }) });
    return { keywords: { score: Math.round(data.score), matched: data.matched, missing: data.missing.map((keyword) => ({ keyword })) } };
  }
  const { data } = await structured({ model: MODELS.fast, usageKind: "anon_tool", schemaName: "jd_keywords", messages: [system, { role: "user", content: `${prompt}\n\nReturn every keyword as a flat list.` }], schema: z.object({ keywords: z.array(z.string().max(80)).min(1).max(80) }) });
  return { keywords: { missing: data.keywords.map((keyword) => ({ keyword })) } };
}

const runRow = (r: any) => ({ run_id: r.id, tool_slug: r.tool_slug, input: r.input, chat_id: r.chat_id, ...json<RunResult>(r.result, {}) });

/** Turn a run into a Free Tools chat whose first exchange is the visitor's input and the card they saw. */
function claimRun(userId: string, r: any): string {
  const tool = toolBySlug(r.tool_slug);
  const res = json<RunResult>(r.result, {});
  const ch = createChat(userId, "free-tools", null, tool?.name ?? "Free tool");
  run("INSERT OR REPLACE INTO tool_chat_meta (chat_id, chat_task, entity_type, title_auto, titled_at) VALUES (?,?,?,?,?)", ch.id, r.tool_slug, null, 1, now());
  const call = newId("anon");
  const card = tool?.card === "showOptions" && res.options ? { type: "tool-showOptions", toolCallId: call, input: { kind: tool.optionsKind, title: tool.optionsKind ? OPTION_KIND_LABELS[tool.optionsKind] : undefined, options: res.options }, output: { status: "shown" }, state: "output-available" }
    : tool?.card === "showInterviewPrep" && res.groups ? { type: "tool-showInterviewPrep", toolCallId: call, input: { groups: res.groups }, output: { status: "shown" }, state: "output-available" }
    : res.keywords ? { type: "tool-showKeywordMatch", toolCallId: call, input: { title: "Keywords", coverage: res.keywords.score, matched: res.keywords.matched ?? [], missing: (res.keywords.missing ?? []).map((k) => k.keyword) }, output: { status: "shown" }, state: "output-available" }
    : { type: "text", text: res.text ?? "" };
  const t = r.created_at;
  update("chats", { id: ch.id }, { messages: [
    { id: newId("msg"), role: "user", createdAt: t, parts: [{ type: "text", text: r.input }] },
    { id: newId("msg"), role: "assistant", createdAt: t, parts: [{ type: "text", text: "Here's what I generated for you." }, card] },
  ], last_message_at: now() });
  run("UPDATE anonymous_tool_runs SET user_id=?, chat_id=?, claimed_at=? WHERE id=?", userId, ch.id, now(), r.id);
  return ch.id;
}

const ip = (c: Context) => c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
export function mountAnon(app: Hono) {
  app.post("/api/anonymous-tool-run", rateLimit({ limit: 10, windowMs: 60_000, key: ip }), async (c) => {
    const b = await body(c, z.object({ anon_id: z.string().min(8).max(64), tool_slug: z.enum(FREE_TOOLS.map((t) => t.slug) as [string, ...string[]]), input: z.string().trim().min(3).max(8000) }));
    const result = await runAnonymousTool(b.tool_slug, b.input);
    const id = newId("arun");
    insert("anonymous_tool_runs", { id, anon_id: b.anon_id, tool_slug: b.tool_slug, input: b.input, result, created_at: now() });
    return c.json({ run_id: id, ...result });
  });
  app.get("/api/anonymous-tool-run/:run", (c) => {
    const r = get<any>("SELECT * FROM anonymous_tool_runs WHERE id=?", c.req.param("run"));
    if (!r) throw notFound("Run");
    const me = c.get("auth")?.user;
    if (r.user_id ? r.user_id !== me?.id : r.anon_id !== c.req.query("anon")) throw forbidden();
    return c.json(runRow(r));
  });
  app.post("/api/anonymous-tool-run/claim", async (c) => {
    const u = requireUser(c);
    const b = await body(c, z.object({ anon_id: z.string().min(8).max(64) }));
    const chats = all<any>("SELECT * FROM anonymous_tool_runs WHERE anon_id=? AND (user_id IS NULL OR user_id=?) ORDER BY created_at", b.anon_id, u.id)
      .map((r) => ({ run_id: r.id, chat_id: r.user_id ? r.chat_id : claimRun(u.id, r) }));
    return c.json({ chats });
  });
}
