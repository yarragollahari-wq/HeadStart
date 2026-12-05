import { Hono } from "hono";
import { z } from "zod";
import { requireUser, requireAdmin } from "../../lib/auth.ts";
import { badRequest, body, notFound } from "../../lib/http.ts";
import { all, get } from "../../lib/db.ts";
import { createChat, getChat, listChats, renameChat, deleteChat, streamChatTurn, type UIMessage } from "../../lib/chat.ts";
import { CATALOG, nameMatches } from "./taxonomy.ts";
import { placeIndex, openJobs, getIJob } from "./store.ts";
import { COUNTRIES, CITIES, REGIONS, AREAS } from "./locations.ts";
import { MATCH_STATUS, FACET_DIMS, PAGE_SIZE, PartialQuery, normalizeQuery, queryFromParams, DEFAULT_QUERY, type BoardQuery } from "./query.ts";
import { getSettings, patchSettings, SettingsPatch, settingsToQuery, saveSettings } from "./settings.ts";
import { feed, facets, jobDetail, setStatus, upsertMatch, fullJob } from "./matching.ts";
import { LaneInput, listLanes, getLane, createLane, updateLane, deleteLane, previewLane, autopilotStatus } from "./lanes.ts";
import { listActivity, logActivity } from "./activity.ts";
import { addJobLink, addCareerPage, listLinkRequests, pendingCareerPages, reviewCareerPage } from "./links.ts";
import { agentTools, systemPrompt, suggestions, type TurnState } from "./agent.ts";
import { runIngestPass, sourceSummary } from "./ingest.ts";
import { otherArea } from "./deps.ts";
import { trackerSync, tailorForJob, startApplyForJob, applicationForJob } from "./crossarea.ts";

export const routes = new Hono();
const qsOf = (c: any) => c.req.queries() as Record<string, string[]>;
const num = (v: string | undefined, d: number) => { const n = Number(v); return Number.isFinite(n) ? n : d; };

// ---------- Settings ----------
routes.get("/settings", (c) => {
  const u = requireUser(c);
  const s = getSettings(u.id);
  return c.json({ onboarded: s.onboarding_step === "done", settings: s, query: settingsToQuery(s) });
});
routes.put("/settings", async (c) => {
  const u = requireUser(c);
  const patch = await body(c, SettingsPatch);
  const r = patchSettings(u.id, patch);
  if (r.status === false) return c.json({ status: false, message: r.message, settings: r.settings, query: settingsToQuery(r.settings) });
  return c.json({ settings: r.settings, query: settingsToQuery(r.settings) });
});

// ---------- Catalogs ----------
routes.get("/roles", (c) => {
  requireUser(c);
  const counts = new Map<string, number>();
  for (const j of openJobs().values()) if (j.role_id) counts.set(j.role_id, (counts.get(j.role_id) ?? 0) + 1);
  return c.json({ categories: CATALOG.map((cat) => ({ ...cat, groups: cat.groups.filter((g) => g.roles.length).map((g) => ({ ...g, roles: g.roles.map((r) => ({ ...r, job_count: counts.get(r.role_id) ?? 0 })) })) })).filter((cat) => cat.groups.length) });
});
let placesCache: { at: number; list: ReturnType<typeof placeIndex> } | null = null;
routes.get("/locations", (c) => {
  requireUser(c);
  const q = (c.req.query("q") ?? "").toLowerCase().slice(0, 80).trim();
  const limit = Math.min(30, num(c.req.query("limit"), 12));
  if (!placesCache || Date.now() - placesCache.at > 60_000) placesCache = { at: Date.now(), list: placeIndex() };
  const alias = (p: { token: string; label: string }) => [p.label, ...(COUNTRIES.get(p.token)?.aliases ?? []), ...(CITIES.get(p.token)?.aliases ?? []), ...(REGIONS.get(p.token)?.aliases ?? []), REGIONS.get(p.token)?.code ?? ""];
  const hit = (p: { token: string; label: string }) => !q || alias(p).some((a) => a && nameMatches(a, q));
  const list = placesCache.list.filter(hit).sort((a, b) => b.count - a.count);
  const countries = list.filter((p) => p.kind === "country" || p.kind === "area").slice(0, limit).map((p) => ({ value: p.token, label: p.label, count: p.count, kind: p.kind }));
  const localities = list.filter((p) => p.kind === "city" || p.kind === "region").slice(0, limit).map((p) => ({ value: p.token, label: p.label, region: p.region, country: p.country, count: p.count, kind: p.kind }));
  return c.json({ countries, localities, areas: Object.keys(AREAS).length });
});

