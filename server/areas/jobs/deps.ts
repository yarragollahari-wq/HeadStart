import { existsSync } from "node:fs";
import path from "node:path";

/**
 * Other areas' public modules, loaded only if they exist yet (ARCHITECTURE: code against the published
 * signature and degrade with a clear message until the owner builds it).
 */
const cache = new Map<string, any>();
export async function otherArea(name: "tracker" | "documents" | "apply"): Promise<any | null> {
  if (cache.has(name)) return cache.get(name);
  const file = path.join(import.meta.dirname, "..", name, "public.ts");
  if (!existsSync(file)) return null; // not built yet; checked again next call
  try { const m = await import(file); cache.set(name, m); return m; } catch (e) { console.error(`[jobs] could not load ${name}/public.ts:`, (e as Error).message); return null; }
}
