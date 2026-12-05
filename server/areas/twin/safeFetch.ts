import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import net from "node:net";
import zlib from "node:zlib";

/**
 * Fetch a public web page for knowledge sources without letting a user reach internal services (SSRF):
 * http(s) only, no credentials in URLs, every resolved address checked at connect time (so DNS rebinding
 * can't swap in a private IP after the check), manual redirects (each hop re-checked, max 5),
 * a 15 s timeout and a 6 MB body cap. ALLOW_PRIVATE_FETCH=1 (tests, local dev) lifts the address check.
 */
export const UA = "HeadstartBot/1.0 (+knowledge import for Twinny)";
export type Fetched = { url: string; status: number; contentType: string; body: Buffer };

export class FetchError extends Error {}

export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v === "::" || v === "::1") return true;
  const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if (mapped) return isPrivateAddress(mapped[1]!);
  return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v) || v.startsWith("64:ff9b:") || v.startsWith("2001:db8");
}
const allowPrivate = () => process.env.ALLOW_PRIVATE_FETCH === "1";

function safeLookup(hostname: string, options: any, cb: any) {
  dns.lookup(hostname, { ...options, all: true }, (err, addrs: any) => {
    if (err) return cb(err);
    const list = (Array.isArray(addrs) ? addrs : [{ address: addrs, family: options?.family ?? 4 }]) as { address: string; family: number }[];
    if (!allowPrivate() && list.some((a) => isPrivateAddress(a.address))) return cb(new FetchError("That address isn't on the public internet."));
    if (options?.all) return cb(null, list);
    cb(null, list[0]!.address, list[0]!.family);
  });
}

export function checkUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { throw new FetchError("That doesn't look like a link. Check it and try again."); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new FetchError("Only http and https links can be added.");
  if (u.username || u.password) throw new FetchError("Links with a username or password can't be added.");
  if (!allowPrivate()) {
    const h = u.hostname.replace(/^\[|\]$/g, "");
    if (net.isIP(h) && isPrivateAddress(h)) throw new FetchError("That address isn't on the public internet.");
    if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(h)) throw new FetchError("That address isn't on the public internet.");
  }
  u.hash = "";
  return u;
}

function once(u: URL, opts: { timeoutMs: number; maxBytes: number; accept: string }): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === "https:" ? https : http;
    const req = mod.request(u, { method: "GET", lookup: safeLookup as any, headers: { "user-agent": UA, accept: opts.accept, "accept-encoding": "gzip, deflate, br", "accept-language": "en" }, timeout: opts.timeoutMs }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400) { res.resume(); return resolve({ status, headers: res.headers, body: Buffer.alloc(0) }); }
      let stream: NodeJS.ReadableStream = res;
      const enc = String(res.headers["content-encoding"] ?? "").toLowerCase();
      if (enc === "gzip") stream = res.pipe(zlib.createGunzip()); else if (enc === "deflate") stream = res.pipe(zlib.createInflate()); else if (enc === "br") stream = res.pipe(zlib.createBrotliDecompress());
      const parts: Buffer[] = []; let n = 0;
      stream.on("data", (d: Buffer) => { n += d.length; if (n > opts.maxBytes) { req.destroy(new FetchError("That page is too large to read.")); return; } parts.push(d); });
      stream.on("end", () => resolve({ status, headers: res.headers, body: Buffer.concat(parts) }));
      stream.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new FetchError("That page took too long to answer.")));
    req.on("error", (e) => reject(e instanceof FetchError ? e : new FetchError(`Couldn't reach that page (${(e as any).code ?? e.message}).`)));
    req.end();
  });
}

export async function safeFetch(raw: string, opts: { timeoutMs?: number; maxBytes?: number; accept?: string } = {}): Promise<Fetched> {
  let u = checkUrl(raw);
  const o = { timeoutMs: opts.timeoutMs ?? 15_000, maxBytes: opts.maxBytes ?? 6 * 1024 * 1024, accept: opts.accept ?? "text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,*/*;q=0.5" };
  for (let hop = 0; hop <= 5; hop++) {
    const r = await once(u, o);
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.location;
      if (!loc) throw new FetchError("That page redirected without saying where.");
      u = checkUrl(new URL(loc, u).toString());
      continue;
    }
    return { url: u.toString(), status: r.status, contentType: String(r.headers["content-type"] ?? "").toLowerCase(), body: r.body };
  }
  throw new FetchError("That link redirected too many times.");
}

/** Minimal robots.txt check for the "*" and our own user agent groups. */
export async function robotsAllows(u: URL, cache: Map<string, string[]>): Promise<boolean> {
  const origin = u.origin;
  if (!cache.has(origin)) {
    let rules: string[] = [];
    try {
      const r = await safeFetch(`${origin}/robots.txt`, { timeoutMs: 8000, maxBytes: 512 * 1024, accept: "text/plain" });
      if (r.status === 200) {
        let applies = false;
        for (const line of r.body.toString("utf8").split(/\r?\n/)) {
          const [k, ...rest] = line.replace(/#.*/, "").split(":"); const v = rest.join(":").trim(); const key = (k ?? "").trim().toLowerCase();
          if (key === "user-agent") applies = v === "*" || /headstartbot/i.test(v);
          else if (applies && key === "disallow" && v) rules.push(v);
        }
      }
    } catch { rules = []; }
    cache.set(origin, rules);
  }
  return !cache.get(origin)!.some((p) => u.pathname.startsWith(p));
}
