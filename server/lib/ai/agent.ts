import { z } from "zod";
import { chatStream, type ChatOpts, type ChatResult, type Msg, type ToolCall } from "./openrouter.ts";

export type Tool = {
  name: string; description: string; schema: z.ZodTypeAny;
  /** Returned value is JSON-encoded for the model. Throw to report a tool error to the model. */
  run: (args: any) => Promise<unknown> | unknown;
  /** When true the loop stops after this tool has run (for submit/skip style tools). */
  terminal?: boolean;
};
export type AgentEvent =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "tool_start"; id: string; name: string; args: unknown }
  | { type: "tool_end"; id: string; name: string; result: unknown; error?: string }
  | { type: "step"; step: number };

export const toOpenAiTool = (t: Tool) => ({
  type: "function",
  function: { name: t.name, description: t.description, parameters: z.toJSONSchema(t.schema, { target: "draft-7" }) },
});

/**
 * Anthropic bills repeated context at about a tenth of the price when it is marked cacheable.
 * A tool loop resends the whole conversation every step, so mark the system prompt and the newest message:
 * each step then reads everything before it from cache. Other providers cache automatically or ignore this.
 * Only the request copy changes; the caller's messages stay plain.
 */
export function withPromptCache(model: string, messages: Msg[]): Msg[] {
  if (!model.startsWith("anthropic/") || process.env.DISABLE_PROMPT_CACHE === "1") return messages;
  const mark = (m: Msg): Msg => {
    if (typeof m.content !== "string" || !m.content) return m;
    return { ...m, content: [{ type: "text", text: m.content, cache_control: { type: "ephemeral" } }] };
  };
  const out = [...messages];
  const sys = out.findIndex((m) => m.role === "system");
  if (sys >= 0) out[sys] = mark(out[sys]!);
  // The newest user or tool message closes the cached prefix for the next step.
  for (let i = out.length - 1; i > sys; i--) { if (out[i]!.role === "user" || out[i]!.role === "tool") { out[i] = mark(out[i]!); break; } }
  return out;
}

/**
 * Tool loop over OpenRouter. Works for any model with tool support.
 * Returns the full message list so a caller can persist the conversation.
 */
export async function runAgent(o: Omit<ChatOpts, "tools" | "toolChoice"> & { tools: Tool[]; maxSteps?: number; onEvent?: (e: AgentEvent) => void | Promise<void> }): Promise<{ text: string; messages: Msg[]; terminal: { name: string; args: any; result: unknown } | null; results: ChatResult[] }> {
  const messages = [...o.messages];
  const byName = new Map(o.tools.map((t) => [t.name, t]));
  const results: ChatResult[] = [];
  let text = "";
  for (let step = 0; step < (o.maxSteps ?? 12); step++) {
    await o.onEvent?.({ type: "step", step });
    let done: ChatResult | null = null;
    for await (const e of chatStream({ ...o, messages: withPromptCache(o.model, messages), tools: o.tools.map(toOpenAiTool) })) {
      if (e.type === "text") await o.onEvent?.({ type: "text", text: e.text });
      else if (e.type === "reasoning") await o.onEvent?.({ type: "reasoning", text: e.text });
      else if (e.type === "done") done = e.result;
    }
    if (!done) throw new Error("Model stream ended without a result");
    results.push(done);
    text = done.text || text;
    if (!done.toolCalls.length) return { text, messages: [...messages, { role: "assistant", content: done.text }], terminal: null, results };
    messages.push({ role: "assistant", content: done.text || null, tool_calls: done.toolCalls, ...(done.reasoningDetails ? { reasoning_details: done.reasoningDetails } : {}) });
    let terminal: { name: string; args: any; result: unknown } | null = null;
    for (const call of done.toolCalls) {
      const r = await execute(call, byName, o.onEvent);
      messages.push({ role: "tool", tool_call_id: call.id, name: call.function.name, content: JSON.stringify(r.output) });
      if (r.terminal) terminal = { name: call.function.name, args: r.args, result: r.output };
    }
    if (terminal) return { text, messages, terminal, results };
  }
  return { text, messages, terminal: null, results };
}
async function execute(call: ToolCall, byName: Map<string, Tool>, onEvent?: (e: AgentEvent) => void | Promise<void>) {
  const tool = byName.get(call.function.name);
  let args: unknown = {};
  try { args = JSON.parse(call.function.arguments || "{}"); } catch { /* validated below */ }
  await onEvent?.({ type: "tool_start", id: call.id, name: call.function.name, args });
  const fail = async (error: string) => { await onEvent?.({ type: "tool_end", id: call.id, name: call.function.name, result: null, error }); return { output: { error }, terminal: false, args }; };
  if (!tool) return fail(`Unknown tool ${call.function.name}`);
  const parsed = tool.schema.safeParse(args);
  if (!parsed.success) return fail(`Invalid arguments: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  try {
    const output = await tool.run(parsed.data);
    await onEvent?.({ type: "tool_end", id: call.id, name: call.function.name, result: output });
    return { output, terminal: !!tool.terminal, args: parsed.data };
  } catch (e: any) { return fail(e?.message ?? String(e)); }
}
