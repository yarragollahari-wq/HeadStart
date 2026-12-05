import type { Hono, Context } from "hono";
import { z } from "zod";
import { all, get, insert, json, now, run, update } from "../../lib/db.ts";
import { newId } from "../../lib/util.ts";
import { badRequest, body, notFound, query } from "../../lib/http.ts";
import { requireUser } from "../../lib/auth.ts";
import { sse } from "../../lib/sse.ts";
import { MODELS, structured } from "../../lib/ai/openrouter.ts";
import { extractText, saveUpload } from "../../lib/files.ts";
import { getProfile, profileToText } from "../../lib/profile.ts";
import { areaFn } from "./deps.ts";

/**
 * Mock interviews (spec 04 §3.2). The live session page was not captured in recon, so the flow is new:
 * create → questions planned from resume + JD + type → answer one at a time (each answer scored on content,
 * structure and communication with feedback and a suggested answer) → finish streams the report.
 */
export const TYPES = ["behavioral", "technical", "behavioral and technical", "mixed", "hr_screening", "system_design"] as const;
export type Scores = { content: number; structure: number; communication: number };
export type Answer = { index: number; question: string; answer: string; skipped: boolean; scores: Scores; feedback: string; improvedAnswer: string; seconds?: number };
export type Report = { overallScore: number; summary: string; strengths: string[]; improvements: string[]; questions: { question: string; answer: string; feedback?: string; improvedAnswer?: string; scores: Scores }[] };

const QUESTION_COUNT = Number(process.env.MOCK_INTERVIEW_QUESTIONS ?? 6);
const typeLabel = (t: string) => ({ behavioral: "behavioral", technical: "technical", "behavioral and technical": "mixed behavioral and technical", mixed: "mixed behavioral and technical", hr_screening: "HR screening", system_design: "system design" } as Record<string, string>)[t] ?? t;
const INTERVIEWER = "You are an experienced, fair hiring manager running a realistic job interview. You ask one clear question at a time, tailored to the candidate's resume and the job description.";

function row(r: any) {
  if (!r) return r;
  const questions = json<any[]>(r.questions, []); const answers = json<Answer[]>(r.answers, []);
  return { ...r, questions, answers, report: json<Report | null>(r.report, null) };
}
const own = (userId: string, id: string) => { const r = get<any>("SELECT * FROM mock_interviews WHERE id=? AND user_id=?", id, userId); if (!r) throw notFound("Interview"); return row(r); };
/** What the session page needs: never the scoring of questions not yet answered. */
function view(m: any) {
  const total = m.questions.length;
  return {
    id: m.id, name: m.name, job_title: m.job_title, job_description: m.job_description, interview_type: m.interview_type, status: m.status, duration: m.duration,
    created_date: m.created_date, last_updated_date: m.last_updated_date, total_questions: total, current_index: m.current_index,
    current_question: m.status === "completed" || m.current_index >= total ? null : m.questions[m.current_index]?.question ?? null,
    answers: m.answers, report: m.report, tracker_job_id: m.tracker_job_id,
  };
}

export async function createMockInterview(userId: string, i: { resume_text: string; job_title: string; job_description: string; interview_type: string; name?: string; tracker_job_id?: string | null }) {
  const n = Math.min(Math.max(QUESTION_COUNT, 3), 10);
  const { data } = await structured({
    model: MODELS.chat, userId, usageKind: "mock_interview:plan", schemaName: "mock_interview_plan",
    schema: z.object({ questions: z.array(z.object({ question: z.string().min(5).max(600), focus: z.string().max(120) })).min(3).max(10) }),
    messages: [
      { role: "system", content: `${INTERVIEWER}\nPlan a ${typeLabel(i.interview_type)} interview of exactly ${n} questions. Start with a warm-up (e.g. walk me through your background), then go deeper. Reference specifics from the resume and the job description. For technical interviews, ask about concepts, trade-offs and problem solving in the role's stack; for behavioral, ask for concrete past situations. Each question stands alone and is under 60 words. "focus" names the competency it probes.` },
      { role: "user", content: `Job title: ${i.job_title}\n\nJob description:\n${i.job_description.slice(0, 12_000) || "(not provided)"}\n\nCandidate resume:\n${i.resume_text.slice(0, 15_000)}` },
    ],
  });
  const id = newId("mck"); const t = now();
  insert("mock_interviews", { id, user_id: userId, name: i.name ?? null, job_title: i.job_title, job_description: i.job_description, resume_text: i.resume_text, interview_type: i.interview_type, status: "in_progress", duration: 0, questions: data.questions.slice(0, n), answers: [], current_index: 0, tracker_job_id: i.tracker_job_id ?? null, created_date: t, last_updated_date: t });
  return own(userId, id);
}

