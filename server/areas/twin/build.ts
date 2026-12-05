import { z } from "zod";
import { all, get, insert, json, now, run, tx, update } from "../../lib/db.ts";
import { ApiError } from "../../lib/http.ts";
import { structured, MODELS, aiConfigured } from "../../lib/ai/openrouter.ts";
import { pf, profileSkills, type ProfileDoc } from "../../lib/profile.ts";
import { newId, sha256 } from "../../lib/util.ts";
import {
  defaultPersona, displayNameFrom, firstNameOf, getTwinRow, loadProfile, profileEntries, profileReady, resumePassages, FACT_CATEGORIES, type TwinRow,
} from "./core.ts";
import { generateSlug } from "./slug.ts";

/**
 * Build from the resume/profile (spec 05 §6.3): resume facts (origin "source", labelled per role/project/school),
 * the introduction, suggested questions and topics, the default slug. Status → ready (or published).
 */
const BuildOut = z.object({
  introduction: z.string().describe("2–3 first-person sentences introducing the candidate, only from the profile"),
  topics: z.array(z.string()).describe("3–6 short topics a recruiter can ask about, e.g. 'Payments infrastructure'"),
  suggested_questions: z.array(z.string()).describe("4–6 questions a recruiter might ask that the profile can answer"),
  facts: z.array(z.object({
    statement: z.string().describe("one first-person sentence, only what the profile says"),
    category: z.enum(FACT_CATEGORIES),
    label: z.string().describe("the exact entry label this fact comes from, or '' for general"),
  })),
});

function userFallbackName(userId: string): string {
  const u = get<any>("SELECT name, email FROM users WHERE id=?", userId);
  return u?.name || (u?.email ? String(u.email).split("@")[0]!.replace(/[._-]+/g, " ") : "") || "";
}
const profileHash = (doc: ProfileDoc) => sha256(JSON.stringify(doc.data ?? {}));

/** Deterministic resume facts, used when the model is unavailable or returns nothing useful. */
function fallbackFacts(doc: ProfileDoc) {
  const out: { statement: string; category: (typeof FACT_CATEGORIES)[number]; label: string }[] = [];
  for (const e of profileEntries(doc)) {
    const first = e.text.split("\n")[0]!;
    if (e.section === "work-experience") out.push({ statement: `I worked as ${first.replace(/ \(/, " (")}.`.replace(/\.\.$/, "."), category: "project", label: e.label });
    else if (e.section === "project") out.push({ statement: `I worked on ${first.replace(/^Project: /, "")}.`, category: "project", label: e.label });
    else out.push({ statement: `I studied ${first.replace(/^Education: /, "")}.`, category: "education", label: e.label });
  }
  const skills = profileSkills(doc);
  if (skills.length) out.push({ statement: `My skills include ${skills.slice(0, 12).join(", ")}.`, category: "skill_evidence", label: "" });
  return out;
}
function fallbackCopy(doc: ProfileDoc, name: string) {
  const es = profileEntries(doc);
  const role = pf(doc, "personal-information", "job-title") || es.find((e) => e.section === "work-experience")?.title;
  const first = firstNameOf(name) || "I";
  return {
    introduction: `${role ? `I'm ${first}, ${/^[aeiou]/i.test(role) ? "an" : "a"} ${role}.` : `I'm ${first}.`} Ask me about my work, what I've built and what I want next.`,
    topics: es.slice(0, 4).map((e) => e.title).filter(Boolean),
    suggested_questions: [
      es[0] ? `What did you do as ${es[0].title}?` : "What do you do?",
      "What's the project you're proudest of?",
      "What kind of role are you looking for next?",
      "How do you like to work with a team?",
    ],
  };
}

async function generate(userId: string, doc: ProfileDoc, name: string) {
  const entries = profileEntries(doc);
  const text = resumePassages(doc, { links: false }).map((p) => p.text).join("\n\n");
  if (!aiConfigured()) return { ...fallbackCopy(doc, name), facts: fallbackFacts(doc) };
  try {
    const { data } = await structured({
      model: MODELS.fast, userId, usageKind: "twin:build", temperature: 0.2, schema: BuildOut, schemaName: "twin_build",
      messages: [
        { role: "system", content: `You turn a candidate's resume into material for "Twinny", an AI version of them that answers recruiters in the first person. Use ONLY what the resume says: no guesses, no embellishment, no numbers or claims that are not written there. Never include email addresses, phone numbers or street addresses. Facts are short first-person sentences ("I led…", "I studied…"), 2–5 per entry, labelled with the exact entry label given.` },
        { role: "user", content: `Name: ${name}\nEntry labels:\n${entries.map((e) => `- ${e.label}`).join("\n")}\n\nResume:\n${text}` },
      ],
    });
    const labels = new Set(entries.map((e) => e.label));
    const facts = data.facts.filter((f) => f.statement.trim().length > 3).map((f) => ({ ...f, statement: f.statement.trim().slice(0, 2000), label: labels.has(f.label) ? f.label : "" }));
    const fb = fallbackCopy(doc, name);
    return {
      introduction: data.introduction.trim() || fb.introduction,
      topics: data.topics.map((t) => t.trim()).filter(Boolean).slice(0, 6),
      suggested_questions: (data.suggested_questions.map((q) => q.trim()).filter(Boolean).slice(0, 6).length ? data.suggested_questions.map((q) => q.trim()).filter(Boolean).slice(0, 6) : fb.suggested_questions),
      facts: facts.length ? facts : fallbackFacts(doc),
    };
  } catch (e) {
    if (process.env.NODE_ENV !== "test") console.error("[twin build] model failed, using profile facts", e);
    return { ...fallbackCopy(doc, name), facts: fallbackFacts(doc) };
  }
}

