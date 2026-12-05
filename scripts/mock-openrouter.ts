import { createServer, type Server } from "node:http";

/**
 * Local stand-in for OpenRouter for tests and UI walkthroughs. Not used in production.
 * Default behaviour synthesizes schema-valid JSON for structured requests and plausible text otherwise.
 * Tests can override with mock.handler = (req) => ({ content, annotations, tool_calls, images }) | null.
 */
export type MockReq = { model: string; messages: any[]; tools?: any[]; plugins?: any[]; stream?: boolean; response_format?: any; [k: string]: any };
export type MockReply = { content?: string; annotations?: any[]; tool_calls?: { name: string; arguments: unknown }[]; images?: string[]; status?: number; error?: string; finish?: string; reasoning_details?: any[] };
export type Mock = { url: string; calls: MockReq[]; handler: ((r: MockReq) => MockReply | null | undefined) | null; close: () => Promise<void> };

function fromSchema(s: any, key = ""): any {
  if (!s) return null;
  if (s.anyOf || s.oneOf) { const opts = s.anyOf ?? s.oneOf; return fromSchema(opts.find((o: any) => o.type !== "null") ?? opts[0], key); }
  if (s.const !== undefined) return s.const;
  if (s.enum) return s.enum[0];
  const t = Array.isArray(s.type) ? s.type.find((x: string) => x !== "null") : s.type;
  if (t === "object") return Object.fromEntries(Object.entries(s.properties ?? {}).map(([k, v]) => [k, fromSchema(v, k)]));
  if (t === "array") return Array.from({ length: Math.max(s.minItems ?? 1, 1) }, () => fromSchema(s.items, key));
  if (t === "number" || t === "integer") return s.minimum ?? 1;
  if (t === "boolean") return true;
  const base = `mock ${key || "value"} text`;
  return (s.format === "uri" || /url/i.test(key)) ? "https://example.com/" : base.padEnd(s.minLength ?? 0, " x").slice(0, s.maxLength ?? 400);
}
function defaultReply(r: MockReq): MockReply {
  const text = r.messages.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? ""))).join("\n");
  const m = text.match(/matches this JSON schema\. No prose and no code fences\.\n(\{[\s\S]*\})\s*$/);
  if (m) { try { return { content: JSON.stringify(fromSchema(JSON.parse(m[1]!))) }; } catch { /* fall through */ } }
  if (r.modalities?.includes("image")) return { content: "Here is the image.", images: ["data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="] };
  if (r.plugins?.some((p: any) => p.id === "web")) return { content: "Popular options include Globex and Initech. Many teams also compare them with newer tools.", annotations: [{ type: "url_citation", url_citation: { url: "https://www.g2.com/categories/example", title: "Best tools on G2", content: "Globex and Initech rank highly." } }, { type: "url_citation", url_citation: { url: "https://www.reddit.com/r/saas/comments/abc/what_do_you_use/", title: "What do you use?", content: "We use Globex." } }] };
  return { content: "This is a mock model response." };
}
export async function startMock(port = 0): Promise<Mock> {
  const mock: Mock = { url: "", calls: [], handler: null, close: async () => {} };
  const server: Server = createServer((req, res) => {
    if (req.method === "GET" && req.url?.endsWith("/models")) {
      res.setHeader("content-type", "application/json");
      const m = (id: string, ws: string | null, image = false) => ({ id, name: id, context_length: 200000, pricing: { prompt: "0.000001", completion: "0.000002", ...(ws ? { web_search: ws } : {}) }, supported_parameters: ["tools", "response_format"], architecture: { output_modalities: image ? ["image", "text"] : ["text"] } });
      return void res.end(JSON.stringify({ data: [m("anthropic/claude-opus-5.5", "0.01"), m("anthropic/claude-sonnet-5.5", "0.01"), m("anthropic/claude-haiku-5.5", "0.01"), m("openai/gpt-6-sol", "0.01"), m("google/gemini-3.8-flash", "0.014"), m("perplexity/sonar-pro", "0.005"), m("x-ai/grok-4.7", "0.005"), m("deepseek/deepseek-v4.1-flash", null), m("z-ai/glm-5.3-flash", null), m("google/gemini-3-pro-image", null, true)] }));
    }
    let raw = ""; req.on("data", (d) => (raw += d));
    req.on("end", () => {
      let body: MockReq; try { body = JSON.parse(raw); } catch { res.statusCode = 400; return void res.end("bad json"); }
      mock.calls.push(body);
      const reply = mock.handler?.(body) ?? defaultReply(body);
      if (reply.status && reply.status >= 400) { res.statusCode = reply.status; return void res.end(JSON.stringify({ error: { message: reply.error ?? "mock failure" } })); }
      const usage = { prompt_tokens: 10, completion_tokens: 20, cost: 0.0001 };
      const tool_calls = reply.tool_calls?.map((t, i) => ({ id: `call_${i}_${Date.now()}`, type: "function", function: { name: t.name, arguments: typeof t.arguments === "string" ? t.arguments : JSON.stringify(t.arguments) } }));
      const message: any = { role: "assistant", content: reply.content ?? null, annotations: reply.annotations, tool_calls, images: reply.images?.map((url) => ({ type: "image_url", image_url: { url } })), ...(reply.reasoning_details ? { reasoning_details: reply.reasoning_details } : {}) };
      if (!body.stream) { res.setHeader("content-type", "application/json"); return void res.end(JSON.stringify({ id: "gen", model: body.model, choices: [{ message, finish_reason: reply.finish ?? (tool_calls ? "tool_calls" : "stop") }], usage })); }
      res.setHeader("content-type", "text/event-stream");
      const send = (o: any) => res.write(`data: ${JSON.stringify(o)}\n\n`);
      // Thinking arrives first, split in two pieces per block like the real stream.
      for (const d of reply.reasoning_details ?? []) { const t = String(d.text ?? ""); const h = Math.ceil(t.length / 2); send({ model: body.model, choices: [{ delta: { reasoning: t.slice(0, h), reasoning_details: [{ ...d, text: t.slice(0, h), signature: undefined }] } }] }); send({ model: body.model, choices: [{ delta: { reasoning: t.slice(h), reasoning_details: [{ index: d.index, type: d.type, text: t.slice(h), signature: d.signature }] } }] }); }
      for (const chunk of (reply.content ?? "").match(/.{1,24}/gs) ?? []) send({ model: body.model, choices: [{ delta: { content: chunk } }] });
      if (reply.annotations) send({ model: body.model, choices: [{ delta: { annotations: reply.annotations } }] });
      tool_calls?.forEach((t, index) => send({ model: body.model, choices: [{ delta: { tool_calls: [{ index, ...t }] } }] }));
      send({ model: body.model, choices: [{ delta: {}, finish_reason: reply.finish ?? (tool_calls ? "tool_calls" : "stop") }], usage });
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  const addr = server.address() as any;
  mock.url = `http://127.0.0.1:${addr.port}/api/v1`;
  mock.close = () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); });
  return mock;
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const m = await startMock(Number(process.env.MOCK_PORT ?? 4599));
  console.log(`Mock OpenRouter at ${m.url}`);
}