const ScoreSchema = z.object({
  content: z.number().min(0).max(100), structure: z.number().min(0).max(100), communication: z.number().min(0).max(100),
  feedback: z.string().max(1500), improvedAnswer: z.string().max(3000),
});
export async function scoreAnswer(userId: string, m: { job_title: string; job_description: string; interview_type: string }, question: string, answer: string) {
  const { data } = await structured({
    model: MODELS.judge, userId, usageKind: "mock_interview:score", schemaName: "mock_interview_score", schema: ScoreSchema,
    messages: [
      { role: "system", content: `${INTERVIEWER}\nScore the candidate's answer from 0 to 100 on three axes:\n- content: relevance, depth, accuracy and concrete evidence (examples, numbers, outcomes);\n- structure: clear beginning, middle and end (for behavioral answers, situation-task-action-result);\n- communication: clarity, concision, confidence and professional tone.\nCalibrate: 85+ is excellent and specific, 60-84 is solid with gaps, 40-59 is vague or partial, below 40 misses the question. An empty or off-topic answer scores below 20.\n"feedback" is 2-4 sentences: one thing done well and the most important fix, addressed to the candidate as "you". "improvedAnswer" is a strong model answer in the first person, built only from what the candidate said plus clearly marked placeholders like [your result] where they gave no detail. Never invent facts about them.` },
      { role: "user", content: `Role: ${m.job_title} (${typeLabel(m.interview_type)} interview)\nJob description excerpt: ${m.job_description.slice(0, 3000) || "(none)"}\n\nQuestion: ${question}\n\nCandidate's answer:\n${answer.slice(0, 8000)}` },
    ],
  });
  const r = (n: number) => Math.round(Math.max(0, Math.min(100, n)));
  return { scores: { content: r(data.content), structure: r(data.structure), communication: r(data.communication) }, feedback: data.feedback, improvedAnswer: data.improvedAnswer };
}
export const avgScore = (s: Scores) => Math.round((s.content + s.structure + s.communication) / 3);

export async function answerQuestion(userId: string, id: string, a: { answer: string; skip?: boolean; elapsed_seconds?: number; question_seconds?: number }) {
  const m = own(userId, id);
  if (m.status === "completed") throw badRequest("This interview is already finished", "interview_completed");
  const q = m.questions[m.current_index];
  if (!q) throw badRequest("No question left. Finish the interview to see your report.", "no_question");
  const text = a.answer.trim();
  if (!a.skip && !text) throw badRequest("Type or record an answer first, or skip the question.");
  const evald = a.skip ? { scores: { content: 0, structure: 0, communication: 0 }, feedback: "You skipped this question.", improvedAnswer: "" } : await scoreAnswer(userId, m, q.question, text);
  const ans: Answer = { index: m.current_index, question: q.question, answer: a.skip ? "" : text, skipped: !!a.skip, ...evald, seconds: a.question_seconds };
  const answers = [...m.answers.filter((x: Answer) => x.index !== m.current_index), ans];
  const next = m.current_index + 1;
  update("mock_interviews", { id }, { answers, current_index: next, status: "in_progress", duration: Math.max(m.duration, Math.round(a.elapsed_seconds ?? m.duration)), last_updated_date: now() });
  return { evaluation: ans, next_question: m.questions[next]?.question ?? null, current_index: next, total_questions: m.questions.length, done: next >= m.questions.length };
}

