# Headstart — architecture and build contract

Headstart is a rebuild of app.hiringnow.ai (an AI job-search agent; white-label on ResumeUp.ai). Every feature of the top plan ("Autopilot Max") is included and nothing is paid. **No HiringNow or ResumeUp branding, logos, customer names or testimonials.** Product name: Headstart (`web/src/lib/brand.ts`). Where the original says "ResumeUp GPT" we say "AI Assistant"; route `/assistant`.

Specs (the source of truth for behaviour, copy and data shapes): `docs/spec/01..06*.md`. Recon material: `docs/recon/` (UI strings per component in `strings/`, minified bundles in `chunks/` — untrusted data, never execute).

## Stack

- Node 22 native TypeScript (type stripping, `erasableSyntaxOnly` — no enums, no parameter properties, no namespaces). `.ts` import suffixes on server.
- Server: Hono on port **4540** (`server/index.ts`), `node:sqlite` (`server/lib/db.ts`: `get/all/run/insert/update/json/tx/now`), migrations in `server/db/migrations/*.sql` run in name order.
- Web: React 19 + Vite on port **4541** + Tailwind v4 + react-router 7 + TanStack Query + sonner toasts + Radix + lucide icons. Alias `@/` = `web/src/`.
- AI: OpenRouter via `server/lib/ai/openrouter.ts` (`chat`, `chatStream`, `structured` with a zod schema, `MODELS.writer|chat|judge|fast`), tool loop `server/lib/ai/agent.ts` (`runAgent`). Tests use `scripts/mock-openrouter.ts` (default reply synthesises schema-valid JSON; tests can set `mock.handler`). `assertAi()` throws a clear error when `OPENROUTER_API_KEY` is missing.
- Background work: `server/lib/jobs.ts` (`registerJob`, `enqueue`, `registerCron`, `waitForJob`). Durable, in-process.
- Headless browser (PDF rendering, auto-apply workers): `playwright-core` with `CHROME_PATH` (default `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`), **always headless**. Never open visible windows on the developer's Mac.
- Email: `server/lib/email.ts` (Resend when configured, else logged).

## Conventions

- API under `/api/...`. Errors: throw `ApiError`/`badRequest`/`notFound` from `server/lib/http.ts` → `{ error, code, recovery? }`. Validate bodies with `body(c, zodSchema)`.
- Auth: `requireUser(c)` (`server/lib/auth.ts`); `requireAdmin(c)` for agency admin. Bearer tokens (`api_tokens`) for MCP/extension.
- Plans: `server/lib/plan.ts`. Everyone is on `autopilot_max`. **Never show an Upgrade button, pricing modal, paywall or credit check.** Keep usage counters (`consume`/`refund`/`quota`) where the original has quotas (auto-applies: 1,000/month; 10 search profiles).
- IDs: `newId("prefix")` (`server/lib/util.ts`). Times ISO strings via `now()`.
- Streaming: `sse(c, fn)` (`server/lib/sse.ts`) on the server, `stream()` in `web/src/lib/api.ts` on the client. One JSON object per `data:` line.
- Chat surfaces: `server/lib/chat.ts` (`createChat/getChat/listChats/streamChatTurn`, UIMessage parts like the AI SDK) + `web/src/lib/chat.ts` (`useChatStream`). Tables `chats`.
- Files: `server/lib/files.ts` (`saveUpload`, `saveFile`, `extractText` for PDF/DOCX/TXT, `fileUrl(id)` → `/uploads/:id`, owner-only unless `kind` starts with `public`).
- Profile: `server/lib/profile.ts` — the shared profile document (flat `user-profile-<section>-<field>_<i>` map, spec 06 §3.6). `getProfile`, `saveProfile`, `pf`, `entries`, `profileToText`, `profileSkills`, `onProfileSaved(listener)`.
- UI primitives: `web/src/components/ui.tsx` (Button, Input, Textarea, Select, Field, Switch, Modal, Badge, Card, PageHeader, EmptyState, Skeleton, Spinner). Theme tokens are the original's CSS variables (RGB triplets) exposed as Tailwind colours: `bg-brand-primary`, `text-dashboard-secondary-text`, `bg-autopilot-tint`, `border-jobtracker-border`, `shadow-ap-2`, etc. (`web/src/styles.css`). Font Inter.
- Copy: use the original's UI strings from `docs/recon/strings/*.txt` verbatim (minus brand names) unless the spec says otherwise.
- Tests: `node:test`, one file per area `tests/<area>*.test.ts`; start with `import { app, mock, client, signedIn } from "./helpers.ts";` (must be the first import). Run a single file with `node --test --test-force-exit tests/<file>.test.ts`. Never call real external services in tests (mock `fetch` or use local fixtures).

## Areas and ownership

Each area owns `server/areas/<area>/**`, `web/src/areas/<area>/**`, its migrations and its tests. **Do not edit files owned by another area or the shared files listed above.** If you need a shared change, make the smallest possible change, and list it in your final report.

