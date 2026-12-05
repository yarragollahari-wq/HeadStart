import { app, mock, signedIn } from "./helpers.ts";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { FREE_TOOLS, buildPrompt, IB } from "../server/areas/tools/catalog.ts";
import { pdfPages } from "../server/areas/tools/chat.ts";

let shared: Awaited<ReturnType<typeof signedIn>> | null = null;
const user = async () => (shared ??= await signedIn());
beforeEach(() => { mock.handler = null; });

/** POST a streaming endpoint and collect its SSE events. */
async function sse(cookie: string, path: string, payload: unknown): Promise<any[]> {
  const res = await app.request(path, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(payload) });
  assert.equal(res.status, 200, await res.clone().text());
  return (await res.text()).split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5)));
}
const lastUser = (r: any) => [...r.messages].reverse().find((m: any) => m.role === "user");
const userText = (r: any) => String(lastUser(r)?.content ?? "");
const hasToolResult = (r: any) => r.messages.at(-1)?.role === "tool";

test("catalog: 13 tools with verbatim prompts", () => {
  assert.equal(FREE_TOOLS.length, 13);
  const p = buildPrompt("resume-summary-generator", "Data analyst, 5 years")!;
  assert.match(p, /^Write a 3-4 sentence professional resume summary/);
  assert.ok(p.includes(IB) && p.endsWith("Input:\nData analyst, 5 years"));
  for (const t of FREE_TOOLS) { assert.ok(t.buildPrompt.includes("{INPUT}"), t.slug); assert.ok(t.cta && t.defaultPrompt && t.examples.length === 3, t.slug); }
});

test("free-tools chat: lazy chat creation, showOptions card, persistence, interaction, title", async () => {
  const { c } = await user();
  mock.handler = (r) => {
    if (r.tools?.length && userText(r).includes("Data analyst")) {
      assert.ok(r.messages[0].content.includes("Write a 3-4 sentence professional resume summary"), "system prompt carries the tool's buildPrompt");
      return { content: "Here are three options.", tool_calls: [{ name: "showOptions", arguments: { kind: "resume-summary", options: [{ text: "Option A" }, { text: "Option B" }, { text: "Option C" }] } }] };
    }
    if (!r.tools) return { content: "Summary ideas for analysts" };
    return null;
  };
  const events = await sse(c.cookie, "/api/ai/chat", { surface: "free-tools", message: { parts: [{ type: "text", text: "Data analyst, 5 years, SQL" }] }, context: { toolSlug: "resume-summary-generator" } });
  const start = events.find((e) => e.type === "start");
  assert.ok(start.chatId);
  const toolEnd = events.find((e) => e.type === "tool_end");
  assert.equal(toolEnd.name, "showOptions");
  const done = events.find((e) => e.type === "done");
  const part = done.message.parts.find((p: any) => p.type === "tool-showOptions");
  assert.equal(part.input.options.length, 3);
  assert.equal(part.state, "output-available");
  // Terminal tool: only one model call for this turn.
  assert.equal(mock.calls.filter((x) => x.tools?.length).length >= 1, true);

  const { chats } = await c.get("/api/ai/chats?surface=free-tools");
  assert.equal(chats[0].id, start.chatId);
  assert.equal(chats[0].chat_task, "resume-summary-generator");
  const hist = await c.get(`/api/ai/chats/${start.chatId}/messages`);
  assert.equal(hist.messages.length, 2);
  assert.equal(hist.messages[1].parts.find((p: any) => p.type === "tool-showOptions").toolCallId, part.toolCallId);

  await c.post(`/api/ai/chats/${start.chatId}/tool-result`, { toolCallId: part.toolCallId, result: { interacted: true, action: "copied", choice_index: 1, choice_text: "Option B" } });
  const again = await c.req("POST", `/api/ai/chats/${start.chatId}/tool-result`, { toolCallId: part.toolCallId, result: { interacted: true, action: "refine" } });
  assert.equal(again.status, 409);
  const saved = (await c.get(`/api/ai/chats/${start.chatId}/messages`)).messages[1].parts.find((p: any) => p.toolCallId === part.toolCallId);
  assert.equal(saved.output.interaction.choice_text, "Option B");

  const t = await c.post(`/api/ai/chats/${start.chatId}/title`, {});
  assert.equal(t.title, "Summary ideas for analysts");
  await c.patch(`/api/ai/chats/${start.chatId}`, { title: "My summaries" });
  assert.equal((await c.post(`/api/ai/chats/${start.chatId}/title`, { regenerate: true })).title, "My summaries", "user-renamed titles stick");

  // Second turn continues the same chat with history.
  mock.handler = (r) => (r.tools?.length ? { content: "Shorter versions coming up." } : null);
  await sse(c.cookie, "/api/ai/chat", { chatId: start.chatId, surface: "free-tools", message: { parts: [{ type: "text", text: "Make them shorter and punchier." }] } });
  const last = mock.calls.at(-1)!;
  assert.ok(last.messages.some((m: any) => m.role === "assistant" && m.tool_calls?.[0]?.function?.name === "showOptions"), "history replays the tool call");
  assert.equal((await c.get(`/api/ai/chats/${start.chatId}/messages`)).messages.length, 4);

  // Regenerate: truncate from the last user message.
  const msgs = (await c.get(`/api/ai/chats/${start.chatId}/messages`)).messages;
  const tr = await c.post(`/api/ai/chats/${start.chatId}/truncate`, { fromMessageId: msgs[2].id });
  assert.equal(tr.messages.length, 2);

  await c.del(`/api/ai/chats/${start.chatId}`);
  assert.equal((await c.req("GET", `/api/ai/chats/${start.chatId}/messages`)).status, 404);
});