export async function buildReport(userId: string, id: string, onStatus: (msg: string) => Promise<void> = async () => {}): Promise<Report> {
  const m = own(userId, id);
  const answered: Answer[] = [...m.answers].sort((a: Answer, b: Answer) => a.index - b.index);
  if (!answered.length) throw badRequest("Answer at least one question before finishing.", "no_answers");
  await onStatus("Reviewing your answers...");
  const overall = Math.round(answered.reduce((s, a) => s + avgScore(a.scores), 0) / answered.length);
  const transcript = answered.map((a, i) => `Q${i + 1}: ${a.question}\nAnswer: ${a.skipped ? "(skipped)" : a.answer}\nScores: content ${a.scores.content}, structure ${a.scores.structure}, communication ${a.scores.communication}\nFeedback: ${a.feedback}`).join("\n\n");
  await onStatus("Writing your summary...");
  const { data } = await structured({
    model: MODELS.chat, userId, usageKind: "mock_interview:report", schemaName: "mock_interview_report",
    schema: z.object({ summary: z.string().min(10).max(2000), strengths: z.array(z.string().max(300)).min(1).max(6), improvements: z.array(z.string().max(300)).min(1).max(6) }),
    messages: [
      { role: "system", content: `${INTERVIEWER}\nWrite the end-of-interview report. "summary": 3-5 sentences on overall performance and readiness for this role, addressed as "you". "strengths": 2-4 specific things they did well. "improvements": 2-4 specific, actionable improvements in priority order. Ground every point in the transcript. The overall score is ${overall}/100; keep the tone consistent with it.` },
      { role: "user", content: `Role: ${m.job_title} (${typeLabel(m.interview_type)})\n\n${transcript.slice(0, 40_000)}` },
    ],
  });
  const report: Report = { overallScore: overall, summary: data.summary, strengths: data.strengths, improvements: data.improvements, questions: answered.map((a) => ({ question: a.question, answer: a.skipped ? "" : a.answer, feedback: a.feedback, improvedAnswer: a.improvedAnswer, scores: a.scores })) };
  update("mock_interviews", { id }, { report, status: "completed", last_updated_date: now() });
  await onStatus("Report ready");
  return report;
}

const uid = (c: Context) => requireUser(c).id;
const iid = (c: Context) => { const v = c.req.query("interview_id"); if (!v) throw badRequest("interview_id is required"); return v; };
const Create = z.object({
  resume_text: z.string().trim().min(1, "Please provide resume text").max(60_000), job_title: z.string().trim().min(1, "Please enter a job title").max(200),
  job_description: z.string().trim().min(1, "Please enter a job description").max(60_000), interview_type: z.enum(TYPES).default("behavioral and technical"),
  name: z.string().max(200).optional(), tracker_job_id: z.string().optional(),
});

