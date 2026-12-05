# Parity with the original (docs/spec/01..06)

Each spec is checked section by section against the code (not builder notes). **Built** = behaviour present and matching; **Partial** = present with a material difference; **Missing** = not implemented; **N/A** = payments/upgrade (deliberately absent: everyone is on the top plan) or meta headings. One line per row on any difference from the original.

Audited 25 Nov 2026 after integration; the rows marked _(fixed in the integration pass)_ were Partial/Missing in the first audit and were fixed in this pass. `pnpm e2e` drives the main journeys end to end (tests/e2e/run.ts).

## Summary

| Spec | Built | Partial | Missing | N/A |
|---|---|---|---|---|
| 01 Autopilot matching | 34 | 6 | 0 | 5 |
| 02 Auto-Apply | 47 | 7 | 2 | 5 |
| 03 Documents | 49 | 6 | 0 | 9 |
| 04 Shell, tracker, tools, chat | 28 | 10 | 0 | 5 |
| 05 Twinny and MCP | 54 | 2 | 0 | 4 |
| 06 Account, onboarding, plans | 28 | 4 | 1 | 10 |

## Top remaining gaps

These are not cheap fixes; each needs more than about 30 minutes or outside setup.

1. **Per-job Auto-Apply state on the job card** (02 §2.9, §3.1.1, §4.2, §4.4, §4.11; 01 §3.5). There is no violet or green "Agent is applying on your behalf" overlay, no dissolve, no failed overlay with View/Dismiss, and no per-card status polling. Clicking Apply starts the application and opens `/dashboard/auto-apply/{id}`; refusals show the apply area's failure copy.
2. **Coverage of employer forms and job boards** (02 §1.3, 01 §7).
   - Auto-Apply has dedicated adapters only for Greenhouse, Lever and Ashby; the other boards go through the generic adapter, and there is no Taleo adapter. Saved form maps are never reused.
   - Ingestion reads 7 ATS vendors. It does not read Teamtailor, Personio, BambooHR, Jobvite, SuccessFactors, iCIMS, Phenom, or employer sites without an ATS.
3. **Lanes on the board** (01 §3.11). Missing: the per-lane "≈ {range} matches/day", the BridgeBanner, "· {n} filters" on the chips, and the lane summary chips.
4. **Chat engine** (04 §4.3, §4.4).
   - No image attachments, and scanned PDFs aren't noted in the chat.
   - The listResumeTemplates thumbnail row, the "Save to profile" button and the runAtsCheck fallback are missing.
5. **White-label tenant controls** (04 §1.17, 06 §5.1, §5.2, §5.6). Missing:
   - menu_json-driven nav filtering;
   - custom domain;
   - custom SMTP with "Test Connection";
   - GTM and Intercom integrations;
   - subscription start and end dates in user management.
6. **Smaller items:**
   - Google One Tap (06 §1.4).
   - Incremental re-analysis, and the analyzer's "See what's improved" (03 §1.11, §4.4).
   - Form labels aren't translated per résumé language (03 §2.4).
   - No public no-sign-in ATS checker page (03 §5.9).
   - The profile page's "Hiring details" section for Twinny (05 §2.9).
   - No collapsed sidebar rail (04 §1.2).
   - The auto-apply quota is a hard limit at 1,000 a month; the original's is soft (06 §4.3).

## 01 — Autopilot matching (docs/spec/01-autopilot-matching.md)

Audited by reading `server/areas/jobs/**`, `web/src/areas/jobs/**`, `web/src/shell/**`, plus the cross-area pieces the spec names (`web/src/areas/apply/Control.tsx`, `web/src/areas/tools/chat/cards.tsx`, `server/areas/tools/assistant.ts`, `web/src/areas/tracker/home.tsx`, `web/src/areas/documents/builder/ResumeBuilder.tsx`, `web/src/styles.css`).

