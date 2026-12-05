import { app, mock, client } from "./helpers.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { saveProfile } from "../server/lib/profile.ts";
import { waitForJob } from "../server/lib/jobs.ts";
import { get, all } from "../server/lib/db.ts";
import { checkSlug, generateSlug, normalizeSlug, normalizeSlugInput, RESERVED_SLUGS } from "../server/areas/twin/slug.ts";
import { bm25, chunk, tokenize } from "../server/areas/twin/retrieval.ts";
import { hiringTopics } from "../server/areas/twin/answer.ts";
import { stripContacts, normalizeName } from "../server/areas/twin/core.ts";
import { isPrivateAddress } from "../server/areas/twin/safeFetch.ts";
import { readiness, isHiringDone, isKnowledgeDone, timeAgo, normalizeSlugInput as clientSlug, splitLabel, STEP_WEIGHTS, publicTwinLink } from "../web/src/areas/twin/logic.ts";

const PROFILE = {
  sections: [], sectionsCount: { "user-profile-work-experience": 1, "user-profile-education": 1 },
  data: {
    "user-profile-personal-information-first-name_0": "JESSICA", "user-profile-personal-information-last-name_0": "PARK",
    "user-profile-personal-information-job-title_0": "Senior Backend Engineer",
    "user-profile-personal-information-email_0": "jess@example.com", "user-profile-personal-information-phone-number_0": "+1 415 555 0134",
    "user-profile-work-experience-job-title_0": "Senior Backend Engineer", "user-profile-work-experience-company-name_0": "Northwind",
    "user-profile-work-experience-from-date_0": "2021-06", "user-profile-work-experience-to-date_0": "Present",
    "user-profile-work-experience-description_0": "<ul><li>Built a document summarizer for 80-page contracts</li><li>Cut fraud alert latency from minutes to two seconds</li></ul>",
    "user-profile-education-degree_0": "BSc", "user-profile-education-field-of-study_0": "Computer Science", "user-profile-education-institution-name_0": "UCLA",
    "user-profile-skill-values_0": ["Go", "Kafka", "PostgreSQL"],
  },
};

async function sseEvents(res: Response) {
  const text = await res.text();
  return text.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).filter((l) => l !== "[DONE]").map((l) => JSON.parse(l));
}
async function postStream(path: string, payload: unknown, headers: Record<string, string>) {
  return app.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
}
const userMsg = (text: string) => ({ id: `m${Math.random()}`, role: "user", parts: [{ type: "text", text }] });

let seq = 0;
/** Sign-up with a distinct client IP so the OTP rate limit (8 per IP) doesn't trip across tests. */
async function signedIn() {
  const c = client(); const ip = { "x-forwarded-for": `10.9.0.${++seq}` };
  const email = `twin${seq}-${Date.now() % 100000}@example.com`;
  const { data } = await c.req("POST", "/api/auth/send-otp", { email }, ip);
  const r = await c.req("POST", "/api/auth/verify-otp", { email, code: data.dev_code }, ip);
  return { c, userId: r.data.user.id as string, email };
}
async function builtTwin() {
  const s = await signedIn();
  saveProfile(s.userId, structuredClone(PROFILE));
  const b = await s.c.post("/api/twin/build");
  return { ...s, twin: b.twin };
}

test("slug rules: normalisation, length, reserved, taken, generation", async () => {
  assert.equal(normalizeSlugInput("  Jessica Park!! "), "jessica-park-");
  assert.equal(normalizeSlug("--Jessica  Park--"), "jessica-park");
  assert.equal(clientSlug("Ünïcode Name"), "n-code-name");
  assert.equal(normalizeSlugInput("a".repeat(60)).length, 48);
  assert.equal(checkSlug("ab").reason, "invalid");
  assert.equal(checkSlug("abc").available, true);
  assert.equal(checkSlug("a".repeat(48)).available, true);
  assert.equal(checkSlug("admin").reason, "reserved");
  assert.ok(RESERVED_SLUGS.has("twinny"));
  const { c, twin } = await builtTwin();
  assert.equal(twin.slug, "jessica-park");
  assert.equal(checkSlug("jessica-park").reason, "taken");
  assert.equal(checkSlug("jessica-park", twin.id).available, true);
  assert.equal(generateSlug("Jessica Park"), "jessica-park-2");
  const chk = await c.get("/api/twin/me/slug?slug=dashboard");
  assert.deepEqual(chk, { slug: "dashboard", available: false, reason: "reserved" });
  const bad = await c.req("PATCH", "/api/twin/me/slug", { slug: "x" });
  assert.equal(bad.status, 400);
  const ok = await c.patch("/api/twin/me/slug", { slug: "jess-codes" });
  assert.equal(ok.twin.slug, "jess-codes");
  assert.equal((await client().req("GET", "/api/twin/public/jessica-park")).status, 404);
});

