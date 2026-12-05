import { z } from "zod";
import { appUrl, encrypt, decrypt } from "../../lib/util.ts";
import { getProfile, profileSkills, profileToText, pf, entries } from "../../lib/profile.ts";
import { structured, MODELS, aiConfigured } from "../../lib/ai/openrouter.ts";

/**
 * The MCP tools: the 12 resume tools of spec 05 §3.4, plus create_resume, ats_check, cover letters, profile and job search.
 * They call other areas' public.ts at runtime through a dynamic import, so this area works before those areas exist and reports a clear tool error instead.
 * Every call is scoped to the authenticated user; tailoring creates a copy; edits touch only the named entry.
 */
export class ToolError extends Error {}
const AREA_LABEL: Record<string, string> = { documents: "Resumes and cover letters", jobs: "Job search", tracker: "The job tracker" };

export async function areaModule(name: "documents" | "jobs" | "tracker"): Promise<any> {
  const url = new URL(`../${name}/public.ts`, import.meta.url).href;
  try { return await import(url); }
  catch (e: any) {
    if ((e?.code === "ERR_MODULE_NOT_FOUND" || e?.code === "ENOENT") && String(e?.message ?? "").includes(`${name}/public.ts`)) throw new ToolError(`${AREA_LABEL[name]} aren't available on this server yet (the ${name} module isn't installed). Try again later.`);
    throw e;
  }
}
function fn(mod: any, names: string[], what: string): (...a: any[]) => Promise<any> {
  for (const n of names) if (typeof mod?.[n] === "function") return mod[n];
  throw new ToolError(`${what} isn't available on this server yet.`);
}

// ---------- resume helpers ----------
const resumeData = (r: any): Record<string, any> => {
  const dj = typeof r?.data_json === "string" ? safeJson(r.data_json) : r?.data_json ?? r?.data ?? {};
  return dj?.resume ?? dj ?? {};
};
const safeJson = (s: string) => { try { return JSON.parse(s); } catch { return {}; } };
const strip = (h: unknown) => String(h ?? "").replace(/<li>/g, "\n- ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ").trim();
function sectionEntries(data: Record<string, any>, code: string) {
  const byIdx = new Map<number, Record<string, any>>(); const fields = new Set<string>();
  for (const [k, v] of Object.entries(data)) {
    if (!k.startsWith(`${code}-`)) continue;
    const m = k.slice(code.length + 1).match(/^(.+)_(\d+)$/);
    if (!m) continue;
    fields.add(m[1]!);
    const e = byIdx.get(Number(m[2])) ?? {}; e[m[1]!] = v; byIdx.set(Number(m[2]), e);
  }
  return { entries: [...byIdx.entries()].sort((a, b) => a[0] - b[0]).map(([index, f]) => ({ index, fields: f })), fields: [...fields] };
}
const resumeText = (r: any) => Object.entries(resumeData(r)).filter(([, v]) => v != null && v !== "" && typeof v !== "boolean").map(([k, v]) => `${k.replace(/_\d+$/, "")}: ${Array.isArray(v) ? v.join(", ") : strip(typeof v === "object" ? JSON.stringify(v) : v)}`).join("\n");
const summary = (r: any) => ({
  resume_id: r?.id ?? r?.resume_id, name: r?.name ?? r?.title ?? r?.resume_name ?? "Untitled resume", job_title: r?.job_title ?? undefined,
  template_id: r?.template_id ?? undefined, score: r?.score ?? undefined, created_at: r?.created_at ?? undefined, updated_at: r?.updated_at ?? r?.created_at ?? undefined,
});
async function loadResume(userId: string, id: string) {
  const docs = await areaModule("documents");
  const r = await fn(docs, ["getResume"], "Opening a resume")(userId, id);
  if (!r) throw new ToolError(`No resume with id ${id} in your account. Call list_resumes to see your resumes.`);
  return r;
}

/** Short-lived, tamper-proof download link for a generated file (assistants can't use the session cookie). */
export function downloadLink(fileId: string, ttlMs = 60 * 60_000): string {
  return `${appUrl()}/mcp/download/${encrypt(JSON.stringify({ f: fileId, exp: Date.now() + ttlMs }))}`;
}
export function readDownloadToken(token: string): string | null {
  try { const { f, exp } = JSON.parse(decrypt(token)); return typeof f === "string" && exp > Date.now() ? f : null; } catch { return null; }
}

