import type { RawPosting } from "./enrich.ts";
import { htmlToText, decodeEntities } from "./enrich.ts";

/**
 * One reader per ATS. Each turns what the vendor publishes into RawPosting records.
 * Parsers are pure (tested on fixtures); fetchers go through `http()` so tests can swap the transport.
 */
export const UA = "HeadstartBot/1.0";
export type HttpRes = { status: number; headers: Headers; body: any };
export type HttpFn = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number }) => Promise<HttpRes>;
let transport: HttpFn = async (url, init = {}) => {
  const r = await fetch(url, { method: init.method ?? "GET", headers: { "user-agent": UA, accept: "application/json", ...(init.headers ?? {}) }, body: init.body, signal: AbortSignal.timeout(init.timeoutMs ?? 45_000), redirect: "follow" });
  const text = r.status === 304 ? "" : await r.text();
  let body: any = text; try { body = text ? JSON.parse(text) : null; } catch { /* html or empty */ }
  return { status: r.status, headers: r.headers, body };
};
/** Tests replace the network with fixtures. */
export function setHttp(fn: HttpFn | null) { transport = fn ?? defaultHttp; }
const defaultHttp = transport;

/** Polite per-vendor limits: concurrent requests and minimum spacing between them. */
const LIMITS: Record<string, { conc: number; gapMs: number }> = { workday: { conc: 1, gapMs: 3000 }, smartrecruiters: { conc: 2, gapMs: 400 }, workable: { conc: 2, gapMs: 400 }, recruitee: { conc: 2, gapMs: 300 }, greenhouse: { conc: 4, gapMs: 100 }, lever: { conc: 3, gapMs: 150 }, ashby: { conc: 3, gapMs: 150 } };
const lanes = new Map<string, { active: number; last: number; queue: (() => void)[] }>();
export async function politely<T>(vendor: string, fn: () => Promise<T>): Promise<T> {
  const lim = LIMITS[vendor] ?? { conc: 2, gapMs: 300 };
  const l = lanes.get(vendor) ?? { active: 0, last: 0, queue: [] }; lanes.set(vendor, l);
  if (l.active >= lim.conc) await new Promise<void>((r) => l.queue.push(r));
  l.active++;
  try {
    const wait = l.last + lim.gapMs - Date.now();
    if (wait > 0 && process.env.NODE_ENV !== "test") await new Promise((r) => setTimeout(r, wait));
    l.last = Date.now();
    return await fn();
  } finally { l.active--; l.queue.shift()?.(); }
}
const http = (vendor: string, url: string, init?: Parameters<HttpFn>[1]) => politely(vendor, () => transport(url, init));

export type Source = { id: string; vendor: string; token: string; company_name: string; company_domain: string | null; etag: string | null; last_modified: string | null };
export type FetchResult = {
  status: "ok" | "not_modified" | "not_found" | "error";
  postings: RawPosting[];
  /** True when the whole board was read, so postings missing from it can be counted as gone. */
  complete: boolean;
  etag?: string | null; lastModified?: string | null; httpStatus: number; error?: string; retryAfterMs?: number;
};
type Vendor = {
  boardUrl: (token: string) => string;
  fetch: (s: Source, known: Set<string>) => Promise<FetchResult>;
};
const conditional = (s: Source): Record<string, string> => ({ ...(s.etag ? { "if-none-match": s.etag } : {}), ...(s.last_modified ? { "if-modified-since": s.last_modified } : {}) });
function fail(r: HttpRes): FetchResult {
  if (r.status === 304) return { status: "not_modified", postings: [], complete: false, httpStatus: 304 };
  if (r.status === 404 || r.status === 410) return { status: "not_found", postings: [], complete: false, httpStatus: r.status };
  const ra = Number(r.headers.get("retry-after"));
  return { status: "error", postings: [], complete: false, httpStatus: r.status, error: `HTTP ${r.status}`, retryAfterMs: Number.isFinite(ra) && ra > 0 ? ra * 1000 : undefined };
}
const okResult = (r: HttpRes, postings: RawPosting[], complete = true): FetchResult => ({ status: "ok", postings, complete, httpStatus: r.status, etag: r.headers.get("etag"), lastModified: r.headers.get("last-modified") });

