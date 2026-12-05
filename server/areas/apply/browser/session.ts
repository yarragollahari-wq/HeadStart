/**
 * Headless Chrome for the apply workers (playwright-core + CHROME_PATH, always headless). One shared browser,
 * one isolated context per application, closed when idle. While a run is open we take a JPEG of the page every
 * second: that is the "Watch it live" view (served over SSE and as a single frame).
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const DEFAULT_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
export const chromePath = () => process.env.CHROME_PATH || DEFAULT_CHROME;
export const chromeAvailable = () => existsSync(chromePath());

let browserP: Promise<any> | null = null;
let open = 0; let idle: NodeJS.Timeout | null = null;
async function browser() {
  if (!browserP) {
    const { chromium } = await import("playwright-core");
    browserP = chromium.launch({ executablePath: chromePath(), headless: true, args: ARGS }).catch((e: unknown) => { browserP = null; throw e; });
  }
  return browserP;
}
function scheduleClose() {
  if (idle) clearTimeout(idle);
  idle = setTimeout(async () => { if (open === 0 && browserP) { const b = await browserP.catch(() => null); browserP = null; await b?.close().catch(() => {}); } }, 30_000);
  idle.unref();
}
export async function closeApplyBrowser() { const b = browserP ? await browserP.catch(() => null) : null; browserP = null; await b?.close().catch(() => {}); }

// ---------- Live view ----------
type Frame = { jpeg: Buffer; at: string; url: string };
const frames = new Map<string, Frame>();
const listeners = new Map<string, Set<(f: Frame | null) => void>>();
export const latestFrame = (appId: string) => frames.get(appId) ?? null;
export const isLive = (appId: string) => frames.has(appId) && live.has(appId);
const live = new Set<string>();
export function onFrame(appId: string, fn: (f: Frame | null) => void) {
  let s = listeners.get(appId); if (!s) listeners.set(appId, (s = new Set()));
  s.add(fn); return () => { s!.delete(fn); };
}
const emit = (appId: string, f: Frame | null) => { for (const fn of listeners.get(appId) ?? []) { try { fn(f); } catch { /* */ } } };
export let frameCount = 0;

export type Session = {
  /** The tab being worked on (a new window the site opened becomes the current one). */
  page: any; context: any; close: () => Promise<void>; snap: (fullPage?: boolean) => Promise<Buffer | null>;
  /** DevTools address for browser-use (agent sessions only). */
  cdpUrl?: string; dir?: string;
  /** The last file dialog a page asked for (never shown). */
  chooser?: any;
};
const CONTEXT = {
  viewport: { width: 1280, height: 900 }, locale: "en-US", acceptDownloads: false,
  userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};
const ARGS = ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--disable-blink-features=AutomationControlled"];

function watch(appId: string, current: () => any, frameMs?: number) {
  live.add(appId);
  let busy = false; let closed = false;
  const tick = async () => {
    if (busy || closed) return; busy = true;
    const page = current();
    try { const jpeg: Buffer = await page.screenshot({ type: "jpeg", quality: 50, timeout: 4000, animations: "disabled", caret: "initial" }); const f = { jpeg, at: new Date().toISOString(), url: page.url() }; frames.set(appId, f); frameCount++; emit(appId, f); }
    catch { /* navigating */ } finally { busy = false; }
  };
  const timer = setInterval(() => void tick(), frameMs ?? Number(process.env.APPLY_FRAME_MS ?? 1000));
  timer.unref();
  return { stop: () => { closed = true; clearInterval(timer); live.delete(appId); emit(appId, null); } };
}
/**
 * A full-page picture. Chrome paints embedded (cross-site) forms only where the viewport is, so when the page has one
 * the viewport is made as tall as the page for the moment of the picture.
 */