// ---------- tool table ----------
type Ctx = { userId: string };
export type ToolDef = { name: string; title: string; description: string; input: z.ZodObject<any>; readOnly: boolean; destructive?: boolean; run: (args: any, ctx: Ctx) => Promise<unknown> };
const Job = { job_description: z.string().max(30_000).optional().describe("The full job post text"), job_url: z.string().url().max(2000).optional().describe("Link to the job post, used when the description isn't pasted"), job_title: z.string().max(200).optional(), company: z.string().max(200).optional() };
async function jobFrom(a: { job_description?: string; job_url?: string; job_title?: string; company?: string }, userId: string) {
  if (a.job_description?.trim()) return { title: a.job_title ?? "", company: a.company ?? "", description: a.job_description, url: a.job_url };
  if (a.job_url) {
    const jobs = await areaModule("jobs");
    const r = await fn(jobs, ["upsertJobFromUrl"], "Reading a job from a link")(a.job_url, userId);
    const id = r?.job_id ?? r?.id ?? null;
    const j = id && typeof jobs.getJob === "function" ? await jobs.getJob(id) : r?.title ? r : null;
    if (!j) throw new ToolError(r?.message ?? "Couldn't read that job link. Paste the job description instead.");
    return { title: a.job_title ?? j.title ?? "", company: a.company ?? j.company ?? j.company_name ?? "", description: j.jd_text ?? j.description ?? j.description_text ?? j.description_md ?? j.description_html ?? "", url: a.job_url };
  }
  throw new ToolError("Give a job_description (preferred) or a job_url.");
}