// ---------- Greenhouse ----------
export function parseGreenhouse(body: any, token: string): RawPosting[] {
  return (body?.jobs ?? []).map((j: any): RawPosting => {
    const meta = Object.fromEntries((j.metadata ?? []).filter((m: any) => m?.name).map((m: any) => [String(m.name).toLowerCase(), m.value]));
    const pay = (j.pay_input_ranges ?? [])[0];
    return {
      external_id: String(j.id), title: String(j.title ?? "").trim(), company_name: j.company_name ?? null,
      locations: [j.location?.name].filter(Boolean),
      department: j.departments?.[0]?.name ?? null,
      employment_hint: meta["employment type"] ?? meta["employment_type"] ?? meta["job type"] ?? null,
      remote_hint: typeof meta["workplace type"] === "string" ? meta["workplace type"] : typeof meta["location type"] === "string" ? meta["location type"] : null,
      salary: pay ? { min: pay.min_cents != null ? pay.min_cents / 100 : null, max: pay.max_cents != null ? pay.max_cents / 100 : null, currency: pay.currency_type ?? "USD", interval: "year" } : null,
      posted_at: j.first_published ?? null,
      jd_html: j.content ?? null,
      canonical_url: j.absolute_url ?? `https://job-boards.greenhouse.io/${token}/jobs/${j.id}`,
      apply_url: j.absolute_url ?? null,
    };
  }).filter((p: RawPosting) => p.title);
}
const greenhouse: Vendor = {
  boardUrl: (t) => `https://job-boards.greenhouse.io/${t}`,
  async fetch(s) {
    const r = await http("greenhouse", `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(s.token)}/jobs?content=true`, { headers: conditional(s) });
    if (r.status !== 200) return fail(r);
    return okResult(r, parseGreenhouse(r.body, s.token));
  },
};

// ---------- Lever ----------
export function parseLever(body: any, token: string): RawPosting[] {
  if (!Array.isArray(body)) return [];
  return body.map((j: any): RawPosting => {
    const lists = (j.lists ?? []).map((l: any) => `<h3>${l.text ?? ""}</h3><ul>${l.content ?? ""}</ul>`).join("");
    const html = [j.description ?? j.opening ?? "", lists, j.additional ?? ""].join("");
    const sr = j.salaryRange;
    return {
      external_id: String(j.id), title: String(j.text ?? "").trim(),
      locations: (j.categories?.allLocations?.length ? j.categories.allLocations : [j.categories?.location]).filter(Boolean),
      remote_hint: j.workplaceType && j.workplaceType !== "unspecified" ? j.workplaceType : null,
      employment_hint: j.categories?.commitment ?? null,
      department: j.categories?.team ?? j.categories?.department ?? null,
      salary: sr && (sr.min || sr.max) ? { min: sr.min ?? null, max: sr.max ?? null, currency: sr.currency ?? "USD", interval: sr.interval ?? "per-year-salary" } : null,
      salary_text: j.salaryDescriptionPlain ?? null,
      posted_at: j.createdAt ? new Date(Number(j.createdAt)).toISOString() : null,
      jd_html: html,
      canonical_url: j.hostedUrl ?? `https://jobs.lever.co/${token}/${j.id}`,
      apply_url: j.applyUrl ?? null,
    };
  }).filter((p) => p.title);
}
const lever: Vendor = {
  boardUrl: (t) => `https://jobs.lever.co/${t}`,
  async fetch(s) {
    const r = await http("lever", `https://api.lever.co/v0/postings/${encodeURIComponent(s.token)}?mode=json`, { headers: conditional(s) });
    if (r.status !== 200) return fail(r);
    return okResult(r, parseLever(r.body, s.token));
  },
};