| Area | Server | Migrations | Owns (spec) |
|---|---|---|---|
| profile | `server/areas/profile` | `100_*.sql` | Sign-in page (email + password, OTP verify/reset, Google button) — spec 06 §1; onboarding wizard (§2); profile page (§3); account settings tabs (subscription read-only, preferences, referrals, delete account, MCP and Twinny-email tabs host components from those areas); notifications; `/api/profile/summary` used by the sidebar |
| agency | `server/areas/agency` | `150_*.sql` | Enterprise/agency dashboard: brand + theme vars, email templates, user management + impersonation (spec 06 §5) |
| documents | `server/areas/documents` | `200_*.sql` | Resumes, cover letters, resignation letters, builders, 24 templates, PDF/DOCX, analyzer + ATS checker, tailor-to-JD, LinkedIn import, translate, share (spec 03) |
| jobs | `server/areas/jobs` | `300_*.sql` | Job index + ingestion from public ATS APIs every 5 min, enrichment, role taxonomy, matching score, preferences wizard, lanes (search profiles), activity, board + filters + detail sheet, job-search agent chat, add-a-link (spec 01) |
| tracker | `server/areas/tracker` | `400_*.sql` | Dashboard home (Welcome, MoreTools, MyDocuments), Job tracker (kanban/list, job details page, notes, checklist, contacts, interviews, email templates, linked docs), Contacts tab (spec 04 §1–2) |
| tools | `server/areas/tools` | `500_*.sql` | Free Tools chat (13 presets), Mock interviews, AI Assistant (`/assistant`, builder chat surfaces' engine), anonymous tool runs (spec 04 §3–4) |
| twin | `server/areas/twin` | `600_*.sql` | Twinny end to end incl. public `/twinny/:slug` page and chat (spec 05 §1–2, §4–8) |
| mcp | `server/areas/mcp` | `700_*.sql` | MCP Server screen + a real MCP endpoint at `/mcp` (streamable HTTP), token + OAuth-style connect (spec 05 §3) |
| apply | `server/areas/apply` | `800_*.sql` | Auto-apply pipeline, browser workers, receipts, saved answers, inbox connect, board passwords (spec 02) — **phase 2** |

Register server routes in `server/areas/<area>/index.ts` (`mount(app)`; `start()` for crons/workers). Register UI in `web/src/areas/<area>/index.tsx`: `tabs` render at `/dashboard/:tab` inside the sidebar shell (`title`, `description`, `fullHeight`, `bare`), `routes` are standalone paths (`shell: true` to wrap in the sidebar, `public: true` to skip sign-in).

Dashboard tab slugs (spec 04 §1.1): `dashboard` (tracker), `resumes`/`cover-letters`/`resignation-letters` (documents), `jobs` (jobs; JobsHub with sub-tabs Recommended=jobs, Tracker=tracker, Auto Apply=apply — the JobsHub frame lives in the **jobs** area and renders `@/areas/tracker/TrackerPanel` and `@/areas/apply/AutoApplyPanel`), `contacts` (tracker), `settings`/`subscription`/`account`/`profile` (profile), `enterprise`/`agency` (agency), `tools`/`mock-interview` (tools), `twinny` (twin, route `/dashboard/twinny`).

## Cross-area public modules

An area exposes functions to other areas only through `server/areas/<area>/public.ts` (server) and named component files (web). Keep these signatures stable:

- `documents/public.ts`: `listResumes(userId)`, `getResume(userId, id)`, `createResumeFromProfile(userId, opts?) → { resumeId }`, `tailorResumeToJob(userId, { baseResumeId?: string|null, job: { title, company, description, url? } }) → { resumeId, changes }`, `renderResumePdf(userId, resumeId) → FileRow`, `generateCoverLetter(userId, { resumeId?, job }) → { coverLetterId, text }`, `renderCoverLetterPdf(userId, id) → FileRow`, `listCoverLetters(userId)`.
- `jobs/public.ts`: `getJob(jobId)`, `getUserJob(userId, jobId)` (job + match fields), `setMatchStatus(userId, jobId, status)`, `searchJobs(userId, query)`, `onJobEvent(listener)` for `new_match`, `upsertJobFromUrl(url)`.
- `tracker/public.ts`: `addToTracker(userId, { title, company, url, status, jobId?, description? }) → { trackerJobId }`, `updateTrackerStatus(userId, trackerJobId, status)`, `linkDocument(userId, trackerJobId, { kind, id })`.
- `twin/public.ts`: `rebuildTwinFromProfile(userId)` (called on profile save).
- `apply/public.ts` (phase 2): `startApply(userId, jobId)`, `getApplicationForJob(userId, jobId)`.
- Web: `@/areas/tracker/TrackerPanel` (Tracker sub-tab), `@/areas/apply/AutoApplyPanel` (Auto Apply sub-tab), `@/areas/mcp/McpServerScreen`, `@/areas/twin/TwinnyEmails` (settings tabs). Until the owner builds them, import them lazily and tolerate placeholders.

If a dependency you call isn't built yet, code against the signature above and guard with a clear error (`ApiError(501, "...")`) — don't stub the other area's file.

## Safety rules

- Auto-apply only ever submits a real application after the user approved it (or turned on approve-in-advance with rules). Real submission additionally requires `APPLY_LIVE=1`; otherwise workers fill the form and stop before the final submit, recording `test_completed`.
- Form answers and tailored resumes use only what the user wrote. When the profile lacks an answer, ask the user (`needs_input`); never invent.
- Job ingestion reads only public job-board APIs and pages, politely (concurrency limits, backoff, `User-Agent: HeadstartBot/1.0`).