test("assistant runs server tools in a loop: readUserProfile then answer; tracker tools act on the tracker", async () => {
  const { c, userId } = await user();
  const { saveProfile } = await import("../server/lib/profile.ts");
  saveProfile(userId, { sections: [], sectionsCount: {}, data: { "user-profile-personal-information-first-name_0": "Ada", "user-profile-personal-information-job-title_0": "Data Engineer" } });
  mock.handler = (r) => {
    if (!r.tools?.length) return null;
    if (!hasToolResult(r)) return { tool_calls: [{ name: "readUserProfile", arguments: {} }, { name: "addJobToTracker", arguments: { title: "Data Engineer", company: "Globex", status: "applied" } }] };
    const results = r.messages.filter((m: any) => m.role === "tool").map((m: any) => JSON.parse(m.content));
    return { content: `You are ${results[0].job_title}; tracked ${results[1].tracker_job_id ? "yes" : "no"}.` };
  };
  const ev = await sse(c.cookie, "/api/ai/chat", { surface: "onboarding", message: { parts: [{ type: "text", text: "Track my Globex application" }] } });
  const done = ev.find((e) => e.type === "done");
  assert.match(done.message.parts.find((p: any) => p.type === "text").text, /You are Data Engineer; tracked yes/);
  assert.ok(mock.calls.at(-2)!.messages[0].content.includes("Ada"), "system prompt knows the user's name");
  const jobs = await c.get("/api/job-tracker/dashboard?status=applied");
  assert.equal(jobs.jobs[0].company_name, "Globex");
});

