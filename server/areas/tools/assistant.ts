import { z } from "zod";
import type { Tool } from "../../lib/ai/agent.ts";
import { entries, getProfile, pf, profileSkills, profileToText } from "../../lib/profile.ts";
import { brand } from "./brand.ts";
import { FEATURES, NEXT_STEPS, OPTION_KINDS, buildPrompt, toolBySlug } from "./catalog.ts";
import { areaFn, areaModule, docName } from "./deps.ts";

/**
 * Assistant tools for every chat surface (spec 04 §4.4). Three kinds:
 *  - client tools (terminal): the model calls them, the UI renders a card and the user's choice comes back as the next message;
 *  - our own tools (profile, tracker, mock interviews, interview prep): run here;
 *  - other areas' tools (resumes, cover letters, job search): call their public.ts when it is there, else return a clear tool error.
 * documents/public.ts may expose chat handlers as `chatTools[name](userId, args, ctx)` or as exports with the tool's name.
 */
export type ToolCtx = { userId: string; chatId: string; surface: string; context: Record<string, any> };
export type Surface = "free-tools" | "onboarding" | "app" | "resume-builder" | "cover-letter";

const shown = { status: "shown", note: "The card is on screen. Stop here and wait for the user's choice; their next message tells you what they picked." };
const RESUME_SOURCES = ["upload", "existing", "from_profile", "from_scratch"] as const;
const FEATURE_IDS = FEATURES.map((f) => f.id) as [string, ...string[]];

/**
 * Tools whose handler lives in another area: tool name → owning area. Each area's public.ts exposes the handler as
 * `chatTools[name](userId, args, ctx)` (or, for documents, an export with the tool's name).
 */
export const AREA_TOOLS: Record<string, "documents" | "jobs" | "tracker"> = {
  createResume: "documents", openInBuilder: "documents", updateProfileFromResume: "documents", applyResumeOperations: "documents", listResumeTemplates: "documents",
  applyResumeTemplate: "documents", customizeResumeAppearance: "documents", runAtsCheck: "documents", getAtsReport: "documents", readCoverLetter: "documents", updateCoverLetter: "documents",
  findMatchingJobs: "jobs", listJobMatches: "jobs", saveJob: "jobs", tailorResumeForJob: "jobs",
  listTrackedJobs: "tracker", addJobToTracker: "tracker", updateTrackedJobStatus: "tracker",
};
const AREA_HINT: Record<string, string> = {
  documents: "resume and cover-letter editing from chat needs the documents area. Tell the user plainly and suggest opening the builder instead.",
  jobs: "job search from chat needs the jobs area. Suggest the Jobs tab instead.",
  tracker: "the job tracker isn't connected. Suggest the Jobs → Tracker tab instead.",
};
/** The handler for an area-owned tool, or null when that area hasn't published it. */
export async function areaToolHandler(name: string): Promise<((userId: string, args: unknown, ctx: unknown) => unknown) | null> {
  const area = AREA_TOOLS[name]; if (!area) return null;
  const m = await areaModule(area);
  const f = m?.chatTools?.[name] ?? (typeof m?.[name] === "function" ? m[name] : null);
  return typeof f === "function" ? f : null;
}
async function callArea(name: string, label: string, ctx: ToolCtx, args: unknown) {
  const f = await areaToolHandler(name);
  if (!f) throw new Error(`${label} isn't available yet: ${AREA_HINT[AREA_TOOLS[name] ?? "documents"]}`);
  return f(ctx.userId, args, ctx);
}
const callDocs = callArea;
const trim = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** Profile keys the assistant may write: the flat `user-profile-<section>-<field>_<i>` map (spec 06 §3.6). */
export const PROFILE_KEY = /^user-profile-[a-z]+(?:-[a-z]+)*-[a-z0-9-]+_\d+$/;

