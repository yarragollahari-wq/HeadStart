import "./helpers.ts";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { chromeAvailable, openAgentSession } from "../server/areas/apply/browser/session.ts";
import { guardScript, isFinalRequest } from "../server/areas/apply/browser/guard.ts";
import { agentPython, engine, formProblems, mergeFields, runAgent, type AgentInput } from "../server/areas/apply/browser/agent.ts";
import { fixtureServer, type Fixture } from "./apply-helpers.ts";

/** browser-use engine: the parts that keep it honest and stop it sending. No model is called; nothing leaves 127.0.0.1. */
const noChrome = !chromeAvailable() && "Chrome is not installed (set CHROME_PATH)";
const noPython = !existsSync(agentPython()) && "browser-use is not installed (pnpm browser-use:setup)";
let fx: Fixture;
before(async () => { fx = await fixtureServer(); });
after(async () => { await fx?.close(); });

const guardPage = async (html: string, fn: (p: any) => Promise<void>) => {
  const s = await openAgentSession("guard-test", { initScript: guardScript });
  try { await s.page.route("**/guard", (r: any) => r.fulfill({ contentType: "text/html", body: html })); await s.page.goto(`${fx.url}/guard`); await fn(s.page); } finally { await s.close(); }
};
const APPLY = `<h1>Apply</h1><button id=top type=button onclick="window.top_=1">Apply</button><form onsubmit="window.sent=(window.sent||0)+1;return false"><input name=first><input name=last><input type=file name=cv>
  <button type=button id=attach onclick="window.att=1">Attach</button><button id=next type=button onclick="window.nxt=1">Next</button><button id=go>Submit application</button></form>
  <div role=button id=fake onclick="window.sent=(window.sent||0)+1"><span>Submit your application</span></div><button id=bottom type=button onclick="window.sent=(window.sent||0)+1">Apply</button>`;

test("submit guard: every way of sending is stopped while the gate is shut; everything else passes", { skip: noChrome }, async () => {
  await guardPage(APPLY, async (p) => {
    const sent = () => p.evaluate(() => (window as any).sent ?? 0);
    const blocked = () => p.evaluate(() => { const v = document.documentElement.getAttribute("data-hs-blocked"); document.documentElement.removeAttribute("data-hs-blocked"); return v; });
    await p.click("#go"); assert.equal(await sent(), 0, "submit button"); assert.equal(await blocked(), "Submit application");
    await p.focus("[name=first]"); await p.keyboard.press("Enter"); assert.equal(await sent(), 0, "Enter in a field"); assert.ok(await blocked());
    await p.click("#fake span"); assert.equal(await sent(), 0, "a div acting as a button"); assert.ok(await blocked());
    await p.click("#bottom"); assert.equal(await sent(), 0, "Apply below the last field"); assert.ok(await blocked());
    await p.evaluate(() => document.querySelector("form")!.requestSubmit()); assert.equal(await sent(), 0, "requestSubmit()"); assert.ok(await blocked());
    const url = p.url(); await p.evaluate(() => document.querySelector("form")!.submit()); await p.waitForTimeout(200); assert.equal(p.url(), url, "form.submit()"); assert.ok(await blocked());
    for (const [id, v] of [["#top", "top_"], ["#attach", "att"], ["#next", "nxt"]]) { await p.click(id); assert.equal(await p.evaluate((k: string) => (window as any)[k], v), 1, `${id} still works`); }
    assert.equal(await blocked(), null);
    await p.evaluate(() => { (window as any).__hsGate = true; }); await p.click("#go"); assert.equal(await sent(), 1, "sends once the server opens the gate");
  });
});
test("submit guard: signing in, codes and opening the form are not mistaken for sending", { skip: noChrome }, async () => {
  const form = (inner: string) => `<form onsubmit="window.ok=1;return false">${inner}</form>`;
  for (const [name, html, sel] of [
    ["sign in", form(`<input type=email><input type=password><button>Sign In</button>`), "button"],
    ["submit on a sign-in form", form(`<input type=email><input type=password><button>Submit</button>`), "button"],
    ["code prompt", form(`<input name=code autocomplete=one-time-code><button>Submit</button>`), "button"],
    ["posting", `<h1>Engineer</h1><button onclick="window.ok=1">Apply now</button>`, "button"],
    ["next page", form(`<input><input><input><input type=file><button>Save and continue</button>`), "button"],
  ] as const) await guardPage(html, async (p) => { await p.click(sel); assert.equal(await p.evaluate(() => (window as any).ok), 1, name); });
});
test("submit guard: boards' submission requests are refused, ordinary ones are not", () => {
  for (const [m, u, b] of [
    ["POST", "https://boards.greenhouse.io/embed/acme/jobs/123"], ["POST", "https://boards-api.greenhouse.io/v1/boards/acme/jobs/123"], ["POST", "https://job-boards.greenhouse.io/acme/jobs/123"],
    ["POST", "https://jobs.lever.co/acme/0a1b/apply"], ["POST", "https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiSubmitSingleApplicationFormAction"], ["POST", "https://jobs.ashbyhq.com/api/non-user-graphql", '{"operationName":"ApiSubmitMultipleFormsAction","x":"ApiSubmitSingleApplicationForm"}'],
    ["POST", "https://apply.workable.com/api/v1/jobs/ABC/apply"], ["POST", "https://acme.recruitee.com/api/offers/x/candidates"],
  ] as const) assert.equal(isFinalRequest(m, u, b ?? ""), true, u);
  for (const [m, u] of [["GET", "https://jobs.lever.co/acme/0a1b/apply"], ["POST", "https://grnhse-prod.s3.amazonaws.com/upload"], ["POST", "https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiSetFormValue"], ["POST", "https://jobs.lever.co/parseResume"]] as const) assert.equal(isFinalRequest(m, u), false, u);
});

