import { z } from "zod";
import { all, get, insert, now, run, tx, update } from "../../lib/db.ts";
import { ApiError, conflict, notFound } from "../../lib/http.ts";
import { structured, MODELS, aiConfigured } from "../../lib/ai/openrouter.ts";
import { newId } from "../../lib/util.ts";
import { factOut, firstNameOf, loadProfile, profileEntries, resumePassages, FACT_CATEGORIES, type ProfileEntry, type TwinRow } from "./core.ts";

/**
 * Stories (spec 05 §2.7.4, §2.8, §6.4): a short guided interview about one role/project/school or the
 * career path. 3–4 planned questions (STAR + decision/impact/motivation/next; the career story has 4 fixed
 * steps), at most one follow-up per question when an answer is thin, facts extracted in the user's words.
 */
export const CAREER = "career";
export const CAREER_LABEL = "Your career story";
const CAREER_STEPS = [
  { topic: "how_started", q: "How did you get started in this line of work?", example: "I started out as [first role] at [company], because [why]." },
  { topic: "turning_point", q: "What was a turning point that changed the direction of your career?", example: "The turning point was [moment], when I [what you did]. After that I [what changed]." },
  { topic: "ties_together", q: "Looking back, what ties your roles together?", example: "Across every role, I've been the person who [common thread], for example [one example]." },
  { topic: "next", q: "What do you want to do next, and why?", example: "Next I want to [kind of role or problem], because [reason]." },
];
export const TOPIC_TITLE: Record<string, string> = { situation: "Situation", action: "What I did", result: "Result", decision: "Hard moment", gap_or_transition: "Moving on", next: "What's next", motivation: "Why", impact: "Result", working_style: "How I work" };

export type Target = { target: string; label: string; section: "career" | ProfileEntry["section"]; entry?: ProfileEntry };
export function listTargets(userId: string): Target[] {
  return [{ target: CAREER, label: CAREER_LABEL, section: "career" }, ...profileEntries(loadProfile(userId)).map((e) => ({ target: e.target, label: e.label, section: e.section, entry: e }))];
}
export function storiesOverview(t: TwinRow) {
  const targets = listTargets(t.user_id);
  const stat = (target: string) => ({
    stories: get<{ n: number }>("SELECT COUNT(*) n FROM twin_interviews WHERE twin_id=? AND target=? AND status='finished'", t.id, target)!.n,
    facts: get<{ n: number }>("SELECT COUNT(*) n FROM twin_facts WHERE twin_id=? AND target=?", t.id, target)!.n,
    in_progress: !!get("SELECT 1 FROM twin_interviews WHERE twin_id=? AND target=? AND status='in_progress'", t.id, target),
  });
  const out = targets.map((x) => ({ target: x.target, label: x.label, section: x.section, ...stat(x.target) }));
  return { career: out[0]!, entries: out.slice(1) };
}

const Plan = z.object({ questions: z.array(z.object({ question: z.string(), example: z.string().describe("a short first-person example answer with [blanks] for the specifics"), topic: z.enum(["situation", "action", "result", "decision", "impact", "motivation", "working_style", "next"]) })).min(3).max(4) });
function fallbackPlan(e: ProfileEntry) {
  const what = e.section === "education" ? "your studies" : e.section === "project" ? "this project" : "this role";
  return [
    { question: `What was ${what} about, and what problem were you there to solve?`, example: "I joined to [goal]. The main problem was [problem].", topic: "situation" },
    { question: `What did you personally do that made the biggest difference?`, example: "I [what you did], which meant [why it mattered].", topic: "action" },
    { question: `What came of it? Any result you can put a number on?`, example: "In the end [result], about [number] [unit].", topic: "result" },
    { question: `What was the hardest decision you made there?`, example: "I had to choose between [option A] and [option B]. I picked [choice] because [reason].", topic: "decision" },
  ];
}
async function planQuestions(t: TwinRow, target: Target) {
  if (target.section === "career") return CAREER_STEPS.map((s, i) => ({ question: s.q, example: s.example, topic: s.topic, step: i }));
  const e = target.entry!;
  if (!aiConfigured()) return fallbackPlan(e).map((q, i) => ({ ...q, step: i }));
  try {
    const { data } = await structured({
      model: MODELS.fast, userId: t.user_id, usageKind: "twin:story_plan", schema: Plan, schemaName: "story_plan", temperature: 0.4,
      messages: [
        { role: "system", content: "You plan a short recruiter-style interview (3 or 4 questions) that draws out the story behind one resume entry: what it was, what the candidate did, and what came of it (STAR), plus optionally one hard decision or motivation question. Ask one thing per question, in plain words, specific to the entry. Each example is a first-person answer with [blanks]; never invent specifics in examples." },
        { role: "user", content: `Entry: ${e.label}\n\n${e.text}` },
      ],
    });
    return data.questions.map((q, i) => ({ question: q.question.trim(), example: q.example.trim(), topic: q.topic, step: i }));
  } catch { return fallbackPlan(e).map((q, i) => ({ ...q, step: i })); }
}

