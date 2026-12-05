import { inflateRawSync } from "node:zlib";
import * as cheerio from "cheerio";
import { all, get, insert, now, run, tx, update } from "../../lib/db.ts";
import { extractText, getFile, readFileBytes, saveFile, type FileRow } from "../../lib/files.ts";
import { chat, MODELS } from "../../lib/ai/openrouter.ts";
import { newId } from "../../lib/util.ts";
import { chunk } from "./retrieval.ts";
import { stripContacts, touch } from "./core.ts";
import { FetchError, robotsAllows, safeFetch } from "./safeFetch.ts";

/** Ingestion of knowledge sources into passages (spec 05 §6.2). Runs as the durable job "twin.ingest". */
export const MAX_SITE_PAGES = 50;
type Page = { title: string; url: string | null; text: string };

export async function ingestSource(sourceId: string): Promise<void> {
  const s = get<any>("SELECT * FROM twin_sources WHERE id=?", sourceId);
  if (!s) return;
  update("twin_sources", { id: s.id }, { status: "processing", error: null, updated_at: now() });
  try {
    const twin = get<any>("SELECT user_id FROM twins WHERE id=?", s.twin_id);
    let pages: Page[] = [];
    if (s.kind === "text") pages = [{ title: s.title || "Note", url: null, text: s.body ?? "" }];
    else if (s.kind === "document") {
      const f = s.file_id && getFile(s.file_id);
      if (!f) throw new Error("The file is missing. Upload it again.");
      pages = [{ title: s.title || s.file_name || f.filename, url: null, text: await fileText(f, twin?.user_id ?? null) }];
    } else if (s.kind === "website") {
      pages = s.mode === "site" ? await crawlSite(s.url, twin?.user_id ?? null) : [await readPage(s.url, twin?.user_id ?? null)];
      if (!s.title && pages[0]?.title) update("twin_sources", { id: s.id }, { title: pages[0].title.slice(0, 300) });
    }
    const passages: { label: string; url: string | null; text: string }[] = [];
    for (const p of pages) for (const t of chunk(stripContacts(p.text))) passages.push({ label: p.title, url: p.url, text: t });
    if (!passages.length) throw new Error(s.kind === "website" ? "We couldn't find any text on that page." : "We couldn't find any text in it.");
    tx(() => {
      run("DELETE FROM twin_passages WHERE source_id=?", s.id);
      passages.forEach((p, i) => insert("twin_passages", { id: newId("tps"), twin_id: s.twin_id, source_id: s.id, ord: i, label: p.label.slice(0, 300), url: p.url, text: p.text }));
      update("twin_sources", { id: s.id }, { status: "ready", passages: passages.length, pages: pages.length, error: null, updated_at: now() });
    });
    touch(s.twin_id);
  } catch (e: any) {
    const msg = e instanceof FetchError ? e.message : String(e?.message ?? e).slice(0, 300);
    update("twin_sources", { id: s.id }, { status: "failed", error: msg, updated_at: now() });
  }
}

// ---------- files ----------
const ext = (n: string) => (n.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "");
export async function fileText(f: FileRow, userId: string | null): Promise<string> {
  const e = ext(f.filename);
  if (["pdf", "docx", "txt", "md", "csv"].includes(e) || f.mime === "application/pdf" || f.mime.startsWith("text/")) return extractText(f);
  const buf = readFileBytes(f);
  if (e === "pptx") return pptxText(buf);
  if (["png", "jpg", "jpeg", "webp"].includes(e) || f.mime.startsWith("image/")) return ocrImage(buf, f.mime || `image/${e === "jpg" ? "jpeg" : e}`, userId);
  if (e === "doc" || e === "ppt") return legacyText(buf);
  return extractText(f);
}
/** Text runs from a legacy binary Office file (no full parser: printable runs of 4+ characters). */
function legacyText(buf: Buffer): string {
  const utf16 = buf.toString("utf16le").match(/[\p{L}\p{N}\p{P}\s]{4,}/gu) ?? [];
  const latin = buf.toString("latin1").match(/[A-Za-z0-9 ,.;:'"!?()&%$#@\-\n]{6,}/g) ?? [];
  const best = utf16.join(" ").length > latin.join(" ").length ? utf16 : latin;
  return best.map((s) => s.trim()).filter((s) => s.split(" ").length > 1).join("\n");
}
/** Minimal ZIP reader (central directory + deflate) for .pptx slides. */
export function unzip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("That file isn't a valid Office document.");
  const count = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10); const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28); const extraLen = buf.readUInt16LE(p + 30); const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42); const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    const lNameLen = buf.readUInt16LE(local + 26); const lExtra = buf.readUInt16LE(local + 28);
    const data = buf.subarray(local + 30 + lNameLen + lExtra, local + 30 + lNameLen + lExtra + csize);
    if (csize < 20 * 1024 * 1024) { try { out.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data)); } catch { /* skip unreadable entry */ } }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
function pptxText(buf: Buffer): string {
  const files = unzip(buf);
  const slides = [...files.keys()].filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  return slides.map((k, i) => {
    const xml = files.get(k)!.toString("utf8");
    const paras = xml.split(/<\/a:p>/).map((p) => (p.match(/<a:t>([^<]*)<\/a:t>/g) ?? []).map((t) => t.slice(5, -6)).join("")).filter(Boolean);
    return `Slide ${i + 1}\n${decodeXml(paras.join("\n"))}`;
  }).join("\n\n");
}
const decodeXml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
async function ocrImage(buf: Buffer, mime: string, userId: string | null): Promise<string> {
  const r = await chat({
    model: MODELS.fast, userId, usageKind: "twin:ocr", temperature: 0,
    messages: [{ role: "user", content: [{ type: "text", text: "Transcribe all readable text in this image exactly, in reading order. If it is a chart or diagram, also describe what it shows in one or two plain sentences. Reply with the text only." }, { type: "image_url", image_url: { url: `data:${mime};base64,${buf.toString("base64")}` } }] }],
  });
  return r.text;
}

