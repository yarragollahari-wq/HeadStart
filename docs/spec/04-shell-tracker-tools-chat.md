# 04 — App shell, Job Tracker, Tools (incl. Mock Interviews), AI Chat ("ResumeUp GPT")

Source: static recon of app.hiringnow.ai bundles (`docs/recon/chunks`), the lingo.dev dictionary (`docs/recon/strings`, `dictionary.json`), `paths.txt`, `rsc.txt`, `css/`, plus the public page hiringnow.ai/tools/job-application-tracker. No authenticated calls were made.

Legend: **[observed]** = read directly from code or strings. **[inferred]** = reasoned from naming, partial code or context. Field names, enum values and copy are verbatim unless marked.

Conventions used by the original app (apply them everywhere in the rebuild):
- **Two API styles [observed].** (a) `fetch("/api/…")` hits Next.js route handlers on the app origin, which proxy to the backend. (b) An axios instance (`16045.default`) calls the backend (`api.resumeup.ai`) directly at paths without `/api`, e.g. `/job-tracker/dashboard`. Both send the auth token as header `token: <supabase access_token>`. The axios wrapper returns the JSON body. Some calls add `Authorization: Bearer …` and `X-Agency-ID` (from `?agency_id`). The rebuild can collapse both into one API. Paths are kept verbatim below so engineers can map them.
- **Envelope [observed]:** `{ success: boolean, message?: string, statusCode?: number, data?: {...} }`. Common status codes the UI handles: `401` (redirect to `/` or signin), `403`/`429` (shows `ErrorPop`: "You are not allowed to access this page" / "We got unusual number of requests from your account."), `410` and `402` (out of credits or quota, so it opens an upgrade modal), `404`.
- **`source_domain` [observed]:** most tracker and resume calls append `source_domain=<hostname>` (helper `83820.A`). This is the white-label tenant key. In the rebuild it becomes the tenant/brand id, or can be dropped.
- **Locale prefix [observed]:** every route is prefixed by `kk()` (the locale segment, e.g. `/en`). The Next.js tree is `app/[locale]/…`.
- **i18n [observed]:** all copy goes through lingo.dev `LingoComponent` (`$fileKey` + `$entryKey`). The rebuild can use any i18n library. The English copy here is canonical.
- **UI kit [observed]:** Tailwind with DaisyUI (`<dialog class="modal">`, `modal-box`, `btn`, `input input-bordered`, `data-theme="light"`), Headless UI (Dialog, Disclosure, Menu, Popover, Transition), shadcn/ui primitives (Card, Button, Badge with CSS-var tokens `--primary` etc.), `react-hot-toast` toasts, `@dnd-kit` (status reorder), native HTML5 DnD (kanban), lottie animations, `react-player` (demo video), MUI Popper (mock-interview JD popover), assistant-ui with Vercel AI SDK v5 (chat).
- **Plan gating in the rebuild:** the user's instruction is that every user gets the top plan, with no payment flow. Every place below marked "GATE" must resolve to "allowed". Hide Upgrade CTAs, credit counters and pricing modals, or render them disabled. Keep the menu-driven *visibility* system only as a white-label/feature-flag mechanism, with every flag on.

---

## 1. App shell and navigation

### 1.1 Routes [observed]