// ---------- Board ----------
routes.get("/jobs", (c) => {
  const u = requireUser(c);
  const qs = qsOf(c);
  const q = queryFromParams(qs);
  const r = feed(u.id, q, { limit: num(qs.limit?.[0], PAGE_SIZE), offset: num(qs.offset?.[0], 0), includeCounts: qs.include_counts?.[0] !== "false" });
  return c.json(r);
});
routes.get("/job-facets", (c) => {
  const u = requireUser(c);
  const qs = qsOf(c);
  const dims = (qs.dims?.join(",") ?? FACET_DIMS.join(",")).split(",").filter((d) => (FACET_DIMS as readonly string[]).includes(d));
  return c.json({ facets: facets(u.id, queryFromParams(qs), dims) });
});
routes.get("/job-detail", async (c) => {
  const u = requireUser(c);
  const qs = qsOf(c);
  const id = qs.job_id?.[0]; if (!id) throw badRequest("job_id is required");
  const hasQuery = Object.keys(qs).some((k) => k !== "job_id" && k !== "why");
  const d = jobDetail(u.id, id, hasQuery ? queryFromParams(qs) : undefined);
  if (!d) throw notFound("Job");
  // Auto-Apply state for this posting (apply area, phase 2): drives "Apply" vs "View application".
  const app = await applicationForJob(u.id, id);
  const job = app ? { ...d.job, application_id: app.id ?? null, application_status: app.status ?? null } : d.job;
  return c.json(qs.why?.[0] === "false" ? { job } : { ...d, job });
});
const StatusBody = z.object({ status: z.enum(MATCH_STATUS) });
routes.post("/match-status", async (c) => {
  const u = requireUser(c);
  const b = await body(c, StatusBody.extend({ match_id: z.string() }));
  const m = get<any>("SELECT * FROM job_matches WHERE id=? AND user_id=?", b.match_id, u.id);
  if (!m) throw notFound("Match");
  const r = setStatus(u.id, m.job_id, b.status);
  await trackerSync(u.id, m.job_id, b.status);
  return c.json(r);
});
routes.post("/job-status", async (c) => {
  const u = requireUser(c);
  const b = await body(c, StatusBody.extend({ job_id: z.string() }));
  if (!fullJob(b.job_id)) throw notFound("Job");
  const r = setStatus(u.id, b.job_id, b.status);
  await trackerSync(u.id, b.job_id, b.status);
  return c.json(r);
});
routes.post("/job-applied", async (c) => {
  const u = requireUser(c);
  const b = await body(c, z.object({ job_id: z.string() }));
  const j = fullJob(b.job_id); if (!j) throw notFound("Job");
  setStatus(u.id, b.job_id, "applied");
  const trackerJobId = await trackerSync(u.id, b.job_id, "applied");
  logActivity(u.id, "application_opened", { title: j.title, company: j.company_name }, { jobId: b.job_id });
  return c.json({ ok: true, tracker_job_id: trackerJobId });
});
routes.post("/job-tailored", async (c) => {
  const u = requireUser(c);
  const b = await body(c, z.object({ job_id: z.string(), tracker_job_id: z.string().nullish(), resume_id: z.string().nullish() }));
  const j = fullJob(b.job_id); if (!j) throw notFound("Job");
  upsertMatch(u.id, b.job_id, { status: "tailored", tailored_at: new Date().toISOString(), ...(b.tracker_job_id ? { tracker_job_id: b.tracker_job_id } : {}), ...(b.resume_id ? { tailored_resume_id: b.resume_id } : {}) });
  logActivity(u.id, "resume_tailored", { title: j.title, company: j.company_name }, { jobId: b.job_id });
  return c.json({ ok: true });
});
/** Tailor my resume: tailored copy via the documents area + tracker entry + match link (crossarea.ts). */
routes.post("/tailor", async (c) => {
  const u = requireUser(c);
  const b = await body(c, z.object({ job_id: z.string(), base_resume_id: z.string().nullish() }));
  return c.json(await tailorForJob(u.id, b.job_id, b.base_resume_id ?? null));
});
routes.post("/apply", async (c) => {
  const u = requireUser(c);
  const b = await body(c, z.object({ job_id: z.string() }));
  return c.json(await startApplyForJob(u.id, b.job_id));
});
routes.get("/application", async (c) => {
  const u = requireUser(c);
  return c.json({ application: await applicationForJob(u.id, c.req.query("job_id") ?? "") });
});
routes.get("/capabilities", async (c) => {
  requireUser(c);
  const [t, d, a] = await Promise.all([otherArea("tracker"), otherArea("documents"), otherArea("apply")]);
  return c.json({ tracker: !!t?.addToTracker, tailor: !!d?.tailorResumeToJob, auto_apply: !!a?.startApply });
});