export function interviewState(interviewId: string, newFactIds: string[] = []) {
  const iv = get<any>("SELECT * FROM twin_interviews WHERE id=?", interviewId);
  if (!iv) throw notFound("Interview");
  const qs = all<any>("SELECT * FROM twin_interview_questions WHERE interview_id=? ORDER BY ord", interviewId);
  const planned = qs.filter((q) => !q.is_follow_up);
  const done = planned.filter((q) => ["answered", "skipped", "dismissed"].includes(q.status)).length;
  const current = iv.status === "in_progress" ? qs.find((q) => q.status === "asked") ?? null : null;
  const facts = all<any>("SELECT * FROM twin_facts WHERE interview_id=? ORDER BY step, created_at", interviewId).map(factOut);
  return {
    interview_id: iv.id, status: iv.status, target: iv.target,
    question: current ? { id: current.id, question: current.question, example: current.example ?? undefined, topic: current.topic ?? undefined, is_follow_up: !!current.is_follow_up } : null,
    saving: false, can_finish: iv.status === "in_progress" && !current && done >= iv.target_count,
    progress: { done, target: iv.target_count }, facts, new_fact_ids: newFactIds, story: { label: iv.label }, story_facts: facts,
  };
}
/** Mark the next pending question as asked (or nothing, when the plan is complete). */
function advance(interviewId: string) {
  if (get("SELECT 1 FROM twin_interview_questions WHERE interview_id=? AND status='asked'", interviewId)) return;
  const next = get<any>("SELECT id FROM twin_interview_questions WHERE interview_id=? AND status='pending' ORDER BY ord LIMIT 1", interviewId);
  if (next) update("twin_interview_questions", { id: next.id }, { status: "asked" });
}

export async function startStory(t: TwinRow, targetId?: string | null) {
  const targets = listTargets(t.user_id);
  const target = targetId ? targets.find((x) => x.target === targetId) : targets.find((x) => x.section === "work-experience") ?? targets[0];
  if (!target) throw notFound("Story");
  const open = get<any>("SELECT id FROM twin_interviews WHERE twin_id=? AND target=? AND status='in_progress' ORDER BY created_at DESC LIMIT 1", t.id, target.target);
  if (open) { advance(open.id); return interviewState(open.id); }
  const plan = await planQuestions(t, target);
  const id = newId("tiv");
  tx(() => {
    insert("twin_interviews", { id, twin_id: t.id, target: target.target, label: target.label, section: target.section, status: "in_progress", target_count: plan.length, created_at: now() });
    plan.forEach((q, i) => insert("twin_interview_questions", { id: newId("tiq"), interview_id: id, twin_id: t.id, ord: i * 10, question: q.question.slice(0, 500), example: q.example.slice(0, 600), topic: q.topic, step: q.step, status: i === 0 ? "asked" : "pending", anchor_label: target.label, created_at: now() }));
  });
  return interviewState(id);
}

export function currentInterview(t: TwinRow) {
  const iv = get<any>("SELECT id FROM twin_interviews WHERE twin_id=? AND status='in_progress' ORDER BY created_at DESC LIMIT 1", t.id);
  if (!iv) throw new ApiError(404, "There's no story in progress.", { code: "no_interview" });
  return interviewState(iv.id);
}