test("readiness math and helpers (client logic)", () => {
  assert.deepEqual(STEP_WEIGHTS, { resume: 25, knowledge: 25, hiring: 15, preview: 15, publish: 20 });
  const none = readiness({ resume: true, knowledge: false, hiring: false, preview: false, publish: false });
  assert.equal(none.percent, 25); assert.equal(none.next, "knowledge"); assert.equal(none.doneCount, 1);
  const most = readiness({ resume: true, knowledge: true, hiring: true, preview: false, publish: true });
  assert.equal(most.percent, 85); assert.equal(most.next, "preview");
  assert.equal(readiness({ resume: true, knowledge: true, hiring: true, preview: true, publish: true }).percent, 100);
  const practical = (share: boolean | null) => ({ pay: { value: "", share }, notice: { value: "", share }, work_permit: { value: "", share }, relocation: { value: "", share } });
  assert.equal(isHiringDone({ practical: practical(true) } as any), true);
  assert.equal(isHiringDone({ practical: practical(null) } as any), false);
  assert.equal(isHiringDone({ allow: { salary: true, availability: true }, practical: { work_permit: { value: "", share: false }, relocation: { value: "", share: true } } } as any), true);
  assert.equal(isKnowledgeDone([], [{ origin: "source" }] as any), false);
  assert.equal(isKnowledgeDone([], [{ origin: "owner" }] as any), true);
  assert.equal(isKnowledgeDone([{ id: "s" }] as any, []), true);
  const t0 = Date.parse("2026-01-10T12:00:00Z");
  assert.equal(timeAgo(new Date(t0 - 20_000).toISOString(), t0), "just now");
  assert.equal(timeAgo(new Date(t0 - 5 * 60_000).toISOString(), t0), "5 min ago");
  assert.equal(timeAgo(new Date(t0 - 3 * 3600_000).toISOString(), t0), "3 h ago");
  assert.equal(timeAgo(new Date(t0 - 30 * 3600_000).toISOString(), t0), "1 day ago");
  assert.equal(timeAgo(new Date(t0 - 3 * 86400_000).toISOString(), t0), "3 days ago");
  assert.deepEqual(splitLabel("Senior Engineer · Northwind · 2021–2024"), { name: "Senior Engineer · Northwind", when: "2021–2024" });
  assert.equal(normalizeName("JESSICA O'NEIL-PARK"), "Jessica O'Neil-Park");
  // Share link: the server's twin.link (PUBLIC_URL) wins; stale, missing or unconfigured-localhost links fall back to this origin.
  const here = "http://localhost:4541";
  assert.equal(publicTwinLink({ slug: "asha", link: "https://me.example.com/twinny/asha" }, here), "https://me.example.com/twinny/asha");
  assert.equal(publicTwinLink({ slug: "asha", link: "https://me.example.com/twinny/old-slug" }, here), "http://localhost:4541/twinny/asha");
  assert.equal(publicTwinLink({ slug: "asha", link: "http://localhost:4540/twinny/asha" }, here), "http://localhost:4541/twinny/asha");
  assert.equal(publicTwinLink({ slug: "asha", link: "http://localhost:4541/twinny/asha" }, here), "http://localhost:4541/twinny/asha");
  assert.equal(publicTwinLink({ slug: "asha" }, "https://app.example.com/"), "https://app.example.com/twinny/asha");
  assert.equal(publicTwinLink({ slug: "asha", link: "javascript:alert(1)//twinny/asha" }, here), "http://localhost:4541/twinny/asha");
});

