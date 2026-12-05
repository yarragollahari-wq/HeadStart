import { z } from "zod";
import { insert, now } from "../db.ts";
import { ApiError } from "../http.ts";
import { appUrl, newId, sleep } from "../util.ts";

/**
 * Single gateway for every model call. Everything goes through OpenRouter.
 * Set OPENROUTER_BASE_URL to point tests at scripts/mock-openrouter.ts.
 */
const base = () => (process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1").replace(/\/$/, "");

/** Model roles. Override any with an env var; defaults favour quality, the judge favours cost. */
export const MODELS = {
  get writer() { return process.env.MODEL_WRITER ?? "anthropic/claude-opus-5.5"; },
  get chat() { return process.env.MODEL_CHAT ?? "anthropic/claude-sonnet-5.5"; },
  get judge() { return process.env.MODEL_JUDGE ?? "anthropic/claude-haiku-5.5"; },
  get fast() { return process.env.MODEL_FAST ?? "anthropic/claude-haiku-5.5"; },
  get themes() { return process.env.MODEL_THEMES ?? "z-ai/glm-5.3-flash"; },
  get image() { return process.env.MODEL_IMAGE ?? "google/gemini-3-pro-image"; },
};

export type Msg = { role: "system" | "user" | "assistant" | "tool"; content: string | any[] | null; tool_calls?: ToolCall[]; tool_call_id?: string; name?: string;
  /** Thinking from a previous assistant turn, passed back unchanged so tool loops with thinking stay valid. */
  reasoning_details?: any[] };
export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type Usage = { input: number; output: number; cost: number | null };
export type Citation = { url: string; title: string | null; snippet: string | null };
export type ChatResult = { text: string; toolCalls: ToolCall[]; citations: Citation[]; usage: Usage; model: string; finishReason: string | null; raw: any; reasoningDetails?: any[] };
export type ChatOpts = {
  model: string; messages: Msg[]; temperature?: number; maxTokens?: number; tools?: any[]; toolChoice?: any;
  /** Answer with OpenRouter's web plugin; citations come back normalized. */
  webSearch?: boolean | { maxResults?: number };
  /** Restrict routing to zero-data-retention endpoints. */
  zdr?: boolean;
  responseFormat?: any;
  /** Ask reasoning models to think first. Streamed thinking comes back as `reasoning` events. */
  reasoning?: { effort: "low" | "medium" | "high" };
  /**
   * Think before answering, with an explicit thinking budget on top of the answer room (so thinking can never
   * crowd out the answer). Used by the content writer; see writerThinking(). Anthropic models think only at their
   * default temperature, so temperature is left out while thinking.
   */
  thinking?: Thinking;
  userId?: string | null; usageKind?: string; ref?: string;
  timeoutMs?: number; retries?: number; signal?: AbortSignal; extra?: Record<string, unknown>;
};

export type Thinking = "low" | "medium" | "high";
/** Thinking tokens per level, on top of the answer room. */
export const THINKING_BUDGET: Record<Thinking, number> = { low: 4_000, medium: 10_000, high: 24_000 };
const levelOf = (v: string | undefined, d: Thinking | null): Thinking | null => (v === "off" ? null : v === "low" || v === "medium" || v === "high" ? v : d);
/**
 * Effort for content writing. "long": blog posts, changelogs, GEO articles and their revisions (default high).
 * "short": social posts, the humanize pass, plans and reviews (default medium). MODEL_WRITER_EFFORT and
 * MODEL_WRITER_EFFORT_SHORT override (low | medium | high | off).
 */
export const writerThinking = (kind: "long" | "short"): Thinking | undefined =>
  (kind === "long" ? levelOf(process.env.MODEL_WRITER_EFFORT, "high") : levelOf(process.env.MODEL_WRITER_EFFORT_SHORT, "medium")) ?? undefined;
export const aiConfigured = () => !!process.env.OPENROUTER_API_KEY;
export function assertAi(): void {
  if (!aiConfigured()) throw new ApiError(503, "AI is not configured", { code: "ai_not_configured", recovery: "Add OPENROUTER_API_KEY to .env and restart the server." });
}
function headers() {
  return { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "Content-Type": "application/json", "HTTP-Referer": appUrl(), "X-Title": process.env.APP_NAME ?? "Headstart" };
}
/** Floor for max_tokens on every request. AI_MIN_MAX_TOKENS overrides (default 16,000). */
export const minMaxTokens = () => { const n = Number(process.env.AI_MIN_MAX_TOKENS); return Number.isFinite(n) && n > 0 ? n : 16_000; };
function payload(o: ChatOpts, stream: boolean) {
  const p: any = { model: o.model, messages: o.messages, stream, usage: { include: true } };
  if (o.temperature != null) p.temperature = o.temperature;
  // Every call gets generous room: a cap only limits the worst case (billing is per token written), and a reply
  // cut off mid-way is unusable. Smaller explicit caps are raised to the floor; larger ones are kept.
  p.max_tokens = Math.max(o.maxTokens ?? 0, minMaxTokens());
  if (o.thinking) {
    const budget = THINKING_BUDGET[o.thinking];
    p.max_tokens += budget;
    // Anthropic and Gemini take an exact thinking budget; others take an effort level.
    if (/^(anthropic|google)\//.test(o.model)) p.reasoning = { max_tokens: budget }; else p.reasoning = { effort: o.thinking };
    if (o.model.startsWith("anthropic/")) delete p.temperature;
  }
  if (o.tools?.length) { p.tools = o.tools; if (o.toolChoice) p.tool_choice = o.toolChoice; }
  if (o.responseFormat) p.response_format = o.responseFormat;
  if (o.webSearch) p.plugins = [{ id: "web", ...(typeof o.webSearch === "object" && o.webSearch.maxResults ? { max_results: o.webSearch.maxResults } : {}) }];
  if (o.zdr) p.provider = { zdr: true };
  if (o.reasoning && !o.thinking) p.reasoning = { effort: o.reasoning.effort };
  return { ...p, ...o.extra };
}
function logUsage(o: ChatOpts, u: Usage) {
  try { insert("usage_events", { id: newId("use"), user_id: o.userId ?? null, kind: o.usageKind ?? "ai", model: o.model, input_tokens: u.input, output_tokens: u.output, cost: u.cost, ref: o.ref ?? null, created_at: now() }); } catch { /* never fail a call over metering */ }
}
function citationsFrom(msg: any): Citation[] {
  const out = new Map<string, Citation>();
  for (const a of msg?.annotations ?? []) {
    const u = a?.url_citation ?? a;
    if (u?.url && !out.has(u.url)) out.set(u.url, { url: u.url, title: u.title ?? null, snippet: u.content ?? null });
  }
  return [...out.values()];
}
/** Usage of a model call made outside this module (the browser-use worker calls OpenRouter itself). */
export const recordUsage = (o: Pick<ChatOpts, "model" | "userId" | "usageKind" | "ref">, u: { input?: number; output?: number; cost?: number | null }) => logUsage({ ...o, messages: [] }, { input: u.input ?? 0, output: u.output ?? 0, cost: u.cost ?? null });
const usageOf = (u: any): Usage => ({ input: u?.prompt_tokens ?? 0, output: u?.completion_tokens ?? 0, cost: typeof u?.cost === "number" ? u.cost : null });

async function post(input: ChatOpts, stream: boolean): Promise<Response> {
  assertAi();
  let o = input;
  const retries = o.retries ?? 2;
  let last: any;
  let budgetWaits = 0;
  for (let attempt = 0; attempt <= retries; attempt++) {
    let permanent = false; let waitMs = 0;
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(new Error("Model call timed out")), o.timeoutMs ?? 180_000);
    const onAbort = () => ctl.abort(o.signal!.reason);
    o.signal?.addEventListener("abort", onAbort);
    try {
      const r = await fetch(`${base()}/chat/completions`, { method: "POST", headers: headers(), body: JSON.stringify(payload(o, stream)), signal: ctl.signal });
      if (r.ok) { clearTimeout(t); return r; }
      const text = await r.text();
      last = new ApiError(r.status === 402 ? 402 : 502, `OpenRouter ${r.status}: ${text.slice(0, 400)}`, { code: r.status === 402 ? "ai_credits_exhausted" : "ai_provider_error", recovery: r.status === 402 ? "Top up your OpenRouter credits." : undefined });
      // OpenRouter reserves each in-flight request's worst-case cost against the key. When parallel calls briefly
      // exceed it, the 402 says "in_flight_budget_exhausted": wait for others to settle and retry, outside the normal retry count.
      if (r.status === 402 && /in_flight_budget/i.test(text) && budgetWaits < 12) {
        budgetWaits++; attempt--;
        waitMs = Math.min(30_000, Math.max(1000, Number(r.headers.get("retry-after") ?? 0) * 1000 || 2000 * budgetWaits)) + Math.random() * 500;
      } else if (r.status === 400 && o.thinking && /think|reason|budget|temperature/i.test(text)) {
        // Never lose a piece of writing over a thinking setting: ask again without it, once.
        console.warn(`[ai] ${o.model} refused thinking (${text.slice(0, 160)}); retrying without it`);
        o = { ...o, thinking: undefined }; attempt--; continue;
      } else if (![408, 429, 500, 502, 503, 504].includes(r.status)) permanent = true;
      else if (r.status === 429 && r.headers.get("retry-after")) waitMs = Math.min(60_000, Number(r.headers.get("retry-after")) * 1000);
    } catch (e: any) {
      if (o.signal?.aborted) throw e;
      last = e;
    } finally { clearTimeout(t); o.signal?.removeEventListener("abort", onAbort); }
    if (permanent) throw last;
    if (waitMs) { await sleep(waitMs); continue; }
    if (attempt < retries) await sleep(1200 * 2 ** attempt + Math.random() * 400);
  }
  throw last;
}

/** Non-streaming completion. A reply cut off while thinking is asked again without thinking, so it is always complete. */
export async function chat(o: ChatOpts): Promise<ChatResult> {
  const first = await chatOnce(o);
  if (!o.thinking || first.finishReason !== "length") return first;
  console.warn(`[ai] ${o.model} ran out of room while thinking (${o.usageKind ?? "chat"}); asking again without thinking`);
  return chatOnce({ ...o, thinking: undefined });
}
async function chatOnce(o: ChatOpts): Promise<ChatResult> {
  const r = await post(o, false);
  const data: any = await r.json();
  if (data.error) throw new ApiError(502, `Model error: ${data.error.message ?? JSON.stringify(data.error)}`, { code: "ai_provider_error" });
  const choice = data.choices?.[0]; const msg = choice?.message ?? {};
  const usage = usageOf(data.usage); logUsage(o, usage);
  return { text: typeof msg.content === "string" ? msg.content : "", toolCalls: msg.tool_calls ?? [], citations: citationsFrom(msg), usage, model: data.model ?? o.model, finishReason: choice?.finish_reason ?? null, raw: data, ...(Array.isArray(msg.reasoning_details) && msg.reasoning_details.length ? { reasoningDetails: msg.reasoning_details } : {}) };
}

export type StreamEvent = { type: "text"; text: string } | { type: "reasoning"; text: string } | { type: "tool_call"; call: ToolCall } | { type: "done"; result: ChatResult };
/** Streaming completion. Yields text and reasoning deltas, assembled tool calls and a final result. */
export async function* chatStream(o: ChatOpts): AsyncGenerator<StreamEvent> {
  const r = await post(o, true);
  const reader = r.body!.getReader(); const dec = new TextDecoder();
  let buf = ""; let text = ""; let usage: Usage = { input: 0, output: 0, cost: null }; let finish: string | null = null; let model = o.model;
  const calls = new Map<number, ToolCall>(); const cites = new Map<string, Citation>();
  // Streamed thinking blocks arrive in pieces; merge them by index so they can be passed back intact.
  const details = new Map<number, any>();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const d = line.slice(5).trim();
      if (d === "[DONE]") continue;
      let j: any; try { j = JSON.parse(d); } catch { continue; }
      if (j.error) throw new ApiError(502, `Model error: ${j.error.message ?? "stream failed"}`, { code: "ai_provider_error" });
      if (j.model) model = j.model;
      if (j.usage) usage = usageOf(j.usage);
      const ch = j.choices?.[0]; if (!ch) continue;
      if (ch.finish_reason) finish = ch.finish_reason;
      const delta = ch.delta ?? {};
      if (typeof delta.reasoning === "string" && delta.reasoning) yield { type: "reasoning", text: delta.reasoning };
      for (const [n, d] of (Array.isArray(delta.reasoning_details) ? delta.reasoning_details : []).entries()) {
        const k = typeof d?.index === "number" ? d.index : n; const cur = details.get(k);
        if (!cur) { details.set(k, { ...d }); continue; }
        for (const f of ["text", "summary", "data"]) if (typeof d[f] === "string") cur[f] = (cur[f] ?? "") + d[f];
        for (const [f, v] of Object.entries(d)) if (!["text", "summary", "data"].includes(f) && v != null) cur[f] = v;
      }
      if (delta.content) { text += delta.content; yield { type: "text", text: delta.content }; }
      for (const c of citationsFrom(delta)) cites.set(c.url, c);
      for (const tc of delta.tool_calls ?? []) {
        const cur = calls.get(tc.index ?? 0) ?? { id: "", type: "function" as const, function: { name: "", arguments: "" } };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.function.name += tc.function.name;
        if (tc.function?.arguments) cur.function.arguments += tc.function.arguments;
        calls.set(tc.index ?? 0, cur);
      }
    }
  }
  const toolCalls = [...calls.values()];
  for (const call of toolCalls) yield { type: "tool_call", call };
  logUsage(o, usage);
  const reasoningDetails = [...details.entries()].sort((a, b) => a[0] - b[0]).map(([, d]) => d);
  yield { type: "done", result: { text, toolCalls, citations: [...cites.values()], usage, model, finishReason: finish, raw: null, ...(reasoningDetails.length ? { reasoningDetails } : {}) } };
}