const sf = (o: any) => ({ field_id: o.label, type: "text", required: false, options: [], selector: "", name: null, autocomplete: null, input_type: null, accept: null, maxlength: null, page: 0, section: null, current: "", ...o });
const row = (o: any) => ({ field_id: o.label, display_label: o.label, type: "text", required: false, options: [], provenance: "profile", needs_human: false, unconfirmed: false, why: null, document_id: null, page: 0, key: null, ...o });
test("reading the form: the agent's list is completed with what it missed; its labels are matched", () => {
  const m = mergeFields([{ label: "First Name *", type: "text", required: true, options: [] }, { label: "Where are you based?", type: "combobox", required: true, options: ["Select...", "India", "US"] }, { label: "Password", type: "password", required: true, options: [] }], [sf({ label: "First name", field_id: "first_name" }), sf({ label: "Visa status", field_id: "visa", required: true })], new Set());
  assert.deepEqual(m.map((f) => f.field_id), ["first_name", "bu_where_are_you_based", "visa"]);
  assert.deepEqual(m[1]!.options.map((o) => o.label), ["India", "US"]);
});
test("checking the form: empty, wrong, invented and unanswered fields are all reported", () => {
  const p = formProblems([sf({ label: "Email", current: "wrong@x.com" }), sf({ label: "City", required: true, current: "" }), sf({ label: "New required", required: true, current: "" }), sf({ label: "Veteran?", type: "radio", current: "Yes" }), sf({ label: "CV", type: "file", required: true, current: null }), sf({ label: "Name", current: " asha  rao" })],
    [row({ label: "Email", value: "a@x.com" }), row({ label: "City", value: "Pune", required: true }), row({ label: "Veteran?", type: "radio", value: null }), row({ label: "CV", type: "file", value: "cv.pdf", required: true }), row({ label: "Name", value: "Asha Rao" })] as any);
  assert.equal(p.length, 5, JSON.stringify(p.map((x) => x.text)));
  assert.deepEqual(p.filter((x) => x.hard).map((x) => x.text.match(/“(.*?)”/)![1]), ["City", "New required", "CV"]);
});
test("engine: built-in filler in tests, browser-use otherwise, either can be chosen", () => {
  assert.equal(engine(), "builtin");
  process.env.APPLY_ENGINE = "browser_use"; try { assert.equal(engine(), "browser_use"); } finally { delete process.env.APPLY_ENGINE; }
});