const SECTION_GUIDE: Record<string, string> = {
  summary: "3-4 sentences. Open with role + years of experience, name 2-3 signature skills, one concrete impact, and what you want to do next. No first person, no clichés.",
  "work-experience": "Reverse chronological. 3-6 bullets per role, each starting with a strong past-tense verb, front-loading the result with a number where the user gave one. Never invent metrics the user didn't provide.",
  education: "Degree, field, institution, dates. Add honours, relevant coursework or thesis only when early-career.",
  skill: "Group into 2-4 categories (e.g. Languages, Frameworks, Tools). Use the exact ATS spelling from the target job description. 6-12 skills per group at most.",
  project: "Name, your role, the problem, what you built and the outcome. 1-3 bullets.",
  certification: "Name, issuer, date. Most relevant first.",
  headline: "One line under ~100 characters: role + 1-2 signature skills + an experience cue or outcome.",
};

export function buildTools(surface: Surface, ctx: ToolCtx): Tool[] {
  const T: Record<string, Tool> = {
    /* ---------- cards (client tools, §3.1) ---------- */
    showOptions: {
      name: "showOptions", terminal: true,
      description: "Show the user a set of generated options (bullet points, summaries, headlines, bios, synonyms, action verbs...) as a card they can copy or refine. Use this instead of writing the options in plain text.",
      schema: z.object({ kind: z.enum(OPTION_KINDS as [string, ...string[]]), title: z.string().max(120).optional(), options: z.array(z.object({ text: z.string().min(1).max(4000), label: z.string().max(80).optional() })).min(1).max(12) }),
      run: () => shown,
    },
    showKeywordMatch: {
      name: "showKeywordMatch", terminal: true,
      description: "Show keyword coverage of a resume against a job description: matched and missing keywords and a 0-100 coverage score.",
      schema: z.object({ title: z.string().max(120).optional(), roleTitle: z.string().max(160).optional(), coverage: z.number().min(0).max(100).optional(), matched: z.array(z.string().max(80)).max(80), missing: z.array(z.string().max(80)).max(80) }),
      run: () => shown,
    },
    showInterviewPrep: {
      name: "showInterviewPrep", terminal: true,
      description: "Show likely interview questions grouped by difficulty (basic = warm-up, medium = core, hard).",
      schema: z.object({ roleTitle: z.string().max(160).optional(), groups: z.array(z.object({ level: z.enum(["basic", "medium", "hard"]), questions: z.array(z.string().min(3).max(600)).min(1).max(15) })).min(1).max(3) }),
      run: () => shown,
    },
    showFeature: {
      name: "showFeature", terminal: true,
      description: `Suggest one ${brand.appName} feature as a card with an Open button. Only when it clearly helps with what the user is doing. Features:\n${FEATURES.map((f) => `- ${f.id}: ${f.name} — ${f.oneLiner} Relevant when ${f.relevantWhen}.`).join("\n")}`,
      schema: z.object({ featureId: z.enum(FEATURE_IDS), reason: z.string().max(300).optional() }),
      run: () => shown,
    },
    showFeatureChoice: {
      name: "showFeatureChoice", terminal: true,
      description: "Offer 2-3 relevant features side by side when more than one next step makes sense (same feature ids as showFeature).",
      schema: z.object({ intro: z.string().max(300).optional(), featureIds: z.array(z.enum(FEATURE_IDS)).min(2).max(3) }),
      run: () => shown,
    },
    chooseResumeSource: {
      name: "chooseResumeSource", terminal: true,
      description: "Ask the user where their resume should come from: upload a file, pick an existing resume, build from their profile, or start from scratch.",
      schema: z.object({ options: z.array(z.enum(RESUME_SOURCES)).min(1).max(4).optional() }),
      run: () => shown,
    },
    requestResumeUpload: { name: "requestResumeUpload", terminal: true, description: "Ask the user to upload their resume file (.pdf or .docx). Its text arrives in their next message.", schema: z.object({ reason: z.string().max(300).optional() }), run: () => shown },
    selectExistingResume: { name: "selectExistingResume", terminal: true, description: "Let the user pick one of their saved resumes. The chosen resume id arrives in their next message; read it with readResume.", schema: z.object({ reason: z.string().max(300).optional() }), run: () => shown },
    collectJobDescription: { name: "collectJobDescription", terminal: true, description: "Ask the user to paste the job description they are targeting.", schema: z.object({ optional: z.boolean().optional() }), run: () => shown },
    updateUserProfile: {
      name: "updateUserProfile", terminal: true,
      description: "Propose changes to the user's saved profile. The user sees a confirm card and saves or cancels. Keys use the flat profile map, e.g. user-profile-personal-information-job-title_0, user-profile-work-experience-company-name_1, user-profile-skill-values_0 (array). Only propose values the user told you.",
      schema: z.object({ summary: z.string().max(300).optional(), updates: z.array(z.object({ key: z.string().regex(PROFILE_KEY, "must be a user-profile-<section>-<field>_<n> key"), label: z.string().max(120), value: z.union([z.string().max(20_000), z.array(z.string().max(200)).max(100)]) })).min(1).max(40) }),
      run: () => ({ status: "awaiting_confirmation", note: "The user is reviewing these changes. Wait for their reply." }),
    },

    /* ---------- profile ---------- */
    readUserProfile: {
      name: "readUserProfile", description: "Read the user's saved career profile (personal info, experience, education, skills).",
      schema: z.object({}),
      run: () => {
        const doc = getProfile(ctx.userId);
        const text = profileToText(doc);
        return { profile: text || "(The profile is empty.)", skills: profileSkills(doc), experience_entries: entries(doc, "work-experience").length, job_title: pf(doc, "personal-information", "job-title") ?? null };
      },
    },

    /* ---------- section guidance (ours) ---------- */
    getSectionInstructions: {
      name: "getSectionInstructions", description: "Get writing guidelines for a resume section before rewriting it.",
      schema: z.object({ section: z.string().max(60) }),
      run: ({ section }) => {
        const key = Object.keys(SECTION_GUIDE).find((k) => section.toLowerCase().includes(k.split("-")[0]!)) ?? "summary";
        return { section: key, instructions: SECTION_GUIDE[key], rules: "Use only facts the user gave. Ask when something is missing; never invent employers, dates, titles or numbers." };
      },
    },

    /* ---------- job search (jobs area) ---------- */
    findMatchingJobs: {
      name: "findMatchingJobs", description: "Find open jobs that match the user's resume or job preferences. Optional query narrows by role or keywords.",
      schema: z.object({ query: z.string().max(300).optional(), limit: z.number().int().min(1).max(10).optional() }),
      run: (a) => callArea("findMatchingJobs", "Job search", ctx, a),
    },
    listJobMatches: {
      name: "listJobMatches", description: "Show the user's job matches from the Jobs board, best first. status \"saved\" lists only jobs they saved.",
      schema: z.object({ status: z.enum(["saved", "tailored", "applied"]).optional(), limit: z.number().int().min(1).max(20).optional() }),
      run: (a) => callArea("listJobMatches", "Showing your matches", ctx, a),
    },
    saveJob: {
      name: "saveJob", description: "Save a job from findMatchingJobs or listJobMatches (by job_id). It is also added to the job tracker. Only when the user asks to save it.",
      schema: z.object({ job_id: z.string().min(1).max(80) }),
      run: (a) => callArea("saveJob", "Saving a job", ctx, a),
    },
    tailorResumeForJob: {
      name: "tailorResumeForJob", description: "Make a tailored copy of the user's resume for a job from findMatchingJobs or listJobMatches (by job_id). The original stays untouched; the copy is linked to the job in the tracker.",
      schema: z.object({ job_id: z.string().min(1).max(80), resume_id: z.string().max(80).optional() }),
      run: (a) => callArea("tailorResumeForJob", "Tailoring for a job", ctx, a),
    },

    /* ---------- resumes (documents area) ---------- */
    readResume: {
      name: "readResume", description: "Read one of the user's resumes by id (or the resume open in the builder).",
      schema: z.object({ resumeId: z.string().optional() }),
      run: async ({ resumeId }) => {
        const id = resumeId ?? ctx.context.resumeId;
        if (!id) throw new Error("No resume id given. Ask the user to pick a resume with selectExistingResume.");
        if (ctx.context.current_resume && id === ctx.context.resumeId) return { resume_id: id, resume: trim(JSON.stringify(ctx.context.current_resume), 30_000) };
        const get = await areaFn("documents", "getResume");
        if (!get) throw new Error("Reading resumes isn't available yet (documents area not connected).");
        const r = await get(ctx.userId, id);
        if (!r) throw new Error("That resume wasn't found.");
        return { resume_id: id, name: docName(r, "Resume"), resume: trim(JSON.stringify(r.data_json ?? r.data ?? r), 30_000) };
      },
    },
    createResumeFromProfile: {
      name: "createResumeFromProfile", description: "Create a new resume from the user's saved profile, optionally aimed at a job.",
      schema: z.object({ jobTitle: z.string().max(200).optional(), jobDescription: z.string().max(60_000).optional() }),
      run: async (a) => {
        const f = await areaFn("documents", "createResumeFromProfile");
        if (!f) throw new Error("Building a resume from the profile isn't available yet (documents area not connected).");
        const r = await f(ctx.userId, { jobTitle: a.jobTitle, jobDescription: a.jobDescription, chatId: ctx.chatId });
        return { ok: true, resume_id: r.resumeId, url: `/resume-builder/${r.resumeId}?source=assistant&type=profile-to-resume` };
      },
    },
    createResume: {
      name: "createResume", description: "Create a new resume from details the user gave in the chat. Use \"N/A\" for anything they didn't give.",
      schema: z.object({ job_title: z.string().max(200), first_name: z.string().max(100), last_name: z.string().max(100), email: z.string().max(200), phone: z.string().max(60), linkedin_url: z.string().max(300), skills: z.string().max(2000), job_description: z.string().max(60_000), professional_experience: z.string().max(200), sections: z.array(z.string().max(60)).max(20) }),
      run: async (a) => { const r: any = await callDocs("createResume", "Creating a resume", ctx, a); const id = r?.resumeId ?? r?.resume_id; return { ok: true, resume_id: id, url: `/resume-builder/${id}` }; },
    },
    openInBuilder: {
      name: "openInBuilder", description: "Open a resume in the builder for a task: tailor (needs jobDescription), ats_check or improve. For tailor a new tailored copy is created and the original stays untouched.",
      schema: z.object({ intent: z.enum(["tailor", "ats_check", "improve", "edit"]), source: z.enum(["uploaded_file", "existing_resume", "profile"]).default("existing_resume"), resumeId: z.string().optional(), upload_id: z.string().optional(), jobDescription: z.string().max(60_000).optional(), jobTitle: z.string().max(200).optional() }),
      run: async (a) => {
        if (a.intent === "tailor") {
          if (!a.jobDescription || a.jobDescription.trim().length < 10) throw new Error("Tailoring needs the job description. Ask for it with collectJobDescription.");
          if (a.source === "uploaded_file") { const r: any = await callDocs("openInBuilder", "Tailoring an uploaded resume", ctx, a); return { ok: true, ...r }; }
          const f = await areaFn("documents", "tailorResumeToJob");
          if (!f) throw new Error("Tailoring isn't available yet (documents area not connected).");
          const r = await f(ctx.userId, { baseResumeId: a.source === "profile" ? null : a.resumeId ?? null, job: { title: a.jobTitle ?? "", company: "", description: a.jobDescription } });
          return { ok: true, resume_id: r.resumeId, changes: r.changes ?? null, url: `/resume-builder/${r.resumeId}?gpt_intent=tailor` };
        }
        if (a.source === "uploaded_file" || !a.resumeId) { const r: any = await callDocs("openInBuilder", "Opening an uploaded resume", ctx, a); return { ok: true, ...r }; }
        return { ok: true, resume_id: a.resumeId, url: `/resume-builder/${a.resumeId}?gpt_intent=${a.intent}${a.intent === "ats_check" ? "&mode=report" : ""}` };
      },
    },
    updateProfileFromResume: { name: "updateProfileFromResume", description: "Save a resume's details into the user's profile.", schema: z.object({ resumeId: z.string().optional() }), run: (a) => callDocs("updateProfileFromResume", "Saving a resume to the profile", ctx, a) },
    applyResumeOperations: { name: "applyResumeOperations", description: "Apply edits to the resume open in the builder. operation.op is set (key + value: replace or add a field), remove (key) or rename_section (code + name). Keys are exactly those in readResume's resume map, e.g. summary-profile_0; descriptions and summaries are HTML (<p>, <ul><li>); skill-values_N is an array of strings. Each operation has a short system_message shown to the user.", schema: z.object({ operations: z.array(z.object({ operation: z.union([z.object({ op: z.enum(["set", "remove", "rename_section"]), key: z.string().max(120).optional(), value: z.union([z.string().max(20_000), z.array(z.string().max(200)).max(100), z.boolean()]).optional(), code: z.string().max(80).optional(), name: z.string().max(120).optional() }), z.string().max(20_000)]), system_message: z.string().max(200) })).min(1).max(30) }), run: (a) => callDocs("applyResumeOperations", "Editing the resume", ctx, a) },
    listResumeTemplates: { name: "listResumeTemplates", description: "List resume templates the user can switch to.", schema: z.object({ tag: z.string().max(60).optional() }), run: (a) => callDocs("listResumeTemplates", "Listing templates", ctx, a) },
    applyResumeTemplate: { name: "applyResumeTemplate", description: "Switch the resume in the builder to another template.", schema: z.object({ template_id: z.union([z.string(), z.number()]) }), run: (a) => callDocs("applyResumeTemplate", "Changing the template", ctx, a) },
    customizeResumeAppearance: { name: "customizeResumeAppearance", description: "Change font, colour, date format, page size or spacing of the resume in the builder.", schema: z.object({ selected_font_family: z.string().max(80).optional(), selected_color: z.string().max(20).optional(), selected_date_format: z.string().max(30).optional(), selected_size: z.string().max(20).optional(), compact_level: z.number().int().min(0).max(5).optional() }), run: (a) => callDocs("customizeResumeAppearance", "Changing the appearance", ctx, a) },
    runAtsCheck: { name: "runAtsCheck", description: "Start the ATS analysis of the resume in the builder. Results take 1-2 minutes; don't call getAtsReport in the same turn.", schema: z.object({}), run: (a) => callDocs("runAtsCheck", "The ATS check", ctx, a) },
    getAtsReport: { name: "getAtsReport", description: "Read the latest ATS report of the resume in the builder.", schema: z.object({}), run: (a) => callDocs("getAtsReport", "Reading the ATS report", ctx, a) },
    readCoverLetter: { name: "readCoverLetter", description: "Read the cover letter open in the builder.", schema: z.object({}), run: (a) => (ctx.context.current_cover_letter ? { cover_letter: trim(JSON.stringify(ctx.context.current_cover_letter), 20_000) } : callDocs("readCoverLetter", "Reading the cover letter", ctx, a)) },
    updateCoverLetter: { name: "updateCoverLetter", description: "Rewrite the cover letter open in the builder. Give the full new text of each part.", schema: z.object({ opening: z.string().max(5000).optional(), body: z.string().max(20_000).optional(), closing: z.string().max(5000).optional(), system_message: z.string().max(200).optional() }), run: (a) => callDocs("updateCoverLetter", "Editing the cover letter", ctx, a) },

    /* ---------- job tracker (ours) ---------- */
    listTrackedJobs: {
      name: "listTrackedJobs", description: "List jobs in the user's job tracker, optionally by status (saved, applied, interviewing, negotiating, offer-accepted, offer-declined, rejected, archived or a custom status) or search text.",
      schema: z.object({ status: z.string().max(80).optional(), search: z.string().max(200).optional() }),
      run: (a) => callArea("listTrackedJobs", "The job tracker", ctx, a),
    },
    addJobToTracker: {
      name: "addJobToTracker", description: "Save a job to the user's job tracker. Only when the user asks to track or save a job.",
      schema: z.object({ title: z.string().min(1).max(300), company: z.string().min(1).max(300), location: z.string().max(300).optional(), url: z.string().max(2000).optional(), status: z.string().max(80).default("saved"), description: z.string().max(60_000).optional() }),
      run: (a) => callArea("addJobToTracker", "The job tracker", ctx, a),
    },
    updateTrackedJobStatus: {
      name: "updateTrackedJobStatus", description: "Move a tracked job to another status (use listTrackedJobs first to get its id).",
      schema: z.object({ trackerJobId: z.string(), status: z.string().max(80) }),
      run: (a) => callArea("updateTrackedJobStatus", "The job tracker", ctx, a),
    },

    /* ---------- mock interviews and prep (ours) ---------- */
    startMockInterview: {
      name: "startMockInterview", description: "Create a mock interview for a role so the user can practise. Returns a link to start it.",
      schema: z.object({ job_title: z.string().min(1).max(200), job_description: z.string().max(60_000).optional(), interview_type: z.enum(["behavioral", "technical", "behavioral and technical"]).default("behavioral and technical") }),
      run: async (a) => {
        const { createMockInterview } = await import("./mock.ts");
        const resume = profileToText(getProfile(ctx.userId));
        const m = await createMockInterview(ctx.userId, { job_title: a.job_title, job_description: a.job_description ?? "", interview_type: a.interview_type, resume_text: resume || `Candidate targeting ${a.job_title}.` });
        return { ok: true, interview_id: m.id, questions: m.questions.length, url: `/dashboard/mock-interview/${m.id}` };
      },
    },
    prepareForInterview: {
      name: "prepareForInterview", description: "Research a company and role (with web search) and produce an interview prep brief with likely questions. Saved under Mock Interviews > Interview prep.",
      schema: z.object({ company: z.string().min(1).max(200), role: z.string().min(1).max(200), job_description: z.string().max(60_000).optional() }),
      run: async (a) => {
        const { runInterviewPrep } = await import("./prep.ts");
        const p = await runInterviewPrep(ctx.userId, a);
        return { ok: true, prep_id: p.id, company_overview: p.result.company_overview, likely_questions: p.result.likely_questions.slice(0, 8), url: `/dashboard/mock-interview?prep=${p.id}` };
      },
    },
  };
  const pick = (names: string[]) => names.map((n) => T[n]!).filter(Boolean);
  const cards = ["showOptions", "showKeywordMatch", "showInterviewPrep", "showFeature", "showFeatureChoice"];
  const profile = ["readUserProfile", "updateUserProfile"];
  const tracker = ["listTrackedJobs", "addJobToTracker", "updateTrackedJobStatus"];
  const jobs = ["findMatchingJobs", "listJobMatches", "saveJob", "tailorResumeForJob"];
  switch (surface) {
    case "free-tools": return pick([...cards, "findMatchingJobs", ...profile]);
    case "resume-builder": return pick(["readResume", "applyResumeOperations", "applyResumeTemplate", "customizeResumeAppearance", "runAtsCheck", "getAtsReport", "listResumeTemplates", "updateProfileFromResume", ...profile, "findMatchingJobs", "getSectionInstructions"]);
    case "cover-letter": return pick(["readCoverLetter", "updateCoverLetter", "readResume", "readUserProfile"]);
    default: return pick([...profile, "chooseResumeSource", "requestResumeUpload", "selectExistingResume", "collectJobDescription", "createResume", "createResumeFromProfile", "openInBuilder", "updateProfileFromResume", "readResume", "getSectionInstructions", ...jobs, ...cards, ...tracker, "startMockInterview", "prepareForInterview"]);
  }
}