/** Create the twin row if missing (status draft). */
export function ensureTwin(userId: string): TwinRow {
  const t = getTwinRow(userId);
  if (t) return t;
  const doc = loadProfile(userId);
  const name = displayNameFrom(doc, userFallbackName(userId));
  const id = newId("twn");
  insert("twins", { id, user_id: userId, slug: generateSlug(name || "my-twinny", id), status: "draft", display_name: name, persona: defaultPersona(), created_at: now(), updated_at: now() });
  return getTwinRow(userId)!;
}

/** One build per user at a time; a second caller waits, then usually finds nothing changed (same profile hash). */
const inflight = new Map<string, Promise<TwinRow>>();
/** Build or refresh. `publish` publishes a twin that has never been published. */
export async function buildTwin(userId: string, opts: { publish?: boolean; force?: boolean } = {}): Promise<TwinRow> {
  while (inflight.has(userId)) { try { await inflight.get(userId); } catch { /* the next run reports its own error */ } }
  const p = doBuild(userId, opts);
  inflight.set(userId, p);
  try { return await p; } finally { inflight.delete(userId); }
}
export const isBuilding = (userId: string) => inflight.has(userId);
async function doBuild(userId: string, opts: { publish?: boolean; force?: boolean }): Promise<TwinRow> {
  const doc = loadProfile(userId);
  if (!profileReady(doc)) throw new ApiError(422, "Add a role, project or school to your profile first. Twinny learns from it.", { code: "profile_not_ready" });
  let t = ensureTwin(userId);
  const hash = profileHash(doc);
  const built = t.status === "ready" || t.status === "published";
  if (built && !opts.force && t.profile_hash === hash) {
    if (opts.publish && !t.published_at) return publishTwin(userId);
    return t;
  }
  update("twins", { id: t.id }, { updating: 1, updated_at: now() });
  try {
    const name = displayNameFrom(doc, t.display_name || userFallbackName(userId));
    const g = await generate(userId, doc, name);
    const headline = String(pf(doc, "personal-information", "job-title") ?? "").slice(0, 200);
    tx(() => {
      run("DELETE FROM twin_facts WHERE twin_id=? AND origin='source'", t.id);
      for (const f of g.facts) insert("twin_facts", { id: newId("tfc"), twin_id: t.id, statement: f.statement, category: f.category, origin: "source", added: 0, label: f.label, visibility: "public", created_at: now(), updated_at: now() });
      const fresh = getTwinRow(userId)!;
      const status = fresh.status === "published" ? "published" : "ready";
      update("twins", { id: t.id }, {
        display_name: name, headline, introduction: g.introduction.slice(0, 2000), topics: g.topics, suggested_questions: g.suggested_questions,
        profile_hash: hash, status, built_at: fresh.built_at ?? now(), updating: 0, updated_at: now(),
      });
    });
  } catch (e) {
    update("twins", { id: t.id }, { updating: 0 });
    throw e;
  }
  t = getTwinRow(userId)!;
  if (opts.publish && !t.published_at) return publishTwin(userId);
  return t;
}

export function publishTwin(userId: string): TwinRow {
  const t = getTwinRow(userId);
  if (!t || (t.status !== "ready" && t.status !== "published")) throw new ApiError(409, "Build Twinny before publishing it.", { code: "not_built" });
  update("twins", { id: t.id }, { status: "published", published_at: t.published_at ?? now(), updated_at: now() });
  return getTwinRow(userId)!;
}

const IntroOut = z.object({ introduction: z.string() });
/** Regenerate the introduction after knowledge edits; returns false when the model call fails. */
export async function refreshIntroduction(userId: string): Promise<boolean> {
  const t = getTwinRow(userId);
  if (!t || !aiConfigured()) return false;
  const facts = all<any>("SELECT statement FROM twin_facts WHERE twin_id=? AND visibility='public' ORDER BY origin='source', created_at DESC LIMIT 60", t.id).map((f) => `- ${f.statement}`).join("\n");
  try {
    const { data } = await structured({
      model: MODELS.fast, userId, usageKind: "twin:intro", schema: IntroOut, schemaName: "twin_intro",
      messages: [{ role: "system", content: "Write 2–3 first-person sentences introducing this candidate for their AI twin's public page. Use only the facts given. No contact details." }, { role: "user", content: `Name: ${t.display_name}\nHeadline: ${t.headline}\nFacts:\n${facts}` }],
    });
    if (!data.introduction.trim()) return false;
    update("twins", { id: t.id }, { introduction: data.introduction.trim().slice(0, 2000), updated_at: now() });
    return true;
  } catch { return false; }
}

export const onboardingFor = (userId: string) => {
  const doc = loadProfile(userId);
  return { doc, ready: profileReady(doc) };
};
export { json };
