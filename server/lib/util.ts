import { monotonicFactory } from "ulid";
import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt as _scrypt, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { DATA_DIR } from "./db.ts";

const scrypt = promisify(_scrypt) as (p: string, s: Buffer, l: number) => Promise<Buffer>;

/** Monotonic, so ids created in the same millisecond still sort in creation order. */
const ulid = monotonicFactory();
/** Prefixed sortable id, e.g. newId("org") → org_01J… */
export const newId = (prefix: string) => `${prefix}_${ulid()}`;
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const dk = await scrypt(pw, salt, 64);
  return `s1$${salt.toString("hex")}$${dk.toString("hex")}`;
}
export async function verifyPassword(pw: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored) return false;
  const [, s, h] = stored.split("$");
  if (!s || !h) return false;
  const dk = await scrypt(pw, Buffer.from(s, "hex"), 64);
  return timingSafeEqual(dk, Buffer.from(h, "hex"));
}

function secretKey(): Buffer {
  if (process.env.APP_SECRET) return createHash("sha256").update(process.env.APP_SECRET).digest();
  const f = path.join(DATA_DIR, "secret.key");
  if (!existsSync(f)) writeFileSync(f, randomBytes(32).toString("hex"), { mode: 0o600 });
  return createHash("sha256").update(readFileSync(f, "utf8")).digest();
}
/** AES-256-GCM for stored third-party tokens. */
export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", secretKey(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${body.toString("base64url")}`;
}
export function decrypt(enc: string): string {
  const [, iv, tag, body] = enc.split(".");
  const d = createDecipheriv("aes-256-gcm", secretKey(), Buffer.from(iv!, "base64url"));
  d.setAuthTag(Buffer.from(tag!, "base64url"));
  return Buffer.concat([d.update(Buffer.from(body!, "base64url")), d.final()]).toString("utf8");
}
export const slugify = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
export const appUrl = () => (process.env.APP_URL ?? `http://localhost:${process.env.PORT ?? 4540}`).replace(/\/$/, "");
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Run async fns over items with bounded concurrency. Never rejects because of one item when fn handles its errors. */
export async function pool<T, R>(items: T[], size: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const n = i++; out[n] = await fn(items[n]!, n); }
  }));
  return out;
}