// ---------- Ashby ----------
export function parseAshby(body: any, token: string): RawPosting[] {
  return (body?.jobs ?? []).filter((j: any) => j.isListed !== false).map((j: any): RawPosting => {
    const comp = (j.compensation?.summaryComponents ?? []).find((c: any) => c.compensationType === "Salary" && (c.minValue || c.maxValue))
      ?? (j.compensation?.compensationTiers ?? []).flatMap((t: any) => t.components ?? []).find((c: any) => c.compensationType === "Salary" && (c.minValue || c.maxValue));
    const locs = [j.location, ...(j.secondaryLocations ?? []).map((l: any) => l.location)].filter(Boolean);
    return {
      external_id: String(j.id), title: String(j.title ?? "").trim(),
      locations: locs,
      remote_hint: j.workplaceType ?? null, is_remote: j.isRemote ?? null,
      employment_hint: j.employmentType ?? null,
      department: j.department ?? j.team ?? null,
      salary: comp ? { min: comp.minValue ?? null, max: comp.maxValue ?? null, currency: comp.currencyCode ?? "USD", interval: String(comp.interval ?? "1 YEAR").toLowerCase() } : null,
      salary_text: j.compensation?.compensationTierSummary ?? null,
      posted_at: j.publishedAt ?? null,
      jd_html: j.descriptionHtml ?? null, jd_text: j.descriptionHtml ? null : j.descriptionPlain ?? null,
      canonical_url: j.jobUrl ?? `https://jobs.ashbyhq.com/${token}/${j.id}`,
      apply_url: j.applyUrl ?? j.jobUrl ?? null,
    };
  }).filter((p: RawPosting) => p.title);
}
const ashby: Vendor = {
  boardUrl: (t) => `https://jobs.ashbyhq.com/${t}`,
  async fetch(s) {
    const r = await http("ashby", `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(s.token)}?includeCompensation=true`, { headers: conditional(s) });
    if (r.status !== 200) return fail(r);
    return okResult(r, parseAshby(r.body, s.token));
  },
};

// ---------- SmartRecruiters (list + detail per new posting) ----------
export function parseSmartRecruitersList(body: any): RawPosting[] {
  return (body?.content ?? []).map((j: any): RawPosting => ({
    external_id: String(j.id), title: String(j.name ?? "").trim(), company_name: j.company?.name ?? null,
    locations: [j.location?.fullLocation ?? [j.location?.city, j.location?.region, j.location?.country?.toUpperCase()].filter(Boolean).join(", ")].filter(Boolean),
    remote_hint: j.location?.remote ? "remote" : j.location?.hybrid ? "hybrid" : null,
    employment_hint: j.typeOfEmployment?.label ?? null, seniority_hint: j.experienceLevel?.id ?? null,
    department: j.function?.label ?? j.department?.label ?? null,
    posted_at: j.releasedDate ?? null,
    canonical_url: `https://jobs.smartrecruiters.com/${j.company?.identifier ?? ""}/${j.id}`,
    apply_url: `https://jobs.smartrecruiters.com/${j.company?.identifier ?? ""}/${j.id}`,
  })).filter((p: RawPosting) => p.title);
}
export function applySmartRecruitersDetail(p: RawPosting, d: any): RawPosting {
  const sec = d?.jobAd?.sections ?? {};
  const html = ["companyDescription", "jobDescription", "qualifications", "additionalInformation"].map((k) => sec[k]?.text ? `<h3>${sec[k].title ?? ""}</h3>${sec[k].text}` : "").join("");
  return { ...p, jd_html: html || p.jd_html, canonical_url: d?.postingUrl ?? p.canonical_url, apply_url: d?.applyUrl ?? p.apply_url };
}
const smartrecruiters: Vendor = {
  boardUrl: (t) => `https://jobs.smartrecruiters.com/${t}`,
  async fetch(s, known) {
    const all: RawPosting[] = []; let complete = true; let last: HttpRes | null = null;
    for (let offset = 0; offset < 1000; offset += 100) {
      const r = await http("smartrecruiters", `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(s.token)}/postings?limit=100&offset=${offset}`);
      if (r.status !== 200) { if (!offset) return fail(r); complete = false; break; }
      last = r;
      const page = parseSmartRecruitersList(r.body); all.push(...page);
      if (page.length < 100 || all.length >= (r.body?.totalFound ?? 0)) break;
      if (offset + 100 >= 1000) complete = false;
    }
    await withDetails(all, known, 25, async (p) => {
      const d = await http("smartrecruiters", `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(s.token)}/postings/${p.external_id}`);
      return d.status === 200 ? applySmartRecruitersDetail(p, d.body) : p;
    });
    return { status: "ok", postings: all, complete, httpStatus: last?.status ?? 200 };
  },
};
/** Fetch details only for postings not already in the index, capped per pass (the rest come next pass). */
async function withDetails(list: RawPosting[], known: Set<string>, cap: number, fn: (p: RawPosting) => Promise<RawPosting>) {
  let n = 0;
  for (let i = 0; i < list.length; i++) {
    if (known.has(list[i]!.external_id)) continue;
    if (n++ >= cap) { (list[i] as any).__defer = true; continue; }
    try { list[i] = await fn(list[i]!); } catch { /* keep the list record */ }
  }
}