const RewriteOut = z.object({ entries: z.array(z.object({ index: z.number().int(), html: z.string().max(20_000) })) });
const numbersOf = (t: string) => (t.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, ""));
const AtsOut = z.object({ score: z.number().min(0).max(100), summary: z.string(), missing_keywords: z.array(z.string()), issues: z.array(z.string()), suggestions: z.array(z.string()) });
const STOP = new Set("the and for with you your our are will have this that from about who what work team role job able experience years year using use including strong skills ability".split(" "));
function keywords(s: string) {
  const out = new Map<string, number>();
  for (const w of s.toLowerCase().match(/[a-z][a-z0-9+#.-]{2,}/g) ?? []) if (!STOP.has(w)) out.set(w, (out.get(w) ?? 0) + 1);
  return [...out.entries()].sort((a, b) => b[1] - a[1]).map(([w]) => w);
}

export const TOOLS: ToolDef[] = [
  {
    name: "list_resumes", title: "Find the right resume", readOnly: true,
    description: "List the user's resumes, newest first. Use the returned resume_id with the other tools.",
    input: z.object({ query: z.string().max(200).optional().describe("Filter by words in the resume name or job title"), limit: z.number().int().min(1).max(100).optional() }),
    async run(a, { userId }) {
      const docs = await areaModule("documents");
      let list = ((await fn(docs, ["listResumes"], "Listing resumes")(userId)) ?? []).map(summary);
      if (a.query) { const q = a.query.toLowerCase(); list = list.filter((r: any) => `${r.name} ${r.job_title ?? ""}`.toLowerCase().includes(q)); }
      list.sort((x: any, y: any) => String(y.updated_at ?? "").localeCompare(String(x.updated_at ?? "")));
      return { resumes: list.slice(0, a.limit ?? 50), total: list.length };
    },
  },
  {
    name: "get_resume", title: "Open a resume", readOnly: true,
    description: "Get one full resume: its sections, entries and styling.",
    input: z.object({ resume_id: z.string().max(80) }),
    async run(a, { userId }) {
      const r = await loadResume(userId, a.resume_id);
      const dj = typeof r.data_json === "string" ? safeJson(r.data_json) : r.data_json ?? {};
      return { ...summary(r), sections_order: dj.sectionsOrder ?? undefined, hidden_sections: dj.hiddenSections ?? undefined, sections_count: dj.sectionsCount ?? undefined, content: resumeData(r), style: { template_id: r.template_id, color: r.selected_color, font: r.selected_font_family } };
    },
  },
  {
    name: "get_resume_section", title: "Review a section", readOnly: true,
    description: "Get one section of a resume (e.g. work-experience, education, skill, project, summary) with its entries and the fields it accepts.",
    input: z.object({ resume_id: z.string().max(80), section_code: z.string().max(80).describe("Section code such as work-experience, education, skill, project, summary, personal-information") }),
    async run(a, { userId }) {
      const r = await loadResume(userId, a.resume_id);
      const s = sectionEntries(resumeData(r), a.section_code);
      if (!s.entries.length) throw new ToolError(`That resume has no "${a.section_code}" section. Call get_resume to see its sections.`);
      return { resume_id: a.resume_id, section_code: a.section_code, ...s };
    },
  },
  {
    name: "list_templates", title: "Explore templates", readOnly: true,
    description: "Templates available to you. Use a template id with set_template.",
    input: z.object({ tag: z.string().max(60).optional().describe("Filter by tag, e.g. ATS or Modern") }),
    async run(a, { userId }) {
      const docs = await areaModule("documents");
      const list = docs.chatTools?.listResumeTemplates;
      if (typeof list !== "function") throw new ToolError("Templates aren't available on this server yet.");
      const templates = await list(userId, a, {});
      return { templates, total: templates.length };
    },
  },
  {
    name: "create_resume", title: "Create a resume from my profile", readOnly: false,
    description: "Create a new resume from the user's saved profile. Returns the new resume_id.",
    input: z.object({ name: z.string().max(200).optional(), job_title: z.string().max(200).optional().describe("Headline to aim the resume at") }),
    async run(a, { userId }) {
      const docs = await areaModule("documents");
      const out = await fn(docs, ["createResumeFromProfile"], "Creating a resume")(userId, { name: a.name, jobTitle: a.job_title ?? null });
      return { resume_id: out?.resumeId ?? out?.resume_id ?? out?.id, link: `${process.env.WEB_URL ?? appUrl()}/resume-builder/${out?.resumeId ?? out?.id}` };
    },
  },
  {
    name: "update_resume_entry", title: "Edit a detail", readOnly: false,
    description: "Add or update one entry in a resume section. Pass entry_index to update an existing entry (from get_resume_section) or leave it out to add a new one. Only the fields you pass change.",
    input: z.object({ resume_id: z.string().max(80), section_code: z.string().max(80), entry_index: z.number().int().min(0).max(100).optional(), fields: z.record(z.string(), z.union([z.string().max(20_000), z.array(z.string().max(500)).max(200), z.boolean()])).describe("Field name → value, e.g. {\"job-title\": \"Staff Engineer\", \"description\": \"<ul><li>…</li></ul>\"}") }),
    async run(a, { userId }) {
      const docs = await areaModule("documents");
      await loadResume(userId, a.resume_id); // clear "no resume with id" error first
      return await fn(docs, ["updateResumeEntry", "upsertResumeEntry"], "Editing a resume")(userId, { resumeId: a.resume_id, sectionCode: a.section_code, entryIndex: a.entry_index ?? null, fields: a.fields });
    },
  },
  {
    name: "remove_resume_entry", title: "Remove an entry", readOnly: false, destructive: true,
    description: "Remove a single entry from a resume section (entry_index from get_resume_section). Later entries move up one index.",
    input: z.object({ resume_id: z.string().max(80), section_code: z.string().max(80), entry_index: z.number().int().min(0).max(100) }),
    async run(a, { userId }) {
      const docs = await areaModule("documents");
      await loadResume(userId, a.resume_id);
      return await fn(docs, ["removeResumeEntry"], "Removing an entry")(userId, { resumeId: a.resume_id, sectionCode: a.section_code, entryIndex: a.entry_index });
    },
  },
  {
    name: "reorder_entries", title: "Reorder experience", readOnly: false,
    description: "Resequence jobs, degrees, projects: reorder the entries of one section. Pass every entry_index of the section (from get_resume_section) in the new order, top first.",
    input: z.object({ resume_id: z.string().max(80), section_code: z.string().max(80), order: z.array(z.number().int().min(0).max(100)).min(1).max(100).describe("Current entry indexes in the new order, e.g. [2, 0, 1]") }),
    async run(a, { userId }) {
      const docs = await areaModule("documents");
      await loadResume(userId, a.resume_id);
      return await fn(docs, ["reorderResumeEntries", "reorderEntries"], "Reordering entries")(userId, { resumeId: a.resume_id, sectionCode: a.section_code, order: a.order });
    },
  },
  {
    name: "reorder_sections", title: "Reorder sections", readOnly: false,
    description: "Move whole sections up or down. Pass section codes (from get_resume's sections_order) in the new order; sections you leave out follow in their current order. Contact details (personal-information) always stay at the top.",
    input: z.object({ resume_id: z.string().max(80), order: z.array(z.string().max(80)).min(1).max(50).describe("Section codes in the new order, e.g. [\"personal-information\", \"summary\", \"skill\", \"work-experience\"]") }),
    async run(a, { userId }) {
      const docs = await areaModule("documents");
      await loadResume(userId, a.resume_id);
      return await fn(docs, ["reorderResumeSections", "reorderSections"], "Reordering sections")(userId, { resumeId: a.resume_id, order: a.order });
    },
  },
  {
    name: "set_template", title: "Change the look", readOnly: false,
    description: "Switch the visual template of a resume. Get template ids from list_templates. The content doesn't change.",
    input: z.object({ resume_id: z.string().max(80), template_id: z.number().int().describe("Template id from list_templates") }),
    async run(a, { userId }) {
      const docs = await areaModule("documents");
      await loadResume(userId, a.resume_id);
      const apply = docs.chatTools?.applyResumeTemplate;
      if (typeof apply !== "function") throw new ToolError("Changing templates isn't available on this server yet.");
      const r = await apply(userId, { template_id: a.template_id }, { context: { resumeId: a.resume_id } });
      const t = (await docs.chatTools?.listResumeTemplates?.(userId, {}, {}) ?? []).find((x: any) => x.id === a.template_id);
      return { resume_id: a.resume_id, template_id: a.template_id, template: r?.template, name: t?.name };
    },
  },
  {
    name: "tailor_resume", title: "Tailor it to a job", readOnly: false,
    description: "Make a job-matched copy of a resume. The original stays untouched. Returns the new resume_id and what changed.",
    input: z.object({ resume_id: z.string().max(80).optional().describe("Resume to start from; defaults to the most recent"), ...Job }),
    async run(a, { userId }) {
      const docs = await areaModule("documents");
      const job = await jobFrom(a, userId);
      const out = await fn(docs, ["tailorResumeToJob"], "Tailoring a resume")(userId, { baseResumeId: a.resume_id ?? null, job });
      return { resume_id: out?.resumeId, changes: out?.changes ?? [], original_resume_id: a.resume_id ?? null };
    },
  },
  {
    name: "rewrite_section", title: "Rewrite for impact", readOnly: false,
    description: "Rewrite a section for tone or impact (the descriptions of work-experience, project, education… or the summary). Uses only what the resume already says: no new facts or numbers. Pass entry_index to rewrite one entry only.",
    input: z.object({ resume_id: z.string().max(80), section_code: z.string().max(80), instruction: z.string().max(1000).optional().describe("e.g. 'lead with results', 'more concise', 'more formal'"), entry_index: z.number().int().min(0).max(100).optional() }),
    async run(a, { userId }) {
      const docs = await areaModule("documents");
      const r = await loadResume(userId, a.resume_id);
      const field = a.section_code === "summary" ? "profile" : "description";
      const s = sectionEntries(resumeData(r), a.section_code);
      if (!s.entries.length) throw new ToolError(`That resume has no "${a.section_code}" section. Call get_resume to see its sections.`);
      const targets = s.entries.filter((e) => typeof e.fields[field] === "string" && strip(e.fields[field]) && (a.entry_index == null || e.index === a.entry_index));
      if (!targets.length) throw new ToolError(a.entry_index != null && !s.entries.some((e) => e.index === a.entry_index) ? `Entry ${a.entry_index} doesn't exist in ${a.section_code}. Call get_resume_section to see its entries.` : `There's no ${field} text to rewrite in ${a.section_code}. Add some with update_resume_entry first.`);
      if (!aiConfigured()) throw new ToolError("Rewriting needs the AI service, which isn't configured on this server.");
      const label = (f: Record<string, any>) => ["job-title", "company-name", "degree", "institution-name", "title", "name", "organization"].map((k) => f[k]).filter((v) => typeof v === "string" && v).join(" · ");
      const { data } = await structured({
        model: MODELS.writer, userId, usageKind: "mcp:rewrite", schema: RewriteOut, schemaName: "rewrite",
        messages: [
          { role: "system", content: "You rewrite resume text for tone and impact. Rewrite only the wording: lead with the action and the result, cut filler, use strong verbs. Never invent anything: no new facts, numbers, percentages, employers, tools, dates or outcomes that the original text doesn't state. Keep every fact that is there and keep the original language. Return HTML: <ul><li>…</li></ul> for bullet descriptions, <p>…</p> for a summary. Return one item per entry with the same index." },
          { role: "user", content: `${a.instruction ? `Instruction: ${a.instruction}\n\n` : ""}Section: ${a.section_code}\n\n${targets.map((e) => `Entry ${e.index}${label(e.fields) ? ` (${label(e.fields)})` : ""}:\n${String(e.fields[field]).slice(0, 8000)}`).join("\n\n")}` },
        ],
      });
      // Guard against invented metrics: a rewrite that brings in a number the resume never mentions is not saved.
      const known = new Set(numbersOf(resumeText(r)));
      const byIdx = new Map(data.entries.map((x) => [x.index, x.html]));
      const rewritten: { entry_index: number; before: string; after: string }[] = []; const skipped: { entry_index: number; reason: string }[] = [];
      for (const e of targets) {
        const html = byIdx.get(e.index)?.trim();
        if (!html || !strip(html)) { skipped.push({ entry_index: e.index, reason: "no rewrite came back" }); continue; }
        const invented = numbersOf(strip(html)).filter((n) => !known.has(n));
        if (invented.length) { skipped.push({ entry_index: e.index, reason: `the rewrite added numbers the resume doesn't have (${invented.join(", ")})` }); continue; }
        await fn(docs, ["updateResumeEntry", "upsertResumeEntry"], "Editing a resume")(userId, { resumeId: a.resume_id, sectionCode: a.section_code, entryIndex: e.index, fields: { [field]: html } });
        rewritten.push({ entry_index: e.index, before: strip(e.fields[field]), after: strip(html) });
      }
      if (!rewritten.length) throw new ToolError(`Nothing was changed: ${skipped.map((x) => `entry ${x.entry_index}: ${x.reason}`).join("; ")}. Try again.`);
      return { resume_id: a.resume_id, section_code: a.section_code, field, rewritten, skipped };
    },
  },
  {
    name: "export_resume_pdf", title: "Create a finished PDF", readOnly: true,
    description: "Render a resume as a finished PDF and return a download link (valid for one hour).",
    input: z.object({ resume_id: z.string().max(80) }),
    async run(a, { userId }) {
      const docs = await areaModule("documents");
      const f = await fn(docs, ["renderResumePdf"], "PDF export")(userId, a.resume_id);
      if (!f?.id) throw new ToolError("The PDF couldn't be created. Try again.");
      return { resume_id: a.resume_id, filename: f.filename, size: f.size, download_url: downloadLink(f.id) };
    },
  },
  {
    name: "ats_check", title: "Check ATS fit", readOnly: true,
    description: "Score a resume for applicant-tracking systems, optionally against a job description: missing keywords, issues and concrete fixes.",
    input: z.object({ resume_id: z.string().max(80), job_description: z.string().max(30_000).optional() }),
    async run(a, { userId }) {
      const docs = await areaModule("documents");
      if (typeof docs.atsCheck === "function") return await docs.atsCheck(userId, { resumeId: a.resume_id, jobDescription: a.job_description });
      const r = await loadResume(userId, a.resume_id);
      const text = typeof r.text === "string" && r.text.trim() ? r.text : resumeText(r);
      const jd = a.job_description ?? r.job_description ?? "";
      const want = jd ? keywords(jd).slice(0, 40) : [];
      const have = text.toLowerCase();
      const missing = want.filter((w) => !have.includes(w));
      const coverage = want.length ? Math.round(((want.length - missing.length) / want.length) * 100) : null;
      const sections = ["work-experience", "education", "skill"].filter((s) => !Object.keys(resumeData(r)).some((k) => k.startsWith(`${s}-`)));
      if (!aiConfigured()) return { score: coverage ?? (sections.length ? 60 : 80), keyword_coverage: coverage, missing_keywords: missing.slice(0, 20), missing_sections: sections, issues: [], suggestions: [] };
      const { data } = await structured({
        model: MODELS.judge, userId, usageKind: "mcp:ats", schema: AtsOut, schemaName: "ats",
        messages: [{ role: "system", content: "You are an ATS resume checker. Score 0–100 how well the resume parses and matches. List concrete issues (missing sections, vague bullets, no metrics, formatting that ATS can't read) and short suggestions. Do not invent experience; suggestions must use what the resume already says." }, { role: "user", content: `Resume:\n${text.slice(0, 20_000)}\n\n${jd ? `Job description:\n${jd.slice(0, 15_000)}\n\nKeywords missing from the resume (computed): ${missing.join(", ")}` : "No job description given."}` }],
      });
      return { score: Math.round(data.score), keyword_coverage: coverage, summary: data.summary, missing_keywords: [...new Set([...missing.slice(0, 20), ...data.missing_keywords])].slice(0, 25), missing_sections: sections, issues: data.issues, suggestions: data.suggestions };
    },
  },
  {
    name: "generate_cover_letter", title: "Write a cover letter", readOnly: false,
    description: "Write a cover letter for a job from the user's resume. Saves it to their documents and returns the text.",
    input: z.object({ resume_id: z.string().max(80).optional(), ...Job }),
    async run(a, { userId }) {
      const docs = await areaModule("documents");
      const job = await jobFrom(a, userId);
      const out = await fn(docs, ["generateCoverLetter"], "Cover letters")(userId, { resumeId: a.resume_id, job });
      return { cover_letter_id: out?.coverLetterId, text: out?.text };
    },
  },
  {
    name: "list_cover_letters", title: "Find a cover letter", readOnly: true,
    description: "List the user's cover letters, newest first.",
    input: z.object({ limit: z.number().int().min(1).max(100).optional() }),
    async run(a, { userId }) {
      const docs = await areaModule("documents");
      const list = ((await fn(docs, ["listCoverLetters"], "Listing cover letters")(userId)) ?? []).map((l: any) => ({ cover_letter_id: l.id, name: l.name ?? l.title ?? "Cover letter", job_title: l.job_title ?? undefined, company: l.company_name ?? undefined, updated_at: l.updated_at ?? l.created_at }));
      return { cover_letters: list.slice(0, a.limit ?? 50), total: list.length };
    },
  },
  {
    name: "get_profile", title: "Read my profile", readOnly: true,
    description: "Read the user's saved career profile (experience, education, skills, projects) that resumes are built from.",
    input: z.object({}),
    async run(_a, { userId }) {
      const doc = getProfile(userId);
      const name = [pf(doc, "personal-information", "first-name"), pf(doc, "personal-information", "last-name")].filter(Boolean).join(" ");
      return {
        name, headline: pf(doc, "personal-information", "job-title") ?? "", skills: profileSkills(doc),
        counts: { experience: entries(doc, "work-experience").length, education: entries(doc, "education").length, projects: entries(doc, "project").length },
        text: profileToText(doc) || "The profile is empty. Ask the user to fill in their profile or upload a resume.",
      };
    },
  },
  {
    name: "search_jobs", title: "Search jobs", readOnly: true,
    description: "Search open jobs matched to the user, e.g. 'backend engineer remote Berlin'. Returns titles, companies, links and match scores.",
    input: z.object({ query: z.string().min(1).max(300), limit: z.number().int().min(1).max(50).optional() }),
    async run(a, { userId }) {
      const jobs = await areaModule("jobs");
      const res = await fn(jobs, ["searchJobs"], "Job search")(userId, { q: a.query, limit: a.limit ?? 20 });
      const rows: any[] = Array.isArray(res) ? res : res?.jobs ?? res?.items ?? [];
      const list = rows.slice(0, a.limit ?? 20).map((j: any) => ({ job_id: j.job_id ?? j.id, title: j.title, company: j.company_name ?? j.company, location: j.locations ?? j.location ?? undefined, remote: j.remote_mode ?? undefined, url: j.canonical_url ?? j.apply_url ?? j.url ?? undefined, match_score: j.match_score ?? j.score ?? undefined, posted_at: j.posted_at ?? undefined }));
      return { jobs: list, total: res?.counts?.total ?? res?.total ?? rows.length };
    },
  },
];

export function toolList() {
  return TOOLS.map((t) => {
    const schema: any = z.toJSONSchema(t.input, { target: "draft-7" });
    delete schema.$schema;
    return { name: t.name, title: t.title, description: t.description, inputSchema: { type: "object", ...schema }, annotations: { title: t.title, readOnlyHint: t.readOnly, destructiveHint: !!t.destructive, openWorldHint: false } };
  });
}

export async function callTool(name: string, args: unknown, ctx: Ctx) {
  const t = TOOLS.find((x) => x.name === name);
  if (!t) return null;
  const parsed = t.input.safeParse(args ?? {});
  if (!parsed.success) return { content: [{ type: "text", text: `Invalid arguments: ${parsed.error.issues.slice(0, 4).map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")}` }], isError: true };
  try {
    const out = await t.run(parsed.data, ctx);
    const structuredContent = out && typeof out === "object" && !Array.isArray(out) ? out as Record<string, unknown> : { result: out };
    return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }], structuredContent, isError: false };
  } catch (e: any) {
    const msg = e instanceof ToolError ? e.message : e?.status && e?.message ? e.message : "That didn't work. Please try again.";
    if (!(e instanceof ToolError) && process.env.NODE_ENV !== "test") console.error(`[mcp tool ${name}]`, e);
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}