/**
 * Structured output validated with zod. Sends a JSON schema when given, always validates locally,
 * and on invalid output retries once with the validation error fed back to the model.
 */
export async function structured<S extends z.ZodTypeAny>(o: Omit<ChatOpts, "responseFormat"> & { schema: S; schemaName?: string }): Promise<{ data: z.output<S>; result: ChatResult }> {
  const jsonSchema = z.toJSONSchema(o.schema, { target: "draft-7" });
  const instr = `Respond with only one JSON object that matches this JSON schema. No prose and no code fences.\n${JSON.stringify(jsonSchema)}`;
  let messages: Msg[] = [...o.messages, { role: "system", content: instr }];
  let lastErr = ""; let maxTokens = o.maxTokens; let cutOff = false; let corrected = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await chat({ ...o, maxTokens, messages, responseFormat: { type: "json_object" } });
    cutOff = result.finishReason === "length";
    if (cutOff || !result.text.trim()) {
      // A reply cut off at the length limit (or empty) is not something the model can correct by seeing it again:
      // ask again from the same conversation with more room, instead of feeding the broken half back.
      lastErr = cutOff ? `the answer was cut off at ${Math.max(maxTokens ?? 0, minMaxTokens())} tokens` : "the answer was empty";
      maxTokens = Math.min(Math.max(maxTokens ?? 0, minMaxTokens()) * 2, 32_000);
      continue;
    }
    const parsed = parseJsonLoose(result.text);
    const v = o.schema.safeParse(parsed);
    if (v.success) return { data: v.data, result };
    lastErr = parsed === null ? "the answer was not JSON" : v.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
    if (corrected) break;
    corrected = true;
    messages = [...messages, { role: "assistant", content: result.text }, { role: "user", content: `That did not validate: ${lastErr}. Return the corrected JSON object only.` }];
  }
  console.error(`[structured ${o.schemaName ?? "output"}] ${o.model}: ${lastErr}`);
  throw new ApiError(502, cutOff ? "The AI's answer was too long and got cut off" : "The AI returned an answer we could not read", {
    code: cutOff ? "ai_output_truncated" : "ai_invalid_output",
    recovery: "Try again. If it keeps happening, pick a shorter format or another model under Settings.",
    extra: { detail: lastErr },
  });
}
export function parseJsonLoose(s: string): unknown {
  const t = s.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
  try { return JSON.parse(t); } catch { /* fall through */ }
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch { /* fall through */ } }
  return null;
}