// ---------- Workable (public widget feed with details) ----------
export function parseWorkable(body: any, token: string): RawPosting[] {
  return (body?.jobs ?? []).map((j: any): RawPosting => {
    const locs = (j.locations?.length ? j.locations : [j]).map((l: any) => [l.city, l.region ?? l.state, l.country].filter(Boolean).join(", ")).filter(Boolean);
    return {
      external_id: String(j.shortcode), title: String(j.title ?? "").trim(), company_name: body?.name ?? null,
      locations: locs, is_remote: j.telecommuting === true, remote_hint: j.telecommuting ? "remote" : null,
      employment_hint: j.employment_type ?? null, seniority_hint: j.experience || null, education_hint: j.education || null,
      department: j.department || j.function || null,
      posted_at: j.published_on ?? j.created_at ?? null,
      jd_html: j.description ?? null,
      canonical_url: j.url ?? j.shortlink ?? `https://apply.workable.com/${token}/j/${j.shortcode}`,
      apply_url: j.application_url ?? j.url ?? null,
    };
  }).filter((p: RawPosting) => p.title);
}
const workable: Vendor = {
  boardUrl: (t) => `https://apply.workable.com/${t}`,
  async fetch(s) {
    const r = await http("workable", `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(s.token)}?details=true`, { headers: conditional(s) });
    if (r.status !== 200) return fail(r);
    return okResult(r, parseWorkable(r.body, s.token));
  },
};

// ---------- Recruitee ----------
export function parseRecruitee(body: any): RawPosting[] {
  return (body?.offers ?? []).filter((j: any) => !j.status || j.status === "published").map((j: any): RawPosting => {
    const locs = (j.locations?.length ? j.locations.map((l: any) => [l.city, l.state, l.country].filter(Boolean).join(", ")) : [j.location]).filter(Boolean);
    const sal = j.salary && (j.salary.min || j.salary.max) ? { min: j.salary.min != null ? Number(j.salary.min) : null, max: j.salary.max != null ? Number(j.salary.max) : null, currency: j.salary.currency ?? "EUR", interval: j.salary.period ?? "year" } : null;
    return {
      external_id: String(j.id), title: String(j.title ?? "").trim(), company_name: j.company_name ?? null,
      locations: locs, remote_hint: j.remote ? "remote" : j.hybrid ? "hybrid" : j.on_site ? "onsite" : null,
      employment_hint: j.employment_type_code ?? null, seniority_hint: j.experience_code ?? null, education_hint: j.education_code ?? null,
      department: j.department ?? null, salary: sal,
      posted_at: j.published_at ? new Date(String(j.published_at).replace(" UTC", "Z").replace(" ", "T")).toISOString() : null,
      jd_html: `${j.description ?? ""}${j.requirements ? `<h3>Requirements</h3>${j.requirements}` : ""}`,
      canonical_url: j.careers_url ?? null, apply_url: j.careers_apply_url ?? j.careers_url ?? null,
    };
  }).filter((p: RawPosting) => p.title);
}
const recruitee: Vendor = {
  boardUrl: (t) => `https://${t}.recruitee.com`,
  async fetch(s) {
    const r = await http("recruitee", `https://${encodeURIComponent(s.token)}.recruitee.com/api/offers/`, { headers: conditional(s) });
    if (r.status !== 200) return fail(r);
    return okResult(r, parseRecruitee(r.body));
  },
};