const snapOf = (current: () => any) => async (fullPage = true): Promise<Buffer | null> => {
  const page = current();
  const shoot = (full: boolean): Promise<Buffer> => page.screenshot({ type: "jpeg", quality: 70, fullPage: full, timeout: 15_000 });
  try {
    const embedded = fullPage && await page.evaluate(() => Array.from(document.querySelectorAll("iframe")).some((f) => f.getBoundingClientRect().height > 400)).catch(() => false);
    if (!embedded) return await shoot(fullPage);
    const size = page.viewportSize() ?? CONTEXT.viewport;
    const height = Math.min(12_000, Math.max(size.height, await page.evaluate(() => document.documentElement.scrollHeight)));
    try { await page.setViewportSize({ width: size.width, height }); await page.evaluate(() => window.scrollTo(0, 0)); await new Promise((r) => setTimeout(r, 1_200)); return await shoot(false); }
    finally { await page.setViewportSize(size).catch(() => {}); }
  } catch { return shoot(false).catch(() => null); }
};

/** Open an isolated browser context for one application and start the live frames (built-in engine). */
export async function openSession(appId: string, o: { frameMs?: number } = {}): Promise<Session> {
  const b = await browser();
  open++;
  const context = await b.newContext(CONTEXT);
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on("dialog", (d: any) => d.dismiss().catch(() => {}));
  const w = watch(appId, () => page, o.frameMs);
  let closed = false;
  return {
    page, context, snap: snapOf(() => page),
    close: async () => { if (closed) return; closed = true; w.stop(); await context.close().catch(() => {}); open--; scheduleClose(); },
  };
}

/** Remove what a crashed or killed server left behind (browser profiles and documents of finished runs). */
export function sweepSessions(olderThanMs = 3 * 3600_000) {
  try {
    for (const n of readdirSync(tmpdir())) {
      if (!n.startsWith("hs-apply-")) continue;
      const d = path.join(tmpdir(), n);
      try { if (Date.now() - statSync(d).mtimeMs > olderThanMs) rmSync(d, { recursive: true, force: true }); } catch { /* */ }
    }
  } catch { /* best effort */ }
}
/**
 * A Chrome of its own for one browser-use run: a throwaway profile and a DevTools port on 127.0.0.1 that browser-use
 * connects to, while we keep our own connection for the live view, the submit guard and reading the form back.
 */
export async function openAgentSession(appId: string, o: { frameMs?: number; initScript?: string } = {}): Promise<Session> {
  const { chromium } = await import("playwright-core");
  const dir = mkdtempSync(path.join(tmpdir(), "hs-apply-"));
  const drop = () => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } };
  let context: any;
  try {
    context = await chromium.launchPersistentContext(path.join(dir, "profile"), { ...CONTEXT, executablePath: chromePath(), headless: true, args: [...ARGS, "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1"] });
    if (o.initScript) await context.addInitScript({ content: o.initScript });
    let port = "";
    for (let i = 0; i < 50 && !port; i++) { try { port = readFileSync(path.join(dir, "profile", "DevToolsActivePort"), "utf8").split("\n")[0]!.trim(); } catch { await new Promise((r) => setTimeout(r, 100)); } }
    if (!port) throw new Error("Chrome did not open its DevTools port.");
    const pages = new Set<any>();
    const s: Session = { page: null, context, cdpUrl: `http://127.0.0.1:${port}`, dir, snap: snapOf(() => s.page), close: async () => {} };
    const adopt = (p: any) => {
      if (pages.has(p)) return; pages.add(p); s.page = p;
      p.setDefaultTimeout(15_000);
      p.on("dialog", (d: any) => d.dismiss().catch(() => {}));
      p.on("filechooser", (c: any) => { s.chooser = c; }); // also keeps the operating system's file dialog from opening
      p.on("close", () => { pages.delete(p); if (s.page === p) s.page = [...pages].at(-1) ?? p; });
    };
    context.on("page", adopt);
    adopt(context.pages()[0] ?? await context.newPage());
    const w = watch(appId, () => s.page, o.frameMs);
    let closed = false;
    s.close = async () => { if (closed) return; closed = true; w.stop(); await context.close().catch(() => {}); drop(); };
    return s;
  } catch (e) { await context?.close().catch(() => {}); drop(); throw e; }
}
