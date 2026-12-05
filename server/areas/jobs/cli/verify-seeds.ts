/**
 * Checks each seed candidate against its public ATS board with one small request (polite: 4 at a time,
 * User-Agent HeadstartBot/1.0) and writes the boards that answered with open jobs to data/seed-sources.json.
 * Run: node server/areas/jobs/cli/verify-seeds.ts [vendor...]
 */
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { CANDIDATES } from "../data/seed-candidates.ts";

const UA = "HeadstartBot/1.0 (+job index; polite)";
const OUT = path.join(import.meta.dirname, "../data/seed-sources.json");
type Seed = { vendor: string; token: string; name: string; domain: string; industry: string; jobs: number; verified_at: string };

async function getJson(url: string, init: RequestInit = {}): Promise<any> {
  const r = await fetch(url, { ...init, headers: { "user-agent": UA, accept: "application/json", ...(init.headers ?? {}) }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}
async function count(vendor: string, token: string): Promise<{ jobs: number; name?: string }> {
  switch (vendor) {
    case "greenhouse": {
      const b = await getJson(`https://boards-api.greenhouse.io/v1/boards/${token}`);
      const j = await getJson(`https://boards-api.greenhouse.io/v1/boards/${token}/jobs`);
      return { jobs: j.jobs?.length ?? 0, name: b.name };
    }
    case "lever": { const j = await getJson(`https://api.lever.co/v0/postings/${token}?mode=json&limit=3`); return { jobs: Array.isArray(j) ? j.length : 0 }; }
    case "ashby": { const j = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${token}`); return { jobs: j.jobs?.length ?? 0 }; }
    case "smartrecruiters": { const j = await getJson(`https://api.smartrecruiters.com/v1/companies/${token}/postings?limit=1`); return { jobs: j.totalFound ?? 0 }; }
    case "workable": { const j = await getJson(`https://apply.workable.com/api/v1/widget/accounts/${token}`); return { jobs: j.jobs?.length ?? 0, name: j.name }; }
    case "recruitee": { const j = await getJson(`https://${token}.recruitee.com/api/offers/`); return { jobs: j.offers?.length ?? 0 }; }
    case "workday": {
      const [tenant, wd, site] = token.split("|");
      const j = await getJson(`https://${tenant}.${wd}.myworkdayjobs.com/wday/cxs/${tenant}/${site}/jobs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ limit: 1, offset: 0, searchText: "", appliedFacets: {} }) });
      return { jobs: j.total ?? 0 };
    }
  }
  return { jobs: 0 };
}

const only = process.argv.slice(2);
const prev: Seed[] = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : [];
const keep = prev.filter((s) => only.length && !only.includes(s.vendor));
const todo: { vendor: string; token: string; domain: string; industry: string; name: string }[] = [];
for (const [vendor, block] of Object.entries(CANDIDATES)) {
  if (only.length && !only.includes(vendor)) continue;
  for (const line of block.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const [token, domain, industry, ...rest] = line.split(/\s+/);
    todo.push({ vendor, token: token!, domain: domain!, industry: industry!, name: rest.join(" ") || token! });
  }
}
let i = 0; const found: Seed[] = []; let bad = 0;
const slow = only.length === 1 && only[0] === "workday"; // Workday rate-limits bursts: one at a time, 3 s apart
await Promise.all(Array.from({ length: slow ? 1 : 4 }, async () => {
  while (i < todo.length) {
    const c = todo[i++]!;
    try {
      const r = await count(c.vendor, c.token);
      if (r.jobs > 0) found.push({ ...c, name: c.vendor === "greenhouse" && r.name ? r.name : c.name, jobs: r.jobs, verified_at: new Date().toISOString().slice(0, 10) });
      else bad++;
    } catch { bad++; }
    await new Promise((r) => setTimeout(r, slow ? 3000 : 150));
  }
}));
// One board per company: when a company answers on two systems, keep the one with more open jobs.
const byDomain = new Map<string, Seed>();
for (const s of [...keep, ...found]) { const cur = byDomain.get(s.domain); if (!cur || s.jobs > cur.jobs) byDomain.set(s.domain, s); }
const out = [...byDomain.values()].sort((a, b) => a.vendor.localeCompare(b.vendor) || a.token.localeCompare(b.token));
writeFileSync(OUT, JSON.stringify(out, null, 1) + "\n");
const per: Record<string, number> = {};
for (const s of out) per[s.vendor] = (per[s.vendor] ?? 0) + 1;
console.log(`checked ${todo.length}, answered ${found.length}, no jobs/failed ${bad}; kept ${out.length}`, per);
