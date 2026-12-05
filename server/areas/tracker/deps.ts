/**
 * Late-bound access to other areas' public.ts modules (docs/ARCHITECTURE.md "Cross-area public modules").
 * Areas are built in parallel, so a module (or one of its functions) may not exist yet: callers get null
 * and answer with a clear 501 instead of failing.
 */
import { ApiError } from "../../lib/http.ts";

const loaded = new Map<string, Promise<any | null>>();
export function areaModule(area: string): Promise<any | null> {
  if (process.env.NODE_ENV !== "test" && loaded.has(area)) return loaded.get(area)!;
  const p = import(new URL(`../${area}/public.ts`, import.meta.url).href).catch((e: any) => {
    if (e?.code !== "ERR_MODULE_NOT_FOUND" || !String(e?.message ?? "").includes(`${area}/public.ts`)) console.error(`[tracker] could not load ${area}/public.ts:`, e?.message ?? e);
    loaded.delete(area);
    return null;
  });
  loaded.set(area, p);
  return p;
}
/** A function exported by another area, or null when it isn't built yet. */
export async function areaFn<T extends (...a: any[]) => any>(area: string, name: string): Promise<T | null> {
  const m = await areaModule(area);
  return typeof m?.[name] === "function" ? (m[name] as T) : null;
}
export async function requireAreaFn<T extends (...a: any[]) => any>(area: string, name: string, what: string): Promise<T> {
  const f = await areaFn<T>(area, name);
  if (!f) throw new ApiError(501, `${what} isn't available yet`, { code: "not_available", recovery: `The ${area} area hasn't published ${name}() yet.` });
  return f;
}
/** Normalise a documents-area list result into rows. Accepts T[] or { resumes | cover_letters | items | data }. */
export function rows(v: any): any[] {
  if (Array.isArray(v)) return v;
  for (const k of ["resumes", "cover_letters", "coverLetters", "items", "data"]) if (Array.isArray(v?.[k])) return v[k];
  return [];
}
export const docName = (d: any, fallback: string) => String(d?.name ?? d?.title ?? d?.document_name ?? d?.job_title ?? fallback);