| Route | Renders |
|---|---|
| `/{locale}/dashboard` | Dashboard home (`dashboard/page.tsx`): sidebar + WelcomeContainer + Twinny launch dialog + Jobs preview card (if `job_autopilot` menu) + MyDocumentsContainer |
| `/{locale}/dashboard/[tab]` | Same shell. `tab` picks the panel (table below) |
| `/{locale}/dashboard/twinny` | Twinny page, using `DashboardShell` (spec'd by another area) |
| `/{locale}/dashboard/mock-interview/{id}` | Live mock-interview session (route chunk **not captured**, see Open questions) |
| `/{locale}/dashboard/user/{encodedUser}` | Agency admin viewing a managed user's dashboard (`userMode`) |
| `/{locale}/dashboard/autopilot/{activity,setup,lanes/[laneId]}` | Autopilot sub-pages (other area) |
| `/{locale}/job-details/{jobId}` | Standalone job details page (§2.6) |
| `/{locale}/resumeup-gpt` and `/{locale}/resumeup-gpt/{chatId}` | AI chat full page (§4) |
| `/{locale}/resume-builder/{id}`, `/{locale}/cover-letter-builder/{id}` | Builders (other area). They host the builder chat (§4) |

`dashboard/[tab]` switch, from `[tab]/page.tsx` [observed]:

| tab slug | Panel | Header title / description (rendered above panel) |
|---|---|---|
| `dashboard` (default) | WelcomeContainer + (Jobs preview if `job_autopilot`) + MyDocumentsContainer | none |
| `resumes` | DashboardResumes | "My Resumes" / "Build, generate, tailor, and optimize your resumes for every opportunity." |
| `cover-letters` | DashboardCoverLetters | "Cover Letters" / "Create personalized cover letters that complement your resume." |
| `resignation-letters` | DashboardResignationLetters | "Resignation Letters" / "Draft professional resignation letters with ease." |
| `jobs` | **JobsHub** (tabs Recommended / Tracker / Auto Apply), default sub-tab from `?tab=` | none (JobsHub has its own sticky header) |
| `job-tracker` | JobsHub with initial tab `tracker`. URL is rewritten to `/dashboard/jobs?tab=tracker` | none |
| `auto-apply` | JobsHub with initial tab `auto-apply`. URL rewritten to `/dashboard/jobs?tab=auto-apply` | none |
| `contacts` | DashboardContacts | "Contacts" / "Manage your professional network and job contacts." |
| `subscription` | Subscription details (Plan Type, Start Date "Plan Began on", End Date "Plan Ends on", Status "Current Subscription Status", "Cancel Subscription") | none |
| `account` | Delete Account ("We're sorry to see you leave. Please confirm your registered email below to delete your account.", Email input, "Delete My Account". Typed email must equal user email, else error "Please enter the correct email"; empty gives "Please enter your email") | none |
| `agency` | User Management (agency admin) | none |
| `enterprise` | EnterpriseDashboard | none |
| `settings` | AccountSettingsPage (left tab rail: subscription, others, delete-account, dealfuel-admin, preferences, mcp-server, referrals, twinny-emails, synced to `?tab=`) | "Account Settings" / "Manage your account, plan, preferences and integrations." |
| `profile` | Profile (other area) | none (header suppressed) |
| `tools` | DashboardTools (Free Tools chat, §3.1) | none. Container switches to full height `h-[calc(100vh-60px)] lg:h-screen` |
| `mock-interview` | Mock interview list, create flow and report (§3.2) | "Mock Interviews" / "Practice with an AI interviewer and get detailed feedback to improve your skills." (hidden while viewing a report) |
| `resumeup-gpt` | Full-screen GPT layout (§4.5), with no normal container | none |

**Allowed-tabs computation** (`tv(menu_json)`) [observed]: `enterprise_dashboard` gives `enterprise`, plus `agency` when submenu `user_management` exists. `dashboard` gives `dashboard`. `my_documents.submenus[*].id` maps `_` to `-` (resumes, cover-letters, resignation-letters). `jobs.submenus` (except `job_tracker`) maps `_` to `-` (e.g. `contacts`). `profile` gives `profile`. `account_settings`/`preferences`/`mcp_server` give `settings`. Any jobs sub-tab available adds `jobs`. These are always added: `subscription, account, resumeup-gpt, tools, mock-interview`. If `menu_json` is missing, the fallback list is `dashboard, resumes, cover-letters, resignation-letters, jobs, contacts, subscription, account, resumeup-gpt, profile, settings, tools, mock-interview`. An unknown tab falls back to `dashboard`.

**Deep-link tasks** (`?task=`) on `/dashboard` [observed]: `build_resume` (optionally with `upload_id` and `file_name`, which stage the file and open step 3), `check_ats_score` (opens `#resume-checker-modal`), `ats_resume_checker&scan_id=` (loads `/api/anonymous-scan/{id}`. If it already has a `resume_id`, opens the builder in report mode), `upgrade` (Stripe checkout; GATE: drop it), `reset_password` (Update Password dialog, min 6 chars, confirm must match, uses `supabase.auth.updateUser`), `cover_letter_checker`, `build_cover_letter`, `import_linkedin`, `optimize_linkedin` (probes the Chrome extension; opens linkedin.com/jobs/recommended or the store URL), `build_resignation_letter`, `tailor_my_resume` (Build Tailored Resume popup), `open_enterprise_pricing`. Also `?build_resume_with_template=<id>`, `?session_id=` / `?is_payment_success=` (Stripe return; GATE: remove), and `?anon=` (claims anonymous tool runs, §3.3). On `/dashboard/[tab]`: `task=start_mock_interview` opens the create-interview modal, and `task=upgrade&type=mock-interview` opens the mock upgrade modal. After use, the task params are stripped with `history.replaceState`.

### 1.2 Layout [observed]
- Desktop ≥ lg: sidebar column `w-[22.5%]` (`1.5xl:w-[17.5%]`), fixed, full height, `bg-header-primary`, `border-r border-gray-200`, `px-6`. Content column `lg:w-[calc(100%-22.5%)]`, `bg-dashboard-primary`. Content container is `container mx-auto py-5 px-2 sm:px-3 md:px-4 lg:px-5 xl:px-8 2xl:px-10`. Page title block: `h2 font-bold text-xl sm:text-2xl text-dashboard-primary-text leading-[150%]`, description `text-xs sm:text-sm text-dashboard-secondary-text`.
- Below lg: `DashboardHeader` (mobile top bar) replaces the sidebar.
- A **collapsed rail** variant of the sidebar (`collapsed` prop) is a 72px icon rail with hover tooltips (`bg-gray-900 text-white text-[12.5px] rounded-lg`) and flyout menus for groups. [observed in code; which pages use it is inferred to be the jobs/autopilot full-width pages]

### 1.3 DashboardSidebar (expanded) [observed]
Top to bottom:
1. **Logo** (`appLogo` from agency config, else the ResumeUp logo), `max-w-[192px] max-h-[32px]`, link to the marketing home. Alt: "Build resume for free with AI Resume Builder at {appName}".
2. **Profile card** (if menu has `profile`): avatar (Google `avatar_url`, or initial in a circle), name (`user_metadata.name` or email or "Account"), and below it the profile job title (`user-profile-personal-information-job-title_0`). Active state `border-brand-primary/40 bg-brand-primary/[0.06] ring-2 ring-brand-primary/10`. Skeletons while loading. Click goes to the `profile` tab.
3. **Nav list** (`space-y-1`, items `rounded-md p-2 text-sm/6 font-medium gap-x-3`, active `bg-header-active-background text-header-active-text`, hover `bg-header-secondary text-header-primary-text`, default `text-header-secondary-text`). Icons are custom 20px SVGs tinted with `rgb(var(--header-*-text))`. Full item list and order (each item is filtered by menu_json):
   - User Management (`agency`): defined but **never rendered** in the list (code returns null). It is reached via the Enterprise page.
   - Enterprise (`enterprise`) — menu `enterprise_dashboard`
   - Twinny (`twin`) — menu `twin`. Navigates to `/dashboard/twinny`. Shows a count pill (`bg-brand-primary text-white text-[11.5px] rounded-full h-5 min-w-5`) of unanswered Twinny questions. The count is polled on window focus at most every 60s, plus the `twin:inbox` window event. Otherwise it shows the **NavNewBadge** "New" when the Twinny highlight flag (`8194.C`) is on and the item is inactive. When highlighted, the item is tinted `text-brand-primary`.
   - Dashboard (`dashboard`)
   - My Documents (`documents`, a Disclosure with chevron that rotates 90°) with children Resumes (`resumes`), Cover Letters (`cover-letters`), Resignation Letters (`resignation-letters`), Contacts (`contacts`). Each child is filtered by `my_documents.submenus` (cover_letters/resignation_letters), except Contacts, which comes from `jobs.submenus` containing `contacts`. The group auto-opens when a child is active. Child rows use `py-2 pl-5 pr-2`.
   - Jobs, with the label suffix `<span>New</span>` (9px bold, `tracking-[1px]`, raised `mt-[-3px]`). Shown if any jobs sub-tab is available (see 1.4). Click goes to `/dashboard/jobs`.
   - Mock Interviews, with suffix `<span>Beta</span>` — menu `mock_interviews`
   - Free Tools (`free-tools`). Navigates to `/dashboard/tools` and is active when tab=`tools` — menu `free_tools`
   - While the menu is loading, or `menu_json` is empty, the fallback list is: Dashboard, My Documents (Resumes, Cover Letters, Resignation Letters, Contacts), Jobs.
4. **Bottom block** (`mt-auto`):
   - Language switcher (`Q$`, "Language selection menu", options "{nativeName} (CODE)") if `isLocalizationSupported`.
   - Account Settings (`id="settings-button-dashboard"`, code `settings`) if menu has `account_settings`.
   - **Chrome Extension** outlined button (`border border-header-secondary-text rounded-md p-2 text-sm/6 font-[450]`): chrome icon, the text "Chrome Extension", and an external-link arrow icon. Opens `menu.chrome_extension.config.extension_url`, defaulting to the Chrome Web Store URL for the ResumeUp extension. Visible only if menu has `chrome_extension`.
   - **Upgrade** CTA (`bg-upgrade-cta-background text-upgrade-cta-text rounded-[8px] p-2 text-[13px]`, premium icon, "Upgrade"). Shown when the subscription is loaded and `!is_paid`. It opens `#pricing-modal-ai-checker`. **GATE: never shown in the rebuild.**
   - Collapsed rail only: a separate profile avatar button (ring when active). The strings file also lists "Preferences" and "MCP Server" items in some versions [observed strings, not in the current code paths; they are inferred to live inside Account Settings now].

Navigation behaviour (`ee(code)`) [observed]: `twin` goes to `/dashboard/twinny`. `free-tools` calls setActiveCard('tools') and pushes `/dashboard/tools`. `agency` calls setActiveCard('agency') or pushes `/dashboard/agency`. Everything else calls setActiveCard(code) and pushes `/dashboard/{code}` (`dashboard` goes to `/dashboard`). The tab page then syncs the URL with `history.replaceState` (rewriting `job-tracker` and `auto-apply` as above).

**Profile completeness** helper `zr(profileDetails)` [observed], used by "Build from Profile" (the user needs ≥ 70%, else toast "Complete your profile to start building your smart resume with AI!"). There are 4 sections, each weighted 25:
- personal-information: first-name, last-name, phone-number, email, job-title, experience-level, linkedin-url, city, country
- work-experience: company-name, job-title, city, country, from-date, to-date
- education: institution-name, field-of-study, degree, city, country
- skill: category, values

All keys carry the prefix `user-profile-<section>-…_<n>`. Score = for each section, (filled fields / total fields) × weight, split evenly across the entries `_0…_n` when several exist. Profile picture counts as filled if it is a non-empty object. Skill values count if they are a non-empty array or a comma string with a non-blank token. Result is rounded and capped at 100.

### 1.4 Jobs sub-tabs (helper module `89817`) [observed]
- Sub-tabs `["recommended","tracker","auto-apply"]`, labels "Recommended", "Tracker", "Auto Apply".
- Mapping from menu: `job_autopilot` gives `recommended`. `jobs` with submenu `job_tracker` gives `tracker`. `apply_agent` gives `auto-apply`. If the menu is unavailable, only `tracker` is available.
- `?tab=` aliases: `job-tracker`/`job_tracker` mean `tracker`, `auto_apply`/`autoapply` mean `auto-apply`.
- Route builder: `recommended` is `/dashboard/jobs`, anything else is `/dashboard/jobs?tab=<tab>`.
- In the expanded sidebar, Jobs is a single item. In the collapsed rail, hovering Jobs shows a flyout "JOBS" with one row per available sub-tab (icons: Recommended = briefcase, Tracker = list, Auto Apply = react-icon).

### 1.5 JobsHub / JobsTabsHeader [observed]
- Sticky header (`sticky top-0 z-30 border-b border-dashboard-border bg-dashboard-primary h-11`). It sets the CSS var `--kjobs-head` to its own height (ResizeObserver).
- Left: "JOBS" (uppercase `text-lg font-semibold`), a chevron, then a `role=tablist aria-label="Jobs sections"`. Tabs use `border-b-2`. Active: `border-brand-primary bg-brand-primary/5 font-semibold text-brand-primary`. Arrow-left/right keyboard navigation wraps around.
- Count pill per tab: tracker = sum of `/job-tracker/status-count` values excluding `all` (fallback `all`), with sr-only "{count} tracked jobs". auto-apply = total applications, with sr "{count} applications". Counts are cached per user for 60s in a module Map and refetched on stale data. A "bump" event bus applies optimistic ±delta and refetches 8s later.
- Right actions: on tracker, a primary button "Add new job" (plus-circle icon, `bg-brand-primary rounded-lg px-3 py-1.5 text-sm text-white`). It calls the tracker's registered `addJob` opener.
- Changing tabs pushes `?tab=` and clears `job, prefs, id, bucket, q` params.

### 1.6 DashboardHeader (mobile, < lg) [observed]
- Top bar: logo left, hamburger right ("Open main menu" sr-only). Tapping opens a full-screen drawer (`z-[100]`) with logo, a "Close menu" X button, the Profile card, the same nav list as the sidebar (same filter rules), and the bottom block: language, Account Settings, Chrome Extension, Upgrade (GATE hide). The drawer closes on route change. There is no notification bell or credit counter in the header. [observed: none in code or strings]

### 1.7 DashboardShell [observed]
A reusable wrapper (used by Twinny and later pages): mobile header + sidebar + content column with an optional back link (`←` icon size 13, label defaults to "Back"), optional `title` (h2) and `description` (p), then children. It loads `menu_json`, subscription and profile itself.

### 1.8 WelcomeContainer (dashboard home hero) [observed]
- "Welcome {full_name}! 👋" / "Pick up where you left off. Build, tailor, and land your next role faster."
- Optional agency demo video card (`contentCopySettings.demo_video`): tag (default "Watch This First"), title ("Quick Start Guide"), description ("Watch this short video to get the most out of this tool."), plus a react-player video. Gradient `linear-gradient(135deg, rgba(brand,0.15), rgba(brand,0.05))`.
- Hero card with a background pattern image: title `contentCopySettings.dashboard_title` or "Craft Resume for Every Job, Your Way!", subtitle or "Smarter, faster, and tailored to you — however you start."
- Four start buttons. Each shows only if `menu.dashboard.actions` includes its action (all show when there is no dashboard menu entry). The **first** action in the list gets the primary style (`bg-dashboard-active-background text-dashboard-active-text`); the others are outlined (`bg-dashboard-primary border border-dashboard-border`). All are `h-9 rounded-md px-4 lg:px-6 text-xs sm:text-sm`:
  - "Build from Profile" (`build_from_profile`) needs profile ≥ 70%, then opens the generate modal.
  - "Start from Scratch" (`start_from_scratch`) opens the resume flow step "second" (job details).
  - "Import from LinkedIn" (`import_linkedin`) opens the LinkedIn import (step first).
  - "Upload Resume" (`upload_resume`): file input `.pdf,.docx`, max 2MB (validator: "Please upload .pdf or .docx file formats only.", "The selected file is empty. Please upload a valid file.", "Please upload a file smaller than 2MB."). It also accepts drag-drop. It uploads via `/resume/upload-file`, then goes to step "third".
- Credits popover (GATE, hide): "Supercharge your resume using AI ✨" / "😔 Oops! You are out of your free credits.", "{balance}/{total} left", "Your Resumeup credits are about to run out. Upgrade to Pro for unlimited access ⚡", "Upgrade", "Build with AI ({n} credits)". Default cost: `ai-checker` = 3 credits.

### 1.9 MoreToolsContainer (tool cards grid under the hero) [observed]
Card order, ids, copy and click behaviour:

| id | Title | Subtitle | Click | Visible when |
|---|---|---|---|---|
| `jobs` (isNew) | Jobs Matched to You | New postings scored against your profile every day. Open a match, tailor your resume in one click, and apply. | tab `jobs` | jobs entitlement (`qp`: agency is our platform, or menu has job_autopilot) |
| `twinny` (isNew) | state `share`: "Your Twinny"; `publish`: "Publish your Twinny"; else "Twinny – a resume reimagined" | share: "It's live. Share your link, see what recruiters and AI hiring agents ask, and teach it new stories." / publish: "Your Twinny is built. Publish it to get a link recruiters and AI hiring agents can chat with." / else "Built from your resume. Recruiters and AI hiring agents ask it about your work, and you see every question." | `/dashboard/twinny` | twin state kind ≠ `hidden` |
| `build-tailored-resume` | Build Tailored Resume | Upload your existing resume or choose from saved resumes to tailor for a specific job posting. | opens BuildTailoredResume popup | action `tailor_resume` |
| `resume-analysis` | Resume Analysis – Score Checker | Get AI-powered resume reviews with ATS checks, keyword match, and an overall score. | `#resume-checker-modal` | `resume_checker` |
| `resumeup-gpt` | ResumeGPT - Resume Assistant | Build, tailor for jobs, and review your resume — just by chatting. | `/resumeup-gpt` | `resume_gpt` |
| `optimize-linkedin` | Optimize Your LinkedIn | Make your profile job-ready with AI tips and job-specific resume tailoring. | probes the extension at `chrome-extension://{id}/assets/brand-icon.png`. If installed, opens `https://www.linkedin.com/in/me/?redirected_from={host}`, else the store URL | `linkedin_optimizer` |
| `job-tracker` | Job Tracker | Save, Tailor Resumes, Cover letters, and track all your jobs at one place. easy to remember. | tab `job-tracker` | `job_tracker` |
| `cover-letter-generator` | Cover Letter Generator | Create personalized cover letters with AI help and job-specific customization. | cover-letter flow step "first" | `cover_letter` |
| `mock-interview` | Mock Interviews | Practice for your next interview with AI-powered mock interviews. | tab `mock-interview` | `mock_interview` |

(`resignation-letter-generator` is handled in code with `#resignation-letter-modal` but has no card in the list.) Agency overrides: `contentCopySettings.resume_checker_card_description`, `resumegpt_card_description`, `cover_letter_generator_card_description`, `mock_interviews_card_description`. Six skeleton cards show while the menu loads.

**Build Tailored Resume popup** [observed]: full-screen modal. "Build Tailored Resume" heading. "Select or Upload Resume *" uses a horizontal carousel (scroll ±260px, arrows "Scroll left/right", lazy loads more when < 350px from the end): an upload tile ("Click to upload / or drag & drop", ".pdf, .docx (max 2MB)", "Processing...") plus resume thumbnails rendered at scale 0.27 with a hover "Select"/"Selected" overlay. Then "Job Description *" textarea ("Paste the job description here to tailor your resume..."), a language picker, the checkbox "Add measurable results (numbers, percentages, or achievements) to your bullet points in the tailored resume.", and the button "Build Tailored Resume". Validation: "Please enter the job description", "Please enter a valid job description (minimum 10 characters)", "Please select a resume or upload one". Next it shows the **SkillsSelector** step, then `POST /resume/save` with `{template settings…, user_id, job_description, source_domain, created_from: "tailor_resume" | "tailor_resume_from_uploaded_pdf", language}` and redirects to `/resume-builder/{resume_id}`. A lottie animation plays while creating.

### 1.10 SkilllsSelector [observed]
- Calls `POST /api/extract-jd-skills` (body `{user_id, job_description}`), or `/api/extract-jd-skills/resume` (`{user_id, job_description, resume_id}`), or `/api/extract-jd-skills/file` (multipart: user_id, job_description, upload_id, after polling the upload's parse status).
- Response `data.most_important[]` and `data.secondary[]`, items `{skill, matched, matched_evidence…}`, mapped to `{keyword, isPresent, matched, evidence}`.
- UI: "‹ Back", "Select Skills", sections "Most Important Skills" ("The core requirements for this role. Skills you already have are pre-selected — select any others you can back up.") and "Good to Have" ("Secondary skills mentioned in the job description. Skills you already have are pre-selected."), the chips are toggles, and "Proceed". Loading state: "Extracting keywords from job description...". Error: "Please try again after sometime or reach out to us through chat or at help@…" with "Close". A 404 means the profile is incomplete: toast "Your profile is not complete, please fill your profile" and redirect to the profile.

### 1.11 MyDocumentsContainer [observed]
"My Resumes" / "Build, generate, tailor, and optimize your documents for every opportunity.", "View All →" (goes to the resumes tab), "+ New Resume". Grid of recent resumes from `GET /api/dashboard?user_id&page&page_size=10&source_domain` (`data.resumes`, `total_count`). Empty state: "No resumes found" / "Get started by creating a new resume." Loading: "Fetching your resumes...".

### 1.12 EditControlPop [observed]
A resume-builder modal shown when the stored `edit_session_id` differs from this tab's session (another device or browser edited recently). Yellow warning icon, title "Editing Conflict Detected", body "This resume is either currently being edited or was recently edited on another browser or device. Would you like to take control and continue editing here?", buttons "Continue Editing Here" (takes the session: next save sends `new_edit_session_id`) and "Go Back to Dashboard".

### 1.13 DashboardWelcomeModal (onboarding upload) [observed strings only; component chunk not captured]
"Welcome to ResumeUp.AI! 👋" (brand name must be swapped), "Let's get your profile set up quickly. Choose the option that works best for you", upload drop zone "click to upload or drag and drop" / "Supported formats: PDF or DOCX | Max file size: 2MB", "Remove", checkbox "Don't show this again on this device" [inferred: localStorage flag], "I'll Do It Later", the credits popover (GATE), "Check with AI ({n} credits)", "Processing your file...", error "Please try again after sometime or reach out to us through chat or at help@resumeup.com" + "Close". [inferred] It is shown on the first dashboard visit when the profile is empty, and an upload auto-fills the profile (same as ProfilePageModal "Upload & Auto-fill My Profile").

### 1.14 Twinny launch dialog on /dashboard [observed]
Shown once per user (localStorage `resumeup.twinny-launch-seen.{userId}`), 1.2s after load, only if the twin state kind is `build`, there is no query string, and no other dialog is open. Content: an animated mock chat card "Jessica's Twinny" with floating question chips ("How big was the impact?", "Why streaming, not batch?"), a typing indicator, then the answer "I led it. Fraud alerts went from minutes to two seconds, so fraud is caught as it happens." and the tag "From a work story". Eyebrow "Introducing Twinny", title "Your resume, now it *answers back.*" (serif `--font-twin-serif` Alegreya), body "One link where recruiters ask about your work, and get answers in your words. Ready in about half a minute.", buttons "Set up my Twinny →" (goes to `/dashboard/twinny`) and "Maybe later". Motion ease `[0.22,1,0.36,1]`.

### 1.15 Credits / subscription data (GATE) [observed]
- `GET /subscription/credits?user_id=` → `data.credits {credit_balance, total_credits}`.
- `GET credits_cost` config (`25976.Y("credits_cost")`) → map: `ai-checker` (default 3), `extract-keywords`, `ai-writing` (default 1).
- Subscription helper `48134.U(userId, force)` → `{is_paid, subscription_details{plan_name, plan_price_in_usd, start_date, end_date, status}}`.
- Agency flags: `isCreditsEnabled`, `noSupportCredits`.
- **Rebuild:** return `is_paid: true`, unlimited credits, and skip every credits check.

### 1.16 Design tokens [observed]
Colors are CSS variables holding **RGB triplets**, used as `rgba(var(--x), <alpha>)` through Tailwind (`bg-brand-primary/5` and so on). The base CSS ships ResumeUp purple defaults. The HiringNow agency injects overrides as an inline `:root{}` style (from `rsc.txt`). **Use the HiringNow values to match the look.**

| Token | HiringNow (override) | Base default |
|---|---|---|
| `--brand-primary` | `11,74,69` (#0B4A45 deep teal) | `73,0,255` (#4900FF) |
| `--brand-secondary` | — | `255,255,255` |
| `--header-primary` (sidebar bg) | — | `255,255,255` |
| `--header-secondary` (hover bg) | — | `242,242,242` |
| `--header-primary-text` | `0,0,0` | `0,0,0` |
| `--header-secondary-text` | `76,84,95` (#4C545F) | same |
| `--header-active-background` | `11,74,69` | `31,41,55` |
| `--header-active-text` | `255,255,255` | same |
| `--dashboard-primary` (page bg) | — | `255,255,255` |
| `--dashboard-secondary` | — | `242,245,255` |
| `--dashboard-border` | — | `229,231,235` |
| `--dashboard-primary-text` | `0,0,0` | `31,41,55` |
| `--dashboard-secondary-text` | `76,84,95` | same |
| `--dashboard-active-background` / `-text` | `11,74,69` / `255,255,255` | `73,0,255` / white |
| `--jobtracker-primary` / `-secondary` / `-border` | — | `255,255,255` / `240,243,248` / `229,231,235` |
| `--jobtracker-primary-text` / `-secondary-text` / `-muted-text` | `0,0,0` / `76,84,95` / — | `31,41,55` / `76,84,95` / `156,163,175` |
| `--jobtracker-active-background` / `-text` | `11,74,69` / white | `73,0,255` / white |
| `--jobtracker-star` (excitement stars, scrollbar hover) | `11,74,69` | `73,0,255` |
| `--documents-*` | primary-text `0,0,0`, secondary `76,84,95`, active `11,74,69`/white | card-bg `242,242,242`, error `239,68,68`, success `34,197,94`, warning `251,191,36`, skeleton `229,231,235`, muted `156,163,175` |
| `--builder-*`, `--resume-*`, `--coverletter-*`, `--resignation-*`, `--profile-*` active bg | `11,74,69` | `73,0,255` (other neutrals as base) |
| `--autopilot-active-background` / `-text` | `11,74,69` / white | `73,0,255` |
| `--autopilot-tint` / `-tint-soft` | `231,237,236` / `243,246,246` | `237,232,255` / `246,243,255` |
| `--autopilot-bg/-border/-border-strong/-primary-text/-secondary-text/-muted-text/-faint-text/-secondary/-tertiary/-body-text` | — | `247,247,250` / `231,231,236` / `216,216,224` / `16,16,17` / `96,98,102` / `138,141,147` / `167,167,167` / `248,248,248` / `245,245,244` / `43,43,44` |
| `--upgrade-cta-background` / `-text` | `11,74,69` / white | `73,0,255` / white |
| `--loading-spinner` (+ `-light/-gray/-white/-black`) | all `227,244,241` (#E3F4F1) | `73,0,255`, `31,41,55`, `75,85,99`, `255,255,255`, `0,0,0` |
| `--success-global` / `--error-global` / `--warning-global` / `--info-global` | — | `34,197,94` / `239,68,68` / `251,191,36` / `59,130,246` |
| DaisyUI `--p` / `--p-hover` (oklch) | `0.3705 0.0603 186.74` / `0.7234 0.1884 150.33` | — |
| shadcn HSL tokens (chat/tool cards) | — | `--primary 257.2 100% 50%`, `--ring` same, `--background 0 0% 100%`, `--foreground 240 10% 3.9%`, `--muted 240 4.8% 95.9%`, `--muted-foreground 240 3.8% 46.1%`, `--border/--input 240 5.9% 90%`, `--destructive 0 84.2% 60.2%`, **`--radius 0.5rem`** |

Note [inferred]: the shadcn `--primary` stays purple even for HiringNow (it was not overridden). Chat/tool cards (`bg-primary`, `text-primary`) therefore render purple, and the ChatShell hard-codes `#6938EF`/`#5b2ed6`/`#F5F0FF`/`#B69CFF`. For a consistent rebuild, map `--primary` to the brand teal.

Fonts [observed] (next/font CSS vars on `<html>`): **Inter** is the UI body (`__className_d8ebd1`), plus `--font-merriweather` (resume default), `--font-rubik`, `--font-open-sans`, `--font-pacifico`, and `--font-twin-serif` Alegreya (Twinny). Radii used: cards `rounded-xl`/`rounded-2xl`, inputs and buttons `rounded-md`/`rounded-lg`, pills `rounded-full`, modals `rounded-[12px] md:rounded-[24px]`. Shadows: `shadow-ap-1` `0 1px 2px rgb(16 16 17/.06)`, `shadow-ap-2` `0 2px 8px rgb(16 16 17/.06), 0 1px 2px rgb(16 16 17/.04)`, `shadow-ap-3` `0 12px 32px rgb(16 16 17/.10), 0 2px 6px rgb(16 16 17/.05)`. Easing: `ease-ap-enter` `cubic-bezier(.16,1,.3,1)`, `ease-ap-snap` `cubic-bezier(.2,.8,.2,1)`. Animation `animate-ap-rise` `apRise .24s cubic-bezier(.16,1,.3,1)`. Status selects tint their background with `{statusColor}1A` (10% alpha) and the text with `{statusColor}`.

### 1.17 Menu JSON (feature/visibility config) [observed]
`getUserDetails()` → `menu_json: Array<{id, submenus?: Array<{id, actions?: string[]} | string>, actions?: string[], config?: {...}}>`. Known ids: `enterprise_dashboard` (submenu `user_management`), `dashboard` (actions: `build_from_profile, start_from_scratch, import_linkedin, upload_resume, tailor_resume, resume_checker, resume_gpt, linkedin_optimizer, job_tracker, cover_letter, resignation_letter, mock_interview`), `my_documents` (submenus `resumes, cover_letters, resignation_letters`), `jobs` (submenus `job_tracker, contacts`), `job_autopilot`, `apply_agent`, `profile`, `free_tools`, `twin`, `mock_interviews`, `chrome_extension` (`config.extension_url`), `account_settings`, `preferences`, `mcp_server`. Feature menuIds used by Free Tools cards: `resume_checker, tailor_resume, job_autopilot, mock_interviews, linkedin_optimizer, import_linkedin, cover_letter, resignation_letter, my_documents, resume_gpt, jobs, profile`.
**Rebuild:** hard-code a full menu with every id and action enabled. Keep the filtering code so white-label tenants can disable items.

---

## 2. Job Tracker

### 2.1 Data model — Job (`job-tracker`) [observed field names]
```
Job {
  id: string
  user_id: string
  job_title: string               // required
  company_name: string            // required
  job_location: string            // required
  status: string                  // required; a status `value` (see 2.2)
  job_description?: string
  employment_type?: string        // free text, e.g. "Full-time"
  application_deadline?: string   // ISO date / "YYYY-MM-DD"
  min_salary?: number; max_salary?: number   // USD, parseFloat
  original_job_post_url?: string
  notes?: string                  // initial note on create (see Notes for list)
  excitement_level: 0..5          // 0 = unset
  seq_no?: number                 // fractional ordering within a status column (2.4)
  resume_id?: string|null; cover_letter_id?: string|null   // client aliases resumeId / coverLetterId
  external_documents?: ExternalDocument[]  // on find
  saved_date: string; updated_at: string; created_at?: string
}
```
On create the client also sends `external_documents: string[]` (ids) and `source_domain`. The list "Saved date" column displays `updated_at` [observed; likely a bug, intended `saved_date`].

### 2.2 Statuses (columns) [observed]
Default `userColumns` (persisted per user in preferences as `job_tracker_statuses`, also cached in zustand persist `resume-preferences`):

| name | value | color | visible |
|---|---|---|---|
| Saved | `saved` | `#4A00FF` | true |
| Applied | `applied` | `#FF4500` | true |
| Interviewing | `interviewing` | `#006BD7` | true |
| Negotiating | `negotiating` | `#20B2AA` | true |
| Offer Accepted | `offer-accepted` | `#007B47` | true |
| Offer Declined | `offer-declined` | `#A45C03` | true |
| Rejected | `rejected` | `#e6151f` | true |
| Archived | `archived` | `#808080` | true |

- Users can **create custom statuses**: name → value = `name.toLowerCase().replace(/\s+/g,'-')` (a duplicate gives toast "A status with this name already exists"), color from the palette `#DC2626 #F97316 #92400E #166534 #3B82F6 #2563EB #7C3AED #A855F7 #EC4899 #6B7280`. They can also **toggle visibility** (eye icon) and **reorder** (dnd-kit sortable list). Every change persists via `POST /user/preferences/update?user_id=` with `{primary_language, primary_template, primary_font_family, primary_date_format, include_measurable_results, job_tracker_statuses: Column[]}`. The preferences are read from `GET /api/user/preferences/get?user_id=` (`data.job_tracker_statuses`).
- The timeline and the job-details page stepper use a fixed 5-step progression: Saved → Applied → Interviewing → Negotiating → Offer Accepted.
- FunnelBand [observed strings only]: four stages "Saved", "Applied", "Interviewing", "Offers", labelled "Pipeline", with the conversion line "saved → applied → interviewing → offers". [inferred] It is a compact band above the tracker that shows counts per stage from `status-count` (Offers = offer-accepted plus negotiating?) with arrows between them. Exact math unknown.
- Public tracker page (marketing, [observed]) lists the stages "Saved, applied, interviewing, offer, rejected, withdrawn", a 3-week "no reply" flag and a 1-week default follow-up. These are **not** in the logged-in app code, which uses the table above and a 14-day "Gone quiet" rule.

### 2.3 Tracker screen (DashboardJobTrackers) [observed]
Top toolbar:
- When not hosted inside JobsHub: "Add new job" button. Inside JobsHub, the header button calls the same opener.
- Search form: input (`pattern=".*\S+.*"`) with placeholder "Search by job title, company name, or location" and a submit icon. Submit refetches (kanban: all columns; list: page 1 via the search endpoint).
- "Filters" button opens **JobTrackerFilterPop**: title "Apply Filters", "Saved Date Rage" [sic] (two date inputs min–max), "Location" ("Enter location"), buttons "Reset" (clears all and refetches), "Cancel", "Apply Filters".
- **VisibleColumnsDropdown** button "Manage Statuses ({visibleCount}) ⌄" opens a popover: "Manage Statuses" heading, a sortable list (drag handle, color dot, name, eye or eye-off toggle) and the footer "+ Create new status". That opens a dialog with "Create Status", "Name" ("Enter status name"), "Choose color" (10 swatches, check on the selected one), and the buttons "Create Status" (disabled when empty) and "Cancel".
- View toggle: "Columns" (kanban, **default**) | "List".

**Kanban view** [observed]:
- Columns = visible statuses, in order. Column header: color dot, name, count (from status-count `totalCount` or loaded length). Empty column: "No jobs yet" drop zone.
- Loading: for each visible status with count > 0, `GET /job-tracker/dashboard?source_domain&user_id&page=N&page_size=10&status=<value>` in parallel (with search/filters: `/job-tracker/dashboard/search?…&search_text&location&min_saved_date&max_saved_date`). Results are merged by id. Infinite scroll uses a sentinel at the bottom. The next page loads only for statuses whose loaded count < count. Spinner "Fetching your jobs...". Error banner "⚠️ Error: {msg} ✕" + "Retry". The whole board sits in an ErrorBoundary: "Something went wrong" / "An error occurred while rendering the Kanban board. This might be due to invalid data or a temporary issue." / "↻ Try Again". With no visible columns: "📋 No columns visible" / "Configure visible columns to see your jobs".
- Sort within a column: by `seq_no` ascending, with items lacking seq_no last. Ties sort by `updated_at` desc.
- **JobCard** (min-height 140px, keyboard focusable, aria "Job: {title} at {company}"): company (bold), title (with briefcase icon), location (pin), salary (`$min - $max`, `$min+`, `Up to $max`), deadline "Due {Mon D, YYYY}" (highlighted when 0 < days left ≤ 7), excitement row (5 dots + "{n}/5 excitement") if > 0, footer "Saved {Mon D, YYYY}" from `saved_date`.
- Drag and drop: HTML5 DnD with a custom drag image. Drop index is computed from the cursor Y against card bottoms. Auto-scroll near edges (horizontal within 25% of width, speed up to 15px/frame; vertical within 15% of height). On drop the client computes the new `seq_no` (2.4) and optimistically sets `{seq_no, status?}`, then `POST /api/job-tracker/update?job_id=` `{seq_no, status?, source_domain}`. If ordering fails (gap too small or overflow), the column is **rebalanced**: `POST /job-tracker/bulk-update` `{user_id, jobs:[{id, seq_no}]}`, with the toast-like banner "Rebalancing column order... Please wait.". A status change also adjusts counts (old −1, new +1).
- Click on a card (ignored if within 200ms of drag start) sets `?id=<jobId>` (pushState) and opens the **JobDetailsModal** (2.5). Escape or close removes `?id`.

**List view** [observed]:
- Status filter chips: "All Jobs" + each status, each with its count (`status-count` value; `all` for All). Clicking sets the status filter and reloads.
- When the filter is `applied`, an extra toggle chip **"Gone quiet"** (aria-pressed) appears. When on, requests add `&stale_days=14` and a hint shows: "Applied jobs with no movement in 14 days. A nudge email usually helps."
- Table columns: "Job title" (link to `/job-details/{id}` + location under it), "Company", "Saved date" (updated_at), "Status" (inline select tinted by status color; change gives optimistic update + `POST /job-tracker/update` `{status, user_id, source_domain}` + toast "Status changed to {value} successfully"), "Resume" (button "Add" → dropdown "Select a resume" with "+ Create New Resume" + list from `/resume/list-compact`; selecting → `POST /job-tracker/update {resume_id}`; label "Updating..."; "Loading resumes..."), "Cover Letter" (same with `/cover-letter/cover-letters-compact`, "Select a cover letter", "+ Create New Cover Letter", "Loading cover letters..."), "Excitement Level" (5 star buttons, hover preview, click same value toggles to 0; `POST {excitement_level}`; toast "Excitement level updated successfully"), "Actions" (edit pencil → modal in edit mode; trash → JobDeleteModel).
- Pagination: `GET /job-tracker/dashboard?…&page&page_size=10&status&location&min_saved_date&max_saved_date[&stale_days=14]` (or `/dashboard/search` with `search_text`), infinite scroll. Empty: "+ Add first job", "No jobs added yet", "Track your job applications and manage follow-ups.".
- Dropdowns render via portal, flipping above when there is < 240px below.

**JobDeleteModel**: "Are you sure want to delete the job?" / "Yes" / "Deleting job..." → `POST /job-tracker/delete?job_id=` → toast `data.message`.

### 2.4 Ordering algorithm (`6815` JobOrder) [observed — implement exactly]
```
INITIAL_GAP = 1e12; MAX_SAFE_ORDER = 9e15; MIN_GAP = 1e3
generateInitialOrder(jobsInStatus):
  if empty → floor(INITIAL_GAP/2)
  min = min(seq_no || INITIAL_GAP); max = max(seq_no || 0); half = floor(min/2)
  half > 0 ? half : (max+INITIAL_GAP > MAX_SAFE ? floor(min+(max-min)/2) : floor(max+INITIAL_GAP))
  // i.e. new jobs go to the TOP of the column
calculateNewOrder(prev, next):
  only next: next<=MIN_GAP or floor(next/2)<=0 or next-half<MIN_GAP → -1 else floor(next/2)
  only prev: prev+INITIAL_GAP > MAX_SAFE → -1 else prev+INITIAL_GAP
  both: mid=floor(prev+(next-prev)/2); |mid-prev|<MIN_GAP or |next-mid|<MIN_GAP → -1 else mid
  neither: INITIAL_GAP
calculateOrderForPosition(sorted, idx): idx==0 → (undef, sorted[0]); idx>=len → (last, undef); else (sorted[idx-1], sorted[idx])
getJobOrder(job) = seq_no ?? Date(updated_at).getTime()
needsRebalancing(list): any order > MAX_SAFE or any adjacent gap < MIN_GAP
rebalanceJobs(list): sorted → seq_no = INITIAL_GAP*(i+1)
```
On -1: rebalance the column (including the dragged job), then recompute. After a successful move, if `needsRebalancing` holds, rebalance again.

### 2.5 Add/Edit job modal (JobTrackerCombinedModal, `<dialog id="my_modal_5">`) [observed]
Title "Add a new job" / "Edit Job details". Single scrolling form (the older two-step stepper "Job Details" → "Additional Details" exists as JobTrackerPopScreenFirst/Second with "Next"/"Back", Min/Max salary placeholders "$$100000"/"$$150000"; the rebuild should use the combined form):
- Section "Job Details": "Job Title*" (e.g. Software Engineer), "Company*" (e.g. Google), "Location*" (e.g. New York, NY), "Application Status*" (select, placeholder "Choose Application Status", options = userColumns), "Job Description (Optional)" textarea ("Enter job description here...").
- (create only) "Linked Documents": status text "No documents linked" or "✓ Resume linked" / "✓ Cover Letter linked" / "✓ {n} External Document(s) linked", and the button "🔗 Link Documents" → ExternalDocumentsModel in `selection` mode.
- Section "Additional Details (Optional)": "Employment Type" (text, e.g. Full-time), "Application Deadline" (date; **defaults to today+7** when empty), "Excitement Level" (5 star icons, brand color), "Salary Range" (Min ($100000) / Max ($150000), number, step 0.01), "Original Job Post URL" (https://example.com/job-posting), (create only) "Notes" textarea ("Add any additional notes or comments here...").
- Validation: title, company, location, status required, else the red outline + "Enter all required details*". Button "Save" / "Update" with a spinner.
- Create: `POST /job-tracker/create` with `{job_title, company_name, job_location, status, job_description, excitement_level, seq_no: generateInitialOrder(jobs in that status), user_id, resume_id, cover_letter_id, external_documents, source_domain, employment_type?, original_job_post_url?, min_salary?, max_salary?, notes?, application_deadline?}` → toast `data.message`.
- Edit: `POST /job-tracker/update?job_id=` with the same fields minus the docs/seq. Edit pre-fills from the job (deadline formatted YYYY-MM-DD).

### 2.6 JobDetailsModal (kanban drawer) [observed]
Portal overlay. Header: building icon, title (h1), company, location ("Location Not Specified"), " Salary: " (range or "Not specified"), and the line "Added on {date} | Application Deadline: {date} | Employment Type: {type}". Action buttons:
- "✨ Build Resume" needs a job description (else toast "Add a job description to this job first."). It opens the Tailor modal with `{jobDescription, jobId, jobTitle, companyName}` (GenerateWithAIModal: "Tailor Your Resume with AI", "Job Description *", the measurable-results checkbox, "Build Resume").
- "Build Cover Letter" needs a JD. It takes the first cover-letter template, `POST /cover-letter/create {template_id, user_id, job_description, source_domain}`, then pushes `/cover-letter-builder/{id}?source=job-tracker&resumeid={resume_id}&job_id={jobId}`.
- "View Job Link" (short label "Link") when a URL exists.
- "More actions" menu: "Edit", "Delete".
- Status select (tinted). Changing it triggers update, checklist refetch and email-context refetch.

Left nav "Job Details" with tabs: **Overview** (Job Description, or the empty state "This job does not have any description" / "You can edit this job to add a description to it. You can also import jobs using our chrome extension from various job portals. Once you add a description you will also be able to see skill related information." / "Add Description"), **Checklist** (badge "done/total"), **Notes**, **Contacts**, **Interviews**, **Email Templates**, **Linked Documents**, plus **Timeline** on mobile (on desktop the Timeline sits in a right column).

Data loads on open: `GET /api/job-tracker/find?job_id&source_domain` → the job (incl. `resume_id`, `cover_letter_id`, `external_documents[]`), then `GET /api/job-tracker/checklist?job_id&status=<status>` and `GET /api/emails/templates-context?state=<status>`. Requests are deduped with module-level promise singletons.

**Timeline** (`TimelineProgress`): `GET /api/job-tracker/events?job_id=` → `data.events[] {type (status value), created_at}`. Rendered as a vertical list: status name (resolved via userColumns), date. With no events, it shows a skeleton of the 5-step options. [inferred] The backend writes an event on each status change.

**Checklist** (per status) [observed]: response `data = { checklist: ChecklistItem[], completed_status: [{checklist_id, is_completed}] }`. `ChecklistItem {id, title, checklist_points: [{type:"text", content:{description}} | {type:"hyper_link", content:{description, link, link_text}}]}`. The hyperlink renders as `description.split(link_text)[0]` + `<a href=link>link_text</a>`. UI: "Check List". Desktop: a list of checkbox+title rows (40%/30% width), clicking a row shows its points on the right. Mobile: accordion. Toggling → `POST /job-tracker/checklist-update?job_id=` `{is_completed, checklist_id}` → toast "Checklist updated successfully". Checklist content is server-defined per status. **Rebuild:** seed a checklist table per default status (content unknown, so author new content).

**Notes** (NotesComponent) [observed]: `GET /api/job-tracker/notes/get?job_id=` → `data.notes_list[] {id, note_text, created_at}`. Create `POST /api/job-tracker/notes/create {job_id, note_text}`. Update `PUT /api/job-tracker/notes/update?job_id&note_id {note_text}`. Delete `DELETE /api/job-tracker/notes/delete?job_id&note_id`. UI: "Notes ({n})", "Add Notes" (mobile "Add") toggles a composer ("Add a new note...", "Add Note"). Each note has edit (inline textarea, Save/Cancel) and delete. Footer "Created on {Mon D, YYYY, HH:MM}". Empty: "No notes yet" / "Add your first note above to keep track of important information about this job." Loading "Loading notes...".

**Contacts (job-linked)** [observed]: `GET /api/contacts/list-by-job?job_id&page&page_size` (`data.contacts`, `total_count`). Header "Contacts ({n})", "Attach new contact" opens **SearchContactsModel**: "Search contacts" input + search icon → `GET /contacts/search?user_id&query` → results with "Attach" → `POST /contacts/add-contact-to-job?job_id&contact_id` → toast "Contact attached successfully". States: "Searching contacts...", "Search results for **{q}**", "No contacts found, add new contact" (link), "Email not added yet"/"Phone not added yet". Empty: "No contact attached yet" / "Attach your contact for better communcation" [sic] / "+ Attach first contact". Card shows a "LinkedIn Profile" link [observed string; field name unknown, inferred `linkedin_url`].

**Interviews** [observed]: `GET /api/interviews/list-by-job?job_id=` → `data.interviews[] {id, interview_date, format_code, type_code, notes, interviewers[], questions[]}`. Table: "Date", "Interview Format", "Interview Type", "Notes" (line-clamp 2), edit/delete actions. The raw codes are displayed. Empty: "No interviews found" / "we didn't find any interviews for you." / "+ Add interview". Header "Interviews ({n})" + "+ Add New Interview". Loading "Fetching your interviews...".
- Add/Edit interview modal with 3 tabs "Interview Details" | "Questions" | "Interviewers" (Questions and Interviewers are locked until saved: toast "Please save the interview details first").
  - Details: "Interview Date" (default today), "Interview Format" (select), "Interview Type" (select), "Notes" ("Enter interview notes here..."). Date, format and type are required ("Please fill all required fields"). Save → `POST /interviews/create?job_id=` or `POST /interviews/update?&interview_id=` with `{interview_date, notes, type_code, format_code}` → `data.interview_id`, toast "Interview saved/updated successfully", then it jumps to Questions. Footer buttons: "Cancel", "Save"/"Update", "Next" (Questions → Interviewers), "Previous". Saving shows "Saving interview...".
  - Questions (QuestionAnswerBlock): "Question {n}" with "Done" while editing, inputs "Enter question here..." / "Enter answer here...", plus edit and delete icons. "+ Add Question" (one unsaved question at a time: "Please save the question first"). API: `POST /interviews/questions/add?interview_id {question, answer}` → `data.question_id`. `POST /interviews/questions/edit?interview_id&question_id {question, answer}`. `POST /interviews/questions/delete?interview_id&question_id`.
  - Interviewers: list of contact cards (initial avatar, name, position, email/phone or "…not added yet", delete). "+ Add Interviewer" opens a search (`/contacts/search`, excludes existing interviewers: "All matching contacts are already interviewers", "No contacts found, add from dashboard") and an add button → `POST /interviews/interviewers/add?interview_id {contact_id}` → `data.interviewer_id`. Remove → `POST /interviews/interviewers/delete?interview_id&interviewer_id` → "Interviewer removed successfully". "‹ Back".
- Delete: "Are you sure want to delete the interview?" / "Yes" / "Deleting interview..." → `POST /interviews/delete?interview_id=`.
- **Enums** [observed]:
  - Interview Type (`type_code`): initial-screening "Initial Screening", technical "Technical" (default), behavioral "Behavioral", cultural-fit "Cultural Fit", case-study "Case Study", coding-or-problem-solving "Coding or Problem-solving", hr-interview "HR Interview", final-interview "Final Interview", executive-interview "Executive Interview".
  - Interview Format (`format_code`): in-person "In Person" (default), video "Video", phone "Phone", online-assessment "Online Assessment", panel "Panel", group "Group", written "Written", virtual-reality "Virtual Reality", asynchronous-video "Asynchronous Video", chat-based "Chat Based".

**Email Templates** [observed]: contexts per status `GET /api/emails/templates-context?state=<status>` → `data.email_contexts[] {id, code, name}`. The first one is selected. A select switches context. Templates `GET /api/emails/list?context=<code>&state=<status>&page&page_size` → `data.email_templates[] {id, action, template_subject, template_content}`, `total_count`. Grid of thumbnails (scaled 0.29) with "Preview" and the `action` label. The Preview modal "Email Template : {action}" has "Copy subject"/"Copied subject" and "Copy email"/"Copied email" (subject+content). Empty: "No emails found" / "we didn't find any emails for you.". Loading "Fetching email templates...". **Rebuild:** templates are server content; author a seed library per status × context (unknown originals). [inferred] Could be AI-generated per job instead.

**Linked Documents** (LinkedDocuments, mode `job-linked`) [observed]: "Linked Documents" header, "+ Link Documents" (opens the selection modal). Tabs "External Documents ({n})", "Resumes ({n})", "Cover Letters ({n})". Each row: file icon, name (`name` or `document_name`), type label + " • Uploaded on {date}" for external, "View" (external: `document_url`; resume: `/resume-builder/{id}{userSuffix}`; cover: `/cover-letter-builder/{id}`), "Edit" (rename, externals only → `PUT /external_document/update?document_id&user_id {document_name}`), "Delete" = unlink (resume: `POST /api/job-tracker/update {resume_id:null,user_id,source_domain}` toast "Resume unlinked successfully"; cover: `{cover_letter_id:null}` "Cover letter unlinked successfully"; external: `POST /api/job-tracker/unlink-external-document?job_id&document_id` "External document unlinked successfully"). Empty: "View and manage documents linked to this job application." + "Link Documents". "Fetching documents...", "Uploading document...".

**ExternalDocumentsModel** (modes `view` | `selection` | `job-linked`) [observed]: titles "External Documents" / "Link Documents" / "Linked Documents" / "Documents". Same 3 tabs. In `selection` mode: radio for resume and cover letter (one each), checkboxes for externals, "{n} selected" / "1 selected", footer "Selected: X Resume, Y Cover Letter, N External Documents" + "Cancel" / "Link Documents" → returns `{resumeId, coverLetterId, externalDocumentIds}`. In a job context: if resume/cover chosen → `POST /job-tracker/update {user_id, source_domain, resume_id?, cover_letter_id?}`; if externals → `POST /api/job-tracker/link-external-document?job_id {external_documents:[ids]}` → toast "Documents linked successfully". Upload tile (view/selection): "Upload External Document", "Drag and drop or click to browse", "+ Choose File" (accept .pdf .doc .docx; drop accepts PDF/DOC/DOCX MIME; validator limits to pdf/docx ≤ 2MB). Upload flow: read as a base64 data URL → `POST /api/upload-external-document {uniqueId: uuid, fileName, fileType, base64Document}` → `{success, url}` → `POST /api/external_document/create {user_id, document_name, document_url}` → `data` = new doc. Resume tab: "+ Create New Resume" (starts resume flow tagged `job_tracker`). Cover tab: "+ Create New Cover Letter".
- Lists: `GET /resume/list-compact?user_id` → `resumes[] {id, name, job_title?, job_description?}`. `GET /cover-letter/cover-letters-compact?user_id` → `data.cover_letters[] {id, name}`. `GET /external_document/get?user_id` → `data.documents[] {id, document_name, document_url, created_date}`. These are cached in a redux `jobs` slice.

### 2.7 Job details page `/job-details/{jobId}` [observed]
Standalone page (public header with logo, "Open main menu"). States: "Fetching Job details", error text + "Back" / "Try Again". Layout: "‹ Back" (to `/dashboard/jobs?tab=tracker`, or the agency user view), a header line "{job_title}, {job_location}" / "{company_name}, {updated_at date}", a status select (fixed 5 statuses), a horizontal 5-step progress stepper (completed = check, current = dot), the Checklist block, then tabs **Details | Interviews | Email templates | Contacts** (an "Events" case exists in code but not in the tab list).
- Details (JobDetails.tsx): "✨ Build Resume", "Edit" (opens the edit modal), key-value table: "Job Title", "Job Description", "Employment Type", "Company", "Location", "Application status", "Resume" ("View Resume" link or "Add"), "Cover Letter" ("View Cover Letter" or "Add"), "Application Deadline", "Salary Offering" ("min - max"), "Original job post URL", "Notes". Missing values show "-".
- Events API (legacy): `GET /api/events/list-by-job?job_id&page&page_size` → `data.events`, `total_count`.

### 2.8 Contacts tab (global) [observed]
- DashboardContacts: list via `GET /contacts/dashboard?user_id&page&page_size` [inferred params], ContactCard grid (initial avatar, name, position, edit pencil, email or "Email not added yet", phone or "Phone not added yet", "LinkedIn Profile"). "Add new contact", empty: "No contact added yet" / "Add your contact for better communcation" / "+ Add first contact". "Fetching your contacts...".
- Contact form modal: "Add new contact"/"Edit contact". Fields: "Contact Name" (required, "Contact name is required"), "Phone " = country code input (placeholder "+1", pattern `^\+\d{1,3}$`) + number ("Enter phone number"). Both must be filled or both empty ("Please enter phone number details correctly"). Stored as `"{code}-{number}"`. "Email" ("Enter email address"), "Position" (combobox "Choose or type position" with a suggestion list, free text allowed: "No matches found - you can type a custom position"), "Notes" ("Add any additional notes about this contact") → field `description`. Buttons "Cancel"/"Save" or "Delete Contact"/"Update Changes".
- API: `POST /contacts/create?user_id {name, email?, phone_number?, description?, position?}` → `data {id, name}` toast "Contact with name {name} saved successfully". `POST /contacts/update?contact_id&user_id` (same body). `POST /contacts/delete?contact_id&user_id` ("Are you sure want to delete the contact?" No/Yes, "Deleting contact...", "Contact deleted successfully"). `GET /contacts/search?user_id&query`.
- Contact model: `{id, name, email?, phone_number?, position?, description?, contact_id? (when as interviewer), linkedin_url? [inferred]}`.
- Position suggestions (name → value): HR Manager hr-manager, Software Engineer software-engineer, Data Scientist data-scientist, Project Manager project-manager, Marketing Manager marketing-manager, Sales Executive sales-executive, Graphic Designer graphic-designer, Product Manager product-manager, Business Analyst business-analyst, Customer Support customer-support, Content Writer content-writer, Finance Analyst finance-analyst, Operations Manager operations-manager, Legal Advisor legal-advisor, Recruitment Specialist recruitment-specialist, DevOps Engineer devops-engineer, UX/UI Designer ux-ui-designer, Network Administrator network-administrator, Database Administrator database-administrator, Chief Technology Officer cto, Chief Marketing Officer cmo, Chief Executive Officer ceo, Chief Financial Officer cfo, Chief Operating Officer coo, Social Media Manager social-media-manager, Data Analyst data-analyst, Quality Assurance Engineer qa-engineer, Mobile Developer mobile-developer, Full Stack Developer full-stack-developer, Front End Developer front-end-developer, Back End Developer back-end-developer, IT Support Specialist it-support-specialist, Cybersecurity Specialist cybersecurity-specialist, Cloud Engineer cloud-engineer, Machine Learning Engineer ml-engineer. (The name, not the value, is stored.)

### 2.9 Tracker API summary
| Method | Path | Request | Response `data` |
|---|---|---|---|
| GET | `/job-tracker/dashboard` | `source_domain,user_id,page,page_size,status?,location?,min_saved_date?,max_saved_date?,stale_days?` | `{jobs: Job[], total_count, detail?}` |
| GET | `/job-tracker/dashboard/search` | same + `search_text` | same |
| GET | `/job-tracker/status-count` | `user_id` | `{all: n, [status]: n}` |
| POST | `/job-tracker/create` (also `/api/job-tracker/create`) | Job fields (2.5) | `{message, id? [inferred]}` |
| POST | `/job-tracker/update?job_id=` (also `/api/…`) | partial Job + `user_id, source_domain` | `{message}` |
| POST | `/job-tracker/delete?job_id=` (also `/api/…`) | — | `{message}` |
| POST | `/job-tracker/bulk-update` | `{user_id, jobs:[{id, seq_no}]}` | — |
| GET | `/api/job-tracker/find` | `job_id, source_domain` | Job + `external_documents[]` |
| GET | `/api/job-tracker/events` | `job_id` | `{events:[{type, created_at}]}` |
| GET | `/api/job-tracker/checklist` | `job_id, status` | `{checklist[], completed_status[]}` |
| POST | `/job-tracker/checklist-update?job_id=` | `{is_completed, checklist_id}` | — |
| GET/POST/PUT/DELETE | `/api/job-tracker/notes/{get,create,update,delete}` | see 2.6 | `{notes_list}` |
| POST | `/api/job-tracker/link-external-document?job_id=` | `{external_documents: id[]}` | — |
| POST | `/api/job-tracker/unlink-external-document?job_id&document_id` | — | — |
| POST | `/api/upload-external-document` | `{uniqueId, fileName, fileType, base64Document}` | top-level `{success, url}` |
| POST | `/api/external_document/create` | `{user_id, document_name, document_url}` | ExternalDocument |
| GET | `/external_document/get` | `user_id` | `{documents[]}` |
| PUT | `/external_document/update?document_id&user_id` | `{document_name}` | — |
| GET | `/api/interviews/list-by-job` | `job_id` | `{interviews[]}` |
| POST | `/interviews/{create?job_id, update?interview_id, delete?interview_id}` | `{interview_date, notes, type_code, format_code}` | `{interview_id}` |
| POST | `/interviews/questions/{add, edit, delete}` | `{question, answer}` | `{question_id}` |
| POST | `/interviews/interviewers/{add, delete}` | `{contact_id}` | `{interviewer_id, message}` |
| GET | `/api/emails/templates-context` | `state` | `{email_contexts[]}` |
| GET | `/api/emails/list` | `context, state, page, page_size` | `{email_templates[], total_count}` |
| GET | `/api/contacts/list-by-job` | `job_id, page, page_size` | `{contacts[], total_count}` |
| POST | `/contacts/add-contact-to-job?job_id&contact_id` | — | — |
| GET | `/contacts/search`, `/contacts/dashboard` | `user_id, query` / paging | `{contacts[]}` |
| POST | `/contacts/{create,update,delete}` | contact | `{id, name}` |
| GET | `/api/events/list-by-job` | `job_id, page, page_size` | `{events[], total_count}` |

Other sources feeding the tracker [observed/inferred]: the Chrome extension imports jobs from job portals (mentioned in copy), auto-apply adds applied jobs, autopilot "Save" adds jobs. In the rebuild these are all `create` calls with `status`.

### 2.10 Plan gating (tracker)
No credit checks in the tracker itself [observed]. Build Resume / Cover Letter from a job route into gated builders: allow them.

---

## 3. Tools

### 3.1 Free Tools (`/dashboard/tools`, DashboardTools) [observed]
A **single chat surface** (not a grid of forms). The 13 "free tools" are prompt presets that drive the same AI chat, which renders rich tool-call cards.

**Layout:** left collapsible **chat history rail** (HistoryRail, filtered to surface `free-tools`, auto-open on ≥ 1024px; collapsed button "Open chat history"). Main pane = thread (`--thread-max-width: 56rem`).
- Empty state: favicon (size-14, rounded-2xl), "What can I help you with?", "Ask me anything about your resume, LinkedIn, interviews, or job search.", a composer, "AI can make mistakes. Verify important information.", and **3 random suggestion chips** chosen from the 13 tools' `cta` text (clicking sends the chip text).
- Non-empty: "+ New chat" ("Start a new chat") at the top, the messages, a scroll-to-bottom button, and the composer at the bottom. While a URL-driven auto-send is pending: a "‹ Back" pill and a skeleton.
- Composer: an attachment button "Add attachment" (documents only: .pdf/.docx, ≤ 5 pages for PDF, ≤ 2MB, text extracted server-side), textarea "Ask anything..." (`aria-label "Message input"`), "Send" / "Stop generating" (square). Attachment chip shows "Remove attachment".
- Messages: user bubble collapses past 220px with "Show more" / "Show less". Assistant row has an "AI" avatar, markdown (remark-gfm) and a typing indicator (3 dots). The action bar has "Copy" (check when copied) and "Regenerate" (autohide not-last).

**URL params** [observed]: `?tools=<slug>` preselects a tool (the default prompt is `ij[slug]`, else "Help me with {name}.", auto-sent). `?input=` gives text to send. `?ref=` fetches a payload `GET https://api.resumeup.ai/payload/{ref}` → `payload.input`. `?run=<runId>[&anon=<anonId>][&step=<featureId>]` handles **anonymous tool-run hand-off**: claim (3.3), then `GET /api/anonymous-tool-run/{run}` → `data {chat_id?, options:[{text}], keywords:{score?, missing:[{keyword}]}}`. It builds a first message: "I generated these on resumeup.ai:\n\n- …" or "I scanned my resume against a job posting on resumeup.ai. It matches {score}% of the keywords. Missing:\n\n- …" (or "I pulled these keywords from a job posting on resumeup.ai:"), then the follow-up `ask` of the matching next-step (`ik[tool]` entry with `featureId==step && carriesWork`) or "Help me use one of these.". `?chat=<id>` opens an existing chat. Params are stripped after reading.

**Chat request** [observed]: `POST /api/ai/chat` (AI SDK `DefaultChatTransport`), header `token`, body `{surface:"free-tools", chatId, context:{toolSlug, menuJson, resume:{id,name} (first from /api/resume/list-compact), jobsEntitled}}` + AI-SDK `messages`. The chat row is created lazily before the first send: `POST /api/ai/chats {surface:"free-tools", chatTask: toolSlug|null, seedFirstMessage:false}`. Title generation: after the first completed exchange `POST /api/ai/chats/{id}/title {}`. After the first time a card tool appears, the title is regenerated (`{regenerate:true}`). Analytics: `free_tools_message_sent`, `free_tools_card_shown`, `free_tools_card_interacted`, `free_tools_feature_clicked`, `free_tools_feature_dismissed`.

**Tool catalog**: see **Appendix A** (slug, name, context key, tagline, placeholder, starter prompt, examples, cta, emoji, exact buildPrompt text). Default prompts per slug: bullet points "Help me write resume bullet points.", summary "Help me write my resume summary.", skills "Help me pick the right skills for my resume.", objective "Help me write my resume objective.", linkedin headline "Help me write my LinkedIn headline.", linkedin summary "Help me write my LinkedIn About section.", JD keyword finder "Help me find the ATS keywords in a job description.", keyword scanner "Help me check my resume against a job description.", bio "Help me write a professional bio.", synonyms "Help me find stronger words for my resume.", resume headline "Help me write my resume headline.", interview questions "Help me prepare for likely interview questions.", action verbs "Help me find stronger action verbs for my resume." [inferred] The server-side system prompt uses `buildPrompt(userInput)` for the active `toolSlug`. The client keeps it for catalog parity.

**Client-rendered tool calls (Free Tools surface)** [observed names, args read by UI]:

1. `showOptions` — args `{kind, title?, options:[{text, label?}]}`. `kind` ∈ `resume-bullets, resume-summary, resume-skills, resume-objective, resume-headline, linkedin-headline, linkedin-summary, bio, synonyms, action-verbs`. Labels: "Resume bullet points", "Resume summary", "Skills", "Career objective", "Resume headline", "LinkedIn headline", "LinkedIn About", "Bio", "Synonyms", "Action verbs" (fallback "Options"). Card: header (sparkle icon, title, subtitle "Take one, or ask for a different angle"), a list of options (optional small label, text with pre-line for linkedin-summary/bio) each with a Copy button, and the footer "Tweak" + refine buttons + "Try again". Refines per kind: default {Shorter: "Make them shorter and punchier.", More formal: "Make the tone more formal and professional.", Add metrics: "Add concrete numbers and measurable results."}; linkedin-headline {Shorter, Less corporate: "Make them sound more human and less corporate.", Lead with specialism: "Lead with my specialism rather than my job title."}; linkedin-summary {Shorter: "Make it shorter.", First person: "Rewrite it in the first person.", More story: "Open with more of a personal story."}; resume-bullets {Add metrics, Stronger verbs: "Lead each bullet with a stronger action verb.", Shorter: "Cut each bullet to one line."}. "Try again" sends "Generate a different set of options, distinct from the last ones.". Loading skeleton: "Writing your {kind label lowercase}…". Busy: "Rewriting your options…" / "One moment…". **Tool result** (sent via `addResult`, once per card): copy → `{interacted:true, action:"copied", choice_index, choice_text}`; refine → `{interacted:true, action:"refine", instruction}`; regenerate → `{…action:"regenerate", instruction}`. All buttons are disabled after one report.
2. `showKeywordMatch` — args `{title?, roleTitle?, coverage?: number, matched: string[], missing: string[]}`. Card: title (default "Keywords"), subtitle "For {roleTitle}", "Keyword coverage {n}%" with a bar (≥70 emerald, ≥40 amber, else rose; min width 2%), "Missing · {n}" (amber chips), "Already covered · {n}" (emerald chips). Footer: Copy (missing joined by ", ") → `{action:"copied_missing", missing_count, coverage}`, "How do I fix these?" → `{action:"acknowledged", missing_count, coverage}`. Loading: "Pulling out the keywords…". Busy "Working on it…".
3. `showInterviewPrep` — args `{roleTitle?, groups:[{level:"basic"|"medium"|"hard", questions: string[]}]}`. Level labels: basic "Warm-up" (emerald), medium "Core" (amber), hard "Hard" (rose). Card "Likely interview questions" / "For {roleTitle}", accordions per level ("{n} questions", basic open by default; expanding reports `{action:"expanded", level, role_title}`), Copy all (text "Warm-up\n- q…") → `{action:"copied", role_title}`, "I want to practise answering these" → `{action:"wants_practice", role_title}`. Loading "Thinking through likely questions…".
4. `showFeature` — args `{featureId, reason?}` → a feature card (icon, name, oneLiner, reason, up to 3 benefits with checks, cost label, and button "Open {name}" / "Opening…" ("See plans" for pricing entries)), plus "Not now". Results: `{action:"opened", feature_id}` / `{action:"dismissed", feature_id}`. Loading "One moment…".
5. `showFeatureChoice` — args `{intro?, featureIds: string[]}` → a grid of 2–3 compact feature cards + "None of these". Results `{action:"opened", feature_id}` / `{action:"dismissed"}`.
6. `findMatchingJobs` (shared with other surfaces, §4.4).
7. `updateUserProfile` (§4.4).

Feature registry used by showFeature (id → name, cost, entry) [observed]: ats-checker "ATS Score Checker" (credits≈3, task `check_ats_score`, menu resume_checker); tailored-resume "Build Tailored Resume" (≈5, task `tailor_my_resume`); jobs-autopilot "Jobs Matched to You" (free, tab jobs, menu job_autopilot); mock-interview "Mock Interviews" (quota, tab mock-interview); linkedin-optimizer "Optimize Your LinkedIn" (free, task optimize_linkedin); linkedin-import "Import from LinkedIn" (≈3, task import_linkedin); cover-letter "Cover Letter Generator" (≈3, task build_cover_letter); cover-letter-checker "Cover Letter Checker" (≈3, task cover_letter_checker); resignation-letter "Resignation Letter Generator" (≈3, task build_resignation_letter); resume-builder "Resume Builder" (free, task build_resume); my-resumes "My Resumes" (free, tab resumes); resume-gpt "ResumeGPT" (free, route /resumeup-gpt); job-tracker "Job Tracker" (free, route /dashboard/jobs?tab=tracker); profile "Your Profile" (free, tab profile). Each has `oneLiner`, 3 `benefits`, `relevantWhen` (an LLM hint) — all verbatim in the bundle (`iN` map). Entry kinds resolve to: task → `/dashboard?task=<task>`, tab → `/dashboard/<tab>`, route → path, pricing → upgrade, external → extension URL. Cost labels: free "Included", quota "Limited by your plan", credits "About {n} credits". **GATE:** in the rebuild show "Included" for all.

Per-tool next-steps (`ik`) [observed]: linkedin-headline/summary and bio → linkedin-import ("Turn your LinkedIn into a resume" / "Your profile becomes an editable resume. No retyping.") + linkedin-optimizer ("Fix the rest of your profile" / "Use it on LinkedIn"). resume-summary/headline/objective/bullets/skills → ats-checker ("Check this resume's ATS score" / "28 checks on the file you just uploaded, with a fix for each.") + resume-builder ("Open it in the builder", `needs:"upload"`, `carriesWork:true`, ask e.g. "Help me put one of these summaries on a resume.") + tailored-resume ("Aim it at one job"). job-description-keyword-finder → tailored-resume ("Tailor your resume to this posting") + ats-checker ("See how your resume scores"). resume-keyword-scanner → ats-checker ("See the full report on this resume") + tailored-resume ("Close the gaps").

There are **no** separate LinkedIn optimizer or email writer tools inside the app [observed]. "Optimize Your LinkedIn" is the Chrome extension on linkedin.com. Email writing exists only as the tracker's Email Templates.

### 3.2 Mock Interviews (`/dashboard/mock-interview`) [observed]
**List view**:
- First tile "New Mock Interview" (violet plus icon, "Practice with AI interviewer"), then cards.
- Card: type badge (color by type), status pill with dot, kebab menu (Rename, Delete), name (`name || job_title`), date (`last_updated_date || created_date`, treated as UTC), a divider, stats "QUESTIONS" (`report.questions.length` or "—") and "DURATION" (formatter: ≥3600 → "{h} hr", ≥60 → "{m} min", else "{s} sec", invalid "—"), a score ring 56px (stroke 5; ≥75 #16a34a, ≥50 #d97706, else #dc2626, empty #d1d5db), and a button "View Report" (completed, light) / "Continue →" (dark `bg-gray-900`). Hover lifts the card (translateY -2px, deeper shadow).
- Inline rename: input + "Done" (Enter saves, Escape cancels) → `POST /api/mock-interview/rename?interview_id= {name}`.
- Delete dialog: 'Are you sure you want to delete "{name}"?' / "This action cannot be undone. The interview and all associated data will be permanently removed." / "Cancel" / "Delete" ("Deleting...") → `POST /api/mock-interview/delete?interview_id=` → toast "Interview deleted".
- Empty: "New Mock Interview" button, "No mock interviews found", "Get started by creating a new mock interview." Loading: "Fetching your Mock Interviews...". Infinite scroll page_size 10.
- Click: not completed → `/dashboard/mock-interview/{id}` (live session). Completed → pushState to that URL and show the **report inline**. If `report.summary` is missing, `GET /api/mock-interview/get?interview_id=` and show "Loading report...". Back/popstate returns to the list.
- List API: `GET /api/mock-interview/list?user_id&page&page_size=10` → `data {total_count, mock_interviews: MockInterview[]}`.

**Type / status maps**:
- Types `behavioral` "Behavioral" (#fef3c7/#92400e/accent #d97706), `technical` "Technical" (#ede9fe/#6d28d9/#7c3aed), `mixed` "Mixed" (#dbeafe/#1e40af/#2563eb), `hr_screening` "HR Screening" (#d1fae5/#065f46/#059669), `system_design` "System Design" (#fce7f3/#9d174d/#db2777).
- Status `completed` "Completed" (#f0fdf4/#16a34a/dot #22c55e), `in_progress` "In Progress" (#fff7ed/#c2410c/#f97316), `paused` "Paused" (#fefce8/#a16207/#eab308).

**Create flow** (full-screen modal on `#F3EEFF` backdrop, white panel `rounded-[24px] h-[95vh]`, logo + close) with a 2-step progress "RESUME SELECTION" (short "RESUME") → "INTERVIEW DETAILS" ("DETAILS"):
1. Resume selection: "Select a Resume *", a carousel with an upload tile ("Upload Resume", "Click or drag & drop", "PDF, DOC, DOCX, TXT"; max 2MB; `POST /api/upload` multipart `file` → `data.text`; toasts "Resume text extracted" / "Could not extract text from file" / "Please upload a PDF, DOC, DOCX, or TXT file" / "File must be less than 2MB"; "Processing...") plus resume thumbnails (0.28 scale, "Select"/"Selected"). Resumes come from `GET /api/dashboard?user_id&page&page_size=10&source_domain`. Selecting a resume converts `data_json.resume` to plain text (name, headline, email, "Summary:", "Work Experience:" title at company + description with HTML→text bullets, "Education:", "Skills:" "Category: a, b", "Certifications:", up to 10 entries each) and pre-fills job title/description from the resume. Empty: "No resumes found. Upload a resume to get started.". "Proceed" ("Processing file...") or the error "Please select a resume or upload a resume".
2. Details: "Job Title *" ("e.g. Senior Software Engineer"), "Job Description *" ("Paste the job description here to help AI ask more targeted interview questions..."), "Interview Type" with 3 cards: Behavioral ("Leadership, teamwork, conflict resolution", value `behavioral`), Technical ("System design, coding, problem solving", `technical`), Mixed ("Combination of behavioral & technical", value `"behavioral and technical"`, **default**). "Start Interview" (disabled without resume text or title). Validation toasts: "Please provide resume text", "Please enter a job title", "Please enter a job description", "You must be logged in to start an interview".
3. `POST /api/mock-interview/create {user_id, resume_text, job_title, job_description, interview_type}` → `data.interview_id`. Overlay "🎙️ Preparing your interview...". Then navigate to `/dashboard/mock-interview/{id}`. `410`/`402` → `#mock-interview-upgrade-modal` (FeatureUpgradePopScreen "Upgrade your plan", Stripe pricing tables from `/api/feature-packs` filtered by `feature_code "mock_interviews"`, "You've run out of credits for this feature."). **GATE: never triggered in the rebuild.**

**Report** (`InterviewReport`, module 30501) [observed]:
- "‹ Back". Streaming banner "Generating report..." (or `streamStatus`).
- Header card: type badge, title (`job_title||name`), JD excerpt (130 chars, "Click to view full description" opens a popover "Full Job Description" with close), meta "DATE", "DURATION", "QUESTIONS". An "OVERALL" score box ({score} "out of 100"; bg #f0fdf4 / #fefce8 / #fff1f2 by band; border = score color at 30% alpha).
- "SESSION SUMMARY".
- Two columns "STRENGTHS" (check bullets) and "AREAS TO IMPROVE" (numbered).
- "QUESTION BREAKDOWN": accordion rows ("Q{n}" badge in the type colors, question text, "AVG SCORE" = round((content+structure+communication)/3) "/100", chevron; the first row is open by default). Expanded: three bars "Content", "Structure", "Communication" ("{v}/100"; bar colors ≥75 #22c55e, ≥50 #eab308, else #ef4444), "YOUR ANSWER", "FEEDBACK", "SUGGESTED ANSWER".
- Skeleton pulses while loading or streaming.
- Model:
```
MockInterview { id, user_id, name?, job_title, job_description, interview_type, status: "in_progress"|"paused"|"completed",
  duration: seconds (string|number), created_date, last_updated_date,
  report?: { overallScore: 0..100, summary, strengths: string[], improvements: string[],
             questions: [{ question, answer, feedback?, improvedAnswer?, scores:{content, structure, communication} }] } }
```
- [inferred] The report props `isStreaming`/`streamStatus` mean the live session page streams report generation at the end of the interview.

**Live session page** (`/dashboard/mock-interview/{id}`): **not in the captured chunks**. No strings for it either (the component copy is hard-coded English and not in the dictionary). Note that `/interview/current`, `/interview/{id}/answer|skip|finish` in `paths.txt` belong to **Twinny's story interview** (`startStory`, `answer {question_id, text}`, `skip {question_id}`, `finish` → `reveal`), not to mock interviews [observed in module `32285`].

### 3.3 Anonymous tool runs (public site → app hand-off) [observed]
- Public marketing tools (e.g. resume checker, generators on hiringnow.ai/tools/*) create anonymous runs. On sign-in the app calls `POST /api/anonymous-tool-run/claim {anon_id (≤64 chars)}` → `data.chats: [{run_id, chat_id}]` (claimed runs become chats in the history). `POST /api/anonymous-tool-run/{run}/process` is fire-and-forget when `?task=build_resume|check_ats_score&run=…` lands. `GET /api/anonymous-tool-run/{run}` returns `{chat_id?, options[], keywords{score, missing[]}}`. `GET /api/anonymous-scan/{scanId}` → `{status, resume_id?, upload_id, file_name, job_description?}`.
- **Rebuild:** optional. Implement if we build the public tools.

### 3.4 Plan gating (tools)
Mock interviews: quota-based (402/410). Free tools: excluded from the chat credits gate (surfaces `cover-letter, free-tools, job-search` skip the client check) [observed]. **Rebuild:** no limits, remove the upgrade modals.

---

## 4. AI chat assistant ("ResumeUp GPT") and shared chat engine

### 4.1 Architecture [observed]
- Client: **assistant-ui** (`AssistantRuntimeProvider`, `Thread`, `Composer`, `MessagePrimitive`, `makeAssistantToolUI`, `makeAssistantDataUI`) on the **Vercel AI SDK v5** `useChatRuntime` with `DefaultChatTransport({api, headers, body})` and `sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls` (when a client tool calls `addResult`, the conversation auto-continues).
- Endpoint: `POST {NEXT_PUBLIC_MOBILE_API_URL minus /api}/api/ai/chat` (ChatShell) or `/api/ai/chat` (Free Tools). Header `token`. Body = AI-SDK UI messages payload (`{id, messages, trigger, messageId}`) **merged** with `{surface, chatId, ...getBody()}`.
- **Streaming format** [inferred from SDK usage]: AI SDK v5 **UI Message Stream** (SSE `data: {type: "start" | "text-start" | "text-delta" | "text-end" | "tool-input-start" | "tool-input-delta" | "tool-input-available" | "tool-output-available" | "data-<name>" | "finish" | "error", …}` with header `x-vercel-ai-ui-message-stream: v1`). Custom data parts observed: `data-status` (`{message}` → spinner line) and `data-legacyOperation` (`{system_message, operations[{system_message}]}`). Server-side tools run server-side and stream their output. Client tools (human-in-the-loop) stream only input, and the client returns the output with `addResult`.
- `/threads`, `/runs/stream`, `/api/chat` in `paths.txt` are **library defaults** (assistant-ui cloud and the AI SDK default endpoint), not app endpoints [observed in the vendor chunk].
- Errors (`onError`): parses the JSON `{statusCode, message}`. 410 → toast "You are out of credits. Upgrade your plan to keep using ResumeUp GPT." + pricing. 429 → "You've hit today's limit. Please try again tomorrow.". Other → "Something went wrong. Please try again.".
- Client credits gate (`beforeSend`) for surfaces other than cover-letter/free-tools/job-search: if not paid and balance < `credits_cost["ai-writing"]` (default 1), block the send. **GATE: always allow.**

### 4.2 Chats API [observed]
| Method | Path | Body / query | Response `data` |
|---|---|---|---|
| GET | `/api/ai/chats` | `page` (0-based), `page_size` (20), `surface=a,b` | `{chats: Chat[]}` |
| POST | `/api/ai/chats` | `{surface, chatTask?, entityId?, title?, seedFirstMessage?}` | `{chat: Chat}` |
| PATCH | `/api/ai/chats/{id}` | `{title}` or `{title, auto:true}` | `{title}` |
| DELETE | `/api/ai/chats/{id}` | — | — |
| POST | `/api/ai/chats/{id}/title` | `{regenerate?: boolean, context?: {jobTitle, jobDescription, intent}}` | `{title}` (client broadcasts the window event `ai-chat-title` `{chatId,title}`) |
| GET | `/api/ai/chats/{id}/messages` | `limit` (100), `before_seq?` | `{chat: Chat, messages: UIMessage[]}` |
| POST | `/api/ai/chat` | streaming (4.1) | stream |
| POST | `/api/ai/extract-text` | multipart `file` | `{ok, text?, truncated?, message?}` |

`Chat { id, title, surface: "onboarding"|"resume-builder"|"cover-letter"|"free-tools"|"job-search"|"app", chat_task?, entity_type?: "resume"|"cover_letter", entity_id?: string|"None", created_at, last_message_at }`. When a chat is linked to a resume or cover letter, the entity stores `chat_id` (`POST /api/resume/update` or `/api/cover-letter/update` `{chat_id}`). On chat delete the client also unlinks (`{chat_id:null}`). A 404/403 on load resets the chat id.

`chat_task` values [observed]: `build_a_new_resume`, `tailor_resume_for_job_posting`, `update_or_improve_resume`, `check_ats_resume_score`, `check_ats_resume_score_and_optimise`, `update_resume` (builder), plus free-tools tool slugs.

### 4.3 ChatShell (shared UI) [observed]
Props: `surface, user, chatId, initialMessages, getBody(), beforeSend?, welcome?, composerExtras?, autoSend?, placeholder?, hideAttachments?, flush?, composerLeadsWhenEmpty?, leadPlaceholder?, children (tool UI registrations)`.
- Thread max width 750px (3xl: 800px), background `#FAFAFC` with `rounded-2xl` (or white when `flush`).
- Assistant message: avatar (agency `faviconUrl` or `/resumeup-gpt/bot-avatar.svg`, alt "Bot", 24px; the job-search surface uses an animated SVG mascot tinted with the brand colour), markdown with remark-gfm + rehype, **tool Fallback** = a status line per tool call (spinner/check/error) with labels: requestResumeUpload "Uploaded your resume", chooseResumeSource "Chose a resume source", selectExistingResume "Selected a resume", collectJobDescription "Added the job description", openInBuilder "Opened the resume builder", createResume "Created your resume", createResumeFromProfile "Created a resume from your profile", updateProfileFromResume "Updated your profile", applyResumeOperations "Updated your resume", applyResumeTemplate "Applied a template", customizeResumeAppearance "Customized the appearance", listResumeTemplates "Browsed templates", runAtsCheck "Started the ATS analysis", getAtsReport "Checked the ATS report", updateCoverLetter "Updated your cover letter". Unknown tools become a title-cased name. Hidden (no line): `readUserProfile, readResume, getSectionInstructions, readCoverLetter`.
- **Thinking indicator** while running: a cycling glyph `· ✢ ✳ ✶ ✻` (120ms) + a random gerund from a ~200-word list ("Analyzing…", "Polishing…", "Wordsmithing…", …) changing every 2.8s, `role=status aria-label="Generating response"`. It respects reduced-motion.
- Action bar: "Copy", "Regenerate".
- User message: attachment chips + text with `<attachment …>` blocks stripped.
- Composer: rounded-2xl card, attach button ("Attach files", title "Attach files (images, PDF, text, Word)"), textarea (default "Ask anything...", maxRows 8), "Send" (purple `#6938EF`) / "Stop generating". Drag-over highlights. Scroll-to-bottom button appears when > 24px from the bottom.
- `autoSend` appends a user message on mount. `chatId` present → after the first exchange completes, call the title endpoint once.
- **Attachments adapter**: images png/jpeg/webp/gif ≤ 5MB sent as data-URL `file` parts. Text/markdown/csv/html/xml/json ≤ 5MB wrapped as `<attachment name="…">…</attachment>` text files. PDF/DOCX/DOC ≤ 5MB text extracted via `/api/ai/extract-text` and wrapped the same way. A scanned PDF gives the injected note "[Attachment "x" has no selectable text — it looks like a scanned/image-based PDF. Ask the user to re-attach it as an image …]". On the onboarding surface, resume files are also uploaded (`/resume/upload-file`) and the note `<attachment-registered upload_id="…" file_name="…"/>` is appended. Free-tools: documents only, PDF ≤ 5 pages ("This PDF has {n} pages — please upload one with 5 pages or fewer.").

### 4.4 Tools the assistant can call, and their UIs [observed]
Client tools (rendered; the user acts or the client executes, then `addResult`):

| Tool | Args (read by UI) | UI / client action | Result sent back |
|---|---|---|---|
| `chooseResumeSource` | `{options?: ("upload"\|"existing"\|"from_profile"\|"from_scratch")[]}` (default upload, existing) | pill buttons "Upload Resume", "Choose Existing Resume", "Build from Profile", "Start from Scratch". Upload/existing expand inline pickers | `{choice:"upload", ok, upload_id, file_name, resume_text?/resume_text_error?, truncated?}` \| `{choice:"existing", ok, resume_id, resume_name, has_job_description, job_description?}` \| `{choice:"from_profile"}` \| `{choice:"from_scratch"}`. Done text "Uploaded {file}" / "Selected {name}" / "Building from your profile" / "Starting from scratch" |
| `requestResumeUpload` | `{reason?}` | drop zone "Click to upload or drag and drop", ".pdf, .docx (max 2MB)", "Reading your resume…", "Remove file". Uploads (`/resume/upload-file`) and extracts text in parallel | `{ok, upload_id, file_name, resume_text…}` |
| `selectExistingResume` | `{reason?}` | list of resumes (`/api/dashboard … page_size=6`, "More resumes", "No resumes yet — try uploading one instead.") | `{ok, resume_id, resume_name, has_job_description, job_description?}` |
| `collectJobDescription` | `{optional?}` | "Paste the job description" textarea, "Skip" (if optional), "Continue" (≥ 10 chars) | `{ok, job_description}` \| `{ok, skipped:true}` |
| `createResume` | `{job_title, first_name, last_name, email, phone, linkedin_url, skills (comma), job_description, professional_experience, sections: string[]}` ("N/A" = empty) | auto-runs: `POST /api/resume/save` with template prefs, `data_json {sectionsOrder:[{code}], hiddenSections:[], sectionsCount:{code:1}, resume:{"personal-information-headline_0", first/last name, email, phone-number, linkedin-url, "skill-values_0":[…], "skill-show-category":true, "skill-category_0":"Skills"}}`, `created_from:"resumeup_gpt"`, chat_id → navigates to `/resume-builder/{id}`. Fallback button "Create resume" | `{ok, resume_id}` / `{ok:false, error}` |
| `createResumeFromProfile` | `{jobTitle, jobDescription}` | auto: `/api/resume/save {created_from:"user_profile", …}` → `/resume-builder/{id}?source=gpt&type=profile-to-resume`. Button "Build from profile" | `{ok, resume_id}` |
| `openInBuilder` | `{intent: "tailor"\|"ats_check"\|"improve"\|…, source: "uploaded_file"\|"existing_resume"\|…, resumeId?, upload_id?, jobDescription?, jobTitle?}` | auto: existing+non-tailor updates the resume `{chat_id, job_description}` and opens it. Otherwise it creates a new resume (`created_from` `tailor_resume` or `resumeup_gpt`; tailor-from-existing copies the source template via `/api/resume/find`) → `/resume-builder/{id}?gpt_intent=…&upload_id=…&source_resume_id=…`. View mode becomes `report` for ats_check, else `chat`. Button "Open in builder" | `{ok, resume_id}` / `{ok:false, error:"No uploaded resume is registered — …"}` |
| `updateProfileFromResume` | — | saves the current builder resume into the profile. Button "Save to profile", "Saving to your profile...", done "Saved this resume's details to your profile" | `{ok}` / `{ok:false, error}` |
| `updateUserProfile` | `{summary?, updates:[{key, label, value}]}` | confirm card "Update your profile?" listing label → value ("(cleared)" for empty), "Cancel" / "Save to profile" ("Saving...") → `POST /api/profile/update {updates:[{key,value}]}` → `{ok, applied[]}` | `{ok, applied}` / `{ok:false, cancelled:true}` / `{ok:false, error}`. Done line "Updated your profile ({n} field(s))" |
| `runAtsCheck` (builder) | — | auto: opens the builder report tab and starts analysis. Fallback "ATS check wasn't started." + "Run ATS check". Line "Starting the ATS check..." → "ATS check running in the report tab" | `{ok:true, note:"Analysis started; the report view is open. Results take 1-2 minutes and are saved only when it finishes — do NOT call getAtsReport this turn. Tell the user it's running and ask them to message you when it's done."}` |
| `findMatchingJobs` | (server-executed; UI renders result) | card "Jobs matching this resume" / "Jobs matching your preferences", subtitle = basis (roles ≤2 "+n", "keywords", seniority, locations, work_style, employment_type) + "Last {n} days". Job rows (logo, title, company · location · posted, salary badge, "Hybrid", ≤3 skills) linking to `/dashboard/jobs?job={id}`. Footer "Best match first" / "See all on Jobs". `reason:"no_roles"` → "Tell us the roles you want" / "Jobs are matched to your target roles, and none are set yet." / "Set job preferences" (`?prefs=1`). Loading "Finding jobs that match…" | result `{ok, reason?, basis{source:"resume"\|"preferences", roles, keywords, seniority, locations, work_style, employment_type, posted_within_days}, jobs[{job_id, title, company_name, company_domain, locations, remote_mode, salary_min_minor, salary_max_minor, salary_currency, salary_interval, skills}]}` |
| `showOptions`, `showKeywordMatch`, `showInterviewPrep`, `showFeature`, `showFeatureChoice` | §3.1 | §3.1 | §3.1 |
| `updateCoverLetter` (cover-letter surface) | — | status line "Updated your cover letter" [inferred: applies the returned letter to the redux store] | — |

Server tools whose **output** the client applies (rendered as status lines):
- `applyResumeOperations` → args `{operations:[{operation, system_message}]}`, result `{ok, applied:[{operation, system_message, status?:"skipped"}], dataJson:{resume, sectionsOrder, hiddenSections, sectionsCount, not_analyzed_changes}}`. The client dispatches the new resume into the builder store once per toolCallId (only if the call was seen running live, not on history replay). Lines show `system_message` ("Updating your resume...").
- `listResumeTemplates` → `{ok, system_message?, templates:[{template_id, template_code, template_name, is_paid, tags}]}` → renders a template thumbnail row (150px). Clicking applies it via `POST /api/resume/update?resume_id {template_id, source_domain}` ("Template applied successfully"). Loading "Loading templates...".
- `applyResumeTemplate` → `{ok, template_id, template_code, system_message}` → switches the builder template ("Applying template...").
- `customizeResumeAppearance` → `{ok, applied:{selected_font_family?, selected_color?, selected_date_format?, selected_size?, compact_level?}, system_message}` ("Updating the appearance...").
- `getAtsReport` → hidden once done. While running: "Reading your ATS report...".
- `readResume` ("Reading your resume..."), `getSectionInstructions` ("Reviewing section guidelines..."), `readUserProfile`, `readCoverLetter` → no visible line.
- Job-search surface (autopilot agent, other area): `resolveFilters`, `applyFilters`, `roleAvailability`, `savePreferences`, `showJobs`, `explainJob`.

### 4.5 Surfaces [observed]

**a) `/resumeup-gpt` (DashboardChatV2 page "ResumeGPT")**
- Layout: sidebar (activeCard `resumeup-gpt`), HistoryRail (surfaces `resume-builder, cover-letter, onboarding`), main section.
- With no chat: a welcome "👋 Hey {full_name}! How can I help you?" / "Select what you'd like help with to begin the chat." and 4 task tiles (icon + name):
  - "Create a New Resume from Scratch" (`build_a_new_resume`, /resumeup-gpt/resumeupgpt_resume.svg)
  - "Tailor My Resume for a Job Posting" (`tailor_resume_for_job_posting`, bag icon)
  - "Update or Improve My Resume" (`update_or_improve_resume`, monitor icon)
  - "Check ATS Resume Score & Optimise" (`check_ats_resume_score`, pie icon)
- Clicking a tile creates a chat (`POST /api/ai/chats {surface:"onboarding", chatTask}`) and navigates to `/resumeup-gpt/{id}` ("creating chat..."). `?create_chat=<task>` auto-creates.
- Onboarding chat (OnboardingChatV2): creates a chat with `seedFirstMessage:true` if missing, loads messages, body `{context:{chatTask, jobsEntitled}}`. Placeholder "Tell me about the role you're targeting...". Auto-sends only for `build_a_new_resume` when empty: "Create a resume for me" (other task presets: tailor "I want to tailor my resume for a job posting", update "I want to update or improve my resume", ATS "I want to check my resume's ATS score"). Tools: createResume, createResumeFromProfile, openInBuilder, requestResumeUpload, selectExistingResume, chooseResumeSource, updateProfileFromResume, collectJobDescription, updateUserProfile, findMatchingJobs, status/legacy data parts.
- History rail: header "History" + collapse, groups "Today / Yesterday / Previous 7 days / Previous 30 days / Older" (by `last_message_at||created_at`), rows show title or "New chat" with a kebab ("Chat options") → "Rename" (inline, max 512, Enter or blur saves, Escape cancels; "Save name"/"Cancel rename") / "Delete" (toast "Chat deleted"). "No chats yet.". Infinite scroll, 20 per page. Clicking a row: if linked to a cover letter, go to `/cover-letter-builder/{entity}`; if linked to a resume, `/resume-builder/{entity}` (chat view); else `/resumeup-gpt/{id}`.

**b) Resume builder chat (BuilderChatV2, surface `resume-builder`)**: creates a chat per resume `{surface:"resume-builder", entityId: resumeId, chatTask:"update_resume", title: job_title}`. Body `{context:{resumeId, jobTitle, jobDescription, skills, experienceLevel, jobsEntitled}, current_resume:{resume, sectionsOrder, hiddenSections, sectionsCount, not_analyzed_changes}}` (the live redux state on every send). Placeholder "Ask me to improve, restyle, or check anything...". Composer extras: "Undo" ("Undo the last change") / "Redo" ("Redo the last undone change"), which operate on the builder history and persist via `POST /api/resume/update {data_json, edit_session_id, new_edit_session_id, source_domain}`. Tools: applyResumeOperations, applyResumeTemplate, customizeResumeAppearance, runAtsCheck, getAtsReport, listResumeTemplates, updateProfileFromResume, updateUserProfile, findMatchingJobs, readResume, getSectionInstructions, status, legacyOperation.

**c) Cover letter chat (CoverLetterChatV2, surface `cover-letter`)**: placeholder "How can I make your cover letter shine?". Tool `updateCoverLetter`. [inferred] Body includes the current cover letter, mirroring the builder.

**d) Free Tools** (§3.1, surface `free-tools`). **e) Job search agent** (surface `job-search`, other area). **f) `app`** surface (3 references, likely the Twinny/MCP area; not analysed).

### 4.6 Data model for persistence (rebuild) [inferred, consistent with observed API]
```
ai_chats(id, user_id, surface, chat_task, entity_type, entity_id, title, title_auto bool, created_at, last_message_at)
ai_messages(id, chat_id, seq bigint, role, parts jsonb /* AI SDK UIMessage parts incl. tool calls+results */, created_at)
```
`GET …/messages` returns UIMessages ordered by `seq`, paginated with `before_seq`. The server persists the user message and the final assistant message (with tool parts) on stream finish.

### 4.7 Plan gating (chat)
410/429 handling and the client credit check → **remove**. Keep a generic error toast.

---

## 5. Open questions / gaps
1. **Mock-interview live session page** (`/dashboard/mock-interview/{id}`): chunk not captured. Unknown: question delivery (text vs voice), the answer API, timer, pause/resume, and the report streaming endpoint. A public HiringNow mock-interview demo, if one exists, could fill this. Otherwise design new, with the report schema from §3.2 as the target.
2. **FunnelBand** and **NavNewBadge** components are not in the captured chunks (strings only). FunnelBand conversion math is inferred.
3. **DashboardWelcomeModal** code is not captured. Trigger conditions are inferred.
4. Checklist content and the email-template library are server data (titles and points unknown). New content needs to be authored.
5. The `status-count` response shape for custom statuses (are keys = status values?) is inferred from usage `counts[value]` and `all`.
6. Job create response fields (`data.id`?) are not read by the client.
7. Server-side system prompts and tool schemas for `/api/ai/chat` (per surface, per chat_task) are not visible. Only the tool names, the args the UI reads, and the client results are known. The Free-Tools `buildPrompt`s are the only verbatim prompts.
8. The stream wire format is inferred from AI SDK v5 defaults (`DefaultChatTransport` was observed; the server was not).
9. Contact "LinkedIn Profile" field name is unknown.
10. HiringNow-specific copy: strings still say "ResumeUp", "Resumeup credits", "help@resumeup.com". The rebuild must use our brand and the agency `domainName`.
11. The marketing tracker page describes features (CSV import/export, follow-up dates, a 21-day no-reply flag, closed-job detection for Greenhouse/Lever/Ashby/Workday/SmartRecruiters/Recruitee/Teamtailor/Personio/Breezy, paste-link autofill of title/posted date) that the logged-in tracker code does **not** implement. Decide whether to add them.
12. The "Events" tab and `/api/events/list-by-job` exist in code but are unreachable from the UI.


---

## Appendix A — Free-Tools catalog (verbatim from bundle) [observed]

Shared suffix `ib` inserted into every buildPrompt where `{IB}` appears: "Consider every point in the input below — treat each line as a distinct detail and honour it in your output."

### Bullet Point Generator — `resume-bullet-point-generator`
- context: `resume_bullet_points` · emoji: 📝
- tagline: Generate ATS-friendly resume bullet points.
- placeholder: e.g. Software Engineer, entry level, skilled in Python and SQL
- cta (suggestion chip): Transform raw experience into ATS-friendly bullet points that actually land interviews
- starterPrompt: Share your job title, experience level, and key skills — and, if you have them, the responsibilities or wins from a specific role. The more specific you are, the tighter the bullets. I'll return action-verb-led, metric-backed, ATS-friendly bullet points you can drop straight into your resume.
- examples: Software Engineer, 3 years, skilled in React, Node.js, AWS | Product Manager at a B2B SaaS company, 5 years experience | Nurse, 2 years, skilled in patient care, EMR systems
- buildPrompt:
```
Write 4-6 resume bullet points for the person described below. Rules:
- Start every bullet with a strong past-tense action verb (Led, Built, Shipped, Reduced, Grew, Architected, etc.). Never repeat the same verb.
- Include a quantifiable result whenever plausible (%, $, time saved, scale, users, latency, revenue). If no metric is given, infer a realistic scope.
- Keep each bullet to one line ideally, max two. Front-load the impact.
- Use keywords that survive ATS scans for the stated role; avoid fluff ("responsible for", "helped with").
- No preamble, no trailing explanations — only the bullets as a clean markdown list.

{IB}

Input:
{INPUT}
```

### Summary Generator — `resume-summary-generator`
- context: `resume_summary` · emoji: 📄
- tagline: Create a professional resume summary.
- placeholder: e.g. Job Title: Software Engineer, 3 years experience, skilled in React and Node
- cta (suggestion chip): Write the resume summary that makes recruiters stop and read
- starterPrompt: Tell me your role, years of experience, strongest skills, and (optionally) the kind of job you're targeting. I'll draft a 3-4 sentence summary that opens your resume with confidence — sharp, ATS-aligned, and recruiter-friendly.
- examples: Senior Data Analyst, 6 years, expert in SQL and Python | Entry-level Marketing Assistant, skilled in Canva and social media | Full-stack developer with 4 years in startups
- buildPrompt:
```
Write a 3-4 sentence professional resume summary for the candidate below. Requirements:
- Open with the role + years of experience. Lead with strength.
- Include 2-3 signature skills or domains relevant to the target role.
- Mention one concrete impact area (outcomes, scale, recognition) when possible.
- Close with what they're looking to contribute next.
- Tone: confident, specific, recruiter-facing. No buzzwords like "hard-working", "team player". No first person ("I"). No preamble.

{IB}

Input:
{INPUT}
```

### Skills Generator — `resume-skills-generator`
- context: `resume_skills` · emoji: 💡
- tagline: List relevant skills for your role.
- placeholder: e.g. Marketing Manager, mid level, Tech industry. Include soft and hard skills.
- cta (suggestion chip): Build a skills section that mirrors the exact role you're chasing
- starterPrompt: Give me your job title, experience level, industry, and any target job description. I'll return a skills section grouped into Hard / Soft / Transferrable skills — tailored to the role and loaded with the exact keywords ATS scanners look for.
- examples: UX Designer, mid level, technology industry | Registered Nurse, 5 years, healthcare | Sales Manager, senior level, SaaS industry
- buildPrompt:
```
Generate a resume skills section for the role below. Group them under three bold headings in this order: **Hard/Technical Skills**, **Soft Skills**, **Transferrable Skills**. Rules:
- Under each heading, list 6-10 skills as a comma-separated line OR bullet list.
- Only list skills that would realistically appear in that role's job description — no generic filler.
- Match ATS-friendly phrasing (e.g. "SQL" not "SQL Language", "Project Management" not "managing projects").
- Skip a heading only if truly not applicable for the role.
- No extra commentary before or after.

{IB}

Input:
{INPUT}
```

### Objective Generator — `resume-objective-generator`
- context: `resume_objective` · emoji: 🎯
- tagline: Craft a compelling career objective.
- placeholder: e.g. Software Engineer aiming to build cutting-edge apps
- cta (suggestion chip): Open your resume with a one-liner that shows exactly what you bring
- starterPrompt: Share the role you're targeting and your career goal — plus the industry or company type if you know it. I'll write a 1-2 sentence objective that shows you know the role, what you bring, and where you're headed. Best for students, career changers, and junior applicants.
- examples: Software Engineer, aiming to work on cutting-edge AI products | Recent graduate seeking a marketing analyst role | Career changer moving from teaching to UX design
- buildPrompt:
```
Write a 1-2 sentence resume career objective for the candidate below. Requirements:
- Sentence 1: name the target role + the value they bring (a signature skill, strength, or perspective).
- Sentence 2 (optional): the concrete goal at the new role or company.
- Tailor phrasing to the industry/company type if mentioned.
- Tone: forward-looking and confident, not desperate. No clichés ("seeking opportunity to grow"). No first person. No preamble.

{IB}

Input:
{INPUT}
```

### LinkedIn Headline — `linkedin-headline-generator`
- context: `linkedin_headline` · emoji: 💼
- tagline: Write a catchy LinkedIn headline.
- placeholder: e.g. Senior content writer helping small businesses grow through content marketing
- cta (suggestion chip): Craft the LinkedIn headline that makes hiring managers click, not scroll past
- starterPrompt: Describe who you are, what you do, and who you serve — ideally with a signature strength or outcome. I'll generate 5 LinkedIn headlines: each under 220 chars, keyword-optimized for LinkedIn search, and distinct enough that you can pick the angle that fits you best.
- examples: Digital marketer helping SaaS companies grow through SEO | Software engineer with 5+ years in fintech | Sales manager exceeding targets in B2B tech
- buildPrompt:
```
Write 5 LinkedIn headlines for the person below. Requirements:
- Each headline must be under 220 characters (LinkedIn's hard limit).
- Include at least one role keyword hiring managers search for.
- Mix angles across the 5 options: e.g. (a) role + value prop, (b) role + specialization + result, (c) "I help X do Y" framing, (d) role + tools/tech stack, (e) role + audience served.
- Use a separator like | or • to break segments where it reads cleanly.
- Return each headline on its own numbered line. No explanations.

{IB}

Input:
{INPUT}
```

### LinkedIn Summary — `linkedin-summary-generator`
- context: `linkedin_summary` · emoji: 🔗
- tagline: Generate your LinkedIn About section.
- placeholder: e.g. Tech expert with 10+ years, launched 3 apps, skilled in React. Tone: Formal
- cta (suggestion chip): Turn your story into a LinkedIn About section people remember
- starterPrompt: Share a bit about yourself: role, experience, signature achievements, skills, the audience you want to reach, and the tone (formal, friendly, inspirational, etc.). I'll write a 3-5 paragraph LinkedIn About section that tells your story, showcases credibility, and ends with a clear next step for readers.
- examples: Tech lead with 10+ years, launched 3 apps. Tone: Professional | Freelance designer, Adobe Suite expert. Tone: Friendly | Startup founder, raised $2M seed. Tone: Inspirational
- buildPrompt:
```
Write a LinkedIn "About" section for the person below. Structure as 3-5 short paragraphs:
1. Hook — who they are + the value they deliver (1-2 punchy sentences).
2. Story / experience — what they've built, scaled, or learned, with specifics.
3. Expertise — signature skills, tools, or domain areas.
4. (Optional) Audience — who they help or want to connect with.
5. Call to action — how to reach out or what to DM about.

Tone must match what the user requested (Formal / Friendly / Humorous / Creative / Inspirational). Write in first person. Short sentences over long. No corporate fluff. No emoji unless tone asks for them. No preamble.

{IB}

Input:
{INPUT}
```

### JD Keyword Finder — `job-description-keyword-finder`
- context: `job_description_analysis` · emoji: 🔍
- tagline: Extract ATS keywords from a job description.
- placeholder: Paste the full job description here...
- cta (suggestion chip): Pull every ATS keyword hiding in the job post before you apply
- starterPrompt: Paste a job description and I'll extract the exact keywords ATS scanners are looking for — grouped into Action Verbs, Hard/Tech Skills, and Soft Skills so you know what to mirror in your resume and cover letter.
- examples: Job description: Senior Frontend Engineer — 5+ years with React, TypeScript, Next.js, GraphQL. Team lead experience a plus. | Job description: Marketing Manager — own SEO and paid ads, manage a $500K budget, mentor a team of 3. | Job description: Data Analyst — SQL, Python, Tableau required. Build dashboards and present insights to execs.
- buildPrompt:
```
Extract ATS keywords from the job description below. Output format:

**Action Verbs**
- bulleted list of action verbs actually used in the JD (lead, build, manage, analyze, …). Keep the JD's form.

**Hard / Tech Skills**
- bulleted list of named tools, languages, frameworks, certifications, methodologies, domain-specific hard skills.

**Soft Skills**
- bulleted list of soft skills (communication, leadership, stakeholder management, etc.) — only those clearly implied by the JD.

Rules: Do not invent keywords absent from the JD. Keep each bullet 1-3 words where possible. Don't add summaries before or after.

{IB}

Input (job description):
{INPUT}
```

### Resume Keyword Scanner — `resume-keyword-scanner`
- context: `resume_job_description_analysis` · emoji: 📊
- tagline: Scan your resume against a JD for a match score.
- placeholder: Paste the JD, then your resume text...
- cta (suggestion chip): See exactly how well your resume matches the role before a recruiter does
- starterPrompt: Paste the job description AND your resume text. I'll score how well they align, surface the keywords you're missing, confirm the ones you already cover, and flag whether your job title matches what the role wants — so you know exactly what to add before you apply.
- examples: Job description: Senior React engineer, 5+ years, TypeScript, Next.js, AWS. Resume data: Full-stack developer, 6 years with React, Node, Python, built production SaaS apps. | Job description: Marketing Manager — SEO, paid ads, analytics, $500K budget. Resume data: Digital marketer, 3 years running Google Ads, SEO, content strategy. | Job description: Data Scientist — Python, ML, SQL, stats. Resume data: Data analyst, 4 years SQL/Python, early ML model experience.
- buildPrompt:
```
Analyze the resume against the job description below. Output the following sections in this exact order:

**Match Score**
A single integer 0-100 followed by a one-sentence justification. 80+ = strong match, 60-79 = adequate with gaps, <60 = significant gaps.

**Missing Keywords**
Group under Hard/Tech Skills and Soft Skills. List only keywords present in the JD but absent from the resume. Mark "(important)" next to any that appear multiple times in the JD or look core to the role.

**Found Keywords**
Same grouping — keywords that appear in BOTH the JD and the resume.

**Job Title Alignment**
One paragraph: does the candidate's title match what the JD asks for? If not, suggest a title rewrite that preserves truth while aligning better.

**Top Fixes**
3 concrete, prioritized suggestions to improve the score.

{IB}

Input:
{INPUT}
```

### Bio Generator — `bio-generator`
- context: `generate_bio` · emoji: ✨
- tagline: Create a professional or social media bio.
- placeholder: e.g. Tech expert with 10+ years. For social media, professional tone, add emojis.
- cta (suggestion chip): Write a bio that nails your tone for any platform in seconds
- starterPrompt: Tell me about yourself (role, wins, what you're about), where the bio will live (LinkedIn, Instagram, Twitter/X, resume, personal site), and the tone you want (professional, casual, creative, etc.). I'll write a bio shaped to the platform's character limits and conventions.
- examples: Tech entrepreneur, social media bio, friendly tone with emojis | Freelance writer, Instagram bio, creative tone | Nonprofit founder, LinkedIn bio, professional tone
- buildPrompt:
```
Write a bio for the person below. Adapt to:
- **Platform**: respect the platform's conventions and character limits (Twitter/X bio ≤160 chars; Instagram bio ≤150 chars; LinkedIn About ≈ 1-3 short paragraphs; resume bio 2-3 sentences).
- **Tone**: match exactly what's requested (professional, casual, creative, confident, etc.).
- **Formatting**: emojis only if asked for; hashtags only if asked for and relevant to the platform.

Content rules:
- Lead with who they are + what they do + who they serve.
- Slip in one credibility cue (scale, years, noteworthy outcome).
- Close with something personal or a call-to-action depending on platform.
- No fluff, no preamble.

{IB}

Input:
{INPUT}
```

### Resume Synonyms — `resume-synonyms`
- context: `resume_synonyms` · emoji: 📖
- tagline: Find better word alternatives for your resume.
- placeholder: e.g. word: Managed, job title: Software Developer
- cta (suggestion chip): Swap tired Managed and Helped for words that actually impress
- starterPrompt: Give me a word you're overusing (Managed, Helped, Responsible for, etc.) and your job title. I'll suggest stronger alternatives tuned to your role, each with a short usage example, plus tips and common pitfalls to avoid.
- examples: word: Managed, job title: Software Engineer | word: Helped, job title: Marketing Coordinator | word: Experienced, job title: Project Manager
- buildPrompt:
```
For the word and job title below, produce:

**Synonyms (6-8)**
For each synonym: **Word** — one short sentence showing how it reads in a resume bullet for this role. Choose synonyms that are:
- stronger / more specific than the original,
- relevant to the job title (don't give engineering verbs to a marketer),
- action-oriented past tense when possible.

**Tips**
3-4 short tips for using action verbs effectively on a resume (variety, specificity, pairing with metrics).

**Mistakes to Avoid**
3-4 short pitfalls (overusing one verb, vague verbs like "worked on", passive voice, inflation).

No preamble.

{IB}

Input:
{INPUT}
```

### Resume Headline — `resume-headline-generator`
- context: `resume_headline` · emoji: 🏷️
- tagline: Write an attention-grabbing resume headline.
- placeholder: e.g. Software Engineer, 5+ years, skilled in JavaScript and Python
- cta (suggestion chip): Lead your resume with a headline that earns the next read
- starterPrompt: Share your job role, top skills, and a quick note about what makes you strong in that role. I'll write 5 short, punchy resume headlines (think: one-line professional title) you can try at the top of your resume — the one recruiters read before anything else.
- examples: Software Engineer, JavaScript and Python, 5+ years building web apps | Marketing Manager, digital campaigns, ROI-focused | Data Analyst, SQL and Tableau, retail industry
- buildPrompt:
```
Write 5 resume headlines for the person below. Rules:
- Each headline is one line, under ~100 characters — short enough to sit in the header of a resume.
- Formula: [Role] + [1-2 signature skills or domains] + [experience cue OR outcome].
- Use | or • as a separator if it reads cleanly.
- Mix 5 distinct angles so the user can pick the best fit.
- No buzzwords or clichés.
- Output as a numbered list. No explanations before or after.

{IB}

Input:
{INPUT}
```

### Interview Questions — `ai-interview-questions-generator`
- context: `generate_interview_questions` · emoji: 🎙️
- tagline: Generate likely interview questions for any role.
- placeholder: e.g. Software Engineer, mid level, Tech. Paste the JD to tailor questions.
- cta (suggestion chip): Rehearse the interview questions you're most likely to face
- starterPrompt: Share your job title, experience level, industry, and (ideally) the actual job description you're interviewing for. I'll generate the questions you're most likely to face — grouped by difficulty so you can prep from warm-up to high-stakes in one pass.
- examples: Software Engineer, mid level, tech, React/Node JD | Product Manager interview for a B2B SaaS company | Marketing Analyst, entry level, retail industry
- buildPrompt:
```
Generate interview questions for the candidate and role below. Output three groups in this order:

**Basic** — 7 warm-up questions: background, motivation, role fit, simple role-specific basics.

**Medium** — 5 role-relevant technical/functional questions, scenario-based or skill-probing, at the candidate's experience level.

**Hard** — 3 high-stakes questions: system design / case studies / deep trade-offs / leadership + ambiguity at senior levels / edge-case technical for mid-level.

Rules:
- Tailor questions to the job title, experience level, industry, and any JD text provided.
- Behavioral + technical mix at Medium and Hard levels.
- No answers or explanations — questions only, as a numbered list under each heading.
- No emoji.
- No preamble.

{IB}

Input:
{INPUT}
```

### Action Verbs Generator — `resume-action-verbs`
- context: `resume_action_verbs` · emoji: 💪
- tagline: Find strong action verbs for resume writing.
- placeholder: e.g. Provide a list of action verbs with examples for Management
- cta (suggestion chip): Swap tired Managed and Helped for verbs that earn the next read
- starterPrompt: Tell me a role, function, or domain (e.g. Management, Engineering, Sales) and I'll surface a punchy list of action verbs — each with a one-line resume example you can drop straight in.
- examples: Action verbs with examples for Management | Strong verbs for software engineering bullets | Sales achievement verbs with examples
- buildPrompt:
```
Generate strong, ATS-friendly resume action verbs for the topic below. Rules:
- Group verbs under 2-3 thematic headings (e.g. Leadership, Execution, Communication) when it improves clarity.
- For each verb, include a one-line example bullet showing how to use it on a resume.
- Aim for 12-20 verbs total. Never repeat a verb.
- Avoid weak filler ("Helped", "Did", "Worked on", "Responsible for").
- No preamble, no closing remarks.

{IB}

Input:
{INPUT}
```