| § | Section | Status | Difference from the original |
|---|---|---|---|
| 1 | Overview | Built | |
| 2 | Routes and entitlement | Built | All routes present (`/dashboard/jobs` + `?tab=`, legacy aliases via `HubAlias`, `?job=` push/replace, `?prefs=1`, `/dashboard/autopilot/{setup,lanes/:laneId,activity}`, home strip). Hub tabs, count pills, arrow keys, "Add new job", agent button and param clearing all match. Entitlement is always on, and the 404 "not available" state is kept. No locale prefix (not needed). |
| 3 | Screens | N/A (meta) | Container heading; see the subsections below. |
| 3.1 | Recommended board (`DashboardJobAutopilot`) | Partial | **Tailor** does not open a tailor-resume modal (`createdFrom:"job_autopilot"`, JD step skipped). It calls `POST /job-autopilot/tailor`, which tailors on the server against the default base resume (the user cannot pick a resume or review), then toasts "Your tailored resume is ready". The rest matches: layout, AddLinkCard first, dock clamp(340px,32%,520px), skeleton/dim states, empty-state copy, "You have seen all {n} jobs", 800 ms filter auto-save with retries and the soft-error adopt, role floor, infinite scroll, facet dims, Auto-Apply `by-jobs` overlay, Save/Pass/Apply toasts and the tracker bump, Saved toggle and lane chip. Variant strings "Your job preferences are still applied · Edit them" and "Match using profile skills"/"Rescoring your matches…" are absent (optional). |
| 3.2 | FilterBar | Built | Includes the [I] Salary dropdown (Per year/Per hour, HOURS_PER_YEAR 2080, include-unstated). The toast-like hint "Saved to your job preferences · Edit" is not used. |
| 3.3 | JobFiltersModal ("All filters") | Built | All 12 sections, plus the [I] Salary and Source sections, local copy with "Show results", "Clear filters" tooltip, role validation error, searchable checklists ("Nothing matches “{term}”.", "Nothing to filter by here yet."), and the location search (250 ms debounce, per-query cache, Countries/Popular cities vs Cities & regions/Countries, "country" tag, Enter picks first, require_stated w4 rule). The "Show {n} jobs" variant and the unused Country/Role type sections are left out. |
| 3.4 | Job detail sheet (`JobDetailPanel`) | Built | Stretch-band note and the three Auto-Apply state lines added. _(fixed in the integration pass)_ |
| 3.5 | JobGridCard | Partial | Apply labels now map queued/planning/running → "Pending", submitted/test_completed → "Applied"; with Auto-Apply the card's Apply starts an application (refusals show the apply area's copy). Still missing: the green "Agent is applying on your behalf" overlay, dissolve and the failed overlay with View/Dismiss. |
| 3.6 | AddLinkCard | Built | Uses the [I] inline form (`POST /job-links`) plus "Or add a careers page" (`POST /career-pages`, admin review queue, the user is notified either way), not an external Google Form. Also accepts SmartRecruiters, Workable and Recruitee. |
| 3.7 | Job preferences wizard (`AutopilotOnboardingV2`) | Built | Step 4 "Connect your inbox" now hosts the apply area's inbox, job-site password and saved-answers blocks with the inbox+password count; adding the first location moves `location` into `require_stated`. _(fixed in the integration pass)_ |
| 3.8 | Role pickers | Built | RolePickerV2 matches: search, status line copy, tri-state groups, deselect-from-group, prefix-word search, minSelected, empty/unavailable copy. The catalog also returns `job_count` per role. |
| 3.9 | Job search agent (`agent/*`) | Built | Endpoints live under `/api/job-autopilot/agent/{chat,chats,chats/:id/messages,suggestions}`, not `/api/ai/chat(s)`, and `before_seq` paging is not supported. `savePreferences` runs on the server, not as a client-executed `requires-action` tool, with the same diff and result copy. There is no chat-title fallback (summary of filter chips). sessionStorage key `headstart-job-search-agent`. All 6 tools, the cards, the change-row labels and phrasing, the bucket/quick chips, history groups, the FAB with corner snap, and the dock match. |
| 3.10 | "Why this matched" (`WhyMatchedPanel`, `MatchFilterList`) | Built | Collapsible (Show/Hide). Factor bars, "The employer did not state these" group + note, "Not counted, because you set no preference:", the six filter rows with "Not set — …", and the Data quality checks all match. The alternate copy "Not scored — the employer did not publish this" and the heading variant "Your filters — {passed}/{n} passed" are not used. |
| 3.11 | Lanes (search profiles) | Partial | Lane CRUD, editor, live preview and Activity page are built. Now also: a lane chip applies its minimum band bar (`min_score`) on the board, and the strip shows "Autopilot is on — 0 today" (hint "No new posting cleared your bar…"), "{n} lanes active" and "Set up my first lane". _(fixed in the integration pass)_ Still missing: "· {n} filters" on chips, the BridgeBanner, per-lane "≈ {range} matches/day" in the LaneRail, lane summary chips, the "Job Autopilot" blurb, and Activity "View posting" → canonical URL. |
| 3.12 | Dashboard widgets | Partial | The assistant's jobs card (tools area) now shows the salary pill, posted date and the full basis (levels, locations, work style, job type). _(fixed in the integration pass)_ It still opens jobs in the same tab, and the server never reports the "resume" basis. |
| 3.13 | ui/* primitives | Partial | BandLabel, ScoreRing (sizes, track, aria) and Sheet match. No shared StatusPill (ok/warn/err/info/pause/you, 300 ms swap) or EmptyState component. Skeleton has only `card-grid`; the other variants are ad-hoc pulses. The DesignGallery dev page is not built. |
| 4 | Data models | N/A (meta) | Container heading. |
| 4.1 | AutopilotSettings | Built | Responses are not wrapped in `{success,data}`, which is the rebuild-wide convention. GET/PUT also return `query`. `digest_available` defaults to true (the digest is enabled). The sponsorship fields are writable (as the spec's [I] says). `user_overrides` tracking and profile re-derive (profile-sync.ts) match. |
| 4.2 | BoardQuery | Built | Adds `source[]` (persisted) and server-only `max_age_hours`. |
| 4.3 | Job | Built | The list sets `match_passed:true` (only passing jobs are listed) and adds `match_band`/`is_new`. The detail adds `role_name`, `ats_label` and the closed banner. The public-site "Found {age}" vs "Posted {age}" distinction is not used. |
| 4.4 | Enums | Built | Sort dropdown now offers "Salary — Highest pay first"; the agent phrases it "Highest pay first". _(fixed in the integration pass)_ |
| 4.5 | Facets | Built | Adds a `source` facet with labels. |
| 4.6 | Role catalog, locations, chats | Built | |
| 4.7 | Lane (proposed) | Built | Tables `job_lanes`, `job_lane_matches` and `job_activity` (300_jobs.sql) follow the proposed shapes, including `auto_approve`. |
| 5 | API endpoints | Built | Every jobs endpoint exists under `/api/job-autopilot/*`, including links/career-pages/lanes/preview/pause/resume/activity/status, plus extras `/tailor`, `/apply`, `/application`, `/capabilities`, `/link-requests` and admin. Differences: the chat endpoints moved to `/api/job-autopilot/agent/*`; `/job-tracker/create` is not called (tracker public.ts is used instead); the lane draft preview is `POST /lanes/preview`; there is no `{success,data}` envelope. |
| 6 | Algorithms and constants | N/A (meta) | Container heading. |
| 6.1 | Query serialisation (`SV`) | Built | `no_prefs=all` is sent; the server only ever applies the query plus the always-on rules. |
| 6.2 | Server filtering semantics | Built | |
| 6.3 | Settings → BoardQuery (`vb`) | Built | Also maps `salary_floor_minor` → `salary_min_minor`. |
| 6.4 | Active filter count (`EJ`) | Built | |
| 6.5 | Clear all (`gC`) | Built | |
| 6.6 | Role floor | Built | Enforced in the board, the pickers, the agent (`kept_roles`) and on the server's PUT. |
| 6.7 | Match bands | Built | |
| 6.8 | When a score is shown | Built | In the detail, a missing `enrich_status` is treated as scored (spec: it counts as pending). |
| 6.9 | "Targeted" settings | Built | |
| 6.10 | Salary formatting (`oj`) | Built | Compact form on cards. |
| 6.11 | Freshness / "posted X ago" | Built | `max_age_hours` is supported on the server, but no UI uses it (no "Last 6 hours"). |
| 6.12 | Company visuals | Built | |
| 6.13 | Match score algorithm | Built | [I] weights as proposed, plus an extra Industry factor (5). Skills coverage is capped at 6. Synonym matching is dictionary-only (no embedding similarity). Level and years are averaged. No LLM rerank (optional). |
| 6.14 | Agent suggestion generator (`aa`) | Built | With no level set, the second suggestion inserts "Senior". Placeholders default to London/Toronto (neutral defaults, as allowed). |
| 6.15 | Misc constants | Built | |
| 7 | Ingestion | Partial | Built: 7 vendors (Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Recruitee, Workday) and 312 seeded sources; busy/normal/quiet tiers (5/15/180 min) with adaptive promotion; conditional GETs; per-vendor politeness and backoff; dedupe key; closing after 2 missed fetches; rules + LLM enrichment; matching trigger with instant alerts (≥80) and the daily digest. **Missing:** Teamtailor, Personio, Pinpoint, BambooHR, Jobvite/SuccessFactors/Taleo/iCIMS/Phenom HTML readers, and Rippling/Breezy/JazzHR; also employer sites outside any ATS. |
| 8 | Plan gating | N/A (payments) | Everyone is on the top tier. Lanes are capped at 10 via `plan.searchProfiles`. No upgrade UI anywhere in the jobs area (checked). |
| 9 | Design tokens | Built | Global 2 px brand focus ring added (`:focus-visible`). _(fixed in the integration pass)_ |
| 10 | Open questions and gaps | N/A (meta) | |

## 02 — Auto-Apply (docs/spec/02-auto-apply.md)

Audited by reading server/areas/apply/** (routes, pipeline, machine, catalog, answers, inbox, scheduler, browser/*), web/src/areas/apply/**, and the cross-area pieces web/src/areas/jobs/{autoApply.ts, JobCard.tsx, JobDetail.tsx, Board.tsx, JobsHub.tsx, PreferencesWizard.tsx}, web/src/areas/profile/onboarding/Wizard.tsx, server/lib/plan.ts. `§` rows marked "—" are `##` roll-ups (not counted).

| § | Section | Status | Difference from the original |
|---|---|---|---|
| 0 | Header, evidence tags, recon locations, v2 update | N/A (meta) | |
| 1 | Overview | — | See 1.1–1.5 |
| 1.1 | What the feature does | Built | Trigger → tailoring task → Playwright worker → ready / needs_input / waiting_otp / submitted / test_completed / failed, with typed failures and receipt. Real submit needs approval + APPLY_LIVE=1 + test mode off (deliberate safety rule). |
| 1.2 | Where it runs | Built | The live view is an in-app SSE stream of JPEG frames (`/applications/:id/live`), not an external https `live_url`. The Chrome-extension autofill is out of scope. Human fallback (`team_applying`) is N/A: there is no human operator team, so nothing ever moves into that status. The label and pipe copy are kept. |
| 1.3 | Supported ATSs | Partial | Only Greenhouse, Lever and Ashby have dedicated adapters. Workday, SmartRecruiters, Workable and Recruitee are variants of the generic adapter. There is **no Taleo adapter**. The per-employer form map is written (`saveFormMap`) but never read back, so every run re-scans. |
| 1.4 | Routes | Built | Adds `/dashboard/auto-apply/settings`, `/demo` and `/:id/receipt`. `/dashboard/auto-apply` → hub alias. `auto_apply`/`autoapply` aliases are normalised. |
| 1.5 | Feature flag | Built | Always on via `GET /api/job-autopilot/capabilities`. The off path ("Apply on company site" + job-applied + "Marked as applied in your tracker") is kept. |
| 2 | Data models | — | See 2.1–2.10 |
| 2.1 | Application | Built | Adds a real `paused` status (the spec keeps `queued` + an `application.paused` flag) and extra fields (submitted_at, approved_at, posted_at, first_seen_at, cancelled_at, board_message, applied_using, final_screenshot_url, run_after). The display rule matches (`statusDisplay`). |
| 2.2 | Detail payload | Built | Adds `job`, `events`, `waiting_for_code`, `live_enabled`, `test_mode` to the payload. |
| 2.3 | Answer / Gap + widget rules | Built | Extra provenance `resume` ("Your resume for this job") and a `password` gap type (job-site password asked inline). |
| 2.4 | Saved answer | Built | |
| 2.5 | Inbox connection | Built | Adds an `imap` method (app password). `providers` lists Gmail/Outlook only when the GOOGLE_*/MS_* OAuth env vars are set; otherwise only IMAP. |
| 2.6 | Board password | Built | Encrypted at rest. |
| 2.7 | Quota | Built | `purchased_remaining` is always 0, so there is no top-up suffix. The Upgrade button is replaced by a "Monthly limit reached … They renew on the 1st" notice (N/A payments). The period is the calendar month, not 30 days from account creation. |
| 2.8 | Counts / buckets | Built | Cancelled → Skipped; test_completed → Submitted. |
| 2.9 | Client-side apply state (per job) | Missing | No per-job `ApplyState` (steps/flowing/dissolving/pending/started/submitted/failed). Apply navigates straight to the application page. |
| 2.10 | Job fields + session job cache | Built | No `sessionStorage["ru:autoapply:job:{id}"]` cache. The detail payload carries the job instead, so the JD still shows instantly. |
| 3 | Screens: design tokens, design rules, status pill | Built | Tone palette matches. Label swap uses `animate-ap-rise`. |
| 3.1.1 | Job card (JobGridCard) apply control | Partial | Save/Pass/Apply/View are present. Missing: the violet "flowing" overlay (bar + "Application started" / "Agent is applying on your behalf" exist only as a toast), the 450 ms dissolve, and the failed overlay with **View →** / **Dismiss**. Apply navigates away to `/dashboard/auto-apply/{id}`. The "Pending" label is unreachable (it checks `application_status==="pending"`). There is no disabled "Applied" state. |
| 3.1.2 | Job detail panel apply button | Built | Tailor / "Tailor again", "Applying…"/"View application"/"Apply", the original-posting icon link, Save / Not for me, the tailored line and the ATS footer are all present. The older status lines under the button ("Auto-Apply needs you to answer something first." etc.) are absent. |
| 3.1.3 | Apply errors at start (toasts) | Built | "You've already applied to this job" (+ View application, card patched with the existing id), other refusals `message || "This application could not be started."`, network error "Couldn't start this application.". Quota uses the catalogue copy instead of an upgrade dialog (no payments). _(fixed in the integration pass)_ |
| 3.2 | Jobs hub tab "Auto Apply" | Built | Tabs, arrow keys, count badge with "{n} applications", +1 bump, 8 s re-sync, 60 s cache and param clearing are all present. Adds a "{n} waiting for you" chip. |
| 3.3 | AutoApplyBoard | Built | Live polling soft-refreshes the list (`limit=min(100,max(25,rows))`) instead of by-jobs + a per-id detail fetch. Upgrade button N/A (payments). All copy is verbatim. |
| 3.4 | Application page (ApplicationFlow) layout + data flow | Built | Status polling while applying uses the full detail every 3 s/30 s (not `/status`). The "tailoring + error" card ("We couldn't tailor your resume") is practically unreachable: a failed follow flips the page to `tailored`, and the server falls back to the original resume and starts. The non-network error copy "Something went wrong opening this application." is missing. The account-load error and `menu_json` redirect are N/A. |
| 3.4.1 | ApplicationPipe | Built | Adds a `ready` override ("Ready to send" / "Everything is answered…"). The "you" dot shows the number, not an icon. |
| 3.4.2 | TailorStage | Built | "See every step ({n})" / "Hide steps" toggle added. _(fixed in the integration pass)_ Phase details for sharpen/check aren't generated; the latest step label is shown instead. |
| 3.4.3 | TailoredResume / OriginalResume / PdfSheets / ResumeDownloadButton | Partial | ResumeDownloadButton now has Download → "Preparing…" → "Downloaded" / "Couldn't download, try again" and saves "{Company} - Resume.pdf". _(fixed in the integration pass)_ The resume is still the stored PDF in an `<iframe>` (no pdf.js PdfSheets, no print-mode render). |
| 3.4.4 | ProgressStage | Built | "Watch it live" is an in-page toggle showing the SSE frame stream, not a new-tab https link. The progress mapping is simplified. Adds a footer line. |
| 3.4.5 | AnswerForm | Built | Submit is enabled as soon as anything is answered; partial answers are saved. _(fixed in the integration pass)_ |
| 3.4.6 | FileAnswer | Built | Uses one multipart `POST /api/autopilot-apply/documents` instead of `/upload-external-document` + `/external_document/create`. The copy "The upload did not complete." / "We could not read that file." is unused. |
| 3.4.7 | Verification code (waiting_otp) | Built | Connected line names the provider ("Your Gmail ({address}) is connected…"). _(fixed in the integration pass)_ Gmail/Outlook offers appear only when OAuth is configured. |
| 3.4.8 | Ready to send | Built | ReadyCard is built: "Ready to send." / "Every question is answered. Review the form below, then send it." / **Send application** / "Sending…" → `POST /approve`, plus "Don't send" → `/cancel`. These are rebuild additions per 5.2. |
| 3.4.9 | ApplyStatusCard (legacy) | N/A (meta) | Not used by the captured page. Its states are covered by Pipe + ReadyCard (test_completed → "Send application" for real). |
| 3.4.10 | FailureStage | Built | "See plans"/upgrade is N/A (payments); there is a plain monthly-limit notice instead. Adds "View job posting" + "I've applied" (`/job-autopilot/job-applied`) on open-posting actions. |
| 3.4.11 | EndedCard | Built | Text-only: no three-mock-line illustration for job_expired/already_applied. |
| 3.4.12 | SubmissionRecord (receipt) | Built | Adds Posted / First seen / Approved / Applied rows (spec §7.8), a final screenshot and a printable receipt page. |
| 3.4.13 | SubmissionDetailsSheet (legacy) | N/A (meta) | The spec says to navigate to the detail page instead. Done. |
| 3.5 | Autopilot control-room bits | Partial | StatusHeader, LaneRail, ActivityFeed, budget meter and "Review before submit" are present; the quiet-day line "No new posting cleared your bar in the last 24 hours. That is normal on a high bar." was added. _(fixed in the integration pass)_ Still missing: LaneRail "≈ {range} matches/day at this bar" / "See the jobs". |
| 3.6 | Settings — "Connect your inbox" step (prefs modal step 4) | Built | The Job preferences modal's step 4 is "Connect your inbox" with the three blocks and its count badge. _(fixed in the integration pass)_ |
| 3.6.1 | Inbox block (InboxConnect) | Built | Adds an IMAP app-password path. Gmail/Outlook buttons need OAuth env. All copy is verbatim (brand swapped). |
| 3.6.2 | Job-site password block | Built | Extra consequence line under Remove. |
| 3.6.3 | Saved answers block | Built | Document answers show "A document you uploaded" with Forget only. |
| 3.7.1 | ApplyDetailsStep | Built | All groups, placeholders, hints and validation copy match. Work-auth/EEO fields live in the profile wizard. |
| 3.7.2 | InboxStep | Built | "This is the last step…" is in the wizard footer. "Setting up your jobs…" is the wizard busy line. |
| 3.8 | Upgrade dialog | N/A (payments) | `/api/autoapply-upgrade-options` returns `blocked:"highest_plan"`. There is no dialog. |
| 4 | State machines, algorithms, constants | — | See 4.1–4.12 |
| 4.1 | Server state machine | Built | Adds a `paused` state for the global switch. `team_applying` is N/A (no human team: nothing moves into it). Autopilot `daily_cap` keeps runs queued with `run_after` = tomorrow. |
| 4.2 | Client apply phase mapping | Missing | Not implemented (goes with 2.9 / 3.1.1). The card only maps submitted→"Applied", else "View". |
| 4.3 | Stage → label map | Built | |
| 4.4 | startApply(job) algorithm + status polling | Partial | Trigger is server-side (`/job-autopilot/apply` → `trigger`, which starts tailoring itself, so there's no client `/tailor` call). Missing: the 2×250 ms pre-animation, flowing/dissolving, the generation guard and the 2 s / 5 s / 15 s status poll with a 15 min stop. `onSubmitted` (mark applied) happens server-side. |
| 4.5 | Failure catalogue | Built | All 20 codes are verbatim except quota_exhausted, whose detail is "Your monthly auto-apply allowance is used up. It renews at the start of next month." with action null (N/A payments). |
| 4.6 | Approval modes | Built | Global `review_before_submit` (default on), per-lane `auto_approve` (approve in advance), `daily_cap` (default 33) and a server autopilot scheduler, best matches first. |
| 4.7 | Answer sources / asking the user | Built | Order: human → AI-use → saved → documents → profile map → grounded model → gap/"Left blank". |
| 4.8 | Verification codes | Built | Inbox polled up to 120 s (IMAP/Gmail/Outlook), then waiting_otp; verify_timeout after 15 min or a restart. |
| 4.12 | Following the tailoring task | Built | Uses `GET /api/autopilot-apply/applications/:id/tailoring?last_data_id=` instead of `/api/resume/get-data`. No 350 ms step replay. "Tailoring finished without a resume." is unused. |
| 4.9 | ATS accounts (board password) | Built | With no password saved, the run stops in needs_input with a "Job-site password" gap. account_locked and signup_refused are detected. |
| 4.10 | Quotas and top-ups | Built | 1,000/month counter: charged at run start, refunded when nothing was sent (net = charge on submit). Top-ups and carry-over are N/A (payments). |
| 4.11 | Constants | Partial | Not implemented: card timings (250 / 1 400 / 450 ms), the card status-poll cadence, the 350 ms step replay, the 10 s / 5 s download reset and the resume-doc cache. These follow from 3.1.1 / 3.4.3. The other constants are honoured. |
| 5 | API envelope | Partial | Plain JSON with HTTP errors `{error, code}` (project-wide convention) instead of `{success, data, message, statusCode}`. Logical refusals keep `status:false` + `error_code`. |
| 5.1 | Observed endpoints | Built | Replaced by area endpoints: `/api/resume/get-data` → `/applications/:id/tailoring`; `/upload-external-document` + `/external_document/create` → `POST /autopilot-apply/documents`; `/api/autopilot-apply/documents/resume/file` → `/uploads/:id`. Stripe and feature-packs are N/A. |
| 5.2 | Proposed endpoints (approve, cancel, skip-tailoring, job-applied, settings) | Built | "Withdraw application" ("Nothing has been sent, and it will not be sent.") on needs_input / waiting_otp / queued–running / paused, plus "Don't send" on ready. _(fixed in the integration pass)_ |
| 6 | Plan gating — rebuild policy | Built | Always on, 1,000 quota, highest_plan upgrade options, no upgrade buttons, per-user test mode. The optional `AUTO_APPLY_UNLIMITED` flag isn't implemented. |
| 7 | Open questions / gaps | N/A (meta) | |

**Counts (61 leaf rows):** Built 43 · Partial 11 · Missing 2 · N/A (meta) 4 · N/A (payments) 1.

## 03 — Documents (docs/spec/03-documents.md)

| § | Section | Status | Difference from the original |
|---|---|---|---|
| 0 | Overview | N/A (meta) | |
| 0.1 | What the area does | Built | Every listed capability exists: resumes, analyzer, cover letters, resignation letters, ATS checker, 24 + 3 + 3 templates, PDF/DOCX, share. |
| 0.2 | Platform conventions | Partial | The upload validation copy is verbatim. The documents UI has no 403/429 popup ("You are not allowed to access this page" / "We got unusual number of requests from your account." with Close/Home); every error is a toast. There is no 515 → refresh. The IndexedDB pending file was replaced by a server `upload_id` + `pending_task` (fine). Credits are N/A. |
| 1 | Routes & screens | N/A (meta) | |
| 1.1 | Route map | Built | No `/resignation-letter-preview/:id` route. No `/resume-download/*` print routes (the server renders HTML straight to PDF). The public share page is `/resume-preview/:slug` (the `/resume/:id` alias exists). The builder intents `source`/`type`/`upload_id` were replaced by a server-side `pending_task`. |
| 1.2 | Resume list | Built | Page size is 12 (original: parent value). The premium crown and upsell are hidden, as the policy requires. "Check Resume Score" links to `?mode=report`. DOCX is offered for every template. |
| 1.3 | Create-resume flow | Built | The experience chips come from a local `EXPERIENCES` list. Industries are not shown. There is no "Fetching Industries and Experiences" loader. The credit gate was dropped (policy). In "Build Resume from Profile" the JD is optional (the original marks it `*`). |
| 1.4 | LinkedIn import | Built | Follows the spec's rebuild recommendation: no Chrome extension, no installed/not-installed detection, no "Install Extension" steps. Instead the user uploads the LinkedIn "Save to PDF" export or pastes the profile text → `POST /api/resume/linkedin-import`. The slug input and "Open LinkedIn" are kept. |
| 1.5 | Resume builder — layout | Built | A spinner replaces the Lottie loader. In Report mode the score chip always shows (not only when scrolled) and has no thin progress bar. The non-English banner, JD strip, processing checklist and Editing Conflict modal match. |
| 1.6 | Editor tab | Built | The rename pencil shows on every section (ignores `is_title_editable`). The rich-text toolbar is visible (the original hides it). Profile photo is auto centre-cropped (no crop modal). |
| 1.7 | AI Writer | Built | AI Writer's "Add measurable results" default now follows the user's preference. _(fixed in the integration pass)_ |
| 1.8 | Preview pane & top toolbar | Built | Download does not push resume data into the profile (an original side effect). "Resume Language" only sets `language` and does not re-localize form labels. `JobsPreviewCard` is not rendered above the preview (only `PostDownloadJobsModal` after a download). The builder DOCX warning shows only for non-DOCX templates. |
| 1.9 | Change template modal | Built | No tenant logo. The card button says "Select". |
| 1.10 | Section Layout Manager | Built | |
| 1.11 | Report tab (Analyzer) | Partial | Saving a changed JD now re-runs the analysis. _(fixed in the integration pass)_ The server never emits `already-improved` ("See what's improved" never appears). |
| 1.12 | Cover letter list & creation | Built | Cover-letter create now copies the resume's page size too. _(fixed in the integration pass)_ |
| 1.13 | Cover letter builder | Built | After generation the builder stays on Editor (the original switches to ResumeGPT/chat). The compactness control is a "Spacing" select. The date field has no "Present" checkbox. |
| 1.14 | Resignation letters | Built | The builder has Editor and Preview tabs only (matches the spec's inference). It adds an AI writer per section. No compactness control. |
| 1.15 | In-app ATS checker & tailored popups | Built | The checker first shows the deterministic 42-check report, then "Fix it in the Resume Builder" (the original goes straight to the builder Report). BuildTailoredResumePopup asks for the JD, then TailorModal asks again with language and measurable results (two screens, not one). |
| 2 | Data models | N/A (meta) | |
| 2.1 | Resume record | Built | Adds `pending_task` and `job_id`. |
| 2.2 | Resume content map | Built | |
| 2.3 | Section order / hidden / counts | Built | |
| 2.4 | Form schema | Partial | The schemas are our own and template-independent (allowed). `/api/resume/form` ignores `locale`, and there are no translated field or section labels for de/es/fr/… Only "Present" and month names are localized. |
| 2.5 | Analysis report shape | Partial | Same block shape plus `heading_name`. The `already-improved` key is never produced. |
| 2.6 | Templates | Built | All 24 resume layouts exist (`LAYOUTS`), plus 3 cover and 3 resignation templates. Ledger, Atelier and Ascend got ids 29/30/31. `is_paid` is kept as data only. There are no thumbnail images; cards render live. |
| 2.7 | Fonts, colours, spacing | Built | The compact table covers all 27 templates from the appendix. |
| 2.8 | File naming | Built | `docPrefs()` reads `resume_naming_pattern`, `cover_letter_naming_pattern` and `naming_case` from Settings › Preferences. _(fixed in the integration pass)_ |
| 2.9 | Languages | Built | |
| 2.10 | Cover letter model | Built | |
| 2.11 | Resignation letter model | Built | All 14 reasons, 30 industries and 63 job titles. |
| 2.12 | Client state / user preferences store | Built | Preference values are mapped (`year-month`→`year-and-month`, `year-full-month`→`year-and-full-month`, `us-english`→`US English`), so they reach the builders. _(fixed in the integration pass)_ |
| 3 | Flows | N/A (meta) | |
| 3.1 | Builder load sequence | Built | The edit lock is released by a `sendBeacon` to `/api/resume/release` (not `/update`). |
| 3.2 | Streaming generation | Built | All five §3.2 endpoints exist. The builder uses a single `/api/resume/generate/stream` driven by the stored `pending_task`. There is no upload-status preflight because extraction happens at upload. The event vocabulary and copy match. |
| 3.3 | Skills selector | Built | Falls back to a skills lexicon when no AI key is set. |
| 3.4 | Tailor to JD | Built | Adds a "Your tailored resume" before/after modal (TailorDiffModal). |
| 3.5 | Legacy task polling | N/A (not needed) | The spec says it isn't needed when streaming exists. |
| 3.6 | Translate resume | Built | The copy is created server-side (`POST /api/resume/translate`) and opens in a new tab. |
| 3.7 | Cover letter generation & extraction | Built | SSE `/api/cover-letter/generate/stream` instead of `task_id` polling. No switch to chat mode after generation. |
| 3.8 | Save protocol | Built | The analysis is saved through a separate `/api/resume/save-analysis`. A conflict uses code `edit_conflict`, not 515. |
| 4 | API endpoints | N/A (meta) | |
| 4.1 | Resume CRUD | Built | Paths renamed: `/api/dashboard`→`/api/resume/list`, `/api/form`→`/api/resume/form`, `/api/templates`→`/api/resume/templates`, `/api/configs`→`/api/resume/configs`. Duplicate is the server-side `/api/resume/duplicate`. |
| 4.2 | Uploads | Built | `/api/upload`→`/api/resume/upload-text`; `/api/image-upload`→`/api/resume/image-upload`. |
| 4.3 | Generation streams | Built | |
| 4.4 | Analyzer | Partial | `/api/resume/analyze` ignores `new_changes`/`existing_report`/`is_new_check` and always re-runs everything (no incremental re-analysis). It streams SSE `data:` lines (fine). `skill-category` and `fix-with-ai` are built. |
| 4.5 | AI writer | Built | `/api/resume/write-description {field_key,…}` → `{options}`. |
| 4.6 | Download & share | Built | Share URL is `{APP_URL}/resume/{slug}`. _(fixed in the integration pass)_ Adds `DELETE /api/resume/share` ("Stop sharing") and a public `/api/resume/shared/:slug(/pdf)`. |
| 4.7 | Cover letters | Built | Uses `/list` instead of `/dashboard`. `analyze` takes `cover_letter_id`. Adds `/write`, `/duplicate` and `/generate/stream`. |
| 4.8 | Resignation letters | Built | `/list`, `/find`, `/write`, `/duplicate`, `/options` added. |
| 4.9 | Misc used by this area | Built | `PATCH /api/anonymous-scan/:id` and `/claim` exist. Tracker linking goes through `tracker/public.ts`. Credits are N/A. |
| 5 | Algorithms, checks & constants | N/A (meta) | |
| 5.1 | Overall score & colours | Built | The score weights are our own design (25/30/20/25). |
| 5.2 | Must-Have Sections | Built | |
| 5.3 | Job Description Tailoring | Built | |
| 5.4 | Spelling, Grammar & Readability | Built | The optional checks (Passive Voice, Work Experience Bullet Points 12–20, Content Readability) are all rendered. |
| 5.5 | Recruiter Checks | Built | Buzzwords, Personal Pronouns and Overused Keywords ("Repeated {n} times") are rendered. Missing: the "Fix all with AI" button. |
| 5.6 | Fix-with-AI apply algorithm | Built | Reverse chronological order is a deterministic sort, not an LLM call. |
| 5.7 | Cover letter analyzer | Built | |
| 5.8 | Analyzer info-tooltip copy | Built | Analyzer info tooltips now carry the original's copy verbatim (paragraphs and bullets). _(fixed in the integration pass)_ |
| 5.9 | Public ATS checker (42 checks) | Partial | The 42-check deterministic engine (`shared/ats-checker.ts`, weights 10/5/2) and `POST /api/anonymous-scan` + claim are built, and the engine is used in-app. No web page calls `/api/anonymous-scan`, so there is no public no-sign-in checker and no "Sign in to fix it" CTA. The `?task=ats_resume_checker&scan_id=` landing is wired. |
| 5.10 | Misc constants | Built | |
| 6 | Plan gating and rebuild policy | N/A (payments) | The policy is followed: no badges, upsell, credits or 410 flows, and DOCX/PDF works for every template. |
| 7 | Open questions | N/A (meta) | |
| App. | `03-documents-data.json` | Built | The fallback list (21), two-column list (13) and compact table (27) match `templates.ts`/`compact.ts`. |

## 04 — Shell, tracker, tools, chat (docs/spec/04-shell-tracker-tools-chat.md)
| § | Section | Status | Difference from the original |
|---|---|---|---|
| 1 | App shell and navigation | Partial | Rolled up from the rows below: no collapsed icon rail, no menu_json filtering, no language switcher. (The dead Chrome Extension link and the cut-down home tailor popup were fixed.) |
| 1.1 | Routes | Partial | `?task=reset_password` now opens `/reset-password`; tab header copy matches ("My Resumes" etc.). _(fixed in the integration pass)_ No `/resumeup-gpt` alias (brand rule), no `/dashboard/user/{encodedUser}` (agency uses impersonation instead). |
| 1.2 | Layout | Partial | Expanded sidebar widths, container and title classes match. The collapsed 72px icon-rail variant (hover tooltips, group flyouts) is missing. |
| 1.3 | DashboardSidebar (expanded) | Partial | Chrome Extension link shows only when an extension URL is configured (`VITE_EXTENSION_URL`); Twinny "New" pill added; Jobs shows the Auto-Apply "waiting for you" count. _(fixed in the integration pass)_ No language switcher, no profile-card skeletons, no menu_json filtering. |
| 1.4 | Jobs sub-tabs | Built | Labels, aliases and the route builder match. All 3 sub-tabs are always on. The collapsed-rail "JOBS" flyout doesn't exist because there is no rail. |
| 1.5 | JobsHub / JobsTabsHeader | Built | Sticky h-11 header, `--kjobs-head`, wrapping arrow-key tabs, count pills with sr-only text, a 60s module cache, ±delta bump with an 8s refetch, "Add new job", and clearing `job,prefs,id,bucket,q` all match. Extras: a "Job search agent" toggle and a "{n} waiting for you" chip. |
| 1.6 | DashboardHeader (mobile) | Built | Same dead `/extension` link as 1.3. |
| 1.7 | DashboardShell | Built | Implemented as `DashboardLayout` with `back` (default label "Back", 13px arrow), `title` and `description`. |
| 1.8 | WelcomeContainer | Built | The agency demo-video card ("Watch This First"/"Quick Start Guide") and the `contentCopySettings` title/subtitle overrides are missing. The credits popover is correctly omitted. |
| 1.9 | MoreToolsContainer | Built | Build Tailored Resume on the home page now opens the documents area's full popup (upload tile, language, skills step). _(fixed in the integration pass)_ Optimize LinkedIn has no extension probe. |
| 1.10 | SkilllsSelector | Built | Lives in `documents/create.tsx` and uses `POST /api/resume/extract-jd-skills` with verbatim section copy. The dashboard home tailor popup (1.9) never reaches it. |
| 1.11 | MyDocumentsContainer | Built | Cards show a file icon, not a rendered resume thumbnail. Data comes from `/api/tracker/home`, not `/api/dashboard`. |
| 1.12 | EditControlPop | Built | In `documents/builder/ResumeBuilder.tsx`, with the "Editing Conflict Detected" / "Continue Editing Here" / "Go Back to Dashboard" copy. |
| 1.13 | DashboardWelcomeModal | Built | Brand-swapped title. Shown when completeness is 0 and the localStorage flag is unset. "Upload & Auto-fill My Profile" calls `/api/tracker/home/import-resume`. |
| 1.14 | Twinny launch dialog | Built | The title font falls back to Georgia because `--font-twin-serif` (Alegreya) is only defined under `.twin-root`. |
| 1.15 | Credits / subscription data | N/A (payments) | |
| 1.16 | Design tokens | Built | HiringNow teal overrides, shadows, easing and apRise are in `styles.css`. Mock interviews keep the original's hard-coded violet. |
| 1.17 | Menu JSON | Partial | The shell uses a static `NAV`. No menu_json-driven filtering of nav items, dashboard actions or MoreTools cards, so a white-label tenant can't disable items. `profile/settings.ts` emits menu_json, but the shell ignores it. |
| 2 | Job Tracker | Built | Near-complete. One gap is in 2.6 (Linked Documents). |
| 2.1 | Data model — Job | Built | Also returns `resume`/`cover_letter` {id,name,url} objects. |
| 2.2 | Statuses (columns) | Built | Same 8 defaults, colours and palette. Statuses are persisted via `GET/PUT /api/job-tracker/statuses` instead of preferences `job_tracker_statuses`. FunnelBand is implemented, with Offers = negotiating + offer-accepted. |
| 2.3 | Tracker screen | Built | Uses dnd-kit instead of HTML5 DnD. List "Saved date" shows `saved_date` (the original showed `updated_at`). Adds a filter-count badge. All quoted copy matches ("Saved Date Rage", "Gone quiet", "Manage Statuses ({n})", error boundary, empty states). |
| 2.4 | Ordering algorithm | Built | Implemented exactly in `server/areas/tracker/order.ts` and shared with the client. Moves go through `POST /api/job-tracker/move {job_id,status,index}`, which rebalances server-side. `bulk-update` is also there. |
| 2.5 | Add/Edit job modal | Built | "🔗 Link Documents" uses a link icon instead of the emoji. Everything else matches, including the today+7 deadline default. |
| 2.6 | JobDetailsModal | Partial | External documents can now be renamed inline ("Edit"). _(fixed in the integration pass)_ The Linked Documents list has no per-kind tabs; "Build Cover Letter" AI-generates instead of opening a blank letter. |
| 2.7 | Job details page | Built | Also shows Linked Documents and Timeline under Details. |
| 2.8 | Contacts tab (global) | Built | Adds a "LinkedIn Profile" input and a search box. Page size is 12. |
| 2.9 | Tracker API summary | Built | Upload is a multipart `POST /api/external_document/upload` instead of base64 `/api/upload-external-document` + `/api/external_document/create`. The legacy `/api/events/list-by-job` is missing (unreachable in the original). Extra endpoints: `/move`, `/statuses`, `/meta`, `/documents`, `/contacts/remove-contact-from-job`. |
| 2.10 | Plan gating (tracker) | N/A (payments) | |
| 3 | Tools | Built | Free Tools and Mock Interviews are complete. Anonymous runs are partial. |
| 3.1 | Free Tools | Built | Matches: rail, empty state, 3 random cta chips, "+ New chat", URL hand-offs (`tools/input/run/anon/step/chat`), lazy chat create, the title call, and all 5 cards with verbatim refines. Differences: the `?ref=` payload param is ignored. No analytics events. The title is not regenerated (`{regenerate:true}`) after the first card. showInterviewPrep doesn't report `{action:"expanded"}`. Attachments also accept .txt/.md. |
| 3.2 | Mock Interviews | Built | List, cards, rename, delete dialog, create flow (2 steps, verbatim copy) and report all match. The live session is newly designed (text + voice). Upload uses `/api/mock-interview/upload` instead of `/api/upload`. Adds a "My profile" resume tile. A completed card opens `/dashboard/mock-interview/{id}`, which shows the report, instead of showing it inline. |
| 3.3 | Anonymous tool runs | Partial | Claim, GET run and the `/api/anonymous-scan/*` routes (documents area) exist. `POST /api/anonymous-tool-run/{run}/process` is missing. `/dashboard?anon=` always goes to Free Tools and ignores `task=build_resume|check_ats_score`. |
| 3.4 | Plan gating (tools) | N/A (payments) | |
| 4 | AI chat assistant and shared chat engine | Partial | Rolled up from 4.3 and 4.4. |
| 4.1 | Architecture | Built | Uses a custom SSE event set (`start/text/tool_start/tool_end/data/done/error`) instead of the AI SDK UI Message Stream. Client-tool results are stored via `POST /api/ai/chats/{id}/tool-result`. The turn only continues when the card sends a follow-up user message: refine, regenerate and "How do I fix these?" do, but copy, opened and dismissed don't (the original auto-continues on every `addResult`). Errors get a generic toast. |
| 4.2 | Chats API | Built | `GET …/messages` ignores `limit`/`before_seq` and returns everything. The title `context` field is accepted but unused. Extra endpoints: `/tool-result`, `/truncate`, `/api/ai/profile-update`, `/api/ai/resumes`, `/api/ai/resume-upload`. |
| 4.3 | ChatShell (shared UI) | Partial | No image attachments (png/jpeg/webp/gif ≤5MB as data-URL parts). The client accepts only pdf/docx/txt/md (no csv/html/xml/json). A scanned PDF gives an error toast instead of the injected "[Attachment … has no selectable text …]" note. Onboarding uploads don't append `<attachment-registered upload_id=… file_name=…/>`. About 20 gerunds instead of about 200. The attach button is "Add attachment" with title "Attach files (PDF, text, Word)" (spec "Attach files" / "Attach files (images, PDF, text, Word)"). |
| 4.4 | Assistant tools and their UIs | Partial | findMatchingJobs card now has the salary badge, posted date and full basis. _(fixed in the integration pass)_ listResumeTemplates renders only a status line (no thumbnail row), no "Save to profile" on updateProfileFromResume, no runAtsCheck fallback button. |
| 4.5 | Surfaces | Built | (a) /assistant: the task tiles seed an assistant greeting plus a chooseResumeSource card instead of auto-sending "Create a resume for me". The rail also includes the `app` surface. (b) The builder chat placeholder is "How can I make your resume shine?" (spec "Ask me to improve, restyle, or check anything..."). Undo/Redo is in the builder toolbar, not the composer. (c) The cover-letter placeholder matches. |
| 4.6 | Data model for persistence | Built | Messages are stored as a JSON array on the `chats` row, with chat_task/entity_type in `tool_chat_meta`. There is no `ai_messages` table and no `seq`. |
| 4.7 | Plan gating (chat) | N/A (payments) | |
| 5 | Open questions / gaps | N/A (meta) | |
| A | Appendix A — Free-Tools catalog | Built | All 13 tools match verbatim (context, emoji, tagline, placeholder, cta, starterPrompt, examples, buildPrompt and the IB suffix), checked by script against `server/areas/tools/catalog.ts`. Default prompts match. |
| A.1 | Bullet Point Generator | Built | |
| A.2 | Summary Generator | Built | |
| A.3 | Skills Generator | Built | |
| A.4 | Objective Generator | Built | |
| A.5 | LinkedIn Headline | Built | |
| A.6 | LinkedIn Summary | Built | |
| A.7 | JD Keyword Finder | Built | |
| A.8 | Resume Keyword Scanner | Built | |
| A.9 | Bio Generator | Built | |
| A.10 | Resume Synonyms | Built | |
| A.11 | Resume Headline | Built | |
| A.12 | Interview Questions | Built | |
| A.13 | Action Verbs Generator | Built | |

Counts for the `###` rows (51): **Built 38**, **Partial 9**, **Missing 0**, **N/A (payments) 4**. The 6 `##` rows are roll-ups, and §5 is N/A (meta).

## 05 — Twinny and MCP (docs/spec/05-twinny-mcp.md)
| § | Section | Status | Difference from the original |
|---|---|---|---|
| 0 | Where the code lives | N/A (meta) | Recon pointer table only. |
| 1 | Overview | Built | |
| 1.1 | Concept | Built | |
| 1.2 | Twin lifecycle (status enum) | Built | Status `interviewing` is never set by the server (only draft/ready/published); `isBuilt`/`published_at`/`updating` match. |
| 1.3 | Architecture | Built | Hono routes instead of a Next proxy; responses are plain JSON / `{error}` instead of the `{success,data}` envelope; hand-rolled UI-stream reader instead of assistant-ui; analytics is a `hs:analytics` window event, not PostHog. |
| 2 | Routes and screens | Partial | See 2.9 (2.2 and 2.17 fixed). |
| 2.1 | Route map | Built | All deep links (`tab` aliases, `story`, `from`, `preview`, `view=twinny`, `from=twin`, settings tabs, `/twinny/:slug`). The client builds the link from `window.location.origin` and ignores `twin.link` (server `PUBLIC_URL`). |
| 2.2 | Dashboard navigation entry | Built | Count badge plus the uppercase "New" pill with a pulsing dot when there are no open questions and you're not on Twinny. _(fixed in the integration pass)_ |
| 2.3 | `/dashboard/twinny` state machine | Built | |
| 2.4 | TwinSetup (build screen) | Built | Upload goes to `/api/profile/upload` and then `/api/profile/import/stream` (the profile area's pipeline), not `resume/upload-file`. The copy, validation, 4-step progress and 409/422/502 handling all match. |
| 2.5 | MyTwin header card | Built | |
| 2.5.1 | LinkEditor | Built | The "reserved" reason reads "Reserved", as the spec asks. |
| 2.6 | SetupChecklist and Readiness | Built | |
| 2.7 | Knowledge tab | Built | |
| 2.7.1 | SourcesList row | Built | Adds a "· N pages" count for whole-site sources. |
| 2.7.2 | FactsList row | Built | When there is no label, the meta line falls back to "· General". |
| 2.7.3 | InboxPanel (To answer) | Built | |
| 2.7.4 | StoryTargets | Built | |
| 2.8 | Story dialog | Built | The server never returns `saving:true`: fact extraction runs inside the answer request, so "Continue" blocks while the model runs and the 1.5 s poll path never fires. |
| 2.9 | Profile-page integration | Partial | TwinnyRail, auto-build/publish via `/profile-saved`, the BackToTwinny banner, `?view=twinny` and `?from=twin` are all built. **Missing:** the "Hiring details" profile section (`code:"twinny-hiring"`, placed after employment-information); the profile nav entries "Knowledge for your Twinny" / "Customize your Twinny"; the "Profile \| Twinny" segmented control; the TwinnyPending/TwinnyStatusCard strings. The rail's "Couldn't answer yet · N" uses `open_questions` (which includes skipped interview questions) but lists only visitor questions. |
| 2.10 | Customize + Hiring details (InstructionsPanel) | Built | |
| 2.11 | Conversations tab | Built | The amber "Not answered · sent to your inbox" chip appears on every `answered:false` message, even when nothing was logged (pay/notice with `share:null`). |
| 2.12 | Try your Twinny + TwinChat | Built | |
| 2.13 | PublishDialog | Built | Private facts are left out of the list and the count. |
| 2.14 | TwinWelcome explainer | Built | The voice-over uses browser `speechSynthesis` instead of the six `/audio/twinny/twinny-{1..6}.mp3` files (none ship). |
| 2.15 | Nudges elsewhere | Built | The dashboard TwinLaunch modal and the tools card are the tracker area's own copies (`tracker/home.tsx`); twin's `TwinLaunch`/`TwinnyToolCard` exports aren't used. TwinShareNudge (Toolbar) and TwinnyPreviewCard (ResumeBuilder) are wired. |
| 2.16 | Twinny emails | Built | Real digest: at most one a day, plus an hourly flush cron and an in-app notification per new question. |
| 2.17 | Public Twinny page | Built | Footer "© {year} {brand}" with Terms/Privacy links when configured, and the consent line "By chatting you agree to the [Terms] and [Privacy Policy]." (3 variants). _(fixed in the integration pass)_ A 404 shows its own copy, "This Twinny isn't live". |
| 2.18 | Legacy and alternate onboarding | N/A (meta) | The spec marks it optional. Not built (WelcomeFlow, ReviewStep, TwinSoFarPanel, the "Only me / Anyone can see" selector). |
| 3 | MCP Server screen | Built | See 3.4. |
| 3.1 | Purpose and copy | Built | The spec says MCP exposes resumes only. The rebuild also exposes cover letters, profile read and job search (see 3.4). |
| 3.2 | Layout | Built | Extras: ChatGPT and Cursor pills, and a "Signed-in assistants" list with per-app Disconnect. The "Link updated" banner lives only in session state. |
| 3.3 | MCP connection API | Built | The path is `/api/mcp/connection` (GET/POST/DELETE) instead of `/mcp-connection`; GET also returns `apps[]`. DELETE also revokes every OAuth grant. One active link; the key is encrypted so it can be shown again. |
| 3.4 | MCP server itself | Built | Streamable HTTP at `/mcp` and `/c/{key}/mcp`, OAuth 2.1 + PKCE, dynamic registration, metadata, consent page. All 12 spec tools now exist (`list_templates`, `set_template`, `remove_resume_entry`, `reorder_entries`, `reorder_sections`, `rewrite_section` added _(fixed in the integration pass)_); `update_resume_entry`/`export_resume_pdf` keep those names. Extra tools: `create_resume`, `ats_check`, `generate_cover_letter`, `list_cover_letters`, `get_profile`, `search_jobs`. Contact must stay the first section. |
| 4 | API endpoints (Twinny) | Built | |
| 4.1 | Transport conventions | Built | No `{success,data,message}` envelope (the client reads `data.error`). The network-error copy is "We couldn't reach the server…" instead of "We couldn't reach {Brand}…". The 413 and 504/524 copy match. |
| 4.2 | Owner endpoints | Built | All 38 owner routes exist with the specced paths and shapes. |
| 4.3 | Public endpoints | Built | `GET /public/:slug`, `GET /public/:slug/conversations/:id` (X-Visitor-Key) and `POST /public/:slug/chat`, rate-limited at 30 per 10 min per visitor key and 60 per IP. |
| 4.4 | Unknown/legacy endpoints | N/A (meta) | |
| 4.5 | Route handlers to build | Built | Implemented as Hono routes under `/api/twin` and `/api/twin/public`. |
| 4.6 | Chat streaming format | Built | AI SDK v5 UI stream with the `x-vercel-ai-ui-message-stream: v1` header and `data-twin-sources`/`data-twin-check`/`data-twin-conversation` parts, ending with `[DONE]`. |
| 5 | Data models | Built | |
| 5.1 | Twin | Built | Extra fields: `first_name`, `headline`, `link`, `notifications`, and split counts. |
| 5.2 | Source | Built | Extra field: `pages`. |
| 5.3 | Fact | Built | |
| 5.4 | Questions | Built | |
| 5.5 | Stories and interview | Built | |
| 5.6 | Conversations | Built | |
| 5.7 | Notifications | Built | |
| 5.8 | Suggested DB schema | Built | No embedding columns (BM25 instead); the reserved slugs are an in-code set, not a table; there is no `twin_story_targets` table (targets are derived from the profile). |
| 6 | Answering behaviour | Built | |
| 6.1 | Retrieval and generation | Built | Retrieval is lexical BM25 with bigrams, not vector search. Hiring rules and contact redaction are enforced in code; unanswered questions are logged in public mode only. |
| 6.2 | Ingestion | Built | Legacy `.doc`/`.ppt` are read as printable text runs only; images are OCR'd by the model; notes don't extract facts (optional in the spec). |
| 6.3 | Building from the resume | Built | |
| 6.4 | Story interview generation | Built | Extraction is synchronous (no async `saving` phase); at most one follow-up per question. |
| 6.5 | Rules generation | Built | |
| 7 | Algorithms and constants | Built | Focus refetch is react-query `staleTime` 60 s (no strict throttle); localStorage keys use the `headstart.` prefix. |
| 8 | Visibility, privacy and lead capture | Built | No UI to set a fact's visibility (optional in the spec); no lead capture, as specced. |
| 9 | Plan gating | Built | Nothing gated; public-chat abuse limits are in place. |
| 10 | Open questions and gaps | N/A (meta) | |

## 06 — Account, onboarding, plans (docs/spec/06-account-onboarding-plans.md)

| § | Section | Status | Difference from the original |
|---|---|---|---|
| 0 | Overview | N/A (meta) | Locale URL prefixes and the AgencyUnavailable reload are not applicable (single workspace; HiringNow had `isLocalizationSupported:false`). |
| 1 | Sign-in | N/A (meta) | |
| 1.1 | Layout | Built | With no logo it shows favicon + appName. The skeleton, tabs and card styling match. |
| 1.2 | Views / state machine | Built | Also opens on Register for `?ref=`/`?plan=`. |
| 1.3 | Logic | Built | Endpoints are `/api/account/{signin,signup,verify,resend,reset}`. Sign-up always requires the email code. "Email not confirmed" → verify view. A dev code is shown when no email provider is set. The Google error copy is verbatim. |
| 1.4 | Google One Tap | Missing | No GIS script, no `google-onetap-signin` endpoint, no "Couldn't sign you in with Google One Tap…" toast. |
| 1.5 | Post-login | Built | `destination()` keeps `plan, price_id, upload_id, file_name, scan_id, run, anon, type` and handles `create_chat` and `build_resume_with_template`. _(fixed in the integration pass)_ No post-login upgrade routing (no payments). |
| 1.6 | Plan query param | Built | `?plan=` opens Register and is stored as `prefs.requested_plan`. Every account is `autopilot_max`. |
| 1.7 | Agency SSO | Built | `POST /api/agency/sso {token}` verifies the HS256 JWT server-side (no magic link). No `sso-login` cookie, so nothing suppresses the `task=reset_password` prompt. |
| 1.8 | Referral capture | Built | Uses localStorage `hs_ref` instead of cookies; `link_opened_at` is now sent with the claim. _(fixed in the integration pass)_ |
| 1.9 | Related pages | Built | `/reset-password`, `/refer/:code` and the Google callback exist. AppSumo/DealFuel partner pages are N/A (payments). |
| 2 | Onboarding wizard | N/A (meta) | |
| 2.1 | Shell (WizardFrame) | Built | |
| 2.2 | Variants | Built | One superset step list; optional steps are lazy-loaded from the apply and jobs areas (all four files exist). |
| 2.3 | Step order | Built | |
| 2.4 | Step specs | Built | The copy is verbatim. Tapping a skill chip removes it (the original toggles a "don't match on" state — inferred). Apply details, Preferences, Inbox and Matches belong to other areas. |
| 2.5 | Onboarding data writes | Built | Saves through `PUT /api/profile` and `POST /api/onboarding/complete`. The twin rebuild runs on `onProfileSaved`. A `/dashboard` guard redirects to `/onboarding` until it is done. |
| 3 | Profile page & settings | N/A (meta) | |
| 3.1 | Route `/dashboard/profile` | Built | No compact referral card. Native smooth scroll replaces the custom eased scroll; no animated `layoutId` pill. |
| 3.2 | Section editor | Built | Every widget type exists, including `country_multi_select`. `show_ai_writer` is false on every profile description field, so the profile has no AI writer. |
| 3.3 | Upload/Refill modal | Built | The credit hover box and pricing dialog are N/A. |
| 3.4 | Profile completeness | Built | The documents area keeps its own copy (`documents/ai.ts` › `profileCompleteness`) for the ≥70 gate, separate from `profile/schema.ts` › `completeness`. The two could disagree. |
| 3.5 | Account settings | Built | Tabs built (General, read-only Subscription, Others, Preferences, MCP Server, Twinny emails, Referrals); Preferences now reach documents and list all 24 templates. _(fixed in the integration pass)_ |
| 3.6 | Profile data model | Built | `GET/PUT /api/profile`, `/api/profile/form` and `POST /api/profile/update`. No localStorage cache (not needed). |
| 3.7 | Referrals | Built | Rewards and Premium activation were removed per the rebuild policy (counter only). The share text drops "earn Premium". The rules dialog's third step became "It counts". |
| 3.8 | Notifications/email settings | Built | Adds `/api/notifications` (list, read, read-all, delete). |
| 4 | Plans, quotas & gating | N/A (meta) | |
| 4.1 | Entitlement data | Built | `/api/user/details` returns `is_subscribed:true`, Autopilot Max, `plan_caps` and `menu_json`. |
| 4.2 | Public plans | Built | Kept as data only in `PLANS` (no pricing page — payments N/A). |
| 4.3 | Quota counters | Partial | `consume()` throws 402 `quota_exceeded` at 1000 (the spec's §4.6 says a soft limit: log, don't block). The period is the calendar month (`YYYY-MM`), not 30 days from account creation. Credits and feature packs are N/A. |
| 4.4 | Gating rules | N/A (payments) | No Upgrade buttons, PaidInfoPopup or credit checks exist (grep is clean). |
| 4.5 | Upgrade popups | N/A (payments) | `/api/autoapply-upgrade-options` returns `blocked:"highest_plan"`. |
| 4.6 | Rebuild policy | Built | Apart from the hard limit noted in 4.3. |
| 5 | Enterprise / agency | N/A (meta) | |
| 5.1 | Routes & access | Partial | `/dashboard/enterprise` and `/dashboard/agency` are admin-gated. The nav is Brand, SSO & Auth, Emails, Payments (disabled notice) and Users. There are no "Custom Domain" or "Integrations" items. |
| 5.2 | Brand settings | Partial | Brand (identity, logo/favicon upload, colours, legal URLs) and SSO & Auth (generate/regenerate, shown once) are built. **Missing:** Custom Domain (add-domain, verification, DNS table); Emails › "Custom SMTP Server" toggle + "Test Connection" (it only shows Email Service status); Integrations (GTM Container ID, Intercom switch + App ID). Payments is N/A. |
| 5.3 | Email templates | Built | The 4 templates, placeholders, Edit/Preview and sample values exist. Adds "Reset to default". A textarea replaces Monaco. |
| 5.4 | Brand runtime config | Built | The public subset comes from `GET /api/agency/brand`. AgencyUnavailable is N/A. |
| 5.5 | Theme variables | Built | `themeVars()` derives the active vars and the 10%/5% tints from `primary_color`. |
| 5.6 | User management | Partial | Stats, search and role/status filters, Add/Edit/Delete and "View as user" (session swap instead of the `?user=` param) are built. **Missing:** Start/End subscription dates (modal fields, columns, date filters, "End date must be on or after the start date."). Status is Active/Disabled, not Active/Not Subscribed. Roles are Admin/User only (no Team Member/Regular User). |
| 6 | API endpoint summary | N/A (meta) | Our paths differ: `/api/account/*`, `/api/agency/brand-settings` (GET/PUT), `/api/agency/users` (REST). The shape is equivalent. |
| 7 | Constants & algorithms | Built | |
| 8 | Open questions | N/A (meta) | |