const Extract = z.object({
  facts: z.array(z.object({ statement: z.string().describe("one first-person sentence in the candidate's own words"), category: z.enum(FACT_CATEGORIES) })),
  follow_up: z.string().describe("one short follow-up question if the answer is too thin to repeat to a recruiter (no what/result), else empty").default(""),
});
function ownQuestion(t: TwinRow, interviewId: string, questionId: string) {
  const iv = get<any>("SELECT * FROM twin_interviews WHERE id=? AND twin_id=?", interviewId, t.id);
  if (!iv) throw notFound("Interview");
  if (iv.status !== "in_progress") throw conflict("This story is already saved.", "interview_finished");
  const q = get<any>("SELECT * FROM twin_interview_questions WHERE id=? AND interview_id=?", questionId, interviewId);
  if (!q || q.status !== "asked") throw conflict("That question has already moved on.", "question_changed");
  return { iv, q };
}

export async function answerQuestion(t: TwinRow, interviewId: string, questionId: string, text: string) {
  const { iv, q } = ownQuestion(t, interviewId, questionId);
  update("twin_interview_questions", { id: q.id }, { status: "answered", answer_text: text, answered_at: now() });
  let facts: { statement: string; category: string }[] = []; let followUp = "";
  if (aiConfigured()) {
    try {
      const { data } = await structured({
        model: MODELS.fast, userId: t.user_id, usageKind: "twin:story_extract", schema: Extract, schemaName: "story_facts", temperature: 0.2,
        messages: [
          { role: "system", content: `Extract what an AI twin can repeat to recruiters from the candidate's interview answer. Keep their wording and numbers; first person; nothing that isn't in the answer; no contact details. 0–4 facts. ${q.is_follow_up ? "Never ask a follow-up." : "Ask one follow-up only if the answer has no concrete action or outcome."}` },
          { role: "user", content: `Story: ${iv.label}\nQuestion: ${q.question}\nAnswer: ${text}` },
        ],
      });
      facts = data.facts.filter((f) => f.statement.trim().length > 3);
      followUp = q.is_follow_up ? "" : (data.follow_up ?? "").trim();
    } catch { facts = []; }
  }
  if (!facts.length && text.trim().split(/\s+/).length >= 6) facts = [{ statement: text.trim().slice(0, 600), category: q.topic === "next" ? "goal" : q.topic === "motivation" ? "motivation" : "project" }];
  const ids: string[] = [];
  tx(() => {
    for (const f of facts) {
      const id = newId("tfc"); ids.push(id);
      insert("twin_facts", { id, twin_id: t.id, statement: f.statement.slice(0, 2000), category: f.category, origin: "interview", added: 0, label: iv.label, visibility: "public", step: q.step, topic: q.topic, interview_id: iv.id, target: iv.target, question: null, created_at: now(), updated_at: now() });
    }
    if (followUp && followUp.length > 8) insert("twin_interview_questions", { id: newId("tiq"), interview_id: iv.id, twin_id: t.id, ord: q.ord + 1, question: followUp.slice(0, 500), example: null, topic: q.topic, step: q.step, is_follow_up: 1, status: "asked", anchor_label: iv.label, created_at: now() });
    else advance(iv.id);
  });
  return interviewState(iv.id, ids);
}

export function skipQuestion(t: TwinRow, interviewId: string, questionId: string) {
  const { iv, q } = ownQuestion(t, interviewId, questionId);
  update("twin_interview_questions", { id: q.id }, { status: "skipped", answered_at: now() });
  advance(iv.id);
  return interviewState(iv.id);
}

export function finishStory(t: TwinRow, interviewId: string) {
  const iv = get<any>("SELECT * FROM twin_interviews WHERE id=? AND twin_id=?", interviewId, t.id);
  if (!iv) throw notFound("Interview");
  if (iv.status === "in_progress") {
    tx(() => {
      // The question on screen waits in the inbox like a skipped one; unasked ones and an open follow-up are dropped.
      run("UPDATE twin_interview_questions SET status='skipped' WHERE interview_id=? AND status='asked' AND is_follow_up=0", iv.id);
      run("DELETE FROM twin_interview_questions WHERE interview_id=? AND status IN ('asked','pending')", iv.id);
      update("twin_interviews", { id: iv.id }, { status: "finished", finished_at: now() });
    });
  }
  const state = interviewState(iv.id);
  return { reveal: { label: iv.label, facts: state.story_facts, learned: state.story_facts.length > 0 }, interview: state };
}

export const careerContext = (t: TwinRow) => resumePassages(loadProfile(t.user_id), { links: false }).map((p) => p.text).join("\n").slice(0, 4000);
export const firstName = (t: TwinRow) => firstNameOf(t.display_name);