export type ModelInfo = { id: string; name: string; contextLength: number; pricing: { prompt: number; completion: number; webSearch: number | null }; supportsTools: boolean; nativeWebSearch: boolean; outputImage: boolean };
let catalog: { at: number; models: ModelInfo[] } | null = null;
/** Live OpenRouter catalog, cached for an hour. Public endpoint; works without a key. */
export async function listModels(): Promise<ModelInfo[]> {
  if (catalog && Date.now() - catalog.at < 3_600_000) return catalog.models;
  const r = await fetch(`${base()}/models`, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) { if (catalog) return catalog.models; throw new ApiError(502, `Could not load the model catalog (${r.status})`); }
  const j: any = await r.json();
  const models: ModelInfo[] = (j.data ?? []).filter((m: any) => !String(m.id).includes(":batch")).map((m: any) => ({
    id: m.id, name: m.name ?? m.id, contextLength: m.context_length ?? 0,
    pricing: { prompt: Number(m.pricing?.prompt ?? 0), completion: Number(m.pricing?.completion ?? 0), webSearch: m.pricing?.web_search != null ? Number(m.pricing.web_search) : null },
    supportsTools: (m.supported_parameters ?? []).includes("tools"),
    nativeWebSearch: m.pricing?.web_search != null && Number(m.pricing.web_search) > 0,
    outputImage: (m.architecture?.output_modalities ?? []).includes("image"),
  }));
  catalog = { at: Date.now(), models };
  return models;
}
/** Generate an image; returns bytes as a data URL plus any accompanying text. */
export async function generateImage(o: { prompt: string; model?: string; userId?: string | null; ref?: string; inputImages?: string[]; aspectRatio?: string }): Promise<{ dataUrl: string; text: string }> {
  const content: any[] = [{ type: "text", text: o.prompt }, ...(o.inputImages ?? []).map((url) => ({ type: "image_url", image_url: { url } }))];
  const res = await chat({ model: o.model ?? MODELS.image, messages: [{ role: "user", content }], userId: o.userId, usageKind: "image", ref: o.ref, timeoutMs: 240_000, extra: { modalities: ["image", "text"], ...(o.aspectRatio ? { image_config: { aspect_ratio: o.aspectRatio } } : {}) } });
  const img = res.raw?.choices?.[0]?.message?.images?.[0]?.image_url?.url;
  if (!img) throw new ApiError(502, "The image model returned no image", { code: "ai_invalid_output" });
  return { dataUrl: img, text: res.text };
}