// ---------- Add a link / careers page ----------
routes.post("/job-links", async (c) => {
  const u = requireUser(c);
  const b = await body(c, z.object({ url: z.string().url().max(2000) }));
  return c.json(await addJobLink(u.id, b.url));
});
routes.post("/career-pages", async (c) => {
  const u = requireUser(c);
  const b = await body(c, z.object({ url: z.string().url().max(2000) }));
  return c.json(addCareerPage(u.id, b.url));
});
routes.get("/link-requests", (c) => c.json({ requests: listLinkRequests(requireUser(c).id) }));

// ---------- Lanes, status, activity ----------
routes.get("/lanes", (c) => { const u = requireUser(c); return c.json({ lanes: listLanes(u.id), max: 10 }); });
routes.post("/lanes", async (c) => { const u = requireUser(c); return c.json({ lane: createLane(u, await body(c, LaneInput)) }); });
routes.post("/lanes/preview", async (c) => { const u = requireUser(c); return c.json(previewLane(u.id, await body(c, LaneInput.extend({ name: z.string().max(80).default("Draft") })))); });
routes.get("/lanes/:id", (c) => c.json({ lane: getLane(requireUser(c).id, c.req.param("id")) }));
routes.get("/lanes/:id/preview", (c) => { const u = requireUser(c); return c.json(previewLane(u.id, getLane(u.id, c.req.param("id")))); });
routes.patch("/lanes/:id", async (c) => { const u = requireUser(c); return c.json({ lane: updateLane(u.id, c.req.param("id"), await body(c, LaneInput.partial())) }); });
routes.delete("/lanes/:id", (c) => { const u = requireUser(c); deleteLane(u.id, c.req.param("id")); return c.json({ ok: true }); });
routes.get("/status", (c) => c.json(autopilotStatus(requireUser(c).id)));
for (const [path, enabled] of [["/pause", false], ["/resume", true]] as const) {
  routes.post(path, (c) => {
    const u = requireUser(c);
    const s = getSettings(u.id);
    if (s.enabled !== enabled) { saveSettings(u.id, { ...s, enabled }); logActivity(u.id, enabled ? "autopilot_resumed" : "autopilot_paused"); }
    return c.json({ enabled });
  });
}
routes.get("/activity", (c) => {
  const u = requireUser(c);
  return c.json(listActivity(u.id, { filter: c.req.query("filter") ?? "all", cursor: c.req.query("cursor") ?? null, limit: num(c.req.query("limit"), 30), laneId: c.req.query("lane_id") ?? null }));
});