export const ALL_TOOL_NAMES = () => buildTools("app", { userId: "", chatId: "", surface: "app", context: {} }).map((t) => t.name);

const RULES = `Rules:
- Use only facts the user gave you or that are in their profile or documents. Never invent employers, dates, titles, degrees or numbers. When something is missing, ask.
- Be concise and warm. Use markdown (short paragraphs, bullets). No preamble like "Sure!".
- When a tool fails, say so in one sentence and offer the closest alternative.
- Today is ${new Date().toISOString().slice(0, 10)}. The product is ${brand.appName}; never mention other product names.`;

const TASK_HINTS: Record<string, string> = {
  build_a_new_resume: "The user wants a new resume. Offer chooseResumeSource with from_profile and from_scratch (and upload). From scratch: collect name, contact details, target role, experience and skills step by step, then call createResume.",
  tailor_resume_for_job_posting: "The user wants to tailor a resume to a job. Get the resume (chooseResumeSource with upload/existing), then the job description (collectJobDescription), then openInBuilder with intent tailor.",
  update_or_improve_resume: "The user wants to improve a resume. Get it (chooseResumeSource), read it, suggest the 3-5 highest-impact fixes, then offer openInBuilder with intent improve.",
  check_ats_resume_score: "The user wants an ATS score. Get the resume (chooseResumeSource) and optionally a job description, then openInBuilder with intent ats_check.",
  check_ats_resume_score_and_optimise: "Same as an ATS check, then offer to optimise the weakest areas.",
};

