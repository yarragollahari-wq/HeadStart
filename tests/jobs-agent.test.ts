import { app, mock, client, signedIn } from "./helpers.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { board, gh } from "./jobs-helpers.ts";
import { resolveFilters, applyFilters, showJobs, explainJob, roleAvailability, savePreferences, ApplyFiltersSchema, suggestions, type TurnState } from "../server/areas/jobs/agent.ts";
import { getSettings, settingsToQuery } from "../server/areas/jobs/settings.ts";
import { DEFAULT_QUERY, normalizeQuery } from "../server/areas/jobs/query.ts";
void app; void client;

const ML = "<h3>Requirements</h3><ul><li>PyTorch, Python and LLMs</li><li>3+ years of experience</li></ul>";
async function setup() {
  await board("agentco", [
    gh(1, "Senior Machine Learning Engineer", "Berlin, Germany", ML, { postedDaysAgo: 1, pay: [140000, 180000] }),
    gh(2, "Machine Learning Engineer", "Remote - US", ML, { postedDaysAgo: 3 }),
    gh(3, "Frontend Engineer", "London, United Kingdom", "<p>React and TypeScript</p>", { postedDaysAgo: 2 }),
  ], { name: "AgentCo", domain: "agentco.example", industry: "ai" });
  const { c, userId } = await signedIn();
  await c.put("/api/job-autopilot/settings", { onboarding_step: "done", profile_skills: ["Python", "PyTorch"], filters: { role: ["01-01-01"] } });
  return { c, userId };
}

test("resolveFilters: catalog ids, live places only, companies, industries, pay", async () => {
  await setup();
  const r = resolveFilters({ roles: ["ml engineer", "frontend"], places: ["Berlin", "Atlantis"], companies: ["agentco", "nobody"], industries: ["artificial intelligence"], pay: "120k" });
  assert.ok(r.roles[0]!.roles.some((x) => x.id === "02-02-01"));
  assert.ok(r.roles[1]!.groups.length + r.roles[1]!.roles.length > 0);
  assert.deepEqual(r.locations[0]!.locations.map((l) => l.token), ["berlin-de"]);
  assert.deepEqual(r.locations[1]!.locations, [], "no live jobs there");
  assert.deepEqual(r.companies[0]!.companies, ["AgentCo"]); assert.deepEqual(r.companies[1]!.companies, []);
  assert.deepEqual(r.industries[0]!.industries, ["ai"]);
  assert.equal(r.salary.annual_usd_minor, 12_000_000); assert.equal(r.salary.interval, "year");
  assert.equal(resolveFilters({ pay: "$60/hr" }).salary.annual_usd_minor, 6000 * 2080);
});

test("applyFilters: changes, buckets, role floor, clear; schema matches the spec", async () => {
  const { userId } = await setup();
  const st: TurnState = { userId, query: settingsToQuery(getSettings(userId)) };
  const r = applyFilters(st, { role: ["02-02-01"], location: ["berlin-de"], seniority: ["senior"], max_age_days: 7 });
  assert.equal(r.bucket, "few"); assert.ok(r.total >= 1);
  assert.deepEqual(r.changes.map((x) => x.dim).sort(), ["location", "max_age_days", "role", "seniority"].sort());
  assert.deepEqual(st.query.role, ["02-02-01"]);
  const floor = applyFilters(st, { clear: ["role", "role_family_group"] });
  assert.equal(floor.kept_roles, true); assert.deepEqual(st.query.role, ["02-02-01"], "never leave the user with no role");
  const none = applyFilters(st, { q: "cobol mainframe" });
  assert.equal(none.bucket, "none");
  applyFilters(st, { q: "", clear: ["seniority", "location"] });
  assert.deepEqual(st.query.seniority, []); assert.deepEqual(st.query.location, []);
  const shown = showJobs(st, {});
  assert.ok(shown.jobs.length >= 2 && shown.jobs.length <= 3);
  assert.ok("match_exact" in shown.jobs[0]!);
  const ex = explainJob(st, { job_id: shown.jobs[0]!.job_id });
  assert.equal(ex.ok, true); assert.ok(ex.why!.factors.length >= 4);
  const ra = roleAvailability(st, {});
  assert.ok(ra.groups[0]!.roles.some((x) => x.id === "02-02-01" && x.count >= 2 && x.selected));
  // The parameter schema validates the shapes from the spec.
  assert.ok(!ApplyFiltersSchema.safeParse({ role: ["1-2-3"] }).success);
  assert.ok(!ApplyFiltersSchema.safeParse({ max_age_days: 91 }).success);
  assert.ok(ApplyFiltersSchema.safeParse({ remote: [], education_max: null, require_stated: ["salary"], sort: "newest" }).success);
  // savePreferences writes the diff into settings.filters.
  const saved = savePreferences(st);
  assert.equal(saved.ok, true);
  assert.deepEqual(getSettings(userId).filters.role, ["02-02-01"]);
  assert.equal(savePreferences(st).ok, false, "nothing left to save");
  const sug = suggestions(userId);
  assert.equal(sug.suggestions.length, 3); assert.equal(sug.personalised, true);
});

