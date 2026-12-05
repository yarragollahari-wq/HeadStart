import type { Context, MiddlewareHandler } from "hono";
import { z } from "zod";

/** Every API failure uses this shape: { error, code?, recovery? }. */
export class ApiError extends Error {
  status: number; code?: string; recovery?: string; extra?: Record<string, unknown>;
  constructor(status: number, error: string, opts: { code?: string; recovery?: string; extra?: Record<string, unknown> } = {}) {
    super(error); this.status = status; this.code = opts.code; this.recovery = opts.recovery; this.extra = opts.extra;
  }
}
export const notFound = (what = "Resource") => new ApiError(404, `${what} not found`, { code: "not_found" });
export const badRequest = (msg: string, code = "invalid_request") => new ApiError(400, msg, { code });
export const conflict = (msg: string, code = "conflict") => new ApiError(409, msg, { code });
export const forbidden = (msg = "You do not have access to this resource") => new ApiError(403, msg, { code: "forbidden" });

/** Parse and validate a JSON body with zod; 400 with a readable message on failure. */
export async function body<S extends z.ZodTypeAny>(c: Context, schema: S): Promise<z.output<S>> {
  let raw: unknown;
  try { raw = await c.req.json(); } catch { raw = {}; }
  const r = schema.safeParse(raw);
  if (!r.success) throw validation(r.error);
  return r.data;
}
/** Validate the query string with zod. Numbers should use z.coerce. */
export function query<S extends z.ZodTypeAny>(c: Context, schema: S): z.output<S> {
  // Repeated params (status=a&status=b) arrive comma-joined, the same as status=a,b.
  const raw = Object.fromEntries(Object.entries(c.req.queries()).map(([k, v]) => [k, v.length > 1 ? v.join(",") : v[0]]));
  const r = schema.safeParse(raw);
  if (!r.success) throw validation(r.error);
  return r.data;
}
function validation(e: z.ZodError) {
  const msg = e.issues.slice(0, 3).map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
  return new ApiError(400, msg, { code: "invalid_request" });
}

type Win = { n: number; reset: number };
const windows = new Map<string, Win>();
/** Fixed-window limiter. Sets X-RateLimit-* and answers 429 + { error, limit, remaining, reset }. */
export function rateLimit(opts: { limit: number; windowMs: number; key: (c: Context) => string }): MiddlewareHandler {
  return async (c, next) => {
    const k = `${c.req.routePath}:${opts.key(c)}`; const t = Date.now();
    let w = windows.get(k);
    if (!w || w.reset <= t) { w = { n: 0, reset: t + opts.windowMs }; windows.set(k, w); }
    w.n++;
    const remaining = Math.max(0, opts.limit - w.n); const reset = Math.ceil(w.reset / 1000);
    c.header("X-RateLimit-Limit", String(opts.limit)); c.header("X-RateLimit-Remaining", String(remaining)); c.header("X-RateLimit-Reset", String(reset));
    c.header("RateLimit-Limit", String(opts.limit)); c.header("RateLimit-Remaining", String(remaining)); c.header("RateLimit-Reset", String(Math.max(0, Math.ceil((w.reset - t) / 1000))));
    if (w.n > opts.limit) {
      c.header("Retry-After", String(Math.ceil((w.reset - t) / 1000)));
      return c.json({ error: "Rate limit exceeded", limit: opts.limit, remaining: 0, reset: w.reset }, 429);
    }
    await next();
  };
}
export const pagination = (page: number, limit: number, total: number) => ({
  limit, currentPage: page, nextPage: page * limit < total ? page + 1 : null, previousPage: page > 1 ? page - 1 : null,
  totalPages: Math.max(1, Math.ceil(total / limit)), totalItems: total,
});