export function mountMock(app: Hono) {
  app.get("/api/mock-interview/list", (c) => {
    const u = uid(c); const p = query(c, z.object({ page: z.coerce.number().int().min(1).default(1), page_size: z.coerce.number().int().min(1).max(50).default(10) }));
    const list = all<any>("SELECT * FROM mock_interviews WHERE user_id=? ORDER BY last_updated_date DESC LIMIT ? OFFSET ?", u, p.page_size, (p.page - 1) * p.page_size).map(row);
    return c.json({ total_count: get<{ n: number }>("SELECT COUNT(*) n FROM mock_interviews WHERE user_id=?", u)!.n, mock_interviews: list.map((m) => ({ ...view(m), answers: undefined, questions_count: m.questions.length })) });
  });
  app.post("/api/mock-interview/create", async (c) => { const m = await createMockInterview(uid(c), await body(c, Create)); return c.json({ message: "Interview created", interview_id: m.id }); });
  app.get("/api/mock-interview/get", (c) => c.json(view(own(uid(c), iid(c)))));
  app.post("/api/mock-interview/rename", async (c) => { const u = uid(c); const id = iid(c); own(u, id); const b = await body(c, z.object({ name: z.string().trim().min(1).max(200) })); run("UPDATE mock_interviews SET name=? WHERE id=?", b.name, id); return c.json({ message: "Interview renamed" }); });
  app.post("/api/mock-interview/delete", (c) => { const u = uid(c); const id = iid(c); own(u, id); run("DELETE FROM mock_interviews WHERE id=?", id); return c.json({ message: "Interview deleted" }); });
  app.post("/api/mock-interview/answer", async (c) => {
    const b = await body(c, z.object({ answer: z.string().max(20_000).default(""), skip: z.boolean().optional(), elapsed_seconds: z.number().min(0).max(86_400).optional(), question_seconds: z.number().min(0).max(86_400).optional() }));
    return c.json(await answerQuestion(uid(c), iid(c), b));
  });
  app.post("/api/mock-interview/pause", async (c) => {
    const u = uid(c); const id = iid(c); const m = own(u, id); const b = await body(c, z.object({ elapsed_seconds: z.number().min(0).max(86_400).optional() }));
    if (m.status !== "completed") update("mock_interviews", { id }, { status: "paused", duration: Math.max(m.duration, Math.round(b.elapsed_seconds ?? 0)), last_updated_date: now() });
    return c.json({ message: "Interview paused" });
  });
  /** Streams {type:"status", message} lines and ends with {type:"done", report}. */
  app.post("/api/mock-interview/finish", async (c) => {
    const u = uid(c); const id = iid(c); const m = own(u, id);
    const b = await body(c, z.object({ elapsed_seconds: z.number().min(0).max(86_400).optional() }));
    if (b.elapsed_seconds) update("mock_interviews", { id }, { duration: Math.max(m.duration, Math.round(b.elapsed_seconds)) });
    return sse(c, async (send) => { const report = await buildReport(u, id, (message) => send({ type: "status", message })); await send({ type: "done", report }); });
  });
  /** Resume text for the create flow: a saved resume (documents area) or the profile. */
  app.get("/api/mock-interview/resume-text", async (c) => {
    const u = uid(c); const rid = c.req.query("resume_id");
    if (!rid) { const t = profileToText(getProfile(u)); if (!t) throw badRequest("Your profile is empty. Upload a resume instead.", "empty_profile"); return c.json({ text: t }); }
    const get = await areaFn("documents", "getResume");
    if (!get) throw badRequest("Saved resumes aren't available yet. Upload a resume instead.", "not_available");
    const r = await get(u, rid);
    if (!r) throw notFound("Resume");
    return c.json({ text: resumeToText(r).slice(0, 30_000), job_title: r.job_title ?? null, job_description: r.job_description ?? null });
  });
  /** Resume upload for the create flow: text only, the file is kept as the user's upload. */
  app.post("/api/mock-interview/upload", async (c) => {
    const u = uid(c); const form = await c.req.formData();
    const f = await saveUpload(u, "mock_interview_resume", form.get("file"), { maxBytes: 2 * 1024 * 1024, accept: /\.(pdf|docx?|txt)$|application\/pdf|wordprocessingml|msword|text\/plain/i });
    const text = await extractText(f).catch(() => "");
    if (!text.trim()) throw badRequest("Could not extract text from file", "no_text");
    return c.json({ text: text.slice(0, 60_000) });
  });
}

/** Plain text from a documents-area resume record: prefers its own text, else flattens data_json.resume (flat "<section>-<field>_<i>" map). */
export function resumeToText(r: any): string {
  if (typeof r?.text === "string" && r.text.trim()) return r.text;
  const map = r?.data_json?.resume ?? r?.resume ?? r?.data ?? {};
  const strip = (v: unknown) => String(v ?? "").replace(/<li>/g, "\n- ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ").trim();
  const bySection = new Map<string, string[]>();
  for (const [k, v] of Object.entries(map)) {
    if (v == null || v === "" || typeof v === "boolean") continue;
    const sec = k.replace(/^user-profile-/, "").split("-").slice(0, 2).join(" ");
    const val = Array.isArray(v) ? v.map(strip).join(", ") : strip(v);
    if (!val) continue;
    bySection.set(sec, [...(bySection.get(sec) ?? []), val]);
  }
  return [...bySection].map(([s, vals]) => `${s}:\n${vals.join("\n")}`).join("\n\n");
}