// ---------- web ----------
/** Public Google Docs/Slides links are read through their plain-text export. */
export function exportUrl(u: string): string {
  const m = u.match(/^https:\/\/docs\.google\.com\/(document|presentation)\/d\/([A-Za-z0-9_-]+)/);
  if (!m) return u;
  return m[1] === "document" ? `https://docs.google.com/document/d/${m[2]}/export?format=txt` : `https://docs.google.com/presentation/d/${m[2]}/export/txt`;
}
export function htmlToPage(html: string, url: string): Page & { links: string[] } {
  const $ = cheerio.load(html);
  const title = ($("meta[property='og:title']").attr("content") || $("title").first().text() || $("h1").first().text() || new URL(url).hostname).trim().replace(/\s+/g, " ").slice(0, 200);
  const links: string[] = [];
  $("a[href]").each((_, a) => { try { links.push(new URL($(a).attr("href")!, url).toString()); } catch { /* ignore */ } });
  $("script,style,noscript,template,svg,iframe,nav,footer,header,form,[aria-hidden='true']").remove();
  const root = $("main").length ? $("main") : $("article").length ? $("article") : $("body");
  root.find("br").replaceWith("\n");
  root.find("p,li,h1,h2,h3,h4,h5,h6,div,section,tr,blockquote,pre").each((_, el) => { $(el).append("\n"); });
  const desc = $("meta[name='description']").attr("content");
  const text = `${desc ? `${desc}\n\n` : ""}${root.text()}`.replace(/[ \t ]+/g, " ").replace(/\n\s+/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return { title, url, text, links };
}
async function readPage(url: string, userId: string | null): Promise<Page & { links: string[] }> {
  const r = await safeFetch(exportUrl(url));
  if (r.status === 401 || r.status === 403) throw new FetchError("That page isn't public. Share it with anyone who has the link, then try again.");
  if (r.status === 404) throw new FetchError("That page doesn't exist (404).");
  if (r.status >= 400) throw new FetchError(`That page answered with an error (${r.status}).`);
  if (r.contentType.includes("application/pdf") || r.body.subarray(0, 5).toString() === "%PDF-") {
    const f = saveFile(userId, "twin_source_fetch", "page.pdf", "application/pdf", new Uint8Array(r.body));
    return { title: decodeURIComponent(new URL(r.url).pathname.split("/").pop() || "PDF").slice(0, 200), url: r.url, text: await extractText(f), links: [] };
  }
  if (r.contentType.startsWith("text/plain") || r.contentType.includes("markdown")) return { title: new URL(url).hostname + new URL(url).pathname, url: r.url, text: r.body.toString("utf8"), links: [] };
  if (!r.contentType.includes("html") && !r.contentType.includes("xml") && r.contentType) throw new FetchError("That link isn't a web page, PDF or Google Doc.");
  return htmlToPage(r.body.toString("utf8"), r.url);
}
const SKIP_EXT = /\.(png|jpe?g|gif|webp|svg|ico|css|js|json|xml|zip|gz|mp4|mp3|mov|avi|woff2?|ttf|eot|dmg|exe)(\?|$)/i;
async function crawlSite(start: string, userId: string | null): Promise<Page[]> {
  const first = new URL(start); const host = first.hostname.replace(/^www\./, "");
  const seen = new Set<string>(); const queue: string[] = [first.toString()]; const pages: Page[] = []; const robots = new Map<string, string[]>();
  const norm = (u: string) => { const x = new URL(u); x.hash = ""; for (const k of [...x.searchParams.keys()]) if (/^utm_|^ref$|^fbclid$|^gclid$/.test(k)) x.searchParams.delete(k); return x.toString().replace(/\/$/, ""); };
  let firstError: Error | null = null;
  while (queue.length && pages.length < MAX_SITE_PAGES) {
    const batch = queue.splice(0, 3).filter((u) => { const n = norm(u); if (seen.has(n)) return false; seen.add(n); return true; });
    await Promise.all(batch.map(async (u) => {
      try {
        if (pages.length >= MAX_SITE_PAGES || !(await robotsAllows(new URL(u), robots))) return;
        const p = await readPage(u, userId);
        if (p.text.trim().length >= 15) pages.push({ title: p.title, url: p.url, text: p.text });
        for (const l of p.links) {
          try { const x = new URL(l); if ((x.protocol === "http:" || x.protocol === "https:") && x.hostname.replace(/^www\./, "") === host && !SKIP_EXT.test(x.pathname) && !seen.has(norm(l))) queue.push(l); } catch { /* ignore */ }
        }
      } catch (e: any) { if (!firstError) firstError = e; }
    }));
  }
  if (!pages.length) throw firstError ?? new FetchError("We couldn't find any text on that site.");
  return pages;
}

export const sourceOut = (s: any) => ({ id: s.id, kind: s.kind, mode: s.mode ?? undefined, title: s.title ?? undefined, file_name: s.file_name ?? undefined, url: s.url ?? undefined, status: s.status, passages: s.passages, pages: s.pages, error: s.error ?? undefined, visibility: s.visibility, created_at: s.created_at });
export const listSources = (twinId: string) => all<any>("SELECT * FROM twin_sources WHERE twin_id=? ORDER BY created_at DESC", twinId).map(sourceOut);