test("retrieval, chunking, hiring detection and PII stripping", () => {
  const docs = [
    { id: "1", label: "Resume", text: "I built a document summarizer for legal contracts", kind: "resume" as const },
    { id: "2", label: "Note", text: "I enjoy hiking on weekends", kind: "passage" as const },
    { id: "3", label: "Story", text: "Fraud alerts went from minutes to two seconds with Kafka streaming", kind: "story" as const },
  ];
  assert.equal(bm25(docs, "How did you build the document summarizer?")[0]!.id, "1");
  assert.equal(bm25(docs, "fraud streaming")[0]!.id, "3");
  assert.equal(bm25(docs, "zebra").length, 0);
  assert.ok(tokenize("Building summarizers").includes("build"));
  const parts = chunk("Para one. ".repeat(200), 500);
  assert.ok(parts.length > 3 && parts.every((p) => p.length <= 520));
  assert.deepEqual(hiringTopics("What salary are you expecting?"), ["pay"]);
  assert.deepEqual(hiringTopics("Do you need visa sponsorship?"), ["work_permit"]);
  assert.deepEqual(hiringTopics("What's your notice period?"), ["notice"]);
  assert.deepEqual(hiringTopics("Would you relocate to Berlin?"), ["relocation"]);
  assert.deepEqual(hiringTopics("Why did you move to product management?"), []);
  assert.deepEqual(hiringTopics("Tell me about high availability systems you built"), []);
  assert.equal(stripContacts("Mail me at a.b@x.io or call +1 (415) 555-0134, 2021–2024"), "Mail me at [email removed] or call [phone removed], 2021–2024");
  assert.ok(isPrivateAddress("10.0.0.1") && isPrivateAddress("127.0.0.1") && isPrivateAddress("169.254.169.254") && isPrivateAddress("::1") && isPrivateAddress("fd00::1"));
  assert.ok(!isPrivateAddress("8.8.8.8") && !isPrivateAddress("2606:4700::1111"));
});

test("onboarding, build, /me shape and publish lifecycle", async () => {
  const s = await signedIn();
  const empty = await s.c.get("/api/twin/onboarding");
  assert.equal(empty.onboarding.profile_ready, false);
  assert.equal((await s.c.req("POST", "/api/twin/build")).status, 422);
  assert.deepEqual(await s.c.get("/api/twin/me"), { twin: null });
  assert.deepEqual(await s.c.get("/api/twin/me/questions/count"), { count: 0 });
  saveProfile(s.userId, structuredClone(PROFILE));
  const ob = await s.c.get("/api/twin/onboarding");
  assert.deepEqual(ob.onboarding.profile, { role: "Senior Backend Engineer", roles: 1, projects: 0, schools: 1, skills: 3 });
  const { twin } = await s.c.post("/api/twin/build");
  assert.equal(twin.status, "ready");
  assert.equal(twin.display_name, "Jessica Park");
  assert.equal(twin.first_name, "Jessica");
  assert.ok(twin.suggested_questions.length > 0);
  assert.deepEqual(Object.keys(twin.counts).sort(), ["conversations", "interview_questions", "open_questions", "private_facts", "public_facts", "visitor_questions"]);
  assert.equal(twin.persona.tone, "friendly");
  assert.equal(twin.persona.practical.pay.share, null);
  const facts = (await s.c.get("/api/twin/me/facts")).facts;
  assert.ok(facts.length > 0 && facts.every((f: any) => f.origin === "source"));
  // No contact details leak into what the model saw while building.
  const buildCall = mock.calls.find((m) => JSON.stringify(m.messages).includes("Northwind"))!;
  assert.ok(!JSON.stringify(buildCall.messages).includes("jess@example.com") && !JSON.stringify(buildCall.messages).includes("555"));
  const pub = await s.c.post("/api/twin/me/publish");
  assert.equal(pub.twin.status, "published"); assert.ok(pub.twin.published_at);
  const page = await client().get(`/api/twin/public/${twin.slug}`);
  assert.equal(page.twin.first_name, "Jessica");
  assert.equal(page.twin.sections.experience[0].org, "Northwind");
  assert.equal(page.twin.links, null);
  assert.ok(!JSON.stringify(page).includes("jess@example.com"));
  const off = await s.c.post("/api/twin/me/unpublish");
  assert.equal(off.twin.status, "ready");
  assert.equal((await client().req("GET", `/api/twin/public/${twin.slug}`)).status, 404);
});

