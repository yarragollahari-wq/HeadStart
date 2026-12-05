import type { Context } from "hono";
import { streamSSE } from "hono/streaming";

/** Server-sent events: every event is one `data: <json>` line. The client helper is web/src/lib/api.ts stream(). */
export function sse(c: Context, fn: (send: (e: unknown) => Promise<void>, signal: AbortSignal) => Promise<void>) {
  return streamSSE(c, async (s) => {
    const ctl = new AbortController();
    s.onAbort(() => ctl.abort());
    const send = async (e: unknown) => { if (!ctl.signal.aborted) await s.writeSSE({ data: JSON.stringify(e) }); };
    try { await fn(send, ctl.signal); }
    catch (e: any) { await send({ type: "error", error: e?.message ?? String(e), code: e?.code }); }
  });
}