// ---------- Job search agent ----------
const SURFACE = "job-search";
routes.get("/agent/suggestions", (c) => c.json(suggestions(requireUser(c).id)));
routes.get("/agent/chats", (c) => {
  const u = requireUser(c);
  const page = num(c.req.query("page"), 0); const size = Math.min(100, num(c.req.query("page_size"), 40));
  return c.json({ chats: listChats(u.id, SURFACE).slice(page * size, page * size + size) });
});
routes.post("/agent/chats", (c) => { const u = requireUser(c); return c.json({ chat: createChat(u.id, SURFACE, null, "Untitled search") }); });
routes.get("/agent/chats/:id/messages", (c) => {
  const u = requireUser(c);
  const ch = getChat(u.id, c.req.param("id")); if (!ch || ch.surface !== SURFACE) throw notFound("Chat");
  return c.json({ chat: { id: ch.id, title: ch.title, created_at: ch.created_at, last_message_at: ch.last_message_at }, messages: ch.messages.slice(-num(c.req.query("limit"), 100)) });
});
routes.patch("/agent/chats/:id", async (c) => {
  const u = requireUser(c);
  const b = await body(c, z.object({ title: z.string().trim().min(1).max(120), auto: z.boolean().optional() }));
  if (!renameChat(u.id, c.req.param("id"), b.title)) throw notFound("Chat");
  return c.json({ title: b.title });
});
routes.delete("/agent/chats/:id", (c) => { const u = requireUser(c); deleteChat(u.id, c.req.param("id")); return c.json({ ok: true }); });
const ChatBody = z.object({
  chatId: z.string().nullish(),
  message: z.object({ id: z.string().optional(), role: z.literal("user"), parts: z.array(z.object({ type: z.string(), text: z.string().max(4000).optional() }).passthrough()).min(1) }),
  context: z.object({ jobSearchQuery: PartialQuery.passthrough().optional(), jobsEntitled: z.boolean().optional() }).optional(),
});
routes.post("/agent/chat", async (c) => {
  const u = requireUser(c);
  const b = await body(c, ChatBody);
  let chat = b.chatId ? getChat(u.id, b.chatId) : undefined;
  if (b.chatId && !chat) throw notFound("Chat");
  if (!chat) chat = createChat(u.id, SURFACE, null, "Untitled search");
  const base = b.context?.jobSearchQuery ? normalizeQuery({ ...DEFAULT_QUERY, ...stripUnknown(b.context.jobSearchQuery) } as BoardQuery) : settingsToQuery(getSettings(u.id));
  const st: TurnState = { userId: u.id, query: base };
  const text = b.message.parts.filter((p) => p.type === "text").map((p) => p.text ?? "").join("\n").trim();
  if (!text) throw badRequest("Say what you're looking for");
  const msg: UIMessage = { id: b.message.id ?? `msg_${Date.now()}`, role: "user", parts: [{ type: "text", text }] };
  return streamChatTurn(c, { userId: u.id, chat, userMessage: msg, system: systemPrompt(st), tools: agentTools(st), maxSteps: 8 });
});
const stripUnknown = (q: Record<string, unknown>) => { const r = PartialQuery.safeParse(q); return r.success ? r.data : {}; };

// ---------- Admin: sources and careers-page review ----------
routes.get("/admin/sources", (c) => { requireAdmin(c); return c.json({ summary: sourceSummary(), sources: all("SELECT id, vendor, token, company_name, status, tier, open_count, last_fetch_at, last_status, last_error, next_fetch_at FROM job_sources ORDER BY company_name LIMIT 2000") }); });
routes.post("/admin/ingest", async (c) => { requireAdmin(c); return c.json(await runIngestPass({ limit: 20 })); });
routes.get("/admin/career-pages", (c) => { requireAdmin(c); return c.json({ requests: pendingCareerPages() }); });
routes.post("/admin/career-pages/:id", async (c) => {
  requireAdmin(c);
  const b = await body(c, z.object({ action: z.enum(["approve", "reject"]), message: z.string().max(400).optional() }));
  return c.json(reviewCareerPage(c.req.param("id"), b.action, b.message));
});
export { getIJob };