export function systemPrompt(surface: Surface, o: { toolSlug?: string | null; chatTask?: string | null; latestInput?: string; context?: Record<string, any>; userName?: string }): string {
  const who = o.userName ? `The user's name is ${o.userName}.` : "";
  if (surface === "free-tools") {
    const t = toolBySlug(o.toolSlug);
    const nexts = t ? NEXT_STEPS[t.slug] ?? [] : [];
    const active = t ? `\n\nActive tool: ${t.name} (${t.slug}). ${t.starterPrompt}\nWhen the user's message gives you the input for this tool, follow these instructions exactly:\n---\n${buildPrompt(t.slug, o.latestInput ?? "")}\n---\n${
      t.card === "showOptions" ? `Deliver the result by calling showOptions with kind "${t.optionsKind}" (one option per item; for lists like skills, synonyms or action verbs put each group or item in its own option with a short label). Do not also repeat the options in text.`
      : t.card === "showKeywordMatch" ? "Write the sections above in markdown, and also call showKeywordMatch with the matched and missing keywords and the match score as coverage."
      : t.card === "showInterviewPrep" ? "Deliver the questions by calling showInterviewPrep with three groups (basic, medium, hard). Do not repeat them in text."
      : "Answer in markdown exactly in the format above."
    }\nIf the input is too thin to do a good job, ask one short question first.${nexts.length ? `\nAfter the user has their result and seems done, you may suggest one next step with showFeature or showFeatureChoice: ${nexts.map((n) => `${n.featureId} ("${n.title}")`).join(", ")}.` : ""}` : "";
    return `You are the ${brand.appName} career assistant inside Free Tools. You help with resumes, LinkedIn, bios, interviews and job search. ${who}
You can generate resume bullet points, summaries, skills, objectives, headlines, LinkedIn headlines and About sections, bios, synonyms and action verbs (deliver these with showOptions), scan a resume against a job description (showKeywordMatch), extract keywords from a job description, and generate likely interview questions (showInterviewPrep). Use readUserProfile when the user refers to "my experience" and hasn't pasted it.${active}

${RULES}`;
  }
  if (surface === "resume-builder") {
    const c = o.context ?? {};
    return `You are the ${brand.appName} resume assistant inside the resume builder. ${who} The resume open now has id ${c.resumeId ?? "(unknown)"}${c.jobTitle ? `, targeting ${c.jobTitle}` : ""}.${c.jobDescription ? `\nTarget job description:\n${trim(String(c.jobDescription), 6000)}` : ""}
Read the resume with readResume before editing. Make edits with applyResumeOperations; keep each system_message short ("Rewriting your summary..."). Call getSectionInstructions before rewriting a section. Explain briefly what you changed.

${RULES}`;
  }
  if (surface === "cover-letter") {
    return `You are the ${brand.appName} cover letter assistant. ${who} Read the letter with readCoverLetter, then improve it with updateCoverLetter when asked. Keep it specific to the job, under 350 words, and honest to the user's real experience.\n\n${RULES}`;
  }
  return `You are ${brand.appName}'s AI Assistant, a career copilot. ${who} You help users build, tailor and review resumes by chatting, prepare for interviews, track applications and find jobs.
- To get a resume: chooseResumeSource (or requestResumeUpload / selectExistingResume directly). Uploaded file text arrives in the user's next message.
- To aim at a job: collectJobDescription, then openInBuilder with intent "tailor".
- Profile: readUserProfile to see what we know; updateUserProfile to propose saving new facts the user told you (they confirm).
- Jobs: findMatchingJobs to search, listJobMatches for their matches, saveJob to save one, tailorResumeForJob to tailor a resume to one.
- Job tracker: listTrackedJobs, addJobToTracker, updateTrackedJobStatus.
- Interviews: startMockInterview for practice, prepareForInterview for company research and likely questions, showInterviewPrep to list questions.
- Short content (bullets, summaries, headlines): showOptions.
${o.chatTask && TASK_HINTS[o.chatTask] ? `\nThis chat's task: ${TASK_HINTS[o.chatTask]}` : ""}

${RULES}`;
}
