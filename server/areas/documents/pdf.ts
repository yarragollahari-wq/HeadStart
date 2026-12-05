/** PDF rendering with headless Chrome (playwright-core). Always headless; one shared browser, closed when idle. */
import { existsSync } from "node:fs";
import { ApiError } from "../../lib/http.ts";
import { withEmbeddedFonts } from "./fonts.ts";

const DEFAULT_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
export const chromePath = () => process.env.CHROME_PATH || DEFAULT_CHROME;
export const chromeAvailable = () => existsSync(chromePath());

let browserP: Promise<any> | null = null;
let idle: NodeJS.Timeout | null = null;
let active = 0;
async function browser() {
  if (!browserP) {
    if (!chromeAvailable()) throw new ApiError(503, "PDF rendering is not available on this server", { code: "pdf_unavailable", recovery: "Install Google Chrome or set CHROME_PATH." });
    const { chromium } = await import("playwright-core");
    browserP = chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox", "--disable-gpu", "--font-render-hinting=none"] }).catch((e: unknown) => { browserP = null; throw e; });
  }
  return browserP;
}
function scheduleClose() {
  if (idle) clearTimeout(idle);
  idle = setTimeout(async () => { if (active === 0 && browserP) { const b = await browserP.catch(() => null); browserP = null; await b?.close().catch(() => {}); } }, 60_000);
  idle.unref();
}
/** Render a full HTML document to PDF bytes. size: "A4" | "Letter". The PDF is tagged (headings, lists, reading order) and takes its title from the page. */
export async function htmlToPdf(html: string, size: string = "A4"): Promise<Uint8Array> {
  active++;
  try {
    const b = await browser();
    const ctx = await b.newContext({ javaScriptEnabled: false });
    try {
      const page = await ctx.newPage();
      // Fonts are embedded in the page (fonts.ts), so nothing here waits on the network.
      await page.setContent(withEmbeddedFonts(html), { waitUntil: "load", timeout: 15_000 }).catch(() => {});
      await page.evaluate("document.fonts && document.fonts.ready").catch(() => {});
      const pdf = await page.pdf({ format: size === "Letter" ? "Letter" : "A4", printBackground: true, preferCSSPageSize: true, tagged: true, outline: true, margin: { top: "0", bottom: "0", left: "0", right: "0" } });
      return new Uint8Array(pdf);
    } finally { await ctx.close().catch(() => {}); }
  } finally { active--; scheduleClose(); }
}
export async function closePdfBrowser() { const b = browserP ? await browserP.catch(() => null) : null; browserP = null; await b?.close().catch(() => {}); }
