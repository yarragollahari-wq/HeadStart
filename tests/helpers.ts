import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Must be set before any server module loads. Each test file gets its own database.
const dir = mkdtempSync(path.join(tmpdir(), "hs-test-"));
process.on("exit", () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } });
process.env.DB_PATH = path.join(dir, "test.db");
process.env.DATA_DIR = dir;
process.env.NODE_ENV = "test";
process.env.ALLOW_PRIVATE_FETCH = "1";
process.env.OPENROUTER_API_KEY = "test-key";
process.env.APP_URL = "http://localhost:4540";
process.env.JOB_CONCURRENCY = "8";
// Tests inspect plain message text; withPromptCache has its own test in smoke.test.ts.
process.env.DISABLE_PROMPT_CACHE = "1";

const { startMock } = await import("../scripts/mock-openrouter.ts");
export const mock = await startMock();
process.env.OPENROUTER_BASE_URL = mock.url;

const { migrate } = await import("../server/lib/db.ts");
const { buildApp } = await import("../server/app.ts");
const { startJobs } = await import("../server/lib/jobs.ts");
migrate();
export const app = buildApp();
startJobs();

export type Client = { cookie: string; org?: string; bearer?: string; req: (method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<{ status: number; data: any; res: Response }>; get: (p: string) => Promise<any>; post: (p: string, b?: unknown) => Promise<any>; patch: (p: string, b?: unknown) => Promise<any>; put: (p: string, b?: unknown) => Promise<any>; del: (p: string) => Promise<any> };
/** Minimal API client over app.request(). get/post/… throw on a non-2xx status; req() returns it. */
export function client(init: Partial<Client> = {}): Client {
  const c: any = { cookie: "", ...init };
  c.req = async (method: string, p: string, body?: unknown, headers: Record<string, string> = {}) => {
    const h: Record<string, string> = { ...headers };
    if (c.cookie) h.cookie = c.cookie;
    if (c.bearer) h.authorization = `Bearer ${c.bearer}`;
    if (body !== undefined) h["content-type"] = "application/json";
    const res = await app.request(p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = res.headers.get("set-cookie"); if (sc) c.cookie = sc.split(";")[0];
    const text = await res.clone().text(); let data: any = text; try { data = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, data, res };
  };
  const ok = (m: string) => async (p: string, b?: unknown) => { const r = await c.req(m, p, b); if (r.status >= 400) throw new Error(`${m} ${p} → ${r.status}: ${JSON.stringify(r.data)}`); return r.data; };
  c.get = ok("GET"); c.post = ok("POST"); c.patch = ok("PATCH"); c.put = ok("PUT"); c.del = ok("DELETE");
  return c as Client;
}
let seq = 0;
/** Signs up a fresh user through the OTP flow and returns a logged-in client. */
export async function signedIn(email?: string): Promise<{ c: Client; userId: string; email: string }> {
  const c = client();
  const e = email ?? `user${++seq}-${Date.now() % 100000}@example.com`;
  const { dev_code } = await c.post("/api/auth/send-otp", { email: e });
  const r = await c.post("/api/auth/verify-otp", { email: e, code: dev_code });
  return { c, userId: r.user.id, email: e };
}