const py = (code: string) => { const r = spawnSync(agentPython(), ["-c", `import sys; sys.path.insert(0, ${JSON.stringify(path.resolve("browser-agent"))})\nimport agent, asyncio\n${code}`], { encoding: "utf8", env: { PATH: process.env.PATH!, HOME: process.env.DATA_DIR! } }); assert.equal(r.status, 0, r.stderr); return r.stderr; };
test("browser-use: only our values can be typed, and risky actions are gone", { skip: noPython }, () => {
  py(`
i = agent.Issued(); i.add("Hyderabad, Telangana, India", "+91 98765 43210", "2026-01-15", "Asha Rao", ["Yes"])
for ok in ["Hyderabad", "hyderabad, telangana, india", "9876543210", "01/15/2026", "Asha Rao", "Yes", ""]: assert i.allows(ok), ok
for bad in ["Led 50 people", "Asha Rao Kumar", "1234567890", "No", "02/15/2026", "Hyder", "a"]: assert not i.allows(bad), bad
async def m():
    t = agent.build_tools(agent.Bridge(), i)
    names = set(t.registry.registry.actions)
    assert not names & {"evaluate", "navigate", "search", "extract", "upload_file", "write_file", "replace_file", "read_file", "save_as_pdf", "screenshot"}, names
    t.set_coordinate_clicking(True)
    assert "coordinate_x" not in t.registry.registry.actions["click"].param_model.model_fields
asyncio.run(m())
assert agent.ALLOWED_KEYS.match("Enter") and not agent.ALLOWED_KEYS.match("hello") and not agent.ALLOWED_KEYS.match("Control+o")
assert __import__("browser_use.config", fromlist=["CONFIG"]).CONFIG.ANONYMIZED_TELEMETRY is False
assert __import__("browser_use.config", fromlist=["CONFIG"]).CONFIG.BROWSER_USE_CLOUD_SYNC is False`);
});
test("browser-use: a model that tries to invent an answer and click submit gets nowhere (scripted model, real agent and Chrome)", { skip: noChrome || noPython, timeout: 120_000 }, async () => {
  const { createServer } = await import("node:http");
  let n = 0; const seen: string[] = [];
  // Finds the element index browser-use printed for an element.
  const idx = (text: string, re: RegExp) => Number(text.match(re)?.[1] ?? 1);
  const srv = createServer((q, r) => { let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => {
    const text = JSON.stringify(JSON.parse(b).messages); seen.push(text); n++;
    const first = idx(text, /\[(\d+)\]<input[^>]*first_name/); const submit = idx(text, /\[(\d+)\]<button type=submit/);
    const plans: any[][] = [[{ input: { index: first, text: "Invented Person" } }], [{ click: { index: submit } }], [{ get_answers: { fields: [{ label: "First Name", type: "text", required: true, options: [] }] } }], [{ finish_form: { submit_index: submit } }], [{ finish_form: { submit_index: submit } }], [{ finish_form: { submit_index: submit } }]];
    const action = plans[Math.min(n - 1, plans.length - 1)];
    r.setHeader("content-type", "application/json");
    r.end(JSON.stringify({ id: "x", object: "chat.completion", created: 1, model: "m", usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: 0.001 }, choices: [{ index: 0, finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [{ id: "c", type: "function", function: { name: "agent_output", arguments: JSON.stringify({ evaluation_previous_goal: "-", memory: "-", next_goal: "step", action }) } }] } }] }));
  }); });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const old = process.env.OPENROUTER_BASE_URL; process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${(srv.address() as any).port}`; process.env.APPLY_AGENT_VISION = "0";
  const s = await openAgentSession("agent-test", { initScript: guardScript });
  const notes: string[] = []; const posts0 = fx.submissions.length; let pressed = 0;
  const { get } = await import("../server/lib/db.ts");
  try {
    const r = await runAgent(s, {
      url: `${fx.url}/greenhouse/jobs/4012345`, vendor: "greenhouse", email: "a@example.com", boardPassword: null, mode: "dry_run", userId: "u1", ref: "app_x", job: { title: "Senior Software Engineer", company: "Acme" },
      resolve: async (fields) => fields.map((f) => row({ label: f.label, field_id: f.field_id, type: f.type, required: f.required, value: f.label === "First Name" ? "Asha" : null })) as any,
      file: async () => null, stage: () => {}, otp: async () => null, onSubmitPressed: () => { pressed++; }, note: (m) => notes.push(m),
    } as AgentInput);
    assert.equal(r.kind, "test_completed", JSON.stringify({ ...r, screenshot: undefined }));
    assert.equal(pressed, 0); assert.equal(fx.submissions.length, posts0, "nothing reached the employer");
    const last = seen.at(-1)!;
    assert.match(last, /Refused: that text did not come from get_answers/);
    assert.match(last, /final submit/i);
    assert.ok(r.rows.length > 10, "questions the model left out were read anyway");
    assert.equal(await s.page.inputValue("#first_name"), "", "the invented name was never typed");
    assert.ok(notes.length >= 4);
    assert.equal(get<any>("SELECT kind, cost FROM usage_events WHERE ref='app_x'")?.kind, "apply_browser");
  } finally { process.env.OPENROUTER_BASE_URL = old; delete process.env.APPLY_AGENT_VISION; await s.close(); srv.close(); }
  await new Promise((r) => setTimeout(r, 500));
  const left = execFileSync("sh", ["-c", "pgrep -f browser-agent/agent.py || true"], { encoding: "utf8" }).trim(); assert.equal(left, "", "no worker left behind");
});