test("sources: note, link (safe fetch), file upload, refresh, failure, delete", async () => {
  const { c } = await builtTwin();
  const note = await c.post("/api/twin/me/sources/text", { title: "Why I moved into product", text: "I moved into product because I liked talking to customers. Email me at me@x.com.", visibility: "public" });
  assert.equal(note.source.status, "pending");
  const site = createServer((req, res) => {
    if (req.url === "/robots.txt") { res.end("User-agent: *\nDisallow: /private"); return; }
    res.setHeader("content-type", "text/html");
    if (req.url === "/redirect") { res.statusCode = 302; res.setHeader("location", "/"); res.end(); return; }
    if (req.url === "/about") { res.end("<html><head><title>About Jess</title></head><body><main><p>I mentor junior engineers every week.</p><a href='/private/x'>x</a></main></body></html>"); return; }
    if (req.url === "/private/x") { res.end("<html><body><main><p>secret page text should not be read</p></main></body></html>"); return; }
    res.end("<html><head><title>Jess Portfolio</title></head><body><nav>menu</nav><main><h1>Projects</h1><p>I designed a payments ledger in Go.</p><a href='/about'>About</a><a href='https://elsewhere.example/'>x</a></main><script>evil()</script></body></html>");
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(site.address() as any).port}`;
  const page = await c.post("/api/twin/me/sources/url", { url: `${base}/redirect`, whole_site: false, visibility: "public" });
  const whole = await c.post("/api/twin/me/sources/url", { url: `${base}/`, whole_site: true, visibility: "public" });
  const bad = await c.req("POST", "/api/twin/me/sources/url", { url: "ftp://example.com/x", whole_site: false });
  assert.equal(bad.status, 400);
  const form = new FormData();
  form.append("file", new File(["Case study: I reduced cloud costs by 30% at Northwind.\nCall 415-555-0134."], "case-study.txt", { type: "text/plain" }));
  form.append("visibility", "public");
  const up = await app.request("/api/twin/me/sources/upload", { method: "POST", headers: { cookie: c.cookie }, body: form });
  assert.equal(up.status, 200);
  const upSource = (await up.json()).source;
  const badForm = new FormData(); badForm.append("file", new File(["x"], "virus.exe"));
  assert.equal((await app.request("/api/twin/me/sources/upload", { method: "POST", headers: { cookie: c.cookie }, body: badForm })).status, 400);
  for (const j of all<any>("SELECT id FROM jobs WHERE type='twin.ingest'")) await waitForJob(j.id, 20_000);
  const { sources } = await c.get("/api/twin/me/sources");
  const by = (id: string) => sources.find((s: any) => s.id === id);
  assert.equal(by(note.source.id).status, "ready");
  assert.equal(by(page.source.id).status, "ready");
  assert.equal(by(page.source.id).title, "Jess Portfolio");
  assert.equal(by(whole.source.id).status, "ready");
  assert.equal(by(whole.source.id).pages, 2);
  assert.equal(by(upSource.id).status, "ready");
  const passages = all<any>("SELECT text FROM twin_passages").map((p) => p.text).join("\n");
  assert.ok(passages.includes("payments ledger") && passages.includes("mentor junior"));
  assert.ok(!passages.includes("evil()") && !passages.includes("secret page"));
  assert.ok(!passages.includes("me@x.com") && !passages.includes("415-555-0134"));
  site.close();
  // A link that fails is marked failed with a reason, and "Read it again" re-queues it.
  const dead = await c.post("/api/twin/me/sources/url", { url: `${base}/`, whole_site: false });
  for (const j of all<any>("SELECT id FROM jobs WHERE type='twin.ingest' AND status IN ('queued','running')")) await waitForJob(j.id, 20_000);
  const failed = (await c.get("/api/twin/me/sources")).sources.find((s: any) => s.id === dead.source.id);
  assert.equal(failed.status, "failed"); assert.ok(failed.error);
  const again = await c.post(`/api/twin/me/sources/${note.source.id}/refresh`);
  assert.equal(again.source.status, "pending");
  await c.del(`/api/twin/me/sources/${dead.source.id}`);
  assert.equal(get<any>("SELECT COUNT(*) n FROM twin_sources WHERE id=?", dead.source.id).n, 0);
});

test("public chat: answers with sources, flags unanswered questions into the inbox, rate limits", async () => {
  const { c, userId, twin } = await builtTwin();
  await c.post("/api/twin/me/publish");
  await c.post("/api/twin/me/facts", { statement: "I led the fraud alerts rebuild on Kafka.", visibility: "public" });
  const vk = { "x-visitor-key": "visitor-key-1234567890" };
  mock.handler = (req) => req.stream && JSON.stringify(req.messages).includes("fraud alerts") && JSON.stringify(req.messages).includes("How fast")
    ? { content: "I cut fraud alert latency from minutes to two seconds. Reach me at jess@example.com.\n<<cite:S1,S2>>" } : null;
  const res = await postStream(`/api/twin/public/${twin.slug}/chat`, { messages: [userMsg("How fast are the fraud alerts now?")] }, vk);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-vercel-ai-ui-message-stream"), "v1");
  const ev = await sseEvents(res);
  assert.equal(ev[0].type, "start");
  const conv = ev.find((e) => e.type === "data-twin-conversation").data.id;
  const text = ev.filter((e) => e.type === "text-delta").map((e) => e.delta).join("");
  assert.match(text, /two seconds/);
  assert.ok(!text.includes("<<") && !text.includes("jess@example.com"));
  assert.ok(ev.find((e) => e.type === "data-twin-sources").data.sources.length > 0);
  assert.equal(ev.find((e) => e.type === "data-twin-check").data.answered, true);
  assert.equal(ev[ev.length - 1].type, "finish");
  // System prompt has the guardrails and no contact details.
  const sys = mock.calls[mock.calls.length - 1]!.messages[0].content as string;
  assert.match(sys, /Answer only from the CONTEXT/);
  assert.ok(!sys.includes("jess@example.com") && !sys.includes("555 0134"));

  // Unanswered: the model says it doesn't know → flag, inbox, notification, owner sees it.
  mock.handler = (req) => req.stream ? { content: "<<unanswered>>" } : null;
  const q = "Have you worked with Figma variables?";
  const ev2 = await sseEvents(await postStream(`/api/twin/public/${twin.slug}/chat`, { messages: [userMsg(q)], conversation_id: conv }, vk));
  const check = ev2.find((e) => e.type === "data-twin-check").data;
  assert.deepEqual([check.answered, check.question], [false, q]);
  assert.match(ev2.filter((e) => e.type === "text-delta").map((e) => e.delta).join(""), /I don't know that one yet, so I won't guess\. I've saved your question for Jessica\./);
  await postStream(`/api/twin/public/${twin.slug}/chat`, { messages: [userMsg("have you worked with figma variables")] }, { "x-visitor-key": "another-visitor-key-000" }).then(sseEvents);
  const qs = (await c.get("/api/twin/me/questions")).questions;
  assert.equal(qs.length, 1); assert.equal(qs[0].asked_count, 2);
  assert.equal((await c.get("/api/twin/me/questions/count")).count, 1);
  assert.equal(get<any>("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND kind='twin_question'", userId).n, 1);
  // "At most one email a day": the first question sends the email and stamps it; the next one waits.
  await new Promise((r) => setTimeout(r, 20));
  const stamped = get<any>("SELECT last_inbox_email_at FROM twins WHERE user_id=?", userId).last_inbox_email_at;
  assert.ok(stamped);
  const { maybeEmail } = await import("../server/areas/twin/inbox.ts");
  assert.equal(await maybeEmail(userId), false);

  // Hiring detail not shared → owner's line, no model call, passed on to inbox.
  const before = mock.calls.length;
  const ev3 = await sseEvents(await postStream(`/api/twin/public/${twin.slug}/chat`, { messages: [userMsg("What salary are you expecting?")], conversation_id: conv }, vk));
  assert.equal(mock.calls.length, before);
  assert.match(ev3.filter((e) => e.type === "text-delta").map((e) => e.delta).join(""), /can't speak to pay/);
  await c.patch("/api/twin/me/persona", { ...twin.persona, practical: { ...twin.persona.practical, pay: { value: "$140–160k base", share: true }, work_permit: { value: "", share: false } } });
  const ev4 = await sseEvents(await postStream(`/api/twin/public/${twin.slug}/chat`, { messages: [userMsg("Do you need visa sponsorship?")], conversation_id: conv }, vk));
  assert.match(ev4.filter((e) => e.type === "text-delta").map((e) => e.delta).join(""), /prefers to talk about work permit directly/);
  assert.equal((await c.get("/api/twin/me/questions")).questions.length, 2);
  mock.handler = (req) => req.stream ? { content: "My base pay expectation is $140–160k base. <<cite:>>" } : null;
  await postStream(`/api/twin/public/${twin.slug}/chat`, { messages: [userMsg("What salary are you expecting?")], conversation_id: conv }, vk).then(sseEvents);
  assert.match(mock.calls[mock.calls.length - 1]!.messages[0].content, /exactly as written: "\$140–160k base"/);

  // Visitor restores only their own conversation; owner reads it with answered flags.
  const mine = await client().req("GET", `/api/twin/public/${twin.slug}/conversations/${conv}`, undefined, vk);
  assert.equal(mine.status, 200); assert.ok(mine.data.conversation.messages.length >= 8);
  assert.equal((await client().req("GET", `/api/twin/public/${twin.slug}/conversations/${conv}`, undefined, { "x-visitor-key": "someone-else-key-12345" })).status, 404);
  const list = (await c.get("/api/twin/me/conversations")).conversations;
  assert.equal(list.length, 2); assert.equal(list.find((x: any) => x.id === conv).preview, "How fast are the fraud alerts now?");
  const detail = (await c.get(`/api/twin/me/conversations/${conv}`)).conversation.messages;
  assert.equal(detail.filter((m: any) => m.role === "twin" && m.answered === false).length >= 2, true);
  assert.equal((await c.get("/api/twin/me")).twin.counts.conversations, 2);
  // Missing visitor key and unknown slug.
  assert.equal((await postStream(`/api/twin/public/${twin.slug}/chat`, { messages: [userMsg("hi")] }, {})).status, 400);
  assert.equal((await postStream(`/api/twin/public/nobody-here/chat`, { messages: [userMsg("hi")] }, vk)).status, 404);
  // Rate limit per visitor key (30 per 10 min).
  mock.handler = (req) => req.stream ? { content: "Hi! <<cite:>>" } : null;
  let last = 200;
  for (let i = 0; i < 31 && last !== 429; i++) { const r = await postStream(`/api/twin/public/${twin.slug}/chat`, { messages: [userMsg("hello")] }, { "x-visitor-key": "rate-limit-visitor-key-1" }); last = r.status; await r.text(); }
  assert.equal(last, 429);
  mock.handler = null;
});

test("preview chat: draft owner only, nothing logged, teach-it creates an owner fact", async () => {
  const { c, twin } = await builtTwin();
  mock.handler = (req) => req.stream ? { content: "I don't know that one yet, so I won't guess.\n<<unanswered>>" } : null;
  const res = await postStream("/api/twin/me/preview/chat", { messages: [userMsg("Are you open to relocating?")] }, { cookie: c.cookie });
  const ev = await sseEvents(res);
  assert.equal(ev.find((e) => e.type === "data-twin-check").data.answered, false);
  assert.equal(get<any>("SELECT COUNT(*) n FROM twin_conversations WHERE twin_id=?", twin.id).n, 0);
  assert.equal((await c.get("/api/twin/me/questions")).questions.length, 0);
  const { fact } = await c.post("/api/twin/me/facts", { statement: "Yes — I'm open to relocating for the right role.", visibility: "public", question: "Are you open to relocating?" });
  assert.equal(fact.origin, "owner"); assert.equal(fact.added, true); assert.equal(fact.question, "Are you open to relocating?");
  assert.equal((await client().req("POST", "/api/twin/me/preview/chat", { messages: [userMsg("hi")] })).status, 401);
  mock.handler = null;
});

test("facts and inbox lifecycle: answer, dismiss, edit, remove", async () => {
  const { c, twin } = await builtTwin();
  await c.post("/api/twin/me/publish");
  mock.handler = (req) => req.stream ? { content: "<<unanswered>>" } : null;
  for (const q of ["Do you speak German?", "What's your favourite database?"]) await postStream(`/api/twin/public/${twin.slug}/chat`, { messages: [userMsg(q)] }, { "x-visitor-key": "inbox-visitor-key-0001" }).then(sseEvents);
  mock.handler = null;
  const qs = (await c.get("/api/twin/me/questions")).questions;
  assert.equal(qs.length, 2);
  const ans = await c.post(`/api/twin/me/questions/${qs[0].id}/answer`, { text: "Yes, conversational German.", visibility: "public" });
  assert.equal(ans.fact.question, qs[0].question); assert.equal(ans.fact.category, "answer");
  await c.post(`/api/twin/me/questions/${qs[1].id}/dismiss`);
  assert.equal((await c.get("/api/twin/me/questions/count")).count, 0);
  const edit = await c.patch(`/api/twin/me/facts/${ans.fact.id}`, { statement: "Yes, I speak conversational German." });
  assert.equal(edit.fact.statement, "Yes, I speak conversational German.");
  assert.equal(typeof edit.introduction_updated, "boolean");
  await c.del(`/api/twin/me/facts/${ans.fact.id}`);
  assert.equal((await c.req("PATCH", `/api/twin/me/facts/${ans.fact.id}`, { statement: "x" })).status, 404);
  const other = await signedIn();
  assert.equal((await other.c.req("DELETE", `/api/twin/me/facts/${edit.fact.id}`)).status, 404);
});

test("stories: start, answer (facts + follow-up), skip into inbox, finish, overview", async () => {
  const { c } = await builtTwin();
  const { stories } = await c.get("/api/twin/me/stories");
  assert.equal(stories.career.label, "Your career story");
  const role = stories.entries.find((e: any) => e.section === "work-experience");
  assert.match(role.label, /^Senior Backend Engineer · Northwind · 2021/);
  mock.handler = (req) => {
    const s = JSON.stringify(req.messages);
    if (s.includes("plan a short recruiter-style interview")) return { content: JSON.stringify({ questions: [{ question: "What was the summarizer for?", example: "It was for [team].", topic: "situation" }, { question: "What did you do?", example: "I [action].", topic: "action" }, { question: "What came of it?", example: "[result]", topic: "result" }] }) };
    if (s.includes("Extract what an AI twin can repeat")) return { content: JSON.stringify({ facts: [{ statement: "Our legal team spent two hours on every contract.", category: "impact" }], follow_up: s.includes("summarizer for?") ? "How many contracts a week?" : "" }) };
    return null;
  };
  let { interview } = await c.post("/api/twin/story/start", { target: role.target });
  assert.equal(interview.question.question, "What was the summarizer for?");
  assert.deepEqual(interview.progress, { done: 0, target: 3 });
  const again = await c.post("/api/twin/story/start", { target: role.target });
  assert.equal(again.interview.interview_id, interview.interview_id);
  ({ interview } = await c.post(`/api/twin/interview/${interview.interview_id}/answer`, { question_id: interview.question.id, text: "It was for our legal team, who read long contracts." }));
  assert.equal(interview.new_fact_ids.length, 1);
  assert.equal(interview.question.is_follow_up, true);
  assert.equal((await c.req("POST", `/api/twin/interview/${interview.interview_id}/skip`, { question_id: "wrong" })).status, 409);
  ({ interview } = await c.post(`/api/twin/interview/${interview.interview_id}/answer`, { question_id: interview.question.id, text: "About forty a week, every week." }));
  assert.equal(interview.question.question, "What did you do?");
  assert.deepEqual(interview.progress, { done: 1, target: 3 });
  ({ interview } = await c.post(`/api/twin/interview/${interview.interview_id}/skip`, { question_id: interview.question.id }));
  assert.equal(interview.question.question, "What came of it?");
  ({ interview } = await c.post(`/api/twin/interview/${interview.interview_id}/answer`, { question_id: interview.question.id, text: "Review dropped to about 15 minutes per contract." }));
  assert.equal(interview.can_finish, true); assert.equal(interview.question, null);
  assert.equal((await c.get("/api/twin/interview/current")).interview.can_finish, true);
  const fin = await c.post(`/api/twin/interview/${interview.interview_id}/finish`);
  assert.equal(fin.reveal.learned, true);
  assert.ok(fin.reveal.facts.every((f: any) => f.origin === "interview" && typeof f.step === "number"));
  const iq = (await c.get("/api/twin/me/interview-questions")).questions;
  assert.equal(iq.length, 1); assert.equal(iq[0].question, "What did you do?");
  assert.equal((await c.get("/api/twin/me/questions/count")).count, 1);
  await c.post(`/api/twin/me/interview-questions/${iq[0].id}/answer`, { text: "I split each file into chunks and merged the summaries.", visibility: "public" });
  const after = (await c.get("/api/twin/me/stories")).stories.entries.find((e: any) => e.target === role.target);
  assert.equal(after.stories, 1); assert.ok(after.facts >= 3); assert.equal(after.in_progress, false);
  const career = await c.post("/api/twin/story/start", { target: "career" });
  assert.equal(career.interview.progress.target, 4);
  mock.handler = null;
});

test("persona, instructions suggest/generate, notifications, profile rebuild hook", async () => {
  const { c, userId, twin } = await builtTwin();
  const p = { ...twin.persona, tone: "professional", length: "concise", sections: [{ id: "a1", title: "When asked about salary", rules: ["Never give a number.", ""] }] };
  const saved = await c.patch("/api/twin/me/persona", p);
  assert.equal(saved.twin.persona.tone, "professional");
  assert.deepEqual(saved.twin.persona.sections[0].rules, ["Never give a number."]);
  const over = await c.req("PATCH", "/api/twin/me/persona", { ...p, sections: [{ id: "b", title: "x", rules: Array.from({ length: 11 }, () => "y".repeat(1990)) }] });
  assert.equal(over.status, 400);
  mock.handler = (req) => JSON.stringify(req.messages).includes("Existing rules") ? { content: JSON.stringify({ rules: ["Never give a number.", "Say pay is something to discuss on a call."] }) } : null;
  const sug = await c.post("/api/twin/me/instructions/suggest", { title: "When asked about salary", rules: ["Never give a number."] });
  assert.deepEqual(sug.rules, ["Say pay is something to discuss on a call."]);
  mock.handler = null;
  const gen = await c.post("/api/twin/me/instructions/generate", { prompt: "warmer", sections: [] });
  assert.ok(Array.isArray(gen.sections) && gen.sections.every((s: any) => s.id && s.title));
  assert.deepEqual(await c.get("/api/twin/me/notifications"), { notifications: { inbox: true } });
  assert.deepEqual(await c.patch("/api/twin/me/notifications", { inbox: false }), { notifications: { inbox: false } });
  // Profile save → background rebuild re-learns the resume, keeps status.
  const { rebuildTwinFromProfile } = await import("../server/areas/twin/public.ts");
  const doc = structuredClone(PROFILE); doc.data["user-profile-work-experience-company-name_0"] = "Contoso";
  saveProfile(userId, doc);
  const res = await rebuildTwinFromProfile(userId);
  assert.equal(res!.status, "ready");
  const me = (await c.get("/api/twin/me")).twin;
  assert.equal(me.updating, false);
  assert.ok((await c.get("/api/twin/me/stories")).stories.entries.some((e: any) => /Contoso/.test(e.label)));
  // The profile page hook publishes a twin that was never published.
  const s2 = await signedIn(); saveProfile(s2.userId, structuredClone(PROFILE));
  const hook = await s2.c.post("/api/twin/profile-saved");
  assert.equal(hook.queued, true);
  for (const j of all<any>("SELECT id FROM jobs WHERE type='twin.rebuild' AND user_id=?", s2.userId)) await waitForJob(j.id, 20_000);
  assert.equal((await s2.c.get("/api/twin/me")).twin.status, "published");
});