// ---------- Workday (public CXS JSON; list pages of 20 + detail for new postings) ----------
export function workdayBase(token: string) {
  const [tenant, wd, site] = token.split("|");
  return { tenant: tenant!, wd: wd!, site: site!, host: `https://${tenant}.${wd}.myworkdayjobs.com`, api: `https://${tenant}.${wd}.myworkdayjobs.com/wday/cxs/${tenant}/${site}` };
}
/** "Posted Today" / "Posted Yesterday" / "Posted 3 Days Ago" / "Posted 30+ Days Ago" → ISO + relative flag. */
export function workdayPostedOn(s: string | null | undefined, now = Date.now()): { at: string | null; relative: boolean } {
  if (!s) return { at: null, relative: false };
  const t = s.toLowerCase();
  const day = 86_400_000;
  if (/today/.test(t)) return { at: new Date(now).toISOString().slice(0, 10), relative: true };
  if (/yesterday/.test(t)) return { at: new Date(now - day).toISOString().slice(0, 10), relative: true };
  const m = t.match(/(\d+)\+?\s*days?/);
  if (m) return { at: new Date(now - Number(m[1]) * day).toISOString().slice(0, 10), relative: true };
  return { at: null, relative: false };
}
export function parseWorkdayList(body: any, token: string): RawPosting[] {
  const b = workdayBase(token);
  return (body?.jobPostings ?? []).filter((j: any) => j.externalPath && j.title).map((j: any): RawPosting => {
    const posted = workdayPostedOn(j.postedOn);
    return {
      external_id: String(j.externalPath).split("/").pop()!, title: String(j.title).trim(),
      locations: j.locationsText && !/^\d+ locations?$/i.test(j.locationsText) ? [j.locationsText] : j.locationsText ? [j.locationsText] : [],
      posted_at: posted.at, posted_at_is_relative: posted.relative,
      canonical_url: `${b.host}/${b.site}${j.externalPath}`, apply_url: `${b.host}/${b.site}${j.externalPath}/apply`,
      ...({ __path: j.externalPath } as any),
    };
  });
}
export function applyWorkdayDetail(p: RawPosting, d: any): RawPosting {
  const i = d?.jobPostingInfo; if (!i) return p;
  const locs = [i.location, ...(i.additionalLocations ?? [])].filter(Boolean);
  return {
    ...p, title: i.title ?? p.title, locations: locs.length ? locs : p.locations,
    employment_hint: i.timeType ?? null, jd_html: i.jobDescription ?? null,
    posted_at: i.startDate ?? p.posted_at, posted_at_is_relative: i.startDate ? false : p.posted_at_is_relative,
    canonical_url: i.externalUrl ?? p.canonical_url, apply_url: i.externalUrl ? `${i.externalUrl}/apply` : p.apply_url,
    remote_hint: /remote/i.test(locs.join(" ")) && locs.length === 1 ? "remote" : null,
  };
}
const WORKDAY_MAX_PAGES = Number(process.env.JOBS_WORKDAY_MAX_PAGES ?? 10);
const workday: Vendor = {
  boardUrl: (t) => { const b = workdayBase(t); return `${b.host}/${b.site}`; },
  async fetch(s, known) {
    const b = workdayBase(s.token);
    const all: RawPosting[] = []; let complete = true; let total = 0; let first: HttpRes | null = null;
    for (let page = 0; page < WORKDAY_MAX_PAGES; page++) {
      const r = await http("workday", `${b.api}/jobs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ limit: 20, offset: page * 20, searchText: "", appliedFacets: {} }) });
      if (r.status !== 200) { if (!page) return fail(r); complete = false; break; }
      first ??= r;
      if (!page) total = r.body?.total ?? 0;
      const list = parseWorkdayList(r.body, s.token); all.push(...list);
      if (list.length < 20 || all.length >= total) break;
      if (page === WORKDAY_MAX_PAGES - 1) complete = false;
    }
    await withDetails(all, known, 20, async (p) => {
      const d = await http("workday", `${b.api}${(p as any).__path}`);
      return d.status === 200 ? applyWorkdayDetail(p, d.body) : p;
    });
    return { status: "ok", postings: all, complete, httpStatus: first?.status ?? 200 };
  },
};

/**
 * Turn feeds the Scrapy crawler downloaded into postings, with the same parsers the built-in fetchers use.
 * `pages` are the feed's pages in order; `details` are per-posting documents for systems that list first and detail later.
 */
export function fromFeed(vendor: string, token: string, pages: any[], details: Record<string, any>, known: Set<string>): RawPosting[] {
  const one = pages[0];
  switch (vendor) {
    case "greenhouse": return parseGreenhouse(one, token);
    case "lever": return parseLever(one, token.replace(/^eu:/, ""));
    case "ashby": return parseAshby(one, token);
    case "workable": return parseWorkable(one, token);
    case "recruitee": return parseRecruitee(one);
    case "smartrecruiters": case "workday": {
      const list = pages.flatMap((p) => vendor === "workday" ? parseWorkdayList(p, token) : parseSmartRecruitersList(p));
      const seen = new Set<string>();
      return list.filter((p) => !seen.has(p.external_id) && !!seen.add(p.external_id)).map((p) => {
        const d = details[p.external_id];
        if (d) return vendor === "workday" ? applyWorkdayDetail(p, d) : applySmartRecruitersDetail(p, d);
        return known.has(p.external_id) ? p : ({ ...p, __defer: true } as RawPosting); // details come on a later visit
      });
    }
    default: return [];
  }
}

export const VENDORS: Record<string, Vendor> = { greenhouse, lever, ashby, smartrecruiters, workable, recruitee, workday };
export const VENDOR_LABEL: Record<string, string> = { greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby", smartrecruiters: "SmartRecruiters", workable: "Workable", recruitee: "Recruitee", workday: "Workday" };

// ---------- URLs users paste ----------
export type ParsedUrl = { vendor: string; token: string; postingId: string | null };
/** Recognise an ATS board or posting URL. Returns null for anything else. */
export function parseAtsUrl(input: string): ParsedUrl | null {
  let u: URL; try { u = new URL(input.trim()); } catch { return null; }
  const h = u.hostname.toLowerCase(); const seg = u.pathname.split("/").filter(Boolean);
  if (/(^|\.)greenhouse\.io$/.test(h)) {
    if (seg[0] === "embed") { const t = u.searchParams.get("for"); return t ? { vendor: "greenhouse", token: t, postingId: u.searchParams.get("token") } : null; }
    if (h.startsWith("boards-api")) { const i = seg.indexOf("boards"); return seg[i + 1] ? { vendor: "greenhouse", token: seg[i + 1]!, postingId: seg[i + 3] ?? null } : null; }
    if (!seg[0]) return null;
    return { vendor: "greenhouse", token: seg[0], postingId: seg[1] === "jobs" && seg[2] ? seg[2].replace(/\D.*$/, "") : u.searchParams.get("gh_jid") };
  }
  if (h === "jobs.lever.co" || h === "jobs.eu.lever.co") return seg[0] ? { vendor: "lever", token: seg[0], postingId: seg[1] && seg[1] !== "apply" ? seg[1] : null } : null;
  if (h === "jobs.ashbyhq.com") return seg[0] ? { vendor: "ashby", token: decodeURIComponent(seg[0]), postingId: seg[1] && /^[0-9a-f-]{20,}$/i.test(seg[1]) ? seg[1] : null } : null;
  if (h === "jobs.smartrecruiters.com" || h === "careers.smartrecruiters.com") return seg[0] ? { vendor: "smartrecruiters", token: seg[0], postingId: seg[1]?.match(/^(\d+)/)?.[1] ?? null } : null;
  if (h === "apply.workable.com") { if (!seg[0] || seg[0] === "j") return null; return { vendor: "workable", token: seg[0], postingId: seg[1] === "j" ? seg[2] ?? null : null }; }
  const rc = h.match(/^([a-z0-9-]+)\.recruitee\.com$/); if (rc) return { vendor: "recruitee", token: rc[1]!, postingId: seg[0] === "o" ? seg[1] ?? null : null };
  const wd = h.match(/^([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com$/);
  if (wd) {
    const parts = seg[0] && /^[a-z]{2}-[A-Z]{2}$/.test(seg[0]) ? seg.slice(1) : seg;
    const site = parts[0]; if (!site) return null;
    const ji = parts.indexOf("job");
    return { vendor: "workday", token: `${wd[1]}|${wd[2]}|${site}`, postingId: ji >= 0 ? "/" + parts.slice(ji).join("/") : null };
  }
  return null;
}
/**
 * Ask the employer's hiring system whether one posting is still listed, right now.
 * true / false when the system gives a clear answer; null when it cannot be told (unknown system, network trouble).
 */
export async function postingListed(url: string): Promise<boolean | null> {
  const p = parseAtsUrl(url);
  if (!p?.postingId) return null;
  const t = encodeURIComponent(p.token); const id = encodeURIComponent(p.postingId);
  const one = p.vendor === "greenhouse" ? `https://boards-api.greenhouse.io/v1/boards/${t}/jobs/${id}`
    : p.vendor === "lever" ? `https://api${/eu\.lever/.test(url) ? ".eu" : ""}.lever.co/v0/postings/${t}/${id}?mode=json`
    : p.vendor === "smartrecruiters" ? `https://api.smartrecruiters.com/v1/companies/${t}/postings/${id}`
    : p.vendor === "workday" ? `${workdayBase(p.token).api}${p.postingId}` : null;
  try {
    if (one) {
      const r = await http(p.vendor, one, { timeoutMs: 10_000 });
      if (r.status === 404 || r.status === 410) return false;
      if (r.status !== 200) return null;
      if (p.vendor === "smartrecruiters" && r.body?.active === false) return false;
      if (p.vendor === "workday" && r.body?.jobPostingInfo?.posted === false) return false;
      return true;
    }
    const list = p.vendor === "ashby" ? `https://api.ashbyhq.com/posting-api/job-board/${t}`
      : p.vendor === "recruitee" ? `https://${t}.recruitee.com/api/offers/`
      : p.vendor === "workable" ? `https://apply.workable.com/api/v1/widget/accounts/${t}` : null;
    if (!list) return null;
    const r = await http(p.vendor, list, { timeoutMs: 15_000 });
    if (r.status === 404) return false;
    if (r.status !== 200 || !r.body) return null;
    const ids: string[] = p.vendor === "ashby" ? (r.body.jobs ?? []).filter((j: any) => j.isListed !== false).map((j: any) => String(j.id))
      : p.vendor === "recruitee" ? (r.body.offers ?? []).flatMap((j: any) => [String(j.id), String(j.slug ?? "")])
      : (r.body.jobs ?? []).map((j: any) => String(j.shortcode));
    return ids.includes(p.postingId);
  } catch { return null; }
}
/** Fetch one posting for "Add a link". */
export async function fetchOnePosting(p: ParsedUrl, src: Source): Promise<RawPosting | null> {
  if (!p.postingId) return null;
  if (p.vendor === "greenhouse") {
    const r = await http("greenhouse", `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(p.token)}/jobs/${encodeURIComponent(p.postingId)}`);
    return r.status === 200 ? parseGreenhouse({ jobs: [r.body] }, p.token)[0] ?? null : null;
  }
  if (p.vendor === "lever") {
    const r = await http("lever", `https://api.lever.co/v0/postings/${encodeURIComponent(p.token)}/${encodeURIComponent(p.postingId)}?mode=json`);
    return r.status === 200 ? parseLever([r.body], p.token)[0] ?? null : null;
  }
  if (p.vendor === "workday") {
    const b = workdayBase(p.token);
    const r = await http("workday", `${b.api}${p.postingId}`);
    if (r.status !== 200) return null;
    const base: RawPosting = { external_id: p.postingId.split("/").pop()!, title: "", locations: [], canonical_url: `${b.host}/${b.site}${p.postingId}` };
    const out = applyWorkdayDetail(base, r.body);
    return out.title ? out : null;
  }
  if (p.vendor === "smartrecruiters") {
    const r = await http("smartrecruiters", `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(p.token)}/postings/${encodeURIComponent(p.postingId)}`);
    if (r.status !== 200) return null;
    const base = parseSmartRecruitersList({ content: [r.body] })[0];
    return base ? applySmartRecruitersDetail(base, r.body) : null;
  }
  // Ashby, Workable, Recruitee publish no single-posting endpoint: read the board and pick it out.
  const res = await VENDORS[p.vendor]!.fetch(src, new Set());
  return res.postings.find((x) => x.external_id === p.postingId || (p.vendor === "recruitee" && x.canonical_url?.endsWith(`/o/${p.postingId}`))) ?? null;
}
export { htmlToText, decodeEntities };
