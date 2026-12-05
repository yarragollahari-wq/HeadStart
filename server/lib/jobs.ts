import { all, get, insert, now, run, update, json } from "./db.ts";
import { newId } from "./util.ts";

export type JobCtx = { id: string; userId: string | null; attempt: number; setStep: (step: string) => void; signal: AbortSignal };
type Handler = (payload: any, ctx: JobCtx) => Promise<unknown>;
const handlers = new Map<string, Handler>();
const crons: { name: string; everyMs: number; fn: () => Promise<void> | void; last: number }[] = [];

/** Register a durable background job handler by type. */
export function registerJob(type: string, fn: Handler): void { handlers.set(type, fn); }
/** Periodic in-process task. Runs every everyMs while the server is up. */
export function registerCron(name: string, everyMs: number, fn: () => Promise<void> | void): void { crons.push({ name, everyMs, fn, last: Date.now() }); }
/** Queue a job. Survives restarts: running jobs interrupted by a restart go back to queued or fail. */
export function enqueue(type: string, payload: unknown, opts: { userId?: string | null; runAt?: Date; maxAttempts?: number } = {}): string {
  const id = newId("job");
  insert("jobs", { id, user_id: opts.userId ?? null, type, payload: payload ?? {}, run_at: (opts.runAt ?? new Date()).toISOString(), max_attempts: opts.maxAttempts ?? 1, created_at: now() });
  kick();
  return id;
}
export const getJob = (id: string) => {
  const j = get<any>("SELECT * FROM jobs WHERE id=?", id);
  return j ? { ...j, payload: json(j.payload), result: json(j.result, null) } : undefined;
};
const MAX_CONCURRENT = Number(process.env.JOB_CONCURRENCY ?? 6);
let running = 0; let timer: NodeJS.Timeout | null = null; let started = false;
const active = new Map<string, AbortController>();

function kick() { if (started) setImmediate(tick); }
function tick() {
  while (running < MAX_CONCURRENT) {
    const j = get<any>("SELECT * FROM jobs WHERE status='queued' AND run_at<=? ORDER BY run_at LIMIT 1", now());
    if (!j) return;
    const claimed = run("UPDATE jobs SET status='running', locked_at=?, attempts=attempts+1 WHERE id=? AND status='queued'", now(), j.id);
    if (!claimed) continue;
    running++;
    void exec({ ...j, attempts: j.attempts + 1 }).finally(() => { running--; kick(); });
  }
}
async function exec(j: any) {
  const h = handlers.get(j.type);
  const ctl = new AbortController(); active.set(j.id, ctl);
  try {
    if (!h) throw new Error(`No handler for job type ${j.type}`);
    const result = await h(json(j.payload), { id: j.id, userId: j.user_id, attempt: j.attempts, signal: ctl.signal, setStep: (step) => { update("jobs", { id: j.id }, { step }); } });
    update("jobs", { id: j.id }, { status: "completed", result: result ?? null, finished_at: now(), error: null });
  } catch (e: any) {
    const msg = e?.message ?? String(e);
    if (j.attempts < j.max_attempts) update("jobs", { id: j.id }, { status: "queued", run_at: new Date(Date.now() + 30_000 * j.attempts).toISOString(), error: msg });
    else update("jobs", { id: j.id }, { status: "failed", finished_at: now(), error: msg });
    if (process.env.NODE_ENV !== "test") console.error(`[job ${j.type} ${j.id}] ${msg}`);
  } finally { active.delete(j.id); }
}
export function startJobs(): void {
  if (started) return;
  started = true;
  run("UPDATE jobs SET status='queued', run_at=? WHERE status='running' AND attempts<max_attempts", now());
  run("UPDATE jobs SET status='failed', finished_at=?, error='Interrupted by a server restart' WHERE status='running'", now());
  timer = setInterval(() => {
    tick();
    const t = Date.now();
    for (const c of crons) if (t - c.last >= c.everyMs) { c.last = t; Promise.resolve().then(c.fn).catch((e) => console.error(`[cron ${c.name}]`, e)); }
  }, 1000);
  timer.unref();
}
/** Wait for a job to reach a terminal state. Tests and synchronous API routes use this. */
export async function waitForJob(id: string, timeoutMs = 240_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const j = getJob(id);
    if (j && (j.status === "completed" || j.status === "failed")) return j;
    await new Promise((r) => setTimeout(r, 100));
  }
  return getJob(id);
}
export const pendingJobs = (userId: string, type: string) => all<any>("SELECT * FROM jobs WHERE user_id=? AND type=? AND status IN ('queued','running')", userId, type);