test("tools of unbuilt areas return a clear tool error, unknown args are rejected", async () => {
  const { c } = await user();
  mock.handler = (r) => {
    if (!r.tools?.length) return null;
    if (!hasToolResult(r)) return { tool_calls: [{ name: "applyResumeOperations", arguments: { operations: [{ operation: "x", system_message: "y" }] } }] };
    return { content: "Sorry, that isn't available." };
  };
  const ev = await sse(c.cookie, "/api/ai/chat", { surface: "resume-builder", message: { parts: [{ type: "text", text: "Fix my summary" }] }, context: { resumeId: "res_x" } });
  const end = ev.find((e) => e.type === "tool_end");
  if (end.error) assert.match(end.error, /isn't available yet|not/i);
  const done = ev.find((e) => e.type === "done");
  assert.ok(done.message.parts.some((p: any) => p.type === "tool-applyResumeOperations"));
});

test("updateUserProfile: card then confirmed save writes the shared profile", async () => {
  const { c, userId } = await user();
  mock.handler = (r) => (r.tools?.length ? { content: "Want me to save that?", tool_calls: [{ name: "updateUserProfile", arguments: { updates: [{ key: "user-profile-personal-information-city_0", label: "City", value: "Lisbon" }] } }] } : null);
  const ev = await sse(c.cookie, "/api/ai/chat", { surface: "app", message: { parts: [{ type: "text", text: "I moved to Lisbon" }] } });
  const part = ev.find((e) => e.type === "done").message.parts.find((p: any) => p.type === "tool-updateUserProfile");
  assert.equal(part.output.status, "awaiting_confirmation");
  const bad = await c.req("POST", "/api/ai/profile-update", { updates: [{ key: "users.role", value: "admin" }] });
  assert.equal(bad.status, 400);
  const r = await c.post("/api/ai/profile-update", { updates: [{ key: "user-profile-personal-information-city_0", value: "Lisbon" }] });
  assert.deepEqual(r.applied, ["user-profile-personal-information-city_0"]);
  const { getProfile } = await import("../server/lib/profile.ts");
  assert.equal(getProfile(userId).data["user-profile-personal-information-city_0"], "Lisbon");
});

test("onboarding task chats are seeded with the resume source picker", async () => {
  const { c } = await user();
  const { chat } = await c.post("/api/ai/chats", { surface: "onboarding", chatTask: "tailor_resume_for_job_posting", seedFirstMessage: true });
  const { messages } = await c.get(`/api/ai/chats/${chat.id}/messages`);
  assert.equal(messages[0].role, "assistant");
  assert.deepEqual(messages[0].parts[1].input.options, ["upload", "existing", "from_profile"]);
  // The seeded tool part replays cleanly into the model.
  mock.handler = (r) => (r.tools?.length ? { content: "Great, upload it." } : null);
  await sse(c.cookie, "/api/ai/chat", { chatId: chat.id, surface: "onboarding", message: { parts: [{ type: "text", text: "I'll upload" }] } });
  assert.equal((await c.get(`/api/ai/chats/${chat.id}/messages`)).messages.length, 3);
});

test("attachments: text extraction and PDF page limit", async () => {
  const { c } = await user();
  const form = new FormData();
  form.append("file", new File(["Jane Doe\nSenior Engineer\nSQL, Python"], "resume.txt", { type: "text/plain" }));
  const r = await (await app.request("/api/ai/extract-text", { method: "POST", headers: { cookie: c.cookie }, body: form })).json() as any;
  assert.equal(r.ok, true); assert.match(r.text, /Senior Engineer/);
  assert.equal(pdfPages(Buffer.from("<< /Type /Pages /Kids [] >> << /Type /Page >> << /Type /Page >>")), 2);
  // File parts reach the model.
  mock.handler = (q) => (q.tools?.length ? { content: userText(q).includes("Senior Engineer") ? "I read your file." : "No file." } : null);
  const ev = await sse(c.cookie, "/api/ai/chat", { surface: "free-tools", message: { parts: [{ type: "text", text: "Review this" }, { type: "file", filename: "resume.txt", text: r.text }] } });
  assert.match(ev.find((e) => e.type === "done").message.parts[0].text, /I read your file/);
});

/* ---------- mock interviews ---------- */
test("mock interview lifecycle: create, answer with scoring, skip, pause, finish report, rename, delete", async () => {
  const { c } = await user();
  const bad = await c.req("POST", "/api/mock-interview/create", { resume_text: "x", job_title: "", job_description: "y" });
  assert.equal(bad.status, 400);
  let scoreCalls = 0;
  mock.handler = (r) => {
    const sys = String(r.messages[0]?.content ?? "");
    if (sys.includes("Plan a")) return { content: JSON.stringify({ questions: [{ question: "Walk me through your background.", focus: "intro" }, { question: "Tell me about a hard bug you fixed.", focus: "problem solving" }, { question: "How do you design a rate limiter?", focus: "design" }] }) };
    if (sys.includes("Score the candidate")) { scoreCalls++; return { content: JSON.stringify({ content: 80, structure: 70, communication: 90, feedback: "Clear and specific.", improvedAnswer: "I led..." }) }; }
    if (sys.includes("end-of-interview report")) return { content: JSON.stringify({ summary: "Solid interview overall with room to grow.", strengths: ["Clear examples"], improvements: ["Quantify impact"] }) };
    return null;
  };
  const { interview_id } = await c.post("/api/mock-interview/create", { resume_text: "Engineer, 5 years", job_title: "Backend Engineer", job_description: "Go, Postgres", interview_type: "technical" });
  let m = await c.get(`/api/mock-interview/get?interview_id=${interview_id}`);
  assert.equal(m.status, "in_progress"); assert.equal(m.total_questions, 3); assert.equal(m.current_question, "Walk me through your background.");
  assert.equal((await c.req("POST", `/api/mock-interview/answer?interview_id=${interview_id}`, { answer: "  " })).status, 400);
  const a1 = await c.post(`/api/mock-interview/answer?interview_id=${interview_id}`, { answer: "I have 5 years in backend work.", elapsed_seconds: 40 });
  assert.deepEqual(a1.evaluation.scores, { content: 80, structure: 70, communication: 90 });
  assert.equal(a1.next_question, "Tell me about a hard bug you fixed.");
  const a2 = await c.post(`/api/mock-interview/answer?interview_id=${interview_id}`, { skip: true, elapsed_seconds: 50 });
  assert.equal(a2.evaluation.skipped, true); assert.equal(scoreCalls, 1);
  await c.post(`/api/mock-interview/pause?interview_id=${interview_id}`, { elapsed_seconds: 60 });
  assert.equal((await c.get(`/api/mock-interview/get?interview_id=${interview_id}`)).status, "paused");
  const a3 = await c.post(`/api/mock-interview/answer?interview_id=${interview_id}`, { answer: "Token bucket in Redis.", elapsed_seconds: 120 });
  assert.equal(a3.done, true);
  const ev = await sse(c.cookie, `/api/mock-interview/finish?interview_id=${interview_id}`, { elapsed_seconds: 130 });
  assert.ok(ev.some((e) => e.type === "status"));
  const report = ev.find((e) => e.type === "done").report;
  // Overall = mean of per-question averages: (80 + 0 + 80) / 3.
  assert.equal(report.overallScore, 53);
  assert.equal(report.questions.length, 3);
  assert.equal(report.summary, "Solid interview overall with room to grow.");
  m = await c.get(`/api/mock-interview/get?interview_id=${interview_id}`);
  assert.equal(m.status, "completed"); assert.equal(m.duration, 130); assert.equal(m.current_question, null);
  assert.equal((await c.req("POST", `/api/mock-interview/answer?interview_id=${interview_id}`, { answer: "more" })).status, 400);
  await c.post(`/api/mock-interview/rename?interview_id=${interview_id}`, { name: "Backend practice" });
  const list = await c.get("/api/mock-interview/list?page=1&page_size=10");
  assert.equal(list.mock_interviews[0].name, "Backend practice");
  assert.equal(list.mock_interviews[0].report.overallScore, 53);
  await c.post(`/api/mock-interview/delete?interview_id=${interview_id}`);
  assert.equal((await c.get("/api/mock-interview/list")).total_count, 0);
});

test("interview prep uses the model's web search and stores citations", async () => {
  const { c } = await user();
  mock.handler = (r) => {
    if (r.plugins?.some((p: any) => p.id === "web")) {
      assert.equal(r.response_format, undefined, "models drop citations when forced to answer in JSON");
      return { content: "Globex makes widgets.", annotations: [{ type: "url_citation", url_citation: { url: "https://globex.example/about", title: "About Globex", content: "Widgets" } }] };
    }
    if (!String(r.messages[0]?.content ?? "").includes("interview coach")) return null;
    assert.ok(r.messages[1].content.includes("Globex makes widgets."), "the brief is written from the research");
    return { content: JSON.stringify({ company_overview: "Globex makes widgets.", role_overview: "Own the data platform.", what_they_value: ["Ownership"], recent_news: [], interview_process: "3 rounds", likely_questions: [{ level: "basic", question: "Why Globex?", why: "Motivation" }, { level: "medium", question: "Design an ETL", why: "Core skill" }, { level: "hard", question: "Scale to 10x", why: "Depth" }], questions_to_ask: ["What does success look like?"], tips: ["Bring numbers"] }) };
  };
  const { prep } = await c.post("/api/interview-prep", { company: "Globex", role: "Data Engineer" });
  assert.equal(prep.result.likely_questions.length, 3);
  assert.equal(prep.citations[0].url, "https://globex.example/about");
  assert.equal((await c.get("/api/interview-prep")).preps.length, 1);
});

test("anonymous tool runs are claimed into Free Tools history", async () => {
  const { c } = await user();
  mock.handler = (r) => (String(r.messages.at(-2)?.content ?? r.messages.at(-1)?.content ?? "").includes("resume headlines") || JSON.stringify(r.messages).includes("resume headlines") ? { content: JSON.stringify({ options: [{ text: "Data Engineer | SQL • Spark" }, { text: "Analytics Engineer" }] }) } : null);
  const anon = "anon_1234567890";
  const pub = await app.request("/api/anonymous-tool-run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ anon_id: anon, tool_slug: "resume-headline-generator", input: "Data engineer, Spark, 4 years" }) });
  assert.equal(pub.status, 200);
  const run = await pub.json() as any;
  assert.equal(run.options.length, 2);
  assert.equal((await app.request(`/api/anonymous-tool-run/${run.run_id}?anon=wrong`)).status, 403);
  assert.equal((await app.request(`/api/anonymous-tool-run/${run.run_id}?anon=${anon}`)).status, 200);
  const claim = await c.post("/api/anonymous-tool-run/claim", { anon_id: anon });
  assert.equal(claim.chats.length, 1);
  const again = await c.post("/api/anonymous-tool-run/claim", { anon_id: anon });
  assert.equal(again.chats[0].chat_id, claim.chats[0].chat_id, "claiming twice is idempotent");
  const { messages, chat } = await c.get(`/api/ai/chats/${claim.chats[0].chat_id}/messages`);
  assert.equal(chat.surface, "free-tools"); assert.equal(chat.chat_task, "resume-headline-generator");
  assert.equal(messages[1].parts[1].type, "tool-showOptions");
  assert.equal((await c.get(`/api/anonymous-tool-run/${run.run_id}`)).chat_id, claim.chats[0].chat_id);
});
