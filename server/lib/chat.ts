import type { Context } from "hono";
import { all, get, insert, json, now, run, update } from "./db.ts";
import { newId } from "./util.ts";
import { notFound } from "./http.ts";
import { sse } from "./sse.ts";
import { runAgent, type Tool } from "./ai/agent.ts";
import { MODELS, assertAi, type Msg } from "./ai/openrouter.ts";

/**
 * Shared assistant engine for every chat surface (spec 04 §4, spec 01 §3.9, spec 05 TwinChat).
 * Stored message shape mirrors the AI SDK UIMessage the original uses:
 *   { id, role: "user"|"assistant", parts: [{type:"text",text} | {type:"tool-<name>", toolCallId, input, output, state:"output-available"|"output-error", errorText?} | {type:"data-<x>", data}] }
 * Wire format (SSE, one JSON per event):
 *   {type:"start", chatId, messageId} · {type:"text", text} · {type:"tool_start", id, name, args} · {type:"tool_end", id, name, result, error?} · {type:"data", name, data} · {type:"done", chatId, message} · {type:"error", error}
 */
export type UIPart = { type: string; [k: string]: any };
export type UIMessage = { id: string; role: "user" | "assistant"; parts: UIPart[]; createdAt?: string };
export type Chat = { id: string; user_id: string; surface: string; ref_id: string | null; title: string; messages: UIMessage[]; created_at: string; last_message_at: string };

export function createChat(userId: string, surface: string, refId: string | null = null, title = "New chat"): Chat {
  const id = newId("cht"); const t = now();
  insert("chats", { id, user_id: userId, surface, ref_id: refId, title, messages: [], created_at: t, last_message_at: t });
  return getChat(userId, id)!;
}
export function getChat(userId: string, id: string): Chat | undefined {
  const r = get<any>("SELECT * FROM chats WHERE id=? AND user_id=?", id, userId);
  return r ? { ...r, messages: json(r.messages, []) } : undefined;
}
export const listChats = (userId: string, surface?: string) =>
  all<any>(`SELECT id, surface, ref_id, title, created_at, last_message_at FROM chats WHERE user_id=? ${surface ? "AND surface=?" : ""} ORDER BY last_message_at DESC LIMIT 100`, userId, ...(surface ? [surface] : []));
export const renameChat = (userId: string, id: string, title: string) => run("UPDATE chats SET title=? WHERE id=? AND user_id=?", title.slice(0, 120), id, userId);
export const deleteChat = (userId: string, id: string) => run("DELETE FROM chats WHERE id=? AND user_id=?", id, userId);

/** UIMessages → OpenRouter messages (tool parts become assistant tool_calls + tool results). */
export function toModelMessages(msgs: UIMessage[]): Msg[] {
  const out: Msg[] = [];
  for (const m of msgs) {
    const text = m.parts.filter((p) => p.type === "text").map((p) => p.text).join("\n");
    if (m.role === "user") {
      const files = m.parts.filter((p) => p.type === "file" && p.text).map((p) => `\n\n[Attached file ${p.filename}]\n${p.text}`).join("");
      out.push({ role: "user", content: text + files });
      continue;
    }
    const tools = m.parts.filter((p) => p.type.startsWith("tool-"));
    if (tools.length) {
      out.push({ role: "assistant", content: null, tool_calls: tools.map((p) => ({ id: p.toolCallId, type: "function", function: { name: p.type.slice(5), arguments: JSON.stringify(p.input ?? {}) } })) });
      for (const p of tools) out.push({ role: "tool", tool_call_id: p.toolCallId, name: p.type.slice(5), content: JSON.stringify(p.state === "output-error" ? { error: p.errorText } : p.output ?? null) });
    }
    if (text) out.push({ role: "assistant", content: text });
  }
  return out;
}

/**
 * Stream one assistant turn. Appends the user message, runs the tool loop, persists the assistant message.
 * `title` is called once for a brand-new chat to name it from the first user message.
 */
export function streamChatTurn(c: Context, o: {
  userId: string; chat: Chat; userMessage: UIMessage; system: string; tools: Tool[]; model?: string; maxSteps?: number;
  /** Extra parts (e.g. data-sources) appended to the assistant message after the run. */
  finalize?: (msg: UIMessage) => UIPart[] | Promise<UIPart[]>;
}) {
  return sse(c, async (send, signal) => {
    assertAi();
    const chat = o.chat;
    const history = [...chat.messages, { ...o.userMessage, createdAt: now() }];
    const assistant: UIMessage = { id: newId("msg"), role: "assistant", parts: [], createdAt: now() };
    await send({ type: "start", chatId: chat.id, messageId: assistant.id });
    let textBuf = "";
    const argsById = new Map<string, unknown>();
    const flushText = () => { if (textBuf) { assistant.parts.push({ type: "text", text: textBuf }); textBuf = ""; } };
    const r = await runAgent({
      model: o.model ?? MODELS.chat, userId: o.userId, usageKind: `chat:${chat.surface}`, ref: chat.id, maxSteps: o.maxSteps ?? 8,
      messages: [{ role: "system", content: o.system }, ...toModelMessages(history)], tools: o.tools,
      onEvent: async (e) => {
        if (signal.aborted) return;
        if (e.type === "text") { textBuf += e.text; await send({ type: "text", text: e.text }); }
        else if (e.type === "tool_start") { flushText(); argsById.set(e.id, e.args); await send(e); }
        else if (e.type === "tool_end") {
          assistant.parts.push({ type: `tool-${e.name}`, toolCallId: e.id, input: argsById.get(e.id), output: e.result, state: e.error ? "output-error" : "output-available", ...(e.error ? { errorText: e.error } : {}) });
          await send(e);
        }
      },
    });
    flushText();
    if (!assistant.parts.some((p) => p.type === "text") && r.text) assistant.parts.push({ type: "text", text: r.text });
    for (const p of (await o.finalize?.(assistant)) ?? []) { assistant.parts.push(p); await send({ type: "data", name: p.type.replace(/^data-/, ""), data: p.data }); }
    const first = !chat.messages.length;
    const title = first ? (o.userMessage.parts.find((p) => p.type === "text")?.text ?? "New chat").slice(0, 60) : chat.title;
    update("chats", { id: chat.id }, { messages: [...history, assistant], last_message_at: now(), title });
    await send({ type: "done", chatId: chat.id, message: assistant, title });
  });
}
export const textMessage = (text: string, parts: UIPart[] = []): UIMessage => ({ id: newId("msg"), role: "user", parts: [{ type: "text", text }, ...parts] });
export { notFound };