test("agent chat: streams tool calls, updates the board query, persists the conversation", async () => {
  const { c } = await setup();
  let step = 0;
  mock.handler = (r) => {
    if (!r.tools?.some((t: any) => t.function.name === "applyFilters")) return null;
    const sys = r.messages[0].content as string;
    assert.ok(sys.includes("02-02-01 Machine Learning Engineer"), "the catalog is in the system prompt");
    step++;
    if (step === 1) return { tool_calls: [{ name: "resolveFilters", arguments: { roles: ["ml engineer"], places: ["Berlin"] } }] };
    if (step === 2) return { tool_calls: [{ name: "applyFilters", arguments: { role: ["02-02-01"], location: ["berlin-de"] } }] };
    if (step === 3) return { tool_calls: [{ name: "showJobs", arguments: {} }] };
    return { content: "Set the board to ML engineer roles in Berlin." };
  };
  const res = await app.request("/api/job-autopilot/agent/chat", { method: "POST", headers: { cookie: c.cookie, "content-type": "application/json" }, body: JSON.stringify({ message: { role: "user", parts: [{ type: "text", text: "ML engineer jobs in Berlin" }] }, context: { jobsEntitled: true, jobSearchQuery: { ...DEFAULT_QUERY, role: ["01-01-01"] } } }) });
  assert.equal(res.status, 200);
  const events = (await res.text()).split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5)));
  const ends = events.filter((e) => e.type === "tool_end");
  assert.deepEqual(ends.map((e) => e.name), ["resolveFilters", "applyFilters", "showJobs"]);
  const applied = ends[1].result;
  assert.deepEqual(applied.query.role, ["02-02-01"]); assert.deepEqual(applied.query.location, ["berlin-de"]);
  assert.ok(applied.changes.some((x: any) => x.dim === "role" && x.from[0] === "01-01-01"));
  assert.equal(ends[2].result.jobs[0].title, "Senior Machine Learning Engineer");
  const done = events.find((e) => e.type === "done");
  assert.ok(done.message.parts.some((p: any) => p.type === "tool-applyFilters" && p.state === "output-available"));
  const chats = await c.get("/api/job-autopilot/agent/chats?page=0&page_size=40");
  assert.equal(chats.chats.length, 1); assert.equal(chats.chats[0].title, "ML engineer jobs in Berlin");
  const msgs = await c.get(`/api/job-autopilot/agent/chats/${done.chatId}/messages?limit=100`);
  assert.equal(msgs.messages.length, 2);
  await c.patch(`/api/job-autopilot/agent/chats/${done.chatId}`, { title: "ML · Berlin", auto: true });
  await c.del(`/api/job-autopilot/agent/chats/${done.chatId}`);
  assert.equal((await c.get("/api/job-autopilot/agent/chats")).chats.length, 0);
  mock.handler = null;
  void normalizeQuery;
});
