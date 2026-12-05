import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { DATA_DIR, get, insert, now } from "./db.ts";
import { newId } from "./util.ts";
import { badRequest } from "./http.ts";

export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
mkdirSync(UPLOAD_DIR, { recursive: true });
export type FileRow = { id: string; user_id: string | null; kind: string; filename: string; mime: string; size: number; path: string; created_at: string };

/** Store bytes and return the file row. URL to fetch it: fileUrl(id). */
export function saveFile(userId: string | null, kind: string, filename: string, mime: string, bytes: Uint8Array, maxBytes = 10 * 1024 * 1024): FileRow {
  if (bytes.byteLength > maxBytes) throw badRequest(`File is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`, "file_too_large");
  const id = newId("fil");
  const ext = path.extname(filename).toLowerCase().replace(/[^.a-z0-9]/g, "").slice(0, 8);
  const rel = `${id}${ext}`;
  writeFileSync(path.join(UPLOAD_DIR, rel), bytes);
  const row: FileRow = { id, user_id: userId, kind, filename: filename.slice(0, 200), mime, size: bytes.byteLength, path: rel, created_at: now() };
  insert("files", row);
  return row;
}
/** Read a multipart upload field into a stored file. */
export async function saveUpload(userId: string, kind: string, f: unknown, opts: { maxBytes?: number; accept?: RegExp } = {}): Promise<FileRow> {
  if (!(f instanceof File)) throw badRequest("Attach a file", "file_required");
  if (opts.accept && !opts.accept.test(f.name) && !opts.accept.test(f.type)) throw badRequest("That file type isn't supported", "file_type");
  return saveFile(userId, kind, f.name, f.type || "application/octet-stream", new Uint8Array(await f.arrayBuffer()), opts.maxBytes);
}
export const getFile = (id: string) => get<FileRow>("SELECT * FROM files WHERE id=?", id);
export const fileUrl = (id: string) => `/uploads/${id}`;
export function readFileBytes(f: FileRow): Buffer { return readFileSync(path.join(UPLOAD_DIR, f.path)); }
export const fileExists = (f: FileRow) => existsSync(path.join(UPLOAD_DIR, f.path));

/** Plain text from a PDF, DOCX or text file (resume parsing, knowledge sources, JD files). */
export async function extractText(f: FileRow): Promise<string> {
  const buf = readFileBytes(f);
  const name = f.filename.toLowerCase();
  if (f.mime === "application/pdf" || name.endsWith(".pdf")) {
    const { PDFParse } = await import("pdf-parse") as any;
    if (PDFParse) { const p = new PDFParse({ data: new Uint8Array(buf) }); const r = await p.getText(); await p.destroy?.(); return clean(r.text); }
    const mod = (await import("pdf-parse") as any).default; return clean((await mod(buf)).text);
  }
  if (name.endsWith(".docx") || f.mime.includes("wordprocessingml")) { const mammoth = await import("mammoth"); return clean((await mammoth.extractRawText({ buffer: buf })).value); }
  return clean(buf.toString("utf8"));
}
const clean = (s: string) => s.replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
