import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
// A test that imports this before tests/helpers.ts would otherwise write into the real data folder.
if (process.env.NODE_TEST_CONTEXT && !process.env.DB_PATH) throw new Error("Import tests/helpers.ts before any server module in a test file.");
export const DATA_DIR = process.env.DATA_DIR ?? path.join(root, "data");
mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(process.env.DB_PATH ?? path.join(DATA_DIR, "app.db"));
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;");

type P = SQLInputValue | undefined | boolean;
const norm = (ps: P[]) => ps.map((v) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v)) as SQLInputValue[];

/** First row or undefined. */
export function get<T = any>(sql: string, ...params: P[]): T | undefined {
  return db.prepare(sql).get(...norm(params)) as T | undefined;
}
/** All rows. */
export function all<T = any>(sql: string, ...params: P[]): T[] {
  return db.prepare(sql).all(...norm(params)) as T[];
}
/** Execute a write; returns number of changed rows. */
export function run(sql: string, ...params: P[]): number {
  return Number(db.prepare(sql).run(...norm(params)).changes);
}
/** Insert a row from an object. JSON-encodes plain objects and arrays. */
export function insert(table: string, row: Record<string, unknown>): void {
  const keys = Object.keys(row);
  const vals = keys.map((k) => encode(row[k]));
  db.prepare(`INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`).run(...norm(vals));
}
/** Update by primary-key style WHERE. JSON-encodes plain objects and arrays; skips undefined. */
export function update(table: string, where: Record<string, SQLInputValue>, patch: Record<string, unknown>): number {
  const keys = Object.keys(patch).filter((k) => patch[k] !== undefined);
  if (!keys.length) return 0;
  const wk = Object.keys(where);
  const sql = `UPDATE ${table} SET ${keys.map((k) => `${k}=?`).join(",")} WHERE ${wk.map((k) => `${k}=?`).join(" AND ")}`;
  return Number(db.prepare(sql).run(...norm(keys.map((k) => encode(patch[k]))), ...wk.map((k) => where[k])).changes);
}
function encode(v: unknown): P {
  if (v !== null && typeof v === "object" && !(v instanceof Uint8Array)) return JSON.stringify(v);
  return v as P;
}
/** Parse a JSON column; tolerates null and already-parsed values. */
export function json<T = any>(v: unknown, fallback: T = {} as T): T {
  if (v == null || v === "") return fallback;
  if (typeof v !== "string") return v as T;
  try { return JSON.parse(v) as T; } catch { return fallback; }
}
/** Run fn in a transaction (no nesting; nested calls join the outer one). */
let depth = 0;
export function tx<T>(fn: () => T): T {
  if (depth > 0) return fn();
  db.exec("BEGIN IMMEDIATE");
  depth++;
  try { const r = fn(); db.exec("COMMIT"); return r; }
  catch (e) { db.exec("ROLLBACK"); throw e; }
  finally { depth--; }
}
export const now = () => new Date().toISOString();

export function migrate(): void {
  db.exec("CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const dir = path.join(root, "server/db/migrations");
  const done = new Set(all<{ name: string }>("SELECT name FROM _migrations").map((r) => r.name));
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(f)) continue;
    tx(() => { db.exec(readFileSync(path.join(dir, f), "utf8")); run("INSERT INTO _migrations VALUES (?,?)", f, now()); });
  }
}
